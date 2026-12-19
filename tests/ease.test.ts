import { describe, expect, it } from "vitest";
import { Ease } from "../src/anim/ease";
import { clonePose, NEUTRAL_POSE, pose } from "../src/anim/pose";
import { newJoints, solveSkeleton } from "../src/anim/skeleton";

const GUARD = pose({ handL: [0.15, 1.4, 0.35], handR: [-0.15, 1.35, 0.3], lean: 0.15, hip: [0, 0.88, 0] });

/** Run it on for so many seconds. */
function held(e: Ease, seconds: number, able = true, speed = 0) {
	let out = clonePose(NEUTRAL_POSE);
	for (let t = 0; t < seconds; t += 1 / 60) out = clonePose(e.apply(GUARD, able, speed, 1 / 60));
	return out;
}

describe("standing at ease", () => {
	it("lets the arms hang and puts the feet under them, with the soles on the ground", () => {
		const e = new Ease();
		e.want = 1;
		const p = held(e, 3);
		expect(p.handL[1]).toBeLessThan(0.9);
		expect(p.handR[1]).toBeLessThan(0.9);
		for (const foot of [p.footL, p.footR]) expect(foot[1]).toBeGreaterThanOrEqual(0.08);
		// (On both builds, nothing of them is below the ground, and the fists are clear of the thighs.)
		for (const bulk of [0.92, 1.15]) {
			const j = solveSkeleton(p, bulk, newJoints());
			for (const v of [j.ankleL, j.ankleR, j.kneeL, j.kneeR, j.fistL, j.fistR]) expect(v.y).toBeGreaterThan(0.05);
			expect(j.fistL.x).toBeGreaterThan(0.2);
			expect(j.fistR.x).toBeLessThan(-0.2);
		}
	});

	it("is nothing at all unless it's asked for, and comes off quickly when they've something to do", () => {
		const e = new Ease();
		expect(e.apply(GUARD, true, 0, 1 / 60)).toBe(GUARD);
		e.set(1);
		const busy = held(e, 0.4, false);
		expect(busy.handL[1]).toBeGreaterThan(1.35);
	});

	it("leaves the legs to the walk", () => {
		const e = new Ease();
		e.set(1);
		const walking = held(e, 2, true, 2.4);
		for (const k of [0, 1, 2] as const) expect(walking.footL[k]).toBeCloseTo(GUARD.footL[k], 6);
		expect(walking.handL[1]).toBeLessThan(0.95);
	});
});
