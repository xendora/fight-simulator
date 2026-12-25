import { type Hand, turnedUp } from "./hands";
import type { V } from "./ik";
import type { Joints, Q } from "./skeleton";

/**
 * How each piece of an arm and a leg is turned about itself, once it's been worked out where its joints are.
 *
 * An elbow and a knee are hinges: the bones either side of one go by the plane it bends in, so its point (and the
 * pad on it) is always on the outside of the bend. A limb that's nearly straight hasn't got a plane: it keeps the one
 * it had. (Turned to go with the chest's own sideways instead, an arm raised out to the side went right over about
 * itself between one frame and the next, more than once a second.)
 *
 * A foot hangs from its shin. On the ground it's flat, pointing the way its knee does; as its heel comes up it goes
 * over onto its toes, no further than keeps them out of the ground, and off the ground it's held to the shin.
 */

const v = (): V => ({ x: 0, y: 0, z: 0 });

/** Under the first of these bends (radians) a limb is as good as straight; from the second on, it's how it's bent that says. */
const BENT = [0.08, 0.3] as const;
/** The fastest a piece of a limb turns about itself (radians a second): brisk, but never over between two frames. */
const TURN = 30;
/** And the fastest a foot turns on its ankle. */
const FOOT_TURN = 34;
/** The way a limb's point goes with it hanging straight: an elbow back and a little out, a knee forward. */
const ELBOW_HANGS = { x: 0.3, y: 0, z: -1 } as const;
const KNEE_HANGS = { x: 0.1, y: 0, z: 1 } as const;
/**
 * How a fist is turned over on the end of its forearm (radians, from palm down with the elbow under it): the palm in,
 * the thumb up, with the arm folded this much or more; palm down once it's as straight as this.
 */
const PALM_IN = 1.35;
const FOLDED = 1.5;
const OUT_STRAIGHT = 0.5;
/** Half way between as far over as a forearm goes the one way (palm down) and the other (palm up). */
const OVER = -1.25;

/** A foot off the ground: how far its toes are pointed past square to the shin (degrees), unless a pose says. */
export const TOES = 24;
/** The same for a kick, by what of the foot lands: the sole square on; the back of the heel, the toes pulled up out of its way; or the instep. */
export const SOLE = -4;
export const HEEL = -14;
export const INSTEP = 56;
/** Pointed as far as they go (degrees), as the foot of someone kneeling on it, or lying on their front, has to be. */
const POINTED = 84;
/**
 * With the shin nearer upright than this (the cosine), a foot on the ground is flat; lying lower, it's along the ground.
 * (One that's been put down is on its sole or its toes however low the knee comes over it.)
 */
const UPRIGHT = 0.3;
const PUT_DOWN = 0.03;
/** With no room for a foot flat, how much of the way up onto its toes is gone back at a time, looking for some. */
const UP_ON_THEM = 1 / 24;
/** A knee pointing more up or down than this (the share of it that's level) says nothing of which way its foot goes. */
const LEVEL = 0.35;
/** The sole's two ends as balls, from the ankle (standard body, m), which are what has to be kept out of things. */
export const FOOT = { down: 0.045, heel: -0.05, toe: 0.14, round: 0.035 } as const;

/** Whether a foot has room, its ankle there and turned like this (rig space): nothing of it in the ground, or in anything. */
export type FootRoom = (ankle: Readonly<V>, turn: Readonly<Q>) => boolean;

/** On open ground, with nothing in the way: the floor at the rig's own feet. */
export const onFloor: FootRoom = (ankle, [x, y, z, w]) => {
	const level = 1 - 2 * (x * x + z * z);
	const rise = 2 * (y * z - w * x);
	const lowest = Math.min(rise * FOOT.toe, rise * FOOT.heel) - level * FOOT.down;
	return ankle.y + lowest - FOOT.round > -1e-4;
};

/** What a pose says of a foot (see `Pose`): how far its toes are pointed (degrees), whether it's been put down, and the way its knee goes (body frame). */
export interface FootPose {
	toes: number;
	down: boolean;
	knee: readonly [number, number, number];
}
const LIMP: FootPose = { toes: 40, down: false, knee: [0, 0, 1] };

const u = v();
const f = v();
const out = v();
const kept = v();
const low = v();
const ahead = v();
const toe = v();
const up = v();
const side = v();
const heading = v();
const UP: Readonly<V> = { x: 0, y: 1, z: 0 };
const flat: Q = [0, 0, 0, 1];
const hung: Q = [0, 0, 0, 1];
const tried: Q = [0, 0, 0, 1];
const was: Q = [0, 0, 0, 1];
const tip: Q = [0, 0, 0, 1];

/**
 * Turn every piece of the arms and legs to go with where its joints are, and the feet with the shins.
 *
 * @param j joints already placed. It keeps which way each limb was last bent from frame to frame (`j.points`,
 * against what it hangs from), as long as it's `settled`.
 * @param room whether a foot turned some way has room there (left out: on flat ground)
 */
export function turnLimbs(
	j: Joints,
	left: Readonly<FootPose> = LIMP,
	right: Readonly<FootPose> = LIMP,
	room: FootRoom = onFloor,
): void {
	turnArm(j, 0, j.shoulderL, j.elbowL, j.foreL, 1, j.qArmL, j.qForeL, j.qFistL);
	turnArm(j, 1, j.shoulderR, j.elbowR, j.foreR, -1, j.qArmR, j.qForeR, j.qFistR);
	turnLeg(j, 2, j.hipL, j.kneeL, j.ankleL, 1, j.qThighL, j.qShinL, j.qFootL, left, room);
	turnLeg(j, 3, j.hipR, j.kneeR, j.ankleR, -1, j.qThighR, j.qShinR, j.qFootR, right, room);
}

function turnArm(
	j: Joints,
	which: number,
	root: Readonly<V>,
	mid: Readonly<V>,
	end: Readonly<V>,
	s: number,
	upper: Q,
	lower: Q,
	fist: Q,
): void {
	const bend = hinge(j, which, root, mid, end, j.qChest, ELBOW_HANGS, s);
	// (Made with their y down the arm and the elbow's point at +z.)
	along(upper, u, out, 1);
	along(lower, f, low, 1);
	mul(j.lowers[which] as Q, undo(j.qChest), lower);
	// The fist rolls over as the arm goes out: palm in by the chin, palm down at the end of a punch.
	let a = -PALM_IN * s * smooth((bend - OUT_STRAIGHT) / (FOLDED - OUT_STRAIGHT));
	const hand = j.hands[which] as Hand;
	if (hand.sure > 0) {
		// With its palm turned a way of its own, the forearm's rolled over so that its wrist only has to bend forward or back:
		// what goes across it, from the thumb to the little finger, goes across the palm.
		cross(side, hand.fingers, hand.palm);
		if (square(side, f)) {
			cross(toe, f, low);
			const over = Math.atan2(-(side.x * low.x + side.y * low.y + side.z * low.z), dot(side, toe));
			a += (OVER * s + short(over - OVER * s) - a) * hand.sure;
		}
		if (j.settled) {
			const most = TURN * j.step;
			a = hand.rolled + Math.max(-most, Math.min(most, a - hand.rolled));
		}
	}
	hand.rolled = a;
	rolled(tried, a);
	mul(fist, lower, tried);
	if (hand.sure > 0) {
		turnedUp(hand, side, toe);
		axes(flat, side, toe);
		between(hand.turn, fist, flat, hand.sure);
	} else for (let i = 0; i < 4; i++) hand.turn[i] = fist[i] as number;
}

/** An angle (radians) as the short way round. */
const short = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

const dot = (a: Readonly<V>, b: Readonly<V>) => a.x * b.x + a.y * b.y + a.z * b.z;

/** `o` may be neither. */
function cross(o: V, a: Readonly<V>, b: Readonly<V>): void {
	o.x = a.y * b.z - a.z * b.y;
	o.y = a.z * b.x - a.x * b.z;
	o.z = a.x * b.y - a.y * b.x;
}

function turnLeg(
	j: Joints,
	which: number,
	root: Readonly<V>,
	mid: Readonly<V>,
	end: Readonly<V>,
	s: number,
	upper: Q,
	lower: Q,
	foot: Q,
	pose: Readonly<FootPose>,
	room: FootRoom,
): void {
	hinge(j, which, root, mid, end, j.qPelvis, KNEE_HANGS, s, -1);
	// (Made with their y down the leg and the knee's point at −z.)
	along(upper, u, out, -1);
	along(lower, f, low, -1);
	mul(j.lowers[which] as Q, undo(j.qPelvis), lower);
	copy(ahead, low);
	turnFoot(j, lower, j.feet[which - 2] as Q, end, foot, pose, room);
}

/**
 * Which way a limb is bent: its bones' directions into `u` and `f`, and the way its joint points, square to each, into
 * `out` and `low`. Returns how far it's bent (radians).
 *
 * @param pad which side of the bone after the joint its point is made at (+z or −z)
 */
function hinge(
	j: Joints,
	which: number,
	root: Readonly<V>,
	mid: Readonly<V>,
	end: Readonly<V>,
	from: Readonly<Q>,
	hangs: Readonly<V>,
	s: number,
	pad: 1 | -1 = 1,
): number {
	unit(u, mid.x - root.x, mid.y - root.y, mid.z - root.z);
	unit(f, end.x - mid.x, end.y - mid.y, end.z - mid.z);
	const c = Math.max(-1, Math.min(1, u.x * f.x + u.y * f.y + u.z * f.z));
	const bend = Math.acos(c);
	// The way it pointed last, taken along with what it hangs from and squared up to where the bone is now.
	const last = j.points[which] as V;
	let had = j.settled;
	if (had) {
		turn(kept, from, last.x, last.y, last.z);
		had = square(kept, u);
	}
	if (!had) {
		turn(kept, from, hangs.x * s, hangs.y, hangs.z);
		if (!square(kept, u)) {
			turn(kept, from, 0, 1, 0);
			square(kept, u);
		}
	}
	// The way it's bent: from the bone before it, away from where the one after it goes.
	copy(out, kept);
	const sharp = smooth((bend - BENT[0]) / (BENT[1] - BENT[0]));
	if (sharp > 0) {
		side.x = -(f.x - c * u.x);
		side.y = -(f.y - c * u.y);
		side.z = -(f.z - c * u.z);
		if (square(side, u)) {
			let a = about(kept, side, u);
			if (had) {
				const most = TURN * j.step;
				a = Math.max(-most, Math.min(most, a * sharp));
			}
			round(out, kept, u, a);
		}
	}
	turn(last, undo(from), out.x, out.y, out.z);
	// The bone after it: the same, carried round the bend.
	carry(low, out, u, f);
	if (!square(low, f)) copy(low, out);
	// (No faster about itself either. With the arm folded and the elbow swinging round, it goes over by a good deal more
	// than the one before it.)
	if (j.settled) {
		mul(was, from, j.lowers[which] as Q);
		turn(side, was, 0, 1, 0);
		turn(toe, was, 0, 0, pad);
		carry(up, toe, side, f);
		if (square(up, f)) {
			const a = about(up, low, f);
			const most = TURN * j.step;
			if (Math.abs(a) > most) round(low, up, f, a < 0 ? -most : most);
		}
	}
	return bend;
}

/** `a`, square to `from`, taken along by the shortest way from `from` to `to` (both a unit long). `o` may not be `a`. */
function carry(o: V, a: Readonly<V>, from: Readonly<V>, to: Readonly<V>): void {
	const nx = from.y * to.z - from.z * to.y;
	const ny = from.z * to.x - from.x * to.z;
	const nz = from.x * to.y - from.y * to.x;
	const ax = ny * a.z - nz * a.y;
	const ay = nz * a.x - nx * a.z;
	const az = nx * a.y - ny * a.x;
	const k = 1 / Math.max(0.02, 1 + from.x * to.x + from.y * to.y + from.z * to.z);
	o.x = a.x + ax + (ny * az - nz * ay) * k;
	o.y = a.y + ay + (nz * ax - nx * az) * k;
	o.z = a.z + az + (nx * ay - ny * ax) * k;
}

/** How far round `n` it is from `a` to `b`, both square to it (radians). */
function about(a: Readonly<V>, b: Readonly<V>, n: Readonly<V>): number {
	const sin = n.x * (a.y * b.z - a.z * b.y) + n.y * (a.z * b.x - a.x * b.z) + n.z * (a.x * b.y - a.y * b.x);
	return Math.atan2(sin, a.x * b.x + a.y * b.y + a.z * b.z);
}

/** `a` turned this far round `n`, which it's square to. `o` may not be `a`. */
function round(o: V, a: Readonly<V>, n: Readonly<V>, by: number): void {
	const c = Math.cos(by);
	const s = Math.sin(by);
	o.x = a.x * c + (n.y * a.z - n.z * a.y) * s;
	o.y = a.y * c + (n.z * a.x - n.x * a.z) * s;
	o.z = a.z * c + (n.x * a.y - n.y * a.x) * s;
	square(o, n);
}

/** A foot: held to its shin (`f` down it, `ahead` its front), but flat on the ground, or as near held as there's room for. */
function turnFoot(
	j: Joints,
	shin: Readonly<Q>,
	kept: Q,
	ankle: Readonly<V>,
	foot: Q,
	pose: Readonly<FootPose>,
	room: FootRoom,
): void {
	mul(was, shin, kept);
	pointed(hung, pose.toes);
	const upright = -f.y > (pose.down ? PUT_DOWN : UPRIGHT);
	if ((pose.down && upright) || !room(ankle, hung)) {
		// What it goes over to: flat, the way its knee goes; or with the shin along the ground, along it too.
		if (upright) {
			const [kx, ky, kz] = pose.knee;
			turn(heading, j.qBody, kx, ky, kz);
			// (Someone on their back with a knee up: the way the shin faces.)
			if (Math.hypot(heading.x, heading.z) < LEVEL * Math.hypot(kx, ky, kz)) copy(heading, ahead);
			if (!square(heading, UP)) turn(heading, j.qBody, 0, 0, 1);
			axes(flat, UP, heading);
		} else pointed(flat, POINTED);
		// As much of the way to how it's held as there's room for: from flat, up over its toes (or back on its heel),
		// still pointing the way it was, since it's the ball of it (or the heel) that's on the ground.
		turn(toe, hung, 0, 0, 1);
		let down = -Math.asin(Math.max(-1, Math.min(1, toe.y)));
		if (pose.down) down = (pose.toes * Math.PI) / 180 + Math.atan2(-(f.x * heading.x + f.z * heading.z), -f.y);
		let least = 0;
		let most = 1;
		for (let i = 0; i < 7; i++) {
			const k = (least + most) / 2;
			if (upright) tipped(tried, flat, down * k);
			else between(tried, flat, hung, k);
			if (room(ankle, tried)) least = k;
			else most = k;
		}
		// (Flat, its toes can be in the foot of what it's right up against, a kerb, say, where up on them they're clear of it.)
		if (least === 0 && pose.down && upright && !room(ankle, flat)) {
			for (let k = 1 - UP_ON_THEM; k > 0 && least === 0; k -= UP_ON_THEM) {
				tipped(tried, flat, down * k);
				if (room(ankle, tried)) least = k;
			}
		}
		if (upright) tipped(hung, flat, down * least);
		else between(hung, flat, hung, least);
	}
	// (Round on the ankle no faster than one goes, but never left in the ground for it.)
	let to = hung;
	if (j.settled) {
		const far = angleOf(was, hung);
		const most = FOOT_TURN * j.step;
		if (far > most) {
			between(tried, was, hung, most / far);
			if (room(ankle, tried)) to = tried;
		}
	}
	for (let i = 0; i < 4; i++) foot[i] = to[i] as number;
	mul(kept, undo(shin), foot);
}

/** A foot turned like this and then tipped, toes down (radians). `o` may not be it. */
function tipped(o: Q, from: Readonly<Q>, down: number): void {
	tip[0] = Math.sin(down / 2);
	tip[3] = Math.cos(down / 2);
	mul(o, from, tip);
}

/** A foot held to its shin, the toes pointed so far past square to it (degrees). */
function pointed(o: Q, toes: number): void {
	const a = (toes * Math.PI) / 180;
	const c = Math.cos(a);
	const s = Math.sin(a);
	toe.x = ahead.x * c + f.x * s;
	toe.y = ahead.y * c + f.y * s;
	toe.z = ahead.z * c + f.z * s;
	up.x = ahead.x * s - f.x * c;
	up.y = ahead.y * s - f.y * c;
	up.z = ahead.z * s - f.z * c;
	axes(o, up, toe);
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

function copy(o: V, a: Readonly<V>): void {
	o.x = a.x;
	o.y = a.y;
	o.z = a.z;
}

function unit(o: V, x: number, y: number, z: number): void {
	const l = Math.hypot(x, y, z);
	if (l < 1e-9) {
		o.x = 0;
		o.y = -1;
		o.z = 0;
		return;
	}
	o.x = x / l;
	o.y = y / l;
	o.z = z / l;
}

/** Take out of `a` whatever of it is along `n`, and make it a unit long. False if there's next to nothing left. */
function square(a: V, n: Readonly<V>): boolean {
	const d = a.x * n.x + a.y * n.y + a.z * n.z;
	a.x -= n.x * d;
	a.y -= n.y * d;
	a.z -= n.z * d;
	const l = Math.hypot(a.x, a.y, a.z);
	if (l < 1e-3) return false;
	a.x /= l;
	a.y /= l;
	a.z /= l;
	return true;
}

/** (x, y, z) turned by `q`, into `o`. */
function turn(o: V, [qx, qy, qz, qw]: Readonly<Q>, x: number, y: number, z: number): void {
	const tx = 2 * (qy * z - qz * y);
	const ty = 2 * (qz * x - qx * z);
	const tz = 2 * (qx * y - qy * x);
	o.x = x + qw * tx + qy * tz - qz * ty;
	o.y = y + qw * ty + qz * tx - qx * tz;
	o.z = z + qw * tz + qx * ty - qy * tx;
}

const undone: Q = [0, 0, 0, 1];
function undo(q: Readonly<Q>): Q {
	undone[0] = -q[0];
	undone[1] = -q[1];
	undone[2] = -q[2];
	undone[3] = q[3];
	return undone;
}

/** A turn about a piece's own length. */
function rolled(o: Q, a: number): void {
	o[0] = 0;
	o[1] = Math.sin(a / 2);
	o[2] = 0;
	o[3] = Math.cos(a / 2);
}

/** out = a × b (b applied first, then a). `out` may not be either. */
function mul(o: Q, a: Readonly<Q>, b: Readonly<Q>): void {
	const [ax, ay, az, aw] = a;
	const [bx, by, bz, bw] = b;
	o[0] = aw * bx + ax * bw + ay * bz - az * by;
	o[1] = aw * by - ax * bz + ay * bw + az * bx;
	o[2] = aw * bz + ax * by - ay * bx + az * bw;
	o[3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** The turn whose y is `y` and whose z is `z` times `s` (both a unit long, and square to each other). */
function along(o: Q, y: Readonly<V>, z: Readonly<V>, s: 1 | -1): void {
	toe.x = z.x * s;
	toe.y = z.y * s;
	toe.z = z.z * s;
	axes(o, y, toe);
}

/** The turn whose y and z axes are these. */
function axes(o: Q, y: Readonly<V>, z: Readonly<V>): void {
	const xx = y.y * z.z - y.z * z.y;
	const xy = y.z * z.x - y.x * z.z;
	const xz = y.x * z.y - y.y * z.x;
	const t = xx + y.y + z.z;
	let a: number;
	let b: number;
	let c: number;
	let d: number;
	if (t > 0) {
		const s = Math.sqrt(t + 1) * 2;
		a = (y.z - z.y) / s;
		b = (z.x - xz) / s;
		c = (xy - y.x) / s;
		d = s / 4;
	} else if (xx > y.y && xx > z.z) {
		const s = Math.sqrt(1 + xx - y.y - z.z) * 2;
		a = s / 4;
		b = (y.x + xy) / s;
		c = (z.x + xz) / s;
		d = (y.z - z.y) / s;
	} else if (y.y > z.z) {
		const s = Math.sqrt(1 + y.y - xx - z.z) * 2;
		a = (y.x + xy) / s;
		b = s / 4;
		c = (z.y + y.z) / s;
		d = (z.x - xz) / s;
	} else {
		const s = Math.sqrt(1 + z.z - xx - y.y) * 2;
		a = (z.x + xz) / s;
		b = (z.y + y.z) / s;
		c = s / 4;
		d = (xy - y.x) / s;
	}
	const l = Math.hypot(a, b, c, d) || 1;
	o[0] = a / l;
	o[1] = b / l;
	o[2] = c / l;
	o[3] = d / l;
}

/** How far apart two turns are (radians). */
function angleOf(a: Readonly<Q>, b: Readonly<Q>): number {
	const d = Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]);
	return 2 * Math.acos(Math.min(1, d));
}

/** This much of the way (0 to 1) from one turn to another, the short way round. `out` may be either. */
function between(o: Q, a: Readonly<Q>, b: Readonly<Q>, t: number): void {
	let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
	const s = d < 0 ? -1 : 1;
	d *= s;
	let ka = 1 - t;
	let kb = t * s;
	if (d < 0.9995) {
		const o1 = Math.acos(d);
		const n = Math.sin(o1);
		ka = Math.sin((1 - t) * o1) / n;
		kb = (Math.sin(t * o1) / n) * s;
	}
	const x = a[0] * ka + b[0] * kb;
	const y = a[1] * ka + b[1] * kb;
	const z = a[2] * ka + b[2] * kb;
	const w = a[3] * ka + b[3] * kb;
	const l = Math.hypot(x, y, z, w) || 1;
	o[0] = x / l;
	o[1] = y / l;
	o[2] = z / l;
	o[3] = w / l;
}
