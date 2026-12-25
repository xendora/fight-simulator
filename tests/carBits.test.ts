import * as THREE from "three/webgpu";
import { beforeAll, describe, expect, it } from "vitest";
import { Terrain } from "../src/anim/terrain";
import { PROP_SPECS } from "../src/content/props";
import { CAR_BITS, CarBits } from "../src/render/carBits";
import { CarModel } from "../src/render/carModel";
import { standInCanvas } from "./support/canvas";

beforeAll(standInCanvas);

const half = PROP_SPECS.car.half;

function street(cars: number): { bits: CarBits; cars: CarModel[] } {
	const bits = new CarBits();
	const made = Array.from({ length: cars }, (_, i) => {
		const car = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		car.attachLoose(bits);
		car.root.position.set(i * 6, half.y, 0);
		car.root.updateMatrixWorld(true);
		return car;
	});
	return { bits, cars: made };
}

/** Everything drawn in the group, and what it's made of. */
function made(bits: CarBits): Set<unknown> {
	const all = new Set<unknown>();
	bits.group.traverse((o) => {
		all.add(o);
		if (o instanceof THREE.Mesh || o instanceof THREE.Sprite) all.add(o.geometry).add(o.material);
	});
	return all;
}

const shown = (bits: CarBits, kind: typeof THREE.Mesh | typeof THREE.Sprite) =>
	bits.group.children.filter((o) => o.visible && o instanceof kind);

describe("what comes off cars", () => {
	it("nothing's made for it in a fight, however many are wrecked", () => {
		const { bits, cars } = street(5);
		const before = made(bits);
		for (let i = 0; i < 600; i++) {
			const car = cars[i % cars.length] as CarModel;
			car.dent({ x: car.root.position.x + half.x, y: half.y, z: 0.4 }, 0.95);
			car.burning = i % 3 === 0;
			car.setDamage(i > 100 ? 1 : i / 100);
			for (const c of cars) c.update(1 / 60);
			bits.update(1 / 60);
			expect(bits.flying.shards).toBeLessThanOrEqual(CAR_BITS.shards);
			expect(bits.flying.puffs).toBeLessThanOrEqual(CAR_BITS.puffs);
		}
		const after = made(bits);
		expect(after.size).toBe(before.size);
		for (const x of after) expect(before.has(x)).toBe(true);
		// (All of them were wanted.)
		expect(bits.flying.shards).toBe(CAR_BITS.shards);
		expect(bits.flying.puffs).toBeGreaterThan(CAR_BITS.puffs * 0.8);
	});

	it("a heavy hit knocks bits off where it lands, in the car's own paint and glass; a light one none", () => {
		const { bits, cars } = street(1);
		const car = cars[0] as CarModel;
		const at = { x: half.x, y: half.y, z: 0.4 };
		car.dent(at, 0.3);
		expect(bits.flying.shards).toBe(0);
		car.setDamage(0.8);
		car.dent(at, 0.95);
		const shards = shown(bits, THREE.Mesh) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardNodeMaterial>[];
		expect(shards.length).toBe(3);
		for (const s of shards) expect(s.position.distanceTo(new THREE.Vector3(at.x, at.y, at.z))).toBeLessThan(1e-6);
		const body = (car.root.children[0] as THREE.Object3D).children.find(
			(o) => o instanceof THREE.Mesh && Array.isArray(o.material) && o.material.length === 3,
		) as THREE.Mesh;
		const [paint, glass] = body.material as THREE.MeshStandardNodeMaterial[];
		expect(
			shards.map((s) => s.material.map === glass?.map && s.material.color.equals(glass?.color as THREE.Color)),
		).toEqual(expect.arrayContaining([true, true]));
		expect(shards.some((s) => s.material.color.equals(paint?.color as THREE.Color))).toBe(true);
	});

	it("shards fall to the ground, into a hole dug in it too, and are gone in a few seconds", () => {
		const { bits, cars } = street(1);
		const ground = new Terrain(30);
		// (A wide, deep one right under the car.)
		ground.crater(0, 0, 9, 0.5);
		(cars[0] as CarModel).dent({ x: half.x, y: half.y, z: 0.4 }, 0.95);
		for (let i = 0; i < 120; i++) bits.update(1 / 60, ground);
		const lying = shown(bits, THREE.Mesh);
		expect(lying.length).toBe(3);
		for (const { position: at } of lying) {
			const floor = ground.heightAt(at.x, at.z);
			expect(floor).toBeLessThan(-0.05);
			expect(at.y).toBeGreaterThanOrEqual(floor);
			expect(at.y).toBeLessThan(floor + 0.2);
		}
		for (let i = 0; i < 120; i++) bits.update(1 / 60, ground);
		expect(shown(bits, THREE.Mesh)).toEqual([]);
	});

	it("smoke that can still be seen is never taken for the next puff", () => {
		const bits = new CarBits();
		const from = new THREE.Vector3(0, 1, 0);
		for (let i = 0; i < CAR_BITS.puffs * 2; i++) bits.puff(from, false);
		expect(bits.flying.puffs).toBe(CAR_BITS.puffs);
		bits.update(0.5);
		const where = shown(bits, THREE.Sprite).map((s) => s.position.clone());
		bits.puff(from, false);
		for (const [i, s] of shown(bits, THREE.Sprite).entries())
			expect(s.position.equals(where[i] as THREE.Vector3)).toBe(true);
	});

	it("a new fight starts with none in the street, and the warm-up shows them all without using them up", () => {
		const { bits, cars } = street(1);
		(cars[0] as CarModel).dent({ x: half.x, y: half.y, z: 0.4 }, 0.95);
		bits.puff(new THREE.Vector3(), true);
		bits.reset();
		expect(bits.flying).toEqual({ shards: 0, puffs: 0 });
		expect(bits.group.children.some((o) => o.visible)).toBe(false);
		bits.showExtras(true);
		expect(bits.group.children.every((o) => o.visible)).toBe(true);
		expect(bits.flying).toEqual({ shards: 0, puffs: 0 });
		bits.showExtras(false);
		expect(bits.group.children.some((o) => o.visible)).toBe(false);
	});
});
