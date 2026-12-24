import type { Vec3 } from "../sim/vec";

/**
 * What the fight's cameras are worked out with, whichever it is (`FightCamera`, `SideView`): what stands between them
 * and a fighter, and how a picture is made to have everybody in it. Plain sums, with nothing drawn.
 */

/**
 * How much of the straight line from one point to another is clear of
 * walls: 1 for all of it, less for the share of the way to the first wall.
 * What stands out from them (an awning) is as good as a wall to look past;
 * but `built`, only what's built counts: there's no ceiling under an awning.
 */
export type Sight = (from: Readonly<Vec3>, to: Readonly<Vec3>, built?: boolean) => number;

/** Something that can hide a fighter from the camera: an upright box (a car, a crate). */
export interface Obstacle {
	x: number;
	z: number;
	/** Its turn about the vertical. */
	yaw: number;
	halfX: number;
	halfZ: number;
	/** The height of its top. */
	top: number;
	/** Cut in two: only the part of it where `x·X + z·Z + d >= 0` is there (X and Z from its middle, as the world has them). */
	cut?: { x: number; z: number; d: number } | null;
}

/** Exponential smoothing factor for a rate k over dt seconds. */
export const ease = (k: number, dt: number) => 1 - Math.exp(-k * dt);

/** Which way a camera looks: a turn about the vertical (0 along +z) and a tilt (up is above 0), in radians. */
export interface Look {
	turn: number;
	tilt: number;
}

/**
 * Turns a `look` from `eye`, no more than it takes, till all of these are in the picture: no further from its middle
 * than these to either side, and up and down (as tangents). What can't all be is halfway between its outermost.
 * Returns how far from the middle would do for them all.
 */
export function takeIn(
	look: Look,
	eye: Readonly<Vec3>,
	points: readonly Readonly<Vec3>[],
	across: number,
	tall: number,
): { across: number; tall: number } {
	const need = { across: 0, tall: 0 };
	/** How far to turn for what lies between these two angles to be within `most` of the middle. */
	const by = (from: number, to: number, most: number) =>
		to - from > 2 * most ? (from + to) / 2 : Math.max(0, to - most) + Math.min(0, from + most);
	const [wide, high] = [Math.atan(across), Math.atan(tall)];
	// (Turning it one way moves what's in the picture a little the other way, too: the second and third time round are for that.)
	for (let i = 0; i < 3; i++) {
		const [s, c] = [Math.sin(look.turn), Math.cos(look.turn)];
		const [up, flat] = [Math.sin(look.tilt), Math.cos(look.tilt)];
		let [left, right, low, top] = [9, -9, 9, -9];
		for (const p of points) {
			const [x, y, z] = [p.x - eye.x, p.y - eye.y, p.z - eye.z];
			const on = x * s + z * c;
			const deep = on * flat + y * up;
			const aside = Math.atan2(z * s - x * c, deep);
			const above = Math.atan2(y * flat - on * up, deep);
			left = Math.min(left, aside);
			right = Math.max(right, aside);
			low = Math.min(low, above);
			top = Math.max(top, above);
		}
		need.across = Math.tan(Math.min((right - left) / 2, 1.5));
		need.tall = Math.tan(Math.min((top - low) / 2, 1.5));
		look.turn -= by(left, right, wide) / Math.max(flat, 0.3);
		look.tilt += by(low, top, high);
	}
	look.tilt = clamp(look.tilt, -1.5, 1.5);
	return need;
}

/**
 * How far along a line on the ground (a unit vector, `fx` and `fz`) from a point (from the box's middle, `x` and `z`)
 * it comes to something in the street: 0 from inside it, no end if it doesn't.
 */
function entersBox(o: Readonly<Obstacle>, x: number, z: number, fx: number, fz: number): number {
	let t0 = 0;
	let t1 = Number.POSITIVE_INFINITY;
	/** Only where `from + t × by` is under `most`. */
	const under = (from: number, by: number, most: number) => {
		if (Math.abs(by) < 1e-6) {
			if (from > most) t1 = Number.NEGATIVE_INFINITY;
		} else if (by > 0) t1 = Math.min(t1, (most - from) / by);
		else t0 = Math.max(t0, (most - from) / by);
	};
	// (In its own frame, where it is a plain rectangle.)
	const c = Math.cos(o.yaw);
	const s = Math.sin(o.yaw);
	const px = x * c - z * s;
	const pz = x * s + z * c;
	const dx = fx * c - fz * s;
	const dz = fx * s + fz * c;
	under(px, dx, o.halfX);
	under(-px, -dx, o.halfX);
	under(pz, dz, o.halfZ);
	under(-pz, -dz, o.halfZ);
	if (o.cut) under(-(o.cut.x * x + o.cut.z * z), -(o.cut.x * fx + o.cut.z * fz), o.cut.d);
	return t1 < t0 ? Number.POSITIVE_INFINITY : t0;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => t * t * (3 - 2 * t);

/** How the camera looks over what's in the street (see `CHASE.see`). */
export interface Over {
	/** From this far up their body it would see them, as long as it needn't look down by more than `lookOver` for it. */
	see: number;
	/** And more steeply than that, up to `maxPitch`, only to see them from here up. */
	waist: number;
	lookOver: number;
	maxPitch: number;
	/** The room a body needs to either side of the line of sight (metres). */
	width: number;
}

/**
 * How far down the camera must look to see fighter `a` over the tops of
 * whatever stands between it and them (see `c.see`): from round this
 * way (`from`), `reach` along the ground.
 */
export function pitchOver(
	a: Readonly<Vec3>,
	obstacles: readonly Obstacle[],
	count: number,
	from: number,
	reach: number,
	c: Readonly<Over>,
): number {
	// The line of sight along the ground, from the fighter back to the camera.
	const fx = Math.sin(from);
	const fz = Math.cos(from);
	let steepest = 0;
	let needed = 0;
	for (let i = 0; i < count; i++) {
		const o = obstacles[i];
		if (!o) continue;
		const height = o.top - (a.y + c.see);
		if (height < 0.3) continue;
		// How far off it is that way: past them on either side as well as over them, a body's width. (The box as it
		// is, not one made wider by that: stood right beside a car they were in it, and it was in the way whichever
		// way it looked. One they really are in, let go of on top of them, there's no seeing past anyhow.)
		const x = a.x - o.x;
		const z = a.z - o.z;
		let far = entersBox(o, x, z, fx, fz);
		if (far === 0) continue;
		for (const w of [c.width, -c.width]) {
			const at = entersBox(o, x + fz * w, z - fx * w, fx, fz);
			if (at > 0) far = Math.min(far, at);
		}
		if (far >= reach) continue;
		steepest = Math.max(steepest, height / Math.max(far, 0.35));
		needed = Math.max(needed, (height + c.see - c.waist) / Math.max(far, 0.35));
	}
	return Math.max(Math.min(Math.atan(steepest), c.lookOver), Math.min(Math.atan(needed), c.maxPitch));
}

/**
 * Smallest camera distance at which every point sits within `fill` of the
 * frame (1 = touching the edge), seen from `yaw` round the current target.
 */
export function distanceToFit(
	target: Readonly<Vec3>,
	points: readonly Vec3[],
	tanH: number,
	tanV: number,
	fill: number,
	pitch: number,
	yaw: number,
): number {
	const cp = Math.cos(pitch);
	const sp = Math.sin(pitch);
	const sy = Math.sin(yaw);
	const cy = Math.cos(yaw);
	// back: from target toward the camera; right and up: the screen axes.
	const back = { x: sy * cp, y: sp, z: cy * cp };
	const right = { x: cy, y: 0, z: -sy };
	const up = { x: -sy * sp, y: cp, z: -cy * sp };
	let need = 0;
	for (const p of points) {
		const ox = p.x - target.x;
		const oy = p.y - target.y;
		const oz = p.z - target.z;
		const x = ox * right.x + oz * right.z;
		const y = ox * up.x + oy * up.y + oz * up.z;
		const z = ox * back.x + oy * back.y + oz * back.z;
		need = Math.max(need, Math.abs(x) / (tanH * fill) + z, Math.abs(y) / (tanV * fill) + z);
	}
	return need;
}
