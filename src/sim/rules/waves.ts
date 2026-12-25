/**
 * Thunderclaps' waves and fault lines, on their way out from whoever let them go.
 */

import { SMASH } from "../../content/city";
import { CROWD } from "../../content/crowd";
import { units } from "../../content/damage";
import { CLAP, FAULT, range, TEAR } from "../../content/power";
import { PROP_SPECS } from "../../content/props";
import type { Flight } from "../../content/stairs";
import * as maths from "../../maths";
import { clapHits, letClap, type Wave } from "../clap";
import type { CombatContext } from "../combat";
import { type Destruction, INTACT } from "../destruction";
import { type Fault, faultHits, letFault } from "../fault";
import { centreOffset, type FighterState } from "../fighter";
import { RAPIER } from "../physics";
import { DT } from "../time";
import type { Vec3 } from "../vec";
import { type Front, inFront, levelOf, outTo, waveLeft } from "../wave";
import type { Works } from "../works";
import { putDown } from "./carrying";
import { noteDebris, sayOff } from "./falling";
import { propWasHit, smashAt } from "./strikes";

/**
 * Thunderclaps (see CLAP). A clap whose hands have just met sends its
 * shockwave off; and every wave on its way moves on a tick, having its say
 * over whatever its front crosses: walls, rubble and furniture, the
 * opponent, the street's props, the crowd, and the boundary wall at the end.
 */
export function shockwaves(sim: Works, ctx: CombatContext): void {
	for (const f of sim.fighters) {
		const wave = letClap(f, sim.fighters[1 - f.index] as FighterState, ctx);
		if (!wave) continue;
		if (wave.dirY < 0) comesDown(sim, wave);
		sim.waves.push(wave);
	}
	for (let n = sim.waves.length - 1; n >= 0; n--) {
		const w = sim.waves[n] as Wave;
		const front = sim.front;
		front.x = w.x;
		front.y = w.y;
		front.z = w.z;
		front.dirX = w.dirX;
		front.dirY = w.dirY;
		front.dirZ = w.dirZ;
		front.from = w.at;
		front.to = Math.min(w.reach, w.at + CLAP.speed * DT);
		front.mouth = CLAP.mouth;
		front.spread = CLAP.spread;
		front.up = w.up;
		front.down = w.down;
		w.at = front.to;
		waveOn(sim, w, front, ctx);
		if (w.lands && w.at >= w.lands.at) {
			const strength = (0.35 + 0.65 * w.power) * waveLeft(w.lands.at, w.reach, CLAP.edge);
			const { dirX, dirZ } = w;
			sim.events.push({ type: "clapLands", tick: sim.tick, who: w.by, point: w.lands.point, dirX, dirZ, strength });
			w.lands = null;
		}
		if (w.at >= w.reach) sim.waves.splice(n, 1);
	}
}

/**
 * One aimed down: where its line comes to the ground, or the floor or the roof in its way, if it gets that far. And it
 * goes no lower than what's under it there: a floor keeps it from whoever and whatever is below.
 */
function comesDown(sim: Works, w: Wave): void {
	const level = levelOf(w);
	const way = { x: w.dirX * level, y: w.dirY, z: w.dirZ * level };
	const hit = sim.world.castRayAndGetNormal(
		new RAPIER.Ray({ x: w.x, y: w.y, z: w.z }, way),
		w.reach,
		true,
		RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		undefined,
		undefined,
		undefined,
		(c) => ground(sim, c.handle),
	);
	const out = hit?.timeOfImpact ?? w.reach;
	const point = { x: w.x + way.x * out, y: w.y + way.y * out, z: w.z + way.z * out };
	// (Up against a wall, it's what's at the foot of that.)
	const under = hit && hit.normal.y > 0.7 ? point.y : (groundAt(sim, point.x, point.y, point.z, 0.05, 60)?.y ?? 0);
	w.down = w.y - under + 0.4;
	if (hit && hit.normal.y > 0.7) w.lands = { at: out, point };
}

/** What a shockwave does to everything in the band its front crossed this tick. */
function waveOn(sim: Works, w: Wave, front: Readonly<Front>, ctx: CombatContext): void {
	const by = sim.fighters[w.by] as FighterState;
	const foe = sim.fighters[1 - w.by] as FighterState;
	const p = w.power;
	const out = (front.from + front.to) / 2;
	const left = waveLeft(out, w.reach, CLAP.edge);
	// Buildings first: what it breaks open, it carries on through.
	const d = sim.destruction;
	if (d) {
		const W = CLAP.walls;
		const budget = Math.round(range(W.most, p)) - w.broke;
		const broke = d.wave(front, range(W.reach, p), budget, range(W.speed, p) * left, range(W.up, p) * left, sim.rng);
		w.broke += broke;
		sentFlying(sim, d, w.by);
		if (broke > 0) {
			const along = out * levelOf(w);
			const point = { x: w.x + w.dirX * along, y: w.y + w.dirY * out, z: w.z + w.dirZ * along };
			const strength = 0.4 + 0.6 * p * left;
			const of = (d as Destruction).went();
			sim.events.push({ type: "smash", tick: sim.tick, point, strength, chunks: broke, ...of, by: w.by });
		} else sayOff(sim, w.by);
	}
	// The opponent, once: as the front gets to them (not someone who steps into its path behind it).
	const mid = { x: foe.pos.x, y: foe.pos.y + centreOffset(foe.def), z: foe.pos.z };
	if (!w.met && outTo(w, mid.x, mid.y, mid.z) < front.to + foe.def.radius) {
		w.met = true;
		const band = { ...front, from: Math.max(0, front.from - CLAP.catch), to: front.to + foe.def.radius };
		const at = inFront(band, mid.x, mid.y, mid.z, foe.def.radius);
		// (A wall it couldn't break stands between them: it stops there.)
		const walled = at >= 0 && d !== null && d.between({ x: w.x, y: w.y, z: w.z }, mid);
		if (at >= 0 && !walled && clapHits(by, foe, w, at, ctx) && foe.holding >= 0) putDown(sim, foe, w.by);
	}
	const props = sim.props;
	if (props) {
		const P = CLAP.props;
		for (let i = 0; i < props.count; i++) {
			if (!props.present(i) || props.personOf(i) >= 0 || props.heldBy(i) >= 0) continue;
			const at = props.position(i);
			const half = props.half(i);
			// (By the part of it nearest the wave's height: a lamp post is caught by its foot.)
			const y = Math.max(at.y - half.y, Math.min(at.y + half.y, w.y));
			if (inFront(front, at.x, y, at.z, Math.max(half.x, half.z)) < 0) continue;
			const rx = at.x - w.x;
			const rz = at.z - w.z;
			const flat = maths.hypot(rx, rz) || 1;
			// (A car is shoved; a crate flies.)
			const heft = Math.max(P.least, Math.min(1, P.heavy / props.mass(i)));
			const vel = {
				x: (rx / flat) * range(P.fling, p) * left * heft,
				y: range(P.up, p) * left * heft,
				z: (rz / flat) * range(P.fling, p) * left * heft,
			};
			const spec = PROP_SPECS[props.kind(i)];
			const strength = Math.min(1, 0.3 + 0.7 * p * left);
			if (spec.breaks === "wreck" || spec.anchored || spec.explodes || props.broken(i)) {
				// A car, a post, a drum: hit by it (dented, snapped, set alight) and pushed.
				const m = props.mass(i);
				const hit = props.hit(
					i,
					{ x: at.x - (rx / flat) * 0.3, y: at.y - 0.2, z: at.z - (rz / flat) * 0.3 },
					{ x: vel.x * m, y: vel.y * m, z: vel.z * m },
					units(range(P.damage, p)) * left * by.def.power,
				);
				propWasHit(sim, i, at, strength, hit, w.by);
			} else {
				// Anything loose: thrown ahead of it, and as dangerous as if it had been thrown by hand.
				props.release(i, vel, w.by, sim.tick, true);
				propWasHit(sim, i, at, strength, { damage: 0, broke: false }, w.by);
			}
		}
	}
	sim.crowd?.blow(front, range(CLAP.crowd, p) * left, w.by);
	// The boundary wall ahead of it holds, as ever: a strong one cracks it.
	if (!w.cracked) {
		// (Aimed down, it's that much lower there; and it may have come to the ground first.)
		const level = levelOf(w);
		const within = front.to * level;
		const strong = (at: number) => p * waveLeft(at / level, w.reach, CLAP.edge);
		const t = crackAhead(sim, w, w.y, within, strong, CLAP.cracks, -w.dirY / level);
		if (t < within) w.cracked = true;
	}
}

/**
 * What a front has just broken loose, or swept along, is dangerous for a moment: to the opponent, and to anyone in
 * the street.
 */
function sentFlying(sim: Works, d: Destruction, by: 0 | 1): void {
	if (d.loosened.length === 0 && d.swept.length === 0) return;
	const until = sim.tick + TEAR.debris.frames;
	if (d.swept.length > 0) {
		for (let k = sim.shrapnel.length - 1; k >= 0; k--) {
			if (d.swept.includes((sim.shrapnel[k] as (typeof sim.shrapnel)[number]).chunk)) sim.shrapnel.splice(k, 1);
		}
	}
	// (What came off the outside of a building goes by rules of its own: see `dropped`.)
	for (const chunk of d.loosened) if (!d.def(chunk).outside) sim.shrapnel.push({ chunk, by, until });
	for (const chunk of d.swept) {
		sim.shrapnel.push({ chunk, by, until });
		if (sim.crowd) sim.falling.push({ chunk, until: sim.tick + CROWD.debrisFor, by });
	}
	noteDebris(sim, by);
}

/**
 * How far ahead of a front the boundary wall is (metres), along the way it's going. Nearer than `within`, the front
 * has got to it: it holds, as ever, and cracks, `y` metres up (less so much for every metre there: `drop`), if there's
 * at least so much strength `left` out there.
 */
function crackAhead(
	sim: Works,
	w: Readonly<{ x: number; z: number; dirX: number; dirZ: number }>,
	y: number,
	within: number,
	left: (at: number) => number,
	least: number,
	drop = 0,
): number {
	if (sim.wallBlocks.length === 0) return Number.POSITIVE_INFINITY;
	const half = sim.arena.halfSize;
	const far = (o: number, v: number) =>
		v > 1e-6 ? (half - o) / v : v < -1e-6 ? (-half - o) / v : Number.POSITIVE_INFINITY;
	const tx = far(w.x, w.dirX);
	const tz = far(w.z, w.dirZ);
	const t = Math.min(tx, tz);
	if (t >= within) return t;
	const strength = left(t);
	const high = y - drop * t;
	if (strength >= least && high > 0 && high < (sim.wallTop ?? 0)) {
		sim.events.push({
			type: "wallCrack",
			tick: sim.tick,
			point: { x: w.x + w.dirX * t, y: high, z: w.z + w.dirZ * t },
			normal: tx < tz ? { x: -Math.sign(w.dirX), y: 0, z: 0 } : { x: 0, y: 0, z: -Math.sign(w.dirZ) },
			strength,
		});
	}
	return t;
}

/**
 * Fault lines (see FAULT). Fists that have just gone into the ground set
 * one off; and every one on its way runs on a tick along the ground, as far
 * as there is any and nothing stands in its way.
 */
export function faultLines(sim: Works, ctx: CombatContext): void {
	for (const f of sim.fighters) {
		const fault = letFault(f, ctx);
		if (fault) sim.faults.push(fault);
	}
	for (let n = sim.faults.length - 1; n >= 0; n--) {
		const w = sim.faults[n] as Fault;
		if (runFault(sim, w, ctx)) continue;
		// (Upstairs, the last of the floor it has broken goes once it's done.)
		for (const at of w.floor) breakFloor(sim, at, w);
		sim.faults.splice(n, 1);
	}
}

/** One of them, a tick on, and what it does to everything along the stretch it crossed. False: that was as far as it goes. */
function runFault(sim: Works, w: Fault, ctx: CombatContext): boolean {
	const by = sim.fighters[w.by] as FighterState;
	const foe = sim.fighters[1 - w.by] as FighterState;
	const p = w.power;
	const from = w.at;
	const to = Math.min(w.reach, from + w.speed * DT);
	const left = waveLeft(to, w.reach, FAULT.edge);
	const at = { x: w.x + w.dirX * to, y: w.y, z: w.z + w.dirZ * to };
	const strength = (0.35 + 0.65 * p) * left;
	const breaks = (point: Vec3, last: boolean) => {
		const { dirX, dirZ } = w;
		sim.events.push({ type: "faultRun", tick: sim.tick, who: w.by, point, dirX, dirZ, strength, last });
	};
	// (On some stairs it runs up or down the slope of them: their steps are no wall to it.)
	const d = sim.destruction;
	const slope = slopeAt(sim, at.x, w.y, at.z);
	// A building's wall in its way: it breaks the foot of it, and that's where it ends.
	const foot = { x: at.x, y: (slope?.y ?? w.y) + FAULT.walls.at, z: at.z };
	if (d?.touching(foot, 0.25, slope?.flight)) {
		const into = { x: w.dirX, y: FAULT.walls.up, z: w.dirZ };
		smashAt(sim, foot, into, range(FAULT.walls.speed, p * left), w.by);
		breaks({ x: w.x + w.dirX * from, y: w.y, z: w.z + w.dirZ * from }, true);
		return false;
	}
	// So does the edge of what it's running along, one of the arena's own blocks, and the boundary wall.
	// (Looked for a hand's breadth on as well: there's a hair's breadth between one panel of a floor and the next.)
	const ground =
		(slope && { y: slope.y, floor: true }) ??
		groundAt(sim, at.x, w.y, at.z) ??
		groundAt(sim, at.x + w.dirX * 0.1 + w.dirZ * 0.05, w.y, at.z + w.dirZ * 0.1 - w.dirX * 0.05);
	const edge = crackAhead(sim, w, w.y + FAULT.walls.at, to, () => p * left, FAULT.cracks);
	if (!ground || edge < to) {
		breaks({ x: w.x + w.dirX * from, y: w.y, z: w.z + w.dirZ * from }, true);
		return false;
	}
	w.at = to;
	w.y = at.y = ground.y;
	// Rubble lying in its way hops up off it, and furniture with it.
	const front = sim.front;
	Object.assign(front, { x: w.x, y: w.y, z: w.z, dirX: w.dirX, dirY: 0, dirZ: w.dirZ, from, to });
	Object.assign(front, { mouth: FAULT.half, spread: 0, up: 0.9, down: 0.5 });
	if (d) {
		d.wave(front, 0, 0, FAULT.hops.along * left, FAULT.hops.up * left, sim.rng);
		sentFlying(sim, d, w.by);
	}
	// The opponent, once: as it gets to them, if they're standing on it (not someone who steps onto it after, and not
	// someone it has gone under).
	const rx = foe.pos.x - w.x;
	const rz = foe.pos.z - w.z;
	const along = rx * w.dirX + rz * w.dirZ;
	if (!w.met && along < to) {
		w.met = true;
		const off = Math.abs(rx * w.dirZ - rz * w.dirX);
		// (On some stairs, it's by now that much further up or down than where they are on them.)
		const theirs = slope && slopeAt(sim, foe.pos.x, foe.pos.y, foe.pos.z);
		const over = foe.pos.y - (theirs?.flight === slope?.flight ? (theirs?.y ?? w.y) : w.y);
		const on = off < FAULT.half + foe.def.radius && over < FAULT.clears && over > -FAULT.climbs;
		if (on && along > from - FAULT.catch && faultHits(by, foe, w, Math.max(0, along), ctx) && foe.holding >= 0)
			putDown(sim, foe, w.by);
	}
	faultProps(sim, w, at, left);
	sim.crowd?.blow(front, range(FAULT.crowd, p) * left, w.by);
	const last = to >= w.reach;
	if (to >= w.next || last) {
		breaks(at, last);
		w.next += FAULT.step;
		// (Upstairs, what it runs along breaks behind it: under it, it would have nothing left to run on.)
		if (ground.floor && p * left >= FAULT.floors.from && to > FAULT.step * 1.5) {
			w.floor.push(at);
			if (w.floor.length > 2) breakFloor(sim, w.floor.shift() as Vec3, w);
		}
	}
	return !last;
}

/** The flight of stairs at a point, for what's about that high there, and how high the slope of it is. */
export function slopeAt(sim: Works, x: number, y: number, z: number): { flight: Flight; y: number } | null {
	const d = sim.destruction;
	const flight = d?.flightBy(x, y, z, 0);
	const on = flight ? d?.stairsUnder(flight, x, z, 0.02, 0) : null;
	return flight && typeof on === "number" ? { flight, y: on } : null;
}

/** What counts as ground: the arena's own, and any of a building that stands. (Not a prop, nor what's come loose.) */
function ground(sim: Works, handle: number): boolean {
	const chunk = sim.destruction?.chunkOf(handle);
	if (chunk !== undefined) return sim.destruction?.state(chunk) === INTACT;
	return sim.props?.propOf(handle) === undefined;
}

/** Something of a floor upstairs gives way under a fault line. */
function breakFloor(sim: Works, at: Readonly<Vec3>, w: Readonly<Fault>): void {
	const { hole } = FAULT.floors;
	smashAt(sim, { x: at.x, y: at.y - 0.05, z: at.z }, { x: 0, y: -1, z: 0 }, SMASH.breakSpeed, w.by, undefined, hole);
}

/** The street's props a fault line has got to, each of them once: what's light goes up, a car heaves over it. */
function faultProps(sim: Works, w: Fault, at: Readonly<Vec3>, left: number): void {
	const props = sim.props;
	if (!props) return;
	const P = FAULT.props;
	const p = w.power;
	const tip = { x: at.x, y: at.y + 0.15, z: at.z };
	for (let i = 0; i < props.count; i++) {
		if (!props.present(i) || props.personOf(i) >= 0 || props.heldBy(i) >= 0 || w.shaken.includes(i)) continue;
		if (props.distanceTo(i, tip) > FAULT.half) continue;
		w.shaken.push(i);
		const spec = PROP_SPECS[props.kind(i)];
		const c = props.position(i);
		const strength = Math.min(1, 0.3 + 0.7 * p * left);
		if (spec.breaks !== "wreck" && !spec.anchored && !spec.explodes && !props.broken(i)) {
			const along = range(P.along, p) * left;
			props.release(i, { x: w.dirX * along, y: range(P.up, p) * left, z: w.dirZ * along }, w.by, sim.tick, true);
			propWasHit(sim, i, c, strength, { damage: 0, broke: false }, w.by);
			continue;
		}
		// (By a point part of the way in from the end it has got to: that end comes up, and it doesn't go over.)
		const m = props.mass(i);
		const push = { x: w.dirX * m, y: m, z: w.dirZ * m };
		const under = { x: c.x + (tip.x - c.x) * 0.35, y: tip.y, z: c.z + (tip.z - c.z) * 0.35 };
		const shove = range(P.shoves, p) * left;
		const impulse = { x: push.x * shove, y: push.y * range(P.heaves, p) * left, z: push.z * shove };
		const by = sim.fighters[w.by] as FighterState;
		const hit = props.hit(i, under, impulse, units(range(P.damage, p)) * left * by.def.power);
		propWasHit(sim, i, under, strength, hit, w.by);
	}
}

/**
 * The ground at a point, within a step up or down of a height: how high it is there, and whether it's a building's
 * floor (or roof). Null: there's none, or something stands there. (Not a prop: what runs along the ground goes under it.)
 */
function groundAt(
	sim: Works,
	x: number,
	y: number,
	z: number,
	up: number = FAULT.climbs,
	down = up * 2.5,
): { y: number; floor: boolean } | null {
	const ray = new RAPIER.Ray({ x, y: y + up, z }, { x: 0, y: -1, z: 0 });
	const hit = sim.world.castRay(
		ray,
		down,
		true,
		RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		undefined,
		undefined,
		undefined,
		(c) => ground(sim, c.handle),
	);
	if (!hit || hit.timeOfImpact <= 0) return null;
	return { y: y + up - hit.timeOfImpact, floor: sim.destruction?.chunkOf(hit.collider.handle) !== undefined };
}
