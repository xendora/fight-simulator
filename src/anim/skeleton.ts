import { askHand, COMES_ROUND, type Hand, keepHand, newHand, reachOn } from "./hands";
import { solveTwoBone, type V } from "./ik";
import { type FootPose, type FootRoom, turnLimbs } from "./limbs";
import type { P3, Pose } from "./pose";

/**
 * Where every joint of a posed hero is, in the rig's own space (feet on the
 * floor at y = 0, facing +z, standard 1.8 m body). This is the one place the
 * body's shape is worked out: the drawn rig and the clearance checks both
 * use it, so what is checked is exactly what is drawn.
 */

/** Body measurements for the standard 1.8 m figure (the rig is scaled for each hero). */
export const BODY = {
	chest: 0.28,
	shoulderUp: 0.14,
	shoulderOut: 0.19,
	neck: 0.2,
	head: 0.36,
	headRadius: 0.12,
	hipOut: 0.1,
	hipDown: 0.06,
	upperArm: 0.29,
	forearm: 0.29,
	thigh: 0.42,
	shin: 0.41,
};

/** A rotation as a unit quaternion [x, y, z, w]. */
export type Q = [number, number, number, number];

export interface Joints {
	/**
	 * These joints hold a pose already solved (so the next solve keeps each
	 * elbow and knee from moving further than it can in the time). Set it
	 * false to solve a pose afresh: a new fight, a pose that has nothing to
	 * do with the last.
	 */
	settled: boolean;
	/** Seconds since the pose these joints hold was solved (a sixtieth, unless whoever draws says otherwise). */
	step: number;
	/** Where each elbow and knee was from its shoulder or hip, in the body's own frame (left arm, right arm, left leg, right leg). */
	bends: [V, V, V, V];
	/**
	 * The way each of them pointed, and how the bone after it was turned, in the frame of the chest or hips it hangs
	 * from; and how each foot was turned on its shin (see limbs.ts).
	 */
	points: [V, V, V, V];
	lowers: [Q, Q, Q, Q];
	feet: [Q, Q];
	/** Whether each hand opens (left, right). The comic look's don't, nor one with something in it: they're fists whatever a pose says. */
	opens: [boolean, boolean];
	/** What shape each hand is in, and how it's turned (left, right: see hands.ts). */
	hands: [Hand, Hand];
	pelvis: V;
	abs: V;
	chest: V;
	neck: V;
	head: V;
	shoulderL: V;
	shoulderR: V;
	elbowL: V;
	elbowR: V;
	/** The end of each forearm's line, as far from the elbow as the middle of a closed fist on it: what goes by where an arm lies asks these. */
	foreL: V;
	foreR: V;
	/** And where each hand is: the same for a fist; for an open one, where a fist would be that rests on what the palm does. */
	fistL: V;
	fistR: V;
	hipL: V;
	hipR: V;
	kneeL: V;
	kneeR: V;
	ankleL: V;
	ankleR: V;
	/** Orientations: the whole body, pelvis, spine, chest, head. */
	qBody: Q;
	qPelvis: Q;
	qSpine: Q;
	qChest: Q;
	qHead: Q;
	/**
	 * And each piece of the arms and legs, turned with the bend of the limb it's in: their own y along them, a foot's and a
	 * hand's as made. (`qFist` is the end of the forearm, rolled over as its hand has it; an open hand's own is `hands`'.)
	 */
	qArmL: Q;
	qArmR: Q;
	qForeL: Q;
	qForeR: Q;
	qFistL: Q;
	qFistR: Q;
	qThighL: Q;
	qThighR: Q;
	qShinL: Q;
	qShinR: Q;
	qFootL: Q;
	qFootR: Q;
}

export type Limb = "handL" | "handR" | "footL" | "footR";

const v = (): V => ({ x: 0, y: 0, z: 0 });
const q = (): Q => [0, 0, 0, 1];

export function newJoints(): Joints {
	return {
		settled: false,
		step: 1 / 60,
		bends: [v(), v(), v(), v()],
		points: [v(), v(), v(), v()],
		lowers: [q(), q(), q(), q()],
		feet: [q(), q()],
		opens: [true, true],
		hands: [newHand(), newHand()],
		pelvis: v(),
		abs: v(),
		chest: v(),
		neck: v(),
		head: v(),
		shoulderL: v(),
		shoulderR: v(),
		elbowL: v(),
		elbowR: v(),
		foreL: v(),
		foreR: v(),
		fistL: v(),
		fistR: v(),
		hipL: v(),
		hipR: v(),
		kneeL: v(),
		kneeR: v(),
		ankleL: v(),
		ankleR: v(),
		qBody: q(),
		qPelvis: q(),
		qSpine: q(),
		qChest: q(),
		qHead: q(),
		qArmL: q(),
		qArmR: q(),
		qForeL: q(),
		qForeR: q(),
		qFistL: q(),
		qFistR: q(),
		qThighL: q(),
		qThighR: q(),
		qShinL: q(),
		qShinR: q(),
		qFootL: q(),
		qFootR: q(),
	};
}

const D = Math.PI / 180;

function axis(out: Q, x: number, y: number, z: number, angle: number): Q {
	const s = Math.sin(angle / 2);
	out[0] = x * s;
	out[1] = y * s;
	out[2] = z * s;
	out[3] = Math.cos(angle / 2);
	return out;
}

/** out = a × b (b applied first, then a). */
function mul(out: Q, a: Readonly<Q>, b: Readonly<Q>): Q {
	const [ax, ay, az, aw] = a;
	const [bx, by, bz, bw] = b;
	out[0] = aw * bx + ax * bw + ay * bz - az * by;
	out[1] = aw * by - ax * bz + ay * bw + az * bx;
	out[2] = aw * bz + ax * by - ay * bx + az * bw;
	out[3] = aw * bw - ax * bx - ay * by - az * bz;
	return out;
}

/** Rotate (x, y, z) by q and add to `base`, into out. */
function rotate(out: V, r: Readonly<Q>, x: number, y: number, z: number, base?: Readonly<V>): V {
	const [qx, qy, qz, qw] = r;
	const ix = qw * x + qy * z - qz * y;
	const iy = qw * y + qz * x - qx * z;
	const iz = qw * z + qx * y - qy * x;
	const iw = -qx * x - qy * y - qz * z;
	out.x = ix * qw + iw * -qx + iy * -qz - iz * -qy + (base?.x ?? 0);
	out.y = iy * qw + iw * -qy + iz * -qx - ix * -qz + (base?.y ?? 0);
	out.z = iz * qw + iw * -qz + ix * -qy - iy * -qx + (base?.z ?? 0);
	return out;
}

/**
 * The fastest an elbow and a knee move against the body (m/s): as fast as
 * the hardest strike swings them, and no faster. A hand or foot target can
 * be perfectly smooth and still throw the joint between them right across
 * (the bend flipping sides, a folded arm passing the shoulder): this is
 * what stops that being a jump.
 */
const ELBOW_SPEED = 13;
const KNEE_SPEED = 15;
const conj: Q = [0, 0, 0, 1];
const was = v();

/** The body's turn undone: for taking a direction into the body's own frame. */
function undo(r: Readonly<Q>): Q {
	conj[0] = -r[0];
	conj[1] = -r[1];
	conj[2] = -r[2];
	conj[3] = r[3];
	return conj;
}

/**
 * After a limb is solved: if its middle joint has gone further from where
 * it was (against the body as it's turned now, so a spin isn't counted)
 * than it can in the time, bring it back to as far as it can have gone,
 * keeping both bones their length. The hand or foot stays where it was put
 * if there's any way it can: with it and the shoulder (or hip) where they
 * are, the elbow (or knee) can be anywhere on a circle round the line
 * between them, so it goes as far round that as there's time for, and the
 * rest over the next frames. Only when it can't get onto the circle at all
 * does the hand or foot trail. Either way, remember where the joint is for
 * next time.
 */
function steadyLimb(
	out: Joints,
	which: number,
	root: Readonly<V>,
	mid: V,
	end: V,
	upper: number,
	lower: number,
	speed: number,
): void {
	const kept = out.bends[which] as V;
	if (out.settled) {
		rotate(was, out.qBody, kept.x, kept.y, kept.z);
		const most = speed * out.step;
		if (Math.hypot(mid.x - root.x - was.x, mid.y - root.y - was.y, mid.z - root.z - was.z) > most) {
			round(root, mid, end, upper, lower, most);
		}
	}
	rotate(kept, undo(out.qBody), mid.x - root.x, mid.y - root.y, mid.z - root.z);
}

const along = v();
const nearest = v();
const wanted = v();

/** Bring a limb's middle joint back to within `most` of where it `was` (see `steadyLimb`). */
function round(root: Readonly<V>, mid: V, end: V, upper: number, lower: number, most: number): void {
	const reach = Math.hypot(end.x - root.x, end.y - root.y, end.z - root.z) || 1e-6;
	along.x = (end.x - root.x) / reach;
	along.y = (end.y - root.y) / reach;
	along.z = (end.z - root.z) / reach;
	// The circle it can be on: how far along the line its middle is, and how wide.
	const middle = Math.max(-upper, Math.min(upper, (upper * upper - lower * lower + reach * reach) / (2 * reach)));
	const wide = Math.sqrt(Math.max(0, upper * upper - middle * middle));
	// The way out from the line to where it's wanted, and to where it was: how far out that is, and how far along.
	outFrom(wanted, mid.x - root.x, mid.y - root.y, mid.z - root.z);
	const off = outFrom(nearest, was.x, was.y, was.z);
	if (off < 1e-4) Object.assign(nearest, wanted);
	const past = was.x * along.x + was.y * along.y + was.z * along.z;
	const between = Math.hypot(middle - past, wide - off);
	if (between < most) {
		// On round it from the nearest place on it, the way it's wanted.
		const flat = (middle - past) ** 2 + wide * wide + off * off - most * most;
		const turn = Math.acos(Math.max(-1, Math.min(1, flat / Math.max(1e-9, 2 * wide * off))));
		const side =
			along.x * (nearest.y * wanted.z - nearest.z * wanted.y) +
			along.y * (nearest.z * wanted.x - nearest.x * wanted.z) +
			along.z * (nearest.x * wanted.y - nearest.y * wanted.x);
		const c = wide * Math.cos(turn);
		const s = wide * Math.sin(turn) * (side < 0 ? -1 : 1);
		mid.x = root.x + along.x * middle + nearest.x * c + (along.y * nearest.z - along.z * nearest.y) * s;
		mid.y = root.y + along.y * middle + nearest.y * c + (along.z * nearest.x - along.x * nearest.z) * s;
		mid.z = root.z + along.z * middle + nearest.z * c + (along.x * nearest.y - along.y * nearest.x) * s;
		return;
	}
	// No time even to get onto it: straight for it, and the hand or foot as near where it's going as that leaves it.
	const k = most / between;
	let x = was.x + (along.x * middle + nearest.x * wide - was.x) * k;
	let y = was.y + (along.y * middle + nearest.y * wide - was.y) * k;
	let z = was.z + (along.z * middle + nearest.z * wide - was.z) * k;
	let l = Math.hypot(x, y, z) || 1;
	mid.x = root.x + (x * upper) / l;
	mid.y = root.y + (y * upper) / l;
	mid.z = root.z + (z * upper) / l;
	x = end.x - mid.x;
	y = end.y - mid.y;
	z = end.z - mid.z;
	l = Math.hypot(x, y, z) || 1;
	end.x = mid.x + (x * lower) / l;
	end.y = mid.y + (y * lower) / l;
	end.z = mid.z + (z * lower) / l;
}

/** The way straight out from the line `along` to a point (both from the line's start), into `out`; how far out it is. */
function outFrom(out: V, x: number, y: number, z: number): number {
	const far = x * along.x + y * along.y + z * along.z;
	out.x = x - along.x * far;
	out.y = y - along.y * far;
	out.z = z - along.z * far;
	const off = Math.hypot(out.x, out.y, out.z);
	const l = off || 1;
	out.x /= l;
	out.y /= l;
	out.z /= l;
	return off;
}

const tmpA: Q = [0, 0, 0, 1];
const tmpB: Q = [0, 0, 0, 1];
/** What the pose being solved says of its feet. */
const feet: [FootPose, FootPose] = [
	{ toes: 0, down: false, knee: [0, 0, 1] },
	{ toes: 0, down: false, knee: [0, 0, 1] },
];
const pole = v();
const steady = v();
const target = v();
const further = v();
const fingers = v();

/** Body-frame point → rig space, after whole-body pitch, spin and lift (`out.qBody` first). */
function placeBody(p: Readonly<Pose>, out: Joints, pt: Readonly<P3>, o: V): V {
	const pivotY = p.hip[1];
	const pivotZ = p.hip[2];
	rotate(o, out.qBody, pt[0], pt[1] - pivotY, pt[2] - pivotZ);
	o.y += pivotY + p.lift;
	o.z += pivotZ;
	return o;
}

/** A pose's hips, spine, chest, neck and head, which the arms and legs hang from (all that's wanted, sometimes: see gaze.ts). */
export function solveTrunk(p: Readonly<Pose>, out: Joints): Joints {
	// Whole body: spin about the vertical, then pitch (three.js Euler order "YXZ").
	mul(out.qBody, axis(tmpA, 0, 1, 0, p.spin * D), axis(tmpB, 1, 0, 0, p.bodyPitch * D));
	mul(out.qPelvis, out.qBody, axis(tmpA, 0, 1, 0, p.pelvisYaw * D));
	// Spine: lean then side bend (Euler order "XYZ" with no y).
	mul(tmpB, axis(tmpA, 1, 0, 0, p.lean * D), axis(tmpB, 0, 0, 1, -p.side * D));
	mul(out.qSpine, out.qPelvis, tmpB);
	mul(out.qChest, out.qSpine, axis(tmpA, 0, 1, 0, p.twist * D));
	mul(tmpB, axis(tmpA, 0, 1, 0, p.headYaw * D), axis(tmpB, 1, 0, 0, p.headPitch * D));
	mul(out.qHead, out.qChest, tmpB);

	placeBody(p, out, p.hip, out.pelvis);
	rotate(out.abs, out.qSpine, 0, 0.12, 0, out.pelvis);
	rotate(out.chest, out.qSpine, 0, BODY.chest, 0, out.pelvis);
	rotate(out.neck, out.qChest, 0, BODY.neck + 0.03, 0, out.chest);
	rotate(out.head, out.qChest, 0, BODY.head, 0, out.chest);
	return out;
}

/**
 * Pose → joints. `fixLimb` may move a hand or foot target (in rig space)
 * before the arm or leg is solved: that's how hands and feet are kept out of
 * walls and the floor without bending the rest of the body. An open hand is
 * longer than that knows: `fixHand` says how much further it has to go.
 *
 * @param bulk how broad the hero is (widths scale with it)
 * @param room whether a foot has room, turned some way (left out: on flat ground)
 */
export function solveSkeleton(
	p: Readonly<Pose>,
	bulk: number,
	out: Joints,
	fixLimb?: (limb: Limb, at: V) => void,
	room?: FootRoom,
	fixHand?: FixHand,
): Joints {
	solveTrunk(p, out);
	/** Body-frame point → rig space (after whole-body pitch, spin and lift). */
	const place = (pt: Readonly<P3>, o: V): V => placeBody(p, out, pt, o);

	for (const side of [1, -1] as const) {
		const L = side === 1;
		const shoulder = L ? out.shoulderL : out.shoulderR;
		rotate(shoulder, out.qChest, side * BODY.shoulderOut * bulk, BODY.shoulderUp, 0, out.chest);
		place(L ? p.handL : p.handR, target);
		// (Unfolded first: keeping hands out of walls has the last word.)
		unfold(shoulder, target, out.qBody);
		fixLimb?.(L ? "handL" : "handR", target);
		const e = L ? p.elbowL : p.elbowR;
		rotate(pole, out.qBody, e[0], e[1], e[2]);
		// Elbows otherwise go out to the side (never along an arm hanging down and back).
		rotate(steady, out.qBody, side, 0, -0.2);
		const elbow = L ? out.elbowL : out.elbowR;
		const fore = L ? out.foreL : out.foreR;
		const fist = L ? out.fistL : out.fistR;
		const hand = out.hands[L ? 0 : 1];
		const open = out.opens[L ? 0 : 1] ? (L ? p.openL : p.openR) : 0;
		askHand(hand, open, L ? p.palmL : p.palmR, L ? p.postL : p.postR, out.qBody, side);
		solveTwoBone(shoulder, target, BODY.upperArm, BODY.forearm, pole, elbow, fore, steady);
		// (An open hand's arm goes on as far as puts the palm there, which goes by how the forearm comes to it; and then as far
		// back again as its fingers want room.)
		if (hand.open > 0) {
			if (!out.settled) hand.was = false;
			const turns = COMES_ROUND * out.step;
			for (let i = 0; ; i++) {
				reachOn(hand, shoulder, ARM, elbow, fore, target, bulk, out.qBody, turns, further);
				solveTwoBone(shoulder, further, BODY.upperArm, BODY.forearm, pole, elbow, fore, steady);
				if (i < 1) continue;
				if (i > ROOM_FOR_HANDS || !fixHand?.(hand, L, elbow, fore, fingers)) break;
				target.x += fingers.x;
				target.y += fingers.y;
				target.z += fingers.z;
			}
		}
		steadyLimb(out, L ? 0 : 1, shoulder, elbow, fore, BODY.upperArm, BODY.forearm, ELBOW_SPEED);
		keepHand(hand, out.qBody);
		if (hand.sure > 0) {
			fist.x = fore.x - (further.x - target.x);
			fist.y = fore.y - (further.y - target.y);
			fist.z = fore.z - (further.z - target.z);
		} else {
			fist.x = fore.x;
			fist.y = fore.y;
			fist.z = fore.z;
		}

		const hip = L ? out.hipL : out.hipR;
		rotate(hip, out.qPelvis, side * BODY.hipOut * bulk, -BODY.hipDown, 0, out.pelvis);
		place(L ? p.footL : p.footR, target);
		fixLimb?.(L ? "footL" : "footR", target);
		const k = L ? p.kneeL : p.kneeR;
		rotate(pole, out.qBody, k[0], k[1], k[2]);
		// Knees otherwise go forward and a little out.
		rotate(steady, out.qBody, side * 0.25, 0, 1);
		const knee = L ? out.kneeL : out.kneeR;
		const ankle = L ? out.ankleL : out.ankleR;
		solveTwoBone(hip, target, BODY.thigh, BODY.shin, pole, knee, ankle, steady);
		steadyLimb(out, L ? 2 : 3, hip, knee, ankle, BODY.thigh, BODY.shin, KNEE_SPEED);
	}
	feet[0].toes = p.toesL;
	feet[0].down = p.downL > 0.5;
	feet[0].knee = p.kneeL;
	feet[1].toes = p.toesR;
	feet[1].down = p.downR > 0.5;
	feet[1].knee = p.kneeR;
	turnLimbs(out, feet[0], feet[1], room);
	out.settled = true;
	return out;
}

/** How far an open hand has to go for all of it to be clear (rig space, `out`), on a forearm from `elbow` to `end`; or false: it is. */
export type FixHand = (hand: Hand, left: boolean, elbow: Readonly<V>, end: Readonly<V>, out: V) => boolean;
/** And how often it's asked: out of one thing it may be in another, and an arm at the end of its reach comes round. */
const ROOM_FOR_HANDS = 3;

/** An arm as far out as it goes. */
const ARM = BODY.upperArm + BODY.forearm;
/**
 * An arm folded flat (the hand almost at the shoulder) has no steady
 * direction: a couple of centimetres of hand movement would swing the elbow
 * right round. Keep the hand at least this far out, easing it forward and down.
 */
const MIN_ARM = 0.2;
const unfoldDir = v();
function unfold(shoulder: V, target: V, qBody: Readonly<Q>): void {
	const dx = target.x - shoulder.x;
	const dy = target.y - shoulder.y;
	const dz = target.z - shoulder.z;
	const d = Math.hypot(dx, dy, dz);
	if (d >= MIN_ARM) return;
	rotate(unfoldDir, qBody, 0, -0.5, 1);
	const push = (MIN_ARM - d) * 2;
	let x = dx + unfoldDir.x * push;
	let y = dy + unfoldDir.y * push;
	let z = dz + unfoldDir.z * push;
	const l = Math.hypot(x, y, z) || 1;
	x *= MIN_ARM / l;
	y *= MIN_ARM / l;
	z *= MIN_ARM / l;
	target.x = shoulder.x + x;
	target.y = shoulder.y + y;
	target.z = shoulder.z + z;
}

/** Rotate a rig-space offset by one of the joint orientations (for callers placing things on the body). */
export function rotateBy(r: Readonly<Q>, x: number, y: number, z: number, out: V, base?: Readonly<V>): V {
	return rotate(out, r, x, y, z, base);
}
