import { describe, expect, it } from "vitest";
import { Clearance } from "../src/anim/clearance";
import type { V } from "../src/anim/ik";
import { libraryOf } from "../src/anim/library";
import { POSES } from "../src/anim/poses";
import { limpFrame, Ragdoll } from "../src/anim/ragdoll";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";
import { testArena } from "../src/content/arena";
import { bodyScale, type FighterDef, heroes } from "../src/content/fighters";
import { Rng } from "../src/sim/rng";

/** A flat floor: anything below it is pushed straight up. */
function floor(p: V, radius: number, out: V): boolean {
	if (p.y >= radius) return false;
	out.x = 0;
	out.y = radius - p.y;
	out.z = 0;
	return true;
}

/** Knock a standing body flying, and report the worst its knees and elbows bend the wrong way. */
function tumble(vel: V, spin: V, seconds = 5): { worst: number; atRest: number } {
	const joints = solveSkeleton(POSES.guard, 1, newJoints());
	const body = new Ragdoll(joints, { x: 0, y: 0.02, z: 0, yaw: 0.4, scale: 1 }, 1, vel, spin, 30);
	let worst = 0;
	for (let i = 0; i < seconds * 60; i++) {
		body.step(1 / 60, null, floor);
		// (Give the blow's first instant a moment: the limits pull a joint straight, they don't snap it.)
		if (i > 6) worst = Math.max(worst, body.bentBackward());
	}
	return { worst, atRest: body.bentBackward() };
}

describe("a knocked-out body", () => {
	const blows: [string, V, V][] = [
		["dropped where it stands", { x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }],
		["sent backward", { x: 0, y: 4, z: -7 }, { x: 0, y: 1.5, z: -6 }],
		["sent forward", { x: 0, y: 3, z: 8 }, { x: 0, y: 1.5, z: 7 }],
		["sent sideways, spinning", { x: 9, y: 5, z: 1 }, { x: 7, y: 1.5, z: -3 }],
		["launched high", { x: 2, y: 12, z: -3 }, { x: -5, y: 1.5, z: 5 }],
	];
	for (const [name, vel, spin] of blows) {
		it(`${name}: knees and elbows never bend far backward, and lie right at rest`, () => {
			const { worst, atRest } = tumble(vel, spin);
			expect(worst).toBeLessThan(0.2);
			expect(atRest).toBeLessThan(0.05);
		});
	}

	it("lies still once it's down, on its face or its back", () => {
		// Sixty knockouts on open ground, from all sides, drawn as the game draws them.
		const rng = new Rng(4);
		const from = ["guard", "hitHigh", "hitBody", "launched"] as const;
		const rose: string[] = [];
		for (let n = 0; n < 60; n++) {
			const def = heroes()[n % heroes().length] as FighterDef;
			const { bulk } = def.look;
			const pose = libraryOf(def.look).poses[from[n % from.length] as (typeof from)[number]];
			const place = { x: 0, y: 0.02, z: 0, yaw: rng.range(0, 6.28), scale: bodyScale(def) };
			const joints = solveSkeleton(pose, bulk, newJoints());
			const way = rng.range(0, 6.28);
			const fast = rng.range(1, 9);
			const power = rng.range(3, 7);
			const [x, z] = [Math.sin(way), Math.cos(way)];
			const body = new Ragdoll(
				joints,
				place,
				bulk,
				{ x: x * fast, y: rng.range(0, 8), z: z * fast },
				{ x: x * power, y: 1.5, z: z * power },
				def.gravity,
			);
			const guard = new Clearance(testArena());
			const shift = { x: 0, y: 0, z: 0 };
			let downAt = -1;
			let low = Number.POSITIVE_INFINITY;
			let up = 0;
			for (let t = 0; t < 300; t++) {
				limpFrame(body, 1 / 60, null, guard, bulk, place, joints, shift);
				// (How high its hips or its chest are, whichever is higher.)
				const high = place.y + Math.max(joints.pelvis.y, joints.chest.y) * place.scale;
				if (downAt < 0 && high < 0.45) downAt = t;
				if (downAt < 0 || t < downAt + 45) continue;
				low = Math.min(low, high);
				up = Math.max(up, high - low);
			}
			if (up > 0.1) rose.push(`${n}: ${(up * 100).toFixed(0)} cm`);
			// (Nobody limp does the splits: the feet of some once lay 1.8 m apart.)
			const [l, r] = [joints.ankleL, joints.ankleR];
			expect(Math.hypot(l.x - r.x, l.y - r.y, l.z - r.z), `${n}: from one foot to the other`).toBeLessThan(1.2);
		}
		expect(rose).toEqual([]);
	});
});
