import * as THREE from "three/webgpu";
import type { Terrain } from "../anim/terrain";
import type { Vec3 } from "../sim/vec";
import { glassMaterial, paintMaterial, smokeTexture } from "./carModel";
import { carAttributes, FINISH } from "./carShapes";
import { OVER_FIGHTERS } from "./heroRig";
import { look } from "./look";

/** What there is of each, for all the cars in the street between them. */
export const CAR_BITS = {
	/** Bits of bodywork, half of them painted, half of them glass. */
	shards: 24,
	/** Balls of smoke and flame: a wreck has some thirty up at a time, burning or burnt out. */
	puffs: 64,
	/** How far gone a puff has to be to be the next one, when there's none to spare (0 to 1): next to nothing's seen of it. */
	spent: 0.9,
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

interface Puff {
	sprite: THREE.Sprite;
	drift: THREE.Vector3;
	age: number;
	life: number;
}

/** What the smoke of a wreck is tinted, in the gritty look. */
const SOOT = 0x6f6860;

/**
 * What comes off cars: bits of bodywork knocked off by heavy hits, and the
 * smoke and flames of the ones that are done for. They live in the street, not
 * on the car (they mustn't move with it), and they're made once, before the
 * first fight, and used over and over: making a car's as it was hit was eight
 * new shapes for one car, from whole to blown up, in the middle of a fight.
 */
export class CarBits {
	readonly group = new THREE.Group();
	private readonly painted: Shard[] = [];
	private readonly glazed: Shard[] = [];
	private readonly puffs: Puff[] = [];
	/** Who draws their smoke in place of these balls of it (the gritty look's is in the light it's in: see `Grit.wisp`). */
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
		for (let i = 0; i < CAR_BITS.puffs; i++) {
			const sprite = new THREE.Sprite(
				new THREE.SpriteMaterial({
					map: smokeTexture(),
					transparent: true,
					depthWrite: false,
					opacity: 0.75,
					...OVER_FIGHTERS,
				}),
			);
			sprite.visible = false;
			this.group.add(sprite);
			this.puffs.push({ sprite, drift: new THREE.Vector3(), age: 1, life: 1 });
		}
	}

	/** How many are in use (for tests). */
	get flying(): { shards: number; puffs: number } {
		const shards = [...this.painted, ...this.glazed].filter((s) => s.age < CAR_BITS.lies).length;
		return { shards, puffs: this.puffs.filter((p) => p.age < p.life).length };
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

	/**
	 * A ball of smoke from a car, or of flame (bright, and gone quickly). With as many up as there are, it takes the
	 * place of one that has all but gone, or there's none: one still to be seen never blinks out.
	 */
	puff(from: THREE.Vector3, flame: boolean): void {
		if (this.smoking) {
			this.smoking(from, flame);
			return;
		}
		let p = this.puffs[0] as Puff;
		for (const other of this.puffs) if (other.age / other.life > p.age / p.life) p = other;
		if (p.age < p.life * CAR_BITS.spent) return;
		(p.sprite.material as THREE.SpriteMaterial).color.setHex(
			flame ? (Math.random() < 0.5 ? 0xffb02e : 0xff5a1f) : look().shading === "pbr" ? SOOT : 0xffffff,
		);
		p.age = 0;
		p.life = flame ? 0.35 + Math.random() * 0.3 : 2.2 + Math.random() * 1.2;
		p.drift.set((Math.random() - 0.5) * 0.4, 1.1 + Math.random() * 0.5, (Math.random() - 0.5) * 0.4);
		p.sprite.position.copy(from);
		p.sprite.scale.setScalar(0.5);
		p.sprite.visible = true;
	}

	/** Bits flying and smoke rising. */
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
		for (const p of this.puffs) {
			if (!p.sprite.visible) continue;
			p.age += dt;
			const t = Math.min(1, p.age / p.life);
			p.sprite.position.addScaledVector(p.drift, dt);
			p.sprite.scale.setScalar(0.8 + 2.6 * t);
			(p.sprite.material as THREE.SpriteMaterial).opacity = 0.9 * (1 - t);
			p.sprite.visible = t < 1;
		}
	}

	/** Show one and all (at next to no size), or put away the ones not in use: for warming up. */
	showExtras(on: boolean): void {
		for (const s of [...this.painted, ...this.glazed]) {
			const out = s.age < CAR_BITS.lies;
			if (on && !out) s.mesh.scale.setScalar(1e-3);
			s.mesh.visible = on || out;
		}
		for (const p of this.puffs) {
			const up = p.age < p.life;
			if (on && !up) p.sprite.scale.setScalar(1e-3);
			p.sprite.visible = on || up;
		}
	}

	/** None in the street (a new fight). */
	reset(): void {
		for (const s of [...this.painted, ...this.glazed]) s.age = Number.POSITIVE_INFINITY;
		for (const p of this.puffs) p.age = p.life;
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
