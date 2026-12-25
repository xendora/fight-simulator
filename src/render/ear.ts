import { type PerspectiveCamera, Vector3 } from "three/webgpu";
import type { Voice } from "../audio/synth";
import type { Vec3 } from "../sim/vec";

/** How far over the furthest left or right is (1 would be one ear and nothing in the other). */
const ASIDE = 0.85;

/**
 * What the way to a sound does to it. It's as it is up to `near` metres off; past that it's half as loud by some
 * `half` further on, and duller (nothing much over `edge` Hz, less by the share it's further off, and then some), but
 * never quieter than `least`: whatever happens in the block is heard, if only just. Through a wall there's `through`
 * of it, and nothing over `muffled` Hz. In a movie the camera's near one moment and across the street the next, and
 * whoever's watching isn't: it all counts as `film` of as far off as it is.
 */
export const EAR = {
	near: 8,
	half: 22,
	least: 0.31,
	edge: 20000,
	dulls: 14,
	through: 0.5,
	muffled: 750,
	film: 0.65,
} as const;

const at = new Vector3();

/**
 * Where a point in the world sits for the ear: left to right as it is on screen, and quieter and duller the further it
 * is from the camera, or with a wall between (`walled`). Beside the camera it's as far over as it goes, and round
 * behind it comes back to the middle again, duller (`behind`). It goes by the way to it as the camera's turned, not by
 * where it would be drawn: that turns over behind the camera, and everything back there was once heard in the opposite
 * ear. (`reach`: how much of the way to it counts, see `EAR.film`.)
 */
export function heardAt(p: Readonly<Vec3>, camera: PerspectiveCamera, wall = false, reach = 1): Voice {
	const dist = at.set(p.x, p.y, p.z).distanceTo(camera.position);
	at.applyMatrix4(camera.matrixWorldInverse);
	const ahead = -at.z;
	const pan =
		ahead > 0
			? ((at.x * (camera.projectionMatrix.elements[0] ?? 1)) / ahead) * 0.8
			: (at.x / Math.hypot(at.x, ahead)) * ASIDE;
	const far = Number.isFinite(dist) ? dist * reach : 0;
	const level = Math.max(EAR.least, 1 / (1 + (Math.max(0, far - EAR.near) / EAR.half) ** 1.2));
	const cut = Math.min(EAR.edge * Math.min(1, EAR.dulls / far) ** 1.2, wall ? EAR.muffled : EAR.edge);
	return {
		// (Hard up against the camera there's less of a side to it, and right where it is, none.)
		pan: Number.isFinite(pan) ? Math.max(-ASIDE, Math.min(ASIDE, pan)) * Math.min(1, dist) : 0,
		level: wall ? level * EAR.through : level,
		...(ahead < 0 ? { behind: true } : {}),
		...(cut < EAR.edge ? { cut } : {}),
	};
}

/**
 * How near to a sound a wall stops counting (it's on this side of whatever it's up against), and how far round it goes
 * (m).
 */
const ROUND = { short: 1, aside: 0.9 };

/**
 * Is there a whole wall, or a floor, between the ear and a sound? One it can get round isn't: a column, a doorway or a
 * hole somebody's made leaves one side or the other of the straight way to it clear. `between` says whether anything
 * standing is across the line from one place to another (`Destruction.between`).
 */
export function walled(
	between: (a: Readonly<Vec3>, b: Readonly<Vec3>) => boolean,
	ear: Readonly<Vec3>,
	p: Readonly<Vec3>,
): boolean {
	const dx = p.x - ear.x;
	const dy = p.y - ear.y;
	const dz = p.z - ear.z;
	const dist = Math.hypot(dx, dy, dz);
	if (!(dist > ROUND.short)) return false;
	const to = 1 - ROUND.short / dist;
	const flat = Math.hypot(dx, dz) || 1;
	for (const side of [0, ROUND.aside, -ROUND.aside]) {
		const ox = (-dz / flat) * side;
		const oz = (dx / flat) * side;
		const a = { x: ear.x + ox, y: ear.y, z: ear.z + oz };
		if (!between(a, { x: ear.x + dx * to + ox, y: ear.y + dy * to, z: ear.z + dz * to + oz })) return false;
	}
	return true;
}
