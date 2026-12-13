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

/** The car's pieces. */
function pieces(car: CarModel): THREE.Object3D {
	return car.root.children[0] as THREE.Object3D;
}

/** Every vertex position of the car's painted body, in the car's frame. */
function bodyShape(car: CarModel): number[] {
	const body = pieces(car).children[0] as THREE.Mesh;
	return Array.from((body.geometry.getAttribute("position") as THREE.BufferAttribute).array);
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

	it("is drawn whole until it's cut; then only its own side of the cut, wherever the car has got to", () => {
		const car = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		// (Every piece of it carries the car's cut, as it lies in the world.)
		const clip = car.clip;
		pieces(car).traverse((o) => {
			if ((o as THREE.Mesh).isMesh) expect(o.userData.cut).toBe(clip);
		});
		const corners = [-1, 1].flatMap((x) =>
			[-1, 1].flatMap((y) => [-1, 1].map((z) => [x * half.x, y * half.y, z * half.z])),
		);
		const kept = (local: number[]) => {
			const world = new THREE.Vector3(...(local as [number, number, number])).applyMatrix4(car.root.matrixWorld);
			return world.x * clip.x + world.y * clip.y + world.z * clip.z + clip.w >= 0;
		};
		// Whole: nothing of it is clipped, wherever it is.
		car.root.position.set(4, 0.7, -9);
		car.root.rotation.set(0.2, 1.1, -0.1);
		car.place();
		car.root.updateMatrixWorld(true);
		expect(corners.every(kept)).toBe(true);
		expect(car.isCut).toBe(false);
		// Cut corner to corner, a little off the middle: each corner is kept or not by its own side of the cut,
		// in the car's own frame, however the car lies in the world.
		const cut = { x: 0.8, y: 0, z: -0.6, d: 0.3 };
		car.setCut(cut);
		for (const turn of [0, 0.9, 2.4]) {
			car.root.position.set(4 + turn, 0.7, -9);
			car.root.rotation.set(0.2 * turn, 1.1 + turn, -0.1);
			car.place();
			for (const c of corners) {
				const side = cut.x * (c[0] as number) + cut.y * (c[1] as number) + cut.z * (c[2] as number) + cut.d;
				expect(kept(c)).toBe(side >= 0);
			}
		}
		expect(corners.some(kept)).toBe(true);
		expect(corners.every(kept)).toBe(false);
		// Whole again for the next fight.
		car.reset();
		expect(car.isCut).toBe(false);
		expect(corners.every(kept)).toBe(true);
	});

	it("gives the part cut off it the dents the car had", () => {
		const car = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		car.root.updateMatrixWorld(true);
		car.dent({ x: half.x, y: 0, z: 0.4 }, 0.9);
		car.setDamage(0.5);
		const other = new CarModel(0xaa2222, half, new THREE.MeshStandardMaterial());
		expect(moved(bodyShape(car), bodyShape(other))).toBeGreaterThan(0.15);
		other.copyDamage(car);
		expect(moved(bodyShape(car), bodyShape(other))).toBeLessThan(1e-6);
		expect(other.damage).toBeCloseTo(0.5, 6);
	});
});
