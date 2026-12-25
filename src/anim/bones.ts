import { type Hand, type HandShape, shapeOf, WRIST } from "./hands";
import { turnLimbs } from "./limbs";
import { add, cross, dot, type Frame, len, mul, type P, smooth, sub, unit } from "./points";
import { BODY, type Joints, newJoints, type Q } from "./skeleton";

/**
 * The bones a body's one skin hangs on (gritty look), and where each of them is with the joints as the skeleton has them.
 * There are more of them than joints: a shoulder, an elbow, a hip, a knee and an ankle each bend over a half-way bone, and
 * an upper arm, a forearm and a thigh each turn about themselves over three, so nothing folds flat or wrings.
 *
 * Which way every piece of a limb is turned is the skeleton's to say (`turnLimbs`), here as anywhere: the skin is made in
 * one pose (`bindOf`), that pose's own limbs are turned by the same rules, and a bone's turn is what's between the two.
 *
 * Of each hand there's one of every shape, each on a bone of its own that turns at the wrist (`HAND_SHAPES`): the one it's
 * in is there, and the others are nowhere to be seen, in its wrist. (`hand` is the end of the forearm, with its strap.)
 * And in the head are a jaw and two lips, for whoever's mouth is bare (see `MOUTH`, and `face` in `BodyBones`).
 */
export const HAND_SHAPES: readonly HandShape[] = ["fist", "grip", "open"];
export const BONES: readonly string[] = [
	"pelvis",
	"spine",
	"chest",
	"neck",
	"head",
	"jaw",
	"lipUp",
	"lipLow",
	...["L", "R"].flatMap((s) =>
		["clav", "upper", "upperMid", "upperLow", "elbow", "fore", "foreMid", "hand", ...HAND_SHAPES].map((n) => n + s),
	),
	...["L", "R"].flatMap((s) =>
		["hipHalf", "thigh", "thighMid", "thighLow", "knee", "shin", "ankle", "foot"].map((n) => n + s),
	),
];
export const boneAt = (name: string): number => BONES.indexOf(name);
/**
 * And after those, bones for what's worn over a body and gives way to things (see `Gives`): as many for everybody, whatever
 * they wear, so that all skins are drawn by the one shader.
 */
export const SPARE_BONES = 16;
/** The bone on the other side (a middle one is its own). */
export const OTHER: readonly number[] = BONES.map((n, i) => {
	const other = boneAt(n.replace(/[LR]$/, (s) => (s === "L" ? "R" : "L")));
	return other < 0 ? i : other;
});

/**
 * A mouth: where the jaw turns (in front of the ear) and the middle of either lip's edge, from the middle of the head
 * (metres). In the pose a body's made in there's a `slit` this high between them, which goes to next to nothing as it's
 * `shut`. The jaw drops this far (radians), and a lip that's drawn back off the teeth goes this far, the upper and the
 * lower; the corners go out with that, and in with the jaw dropped, by this share.
 */
export const MOUTH = {
	hinge: [0, -0.014, -0.002] as P,
	up: [0, -0.0608, 0.09] as P,
	low: [0, -0.063, 0.0895] as P,
	slit: 0.0022,
	shut: 0.0008,
	drops: 0.22,
	bares: [0.0032, 0.0044],
	wider: 0.12,
	narrower: 0.09,
} as const;

const ARMS = [boneAt("clavL"), boneAt("clavR")] as const;
const LEGS = [boneAt("hipHalfL"), boneAt("hipHalfR")] as const;

/**
 * Where the joints are in the pose a body is made in: standing easy with the arms out a little and every joint slightly
 * bent. And each limb's own frames (x out to the side, y along the bone, z its front). All of the left side.
 */
export interface Bind {
	/** How wide they are (the skeleton's bulk). */
	b: number;
	pelvis: P;
	spine: P;
	chest: P;
	neck: P;
	head: P;
	shoulder: P;
	elbow: P;
	fist: P;
	hip: P;
	knee: P;
	ankle: P;
	arm: Frame;
	fore: Frame;
	thigh: Frame;
	shin: Frame;
}

/** A limb's frame: y along it, z its front, x out to the side (so it isn't a right-handed one). */
function limbFrame(o: P, to: P, front: P): Frame {
	const y = unit(sub(to, o));
	const z = unit(sub(front, mul(y, dot(front, y))));
	return { o, x: cross(z, y), y, z };
}

const D = Math.PI / 180;

export function bindOf(b: number): Bind {
	const pelvis: P = [0, 0.95, 0];
	const chest: P = [0, pelvis[1] + BODY.chest, 0];
	const shoulder: P = [BODY.shoulderOut * b, chest[1] + BODY.shoulderUp, 0];
	// The arm: down and out, a little forward, the elbow bent.
	const down = 50 * D;
	const ahead = 10 * D;
	const u: P = [Math.cos(down) * Math.cos(ahead), -Math.sin(down), Math.cos(down) * Math.sin(ahead)];
	const crease = unit(sub([-0.25, 0, 1], mul(u, dot([-0.25, 0, 1], u))));
	const elbow = add(shoulder, mul(u, BODY.upperArm));
	const bent = 38 * D;
	const fist = add(elbow, mul(add(mul(u, Math.cos(bent)), mul(crease, Math.sin(bent))), BODY.forearm));
	// The leg: the feet a little apart, the knee just bent.
	const hip: P = [BODY.hipOut * b, pelvis[1] - BODY.hipDown, 0];
	const ankle: P = [hip[0] + 0.045, 0.08, -0.07];
	const reach = sub(ankle, hip);
	const d = len(reach);
	const along = (BODY.thigh ** 2 - BODY.shin ** 2 + d * d) / (2 * d);
	const lift = Math.sqrt(BODY.thigh ** 2 - along ** 2);
	const way = unit(reach);
	const forward = unit(sub([0.12, 0, 1], mul(way, dot([0.12, 0, 1], way))));
	const knee = add(add(hip, mul(way, along)), mul(forward, lift));
	return {
		b,
		pelvis,
		spine: [0, pelvis[1] + 0.12, 0],
		chest,
		neck: [0, chest[1] + BODY.neck + 0.03, 0],
		head: [0, chest[1] + BODY.head, 0],
		shoulder,
		elbow,
		fist,
		hip,
		knee,
		ankle,
		arm: limbFrame(shoulder, elbow, crease),
		fore: limbFrame(elbow, fist, sub(crease, mul(u, 0.3))),
		thigh: limbFrame(hip, knee, forward),
		shin: limbFrame(knee, ankle, forward),
	};
}

/** Where the wrist is in that pose: what a hand turns about (see hands.ts). */
export const wristOf = ({ b, fist, fore }: Bind): P => sub(fist, mul(fore.y, WRIST * b));

// ---- Turns. (Each of these writes into its first argument, which may be any of the others.)

function times(o: Q, a: Readonly<Q>, b: Readonly<Q>): void {
	const [ax, ay, az, aw] = a;
	const [bx, by, bz, bw] = b;
	o[0] = aw * bx + ax * bw + ay * bz - az * by;
	o[1] = aw * by - ax * bz + ay * bw + az * bx;
	o[2] = aw * bz + ax * by - ay * bx + az * bw;
	o[3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** This much of the way from one turn to another, the short way round. */
function part(o: Q, a: Readonly<Q>, b: Readonly<Q>, t: number): void {
	let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
	const s = d < 0 ? -1 : 1;
	d *= s;
	let ka = 1 - t;
	let kb = t * s;
	if (d < 0.9995) {
		const w = Math.acos(d);
		const n = Math.sin(w);
		ka = Math.sin((1 - t) * w) / n;
		kb = (Math.sin(t * w) / n) * s;
	}
	const x = a[0] * ka + b[0] * kb;
	const y = a[1] * ka + b[1] * kb;
	const z = a[2] * ka + b[2] * kb;
	const w = a[3] * ka + b[3] * kb;
	const l = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
	o[0] = x / l;
	o[1] = y / l;
	o[2] = z / l;
	o[3] = w / l;
}

/** A turn, and then this far about `n` (a unit long). */
function round(o: Q, q: Readonly<Q>, n: Readonly<P>, by: number): void {
	const s = Math.sin(by / 2);
	about[0] = n[0] * s;
	about[1] = n[1] * s;
	about[2] = n[2] * s;
	about[3] = Math.cos(by / 2);
	times(o, about, q);
}
const about: Q = [0, 0, 0, 1];

function undo(o: Q, q: Readonly<Q>): Q {
	o[0] = -q[0];
	o[1] = -q[1];
	o[2] = -q[2];
	o[3] = q[3];
	return o;
}
const undone = (q: Readonly<Q>): Q => undo([0, 0, 0, 1], q);

function turnBy(o: P, q: Readonly<Q>, x: number, y: number, z: number): void {
	const tx = 2 * (q[1] * z - q[2] * y);
	const ty = 2 * (q[2] * x - q[0] * z);
	const tz = 2 * (q[0] * y - q[1] * x);
	o[0] = x + q[3] * tx + q[1] * tz - q[2] * ty;
	o[1] = y + q[3] * ty + q[2] * tx - q[0] * tz;
	o[2] = z + q[3] * tz + q[0] * ty - q[1] * tx;
}

/** The shortest turn from one direction to another (both a unit long). */
function between(o: Q, a: P, b: P): void {
	let x = a[1] * b[2] - a[2] * b[1];
	let y = a[2] * b[0] - a[0] * b[2];
	let z = a[0] * b[1] - a[1] * b[0];
	let w = 1 + dot(a, b);
	if (w < 0.0005) {
		// (Right the other way: about anything square to it.)
		const side = Math.abs(a[0]) < 0.9;
		x = side ? 0 : -a[2];
		y = side ? a[2] : 0;
		z = side ? -a[1] : a[0];
		w = 0;
	}
	const l = Math.sqrt(x * x + y * y + z * z + w * w) || 1;
	o[0] = x / l;
	o[1] = y / l;
	o[2] = z / l;
	o[3] = w / l;
}

/** The turn whose y and z axes these are (square to each other): y to where it's to be, and then about that till z is. */
function lying(y: P, z: P): Q {
	const q: Q = [0, 0, 0, 1];
	between(q, [0, 1, 0], y);
	const was: P = [0, 0, 0];
	turnBy(was, q, 0, 0, 1);
	const a = Math.atan2(dot(cross(was, z), y), dot(was, z)) / 2;
	times(q, [y[0] * Math.sin(a), y[1] * Math.sin(a), y[2] * Math.sin(a), Math.cos(a)], q);
	return q;
}

/** The other side's, of a direction or a place. */
const mirrored = (p: P): P => [-p[0], p[1], p[2]];

/**
 * How a limb's pieces were turned in the pose the skin was made in, undone; the way its first bone lay; and the bend from
 * that to the second, undone too.
 */
interface Made {
	upper: Q;
	lower: Q;
	end: Q;
	lay: P;
	bent: Q;
	/** The way the outside of its bend faces, half way between its two bones: a joint keeps its bulk along that as it folds. */
	out: P;
}

/**
 * An arm that goes right round, its elbow over and under, winds its skin up; and at half a turn the short way back is the
 * other way, so the skin of the middle of it would be half a turn round from one frame to the next. (It was, more than
 * once every two seconds.) So it's let go on past that, and unwinds, as fast as this (radians a second).
 */
const UNWINDS = 42;

/** How far a joint's bend has to go for its bulk to tell, and how much fatter it gets along the outside of the bend. */
const FOLDED = [0.6, 2.4] as const;
const ELBOW_FAT = 0.12;
const KNEE_FAT = 0.1;
/** Leaning back from the hips, by how much (radians), the stomach is drawn in by this share of its depth. */
const LEANT = [0.04, 0.6] as const;
const DRAWN_IN = 0.34;

/** Where every bone of a body's skin is, worked out from solved joints. */
export class BodyBones {
	/** The bones as matrices, sixteen numbers each, columns first: from where a point was in the pose it was made in to where it is. */
	readonly matrices = new Float32Array((BONES.length + SPARE_BONES) * 16);
	readonly bind: Bind;
	/** Where each bone's own joint was. */
	private readonly from: P[];
	private readonly arms: [Made, Made];
	private readonly legs: [Made, Made];
	/**
	 * How far each bone of each limb was turned about itself when it was last posed, within half a turn, and how far past
	 * that it still is: the four first ones, and then the four after them.
	 */
	private readonly wound = [0, 0, 0, 0, 0, 0, 0, 0].map(() => ({ last: 0, over: 0 }));

	constructor(bulk: number) {
		const bind = bindOf(bulk);
		this.bind = bind;
		const { shoulder, elbow, hip, knee, ankle } = bind;
		const arms = [
			...[shoulder, shoulder, shoulder, shoulder, elbow, elbow, elbow, bind.fist],
			...HAND_SHAPES.map(() => wristOf(bind)),
		];
		const legs = [hip, hip, hip, hip, knee, knee, ankle, ankle];
		this.from = [
			...[bind.pelvis, bind.spine, bind.chest, bind.neck, bind.head],
			...[MOUTH.hinge, MOUTH.up, MOUTH.low].map((p) => add(bind.head, p)),
			...arms,
			...arms.map(mirrored),
			...legs,
			...legs.map(mirrored),
		];
		// The pose it's made in, its limbs turned as any pose's are.
		const j = newJoints();
		const to = (v: { x: number; y: number; z: number }, [x, y, z]: P) => Object.assign(v, { x, y, z });
		to(j.shoulderL, shoulder);
		to(j.elbowL, elbow);
		to(j.foreL, bind.fist);
		to(j.hipL, hip);
		to(j.kneeL, knee);
		to(j.ankleL, ankle);
		to(j.shoulderR, mirrored(shoulder));
		to(j.elbowR, mirrored(elbow));
		to(j.foreR, mirrored(bind.fist));
		to(j.hipR, mirrored(hip));
		to(j.kneeR, mirrored(knee));
		to(j.ankleR, mirrored(ankle));
		turnLimbs(j);
		const same = (p: P) => p;
		const bent = (a: P, b: P): Q => {
			const q: Q = [0, 0, 0, 1];
			between(q, a, b);
			return undo(q, q);
		};
		const arm = (upper: Q, lower: Q, side: (p: P) => P): Made => ({
			upper: undone(upper),
			lower: undone(lower),
			// (A hand's made with its palm in and its thumb to the front: a fist's own z is its palm.)
			end: undone(lying(side(bind.fore.y), side(mul(bind.fore.x, -1)))),
			lay: side(bind.arm.y),
			bent: bent(side(bind.arm.y), side(bind.fore.y)),
			out: side(unit(add(bind.arm.z, bind.fore.z))),
		});
		const leg = (upper: Q, lower: Q, side: (p: P) => P): Made => ({
			upper: undone(upper),
			lower: undone(lower),
			// (And a foot flat, its toes straight ahead.)
			end: [0, 0, 0, 1],
			lay: side(bind.thigh.y),
			bent: bent(side(bind.thigh.y), side(bind.shin.y)),
			out: side(unit(add(bind.thigh.z, bind.shin.z))),
		});
		this.arms = [arm(j.qArmL, j.qForeL, same), arm(j.qArmR, j.qForeR, mirrored)];
		this.legs = [leg(j.qThighL, j.qShinL, same), leg(j.qThighR, j.qShinR, mirrored)];
	}

	/** How far the jaw has dropped and the lips are drawn back off the teeth, as it's next posed (0 to 1 each: see `Expression`). */
	private jaw = 0;
	private teeth = 0;
	/** How far apart the middles of the two lips are then (metres). */
	apart = 0;

	face(jaw: number, teeth: number): void {
		this.jaw = jaw;
		this.teeth = teeth;
	}

	pose(j: Readonly<Joints>): void {
		this.put(0, j.qPelvis, j.pelvis);
		// The stomach: drawn in as the chest leans back from the hips (its front goes flat; the small of the back stays where
		// it is).
		times(half, undo(half, j.qPelvis), j.qChest);
		turnBy(way, half, 0, 1, 0);
		const drawn = DRAWN_IN * smooth(LEANT[0], LEANT[1], Math.atan2(-way[2], way[1]));
		part(half, j.qPelvis, j.qSpine, 0.75);
		turnBy(way, half, 0, 0, -0.085 * this.bind.b * drawn);
		moved.x = j.abs.x + way[0];
		moved.y = j.abs.y + way[1];
		moved.z = j.abs.z + way[2];
		this.put(1, half, moved, 1 - drawn, AHEAD);
		this.put(2, j.qChest, j.chest);
		part(half, j.qChest, j.qHead, 0.5);
		this.put(3, half, j.neck);
		this.put(4, j.qHead, j.head);
		this.mouth(j.qHead, j.head);
		this.arm(0, j.qChest, j.shoulderL, j.elbowL, j.foreL, j.qArmL, j.qForeL, j.qFistL, j.hands[0], j.step);
		this.arm(1, j.qChest, j.shoulderR, j.elbowR, j.foreR, j.qArmR, j.qForeR, j.qFistR, j.hands[1], j.step);
		this.leg(0, j.qPelvis, j.hipL, j.kneeL, j.ankleL, j.qThighL, j.qShinL, j.qFootL, j.step);
		this.leg(1, j.qPelvis, j.hipR, j.kneeR, j.ankleR, j.qThighR, j.qShinR, j.qFootR, j.step);
	}

	/** The jaw and the lips, by where the head is. */
	private mouth(q: Readonly<Q>, o: Readonly<V>): void {
		const { hinge, up, low, slit, shut, drops, bares, wider, narrower } = MOUTH;
		const { jaw, teeth } = this;
		const to = (from: Readonly<V>, by: Readonly<Q>, x: number, y: number, z: number) => {
			turnBy(way, by, x, y, z);
			moved.x = from.x + way[0];
			moved.y = from.y + way[1];
			moved.z = from.z + way[2];
			return moved;
		};
		const closed = shut * Math.max(0, 1 - 4 * jaw - 2 * teeth);
		const fat = 1 + wider * teeth - narrower * jaw;
		const lifts = bares[0] * Math.max(teeth, 0.6 * jaw) - closed;
		const falls = bares[1] * teeth - closed;
		this.put(6, q, to(o, q, up[0], up[1] + lifts, up[2]), fat, ACROSS);
		const a = drops * jaw;
		drop[0] = Math.sin(a / 2);
		drop[3] = Math.cos(a / 2);
		times(end, q, drop);
		this.put(5, end, to(o, q, hinge[0], hinge[1], hinge[2]));
		jawAt.x = moved.x;
		jawAt.y = moved.y;
		jawAt.z = moved.z;
		const [ly, lz] = [low[1] - hinge[1], low[2] - hinge[2]];
		this.put(7, end, to(jawAt, end, low[0], ly - falls, lz), fat, ACROSS);
		this.apart = slit + lifts + falls + lz * Math.sin(a) - ly * (Math.cos(a) - 1);
	}

	/**
	 * Its first bone's turn (`upper`), and that with nothing of it about itself (`swing`); and the turn of the one after it
	 * (`lower`), square on to the first over their hinge. Returns how far it's bent.
	 *
	 * (Quickly turned over, the bone after a joint can be behind the way that joint goes for a moment: see `turnLimbs`. It's
	 * the rest of a forearm that takes that up, as it does with its wrist turned, and never the elbow.)
	 */
	private limb(made: Made, from: Readonly<Q>, a: Readonly<Q>, b: Readonly<Q>): number {
		turnBy(lies, a, 0, 1, 0);
		turnBy(next, b, 0, 1, 0);
		turnBy(way, from, made.lay[0], made.lay[1], made.lay[2]);
		between(swing, way, lies);
		times(swing, swing, from);
		times(upper, a, made.upper);
		between(lower, lies, next);
		times(lower, lower, upper);
		times(lower, lower, made.bent);
		return Math.acos(Math.max(-1, Math.min(1, dot(lies, next))));
	}

	/** How far it is from one turn to another about `n` (radians): the short way, but never the other way from one frame to the next. */
	private wrung(which: number, from: Readonly<Q>, to: Readonly<Q>, n: Readonly<P>, step: number): number {
		times(half, to, undo(half, from));
		let turned = 2 * Math.atan2(half[0] * n[0] + half[1] * n[1] + half[2] * n[2], half[3]);
		if (turned > Math.PI) turned -= 2 * Math.PI;
		else if (turned < -Math.PI) turned += 2 * Math.PI;
		const w = this.wound[which] as { last: number; over: number };
		if (turned - w.last > Math.PI) w.over -= 2 * Math.PI;
		else if (turned - w.last < -Math.PI) w.over += 2 * Math.PI;
		w.last = turned;
		w.over = Math.sign(w.over) * Math.max(0, Math.abs(w.over) - UNWINDS * step);
		return turned + w.over;
	}

	private arm(
		side: 0 | 1,
		chest: Readonly<Q>,
		shoulder: Readonly<V>,
		elbow: Readonly<V>,
		fore: Readonly<V>,
		a: Readonly<Q>,
		b: Readonly<Q>,
		rolled: Readonly<Q>,
		hand: Readonly<Hand>,
		step: number,
	): void {
		const made = this.arms[side];
		const at = ARMS[side];
		const bend = this.limb(made, chest, a, b);
		times(end, rolled, made.end);
		part(half, chest, swing, 0.42);
		this.put(at, half, shoulder);
		const over = this.wrung(side, swing, upper, lies, step);
		round(half, swing, lies, over * 0.12);
		this.put(at + 1, half, shoulder);
		round(half, swing, lies, over * 0.55);
		this.put(at + 2, half, shoulder);
		this.put(at + 3, upper, shoulder);
		part(half, upper, lower, 0.5);
		this.put(at + 4, half, elbow, 1 + ELBOW_FAT * smooth(FOLDED[0], FOLDED[1], bend), made.out);
		const on = this.wrung(4 + side, lower, end, next, step);
		round(half, lower, next, on * 0.08);
		this.put(at + 5, half, elbow);
		round(half, lower, next, on * 0.55);
		this.put(at + 6, half, elbow);
		// (From its own joint and not the elbow: a limp arm that's caught on something is a little short.)
		this.put(at + 7, end, fore);
		// The hand, in the shape it's in, on its wrist.
		const back = WRIST * this.bind.b;
		moved.x = fore.x - next[0] * back;
		moved.y = fore.y - next[1] * back;
		moved.z = fore.z - next[2] * back;
		times(end, hand.turn, made.end);
		const now = shapeOf(hand.open);
		for (const [i, shape] of HAND_SHAPES.entries()) {
			this.put(at + 8 + i, end, moved);
			if (shape !== now) this.away(at + 8 + i, moved);
		}
	}

	private leg(
		side: 0 | 1,
		pelvis: Readonly<Q>,
		hip: Readonly<V>,
		knee: Readonly<V>,
		ankle: Readonly<V>,
		a: Readonly<Q>,
		b: Readonly<Q>,
		foot: Readonly<Q>,
		step: number,
	): void {
		const made = this.legs[side];
		const at = LEGS[side];
		const bend = this.limb(made, pelvis, a, b);
		part(half, pelvis, swing, 0.5);
		this.put(at, half, hip);
		const over = this.wrung(2 + side, swing, upper, lies, step);
		round(half, swing, lies, over * 0.12);
		this.put(at + 1, half, hip);
		round(half, swing, lies, over * 0.55);
		this.put(at + 2, half, hip);
		this.put(at + 3, upper, hip);
		part(half, upper, lower, 0.5);
		this.put(at + 4, half, knee, 1 + KNEE_FAT * smooth(FOLDED[0], FOLDED[1], bend), made.out);
		times(end, b, made.lower);
		round(half, lower, next, this.wrung(6 + side, lower, end, next, step) * 0.5);
		this.put(at + 5, half, knee);
		part(half, end, foot, 0.5);
		this.put(at + 6, half, ankle);
		this.put(at + 7, foot, ankle);
	}

	/** A bone that isn't there: all that's on it is in the one place, at `o`. */
	private away(bone: number, o: Readonly<V>): void {
		const m = this.matrices;
		const at = bone * 16;
		for (let i = 0; i < 12; i++) m[at + i] = 0;
		m[at + 12] = o.x;
		m[at + 13] = o.y;
		m[at + 14] = o.z;
	}

	/** A bone turned by `q` about its own joint, now at `o`; and `fat` times as deep along `axis` (as it was made). */
	private put(bone: number, q: Readonly<Q>, o: Readonly<V>, fat = 1, axis: P = AHEAD): void {
		const m = this.matrices;
		const at = bone * 16;
		const [x, y, z, w] = q;
		m[at] = 1 - 2 * (y * y + z * z);
		m[at + 1] = 2 * (x * y + w * z);
		m[at + 2] = 2 * (x * z - w * y);
		m[at + 3] = 0;
		m[at + 4] = 2 * (x * y - w * z);
		m[at + 5] = 1 - 2 * (x * x + z * z);
		m[at + 6] = 2 * (y * z + w * x);
		m[at + 7] = 0;
		m[at + 8] = 2 * (x * z + w * y);
		m[at + 9] = 2 * (y * z - w * x);
		m[at + 10] = 1 - 2 * (x * x + y * y);
		m[at + 11] = 0;
		if (fat !== 1) {
			// The turn, times (1 and so much more along the axis).
			turnBy(way, q, axis[0], axis[1], axis[2]);
			for (let c = 0; c < 3; c++) {
				const k = (fat - 1) * (axis[c] as number);
				for (let r = 0; r < 3; r++) m[at + c * 4 + r] = (m[at + c * 4 + r] as number) + (way[r] as number) * k;
			}
		}
		const [fx, fy, fz] = this.from[bone] as P;
		m[at + 12] = o.x - ((m[at] as number) * fx + (m[at + 4] as number) * fy + (m[at + 8] as number) * fz);
		m[at + 13] = o.y - ((m[at + 1] as number) * fx + (m[at + 5] as number) * fy + (m[at + 9] as number) * fz);
		m[at + 14] = o.z - ((m[at + 2] as number) * fx + (m[at + 6] as number) * fy + (m[at + 10] as number) * fz);
		m[at + 15] = 1;
	}
}

interface V {
	x: number;
	y: number;
	z: number;
}
const AHEAD: P = [0, 0, 1];
const ACROSS: P = [1, 0, 0];
// (What's worked with, so that posing one makes nothing.)
const swing: Q = [0, 0, 0, 1];
const upper: Q = [0, 0, 0, 1];
const lower: Q = [0, 0, 0, 1];
const end: Q = [0, 0, 0, 1];
const half: Q = [0, 0, 0, 1];
const way: P = [0, 0, 0];
const lies: P = [0, 0, 0];
const next: P = [0, 0, 0];
const moved: V = { x: 0, y: 0, z: 0 };
const jawAt: V = { x: 0, y: 0, z: 0 };
const drop: Q = [0, 0, 0, 1];

/** A skin's points as they're carried: three numbers each of where they were made, and four bones a point, with a share for each. */
export interface Carried {
	position: ArrayLike<number>;
	bone: ArrayLike<number>;
	weight: ArrayLike<number>;
}

/** Where point `i` of a skin is with the bones like that (the rig's own space). */
export function carriedPoint(skin: Carried, i: number, matrices: Readonly<Float32Array>, out: V): V {
	const x = skin.position[i * 3] as number;
	const y = skin.position[i * 3 + 1] as number;
	const z = skin.position[i * 3 + 2] as number;
	out.x = 0;
	out.y = 0;
	out.z = 0;
	for (let q = i * 4; q < i * 4 + 4; q++) {
		const w = skin.weight[q] as number;
		if (w === 0) continue;
		const at = (skin.bone[q] as number) * 16;
		const m = (k: number) => matrices[at + k] as number;
		out.x += w * (m(0) * x + m(4) * y + m(8) * z + m(12));
		out.y += w * (m(1) * x + m(5) * y + m(9) * z + m(13));
		out.z += w * (m(2) * x + m(6) * y + m(10) * z + m(14));
	}
	return out;
}
