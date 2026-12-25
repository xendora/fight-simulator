/**
 * Whoever has been killed and stays lying where they fell, somebody else having taken their place (`Works.enter`): out of
 * the way of the two who fight on, and the two of them kept off them. Only a movie has any.
 */

import * as maths from "../../maths";
import type { FighterState } from "../fighter";
import type { Vec3 } from "../vec";

export const LAID = {
	/** Nobody stands, or comes down, nearer than this to the middle of someone lying there (metres). */
	clear: 1.35,
	/** They're eased off them this fast at the edge of that, and this fast in the middle of it (metres a tick), and only this near the ground. */
	ease: [0.05, 0.2],
	below: 1.6,
	/** Whoever comes in next comes down from this high, already falling (metres, m/s), about so far from the one still standing... */
	from: 13,
	falling: 6,
	off: 6.2,
	/** ...no nearer the walls than this, and best with this much room to anybody lying there. */
	walls: 4,
	room: 5,
	/** Nothing solid within this much of where they come down. */
	about: 0.9,
} as const;

type Laid = Pick<FighterState, "pos">;

/** How far to move someone this tick to get them off whoever's lying there (null: not at all). */
export function offLaid(laid: readonly Readonly<Laid>[], f: Readonly<FighterState>): { x: number; z: number } | null {
	// (Not somebody in another's hands: they go where those do.)
	if (laid.length === 0 || f.pos.y > LAID.below || f.action.kind === "held") return null;
	let x = 0;
	let z = 0;
	for (const { pos: at } of laid) {
		const dx = f.pos.x - at.x;
		const dz = f.pos.z - at.z;
		const d = maths.hypot(dx, dz);
		if (d >= LAID.clear) continue;
		const [least, most] = LAID.ease;
		const by = Math.min(least + (most - least) * (1 - d / LAID.clear), LAID.clear - d);
		x += d > 1e-3 ? (dx / d) * by : by;
		z += d > 1e-3 ? (dz / d) * by : 0;
	}
	return x === 0 && z === 0 ? null : { x, z };
}

/**
 * Where whoever comes in next comes down: a good way from the one who's standing, clear of the walls, of the dead and of
 * whatever stands about (`taken`).
 */
export function comesDownAt(
	laid: readonly Readonly<Laid>[],
	standing: Readonly<Vec3>,
	half: number,
	taken: (x: number, z: number) => boolean = () => false,
): { x: number; z: number } {
	const reach = half - LAID.walls;
	let best = { x: 0, z: 0 };
	let most = Number.NEGATIVE_INFINITY;
	for (let k = 0; k < 16; k++) {
		const way = (k * Math.PI) / 8;
		const x = standing.x + maths.sin(way) * LAID.off;
		const z = standing.z + maths.cos(way) * LAID.off;
		if (Math.max(Math.abs(x), Math.abs(z)) > reach || taken(x, z)) continue;
		let room: number = LAID.room;
		for (const { pos: at } of laid) {
			room = Math.min(room, maths.hypot(x - at.x, z - at.z));
			// (And nobody lying on the way from the one to the other.)
			const mid = maths.hypot((x + standing.x) / 2 - at.x, (z + standing.z) / 2 - at.z);
			room = Math.min(room, mid + 1);
		}
		// (On the far side of them from the middle: what they're driven back over is the middle, not a wall.)
		const worth = room + 0.12 * maths.hypot(x, z);
		if (worth > most) {
			most = worth;
			best = { x, z };
		}
	}
	return best;
}
