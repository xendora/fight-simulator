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

/** Exponential smoothing factor for a rate k over dt seconds. */
const ease = (k: number, dt: number) => 1 - Math.exp(-k * dt);

/**
 * Side-on camera that keeps both fighters in shot: it sits at right angles
 * to the line between them, stays on the side it is already on, and pulls
 * back as they separate or one leaps high.
 */
export class FightCamera {
	/** Direction from the target to the camera, as a yaw angle (0 = camera on +z). */
	yaw = 0;
	distance = 12;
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
	 * @param points Feet and head of every fighter, already interpolated.
	 */
	update(camera: PerspectiveCamera, a: Vec3, b: Vec3, points: readonly Vec3[], dt: number): void {
		const { pitch, minDistance, maxDistance, comfortFill, hardFill } = this.options;
		const dx = b.x - a.x;
		const dz = b.z - a.z;
		const sep = Math.hypot(dx, dz);

		let wantYaw = this.yaw;
		if (sep > 0.75) {
			// Two perpendiculars to the fighter line; take the one nearer the current side.
			const px = -dz / sep;
			const pz = dx / sep;
			const sameSide = px * Math.sin(this.yaw) + pz * Math.cos(this.yaw) >= 0;
			wantYaw = sameSide ? Math.atan2(px, pz) : Math.atan2(-px, -pz);
		}
		const wantTarget = {
			x: (a.x + b.x) / 2,
			y: (a.y + b.y) / 2 + 1.1,
			z: (a.z + b.z) / 2,
		};

		if (!this.snapped) {
			this.yaw = wantYaw;
			Object.assign(this.target, wantTarget);
		} else {
			this.yaw += angleDelta(this.yaw, wantYaw) * ease(2.5, dt);
			const t = ease(8, dt);
			this.target.x += (wantTarget.x - this.target.x) * t;
			this.target.y += (wantTarget.y - this.target.y) * t;
			this.target.z += (wantTarget.z - this.target.z) * t;
		}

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
		const nearest = minDistance * (1 - 0.3 * this.ko);
		const comfort = clamp(this.distanceToFit(points, tanH, tanV, fill, pitch), nearest, maxDistance);
		const hard = clamp(this.distanceToFit(points, tanH, tanV, hardFill, pitch), nearest, maxDistance);
		if (!this.snapped) {
			this.distance = comfort;
			this.snapped = true;
		} else {
			// Pull out quickly, push in slowly, and never closer than keeps everyone in frame.
			// (A punch-in is quick; settling back in after pulling out is slow.)
			const inRate = 1.5 + 9 * this.punchIn + 2 * this.ko;
			this.distance += (comfort - this.distance) * ease(comfort > this.distance ? 6 : inRate, dt);
			this.distance = Math.max(this.distance, hard);
		}

		// The extra turn and distance only move the picture: `yaw` (which the controls
		// are worked out from) stays the plain side-on view.
		const far = this.distance * (1 + this.pullBack);
		const horiz = Math.cos(pitch) * far;
		const view = this.yaw + this.turn;
		camera.position.set(
			this.target.x + Math.sin(view) * horiz,
			this.target.y + Math.sin(pitch) * far,
			this.target.z + Math.cos(view) * horiz,
		);
		camera.lookAt(this.target.x, this.target.y, this.target.z);
	}

	/**
	 * Smallest camera distance at which every point sits within `fill` of the
	 * frame (1 = touching the edge), for the current yaw, pitch and target.
	 */
	private distanceToFit(points: readonly Vec3[], tanH: number, tanV: number, fill: number, pitch: number): number {
		const cp = Math.cos(pitch);
		const sp = Math.sin(pitch);
		const sy = Math.sin(this.yaw);
		const cy = Math.cos(this.yaw);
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
