import RAPIER from "@dimforge/rapier3d-simd-compat";

export { RAPIER };

let ready: Promise<void> | null = null;

/** Load the Rapier WASM once; safe to call many times. */
export function initPhysics(): Promise<void> {
	ready ??= RAPIER.init();
	return ready;
}

/** Gravity for loose physics objects (fighters use their own, in their defs). */
export const WORLD_GRAVITY = -9.81;

export function yawQuat(yaw: number) {
	return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

export function tiltXQuat(angle: number) {
	return { x: Math.sin(angle / 2), y: 0, z: 0, w: Math.cos(angle / 2) };
}
