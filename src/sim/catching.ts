import { bodyScale } from "../content/fighters";
import { CATCH, PROP_SPECS } from "../content/props";
import { HELD_OVER, type Quat } from "../content/swings";
import { centreOffset, type FighterState, forwardOf } from "./fighter";
import type { Vec3 } from "./vec";

/**
 * Something thrown at them, caught (see CATCH): where it is from then on, for the simulation, which puts it there, and
 * the animation, which has their hands on it. Out of the air and into their hands in a few ticks, in front of the
 * chest; then up, and only then back, over their head, round the front of it.
 */

/** Ticks since they caught it. (It comes on into their hands while the two of them are held on the contact.) */
export const sinceCaught = (f: Readonly<FighterState>, frame: number = f.action.frame): number =>
	f.hitStop > 0 ? CATCH.freeze - f.hitStop : CATCH.freeze + frame;

/** How far into their hands it is, and how far on its way up and back over their head (0 to 1 each). */
export function caughtGone(since: number): { into: number; up: number; back: number } {
	const t = Math.min(1, Math.max(0, (since - CATCH.into) / (CATCH.freeze + CATCH.take - CATCH.into)));
	return { into: 1 - (1 - Math.min(1, since / CATCH.into)) ** 2, up: 1 - (1 - t) ** 2, back: t * t };
}

/** Where the middle of it is (`from`: where it was as they caught it). */
export function caughtAt(f: Readonly<FighterState>, from: Readonly<Vec3>, since: number): Vec3 {
	const { half } = PROP_SPECS[f.holdingKind ?? "crate"];
	const { into, up, back } = caughtGone(since);
	const fwd = forwardOf(f);
	const out = (f.def.radius * CATCH.hug + half.z) * (1 - back);
	const high = Math.min(from.y - f.pos.y, CATCH.high * bodyScale(f.def) + half.y * 0.5);
	const over = 2 * centreOffset(f.def) + half.y + HELD_OVER;
	const at = { x: f.pos.x + fwd.x * out, y: f.pos.y + high + (over - high) * up, z: f.pos.z + fwd.z * out };
	return {
		x: from.x + (at.x - from.x) * into,
		y: from.y + (at.y - from.y) * into,
		z: from.z + (at.z - from.z) * into,
	};
}

/** Some of the way from lying one way to lying another, the short way round. */
export function turnedToward(a: Readonly<Quat>, b: Readonly<Quat>, k: number): Quat {
	const same = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w < 0 ? -1 : 1;
	const mix = (p: number, q: number) => p * same + (q - p * same) * k;
	const q = { x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), w: mix(a.w, b.w) };
	const d = Math.hypot(q.x, q.y, q.z, q.w) || 1;
	return { x: q.x / d, y: q.y / d, z: q.z / d, w: q.w / d };
}
