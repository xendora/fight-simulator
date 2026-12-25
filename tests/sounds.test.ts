import { afterAll, describe, expect, it } from "vitest";
import { CUES, type Cue, Cues } from "../src/audio/cues";
import { Sfx } from "../src/audio/sfx";
import { Synth } from "../src/audio/synth";
import { cityArena } from "../src/content/city";
import { defaultPair } from "../src/content/fighters";
import { MOVES } from "../src/content/moves";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

const HERE = { x: 0, y: 1, z: 0 };
const locate = () => ({ pan: 0, level: 1 });

/** What the synth is asked for when these events happen, by name. */
function heard(sim: Sim, events: SimEvent[]) {
	const sfx = new Sfx(new EventTarget() as unknown as Window);
	sfx.record(() => 0);
	sfx.handle(events, sim, locate);
	return sfx.stopRecording(1)?.calls ?? [];
}

async function fight() {
	const sim = await Sim.create({ seed: 1, fighters: defaultPair(), arena: cityArena({ start: 0 }) });
	sims.push(sim);
	return sim;
}

/** The loudest moment (seconds in) of whatever a recipe plays, from how it's asked to rise and fall. */
function crest(play: (synth: Synth) => void): number {
	let loudest = 0;
	let at = 0;
	const param = (volume: boolean) => ({
		value: 0,
		setValueAtTime() {},
		linearRampToValueAtTime() {},
		exponentialRampToValueAtTime(v: number, t: number) {
			if (!volume || v <= loudest) return;
			loudest = v;
			at = t;
		},
	});
	const node = (volume = false) => {
		const n = {
			gain: param(volume),
			frequency: param(false),
			pan: param(false),
			Q: param(false),
			connect: (to: unknown) => to,
			start() {},
			stop() {},
		};
		return n;
	};
	const ctx = {
		currentTime: 0,
		sampleRate: 100,
		createBuffer: () => ({ getChannelData: () => new Float32Array(150) }),
		createGain: () => node(true),
		createStereoPanner: () => node(),
		createBiquadFilter: () => node(),
		createOscillator: () => node(),
		createBufferSource: () => node(),
	} as unknown as BaseAudioContext;
	play(new Synth(ctx, node() as unknown as AudioNode));
	return at;
}

describe("a swing", () => {
	it("is loudest just before it can land, for every strike there is", async () => {
		const sim = await fight();
		for (const move of Object.values(MOVES)) {
			const [call] = heard(sim, [{ type: "attack", tick: 0, who: 0, move: move.id }]);
			expect(call?.name, move.id).toBe("whoosh");
			const [v, weight, until] = (call?.args ?? []) as [{ pan: number; level: number }, number, number];
			const early = move.startup / 60 - crest((s) => s.whoosh(v, weight, until));
			expect(early, move.id).toBeGreaterThan(0);
			expect(early, move.id).toBeLessThan(0.025);
		}
	});
});

describe("what happened can be told by its sound", () => {
	const hit = (move: string): SimEvent =>
		({
			type: "hit",
			tick: 0,
			attacker: 0,
			victim: 1,
			move,
			damage: 40,
			counter: false,
			launch: false,
			combo: 1,
			comboDamage: 40,
			point: HERE,
			strength: 0.3,
		}) as SimEvent;

	it("a blast, falling masonry, a shade's claw, a fire and a fist are five sounds", async () => {
		const sim = await fight();
		const first = (move: string) => heard(sim, [hit(move)])[0]?.name;
		expect(["explosion", "clap"].map(first)).toEqual(["blasted", "blasted"]);
		expect(["collapse", "debris"].map(first)).toEqual(["masonry", "masonry"]);
		expect(first("shade")).toBe("claw");
		expect(first("jab")).toBe("hit");
		const burnt = heard(sim, [{ type: "burn", tick: 0, victim: 1, point: HERE, damage: 8, by: 0 }]);
		expect(burnt.map((c) => c.name)).toEqual(["sizzle"]);
	});

	it("reaching to grab is neither a jab's swing nor a dodge, and a thunderclap gathers lower than a strike", async () => {
		const sim = await fight();
		expect(heard(sim, [{ type: "grab", tick: 0, who: 1 }]).map((c) => c.name)).toEqual(["reach"]);
		const strike = heard(sim, [{ type: "chargeStart", tick: 0, who: 0, move: "jab" }])[0];
		const clap = heard(sim, [{ type: "clapCharge", tick: 0, who: 0, what: "clap" }])[0];
		expect([strike?.name, strike?.args[1] ?? false]).toEqual(["charge", false]);
		expect([clap?.name, clap?.args[1]]).toEqual(["charge", true]);
	});

	it("a fault line is the ground: grinding while it's gathered, struck, splitting as it runs, and coming up under them", async () => {
		const sim = await fight();
		const names = (e: object) => heard(sim, [{ tick: 0, who: 1, ...e } as SimEvent]).map((c) => c.name);
		expect(names({ type: "clapCharge", what: "fault" })).toEqual(["charge", "grind"]);
		expect(names({ type: "clapCharge", what: "clap" })).toEqual(["charge"]);
		const line = { point: HERE, dirX: 1, dirZ: 0 };
		expect(names({ type: "fault", ...line, power: 1, reach: 14, speed: 18 })[0]).toBe("pound");
		expect(names({ type: "faultRun", ...line, strength: 0.6, last: false })).toEqual(["split"]);
		// (Not a blast's air, nor a fist.)
		expect(heard(sim, [hit("fault")])[0]?.name).toBe("heaved");
	});

	it("a thunderclap from the air is heard twice: as it goes off, and as it comes down on the street", async () => {
		const sim = await fight();
		const names = (e: object) => heard(sim, [{ tick: 0, who: 1, ...e } as SimEvent]).map((c) => c.name);
		const way = { point: HERE, dirX: 1, dirZ: 0 };
		expect(names({ type: "clap", ...way, power: 0.2, reach: 8, speed: 28, height: 2, down: 0.8 })[0]).toBe(
			"thunderclap",
		);
		expect(names({ type: "clapLands", ...way, strength: 0.4 })).toEqual(["comesDown"]);
	});

	it("a scarf is cloth: wound up, let fly, round them or cracked on nothing, and their heels dug in", async () => {
		const sim = await fight();
		const names = (e: object) => heard(sim, [{ tick: 0, who: 1, ...e } as SimEvent]).map((c) => c.name);
		expect(names({ type: "clapCharge", what: "lash" })).toEqual(["charge", "windUp"]);
		expect(names({ type: "lash", point: HERE, dirX: 1, dirY: 0, dirZ: 0, reach: 7.6, power: 1 })).toEqual(["lashed"]);
		// (Not a fist landing: it's only wrapped round them.)
		expect(heard(sim, [hit("lash")])[0]?.name).toBe("wrapped");
		const end = (how: string) => names({ type: "lashEnd", how, point: HERE, far: 6 });
		expect([end("guard"), end("air"), end("solid")]).toEqual([["wrapped"], ["snapped"], ["snapped"]]);
		// (The other one's heels: whoever was hauled in.)
		expect(names({ type: "lashHauled", victim: 0, point: HERE, short: false })).toEqual(["dugIn"]);
	});

	it("a building breaks in the sound of what it's made of, with glass only where there was some", async () => {
		const sim = await fight();
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		const seen = new Map<string, boolean>();
		const rng = { range: (a: number, b: number) => (a + b) / 2 } as never;
		for (const [s, building] of d.structures.entries()) {
			const first = d.structures.slice(0, s).reduce((n, b) => n + b.chunks.length, 0);
			for (const kind of ["wall", "window", "partition", "roof"] as const) {
				const k = building.chunks.findIndex((c, i) => c.kind === kind && d.state(first + i) === INTACT);
				if (k < 0) continue;
				const at = building.chunks[k]?.center as { x: number; y: number; z: number };
				// (Just the one, from straight above or in front of it.)
				if (d.smash(at, { x: 0, y: kind === "roof" ? -1 : 0, z: kind === "roof" ? 0 : 1 }, 30, rng, 0.05) === 0)
					continue;
				const { made, glass } = d.went();
				seen.set(`${building.palette} ${kind}: ${made}`, glass);
			}
		}
		const said = [...seen].map(([k, glass]) => `${k}${glass ? " with glass" : ""}`);
		expect(said).toContain("brick wall: brick");
		expect(said).toContain("concrete wall: concrete");
		expect(said).toContain("stucco wall: plaster");
		expect(said).toContain("glass wall: glass with glass");
		expect(said).toContain("brick window: glass with glass");
		expect(said).toContain("brick partition: plaster");
		expect(said).toContain("brick roof: concrete");
		// And the synth is asked for it: one sound for the wall, and glass with it only if some went.
		const smash = (made: "brick" | "wood", glass: boolean, chunks: number): SimEvent => ({
			type: "smash",
			tick: 0,
			point: HERE,
			strength: chunks ? 0.8 : 0.15,
			chunks,
			made,
			glass,
			by: 0,
		});
		const materials = (e: SimEvent) => heard(sim, [e]).map((c) => `${c.name} ${c.args[1]} ${c.args[3]}`);
		expect(materials(smash("brick", false, 5))).toEqual(["material brick true"]);
		expect(materials(smash("brick", true, 5))).toEqual(["material brick true", "material glass undefined"]);
		expect(materials(smash("wood", false, 0))).toEqual(["material wood false"]);
	});

	it("what comes off the outside of a building is heard for what it is: knocked off, on somebody, and landing", async () => {
		const sim = await fight();
		const land = (made: "tin" | "canvas" | "wood", strength: number): SimEvent => ({
			...{ type: "fittingLand", tick: 0, point: HERE, made, strength, by: 0 },
		});
		const named = (e: SimEvent) => heard(sim, [e]).map((c) => [c.name, ...(c.name === "material" ? [c.args[1]] : [])]);
		for (const made of ["tin", "canvas", "wood"] as const) {
			expect(named(land(made, 0.3)), made).toEqual([["thud"], ["material", made]]);
			// (On somebody: a knock, and the thing; never falling masonry.)
			const on = { ...hit("debris"), made } as SimEvent;
			expect(named(on), made).toContainEqual(["material", made]);
			expect(named(on).flat(), made).not.toContain("masonry");
			const off = {
				type: "smash",
				tick: 0,
				point: HERE,
				strength: 0.15,
				chunks: 0,
				made,
				glass: false,
				by: 0,
			} as SimEvent;
			expect(named(off), made).toEqual([["material", made]]);
		}
		// The harder, the louder.
		const loud = (s: number) =>
			heard(sim, [land("tin", s)]).map((c) => c.args[c.name === "material" ? 2 : 1] as number);
		const [soft, hard] = [loud(0.15), loud(0.9)];
		for (const [k, v] of hard.entries()) expect(v).toBeGreaterThan(1.5 * (soft[k] as number));
	});

	it("a manhole cover is iron: prised up, spinning as it goes, ringing as it stops a blow, and rattling down", async () => {
		const sim = await fight();
		const props = sim.props as NonNullable<Sim["props"]>;
		let cover = 0;
		while (props.kind(cover) !== "cover") cover++;
		const named = (e: object) =>
			heard(sim, [{ tick: 0, prop: cover, point: HERE, ...e } as SimEvent]).map((c) => c.name);
		expect(named({ type: "propLift", who: 0 })).toContain("prised");
		expect(named({ type: "propThrow", who: 0 })).toContain("spins");
		expect(named({ type: "propLand", strength: 0.5, by: 0 })).toContain("lid");
		const stopped = { type: "block", attacker: 1, victim: 0, move: "cross", strength: 0.5, gone: 0 };
		expect(named({ ...stopped, shield: true })).toContain("iron");
		expect(named(stopped)).not.toContain("iron");
	});

	it("live cable has a sound of its own: the box going off, and somebody with it going through them", async () => {
		const sim = await fight();
		const first = (e: SimEvent) => heard(sim, [e])[0]?.name;
		expect(first({ type: "shock", tick: 0, prop: 0, point: HERE, radius: 2, by: 0 })).toBe("shock");
		expect(first(hit("shock"))).toBe("jolted");
	});

	it("a car somebody drives off in is a car: started, off, sounding its horn, stopped short, parked, and its door", async () => {
		const sim = await fight();
		const props = sim.props as NonNullable<Sim["props"]>;
		const g = sim.getaway;
		if (!g) throw new Error("nobody's in a car");
		const told = (how: string) => heard(sim, [{ type: "getaway", tick: 0, prop: g.car, how, point: HERE } as SimEvent]);
		const names = ["starts", "goes", "waits", "stops", "there", "out"].map((how) => told(how).map((c) => c.name));
		expect(names).toEqual([["starter"], ["tyres"], ["horn"], ["tyres"], ["switchedOff"], ["carDoor"]]);
		// (Stopped short it's all four of them, and louder.)
		const [goes, stops] = ["goes", "stops"].map((how) => told(how)[0]?.args[1] as number) as [number, number];
		expect(stops).toBeGreaterThan(2 * goes);
		// Nobody sits there with its alarm going, where a parked one's does.
		const ringing = (prop: number) => {
			const sfx = new Sfx(new EventTarget() as unknown as Window);
			sfx.record(() => 0);
			const hard = { type: "propHit", tick: 0, prop, point: HERE, strength: 0.8, broke: false, by: 0 };
			sfx.handle([hard as unknown as SimEvent], sim, locate);
			return (sfx as unknown as { alarms: unknown[] }).alarms.length;
		};
		let parked = 0;
		while (props.kind(parked) !== "car" || parked === g.car) parked++;
		expect([ringing(g.car), ringing(parked)]).toEqual([0, 1]);
	});

	it("walking into a room's furniture is the furniture, not masonry", async () => {
		const sim = await fight();
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		const rng = { range: (a: number, b: number) => (a + b) / 2 } as never;
		const still = { x: 0, y: 0, z: 0 };
		const found = new Map<string, string>();
		for (const building of d.structures) {
			for (const c of building.chunks) {
				if (c.kind !== "fitting" || !c.fitting || found.has(c.fitting)) continue;
				// (Stood right in the middle of it, and no wider than it.)
				const feet = { x: c.center.x, y: c.center.y - c.half.y + 0.01, z: c.center.z };
				if (d.knock(feet, c.half.y, 0.01, still, rng) === 1) found.set(c.fitting, d.went().made);
			}
		}
		expect(Object.fromEntries(found)).toMatchObject({ chair: "wood", table: "wood", sofa: "soft", fridge: "metal" });
	});
});

describe("what the player's told by ear", () => {
	/** As much of a fight as the cues look at: player 1's own state, set by the test. */
	function stage() {
		const me = {
			hp: 1000,
			def: { maxHp: 1000 },
			super: 0,
			superRest: 0,
			tearRest: 0,
			clapRest: 0,
			action: { kind: "free" },
			koed: false,
		};
		const foe = { ...me, action: { kind: "free" } };
		const sim = { tick: 0, rules: { freeSuper: false }, fighters: [me, foe] };
		const cues = new Cues();
		const got: { cue: Cue; at: number }[] = [];
		/** So many seconds of it, the clock at so much (null: none). */
		const run = (seconds: number, clock: (t: number) => number | null = () => null) => {
			for (let i = 0; i < Math.round(seconds * 60); i++) {
				sim.tick++;
				const cue = cues.frame(sim as unknown as Sim, 1 / 60, clock(i / 60));
				if (cue) got.push({ cue, at: sim.tick / 60 });
			}
		};
		return { me, foe, sim, cues, got, run, names: () => got.map((g) => g.cue) };
	}

	it("a power back, the super there, dazed, and a parry that missed: once each, as it happens", () => {
		const { me, foe, sim, got, run, names } = stage();
		run(1);
		expect(got).toEqual([]);
		me.tearRest = sim.tick + 60;
		run(3);
		me.clapRest = sim.tick + 60;
		run(3);
		me.super = 1;
		run(3);
		// (Used, it's gone; and full again with it still resting is not there yet.)
		me.super = 0;
		me.superRest = sim.tick + 120;
		run(1);
		me.super = 1;
		run(3);
		me.action = { kind: "stunned" };
		run(2);
		me.action = { kind: "free" };
		run(1);
		me.action = { kind: "parryWhiff" };
		run(0.3);
		me.action = { kind: "free" };
		run(1);
		expect(names()).toEqual(["tear", "clap", "super", "super", "dazed", "missed"]);
		// The other's are nothing to them.
		foe.super = 1;
		foe.action = { kind: "stunned" };
		foe.hp = 10;
		run(3);
		expect(got.length).toBe(6);
	});

	it("never two within half a second, and those that wait too long are let go", () => {
		const { me, sim, got, run, names } = stage();
		run(0.1);
		for (const rest of ["tearRest", "clapRest", "superRest"] as const) me[rest] = sim.tick + 30;
		run(0.1);
		me.super = 1;
		run(5);
		expect(names()).toEqual(["super", "tear", "clap"]);
		for (const [i, g] of got.entries())
			if (i > 0) expect(g.at - (got[i - 1]?.at ?? 0)).toBeGreaterThanOrEqual(CUES.apart - 1e-6);
	});

	it("a press that comes to nothing, at once or not at all", () => {
		const { me, cues, got, run, names } = stage();
		run(1);
		cues.refuse();
		run(1 / 60);
		expect(names()).toEqual(["refused"]);
		run(2);
		// Pressed again and again, it's no more often than any other two; and one that would be late isn't heard.
		for (let i = 0; i < 12; i++) {
			cues.refuse();
			run(0.1);
		}
		run(3);
		const at = got.map((g) => g.at);
		for (const [i, t] of at.entries())
			if (i > 0) expect(t - (at[i - 1] ?? 0)).toBeGreaterThanOrEqual(CUES.apart - 1e-6);
		expect(new Set(names())).toEqual(new Set(["refused"]));
		expect(got.length).toBeGreaterThanOrEqual(3);
		const before = got.length;
		me.action = { kind: "stunned" };
		run(1 / 60);
		cues.refuse();
		run(3);
		expect(names().slice(before)).toEqual(["dazed"]);
	});

	it("the clock's last ten seconds, a tick each, higher over the last three", () => {
		const { me, run, names, got } = stage();
		me.hp = 100;
		run(14, (t) => Math.max(0, Math.ceil(12 - t)));
		const clock = got.filter((g) => g.cue === "tick" || g.cue === "last");
		expect(clock.map((g) => g.cue)).toEqual([...Array(7).fill("tick"), ...Array(3).fill("last")]);
		for (const [i, g] of clock.entries()) if (i > 0) expect(g.at - (clock[i - 1]?.at ?? 0)).toBeCloseTo(1);
		expect(names()).toContain("heart");
	});

	it("with two people playing at the one pair of speakers, only what's as much for one as for the other", () => {
		const { me, foe, sim, cues } = stage();
		const got: Cue[] = [];
		const run = (seconds: number, clock: (t: number) => number | null = () => null) => {
			for (let i = 0; i < Math.round(seconds * 60); i++) {
				sim.tick++;
				const cue = cues.frame(sim as unknown as Sim, 1 / 60, clock(i / 60), true);
				if (cue) got.push(cue);
			}
		};
		run(1);
		for (const f of [me, foe]) {
			f.tearRest = sim.tick + 30;
			f.super = 1;
			f.action = { kind: "stunned" };
			f.hp = 100;
		}
		run(4);
		expect(got).toEqual([]);
		cues.refuse();
		run(1);
		run(14, (t) => Math.max(0, Math.ceil(12 - t)));
		expect(got).toEqual(["refused", ...Array(7).fill("tick"), ...Array(3).fill("last")]);
	});

	it("their heart, once they've little left, quicker the less it is; and nothing once it's over", () => {
		const { me, run, got } = stage();
		me.hp = 310;
		run(5);
		expect(got).toEqual([]);
		me.hp = 290;
		run(12);
		const slow = got.length;
		me.hp = 20;
		run(12);
		const fast = got.length - slow;
		expect(slow).toBeGreaterThan(8);
		expect(fast).toBeGreaterThan(slow + 3);
		expect(new Set(got.map((g) => g.cue))).toEqual(new Set(["heart"]));
		me.koed = true;
		run(5);
		expect(got.length).toBe(slow + fast);
	});
});
