/**
 * The two of them never move into each other.
 */

import * as maths from "../../maths";
import { centreOffset, type FighterState } from "../fighter";
import { tearing } from "../tear";
import type { Vec3 } from "../vec";

/**
 * Lying fighters can be walked over, and a held one goes where the grabber
 * puts them (as does one just thrown over the grabber's hip); everyone else
 * pushes.
 */
export function isSolid(f: FighterState): boolean {
	const k = f.action.kind;
	if (k === "launched" && f.action.landDamage !== undefined && f.action.frame < 12) return false;
	// (Hurled at the far wall, they go through everything: the one who threw them too.)
	if (k === "launched" && f.action.rocket) return false;
	// (On down the stairs, they go past whoever's on them. Stood against, they were held there, bouncing.)
	if (k === "launched" && f.action.onStairs) return false;
	// (Tearing through, the opponent is knocked out of the way, not run up against.)
	if (tearing(f)) return false;
	// Getting up is solid: someone standing over them gets eased aside as they rise.
	return k !== "knockdown" && k !== "ko" && k !== "held";
}

/** Most an overlap that was already there (someone getting up under another) is undone in one tick, metres. */
const EASE_APART = 0.1;

/**
 * Fighters never move into each other, but an overlap that was already
 * there (one was lying down, or getting up, under the other) is undone a
 * little each tick rather than all at once, so nobody is shoved across
 * the ground in a single frame.
 */
export function easeApart(c: Contact | null, a: FighterState, b: FighterState): Contact | null {
	if (!c) return null;
	const reach = a.def.radius + b.def.radius;
	const was = Math.max(0, reach - maths.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z));
	const keep = Math.max(0, was - EASE_APART);
	const depth = c.depth - keep;
	return depth > 1e-4 ? { ...c, depth } : null;
}

export interface Contact {
	/** Unit direction from a to b on the ground plane, taken from where they stood at the start of the tick. */
	nx: number;
	nz: number;
	/** How far apart (along n) the moves must be pushed so the capsules no longer overlap. */
	depth: number;
}

/**
 * Seen from above, would fighters a and b overlap after moving by da and db?
 * The direction comes from their positions before the move, so even a very
 * fast move can't pass through to the far side.
 */
export function contactDepth(a: FighterState, b: FighterState, da: Vec3, db: Vec3): Contact | null {
	const ya = a.pos.y + da.y;
	const yb = b.pos.y + db.y;
	if (ya >= yb + 2 * centreOffset(b.def) || yb >= ya + 2 * centreOffset(a.def)) return null;

	let nx = b.pos.x - a.pos.x;
	let nz = b.pos.z - a.pos.z;
	const d = maths.hypot(nx, nz);
	if (d < 1e-6) {
		// Exactly on top of each other: split along a's facing so the result is deterministic.
		nx = maths.sin(a.facing);
		nz = maths.cos(a.facing);
	} else {
		nx /= d;
		nz /= d;
	}
	const rx = b.pos.x + db.x - (a.pos.x + da.x);
	const rz = b.pos.z + db.z - (a.pos.z + da.z);
	const along = rx * nx + rz * nz;
	const across = -rx * nz + rz * nx;
	const reach = a.def.radius + b.def.radius;
	if (Math.abs(across) >= reach) return null;
	const need = Math.sqrt(reach * reach - across * across);
	return along >= need ? null : { nx, nz, depth: need - along };
}

export function offset(v: Vec3, c: Contact, amount: number): Vec3 {
	return { x: v.x + c.nx * amount, y: v.y, z: v.z + c.nz * amount };
}
