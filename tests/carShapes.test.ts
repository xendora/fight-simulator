import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { PROP_SPECS } from "../src/content/props";
import { type CarBody, carShapes } from "../src/render/carShapes";

const KINDS: readonly CarBody[] = ["sedan", "hatch", "estate", "taxi", "van"];
const halfOf = (kind: CarBody) => (kind === "van" ? PROP_SPECS.van.half : PROP_SPECS.car.half);

function points(g: THREE.BufferGeometry): THREE.Vector3[] {
	const p = g.getAttribute("position") as THREE.BufferAttribute;
	return Array.from({ length: p.count }, (_, i) => new THREE.Vector3(p.getX(i), p.getY(i), p.getZ(i)));
}

/** The triangles of a geometry drawn in a group of it (by its material's index). */
function trianglesIn(g: THREE.BufferGeometry, material: number): number {
	return g.groups.filter((x) => x.materialIndex === material).reduce((n, x) => n + x.count / 3, 0);
}

describe("car shapes", () => {
	for (const kind of KINDS) {
		const half = halfOf(kind);
		const s = carShapes(kind, half);
		const all = [s.lower, s.cabin, s.wheels];

		it(`a ${kind} stays inside the box the simulation gives it`, () => {
			for (const g of all)
				for (const p of points(g)) {
					expect(Math.abs(p.x)).toBeLessThanOrEqual(half.x + 1e-6);
					expect(Math.abs(p.y)).toBeLessThanOrEqual(half.y + 1e-6);
					expect(Math.abs(p.z)).toBeLessThanOrEqual(half.z + 1e-6);
				}
		});

		it(`a ${kind}'s skin faces out: the roof up, the doors out to the side`, () => {
			const cabin = points(s.cabin);
			const nc = s.cabin.getAttribute("normal") as THREE.BufferAttribute;
			// The highest point on the middle of the roof (not the taxi's sign, nor the estate's rails: they're near it).
			let top = -1;
			for (const [i, p] of cabin.entries())
				if (Math.abs(p.x) < 0.02 && (top < 0 || p.y > (cabin[top] as THREE.Vector3).y)) top = i;
			if (kind !== "taxi") expect(nc.getY(top)).toBeGreaterThan(0.8);
			// The furthest point out along the side, halfway up the body, by the doors.
			const lower = points(s.lower);
			const nl = s.lower.getAttribute("normal") as THREE.BufferAttribute;
			let side = 0;
			for (const [i, p] of lower.entries())
				if (Math.abs(p.z) < 0.3 && p.y < s.belt - 0.1 && p.x > (lower[side] as THREE.Vector3).x) side = i;
			expect(nl.getX(side)).toBeGreaterThan(0.7);
		});

		it(`a ${kind} isn't empty: there are seats in it, and an engine under its bonnet`, () => {
			const ground = -half.y;
			// Seats: points of the cabin's mesh well inside it, below the belt line (the shell has none there).
			const seats = points(s.cabin).filter((p) => Math.abs(p.x) < half.x * 0.6 && p.y < s.belt - 0.15);
			expect(seats.length).toBeGreaterThan(30);
			// An engine: points of the body's mesh well inside it, in front of the cabin.
			const engine = points(s.lower).filter(
				(p) => Math.abs(p.x) < 0.3 && p.z > half.z * 0.45 && p.y > ground + 0.4 && p.y < s.belt - 0.1,
			);
			expect(engine.length).toBeGreaterThan(8);
		});

		it(`a ${kind} is a few draws, every one of them in the car's materials, on a budget`, () => {
			// The body: paint and lights; the cabin: paint, glass (and the taxi's sign); the wheels: tyres and paint.
			expect(s.lower.groups.map((g) => g.materialIndex)).toEqual([0, 1]);
			expect(s.cabin.groups.map((g) => g.materialIndex)).toEqual(kind === "taxi" ? [0, 1, 2] : [0, 1]);
			expect(s.wheels.groups.map((g) => g.materialIndex)).toEqual([0, 1]);
			expect(trianglesIn(s.cabin, 1)).toBeGreaterThan(40);
			// Every point says what it's made of (one shader for all of it: see `CarModel`).
			for (const g of all) {
				expect(g.getAttribute("color")).toBeDefined();
				expect(g.getAttribute("finish")?.itemSize).toBe(4);
				expect(g.index).not.toBeNull();
			}
			// The browser tests draw every car on a software renderer: keep them in bounds.
			const tris = all.reduce((n, g) => n + (g.index as THREE.BufferAttribute).count / 3, 0);
			const verts = all.reduce((n, g) => n + g.getAttribute("position").count, 0);
			expect(tris).toBeLessThan(5400);
			expect(verts).toBeLessThan(5000);
		});
	}

	it("puts each wheel's points with its own wheel", () => {
		const s = carShapes("sedan", PROP_SPECS.car.half);
		const p = points(s.wheels);
		expect(s.wheelOf.length).toBe(p.length);
		for (const [i, q] of p.entries()) {
			const c = s.wheelAt[s.wheelOf[i] as number] as THREE.Vector3;
			expect(q.distanceTo(c)).toBeLessThan(s.tyre + 0.05);
		}
	});
});
