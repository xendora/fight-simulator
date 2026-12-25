import * as THREE from "three/webgpu";
import type { Terrain } from "../anim/terrain";
import type { Vec3 } from "../sim/vec";
import { glassMaterial, paintMaterial } from "./carModel";
import { carAttributes, FINISH } from "./carShapes";

/** What there is of each, for all the cars in the street between them. */
export const CAR_BITS = {
	/** Bits of bodywork, half of them painted, half of them glass. */
	shards: 24,
	/** How long a shard lies about (seconds), the last of it shrinking away. */
	lies: 3.5,
	shrinks: 1,
};

interface Shard {
	mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardNodeMaterial>;
	vel: THREE.Vector3;
	spin: THREE.Vector3;
	age: number;
}

/**
 * What comes off cars: bits of bodywork knocked off by heavy hits. They live in the street, not
 * on the car (they mustn't move with it), and they're made once, before the
 * first fight, and used over and over: making a car's as it was hit was eight
 * new shapes for one car, from whole to blown up, in the middle of a fight.
 */
export class CarBits {
	readonly group = new THREE.Group();
	private readonly painted: Shard[] = [];
	private readonly glazed: Shard[] = [];
	/** Who draws the smoke and flames of the ones that are done for (null: nobody; see `Grit.wisp`). */
	smoking: ((from: Readonly<Vec3>, flame: boolean) => void) | null = null;

	constructor() {
		this.group.name = "car bits";
		// (Lit and shadowed exactly as a car's panels are, with the same attributes, so a shard needs no shader of its
		// own. It carries no cut.)
		for (let i = 0; i < CAR_BITS.shards; i++) {
			const paint = i % 2 === 0;
			const shape = new THREE.BoxGeometry(0.25 + Math.random() * 0.35, 0.03, 0.2 + Math.random() * 0.3);
			const mesh = new THREE.Mesh(
				carAttributes(shape, 0x3a3a3a, FINISH.paint),
				paint ? paintMaterial(new THREE.Color(0x888888)) : glassMaterial(),
			);
			mesh.castShadow = true;
			mesh.receiveShadow = true;
			mesh.visible = false;
			this.group.add(mesh);
			(paint ? this.painted : this.glazed).push({
				mesh,
				vel: new THREE.Vector3(),
				spin: new THREE.Vector3(),
				age: Number.POSITIVE_INFINITY,
			});
		}
	}

	/** How many are in use (for tests). */
	get flying(): number {
		return [...this.painted, ...this.glazed].filter((s) => s.age < CAR_BITS.lies).length;
	}

	/** A heavy hit on a car knocks bits of it off: of its paint and its glass, as they now are. */
	knockOff(
		paint: THREE.MeshStandardNodeMaterial,
		glass: THREE.MeshStandardNodeMaterial,
		at: Vec3,
		strength: number,
	): void {
		const count = strength > 0.8 ? 3 : strength > 0.6 ? 2 : 1;
		for (let i = 0; i < count; i++) {
			// (The one that's lain about longest, if they're all out.)
			let s = (i === 0 ? this.painted : this.glazed)[0] as Shard;
			for (const other of i === 0 ? this.painted : this.glazed) if (other.age > s.age) s = other;
			dress(s.mesh.material, i === 0 ? paint : glass);
			s.age = 0;
			s.vel.set((Math.random() - 0.5) * 6, 2 + Math.random() * 3, (Math.random() - 0.5) * 6);
			s.spin.set(Math.random() * 12, Math.random() * 12, Math.random() * 12);
			s.mesh.position.set(at.x, at.y, at.z);
			s.mesh.rotation.set(0, 0, 0);
			s.mesh.scale.setScalar(1);
			s.mesh.visible = true;
		}
	}

	/** A puff of smoke from a car, or of flame. */
	puff(from: THREE.Vector3, flame: boolean): void {
		this.smoking?.(from, flame);
	}

	/** Bits flying. */
	update(dt: number, terrain: Terrain | null = null): void {
		for (const s of [...this.painted, ...this.glazed]) {
			if (!s.mesh.visible) continue;
			s.age += dt;
			s.vel.y -= 9.8 * dt;
			const at = s.mesh.position.addScaledVector(s.vel, dt);
			const ground = 0.03 + (terrain?.heightAt(at.x, at.z) ?? 0);
			if (at.y < ground) {
				at.y = ground;
				s.vel.multiplyScalar(0.3);
				s.vel.y = Math.abs(s.vel.y) * 0.2;
				s.spin.multiplyScalar(0.5);
			}
			s.mesh.rotation.x += s.spin.x * dt;
			s.mesh.rotation.y += s.spin.y * dt;
			s.mesh.rotation.z += s.spin.z * dt;
			const left = (CAR_BITS.lies - s.age) / CAR_BITS.shrinks;
			s.mesh.scale.setScalar(Math.min(1, Math.max(0, left)));
			s.mesh.visible = left > 0;
		}
	}

	/** Show one and all (at next to no size), or put away the ones not in use: for warming up. */
	showExtras(on: boolean): void {
		for (const s of [...this.painted, ...this.glazed]) {
			const out = s.age < CAR_BITS.lies;
			if (on && !out) s.mesh.scale.setScalar(1e-3);
			s.mesh.visible = on || out;
		}
	}

	/** None in the street (a new fight). */
	reset(): void {
		for (const s of [...this.painted, ...this.glazed]) s.age = Number.POSITIVE_INFINITY;
		this.showExtras(false);
	}
}

/** A shard's own paint or glass, made to look like the car's as it is now (only values change: nothing's built for it). */
function dress(own: THREE.MeshStandardNodeMaterial, car: THREE.MeshStandardNodeMaterial): void {
	own.color.copy(car.color);
	own.map = car.map;
	own.roughness = car.roughness;
	own.metalness = car.metalness;
	if (own instanceof THREE.MeshPhysicalNodeMaterial && car instanceof THREE.MeshPhysicalNodeMaterial) {
		own.clearcoat = car.clearcoat;
		own.clearcoatRoughness = car.clearcoatRoughness;
	}
	own.userData.grime = car.userData.grime;
}
