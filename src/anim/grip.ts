import { HOLD, PROP_SPECS, type PropKind } from "../content/props";
import { isPost, type SwingGone, type SwingPlace, swingOf, swungAs } from "../content/swings";
import type { FighterState } from "../sim/fighter";
import type { V } from "./ik";
import { KERB } from "./kerbs";
import type { P3 } from "./pose";
import { newLie, type Terrain } from "./terrain";

/**
 * Where the hands are on what they hold: under it as it's lifted, carried and thrown (`palmOn`), and on it all the way
 * round as it's swung (`grips`: see SWINGS).
 */

/** Palms for whatever has none of its own said of it. */
const PALMS = { under: 0.4, apart: 0.3 } as const;
export const palmsOf = (kind: PropKind): { readonly under: number; readonly apart: number } =>
	PROP_SPECS[kind].palms ?? PALMS;

/**
 * Where a hand coming from a place is on something, wherever it is and however it lies (`held`: its middle, then its
 * rotation): on the nearest of it, which from below is its underside there (a car's floor, not the bottom of its
 * wheels), the thickness of a fist short of it. In `out`, in the world.
 */
export function palmOn(kind: PropKind, held: ArrayLike<number>, from: Readonly<V>, size: number, out: V): void {
	const { half, round } = PROP_SPECS[kind];
	const { under } = palmsOf(kind);
	const [x, y, z, qx, qy, qz, qw] = held as unknown as readonly [
		number,
		number,
		number,
		number,
		number,
		number,
		number,
	];
	const post = isPost(kind);
	// The place in its own frame (turned back by how it lies), and the nearest of it to there.
	const a = unturned(qx, qy, qz, qw, from.x - x, from.y - y, from.z - z);
	const ny = post ? clampTo(a.y, half.y) : Math.min(half.y, Math.max(-under, a.y));
	let nx = post ? clampTo(a.x, under) : clampTo(a.x, half.x);
	let nz = post ? clampTo(a.z, under) : clampTo(a.z, half.z);
	if (post || round) {
		const k = Math.min(1, (post ? under : half.x) / Math.max(1e-6, Math.hypot(a.x, a.z)));
		nx = a.x * k;
		nz = a.z * k;
	}
	const far = Math.hypot(a.x - nx, a.y - ny, a.z - nz);
	const off = far > 1e-6 ? (HOLD.fist * size) / far : 0;
	const b = unturned(-qx, -qy, -qz, qw, nx + (a.x - nx) * off, ny + (a.y - ny) * off, nz + (a.z - nz) * off);
	out.x = x + b.x;
	out.y = y + b.y;
	out.z = z + b.z;
}
const clampTo = (v: number, most: number) => Math.min(most, Math.max(-most, v));

const LIE = newLie();
/**
 * How much higher what they hold is drawn than it would be by their own feet (m), across a kerb from them: till it's well up
 * in their hands, it's on the ground there is under it. `down` is how far down the ground has them, and `level` how much of
 * that is the road's.
 */
export function heldUp(f: Readonly<FighterState>, alpha: number, ground: Terrain, down: number, level: number): number {
	const kind = f.holdingKind;
	if (f.holding < 0 || f.holdingPerson || !kind || !ground.levels) return 0;
	const at = (i: number) => mix(f.heldWas[i] as number, f.heldAt[i] as number, alpha);
	const [x, y, z, w] = [3, 4, 5, 6].map((i) => f.heldAt[i] as number) as [number, number, number, number];
	ground.lay({ x: at(0), y: at(1), z: at(2) }, PROP_SPECS[kind].half, { x, y, z, w }, LIE, level);
	return clampTo(LIE.up - down, KERB.down);
}

/** Turned back by a rotation (the same one its other way round turns it on). */
function unturned(qx: number, qy: number, qz: number, qw: number, x: number, y: number, z: number): V {
	const ix = qw * x - qy * z + qz * y;
	const iy = qw * y - qz * x + qx * z;
	const iz = qw * z - qx * y + qy * x;
	const iw = qx * x + qy * y + qz * z;
	return {
		x: ix * qw + iw * qx + iy * qz - iz * qy,
		y: iy * qw + iw * qy + iz * qx - ix * qz,
		z: iz * qw + iw * qz + ix * qy - iy * qx,
	};
}

/** A post under the right arm: that hand beneath it, the other on the near side of it further along (from its middle's line). */
const POLE = { under: [0, -0.12, 0.3], over: [0.12, 0.03, 0.42] } as const;
/** A bench by its end: its last slats, one hand above the other (how far in from the end, and up and down from the middle). */
const BAT_END = { in: 0.07, out: 0.05, up: 0.15, down: -0.1 } as const;
/** Something heavy, pushed over from beneath and then behind: so far each side of its middle, and that high up its back by the end. */
const PUSHED = { apart: 0.45, up: 0.42, back: 0.04 } as const;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * Where each hand is on something swung: `at` is where the swing has it, `gone` how far through that is, `size` the
 * body's. In the fighter's own frame (metres: to their left, up from their feet, ahead).
 */
export function grips(
	kind: PropKind,
	at: Readonly<SwingPlace>,
	gone: Readonly<SwingGone>,
	size: number,
	left: P3,
	right: P3,
): void {
	const { half } = PROP_SPECS[kind];
	const { under, apart } = palmsOf(kind);
	const how = swingOf(kind)?.how;
	const q = swungAs(kind, at, 0);
	// Its middle, turned with it.
	const c = Math.cos(at.turn);
	const s = Math.sin(at.turn);
	const mx = at.x * c + at.z * s;
	const mz = -at.x * s + at.z * c;
	for (const side of [1, -1] as const) {
		const hand = side === 1 ? left : right;
		// As it's carried: under it (a post lying level: its own y is forward, its z down, and one hand ahead of the other).
		const x = side * apart;
		const up = -under - HOLD.fist * size;
		let hx = isPost(kind) ? 0 : x;
		let hy = isPost(kind) ? x : up;
		let hz = isPost(kind) ? -up : 0;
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
			// Along its underside as it's drawn back and goes over, and then on the back of it.
			const w = smooth(gone.wind);
			const g = smooth(gone.strike);
			hx = side * mix(Math.abs(x), Math.min(PUSHED.apart, half.x * 0.55), w);
			const reach = mix(at.z, 0.45 * size, g);
			hz = Math.max(-half.z - PUSHED.back, (reach - at.z) / Math.cos(at.tip));
			hy = mix(hy, -half.y + PUSHED.up, g);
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
