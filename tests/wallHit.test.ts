import { describe, expect, it } from "vitest";
import { type ArenaDef, testArena } from "../src/content/arena";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { type Body, DrawnPair } from "./support/drawn";

/**
 * A body flung into a wall that holds shows it: flat against it, its back on the wall (or its front, if that's
 * what met it), down it as it falls, sat slumped at the foot of it, and over. Only the drawing: what the wall does
 * to them is the simulation's (`WALL_HIT`).
 */

const all = heroes();
const EDGE = 30;
/** How thick they're drawn at the chest, against how broad they are (see Clearance). */
const CHEST = 0.136;

interface Tick {
	/** Ticks since they met it. */
	since: number;
	body: Body;
	kind: string;
	/** Ticks they've been down. */
	down: number;
	stopped: number;
}

/** Watch them from the tick they meet a wall. */
async function into(
	arena: ArenaDef,
	fighters: [FighterDef, FighterDef],
	from: { x: number; z: number },
	drive: (sim: Sim, t: number) => InputFrame,
) {
	arena.spawns = [
		{ ...from, y: 0 },
		{ x: from.x + 1.2, y: 0, z: from.z },
	];
	const sim = await Sim.create({ arena, fighters, rules: { freeSuper: true } });
	const drawn = new DrawnPair(sim, arena);
	const them = sim.fighters[1];
	const ticks: Tick[] = [];
	let met = -1;
	let dent: { x: number; y: number; z: number } | null = null;
	let wall: { x: number; z: number; hard: number } | undefined;
	for (let t = 0; t < 420 && (met < 0 || t < met + 80); t++) {
		sim.step([drive(sim, t), NEUTRAL]);
		for (const e of sim.drainEvents()) {
			if (e.type !== "wallCrack" || met >= 0) continue;
			met = t;
			dent = e.point;
			wall = them.action.wall;
		}
		drawn.pose();
		if (met < 0) continue;
		const down = them.action.kind === "knockdown" ? them.action.frame : 0;
		const { kind } = them.action;
		ticks.push({ since: t - met, body: structuredClone(drawn.bodies[1]), kind, down, stopped: them.hitStop });
	}
	sim.dispose();
	return { ticks, dent, wall };
}

/** Caught, swung round and let go at the far wall: the one at −x, from here. */
const hurl = (() => {
	let caught = -1;
	return (sim: Sim, t: number): InputFrame => {
		if (t === 0) caught = -1;
		if (caught < 0 && sim.fighters[1].action.kind === "held") caught = t;
		if (t === 12) return makeInput(0, 0, Button.Grab);
		return caught >= 0 && t === caught + 14 ? makeInput(0, 0, Button.Jump) : NEUTRAL;
	};
})();

const mid = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => (a.y + b.y) / 2;

describe.each([
	[0, 1],
	[1, 0],
	[0, 2],
] as const)("flung into a wall that holds (%i throws %i)", (by, who) => {
	const fighters: [FighterDef, FighterDef] = [all[by] as FighterDef, all[who] as FighterDef];
	const them = fighters[1];
	const k = bodyScale(them);
	const thick = CHEST * them.look.bulk * k;

	it("they're flat against it, slide down it, sit slumped and go over", async () => {
		const { ticks, dent, wall } = await into(testArena(), fighters, { x: 27.2, z: 22 }, hurl);
		expect(wall?.x).toBeCloseTo(1, 3);
		if (!dent) throw new Error("the wall wasn't cracked");
		const at = (since: number) => (ticks[since] as Tick).body;
		// Three ticks in: upright, their back on the wall and their arms flung out.
		const flat = at(3);
		expect(flat.head.y - flat.pelvis.y).toBeGreaterThan(0.5 * k);
		for (const part of [flat.chest, flat.pelvis]) {
			const off = part.x + EDGE - thick;
			expect(off, "a hand's breadth off the wall at most, and not in it").toBeLessThan(0.06);
			expect(off).toBeGreaterThan(-0.01);
		}
		expect(Math.abs(flat.fistL.z - flat.fistR.z)).toBeGreaterThan(1.1 * k);
		// The dent they've made is behind them, not over their head.
		expect(dent.y).toBeGreaterThan(flat.pelvis.y);
		expect(dent.y).toBeLessThan(flat.chest.y);
		// Held there through the freeze.
		const freeze = ticks.filter((t) => t.since >= 4 && t.stopped > 0);
		expect(freeze.length).toBeGreaterThan(5);
		for (const t of freeze) expect(Math.abs(t.body.head.y - flat.head.y)).toBeLessThan(0.08);
		// Down it: lower every tick, their back never far from it.
		const sliding = ticks.filter((t) => t.kind === "launched" && t.stopped === 0 && t.since > 3);
		expect(sliding.length).toBeGreaterThan(5);
		for (const t of sliding) expect(t.body.pelvis.x + EDGE).toBeLessThan(0.3);
		// Sat at the foot of it: the head still well up, over the hips, which are on the ground.
		const sat = ticks.filter((t) => t.down >= 4 && t.down <= 9).map((t) => t.body);
		expect(sat.length).toBeGreaterThan(4);
		for (const b of sat) {
			expect(b.pelvis.y).toBeLessThan(0.45 * k);
			expect(mid(b.head, b.neck)).toBeGreaterThan(0.6 * k);
		}
		// And lying, by the time anything can land on them there.
		for (const t of ticks.filter((t) => t.down >= 19)) expect(t.body.head.y).toBeLessThan(0.4 * k);
		expect(ticks.some((t) => t.down >= 19)).toBe(true);
	});
});

describe("what they're flung into", () => {
	/** Thrown sideways at something, from in front of it, by hand. */
	const flung = (vx: number, vy: number) => (sim: Sim, t: number) => {
		if (t === 10) {
			const them = sim.fighters[1];
			setAction(them, "launched");
			them.vel.x = vx;
			them.vel.y = vy;
		}
		return NEUTRAL;
	};
	const two: [FighterDef, FighterDef] = [all[0] as FighterDef, all[1] as FighterDef];

	it("slower, they're set against it less hard", async () => {
		const { ticks, wall } = await into(testArena(), two, { x: 25, z: 22 }, flung(13, 5));
		expect(wall?.x).toBeCloseTo(-1, 3);
		expect(wall?.hard).toBeLessThan(0.7);
		const { body } = ticks[4] as Tick;
		expect(body.head.y).toBeGreaterThan(body.pelvis.y + 0.4);
		expect(EDGE - body.chest.x).toBeLessThan(0.35);
	});

	it("nobody is drawn flat against something lower than their chest", async () => {
		const low = testArena();
		low.blocks.push({ kind: "block", center: { x: 26, y: 0.5, z: 22 }, half: { x: 1, y: 0.5, z: 3 } });
		const { wall, ticks } = await into(low, two, { x: 20, z: 22 }, flung(17, 3));
		expect(ticks[0]?.kind).toBe("launched");
		expect(wall).toBeUndefined();
		const high = testArena();
		high.blocks.push({ kind: "block", center: { x: 26, y: 1.5, z: 22 }, half: { x: 1, y: 1.5, z: 3 } });
		expect((await into(high, two, { x: 20, z: 22 }, flung(17, 3))).wall?.x).toBeCloseTo(-1, 3);
	});
});
