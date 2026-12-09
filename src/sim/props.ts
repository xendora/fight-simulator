import { PROP_SPECS, type PropDef, type PropSpec } from "../content/props";
import { RAPIER } from "./physics";
import type { Vec3 } from "./vec";

type World = InstanceType<typeof RAPIER.World>;

interface Prop {
	def: PropDef;
	spec: PropSpec;
	body: InstanceType<typeof RAPIER.RigidBody> | null;
	collider: number;
	health: number;
	/** Car: wrecked (still there, still solid). Lamp: snapped and falling. Barrier, crate: smashed and gone. */
	broken: boolean;
	/** Held overhead by a fighter (index), or -1. */
	heldBy: number;
	/** Thrown: by whom (-1 when not flying dangerously), and the tick it left their hands. */
	thrownBy: number;
	thrownAt: number;
	/** Where it was picked up from, for the lift. */
	liftFrom: Vec3;
}

/** An oriented box: centre, half-extents, rotation (quaternion). */
export interface PropBox {
	center: Vec3;
	half: Vec3;
	q: { x: number; y: number; z: number; w: number };
}

export type PropHit = { broke: boolean; damage: number };

/**
 * The street props, as bodies in the simulation's physics world. Cars,
 * barriers and crates are loose: shoved by blows and blasts, they slide,
 * roll and flip. Lamp posts stand fixed until snapped. They all block
 * fighters (a snapped lamp post doesn't), and all take damage.
 */
export class Props {
	private readonly list: Prop[] = [];
	private readonly byCollider = new Map<number, number>();
	/** For drawing: position and rotation (x, y, z, qx, qy, qz, qw) per prop, now and a tick ago. */
	readonly now: Float32Array;
	readonly before: Float32Array;

	constructor(
		private readonly world: World,
		defs: readonly PropDef[],
	) {
		for (const def of defs) {
			const spec = PROP_SPECS[def.kind];
			const desc = (spec.anchored ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic())
				.setTranslation(def.at.x, spec.half.y + 0.01, def.at.z)
				.setRotation({ x: 0, y: Math.sin(def.yaw / 2), z: 0, w: Math.cos(def.yaw / 2) })
				.setLinearDamping(0.2)
				.setAngularDamping(0.4)
				.setCanSleep(true);
			const body = world.createRigidBody(desc);
			const collider = world.createCollider(
				RAPIER.ColliderDesc.cuboid(spec.half.x, spec.half.y, spec.half.z)
					.setMass(spec.mass)
					// Tyres and smooth undersides slide.
					.setFriction(spec.kind === "car" ? 0.45 : 0.7)
					.setRestitution(0.1),
				body,
			);
			// Start at rest.
			body.sleep();
			this.byCollider.set(collider.handle, this.list.length);
			this.list.push({
				def,
				spec,
				body,
				collider: collider.handle,
				health: spec.health,
				broken: false,
				heldBy: -1,
				thrownBy: -1,
				thrownAt: 0,
				liftFrom: { x: 0, y: 0, z: 0 },
			});
		}
		this.now = new Float32Array(this.list.length * 7);
		this.before = new Float32Array(this.list.length * 7);
		this.afterStep();
		this.before.set(this.now);
	}

	get count(): number {
		return this.list.length;
	}

	kind(i: number): PropDef["kind"] {
		return (this.list[i] as Prop).def.kind;
	}

	def(i: number): PropDef {
		return (this.list[i] as Prop).def;
	}

	health(i: number): number {
		return (this.list[i] as Prop).health;
	}

	broken(i: number): boolean {
		return (this.list[i] as Prop).broken;
	}

	/** Still in the world (smashed barriers and crates are gone). */
	present(i: number): boolean {
		return (this.list[i] as Prop).body !== null;
	}

	/** The prop a collider belongs to, if any. */
	propOf(colliderHandle: number): number | undefined {
		return this.byCollider.get(colliderHandle);
	}

	/** Does this collider stop fighters? (Props do, except a snapped lamp post, or one carried or flying.) */
	blocks(colliderHandle: number): boolean {
		const i = this.byCollider.get(colliderHandle);
		if (i === undefined) return false;
		const p = this.list[i] as Prop;
		return p.body !== null && !(p.def.kind === "lamp" && p.broken) && p.heldBy < 0 && p.thrownBy < 0;
	}

	half(i: number): Vec3 {
		return (this.list[i] as Prop).spec.half;
	}

	/** Free to be picked up: there, unbroken, not already carried or flying. */
	loose(i: number): boolean {
		const p = this.list[i] as Prop;
		return p.body !== null && !p.broken && p.heldBy < 0 && p.thrownBy < 0;
	}

	heldBy(i: number): number {
		return (this.list[i] as Prop).heldBy;
	}

	/** Flying dangerously from a throw: by whom (-1 if not), and since when. */
	thrownBy(i: number): number {
		return (this.list[i] as Prop).thrownBy;
	}

	thrownAt(i: number): number {
		return (this.list[i] as Prop).thrownAt;
	}

	velocity(i: number): Vec3 {
		const b = (this.list[i] as Prop).body;
		if (!b) return { x: 0, y: 0, z: 0 };
		const v = b.linvel();
		return { x: v.x, y: v.y, z: v.z };
	}

	/** Distance from a point to the prop's box (0 inside). */
	distanceTo(i: number, p: Vec3): number {
		return boxDistance(this.now, i * 7, (this.list[i] as Prop).spec.half, p);
	}

	/** A fighter takes hold of it: it's moved by hand from now on (see carry). */
	lift(i: number, by: number): void {
		const p = this.list[i] as Prop;
		if (!p.body) return;
		p.heldBy = by;
		p.liftFrom = this.position(i);
		p.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
	}

	liftFrom(i: number): Vec3 {
		return (this.list[i] as Prop).liftFrom;
	}

	/** Where the hands have it this tick. */
	carry(i: number, at: Vec3, yaw: number): void {
		const b = (this.list[i] as Prop).body;
		if (!b) return;
		b.setNextKinematicTranslation(at);
		b.setNextKinematicRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) });
	}

	/** Let go of it at a speed: thrown (dangerous until it slows) or just dropped. */
	release(i: number, vel: Vec3, by: number, tick: number, thrown: boolean): void {
		const p = this.list[i] as Prop;
		p.heldBy = -1;
		if (!p.body) return;
		p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
		p.body.enableCcd(thrown);
		p.body.setLinvel(vel, true);
		p.body.setAngvel({ x: thrown ? vel.z * 0.3 : 0, y: thrown ? 2 : 0, z: thrown ? -vel.x * 0.3 : 0 }, true);
		p.thrownBy = thrown ? by : -1;
		p.thrownAt = tick;
	}

	/** It hit someone (or stopped being dangerous): it bounces off, and is harmless from now. */
	spent(i: number, bounce: boolean): void {
		const p = this.list[i] as Prop;
		p.thrownBy = -1;
		if (!p.body) return;
		p.body.enableCcd(false);
		if (bounce) {
			const v = p.body.linvel();
			p.body.setLinvel({ x: -v.x * 0.25, y: 2.5, z: -v.z * 0.25 }, true);
		}
	}

	mass(i: number): number {
		return (this.list[i] as Prop).spec.mass;
	}

	/**
	 * Hit a prop: push it (an impulse at a point, kg·m/s) and damage it. A
	 * lamp post snaps and falls, a barrier or crate is smashed, a car is
	 * wrecked (but stays). Returns the damage and whether it broke now.
	 */
	hit(i: number, point: Vec3, impulse: Vec3, damage: number): PropHit {
		const p = this.list[i] as Prop;
		if (!p.body) return { broke: false, damage: 0 };
		const dealt = Math.max(0, Math.min(p.health, Math.round(damage)));
		p.health -= dealt;
		let broke = false;
		if (p.health <= 0 && !p.broken) {
			p.broken = true;
			broke = true;
			p.heldBy = -1;
			p.thrownBy = -1;
			if (p.def.kind === "lamp") p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
			if (p.def.kind === "barrier" || p.def.kind === "crate") {
				this.world.removeRigidBody(p.body);
				p.body = null;
				return { broke, damage: dealt };
			}
		}
		if (p.body.isDynamic()) p.body.applyImpulseAtPoint(impulse, point, true);
		return { broke, damage: dealt };
	}

	/** The props that block fighters, as oriented boxes (for clearance). Returns how many were written. */
	solidBoxes(out: PropBox[]): number {
		let n = 0;
		for (const [i, p] of this.list.entries()) {
			if (!p.body || !this.blocks(p.collider)) continue;
			// (A carried or flying prop isn't solid to bodies; it's handled as a missile.)
			const o = i * 7;
			if (!out[n]) out[n] = { center: { x: 0, y: 0, z: 0 }, half: { x: 0, y: 0, z: 0 }, q: { x: 0, y: 0, z: 0, w: 1 } };
			const b = out[n] as PropBox;
			b.center.x = this.now[o] as number;
			b.center.y = this.now[o + 1] as number;
			b.center.z = this.now[o + 2] as number;
			b.q.x = this.now[o + 3] as number;
			b.q.y = this.now[o + 4] as number;
			b.q.z = this.now[o + 5] as number;
			b.q.w = this.now[o + 6] as number;
			b.half.x = p.spec.half.x;
			b.half.y = p.spec.half.y;
			b.half.z = p.spec.half.z;
			n++;
		}
		return n;
	}

	/** The first present prop a sphere touches (for strikes), or -1. */
	touching(center: Vec3, radius: number): number {
		for (const [i, p] of this.list.entries()) {
			if (!p.body) continue;
			const o = i * 7;
			const d = boxDistance(this.now, o, p.spec.half, center);
			if (d <= radius) return i;
		}
		return -1;
	}

	/** Where a prop is now. */
	position(i: number): Vec3 {
		const o = i * 7;
		return { x: this.now[o] as number, y: this.now[o + 1] as number, z: this.now[o + 2] as number };
	}

	/** Record where every prop is (call once per tick, after the physics step). */
	afterStep(): void {
		this.before.set(this.now);
		for (const [i, p] of this.list.entries()) {
			if (!p.body) continue;
			const t = p.body.translation();
			const r = p.body.rotation();
			this.now.set([t.x, t.y, t.z, r.x, r.y, r.z, r.w], i * 7);
		}
	}
}

/** Distance from a point to a prop's oriented box (0 inside), using its stored transform. */
function boxDistance(now: Float32Array, o: number, half: Vec3, p: Vec3): number {
	const qx = now[o + 3] as number;
	const qy = now[o + 4] as number;
	const qz = now[o + 5] as number;
	const qw = now[o + 6] as number;
	// Into the box's frame: rotate by the inverse rotation.
	const x = p.x - (now[o] as number);
	const y = p.y - (now[o + 1] as number);
	const z = p.z - (now[o + 2] as number);
	const ix = qw * x - qy * z + qz * y;
	const iy = qw * y - qz * x + qx * z;
	const iz = qw * z - qx * y + qy * x;
	const iw = qx * x + qy * y + qz * z;
	const lx = ix * qw + iw * qx + iy * qz - iz * qy;
	const ly = iy * qw + iw * qy + iz * qx - ix * qz;
	const lz = iz * qw + iw * qz + ix * qy - iy * qx;
	const dx = Math.max(0, Math.abs(lx) - half.x);
	const dy = Math.max(0, Math.abs(ly) - half.y);
	const dz = Math.max(0, Math.abs(lz) - half.z);
	return Math.hypot(dx, dy, dz);
}
