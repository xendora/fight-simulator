import type { PerspectiveCamera } from "three/webgpu";
import { CHOOSING } from "../content/choosing";
import type { Vec3 } from "../sim/vec";
import { type Look, takeIn } from "./framing";

/** Where the camera is, which way it looks, and how much it has in its height (degrees). */
export interface StageShot {
	eye: Vec3;
	look: Look;
	fov: number;
}

/** They're kept this far in from the edges of the picture (of the way out from its middle). */
const WITHIN = 0.94;
const DEG = Math.PI / 180;

/** Where whoever's being chosen is looked at from (see `CHOOSING`), in a part of the window of this shape (its width over its height). */
export function stageEye(shape: number): Vec3 {
	const { at, from, camera } = CHOOSING;
	const far = camera.far * Math.max(1, camera.slim / shape);
	return { x: at.x + Math.sin(from * DEG) * far, y: camera.up, z: at.z + Math.cos(from * DEG) * far };
}

/**
 * The select screen's picture of them, by where their feet are and the top of their head: from the same place always,
 * square on to their mark. It's only turned, and no more than it takes, when they leave it: hopping back, and in the air.
 */
export function stageShot(feet: Readonly<Vec3>, top: Readonly<Vec3>, shape: number): StageShot {
	const { at, from, camera } = CHOOSING;
	const eye = stageEye(shape);
	const look: Look = {
		turn: from * DEG + Math.PI,
		tilt: Math.atan2(camera.at - camera.up, Math.hypot(eye.x - at.x, eye.z - at.z)),
	};
	const tall = Math.tan((camera.fov / 2) * DEG) * WITHIN;
	takeIn(look, eye, [feet, top], tall * shape, tall);
	return { eye, look, fov: camera.fov };
}

/** Put the camera there. */
export function setUp(camera: PerspectiveCamera, { eye, look, fov }: StageShot): void {
	const flat = Math.cos(look.tilt);
	camera.position.set(eye.x, eye.y, eye.z);
	camera.up.set(0, 1, 0);
	camera.lookAt(eye.x + Math.sin(look.turn) * flat, eye.y + Math.sin(look.tilt), eye.z + Math.cos(look.turn) * flat);
	if (camera.fov === fov) return;
	camera.fov = fov;
	camera.updateProjectionMatrix();
}
