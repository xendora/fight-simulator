import type { V } from "./ik";
import type { P3 } from "./pose";
import type { Q } from "./skeleton";

/**
 * A hand on the end of its arm: a fist, a hand round something, or one that's flat. (The comic look's are mitts, and are
 * always fists here: see `Joints.opens`.)
 *
 * A pose has a hand where a fist would be: the middle of a ball (`FIST`) resting on whatever that's on. An open one is
 * longer and flatter, and bends at the wrist. So where a pose says which way its palm faces, the arm goes on by as much as
 * puts the palm just where the front of that ball was: on the ground, on a wall, under a car, on the other hand in a clap.
 */

/** A fist, as a ball (metres; this and all here times how broad they are). */
export const FIST = 0.065;
/** From a wrist to the middle of the hand on it. */
export const WRIST = 0.066;
/** How far out from the middle of an open hand its palm is (the heel of it and the thumb: they're what it rests on). */
export const PALM = 0.0225;
/** How much further on its fingers want room: a ball as big as a fist, that far past the middle, lying on what the palm lies on. */
const FINGERS = 0.055;
/** From the middle of an open hand to the tips of its fingers. */
const TIPS = 0.105;
/** At the end of an arm's reach the shoulder goes after a palm that's on something, no further than this. */
const SHRUG = 0.045;
/** Further than that, the heel of it comes up off what it's on, onto the fingers, no further than this (radians). */
const RISES = 0.75;
/**
 * How far a palm's fingers go their own way (see `askHand`), and not on along the forearm, with that square on to it. (Under
 * half of this, an arm straight up under something had them go now the one way and now the other.) And how fast they come
 * round on whatever it's on (radians a second).
 */
const OWN_WAY = 1.2;
/** The furthest a wrist bends back, as the cosine of what's between the fingers and the forearm: a little past square. */
const BENT = -0.1;
export const COMES_ROUND = 16;

export interface Hand {
	/** 0 a fist, 1 round something (or easy), 2 flat; and anything between, on its way from one to the other. */
	open: number;
	/** How surely its palm's turned a way of its own, and not only as the arm brings it (0 to 1). */
	sure: number;
	/** The way it faces then, and the way the fingers go (each a unit long, square to each other, in the rig's space). */
	readonly palm: V;
	readonly fingers: V;
	/** The way they'd go with the forearm square on to the palm, which says nothing of it. */
	readonly rather: V;
	/** The way they went when it was last solved, in the body's own frame; and if it was on anything then. */
	readonly went: V;
	was: boolean;
	/** The way a post it's round runs, and how surely it's on one (0 to 1): its fingers go square across that. */
	readonly post: V;
	onPost: number;
	/** How far its shoulder has gone after it (see `SHRUG`), and how far it's up on its fingers (radians: see `RISES`). */
	shrugs: number;
	up: number;
	/** How it's turned: its own y on along the fingers, its z out of the palm. */
	readonly turn: Q;
	/** How far the forearm was rolled over about itself when it was last turned (radians). */
	rolled: number;
}

const v = (): V => ({ x: 0, y: 0, z: 0 });
export const newHand = (): Hand => ({
	open: 0,
	sure: 0,
	palm: v(),
	fingers: v(),
	rather: v(),
	went: v(),
	was: false,
	post: v(),
	onPost: 0,
	shrugs: 0,
	up: 0,
	turn: [0, 0, 0, 1],
	rolled: 0,
});

/** What's drawn of a hand that's this open. */
export type HandShape = "fist" | "grip" | "open";
export const shapeOf = (open: number): HandShape => (open < 0.5 ? "fist" : open < 1.5 ? "grip" : "open");

/**
 * An open hand, and one that's round something, as balls from the wrist (metres, times how broad they are): on along the
 * fingers (y), out of the palm (z), and over to the side away from the thumb (x, a left hand's).
 */
export const HAND_BALLS: Readonly<
	Record<Exclude<HandShape, "fist">, readonly (readonly [x: number, y: number, z: number, radius: number])[]>
> = {
	// (None of it any further out of the palm than that is, or a hand put down flat would be held off the ground.)
	open: [
		[0, 0, -0.004, 0.028],
		[0.024, 0.04, 0, 0.0245],
		[-0.024, 0.036, 0, 0.0245],
		[0.026, 0.082, 0, 0.024],
		[-0.021, 0.082, 0, 0.0245],
		[0.024, 0.126, -0.001, 0.022],
		[-0.019, 0.128, -0.001, 0.0225],
		[0.026, 0.165, 0.004, 0.0185],
		[-0.004, 0.184, 0.005, 0.018],
		[-0.034, 0.17, 0.004, 0.017],
		[-0.052, 0.06, 0.004, 0.02],
		[-0.068, 0.092, 0.007, 0.0165],
	],
	grip: [
		[0, 0, 0, 0.032],
		[0.026, 0.038, 0, 0.027],
		[-0.024, 0.034, 0.002, 0.027],
		[0.024, 0.085, -0.001, 0.0265],
		[-0.022, 0.085, -0.001, 0.0265],
		[0.017, 0.128, 0.032, 0.024],
		[-0.022, 0.13, 0.03, 0.024],
		[0.014, 0.142, 0.066, 0.021],
		[-0.02, 0.142, 0.066, 0.021],
		[-0.038, 0, 0.036, 0.023],
		[-0.035, -0.014, 0.068, 0.0195],
	],
};

/**
 * What a pose says of a hand (`palm`: the way it faces, in the body's own frame, nothing if it doesn't matter, and `post`
 * the way what it's round runs; `body`: how that's turned; `side`: 1 the left one).
 */
export function askHand(
	h: Hand,
	open: number,
	palm: Readonly<P3>,
	post: Readonly<P3>,
	body: Readonly<Q>,
	side: 1 | -1,
): void {
	h.open = open;
	h.sure = 0;
	h.shrugs = 0;
	h.up = 0;
	if (open <= 0) return;
	const [x, y, z] = palm;
	const l = Math.sqrt(x * x + y * y + z * z);
	if (l < 1e-3) return;
	h.sure = Math.min(1, l) * smooth(open);
	turned(h.palm, body, x / l, y / l, z / l);
	// Up a wall; ahead along the ground; and back under something that's overhead.
	const level = Math.abs(y) / l;
	const [out, ahead] = y > 0 ? [0, -1] : [0.25, 1];
	turned(h.rather, body, side * out * level, 1 - level, ahead * level);
	const [px, py, pz] = post;
	const long = Math.sqrt(px * px + py * py + pz * pz);
	h.onPost = Math.min(1, long);
	if (long > 1e-3) turned(h.post, body, px / long, py / long, pz / long);
}

/**
 * Which way its fingers go, with the forearm coming along from `elbow` to `end`: on the way that goes, as far as the palm
 * lets them. Into `to`, how much further on than where a fist would be (`at`) the end of the forearm has to be for it. Further
 * than that is from the shoulder (`root`) with the arm as `long` as it goes, the shoulder goes after it, and then it's up on
 * its fingers.
 * @param body how the body's turned, @param turns the most they come round from where they were (radians)
 */
export function reachOn(
	h: Hand,
	root: V,
	long: number,
	elbow: Readonly<V>,
	end: Readonly<V>,
	at: Readonly<V>,
	b: number,
	body: Readonly<Q>,
	turns: number,
	to: V,
): void {
	const { palm: n, fingers: f, rather: r } = h;
	let x = end.x - elbow.x;
	let y = end.y - elbow.y;
	let z = end.z - elbow.z;
	const l = Math.sqrt(x * x + y * y + z * z) || 1;
	x /= l;
	y /= l;
	z /= l;
	const into = x * n.x + y * n.y + z * n.z;
	const past = r.x * n.x + r.y * n.y + r.z * n.z;
	// (Square on to it, that says nothing.)
	const k = OWN_WAY * (1 - Math.sqrt(Math.max(0, 1 - into * into)));
	f.x = x - n.x * into + (r.x - n.x * past) * k;
	f.y = y - n.y * into + (r.y - n.y * past) * k;
	f.z = z - n.z * into + (r.z - n.z * past) * k;
	if (h.onPost > 0) {
		const { post: a } = h;
		const along = (f.x * a.x + f.y * a.y + f.z * a.z) * h.onPost;
		f.x -= a.x * along;
		f.y -= a.y * along;
		f.z -= a.z * along;
	}
	const fl = Math.sqrt(f.x * f.x + f.y * f.y + f.z * f.z) || 1;
	f.x /= fl;
	f.y /= fl;
	f.z /= fl;
	bendBack(f, n, x - n.x * into, y - n.y * into, z - n.z * into);
	if (h.was) comeRound(h, body, turns);
	const by = h.sure * b;
	/** Where the end of the forearm is with it so far up, and how much too far off that is. */
	const short = (up: number): number => {
		const s = Math.sin(up);
		const c = Math.cos(up);
		const on = by * WRIST;
		const down = by * (FIST - PALM * c - TIPS * s) - on * s;
		to.x = at.x + (x - f.x * c) * on + n.x * down;
		to.y = at.y + (y - f.y * c) * on + n.y * down;
		to.z = at.z + (z - f.z * c) * on + n.z * down;
		return Math.sqrt((to.x - root.x) ** 2 + (to.y - root.y) ** 2 + (to.z - root.z) ** 2) - long;
	};
	h.up = 0;
	let flat = short(0);
	if (flat <= 0) return;
	const gives = Math.min(flat, by * SHRUG - h.shrugs);
	if (gives > 0) {
		const k = gives / (flat + long);
		root.x += (to.x - root.x) * k;
		root.y += (to.y - root.y) * k;
		root.z += (to.z - root.z) * k;
		h.shrugs += gives;
		flat -= gives;
		if (flat < 1e-6) return;
	}
	// So far up as brings it nearest (which may be none at all: a palm that faces across the arm)...
	let [least, most] = [0, RISES];
	for (let i = 0; i < 8; i++) {
		const third = (most - least) / 3;
		if (short(least + third) < short(most - third)) most -= third;
		else least += third;
	}
	let up = (least + most) / 2;
	if (short(up) > flat - 1e-4) up = 0;
	// ...or less than that, where it's there already.
	else if (short(up) < 0) {
		least = 0;
		for (let i = 0; i < 8; i++) {
			const between = (least + up) / 2;
			if (short(between) > 0) least = between;
			else up = between;
		}
	}
	h.up = up;
	short(up);
}

/** Bring the fingers round on the palm (`n`) to where the wrist can have them. `x`…: what of the forearm's way is along that. */
function bendBack(f: V, n: Readonly<V>, x: number, y: number, z: number): void {
	const along = x * f.x + y * f.y + z * f.z;
	if (along >= BENT) return;
	const l = Math.sqrt(x * x + y * y + z * z);
	x /= l;
	y /= l;
	z /= l;
	// On from square to the forearm, on the side of it they are, by no more than that.
	const ax = n.y * z - n.z * y;
	const ay = n.z * x - n.x * z;
	const az = n.x * y - n.y * x;
	const side = f.x * ax + f.y * ay + f.z * az < 0 ? -1 : 1;
	const c = BENT / l;
	const s = Math.sqrt(1 - c * c) * side;
	f.x = x * c + ax * s;
	f.y = y * c + ay * s;
	f.z = z * c + az * s;
}

const WENT = v();
/** Bring the fingers back to within this much (radians) of the way they went, round on the palm. */
function comeRound({ palm: n, fingers: f, went }: Hand, body: Readonly<Q>, turns: number): void {
	turned(WENT, body, went.x, went.y, went.z);
	const { x, y, z } = WENT;
	const into = x * n.x + y * n.y + z * n.z;
	const l = Math.sqrt(Math.max(0, 1 - into * into));
	// (Its palm has come right round to where they were.)
	if (l < 0.2) return;
	const wx = (x - n.x * into) / l;
	const wy = (y - n.y * into) / l;
	const wz = (z - n.z * into) / l;
	// Square to that on the palm, and how far round to it they are.
	const ax = n.y * wz - n.z * wy;
	const ay = n.z * wx - n.x * wz;
	const az = n.x * wy - n.y * wx;
	const round = Math.atan2(f.x * ax + f.y * ay + f.z * az, f.x * wx + f.y * wy + f.z * wz);
	if (Math.abs(round) <= turns) return;
	const c = Math.cos(turns);
	const s = Math.sin(turns) * Math.sign(round);
	f.x = wx * c + ax * s;
	f.y = wy * c + ay * s;
	f.z = wz * c + az * s;
}

/** Its arm solved: what's kept of it for the next time (`body`: how the body's turned). */
export function keepHand(h: Hand, [x, y, z, w]: Readonly<Q>): void {
	h.was = h.sure > 0;
	if (h.was) turned(h.went, [-x, -y, -z, w], h.fingers.x, h.fingers.y, h.fingers.z);
}

/** The way its fingers go and its palm faces as it is, up on them or not (each a unit long). */
export function turnedUp(h: Hand, fingers: V, palm: V): void {
	const s = Math.sin(h.up);
	const c = Math.cos(h.up);
	const { palm: n, fingers: f } = h;
	const [fx, fy, fz] = [f.x * c + n.x * s, f.y * c + n.y * s, f.z * c + n.z * s];
	const [px, py, pz] = [n.x * c - f.x * s, n.y * c - f.y * s, n.z * c - f.z * s];
	fingers.x = fx;
	fingers.y = fy;
	fingers.z = fz;
	palm.x = px;
	palm.y = py;
	palm.z = pz;
}

/**
 * That (`fingers`, `palm`), on the way there from how the arm brings it: the fingers on along the forearm (`x`…), so much of
 * the way round to where they're to go. (As it's drawn: see `turnArm`, which rolls the forearm so that this is most of it.)
 */
function partly(much: number, x: number, y: number, z: number, fingers: V, palm: V): void {
	const c = x * fingers.x + y * fingers.y + z * fingers.z;
	if (c > 0.9995 || c < -0.9995) return;
	const round = Math.acos(c);
	const from = Math.sin((1 - much) * round) / Math.sin(round);
	const to = Math.sin(much * round) / Math.sin(round);
	// What goes across the hand, from the little finger to the thumb, stays as nearly as it can.
	const sx = fingers.y * palm.z - fingers.z * palm.y;
	const sy = fingers.z * palm.x - fingers.x * palm.z;
	const sz = fingers.x * palm.y - fingers.y * palm.x;
	fingers.x = x * from + fingers.x * to;
	fingers.y = y * from + fingers.y * to;
	fingers.z = z * from + fingers.z * to;
	palm.x = sy * fingers.z - sz * fingers.y;
	palm.y = sz * fingers.x - sx * fingers.z;
	palm.z = sx * fingers.y - sy * fingers.x;
	const l = Math.sqrt(palm.x * palm.x + palm.y * palm.y + palm.z * palm.z) || 1;
	palm.x /= l;
	palm.y /= l;
	palm.z /= l;
}

const FINGER = v();
const FACES = v();
const BALL = v();
/**
 * An open hand as balls, one after another (`see`: its middle, for as long as it's being looked at, and how big round), on a
 * forearm that comes along from `elbow` to `end`. One that's turned no way of its own is only a ball round its fingers: which
 * way they're rolled isn't known yet.
 */
export function eachBall(
	h: Hand,
	left: boolean,
	elbow: Readonly<V>,
	end: Readonly<V>,
	b: number,
	see: (at: V, radius: number) => void,
): void {
	const shape = shapeOf(h.open);
	if (shape === "fist") return;
	const l = Math.sqrt((end.x - elbow.x) ** 2 + (end.y - elbow.y) ** 2 + (end.z - elbow.z) ** 2) || 1;
	const x = (end.x - elbow.x) / l;
	const y = (end.y - elbow.y) / l;
	const z = (end.z - elbow.z) / l;
	if (h.sure < 1) {
		const out = Math.min(1, h.open - 1) * FINGERS * b;
		BALL.x = end.x + x * out;
		BALL.y = end.y + y * out;
		BALL.z = end.z + z * out;
		if (out > 0) see(BALL, FIST * b);
	}
	if (h.sure < 0.5) return;
	turnedUp(h, FINGER, FACES);
	if (h.sure < 1) partly(h.sure, x, y, z, FINGER, FACES);
	const { x: fx, y: fy, z: fz } = FINGER;
	const { x: nx, y: ny, z: nz } = FACES;
	const side = left ? b : -b;
	for (const [across, on, off, r] of HAND_BALLS[shape]) {
		const i = across * side;
		const j = on * b;
		const k = off * b;
		BALL.x = end.x - x * WRIST * b + (fy * nz - fz * ny) * i + fx * j + nx * k;
		BALL.y = end.y - y * WRIST * b + (fz * nx - fx * nz) * i + fy * j + ny * k;
		BALL.z = end.z - z * WRIST * b + (fx * ny - fy * nx) * i + fz * j + nz * k;
		see(BALL, r * b);
	}
}

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

function turned(o: V, [qx, qy, qz, qw]: Readonly<Q>, x: number, y: number, z: number): void {
	const tx = 2 * (qy * z - qz * y);
	const ty = 2 * (qz * x - qx * z);
	const tz = 2 * (qx * y - qy * x);
	o.x = x + qw * tx + qy * tz - qz * ty;
	o.y = y + qw * ty + qz * tx - qx * tz;
	o.z = z + qw * tz + qx * ty - qy * tx;
}
