import * as THREE from "three/webgpu";
import { beforeAll, describe, expect, it } from "vitest";
import { groundKeeps, indoorGround } from "../src/anim/floorDamage";
import { LAIN, type Lying, Stains } from "../src/anim/stains";
import { Terrain } from "../src/anim/terrain";
import type { Mark } from "../src/anim/traces";
import { cityArena } from "../src/content/city";
import { STAINS } from "../src/content/stains";
import { GroundMarks } from "../src/render/groundMarks";
import { puddleAt, streetMask } from "../src/render/streetPaint";
import { standInCanvas } from "./support/canvas";

/** What lies on the ground (src/anim/stains.ts), and the marks on it (src/render/groundMarks.ts). */

beforeAll(standInCanvas);

const city = cityArena();
const street = () => new Terrain(city.halfSize, groundKeeps(city.structures), undefined, indoorGround(city.structures));
const lying: Lying = { dust: 0, oil: 0, water: 0 };

/** How far a pool goes from its middle, each of so many ways round. */
function outline(s: Stains, of: "oil" | "water", x: number, z: number, ways = 48): number[] {
	return Array.from({ length: ways }, (_, k) => {
		const a = (k / ways) * 2 * Math.PI;
		let r = 0;
		while (s.at(x + Math.cos(a) * r, z + Math.sin(a) * r, lying)[of] > 0.5) r += 0.02;
		return r;
	});
}

describe("dust on the ground", () => {
	it("adds up, thinning out to nothing at its reach, and is swept away", () => {
		const s = new Stains(street());
		s.settle(0, 0, 2, 0.3, 0);
		const once = s.at(0, 0, lying).dust;
		expect(once).toBeCloseTo(0.3, 1);
		expect(s.at(1, 0, lying).dust).toBeLessThan(once);
		expect(s.at(1, 0, lying).dust).toBeGreaterThan(0.02);
		expect(s.at(2.8, 0, lying).dust).toBe(0);
		for (let i = 0; i < 40; i++) s.settle(0, 0, 2, 0.3, 0);
		expect(s.at(0, 0, lying).dust).toBeGreaterThan(0.95);
		s.sweep(0, 0, 1);
		expect(s.at(0, 0, lying).dust).toBeLessThan(0.05);
		expect(s.at(1.4, 0, lying).dust).toBeGreaterThan(0.5);
	});

	it("is the colour of all that fell there, by how much there was of each", () => {
		const s = new Stains(street());
		const red = () => (s.bytes[s.bytes.length / 2 - 2 + LAIN.brick] as number) / 255;
		s.settle(0, 0, 2, 0.4, 1);
		expect(red()).toBeCloseTo(1, 1);
		s.settle(0, 0, 2, 0.4, 0);
		expect(red()).toBeGreaterThan(0.45);
		expect(red()).toBeLessThan(0.8);
	});
});

describe("a pool", () => {
	it("goes as far as it has got, a little out of round, and never back", () => {
		const s = new Stains(street());
		s.spread("water", 1.1, 0.7, 1.2);
		const small = outline(s, "water", 1.1, 0.7);
		for (const r of small) {
			expect(r).toBeGreaterThan(1.2 * 0.75);
			expect(r).toBeLessThan(1.2 * 1.25);
		}
		expect(Math.max(...small) - Math.min(...small)).toBeGreaterThan(0.15);
		s.spread("water", 1.1, 0.7, 2.4);
		const big = outline(s, "water", 1.1, 0.7);
		for (const [i, r] of big.entries()) expect(r).toBeGreaterThan(small[i] as number);
		s.clean();
		s.spread("water", 1.1, 0.7, 1.5);
		expect(s.dirty).toBeNull();
		// (Oil lies in it, and is a pool of its own.)
		expect(s.at(1.1, 0.7, lying)).toMatchObject({ dust: 0, oil: 0, water: 1 });
	});

	it("has the same outline from the same spot, and another from another", () => {
		const [a, b, c] = [new Stains(street()), new Stains(street()), new Stains(street())];
		a.spread("oil", 3, 3, 1.6);
		b.spread("oil", 3, 3, 1.6);
		c.spread("oil", 3.25, 3, 1.6);
		expect(outline(a, "oil", 3, 3)).toEqual(outline(b, "oil", 3, 3));
		expect(outline(a, "oil", 3, 3)).not.toEqual(outline(c, "oil", 3.25, 3));
	});

	it("doesn't go through a building's walls", () => {
		const shop = city.structures[0];
		if (!shop) throw new Error("no shop");
		// Up against its front wall, out in the street.
		const [x, z] = [shop.center.x, shop.center.z + shop.size.z / 2 + 0.6];
		const ground = street();
		expect(ground.indoors(x, z)).toBe(false);
		expect(ground.indoors(x, z - 1.4)).toBe(true);
		const s = new Stains(ground);
		s.spread("water", x, z, 2.6);
		expect(s.at(x, z + 1.6, lying).water).toBeGreaterThan(0.5);
		expect(s.at(x, z - 1.4, lying).water).toBeLessThan(0.5);
	});
});

describe("what's sent to the graphics card", () => {
	it("is what has changed, and no more", () => {
		const s = new Stains(street());
		expect(s.dirty).toBeNull();
		s.settle(5, -12, 1.5, 0.5, 0);
		s.spread("oil", 4, -9, 1);
		const [i0, i1, j0, j1] = s.dirty as [number, number, number, number];
		const row = Math.sqrt(s.bytes.length / 4);
		const used = Array.from({ length: row }, (_, j) => s.bytes.subarray(j * row * 4, (j + 1) * row * 4).some((b) => b));
		expect([j0, j1]).toEqual([used.indexOf(true), used.lastIndexOf(true)]);
		expect(j1 - j0).toBeLessThan(30);
		expect(i1 - i0).toBeLessThan(30);
		for (let k = 0; k < s.bytes.length; k += 4) {
			const i = (k / 4) % row;
			if (i < i0 || i > i1) expect(s.bytes[k] || s.bytes[k + LAIN.oil], `column ${i}`).toBe(0);
		}
		s.clean();
		expect(s.dirty).toBeNull();
		// (All of it, once, for a new fight.)
		s.reset();
		expect(s.bytes.every((b) => b === 0)).toBe(true);
		expect(s.dirty).toEqual([0, row - 1, 0, row - 1]);
	});
});

describe("the street's own puddles", () => {
	it("are where they're drawn, for whoever steps in one", () => {
		const mask = streetMask(city);
		// (Made once: the shader's is this one.)
		expect(streetMask(city)).toBe(mask);
		const { data, width } = mask.image as { data: Uint8Array; width: number };
		let deep = 0;
		for (let k = 0; k < 4000; k++) {
			const x = -29 + ((k * 0.6180339887) % 1) * 58;
			const z = -29 + ((k * 0.7548776662) % 1) * 58;
			// As the shader finds it: u along x, and v up toward -z.
			const u = Math.floor((x / 60 + 0.5) * width);
			const v = Math.floor((0.5 - z / 60) * width);
			const wet = (data[(v * width + u) * 4 + 1] as number) / 255;
			expect(puddleAt(city, x, z)).toBeCloseTo(wet, 6);
			if (wet > 0.5) deep++;
		}
		expect(deep).toBeGreaterThan(40);
		expect(deep).toBeLessThan(1200);
		expect(puddleAt(city, 40, 0)).toBe(0);
	});
});

const print = (x: number, z: number, more: Partial<Mark> = {}): Mark => ({
	of: "water",
	shape: "left",
	x,
	z,
	yaw: 0,
	long: 0.145,
	wide: 0.058,
	much: 1,
	lasts: 10,
	seed: 0,
	run: 0,
	...more,
});

describe("the marks on the ground", () => {
	it("are a pool: nothing's made for one, and the oldest goes for the next once it's full", () => {
		const marks = new GroundMarks();
		const ground = new Terrain(30);
		const { mesh } = marks;
		const buffers = [mesh.instanceMatrix, ...Object.values(mesh.geometry.attributes)];
		const material = mesh.material;
		const place = new THREE.Matrix4();
		const spot = new THREE.Vector3();
		const xs = () =>
			Array.from({ length: mesh.count }, (_, i) => {
				mesh.getMatrixAt(i, place);
				return spot.setFromMatrixPosition(place).x;
			});
		// (One is always drawn, so there's a shader for it from the start; at no size, so there's nothing to see.)
		expect(mesh.count).toBe(1);
		mesh.getMatrixAt(0, place);
		expect(place.determinant()).toBe(0);
		for (let i = 0; i < STAINS.marks + 5; i++) marks.lay(print(i / 100, 0), false, ground);
		expect(marks.count).toBe(STAINS.marks);
		expect(mesh.count).toBe(STAINS.marks);
		const at = xs();
		for (let i = 0; i < 5; i++) expect(at[i]).toBeCloseTo((STAINS.marks + i) / 100, 5);
		expect(at[5]).toBeCloseTo(0.05, 5);
		expect(mesh.material).toBe(material);
		expect([mesh.instanceMatrix, ...Object.values(mesh.geometry.attributes)]).toEqual(buffers);
		marks.reset();
		expect(marks.count).toBe(0);
		expect(mesh.count).toBe(1);
		mesh.getMatrixAt(0, place);
		expect(place.determinant()).toBe(0);
	});

	it("lie on the ground as it's dug, facing the way they were going, as long and as wide as they are", () => {
		const marks = new GroundMarks();
		const ground = new Terrain(30);
		marks.lay(print(2, 1, { yaw: 0.7 }), false, ground);
		const place = new THREE.Matrix4();
		const [at, turned, size] = [new THREE.Vector3(), new THREE.Quaternion(), new THREE.Vector3()];
		const look = () => {
			marks.mesh.getMatrixAt(0, place);
			place.decompose(at, turned, size);
			return at.y;
		};
		const flat = look();
		expect(flat).toBeGreaterThan(0);
		expect(flat).toBeLessThan(0.03);
		const toe = new THREE.Vector3(0, 0, 1).applyQuaternion(turned);
		expect(toe.x).toBeCloseTo(Math.sin(0.7), 5);
		expect(toe.z).toBeCloseTo(Math.cos(0.7), 5);
		expect(size.x).toBeCloseTo(0.058, 5);
		expect(size.z).toBeCloseTo(0.145, 5);
		ground.crater(2, 1, 1.5, 0.4);
		marks.update(1 / 60, ground);
		expect(look()).toBeCloseTo(ground.heightAt(2, 1) + flat, 4);
		expect(at.y).toBeLessThan(-0.2);
	});

	it("are covered by what settles on them, the middle of it most", () => {
		const marks = new GroundMarks();
		const ground = new Terrain(30);
		for (const x of [0, 0.8, 3]) marks.lay(print(x, 0), false, ground);
		const much = () => [0, 1, 2].map((i) => marks.mesh.geometry.getAttribute("markTone").getW(i));
		const before = much() as [number, number, number];
		marks.cover(0, 0, 1.5, 0.6);
		const after = much() as [number, number, number];
		expect(after[0]).toBeCloseTo(before[0] * 0.4, 5);
		expect(after[1]).toBeGreaterThan(after[0]);
		expect(after[1]).toBeLessThan(before[1]);
		expect(after[2]).toBe(before[2]);
	});

	it("leave the picture's alpha as it is, and only change the colour of what they're on", () => {
		const m = new GroundMarks().mesh.material as THREE.Material;
		expect(m.blending).toBe(THREE.CustomBlending);
		expect([m.blendSrcAlpha, m.blendDstAlpha]).toEqual([THREE.ZeroFactor, THREE.OneFactor]);
		expect([m.blendSrc, m.blendDst]).toEqual([THREE.DstColorFactor, THREE.ZeroFactor]);
		expect(m.depthWrite).toBe(false);
	});
});
