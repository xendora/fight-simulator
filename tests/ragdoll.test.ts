import { describe, expect, it } from "vitest";
import type { V } from "../src/anim/ik";
import { POSES } from "../src/anim/poses";
import { Ragdoll } from "../src/anim/ragdoll";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";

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
});
