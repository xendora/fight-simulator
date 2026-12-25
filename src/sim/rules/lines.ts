/**
 * What's in the way along a line, and how much room there is for somebody.
 */

import type { Quat } from "../../content/swings";
import * as maths from "../../maths";
import { INTACT } from "../destruction";
import { centreOffset, type FighterState } from "../fighter";
import { RAPIER } from "../physics";
import { unrotate } from "../props";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { blocksFighters, SKIN } from "./moving";

/** The two lines `firstAlong` looks along: how far up from the point it's given, and how far to the side (metres). */
const LOOK = [
	[1, 0],
	[1.12, 0.06],
] as const;
/** And the two `clearAlong` does: how far down from it, and how far to the side. */
const UNDER = [
	[0, 0],
	[0.25, 0.06],
] as const;
/** Looking for a window to throw someone through, `firstAlong` is asked from this much higher (metres). */
const WINDOW_UP = 0.6;

/** The nearest point of a box (its middle, how it lies, half its size) to a place. */
export function nearestOn(half: Readonly<Vec3>, at: Readonly<Vec3>, q: Readonly<Quat>, to: Readonly<Vec3>): Vec3 {
	const l = unrotate(q, { x: to.x - at.x, y: to.y - at.y, z: to.z - at.z });
	l.x = Math.max(-half.x, Math.min(half.x, l.x));
	l.y = Math.max(-half.y, Math.min(half.y, l.y));
	l.z = Math.max(-half.z, Math.min(half.z, l.z));
	const w = unrotate({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, l);
	return { x: at.x + w.x, y: at.y + w.y, z: at.z + w.z };
}

/**
 * How far along a level line from a point (at chest height) the first
 * thing solid to fighters is: a wall, block, intact building or prop. Up
 * to `max`. For the AI, between ticks.
 */
export function solidAlong(sim: Works, from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
	return firstAlong(sim, from, dirX, dirZ, max, (handle) => blocksFighters(sim, handle));
}

/**
 * How far along that line the first thing worth throwing someone into is (a car, a post, a pump, a building's
 * window: see THROW_ONTO), if it's the first thing there at all; `max` if not.
 */
export function ontoAlong(sim: Works, from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
	const d = sim.destruction;
	const props = sim.props;
	// (The first thing there, and the first of this kind: the same one, give or take the hair's breadth between two chunks.)
	const which = (p: Readonly<Vec3>, first: number, is: (handle: number) => boolean) => {
		const reach = Math.min(max, first + 0.03);
		const far = first < max ? firstAlong(sim, p, dirX, dirZ, reach, is) : reach;
		return first < max && far < reach ? far : max;
	};
	const first = solidAlong(sim, from, dirX, dirZ, max);
	const thing = which(from, first, (h) => props?.propOf(h) !== undefined && blocksFighters(sim, h));
	if (thing < max || !d) return thing;
	// (A window's sill is a metre up or more: over the line anything standing in the street is met on.)
	const up = { x: from.x, y: from.y + WINDOW_UP, z: from.z };
	const window = which(up, solidAlong(sim, up, dirX, dirZ, max), (h) => {
		const chunk = d.chunkOf(h);
		return chunk !== undefined && d.state(chunk) === INTACT && d.def(chunk).kind === "window";
	});
	return window < first + 0.2 ? window : max;
}

/**
 * How far a fighter could rise straight up from where they are before the top of them met anything solid to
 * fighters (a ceiling, a roof, a car's underside, the flight of stairs over this one), up to `max`: all of them, but
 * for a few centimetres off their sides, so that what they're up against doesn't count. For setting someone's height
 * directly (a throw letting go): never into a roof.
 */
export function headroom(sim: Works, f: Readonly<FighterState>, max: number): number {
	const r = f.def.radius * 0.85;
	const hit = sim.world.castShape(
		{ x: f.pos.x, y: f.pos.y + centreOffset(f.def) + f.def.radius - r, z: f.pos.z },
		{ x: 0, y: 0, z: 0, w: 1 },
		{ x: 0, y: 1, z: 0 },
		new RAPIER.Capsule(f.def.halfHeight, r),
		0,
		max,
		false,
		RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		undefined,
		undefined,
		undefined,
		(c) => blocksFighters(sim, c.handle),
	);
	return hit ? hit.time_of_impact : max;
}

/** How far a fighter could go this way along the ground before any of them came up against something solid, up to `max`. */
export function freeWay(sim: Works, f: Readonly<FighterState>, dirX: number, dirZ: number, max: number): number {
	// (A little narrower than they are, and off whatever they're standing on.)
	const hit = sim.world.castShape(
		{ x: f.pos.x, y: f.pos.y + centreOffset(f.def) + SKIN, z: f.pos.z },
		{ x: 0, y: 0, z: 0, w: 1 },
		{ x: dirX, y: 0, z: dirZ },
		new RAPIER.Capsule(f.def.halfHeight - SKIN, f.def.radius - SKIN),
		SKIN,
		max,
		false,
		RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		undefined,
		undefined,
		undefined,
		(c) => blocksFighters(sim, c.handle),
	);
	return hit ? Math.max(0, hit.time_of_impact) : max;
}

/**
 * How far along a line from a point (`dir`: a unit vector, not always level) the first thing solid to fighters is, up
 * to `max`. Along that line and one a little under it and to the side: a car's roof comes up to about the height of a
 * chest, and what goes over it by a finger's breadth hasn't gone over it.
 */
export function clearAlong(sim: Works, from: Readonly<Vec3>, dir: Readonly<Vec3>, max: number): number {
	const flat = maths.hypot(dir.x, dir.z) || 1;
	let first = max;
	for (const [down, aside] of UNDER) {
		const at = { x: from.x - (dir.z / flat) * aside, y: from.y - down, z: from.z + (dir.x / flat) * aside };
		const hit = sim.world.castRay(
			new RAPIER.Ray(at, { x: dir.x, y: dir.y, z: dir.z }),
			first,
			true,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => blocksFighters(sim, c.handle),
		);
		if (hit) first = Math.min(first, hit.timeOfImpact);
	}
	return first;
}

/**
 * How far along a level line from a point (at chest height) the first
 * intact building wall is, up to `max`: something a body can be smashed
 * through. For the AI, between ticks.
 */
export function buildingAlong(sim: Works, from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
	const d = sim.destruction;
	if (!d) return max;
	return firstAlong(sim, from, dirX, dirZ, max, (handle) => {
		const chunk = d.chunkOf(handle);
		return chunk !== undefined && d.state(chunk) === INTACT;
	});
}

/**
 * Looking along a level line a metre up from a point: how far off the first collider that `stops` it is.
 * Along two lines a hand's breadth apart, whichever is stopped sooner. There's a gap between any two of a
 * building's chunks, if only of a few centimetres (`SMASH.inset`), and one line alone can run along it: where
 * a building's rows are a metre tall it did so every time, and the AI saw straight through the walls.
 */
function firstAlong(
	sim: Works,
	from: Readonly<Vec3>,
	dirX: number,
	dirZ: number,
	max: number,
	stops: (handle: number) => boolean,
): number {
	const len = maths.hypot(dirX, dirZ);
	if (len < 1e-6) return max;
	const x = dirX / len;
	const z = dirZ / len;
	let first = max;
	for (const [up, aside] of LOOK) {
		const ray = new RAPIER.Ray({ x: from.x - z * aside, y: from.y + up, z: from.z + x * aside }, { x, y: 0, z });
		const hit = sim.world.castRay(
			ray,
			first,
			true,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => stops(c.handle),
		);
		if (hit) first = Math.min(first, hit.timeOfImpact);
	}
	return first;
}
