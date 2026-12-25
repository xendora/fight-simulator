import RAPIER from "@dimforge/rapier3d-simd-compat";
import * as maths from "../maths";
import { DT } from "./time";

export { RAPIER };

let ready: Promise<void> | null = null;

/** Load the Rapier WASM once; safe to call many times. */
export function initPhysics(): Promise<void> {
	ready ??= RAPIER.init();
	return ready;
}

/** Gravity for loose physics objects (fighters use their own, in their defs). */
export const WORLD_GRAVITY = -9.81;
/** How quickly anything loose slows down on its way through the air (a share of its speed a second). */
export const DRAG = 0.2;

/**
 * How fast up (m/s) something loose has to leave, going along at `speed`, to have risen `up` metres by the time it has
 * gone `far` (metres), or as near that as it is after `most` seconds (falling `falling` times as fast as most things: see
 * `PropSpec.falls`). Worked out as the physics steps it, not as a smooth
 * curve: slowed a little each tick, and the fall in a tick taken in four parts.
 */
export function lob(far: number, up: number, speed: number, most: number, falling = 1): number {
	const g = WORLD_GRAVITY * falling;
	const keeps = 1 / (1 + DT * DRAG);
	// How far it goes, and what gravity gives it, for each m/s it left with.
	let along = 0;
	let left = 1;
	let falls = 0;
	let fell = 0;
	for (let t = 0; t < most && along * speed < far; t += DT) {
		along += left * DT;
		fell += (falls + 0.625 * g * DT) * DT;
		left *= keeps;
		falls = (falls + g * DT) * keeps;
	}
	return (up - fell) / Math.max(along, 0.15);
}

export function tiltXQuat(angle: number) {
	return { x: maths.sin(angle / 2), y: 0, z: 0, w: maths.cos(angle / 2) };
}
