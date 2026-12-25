import type { SimEvent } from "../sim/events";
import type { Vec3 } from "../sim/vec";
import { heft, IMPACTS, NOT_BLOWS, weighHit } from "./impact";

/**
 * What a blow does to the camera: it's shaken (`Shake`), and its lens jolted
 * by the biggest moments (`Jolt`). Plain state machines, on real seconds:
 * slow motion doesn't draw them out.
 */

/** How the camera's shaken: as one held in the hands is knocked, and steadied. */
export const SHAKE = {
	/** The furthest it swings, for the hardest (radians). */
	most: (1.2 * Math.PI) / 180,
	/** Swings a second, up and down and from side to side (never in step, so it isn't a nod one way). */
	pitch: 13,
	yaw: 16.5,
	/** How fast it settles (1/s). */
	settle: 9,
	/** Something going off (a blast, a wall coming down) shakes it in full from this near the camera, and not at all from this far (metres). */
	near: 10,
	far: 45,
} as const;

export class Shake {
	/** How much of it the player wants, 0 (none) to 1 (Options: "Camera shake"). */
	amount = 1;
	/** Where it's swung to, up and to the side (radians). */
	pitch = 0;
	yaw = 0;
	private left = 0;
	private t = 0;

	/** Something shakes it, this hard (0..1). One weaker than what's still going on is lost in it. */
	hit(strength: number): void {
		const s = Math.min(1, strength);
		if (s <= this.left) return;
		// (From rest it swings out from where it's looking.)
		if (this.left < 0.02) this.t = 0;
		this.left = s;
	}

	/** A frame, `dt` real seconds on. `still`: the picture's held for a blow to be seen (see impact.ts), and this waits. */
	update(dt: number, still: boolean): void {
		if (still || this.left <= 0) {
			this.pitch = 0;
			this.yaw = 0;
			return;
		}
		this.t += dt;
		this.left *= Math.exp(-SHAKE.settle * dt);
		if (this.left < 1e-3) this.left = 0;
		const a = SHAKE.most * this.left * this.amount;
		this.pitch = a * Math.sin(2 * Math.PI * SHAKE.pitch * this.t);
		this.yaw = a * 0.8 * Math.sin(2 * Math.PI * SHAKE.yaw * this.t);
	}

	reset(): void {
		this.pitch = 0;
		this.yaw = 0;
		this.left = 0;
		this.t = 0;
	}
}

/** How much of a shake is felt from this far off (metres), 0..1 (see `SHAKE.near`). */
export function feltFrom(far: number): number {
	return Math.min(1, Math.max(0, (SHAKE.far - far) / (SHAKE.far - SHAKE.near)));
}

/**
 * The lens jolted: the colours part at the edges of the frame, and the
 * exposure kicks up. For the biggest moments only (`joltOf`): it went off
 * more than once a second, oftener for a wall breaking than for a blow, and
 * so said nothing.
 */
export const JOLT = {
	/** Real seconds from one to the next, at the least. */
	rest: 0.5,
	/** How far from the camera it's felt in full, and not at all (metres). */
	near: 8,
	far: 25,
	/** A stomp, a thunderclap or a fault line at least this strong (0..1). */
	strong: 0.5,
	/** Not worth one below this. */
	least: 0.15,
	/** How fast it dies away (1/s). */
	fade: 11,
} as const;

/** What an event jolts the lens by (0..1), and where it was; or null: nothing, for almost everything. */
export function joltOf(e: Readonly<SimEvent>): { strength: number; at: Readonly<Vec3> } | null {
	switch (e.type) {
		case "hit": {
			// (A blow as heavy as knocks the colour out of the picture: see impact.ts.)
			const { weight } = weighHit(e);
			if (NOT_BLOWS.has(e.move) || weight < IMPACTS.fight.from) return null;
			return { strength: heft(weight) * (e.counter ? 0.9 : 0.7), at: e.point };
		}
		case "clash":
			return e.strength < IMPACTS.fight.from ? null : { strength: heft(e.strength) * 0.7, at: e.point };
		case "guardBreak":
			return { strength: 0.5, at: e.point };
		case "stompImpact":
		case "fault":
			return e.power < JOLT.strong ? null : { strength: 0.3 + 0.5 * e.power, at: e.point };
		case "clap":
			return e.power < JOLT.strong ? null : { strength: 0.4 + 0.6 * e.power, at: e.point };
		case "explosion":
			return { strength: 0.9, at: e.point };
		default:
			return null;
	}
}

export class Jolt {
	/** Off with the rest of the flashes (Options: "Impact flashes"). */
	flashes = true;
	/** How far the colours part, and how far the exposure is up, 0..1. */
	fringe = 0;
	lift = 0;
	/** How many there have been (for tests). */
	count = 0;
	private rest = 0;

	/**
	 * Something big (0..1), this far from the camera (metres), and in the
	 * picture or not. `bright`: may the picture brighten for it? (That's a
	 * flash: it takes its turn with the light blows throw. See `Flare`.) True
	 * if the lens jolts.
	 */
	strike(strength: number, far: number, seen: boolean, bright: boolean): boolean {
		const near = Math.min(1, Math.max(0, (JOLT.far - far) / (JOLT.far - JOLT.near)));
		const s = Math.min(1, strength) * near;
		if (!this.flashes || !seen || this.rest > 0 || s < JOLT.least) return false;
		this.fringe = s;
		this.lift = bright ? s : 0;
		this.rest = JOLT.rest;
		this.count++;
		return true;
	}

	update(dt: number): void {
		this.rest = Math.max(0, this.rest - dt);
		const k = Math.exp(-JOLT.fade * dt);
		this.fringe = this.fringe * k < 1e-3 ? 0 : this.fringe * k;
		this.lift = this.lift * k < 1e-3 ? 0 : this.lift * k;
	}

	reset(): void {
		this.fringe = 0;
		this.lift = 0;
		this.count = 0;
		this.rest = 0;
	}
}
