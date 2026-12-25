import { bodyScale } from "../content/fighters";
import { HOLD, LIFT, liftTip, PROP_SPECS, type PropKind, SLING } from "../content/props";
import { between, carriedAs, heldHigh, isPost, type Quat, turned } from "../content/swings";
import * as maths from "../maths";
import { type FighterState, forwardOf } from "./fighter";
import type { Vec3 } from "./vec";

/**
 * Picking something up (see LIFT): where it is from the moment they bend for it till it's over their head. The
 * simulation puts it there and the animation has their hands on it, wherever it has got to (`FighterState.heldAt`).
 */

/** What's being picked up: where the middle of it was, how it lay, and the way to it: square on to the side they're at (radians). */
export interface Lifted extends Vec3 {
	lay: Quat;
	way: number;
}

/**
 * Taking up a post: up on its end, or as good as, with this much of its length going up; taken this high up it (standard
 * body), or no nearer its end than so (metres); and, by how far through the lift they are once they've bent for it
 * (0 to 1), when it's turned, and when it slides through their hands to its middle.
 */
const POST = { upright: 0.85, high: 1.1, end: 0.14, round: [0.5, 1], slide: [0.6, 1] } as const;

const smooth = (t: number) => t * t * (3 - 2 * t);
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** The way its own three axes point, lying like that. */
function axes({ x, y, z, w }: Readonly<Quat>): readonly [Vec3, Vec3, Vec3] {
	return [
		{ x: 1 - 2 * (y * y + z * z), y: 2 * (x * y + w * z), z: 2 * (x * z - w * y) },
		{ x: 2 * (x * y - w * z), y: 1 - 2 * (x * x + z * z), z: 2 * (y * z + w * x) },
		{ x: 2 * (x * z + w * y), y: 2 * (y * z - w * x), z: 1 - 2 * (x * x + y * y) },
	];
}

/** How far it reaches from its middle along a way over the ground (a unit vector). */
function reaches(half: Readonly<Vec3>, lay: Readonly<Quat>, x: number, z: number): number {
	const [a, b, c] = axes(lay);
	const past = (h: number, v: Vec3) => h / Math.max(1e-4, Math.abs(v.x * x + v.z * z));
	return Math.min(past(half.x, a), past(half.y, b), past(half.z, c));
}

/** How far its lowest point is below its middle. */
function stands(half: Readonly<Vec3>, lay: Readonly<Quat>): number {
	const [a, b, c] = axes(lay);
	return Math.abs(a.y) * half.x + Math.abs(b.y) * half.y + Math.abs(c.y) * half.z;
}

/** Is this a post, still standing up (or as good as)? */
const upright = (kind: PropKind, lay: Readonly<Quat>) => isPost(kind) && Math.abs(axes(lay)[1].y) > POST.upright;

/**
 * The way they turn to pick it up: square on to whichever of its sides they're at (`near`: the nearest point of it to
 * them). Something round has none, nor has a post on its end, and a crate's are no wider than they are: straight at
 * those.
 */
export function squareOn(
	kind: PropKind,
	lay: Readonly<Quat>,
	near: Readonly<Vec3>,
	at: Readonly<Vec3>,
	pos: Vec3,
): number {
	let dx = near.x - pos.x;
	let dz = near.z - pos.z;
	if (maths.hypot(dx, dz) < 0.05) {
		dx = at.x - pos.x;
		dz = at.z - pos.z;
	}
	const far = maths.hypot(dx, dz) || 1;
	let best = 0;
	let way = maths.atan2(dx, dz);
	const { half, round } = PROP_SPECS[kind];
	if (round || upright(kind, lay) || Math.max(half.x, half.y, half.z) < LIFT.broad)
		return maths.atan2(at.x - pos.x, at.z - pos.z);
	for (const a of axes(lay)) {
		const flat = maths.hypot(a.x, a.z);
		if (flat < 0.7) continue;
		const along = (a.x * dx + a.z * dz) / (flat * far);
		if (Math.abs(along) <= best) continue;
		best = Math.abs(along);
		way = maths.atan2(a.x * Math.sign(along), a.z * Math.sign(along));
	}
	return way;
}

/**
 * How far round from the way they face it points, held up: whichever of the ways it can be held is the least of a turn
 * from how it lay (a car nose first or tail first, but always along; a crate any side first; and what's slung goes
 * across them). A post still standing goes back over them, its foot coming up in front: the other way, that would be
 * through them.
 */
export function heldTurn(kind: PropKind, lay: Readonly<Quat>, heading: number, way: number): number {
	const { half, round, slung } = PROP_SPECS[kind];
	if (upright(kind, lay)) return axes(lay)[1].y > 0 ? Math.PI : 0;
	const start = round ? heading - way : slung ? Math.PI / 2 : 0;
	const step = round || (half.x === half.z && !isPost(kind)) ? Math.PI / 2 : Math.PI;
	let best = 0;
	let least = -1;
	for (let t = 0; t < 2 * Math.PI - 0.01; t += step) {
		const q = carriedAs(kind, way + start + t);
		const same = Math.abs(q.x * lay.x + q.y * lay.y + q.z * lay.z + q.w * lay.w);
		if (same <= least + 1e-6) continue;
		least = same;
		best = start + t;
	}
	return maths.atan2(maths.sin(best), maths.cos(best));
}

/**
 * How much further they have to step to be up to it (metres over the ground): up to the side of it they're at (or back
 * from it, too near to bend for it), and along that till they're in front of it.
 */
export function stepsTo(f: Readonly<FighterState>, from: Readonly<Lifted>): { x: number; z: number } {
	const x = maths.sin(from.way);
	const z = maths.cos(from.way);
	const { half } = PROP_SPECS[f.holdingKind ?? "crate"];
	const dx = from.x - f.pos.x;
	const dz = from.z - f.pos.z;
	const ahead = dx * x + dz * z - reaches(half, from.lay, x, z) - LIFT.close * bodyScale(f.def);
	const aside = dx * z - dz * x;
	const wide = Math.max(0, reaches(half, from.lay, z, -x) - LIFT.end);
	const along = aside - Math.min(wide, Math.max(-wide, aside));
	return { x: x * ahead + z * along, z: z * ahead - x * along };
}

/** How far through each part of it they are, `gone` (0 to 1) of the way through a lift: bent down, and then what goes up and over. */
export function liftGone(gone: number): {
	down: number;
	near: number;
	far: number;
	over: number;
	round: number;
	s: number;
} {
	const s = clamp((gone - LIFT.bend) / (1 - LIFT.bend));
	const part = ([a, b]: readonly [number, number]) => smooth(clamp((s - a) / (b - a)));
	return {
		down: smooth(clamp(gone / LIFT.bend)),
		near: part(LIFT.near),
		far: part(LIFT.far),
		over: part([LIFT.over, 1]),
		round: part(LIFT.round),
		s,
	};
}

/**
 * A post on its way up is wherever their hands are: taken where it's nearest to them (by its end, or halfway up it),
 * and those slide along it to its middle once it's higher than their head, as it turns to lie the way they face.
 */
function postAt(f: Readonly<FighterState>, from: Readonly<Lifted>, gone: number): { at: Vec3; q: Quat } {
	const kind = f.holdingKind ?? "lamp";
	const size = bodyScale(f.def);
	const x = maths.sin(from.way);
	const z = maths.cos(from.way);
	const { near, over, s } = liftGone(gone);
	const part = ([a, b]: readonly [number, number]) => smooth(clamp((s - a) / (b - a)));
	const along = axes(from.lay)[1];
	const reach = LIFT.close * size;
	const most = PROP_SPECS[kind].half.y - POST.end;
	const taken = Math.min(
		most,
		Math.max(
			-most,
			(f.pos.x + x * reach - from.x) * along.x +
				(f.pos.y + POST.high * size - from.y) * along.y +
				(f.pos.z + z * reach - from.z) * along.z,
		),
	);
	const hx = from.x + along.x * taken - f.pos.x;
	const hz = from.z + along.z * taken - f.pos.z;
	const off = hx * x + hz * z;
	const ahead = mix(mix(off, Math.min(off, reach), near), HOLD.ahead * size, over);
	const aside = (hx * z - hz * x) * (1 - near);
	const y = mix(from.y + along.y * taken, f.pos.y + heldHigh(kind, size), near);
	const q = between(from.lay, carriedAs(kind, from.way + f.holdingTurn), part(POST.round));
	const lies = axes(q)[1];
	const slid = taken * (1 - part(POST.slide));
	return {
		at: {
			x: f.pos.x + x * ahead + z * aside - lies.x * slid,
			y: y - lies.y * slid,
			z: f.pos.z + z * ahead - x * aside - lies.z * slid,
		},
		q,
	};
}

/** Where it is, and how it lies, `gone` (0 to 1) of the way through a lift. */
export function liftedAt(f: Readonly<FighterState>, from: Readonly<Lifted>, gone: number): { at: Vec3; q: Quat } {
	const kind = f.holdingKind ?? "crate";
	if (isPost(kind)) return postAt(f, from, gone);
	const { half } = PROP_SPECS[kind];
	const size = bodyScale(f.def);
	const x = maths.sin(from.way);
	const z = maths.cos(from.way);
	const { near, far, over, round } = liftGone(gone);
	const held = carriedAs(kind, from.way + f.holdingTurn);
	const lies = between(from.lay, held, round);
	const deep = reaches(half, lies, x, z);
	const tall = stands(half, lies);
	// The bottom of the side that's nearer them, up from where it stood to where it's held; and the far side after it.
	const stood = from.y - stands(half, from.lay);
	const up = f.pos.y + heldHigh(kind, size) - stands(half, held);
	const high = mix(stood, up, near);
	const tip = Math.min(liftTip(kind), maths.asin(clamp((high - mix(stood, up, far)) / (2 * deep))));
	// How far ahead of them that side of it is: up to them as it comes up, and over their head.
	const off = (from.x - f.pos.x) * x + (from.z - f.pos.z) * z - reaches(half, from.lay, x, z);
	const close = mix(off, Math.min(off, LIFT.close * size), near);
	const ahead = mix(close + deep * maths.cos(tip) + tall * maths.sin(tip), HOLD.ahead * size, over);
	// (And to one side of them, picked up by one end of its side.)
	const aside = ((from.x - f.pos.x) * z - (from.z - f.pos.z) * x) * (1 - smooth(clamp((near + over) / 2)));
	const at = {
		x: f.pos.x + x * ahead + z * aside,
		y: high + tall * maths.cos(tip) - deep * maths.sin(tip),
		z: f.pos.z + z * ahead - x * aside,
	};
	// (Tipped about the line across them: its near side up, its top away.)
	const s = maths.sin(tip / 2);
	return { at, q: turned({ x: z * s, y: 0, z: -x * s, w: maths.cos(tip / 2) }, lies) };
}

/**
 * Something on its way to being slung (see SLING): back over their head a little, and then over and down in front of them,
 * the whole of it going over with their arms.
 */
export function slungAt(f: Readonly<FighterState>): { at: Vec3; q: Quat } {
	const kind = f.holdingKind ?? "bike";
	const size = bodyScale(f.def);
	const { x, z } = forwardOf(f);
	const { frame, release } = f.action;
	const gone = clamp(frame / (release ?? SLING.release));
	const { wind, back } = SLING;
	const tip = gone < wind ? -back * smooth(gone / wind) : mix(-back, Math.PI / 2, (gone - wind) / (1 - wind));
	const out = maths.sin(tip);
	const ahead = size * (HOLD.ahead + SLING.ahead * out);
	const s = maths.sin(tip / 2);
	return {
		at: {
			x: f.pos.x + x * ahead,
			y: f.pos.y + mix(SLING.up * size, heldHigh(kind, size), maths.cos(tip)),
			z: f.pos.z + z * ahead,
		},
		q: turned({ x: z * s, y: 0, z: -x * s, w: maths.cos(tip / 2) }, carriedAs(kind, f.facing + f.holdingTurn)),
	};
}

/**
 * Where it's held over their head; and in a throw (`release`: the frame it leaves their hands on), drawn back over it
 * and then heaved up and forward, to be let go of clear of the top of their head (`top`: how high that is).
 */
export function heldUp(f: Readonly<FighterState>, top: number): Vec3 {
	const kind = f.holdingKind ?? "crate";
	const size = bodyScale(f.def);
	const fwd = forwardOf(f);
	let ahead: number = HOLD.ahead;
	let y = f.pos.y + heldHigh(kind, size);
	const { release, frame } = f.action;
	if (f.action.kind === "throwProp" && release) {
		const { back, heave, clear, forward } = HOLD.throw;
		const from = 1 - heave;
		const gone = clamp(frame / release);
		const pushed = smooth(clamp((gone - from) / heave));
		ahead += mix(-back * smooth(clamp(gone / from)), forward, pushed);
		const off = f.pos.y + top + clear + stands(PROP_SPECS[kind].half, carriedAs(kind, 0));
		y += Math.max(0, off - y) * pushed;
	}
	return { x: f.pos.x + fwd.x * ahead * size, y, z: f.pos.z + fwd.z * ahead * size };
}
