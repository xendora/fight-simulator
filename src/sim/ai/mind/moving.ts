/**
 * Where it puts its feet: up to them, round a fire, up or down to them, out of a corner. And what there is around.
 */

import { AI_RANGE, FIRE_SHY, ROOF } from "../../../content/ai";
import { DASH } from "../../../content/flow";
import { LEG_SMASH } from "../../../content/grabs";
import { MOVES, STARTERS } from "../../../content/moves";
import { FAULT, isOwnPower } from "../../../content/power";
import { FIRE, PROP_SPECS } from "../../../content/props";
import * as maths from "../../../maths";
import { dashSpeed } from "../../combat";
import { type FighterState, runUp } from "../../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../../input";
import type { Props } from "../../props";
import type { Vec3 } from "../../vec";
import { dashTo, runReach } from "../hands";
import type { Mind } from "../mind";
import { type Foot, LEVELS } from "../upAndDown";
import { airString } from "./air";
import { canTear } from "./choosing";
import { herd } from "./grabbing";
import { BUSY, offFeet, type Seen } from "./seeing";
import { pickString, startFrom, startString } from "./strings";

/** How far from the opponent a wall or car is worth steering the fight toward. */
export const HERD_RANGE = 15;
/** How far from the opponent a building is worth steering the fight toward (to smash them through it). */
export const BUILDING_RANGE = 22;

/**
 * Sprinting in, it decides this near (metres) whether to strike off the run: a little further out than
 * the furthest-reaching running strike is pressed from, so whichever it picks is still to be pressed.
 */
const RUN_DECIDE = Math.max(runReach(MOVES[STARTERS.run.Punch]), runReach(MOVES[STARTERS.run.Kick])) + 1;
/** The least chance it does strike off the run (the more aggressive, the likelier). */
const RUN_STRIKE = 0.4;

/** About how long a dash at someone this far off takes to land something (ticks, from Dodge being tapped). */
export const dashTicks = (f: Readonly<FighterState>, dist: number) => 4 + (dist - DASH.stop) / (dashSpeed(f) / 60);

/**
 * Not as far as that, but one of them up on something (a van's roof) and the other right at the foot of it: at
 * least this much between their feet, and no more than this across, nothing either throws reaches the other.
 */
const STACKED = { up: 1.2, across: 1.3 } as const;
/** Down off a roof at them: into a stomp no further over them than this (metres), or crouched so long for a glide (ticks). */
const OFF_ROOF = { low: 3, crouch: [4, 10] } as const;

/**
 * What it was going to do, with its feet kept out of the fire: on the ground and only walking (or running, or
 * dodging), it goes round whatever's burning (see FIRE_SHY); and standing in it, out by the shortest way. What else
 * it presses is left alone: a blow thrown from the edge of a fire is as good as any other.
 */
export function mindFires(ai: Mind, self: Readonly<FighterState>, input: InputFrame): InputFrame {
	const w = ai.world;
	const fires = w?.fires;
	if (!w || !fires?.list.length || w.rules?.harmlessFire) return input;
	const felt = (w.tick ?? 0) - fires.burnt[self.index] < FIRE.burn.every;
	// (Gathering its power in it: let that go, as it is, and have done with it.)
	if (felt && isOwnPower(self.action.kind)) {
		ai.hands.cancel();
		return NEUTRAL;
	}
	// (Crouched for a jump, it can still walk.)
	const crouched = input.buttons & Button.Jump;
	if (self.action.kind !== "free" || !self.grounded || (input.buttons & ~(Button.Dodge | Button.Jump)) !== 0) {
		return input;
	}
	const near = (x: number, z: number) => fireAt(ai, self, x, z, felt);
	const { x, z } = self.pos;
	const going = maths.hypot(input.moveX, input.moveZ);
	const want = maths.atan2(input.moveX, input.moveZ);
	const blocked = (a: number) =>
		w.solidAlong(self.pos, maths.sin(a), maths.cos(a), FIRE_SHY.room + self.def.radius) < FIRE_SHY.room;
	if (near(x, z) <= 0) {
		// (The way it set off in, till it's out: from the middle of one, they're all as good as each other.)
		const out = ai.fireOut;
		ai.note = "burning";
		if (out && ai.tick - out.tick <= 2 && !blocked(out.way)) {
			out.tick = ai.tick;
			return makeInput(maths.sin(out.way), maths.cos(out.way), crouched);
		}
		let best = 0;
		let most = Number.NEGATIVE_INFINITY;
		for (let k = 0; k < 16; k++) {
			const a = (k / 16) * Math.PI * 2;
			// (Whichever way is shortest, and of two as short, the way it was going.)
			const off = Math.min(FIRE_SHY.near, near(x + 0.9 * maths.sin(a), z + 0.9 * maths.cos(a)));
			const worth = (blocked(a) ? -1 : 0) + off + (going > 0.1 ? 0.2 * maths.cos(a - want) : 0);
			if (worth <= most) continue;
			most = worth;
			best = a;
		}
		ai.fireOut = { way: best, tick: ai.tick };
		return makeInput(maths.sin(best), maths.cos(best), crouched);
	}
	if (going < 0.1) return input;
	const steps = (input.buttons & Button.Dodge) !== 0 ? FIRE_SHY.dodge : FIRE_SHY.ahead;
	const clear = (a: number) => steps.every((d) => near(x + d * maths.sin(a), z + d * maths.cos(a)) >= FIRE_SHY.near);
	if (clear(want)) return input;
	for (let k = 1; k * FIRE_SHY.turn < Math.PI; k++)
		for (const side of [ai.fireSide, -ai.fireSide]) {
			const a = want + side * k * FIRE_SHY.turn;
			if (!clear(a) || blocked(a)) continue;
			// (Round the same side of it from one tick to the next.)
			ai.fireSide = side;
			return makeInput(going * maths.sin(a), going * maths.cos(a), input.buttons);
		}
	return makeInput(0, 0, crouched);
}

/** How far somebody standing there would be from being burnt by what's alight (metres; it goes by what it has had time to see). */
function fireAt(ai: Mind, self: Readonly<FighterState>, x: number, z: number, felt = false): number {
	const fires = ai.world?.fires;
	let least = Number.POSITIVE_INFINITY;
	for (const f of fires?.list ?? []) {
		if (f.age < ai.delay && !felt) continue;
		least = Math.min(least, fires?.short(f, { x, y: self.pos.y, z }, self.def.radius) ?? least);
	}
	return least;
}

/** Would a dash get to them there: a clear way, and not through a fire? */
export function dashes(ai: Mind, self: Readonly<FighterState>, to: Readonly<Vec3>, up?: number): boolean {
	return dashTo(self, to, ai.world, up) && !fireOn(ai, self, to);
}

/** Would going straight there take it through a fire? */
export function fireOn(ai: Mind, self: Readonly<FighterState>, to: Readonly<Vec3>): boolean {
	if (!ai.world?.fires?.list.length || ai.world.rules?.harmlessFire) return false;
	const x = to.x - self.pos.x;
	const z = to.z - self.pos.z;
	const steps = Math.ceil(maths.hypot(x, z) / FIRE_SHY.near);
	for (let k = 1; k <= steps; k++) {
		if (fireAt(ai, self, self.pos.x + (x * k) / steps, self.pos.z + (z * k) / steps) < FIRE_SHY.near) return true;
	}
	return false;
}

/**
 * An opponent on another level: up on a roof, upstairs, or down in the street from one. Get to them (see `UpAndDown`).
 * One of them on top of something and the other right under it, they come apart (see STACKED). Null when they're near
 * enough its own height.
 */
export function changeLevel(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
): InputFrame | null {
	if (self.action.kind !== "free") {
		ai.levels.stop();
		return null;
	}
	// (Someone it has knocked up in the air is on their way down again, and there's meeting them: see `meetInAir`.)
	if (seen.kind === "launched" && seen.action.popped) return null;
	const up = seen.pos.y - self.pos.y;
	const d = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) || 1;
	const stacked = Math.abs(up) > STACKED.up && Math.abs(up) < LEVELS.gap && d < STACKED.across;
	if (stacked && self.grounded && seen.grounded && !ai.levels.onStairs(self.pos)) {
		// Up there, it comes down on them; down here, it gives them the room to come down.
		ai.note = "stacked";
		if (up < 0) {
			airString(ai, ai.strings.air, ai.rng.int(4, 12));
			return ai.hands.play(self, other);
		}
		if (ai.intent?.kind !== "back" && ai.intent?.kind !== "circle") ai.intent = { kind: "back", ticks: 40 };
		ai.nextThink = ai.tick + 40;
		return moveFor(ai, self, other, seen, d);
	}
	const tears = canTear(ai, self);
	const down = offFeet(seen.kind);
	const next = ai.levels.next({ self, seen, down, tick: ai.tick, tears, keen: ai.level.aggression });
	if (!next) return null;
	ai.hands.cancel();
	ai.intent = null;
	if (next === "stomp") ai.hands.stompFrom(ai.rng.int(2, 6), ai.rng.int(10, 24), OFF_ROOF.low);
	else if (next === "leap") airString(ai, ai.strings.air, ai.rng.int(...OFF_ROOF.crouch));
	else if (next === "swoop") {
		ai.hands.takeOff({ path: ai.strings.glide[0], crouch: ai.rng.int(...OFF_ROOF.crouch) });
	} else {
		ai.note = ai.levels.note;
		return next;
	}
	return ai.hands.play(self, other) ?? NEUTRAL;
}

/** The way to the wall of a building to go up, and down off the roof of it at them, if there's one for that (see ROOF). */
export function roofBy(ai: Mind, self: Readonly<FighterState>, seen: Seen): Foot | null {
	if (ai.tick - ai.roofAt < ROOF.rest * 60 || !seen.grounded) return null;
	const hurry = offFeet(seen.kind) || BUSY.has(seen.kind) ? 0 : ROOF.hurry;
	return ai.levels.wallBy(self.pos, seen.pos, ROOF.within, ROOF.high, hurry);
}

/**
 * A burning car or fuel drum within reach of its blast: run from it (as
 * often as this level defends itself, and only once it has had time to
 * notice the fire), dodging away at the last moment if still too close.
 */
export function clearOfFire(ai: Mind, self: Readonly<FighterState>, props: Readonly<Props>): InputFrame | null {
	const k = self.action.kind;
	if ((k !== "free" && k !== "guard") || !self.grounded) return null;
	let fire = -1;
	let near = Number.POSITIVE_INFINITY;
	let reach = 0;
	for (let i = 0; i < props.count; i++) {
		// (A box broken open goes off, too: through whoever's by it.)
		const live = props.crackling(i) >= 0;
		if ((!live && !props.burning(i)) || !props.present(i)) continue;
		const { explodes, shocks } = PROP_SPECS[props.kind(i)];
		const radius = (live ? shocks : explodes)?.radius ?? 0;
		const d = props.distanceTo(i, self.pos);
		if (d < radius + 1 && d < near) {
			fire = i;
			near = d;
			reach = radius;
		}
	}
	if (fire < 0) {
		ai.fire = null;
		return null;
	}
	if (ai.fire?.prop !== fire) {
		ai.fire = { prop: fire, since: ai.tick, runs: ai.rng.chance(ai.level.defend) };
	}
	if (!ai.fire.runs || ai.tick - ai.fire.since < ai.delay) return null;
	ai.hands.cancel();
	ai.intent = null;
	ai.note = "fire";
	const p = props.position(fire);
	let x = self.pos.x - p.x;
	let z = self.pos.z - p.z;
	const d = maths.hypot(x, z) || 1;
	x /= d;
	z /= d;
	// Not into a wall: along it instead.
	if (ai.world && ai.world.solidAlong(self.pos, x, z, 2.5) < 1.5) [x, z] = [-z, x];
	// Still well inside the blast: a dodge covers the ground faster (and it can't touch them mid-dodge).
	const dodge = near < reach * 0.6 && k === "free" && ai.tick % 24 === 0;
	return makeInput(x, z, dodge ? Button.Dodge : 0);
}

/** Would a break in the street get to them, as it last saw them: on the ground there, level, and no wall in its way? */
export function runsTo(ai: Mind, self: Readonly<FighterState>, seen: Seen, dist: number): boolean {
	if (!seen.grounded || Math.abs(seen.pos.y - self.pos.y) > FAULT.climbs) return false;
	return openGround(ai, self, seen.pos, dist);
}

/** Would a scarf: nothing solid in the way of it at all? */
export function clearTo(ai: Mind, self: Readonly<FighterState>, to: Readonly<Vec3>, dist: number): boolean {
	const x = (to.x - self.pos.x) / dist;
	const z = (to.z - self.pos.z) / dist;
	return (ai.world?.solidAlong(self.pos, x, z, dist) ?? dist) >= dist - 0.6;
}

/** No building's wall between here and there? */
export function openGround(ai: Mind, self: Readonly<FighterState>, to: Readonly<Vec3>, dist: number): boolean {
	const x = (to.x - self.pos.x) / dist;
	const z = (to.z - self.pos.z) / dist;
	return (ai.world?.buildingAlong?.(self.pos, x, z, dist) ?? dist) >= dist;
}

/**
 * Tear through at them, as it saw them that way. Near enough the way it
 * faces (the game keeps it turned to them), straight on the way it faces:
 * a dash doesn't swing off a few degrees for where they were a moment ago.
 */
export function tearAt(self: Readonly<FighterState>, x: number, z: number): InputFrame {
	const fx = maths.sin(self.facing);
	const fz = maths.cos(self.facing);
	return fx * x + fz * z > maths.cos(0.6) ? makeInput(fx, fz, Button.Tear) : makeInput(x, z, Button.Tear);
}

/** Moving about in open play: closing in, hovering just out of reach, backing off, circling, guarding. */
export function moveFor(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	dist: number,
): InputFrame {
	const intent = ai.intent;
	if (!intent) return NEUTRAL;
	const dx = seen.pos.x - self.pos.x;
	const dz = seen.pos.z - self.pos.z;
	const fx = dx / dist;
	const fz = dz / dist;
	// Stuck against something: through it, if it's on the way to them and that can be done; or round it.
	if (ai.tick - ai.stuckAt.tick > 40) {
		const moved = maths.hypot(self.pos.x - ai.stuckAt.x, self.pos.z - ai.stuckAt.z);
		ai.stuckAt = { x: self.pos.x, z: self.pos.z, tick: ai.tick };
		if (moved < 0.15 && (intent.kind === "approach" || intent.kind === "back")) {
			if (intent.kind === "approach" && self.grounded && canTear(ai, self)) {
				ai.intent = null;
				return tearAt(self, fx, fz);
			}
			ai.intent = { kind: "circle", ticks: 40 };
			ai.circleDir = -ai.circleDir;
		}
	}
	switch (intent.kind) {
		case "approach": {
			// Re-aim now and then (the line to them moves as both move).
			if (intent.ticks % 15 === 0) ai.circleDir = herd(ai, self, seen) ?? ai.circleDir;
			if (dist < AI_RANGE.close * 0.9) {
				// There: decide what to do about it straight away.
				ai.intent = null;
				ai.nextThink = ai.tick;
				return NEUTRAL;
			}
			// From a long way off, at a sprint: what it lands when it gets there hits the harder for it.
			// (Dodge is pressed only from far off, and held from then on: pressed up close it would be a dodge.)
			// (And only with its feet on the ground: in the air, Dodge is a stomp.)
			const sprint = self.grounded && (dist > AI_RANGE.sprint || ai.sprintedAt === ai.tick - 1);
			// (Showing off, with every running string seen, it gets on with what's still to be seen up close.)
			const keen =
				ai.showcase && !ai.runUnplayed ? RUN_STRIKE / 2 : RUN_STRIKE + (1 - RUN_STRIKE) * ai.level.aggression;
			// Setting off at a sprint: mostly, to strike off it as it gets there (a running string: the hands
			// see to the sprint from here).
			if (sprint && ai.sprintedAt !== ai.tick - 1 && ai.rng.chance(keen)) {
				ai.intent = null;
				ai.note = "runIn";
				startString(ai, pickString(ai, ai.strings.run, false));
				return ai.hands.play(self, other) ?? NEUTRAL;
			}
			// Nearly there with the run behind it: strike off it (a running string), or, as often as it
			// isn't so keen, let it go and walk in, so the run is spent before whatever it does next.
			if (sprint && runUp(self) > 0 && dist < RUN_DECIDE) {
				ai.intent = null;
				if (ai.rng.chance(keen)) {
					ai.note = "runIn";
					startFrom(ai, self, ai.strings.run);
					return ai.hands.play(self, other) ?? NEUTRAL;
				}
				return makeInput(fx, fz, 0);
			}
			if (sprint) ai.sprintedAt = ai.tick;
			// Coming in at an angle that puts their back to a building.
			return makeInput(fx - fz * ai.circleDir * 0.6, fz + fx * ai.circleDir * 0.6, sprint ? Button.Dodge : 0);
		}
		case "back": {
			if (ai.world && ai.world.solidAlong(self.pos, -fx, -fz, 2) < 1.2) {
				ai.intent = { kind: "circle", ticks: 30 };
				return moveFor(ai, self, other, seen, dist);
			}
			return makeInput(-fx, -fz, 0);
		}
		case "hover":
		case "circle": {
			// Sidestep round them, drifting to a comfortable distance. Lined up with a building
			// behind them, press in instead: they give ground, back toward it.
			const pressing = intent.kind === "hover" && ai.circleDir === 0;
			const want =
				intent.kind === "circle"
					? ai.wayIn.hover[1] + 0.6
					: pressing
						? AI_RANGE.close + 0.6
						: (ai.wayIn.hover[0] + ai.wayIn.hover[1]) / 2;
			const pull = Math.max(-1, Math.min(1, (dist - want) * 1.2));
			const side = intent.kind === "circle" ? 1 : 0.55;
			const sx = -fz * ai.circleDir * side + fx * pull;
			const sz = fx * ai.circleDir * side + fz * pull;
			if (ai.world && ai.world.solidAlong(self.pos, sx, sz, 1.5) < 0.9) ai.circleDir = -ai.circleDir;
			return makeInput(sx, sz, 0);
		}
		case "guard":
			return makeInput(0, 0, Button.Block);
	}
}

/** Room to swing someone lying here by the leg: clear both ways along the line they lie on. */
export function roomToSwing(ai: Mind, seen: Seen): boolean {
	if (!ai.world) return true;
	const x = maths.sin(seen.facing);
	const z = maths.cos(seen.facing);
	const need = LEG_SMASH.room + LEG_SMASH.leg + 0.4;
	return ai.world.solidAlong(seen.pos, x, z, need) >= need && ai.world.solidAlong(seen.pos, -x, -z, need) >= need;
}

/** How far behind a point (looking along a direction) the nearest building wall is. */
export function buildingBehind(ai: Mind, from: Readonly<Vec3>, dirX: number, dirZ: number): number {
	if (!ai.world?.buildingAlong) return Number.POSITIVE_INFINITY;
	return ai.world.buildingAlong(from, dirX, dirZ, AI_RANGE.drive);
}

/** How far behind a point (looking along a direction) the nearest solid thing is. */
export function wallBehind(ai: Mind, from: Readonly<Vec3>, dirX: number, dirZ: number): number {
	if (!ai.world) return Number.POSITIVE_INFINITY;
	return ai.world.solidAlong(from, dirX, dirZ, 5);
}
