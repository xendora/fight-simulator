import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { DAMAGE, units } from "../src/content/damage";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { SUPER } from "../src/content/grabs";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { LESSONS, wordsOf } from "../src/content/lessons";
import { MOVESETS } from "../src/content/moves";
import { CLAP, FAULT, GATHER, LASH, OWN_POWER, POWER_KINDS, POWER_NAMES, range } from "../src/content/power";
import type { PropDef } from "../src/content/props";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, movedBy, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { type Rules, Sim } from "../src/sim/sim";
import { waveLeft } from "../src/sim/wave";
import { refusal } from "../src/ui/callouts";
import { moveListHtml } from "../src/ui/hud";
import { WHOLE_ROUNDS } from "./support/limits";

/**
 * The Clap button is a power of each hero's own (see OWN_POWER), used the same way whoever's it is. (Kestrel's is the
 * thunderclap: the rest of its rules are in clap.test.ts.)
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

type Script = (t: number) => InputFrame;
const idle: Script = () => NEUTRAL;

/** Two of them `gap` metres apart on open ground, the first at −x facing the other. */
async function meet(
	first: FighterDef,
	second: FighterDef,
	gap: number,
	rules: Partial<Rules> = {},
	seed = 1,
): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena, fighters: [first, second], rules, seed });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

function run(sim: Sim, ticks: number, p1: Script, p2: Script = idle, each?: (t: number) => void): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), p2(t)]);
		events.push(...sim.drainEvents());
		each?.(t);
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** The button held for so many ticks (1: a tap). */
const hold =
	(held: number): Script =>
	(t) =>
		t < held ? makeInput(0, 0, Button.Clap) : NEUTRAL;
/** Long enough to hold one to full power (it goes off by itself). */
const FULL = GATHER.startup + GATHER.max + 10;
const [KESTREL, BASALT, VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];
/** The hero after this one in the list. */
const other = (def: FighterDef) => {
	const all = heroes();
	return all[(all.findIndex((h) => h.name === def.name) + 1) % all.length] as FighterDef;
};

describe("a hero's own power", () => {
	it("goes by their set of moves, a named opponent's by the body they're built on", () => {
		expect(Object.keys(OWN_POWER).sort()).toEqual([...MOVESETS].sort());
		// (None there is that nobody has.)
		expect(new Set(Object.values(OWN_POWER))).toEqual(new Set(POWER_KINDS));
		const all = heroes();
		for (const o of ROSTER) {
			const body = all[o.body] as FighterDef;
			expect(OWN_POWER[opponentDef(o).moveset], o.name).toBe(OWN_POWER[body.moveset]);
		}
	});

	it("is pressed, gathered and let go the same way whoever's it is, and rests as long", async () => {
		for (const def of heroes()) {
			const kind = OWN_POWER[def.moveset];
			for (const [held, power] of [
				[1, 0],
				[GATHER.startup + GATHER.max / 2, 0.5],
				// (Held on past full power, it goes off by itself.)
				[GATHER.startup + GATHER.max + 30, 1],
			] as const) {
				const sim = await meet(def, other(def), 11);
				const me = sim.fighters[0];
				const from = sim.tick;
				let went = -1;
				const at: number[] = [];
				const events = run(sim, 100, hold(held), idle, (t) => {
					if (me.action.kind === kind) at.push(t);
					if (went < 0 && me.action.kind === kind && me.action.power !== undefined) went = t;
				});
				const what = `${def.name}, held ${held}`;
				expect(of(events, "clapStart"), what).toEqual([expect.objectContaining({ who: 0, what: kind, tick: from })]);
				expect(of(events, "clapCharge"), what).toHaveLength(power > 0 ? 1 : 0);
				// (Into it, held there for as long as the button is, and it's on its way.)
				expect(at[0], what).toBe(0);
				expect(went, what).toBe(GATHER.startup + Math.round(power * GATHER.max));
				const gone = of(events, kind);
				expect(gone, what).toHaveLength(1);
				expect(gone[0]?.power, what).toBeCloseTo(power, 1);
				// The next: not for as long as it rests, and then there it is.
				const rests = me.clapRest - (gone[0]?.tick ?? 0);
				expect(rests, what).toBeGreaterThan(GATHER.rest - 3);
				expect(rests, what).toBeLessThan(GATHER.rest + 3);
			}
		}
	});

	it("knocked out of it before it goes off, they wait a while for the next, and not as long", async () => {
		for (const def of heroes()) {
			const sim = await meet(def, other(def), 1.1);
			const me = sim.fighters[0];
			const from = sim.tick;
			const events = run(sim, 60, hold(60), (t) => (t === 8 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
			expect(of(events, "hit").length, def.name).toBeGreaterThan(0);
			expect(of(events, OWN_POWER[def.moveset]), def.name).toHaveLength(0);
			expect(me.clapRest, def.name).toBe(from + GATHER.spoiled);
		}
	});

	it("says whose it is wherever it's named", () => {
		const lesson = LESSONS.find((l) => l.check === "clap");
		if (!lesson) throw new Error("no lesson on it");
		for (const def of heroes()) {
			const { name, short } = POWER_NAMES[OWN_POWER[def.moveset]];
			// The move list: the row for it, and wherever else it comes up.
			const list = moveListHtml(def);
			expect(list, def.name).toContain(`<b>${name}</b>`);
			expect(list, def.name).toContain(`your ${name.toLowerCase()}`);
			for (const [set, power] of Object.entries(OWN_POWER)) {
				const theirs = POWER_NAMES[power].name;
				if (theirs !== name) expect(list, `${def.name}, not ${set}'s`).not.toContain(`<b>${theirs}</b>`);
			}
			// The lesson on it, and why it won't come.
			expect(wordsOf(lesson, def.moveset).title).toBe(name);
			expect(wordsOf(lesson, def.moveset).say).toMatch(/\{Clap\}/);
			const refused = { type: "refused", tick: 1, who: 0, what: "clap", why: "resting", left: 60 } as const;
			expect(refusal(refused, def)).toBe(`${short} is resting`);
			expect(refusal({ ...refused, why: "air" }, def)).toBe(`${short} from the ground`);
			expect(refusal({ ...refused, why: "once" }, def)).toBe(`${short}: once a jump`);
		}
		// (Any other lesson is the same for everybody.)
		const jump = LESSONS.find((l) => l.check === "jump");
		if (jump) expect(wordsOf(jump, "basalt")).toBe(jump);
	});
});

/** The first of them here in the city, facing that way, the other there, nobody else about, and only these things in the street. */
async function inCity(
	first: FighterDef,
	at: readonly [number, number, number],
	facing: number,
	them: readonly [number, number, number],
	props: PropDef[] = [],
): Promise<Sim> {
	const arena = cityArena();
	arena.crowd = 0;
	arena.props = props;
	const sim = await Sim.create({ arena, fighters: [first, other(first)] });
	sims.push(sim);
	for (const [i, [x, y, z]] of [at, them].entries()) {
		const f = sim.fighters[i as 0 | 1];
		f.pos = { x, y: y + 0.02, z };
		f.facing = i === 0 ? facing : facing + Math.PI;
	}
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.fighters[0].facing = facing;
	sim.drainEvents();
	return sim;
}

/** How many chunks stand where they were built, near a place. */
function standing(sim: Sim, at: { x: number; y: number; z: number }, within: number): number {
	const d = sim.destruction;
	if (!d) throw new Error("no buildings");
	let n = 0;
	for (let i = 0; i < d.brickFirst; i++) {
		const c = d.def(i).center;
		if (d.state(i) === INTACT && Math.hypot(c.x - at.x, c.y - at.y, c.z - at.z) < within) n++;
	}
	return n;
}

describe("Basalt's fault line", () => {
	const hits = (events: readonly SimEvent[]) => of(events, "hit").filter((e) => e.move === "fault");

	it("breaks the street in a line at them, further, faster and harder the longer it was held", async () => {
		const worth: number[] = [];
		for (const [held, power, gap] of [
			[1, 0, 3],
			[1, 0, 5.5],
			[FULL, 1, 5.5],
			[FULL, 1, 12],
		] as const) {
			const sim = await meet(BASALT, KESTREL, gap);
			const [me, them] = sim.fighters;
			const events = run(sim, FULL + 90, hold(held));
			const what = `held ${held}, ${gap} m off`;
			const gone = of(events, "fault");
			expect(gone, what).toHaveLength(1);
			const { point, tick, reach, speed } = gone[0] as (typeof gone)[0];
			expect(reach, what).toBeCloseTo(range(FAULT.reach, power), 6);
			// (From under his fists, just in front of him, and straight at them.)
			const from = FAULT.from * bodyScale(BASALT);
			expect(point.x - me.pos.x, what).toBeCloseTo(from, 1);
			const steps = of(events, "faultRun");
			expect(steps.length, what).toBeGreaterThanOrEqual(Math.floor(reach / FAULT.step));
			for (const [i, s] of steps.entries()) {
				expect(Math.abs(s.point.z), what).toBeLessThan(0.05);
				const out = s.point.x - point.x;
				expect(out, what).toBeGreaterThan(i === 0 ? 0 : (steps[i - 1]?.point.x ?? 0) - point.x);
				// (A step at a time, as fast as it goes.)
				expect(((s.tick - tick) / 60) * speed, what).toBeCloseTo(out, -0.5);
				expect(s.last, what).toBe(i === steps.length - 1);
			}
			expect((steps.at(-1)?.point.x ?? 0) - point.x, what).toBeCloseTo(reach, 1);
			// Whoever's on it, once, as it gets to them: straight up, and by how far it had come.
			expect(hits(events), what).toHaveLength(1);
			const hit = hits(events)[0] as (typeof events)[0] & { damage: number; tick: number };
			const d = gap - from;
			expect(hit.tick - tick, what).toBeLessThanOrEqual(Math.ceil((d / speed) * 60));
			expect(hit.tick - tick, what).toBeGreaterThan(((d - 1) / speed) * 60);
			const left = waveLeft(d, reach, FAULT.edge);
			expect(hit.damage, what).toBe(Math.round(units(range(FAULT.damage, power) * left) * BASALT.power));
			expect(Math.abs(them.pos.x - gap / 2), what).toBeLessThan(2);
			worth.push(hit.damage);
		}
		expect(worth[0]).toBeGreaterThan(worth[1] as number);
		expect(worth[2]).toBeGreaterThan((worth[0] as number) * 1.5);
		expect(worth[2]).toBeGreaterThan(worth[3] as number);
		// Past the end of a tap's, there's nothing.
		const far = await meet(BASALT, KESTREL, range(FAULT.reach, 0) + 2.2);
		expect(hits(run(far, 120, hold(1)))).toHaveLength(0);
	});

	it("puts them up in the air with no flip out of it, till something hits them again", async () => {
		const sim = await meet(BASALT, KESTREL, 4);
		const [, them] = sim.fighters;
		them.super = 0;
		let highest = 0;
		const events = run(
			sim,
			75,
			hold(1),
			(t) => makeInput(0, 0, t > 36 && t % 2 ? Button.Dodge : 0),
			() => {
				highest = Math.max(highest, them.pos.y);
			},
		);
		expect(hits(events)).toHaveLength(1);
		expect(highest).toBeGreaterThan(1);
		expect(of(events, "recover").filter((e) => e.how === "flip")).toHaveLength(0);
	});

	it("goes under someone who jumps it: pressed any time in a fifth of a second before it's there", async () => {
		for (const def of [KESTREL, BASALT, VESPER]) {
			const lands = 33;
			for (const [before, clear] of [
				[2, false],
				[5, true],
				[10, true],
				[15, true],
				[20, false],
			] as const) {
				const sim = await meet(BASALT, def, 5);
				const jump: Script = (t) => (t === lands - before ? makeInput(0, 0, Button.Jump) : NEUTRAL);
				const events = run(sim, 80, hold(1), jump);
				const what = `${def.name}, jumping ${before} ticks before`;
				expect(hits(events).length === 0, what).toBe(clear);
				if (clear) expect(sim.fighters[1].hp, what).toBe(def.maxHp);
			}
		}
	});

	it("passes by a dodge, and someone who has stepped off the line; ducking is no good", async () => {
		const lands = 33;
		const caught = async (p2: Script) => hits(run(await meet(BASALT, VESPER, 5), 80, hold(1), p2)).length;
		expect(await caught((t) => (t === lands - 5 ? makeInput(0, 1, Button.Dodge) : NEUTRAL))).toBe(0);
		// (Back along it, too: it's the dodge that's out of its way.)
		expect(await caught((t) => (t === lands - 4 ? makeInput(1, 0, Button.Dodge) : NEUTRAL))).toBe(0);
		expect(await caught((t) => (t > lands - 14 ? makeInput(0, 1, 0) : NEUTRAL))).toBe(0);
		expect(await caught((t) => (t === lands - 5 ? makeInput(0, 0, Button.Dodge) : NEUTRAL))).toBe(1);
	});

	it("a guard holds, lifted a hand's breadth and much the worse for it; all but fully charged, it goes through", async () => {
		const guard: Script = () => makeInput(0, 0, Button.Block);
		const worn: number[] = [];
		for (const def of [KESTREL, BASALT]) {
			const sim = await meet(def, VESPER, 4);
			const them = sim.fighters[1];
			let up = 0;
			const events = run(sim, 90, hold(1), guard, () => {
				up = Math.max(up, them.pos.y);
			});
			const blocked = of(events, "block");
			expect(blocked, def.name).toHaveLength(1);
			expect(blocked[0]?.move).toBe(OWN_POWER[def.moveset]);
			expect(of(events, "hit"), def.name).toHaveLength(0);
			const lost = VESPER.maxHp - them.hp;
			expect(lost).toBeGreaterThan(0);
			expect(lost).toBeLessThan(units(range(FAULT.damage, 0)) * DAMAGE.chip * 1.2);
			if (def === BASALT) {
				expect(up).toBeGreaterThan(0.1);
				expect(up).toBeLessThan(0.4);
				expect(them.action.kind).toBe("guard");
			}
			worn.push(blocked[0]?.gone ?? 0);
		}
		// (Harder on it than a thunderclap worth as much is.)
		expect(worn[1]).toBeGreaterThan(((worn[0] as number) * range(FAULT.damage, 0)) / range(CLAP.damage, 0));
		const through = run(await meet(BASALT, VESPER, 4), FULL + 40, hold(FULL), guard);
		expect(of(through, "guardBreak")).toEqual([expect.objectContaining({ attacker: 0, victim: 1, worn: false })]);
		expect(hits(through)).toHaveLength(1);
	});

	it("ends at the first wall, with a hole in the foot of it, and whoever's behind it is safe", async () => {
		// In the street beside the corner shop (its east wall is at x = −14); the other one inside, just behind it.
		const sim = await inCity(BASALT, [-10.6, 0, -17.2], -Math.PI / 2, [-16, 0, -17.2]);
		const whole = standing(sim, { x: -14, y: 1, z: -17.2 }, 4);
		const events = run(sim, FULL + 40, hold(FULL));
		expect(of(events, "fault")).toHaveLength(1);
		const last = of(events, "faultRun").at(-1);
		expect(last?.last).toBe(true);
		expect(last?.point.x).toBeGreaterThan(-14.2);
		expect(last?.point.x).toBeLessThan(-12.8);
		expect(hits(events)).toHaveLength(0);
		const smashed = of(events, "smash").filter((e) => e.by === 0 && e.chunks > 0);
		expect(smashed.length).toBeGreaterThan(0);
		// (A few of its chunks at the foot: what that leaves hanging comes down after.)
		expect(smashed[0]?.chunks).toBeLessThanOrEqual(8);
		expect(smashed[0]?.point.y).toBeLessThan(1);
		expect(standing(sim, { x: -14, y: 1, z: -17.2 }, 4)).toBeLessThan(whole);
	});

	it("throws up what's light, and heaves a car over it: dented, and still a car", async () => {
		const crate: PropDef = { kind: "crate", at: { x: 3, z: 0 }, yaw: 0 };
		const car: PropDef = { kind: "car", at: { x: 6.4, z: 0 }, yaw: Math.PI / 2 };
		// (Whoever he's after is on past the end of it.)
		const sim = await inCity(BASALT, [0, 0, 0], Math.PI / 2, [15.6, 0, 0], [crate, car]);
		const props = sim.props;
		if (!props) throw new Error("no props");
		const whole = props.health(1);
		const [rested, stood] = [props.position(0).y, props.position(1).y];
		let [crateUp, carUp] = [0, 0];
		let thrown = -1;
		const events = run(sim, FULL + 60, hold(FULL), idle, () => {
			crateUp = Math.max(crateUp, props.position(0).y - rested);
			carUp = Math.max(carUp, props.position(1).y - stood);
			if (props.thrownBy(0) >= 0) thrown = props.thrownBy(0);
		});
		expect(crateUp).toBeGreaterThan(1);
		// (As dangerous as if he'd thrown it by hand.)
		expect(thrown).toBe(0);
		expect(of(events, "propHit").filter((e) => e.prop === 1 && e.by === 0).length).toBeGreaterThan(0);
		expect(carUp).toBeGreaterThan(0.08);
		expect(carUp).toBeLessThan(1);
		expect(props.health(1)).toBeLessThan(whole);
		expect(props.health(1)).toBeGreaterThan(0);
	});

	it("runs along a floor upstairs, and held, takes panels of it down", async () => {
		// Up in the apartments, along the first floor, and through the doorway to where the other one is.
		for (const [held, falls] of [
			[1, false],
			[FULL, true],
		] as const) {
			const sim = await inCity(BASALT, [15.5, 3.4, -17.25], Math.PI / 2, [19.4, 3.4, -17.25]);
			expect(sim.fighters[0].pos.y).toBeGreaterThan(3);
			const near = { x: 18.4, y: 3, z: -17.25 };
			const floor = standing(sim, near, 1.6);
			const events = run(sim, FULL + 60, hold(held));
			expect(of(events, "faultRun").length, `held ${held}`).toBeGreaterThan(2);
			for (const e of of(events, "faultRun")) expect(e.point.y, `held ${held}`).toBeGreaterThan(3);
			expect(hits(events), `held ${held}`).toHaveLength(1);
			expect(standing(sim, near, 1.6) < floor, `held ${held}`).toBe(falls);
		}
	});

	it("replays to the last bit", async () => {
		const played = async () => {
			const crate: PropDef = { kind: "crate", at: { x: 0.4, z: -15.6 }, yaw: 0.3 };
			const sim = await inCity(BASALT, [0, 0, -13], Math.PI, [0.4, 0, -17.5], [crate]);
			const events = run(sim, 200, hold(40));
			return { hash: sim.hash(), events };
		};
		const [a, b] = [await played(), await played()];
		expect(of(a.events, "fault")).toHaveLength(1);
		expect(b.hash).toBe(a.hash);
		expect(b.events).toEqual(a.events);
	});
});

describe("Vesper's undertow", () => {
	const hits = (events: readonly SimEvent[]) => of(events, "hit").filter((e) => e.move === "lash");
	const apart = (sim: Sim) => {
		const [a, b] = sim.fighters;
		return Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
	};
	/** When a tap's gets to somebody so far off: from the press, in ticks. */
	const lands = async (them: FighterDef, gap: number) => {
		const sim = await meet(VESPER, them, gap);
		const from = sim.tick;
		return (hits(run(sim, 60, hold(1)))[0]?.tick ?? Number.NaN) - from;
	};

	it("goes straight out, further the longer it was held, and brings whoever it finds in to her, reeling", async () => {
		for (const [held, power, gap] of [
			[1, 0, 2.5],
			[1, 0, 5],
			[FULL, 1, 5],
			[FULL, 1, 7.8],
		] as const) {
			for (const def of [KESTREL, BASALT]) {
				const sim = await meet(VESPER, def, gap);
				const [me, them] = sim.fighters;
				let reeling = 0;
				const events = run(sim, FULL + 90, hold(held), idle, () => {
					if (them.action.thrownOff && me.action.kind === "free") reeling++;
				});
				const what = `${def.name}, held ${held}, ${gap} m off`;
				const [went] = of(events, "lash");
				expect(of(events, "lash"), what).toHaveLength(1);
				expect(went?.reach, what).toBeCloseTo(range(LASH.reach, power), 6);
				expect(went?.dirX, what).toBeCloseTo(1, 2);
				expect(went?.point.y, what).toBeGreaterThan(1.2);
				// Quick: there before it has been all the way out.
				expect(hits(events), what).toHaveLength(1);
				const [hit] = hits(events);
				expect((hit?.tick ?? 0) - (went?.tick ?? 0), what).toBeLessThanOrEqual(LASH.out);
				// It does little itself...
				expect(hit?.damage, what).toBe(Math.round(units(range(LASH.damage, power)) * VESPER.power));
				expect(hit?.launch, what).toBe(false);
				// ...but there they are, at arm's length, on their feet and open, with her free to do as she likes about it.
				const hauled = of(events, "lashHauled");
				expect(hauled, what).toEqual([expect.objectContaining({ who: 0, victim: 1, short: false })]);
				expect(apart(sim), what).toBeGreaterThan(LASH.haul.to * 0.9);
				expect(apart(sim), what).toBeLessThan(LASH.haul.to * 1.2);
				expect(them.grounded, what).toBe(true);
				expect(reeling, what).toBeGreaterThan(24);
			}
		}
		// Past the end of a tap's, there's nothing; nor well off to one side of the way she faces.
		const far = await meet(VESPER, KESTREL, range(LASH.reach, 0) + 1.6);
		const missed = run(far, 60, hold(1));
		expect(hits(missed)).toHaveLength(0);
		expect(of(missed, "lashEnd").map((e) => e.how)).toEqual(["air"]);
	});

	it("goes over someone ducking, and past a dodge", async () => {
		for (const def of [KESTREL, BASALT, VESPER]) {
			const there = await lands(def, 4);
			expect(there).toBeGreaterThan(LASH.startup + LASH.swing);
			expect(there).toBeLessThan(LASH.startup + LASH.swing + LASH.out);
			for (const [before, clear] of [
				[1, false],
				[4, true],
				[8, true],
				[11, true],
				[18, false],
			] as const) {
				const sim = await meet(VESPER, def, 4);
				const duck: Script = (t) => (t === there - before ? makeInput(0, 0, Button.Dodge) : NEUTRAL);
				const events = run(sim, 60, hold(1), duck);
				const what = `${def.name}, ducking ${before} ticks before`;
				expect(hits(events).length === 0, what).toBe(clear);
				if (clear) {
					expect(of(events, "slip"), what).toEqual([expect.objectContaining({ attacker: 0, who: 1, move: "lash" })]);
					expect(sim.fighters[1].hp, what).toBe(def.maxHp);
				}
			}
			const aside: Script = (t) => (t === there - 5 ? makeInput(0, 1, Button.Dodge) : NEUTRAL);
			expect(hits(run(await meet(VESPER, def, 4), 60, hold(1), aside)), `${def.name}, aside`).toHaveLength(0);
		}
	});

	it("takes someone out of the air: jumping is no way out of it", async () => {
		for (const def of [KESTREL, BASALT]) {
			const sim = await meet(VESPER, def, 4.5);
			const them = sim.fighters[1];
			let height = 0;
			const events = run(
				sim,
				60,
				hold(1),
				(t) => (t < 6 ? makeInput(0, 0, Button.Jump) : NEUTRAL),
				() => {
					if (them.action.hauled !== undefined && !them.grounded) height = Math.max(height, them.pos.y);
				},
			);
			expect(height, def.name).toBeGreaterThan(0.3);
			expect(hits(events), def.name).toHaveLength(1);
			// (Down out of it, and on their feet in front of her.)
			expect(them.grounded, def.name).toBe(true);
			expect(apart(sim), def.name).toBeLessThan(LASH.haul.to * 1.2);
			expect(them.action.kind, def.name).toBe("hitstun");
		}
	});

	it("through a guard it's only a tug: no hurt, half the way, and the worse for it", async () => {
		const guard: Script = () => makeInput(0, 0, Button.Block);
		const sim = await meet(VESPER, BASALT, 5);
		const them = sim.fighters[1];
		const doing = new Set<number | null>();
		const events = run(sim, 45, hold(1), guard, () => {
			if (them.action.hauled !== undefined) doing.add(movedBy(them));
		});
		expect(hits(events)).toHaveLength(0);
		expect(of(events, "block")).toEqual([expect.objectContaining({ move: "lash", victim: 1 })]);
		expect(of(events, "block")[0]?.gone).toBeGreaterThan(0.04);
		expect(them.hp).toBe(BASALT.maxHp);
		expect(them.action.kind).toBe("guard");
		expect(apart(sim)).toBeLessThan(3.6);
		expect(apart(sim)).toBeGreaterThan(2.4);
		// (Whoever they're dragged into on the way, that's her doing.)
		expect([...doing]).toEqual([0]);
		// One that's nearly gone, it goes through, as any blow of hers would.
		const worn = await meet(VESPER, BASALT, 5);
		const through = run(
			worn,
			60,
			(t) => {
				if (t < 6) worn.fighters[1].guardWorn = 1e6;
				return hold(1)(t);
			},
			guard,
		);
		expect(of(through, "guardBreak")).toEqual([expect.objectContaining({ attacker: 0, worn: true })]);
		expect(hits(through)).toHaveLength(1);
		expect(of(through, "lashHauled")).toEqual([expect.objectContaining({ short: false })]);
	});

	it("a guard just in time turns it aside, and leaves her open", async () => {
		const there = await lands(KESTREL, 4);
		for (const before of [1, 4, 7]) {
			const sim = await meet(VESPER, KESTREL, 4);
			const [me, them] = sim.fighters;
			let open = 0;
			const events = run(
				sim,
				90,
				hold(1),
				(t) => (t >= there - before && t < there + 2 ? makeInput(0, 0, Button.Block) : NEUTRAL),
				() => {
					if (me.action.kind === "deflected" && them.action.kind === "free") open++;
				},
			);
			expect(of(events, "parry"), `${before} ticks before`).toEqual([
				expect.objectContaining({ attacker: 0, victim: 1, move: "lash" }),
			]);
			expect(hits(events), `${before} ticks before`).toHaveLength(0);
			expect(of(events, "lashHauled"), `${before} ticks before`).toHaveLength(0);
			expect(them.hp).toBe(KESTREL.maxHp);
			// (For as long as a heavy blow turned aside would.)
			expect(open, `${before} ticks before`).toBeGreaterThan(25);
		}
	});

	it("is stopped by a wall or a car in the way, and doesn't break it", async () => {
		// In the street beside the corner shop, with the other one just inside.
		const shop = await inCity(VESPER, [-10.6, 0, -17.2], -Math.PI / 2, [-16, 0, -17.2]);
		const events = run(shop, FULL + 60, hold(FULL));
		expect(hits(events)).toHaveLength(0);
		const [end] = of(events, "lashEnd");
		expect(end).toEqual(expect.objectContaining({ who: 0, how: "solid" }));
		expect(end?.point.x).toBeGreaterThan(-14);
		expect(end?.point.x).toBeLessThan(-13.4);
		expect(of(events, "smash")).toHaveLength(0);
		// A van between the two of them.
		const van: PropDef = { kind: "van", at: { x: 3.2, z: 0 }, yaw: 0 };
		const street = await inCity(VESPER, [0, 0, 0], Math.PI / 2, [6, 0, 0], [van]);
		const other = run(street, FULL + 60, hold(FULL));
		expect(of(other, "lashEnd")).toEqual([expect.objectContaining({ how: "solid" })]);
		expect(hits(other)).toHaveLength(0);
	});

	it("lets go of them if she's hit, and they can break out of it as out of any blow", async () => {
		const sim = await meet(VESPER, KESTREL, 5);
		const [me, them] = sim.fighters;
		let loose = 0;
		const events = run(sim, 70, hold(1), idle, () => {
			if (them.action.hauled === undefined || them.action.frame < 4 || me.action.kind !== "lash") return;
			setAction(me, "hitstun", 20);
			loose = them.pos.x;
		});
		expect(hits(events)).toHaveLength(1);
		expect(of(events, "lashHauled")).toHaveLength(0);
		// (Not much further, and soon over it.)
		expect(loose - them.pos.x).toBeGreaterThan(0);
		expect(loose - them.pos.x).toBeLessThan(1.2);
		expect(them.action.kind).toBe("free");
		const again = await meet(VESPER, KESTREL, 5);
		const him = again.fighters[1];
		him.super = SUPER.costs.burst / SUPER.parts + 0.01;
		const out: Script = () => makeInput(0, 0, him.action.hauled === undefined ? 0 : Button.Block | Button.Grab);
		const got = run(again, 70, hold(1), out);
		expect(of(got, "burst")).toEqual([expect.objectContaining({ who: 1 })]);
		expect(of(got, "lashHauled")).toHaveLength(0);
		expect(apart(again)).toBeGreaterThan(3);
	});

	it("thrown by both at the same moment, they tangle and neither has the other", async () => {
		const sim = await meet(VESPER, VESPER, 4);
		const events = run(sim, 80, hold(1), hold(1));
		expect(of(events, "lash")).toHaveLength(2);
		expect(of(events, "lashEnd").map((e) => [e.who, e.how])).toEqual([
			[0, "solid"],
			[1, "solid"],
		]);
		expect(hits(events)).toHaveLength(0);
		for (const f of sim.fighters) expect(f.hp).toBe(VESPER.maxHp);
	});

	it("replays to the last bit", async () => {
		const played = async () => {
			const crate: PropDef = { kind: "crate", at: { x: 1.5, z: -14.4 }, yaw: 0.3 };
			const sim = await inCity(VESPER, [0, 0, -13], Math.PI / 2, [5, 0, -13], [crate]);
			const events = run(sim, 160, hold(20), (t) => makeInput(0, -0.6, t % 40 === 20 ? Button.Punch : 0));
			return { hash: sim.hash(), events };
		};
		const [a, b] = [await played(), await played()];
		expect(of(a.events, "lash")).toHaveLength(1);
		expect(b.hash).toBe(a.hash);
		expect(b.events).toEqual(a.events);
	});
});

describe("Kestrel's thunderclap, from the air", () => {
	const hits = (events: readonly SimEvent[]) => of(events, "hit").filter((e) => e.move === "clap");
	const degrees = (down: number | undefined) => ((down ?? Number.NaN) * 180) / Math.PI;
	/** Up on a jump of so many ticks' crouch, and Clap pressed near the top of it, for so many. */
	const up = (sim: Sim, crouch: number, held: number, then: Script = idle): Script => {
		const me = sim.fighters[0];
		let pressed = -1;
		return (t) => {
			if (t < crouch) return makeInput(0, 0, Button.Jump);
			if (pressed < 0 && !me.grounded && me.vel.y < 1.5) pressed = t;
			if (pressed < 0) return NEUTRAL;
			return t < pressed + held ? makeInput(0, 0, Button.Clap) : then(t);
		};
	};

	it("leaves his hands aimed at them, the steeper the nearer they are; and never up", async () => {
		const steep: number[] = [];
		for (const gap of [0.8, 2.5, 6]) {
			for (const def of [BASALT, VESPER]) {
				const sim = await meet(KESTREL, def, gap);
				const them = sim.fighters[1];
				const what = `${def.name}, ${gap} m off`;
				const events = run(sim, 130, up(sim, 30, 1));
				const gone = of(events, "clap");
				expect(gone, what).toHaveLength(1);
				const { point, down = 0, tick } = gone[0] as (typeof gone)[0];
				expect(degrees(down), what).toBeLessThanOrEqual(CLAP.air.steep);
				// (From his hands to the middle of them: right under him it isn't as steep as that.)
				const drop = point.y - 1;
				if (gap > 1) expect(Math.tan(down) * (gap - 0.3), what).toBeCloseTo(drop, -0.5);
				// It's the front it always is: as fast, and the less there is left of it the further it has come.
				expect(hits(events), what).toHaveLength(1);
				const far = Math.hypot(gap - 0.3, drop);
				const [hit] = hits(events);
				expect(((hit?.tick ?? 0) - tick) / 60, what).toBeLessThan(far / CLAP.speed + 0.05);
				expect(them.hp, what).toBeLessThan(def.maxHp);
				if (def === BASALT) steep.push(degrees(down));
			}
		}
		expect(steep[0]).toBeGreaterThan(50);
		expect(steep[1]).toBeGreaterThan((steep[2] as number) + 10);
		expect(steep[2]).toBeGreaterThan(5);
		// Somebody over him: level, and it goes by under them.
		const sim = await meet(KESTREL, VESPER, 3);
		const them = sim.fighters[1];
		const events = run(sim, 110, up(sim, 20, 1), idle, () => {
			them.pos.y = 7;
			them.vel = { x: 0, y: 0, z: 0 };
		});
		expect(of(events, "clap").map((e) => e.down)).toEqual([0]);
		expect(hits(events)).toHaveLength(0);
	});

	it("has him hang there while he gathers it, for a moment and no more, and kicks him up and back", async () => {
		for (const [held, power] of [
			[1, 0],
			[200, CLAP.air.holds / GATHER.max],
		] as const) {
			const sim = await meet(KESTREL, BASALT, 3);
			const me = sim.fighters[0];
			const high: number[] = [];
			let kick = { x: 0, y: 0, z: 0 };
			const events = run(sim, 130, up(sim, 60, held), idle, () => {
				if (me.action.kind !== "clap") return;
				if (!me.action.connected) high.push(me.pos.y);
				else if (kick.y === 0) kick = { ...me.vel };
			});
			const what = `held ${held}`;
			const [began] = of(events, "clapStart");
			const [went] = of(events, "clap");
			expect(went?.power, what).toBeCloseTo(power, 6);
			const took = (went?.tick ?? 0) - (began?.tick ?? 0);
			expect(took, what).toBeGreaterThanOrEqual(CLAP.startup + CLAP.swing);
			expect(took / 60, what).toBeLessThan(0.65);
			// (Falling free for so long, he'd have come down by as much as 6 m.)
			expect((high[0] ?? 0) - (high.at(-1) ?? 0), what).toBeLessThan(1);
			expect(kick.y, what).toBeGreaterThan(2);
			expect(kick.x, what).toBeLessThan(-2);
		}
	});

	it("throws them straight up, more than along, with no flip out of it till they've been hit again", async () => {
		for (const def of [KESTREL, BASALT, VESPER]) {
			const sim = await meet(KESTREL, def, 1.5);
			const them = sim.fighters[1];
			them.super = 0;
			let highest = 0;
			let sent = 0;
			const mash: Script = (t) => makeInput(0, 0, them.action.kind === "launched" && t % 2 ? Button.Dodge : 0);
			const events = run(sim, 100, up(sim, 30, 1), mash, () => {
				if (them.action.kind !== "launched") return;
				if (sent === 0) sent = them.vel.y / Math.hypot(them.vel.x, them.vel.z);
				highest = Math.max(highest, them.pos.y);
			});
			expect(hits(events), def.name).toHaveLength(1);
			expect(sent, def.name).toBeGreaterThan(1.5);
			expect(highest, def.name).toBeGreaterThan(1.2);
			expect(
				of(events, "recover").filter((e) => e.how === "flip"),
				def.name,
			).toHaveLength(0);
		}
	});

	it("has whoever's in the air in its way, too", async () => {
		const sim = await meet(KESTREL, VESPER, 2.5);
		const them = sim.fighters[1];
		let height = 0;
		const events = run(sim, 90, up(sim, 30, 1), idle, () => {
			// (On their way up at him: half as high as he is.)
			const { action, pos } = sim.fighters[0];
			if (action.kind === "clap" && !action.connected) {
				them.pos.y = pos.y * 0.5;
				them.grounded = false;
				height = them.pos.y;
			}
		});
		expect(height).toBeGreaterThan(0.6);
		expect(hits(events)).toHaveLength(1);
	});

	it("a guard facing it holds, the worse for it; and a dodge as it gets there takes nothing", async () => {
		const tried = async (p2: Script) => {
			const sim = await meet(KESTREL, BASALT, 2.5);
			const events = run(sim, 110, up(sim, 30, 1), p2);
			return { events, lost: BASALT.maxHp - sim.fighters[1].hp };
		};
		const guard = await tried(() => makeInput(0, 0, Button.Block));
		expect(hits(guard.events)).toHaveLength(0);
		expect(of(guard.events, "block")).toEqual([expect.objectContaining({ attacker: 0, victim: 1, move: "clap" })]);
		expect(of(guard.events, "block")[0]?.gone).toBeGreaterThan(0.03);
		const open = await tried(idle);
		expect(guard.lost).toBeGreaterThan(0);
		expect(guard.lost).toBeLessThan(open.lost * 0.4);
		const from = (of(open.events, "clapStart")[0]?.tick ?? 0) - 10;
		const lands = (hits(open.events)[0]?.tick ?? 0) - 10;
		expect(lands - from).toBeGreaterThan(CLAP.startup + CLAP.swing);
		for (const before of [2, 6]) {
			const dodge = await tried((t) => (t === lands - before ? makeInput(0, 1, Button.Dodge) : NEUTRAL));
			expect(dodge.lost, `dodging ${before} ticks before`).toBe(0);
		}
	});

	it("opens the ground where it comes down on it, or the floor he's over", async () => {
		const sim = await meet(KESTREL, BASALT, 3);
		const events = run(sim, 110, up(sim, 30, 200));
		const [went] = of(events, "clap");
		const down = of(events, "clapLands");
		expect(down).toHaveLength(1);
		const { point, tick, strength } = down[0] as (typeof down)[0];
		// (Along its line from his hands, as fast as it goes.)
		expect(point.y).toBeCloseTo(0, 1);
		const out = Math.hypot(point.x - (went?.point.x ?? 0), (went?.point.y ?? 0) - point.y);
		expect((went?.point.y ?? 0) - Math.sin(went?.down ?? 0) * out).toBeCloseTo(0, 1);
		expect((tick - (went?.tick ?? 0)) / 60).toBeCloseTo(out / CLAP.speed, 1);
		expect(strength).toBeGreaterThan(0.1);
		// Nearly level, it gives out before it's down.
		const far = await meet(KESTREL, BASALT, 9);
		expect(of(run(far, 80, up(far, 20, 1)), "clapLands")).toHaveLength(0);
		// Up in the apartments, with them down under the floor he's over: that's where it lands, and they've not a mark.
		for (const [y, hit] of [
			[0, 0],
			[3.4, 1],
		] as const) {
			const rooms = await inCity(KESTREL, [16.2, 3.4, -17.4], Math.PI / 2, [17.2, y, -17.4]);
			const seen = run(rooms, 60, up(rooms, 4, 1));
			expect(degrees(of(seen, "clap")[0]?.down), `them at ${y}`).toBeGreaterThan(20);
			expect(of(seen, "clapLands")[0]?.point.y, `them at ${y}`).toBeGreaterThan(2.9);
			expect(hits(seen), `them at ${y}`).toHaveLength(hit);
		}
	});

	it("is one from the ground, if he's down before it goes off", async () => {
		const sim = await meet(KESTREL, BASALT, 3);
		const me = sim.fighters[0];
		// (Pressed a stride from the ground, and held.)
		const late: Script = (t) => {
			if (t < 30) return makeInput(0, 0, Button.Jump);
			return makeInput(0, 0, me.action.kind === "clap" || (me.vel.y < -4 && me.pos.y < 0.7) ? Button.Clap : 0);
		};
		let air = false;
		const events = run(sim, 180, late, idle, () => {
			if (me.action.kind === "clap" && !me.grounded) air = true;
		});
		expect(air).toBe(true);
		const [went] = of(events, "clap");
		expect(of(events, "clap")).toHaveLength(1);
		expect(went?.down).toBeUndefined();
		// (Held for all it's worth, then, as one on the ground can be.)
		expect(went?.power).toBeGreaterThan(CLAP.air.holds / GATHER.max);
		expect(hits(events)).toHaveLength(1);
	});

	it("leaves the next front to go its own way: a fault line after it runs along the street", async () => {
		const arena = cityArena();
		arena.props = [];
		arena.spawns = [
			{ x: -4, y: 0, z: 1 },
			{ x: 4, y: 0, z: 1 },
		];
		const sim = await Sim.create({ arena, fighters: [KESTREL, BASALT] });
		sims.push(sim);
		const people = sim.crowd?.people ?? [];
		for (const p of people.slice(0, sim.crowd?.street)) Object.assign(p, { x: -27, z: 27, nature: "busy" });
		const p = people[0];
		if (!p) throw new Error("nobody about");
		expect(of(run(sim, 100, up(sim, 20, 1)), "clap")[0]?.down).toBeGreaterThan(0);
		// (Now somebody in the way of his: held there till it reaches them.)
		const events = run(sim, 140, idle, (t) => {
			if (["walk", "watch", "flee"].includes(p.mood)) Object.assign(p, { x: 0, y: 0, z: 1, mood: "walk" });
			return hold(GATHER.max)(t);
		});
		expect(of(events, "fault")).toHaveLength(1);
		expect(of(events, "bystanderHurt")).toEqual([expect.objectContaining({ who: 0, by: 1 })]);
	});

	it("replays to the last bit", async () => {
		const played = async () => {
			const crate: PropDef = { kind: "crate", at: { x: 1.8, z: -14 }, yaw: 0.3 };
			const sim = await inCity(KESTREL, [0, 0, -13], Math.PI / 2, [3, 0, -13.4], [crate]);
			const events = run(
				sim,
				200,
				up(sim, 30, 12, (t) => makeInput(0.8, 0, t % 30 === 10 ? Button.Punch : 0)),
			);
			return { hash: sim.hash(), events };
		};
		const [a, b] = [await played(), await played()];
		expect(of(a.events, "clap")[0]?.down).toBeGreaterThan(0);
		expect(b.hash).toBe(a.hash);
		expect(b.events).toEqual(a.events);
	});
});

describe("the AI, with its hero's own", () => {
	it("has one there as they get up: gathered while they're down, and let go of in time", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		for (const def of [BASALT, VESPER]) {
			const kind = OWN_POWER[def.moveset];
			let gathered = 0;
			let landed = 0;
			let went = 0;
			const after: number[] = [];
			for (let seed = 1; seed <= 24; seed++) {
				const sim = await meet(def, KESTREL, 4, {}, seed);
				const [me, them] = sim.fighters;
				const ai = new FighterAI(seed * 31 + 7, "normal", sim);
				// (Sent flying, some way off.)
				setAction(them, "launched");
				them.vel.x = 4;
				them.vel.y = 9;
				them.grounded = false;
				let since = -1;
				let up = -1;
				const events = run(
					sim,
					240,
					() => ai.think(me, them),
					idle,
					() => {
						const down = them.action.kind === "launched" || them.action.kind === "knockdown";
						if (since < 0 && down && me.action.kind === kind) since = sim.tick;
						if (up < 0 && them.action.kind === "free") up = sim.tick;
					},
				);
				if (since >= 0) {
					gathered++;
					const hits = of(events, "hit").filter((e) => e.tick >= since);
					// (The first thing that lands on them after that, if it's what it was gathering.)
					if (hits[0]?.move === kind) {
						landed++;
						after.push(hits[0].tick - up);
						if ((hits[1]?.combo ?? 0) > 1) went++;
					}
				}
				sim.dispose();
			}
			// (Now and then, not every time: about one in two.)
			expect(gathered, def.name).toBeGreaterThan(6);
			expect(gathered, def.name).toBeLessThan(20);
			expect(landed, def.name).toBeGreaterThan(gathered * 0.7);
			// As soon as they can be touched, or soon after: not into someone who can't.
			expect(Math.min(...after), def.name).toBeGreaterThanOrEqual(0);
			expect(after.sort((a, b) => a - b)[after.length >> 1], def.name).toBeLessThan(25);
			// And in after it, mostly.
			expect(went, def.name).toBeGreaterThan(landed * 0.4);
		}
	});

	it("starts none at somebody on their way in, and fewer of them for being hit out of them", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const all = { apart: 0, spoilt: 0 };
		for (const def of [KESTREL, BASALT, VESPER]) {
			const kind = OWN_POWER[def.moveset];
			/** Each it starts from the ground, over so many seconds of whatever `them` does. */
			const starts = async (seed: number, ticks: number, them: (sim: Sim, t: number) => InputFrame, on: () => void) => {
				const sim = await meet(def, def === BASALT ? KESTREL : BASALT, 5, { timeLimit: 0 }, seed);
				const ai = new FighterAI(seed * 31 + 7, "normal", sim);
				const [me, foe] = sim.fighters;
				let was: string = "";
				for (let t = 0; t < ticks; t++) {
					sim.step([ai.think(me, foe), them(sim, t)]);
					me.hp = me.def.maxHp;
					foe.hp = foe.def.maxHp;
					const now = me.action.kind;
					if (now === kind && was !== kind && me.grounded) on();
					was = now;
				}
				sim.dispose();
			};
			// They come running at it from nine metres off, and as they get there, or anything stops them, from there again.
			// (It sees them a quarter of a second late, and takes a moment to have its hands on anything.)
			let coming = 0;
			for (let seed = 1; seed <= 6; seed++) {
				let came = 0;
				const running = (sim: Sim, t: number) => {
					const [me, foe] = sim.fighters;
					const x = me.pos.x - foe.pos.x;
					const z = me.pos.z - foe.pos.z;
					const d = Math.hypot(x, z) || 1;
					if (d < 1.8 || foe.action.kind !== "free" || t % 240 === 0) {
						const far = Math.hypot(me.pos.x, me.pos.z) || 1;
						const [ux, uz] = far > 1 ? [-me.pos.x / far, -me.pos.z / far] : [1, 0];
						Object.assign(foe.pos, { x: me.pos.x + ux * 9, y: 0, z: me.pos.z + uz * 9 });
						setAction(foe, "free");
						came = 0;
						return NEUTRAL;
					}
					came++;
					return makeInput(x / d, z / d, 0);
				};
				await starts(seed, 1800, running, () => {
					if (came > 24) coming++;
				});
			}
			expect(coming, def.name).toBe(0);
			// Kept five metres apart, whatever either does; and each it starts stopped a moment in, by nothing or by a blow.
			for (const by of ["apart", "spoilt"] as const) {
				for (let seed = 1; seed <= 4; seed++) {
					const apart = (sim: Sim) => {
						const [me, foe] = sim.fighters;
						if (me.action.kind === kind && me.action.frame === 5) {
							setAction(me, by === "spoilt" ? "hitstun" : "free", 20);
						}
						if (me.grounded) Object.assign(me.pos, { x: -2.5, z: 0 });
						Object.assign(foe.pos, { x: me.pos.x + 5, z: me.pos.z });
						return NEUTRAL;
					};
					await starts(seed, 1800, apart, () => all[by]++);
				}
			}
		}
		expect(all.spoilt).toBeLessThan(all.apart * 0.6);
	});

	it("goes up for a thunderclap, as the one hero who can, and is in after them on a dash before they're down", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		let up = 0;
		let landed = 0;
		let more = 0;
		for (let seed = 1; seed <= 40; seed++) {
			const sim = await meet(KESTREL, seed % 2 ? BASALT : VESPER, seed % 4 < 2 ? 5 : 7, {}, seed);
			const [me, them] = sim.fighters;
			const ai = new FighterAI(seed * 31 + 7, "normal", sim);
			let began = 0;
			let hit = 0;
			// (The first one it does, and what comes of that till they're down again.)
			for (let t = 0; t < 420 && !(hit && them.grounded && t > hit + 5); t++) {
				sim.step([ai.think(me, them), NEUTRAL]);
				for (const e of sim.drainEvents()) {
					if (e.type === "clap" && !began) {
						began = t;
						if (e.down === undefined) t = 420;
						else up++;
					} else if (e.type === "hit" && e.attacker === 0 && began) {
						if (!hit && e.move === "clap") {
							hit = t;
							landed++;
						} else if (hit && e.combo > 1) {
							more++;
							t = 420;
						}
					}
				}
			}
			sim.dispose();
		}
		// (Measured, from 3 to 7 m: one in five of them, 20 of 22 of those landed, and 16 followed up.)
		expect(up).toBeGreaterThan(3);
		expect(landed).toBeGreaterThan(up * 0.6);
		expect(more).toBeGreaterThan(landed * 0.5);
	});

	it("answers one it sees coming by its level: the better it plays, the seldomer a tap catches it", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		/** What's pressed from then on: a tap; or for Kestrel's from the air, up on both his jumps, and one at the top of them. */
		const presses = (me: Readonly<FighterState>) => {
			let [again, over] = [-1, -1];
			return (since: number): number => {
				if (since < 0) return 0;
				if (me.def !== KESTREL) return since === 0 ? Button.Clap : 0;
				if (since < 6) return Button.Jump;
				if (again < 0 && !me.grounded && me.vel.y < 4) again = since;
				if (again >= 0 && since < again + 2) return Button.Jump;
				if (over >= 0 || again < 0 || me.grounded || me.vel.y >= 2) return 0;
				over = since;
				return Button.Clap;
			};
		};
		// (Once it's gone, a front goes on whatever becomes of whoever sent it; a scarf has to have got to them, or missed.)
		const SETTLED = { clap: ["clap"], fault: ["fault"], lash: ["lashEnd", "parry", "slip"] };
		const caught = async (def: FighterDef, level: "easy" | "hard", from: number, to: number) => {
			let tries = 0;
			let hits = 0;
			for (let seed = 1; seed <= 100; seed++) {
				const sim = await meet(def, def === BASALT ? KESTREL : BASALT, to + 1 + (seed % 3), {}, seed);
				const [me, them] = sim.fighters;
				const ai = new FighterAI(seed * 31 + 7, level, sim);
				const press = presses(me);
				// (Let go of at once, the first time they're so far off with nothing else to do.)
				let when = -1;
				let gone = false;
				let hit = false;
				let first = false;
				for (let t = 0; t < 300 && !(when >= 0 && t > when + (def === KESTREL ? 95 : 50)); t++) {
					const d = Math.hypot(me.pos.x - them.pos.x, me.pos.z - them.pos.z);
					const ready = them.action.kind === "free" && them.grounded && me.action.kind === "free";
					if (when < 0 && t > 20 && d > from && d < to && ready) when = t;
					sim.step([makeInput(0, 0, when < 0 ? 0 : press(t - when)), ai.think(them, me)]);
					for (const e of sim.drainEvents()) {
						if (when < 0) continue;
						if ((SETTLED[OWN_POWER[def.moveset]] as string[]).includes(e.type)) gone = true;
						else if (e.type === "hit" && e.victim === 0 && !gone) first = true;
						else if (e.type === "hit" && e.victim === 1) hit = true;
					}
				}
				sim.dispose();
				// (Hit out of it before then is another matter.)
				if (when < 0 || first) continue;
				tries++;
				if (hit) hits++;
			}
			expect(tries, `${def.name}, ${level}: ${hits} of ${tries}`).toBeGreaterThan(12);
			return { hits, tries };
		};
		const all = { easy: { hits: 0, tries: 0 }, hard: { hits: 0, tries: 0 } };
		const share = (of: { hits: number; tries: number }) => of.hits / of.tries;
		for (const [def, from, to] of [
			[KESTREL, 2, 5],
			[BASALT, 5, 7.4],
			[VESPER, 3, 5.5],
		] as const) {
			const [easy, hard] = [await caught(def, "easy", from, to), await caught(def, "hard", from, to)];
			// (Measured: Kestrel's from the air lands 80% of the time on easy and 16 on hard, Basalt's 75 and 42, Vesper's 92 and 31.)
			expect(share(easy), `${def.name}, easy`).toBeGreaterThan(0.5);
			expect(share(hard), `${def.name}, hard`).toBeLessThan(share(easy));
			for (const [total, one] of [
				[all.easy, easy],
				[all.hard, hard],
			] as const) {
				total.hits += one.hits;
				total.tries += one.tries;
			}
		}
		// (One by one they're few, thirty tries or so; between the three of them, there's no luck in it.)
		expect(share(all.hard)).toBeLessThan(share(all.easy) * 0.6);
	});
});
