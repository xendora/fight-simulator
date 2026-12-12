import * as THREE from "three/webgpu";
import { beforeAll, describe, expect, it } from "vitest";
import { PROP_SPECS } from "../src/content/props";
import { CarModel } from "../src/render/carModel";

// The car's textures are drawn on a canvas; give Node a do-nothing one.
beforeAll(() => {
	const g = new Proxy({}, { get: () => () => ({ addColorStop: () => {} }), set: () => true });
	(globalThis as { document?: unknown }).document = {
		createElement: () => ({ width: 0, height: 0, getContext: () => g }),
	};
});

const half = PROP_SPECS.car.half;

/** Every vertex position of the car's painted body, in the car's frame. */
function bodyShape(car: CarModel): number[] {
	// (The car is built as a front half and a rear half: the body is the first piece of each.)
	return car.root.children.flatMap((half) => {
		const body = half.children[0] as THREE.Mesh;
		return Array.from((body.geometry.getAttribute("position") as THREE.BufferAttribute).array);
	});
}

function moved(a: number[], b: number[]): number {
	let most = 0;
	for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs((a[i] as number) - (b[i] as number)));
	return most;
}

describe("car damage looks", () => {
	it("a single punch leaves a dent you can see", () => {
		const car = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		car.setDamage(0);
		const before = bodyShape(car);
		// A 1 X strike on the driver's side, as the simulation reports it.
		car.dent({ x: half.x + 0.1, y: 0.1, z: 0.4 }, 0.4);
		expect(moved(before, bodyShape(car))).toBeGreaterThan(0.15);
	});

	it("dents only near where it was hit", () => {
		const car = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		car.setDamage(0);
		const before = bodyShape(car);
		car.dent({ x: half.x + 0.1, y: 0.1, z: half.z - 0.3 }, 0.6);
		const after = bodyShape(car);
		// The far end of the car is untouched.
		for (let i = 0; i < before.length; i += 3) {
			if ((before[i + 2] as number) < -half.z + 0.5)
				expect(moved(before.slice(i, i + 3), after.slice(i, i + 3))).toBe(0);
		}
	});

	it("gets visibly worse as the car loses health, and a wreck is crushed and charred", () => {
		const car = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		car.setDamage(0);
		const fresh = bodyShape(car);
		// (The front half's pieces, in the order they're built: body, cabin, roof.)
		const roof = (car.root.children[0] as THREE.Object3D).children[2] as THREE.Mesh;
		const roofTop = () => {
			roof.geometry.computeBoundingBox();
			return (roof.geometry.boundingBox as THREE.Box3).max.y;
		};
		const freshRoof = roofTop();
		const paint = (roof.material as THREE.MeshStandardMaterial).color.clone();

		car.setDamage(0.5);
		const half_ = bodyShape(car);
		expect(moved(fresh, half_)).toBeGreaterThan(0.03);

		car.setDamage(1);
		expect(moved(fresh, bodyShape(car))).toBeGreaterThan(moved(fresh, half_));
		// The roof is pushed down, the paint is charred.
		expect(roofTop()).toBeLessThan(freshRoof - 0.1);
		const charred = (roof.material as THREE.MeshStandardMaterial).color;
		expect(charred.r + charred.g + charred.b).toBeLessThan((paint.r + paint.g + paint.b) * 0.5);
		expect(car.damage).toBe(1);
	});

	it("keeps its dents as the overall damage grows", () => {
		const car = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		car.setDamage(0);
		const before = bodyShape(car);
		car.dent({ x: half.x + 0.1, y: 0.1, z: 0.4 }, 0.5);
		car.setDamage(0.4);
		const dentedOnly = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		dentedOnly.setDamage(0.4);
		// Damaged and dented differs from merely damaged: the dent wasn't lost.
		expect(moved(bodyShape(dentedOnly), bodyShape(car))).toBeGreaterThan(0.15);
		expect(moved(before, bodyShape(car))).toBeGreaterThan(0.15);
	});

	it("is one car until it's cut in two; then its halves come apart, and sit together again for the next fight", () => {
		const car = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		const [front, rear] = car.root.children as [THREE.Object3D, THREE.Object3D];
		const gap = () => front.position.distanceTo(rear.position);
		// Whole: both halves exactly where they were built, however long it stands.
		for (let i = 0; i < 30; i++) car.update(1 / 60);
		expect(gap()).toBe(0);
		expect(Math.abs(front.rotation.y)).toBe(0);
		car.slice(true, 1);
		for (let i = 0; i < 90; i++) car.update(1 / 60);
		expect(gap()).toBeGreaterThan(0.4);
		// Each drops its cut end toward the road (never its wheels through it), and slews.
		expect(front.rotation.x).toBeLessThan(0);
		expect(rear.rotation.x).toBeGreaterThan(0);
		expect(Math.abs(front.rotation.y)).toBeGreaterThan(0.05);
		expect(front.position.y).toBeLessThanOrEqual(0);
		expect(front.position.y).toBeGreaterThan(-0.2);
		// It stays cut.
		const cut = gap();
		for (let i = 0; i < 60; i++) car.update(1 / 60);
		expect(gap()).toBeCloseTo(cut, 2);
		car.reset();
		expect(gap()).toBe(0);
		expect(Math.abs(front.rotation.x)).toBe(0);
	});
});
