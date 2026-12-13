import { describe, expect, it } from "vitest";
import { WALL_DENTS, WallDents } from "../src/anim/wallDents";
import { cityArena } from "../src/content/city";

const walls = () => {
	const city = cityArena();
	return new WallDents(
		city.blocks.filter((b) => b.kind === "wall"),
		city.halfSize,
	);
};

describe("dents in the boundary walls", () => {
	it("finds the four inner faces, each looking into the arena", () => {
		const w = walls();
		expect(w.faces.length).toBe(4);
		for (const f of w.faces) {
			// On the edge of the arena, facing its middle.
			expect(Math.max(Math.abs(f.x), Math.abs(f.z))).toBeCloseTo(30, 6);
			expect(f.x * f.nx + f.z * f.nz).toBeCloseTo(-30, 6);
			expect(f.length).toBe(60);
			expect(f.height).toBe(3);
		}
	});

	it("dents the wall something hits, where it hit, and only inward", () => {
		const w = walls();
		const hit = { x: 29.7, y: 1.2, z: 4 };
		expect(w.dent(hit, 1.2, 0.3)).toBe(true);
		const face = w.faces.find((f) => f.nx === -1);
		expect(face).toBeDefined();
		if (!face) return;
		const at = face.locate(hit);
		expect(face.depthAt(at.u, at.v)).toBeGreaterThan(0.15);
		// Shallower toward its edge, untouched beyond it.
		expect(face.depthAt(at.u + 0.9, at.v)).toBeLessThan(face.depthAt(at.u, at.v));
		expect(face.depthAt(at.u + 2, at.v)).toBe(0);
		// Depth is always into the wall (never out toward the fighters), and the other walls are untouched.
		for (const f of w.faces) {
			for (const d of f.depths) expect(d).toBeGreaterThanOrEqual(0);
			if (f !== face) expect(Math.max(...f.depths)).toBe(0);
		}
		expect(w.scars.length).toBe(1);
		expect(w.made).toBe(1);
	});

	it("leaves alone a blow nowhere near a wall", () => {
		const w = walls();
		expect(w.dent({ x: 0, y: 1, z: 0 }, 1, 0.3)).toBe(false);
		expect(w.dent({ x: 27, y: 1, z: 0 }, 1, 0.3)).toBe(false);
		// A blast reaches further.
		expect(w.dent({ x: 27, y: 1, z: 0 }, 1.5, 0.3, 1, 4)).toBe(true);
		expect(w.made).toBe(1);
	});

	it("goes deeper when hit again, but never through", () => {
		const w = walls();
		const hit = { x: -30, y: 1.5, z: -10 };
		w.dent(hit, 1, 0.2);
		const once = w.deepest;
		w.dent(hit, 1, 0.2);
		expect(w.deepest).toBeGreaterThan(once);
		for (let i = 0; i < 20; i++) w.dent(hit, 1, 0.3);
		expect(w.deepest).toBeLessThanOrEqual(WALL_DENTS.maxDepth);
		// No more scars are remembered than there are patches of cracks to lay.
		for (let i = 0; i < 100; i++) w.dent({ x: -30, y: 1.5, z: -20 + i * 0.3 }, 0.6, 0.1);
		expect(w.scars.length).toBeLessThanOrEqual(WALL_DENTS.maxScars);
		expect(w.made).toBe(122);
	});

	it("keeps the top edge and the ends where they are, so the wall still meets its cap and its neighbours", () => {
		const w = walls();
		w.dent({ x: 30, y: 3, z: 0 }, 1.5, 0.4);
		w.dent({ x: 30, y: 1.5, z: 29.9 }, 1.5, 0.4);
		const face = w.faces.find((f) => f.nx === -1);
		if (!face) throw new Error("no wall at +x");
		const row = face.nu + 1;
		for (let i = 0; i <= face.nu; i++) expect(face.depths[face.nv * row + i]).toBe(0);
		for (let j = 0; j <= face.nv; j++) {
			expect(face.depths[j * row]).toBe(0);
			expect(face.depths[j * row + face.nu]).toBe(0);
		}
		expect(w.deepest).toBeGreaterThan(0.1);
	});

	it("is whole again for a new fight", () => {
		const w = walls();
		w.dent({ x: 30, y: 1, z: 0 }, 1, 0.3);
		const before = w.version;
		w.reset();
		expect(w.deepest).toBe(0);
		expect(w.scars.length).toBe(0);
		expect(w.made).toBe(0);
		expect(w.version).toBeGreaterThan(before);
		expect(w.faces.every((f) => f.dirty !== null)).toBe(true);
	});
});
