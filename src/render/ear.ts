import { type PerspectiveCamera, Vector3 } from "three/webgpu";
import type { Voice } from "../audio/synth";
import type { Vec3 } from "../sim/vec";

/** How far over the furthest left or right is (1 would be one ear and nothing in the other). */
const ASIDE = 0.85;

const at = new Vector3();

/**
 * Where a point in the world sits for the ear: left to right as it is on screen, and quieter the further it is from
 * the camera. Beside the camera it's as far over as it goes, and round behind it comes back to the middle again, duller
 * (`behind`). It goes by the way to it as the camera's turned, not by where it would be drawn: that turns over behind
 * the camera, and everything back there was once heard in the opposite ear.
 */
export function heardAt(p: Readonly<Vec3>, camera: PerspectiveCamera): Voice {
	const dist = at.set(p.x, p.y, p.z).distanceTo(camera.position);
	at.applyMatrix4(camera.matrixWorldInverse);
	const ahead = -at.z;
	const pan =
		ahead > 0
			? ((at.x * (camera.projectionMatrix.elements[0] ?? 1)) / ahead) * 0.8
			: (at.x / Math.hypot(at.x, ahead)) * ASIDE;
	return {
		// (Hard up against the camera there's less of a side to it, and right where it is, none.)
		pan: Number.isFinite(pan) ? Math.max(-ASIDE, Math.min(ASIDE, pan)) * Math.min(1, dist) : 0,
		level: Number.isFinite(dist) ? Math.max(0.35, Math.min(1, 1.25 - dist / 55)) : 1,
		...(ahead < 0 ? { behind: true } : {}),
	};
}
