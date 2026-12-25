import { PROP_SPECS, type PropKind } from "../content/props";
import { halfHeld, isPost, type SwingGone, type SwingPlace, swingOf, swungAs } from "../content/swings";
import type { FighterState } from "../sim/fighter";
import type { V } from "./ik";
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
 * wheels), its own thickness (`thick`, metres) short of it. In `out`, and in `way` the way to it from there: in the world.
 */
export function palmOn(
	kind: PropKind,
	held: ArrayLike<number>,
	from: Readonly<V>,
	thick: number,
	out: V,
	way?: V,
): void {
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
	const off = far > 1e-6 ? thick / far : 0;
	const b = unturned(-qx, -qy, -qz, qw, nx + (a.x - nx) * off, ny + (a.y - ny) * off, nz + (a.z - nz) * off);
	out.x = x + b.x;
	out.y = y + b.y;
	out.z = z + b.z;
	if (!way) return;
	const k = 1 / Math.max(1e-6, far);
	Object.assign(way, unturned(-qx, -qy, -qz, qw, (nx - a.x) * k, (ny - a.y) * k, (nz - a.z) * k));
}
const clampTo = (v: number, most: number) => Math.min(most, Math.max(-most, v));

/**
 * A manhole cover on the left arm (see SHIELD; standard body, metres): how far past the middle of it the hand is, and how
 * far behind it; which way the elbow goes from there (back along it, down, and away from it: never through it); and how
 * far out from its middle a hand on its rim is.
 */
const ON_ARM = { hand: 0.1, behind: 0.09, elbow: { back: 1, down: 0.7, off: 0.2 }, rim: 0.335 } as const;

/** Which way the face of something held faces (`held`: its middle, then its rotation): its own up, turned as it lies. */
export const faceOf = (held: ArrayLike<number>): V =>
	unturned(-(held[3] as number), -(held[4] as number), -(held[5] as number), held[6] as number, 0, 1, 0);

/** Where the hand behind a cover on the arm is, for somebody facing `yaw`, and a spot out the way the elbow goes from it: in the world. */
export function armBehind(held: ArrayLike<number>, yaw: number, size: number, hand: V, elbow: V): void {
	const [x, y, z] = [held[0] as number, held[1] as number, held[2] as number];
	const n = faceOf(held);
	// (Level, along it to their right; lying flat, straight across them.)
	let tx = -n.z - Math.cos(yaw) * 0.05;
	let tz = n.x + Math.sin(yaw) * 0.05;
	const l = Math.hypot(tx, tz) || 1;
	tx /= l;
	tz /= l;
	hand.x = x + (tx * ON_ARM.hand - n.x * ON_ARM.behind) * size;
	hand.y = y - n.y * ON_ARM.behind * size;
	hand.z = z + (tz * ON_ARM.hand - n.z * ON_ARM.behind) * size;
	const { back, down, off } = ON_ARM.elbow;
	elbow.x = hand.x - tx * back - n.x * off;
	elbow.y = hand.y - down - n.y * off;
	elbow.z = hand.z - tz * back - n.z * off;
}

/** Where a hand is on its rim: on the side of it that's furthest that way (`dx`, `dy`, `dz`, in the world). In `out`. */
export function rimOf(held: ArrayLike<number>, dx: number, dy: number, dz: number, out: V): void {
	const n = faceOf(held);
	const off = dx * n.x + dy * n.y + dz * n.z;
	const x = dx - n.x * off;
	const y = dy - n.y * off;
	const z = dz - n.z * off;
	const l = Math.hypot(x, y, z) || 1;
	out.x = (held[0] as number) + (x / l) * ON_ARM.rim;
	out.y = (held[1] as number) + (y / l) * ON_ARM.rim;
	out.z = (held[2] as number) + (z / l) * ON_ARM.rim;
}

const LIE = newLie();
/**
 * How far from where the simulation has it what they hold is drawn (m: up). Well up in their hands it's as far as they are
 * themselves (`down`: on a road, or in a crater); till then it's on the ground there is under it, across a kerb maybe.
 */
export function heldUp(f: Readonly<FighterState>, alpha: number, ground: Terrain, down: number): number {
	const kind = f.holdingKind;
	if (f.holding < 0 || f.holdingPerson || !kind) return down;
	const at = (i: number) => mix(f.heldWas[i] as number, f.heldAt[i] as number, alpha);
	const [x, y, z, w] = [3, 4, 5, 6].map((i) => f.heldAt[i] as number) as [number, number, number, number];
	return ground.lay({ x: at(0), y: at(1), z: at(2) }, PROP_SPECS[kind].half, { x, y, z, w }, LIE, down).up;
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

/** A hand on something: where it is, the way its palm faces, and the way that runs if it's a post. */
export interface Grip {
	readonly at: P3;
	readonly palm: P3;
	readonly post: P3;
}
export const newGrip = (): Grip => ({ at: [0, 0, 0], palm: [0, 0, 0], post: [0, 0, 0] });

/** The way a post runs (its own y), or nothing, for anything else: turned as it lies (`qx`…). In `out`. */
export function runs(kind: PropKind, qx: number, qy: number, qz: number, qw: number, out: V): void {
	Object.assign(out, isPost(kind) ? unturned(-qx, -qy, -qz, qw, 0, 1, 0) : { x: 0, y: 0, z: 0 });
}

/**
 * Where each hand is on something swung: `at` is where the swing has it, `gone` how far through that is, `size` the
 * body's and `thick` a hand's (metres). In the fighter's own frame (metres: to their left, up from their feet, ahead).
 */
export function grips(
	kind: PropKind,
	at: Readonly<SwingPlace>,
	gone: Readonly<SwingGone>,
	size: number,
	thick: number,
	left: Grip,
	right: Grip,
): void {
	const half = halfHeld(kind);
	const { under, apart } = palmsOf(kind);
	const how = swingOf(kind)?.how;
	const q = swungAs(kind, at, 0);
	// Its middle, turned with it.
	const c = Math.cos(at.turn);
	const s = Math.sin(at.turn);
	const mx = at.x * c + at.z * s;
	const mz = -at.x * s + at.z * c;
	const line = { x: 0, y: 0, z: 0 };
	runs(kind, q.x, q.y, q.z, q.w, line);
	for (const side of [1, -1] as const) {
		const { at: hand, palm, post } = side === 1 ? left : right;
		post[0] = line.x;
		post[1] = line.y;
		post[2] = line.z;
		// As it's carried: under it (a post lying level: its own y is forward, its z down, and one hand ahead of the other).
		const x = side * apart;
		const up = -under - thick;
		let hx = isPost(kind) ? 0 : x;
		let hy = isPost(kind) ? x : up;
		let hz = isPost(kind) ? -up : 0;
		// The way its palm faces, in the thing's own frame: to its underside (up, and ahead).
		let up1 = 1;
		let on1 = 0;
		if (how === "round") {
			let to: readonly [number, number, number];
			if (isPost(kind)) {
				const [px, py, pz] = side === 1 ? POLE.over : POLE.under;
				to = [px * size, pz * size - at.z / Math.max(0.05, at.into), -py * size];
			} else to = [-half.x + BAT_END.in, BAT_END.out, side === 1 ? BAT_END.up : BAT_END.down];
			hx = mix(hx, to[0], at.into);
			hy = mix(hy, to[1], at.into);
			hz = mix(hz, to[2], at.into);
			// (A bench's slats have the palms on top of them.)
			up1 = mix(1, -1, at.into);
		} else if (how === "down") {
			// Along its underside as it's drawn back and goes over, and then on the back of it.
			const w = smooth(gone.wind);
			const g = smooth(gone.strike);
			hx = side * mix(Math.abs(x), Math.min(PUSHED.apart, half.x * 0.55), w);
			const reach = mix(at.z, 0.45 * size, g);
			hz = Math.max(-half.z - PUSHED.back, (reach - at.z) / Math.cos(at.tip));
			hy = mix(hy, -half.y + PUSHED.up, g);
			up1 = 1 - g;
			on1 = g;
		}
		// Turned as it lies.
		const p = unturned(-q.x, -q.y, -q.z, q.w, hx, hy, hz);
		hand[0] = mx + p.x;
		hand[1] = at.y + p.y;
		hand[2] = mz + p.z;
		// (Round a post, it's to the middle of it from wherever they are.)
		const l = Math.hypot(hx, hz) || 1;
		const n = isPost(kind)
			? unturned(-q.x, -q.y, -q.z, q.w, -hx / l, 0, -hz / l)
			: unturned(-q.x, -q.y, -q.z, q.w, 0, up1, on1);
		palm[0] = n.x;
		palm[1] = n.y;
		palm[2] = n.z;
	}
}
