import { bodyScale, fighterHeight } from "../content/fighters";
import { GRAB, grabFrames } from "../content/grabs";
import {
	type AttackButton,
	MOVES,
	type MoveDef,
	type MoveId,
	STARTERS,
	type Stick,
	totalFrames,
	type V3,
} from "../content/moves";
import type { SimEvent } from "./events";
import {
	ACTION_BUFFER_TICKS,
	type ActionKind,
	coast,
	type FighterState,
	fall,
	forwardOf,
	freeAction,
	locomotion,
	setAction,
} from "./fighter";
import { Button, type InputFrame, isHeld } from "./input";
import { DT } from "./time";
import type { Vec3 } from "./vec";

/** Frames after pressing block in which an incoming strike is parried. */
export const PARRY_WINDOW = 8;
/** Releasing block before this many frames without parrying counts as a missed parry. */
export const PARRY_TAP = 14;
/** Frames left open after a missed parry. */
export const PARRY_WHIFF = 16;
/** Frames an attacker stays stunned after being parried (unless hit sooner). */
export const STUN = 80;
export const PARRY_HITSTOP = 14;
export const KNOCKDOWN = 40;
export const GETUP = 24;
export const DODGE = 20;
/** Dodge frames [from, to) that no strike can touch. */
export const DODGE_INVULN: readonly [number, number] = [1, 12];
export const DODGE_SPEED = 14;
export const COUNTER_DAMAGE = 1.25;
export const COUNTER_HITSTUN = 6;
export const COUNTER_HITSTOP = 3;
/** Each earlier hit in a combo cuts damage by this much, down to MIN_COMBO_SCALE. */
export const COMBO_DECAY = 0.1;
export const MIN_COMBO_SCALE = 0.4;
/** Each juggle hit keeps the victim up a little less. */
export const JUGGLE_DECAY = 0.85;
export const MAX_AIR_MOVES = 2;
/** Strongest single blow, used to turn damage into a 0..1 strength. */
const HEAVIEST = 110;

export interface CombatContext {
	tick: number;
	events: SimEvent[];
}

const isStunned = (k: ActionKind) => k === "hitstun" || k === "launched";

/** Which way the stick pointed relative to the opponent when a button was pressed. */
function stickToward(f: FighterState, opp: FighterState, moveX: number, moveZ: number): Stick {
	if (Math.hypot(moveX, moveZ) < 0.3) return "neutral";
	const dx = opp.pos.x - f.pos.x;
	const dz = opp.pos.z - f.pos.z;
	const d = Math.hypot(dx, dz) || 1;
	const rel = (moveX * dx + moveZ * dz) / d / Math.hypot(moveX, moveZ);
	return rel > 0.5 ? "toward" : rel < -0.5 ? "back" : "neutral";
}

/** The move a button starts from neutral. */
export function starterFor(
	f: FighterState,
	opp: FighterState,
	button: AttackButton,
	moveX: number,
	moveZ: number,
): MoveId | null {
	if (!f.grounded) return f.airMoves >= MAX_AIR_MOVES ? null : STARTERS.air[button];
	return STARTERS.ground[button][stickToward(f, opp, moveX, moveZ)];
}

function startMove(f: FighterState, id: MoveId, ctx: CombatContext): void {
	const move = MOVES[id];
	setAction(f, "attack", totalFrames(move), id);
	if (move.air) f.airMoves++;
	f.buffer = null;
	ctx.events.push({ type: "attack", tick: ctx.tick, who: f.index, move: id, technique: move.technique });
}

/**
 * Decide what the fighter is doing this tick: start moves, chain, block,
 * recover. Called once per tick, not during hit-stop.
 */
export function decide(f: FighterState, opp: FighterState, input: InputFrame, ctx: CombatContext): void {
	const a = f.action;
	const b = f.buffer;
	const blockHeld = isHeld(input, Button.Block);

	switch (a.kind) {
		case "free": {
			if (b && (b.button === "Punch" || b.button === "Kick")) {
				const id = starterFor(f, opp, b.button, b.moveX, b.moveZ);
				if (id) startMove(f, id, ctx);
			} else if (f.grounded && b?.button === "Grab") {
				startGrab(f, ctx);
			} else if (f.grounded && b?.button === "Dodge") {
				startDodge(f, opp, b.moveX, b.moveZ, ctx);
			} else if (f.grounded && (b?.button === "Block" || blockHeld)) {
				startGuard(f, b?.button === "Block" ? b.ticks : 0);
			}
			break;
		}
		case "guard": {
			if (b && (b.button === "Punch" || b.button === "Kick")) {
				const id = starterFor(f, opp, b.button, b.moveX, b.moveZ);
				if (id) startMove(f, id, ctx);
			} else if (b?.button === "Grab") {
				startGrab(f, ctx);
			} else if (!blockHeld) {
				const parried = a.connected;
				if (a.frame < PARRY_TAP && !parried) {
					setAction(f, "parryWhiff", PARRY_WHIFF);
					ctx.events.push({ type: "parryWhiff", tick: ctx.tick, who: f.index });
				} else {
					f.action = freeAction();
				}
			} else {
				a.parryOk = a.frame < PARRY_WINDOW && !a.connected;
			}
			break;
		}
		case "attack": {
			const move = MOVES[a.move as MoveId];
			const total = totalFrames(move);
			const afterActive = a.frame >= move.startup + move.active;
			// Follow-ups come once every hit has landed (or the strike has missed).
			const allHit = a.connected && a.hits >= (move.hits ?? 1);
			const canCancel = a.frame >= (move.cancelFrom ?? move.startup) && (allHit || afterActive);
			if (canCancel && b && (b.button === "Punch" || b.button === "Kick")) {
				const next = move.cancels?.find((c) => c.button === b.button);
				if (next && (!MOVES[next.to].air || !f.grounded)) {
					startMove(f, next.to, ctx);
					break;
				}
			}
			if (move.dive?.aim && a.frame === move.dive.from) aimDive(f, opp, move);
			if (move.jumpCancel && a.connected && afterActive && f.jumpBuffer > 0 && f.grounded) {
				f.action = freeAction();
				break;
			}
			if (a.frame >= total) f.action = freeAction();
			break;
		}
		case "blockstun":
			if (a.frame >= a.duration) {
				if (blockHeld) startGuard(f, 0);
				else f.action = freeAction();
			}
			break;
		case "knockdown":
			if (a.frame >= a.duration) setAction(f, "getup", GETUP);
			break;
		case "hitstun":
		case "parryWhiff":
		case "stunned":
		case "dodge":
		case "landing":
		case "getup":
			if (a.frame >= a.duration) f.action = freeAction();
			break;
		case "grab":
			if (a.frame >= a.duration) f.action = freeAction();
			break;
		// Grab holds and finishes are run by grab.ts.
		case "hold":
		case "throw":
		case "takedown":
		case "held":
		case "launched":
		case "ko":
			break;
	}
}

/** Steepest and shallowest an aimed dive goes, below the horizontal. */
const DIVE_ANGLES: readonly [number, number] = [(15 * Math.PI) / 180, (80 * Math.PI) / 180];
/** Aimed dives only lock on to someone in front and within this distance. */
const DIVE_RANGE = 8;
/** How far below the feet a strike that sweeps down reaches without diving (standard body). */
const DIVE_REACH = 0.3;

/**
 * Point a diving attack's strike at the middle of the opponent's body, at
 * the dive's own speed. Locked in once: it doesn't follow them after.
 */
function aimDive(f: FighterState, opp: FighterState, move: MoveDef): void {
	const dive = move.dive;
	if (!dive) return;
	const fwd = forwardOf(f);
	// In front of the body and in range?
	const bx = opp.pos.x - f.pos.x;
	const bz = opp.pos.z - f.pos.z;
	const inFront = bx * fwd.x + bz * fwd.z > -0.2 && Math.hypot(bx, bz) < DIVE_RANGE;
	// Line from the strike (fist or foot) to the middle of their body.
	const strike = toWorld(f, move.hitbox.at, bodyScale(f.def));
	const tx = opp.pos.x - strike.x;
	const tz = opp.pos.z - strike.z;
	const ty = opp.pos.y + fighterHeight(opp.def) * 0.5 - strike.y;
	const across = Math.hypot(tx, tz);
	const ahead = tx * fwd.x + tz * fwd.z;
	const below = Math.atan2(-ty, Math.max(across, 1e-3));
	// Only aim down at someone below; at someone level or above (a juggle) the dive keeps its usual line.
	// A strike that dives only when it must: not if its own sweep already reaches down to them.
	// Judged from where the jump will have them when the strike comes out, not where they are now.
	const t = Math.max(0, move.startup - dive.from) * DT;
	const feetThen = f.pos.y + f.vel.y * t - 0.5 * f.def.gravity * t * t;
	const outOfReach = opp.pos.y + fighterHeight(opp.def) < feetThen - DIVE_REACH * bodyScale(f.def);
	if (!inFront || below < DIVE_ANGLES[0] || (dive.onlyBelow && !outOfReach)) {
		if (dive.onlyBelow) f.action.diveOff = true;
		return;
	}
	const speed = Math.hypot(dive.forward, dive.down);
	if (ahead < 0.2) {
		// Already over them, the leading fist or foot past them: drop on them, drifting back to bring it onto them.
		const k = speed / Math.max(1e-3, Math.hypot(across, ty));
		f.action.diveVel = { x: tx * k, y: Math.min(ty * k, -speed * Math.sin(DIVE_ANGLES[1])), z: tz * k };
		return;
	}
	const angle = Math.min(DIVE_ANGLES[1], below);
	const dx = tx / across;
	const dz = tz / across;
	f.action.diveVel = { x: dx * Math.cos(angle) * speed, y: -Math.sin(angle) * speed, z: dz * Math.cos(angle) * speed };
	f.facing = Math.atan2(dx, dz);
}

/**
 * An air strike that connects bounces the attacker up a little, ready for a
 * follow-up. If it was diving, the dive stops there (it doesn't carry on
 * through them); otherwise they keep drifting along with a juggled opponent.
 */
const AIR_HIT_POP = 4;

function airContact(f: FighterState): void {
	const a = f.action;
	if (f.grounded || a.kind !== "attack") return;
	const move = MOVES[a.move as MoveId];
	if (!move.air) return;
	const diving = move.dive !== undefined && a.frame >= move.dive.from && !a.diveOff;
	if (diving) {
		a.diveOff = true;
		f.vel.x *= 0.2;
		f.vel.z *= 0.2;
	}
	f.vel.y = Math.max(f.vel.y, AIR_HIT_POP);
}

function startGrab(f: FighterState, ctx: CombatContext): void {
	setAction(f, "grab", grabFrames());
	f.buffer = null;
	ctx.events.push({ type: "grab", tick: ctx.tick, who: f.index });
}

function startGuard(f: FighterState, bufferTicksLeft: number): void {
	setAction(f, "guard");
	if (bufferTicksLeft > 0) {
		// The parry window counts from the press, not from when the guard started.
		f.action.frame = ACTION_BUFFER_TICKS - bufferTicksLeft;
		f.action.parryOk = f.action.frame < PARRY_WINDOW;
		f.buffer = null;
	}
}

function startDodge(f: FighterState, opp: FighterState, moveX: number, moveZ: number, ctx: CombatContext): void {
	let dx = moveX;
	let dz = moveZ;
	const len = Math.hypot(dx, dz);
	if (len < 0.3) {
		// No direction: hop back, away from the opponent.
		dx = f.pos.x - opp.pos.x;
		dz = f.pos.z - opp.pos.z;
	}
	const d = Math.hypot(dx, dz) || 1;
	setAction(f, "dodge", DODGE);
	f.action.dirX = dx / d;
	f.action.dirZ = dz / d;
	f.buffer = null;
	ctx.events.push({ type: "dodge", tick: ctx.tick, who: f.index });
}

/** Velocity for this tick from the current action; returns the desired movement. */
export function act(f: FighterState, input: InputFrame): Vec3 {
	const a = f.action;
	switch (a.kind) {
		case "free":
			return locomotion(f, input);
		case "attack": {
			const move = MOVES[a.move as MoveId];
			const fwd = forwardOf(f);
			if (move.dive && a.frame >= move.dive.from && !a.diveOff) {
				const v = a.diveVel;
				f.vel.x = v ? v.x : fwd.x * move.dive.forward;
				f.vel.z = v ? v.z : fwd.z * move.dive.forward;
				f.vel.y = v ? v.y : -move.dive.down;
				return { x: f.vel.x * DT, y: f.vel.y * DT, z: f.vel.z * DT };
			}
			if (move.rise && a.frame >= move.rise.from && a.frame < move.rise.to) {
				f.vel.y = move.rise.speed;
				f.grounded = false;
			}
			if (move.lunge && a.frame >= move.lunge.from && a.frame < move.lunge.to && f.grounded) {
				f.vel.x = fwd.x * move.lunge.speed;
				f.vel.z = fwd.z * move.lunge.speed;
				return fall(f);
			}
			return coast(f, 40);
		}
		case "dodge": {
			const t = a.frame < 4 ? 1 : Math.max(0, 1 - (a.frame - 4) / 12);
			f.vel.x = (a.dirX ?? 0) * DODGE_SPEED * t;
			f.vel.z = (a.dirZ ?? 0) * DODGE_SPEED * t;
			return fall(f);
		}
		case "launched":
			return coast(f, 0);
		case "grab":
			if (a.frame < GRAB.startup && f.grounded) {
				const fwd = forwardOf(f);
				f.vel.x = fwd.x * GRAB.step;
				f.vel.z = fwd.z * GRAB.step;
				return fall(f);
			}
			return coast(f, 40);
		case "guard":
		case "blockstun":
			return coast(f, 40);
		default:
			return coast(f, 30);
	}
}

/** Changes that depend on where the move put the fighter (landing). */
export function afterMove(f: FighterState, ctx: CombatContext): void {
	const a = f.action;
	if (a.kind === "launched" && f.grounded && a.frame > 2) {
		f.vel.x = 0;
		f.vel.z = 0;
		if (f.koed) {
			setAction(f, "ko");
		} else {
			setAction(f, "knockdown", KNOCKDOWN);
			ctx.events.push({ type: "knockdown", tick: ctx.tick, who: f.index });
		}
	} else if (a.kind === "attack" && f.grounded && a.frame > 0) {
		const move = MOVES[a.move as MoveId];
		if (move.air) {
			f.vel.x = 0;
			f.vel.z = 0;
			setAction(f, "landing", move.landing ?? 6);
		}
	}
}

/** Should the fighter keep turning toward the opponent this tick? */
export function tracksOpponent(f: FighterState): boolean {
	const a = f.action;
	if (a.kind === "free" || a.kind === "guard" || a.kind === "blockstun" || a.kind === "getup") return true;
	if (a.kind === "attack") return a.frame < Math.max(1, MOVES[a.move as MoveId].startup - 2);
	if (a.kind === "grab") return a.frame < GRAB.startup - 1;
	return false;
}

export function isInvulnerable(f: FighterState): boolean {
	const a = f.action;
	if (f.koed) return true;
	if (a.kind === "knockdown" || a.kind === "getup" || a.kind === "ko" || a.kind === "held") return true;
	return a.kind === "dodge" && a.frame >= DODGE_INVULN[0] && a.frame < DODGE_INVULN[1];
}

/** A strike's hit sphere in world space, or null outside its active frames. */
export function activeHitbox(f: Readonly<FighterState>): { center: Vec3; radius: number; move: MoveDef } | null {
	const a = f.action;
	if (a.kind !== "attack") return null;
	const move = MOVES[a.move as MoveId];
	const k = a.frame - move.startup;
	if (k < 0 || k >= move.active) return null;
	const hb = move.hitbox;
	const t = move.active > 1 ? k / (move.active - 1) : 0;
	const local: V3 = hb.to
		? [lerp(hb.at[0], hb.to[0], t), lerp(hb.at[1], hb.to[1], t), lerp(hb.at[2], hb.to[2], t)]
		: hb.at;
	const s = bodyScale(f.def);
	return { center: toWorld(f, local, s), radius: hb.radius * s, move };
}

/** Attacker-frame point (x left, y up, z forward) → world. */
export function toWorld(f: Readonly<FighterState>, p: V3, scale = 1): Vec3 {
	const fx = Math.sin(f.facing);
	const fz = Math.cos(f.facing);
	// Left of a fighter facing (fx, fz) is (fz, -fx).
	const x = p[0] * scale;
	const z = p[2] * scale;
	return { x: f.pos.x + fz * x + fx * z, y: f.pos.y + p[1] * scale, z: f.pos.z - fx * x + fz * z };
}

/** Closest point on the fighter's body (a vertical segment) to a point, plus the distance to it. */
function bodyContact(f: Readonly<FighterState>, p: Vec3): { point: Vec3; dist: number } {
	const r = f.def.radius;
	const lo = f.pos.y + r;
	const hi = f.pos.y + fighterHeight(f.def) - r;
	const y = Math.min(hi, Math.max(lo, p.y));
	const point = { x: f.pos.x, y, z: f.pos.z };
	return { point, dist: Math.hypot(p.x - point.x, p.y - point.y, p.z - point.z) };
}

export function isInFront(victim: FighterState, attacker: FighterState): boolean {
	const fwd = forwardOf(victim);
	const dx = attacker.pos.x - victim.pos.x;
	const dz = attacker.pos.z - victim.pos.z;
	const d = Math.hypot(dx, dz) || 1;
	return (fwd.x * dx + fwd.z * dz) / d > -0.17;
}

function isCounterHit(v: FighterState): boolean {
	const a = v.action;
	if (a.kind === "parryWhiff" || a.kind === "stunned" || a.kind === "grab") return true;
	if (a.kind === "attack") return a.frame < MOVES[a.move as MoveId].startup;
	return a.kind === "dodge" && a.frame >= DODGE_INVULN[1];
}

interface Contact {
	attacker: FighterState;
	victim: FighterState;
	move: MoveDef;
	point: Vec3;
}

/**
 * Check both fighters' strikes against each other's bodies and apply the
 * results. Both are tested before either is applied, so blows can trade.
 */
export function resolveHits(fighters: readonly [FighterState, FighterState], ctx: CombatContext): void {
	const contacts: Contact[] = [];
	for (const attacker of fighters) {
		const victim = fighters[1 - attacker.index] as FighterState;
		if (attacker.hitStop > 0 || !readyToHit(attacker)) continue;
		const hb = activeHitbox(attacker);
		if (!hb || isInvulnerable(victim)) continue;
		const c = bodyContact(victim, hb.center);
		if (c.dist > hb.radius + victim.def.radius) continue;
		const point = {
			x: (hb.center.x + c.point.x) / 2,
			y: (hb.center.y + c.point.y) / 2,
			z: (hb.center.z + c.point.z) / 2,
		};
		contacts.push({ attacker, victim, move: hb.move, point });
	}
	// Decide every outcome from the state before any of them is applied.
	const outcomes = contacts.map((c) => ({ c, kind: outcome(c.victim, c.attacker), counter: isCounterHit(c.victim) }));
	for (const { c, kind, counter } of outcomes) {
		if (kind === "parry") applyParry(c, ctx);
		else if (kind === "block") applyBlock(c, ctx);
		else applyHit(c, counter, ctx);
	}
}

/** Has this strike got a hit left, and is it time for it? */
function readyToHit(f: FighterState): boolean {
	const a = f.action;
	if (a.kind !== "attack") return false;
	const move = MOVES[a.move as MoveId];
	const hits = move.hits ?? 1;
	if (a.hits >= hits) return false;
	return a.frame >= move.startup + a.hits * (move.hitEvery ?? 0);
}

function outcome(victim: FighterState, attacker: FighterState): "parry" | "block" | "hit" {
	const a = victim.action;
	const front = isInFront(victim, attacker) && victim.grounded;
	if (front && a.kind === "guard" && a.parryOk) return "parry";
	if (front && (a.kind === "guard" || a.kind === "blockstun")) return "block";
	return "hit";
}

function applyParry({ attacker, victim, move, point }: Contact, ctx: CombatContext): void {
	attacker.action.hits++;
	setAction(attacker, "stunned", STUN);
	attacker.vel.x = 0;
	attacker.vel.z = 0;
	victim.action.connected = true;
	victim.action.parryOk = false;
	attacker.hitStop = PARRY_HITSTOP;
	victim.hitStop = PARRY_HITSTOP;
	ctx.events.push({
		type: "parry",
		tick: ctx.tick,
		attacker: attacker.index,
		victim: victim.index,
		move: move.id,
		point,
	});
}

function applyBlock({ attacker, victim, move, point }: Contact, ctx: CombatContext): void {
	attacker.action.connected = true;
	airContact(attacker);
	attacker.action.hits++;
	setAction(victim, "blockstun", move.blockstun);
	victim.hp = Math.max(1, victim.hp - Math.round(move.chip * attacker.def.power));
	const fwd = forwardOf(attacker);
	const push = (move.knockback[0] * 0.6) / victim.def.weight;
	victim.vel.x = fwd.x * push;
	victim.vel.z = fwd.z * push;
	const stop = Math.max(3, move.hitStop - 2);
	attacker.hitStop = stop;
	victim.hitStop = stop;
	victim.lastHit = {
		tick: ctx.tick,
		dirX: fwd.x,
		dirZ: fwd.z,
		strength: move.damage / HEAVIEST,
		height: point.y - victim.pos.y,
		blocked: true,
	};
	ctx.events.push({
		type: "block",
		tick: ctx.tick,
		attacker: attacker.index,
		victim: victim.index,
		move: move.id,
		point,
		strength: move.damage / HEAVIEST,
	});
}

function applyHit({ attacker, victim, move, point }: Contact, counter: boolean, ctx: CombatContext): void {
	attacker.action.connected = true;
	airContact(attacker);
	attacker.action.hits++;
	const scale = Math.max(MIN_COMBO_SCALE, 1 - COMBO_DECAY * victim.comboHits);
	const damage = Math.round(move.damage * attacker.def.power * scale * (counter ? COUNTER_DAMAGE : 1));
	victim.hp = Math.max(0, victim.hp - damage);
	victim.comboHits++;
	victim.comboDamage += damage;
	victim.lastHitTick = ctx.tick;

	const fwd = forwardOf(attacker);
	const kbF = move.knockback[0] / victim.def.weight;
	const kbU = move.knockback[1] / victim.def.weight;
	const airborne = !victim.grounded || victim.action.kind === "launched";
	let launch = Boolean(move.launch || move.knockdown) || airborne;

	if (victim.hp <= 0) {
		victim.koed = true;
		launch = true;
		setAction(victim, "launched");
		victim.vel.x = fwd.x * Math.max(kbF, 7);
		victim.vel.z = fwd.z * Math.max(kbF, 7);
		victim.vel.y = Math.max(kbU, 7);
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: victim.index, winner: attacker.index });
	} else if (launch) {
		setAction(victim, "launched");
		victim.vel.x = fwd.x * kbF;
		victim.vel.z = fwd.z * kbF;
		if (move.spike) victim.vel.y = kbU;
		else victim.vel.y = airborne ? Math.max(kbU, 5) * JUGGLE_DECAY ** victim.juggles : kbU;
		if (airborne) victim.juggles++;
	} else {
		setAction(victim, "hitstun", move.hitstun + (counter ? COUNTER_HITSTUN : 0));
		victim.vel.x = fwd.x * kbF;
		victim.vel.z = fwd.z * kbF;
	}
	if (launch) victim.grounded = false;

	const stop = move.hitStop + (counter ? COUNTER_HITSTOP : 0);
	attacker.hitStop = stop;
	victim.hitStop = stop;
	const strength = Math.min(1, move.damage / HEAVIEST);
	victim.lastHit = {
		tick: ctx.tick,
		dirX: fwd.x,
		dirZ: fwd.z,
		strength,
		height: point.y - victim.pos.y,
		blocked: false,
	};
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: attacker.index,
		victim: victim.index,
		move: move.id,
		damage,
		counter,
		launch,
		combo: victim.comboHits,
		comboDamage: victim.comboDamage,
		point,
		strength,
	});
}

/** End-of-tick bookkeeping: advance the action clock and end finished combos. */
export function endTick(f: FighterState): void {
	if (f.hitStop > 0) return;
	f.action.frame++;
	if (!isStunned(f.action.kind)) {
		f.comboHits = 0;
		f.comboDamage = 0;
		f.juggles = 0;
	}
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
