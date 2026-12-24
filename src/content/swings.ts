import * as maths from "../maths";
import { HOLD, PROP_SPECS, type PropKind } from "./props";

/**
 * Swinging what's been picked up: Punch, with something overhead (Kick throws it). A crate is broken over them, a
 * bench or a snapped-off post is swept round, and a car is brought down from overhead: which goes by what it is
 * (`PropSpec.swing`). Frames are ticks, distances metres, angles radians.
 */
export type SwingId = "over" | "round" | "down";

export interface SwingDef {
	/** What it's called. */
	name: string;
	/** How long each kind of thing takes: winding up, the frames it can land on, and getting over it. */
	startup: number;
	active: number;
	recovery: number;
	/** Landed, they're free after this share of the recovery. (Still holding it, it's back overhead first, whatever this says.) */
	landed: number;
	/** Everything's held on the contact for so many frames. */
	freeze: number;
	/** Whoever it hits: reeling on their feet for so many frames, or (null) sent flying at `off` m/s along the ground and `up`. */
	reels: number | null;
	off: number;
	up: number;
	/** Loose things in its way are shoved at this speed (m/s), and walls hit as by something going at `breaks` (0: they hold). */
	shove: number;
	breaks: number;
	/** How far down on them it comes (0 level, 1 straight down): the way it rocks whoever it hits. */
	onto: number;
}

export const SWINGS: Readonly<Record<SwingId, SwingDef>> = {
	// Broken over them: they're left reeling, for whatever comes next.
	over: {
		name: "Kindling",
		startup: 9,
		active: 7,
		recovery: 15,
		landed: 0.45,
		freeze: 8,
		reels: 28,
		off: 3,
		up: 0,
		shove: 4,
		// (It's the crate that breaks.)
		breaks: 0,
		onto: 0.75,
	},
	// Swept round at the height of their chest: under it, ducking.
	round: {
		name: "Clean Sweep",
		startup: 12,
		active: 9,
		recovery: 16,
		landed: 0.7,
		freeze: 8,
		reels: null,
		off: 11,
		up: 6,
		shove: 8,
		breaks: 9,
		onto: 0,
	},
	// Down on them from overhead, and left where it lands.
	down: {
		name: "Crash Landing",
		startup: 17,
		active: 8,
		recovery: 24,
		landed: 0.8,
		freeze: 11,
		reels: null,
		off: 10,
		up: 5,
		shove: 7,
		breaks: 14,
		onto: 0.45,
	},
};

export const SWUNG = {
	/** What it can take: a post bends double the third time it lands, and anything else is hit for this much itself (units of X). */
	post: 3,
	wear: 1.25,
	/** It touches someone at this distance from their body (metres). */
	touch: 0.01,
	/** Anything heavier than this in its way (kg) stops it dead; and it goes through so much of a wall, and no more. */
	stops: 300,
	holes: 4,
	/** Behind a guard: how long they're held there (frames), and shoved back (m/s) by something light and something heavy. */
	guard: 18,
	shoved: [4, 9] as const,
} as const;

/** The heavier it is the longer it takes: something as light as a crate, and something as heavy as a van, against the frames above. */
const SLOWER = { bench: 1, lamp: 1.3, light: 1.3, barrier: 0.85, bike: 0.8, car: 1.05, van: 1.15 } as Readonly<
	Partial<Record<PropKind, number>>
>;

/** How a kind of thing is swung, in frames (null: it's only ever thrown). */
export function swingOf(kind: PropKind): (SwingDef & { how: SwingId; damage: number }) | null {
	const swing = PROP_SPECS[kind].swing;
	if (!swing) return null;
	const def = SWINGS[swing.how];
	const slow = SLOWER[kind] ?? 1;
	return {
		...def,
		...swing,
		startup: Math.round(def.startup * slow),
		active: Math.round(def.active * slow),
		recovery: Math.round(def.recovery * slow),
	};
}

/** A post is held under one arm, this far out to that side, this high (standard body), and by this far from its middle. */
const POST = { side: -0.32, high: 1.12, along: 1.35 } as const;
/** A bench is held by its end: this far in front of them, this high. (And how late in its wind-up it comes down, once it's out there: shares of it.) */
const BY_THE_END = { front: 0.34, high: 1.1, late: 0.3, soon: 0.6 } as const;
/** How far round a sweep goes: wound back to their right, and through to their left. */
const SWEEP = { back: -2, through: 1.25 } as const;
/** Down from overhead: wound back this far behind the head and tipped so, and down on the ground this far ahead of them (past its own size). */
const OVERHEAD = { back: 0.34, tip: -0.42, ahead: 0.62 } as const;
/** A heavy one is tipped back less, and comes down nose first, to land flat. */
const HEAVY = { tip: -0.12, nose: 0.44, ahead: 0.5 } as const;
/** Where something swung is, against whoever has it: to their left, up from their feet, ahead of them; how far round from the way they face it (and they) are turned, and how far tipped forward. */
export interface SwingPlace {
	x: number;
	y: number;
	z: number;
	turn: number;
	tip: number;
	/** How far it has come out of the way it was carried and into the way it's swung (0 to 1). */
	into: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (t: number) => Math.max(0, Math.min(1, t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** A post, snapped off: carried and swung lying level, not standing up. */
export const isPost = (kind: PropKind): boolean => PROP_SPECS[kind].breaks === "snap";

/** Half of its size as it's held: across them, up, and ahead of them. (What's slung is held across their shoulders: see SLING.) */
export function halfHeld(kind: PropKind): { x: number; y: number; z: number } {
	const { half, slung } = PROP_SPECS[kind];
	return slung ? { x: half.z, y: half.y, z: half.x } : half;
}

/** How high the middle of something is over the feet of whoever has it up over their head (`size`: their body's scale). */
export const heldHigh = (kind: PropKind, size: number): number =>
	HOLD.high * size + (PROP_SPECS[kind].palms?.under ?? PROP_SPECS[kind].half.y);

/**
 * Something got in its way: how far back it could be wound, and how far through it got (0 to 1; left out, all the way);
 * and where it landed on someone, from which it only pushes on after them (it doesn't go on through where they are).
 */
export interface Checked {
	wound?: number;
	stopped?: number;
	landed?: number;
}
/** How much of its pace a sweep keeps up once it has landed. */
const FOLLOWS = 0.2;

/** How far a swing is through each of its parts, 0 to 1: wound back, on its way through, and getting over it. */
export interface SwingGone {
	wind: number;
	strike: number;
	over: number;
}
export function swingGone(
	kind: PropKind,
	frame: number,
	checked: Readonly<Checked> | undefined,
	out: SwingGone,
): SwingGone {
	const s = swingOf(kind);
	out.wind = out.strike = out.over = 0;
	if (!s) return out;
	out.wind = Math.min(clamp(frame / s.startup), checked?.wound ?? 1);
	const gone = clamp((frame - s.startup) / s.active);
	const on = checked?.landed ?? 1;
	out.strike = Math.min(gone > on ? on + (gone - on) * FOLLOWS : gone, checked?.stopped ?? 1);
	out.over = clamp((frame - s.startup - s.active) / s.recovery);
	return out;
}
const gone: SwingGone = { wind: 0, strike: 0, over: 0 };

/**
 * Where a swing has it on a frame (whole or part): what the simulation moves it by, and what the pose follows. `size` is
 * the body's scale. On frame 0 it's where it was carried, on `startup` wound right back, `active` later all the way
 * through.
 */
export function swingPlace(
	kind: PropKind,
	frame: number,
	size: number,
	out: SwingPlace,
	checked?: Readonly<Checked>,
): SwingPlace {
	const s = swingOf(kind);
	const half = halfHeld(kind);
	const carried = heldHigh(kind, size);
	out.x = 0;
	out.y = carried;
	out.z = 0;
	out.turn = 0;
	out.tip = 0;
	out.into = 0;
	if (!s) return out;
	const { wind, strike, over } = swingGone(kind, frame, checked, gone);
	if (s.how === "round") {
		// Brought down off their head to one side as they wind round to the right; swept through level; and up again.
		const w = smooth(wind);
		// (Out to the side before it comes down past the shoulder. Not wound all the way, it's down there as it sets off.)
		const down = Math.max(wind, clamp(strike * 3));
		const side = smooth(clamp(down * 1.6));
		const back = smooth(over);
		const post = isPost(kind);
		const high = (post ? POST.high : BY_THE_END.high) * size;
		// (By its end, it's out in front of them before it comes down, and up again before it comes back over their head.)
		const { late, soon } = BY_THE_END;
		const low = post
			? smooth(down) * (1 - back)
			: smooth(clamp((down - late) / (1 - late))) * (1 - smooth(clamp(over / soon)));
		const far = post ? low : smooth(clamp(down / soon)) * (1 - smooth(clamp((over - late) / (1 - late))));
		out.x = post ? POST.side * size * side * (1 - smooth(clamp(over * 1.6 - 0.6))) : 0;
		out.y = mix(carried, high, low);
		out.z = mix(HOLD.ahead * size, post ? POST.along : BY_THE_END.front * size + half.x, far);
		// (Slow off the mark, fastest as it goes across the front of them, and running on.)
		out.turn = mix(SWEEP.back * w, SWEEP.through, smooth(strike)) * (1 - back);
		out.into = far;
		return out;
	}
	const heavy = s.how === "down";
	const w = smooth(wind);
	const c = heavy ? HEAVY : OVERHEAD;
	const backTo = -OVERHEAD.back * size;
	// On the ground it lies flat: a crate over on its face, a car on its wheels.
	const lies = heavy ? half.y : half.z;
	const ahead = c.ahead * size + (heavy ? half.z : half.y);
	const arc = strike * (Math.PI / 2);
	out.into = w;
	out.z = mix(mix(HOLD.ahead * size, backTo, w), ahead, maths.sin(arc));
	out.y = mix(carried, lies, 1 - maths.cos(arc));
	out.tip = heavy
		? HEAVY.tip * w * (1 - strike) + HEAVY.nose * maths.sin(Math.PI * strike)
		: mix(OVERHEAD.tip * w, Math.PI / 2, smooth(strike));
	return out;
}

/**
 * How far off someone can be (metres between the two of them, the other's radius included) for a swing to land on them
 * without stepping in. A sweep's far end is a good way out; what comes down from overhead lands as far as it's long.
 */
export function swingReach(kind: PropKind, size: number, radius: number): number {
	const s = swingOf(kind);
	if (!s) return 0;
	const half = halfHeld(kind);
	if (s.how === "round") {
		const out = isPost(kind) ? POST.along + half.y : BY_THE_END.front * size + 2 * half.x;
		return out + radius - 0.25;
	}
	if (s.how === "down") return HEAVY.ahead * size + 2 * half.z + radius - 0.35;
	return OVERHEAD.ahead * size + half.y + half.z + radius - 0.3;
}

/** Turned by `b`, then by `a` (as quaternions). */
export function turned(a: Readonly<Quat>, b: Readonly<Quat>): Quat {
	return {
		x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
		y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
		z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
		w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
	};
}
export interface Quat {
	x: number;
	y: number;
	z: number;
	w: number;
}

/** Turned so far round, standing up. */
const about = (yaw: number): Quat => ({ x: 0, y: maths.sin(yaw / 2), z: 0, w: maths.cos(yaw / 2) });

const HALF = Math.SQRT1_2;
/** A post laid level, its top end forward. */
const LAID: Quat = { x: HALF, y: 0, z: 0, w: HALF };
/** A bench held by its end like a bat: its length forward, the seat's flat side leading. */
const BAT: Quat = turned({ x: 0, y: 0, z: -HALF, w: HALF }, { x: 0, y: -HALF, z: 0, w: HALF });

/** How a carried thing lies, pointing along `yaw` (a post level; anything else the right way up). */
export function carriedAs(kind: PropKind, yaw: number): Quat {
	return isPost(kind) ? turned(about(yaw), LAID) : about(yaw);
}

/**
 * How something swung lies, for whoever faces along `facing` (and `held`: how far round from that it pointed in their
 * hands: `FighterState.holdingTurn`).
 */
export function swungAs(kind: PropKind, at: Readonly<SwingPlace>, facing: number, held = 0): Quat {
	const tipped = turned(about(facing + at.turn), { x: maths.sin(at.tip / 2), y: 0, z: 0, w: maths.cos(at.tip / 2) });
	if (isPost(kind)) return turned(turned(tipped, about(held)), LAID);
	if (PROP_SPECS[kind].swing?.how !== "round") return turned(tipped, about(held));
	return turned(tipped, between(about(held), BAT, at.into));
}

/** How far it is from one way of lying to another, the short way round (radians). */
export const turnBetween = (a: Readonly<Quat>, b: Readonly<Quat>): number =>
	2 * maths.acos(Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w)));

/** Part of the way from one way of lying to another, the short way round. */
export function between(a: Readonly<Quat>, b: Readonly<Quat>, t: number): Quat {
	const dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
	const way = dot < 0 ? -1 : 1;
	const q = {
		x: a.x + (b.x * way - a.x) * t,
		y: a.y + (b.y * way - a.y) * t,
		z: a.z + (b.z * way - a.z) * t,
		w: a.w + (b.w * way - a.w) * t,
	};
	const l = maths.hypot(q.x, q.y, q.z, q.w) || 1;
	return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}
