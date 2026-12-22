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

	it("breaks out in layers: a cliff at its rim, shelves inside, a ragged outline, and dust round it", () => {
		const w = walls();
		const hit = { x: 29.7, y: 1.4, z: -6 };
		w.dent(hit, 1.4, 0.3);
		const face = w.faces.find((f) => f.nx === -1);
		if (!face) throw new Error("no wall at +x");
		const at = face.locate(hit);
		// Out from the middle, grid point by grid point: it broke out in flat pieces, so the depth runs straight
		// across each (on many points it doesn't bend at all) and turns sharply between them; and the rim is a
		// cliff: a few centimetres in from where it's whole, it's well down, not feathered out to nothing.
		const cell = face.length / face.nu;
		const depths: number[] = [];
		for (let r = -1.5; r <= 1.5; r += cell) depths.push(face.depthAt(at.u + r, at.v));
		const bends: number[] = [];
		for (let i = 1; i < depths.length - 1; i++) {
			const [a, b, c] = [depths[i - 1], depths[i], depths[i + 1]] as [number, number, number];
			if (a > 0 && b > 0 && c > 0) bends.push(Math.abs(a - 2 * b + c));
		}
		expect(bends.filter((x) => x < 0.004).length).toBeGreaterThan(bends.length * 0.4);
		expect(bends.filter((x) => x > 0.02).length).toBeGreaterThanOrEqual(1);
		let rim = depths.length - 1;
		while (rim > 0 && (depths[rim] as number) <= 0) rim--;
		// (Within three grid squares of where it's whole, it's already well down.)
		expect(depths[rim - 3] as number).toBeGreaterThan(0.03);
		// Ragged: how far out it's broken differs from one direction to another.
		const reach = (a: number) => {
			let r = 0;
			while (r < 1.5 && face.depthAt(at.u + Math.cos(a) * r, at.v + Math.sin(a) * r) > 0) r += 0.02;
			return r;
		};
		const reaches = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => reach((k / 8) * Math.PI * 2));
		expect(Math.max(...reaches) - Math.min(...reaches)).toBeGreaterThan(0.1);
		// Never past its radius; dust beyond the hollow, and none on the face far off.
		expect(Math.max(...reaches)).toBeLessThanOrEqual(1.4 + (2 * face.length) / face.nu);
		const row = face.nu + 1;
		const k = (u: number, v: number) =>
			Math.round(v / (face.height / face.nv)) * row + Math.round((u + face.length / 2) / (face.length / face.nu));
		expect(face.dust[k(at.u + 1.6, at.v)]).toBeGreaterThan(0);
		expect(face.depths[k(at.u + 1.6, at.v)]).toBe(0);
		expect(face.dust[k(at.u + 3, at.v)]).toBe(0);
		// A body leaves it hardly blackened; a blast blackens it.
		expect(Math.max(...face.scorch)).toBeLessThan(0.6);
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
		expect(w.fights).toBe(1);
		expect(w.faces.every((f) => f.dust.every((d) => d === 0) && f.scorch.every((d) => d === 0))).toBe(true);
		expect(w.version).toBeGreaterThan(before);
		expect(w.faces.every((f) => f.dirty !== null)).toBe(true);
	});
});
