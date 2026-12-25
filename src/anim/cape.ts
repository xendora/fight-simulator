import type { CapeCut } from "../content/fighters";
import type { Gear } from "../content/gear";
import type { Flesh } from "./flesh";
import { FIST, type Hand, WRIST } from "./hands";
import type { V } from "./ik";
import { type Joints, type Q, rotateBy } from "./skeleton";

/**
 * A cape: cloth laid over the shoulders, hanging and flowing behind the
 * hero. Purely visual and headless (no drawing here): a grid of points held
 * together by their spacing, pulled by gravity and by how the hero moves,
 * kept out of the hero's own body and (through the same clearance that
 * guards the body) out of the floor, walls and anything else solid. What's
 * drawn is a finer sheet laid by them (capeSheet.ts).
 */

export interface CapeSpec extends CapeCut {
	/** Its wearer's build (`HeroLook.bulk`): how broad and how deep the back it lies on is. */
	bulk: number;
	/** Which body that is (the gritty look's skin, if it isn't said). */
	flesh?: Flesh;
	/** What they wear on their arms and legs that it has to stay off (see `Gear.stands`). */
	clears?: Gear["stands"];
}

/** Where the body is drawn: its feet, its turn, and its size. */
export interface CapePlace {
	x: number;
	y: number;
	z: number;
	yaw: number;
	scale: number;
}

/** A ball the cloth can't pass into (part of the wearer's body), world space. */
export interface Ball extends V {
	r: number;
}

/** A limb the cloth can't pass through: from one joint to the next, world space, this thick at the first and at the second. */
export interface Rod {
	a: V;
	b: V;
	r: number;
	to: number;
}

export const CAPE_COLS = 7;
export const CAPE_ROWS = 9;
/** The cloth is this thick for keeping it off things, and for keeping it off its wearer (metres). */
export const CAPE_SKIN = 0.025;
const ON_THEM = 0.012;
/**
 * How far off things a point is kept, one after another for as long as it's still in one: pushed out of a wall it can
 * land in the car beside it, and between two things close together there isn't room for all of the first.
 */
const SKINS = [CAPE_SKIN, CAPE_SKIN * 0.98, CAPE_SKIN / 2, CAPE_SKIN / 4, 0.002] as const;
const GRAVITY = 16;
/** Share of its motion the cloth keeps each step (the rest is air drag). */
const DRAG = 0.975;
/** Faster than this (m/s) the air takes hold of it, more the faster it goes (1/s for each m/s over): it streams out behind. */
const FAST = 8;
const WIND = 0.9;
/**
 * Cloth doesn't fold flat: two of its points with one between them are never nearer than this share of the way from
 * one to the other through it, across it and down it. (With nothing against it, a corner somewhere in it was bent past
 * a right angle nine frames in ten, and a scarf hung with its edge folded back on itself all the way down.)
 */
const STIFF = { across: 0.86, down: 0.9 } as const;
/** How much of the way a point goes to where its neighbours corner to corner would have it, each time round. */
const SHEAR = 0.5;
/** Half the way from one shoulder to the other (metres, for an ordinary build). */
const JOINT = 0.19;
/** A place on its top edge: how far behind the line between the shoulders, and how high over it (metres, an ordinary body). */
interface On {
	back: number;
	up: number;
}
/** The back it lies on (metres, for an ordinary body), by its wearer's build. */
interface Lies {
	/** How wide its top edge is, as a share of the line between the shoulders, for a cape this wide. */
	wide: (width: number) => number;
	/** Where its top edge goes, so far out toward an end of it (0 to 1). */
	edge: (out: number, spec: Readonly<CapeSpec>) => On;
	/** How deep their back is behind that line at the shoulders and at the hips, and how wide (half of it). */
	deep: (bulk: number) => readonly [number, number];
	half: (bulk: number) => readonly [number, number];
	/** How square it is across: an oval, or nearly flat with round corners. */
	flat: boolean;
	/** Over the line it's shallower, by so much for each metre, and there's none of it over `top`. */
	slopes: number;
	top: number;
	/** Each shoulder's own size; and each limb's at its two ends: upper arms, forearms, thighs and shins (by their build). */
	pad: number;
	limbs: Record<"arm" | "fore" | "thigh" | "shin", readonly [number, number]>;
}

/**
 * On the comic look's chest, a drum: round the back of the neck, to the top of a shoulder at each end, on the pad there, a
 * little behind the middle of it. (At the nape that's on top of their back as it's drawn, and out near the edge of it: any
 * lower or further in, and the cloth went down through their shoulders and came out of the middle of their back.)
 */
const NAPE = { up: 0.084, back: 0.13, half: 0.2 } as const;
const ENDS = { pad: 0.09, back: 0.045 } as const;
const round = (out: number, width: number) => {
	const x = (JOINT * width * out) / NAPE.half;
	return Math.max(ENDS.back, NAPE.back * Math.sqrt(Math.max(0, 1 - x * x)));
};
const ON_SHAPES: Lies = {
	wide: (width) => width,
	edge: (out, { bulk, width }) => {
		const aside = JOINT * (1 - width) * bulk;
		const end = Math.sqrt(Math.max(NAPE.up ** 2, (ENDS.pad ** 2 - round(1, width) ** 2) * bulk ** 2 - aside ** 2));
		return { back: round(out, width) * bulk, up: NAPE.up + (end - NAPE.up) * out * out };
	},
	deep: (bulk) => [0.13 * bulk, 0.124 * bulk],
	half: (bulk) => [NAPE.half * bulk, 0.168 * bulk],
	flat: false,
	slopes: 0.1,
	top: 0.075,
	pad: 0.084,
	limbs: { arm: [0.06, 0.06], fore: [0.055, 0.055], thigh: [0.081, 0.081], shin: [0.067, 0.067] },
};
/**
 * On the gritty look's skin: along under the edge of the yoke that's part of it, or of a hood's cloth, which goes over the
 * shoulders and down to hide it (`capeLine` in `src/paint/body/kit.ts` is this same line). Their backs are broad and
 * nearly flat, with the blades of the shoulders on them, and about as deep whatever their build.
 */
const WIDEST = 0.96;
const ON_SKIN: Lies = {
	wide: (width) => Math.min(width, WIDEST),
	edge: (out, { width }) => {
		// (It goes round as their back does, however wide it is.)
		const x = (out * Math.min(width, WIDEST)) / WIDEST;
		return { back: Math.max(0.058, 0.0985 * Math.max(0, 1 - x ** 8) ** (1 / 8)), up: 0.034 - 0.006 * out ** 8 };
	},
	deep: (bulk) => [0.109 + 0.021 * bulk, 0.109 + 0.021 * bulk],
	half: (bulk) => [0.215 * bulk, 0.19 * bulk],
	flat: true,
	slopes: 0.3,
	top: 0.075,
	pad: 0.09,
	limbs: { arm: [0.081, 0.06], fore: [0.073, 0.05], thigh: [0.095, 0.07], shin: [0.083, 0.05] },
};
const liesOn = (flesh: Flesh | undefined): Lies => (flesh === "shapes" ? ON_SHAPES : ON_SKIN);

/** Its top edge, at each of its columns: how far to the left of the middle of the shoulders, behind them and over them (metres, an ordinary body). */
export function topEdge(spec: Readonly<CapeSpec>, columns = CAPE_COLS): readonly (On & { side: number })[] {
	const on = liesOn(spec.flesh);
	return Array.from({ length: columns }, (_, c) => {
		// (From the left shoulder to the right.)
		const out = (2 * c) / (columns - 1) - 1;
		return { side: -JOINT * spec.bulk * on.wide(spec.width) * out, ...on.edge(Math.abs(out), spec) };
	});
}
/**
 * Keeping it down the back (see `offTrunk`; metres, for a body of ordinary size): where past the hips it may begin to
 * swing forward and how much for each metre, and the most it's moved at a time.
 */
const BEHIND = { seat: 0.06, swing: 0.5, most: 0.05 } as const;
/** Where a back begins to turn from the chest's way to the waist's (a share of the way from the shoulders to the belly), and has come round to the hips' (of the way from there to them). */
const TURN = { chest: 0.45, hips: 1.25 } as const;
/**
 * It doesn't go up over its wearer's own head (metres, an ordinary body): no higher over the line of their shoulders
 * than `up`, along their back (by their build); and with them on their feet it streams out behind them no higher than their shoulders
 * are, or it's level with the head of anyone leaning into a run or a blow: `down` lower for each metre back over the
 * shoulders, from `edge`, and past that a little lower the further out it is (`droop`), since a board lying level behind
 * them isn't cloth. How upright they are is from `lying`, not at all, to `standing`. Coming down feet first, faster than
 * `from` (m/s), it may go up behind them for each metre it's out, more for each m/s, up to `most`, since then the air
 * lifts it. (Seen from behind, as the player mostly sees it, one standing up any further hides its wearer's head.)
 */
const LID = {
	up: 0.11,
	edge: 0.165,
	down: 0.8,
	droop: 0.24,
	from: 5,
	fall: 0.08,
	most: 0.4,
	lying: 0.35,
	standing: 0.7,
} as const;
/** It gives, but not much: no point of it is ever further from where its column is pinned than the cloth between them, and so much more. */
const GIVE = 1.03;
/** Its end in their fist (see `Cape.held`): how far apart its points are there, bunched (metres, an ordinary body). */
const BUNCHED = 0.009;
/**
 * A light wind, the same for everyone out there and the way it takes the rain (see `RAIN.wind`), so that a cape is never a
 * board: how hard it pushes (m/s², next to gravity's), coming and going, and the ripples it sends down the cloth, in and
 * out from the back, more the nearer the hem. How often is in radians a second.
 */
const BREEZE = { x: 0.92, z: 0.39, push: 1.2, gust: 0.8, ripple: 1.1, often: 4.3, along: 0.75, across: 0.35 } as const;
/**
 * What's drawn between its points has to be kept off things as they are, but only where it can be in one: where a point
 * at some corner is this near (metres, more than half the way from corner to corner) to their body or to something solid.
 */
const NEAR = { them: 0.05, things: 0.13 } as const;
/** It's moved in steps of no more than this (seconds), as many as make up the frame, up to so many. */
const STEP = 1 / 120;
const MOST_STEPS = 5;
const ROUNDS = 5;

/** What the cloth lies on and collides with this frame, worked out from the drawn body. */
export interface CapeInputs {
	left: V;
	right: V;
	/** Unit vectors pointing out of the wearer's back, world space: at the chest, the waist and the hips. */
	back: V;
	waist: V;
	low: V;
	/** With the middle of the shoulders, the line their back bends along. */
	belly: V;
	hips: V;
	/** The head, the neck, each shoulder and each fist. */
	balls: Ball[];
	/** Each arm's two halves, and each leg's. */
	rods: Rod[];
	/** Which body it is, and what's worn on it. */
	flesh: Flesh;
	clears: Gear["stands"];
}

const v = (): V => ({ x: 0, y: 0, z: 0 });

export function newCapeInputs(flesh: Flesh = "skin", clears?: Gear["stands"]): CapeInputs {
	return {
		flesh,
		clears,
		left: v(),
		right: v(),
		back: v(),
		waist: v(),
		low: v(),
		belly: v(),
		hips: v(),
		balls: Array.from({ length: BALLS }, () => ({ ...v(), r: 0 })),
		rods: Array.from({ length: RODS }, () => ({ a: v(), b: v(), r: 0, to: 0 })),
	};
}
const BALLS = 8;
const RODS = 8;
const NOTHING = [0, 0] as const;

/** What the fingers of a hand are as a ball: how far on from the wrist, how far out of the palm, and how big round. */
type Fingers = readonly [on: number, off: number, radius: number];
/** Closed (that's the fist itself), round something, and flat. */
const FINGERS: readonly [Fingers, Fingers, Fingers] = [
	[WRIST, 0, FIST],
	[0.13, 0.045, 0.042],
	[0.135, 0, 0.04],
];
const tips = v();
function fingersOf(open: number): Fingers {
	const at = open < 1 ? 0 : 1;
	const [a, b] = [FINGERS[at] as Fingers, FINGERS[at + 1] as Fingers];
	const t = open - at;
	return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/**
 * From the body as drawn (joints in the rig's own space, and where the rig
 * is placed), where the cape hangs from and what it must stay out of.
 */
export function capeInputs(j: Readonly<Joints>, place: Readonly<CapePlace>, bulk: number, out: CapeInputs): CapeInputs {
	const c = Math.cos(place.yaw);
	const s = Math.sin(place.yaw);
	const k = place.scale;
	const world = (p: Readonly<V>, o: V) => {
		o.x = place.x + (p.x * c + p.z * s) * k;
		o.y = place.y + p.y * k;
		o.z = place.z + (-p.x * s + p.z * c) * k;
	};
	world(j.shoulderL, out.left);
	world(j.shoulderR, out.right);
	world(j.abs, out.belly);
	world(j.pelvis, out.hips);
	// Out of the back: each part's own backward direction, turned into the world.
	const behind = (q: Readonly<Q>, o: V) => {
		rotateBy(q, 0, 0, -1, o);
		const { x, z } = o;
		o.x = x * c + z * s;
		o.z = -x * s + z * c;
	};
	behind(j.qChest, out.back);
	behind(j.qSpine, out.waist);
	behind(j.qPelvis, out.low);
	const ball = (i: number, p: Readonly<V>, r: number) => {
		const b = out.balls[i] as Ball;
		world(p, b);
		b.r = r * k;
	};
	const { pad, limbs } = liesOn(out.flesh);
	ball(0, j.head, 0.14);
	ball(1, j.neck, 0.06 * bulk);
	ball(2, j.shoulderL, pad * bulk);
	ball(3, j.shoulderR, pad * bulk);
	ball(4, j.fistL, FIST * bulk);
	ball(5, j.fistR, FIST * bulk);
	// (And its fingers, open.)
	const fingers = (i: number, elbow: Readonly<V>, fore: Readonly<V>, { open, turn }: Readonly<Hand>) => {
		const [on, off, r] = fingersOf(open);
		const back = (WRIST * bulk) / (Math.hypot(fore.x - elbow.x, fore.y - elbow.y, fore.z - elbow.z) || 1);
		rotateBy(turn, 0, on * bulk, off * bulk, tips);
		tips.x += fore.x - (fore.x - elbow.x) * back;
		tips.y += fore.y - (fore.y - elbow.y) * back;
		tips.z += fore.z - (fore.z - elbow.z) * back;
		ball(i, tips, r * bulk);
	};
	fingers(6, j.elbowL, j.foreL, j.hands[0]);
	fingers(7, j.elbowR, j.foreR, j.hands[1]);
	const rod = (
		i: number,
		a: Readonly<V>,
		b: Readonly<V>,
		[r, to]: readonly [number, number],
		[worn, end]: readonly [number, number] = NOTHING,
	) => {
		const o = out.rods[i] as Rod;
		world(a, o.a);
		world(b, o.b);
		o.r = Math.max(r * bulk, worn) * k;
		o.to = Math.max(to * bulk, end) * k;
	};
	rod(0, j.shoulderL, j.elbowL, limbs.arm);
	rod(1, j.shoulderR, j.elbowR, limbs.arm);
	rod(2, j.elbowL, j.foreL, limbs.fore, out.clears?.fore);
	rod(3, j.elbowR, j.foreR, limbs.fore, out.clears?.fore);
	rod(4, j.hipL, j.kneeL, limbs.thigh);
	rod(5, j.hipR, j.kneeR, limbs.thigh);
	rod(6, j.kneeL, j.ankleL, limbs.shin, out.clears?.shin);
	rod(7, j.kneeR, j.ankleR, limbs.shin, out.clears?.shin);
	return out;
}

/** The same as numbers in a row (so that a frame's steps can go from the last frame's to this one's): where each thing starts. */
const AT = {
	left: 0,
	right: 3,
	back: 6,
	waist: 9,
	low: 12,
	belly: 15,
	hips: 18,
	balls: 21,
	rods: 21 + BALLS * 3,
} as const;
const ALL = AT.rods + RODS * 6;

function pack(inp: Readonly<CapeInputs>, to: Float32Array): void {
	const put = (o: number, p: Readonly<V>) => {
		to[o] = p.x;
		to[o + 1] = p.y;
		to[o + 2] = p.z;
	};
	put(AT.left, inp.left);
	put(AT.right, inp.right);
	put(AT.back, inp.back);
	put(AT.waist, inp.waist);
	put(AT.low, inp.low);
	put(AT.belly, inp.belly);
	put(AT.hips, inp.hips);
	for (let i = 0; i < BALLS; i++) put(AT.balls + i * 3, inp.balls[i] as Ball);
	for (let i = 0; i < RODS; i++) {
		put(AT.rods + i * 6, (inp.rods[i] as Rod).a);
		put(AT.rods + i * 6 + 3, (inp.rods[i] as Rod).b);
	}
}

/** Moves a point out of anything solid; returns whether it moved it (see Clearance.pushOut). */
export type KeepOut = (p: V, radius: number, out: V, toward?: Readonly<V>) => boolean;

/** Pairs of its points (each a place in `points`), and how far apart the two of each are (metres, an ordinary body). */
class Pairs {
	readonly a: number[] = [];
	readonly b: number[] = [];
	readonly far: number[] = [];

	add(a: number, b: number, far: number): void {
		this.a.push(a * 3);
		this.b.push(b * 3);
		this.far.push(far);
	}
}

/** How far out of anything solid its way out of things is (metres). */
const OUT_BY = 0.01;

/** Its top edge's points don't move of themselves: they go where the shoulders do. */
const PINNED = CAPE_COLS * 3;
/** Where the points of its hem start. */
const HEM = CAPE_COLS * (CAPE_ROWS - 1) * 3;

export class Cape {
	/** The cloth's points, row by row from the shoulders down: x, y, z each. */
	readonly points = new Float32Array(CAPE_COLS * CAPE_ROWS * 3);
	private readonly before = new Float32Array(CAPE_COLS * CAPE_ROWS * 3);
	private started = false;
	/** How long its last step was (seconds). */
	private stepped = STEP;
	/** How long the wind has been blowing (seconds). */
	private blown = 0;
	/** How fast its wearer is going down feet first (m/s, evened out), and how far up it may go for that (see `LID`). */
	private fall = 0;
	private lift = 0;
	/** The body it was on at the end of the last frame, the one it's on now, and (while it's moved on) in between. */
	private readonly was = new Float32Array(ALL);
	private readonly is = new Float32Array(ALL);
	private readonly on = new Float32Array(ALL);
	private readonly ballR = new Float32Array(BALLS);
	/** A limb's thickness at its first joint and at its second, two numbers each. */
	private readonly rodR = new Float32Array(RODS * 2);
	private scale = 1;
	private readonly p: V = v();
	private readonly push: V = v();
	/** Open space, by its wearer (which way out of a thing is out): just behind their shoulders. */
	readonly open: V = v();
	/** Which of its points are on their wearer, or nearly (1), and up against something solid, or nearly (2): see `NEAR`. */
	readonly against = new Uint8Array(CAPE_COLS * CAPE_ROWS);
	private readonly one = new Float32Array(3);
	/** Its hem in their fist (a scarf about to be lashed out: see scarf.ts): where that is, and how far it has been taken into it (0: it hangs, to 1). */
	readonly held = { x: 0, y: 0, z: 0, much: 0 };
	private readonly handWas = { x: 0, y: 0, z: 0 };
	/** The back it lies on: its top edge, at each column, and how deep and how wide that back is. */
	private readonly lies: Lies;
	private readonly top: ReturnType<typeof topEdge>;
	private readonly deep: readonly [number, number];
	private readonly half: readonly [number, number];
	/** Spacing down the cloth and across each row (standard body; scaled by the wearer's size). */
	private readonly down: number;
	private readonly across: number[];
	/** Neighbours down it and across it; corner to corner; those with one between them; and each with the top of its column. */
	private readonly links = new Pairs();
	private readonly corners = new Pairs();
	private readonly bends = new Pairs();
	private readonly tethers = new Pairs();

	constructor(readonly spec: CapeSpec) {
		// (Its hem needn't be level: all of it hangs, and it's what's drawn of it that's cut: see `CapeSheet`.)
		this.down = spec.length / (CAPE_ROWS - 1);
		this.lies = liesOn(spec.flesh);
		this.top = topEdge(spec);
		this.deep = this.lies.deep(spec.bulk);
		this.half = this.lies.half(spec.bulk);
		this.across = [];
		for (let r = 0; r < CAPE_ROWS; r++) this.across.push(this.wideAt(r / (CAPE_ROWS - 1)) / (CAPE_COLS - 1));
		for (let r = 1; r < CAPE_ROWS; r++) {
			const wide = this.across[r] as number;
			const corner = Math.hypot(this.down, ((this.across[r - 1] as number) + wide) / 2);
			for (let c = 0; c < CAPE_COLS; c++) {
				const i = r * CAPE_COLS + c;
				this.links.add(i - CAPE_COLS, i, this.down);
				if (c > 0) this.links.add(i - 1, i, wide);
				if (c > 0 && r > 1) this.corners.add(i - CAPE_COLS - 1, i, corner);
				if (c < CAPE_COLS - 1 && r > 1) this.corners.add(i - CAPE_COLS + 1, i, corner);
				if (c > 1) this.bends.add(i - 2, i, 2 * wide * STIFF.across);
				if (r > 1) this.bends.add(i - 2 * CAPE_COLS, i, 2 * this.down * STIFF.down);
				const aside = (c - (CAPE_COLS - 1) / 2) * (wide - (this.across[0] as number));
				if (r > 1) this.tethers.add(c, i, GIVE * Math.hypot(r * this.down, aside));
			}
		}
	}

	/** How wide it is this far down it (0 to 1; metres, an ordinary body). */
	wideAt(down: number): number {
		const { bulk, width, flare } = this.spec;
		const top = this.lies.wide(width);
		return 2 * JOINT * bulk * (top + (width * flare - top) * down);
	}

	/** Forget where the cloth was: the next step hangs it afresh from wherever the wearer now is. */
	reset(): void {
		this.started = false;
	}

	/**
	 * Move the cloth on by `dt` seconds (0 leaves it where it is).
	 * @param keepOut moves a point out of the floor, walls and props (it has the last word)
	 */
	step(dt: number, inp: Readonly<CapeInputs>, scale: number, keepOut?: KeepOut): void {
		const { points: pts, was, is, on } = this;
		this.scale = scale;
		for (let i = 0; i < BALLS; i++) this.ballR[i] = (inp.balls[i] as Ball).r;
		for (let i = 0; i < RODS; i++) {
			this.rodR[i * 2] = (inp.rods[i] as Rod).r;
			this.rodR[i * 2 + 1] = (inp.rods[i] as Rod).to;
		}
		pack(inp, is);
		// A fresh cape, or the wearer has jumped somewhere else entirely: hang it afresh.
		const far = Math.hypot(
			(is[0] as number) - (was[0] as number),
			(is[1] as number) - (was[1] as number),
			(is[2] as number) - (was[2] as number),
		);
		if (!this.started || far > 3) {
			was.set(is);
			on.set(is);
			this.trunk();
			this.hang();
			this.started = true;
			this.fall = 0;
		}
		// Open space for the keep-out: just behind the shoulders (where the cape hangs from).
		this.open.x = (inp.left.x + inp.right.x) / 2;
		this.open.y = (inp.left.y + inp.right.y) / 2;
		this.open.z = (inp.left.z + inp.right.z) / 2;
		if (keepOut) this.wayOut(inp, keepOut);
		const steps = dt > 0 ? Math.min(MOST_STEPS, Math.max(1, Math.ceil(dt / STEP - 0.01))) : 0;
		const h = steps > 0 ? Math.min(STEP, dt / steps) : 0;
		if (dt > 0) {
			// (Down their back: from between the shoulders to the hips.)
			const t = this.t;
			const speed =
				(((is[0] as number) + (is[3] as number) - (was[0] as number) - (was[3] as number)) * t.ax +
					((is[1] as number) + (is[4] as number) - (was[1] as number) - (was[4] as number)) * t.ay +
					((is[2] as number) + (is[5] as number) - (was[2] as number) - (was[5] as number)) * t.az) /
				(2 * dt);
			this.fall += (speed - this.fall) * Math.min(1, dt / 0.08);
			this.lift = Math.min(LID.most, LID.fall * Math.max(0, this.fall - LID.from));
		}
		for (let n = 1; n <= steps; n++) {
			// (From where the body was to where it is, a part of the way each step: a fast arm goes past the cloth in one.)
			for (let i = 0; i < ALL; i++) on[i] = (was[i] as number) + (((is[i] as number) - (was[i] as number)) * n) / steps;
			this.trunk();
			this.fly(h);
			this.pin();
			this.nearby();
			for (let round = 0; round < ROUNDS; round++) {
				if (round % 2 === 0) this.apart(this.tethers, 1, "most");
				this.apart(this.links, 1, "just");
				this.apart(this.corners, SHEAR, "just");
				this.apart(this.bends, 1, "least");
				for (let i = PINNED; i < pts.length; i += 3) this.keepOff(pts, i, ON_THEM);
				if (this.held.much > 0) this.inHand(n / steps);
			}
			if (keepOut) this.offSolids(keepOut);
		}
		if (steps === 0) {
			on.set(is);
			this.trunk();
			this.pin();
		}
		// (For the sheet that's laid by it.)
		this.nearby();
		this.feel(keepOut);
		was.set(is);
		this.handWas.x = this.held.x;
		this.handWas.y = this.held.y;
		this.handWas.z = this.held.z;
	}

	/**
	 * Swung up into the edge of a floor, their shoulders can be in it, if only just: then the way out's by the nearest place
	 * to them that isn't, or by the first of their waist and their hips that has one. (All of the cape was put in there with them.)
	 */
	private wayOut(inp: Readonly<CapeInputs>, keepOut: KeepOut): void {
		const { open, p, push } = this;
		if (!keepOut(open, 0, push)) return;
		for (const from of [open, inp.waist, inp.hips]) {
			p.x = from.x;
			p.y = from.y;
			p.z = from.z;
			for (let n = 0; n < 4; n++) {
				if (!keepOut(p, OUT_BY, push)) {
					open.x = p.x;
					open.y = p.y;
					open.z = p.z;
					return;
				}
				p.x += push.x * 1.01;
				p.y += push.y * 1.01;
				p.z += push.z * 1.01;
			}
		}
	}

	/** Its hem in their hand, bunched up in it: `at` is how much of the way that has come since the last frame (0 to 1). */
	private inHand(at: number): void {
		const { points: pts, held, handWas, scale, t } = this;
		const wide = Math.sqrt(t.sx * t.sx + t.sy * t.sy + t.sz * t.sz) || 1;
		const x = handWas.x + (held.x - handWas.x) * at;
		const y = handWas.y + (held.y - handWas.y) * at;
		const z = handWas.z + (held.z - handWas.z) * at;
		for (let c = 0; c < CAPE_COLS; c++) {
			const i = HEM + c * 3;
			const side = (((CAPE_COLS - 1) / 2 - c) * BUNCHED * scale) / wide;
			pts[i] = (pts[i] as number) + (x + t.sx * side - (pts[i] as number)) * held.much;
			pts[i + 1] = (pts[i + 1] as number) + (y + t.sy * side - (pts[i + 1] as number)) * held.much;
			pts[i + 2] = (pts[i + 2] as number) + (z + t.sz * side - (pts[i + 2] as number)) * held.much;
		}
	}

	private feel(keepOut?: KeepOut): void {
		const { points: pts, against, one, p, push, open } = this;
		for (let n = 0; n < against.length; n++) {
			p.x = one[0] = pts[n * 3] as number;
			p.y = one[1] = pts[n * 3 + 1] as number;
			p.z = one[2] = pts[n * 3 + 2] as number;
			const them = this.keepOff(one, 0, ON_THEM + NEAR.them);
			against[n] = (them ? 1 : 0) | (keepOut?.(p, NEAR.things * this.scale, push, open) ? 2 : 0);
		}
	}

	/** Carry on moving, drift down, and go with the wind. */
	private fly(h: number): void {
		const { points: pts, before: was, on } = this;
		this.blown += h;
		// (Where the wearer stands is when a gust gets to them: the two of them don't blow about together.)
		const gust =
			0.55 +
			0.45 * Math.sin(this.blown * BREEZE.gust - ((on[0] as number) * BREEZE.x + (on[2] as number) * BREEZE.z) * 0.4);
		// (What it did in the last step, at this one's length.)
		const again = h / this.stepped;
		this.stepped = h;
		const drag = DRAG ** (h / STEP) * again;
		const fall = h * h;
		for (let i = PINNED; i < pts.length; i += 3) {
			const x = pts[i] as number;
			const y = pts[i + 1] as number;
			const z = pts[i + 2] as number;
			const mx = x - (was[i] as number);
			const my = y - (was[i + 1] as number);
			const mz = z - (was[i + 2] as number);
			const speed = (Math.sqrt(mx * mx + my * my + mz * mz) * again) / h;
			const keep = speed > FAST ? drag / (1 + (speed - FAST) * WIND * h) : drag;
			const row = Math.floor(i / PINNED);
			const col = (i / 3) % CAPE_COLS;
			const wave = Math.sin(this.blown * BREEZE.often - row * BREEZE.along + col * BREEZE.across);
			const ripple = (BREEZE.ripple * gust * wave * row) / (CAPE_ROWS - 1);
			was[i] = x;
			was[i + 1] = y;
			was[i + 2] = z;
			pts[i] = x + mx * keep + (BREEZE.x * BREEZE.push * gust + (on[AT.back] as number) * ripple) * fall;
			pts[i + 1] = y + my * keep + ((on[AT.back + 1] as number) * ripple - GRAVITY) * fall;
			pts[i + 2] = z + mz * keep + (BREEZE.z * BREEZE.push * gust + (on[AT.back + 2] as number) * ripple) * fall;
		}
	}

	/** Its top edge lies round the back of the neck, from the top of one shoulder to the other. */
	private pin(): void {
		const { points: pts, on, scale, t } = this;
		const wide = 2 * JOINT * this.spec.bulk;
		for (let c = 0; c < CAPE_COLS; c++) {
			const at = this.top[c] as (typeof this.top)[number];
			const side = at.side / wide;
			const back = at.back * scale;
			const up = at.up * scale;
			const i = c * 3;
			pts[i] = t.x + t.sx * side + (on[AT.back] as number) * back - t.ax * up;
			pts[i + 1] = t.y + t.sy * side + (on[AT.back + 1] as number) * back - t.ay * up;
			pts[i + 2] = t.z + t.sz * side + (on[AT.back + 2] as number) * back - t.az * up;
		}
	}

	/** Hang straight down behind the back, at rest. */
	private hang(): void {
		this.pin();
		const { points: pts, on, scale, t } = this;
		const wide = Math.sqrt(t.sx * t.sx + t.sz * t.sz) || 1;
		const middle = this.top[(CAPE_COLS - 1) / 2] as On;
		const clear = (this.deep[0] - middle.back + ON_THEM) * scale;
		for (let r = 1; r < CAPE_ROWS; r++) {
			for (let c = 0; c < CAPE_COLS; c++) {
				const i = (r * CAPE_COLS + c) * 3;
				const top = c * 3;
				const spread = (0.5 - c / (CAPE_COLS - 1)) * (CAPE_COLS - 1) * scale;
				const more = spread * ((this.across[r] as number) - (this.across[0] as number));
				pts[i] = (pts[top] as number) + (t.sx / wide) * more + (on[AT.back] as number) * (clear + 0.01 * r);
				pts[i + 1] = (pts[top + 1] as number) - this.down * r * scale;
				pts[i + 2] = (pts[top + 2] as number) + (t.sz / wide) * more + (on[AT.back + 2] as number) * (clear + 0.01 * r);
			}
		}
		this.before.set(pts);
	}

	/** Each pair of points as far apart as they go (or no nearer than that, or no further), this much of the way there. */
	private apart(pairs: Pairs, give: number, how: "just" | "least" | "most"): void {
		const { points: pts, scale } = this;
		const { a, b, far } = pairs;
		for (let n = 0; n < a.length; n++) {
			const i = a[n] as number;
			const k = b[n] as number;
			const dx = (pts[k] as number) - (pts[i] as number);
			const dy = (pts[k + 1] as number) - (pts[i + 1] as number);
			const dz = (pts[k + 2] as number) - (pts[i + 2] as number);
			const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
			const want = (far[n] as number) * scale;
			if ((how === "least" && d >= want) || (how === "most" && d <= want)) continue;
			const off = (give * (d - want)) / d;
			// (A pinned point doesn't give; the other takes all of it.)
			const one = i < PINNED ? 0 : off / 2;
			const other = off - one;
			pts[i] = (pts[i] as number) + dx * one;
			pts[i + 1] = (pts[i + 1] as number) + dy * one;
			pts[i + 2] = (pts[i + 2] as number) + dz * one;
			pts[k] = (pts[k] as number) - dx * other;
			pts[k + 1] = (pts[k + 1] as number) - dy * other;
			pts[k + 2] = (pts[k + 2] as number) - dz * other;
		}
	}

	/** The line their back bends along, as it is this step: worked out once, for every point's sake. */
	private readonly t = {
		// Between the shoulders, and along them (from the right to the left, all of the way).
		x: 0,
		y: 0,
		z: 0,
		sx: 0,
		sy: 0,
		sz: 0,
		// Down to the belly, and on to the hips: which way, and how far.
		ax: 0,
		ay: -1,
		az: 0,
		upper: 1,
		bx: 0,
		by: -1,
		bz: 0,
		lower: 1,
	};

	/** How much they're on their feet (0 to 1). */
	private stands = 1;

	private trunk(): void {
		const { on, t } = this;
		t.x = ((on[0] as number) + (on[3] as number)) / 2;
		t.y = ((on[1] as number) + (on[4] as number)) / 2;
		t.z = ((on[2] as number) + (on[5] as number)) / 2;
		t.sx = (on[0] as number) - (on[3] as number);
		t.sy = (on[1] as number) - (on[4] as number);
		t.sz = (on[2] as number) - (on[5] as number);
		let x = (on[AT.belly] as number) - t.x;
		let y = (on[AT.belly + 1] as number) - t.y;
		let z = (on[AT.belly + 2] as number) - t.z;
		t.upper = Math.sqrt(x * x + y * y + z * z) || 1;
		t.ax = x / t.upper;
		t.ay = y / t.upper;
		t.az = z / t.upper;
		this.stands = Math.min(1, Math.max(0, (-t.ay - LID.lying) / (LID.standing - LID.lying)));
		x = (on[AT.hips] as number) - (on[AT.belly] as number);
		y = (on[AT.hips + 1] as number) - (on[AT.belly + 1] as number);
		z = (on[AT.hips + 2] as number) - (on[AT.belly + 2] as number);
		t.lower = Math.sqrt(x * x + y * y + z * z) || 1;
		t.bx = x / t.lower;
		t.by = y / t.lower;
		t.bz = z / t.lower;
	}

	/** Which of the wearer's ends and limbs are anywhere near it (arms held up in front of them never are). */
	private readonly balls: number[] = [];
	private readonly rods: number[] = [];

	private nearby(): void {
		const { points: pts, on, ballR, rodR, balls, rods } = this;
		let [x0, y0, z0] = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY];
		let [x1, y1, z1] = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY];
		for (let i = 0; i < pts.length; i += 3) {
			const x = pts[i] as number;
			const y = pts[i + 1] as number;
			const z = pts[i + 2] as number;
			if (x < x0) x0 = x;
			if (x > x1) x1 = x;
			if (y < y0) y0 = y;
			if (y > y1) y1 = y;
			if (z < z0) z0 = z;
			if (z > z1) z1 = z;
		}
		// (Its folds, and as far as it may be moved this step.)
		const near = (a: number, b: number, r: number) => {
			const far = r + 0.12;
			const apart = (o: number, low: number, high: number) => {
				const one = on[a + o] as number;
				const other = on[b + o] as number;
				return Math.max(one, other) < low - far || Math.min(one, other) > high + far;
			};
			return !apart(0, x0, x1) && !apart(1, y0, y1) && !apart(2, z0, z1);
		};
		balls.length = 0;
		rods.length = 0;
		for (let n = 0; n < BALLS; n++) if (near(AT.balls + n * 3, AT.balls + n * 3, ballR[n] as number)) balls.push(n);
		for (let n = 0; n < RODS; n++) {
			const r = Math.max(rodR[n * 2] as number, rodR[n * 2 + 1] as number);
			if (near(AT.rods + n * 6, AT.rods + n * 6 + 3, r)) rods.push(n);
		}
	}

	/** One point (of the cloth, or of the sheet drawn from it) out of the wearer's own body, by this much; whether that moved it. */
	keepOff(pts: Float32Array, i: number, skin: number): boolean {
		const x = pts[i];
		const y = pts[i + 1];
		const z = pts[i + 2];
		this.under(pts, i);
		this.offTrunk(pts, i, skin);
		this.offRods(pts, i, skin);
		this.offBalls(pts, i, skin);
		return pts[i] !== x || pts[i + 1] !== y || pts[i + 2] !== z;
	}

	/** No higher than their shoulders, with them on their feet (see `LID`). */
	private under(pts: Float32Array, i: number): void {
		const { on, t, scale, stands } = this;
		if (stands <= 0) return;
		const x = on[AT.back] as number;
		const z = on[AT.back + 2] as number;
		const level = Math.sqrt(x * x + z * z) || 1;
		const out = (((pts[i] as number) - t.x) * x + ((pts[i + 2] as number) - t.z) * z) / level;
		const behind = Math.max(0, out);
		const most = Math.max(LID.edge * this.spec.bulk * scale - LID.down * behind, 0) + (this.lift - LID.droop) * behind;
		const over = (pts[i + 1] as number) - t.y;
		if (over > most) pts[i + 1] = (pts[i + 1] as number) - Math.min(BEHIND.most * scale, over - most) * stands;
	}

	/**
	 * Behind their back, as it bends and twists: a tube along the line from between the shoulders through the belly to
	 * the hips, oval across, each part of it facing somewhere from the chest's way to the hips'. Thrown forward (a dodge
	 * backward, a hard stop), a cape comes round a side; it doesn't go in at the neck and hang down the chest, nor up
	 * over the head. Past the hips it may swing forward again, further the lower it is.
	 */
	private offTrunk(pts: Float32Array, i: number, skin: number): void {
		const { on, scale, t, lies } = this;
		const { bulk } = this.spec;
		let x = (pts[i] as number) - t.x;
		let y = (pts[i + 1] as number) - t.y;
		let z = (pts[i + 2] as number) - t.z;
		// How far down it is, which part of them that's beside, and which way that part's back is.
		let along = x * t.ax + y * t.ay + z * t.az;
		let from: number = AT.back;
		let to: number = AT.waist;
		let turn: number;
		let u: number;
		let past = 0;
		let over = 0;
		if (along <= t.upper) {
			over = Math.max(0, -along);
			turn = Math.max(0, (along / t.upper - TURN.chest) / (1 - TURN.chest));
			u = Math.max(0, along) / (t.upper + t.lower);
			x -= t.ax * along;
			y -= t.ay * along;
			z -= t.az * along;
		} else {
			x -= t.ax * t.upper;
			y -= t.ay * t.upper;
			z -= t.az * t.upper;
			along = Math.max(0, x * t.bx + y * t.by + z * t.bz);
			from = AT.waist;
			to = AT.low;
			turn = Math.min(1, along / (t.lower * TURN.hips));
			u = Math.min(1, (t.upper + along) / (t.upper + t.lower));
			past = Math.max(0, along - t.lower - BEHIND.seat * scale);
			x -= t.bx * along;
			y -= t.by * along;
			z -= t.bz * along;
		}
		let nx = (on[from] as number) + ((on[to] as number) - (on[from] as number)) * turn;
		let ny = (on[from + 1] as number) + ((on[to + 1] as number) - (on[from + 1] as number)) * turn;
		let nz = (on[from + 2] as number) + ((on[to + 2] as number) - (on[from + 2] as number)) * turn;
		const n = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
		nx /= n;
		ny /= n;
		nz /= n;
		const off = x * nx + y * ny + z * nz;
		if (over > 0) {
			const k = Math.min(BEHIND.most * scale, over - LID.up * bulk * scale - this.lift * Math.max(0, off));
			if (k > 0) {
				pts[i] = (pts[i] as number) + t.ax * k;
				pts[i + 1] = (pts[i + 1] as number) + t.ay * k;
				pts[i + 2] = (pts[i + 2] as number) + t.az * k;
				over -= k;
			}
			// (Over the top of the shoulders, there's only the neck: see `offBalls`.)
			if (over > lies.top * scale + skin) return;
		}
		const half = (this.half[0] + (this.half[1] - this.half[0]) * u) * scale + skin;
		const aside = Math.max(0, x * x + y * y + z * z - off * off) / (half * half);
		if (aside >= 1) return;
		const deep = (this.deep[0] + (this.deep[1] - this.deep[0]) * u) * scale - lies.slopes * over * bulk + skin;
		const round = lies.flat ? Math.sqrt(Math.sqrt(1 - aside * aside)) : Math.sqrt(1 - aside);
		const short = deep * round - past * BEHIND.swing - off;
		if (short <= 0) return;
		const k = Math.min(BEHIND.most * scale, short);
		pts[i] = (pts[i] as number) + nx * k;
		pts[i + 1] = (pts[i + 1] as number) + ny * k;
		pts[i + 2] = (pts[i + 2] as number) + nz * k;
	}

	/** Out of the balls the wearer's ends are made of: the head, the neck, the shoulders and the fists. */
	private offBalls(pts: Float32Array, i: number, skin: number): void {
		const { on, ballR } = this;
		for (const n of this.balls) {
			const o = AT.balls + n * 3;
			const dx = (pts[i] as number) - (on[o] as number);
			const dy = (pts[i + 1] as number) - (on[o + 1] as number);
			const dz = (pts[i + 2] as number) - (on[o + 2] as number);
			const reach = (ballR[n] as number) + skin;
			const d2 = dx * dx + dy * dy + dz * dz;
			if (d2 >= reach * reach) continue;
			const d = Math.sqrt(d2);
			if (d < 1e-6) {
				// Dead centre: out through the back.
				pts[i] = (on[o] as number) + (on[AT.back] as number) * reach;
				pts[i + 1] = (on[o + 1] as number) + (on[AT.back + 1] as number) * reach;
				pts[i + 2] = (on[o + 2] as number) + (on[AT.back + 2] as number) * reach;
				continue;
			}
			const k = reach / d;
			pts[i] = (on[o] as number) + dx * k;
			pts[i + 1] = (on[o + 1] as number) + dy * k;
			pts[i + 2] = (on[o + 2] as number) + dz * k;
		}
	}

	/**
	 * Outside the wearer's arms and legs. One that has gone back behind them has the cloth over it: a point between it
	 * and their back comes out round it, not in at them (or the arm would stick out through the cloth).
	 */
	private offRods(pts: Float32Array, i: number, skin: number): void {
		const { on, rodR, scale } = this;
		for (const n of this.rods) {
			const o = AT.rods + n * 6;
			const ax = on[o] as number;
			const ay = on[o + 1] as number;
			const az = on[o + 2] as number;
			const lx = (on[o + 3] as number) - ax;
			const ly = (on[o + 4] as number) - ay;
			const lz = (on[o + 5] as number) - az;
			const px = (pts[i] as number) - ax;
			const py = (pts[i + 1] as number) - ay;
			const pz = (pts[i + 2] as number) - az;
			const along = Math.max(0, Math.min(1, (px * lx + py * ly + pz * lz) / (lx * lx + ly * ly + lz * lz || 1)));
			const dx = px - lx * along;
			const dy = py - ly * along;
			const dz = pz - lz * along;
			const r = rodR[n * 2] as number;
			const reach = r + ((rodR[n * 2 + 1] as number) - r) * along + skin;
			const d2 = dx * dx + dy * dy + dz * dz;
			if (d2 >= reach * reach) continue;
			const d = Math.sqrt(d2) || 1e-6;
			// Which side of it: out from their back, or in.
			const w = n < 4 ? AT.back : AT.low;
			const nx = on[w] as number;
			const ny = on[w + 1] as number;
			const nz = on[w + 2] as number;
			const out = dx * nx + dy * ny + dz * nz;
			if (out >= 0) {
				const k = reach / d - 1;
				pts[i] = (pts[i] as number) + dx * k;
				pts[i + 1] = (pts[i + 1] as number) + dy * k;
				pts[i + 2] = (pts[i + 2] as number) + dz * k;
				continue;
			}
			const k = Math.min(BEHIND.most * scale, Math.sqrt(Math.max(0, out * out - d2 + reach * reach)) - out);
			pts[i] = (pts[i] as number) + nx * k;
			pts[i + 1] = (pts[i + 1] as number) + ny * k;
			pts[i + 2] = (pts[i + 2] as number) + nz * k;
		}
	}

	/**
	 * Out of the floor, walls and props: nothing of the cape is ever inside anything solid. A point there's no room for
	 * anywhere near goes up against the one above it, which there is.
	 */
	private offSolids(keepOut: KeepOut): void {
		const { points: pts, before: was, p, push, open } = this;
		for (let i = 0; i < pts.length; i += 3) {
			p.x = pts[i] as number;
			p.y = pts[i + 1] as number;
			p.z = pts[i + 2] as number;
			let inside = keepOut(p, SKINS[0], push, open);
			if (!inside) continue;
			for (let k = 1; inside && k < SKINS.length; k++) {
				p.x += push.x;
				p.y += push.y;
				p.z += push.z;
				inside = keepOut(p, SKINS[k] as number, push, open);
			}
			const above = i - PINNED;
			pts[i] = !inside ? p.x : above < 0 ? open.x : (pts[above] as number);
			pts[i + 1] = !inside ? p.y : above < 0 ? open.y : (pts[above + 1] as number);
			pts[i + 2] = !inside ? p.z : above < 0 ? open.z : (pts[above + 2] as number);
			// It drags along what it touches rather than sliding freely.
			for (let a = 0; a < 3; a++)
				was[i + a] = (was[i + a] as number) + ((pts[i + a] as number) - (was[i + a] as number)) * 0.5;
		}
	}
}
