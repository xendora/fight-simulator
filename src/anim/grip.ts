import { PROP_SPECS, type PropKind } from "../content/props";
import { heldHalf, isPost, type SwingGone, type SwingPlace, swingOf, swungAs } from "../content/swings";
import type { P3 } from "./pose";

/**
 * Where the hands are on something being swung (see SWINGS): on it all the way round, wherever the swing has it. In the
 * fighter's own frame (metres: to their left, up from their feet, ahead), for the pose to put the hands at.
 */

/** Overhead, as it's carried (standard body, m): the hands this high, this far ahead, and no nearer each other than this. */
const CARRIED = { high: 1.96, ahead: 0.04, apart: 0.2, clear: 0.06 } as const;
/** A post under the right arm: that hand beneath it, the other on the near side of it further along (from its middle's line). */
const POLE = { under: [0, -0.12, 0.3], over: [0.12, 0.03, 0.42] } as const;
/** A bench by its end: its last slats, one hand above the other (how far in from the end, and up and down from the middle). */
const BAT_END = { in: 0.07, out: 0.05, up: 0.15, down: -0.1 } as const;
/** Something heavy, pushed over from beneath and then behind: so far each side of its middle, and that high up its back by the end. */
const PUSHED = { apart: 0.45, under: 0.08, up: 0.42, back: 0.04 } as const;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

/** Where each hand is on it: `at` is where the swing has it, `gone` how far through that is, `size` and `tall` the body's. */
export function grips(
	kind: PropKind,
	at: Readonly<SwingPlace>,
	gone: Readonly<SwingGone>,
	size: number,
	carried: number,
	left: P3,
	right: P3,
): void {
	const { half } = PROP_SPECS[kind];
	const how = swingOf(kind)?.how;
	const q = swungAs(kind, at, 0);
	// Its middle, turned with it.
	const c = Math.cos(at.turn);
	const s = Math.sin(at.turn);
	const mx = at.x * c + at.z * s;
	const mz = -at.x * s + at.z * c;
	for (const side of [1, -1] as const) {
		const hand = side === 1 ? left : right;
		// As it's carried (a post lying level: its own y is forward, its z down).
		const x = side * Math.max(CARRIED.apart * size, half.x + CARRIED.clear);
		const up = CARRIED.high * size - carried;
		let hx = x;
		let hy = isPost(kind) ? CARRIED.ahead * size : up;
		let hz = isPost(kind) ? -up : CARRIED.ahead * size;
		if (how === "round") {
			let to: readonly [number, number, number];
			if (isPost(kind)) {
				const [px, py, pz] = side === 1 ? POLE.over : POLE.under;
				to = [px * size, pz * size - at.z / Math.max(0.05, at.into), -py * size];
			} else to = [-half.x + BAT_END.in, BAT_END.out, side === 1 ? BAT_END.up : BAT_END.down];
			hx = mix(hx, to[0], at.into);
			hy = mix(hy, to[1], at.into);
			hz = mix(hz, to[2], at.into);
		} else if (how === "down") {
			// In from its sides as it's drawn back; along its underside as it goes over, and then on the back of it.
			const w = smooth(gone.wind);
			const g = smooth(gone.strike);
			hx = side * mix(Math.abs(x), Math.min(PUSHED.apart, half.x * 0.55), w);
			const reach = mix(mix(CARRIED.ahead, CARRIED.ahead + at.z / size, w), 0.45, g) * size;
			hz = Math.max(-half.z - PUSHED.back, (reach - at.z) / Math.cos(at.tip));
			hy = mix(mix(hy, -half.y + PUSHED.under, w), -half.y + PUSHED.up, g);
		}
		// Turned as it lies.
		const ix = q.w * hx + q.y * hz - q.z * hy;
		const iy = q.w * hy + q.z * hx - q.x * hz;
		const iz = q.w * hz + q.x * hy - q.y * hx;
		const iw = -q.x * hx - q.y * hy - q.z * hz;
		hand[0] = mx + ix * q.w - iw * q.x - iy * q.z + iz * q.y;
		hand[1] = at.y + iy * q.w - iw * q.y - iz * q.x + ix * q.z;
		hand[2] = mz + iz * q.w - iw * q.z - ix * q.y + iy * q.x;
	}
}

/** How high the middle of something is, carried over the head of someone this tall. */
export const carriedAt = (kind: PropKind, tall: number, over: number): number => tall + heldHalf(kind) + over;
