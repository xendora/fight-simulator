import { afterEach, describe, expect, it } from "vitest";
import { FLOOR_LAYOUT, FloorDamage } from "../src/anim/floorDamage";
import { strideAt } from "../src/anim/gait";
import { Paving, type StoneKind } from "../src/anim/paving";
import { DAMAGE_GRID, PavingDamage, STAGE } from "../src/anim/pavingDamage";
import { Terrain } from "../src/anim/terrain";
import { Sfx } from "../src/audio/sfx";
import { type Footfall, type Ground, TREADS, type Underfoot } from "../src/audio/steps";
import { Synth } from "../src/audio/synth";
import { testArena } from "../src/content/arena";
import { type CityDef, cityArena, footprints, type StructureDef } from "../src/content/city";
import { bodyScale, heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { type Spot, Underfeet } from "../src/render/underfoot";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { fakeAudio, type Made } from "./support/audio";
import { DrawnPair } from "./support/drawn";

/** Getting about, as it's heard: footsteps by what's underfoot, a run up a wall, a jump's cloth, a cape at speed. */

const GROUNDS = Object.keys(TREADS) as Ground[];
const HERE = { pan: 0, level: 1 };

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** One of the synth's recipes, as what it would have played. */
function recipe(make: (s: Synth) => void) {
	const { ctx, made } = fakeAudio(48000);
	const out = ctx.createGain();
	const synth = new Synth(ctx as unknown as BaseAudioContext, out as unknown as AudioNode);
	const before = made.length;
	make(synth);
	const mine = made.slice(before);
	const bursts = mine.filter((m) => m.kind === "BiquadFilter");
	const from = (m: Made, param: string) => m.params[param]?.moves[0]?.to ?? 0;
	/** How loud what's made of it gets (the gain it goes into). */
	const loud = (m: Made) => {
		const gain = m.to[0] as Made;
		return Math.max(...(gain.params.gain?.moves ?? []).map((x) => x.to));
	};
	const sounding = mine.filter((m) => m.started !== null);
	return {
		bands: bursts.map((m) => ({ hz: from(m, "frequency"), loud: loud(m) })),
		tones: mine.filter((m) => m.kind === "Oscillator").map((m) => from(m, "frequency")),
		sources: sounding.length,
		over: Math.max(...sounding.map((m) => m.stopped ?? Number.POSITIVE_INFINITY)),
	};
}

const step = (foot: Partial<Underfoot> = {}, heavy = 0, pace = 0.6) =>
	recipe((s) => s.step(HERE, heavy, { on: "flag", broken: 0, wet: 0, ...foot }, pace));

const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
const many = <T>(n: number, one: () => T) => Array.from({ length: n }, one);

describe("a footstep", () => {
	it("is a sound of its own on each ground", () => {
		// (How unlike is measured where there's something to hear; here, that the parts of one are never near all three
		// of another's: an octave off between them, at the least.)
		for (const [i, a] of GROUNDS.entries())
			for (const b of GROUNDS.slice(i + 1)) {
				const [x, y] = [TREADS[a], TREADS[b]];
				const off = ([p, q]: readonly [number, number]) => Math.abs(Math.log2(p / q));
				const apart = off([x.heel[0], y.heel[0]]) + off([x.sole[0], y.sole[0]]) + off([x.knock[0], y.knock[0]]);
				expect(apart, `${a} and ${b}`).toBeGreaterThan(1);
			}
	});

	it("is never the same twice, and is soon over", () => {
		for (const on of GROUNDS) {
			const all = many(20, () => step({ on, broken: 1, wet: 1 }));
			expect(new Set(all.map((s) => s.bands[0]?.hz)).size, on).toBe(20);
			expect(new Set(all.map((s) => s.bands[0]?.loud)).size, on).toBe(20);
			for (const s of all) expect(s.over).toBeLessThan(0.35);
		}
	});

	it("crunches on broken ground and splashes in the wet, which both take the hardness off the heel", () => {
		const whole = many(20, () => step());
		const broken = many(20, () => step({ broken: 1 }));
		const wet = many(20, () => step({ wet: 1 }));
		for (const s of whole) expect(s.bands).toHaveLength(2);
		// (Pieces going underfoot, one after another, and a bigger one among them.)
		for (const s of broken) expect(s.bands.length).toBeGreaterThanOrEqual(6);
		for (const s of wet) expect(Math.max(...s.bands.map((b) => b.hz))).toBeGreaterThan(5000);
		const heel = (l: typeof whole) => mean(l.map((s) => s.bands[0]?.loud ?? 0));
		expect(heel(broken)).toBeLessThan(0.4 * heel(whole));
		expect(heel(wet)).toBeLessThan(0.4 * heel(whole));
	});

	it("is lower and louder under a heavier body, and louder at a run", () => {
		const heel = (heavy: number, pace: number) => {
			const all = many(60, () => step({}, heavy, pace).bands[0] as { hz: number; loud: number });
			return { hz: mean(all.map((b) => b.hz)), loud: mean(all.map((b) => b.loud)) };
		};
		const [light, heavy, walking] = [heel(0, 0.6), heel(1, 0.6), heel(0, 0.1)];
		expect(heavy.hz).toBeLessThan(0.92 * light.hz);
		expect(heavy.loud).toBeGreaterThan(1.3 * light.loud);
		expect(light.loud).toBeGreaterThan(1.15 * walking.loud);
	});
});

/** What a fight's feet would have been heard to do, a frame at a time, with the first player played by a script. */
async function heard(
	arena: ReturnType<typeof testArena>,
	ticks: number,
	script: (t: number, sim: Sim) => InputFrame,
	each?: (sim: Sim, sfx: Sfx, t: number) => void,
) {
	const sim = await Sim.create({ arena, fighters: [heroes()[0], heroes()[1]] });
	sims.push(sim);
	const sfx = new Sfx(new EventTarget() as unknown as Window);
	const drawn = new DrawnPair(sim, arena);
	const said: (Footfall & { t: number })[] = [];
	const { feet } = sfx as unknown as { feet: { frame: (sim: Sim, dt: number) => readonly Footfall[] } };
	const frame = feet.frame.bind(feet);
	let t = 0;
	feet.frame = (...args) => {
		const now = frame(...args);
		said.push(...now.filter((s) => s.who === 0).map((s) => ({ ...s, t })));
		return now;
	};
	const locate = () => HERE;
	for (; t < ticks; t++) {
		sim.step([script(t, sim), NEUTRAL]);
		drawn.pose();
		sfx.update(sim, 1 / 60, locate, undefined, drawn.steps());
		each?.(sim, sfx, t);
	}
	const of = (what: Footfall["what"]) => said.filter((s) => s.what === what);
	return { sim, sfx, of, said };
}

/** Player 1 with room to run along +x, the other well out of the way. */
const field = () => {
	const arena = testArena();
	arena.spawns = [
		{ x: -26, y: 0, z: 0 },
		{ x: 10, y: 0, z: 20 },
	];
	return arena;
};

describe("feet", () => {
	it("are heard as often as they come down: at a run, and further between in a sprint", async () => {
		const scale = bodyScale(heroes()[0]);
		const gone = async (sprint: boolean) => {
			const at: number[] = [];
			const { of } = await heard(
				field(),
				150,
				(t) => (t < 20 ? NEUTRAL : makeInput(1, 0, sprint && t >= 30 ? Button.Dodge : 0)),
				(sim, _, t) => at.push(t < 90 ? 0 : (sim.fighters[0].pos.x ?? 0)),
			);
			const steps = of("step").filter((s) => s.t >= 90).length;
			return { each: ((at.at(-1) as number) - (at[90] as number)) / steps, hard: of("step").at(-1)?.hard ?? 0 };
		};
		const [run, sprint] = [await gone(false), await gone(true)];
		// (As the run is drawn: two steps to a stride, whose length goes with how fast they're going.)
		const { runSpeed, look } = heroes()[0];
		const stepAt = (speed: number) => (strideAt(speed / scale, look.motion) * scale) / 2;
		expect(run.each).toBeGreaterThan(0.8 * stepAt(runSpeed));
		expect(run.each).toBeLessThan(1.25 * stepAt(runSpeed));
		expect(sprint.each).toBeGreaterThan(1.15 * run.each);
		expect(sprint.hard).toBeGreaterThan(0.9);
		expect(run.hard).toBeGreaterThan(0.6);
		expect(run.hard).toBeLessThan(0.8);
	});

	it("aren't heard standing still, and are heard to leave the ground and come down again", async () => {
		const { of } = await heard(field(), 260, (t) => (t >= 60 && t < 64 ? makeInput(0, 0, Button.Jump) : NEUTRAL));
		expect(of("step")).toHaveLength(0);
		expect(of("jump")).toHaveLength(1);
		expect(of("land")).toHaveLength(1);
		expect(of("land")[0]?.t).toBeGreaterThan(of("jump")[0]?.t as number);
	});

	it("scrape up a wall", async () => {
		const arena = cityArena();
		arena.crowd = 0;
		arena.spawns = [
			{ x: 12.6, y: 0, z: -19 },
			{ x: -5, y: 0, z: 5 },
		];
		let up = 0;
		const { of } = await heard(
			arena,
			90,
			(t) => (t < 10 ? NEUTRAL : makeInput(1, 0, t >= 30 && t < 33 ? Button.Jump : 0)),
			(sim) => {
				if (sim.fighters[0].wallRun) up++;
			},
		);
		// (Ten metres a second, and a scrape every metre and a bit.)
		expect(up).toBeGreaterThan(25);
		expect(of("climb").length).toBeGreaterThan(up / 12);
		expect(of("climb").length).toBeLessThan(up / 5);
		for (const s of of("climb")) expect(s.t).toBeGreaterThan(30);
	});

	it("are on whatever the view says is there: asked once a step and no oftener, and in a film the same", async () => {
		const arena = field();
		const sim = await Sim.create({ arena });
		sims.push(sim);
		const drawn = new DrawnPair(sim, arena);
		const sfx = new Sfx(new EventTarget() as unknown as Window);
		const asked: { x: number; y: number }[] = [];
		const setts: Underfoot = { on: "sett", broken: 0, wet: 1 };
		sfx.record(() => 0);
		for (let t = 0; t < 120; t++) {
			sim.step([makeInput(1, 0, t === 60 ? Button.Jump : 0), NEUTRAL]);
			drawn.pose();
			sfx.update(
				sim,
				1 / 60,
				() => HERE,
				undefined,
				drawn.steps(),
				(p) => {
					asked.push({ x: p.x, y: p.y });
					return setts;
				},
			);
		}
		const calls = sfx.stopRecording(2)?.calls ?? [];
		const feet = calls.filter((c) => c.name === "step" || c.name === "touchdown");
		expect(feet.filter((c) => c.name === "step").length).toBeGreaterThan(4);
		expect(feet.filter((c) => c.name === "touchdown")).toHaveLength(1);
		for (const c of feet) expect(c.args[2]).toEqual(setts);
		expect(asked).toHaveLength(feet.length);
		for (const p of asked) expect(Math.abs(p.y)).toBeLessThan(0.2);
		expect(calls.filter((c) => c.name === "cloth")).toHaveLength(1);
	});
});

describe("a cape", () => {
	it("is heard in a sprint and not standing, hardly at a run; and it stops with the fight", async () => {
		const levels: number[] = [];
		const { sim, sfx } = await heard(
			field(),
			150,
			(t) => (t < 20 ? NEUTRAL : makeInput(1, 0, t >= 80 ? Button.Dodge : 0)),
			(_, s) => levels.push(s.around.cape.level),
		);
		expect(Math.max(...levels.slice(0, 20))).toBe(0);
		expect(Math.max(...levels.slice(40, 80))).toBeLessThan(0.25);
		expect(levels.at(-1)).toBeGreaterThan(0.6);
		sfx.update(sim, 0, () => HERE);
		expect(sfx.around.cape.level).toBe(0);
		// Without one there's nothing to hear.
		const [me] = sim.fighters;
		Object.assign(me, { def: { ...me.def, look: { ...me.def.look, cape: undefined } } });
		sfx.update(sim, 1 / 60, () => HERE);
		expect(sfx.around.cape.level).toBe(0);
	});
});

describe("what's underfoot", () => {
	const city = cityArena();
	const paving = new Paving(city);
	const spot = (of: Partial<Spot> = {}): Spot => ({
		prop: null,
		rubble: false,
		height: 0,
		stones: null,
		floors: null,
		wet: 0,
		...of,
	});
	const underfeet = (place: CityDef | null = city) => {
		const u = new Underfeet();
		u.bind(place);
		return u;
	};
	/** Somewhere laid with a kind of stone. */
	const laid = (kind: StoneKind) => {
		for (let x = -26; x < 26; x += 0.7)
			for (let z = -26; z < 26; z += 0.7) if (paving.kindAt(x, z) === kind) return { x, y: 0, z };
		throw new Error(`no ${kind}`);
	};
	const homes = city.structures.filter((s) => s.inside && !s.open);
	/** On a storey's floor, off the middle of a building (clear of the stairwell or not: it's the height that says). */
	const onFloor = (s: StructureDef, storey: number) => ({
		x: s.center.x + 0.3,
		y: s.inside?.floors[storey] as number,
		z: s.center.z + 0.3,
	});

	it("is setts in the road and flags on the pavement, the plaza and the kerbs", () => {
		const u = underfeet();
		expect(u.at(laid("sett"), spot()).on).toBe("sett");
		for (const kind of ["flag", "plaza", "kerb"] as const) expect(u.at(laid(kind), spot()).on).toBe("flag");
	});

	it("is each building's own floor, on every storey, dry in the rain; and its roof, which isn't", () => {
		const u = underfeet();
		const kinds = new Set<Ground>();
		for (const s of homes) {
			for (const [k] of (s.inside?.floors ?? []).entries()) {
				const there = u.at(onFloor(s, k), spot({ wet: 1 }));
				expect(there, `${s.name}, storey ${k}`).toEqual({ on: FLOOR_LAYOUT[s.use].kind, broken: 0, wet: 0 });
				kinds.add(there.on);
			}
			const roof = { ...onFloor(s, 0), y: s.height };
			expect(u.at(roof, spot({ wet: 1 })), s.name).toEqual({ on: "slab", broken: 0, wet: 1 });
		}
		expect(kinds.size).toBeGreaterThanOrEqual(3);
	});

	it("is earth out on the plain, and whatever a car, a crate or a bench is made of on top of one", () => {
		expect(underfeet(plainArena()).at({ x: 3, y: 0, z: 4 }, spot()).on).toBe("earth");
		const u = underfeet();
		const up = { ...laid("sett"), y: 1.4 };
		expect(u.at(up, spot({ prop: "metal" })).on).toBe("metal");
		expect(u.at(up, spot({ prop: "wood" })).on).toBe("boards");
	});

	it("is broken where the fight has broken it, or left its rubble, and wet in the rain", () => {
		const u = underfeet();
		const road = laid("sett");
		expect(u.at(road, spot({ wet: 1 }))).toEqual({ on: "sett", broken: 0, wet: 1 });
		expect(u.at(road, spot({ rubble: true })).broken).toBeGreaterThan(0.5);
		expect(u.at(road, spot({ height: -0.2 })).broken).toBeGreaterThan(0.5);
		// A stomp's worth of a hit: the stones there broken, and where one's gone, what it was laid on.
		const terrain = new Terrain(city.halfSize, footprints(city.structures));
		const stones = new PavingDamage(paving, terrain, undefined, footprints(city.structures));
		stones.hit(road.x, road.z, 1.6, 1);
		const seen = new Set<string>();
		for (let dx = -2; dx <= 2; dx += 0.1) {
			const p = { x: road.x + dx, y: 0, z: road.z };
			const state = stones.stateAt(p.x, p.z);
			const there = u.at(p, spot({ stones }));
			if (state?.stage === STAGE.gone) expect(there.on).toBe("earth");
			else expect(there.on).not.toBe("earth");
			if (state && state.stage !== STAGE.place) expect(there.broken).toBeGreaterThan(0.4);
			if (!state) expect(there.broken).toBe(0);
			seen.add(`${state?.stage}`);
		}
		expect(seen.size).toBeGreaterThan(2);
	});

	it("is broken indoors by the same rule, upstairs and down", () => {
		const n = DAMAGE_GRID.size;
		const floors = new FloorDamage(city.structures, { data: new Uint8Array(n * n * 4), version: 0 }, () => true);
		const u = underfeet();
		const tall = homes.find((s) => (s.inside?.floors.length ?? 0) > 1) as StructureDef;
		for (const storey of [0, 1]) {
			const p = onFloor(tall, storey);
			expect(u.at(p, spot({ floors })).broken).toBe(0);
			floors.hit(p.x, p.y, p.z, 1.5, 1);
			expect(u.at(p, spot({ floors })).broken).toBeGreaterThan(0.4);
		}
	});
});
