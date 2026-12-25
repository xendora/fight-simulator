import { bodyScale } from "../content/fighters";
import { MOVES, type MoveDef, type MoveId } from "../content/moves";
import { onTheArm, PROP_SPECS } from "../content/props";
import { bodyContact, isInFront, isInvulnerable } from "../sim/combat";
import type { FighterState } from "../sim/fighter";
import { DT } from "../sim/time";
import { BodyBones, boneAt } from "./bones";
import { type Flesh, THICK, type Thick } from "./flesh";
import { faceOf } from "./grip";
import type { V } from "./ik";
import type { Underfoot } from "./kerbs";
import { type Limb, SOLE_AT, SOLES, strikingLimb } from "./moveAnims";
import type { Pose } from "./pose";
import { blowWay, wayOf, zoneOf } from "./reactions";
import { type Joints, newJoints, type Q, rotateBy, solveSkeleton } from "./skeleton";

/** Where somebody is drawn: their feet, and the way they're turned. */
export interface Place {
	x: number;
	y: number;
	z: number;
	yaw: number;
	/** What's underfoot, where that isn't all on one level (kerbs, stairs), and how high it has them here (see `Stand`). */
	levels?: Underfoot | null;
	level?: number;
	/** How far from where the simulation has them the ground has them there, and has what's in their hands (m: up). */
	down?: number;
	held?: number;
}

/** Somebody as they're drawn this frame: how they're posed, and where. */
export interface Drawn extends Place {
	state: Readonly<FighterState>;
	pose: Readonly<Pose>;
	/** Their size against the standard body (`bodyScale`). */
	scale: number;
	/** Gone limp: their joints, in place of a pose. */
	limp?: Readonly<Joints> | null;
}

/** A stretch of the body between two joints, and which of its thicknesses it is (see `Thick`). */
interface Bone {
	from: keyof Joints;
	to: keyof Joints;
	round: keyof Thick;
}
const HEAD: Bone = { from: "head", to: "head", round: "head" };
const TRUNK: readonly Bone[] = [
	{ from: "neck", to: "chest", round: "throat" },
	{ from: "chest", to: "abs", round: "ribs" },
	{ from: "abs", to: "pelvis", round: "belly" },
];
const LEGS: readonly Bone[] = [
	{ from: "hipL", to: "kneeL", round: "thigh" },
	{ from: "kneeL", to: "ankleL", round: "shin" },
	{ from: "hipR", to: "kneeR", round: "thigh" },
	{ from: "kneeR", to: "ankleR", round: "shin" },
];
const FOREARMS: readonly Bone[] = [
	{ from: "elbowL", to: "foreL", round: "forearm" },
	{ from: "elbowR", to: "foreR", round: "forearm" },
];
const GUARD = [...FOREARMS, ...LEGS];
const ALL: readonly Bone[] = [HEAD, ...TRUNK];
const LYING = [...ALL, ...LEGS];

/** The middle of a body, head to hips, as balls along it: at a joint, or halfway between two. */
const MIDDLE: readonly Bone[] = [
	HEAD,
	{ from: "neck", to: "chest", round: "throat" },
	{ from: "chest", to: "chest", round: "chest" },
	{ from: "chest", to: "abs", round: "ribs" },
	{ from: "abs", to: "abs", round: "abs" },
	{ from: "abs", to: "pelvis", round: "belly" },
	{ from: "pelvis", to: "pelvis", round: "pelvis" },
];

/** Somebody drawn inside somebody else: how far back from them they'd have to be (m), and what of them it is (their own frame). */
export interface Inside {
	far: number;
	part: V;
}

/** What strikes, by the limb that does. */
const partOf = (limb: Limb) =>
	(limb === "head" ? limb : limb.slice(0, -1)) as "head" | "fist" | "foot" | "elbow" | "knee" | "shoulder";
/** A blow lands no nearer the rim of a cover held up than this share of the way out to it. */
const WELL_IN = 0.75;
/** And how far it's pressed into them (m). */
const GIVE = 0.015;
/** A blow on an arm with a shield down it lands on that, if the shield's face is at least this square on to it (the cosine of how far it's turned away). */
const SQUARE = 0.5;
/** Two bodies may be pressed this far into each other, head against head (m). */
const PRESSED = 0.015;
/** A blow up at the head comes in no steeper than this (its rise against what it goes along): under the chin, not up through the neck. */
const STEEPEST = 0.9;
/** Tipped further over than this (degrees), nobody is standing: what a blow found of them is whatever's nearest. */
const STANDING = 35;
/** A strike is on its way to where it'll land over this many frames before it does, slowly at first and hardest as it lands... */
const AIM = 5;
const HARD = 1.6;
/** ...if it's going to land: it falls off to nothing over this much out of its reach (m). */
const SHORT = 0.12;

/**
 * Where on somebody, as they're drawn, whatever strikes them touches. The
 * simulation decides a hit against a body padded out all round, standing
 * where it stands; the one that's drawn leans, ducks its head and is thrown
 * about by the blow. So which part of them a strike is for is worked out once
 * a blow, from how high it comes in and which way, and what strikes is put on
 * the surface of that, wherever it has got to.
 */
export class Contact {
	/** How sure `next` is (0 to 1): how near its time a blow is, and whether it's going to land. */
	sure = 0;
	private readonly solved = newJoints();
	private joints: Readonly<Joints> = this.solved;
	private readonly out: V = { x: 0, y: 0, z: 0 };
	private readonly way: V = { x: 0, y: 0, z: 0 };
	private readonly at: V = { x: 0, y: 0, z: 0 };
	private readonly p: V = { x: 0, y: 0, z: 0 };
	private readonly q: V = { x: 0, y: 0, z: 0 };
	private action: FighterState["action"] | null = null;
	/** The blow the part of them has been picked for (whichever of a strike's), and whether it had landed by then. */
	private blow = 0;
	private landed = false;
	private bone: Bone | null = null;
	/** How far along it, from its first joint to its second. */
	private along = 0;
	/** It's on what they're holding up in front of them (see SHIELD): where on its face, from the middle of it (world). */
	private onPlate = false;
	private readonly plate: V = { x: 0, y: 0, z: 0 };
	private nearest = 0;
	private readonly spot: V = { x: 0, y: 0, z: 0 };
	/** How thick the two of them are, as they're drawn. */
	private readonly thick: Thick;
	private readonly undone: Q = [0, 0, 0, 1];
	private readonly along3: V = { x: 0, y: 0, z: 0 };

	constructor(flesh: Flesh = "skin") {
		this.thick = THICK[flesh];
	}

	/**
	 * Where the joint of what struck them goes (world) for the last blow that landed, or null where it met no
	 * body: a clash.
	 */
	last(by: Readonly<FighterState>, on: Drawn): V | null {
		const a = by.action;
		const move = MOVES[a.move as MoveId];
		if (!a.strikeAt || a.clashed) return null;
		const hit = on.state.lastHit;
		if (!hit) return null;
		this.solve(on);
		if (move.downed || down(on.state)) {
			// (Down on top of whatever of them it's over.)
			this.way.x = 0;
			this.way.y = -1;
			this.way.z = 0;
			if (this.fresh(a, a.hits, true)) this.pick(by, on, move.id, a.strikeAt, LYING);
			return this.surface(by, on, a.move as MoveId);
		}
		blowWay(hit, this.way);
		if (this.fresh(a, a.hits, true)) {
			// (As high as it came in: `strikeAt` is never below the hips. Somebody in the air, tipped over, is
			// nowhere near as tall as where they'd be standing: what it catches is whatever of them is nearest it.)
			const { x, z } = a.strikeAt;
			const over = tipped(on);
			const at = over ? this.reach(by, move, 0) : { x, y: on.state.pos.y + hit.height, z };
			if (hit.blocked && !over && heldUp(on.state)) this.pickPlate(on, at);
			else this.pick(by, on, move.id, at, hit.blocked && !over ? GUARD : among(on, hit.height / on.scale));
		}
		return this.surface(by, on, a.move as MoveId);
	}

	/**
	 * The same for the next blow of theirs, on its way (see `sure`): so what strikes is there as it lands, not
	 * on its way to a spot in the air they aren't in.
	 */
	next(by: Readonly<FighterState>, on: Drawn, frame: number): V | null {
		this.sure = 0;
		const a = by.action;
		const move = MOVES[a.move as MoveId];
		const nth = a.hits + 1;
		if (nth > (move.hits ?? 1) || a.charging || a.clashed || move.air || move.downed) return null;
		const every = move.hitEvery ?? 0;
		// (It's found to have landed a tick after its frame has come round, and isn't there before.)
		const left = move.startup + a.hits * every + 1 - frame;
		const lead = a.hits > 0 ? Math.min(AIM, every) : AIM;
		if (left >= lead || frame > move.startup + move.active) return null;
		const f = on.state;
		if (down(f) || isInvulnerable(f)) return null;
		// Where the two of them will be by then, the way they're going.
		const ahead = Math.max(0, left) * DT;
		const at = this.reach(by, move, ahead);
		const { point, dist } = bodyContact(f, { x: at.x - f.vel.x * ahead, y: at.y, z: at.z - f.vel.z * ahead });
		const over = dist - move.hitbox.radius * bodyScale(by.def) - f.def.radius;
		const near = smooth(1 - over / SHORT);
		if (near <= 0) return null;
		this.solve(on);
		const way = wayOf(move.id, nth);
		const c = Math.cos(by.facing);
		const s = Math.sin(by.facing);
		this.way.x = s * way.fwd + c * way.left;
		this.way.y = way.up;
		this.way.z = c * way.fwd - s * way.left;
		if (this.fresh(a, nth, false)) {
			const guarding = (f.action.kind === "guard" || f.action.kind === "blockstun") && isInFront(f, by);
			// (The height it's taken to have hit them at: halfway from its middle to theirs. See `resolveHits`.)
			const height = ((at.y + point.y) / 2 - f.pos.y) / on.scale;
			if (guarding && heldUp(f)) this.pickPlate(on, at);
			else this.pick(by, on, move.id, at, guarding ? GUARD : among(on, height));
		}
		this.sure = near * Math.min(1, 1 - left / lead) ** HARD;
		return this.surface(by, on, move.id);
	}

	/**
	 * Is whoever's striking, posed like this, inside them anywhere from the head to the hips? How far straight back from
	 * them the worst of it is clear, or null with the two of them clear of each other.
	 * @param joints the striker's, in their own frame, and `at` where they're drawn
	 */
	inside(
		by: Readonly<FighterState>,
		at: Readonly<Place>,
		joints: Readonly<Joints>,
		on: Drawn,
		out: Inside,
	): Inside | null {
		if (on.limp) return null;
		this.solve(on);
		const me = { ...at, scale: bodyScale(by.def) };
		let bx = at.x - on.x;
		let bz = at.z - on.z;
		const apart = Math.hypot(bx, bz);
		bx = apart > 0.1 ? bx / apart : -Math.sin(at.yaw);
		bz = apart > 0.1 ? bz / apart : -Math.cos(at.yaw);
		out.far = 0;
		for (const mine of MIDDLE) {
			const p = this.middle(me, joints, mine, this.p);
			const own = this.about(mine, by.def.look.bulk) * me.scale;
			for (const theirs of MIDDLE) {
				const q = this.middle(on, this.joints, theirs, this.q);
				const clear = own + this.about(theirs, on.state.def.look.bulk) * on.scale - PRESSED;
				const x = p.x - q.x;
				const y = p.y - q.y;
				const z = p.z - q.z;
				const back = x * bx + z * bz;
				const room = clear * clear - (x * x + y * y + z * z - back * back);
				if (room <= 0) continue;
				// (Past the middle of them, all the way back out of the side they came in from.)
				const far = Math.sqrt(room) - back;
				if (far <= out.far) continue;
				out.far = far;
				const from = joints[mine.from] as V;
				const to = joints[mine.to] as V;
				out.part.x = (from.x + to.x) / 2;
				out.part.y = (from.y + to.y) / 2;
				out.part.z = (from.z + to.z) / 2;
			}
		}
		return out.far > 0 ? out : null;
	}

	/** The middle of a ball of somebody's body (world). */
	private middle(on: Place & { scale: number }, joints: Readonly<Joints>, b: Bone, out: V): V {
		const from = joints[b.from] as V;
		const to = joints[b.to] as V;
		this.at.x = (from.x + to.x) / 2;
		this.at.y = (from.y + to.y) / 2;
		this.at.z = (from.z + to.z) / 2;
		return this.world(on, this.at, out);
	}

	/** About how thick somebody is there, whichever way it's looked at (m, a body of ordinary size). */
	private about(b: Bone, bulk: number): number {
		if (b.round !== "head") return this.thick[b.round] * bulk;
		const [across, up, deep] = this.thick.head;
		return (across + up + deep) / 3;
	}

	/** How far it is from the middle of their head to the outside of it on the side a blow (`way`) comes from (m, an ordinary body). */
	private headTo(on: Drawn): number {
		const [across, up, deep] = this.thick.head;
		if (across === up && up === deep) return up;
		const { way, undone, along3 } = this;
		const c = Math.cos(on.yaw);
		const s = Math.sin(on.yaw);
		const q = this.joints.qHead;
		undone[0] = -q[0];
		undone[1] = -q[1];
		undone[2] = -q[2];
		undone[3] = q[3];
		rotateBy(undone, way.x * c - way.z * s, way.y, way.x * s + way.z * c, along3);
		return 1 / (Math.hypot(along3.x / across, along3.y / up, along3.z / deep) || 1 / up);
	}

	/** How far the middle of what strikes is from the middle of the part of them it's on, touching. */
	private between(by: Readonly<FighterState>, on: Drawn, id: MoveId, b: Bone): number {
		const { gear, bulk } = on.state.def.look;
		const worn = b.round === "forearm" ? gear?.stands?.fore : b.round === "shin" ? gear?.stands?.shin : undefined;
		const theirs =
			b.round === "head"
				? this.headTo(on)
				: worn
					? worn[0] + (worn[1] - worn[0]) * this.along
					: this.thick[b.round] * bulk;
		return theirs * on.scale + this.roundOf(by, id) - GIVE;
	}

	/** How much of what strikes there is round its own joint. */
	private roundOf(by: Readonly<FighterState>, id: MoveId): number {
		const part = partOf(strikingLimb(id));
		// (Butted with the brow.)
		const own = part === "head" ? this.thick.head[2] : this.thick[part] * by.def.look.bulk;
		return (SOLES.has(id) ? SOLE_AT : own) * bodyScale(by.def);
	}

	private solve(on: Drawn): void {
		this.joints = on.limp ?? this.solved;
		if (on.limp) return;
		this.solved.settled = false;
		solveSkeleton(on.pose, on.state.def.look.bulk, this.solved);
	}

	/** Is this a blow nothing has been picked for yet? */
	private fresh(a: FighterState["action"], blow: number, landed: boolean): boolean {
		// (What it was on its way to is what it has landed on, if it's still what the simulation says.)
		if (a === this.action && blow === this.blow && landed === this.landed) return false;
		this.action = a;
		this.blow = blow;
		this.landed = landed;
		return true;
	}

	/** The middle of a strike's hitbox as it comes out, `ahead` seconds from now. */
	private reach(by: Readonly<FighterState>, move: MoveDef, ahead: number): V {
		const [x, y, z] = move.hitbox.at;
		const k = bodyScale(by.def);
		const c = Math.cos(by.facing);
		const s = Math.sin(by.facing);
		const at = this.at;
		at.x = by.pos.x + by.vel.x * ahead + (x * c + z * s) * k;
		at.y = by.pos.y + y * k;
		at.z = by.pos.z + by.vel.z * ahead + (-x * s + z * c) * k;
		return at;
	}

	/**
	 * Of these parts of them, the one nearest a spot, as they're drawn at this moment. (Somebody tipped over in the
	 * air has some of them on every side of it: the one whose outside is nearest, on the side the blow comes from.)
	 */
	private pick(by: Readonly<FighterState>, on: Drawn, id: MoveId, at: Readonly<V>, of: readonly Bone[]): void {
		this.onPlate = false;
		let near = Number.POSITIVE_INFINITY;
		const over = tipped(on);
		for (const b of of) {
			const d = this.miss(on, b, at, over ? this.between(by, on, id, b) : 0) - (over ? 0 : this.about(b, 1));
			if (d >= near) continue;
			near = d;
			this.bone = b;
			this.along = this.nearest;
		}
		// (Of the two legs of somebody standing there, a foot gets to the one in front first, wherever its spot is.)
		const leg = over ? -1 : LEGS.indexOf(this.bone as Bone);
		if (leg < 0) return;
		const other = LEGS[(leg + 2) % LEGS.length] as Bone;
		const off = (b: Bone) => {
			this.miss(on, b, at, 0);
			return Math.hypot(this.spot.x - by.pos.x, this.spot.z - by.pos.z);
		};
		if (off(this.bone as Bone) <= off(other)) return;
		this.bone = other;
		this.along = this.nearest;
	}

	/** On the cover they're holding up: the place on the face of it that's nearest a spot, well inside its rim. */
	private pickPlate(on: Drawn, at: Readonly<V>): void {
		this.onPlate = true;
		const n = this.middleOfPlate(on, this.p);
		const x = at.x - this.p.x;
		const y = at.y - this.p.y;
		const z = at.z - this.p.z;
		const off = x * n.x + y * n.y + z * n.z;
		const { plate } = this;
		plate.x = x - n.x * off;
		plate.y = y - n.y * off;
		plate.z = z - n.z * off;
		const k = Math.min(1, (PROP_SPECS.cover.half.x * WELL_IN) / (Math.hypot(plate.x, plate.y, plate.z) || 1));
		plate.x *= k;
		plate.y *= k;
		plate.z *= k;
	}

	/** Where the middle of it is, as it's drawn, in `out`; and which way it faces. */
	private middleOfPlate(on: Drawn, out: V): V {
		const { heldAt, pos } = on.state;
		out.x = (heldAt[0] as number) + on.x - pos.x;
		out.y = (heldAt[1] as number) + (on.held ?? 0);
		out.z = (heldAt[2] as number) + on.z - pos.z;
		return faceOf(heldAt);
	}

	/**
	 * How far a spot, taken `k` along the way the blow goes, is from the middle of a part of them. (And what of it is
	 * nearest: `spot`, and how far along it: `nearest`.)
	 */
	private miss(on: Drawn, b: Bone, at: Readonly<V>, k: number): number {
		const from = this.world(on, this.joints[b.from] as V, this.p);
		const to = this.world(on, this.joints[b.to] as V, this.q);
		const ax = at.x + this.way.x * k;
		const ay = at.y + this.way.y * k;
		const az = at.z + this.way.z * k;
		const x = to.x - from.x;
		const y = to.y - from.y;
		const z = to.z - from.z;
		const l = x * x + y * y + z * z;
		const along = l > 0 ? ((ax - from.x) * x + (ay - from.y) * y + (az - from.z) * z) / l : 0;
		this.nearest = Math.max(0, Math.min(1, along));
		this.spot.x = from.x + x * this.nearest;
		this.spot.y = from.y + y * this.nearest;
		this.spot.z = from.z + z * this.nearest;
		return Math.hypot(ax - this.spot.x, ay - this.spot.y, az - this.spot.z);
	}

	/** On the outside of that part, on the side the blow comes from: where the joint of what strikes goes. */
	private surface(by: Readonly<FighterState>, on: Drawn, id: MoveId): V | null {
		if (this.onPlate) {
			const n = this.middleOfPlate(on, this.p);
			const k = PROP_SPECS.cover.half.y + this.roundOf(by, id) - GIVE;
			this.out.x = this.p.x + this.plate.x + n.x * k;
			this.out.y = this.p.y + this.plate.y + n.y * k;
			this.out.z = this.p.z + this.plate.z + n.z * k;
			return this.out;
		}
		const b = this.bone;
		if (!b) return null;
		const { p, q, way, out, along } = this;
		const flat = Math.hypot(way.x, way.z);
		if (b === HEAD && flat > 0 && way.y > flat * STEEPEST) {
			const l = Math.hypot(1, STEEPEST);
			way.x /= flat * l;
			way.z /= flat * l;
			way.y = STEEPEST / l;
		}
		this.world(on, this.joints[b.from] as V, p);
		this.world(on, this.joints[b.to] as V, q);
		const k = this.onShield(by, on, id, b) ?? this.between(by, on, id, b);
		out.x = p.x + (q.x - p.x) * along - way.x * k;
		out.y = p.y + (q.y - p.y) * along - way.y * k;
		out.z = p.z + (q.z - p.z) * along - way.z * k;
		return out;
	}

	/**
	 * The same as `between`, on the shield they've on that arm (see `Gear.shield`), or null where there's none, or its back
	 * or its edge is to the blow.
	 */
	private onShield(by: Readonly<FighterState>, on: Drawn, id: MoveId, b: Bone): number | null {
		const { gear, bulk } = on.state.def.look;
		const which = FOREARMS.indexOf(b);
		if (!gear?.shield || which < 0) return null;
		const { turn, out } = gear.shield;
		if (this.bones?.bind.b !== bulk) this.bones = new BodyBones(bulk);
		const { bones, way } = this;
		bones.pose(this.joints);
		// Which way it faces: as it was made, and then as that arm's turned.
		const { x, z } = bones.bind.fore;
		const a = (turn * Math.PI) / 180;
		const made = (k: 0 | 1 | 2) => x[k] * Math.sin(a) + z[k] * Math.cos(a);
		const [mx, my, mz] = [which === 0 ? made(0) : -made(0), made(1), made(2)];
		const at = boneAt(which === 0 ? "foreMidL" : "foreMidR") * 16;
		const now = (k: 0 | 1 | 2) =>
			(bones.matrices[at + k] as number) * mx +
			(bones.matrices[at + 4 + k] as number) * my +
			(bones.matrices[at + 8 + k] as number) * mz;
		const [nx, ny, nz] = [now(0), now(1), now(2)];
		const c = Math.cos(on.yaw);
		const s = Math.sin(on.yaw);
		const square = -(way.x * (nx * c + nz * s) + way.y * ny + way.z * (nz * c - nx * s));
		return square < SQUARE ? null : (out * on.scale + this.roundOf(by, id) - GIVE) / square;
	}
	private bones: BodyBones | null = null;

	private world(on: Place & { scale: number }, j: Readonly<V>, out: V): V {
		const c = Math.cos(on.yaw);
		const s = Math.sin(on.yaw);
		out.x = on.x + (j.x * c + j.z * s) * on.scale;
		out.y = on.y + j.y * on.scale;
		out.z = on.z + (-j.x * s + j.z * c) * on.scale;
		return out;
	}
}

/** Have they a cover on their arm, up in front of them (see SHIELD)? */
const heldUp = (f: Readonly<FighterState>) => f.holding >= 0 && onTheArm(f.holdingKind) && f.shield > 0.5;

const smooth = (t: number) => {
	const c = Math.max(0, Math.min(1, t));
	return c * c * (3 - 2 * c);
};
const down = (f: Readonly<FighterState>) => f.action.kind === "knockdown" || f.action.kind === "ko";

const tipped = (on: Drawn) => Math.abs(on.pose.bodyPitch) >= STANDING;

/** Which parts of them a blow at this height (standard body, m above the feet) can be on. */
function among(on: Drawn, height: number): readonly Bone[] {
	if (tipped(on)) return LYING;
	const zone = zoneOf(height);
	return zone === "head" ? [HEAD] : zone === "leg" ? LEGS : TRUNK;
}
