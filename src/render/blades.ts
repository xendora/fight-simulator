import { attribute, float, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";
import type { Clearance } from "../anim/clearance";
import type { FighterState } from "../sim/fighter";
import { asFighter, type HeroRig } from "./heroRig";
import { look } from "./look";

/**
 * The blades a movie puts in their hands (see `Show` in content/scenes.ts).
 * Only to look at: to the simulation a cut is the punch it's made with. The
 * blade stands out of the fist at an angle, as one is held, so a hook or a
 * backfist sweeps it; behind it goes the arc it has just cut in the air.
 * Put away, it spins off out of the hand and stands in the ground.
 *
 * It's kept out of the ground and anything solid, as everything on a
 * fighter is, by turning it in the hand. All of it is made once.
 */
export const BLADE = {
	/** Steel past the guard, the grip behind it, and how wide and thick (metres). */
	length: 0.92,
	grip: 0.2,
	width: 0.034,
	thick: 0.008,
	/** How far it leans off the line of the forearm (radians). */
	lean: 0.85,
	/** The arc: from how fast the tip must go (m/s), how long it hangs (seconds), and how strong. */
	arc: { from: 8, full: 22, life: 0.16, opacity: 0.95, points: 40, between: 5, inner: 0.3 },
	/** Thrown aside: back and up (m/s), its fall, how fast it turns (radians a second), and how deep it stands. */
	thrown: { back: 2.6, up: 6.2, fall: 15, spin: 15, deep: 0.16 },
} as const;

const UP = new THREE.Vector3(0, 1, 0);

/** The steel, the guard and the grip, pointing up +y from where it's held. */
function bladeParts(): { steel: THREE.BufferGeometry; hilt: THREE.BufferGeometry[] } {
	const { length, width, thick, grip } = BLADE;
	// (A straight back and a slanted point: a flat diamond, narrowing at the tip.)
	const shape = new THREE.Shape();
	shape.moveTo(-width / 2, 0);
	shape.lineTo(width / 2, 0);
	shape.lineTo(width / 2, length * 0.93);
	shape.lineTo(-width / 2, length);
	shape.closePath();
	const steel = new THREE.ExtrudeGeometry(shape, {
		depth: thick * 0.3,
		bevelEnabled: true,
		bevelThickness: thick * 0.35,
		bevelSize: thick * 0.4,
		bevelSegments: 1,
	});
	steel.translate(0, 0.04, -thick * 0.15);
	const guard = new THREE.CylinderGeometry(0.042, 0.042, 0.012, 14);
	guard.translate(0, 0.04, 0);
	const handle = new THREE.CylinderGeometry(0.014, 0.016, grip, 8);
	handle.translate(0, 0.04 - grip / 2, 0);
	return { steel, hilt: [guard, handle] };
}

/** One sample of where a blade was: the near end of its arc, and its tip. */
interface Cut {
	inner: THREE.Vector3;
	tip: THREE.Vector3;
	age: number;
	strength: number;
}

type Where = "none" | "hand" | "thrown" | "stood";

class Blade {
	readonly root = new THREE.Group();
	readonly arc: THREE.Mesh;
	where: Where = "none";
	private readonly cuts: Cut[] = [];
	private readonly spare: Cut[] = [];
	private readonly positions: Float32Array;
	private readonly fades: Float32Array;
	private readonly geometry = new THREE.BufferGeometry();
	private readonly hand = new THREE.Vector3();
	private readonly wasHand = new THREE.Vector3();
	private readonly dir = new THREE.Vector3(0, 1, 0);
	private readonly wasDir = new THREE.Vector3(0, 1, 0);
	private known = false;
	private readonly vel = new THREE.Vector3();
	private readonly axis = new THREE.Vector3(1, 0, 0);
	private readonly q = new THREE.Quaternion();
	private readonly a = new THREE.Vector3();
	private readonly b = new THREE.Vector3();
	private readonly push = { x: 0, y: 0, z: 0 };

	constructor(material: THREE.Material) {
		const pbr = look().shading === "pbr";
		const steelMat = pbr
			? asFighter(
					new THREE.MeshStandardNodeMaterial({
						color: 0xe4e8ee,
						roughness: 0.22,
						metalness: 0.75,
						emissive: 0x9aa4b4,
						emissiveIntensity: 0.35,
					}),
				)
			: new THREE.MeshBasicMaterial({ color: 0xf2f5f8 });
		const hiltMat = pbr
			? asFighter(new THREE.MeshStandardNodeMaterial({ color: 0x8a6a2c, roughness: 0.45, metalness: 0.5 }))
			: new THREE.MeshBasicMaterial({ color: 0x8a6a2c });
		const { steel, hilt } = bladeParts();
		const parts = [new THREE.Mesh(steel, steelMat), ...hilt.map((g) => new THREE.Mesh(g, hiltMat))];
		for (const p of parts) {
			p.castShadow = true;
			this.root.add(p);
		}
		this.root.name = "blade";
		this.root.visible = false;
		const n = BLADE.arc.points;
		this.positions = new Float32Array(n * 6);
		this.fades = new Float32Array(n * 2);
		const g = this.geometry;
		g.setAttribute("position", new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage));
		g.setAttribute("fade", new THREE.BufferAttribute(this.fades, 1).setUsage(THREE.DynamicDrawUsage));
		const index: number[] = [];
		for (let i = 0; i < n - 1; i++) {
			const k = i * 2;
			index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
		}
		g.setIndex(index);
		g.setDrawRange(0, 0);
		this.arc = new THREE.Mesh(g, material);
		this.arc.frustumCulled = false;
		this.arc.renderOrder = 5;
		this.arc.name = "blade arc";
		for (let i = 0; i < n; i++)
			this.spare.push({ inner: new THREE.Vector3(), tip: new THREE.Vector3(), age: 0, strength: 0 });
	}

	/** Into the hand, or out of it (spinning off, away from `foe`). */
	hold(on: boolean, foe: Readonly<THREE.Vector3> | null): void {
		if (on) {
			if (this.where !== "hand") this.known = false;
			this.where = "hand";
			return;
		}
		if (this.where !== "hand") return;
		this.where = "thrown";
		this.vel.set(0, 0, 0);
		if (foe) this.vel.subVectors(this.hand, foe).setY(0);
		if (this.vel.lengthSq() < 1e-6) this.vel.set(1, 0, 0);
		this.vel.normalize();
		// (It turns end over end, the way it's going.)
		this.axis.crossVectors(UP, this.vel).normalize();
		this.vel.multiplyScalar(BLADE.thrown.back).setY(BLADE.thrown.up);
	}

	clear(): void {
		this.where = "none";
		this.known = false;
		this.root.visible = false;
		this.spare.push(...this.cuts.splice(0));
		this.geometry.setDrawRange(0, 0);
	}

	update(
		dt: number,
		rig: HeroRig | undefined,
		state: Readonly<FighterState> | undefined,
		clearance: Clearance | null,
		ground: (x: number, z: number) => number,
	): void {
		this.root.visible = this.where !== "none";
		if (this.where === "hand" && rig && state) this.held(dt, rig, state, clearance, ground);
		else if (this.where === "thrown") this.fly(dt, ground);
		for (const c of this.cuts) c.age += dt;
		while (this.cuts.length > 0 && (this.cuts[this.cuts.length - 1] as Cut).age > BLADE.arc.life)
			this.spare.push(this.cuts.pop() as Cut);
		this.draw();
	}

	private held(
		dt: number,
		rig: HeroRig,
		state: Readonly<FighterState>,
		clearance: Clearance | null,
		ground: (x: number, z: number) => number,
	): void {
		const s = rig.root.scale.x;
		rig.hold(this.hand, this.dir, BLADE.lean);
		// Out of the ground, and of anything solid: the blade is turned in the hand till its point is clear.
		const reach = (BLADE.length + 0.04) * s;
		for (let i = 0; i < 3; i++) {
			const tip = this.a.copy(this.hand).addScaledVector(this.dir, reach);
			let moved = false;
			const low = ground(tip.x, tip.z) + 0.04;
			if (tip.y < low) {
				tip.y = low;
				moved = true;
			}
			if (clearance?.pushOut(tip, 0.03, this.push)) {
				tip.x += this.push.x;
				tip.y += this.push.y;
				tip.z += this.push.z;
				moved = true;
			}
			if (!moved) break;
			this.dir.subVectors(tip, this.hand).normalize();
		}
		this.root.position.copy(this.hand);
		this.root.scale.setScalar(s);
		// (Its edge leads: the flat of it square to the way the arm's own side faces.)
		this.root.quaternion.setFromUnitVectors(UP, this.dir);
		if (dt <= 0) return;
		const a = state.action;
		const tipSpeed = this.known
			? this.a
					.copy(this.hand)
					.addScaledVector(this.dir, reach)
					.distanceTo(this.b.copy(this.wasHand).addScaledVector(this.wasDir, reach)) / dt
			: 0;
		const strength = Math.min(1, Math.max(0, (tipSpeed - BLADE.arc.from) / (BLADE.arc.full - BLADE.arc.from)));
		if (this.known && a.kind === "attack" && !state.koed && strength > 0) {
			// Round the arc it has just gone through, not straight across it: a few places in between.
			for (let k = 1; k <= BLADE.arc.between; k++) {
				const t = k / BLADE.arc.between;
				const c = this.spare.pop() ?? (this.cuts.pop() as Cut);
				const dir = this.b.copy(this.wasDir).lerp(this.dir, t).normalize();
				const hand = this.a.copy(this.wasHand).lerp(this.hand, t);
				c.inner.copy(hand).addScaledVector(dir, reach * BLADE.arc.inner);
				c.tip.copy(hand).addScaledVector(dir, reach);
				c.age = dt * (1 - t);
				c.strength = strength;
				this.cuts.unshift(c);
			}
		}
		this.known = true;
		this.wasHand.copy(this.hand);
		this.wasDir.copy(this.dir);
	}

	/** Out of the hand: over and over through the air, till it comes down on its point and stands there. */
	private fly(dt: number, ground: (x: number, z: number) => number): void {
		if (dt <= 0) return;
		this.vel.y -= BLADE.thrown.fall * dt;
		this.root.position.addScaledVector(this.vel, dt);
		this.root.quaternion.premultiply(this.q.setFromAxisAngle(this.axis, BLADE.thrown.spin * dt));
		const p = this.root.position;
		const floor = ground(p.x, p.z);
		const reach = BLADE.length * this.root.scale.x;
		if (this.vel.y > 0 || p.y > floor + reach * (1 - BLADE.thrown.deep)) return;
		this.where = "stood";
		// Point down, leaning the way it was going.
		const down = this.a.set(0, -1, 0).addScaledVector(this.b.copy(this.vel).setY(0).normalize(), 0.22).normalize();
		this.root.quaternion.setFromUnitVectors(UP, down);
		p.y = floor + reach * (1 - BLADE.thrown.deep) * -down.y;
	}

	private draw(): void {
		const n = Math.min(this.cuts.length, BLADE.arc.points);
		if (n < 2) {
			this.geometry.setDrawRange(0, 0);
			return;
		}
		for (let i = 0; i < n; i++) {
			const c = this.cuts[i] as Cut;
			c.inner.toArray(this.positions, i * 6);
			c.tip.toArray(this.positions, i * 6 + 3);
			const left = Math.max(0, 1 - c.age / BLADE.arc.life);
			// (Bright along the edge the point cut, gone toward the hand.)
			this.fades[i * 2] = 0;
			this.fades[i * 2 + 1] = BLADE.arc.opacity * c.strength * left * left;
		}
		(this.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
		(this.geometry.getAttribute("fade") as THREE.BufferAttribute).needsUpdate = true;
		this.geometry.setDrawRange(0, (n - 1) * 6);
	}

	/** Its arc on show, seen through (the warm-up). */
	showExtras(on: boolean): void {
		this.root.visible = on || this.where !== "none";
		if (on) {
			this.positions.fill(0);
			this.fades.fill(0);
			(this.geometry.getAttribute("position") as THREE.BufferAttribute).needsUpdate = true;
			this.geometry.setDrawRange(0, 6);
		} else this.geometry.setDrawRange(0, 0);
	}
}

/** Both fighters' blades. */
export class Blades {
	readonly group = new THREE.Group();
	private readonly blades: Blade[];

	constructor() {
		this.group.name = "blades";
		const material = new THREE.MeshBasicNodeMaterial({
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			blending: THREE.AdditiveBlending,
			fog: false,
		});
		material.colorNode = vec3(1, 0.98, 0.94);
		const fade = attribute("fade", "float");
		material.opacityNode = fade.mul(float(0.35).add(fade.mul(0.65)));
		this.blades = [0, 1].map(() => new Blade(material));
		for (const b of this.blades) this.group.add(b.root, b.arc);
	}

	/** Are both of them armed (so that what meets is steel)? */
	get crossed(): boolean {
		return this.blades.every((b) => b.where === "hand");
	}

	armed(who: 0 | 1): boolean {
		return this.blades[who]?.where === "hand";
	}

	hold(who: 0 | 1, on: boolean, foe: Readonly<THREE.Vector3> | null): void {
		this.blades[who]?.hold(on, foe);
	}

	update(
		dt: number,
		rigs: readonly HeroRig[],
		states: readonly Readonly<FighterState>[],
		clearance: Clearance | null,
		ground: (x: number, z: number) => number,
	): void {
		for (const [i, b] of this.blades.entries()) b.update(dt, rigs[i], states[i], clearance, ground);
	}

	showExtras(on: boolean): void {
		for (const b of this.blades) b.showExtras(on);
	}

	clear(): void {
		for (const b of this.blades) b.clear();
	}
}
