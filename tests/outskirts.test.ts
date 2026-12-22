import { describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { OUTSKIRTS, outskirtsBlocks, toRoad } from "../src/render/beyond";

describe("the streets beyond the walls", () => {
	const half = cityArena().halfSize;
	const blocks = outskirtsBlocks(half);

	it("runs a road round the walls, with a pavement between them and it", () => {
		// (The walls' far faces are a metre out from the block.)
		const pavement = OUTSKIRTS.line - OUTSKIRTS.road;
		expect(toRoad(half + 1)).toBeGreaterThan(OUTSKIRTS.road);
		expect(toRoad(half + 1)).toBeLessThanOrEqual(OUTSKIRTS.line);
		expect(toRoad(OUTSKIRTS.first)).toBe(0);
		expect(pavement).toBeGreaterThan(2);
	});

	it("puts every block outside the walls, off the roads, and none over another", () => {
		expect(blocks.length).toBeGreaterThan(30);
		for (const b of blocks) {
			const reach = Math.max(Math.abs(b.x0), Math.abs(b.x1), Math.abs(b.z0), Math.abs(b.z1));
			expect(reach).toBeGreaterThan(half + 1);
			// Not inside the block the fight is in (with its walls).
			const inside = b.x1 > -half - 1 && b.x0 < half + 1 && b.z1 > -half - 1 && b.z0 < half + 1;
			expect(inside).toBe(false);
			// Its edges are on the building line: no road comes nearer the middle of it.
			for (const v of [b.x0, b.x1, b.z0, b.z1]) expect(toRoad(v)).toBeCloseTo(OUTSKIRTS.line, 5);
			expect(b.ring).toBeGreaterThanOrEqual(1);
		}
		for (const [i, a] of blocks.entries()) {
			for (const b of blocks.slice(i + 1)) {
				const overlap = a.x0 < b.x1 && b.x0 < a.x1 && a.z0 < b.z1 && b.z0 < a.z1;
				expect(overlap).toBe(false);
			}
		}
	});

	it("stays within the ground it's drawn on", () => {
		for (const b of blocks) {
			for (const v of [b.x0, b.x1, b.z0, b.z1]) expect(Math.abs(v)).toBeLessThanOrEqual(OUTSKIRTS.far);
		}
	});
});
