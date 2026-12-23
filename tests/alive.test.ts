import { describe, expect, it } from "vitest";
import { CAPE_COLS, CAPE_ROWS } from "../src/anim/cape";
import { capeOf } from "../src/anim/capeSheet";
import { Clearance } from "../src/anim/clearance";
import { NECK } from "../src/anim/gaze";
import { SKIN } from "../src/anim/pair";
import { rotateBy } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { MATCH } from "../src/match";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { type InputFrame, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { DT } from "../src/sim/time";
import type { Vec3 } from "../src/sim/vec";
import { DrawnPair } from "./support/drawn";
import { soles } from "./support/feet";
import { WHOLE_ROUNDS } from "./support/limits";

/**
 * Two people about to fight, not two statues: they're never quite still, and their eyes are on each other. Only the
 * drawing: the simulation knows nothing of either.
 */

const all = heroes();
const pairs = all.map((h, i) => [h, all[(i + 1) % all.length]] as [FighterDef, FighterDef]);

async function twoOf(fighters: [FighterDef, FighterDef], seed = 1, apart = 2.4) {
	const arena = testArena();
	arena.spawns = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: apart },
	];
	const sim = await Sim.create({ seed, arena, fighters, rules: { damageScale: MATCH.damage } });
	const drawn = new DrawnPair(sim, arena);
	const tick = (a: InputFrame = NEUTRAL, b: InputFrame = NEUTRAL) => {
		sim.step([a, b]);
		sim.drainEvents();
		drawn.pose();
	};
	return { sim, arena, drawn, tick };
}

/** How far the way somebody's face points is from the way to the other's head (degrees). */
function off(sim: Sim, drawn: DrawnPair, who: 0 | 1): number {
	const face = rotateBy(drawn.joints[who].qHead, 0, 0, 1, { x: 0, y: 0, z: 0 });
	const c = Math.cos(sim.fighters[who].facing);
	const s = Math.sin(sim.fighters[who].facing);
	const at = drawn.bodies[who].head;
	const to = drawn.bodies[who === 0 ? 1 : 0].head;
	const [x, y, z] = [to.x - at.x, to.y - at.y, to.z - at.z];
	const along = (face.x * c + face.z * s) * x + face.y * y + (-face.x * s + face.z * c) * z;
	return (Math.acos(Math.max(-1, Math.min(1, along / Math.hypot(x, y, z)))) * 180) / Math.PI;
}

/** How far down from level the way to the other's head is (degrees). */
function down(drawn: DrawnPair, who: 0 | 1): number {
	const at = drawn.bodies[who].head;
	const to = drawn.bodies[who === 0 ? 1 : 0].head;
	return (Math.atan2(at.y - to.y, Math.hypot(to.x - at.x, to.z - at.z)) * 180) / Math.PI;
}

const spread = (ps: readonly Vec3[]) =>
	Math.max(...ps.flatMap((p, i) => ps.slice(i).map((q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z))));

/** How far two things go up and down together (1: as one; 0: nothing to do with each other). */
function inStep(a: readonly Vec3[], b: readonly Vec3[]): number {
	const mean = (ps: readonly Vec3[]) => ps.reduce((n, p) => n + p.y, 0) / ps.length;
	const [ma, mb] = [mean(a), mean(b)];
	let ab = 0;
	let aa = 0;
	let bb = 0;
	for (const [i, p] of a.entries()) {
		const q = b[i] as Vec3;
		ab += (p.y - ma) * (q.y - mb);
		aa += (p.y - ma) ** 2;
		bb += (q.y - mb) ** 2;
	}
	return ab / Math.sqrt(aa * bb);
}

describe("standing", () => {
	it.each([
		...pairs,
		...pairs.map(([a, b]) => [b, a] as [FighterDef, FighterDef]),
		...all.map((h) => [h, h] as [FighterDef, FighterDef]),
	])("$name is never quite still, and no two parts of them move as one", async (...two) => {
		const { sim, arena, drawn, tick } = await twoOf(two);
		const clear = new Clearance(arena);
		const parts = ["head", "chest", "fistL", "fistR", "ankleL", "ankleR"] as const;
		const seen = [0, 1].map(() => Object.fromEntries(parts.map((k) => [k, [] as Vec3[]]))) as Record<
			(typeof parts)[number],
			Vec3[]
		>[];
		const cape = capeOf(two[0].look);
		const hem: Vec3[] = [];
		const feet: Vec3[][] = [[], [], [], []];
		for (let t = 0; t < 10 / DT; t++) {
			tick();
			const f = sim.fighters[0];
			const at = { ...f.pos, y: f.pos.y - SKIN, yaw: f.facing, scale: bodyScale(f.def) };
			cape?.update(DT, drawn.joints[0], at, clear);
			// (Once they've settled.)
			if (t < 2 / DT || t % 3 !== 0) continue;
			for (const i of [0, 1] as const) {
				for (const k of parts) seen[i]?.[k].push({ ...drawn.bodies[i][k] });
				for (const [s, at] of soles(drawn, sim, i).entries()) feet[i * 2 + s]?.push(at);
			}
			if (!cape) continue;
			const n = ((CAPE_ROWS - 1) * CAPE_COLS + (CAPE_COLS - 1) / 2) * 3;
			const [x, y, z] = cape.cloth.points.slice(n, n + 3) as unknown as [number, number, number];
			hem.push({ x, y, z });
		}
		const three = 3 / DT / 3;
		for (const body of seen) {
			for (const k of ["head", "chest", "fistL", "fistR"] as const) {
				expect(spread(body[k].slice(0, three)), k).toBeGreaterThan(0.025);
				// (Not so much that it's in the way of seeing what they do.)
				expect(spread(body[k]), k).toBeLessThan(0.17);
			}
			// (The heel of the foot behind lifts and sinks as their weight goes from one to the other.)
			for (const k of ["ankleL", "ankleR"] as const) expect(spread(body[k]), k).toBeLessThan(0.015);
			expect(Math.abs(inStep(body.head, body.fistL))).toBeLessThan(0.6);
			expect(Math.abs(inStep(body.head, body.fistR))).toBeLessThan(0.6);
			expect(Math.abs(inStep(body.fistL, body.fistR))).toBeLessThan(0.6);
		}
		for (const at of feet) expect(spread(at), "the ball of a foot").toBeLessThan(0.002);
		const [one, other] = seen as [(typeof seen)[0], (typeof seen)[0]];
		expect(Math.abs(inStep(one.head, other.head))).toBeLessThan(0.6);
		if (cape) expect(spread(hem.slice(0, three))).toBeGreaterThan(0.04);
	});
});

describe("their eyes", () => {
	it("are on each other for as long as they can choose where to look", { timeout: WHOLE_ROUNDS }, async () => {
		const ours = new Set(["free", "guard", "blockstun", "attack"]);
		let on = 0;
		let all = 0;
		const struck: number[] = [];
		for (const [i, two] of [...pairs, ...pairs].entries()) {
			const { sim, drawn, tick } = await twoOf(two, i + 1, 4);
			const ais = sim.fighters.map((_, n) => new FighterAI(i * 7 + n, "normal", sim)) as [FighterAI, FighterAI];
			for (let t = 0; t < 40 / DT && !sim.fighters.some((f) => f.koed); t++) {
				const [a, b] = sim.fighters;
				tick(ais[0].think(a, b, sim.props ?? undefined), ais[1].think(b, a, sim.props ?? undefined));
				for (const f of sim.fighters) {
					if (f.action.kind === "hitstun") struck.push(off(sim, drawn, f.index));
					if (!ours.has(f.action.kind)) continue;
					all++;
					if (off(sim, drawn, f.index) < 10) on++;
				}
			}
			// The one left standing looks at whoever is lying there: right at their feet, as far down as a neck goes.
			for (let t = 0; t < 1.5 / DT; t++) tick();
			const winner = sim.fighters.find((f) => !f.koed && f.action.kind === "free");
			if (winner && sim.fighters.some((f) => f.koed)) {
				const past = Math.max(0, down(drawn, winner.index) - NECK.down);
				expect(off(sim, drawn, winner.index)).toBeLessThan(20 + past);
			}
		}
		expect(on / all).toBeGreaterThan(0.8);
		// (Being hit, the blow has their head.)
		struck.sort((a, b) => a - b);
		expect(struck[Math.floor(struck.length / 2)]).toBeGreaterThan(15);
	});

	it("follow someone over their head, as far as a neck goes", async () => {
		const { sim, drawn, tick } = await twoOf([all[0], all[1]] as [FighterDef, FighterDef]);
		for (let t = 0; t < 30; t++) tick();
		const level = drawn.animators[0].out.headPitch;
		const them = sim.fighters[1];
		for (let t = 0; t < 30; t++) {
			them.pos.y = 3.2;
			them.vel.y = 0;
			tick();
		}
		const up = drawn.animators[0].out.headPitch;
		expect(up).toBeLessThan(level - 35);
		expect(up).toBeGreaterThanOrEqual(-NECK.up);
		expect(off(sim, drawn, 0)).toBeLessThan(12);
	});
});
