import { CUT } from "../content/power";
import { CATCH, PLOUGH, PROP_SPECS, type PropDef, type PropSpec, PUNT, SHIELD, THROW } from "../content/props";
import { carriedAs, isPost, type Quat, SWUNG } from "../content/swings";
import { WRECK } from "../content/wreck";
import * as maths from "../maths";
import type { Crowd } from "./crowd";
import { DRAG, RAPIER, WORLD_GRAVITY } from "./physics";
import { DT } from "./time";
import type { Vec3 } from "./vec";
import { LAYS, SHIFTED, type Shifted } from "./wreck";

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
	/** ...and the share it does of what it would thrown by hand (kicked: see PUNT.force). */
	force: number;
	/** Ducked under, or turned aside: it's going past whoever it was thrown at, and won't hit them this time. */
	past: boolean;
	/** ...and who that is, till it has left them behind (-1). */
	passing: number;
	/** Thrown (not set down) since it was last picked up: by whom (-1: not thrown). */
	threw: number;
	/** ...and what else it has met since, each only once. */
	met: number[];
	/** The last tick it was heard to land. */
	landed: number;
	/** Whose doing it was that it broke (null: nobody's), and so whatever comes of it: the blast, if it blows up. */
	brokenBy: 0 | 1 | null;
	/**
	 * Cut in two by a tear-through dash: which part of its box is left of it
	 * (see `Cut`). The other part is a prop of its own from then on (`spare`).
	 */
	cut: Cut | null;
	/** Just cut (or torn through again): not solid to fighters until they're clear of it. */
	parted: boolean;
	/** A car or a van: the empty slot kept for its other half (-1: it has none). A half: -1. */
	spare: number;
	/** A half: the prop it was cut from (-1: it's nobody's half). */
	cutFrom: number;
	thrownAt: number;
	/** Someone or something hit with it in their hands, so many times: past what it can take, it's no more use (see `wear`). */
	worn: number;
	/** It has just hit someone, and is held on the contact as they are: how it goes on, from this tick (null: it isn't). */
	stopped: { until: number; vel: Vec3; spin: Vec3 } | null;
	/** Broken and about to blow up: ticks left (-1: not burning). */
	fuse: number;
	/** It has blown up (it only does once). */
	exploded: boolean;
	/** Still let into the street, where it was put (see `PropSpec.set`): not a body in the world yet. */
	set: boolean;
}

/**
 * What's left of a prop that has been cut in two: the part of its box on
 * one side of a plane, in the prop's own frame. A point (x, y, z) of the box
 * is still there where `x·px + y·py + z·pz + d >= 0`.
 */
export interface Cut {
	x: number;
	y: number;
	z: number;
	d: number;
}

/** An oriented box: centre, half-extents, rotation (quaternion). Cut in two, only the part `cut` leaves. */
export interface PropBox {
	center: Vec3;
	half: Vec3;
	q: { x: number; y: number; z: number; w: number };
	cut: Cut | null;
}

export type PropHit = { broke: boolean; damage: number };

/** What comes to the street once a fight has gone on for long enough (see `CityDef.cordon`): is it there, this round? */
export interface Arrivals {
	defs: readonly PropDef[];
	here: boolean;
}

/**
 * Collision groups (membership in the high half, what it collides with in
 * the low). Fighters' bodies are in a group of their own, so that something
 * can be solid to everything but them.
 */
export const FIGHTER_GROUPS = 0x0002ffff;
const CLEAR_OF_FIGHTERS = 0x0001fffd;
const SOLID_TO_ALL = 0xffffffff;
const SOLID_TO_NOTHING = 0;

/**
 * The street props, as bodies in the simulation's physics world. Cars,
 * barriers and crates are loose: shoved by blows and blasts, they slide,
 * roll and flip. Lamp posts stand fixed until snapped. They all block
 * fighters (a snapped lamp post doesn't), and all take damage.
 */
export class Props {
	private readonly list: Prop[] = [];
	private readonly byCollider = new Map<number, number>();
	/** The one that's being driven, fast enough to knock down whoever's in front of it (-1: none), and the tick it set off. */
	driven = -1;
	drivenFrom = 0;
	/** For drawing: position and rotation (x, y, z, qx, qy, qz, qw) per prop, now and a tick ago. */
	readonly now: Float32Array;
	readonly before: Float32Array;
	/** How fast each loose one was going as the physics step began (x, y, z; not a number: it wasn't loose, or lay still). */
	private readonly going: Float32Array;

	/** The hardest each bystander who's been let go of has come up against anything since (m/s, lost at once: see `bumped`). */
	private readonly bumps = new Map<number, number>();

	/** The first of the slots kept for bystanders (one each, after the street's own props). */
	private readonly firstPerson: number;
	/** The first of the slots kept for the other halves of things cut in two (after the bystanders'). */
	private readonly firstHalf: number;
	/**
	 * The first of what comes to the street later on, and how many of those there are: always the last in the list, there
	 * or not, so that nothing else changes places for them.
	 */
	private readonly firstCome: number;
	private readonly come: number;

	/**
	 * @param crowd the people in the street: each can be picked up, and is a
	 *   prop (with a body in the physics world) for as long as they're
	 *   carried or in the air
	 */
	constructor(
		private readonly world: World,
		defs: readonly PropDef[],
		private readonly crowd: Crowd | null = null,
		private readonly arrivals: Readonly<Arrivals> = { defs: [], here: false },
	) {
		this.firstPerson = defs.length;
		for (const def of defs) this.stand(def);
		// A slot for each bystander: empty (no body) until someone picks them up.
		for (let k = 0; k < (crowd?.people.length ?? 0); k++) {
			const def: PropDef = { kind: "person", at: { x: 0, z: 0 }, yaw: 0 };
			this.list.push({ ...EMPTY, def, spec: PROP_SPECS.person, met: [], health: PROP_SPECS.person.health });
		}
		// And a slot for the other half of anything that can be cut in two: empty until it is.
		this.firstHalf = this.list.length;
		for (let i = 0; i < this.firstPerson; i++) this.keepHalf(i);
		// And what has come since, or a slot for it: empty till a round that has it.
		this.firstCome = this.list.length;
		this.come = arrivals.defs.length;
		for (const def of arrivals.defs) {
			if (arrivals.here) this.stand(def);
			else this.list.push({ ...EMPTY, def, spec: PROP_SPECS[def.kind], met: [], health: PROP_SPECS[def.kind].health });
		}
		for (let n = 0; n < this.come; n++) this.keepHalf(this.firstCome + n);
		this.now = new Float32Array(this.list.length * 7);
		this.going = new Float32Array(this.list.length * 3);
		this.before = new Float32Array(this.list.length * 7);
		// (What's let into the street has no body to say where it is.)
		for (const [i, p] of this.list.entries()) if (p.set) this.now.set(this.lies(p), i * 7);
		this.afterStep();
		this.before.set(this.now);
	}

	/** One of the street's things, stood where it's put, at rest: the next in the list. */
	private stand(def: PropDef): void {
		const spec = PROP_SPECS[def.kind];
		if (spec.set) {
			this.list.push({ ...EMPTY, def, spec, met: [], health: spec.health, set: true });
			return;
		}
		const desc = (spec.anchored ? RAPIER.RigidBodyDesc.fixed() : RAPIER.RigidBodyDesc.dynamic())
			.setTranslation(def.at.x, spec.half.y + 0.01, def.at.z)
			.setRotation({ x: 0, y: maths.sin(def.yaw / 2), z: 0, w: maths.cos(def.yaw / 2) })
			.setLinearDamping(DRAG)
			.setAngularDamping(0.4)
			.setGravityScale(spec.falls ?? 1)
			.setCanSleep(true);
		const body = this.world.createRigidBody(desc);
		const collider = this.world.createCollider(
			gripped(RAPIER.ColliderDesc.cuboid(spec.half.x, spec.half.y, spec.half.z), spec)
				.setMass(spec.mass)
				.setRestitution(0.1),
			body,
		);
		body.sleep();
		this.byCollider.set(collider.handle, this.list.length);
		this.list.push({ ...EMPTY, def, spec, body, collider: collider.handle, met: [], health: spec.health });
	}

	/** The next slot in the list is for its other half, if it's a thing that can be cut in two. */
	private keepHalf(i: number): void {
		const whole = this.list[i] as Prop;
		if (whole.spec.breaks !== "wreck") return;
		whole.spare = this.list.length;
		this.list.push({ ...EMPTY, def: whole.def, spec: whole.spec, met: [], health: 0, broken: true, cutFrom: i });
	}

	/** Which of the list one of the street's things is, by the number `Wreck` has it under (-1: it isn't one, or hasn't come). */
	private listed(thing: number): number {
		if (thing < this.firstPerson) return thing;
		const n = thing - this.firstPerson;
		return this.arrivals.here && n < this.come ? this.firstCome + n : -1;
	}

	/** ...and the other way about. */
	private thing(i: number): number {
		return i >= this.firstCome ? this.firstPerson + i - this.firstCome : i;
	}

	/** Where something let into the street is, and which way round. */
	private lies({ def, spec }: Prop): Seven {
		return [def.at.x, spec.half.y + 0.01, def.at.z, 0, maths.sin(def.yaw / 2), 0, maths.cos(def.yaw / 2)];
	}

	/**
	 * What a round leaves of the street's things, for the next one (see `Wreck`): each that isn't as it was put there.
	 * It stays where it has come to lie, unless some of it is in the way of the two of them starting at `one` and `two`:
	 * then it's cleared away, or if it has only been pushed about, and there's room, stood in its place again. (Someone
	 * being carried goes back to the street, as at the end of any fight; what's alight has burnt out by then; and what has
	 * gone over the walls round the street, so far out, isn't coming back. What has only come to it since has no place of
	 * its own there: in the way, it's towed off, and otherwise, if nothing has been done to it, it goes where the next
	 * round has it.)
	 */
	remains(one: Readonly<Vec3>, two: Readonly<Vec3>, out: number): Shifted[] {
		const left: Shifted[] = [];
		const line = [0, 0.25, 0.5, 0.75, 1].map((k) => ({
			x: one.x + (two.x - one.x) * k,
			y: 0.9,
			z: one.z + (two.z - one.z) * k,
		}));
		const inTheWay = (i: number) => line.some((p) => this.distanceTo(i, p) < WRECK.clear.things);
		const gone = (prop: number, half: boolean): Shifted => ({
			prop,
			half,
			at: null,
			lay: [0, 0, 0, LAYS],
			health: 0,
			broken: true,
			burnt: false,
			worn: 0,
			cut: null,
		});
		for (let t = 0; t < this.firstPerson + (this.arrivals.here ? this.come : 0); t++) {
			const i = this.listed(t);
			const p = this.list[i] as Prop;
			if (p.set) continue;
			const there = this.shifted(i);
			const halves = p.cut ? [there, this.shifted(p.spare)] : [there];
			for (const [k, s] of halves.entries()) {
				if (!s?.at || Math.max(Math.abs(s.at[0]), Math.abs(s.at[2])) > out * SHIFTED) {
					left.push(gone(t, k > 0));
					continue;
				}
				const which = k > 0 ? p.spare : i;
				const moved = !this.atHome(which);
				if (!moved && !p.broken && !p.cut && s.health === p.spec.health) continue;
				if (i >= this.firstCome) left.push(inTheWay(which) ? gone(t, k > 0) : s);
				else if (!moved || !inTheWay(which)) left.push(s);
				// (Nobody puts a manhole cover back where it came from.)
				else if (p.broken || p.cut || p.spec.set || !this.roomAtHome(i)) left.push(gone(t, k > 0));
				else if (s.health !== p.spec.health) left.push({ ...s, ...this.home(i) });
			}
		}
		return left;
	}

	/** One of the street's things (or the other half of one), as `Wreck` tells it (null: there's nothing left of it). */
	private shifted(i: number): Shifted | null {
		const p = this.list[i] as Prop;
		// (What only goes up in smoke will have, by the next round.)
		if (!p.body || (p.fuse >= 0 && p.spec.breaks !== "wreck" && !p.spec.shocks)) return null;
		const [x, y, z, qx, qy, qz, qw] = this.now.subarray(i * 7, i * 7 + 7) as unknown as Seven;
		const in32 = (v: number) => Math.round(v * SHIFTED) + 0;
		const lies = (v: number) => Math.round(v * LAYS) + 0;
		return {
			prop: this.thing(p.cutFrom >= 0 ? p.cutFrom : i),
			half: p.cutFrom >= 0,
			at: [in32(x), in32(y), in32(z)],
			lay: [lies(qx), lies(qy), lies(qz), lies(qw)],
			health: Math.round(p.health),
			broken: p.broken,
			burnt: p.exploded || p.fuse >= 0,
			worn: p.worn,
			cut: p.cut ? [lies(p.cut.x), lies(p.cut.y), lies(p.cut.z), in32(p.cut.d)] : null,
		};
	}

	/** Where one of them was put, and which way it faced, as `Wreck` tells it. */
	private home(i: number): Pick<Shifted, "at" | "lay"> {
		const { def, spec } = this.list[i] as Prop;
		const at = [def.at.x, spec.half.y + 0.01, def.at.z].map((v) => Math.round(v * SHIFTED) + 0);
		const [y, w] = [maths.sin(def.yaw / 2), maths.cos(def.yaw / 2)].map((v) => Math.round(v * LAYS) + 0);
		return { at: at as [number, number, number], lay: [0, y as number, 0, w as number] };
	}

	/** Is it (all but) where it was put, and standing as it was? */
	private atHome(i: number): boolean {
		const { def, spec } = this.list[i] as Prop;
		const [x, y, z, qx, qy, qz, qw] = this.now.subarray(i * 7, i * 7 + 7) as unknown as Seven;
		const off = maths.hypot(x - def.at.x, y - spec.half.y - 0.01, z - def.at.z);
		const round = Math.abs(qy * maths.sin(def.yaw / 2) + qw * maths.cos(def.yaw / 2));
		return off < 0.03 && round > 0.9998 && maths.hypot(qx, qz) < 0.02;
	}

	/** Is there room for it to stand where it was put, with nothing there now but what always stood beside it? */
	private roomAtHome(i: number): boolean {
		const { spec, def } = this.list[i] as Prop;
		const at = { ...def.at, y: spec.half.y };
		const reach = maths.hypot(spec.half.x, spec.half.z) + WRECK.room;
		return this.list.every(
			(p, j) => j === i || !p.body || p.heldBy >= 0 || this.distanceTo(j, at) > reach || this.atHome(j),
		);
	}

	/** Leave the street's things as a round left them (see `Wreck`), before there's anybody about. */
	leaveAs(things: readonly Shifted[]): void {
		for (const s of things) {
			const whole = this.list[this.listed(s.prop)];
			if (!whole) continue;
			const i = s.half ? whole.spare : this.listed(s.prop);
			const p = this.list[i];
			if (!p) continue;
			if (!s.at) {
				if (p.body) this.takeAway(p);
				p.set = false;
				p.health = 0;
				p.broken = true;
				continue;
			}
			this.summon(i);
			const [x, y, z] = s.at;
			const at = { x: x / SHIFTED, y: y / SHIFTED, z: z / SHIFTED };
			const long = maths.hypot(...s.lay) || 1;
			const [qx, qy, qz, qw] = s.lay.map((v) => v / long) as [number, number, number, number];
			const lying = { x: qx, y: qy, z: qz, w: qw };
			p.health = s.health;
			p.broken = s.broken;
			p.exploded = s.burnt;
			p.worn = s.worn;
			if (s.cut) {
				const n = maths.hypot(s.cut[0], s.cut[1], s.cut[2]) || 1;
				p.cut = { x: s.cut[0] / n, y: s.cut[1] / n, z: s.cut[2] / n, d: s.cut[3] / SHIFTED };
				if (p.body) this.takeAway(p);
				p.body = this.world.createRigidBody(
					RAPIER.RigidBodyDesc.dynamic()
						.setTranslation(at.x, at.y, at.z)
						.setRotation(lying)
						.setLinearDamping(CUT.damping)
						.setAngularDamping(CUT.damping)
						.setCanSleep(true),
				);
				p.collider = this.halfCollider(p, i);
				p.parted = true;
				this.solidify(i);
				continue;
			}
			if (!p.body) continue;
			p.body.setTranslation(at, true);
			p.body.setRotation(lying, true);
			if (p.broken && (p.spec.breaks === "snap" || p.spec.anchored)) {
				p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
			}
		}
		this.afterStep();
		this.makeRoom(things);
		this.before.set(this.now);
	}

	/** Whatever of all that lies where something that has come since is to stand is cleared out of its way. */
	private makeRoom(things: readonly Shifted[]): void {
		const spot = { x: 0, y: 0, z: 0 };
		for (let n = 0; this.arrivals.here && n < this.come; n++) {
			// (One that was here already, and has been moved, lies where it was left.)
			if (things.some((s) => s.prop === this.firstPerson + n)) continue;
			const { def, spec } = this.list[this.firstCome + n] as Prop;
			const [s, c] = [maths.sin(def.yaw), maths.cos(def.yaw)];
			const near = (i: number): boolean => {
				const { half } = (this.list[i] as Prop).spec;
				const thick = Math.min(half.x, half.y, half.z) + WRECK.come.things;
				if (this.distanceTo(this.firstCome + n, this.position(i)) < thick) return true;
				for (const along of [-1, -0.5, 0, 0.5, 1])
					for (const across of [-1, 0, 1])
						for (const up of [0.2, 1]) {
							const [x, z] = [across * spec.half.x, along * spec.half.z];
							Object.assign(spot, {
								x: def.at.x + x * c + z * s,
								y: up * 2 * spec.half.y,
								z: def.at.z - x * s + z * c,
							});
							if (this.distanceTo(i, spot) < WRECK.come.things) return true;
						}
				return false;
			};
			for (const s of things) {
				const whole = this.list[this.listed(s.prop)];
				const i = s.half ? (whole?.spare ?? -1) : this.listed(s.prop);
				const p = this.list[i];
				if (!p?.body || !near(i)) continue;
				this.takeAway(p);
				Object.assign(p, { health: 0, broken: true });
			}
		}
	}

	/** Out of the street, body and all. */
	private takeAway(p: Prop): void {
		if (!p.body) return;
		this.byCollider.delete(p.collider);
		this.world.removeRigidBody(p.body);
		p.body = null;
		p.collider = -1;
	}

	/** Is everything that isn't fixed as good as still (no faster than this, m/s)? */
	atRest(slow: number): boolean {
		return this.list.every(({ body }) => {
			if (!body?.isDynamic() || body.isSleeping()) return true;
			const v = body.linvel();
			return maths.hypot(v.x, v.y, v.z) <= slow;
		});
	}

	/** Everything stops where it is, and is asleep there till something touches it. */
	rest(): void {
		for (const { body } of this.list) {
			if (!body?.isDynamic()) continue;
			body.setLinvel({ x: 0, y: 0, z: 0 }, false);
			body.setAngvel({ x: 0, y: 0, z: 0 }, false);
			body.sleep();
		}
		this.afterStep();
		this.before.set(this.now);
	}

	/** Which bystander a prop is (their place in the crowd), or -1 if it isn't one. */
	personOf(i: number): number {
		return i >= this.firstPerson && i < this.firstHalf ? i - this.firstPerson : -1;
	}

	/** A bystander still in the street (not yet anybody's prop), if this slot is one's. */
	private bystander(i: number): { x: number; y: number; z: number } | null {
		const k = this.personOf(i);
		if (k < 0 || !this.crowd || (this.list[i] as Prop).body) return null;
		return this.crowd.people[k] ?? null;
	}

	/** Is it still let into the street, where it was put? */
	isSet(i: number): boolean {
		return (this.list[i] as Prop).set;
	}

	/**
	 * Take a bystander off the street, or a manhole cover out of it: from now
	 * on (or until a bystander's let go) it's a body in the physics world like
	 * any other prop. (Call before lift.)
	 */
	summon(i: number): void {
		const p = this.list[i] as Prop;
		if (p.set) {
			const { half, mass, friction } = p.spec;
			const [x, y, z, , qy, , qw] = this.lies(p);
			p.set = false;
			p.body = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.dynamic()
					.setTranslation(x, y, z)
					.setRotation({ x: 0, y: qy, z: 0, w: qw })
					.setLinearDamping(DRAG)
					.setAngularDamping(0.4)
					.setCanSleep(true),
			);
			const { handle } = this.world.createCollider(
				RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setMass(mass).setFriction(friction).setRestitution(0.1),
				p.body,
			);
			p.collider = handle;
			this.byCollider.set(handle, i);
			return;
		}
		const k = this.personOf(i);
		const who = this.crowd?.people[k];
		if (!who || p.body || !this.crowd) return;
		const half = p.spec.half;
		const body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(who.x, who.y + half.y + 0.01, who.z)
				.setLinearDamping(DRAG)
				.setAngularDamping(0.6),
		);
		const collider = this.world.createCollider(
			RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z).setMass(p.spec.mass).setFriction(p.spec.friction),
			body,
		);
		p.body = body;
		p.collider = collider.handle;
		p.heldBy = -1;
		p.thrownBy = -1;
		this.byCollider.set(collider.handle, i);
		this.now.set([who.x, who.y + half.y + 0.01, who.z, 0, 0, 0, 1], i * 7);
		this.before.set(this.now.subarray(i * 7, i * 7 + 7), i * 7);
		this.crowd.take(k);
	}

	/**
	 * Bystanders who've been let go (dropped, or thrown and now spent) go
	 * back to the street: they fall from where they are, and it's the crowd's
	 * to say what becomes of them.
	 */
	returnPeople(): void {
		if (!this.crowd) return;
		for (let i = this.firstPerson; i < this.firstHalf; i++) {
			const p = this.list[i] as Prop;
			if (!p.body || p.heldBy >= 0 || p.thrownBy >= 0) continue;
			const v = p.body.linvel();
			// (Thrown, they're hurt by it, or worse, by what they were thrown into; set down, they aren't.)
			this.crowd.release(i - this.firstPerson, { x: v.x, y: v.y, z: v.z }, p.threw, this.bumps.get(i));
			p.threw = -1;
			this.byCollider.delete(p.collider);
			this.world.removeRigidBody(p.body);
			p.body = null;
			p.collider = -1;
		}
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

	/** Does this collider stop fighters? (Props do, except a snapped post, or one carried or flying.) */
	blocks(colliderHandle: number): boolean {
		const i = this.byCollider.get(colliderHandle);
		if (i === undefined) return false;
		const p = this.list[i] as Prop;
		return p.body !== null && !(p.spec.breaks === "snap" && p.broken) && !p.parted && p.heldBy < 0 && p.thrownBy < 0;
	}

	/** Does this one block fighters, as it is now? */
	solid(i: number): boolean {
		return this.blocks((this.list[i] as Prop).collider);
	}

	/** Has it been cut in two (see `slice`)? True of both halves. */
	sliced(i: number): boolean {
		return (this.list[i] as Prop).cut !== null;
	}

	/** What's left of it, if it has been cut in two (in its own frame); null if it's whole. */
	cutOf(i: number): Cut | null {
		return (this.list[i] as Prop).cut;
	}

	/** The prop this one is the other half of (-1 if it isn't a half cut off something). */
	cutFrom(i: number): number {
		return (this.list[i] as Prop).cutFrom;
	}

	/** Cut (or torn through again, or come down on a fighter) and not yet solid to fighters: see `solidify`. */
	parted(i: number): boolean {
		const p = this.list[i] as Prop;
		return p.body !== null && p.parted;
	}

	/** On its way past whoever it was thrown at (`who`): under or round it, they're out of its way (see `letBy`). */
	goPast(i: number, who: number): void {
		const p = this.list[i] as Prop;
		p.past = true;
		p.passing = who;
		this.letBy(i);
	}

	/** Who it's on its way past (-1: nobody, or it has left them behind). */
	passing(i: number): number {
		return (this.list[i] as Prop).passing;
	}

	/** Clear of whoever it was going past: from now on, coming down on anybody, it gives way like anything else. */
	leaveBehind(i: number): void {
		(this.list[i] as Prop).passing = -1;
	}

	/** Gone past them, on its way down, and still solid to neither. */
	gonePast(i: number): boolean {
		const p = this.list[i] as Prop;
		return p.past && p.passing < 0 && p.thrownBy < 0 && p.heldBy < 0 && this.parted(i);
	}

	/** Solid to nobody till it's clear of both fighters. */
	letBy(i: number): void {
		const p = this.list[i] as Prop;
		if (!p.body || p.parted) return;
		p.parted = true;
		this.world.getCollider(p.collider)?.setCollisionGroups(CLEAR_OF_FIGHTERS);
	}

	/** ...and is it? */
	goingPast(i: number): boolean {
		return (this.list[i] as Prop).past;
	}

	/** The fighters are clear of it: from now on it's in their way like anything else. */
	solidify(i: number): void {
		const p = this.list[i] as Prop;
		if (!p.body || !p.parted) return;
		p.parted = false;
		this.world.getCollider(p.collider)?.setCollisionGroups(SOLID_TO_ALL);
	}

	/** There, free to move and solid to fighters: not carried, flying, anchored, or already giving way. (Never a bystander.) */
	inTheWay(i: number): boolean {
		const p = this.list[i] as Prop;
		return Boolean(p.body?.isDynamic()) && this.personOf(i) < 0 && this.blocks(p.collider);
	}

	/**
	 * Which way off someone it should go: along the ground, across its
	 * narrower side (a car's width, not its length) as it lies now, to the
	 * side nearer the way given (`toX`, `toZ`: any length). Something about as
	 * wide as it's long goes along whichever of its sides is nearer that way.
	 * (Or, `other`, the other one of the two: a car along its length.)
	 * A unit vector, in `out`; returns how far the prop reaches that way from
	 * its middle.
	 */
	wayOff(i: number, toX: number, toZ: number, out: { x: number; z: number }, other = false): number {
		const half = (this.list[i] as Prop).spec.half;
		const o = i * 7;
		const qx = this.now[o + 3] as number;
		const qy = this.now[o + 4] as number;
		const qz = this.now[o + 5] as number;
		const qw = this.now[o + 6] as number;
		// Its own x and z axes, in the world, flat on the ground.
		const ax = 1 - 2 * (qy * qy + qz * qz);
		const az = 2 * (qx * qz - qw * qy);
		const bx = 2 * (qx * qz + qw * qy);
		const bz = 1 - 2 * (qx * qx + qy * qy);
		const a = maths.hypot(ax, az);
		const b = maths.hypot(bx, bz);
		let across: boolean;
		if (a < 0.5 || b < 0.5) {
			// (Tipped up, one of its sides points at the sky: the other will do.)
			across = a >= b;
		} else if (Math.min(half.x, half.z) < 0.8 * Math.max(half.x, half.z)) {
			across = half.x < half.z;
		} else {
			across = Math.abs(toX * ax + toZ * az) / a >= Math.abs(toX * bx + toZ * bz) / b;
		}
		if (other) across = !across;
		const length = across ? a : b;
		if (length < 1e-3) {
			out.x = 1;
			out.z = 0;
			return Math.max(half.x, half.z);
		}
		const x = (across ? ax : bx) / length;
		const z = (across ? az : bz) / length;
		const sign = toX * x + toZ * z < 0 ? -1 : 1;
		out.x = x * sign;
		out.z = z * sign;
		return across ? half.x : half.z;
	}

	/**
	 * Something that has come down on a fighter: out of their way. From now
	 * until they're clear of it (`solidify`) it's solid to nothing of theirs,
	 * so it falls past them; and it's sent off them along the ground, with a
	 * little lift, so that mostly it lands beside them. (And again, if it has
	 * come to rest on them all the same.)
	 */
	giveWay(i: number, nx: number, nz: number, speed: number, up: number): void {
		const p = this.list[i] as Prop;
		if (!p.body?.isDynamic()) return;
		// (Turned aside before that, it was kept out of them as they're drawn, as it went past: it's off them now.)
		p.past = false;
		if (!p.parted) {
			p.parted = true;
			this.world.getCollider(p.collider)?.setCollisionGroups(CLEAR_OF_FIGHTERS);
		}
		const v = p.body.linvel();
		const going = v.x * nx + v.z * nz;
		const more = Math.max(0, speed - going);
		p.body.setLinvel({ x: v.x + nx * more, y: Math.max(v.y, up), z: v.z + nz * more }, true);
	}

	/**
	 * A half that someone is tearing through again: out of their way (and not
	 * solid to them until they're clear of it), at this speed.
	 */
	part(i: number, vel: Vec3): void {
		const p = this.list[i] as Prop;
		if (!p.body || !p.cut) return;
		p.parted = true;
		this.world.getCollider(p.collider)?.setCollisionGroups(CLEAR_OF_FIGHTERS);
		if (p.body.isDynamic()) p.body.setLinvel(vel, true);
	}

	/**
	 * Cut a car or a van in two, along the line someone went through it on:
	 * straight down through `at`, along (dirX, dirZ). It's a wreck from now
	 * on, but one that never burns or blows up (it was cut, not smashed).
	 *
	 * Each half is a body of its own: this prop is left with the part on one
	 * side of the cut, and its spare slot becomes the other. They're pushed
	 * apart, away from the line. Neither is solid to fighters until they're
	 * clear of it (`solidify`): whoever cut it is in the middle of it.
	 *
	 * Returns the other half's slot, or -1 if it can't be cut (it isn't
	 * something that leaves a wreck, or it has been already).
	 */
	slice(i: number, at: Readonly<Vec3>, dirX: number, dirZ: number): number {
		const p = this.list[i] as Prop;
		const other = this.list[p.spare];
		if (!p.body || p.cut || !other || other.body || p.spec.breaks !== "wreck") return -1;
		const t = p.body.translation();
		const r = p.body.rotation();
		const v = p.body.linvel();
		// The cut, in the world: upright, its normal level and square to the dash. In the car's own frame:
		const side = { x: dirZ, y: 0, z: -dirX };
		const n = unrotate(r, side);
		const h = p.spec.half;
		// How far off the car's middle it passes: never so far that one "half" is a sliver.
		const most = (Math.abs(n.x) * h.x + Math.abs(n.y) * h.y + Math.abs(n.z) * h.z) * CUT.offCentre;
		const d = Math.max(-most, Math.min(most, side.x * (t.x - at.x) + side.z * (t.z - at.z)));
		p.cut = { x: n.x, y: n.y, z: n.z, d };
		other.cut = { x: -n.x, y: -n.y, z: -n.z, d: -d };
		for (const half of [p, other]) {
			half.stopped = null;
			half.broken = true;
			half.health = 0;
			half.fuse = -1;
			half.heldBy = -1;
			half.thrownBy = -1;
			half.threw = -1;
			half.parted = true;
			half.exploded = p.exploded;
		}
		// This one: its box gives way to what's left of it.
		this.byCollider.delete(p.collider);
		this.world.removeCollider(this.world.getCollider(p.collider), false);
		if (!p.body.isDynamic()) p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
		p.collider = this.halfCollider(p, i);
		// The other: a body where this one is.
		other.body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(t.x, t.y, t.z)
				.setRotation(r)
				.setLinearDamping(CUT.damping)
				.setAngularDamping(CUT.damping)
				.setGravityScale(p.spec.falls ?? 1)
				.setCanSleep(true),
		);
		other.collider = this.halfCollider(other, p.spare);
		p.body.setLinearDamping(CUT.damping);
		p.body.setAngularDamping(CUT.damping);
		this.now.copyWithin(p.spare * 7, i * 7, i * 7 + 7);
		this.before.copyWithin(p.spare * 7, i * 7, i * 7 + 7);
		// Apart: each to its own side of the line, a little on along it, and slewing as it goes.
		for (const [half, way] of [
			[p, 1],
			[other, -1],
		] as const) {
			half.body?.setLinvel(
				{
					x: v.x + side.x * way * CUT.apart + dirX * CUT.along,
					y: v.y + CUT.up,
					z: v.z + side.z * way * CUT.apart + dirZ * CUT.along,
				},
				true,
			);
			half.body?.setAngvel({ x: 0, y: way * CUT.spin, z: 0 }, true);
		}
		return p.spare;
	}

	/** The body of a half: what its cut leaves of its box (and not in the fighters' way: see `solidify`). */
	private halfCollider(p: Prop, i: number): number {
		const h = p.spec.half;
		const points = p.cut ? cutBox(h, p.cut) : null;
		const shape =
			(points && points.length >= 12 ? RAPIER.ColliderDesc.convexHull(points) : null) ??
			RAPIER.ColliderDesc.cuboid(h.x, h.y, h.z);
		const collider = this.world.createCollider(
			gripped(shape, p.spec)
				.setMass(p.spec.mass / 2)
				.setRestitution(0.1)
				.setCollisionGroups(CLEAR_OF_FIGHTERS),
			p.body as InstanceType<typeof RAPIER.RigidBody>,
		);
		this.byCollider.set(collider.handle, i);
		return collider.handle;
	}

	half(i: number): Vec3 {
		return (this.list[i] as Prop).spec.half;
	}

	/**
	 * Free to be picked up: there, unbroken, not already carried or flying. (A bystander: on the street, not in the
	 * air. A post: snapped off, and not bent double since.)
	 */
	loose(i: number): boolean {
		const p = this.list[i] as Prop;
		if (this.bystander(i)) return this.crowd?.grabbable(this.personOf(i)) ?? false;
		if (p.set) return true;
		if (p.body === null || p.heldBy >= 0 || p.thrownBy >= 0) return false;
		return p.spec.breaks === "snap" ? p.broken && p.worn < SWUNG.post : !p.broken;
	}

	/** Lying loose, and light enough to be kicked at someone (see PUNT). (Never a bystander.) */
	kickable(i: number): boolean {
		const p = this.list[i] as Prop;
		return this.personOf(i) < 0 && p.spec.mass <= PUNT.mass && Boolean(p.body?.isDynamic()) && this.loose(i);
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

	/** Loose, and moving no faster than this (m/s). */
	still(i: number, slow: number): boolean {
		const b = (this.list[i] as Prop).body;
		if (!b?.isDynamic()) return false;
		const v = b.linvel();
		return maths.hypot(v.x, v.y, v.z) < slow;
	}

	/** Distance from a point to the prop (its box, or what's left of it once cut): 0 inside. */
	distanceTo(i: number, p: Vec3): number {
		const who = this.bystander(i);
		if (who) return Math.max(0, maths.hypot(who.x - p.x, who.z - p.z) - 0.3);
		const prop = this.list[i] as Prop;
		return boxDistance(this.now, i * 7, prop.spec.half, p, prop.cut);
	}

	/** Is there nothing in the street any nearer to there than this? */
	roomAt(p: Vec3, r: number): boolean {
		return this.list.every((_, i) => !this.present(i) || this.distanceTo(i, p) >= r);
	}

	/** Can somebody with their eyes there see that, for all that's standing loose in the street? (Not past a van. `posts`: nor past what's fixed in it.) */
	inSight(eyes: Vec3, at: Vec3, posts = false): boolean {
		const far = maths.hypot(at.x - eyes.x, at.z - eyes.z);
		return this.list.every((p, i) => {
			if (!p.body || (p.spec.anchored && !posts) || this.top(i) < Math.min(eyes.y, at.y)) return true;
			for (let d = 0; d < far; d += 0.4) {
				const k = d / far;
				const x = eyes.x + (at.x - eyes.x) * k;
				const z = eyes.z + (at.z - eyes.z) * k;
				if (this.distanceTo(i, { x, y: eyes.y + (at.y - eyes.y) * k, z }) < 0.05) return false;
			}
			return true;
		});
	}

	/** The nearest point of its box to a point outside it. */
	nearest(i: number, p: Vec3): Vec3 {
		const { half } = (this.list[i] as Prop).spec;
		const [x, y, z, qx, qy, qz, qw] = this.now.subarray(i * 7, i * 7 + 7) as unknown as Seven;
		const l = unrotate({ x: qx, y: qy, z: qz, w: qw }, { x: p.x - x, y: p.y - y, z: p.z - z });
		l.x = Math.max(-half.x, Math.min(half.x, l.x));
		l.y = Math.max(-half.y, Math.min(half.y, l.y));
		l.z = Math.max(-half.z, Math.min(half.z, l.z));
		// (Turned the other way: by the rotation itself.)
		const at = unrotate({ x: -qx, y: -qy, z: -qz, w: qw }, l);
		return { x: x + at.x, y: y + at.y, z: z + at.z };
	}

	/** A fighter takes hold of it: it's moved by hand from now on (see carry). */
	lift(i: number, by: number): void {
		const p = this.list[i] as Prop;
		if (!p.body) return;
		p.stopped = null;
		p.heldBy = by;
		p.thrownBy = -1;
		p.past = false;
		p.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
	}

	/** How high the top of it is, as it lies. */
	top(i: number): number {
		const { half } = (this.list[i] as Prop).spec;
		const { x, y, z, w } = this.lay(i);
		const up = [2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x)] as const;
		return this.position(i).y + Math.abs(up[0]) * half.x + Math.abs(up[1]) * half.y + Math.abs(up[2]) * half.z;
	}

	/**
	 * How fast it's dragging over the street (m/s): something of metal, loose, right down on the ground and sliding. 0:
	 * it isn't. (On its wheels, a car rolls.)
	 */
	dragging(i: number): number {
		const { spec, body, thrownBy } = this.list[i] as Prop;
		if (spec.material !== "metal" || !body?.isDynamic() || body.isSleeping()) return 0;
		const v = body.linvel();
		const flat = maths.hypot(v.x, v.z);
		if (flat < DRAGS.from || Math.abs(v.y) > DRAGS.level) return 0;
		const at = this.position(i).y;
		if (2 * at - this.top(i) > DRAGS.near) return 0;
		const { x, z } = this.lay(i);
		const wheels = (spec.kind === "car" || spec.kind === "van") && 1 - 2 * (x * x + z * z) > 0.8;
		return wheels || (thrownBy < 0 && flat < DRAGS.from * 2) ? 0 : flat;
	}

	/** Where one corner of its box is (`k`: 0 to 7), as it lies. */
	corner(i: number, k: number, out: Vec3): Vec3 {
		const { half } = (this.list[i] as Prop).spec;
		const [x, y, z, qx, qy, qz, qw] = this.now.subarray(i * 7, i * 7 + 7) as unknown as Seven;
		const at = unrotate(
			{ x: -qx, y: -qy, z: -qz, w: qw },
			{ x: k & 1 ? half.x : -half.x, y: k & 4 ? half.y : -half.y, z: k & 2 ? half.z : -half.z },
		);
		out.x = x + at.x;
		out.y = y + at.y;
		out.z = z + at.z;
		return out;
	}

	/** How it lies. */
	lay(i: number): Quat {
		const o = i * 7 + 3;
		const [x, y, z, w] = this.now.slice(o, o + 4) as unknown as [number, number, number, number];
		return { x, y, z, w };
	}

	/** Where it has been put this tick (its middle, then how it lies), in `out`. */
	placed(i: number, out: Float64Array): void {
		const b = (this.list[i] as Prop).body;
		if (!b) return;
		const { x, y, z } = b.nextTranslation();
		const q = b.nextRotation();
		out.set([x, y, z, q.x, q.y, q.z, q.w]);
	}

	/** Where the hands have it this tick, pointing along `yaw`. */
	carry(i: number, at: Vec3, yaw: number): void {
		this.place(i, at, carriedAs((this.list[i] as Prop).spec.kind, yaw));
	}

	/** Moved by hand to a place, lying a certain way (see `swingOn` in rules/swinging.ts). */
	place(i: number, at: Readonly<Vec3>, lying: Readonly<Quat>): void {
		const b = (this.list[i] as Prop).body;
		if (!b) return;
		b.setNextKinematicTranslation(at);
		b.setNextKinematicRotation(lying);
	}

	/** The same, there and then: the last place it's put before it's let go of (which would leave it where it was before). */
	put(i: number, at: Readonly<Vec3>, lying: Readonly<Quat>): void {
		const b = (this.list[i] as Prop).body;
		if (!b) return;
		b.setTranslation(at, true);
		b.setRotation(lying, true);
	}

	/**
	 * Which way it points along the ground, as it lies now: the heading of its own z axis, or of a post's length (its
	 * own y axis: it's carried level).
	 */
	yaw(i: number): number {
		const o = i * 7;
		const qx = this.now[o + 3] as number;
		const qy = this.now[o + 4] as number;
		const qz = this.now[o + 5] as number;
		const qw = this.now[o + 6] as number;
		if (isPost((this.list[i] as Prop).spec.kind)) return maths.atan2(2 * (qx * qy - qw * qz), 2 * (qy * qz + qw * qx));
		return maths.atan2(2 * (qx * qz + qw * qy), 1 - 2 * (qx * qx + qy * qy));
	}

	/** Half of its size as it's carried: a post lies level, its length forward. */
	halfHeld(i: number): Vec3 {
		const { half, kind } = (this.list[i] as Prop).spec;
		return isPost(kind) ? { x: half.x, y: half.z, z: half.y } : half;
	}

	/**
	 * Being swung (or not any more): it's moved from place to place too fast for the physics to have it shove things
	 * about, so what's in its way is worked out by whoever swings it (see `swingOn` in rules/swinging.ts), and it's solid
	 * to nothing.
	 */
	swinging(i: number, on: boolean): void {
		const p = this.list[i] as Prop;
		this.world.getCollider(p.collider)?.setCollisionGroups(on ? SOLID_TO_NOTHING : SOLID_TO_ALL);
	}

	/** Swung into someone or something. Returns whether that's all it can take: smashed and gone, or (a post) bent double. */
	wear(i: number, point: Readonly<Vec3>, damage: number): PropHit {
		const p = this.list[i] as Prop;
		p.worn++;
		if (p.spec.breaks === "snap") return { broke: p.worn >= SWUNG.post, damage: 0 };
		return this.hit(i, point, { x: 0, y: 0, z: 0 }, damage);
	}

	/** How far a point would be from it, lying where this says (x, y, z, then its rotation): 0 inside. */
	distanceFrom(i: number, place: Float32Array, p: Readonly<Vec3>): number {
		const prop = this.list[i] as Prop;
		return boxDistance(place, 0, prop.spec.half, p, prop.cut);
	}

	/**
	 * Out of someone's hands and held where it is until this tick, on whoever or whatever it has met; and then on it
	 * goes at `vel`, turning at `spin` (radians a second about each axis of the world).
	 */
	leave(i: number, vel: Vec3, spin: Vec3, by: number, until: number): void {
		const p = this.list[i] as Prop;
		p.heldBy = -1;
		p.thrownBy = -1;
		p.threw = by;
		p.met.length = 0;
		if (!p.body) return;
		this.swinging(i, false);
		p.stopped = { until, vel, spin };
		p.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
	}

	/** Kicked where it lies: held on the foot until this tick, and then away at `vel` like anything thrown (see PUNT). */
	kick(i: number, vel: Vec3, spin: Vec3, by: number, until: number, force: number): void {
		const p = this.list[i] as Prop;
		this.leave(i, vel, spin, by, until);
		if (!p.body) return;
		p.body.enableCcd(true);
		p.past = false;
		p.thrownBy = by;
		p.thrownAt = until;
		p.force = force;
	}

	/** Held on a contact, or on the foot that's kicking it: not going anywhere just yet. */
	waiting(i: number): boolean {
		return (this.list[i] as Prop).stopped !== null;
	}

	/** The share it does, flying, of what it would thrown by hand. */
	force(i: number): number {
		return (this.list[i] as Prop).force;
	}

	/**
	 * Let go of it at a speed: thrown (dangerous until it slows) or just dropped. (`turns`: how it's to turn over as it
	 * goes, in radians a second about each axis of the world, if there's more to it than being thrown.)
	 */
	release(i: number, vel: Vec3, by: number, tick: number, thrown: boolean, turns?: Readonly<Vec3>): void {
		const p = this.list[i] as Prop;
		p.heldBy = -1;
		p.stopped = null;
		p.past = false;
		p.force = 1;
		if (!p.body) return;
		this.swinging(i, false);
		p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
		p.body.enableCcd(thrown);
		p.body.setLinvel(vel, true);
		// (Something long turns end over end more slowly: a car that spun like a crate put its nose in the road on the
		// way, and bounced over whoever it was thrown at.)
		const { half, mass } = p.spec;
		const over = thrown ? Math.min(0.3, 0.2 / maths.hypot(half.x, half.y, half.z)) : 0;
		const spin = turns ? { ...turns } : { x: vel.z * over, y: thrown ? 2 : 0, z: -vel.x * over };
		if (thrown && p.spec.shield && !turns) {
			// (A cover goes flat, round and round about its own middle.)
			const { x, y, z, w } = p.body.rotation();
			const up = unrotate({ x: -x, y: -y, z: -z, w }, { x: 0, y: SHIELD.spin, z: 0 });
			spin.x = up.x;
			spin.y = up.y;
			spin.z = up.z;
		} else if (thrown && !turns && mass <= CATCH.mass && half.x > maths.hypot(half.y, half.z)) {
			// (A bench goes over and over about its own length, whichever way that points, and stays level: end over end, an
			// end of it came down on whoever had ducked for it to go over them.)
			const { x, y, z, w } = p.body.rotation();
			const long = unrotate({ x: -x, y: -y, z: -z, w }, { x: 1, y: 0, z: 0 });
			const turns = maths.hypot(spin.x, spin.z) * (spin.x * long.x + spin.z * long.z < 0 ? -1 : 1);
			spin.x = long.x * turns;
			spin.y = long.y * turns;
			spin.z = long.z * turns;
		}
		p.body.setAngvel(spin, true);
		p.thrownBy = thrown ? by : -1;
		p.threw = thrown ? by : -1;
		p.thrownAt = tick;
		p.met.length = 0;
		this.bumps.delete(i);
	}

	/** A bystander in the air has come up against something: it took that much speed off them at once (m/s). */
	bumped(i: number, lost: number): void {
		if (lost > (this.bumps.get(i) ?? 0)) this.bumps.set(i, lost);
	}

	/** It has slowed down (or been in the air too long): harmless from now. */
	spent(i: number): void {
		const p = this.list[i] as Prop;
		p.thrownBy = -1;
		p.body?.enableCcd(false);
	}

	/** One that's being driven (see `Getaway`): this fast over the ground, and turning so much about up. The rest is its own. */
	drive(i: number, x: number, z: number, turn: number): void {
		const b = (this.list[i] as Prop).body;
		if (!b?.isDynamic()) return;
		const w = b.angvel();
		b.setLinvel({ x, y: b.linvel().y, z }, true);
		b.setAngvel({ x: w.x, y: turn, z: w.z }, true);
	}

	/** Thrown, and as heavy as a car: what it meets doesn't stop it (see PLOUGH). By whom, or -1. */
	ploughing(i: number): number {
		const p = this.list[i] as Prop;
		return p.spec.mass >= PLOUGH.mass && !p.stopped && p.heldBy < 0 && p.body?.isDynamic() ? p.threw : -1;
	}

	/** Slowed along the ground to a share of what it's going at. */
	slowed(i: number, share: number): void {
		const b = (this.list[i] as Prop).body;
		if (!b?.isDynamic()) return;
		const v = b.linvel();
		b.setLinvel({ x: v.x * share, y: v.y, z: v.z * share }, true);
	}

	/** On its way as the physics step found it, whatever that step did to it, but for this share of its speed along the ground. */
	carriesOn(i: number, share: number): void {
		const o = i * 3;
		const b = (this.list[i] as Prop).body;
		if (Number.isNaN(this.going[o]) || !b?.isDynamic()) return;
		// (Knocked over the top of nothing: it goes no higher for it.)
		const y = Math.min(b.linvel().y, Math.max(0, this.going[o + 1] as number));
		b.setLinvel({ x: (this.going[o] as number) * share, y, z: (this.going[o + 2] as number) * share }, true);
	}

	/** There, loose, and in nobody's hands: something running into it can take it along. */
	pushed(i: number): boolean {
		const p = this.list[i] as Prop;
		return p.heldBy < 0 && !p.stopped && Boolean(p.body?.isDynamic());
	}

	/** Slewed round where it is (radians a second about up, over what it's turning at). */
	slew(i: number, by: number): void {
		const b = (this.list[i] as Prop).body;
		if (!b?.isDynamic()) return;
		const w = b.angvel();
		b.setAngvel({ x: w.x, y: w.y + by, z: w.z }, true);
	}

	/** How fast it was going along the ground as the physics step began (x, z). */
	wentWay(i: number, out: Vec3): Vec3 {
		const o = i * 3;
		const loose = !Number.isNaN(this.going[o]);
		out.x = loose ? (this.going[o] as number) : 0;
		out.y = 0;
		out.z = loose ? (this.going[o + 2] as number) : 0;
		return out;
	}

	/** How fast it's turning over (radians a second about each axis of the world). */
	spin(i: number): Vec3 {
		const w = (this.list[i] as Prop).body?.angvel();
		return w ? { x: w.x, y: w.y, z: w.z } : { x: 0, y: 0, z: 0 };
	}

	/**
	 * It has hit someone, this long after the start of the tick (seconds): put where it touches them. It's harmless
	 * from now. It's held there until this tick, as they are, and then goes on at `vel`, still turning over at that share
	 * (`left`) of what it was.
	 * (A bystander goes straight back to the street: see `returnPeople`.)
	 */
	struck(i: number, on: number, vel: Vec3, until: number, left: number = THROW.spin): void {
		const p = this.list[i] as Prop;
		p.thrownBy = -1;
		if (!p.body) return;
		p.body.enableCcd(false);
		const at = p.body.translation();
		const v = p.body.linvel();
		const w = p.body.angvel();
		const q = p.body.rotation();
		p.body.setTranslation({ x: at.x + v.x * on, y: at.y + v.y * on, z: at.z + v.z * on }, true);
		p.body.setRotation(turnedOn(q, w, on), true);
		if (this.personOf(i) >= 0) {
			this.bumped(i, maths.hypot(v.x - vel.x, v.y - vel.y, v.z - vel.z));
			p.body.setLinvel(vel, true);
			return;
		}
		p.stopped = { until, vel, spin: { x: w.x * left, y: w.y * left, z: w.z * left } };
		p.body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
	}

	/** Whatever was held on a contact until this tick goes on. */
	goOn(tick: number): void {
		for (const p of this.list) {
			const s = p.stopped;
			if (!s || tick < s.until) continue;
			p.stopped = null;
			if (!p.body) continue;
			p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
			p.body.setLinvel(s.vel, true);
			p.body.setAngvel(s.spin, true);
		}
	}

	/** Whose throw it is still going from, dangerous or not (-1: nobody's). */
	threw(i: number): number {
		return (this.list[i] as Prop).threw;
	}

	/** It has slowed right down: nobody's throw any more. */
	settled(i: number): void {
		const p = this.list[i] as Prop;
		if (p.thrownBy < 0 && !p.stopped && this.personOf(i) < 0) p.threw = -1;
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
			if (p.spec.breaks === "snap" || p.spec.anchored) p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
			// Something that blows up burns first (and stays until it does); and something live crackles.
			if (p.spec.explodes) p.fuse = p.spec.explodes.fuse;
			else if (p.spec.shocks) p.fuse = p.spec.shocks.fuse;
			else if (p.spec.breaks === "smash") {
				this.world.removeRigidBody(p.body);
				p.body = null;
				return { broke, damage: dealt };
			}
		}
		if (p.body.isDynamic()) {
			// (A junction box is on the end of its cables: it goes over where it stands, whatever has gone into it.)
			const much = maths.hypot(impulse.x, impulse.y, impulse.z);
			const most = p.spec.shocks ? p.spec.mass * TIED_DOWN : much;
			const k = much > most ? most / much : 1;
			p.body.applyImpulseAtPoint({ x: impulse.x * k, y: impulse.y * k, z: impulse.z * k }, point, true);
		}
		return { broke, damage: dealt };
	}

	/** Whose doing it was that it broke (null: nobody's). */
	brokenBy(i: number): 0 | 1 | null {
		return (this.list[i] as Prop).brokenBy;
	}

	/** It has just been broken, by someone's doing (null: nobody's). */
	blame(i: number, by: 0 | 1 | null): void {
		(this.list[i] as Prop).brokenBy = by;
	}

	/** A post (or hydrant) still standing where it was planted. */
	standing(i: number): boolean {
		const p = this.list[i] as Prop;
		return p.body !== null && p.spec.anchored && !p.broken;
	}

	/** Light and loose enough for a falling body to knock aside: there, free to move, and no heavier than a bench. */
	light(i: number): boolean {
		const p = this.list[i] as Prop;
		return Boolean(p.body?.isDynamic()) && p.heldBy < 0 && p.thrownBy < 0 && p.spec.mass <= LIGHT_MASS;
	}

	/** Make sure it's moving along the ground in a direction (a unit vector) at least this fast. */
	nudge(i: number, nx: number, nz: number, speed: number): void {
		const b = (this.list[i] as Prop).body;
		if (!b) return;
		const v = b.linvel();
		const going = v.x * nx + v.z * nz;
		if (going >= speed) return;
		b.setLinvel({ x: v.x + nx * (speed - going), y: v.y, z: v.z + nz * (speed - going) }, true);
	}

	/**
	 * Set alight by what's burning beside it: as good as broken from then on (nobody can pick it up), and it blows up when
	 * so many ticks have gone. False: it can't be (it doesn't blow up, or it's in someone's hands, or done for already).
	 */
	catchFire(i: number, fuse: number): boolean {
		const p = this.list[i] as Prop;
		if (!p.spec.explodes || !p.body || p.broken || p.heldBy >= 0 || p.thrownBy >= 0) return false;
		p.health = 0;
		p.broken = true;
		p.fuse = fuse;
		return true;
	}

	/** Broken and about to blow up. */
	burning(i: number): boolean {
		const { fuse, spec } = this.list[i] as Prop;
		return fuse >= 0 && !spec.shocks;
	}

	/** Broken open and crackling: ticks till it goes off (-1: it isn't; see `PropSpec.shocks`). */
	crackling(i: number): number {
		const { fuse, spec } = this.list[i] as Prop;
		return spec.shocks ? fuse : -1;
	}

	/** It goes off here and now, through whoever has just broken it open with their own body. */
	goesOff(i: number): void {
		const p = this.list[i] as Prop;
		if (p.spec.shocks && p.fuse > 0) p.fuse = 0;
	}

	/** Put it out before it blows up: a wreck like any other from then on, and that's all. False: it wasn't burning. */
	douse(i: number): boolean {
		const p = this.list[i] as Prop;
		if (p.fuse < 0) return false;
		p.fuse = -1;
		return true;
	}

	/** How far through its fuse a burning one is: 0 as it catches, 1 as it blows up (0: not burning). */
	burnt(i: number): number {
		const { fuse, spec } = this.list[i] as Prop;
		// (Caught from a fire beside it, it has longer than it would: see FIRE.spread.)
		return fuse >= 0 && spec.explodes ? Math.max(0, 1 - fuse / spec.explodes.fuse) : 0;
	}

	/** Has it blown up? */
	exploded(i: number): boolean {
		return (this.list[i] as Prop).exploded;
	}

	/** Burn the fuses down by a tick. Returns the props that blow up now (in order). */
	burnFuses(): number[] {
		const due: number[] = [];
		for (const [i, p] of this.list.entries()) {
			if (p.fuse < 0) continue;
			if (p.fuse-- > 0) continue;
			p.fuse = -1;
			p.exploded = true;
			due.push(i);
		}
		return due;
	}

	/**
	 * It has just blown up: a wreck is thrown into the air by it (and stays);
	 * anything else is gone. Whoever was carrying it isn't any more.
	 */
	blownUp(i: number): void {
		const p = this.list[i] as Prop;
		p.heldBy = -1;
		p.thrownBy = -1;
		p.stopped = null;
		if (!p.body) return;
		if (p.spec.breaks === "wreck") {
			if (!p.body.isDynamic()) p.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
			// (As high whatever it falls at.)
			p.body.applyImpulse({ x: 0, y: p.spec.mass * 5.5 * Math.sqrt(p.spec.falls ?? 1), z: 0 }, true);
			p.body.applyTorqueImpulse({ x: p.spec.mass * 1.2, y: 0, z: p.spec.mass * 0.6 }, true);
			return;
		}
		this.world.removeRigidBody(p.body);
		p.body = null;
	}

	/**
	 * The props that block fighters, as oriented boxes (for clearance). Returns how many were written. For the bodies
	 * as they're drawn (`past`), also what's going past somebody, turned aside: right up against them for a moment.
	 */
	solidBoxes(out: PropBox[], past = false): number {
		let n = 0;
		for (const [i, p] of this.list.entries()) {
			if (!p.body || !(this.blocks(p.collider) || (past && p.past))) continue;
			// (A carried or flying prop isn't solid to bodies; it's handled as a missile.)
			this.box(i, out, n++);
		}
		return n;
	}

	/** One prop (that's there), as it lies now, as an oriented box: written to place `n` of `out`. */
	box(i: number, out: PropBox[], n: number): void {
		const p = this.list[i] as Prop;
		const o = i * 7;
		if (!out[n]) {
			out[n] = { center: { x: 0, y: 0, z: 0 }, half: { x: 0, y: 0, z: 0 }, q: { x: 0, y: 0, z: 0, w: 1 }, cut: null };
		}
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
		b.cut = p.cut;
	}

	/** The first present prop a sphere touches (for strikes), or -1. (`by`: only what this one has thrown, on its way.) */
	touching(center: Vec3, radius: number, by = -1): number {
		for (const [i, p] of this.list.entries()) {
			if (!p.body || (by >= 0 && (p.thrownBy !== by || p.past))) continue;
			const o = i * 7;
			const d = boxDistance(this.now, o, p.spec.half, center, p.cut);
			if (d <= radius) return i;
		}
		return -1;
	}

	/** Where a prop is now (a bystander still in the street: where they are). */
	position(i: number): Vec3 {
		const who = this.bystander(i);
		if (who) return { x: who.x, y: who.y + 0.85, z: who.z };
		const o = i * 7;
		return { x: this.now[o] as number, y: this.now[o + 1] as number, z: this.now[o + 2] as number };
	}

	/** Note how fast everything loose is going (once a tick, just before the physics step: see `jolted`). */
	beforeStep(): void {
		for (const [i, p] of this.list.entries()) {
			const o = i * 3;
			const b = p.body;
			if (!b?.isDynamic() || b.isSleeping()) {
				this.going[o] = Number.NaN;
				continue;
			}
			const v = b.linvel();
			this.going[o] = v.x;
			this.going[o + 1] = v.y;
			this.going[o + 2] = v.z;
		}
	}

	/**
	 * How much speed the physics step took off something loose at once (m/s), against whatever it came up against, and
	 * which way that pushed it. (0: it met nothing, or it's not loose.)
	 */
	jolted(i: number, way: Vec3): number {
		const o = i * 3;
		const b = (this.list[i] as Prop).body;
		if (Number.isNaN(this.going[o]) || !b?.isDynamic()) return 0;
		const v = b.linvel();
		way.x = v.x - (this.going[o] as number);
		way.y = v.y - (this.going[o + 1] as number) - WORLD_GRAVITY * ((this.list[i] as Prop).spec.falls ?? 1) * DT;
		way.z = v.z - (this.going[o + 2] as number);
		const lost = maths.hypot(way.x, way.y, way.z);
		if (lost < 1e-3) return 0;
		way.x /= lost;
		way.y /= lost;
		way.z /= lost;
		return lost;
	}

	/** How fast something loose was going as the physics step began (m/s). */
	wentAt(i: number): number {
		const o = i * 3;
		if (Number.isNaN(this.going[o])) return 0;
		return maths.hypot(this.going[o] as number, this.going[o + 1] as number, this.going[o + 2] as number);
	}

	/** Its collider, for asking the physics what it's up against (undefined: it's not there). */
	colliderOf(i: number): InstanceType<typeof RAPIER.Collider> | undefined {
		return (this.list[i] as Prop).body?.collider(0);
	}

	/** Has it met that one already, this throw? (It has now.) */
	meets(i: number, other: number): boolean {
		const { met } = this.list[i] as Prop;
		if (met.includes(other)) return false;
		met.push(other);
		return true;
	}

	/** It has come down: is it so long since it last did that it's to be heard? */
	lands(i: number, tick: number, rest: number): boolean {
		const p = this.list[i] as Prop;
		if (tick - p.landed < rest) return false;
		p.landed = tick;
		return true;
	}

	/** The part of it that's furthest that way: the middle of whichever of its corners are (world). */
	foremost(i: number, way: Readonly<Vec3>): Vec3 {
		const { half } = (this.list[i] as Prop).spec;
		const at = this.position(i);
		const o = i * 7;
		const q = {
			x: this.now[o + 3] as number,
			y: this.now[o + 4] as number,
			z: this.now[o + 5] as number,
			w: this.now[o + 6] as number,
		};
		const l = unrotate(q, way);
		// (Flat on, it's the middle of that face, or edge.)
		const end = (d: number, h: number) => (Math.abs(d) < 0.12 ? 0 : Math.sign(d) * h);
		const w = unrotate(
			{ x: -q.x, y: -q.y, z: -q.z, w: q.w },
			{ x: end(l.x, half.x), y: end(l.y, half.y), z: end(l.z, half.z) },
		);
		return { x: at.x + w.x, y: at.y + w.y, z: at.z + w.z };
	}

	/** Record where every prop is (call once per tick, after the physics step). */
	afterStep(): void {
		this.before.set(this.now);
		for (const [i, p] of this.list.entries()) {
			if (!p.body) continue;
			const t = p.body.translation();
			const r = p.body.rotation();
			this.now.set([t.x, t.y, t.z, r.x, r.y, r.z, r.w], i * 7);
			// A bystander in hand or in the air: the crowd is told where they are.
			if (i >= this.firstPerson && i < this.firstHalf) {
				const yaw = maths.atan2(2 * (r.w * r.y + r.x * r.z), 1 - 2 * (r.y * r.y + r.x * r.x));
				this.crowd?.carried(i - this.firstPerson, t, yaw, p.heldBy >= 0);
			}
		}
	}
}

type Seven = [number, number, number, number, number, number, number];

/** What's full of live cable is knocked off its base no faster than this (m/s). */
const TIED_DOWN = 1.6;
/**
 * Metal drags over the street from so fast (m/s), with the lowest of it this near the ground (m), going neither up nor
 * down much (m/s).
 */
const DRAGS = { from: 1.5, near: 0.07, level: 1.5 };

/** A collider with the grip its kind has. (What falls faster than the rest slides on what's its own: see `PropSpec.falls`.) */
function gripped(shape: InstanceType<typeof RAPIER.ColliderDesc>, spec: PropSpec) {
	shape.setFriction(spec.friction);
	return spec.falls ? shape.setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min) : shape;
}

/** A prop that isn't anywhere, and that nothing has been done to. */
const EMPTY = {
	body: null,
	collider: -1,
	health: 0,
	broken: false,
	heldBy: -1,
	thrownBy: -1,
	force: 1,
	threw: -1,
	landed: Number.NEGATIVE_INFINITY,
	brokenBy: null,
	cut: null,
	parted: false,
	past: false,
	passing: -1,
	spare: -1,
	cutFrom: -1,
	thrownAt: 0,
	worn: 0,
	stopped: null,
	fuse: -1,
	exploded: false,
	set: false,
} satisfies Omit<Prop, "def" | "spec" | "met">;

/** The heaviest thing a body knocks aside as it goes down (kg): a bench, not a barrier. */
const LIGHT_MASS = 100;

/** A rotation, a moment (seconds) on, for something turning at `w` (radians a second). */
function turnedOn(q: { x: number; y: number; z: number; w: number }, w: Readonly<Vec3>, on: number) {
	const h = on / 2;
	const x = q.x + (w.x * q.w + w.y * q.z - w.z * q.y) * h;
	const y = q.y + (w.y * q.w + w.z * q.x - w.x * q.z) * h;
	const z = q.z + (w.z * q.w + w.x * q.y - w.y * q.x) * h;
	const u = q.w - (w.x * q.x + w.y * q.y + w.z * q.z) * h;
	const len = maths.hypot(x, y, z, u);
	return { x: x / len, y: y / len, z: z / len, w: u / len };
}

/** A vector turned into a body's own frame (by the inverse of its rotation). */
export function unrotate(q: { x: number; y: number; z: number; w: number }, v: Readonly<Vec3>): Vec3 {
	const ix = q.w * v.x - q.y * v.z + q.z * v.y;
	const iy = q.w * v.y - q.z * v.x + q.x * v.z;
	const iz = q.w * v.z - q.x * v.y + q.y * v.x;
	const iw = q.x * v.x + q.y * v.y + q.z * v.z;
	return {
		x: ix * q.w + iw * q.x + iy * q.z - iz * q.y,
		y: iy * q.w + iw * q.y + iz * q.x - ix * q.z,
		z: iz * q.w + iw * q.z + ix * q.y - iy * q.x,
	};
}

/**
 * The corners of what a cut leaves of a box (x, y, z each, in the box's
 * frame): the box's own corners on the side that's left, and where the cut
 * crosses its edges.
 */
export function cutBox(h: Readonly<Vec3>, cut: Readonly<Cut>): Float32Array {
	const corners: [number, number, number][] = [];
	for (const sx of [-1, 1])
		for (const sy of [-1, 1]) for (const sz of [-1, 1]) corners.push([sx * h.x, sy * h.y, sz * h.z]);
	const side = (c: readonly [number, number, number]) => cut.x * c[0] + cut.y * c[1] + cut.z * c[2] + cut.d;
	const out: number[] = [];
	for (const c of corners) if (side(c) >= 0) out.push(...c);
	for (let a = 0; a < 8; a++) {
		for (let b = a + 1; b < 8; b++) {
			const p = corners[a] as [number, number, number];
			const q = corners[b] as [number, number, number];
			// (An edge: two corners that differ along one axis only.)
			const differ = Number(p[0] !== q[0]) + Number(p[1] !== q[1]) + Number(p[2] !== q[2]);
			if (differ !== 1) continue;
			const sp = side(p);
			const sq = side(q);
			if (sp >= 0 === sq >= 0) continue;
			const k = sp / (sp - sq);
			out.push(p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k, p[2] + (q[2] - p[2]) * k);
		}
	}
	return Float32Array.from(out);
}

/**
 * Distance from a point to a prop's oriented box (0 inside), using its
 * stored transform. Cut in two, to what's left of it: no nearer than the
 * cut is. (Never more than the true distance, and right wherever it matters:
 * beside the box, or beside the cut.)
 */
function boxDistance(now: Float32Array, o: number, half: Vec3, p: Vec3, cut: Cut | null = null): number {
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
	const box = maths.hypot(dx, dy, dz);
	return cut ? Math.max(box, -(cut.x * lx + cut.y * ly + cut.z * lz + cut.d)) : box;
}
