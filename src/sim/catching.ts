import { bodyScale } from "../content/fighters";
import { CATCH, HOLD, PROP_SPECS } from "../content/props";
import { heldHigh } from "../content/swings";
import * as maths from "../maths";
import { type FighterState, forwardOf } from "./fighter";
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
	return { into: 1 - maths.pow(1 - Math.min(1, since / CATCH.into), 2), up: 1 - maths.pow(1 - t, 2), back: t * t };
}

/** Where the middle of it is (`from`: where it was as they caught it). */
export function caughtAt(f: Readonly<FighterState>, from: Readonly<Vec3>, since: number): Vec3 {
	const kind = f.holdingKind ?? "crate";
	const { half, palms } = PROP_SPECS[kind];
	const { into, up, back } = caughtGone(since);
	const fwd = forwardOf(f);
	const size = bodyScale(f.def);
	const hugged = f.def.radius * CATCH.hug + half.z;
	const out = hugged + (HOLD.ahead * size - hugged) * back;
	const high = Math.min(from.y - f.pos.y, CATCH.high * size + (palms?.under ?? half.y));
	const over = heldHigh(kind, size);
	const at = { x: f.pos.x + fwd.x * out, y: f.pos.y + high + (over - high) * up, z: f.pos.z + fwd.z * out };
	return {
		x: from.x + (at.x - from.x) * into,
		y: from.y + (at.y - from.y) * into,
		z: from.z + (at.z - from.z) * into,
	};
}
