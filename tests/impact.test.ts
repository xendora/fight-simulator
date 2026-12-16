import { afterEach, describe, expect, it } from "vitest";
import { Animator } from "../src/anim/animator";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { strengthOf } from "../src/content/damage";
import { FLOW } from "../src/content/flow";
import { LIGHT_STOP, MOVES, type MoveDef, type MoveId, totalFrames } from "../src/content/moves";
import { heft, IMPACT, Impact } from "../src/render/impact";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** How blows are told apart: an ordinary one hardly stops anyone, a heavy one is held, goes dark, and lets go. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function duel(gap = 1.2): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

const all = Object.values(MOVES);
/** Strikes that take them off their feet, or are for someone off them already. */
const floors = (m: MoveDef) => Boolean(m.launch || m.knockdown || m.downed || m.spike);
const TICK = 1 / 60;

describe("how long a blow holds them", () => {
	it("an ordinary blow hardly at all, a heavy one a good while", () => {
		const ordinary = all.filter((m) => !floors(m) && m.damage <= 1.5 && m.part !== "head");
		expect(ordinary.length).toBeGreaterThan(6);
		for (const m of ordinary) expect(m.hitStop, m.name).toBeLessThanOrEqual(LIGHT_STOP);
		for (const m of all.filter((m) => m.damage >= 2)) expect(m.hitStop, m.name).toBeGreaterThanOrEqual(9);
	});

	it("a blow on a guard never holds them longer than the same blow landing", async () => {
		for (const id of ["jab", "frontKick", "tigerPalm"] as MoveId[]) {
			const held = async (guard: boolean) => {
				const sim = await duel();
				const [a, b] = sim.fighters;
				// (Guarding a while already: a guard just gone up would parry it.)
				for (let t = 0; guard && t < 20; t++) sim.step([NEUTRAL, makeInput(0, 0, Button.Block)]);
				setAction(a, "attack", totalFrames(MOVES[id]), id);
				for (let t = 0; t < 30; t++) {
					sim.step([NEUTRAL, makeInput(0, 0, guard ? Button.Block : 0)]);
					if (sim.drainEvents().some((e) => e.type === (guard ? "block" : "hit"))) return b.hitStop;
				}
				throw new Error(`${id} never landed`);
			};
			expect(await held(true), id).toBeLessThanOrEqual(await held(false));
		}
	});

	it("a string is as easy to press as if it did: the next press carries it on for a while after each blow", async () => {
		// Each press as late as it may be: the jab, the cross and the low kick freeze nobody, and are over soon.
		for (const [first, second, button] of [
			["jab", "cross", Button.Punch],
			["jab", "lowKick", Button.Kick],
			["cross", "hook", Button.Punch],
			["lowKick", "axeKick", Button.Kick],
		] as const) {
			const sim = await duel();
			setAction(sim.fighters[0], "attack", totalFrames(MOVES[first]), first);
			let landed = -1;
			const started: string[] = [];
			for (let t = 0; t < 60; t++) {
				const press = landed >= 0 && t === landed + FLOW.stringFor - 1;
				sim.step([makeInput(0, 0, press ? button : 0), NEUTRAL]);
				for (const e of sim.drainEvents()) {
					if (e.type === "hit" && landed < 0) landed = t;
					if (e.type === "attack") started.push(e.move);
				}
			}
			expect(started, `${first}, then pressed late`).toEqual([second]);
		}
		// (A fifth of a second and more: about as quick as anyone presses buttons without hurrying.)
		expect(FLOW.stringFor * TICK).toBeGreaterThan(0.2);
	});

	it("a light strike snaps back: it isn't left hanging out there", async () => {
		const out = async (id: MoveId, joint: "fistL" | "fistR") => {
			const sim = await duel(1);
			const animator = new Animator();
			const joints = newJoints();
			const [a] = sim.fighters;
			const reach = () => {
				joints.step = TICK;
				return solveSkeleton(animator.update(a, 1, TICK), a.def.look.bulk, joints)[joint].z;
			};
			for (let t = 0; t < 40; t++) reach();
			const home = reach();
			setAction(a, "attack", totalFrames(MOVES[id]), id);
			const path: number[] = [];
			for (let t = 0; t < 50; t++) {
				sim.step([NEUTRAL, NEUTRAL]);
				path.push(reach() - home);
			}
			const peak = Math.max(...path);
			return path.filter((z) => z > 0.75 * peak).length;
		};
		// (Ticks with the fist at three quarters of its reach or more: a hand-drawn jab is out for two frames of film, five of these.)
		expect(await out("jab", "fistL")).toBeLessThanOrEqual(9);
		expect(await out("cross", "fistR")).toBeLessThanOrEqual(10);
	});
});

describe("the impact frame", () => {
	/** Run an `Impact` a frame at a time: `frozen` frames held on the blow, then let go. Returns the frames it was dark on. */
	const dark = (impact: Impact, frozen: number, frames = 60): number[] => {
		const on: number[] = [];
		for (let f = 0; f < frames; f++) {
			impact.update(TICK, () => f < frozen);
			if (impact.dark) on.push(f);
		}
		return on;
	};

	it("comes as a heavy blow lets go of them, for about one frame of a film", () => {
		const impact = new Impact();
		impact.landed(1, 1, "whirlwindKick");
		const on = dark(impact, 12);
		// (Three frames of the screen's, at 60 a second.)
		expect(on).toEqual([12, 13, 14]);
	});

	it("says what it let go of, once", () => {
		const impact = new Impact();
		impact.landed(1, 0.8, "axeKick");
		expect(impact.update(TICK, () => true)).toBeNull();
		expect(impact.update(TICK, () => false)).toMatchObject({ victim: 1, strength: 0.8 });
		expect(impact.update(TICK, () => false)).toBeNull();
	});

	it("only a heavy blow has one, and a knockout whatever it was", () => {
		for (const id of ["jab", "cross", "hook", "roundhouse", "frontKick"] as const) {
			const impact = new Impact();
			impact.landed(1, strengthOf(MOVES[id].damage), id);
			expect(dark(impact, 3), id).toEqual([]);
		}
		const ko = new Impact();
		ko.landed(1, 1, "ko", true);
		ko.landed(1, strengthOf(MOVES.jab.damage), "jab");
		expect(dark(ko, 3).length).toBeGreaterThan(0);
	});

	it("is for blows: not a car blowing up, or a wall coming down", () => {
		for (const what of ["explosion", "collapse", "debris", "thrownProp"]) {
			const impact = new Impact();
			impact.landed(0, 1, what);
			expect(dark(impact, 4), what).toEqual([]);
		}
	});

	it("never comes fast enough to strobe, however fast the blows do", () => {
		const impact = new Impact();
		let changes = 0;
		let was = false;
		const seconds = 12;
		for (let f = 0; f < seconds * 60; f++) {
			// (The heaviest there is, ten times a second.)
			if (f % 6 === 0) impact.landed(((f / 6) % 2) as 0 | 1, 1, "avalanche");
			impact.update(TICK, () => f % 6 < 3);
			if (impact.dark && !was) changes++;
			was = impact.dark;
		}
		// (Three flashes a second is where pictures start to be a danger: it keeps to under one.)
		expect(changes / seconds).toBeLessThan(1);
		expect(changes).toBeGreaterThan(5);
		expect(IMPACT.rest).toBeGreaterThan(1 / 3);
	});

	it("can be turned off: the blow is still held and let go of, but nothing goes dark", () => {
		const impact = new Impact();
		impact.flashes = false;
		impact.landed(1, 1, "avalanche");
		expect(impact.update(TICK, () => true)).toBeNull();
		expect(impact.update(TICK, () => false)).not.toBeNull();
		expect(impact.dark).toBe(false);
		expect(impact.count).toBe(0);
	});

	it("a new fight starts with none under way", () => {
		const impact = new Impact();
		impact.landed(1, 1, "avalanche");
		impact.update(TICK, () => false);
		expect(impact.dark).toBe(true);
		impact.reset();
		expect(impact.dark).toBe(false);
		impact.landed(1, 1, "avalanche");
		expect(dark(impact, 2).length).toBeGreaterThan(0);
	});

	it("a string's blows weigh what they should: nothing for a jab, everything for the heaviest", () => {
		expect(heft(strengthOf(MOVES.jab.damage))).toBe(0);
		expect(heft(strengthOf(MOVES.cross.damage))).toBe(0);
		expect(heft(1)).toBe(1);
		expect(heft(0.8)).toBeGreaterThan(heft(0.7));
	});

	it("in a fight, comes on the tick a heavy blow's freeze is over", async () => {
		const sim = await duel();
		const impact = new Impact();
		setAction(sim.fighters[0], "attack", totalFrames(MOVES.whirlwindKick), "whirlwindKick");
		let hit: Extract<SimEvent, { type: "hit" }> | null = null;
		let landed = -1;
		let went = -1;
		for (let t = 0; t < 60 && went < 0; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			for (const e of sim.drainEvents()) {
				if (e.type !== "hit" || hit) continue;
				hit = e;
				landed = t;
				impact.landed(e.victim, e.strength, e.move);
			}
			impact.update(TICK, (who) => sim.fighters[who].hitStop > 0);
			if (impact.dark) went = t;
		}
		expect(hit).not.toBeNull();
		expect(went - landed).toBe(MOVES.whirlwindKick.hitStop);
	});
});
