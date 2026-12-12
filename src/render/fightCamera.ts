import type { PerspectiveCamera } from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { angleDelta } from "../sim/vec";

export interface FightCameraOptions {
	pitch: number;
	minDistance: number;
	maxDistance: number;
	/** Fraction of the half-frame the fighters should normally fill. */
	comfortFill: number;
	/** Fraction they may never go beyond; the camera pulls out at once to hold it. */
	hardFill: number;
}

const DEFAULTS: FightCameraOptions = {
	pitch: (17 * Math.PI) / 180,
	minDistance: 9,
	maxDistance: 70,
	comfortFill: 0.65,
	hardFill: 0.88,
};

/** The view from behind the player's shoulder. */
export const CHASE = {
	pitch: (19 * Math.PI) / 180,
	/** The camera tilts to keep an opponent above or below in shot, within these. */
	minPitch: (5 * Math.PI) / 180,
	maxPitch: (48 * Math.PI) / 180,
	/** How much of the angle up (or down) to the opponent the camera tilts by. */
	tilt: 0.7,
	minDistance: 7.5,
	/** It pulls back this far to keep the opponent in shot; the player it keeps in shot at any distance. */
	maxDistance: 22,
	/** The camera looks at a point this share of the way to the opponent, up to so many metres. */
	lead: 0.4,
	maxLead: 2.5,
	/** It sits this far round to one side (radians), so the player's back doesn't hide the fight; less when they're far apart. */
	shoulder: 0.42,
	/** How fast it swings round behind the player (1/s), slower when the fighters are close. */
	turn: 3.5,
	/** And never faster than this (radians a second), even when a throw puts the opponent behind the player. */
	maxTurn: 2.8,
	/** Closer together than this (metres) and it holds its side instead of chasing the line between them. */
	holdWithin: 1,
	/** It lifts to see its fighter from this far up their body (metres) over whatever stands in the way. */
	see: 0.5,
	/** Room the body needs either side of the line of sight (metres). */
	width: 0.35,
};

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
}

/** Exponential smoothing factor for a rate k over dt seconds. */
const ease = (k: number, dt: number) => 1 - Math.exp(-k * dt);

/**
 * The fight's camera, in one of two views.
 *
 * Side-on, it keeps both fighters in shot: it sits at right angles to the
 * line between them, stays on the side it is already on, and pulls back as
 * they separate or one leaps high.
 *
 * In the chase view it stays with the first fighter: behind their shoulder,
 * looking past them at the other, so pushing forward is always toward the
 * opponent. It never lets that fighter out of the frame.
 */
export class FightCamera {
	/** Follow the first fighter from behind, instead of the side-on view of both. */
	chase = false;
	/**
	 * Direction from the target to the camera, as a yaw angle (0 = camera on +z).
	 * The controls are worked out from this.
	 */
	yaw = 0;
	distance = 12;
	/** How far the camera looks down (radians). */
	pitch: number;
	/** How far round to one side of `yaw` the picture is taken from (the chase view's shoulder). */
	private shoulder = 0;
	readonly target: Vec3 = { x: 0, y: 1, z: 0 };
	readonly options: FightCameraOptions;
	private snapped = false;
	/** A big hit: 0..1, pushes the camera in for a moment. */
	private punchIn = 0;
	/** A knockout: 0..1 as the camera closes in and drifts round. */
	private ko = 0;
	private koOn = false;
	/** Extra turn and distance, on top of the framing (the sweep in at the start of a round, the drift round a knockout). */
	private turn = 0;
	private pullBack = 0;

	constructor(options: Partial<FightCameraOptions> = {}) {
		this.options = { ...DEFAULTS, ...options };
		this.pitch = this.options.pitch;
	}

	/** Jump straight to the ideal framing on the next update (after a restart, for instance). */
	snap(): void {
		this.snapped = false;
		this.punchIn = 0;
		this.ko = 0;
		this.koOn = false;
		this.turn = 0;
		this.pullBack = 0;
	}

	/** A big hit just landed (strength 0..1): push in for a moment. Never so far that anyone leaves the frame. */
	punch(strength: number): void {
		this.punchIn = Math.min(1, Math.max(this.punchIn, strength));
	}

	/** Someone's been knocked out (or is back up): close in and drift round them. */
	knockout(on: boolean): void {
		this.koOn = on;
	}

	/** The start of a round: come in from further out and to one side, settling as the round is announced. */
	sweepIn(side = 1): void {
		this.turn = 0.75 * side;
		this.pullBack = 0.55;
	}

	/**
	 * @param a The first fighter: the one the chase view stays with.
	 * @param points Feet and head of every fighter, the first fighter's first, already interpolated.
	 * @param obstacles What might stand between the chase view and its fighter (the first `count` of them).
	 */
	update(
		camera: PerspectiveCamera,
		a: Vec3,
		b: Vec3,
		points: readonly Vec3[],
		dt: number,
		obstacles: readonly Obstacle[] = [],
		count = obstacles.length,
	): void {
		const { minDistance, maxDistance, comfortFill, hardFill } = this.options;
		const dx = b.x - a.x;
		const dz = b.z - a.z;
		const sep = Math.hypot(dx, dz);

		let wantYaw = this.yaw;
		let wantPitch = this.options.pitch;
		let wantShoulder = 0;
		let turnRate = 2.5;
		// Side-on, the camera looks at the point midway between them.
		let lead = sep / 2;
		let lift = (b.y - a.y) / 2 + 1.1;
		if (this.chase) {
			// Behind the player, on the far side of them from the opponent.
			if (sep > CHASE.holdWithin) wantYaw = Math.atan2(-dx, -dz);
			turnRate = CHASE.turn * clamp(sep / 3, 0.3, 1);
			wantShoulder = CHASE.shoulder * clamp(1 - (sep - 4) / 16, 0.4, 1);
			// An opponent up on a roof, or down in the street: tilt toward them.
			const rise = Math.atan2(b.y - a.y, Math.max(sep, 4));
			wantPitch = clamp(CHASE.pitch - rise * CHASE.tilt, CHASE.minPitch, CHASE.maxPitch);
			// A car in the way: look down over it.
			const over = this.pitchOver(a, obstacles, count);
			wantPitch = Math.max(wantPitch, Math.min(over, CHASE.maxPitch));
			// Look a little past the player; at a knockout, at the middle of it all.
			const near = Math.min(sep * CHASE.lead, CHASE.maxLead);
			lead = near + (sep / 2 - near) * this.ko;
			lift = 1.3 + clamp((b.y - a.y) * 0.2, -0.8, 2) * (1 - this.ko) + ((b.y - a.y) / 2) * this.ko;
		} else if (sep > 0.75) {
			// Two perpendiculars to the fighter line; take the one nearer the current side.
			const px = -dz / sep;
			const pz = dx / sep;
			const sameSide = px * Math.sin(this.yaw) + pz * Math.cos(this.yaw) >= 0;
			wantYaw = sameSide ? Math.atan2(px, pz) : Math.atan2(-px, -pz);
		}
		const ux = sep > 1e-3 ? dx / sep : 0;
		const uz = sep > 1e-3 ? dz / sep : 0;
		const wantTarget = { x: a.x + ux * lead, y: a.y + lift, z: a.z + uz * lead };

		if (!this.snapped) {
			this.yaw = wantYaw;
			this.pitch = wantPitch;
			this.shoulder = wantShoulder;
			Object.assign(this.target, wantTarget);
		} else {
			const swing = angleDelta(this.yaw, wantYaw) * ease(turnRate, dt);
			const most = this.chase ? CHASE.maxTurn * dt : Math.PI;
			this.yaw += clamp(swing, -most, most);
			// (Up smartly to keep the fighter in sight, back down gently.)
			this.pitch += (wantPitch - this.pitch) * ease(wantPitch > this.pitch ? 6 : 2, dt);
			this.shoulder += (wantShoulder - this.shoulder) * ease(3, dt);
			const t = ease(8, dt);
			this.target.x += (wantTarget.x - this.target.x) * t;
			this.target.y += (wantTarget.y - this.target.y) * t;
			this.target.z += (wantTarget.z - this.target.z) * t;
		}
		const pitch = this.pitch;
		// Where the picture is taken from (the controls keep to the plain `yaw`).
		const from = this.yaw + this.shoulder;

		// Distance is worked out for where the camera actually points, not where
		// it is heading, so a lagging turn can never push a fighter out of shot.
		const vfov = (camera.fov * Math.PI) / 180;
		const tanV = Math.tan(vfov / 2);
		const tanH = tanV * camera.aspect;
		// Drama: a punch-in fades in a fraction of a second; a knockout holds the camera closer.
		this.punchIn *= Math.exp(-5 * dt);
		this.ko += ((this.koOn ? 1 : 0) - this.ko) * ease(2.2, dt);
		if (this.koOn) this.turn += 0.16 * dt;
		else this.turn *= Math.exp(-2.4 * dt);
		this.pullBack *= Math.exp(-2.4 * dt);
		const close = Math.max(this.punchIn * 0.6, this.ko);
		const fill = comfortFill + (hardFill - 0.04 - comfortFill) * close;
		const nearest = (this.chase ? CHASE.minDistance : minDistance) * (1 - 0.3 * this.ko);
		// (The chase view stays near its fighter, except to show a knockout.)
		const farthest = this.chase ? CHASE.maxDistance + (maxDistance - CHASE.maxDistance) * this.ko : maxDistance;
		const comfort = clamp(this.distanceToFit(points, tanH, tanV, fill, pitch, from), nearest, farthest);
		let hard = clamp(this.distanceToFit(points, tanH, tanV, hardFill, pitch, from), nearest, farthest);
		// Its own fighter it never loses, however far that takes it.
		if (this.chase) {
			const mine = this.distanceToFit(points.slice(0, 2), tanH, tanV, hardFill, pitch, from);
			hard = Math.max(hard, clamp(mine, nearest, maxDistance));
		}
		if (!this.snapped) {
			this.distance = comfort;
			this.snapped = true;
		} else {
			// Pull out quickly, push in slowly, and never closer than keeps everyone in frame.
			// (A punch-in is quick; settling back in after pulling out is slow.)
			const inRate = 1.5 + 9 * this.punchIn + 2 * this.ko;
			this.distance += (comfort - this.distance) * ease(comfort > this.distance ? 6 : inRate, dt);
		}
		this.distance = Math.max(this.distance, hard);

		// The extra turn and distance only move the picture: `yaw` (which the controls
		// are worked out from) stays the plain view.
		const far = this.distance * (1 + this.pullBack);
		const horiz = Math.cos(pitch) * far;
		const view = from + this.turn;
		camera.position.set(
			this.target.x + Math.sin(view) * horiz,
			this.target.y + Math.sin(pitch) * far,
			this.target.z + Math.cos(view) * horiz,
		);
		camera.lookAt(this.target.x, this.target.y, this.target.z);
	}

	/**
	 * How far down the camera must look to see fighter `a` (from `CHASE.see` up
	 * their body) over the tops of whatever stands between it and them.
	 */
	private pitchOver(a: Vec3, obstacles: readonly Obstacle[], count: number): number {
		const from = this.yaw + this.shoulder;
		// The line of sight along the ground, from the fighter back to the camera.
		const fx = Math.sin(from);
		const fz = Math.cos(from);
		const reach = Math.cos(this.pitch) * this.distance + CHASE.maxLead;
		let steepest = 0;
		for (let i = 0; i < count; i++) {
			const o = obstacles[i];
			if (!o) continue;
			const height = o.top - (a.y + CHASE.see);
			if (height < 0.3) continue;
			// In the box's own frame, where it is a plain rectangle.
			const c = Math.cos(o.yaw);
			const s = Math.sin(o.yaw);
			const px = (a.x - o.x) * c - (a.z - o.z) * s;
			const pz = (a.x - o.x) * s + (a.z - o.z) * c;
			const dx = fx * c - fz * s;
			const dz = fx * s + fz * c;
			const hx = o.halfX + CHASE.width;
			const hz = o.halfZ + CHASE.width;
			// Where the line enters and leaves it (metres from the fighter).
			let t0 = Number.NEGATIVE_INFINITY;
			let t1 = Number.POSITIVE_INFINITY;
			if (Math.abs(dx) > 1e-6) {
				const u = (-hx - px) / dx;
				const v = (hx - px) / dx;
				t0 = Math.max(t0, Math.min(u, v));
				t1 = Math.min(t1, Math.max(u, v));
			} else if (Math.abs(px) > hx) continue;
			if (Math.abs(dz) > 1e-6) {
				const u = (-hz - pz) / dz;
				const v = (hz - pz) / dz;
				t0 = Math.max(t0, Math.min(u, v));
				t1 = Math.min(t1, Math.max(u, v));
			} else if (Math.abs(pz) > hz) continue;
			if (t1 < t0 || t1 <= 0 || t0 >= reach) continue;
			steepest = Math.max(steepest, height / Math.max(t0, 0.35));
		}
		return Math.atan(steepest);
	}

	/**
	 * Smallest camera distance at which every point sits within `fill` of the
	 * frame (1 = touching the edge), seen from `yaw` round the current target.
	 */
	private distanceToFit(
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
			const ox = p.x - this.target.x;
			const oy = p.y - this.target.y;
			const oz = p.z - this.target.z;
			const x = ox * right.x + oz * right.z;
			const y = ox * up.x + oy * up.y + oz * up.z;
			const z = ox * back.x + oy * back.y + oz * back.z;
			need = Math.max(need, Math.abs(x) / (tanH * fill) + z, Math.abs(y) / (tanV * fill) + z);
		}
		return need;
	}
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
