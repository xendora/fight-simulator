import { describe, expect, it } from "vitest";
import { FIGURE, LIMP, LimpBodies, POINT } from "../src/anim/limp";

/** Someone standing at a spot, facing +z: their seven points. */
function standing(x: number, z: number, scale = 1): number[] {
	const f = FIGURE;
	const neck = (f.hip + f.spine) * scale;
	return [
		[x, f.hip * scale, z],
		[x, neck, z],
		[x, neck + f.neck * scale, z],
		[x + f.shoulder * scale, neck - (f.shoulderDrop + f.arm) * scale, z],
		[x - f.shoulder * scale, neck - (f.shoulderDrop + f.arm) * scale, z],
		[x + f.hipHalf * scale, (f.hip - f.leg) * scale, z],
		[x - f.hipHalf * scale, (f.hip - f.leg) * scale, z],
	].flat();
}

const LEFT = { x: 1, y: 0, z: 0 };
const DT = 1 / 60;
const at = (b: LimpBodies, i: number, k: number) => b.point(i, k, { x: 0, y: 0, z: 0 });
const gap = (a: { x: number; y: number; z: number }, c: { x: number; y: number; z: number }) =>
	Math.hypot(a.x - c.x, a.y - c.y, a.z - c.z);

/** Every point of a body is above the ground, and its sticks are their lengths. */
function sound(b: LimpBodies, i: number, scale = 1): void {
	for (let k = 0; k < 7; k++) {
		expect(at(b, i, k).y).toBeGreaterThanOrEqual((FIGURE.radius[k] as number) * scale - 1e-4);
	}
	expect(gap(at(b, i, POINT.pelvis), at(b, i, POINT.neck))).toBeCloseTo(FIGURE.spine * scale, 2);
	// Each limb from where it joins the trunk.
	const u = { ...b.spine(i) };
	const side = { x: b.side[i * 3] as number, y: b.side[i * 3 + 1] as number, z: b.side[i * 3 + 2] as number };
	expect(Math.hypot(side.x, side.y, side.z)).toBeCloseTo(1, 4);
	expect(Math.abs(side.x * u.x + side.y * u.y + side.z * u.z)).toBeLessThan(1e-3);
	const joint = (root: number, along: number, aside: number) => {
		const r = at(b, i, root);
		return {
			x: r.x + u.x * along * scale + side.x * aside * scale,
			y: r.y + u.y * along * scale + side.y * aside * scale,
			z: r.z + u.z * along * scale + side.z * aside * scale,
		};
	};
	for (const [end, root, along, aside, length] of [
		[POINT.handL, POINT.neck, -FIGURE.shoulderDrop, FIGURE.shoulder, FIGURE.arm],
		[POINT.handR, POINT.neck, -FIGURE.shoulderDrop, -FIGURE.shoulder, FIGURE.arm],
		[POINT.footL, POINT.pelvis, 0, FIGURE.hipHalf, FIGURE.leg],
		[POINT.footR, POINT.pelvis, 0, -FIGURE.hipHalf, FIGURE.leg],
	] as const) {
		const j = joint(root, along, aside);
		const tip = at(b, i, end);
		// (Never stretched; and only pressed shorter by the ground.)
		expect(gap(j, tip)).toBeLessThan(length * scale + 0.02);
		expect(gap(j, tip)).toBeGreaterThan(length * scale * 0.55);
	}
}

describe("limp bodies", () => {
	it("starts from how they stood, moving as they were", () => {
		const b = new LimpBodies(3);
		expect(b.active(1)).toBe(false);
		const pose = standing(4, -2);
		b.begin(1, pose, LEFT, { x: 3, y: 0, z: 0 }, 1);
		expect(b.active(1)).toBe(true);
		expect(Array.from(b.points.subarray(21, 42))).toEqual(pose.map((v) => Math.fround(v)));
		// Their head carries on the way they were going while their hips are held back.
		b.step(1, DT, { pin: "pelvis", at: { x: 4, y: FIGURE.hip, z: -2 } });
		expect(at(b, 1, POINT.pelvis).x).toBeCloseTo(4, 5);
		expect(at(b, 1, POINT.head).x).toBeGreaterThan(4.02);
		expect(b.active(0) || b.active(2)).toBe(false);
	});

	it("thrown down the street, trails from its hips, stays whole and above ground, and comes to rest lying down", () => {
		const b = new LimpBodies(1);
		b.begin(0, standing(0, 0), LEFT, { x: 0, y: 4, z: 9 }, 1);
		// The simulation's arc: up, along and down to the ground, then there.
		let y = 0;
		let vy = 4.5;
		let z = 0;
		let tumble = 0;
		let headBehind = 0;
		for (let t = 0; t < 60 * 5; t++) {
			if (y > 0 || vy > 0) {
				vy -= 20 * DT;
				y = Math.max(0, y + vy * DT);
				z += 9 * DT;
			}
			tumble = Math.min(Math.PI / 2, tumble + 7 * DT);
			const over = tumble / (Math.PI / 2);
			const lift = FIGURE.hip + ((FIGURE.radius[POINT.pelvis] as number) - FIGURE.hip) * over;
			b.step(0, DT, { pin: "pelvis", at: { x: 0, y: y + lift, z } });
			sound(b, 0);
			if (t === 12) headBehind = z - at(b, 0, POINT.head).z;
		}
		// In the air its head and shoulders were left behind its hips.
		expect(headBehind).toBeGreaterThan(0.1);
		// Lying down now: nothing of it far off the ground, hips where the simulation has them.
		expect(b.atRest(0)).toBe(true);
		expect(at(b, 0, POINT.pelvis).z).toBeCloseTo(z, 3);
		for (let k = 0; k < 7; k++) expect(at(b, 0, k).y).toBeLessThan(0.45);
		// Flat: shoulders and hips level, not stood on edge.
		expect(Math.abs(b.side[1] as number)).toBeLessThan(0.2);
		// And it stays exactly as it lies.
		const lies = Array.from(b.points);
		for (let t = 0; t < 120; t++) b.step(0, DT, { pin: "pelvis", at: { x: 0, y: FIGURE.radius[0] as number, z } });
		for (const [n, v] of lies.entries()) expect(Math.abs((b.points[n] as number) - v)).toBeLessThan(0.02);
	});

	it("held up by the neck, hangs from the fist: hips under it, feet under them, hands to the arm that has it", () => {
		const b = new LimpBodies(1);
		b.begin(0, standing(0, 0), LEFT, { x: 0, y: 0, z: 0 }, 1);
		const fist = { x: 0, y: 1.72, z: 0 };
		// (Whoever has them stands toward −z.)
		const holder = { x: 0, z: -1 };
		let highestFoot = 0;
		for (let t = 0; t < 60 * 4; t++) {
			b.step(0, DT, { pin: "neck", at: fist, holder });
			if (t > 60) highestFoot = Math.max(highestFoot, at(b, 0, POINT.footL).y, at(b, 0, POINT.footR).y);
			if (t > 20) sound(b, 0);
		}
		const neck = at(b, 0, POINT.neck);
		const pelvis = at(b, 0, POINT.pelvis);
		expect(gap(neck, fist)).toBeLessThan(0.01);
		expect(neck.y - pelvis.y).toBeGreaterThan(FIGURE.spine * 0.9);
		// Feet off the ground, kicking, but well under the hips.
		expect(highestFoot).toBeLessThan(pelvis.y - 0.35);
		expect(Math.min(at(b, 0, POINT.footL).y, at(b, 0, POINT.footR).y)).toBeGreaterThan(0.1);
		// Hands up at the arm, on the holder's side of the neck.
		for (const hand of [POINT.handL, POINT.handR]) {
			expect(at(b, 0, hand).y).toBeGreaterThan(neck.y - 0.3);
			expect(at(b, 0, hand).z).toBeLessThan(neck.z - 0.2);
		}
		// The head stays on top.
		expect(at(b, 0, POINT.head).y).toBeGreaterThan(neck.y + 0.05);
		// Still kicking: it never comes to rest in a fist.
		expect(b.atRest(0)).toBe(false);
	});

	it("seized where it lies, is drawn up to the fist, not snatched there", () => {
		const b = new LimpBodies(1);
		b.begin(0, standing(0, 0), LEFT, { x: 0, y: 0, z: 0 }, 1);
		for (let t = 0; t < 120; t++) b.step(0, DT, { pin: "pelvis", at: { x: 0, y: 0.16, z: 0 } });
		const fist = { x: 0.3, y: 1.7, z: 0.2 };
		let before = at(b, 0, POINT.neck);
		let most = 0;
		for (let t = 0; t < 60; t++) {
			b.step(0, DT, { pin: "neck", at: fist, holder: { x: 0, z: -1 } });
			const now = at(b, 0, POINT.neck);
			most = Math.max(most, gap(now, before));
			before = now;
		}
		expect(most).toBeLessThan(0.45);
		expect(gap(before, fist)).toBeLessThan(0.02);
	});

	it("keeps out of what's solid, and eases back into a pose when they get up", () => {
		const b = new LimpBodies(1);
		b.begin(0, standing(0, 0), LEFT, { x: 0, y: 0, z: 0 }, 1);
		// A wall along x = 0.5: nothing of them goes past it.
		const keepOut = (p: { x: number; y: number; z: number }, r: number, out: { x: number; y: number; z: number }) => {
			out.x = Math.min(0, 0.5 - r - p.x);
			out.y = 0;
			out.z = 0;
			return out.x < 0;
		};
		for (let t = 0; t < 120; t++) {
			b.step(0, DT, { pin: "pelvis", at: { x: 0.2, y: 0.16, z: 0 }, keepOut });
			for (let k = 0; k < 7; k++) expect(at(b, 0, k).x).toBeLessThanOrEqual(0.5 + 1e-6);
		}
		// Up again: from lying to the pose they're given, in LIMP.rise seconds, without a jump.
		const pose = standing(0.2, 0);
		let frames = 0;
		let before = Array.from(b.points);
		while (!b.rise(0, pose, LEFT, DT)) {
			frames++;
			for (let n = 0; n < 21; n++) expect(Math.abs((b.points[n] as number) - (before[n] as number))).toBeLessThan(0.3);
			before = Array.from(b.points);
			if (frames > 100) break;
		}
		expect(frames).toBe(Math.round(LIMP.rise * 60) - 1);
		for (let n = 0; n < 21; n++) expect(Math.abs((before[n] as number) - (pose[n] as number))).toBeLessThan(0.12);
		expect(b.active(0)).toBe(false);
		// (And as slowly as they're told to: somebody hurt takes a while over it.)
		b.begin(0, standing(0, 0), LEFT, { x: 0, y: 0, z: 0 }, 1);
		for (let t = 0; t < 60; t++) b.step(0, DT, { pin: "pelvis", at: { x: 0.2, y: 0.16, z: 0 } });
		let slowly = 0;
		while (!b.rise(0, pose, LEFT, DT, 1) && slowly < 200) slowly++;
		expect(slowly).toBeCloseTo(60, -0.5);
	});
});
