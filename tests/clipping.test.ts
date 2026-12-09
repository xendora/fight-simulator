import { describe, expect, it } from "vitest";
import { Animator } from "../src/anim/animator";
import { CLEAR_TOLERANCE, Clearance } from "../src/anim/clearance";
import { POSES } from "../src/anim/poses";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";
import { type ArenaDef, testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { bodyScale, heroes } from "../src/content/fighters";
import { TrainingDummy } from "../src/sim/ai/trainingDummy";
import { Sim } from "../src/sim/sim";
import { DT } from "../src/sim/time";

/**
 * No part of a fighter is ever drawn inside the floor, a wall or a block.
 *
 * Every pose, every move and every transition between them must keep this.
 * New moves and poses are covered automatically: the fights below are two
 * attack-mode dummies using the whole move list (strings, charges, grabs,
 * throws, pounces, leg smashes, stomps, jumps, knockdowns, get-ups) in the
 * open, against a wall, in a corner and beside a block. If something isn't
 * reached by the dummies, add a scripted case here.
 */

/** The drawing lifts the body by the character controller's skin; keep in step with render/fighterView.ts. */
const SKIN = 0.02;
/** Authored poses may touch the floor, but not sink into it by more than this. */
const POSE_TOLERANCE = 0.01;
/** On open ground, clearance should only ever need small corrections; a big one means a pose or move is badly made. */
const OPEN_GROUND_MAX_SHIFT = 0.35;

describe("no clipping", () => {
	it("every authored pose stands clear of the floor, on either build", () => {
		const c = new Clearance(testArena());
		const j = newJoints();
		const bad: string[] = [];
		for (const [name, p] of Object.entries(POSES)) {
			for (const def of heroes()) {
				solveSkeleton(p, def.look.bulk, j);
				const at = { x: 0, y: 0, z: 0, yaw: 0, scale: bodyScale(def) };
				const d = c.deepest(j, def.look.bulk, at, { x: 0, y: 0, z: 0 });
				if (d > POSE_TOLERANCE)
					bad.push(`${name} (${def.name}): ${c.deepestPart} ${(d * 100).toFixed(1)} cm into the floor`);
			}
		}
		expect(bad).toEqual([]);
	});

	const places: [string, [number, number], [number, number]][] = [
		["in the open", [-1, 0], [1, 0]],
		["against a boundary wall", [27.5, 0], [29, 0]],
		["in a corner", [28, 28], [29, 29.2]],
		["beside a block", [-10, -5.6], [-10, -6.6]],
		["in the city, by a building they smash", [0, -15.5], [0, -17]],
		["in the city, by the tall apartments", [14, -14], [14.5, -15.5]],
		["in the city, among cars, crates and a lamp post", [9.5, -7], [11, -9.5]],
	];

	it.each(places)(
		"a long fight %s never draws anyone inside anything",
		async (where, a, b) => {
			const arena: ArenaDef = where.startsWith("in the city") ? cityArena() : testArena();
			arena.spawns = [
				{ x: a[0], y: 0, z: a[1] },
				{ x: b[0], y: 0, z: b[1] },
			];
			const joints = newJoints();
			const shift = { x: 0, y: 0, z: 0 };
			const open = where === "in the open";
			const problems: string[] = [];
			for (const seed of [1, 2]) {
				const sim = await Sim.create({ arena, seed });
				// Buildings count as solid while intact, and stop counting as they break.
				const clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
				const dummies = [new TrainingDummy(seed * 7), new TrainingDummy(seed * 13)];
				for (const d of dummies) d.mode = "attack";
				const animators = [new Animator(), new Animator()];
				for (let t = 0; t < 60 * 40; t++) {
					const [f0, f1] = sim.fighters;
					const props = sim.props ?? undefined;
					sim.step([
						(dummies[0] as TrainingDummy).think(f0, f1, props),
						(dummies[1] as TrainingDummy).think(f1, f0, props),
					]);
					sim.drainEvents();
					// Keep the fight going.
					for (const f of sim.fighters) {
						f.hp = f.def.maxHp;
						f.koed = false;
					}
					sim.winner = null;
					for (const f of sim.fighters) {
						const pose = (animators[f.index] as Animator).update(f, 1, DT);
						const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw: f.facing, scale: bodyScale(f.def) };
						const depth = clearance.fit(pose, f.def.look.bulk, at, joints, shift);
						const what = `${f.def.name} ${f.action.kind}${f.action.move ? `:${f.action.move}` : ""}${f.action.finish ? `:${f.action.finish}` : ""} frame ${f.action.frame}`;
						if (depth > CLEAR_TOLERANCE) {
							problems.push(
								`seed ${seed} tick ${t}: ${what}: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`,
							);
						}
						const moved = Math.hypot(shift.x, shift.y, shift.z);
						if (open && moved > OPEN_GROUND_MAX_SHIFT) {
							problems.push(
								`seed ${seed} tick ${t}: ${what}: needed moving ${(moved * 100).toFixed(0)} cm on open ground`,
							);
						}
					}
				}
				sim.dispose();
			}
			expect(problems.slice(0, 10)).toEqual([]);
		},
		60_000,
	);
});
