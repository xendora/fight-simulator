import { describe, expect, it } from "vitest";
import { besideWriting, fanOut } from "../src/render/damageNumbers";

/** Damage numbers from a quick string stand side by side, so that each can be read. */

describe("where a damage number goes", () => {
	const put = (at: number, half: number, up: { at: number; half: number }[]) => {
		const x = fanOut(at, half, up);
		up.push({ at: x, half });
		return x;
	};
	const apart = (up: { at: number; half: number }[]) => {
		let least = Number.POSITIVE_INFINITY;
		for (const [i, a] of up.entries())
			for (const b of up.slice(i + 1)) least = Math.min(least, Math.abs(a.at - b.at) - a.half - b.half);
		return least;
	};

	it("over its blow, if there's nothing there", () => {
		expect(fanOut(0.4, 0.2, [])).toBe(0.4);
		expect(fanOut(0.4, 0.2, [{ at: 1.5, half: 0.2 }])).toBe(0.4);
	});

	it("beside those that are, as near as there's room: to one side, then the other", () => {
		const up: { at: number; half: number }[] = [];
		expect(put(0, 0.2, up)).toBe(0);
		const [second, third] = [put(0.05, 0.2, up), put(0, 0.2, up)];
		expect(second).toBeGreaterThan(0.4);
		expect(third).toBeLessThan(-0.4);
		expect(Math.max(second, -third)).toBeLessThan(0.5);
		// (Between two with a gap between them, if it fits.)
		const gap = [
			{ at: -0.6, half: 0.2 },
			{ at: 0.6, half: 0.2 },
		];
		expect(fanOut(0.3, 0.2, gap)).toBeCloseTo(0.15);
	});

	it("six at once, of all sizes, are never on top of each other nor far from their blow", () => {
		const up: { at: number; half: number }[] = [];
		for (const [i, half] of [0.14, 0.22, 0.16, 0.26, 0.14, 0.2].entries()) {
			const at = 0.1 * Math.sin(i * 2.4);
			expect(Math.abs(put(at, half, up) - at)).toBeLessThan(1.6);
		}
		expect(apart(up)).toBeGreaterThan(0.04);
	});

	it("beside a call-out it would be behind, on the side toward the middle of the picture", () => {
		const left = { left: 0.06, right: 0.25, top: 0.4, bottom: 0.47 };
		const below = { ...left, right: 0.31, top: 0.48, bottom: 0.55 };
		const right = { left: 0.7, right: 0.94, top: 0.4, bottom: 0.47 };
		const all = [left, below, right];
		// (Clear of them all, it stays where it was.)
		expect(besideWriting(0.5, 0.43, 0.02, 0.02, all)).toBe(0.5);
		expect(besideWriting(0.15, 0.3, 0.02, 0.02, all)).toBe(0.15);
		expect(besideWriting(0.24, 0.43, 0.02, 0.02, all)).toBeCloseTo(0.27);
		expect(besideWriting(0.9, 0.43, 0.02, 0.02, all)).toBeCloseTo(0.68);
		// (Reaching both of those on the left: beside the wider.)
		expect(besideWriting(0.1, 0.475, 0.02, 0.02, all)).toBeCloseTo(0.33);
	});
});
