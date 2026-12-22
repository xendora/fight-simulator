import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { PROP_SPECS } from "../src/content/props";
import { carShapes } from "../src/render/carShapes";
import { BIG, big, onlyShadow, plainShadow, plainShape } from "../src/render/shadows";

const boxOf = (geos: readonly THREE.BufferGeometry[]) => {
	const box = new THREE.Box3();
	for (const g of geos) {
		g.computeBoundingBox();
		box.union(g.boundingBox as THREE.Box3);
	}
	return box;
};
const faces = (g: THREE.BufferGeometry) => (g.index?.count ?? 0) / 3;

/** Every face of it looks out from its middle (the sun's map is drawn from the faces turned from it: see three.js). */
function facesOut(g: THREE.BufferGeometry): boolean {
	const p = g.getAttribute("position") as THREE.BufferAttribute;
	const index = (g.index as THREE.BufferAttribute).array;
	const middle = boxOf([g]).getCenter(new THREE.Vector3());
	const at = (i: number) => new THREE.Vector3().fromBufferAttribute(p, index[i] as number);
	for (let i = 0; i < index.length; i += 3) {
		const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
		const n = b.clone().sub(a).cross(c.clone().sub(a));
		if (n.dot(a.clone().add(b).add(c).divideScalar(3).sub(middle)) <= 0) return false;
	}
	return true;
}

describe("the plain shapes that throw the shadows on low", () => {
	const limb = new THREE.CapsuleGeometry(0.07, 0.3, 8, 16);
	const cone = new THREE.CylinderGeometry(0.1, 0.3, 1, 24, 6);

	it("are about as big as what they stand for, in a few faces", () => {
		for (const [name, geo] of [["a limb", limb] as const, ["a cone", cone] as const]) {
			const plain = plainShape([geo], 6);
			expect(faces(plain), name).toBeLessThan(40);
			expect(faces(plain), name).toBeLessThan(faces(geo) / 4);
			const [own, theirs] = [boxOf([plain]), boxOf([geo])];
			const [size, wanted] = [own.getSize(new THREE.Vector3()), theirs.getSize(new THREE.Vector3())];
			expect(size.y, name).toBeCloseTo(wanted.y, 5);
			for (const k of ["x", "z"] as const) {
				expect(size[k] / wanted[k], `${name} ${k}`).toBeGreaterThan(0.85);
				expect(size[k] / wanted[k], `${name} ${k}`).toBeLessThan(1.25);
			}
			expect(facesOut(plain), name).toBe(true);
			for (const v of (plain.getAttribute("position") as THREE.BufferAttribute).array)
				expect(Number.isFinite(v)).toBe(true);
		}
	});

	it("taper as what they stand for does", () => {
		const p = plainShape([cone], 6).getAttribute("position") as THREE.BufferAttribute;
		const across = (y: number) => {
			let most = 0;
			for (let i = 0; i < p.count; i++)
				if (Math.abs(p.getY(i) - y) < 1e-6) most = Math.max(most, Math.hypot(p.getX(i), p.getZ(i)));
			return most;
		};
		expect(across(-0.5)).toBeGreaterThan(across(0.5) * 1.8);
	});

	it("a car's is a body and a cabin on it, inside the box the simulation gives it, or as good as", () => {
		const half = PROP_SPECS.car.half;
		const shapes = carShapes("sedan", half);
		const plain = plainShape([shapes.lower, shapes.cabin], 4);
		expect(faces(plain)).toBeLessThanOrEqual(40);
		const box = boxOf([plain]);
		expect(box.max.x).toBeLessThan(half.x * 1.05);
		expect(box.max.z).toBeLessThan(half.z * 1.05);
		expect(box.max.y).toBeLessThan(half.y * 1.01);
		expect(box.max.z - box.min.z).toBeGreaterThan(half.z * 1.8);
	});
});

describe("who the sun sees on low", () => {
	const sun = new THREE.Layers();
	sun.set(BIG);
	const picture = new THREE.Layers();

	it("what's big, drawn as itself; and a plain stand-in for the rest, that's never in the picture", () => {
		const wall = big(new THREE.Mesh(new THREE.BoxGeometry()));
		expect(wall.layers.test(sun)).toBe(true);
		expect(wall.layers.test(picture)).toBe(true);
		const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.07, 0.3, 8, 16));
		plainShadow(arm);
		const stand = arm.children[0] as THREE.Mesh;
		expect(arm.layers.test(sun)).toBe(false);
		expect(stand.layers.test(sun)).toBe(true);
		expect(stand.layers.test(picture)).toBe(false);
		expect(stand.castShadow).toBe(true);
		expect(onlyShadow(new THREE.Mesh()).layers.test(picture)).toBe(false);
	});

	it("many drawn at once have as many stand-ins, each where it is", () => {
		const legs = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.07, 0.3, 8, 16), new THREE.Material(), 40);
		plainShadow(legs);
		const stand = legs.children[0] as THREE.InstancedMesh;
		expect(stand.instanceMatrix).toBe(legs.instanceMatrix);
		expect(stand.count).toBe(40);
		legs.count = 12;
		expect(stand.count).toBe(12);
	});
});
