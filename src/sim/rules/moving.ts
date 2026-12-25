/**
 * How a fighter gets about: what the character controller makes of a move, what's under their feet, up and down the
 * stairs, and up a wall.
 */

import { MOBILITY } from "../../content/flow";
import { alongFlight, STAIRS, upWay } from "../../content/stairs";
import * as maths from "../../maths";
import { INTACT } from "../destruction";
import { centreOffset, type FighterState, movedBy } from "../fighter";
import type { InputFrame } from "../input";
import { RAPIER } from "../physics";
import { tearing } from "../tear";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { tethered } from "./carrying";
import { propWasHit } from "./strikes";

/**
 * Fighters start this far above their spawn point and drop onto it. Starting
 * exactly in contact makes the character controller treat the ground as
 * already overlapping, and the fighter slowly sinks into it.
 */
const SPAWN_LIFT = 0.05;
export const lifted = (p: Vec3): Vec3 => ({ x: p.x, y: p.y + SPAWN_LIFT, z: p.z });

/** Below this height a fighter is put back at their spawn point. */
export const FALL_LIMIT = -30;
/** The character controller keeps a fighter this far off whatever it's against (m). */
export const SKIN = 0.02;
/** Whoever's on the ground stays on it over a drop of no more than this. */
export const SNAP = 0.3;

/** So much of a move along one axis as keeps them within `reach` of the middle (from further out already: only back in). */
function keptIn(at: number, by: number, reach: number): number {
	if (by > 0 && at + by > reach) return Math.max(0, reach - at);
	if (by < 0 && at + by < -reach) return Math.min(0, -reach - at);
	return by;
}

export interface Collided {
	/** The move handed to the character controller (after fighter-vs-fighter pushes). */
	asked: Vec3;
	moved: Vec3;
	grounded: boolean;
	/** Building chunks it ran into on the way. */
	hits: ChunkHit[];
	/** Over the top of the walls round the arena: held on this side of them, by nothing there is to see. */
	over: boolean;
}

/** Running into a building chunk or a prop: where, and its outward face direction there. */
export interface ChunkHit {
	point: Vec3;
	normal: Vec3;
	/** Set when it was a prop. */
	prop?: number;
	/** Set when it was one of the arena's own walls or blocks. */
	wall?: boolean;
	/** Set when it was a floor inside a building, come down onto. */
	floor?: boolean;
	/** Set when it was the edge of a floor, or the side of a step of the stairs they're on. */
	edge?: boolean;
}

/**
 * Where under a fighter to look for something to stand on (shares of their
 * radius from their middle): the middle, a ring halfway out, and a ring
 * nearly at their edge (wedged on the lip of something, that's all that's
 * under them). Not the very edge: a wall they're sliding down is there.
 */
const UNDERFOOT: readonly (readonly [number, number])[] = [
	[0, 0],
	...[0.55, 0.9].flatMap((r) =>
		Array.from({ length: 8 }, (_, k): [number, number] => [
			r * maths.cos((k * Math.PI) / 4),
			r * maths.sin((k * Math.PI) / 4),
		]),
	),
];
/** How far below their feet it can be and still be what they've landed on (metres). */
const SUPPORT_REACH = 0.2;

/**
 * The wall a fighter is running up, if any: in the air, free to move,
 * against a building's wall and pushing the stick into it (see MOBILITY).
 * Returns the way into the wall, along the ground.
 */
export function wallFor(
	sim: Works,
	f: FighterState,
	hits: readonly ChunkHit[],
	input: InputFrame,
): { x: number; z: number } | null {
	if (f.grounded || f.action.kind !== "free" || f.wallTicks >= MOBILITY.wallRun.max) return null;
	const stick = maths.hypot(input.moveX, input.moveZ);
	if (stick < 0.5) return null;
	// (Off the edge of a floor and down onto the stairs under it, they land on those: up the wall beside them, there's
	// only the ceiling.)
	const flight = sim.destruction?.flightAt(f.pos.x, f.pos.y, f.pos.z);
	if (flight && sim.destruction?.canClimb(flight)) return null;
	for (const h of hits) {
		// A wall, not a roof's edge or a car, nor a floor's: a building chunk met side on.
		if (h.prop !== undefined || h.edge || Math.abs(h.normal.y) > 0.3) continue;
		const nx = h.normal.x;
		const nz = h.normal.z;
		const len = maths.hypot(nx, nz);
		if (len < 1e-3) continue;
		// Whichever way the normal is given, "into the wall" is the way the stick is pushing.
		const dot = (input.moveX * nx + input.moveZ * nz) / (len * stick);
		if (Math.abs(dot) < MOBILITY.wallRun.into) continue;
		const sign = dot > 0 ? 1 : -1;
		return { x: (nx / len) * sign, z: (nz / len) * sign };
	}
	return null;
}

/**
 * Slide a fighter's move along the world. Colliders only move on
 * world.step(), so this can be called again for the same tick with a
 * corrected move. Fighters ignore each other here (kinematic bodies are
 * excluded); contactDepth keeps them apart.
 */
export function collide(sim: Works, i: number, want: Vec3, frozen: boolean): Collided {
	const f = sim.fighters[i] as FighterState;
	if (frozen) return { asked: want, moved: { x: 0, y: 0, z: 0 }, grounded: f.grounded, hits: [], over: false };
	want = tethered(sim, f, want);
	// Fixed things block fighters, and so do props; loose debris doesn't (fighters shove it aside).
	const props = sim.props;
	// (Hurled at the far wall, they go through everything on the way: see boreThrough.)
	// (And so does someone tearing through: what's in their way is broken as they come to it.)
	sim.passing = (f.action.kind === "launched" && f.action.rocket === true) || tearing(f);
	if (!sim.passing) {
		const stairs = onStairs(sim, i, want);
		if (stairs) return stairs;
	}
	// (Only someone on the ground is kept on it: a body in the air isn't to be pulled down onto
	// whatever is just below it.)
	let m = controlled(sim, i, want, f.grounded);
	// (Keeping them down on it, it takes no notice of what's up against their side already: with their hip to the edge of
	// a floor, they were let down into that.)
	if (f.grounded && m.y < Math.min(0, want.y) - 0.004 && wedged(sim, f, m)) m = controlled(sim, i, want, false);
	if (f.grounded && !sim.passing) m = inByHead(sim, i, want, m) ?? m;
	const land = sim.passing ? null : downOnStairs(sim, f, m);
	sim.passing = false;
	// The world ends at the walls round it, however high up they are: run up one, or glided at off a roof, they once
	// went over the top, fell for a second and more, and were put back where they had started. (A hair further out
	// than the walls themselves hold them, so that where there's a wall it's the wall that stops them.)
	const reach = sim.arena.halfSize - f.def.radius - SKIN / 2;
	const x = keptIn(f.pos.x, m.x, reach);
	const z = keptIn(f.pos.z, m.z, reach);
	const { hits, clear } = met(sim, f);
	// Against a wall of stacked chunks the controller can call the join between two of them
	// ground. Landing means something is underfoot: if nothing is, they haven't landed.
	let grounded = sim.controller.computedGrounded();
	if (land !== null && grounded) {
		// (On a flight of stairs it's the slope of it that's underfoot, and nothing over that.)
		const y = Math.max(land - f.pos.y, Math.min(m.y, want.y));
		m = { x: m.x, y, z: m.z };
		grounded = f.pos.y + y <= land + 1e-6;
	} else if (grounded && !f.grounded && props) {
		const under = underfoot(sim, f, m);
		const post = under === null ? undefined : props.propOf(under);
		if (under === null) grounded = false;
		else if (post !== undefined && props.standing(post)) {
			// Nothing thin holds a fighter up: come down on a hydrant or a post, and it breaks under them.
			const at = props.position(post);
			const hit = props.hit(post, at, { x: 0, y: 0, z: 0 }, props.health(post));
			propWasHit(sim, post, at, 0.6, hit, movedBy(f));
			grounded = false;
		}
	}
	// The ground is flat, its top at 0 everywhere, with nothing under it: whoever is on it stays on it till they jump
	// or come to something. (The controller's sums are a little out on one as wide as the plain's. At a sprint they
	// had a body sink into it, on some lines, by a third of a metre and more; and at a dash hop up off it, a hand's
	// breadth, which ended one dash in five.)
	let up = m.y;
	const along = clear && f.grounded && want.y <= 0 && f.pos.y < SKIN * 3;
	if ((along || f.pos.y + up < SKIN / 2) && Math.max(Math.abs(f.pos.x), Math.abs(f.pos.z)) < sim.arena.halfSize) {
		up = SKIN - f.pos.y;
		grounded = true;
	}
	return { asked: want, moved: { x, y: up, z }, grounded, hits, over: x !== m.x || z !== m.z };
}

/**
 * In the air by a flight of stairs, once they've made this move, and still over the slope of it: how high that is there.
 * Null: they aren't. (With a shoulder to the wall there, the controller had them down a good way over it, and they
 * stayed there.)
 */
function downOnStairs(sim: Works, f: Readonly<FighterState>, moved: Readonly<Vec3>): number | null {
	const d = sim.destruction;
	if (!d || f.grounded || moved.y > 0) return null;
	const [x, y, z] = [f.pos.x + moved.x, f.pos.y + moved.y, f.pos.z + moved.z];
	const flight = d.flightBy(x, y, z, f.def.radius);
	const on = flight && d.stairsUnder(flight, x, z, f.def.radius, SKIN);
	return on !== null && y > on + 0.03 ? on : null;
}

/** What the character controller makes of a fighter's move (`kept`: on the ground, over a small drop). */
function controlled(sim: Works, i: number, want: Vec3, kept: boolean): Vec3 {
	if (kept) sim.controller.enableSnapToGround(SNAP);
	else sim.controller.disableSnapToGround();
	sim.controller.computeColliderMovement(
		sim.colliders[i] as InstanceType<typeof RAPIER.Collider>,
		want,
		RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		undefined,
		// (Answered from our own records: calling into the physics engine here, mid-query, isn't allowed.)
		(c) => blocksFighters(sim, c.handle),
	);
	return sim.controller.computedMovement();
}

/** Would this move put a fighter into something solid, by more than a graze? */
function wedged(sim: Works, f: Readonly<FighterState>, moved: Readonly<Vec3>): boolean {
	const { halfHeight, radius } = f.def;
	const inTheWay = sim.world.intersectionWithShape(
		{ x: f.pos.x + moved.x, y: f.pos.y + moved.y + halfHeight + radius, z: f.pos.z + moved.z },
		{ x: 0, y: 0, z: 0, w: 1 },
		new RAPIER.Capsule(halfHeight, radius - SKIN / 2),
		RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		undefined,
		undefined,
		undefined,
		(c) => blocksFighters(sim, c.handle),
	);
	return inTheWay !== null;
}

/** What a fighter came up against in the move just worked out: buildings, props and the world's walls. `clear`: nothing but the ground. */
function met(sim: Works, f: Readonly<FighterState>): { hits: ChunkHit[]; clear: boolean } {
	const hits: ChunkHit[] = [];
	let clear = true;
	for (let k = 0; k < sim.controller.numComputedCollisions(); k++) {
		const c = sim.controller.computedCollision(k);
		const handle = c?.collider?.handle;
		if (handle === undefined || !c) continue;
		if (!sim.grounds.has(handle)) clear = false;
		const prop = sim.props?.propOf(handle);
		const wall = sim.arenaWalls.has(handle);
		const chunk = sim.destruction?.chunkOf(handle);
		if (prop === undefined && !wall && chunk === undefined) continue;
		const hit: ChunkHit = {
			point: { x: c.witness1.x, y: c.witness1.y, z: c.witness1.z },
			normal: { x: c.normal1.x, y: c.normal1.y, z: c.normal1.z },
			prop,
		};
		if (wall) hit.wall = true;
		const kind = chunk === undefined ? undefined : sim.destruction?.def(chunk).kind;
		if (kind === "floor" || kind === "stair") {
			if (c.normal1.y > 0.5) hit.floor = true;
			else if (kind === "floor" || sim.destruction?.flightAt(f.pos.x, f.pos.y, f.pos.z)) hit.edge = true;
		}
		hits.push(hit);
	}
	return { hits, clear };
}

/**
 * Whoever's on their feet by a flight of stairs goes up it, and down it, as they walk: at their own pace along the slope
 * from the edge of one step to the edge of the next (`Destruction.stairsUnder`), and onto the foot of it from beside it
 * as well. The character controller is asked only about what's round the stairs, never about the steps. (With a shoulder
 * along the wall beside them it's the wall that it finds under them, and it left them in the air; and nobody could get on
 * from the side.) Null: there's none here to walk on. What's more than a step up of one is a wall, like any other.
 */
function onStairs(sim: Works, i: number, want: Readonly<Vec3>): Collided | null {
	const f = sim.fighters[i] as FighterState;
	const d = sim.destruction;
	if (!d || !f.grounded || want.y > 0) return null;
	const r = f.def.radius;
	const pace = maths.hypot(want.x, want.z);
	const flight = d.flightBy(f.pos.x, f.pos.y, f.pos.z, r + SKIN + pace);
	if (!flight) return null;
	const { climbs, rises, edge } = STAIRS;
	const under = (x: number, z: number) => d.stairsUnder(flight, x, z, r, SKIN);
	const at = alongFlight(flight, f.pos.x, f.pos.z);
	const [ux, uz] = upWay(flight.up);
	const [ox, oz] = upWay(flight.off);
	let along = want.x * ux + want.z * uz;
	let out = want.x * ox + want.z * oz;
	const here = under(f.pos.x, f.pos.z);
	if (here !== null && Math.abs(f.pos.y - here) < 0.05 && here > flight.foot.y + SKIN + 0.01) {
		along *= flight.tread / maths.hypot(flight.tread, flight.rise);
	}
	let to = under(f.pos.x + ux * along + ox * out, f.pos.z + uz * along + oz * out);
	// With their head coming up to the floor over it, they keep in by the wall till they're up through that.
	const next = to ?? here;
	const crown = f.pos.y + 2 * centreOffset(f.def);
	if (next !== null && next + crown - f.pos.y + SKIN > flight.lid && next < flight.head.y - climbs) {
		const past = at.out + out - (flight.wide / 2 - r - SKIN);
		if (past > 0) {
			const step = Math.min(past, Math.max(pace, 0.04));
			out -= step;
			if (past > step + 1e-6 && along > 0) along = 0;
			to = under(f.pos.x + ux * along + ox * out, f.pos.z + uz * along + oz * out);
		}
	}
	if (to === null || to - f.pos.y > climbs || to - f.pos.y < -SNAP) return null;
	// (Out over the edge of it, they go off that.)
	if (to < f.pos.y - 0.001 && Math.abs(at.out + out) > flight.wide / 2 + r * edge) return null;
	let rise = Math.min(to - f.pos.y, rises + Math.max(0, along) * (flight.rise / flight.tread));
	// (Off to the side by the head of it, onto the floor there: a step up, as it is on from beside it at the foot.)
	const over = flight.head.y + SKIN - f.pos.y;
	if (out > 0 && over <= climbs && at.out + out + r > flight.wide / 2) rise = Math.max(rise, Math.min(over, rises));
	sim.onSteps = flight;
	const m = controlled(sim, i, { x: ux * along + ox * out, y: rise, z: uz * along + oz * out }, false);
	const { hits } = met(sim, f);
	const on = under(f.pos.x + m.x, f.pos.z + m.z);
	let y = f.pos.y + m.y;
	// (Let down onto it, there may be something against their side there: the edge of the floor they're getting off to.)
	const lip = on !== null && on < y - 0.004 && wedged(sim, f, { x: m.x, y: on - f.pos.y, z: m.z });
	sim.onSteps = null;
	if (on === null) return null;
	// (Something over them keeps them down: then there's no going on up.)
	if (m.y < rise - 0.01 && y < on - 0.02) {
		return { asked: want, moved: { x: 0, y: 0, z: 0 }, grounded: true, hits, over: false };
	}
	// (Stood on something that's lying on the stairs, or stepping up off them to the floor, that's what they're on.)
	if (m.y < rise + 0.01 && !lip) y = Math.min(on, f.pos.y + Math.max(rise, 0));
	return { asked: want, moved: { x: m.x, y: y - f.pos.y, z: m.z }, grounded: true, hits, over: false };
}

/**
 * Stepping off the floor onto the stairs down from it, with the next flight up over them, there's only room for a head
 * by the top: so whoever that's holding up goes straight in there, or along to it first. Null: they aren't held up.
 */
function inByHead(sim: Works, i: number, want: Readonly<Vec3>, moved: Readonly<Vec3>): Vec3 | null {
	const f = sim.fighters[i] as FighterState;
	const pace = maths.hypot(want.x, want.z);
	if (pace < 0.01 || maths.hypot(moved.x, moved.z) > pace / 4) return null;
	const flight = sim.destruction?.flightDown(f.pos.x, f.pos.y, f.pos.z, f.def.radius);
	if (!flight) return null;
	const [ox, oz] = upWay(flight.off);
	if (-(want.x * ox + want.z * oz) < pace / 3) return null;
	const m = controlled(sim, i, { x: -ox * pace, y: want.y, z: -oz * pace }, false);
	if (maths.hypot(m.x, m.z) > pace / 2) return m;
	const [ux, uz] = upWay(flight.up);
	return controlled(sim, i, { x: ux * pace, y: want.y, z: uz * pace }, false);
}

/** The way down the flight of stairs that a fighter's on, if they're any way up one, and how high they are there (`y`). */
export function downStairs(sim: Works, f: Readonly<FighterState>): { x: number; y: number; z: number } | null {
	const d = sim.destruction;
	const flight = d?.flightAt(f.pos.x, f.pos.y, f.pos.z);
	if (!d || !flight || f.pos.y < flight.foot.y + STAIRS.tumble.from) return null;
	const on = d.stairsUnder(flight, f.pos.x, f.pos.z, f.def.radius, SKIN);
	if (on === null || f.pos.y > on + SNAP) return null;
	const [x, z] = upWay(flight.up);
	return { x: -x, y: on, z: -z };
}

/**
 * Is there something solid under a fighter's feet once they've made this
 * move: straight below their middle, or below a point out toward their
 * edge on any side (standing on a ledge, or wedged on the lip of something)?
 * Returns its collider, or null if there's nothing.
 */
function underfoot(sim: Works, f: FighterState, moved: Readonly<Vec3>): number | null {
	const r = f.def.radius;
	const x = f.pos.x + moved.x;
	const y = f.pos.y + moved.y + r;
	const z = f.pos.z + moved.z;
	for (const [ox, oz] of UNDERFOOT) {
		const ray = new RAPIER.Ray({ x: x + ox * r, y, z: z + oz * r }, { x: 0, y: -1, z: 0 });
		const hit = sim.world.castRay(
			ray,
			r + SUPPORT_REACH,
			true,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => blocksFighters(sim, c.handle),
		);
		if (hit) return hit.collider.handle;
	}
	return null;
}

/** Does a collider stop fighters? Intact building chunks and props do; loose debris doesn't. */
export function blocksFighters(sim: Works, handle: number): boolean {
	const d = sim.destruction;
	const chunk = d?.chunkOf(handle);
	if (d && chunk !== undefined) {
		return !sim.passing && d.state(chunk) === INTACT && !(sim.onSteps && d.isStep(chunk, sim.onSteps));
	}
	const prop = sim.props?.propOf(handle);
	if (sim.props && prop !== undefined) return !sim.passing && sim.props.blocks(handle);
	return true;
}

export function respawn(sim: Works, f: FighterState): void {
	const spawn = lifted(sim.arena.spawns[f.index]);
	f.pos = { ...spawn };
	f.prevPos = { ...spawn };
	f.vel = { x: 0, y: 0, z: 0 };
	const body = sim.bodies[f.index] as InstanceType<typeof RAPIER.RigidBody>;
	body.setTranslation({ x: spawn.x, y: spawn.y + centreOffset(f.def), z: spawn.z }, true);
}
