import { DAMAGE, strengthOf, units } from "../content/damage";
import { bodyScale, fighterHeight } from "../content/fighters";
import {
	AIR_JUMP,
	ARMOUR,
	BURST,
	CLASH,
	DASH,
	DUCK,
	FLOW,
	GUARD,
	MOBILITY,
	PARRY,
	RECOVER,
	SPRINGBOARD,
	SPRINT,
} from "../content/flow";
import { GRAB, grabFrames, PLUMMET } from "../content/grabs";
import {
	type AttackButton,
	comboPays,
	followOn,
	followsOf,
	LIGHT_STOP,
	MOVES,
	type MoveDef,
	type MoveId,
	type Stick,
	startersOf,
	totalFrames,
	type V3,
} from "../content/moves";
import { CHARGE, CLAP, isOwnPower, POUNCE, POWER_KINDS, range, STOMP } from "../content/power";
import { carrySpeed, LIFT, liftFrames, onTheArm, PUNT, releaseFrame, THROW } from "../content/props";
import { STAIRS } from "../content/stairs";
import { swingOf } from "../content/swings";
import * as maths from "../maths";
import { breakOutOfIt, burstMove } from "./burst";
import { hang } from "./clap";
import type { SimEvent } from "./events";
import {
	ACTION_BUFFER_TICKS,
	type ActionKind,
	coast,
	type FighterState,
	fall,
	forwardOf,
	freeAction,
	leap,
	locomotion,
	restSprint,
	runUp,
	sentBy,
	setAction,
} from "./fighter";
import type { Fires } from "./fires";
import { chip, guardSays, mendGuard, renewGuard, throughGuard, wearGuard } from "./guard";
import { Button, type InputFrame, isHeld } from "./input";
import { type Lifted, stepsTo } from "./lifting";
import { gathering, holdPower, startPower } from "./ownPower";
import { startSwing, swingDone, swingMove } from "./swing";
import { startTear, tearMove } from "./tear";
import { DT } from "./time";
import { angleDelta, type Vec3 } from "./vec";

/** Frames after pressing block in which an incoming strike is parried. */
export const PARRY_WINDOW = 8;
/** Releasing block before this many frames without parrying counts as a missed parry. */
export const PARRY_TAP = 14;
/** Frames left open after a missed parry. */
export const PARRY_WHIFF = 16;
export const KNOCKDOWN = 40;
/**
 * Getting up, left to lie there: sit up, roll onto a hand and knee, stand. Invulnerable throughout. (Asked
 * for, they spring up off their back instead: see RECOVER.spring.)
 */
export const GETUP = 40;
export const DODGE = 20;
/** Dodge frames [from, to) that no strike can touch. */
export const DODGE_INVULN: readonly [number, number] = [1, 12];
export const DODGE_SPEED = 14;
/** At full speed for the first of these ticks, and to a stop over the second. */
const DODGE_PACE = [4, 12] as const;

/** How fast a dodge is going this many ticks into it (m/s), and how far it has still to go (m). */
export const dodgeSpeed = (frame: number) => DODGE_SPEED * dodgeLeft(frame);
export const dodgeToGo = (frame: number) =>
	DODGE_SPEED * DT * (Math.max(0, DODGE_PACE[0] - frame) + (DODGE_PACE[1] * maths.pow(dodgeLeft(frame), 2)) / 2);
const dodgeLeft = (frame: number) => Math.max(0, Math.min(1, 1 - (frame - DODGE_PACE[0]) / DODGE_PACE[1]));
export const COUNTER_HITSTUN = 6;
export const COUNTER_HITSTOP = 3;
/**
 * Each juggle hit keeps the victim up a little less; and one by a strike that has already hit them in the
 * same combo doesn't hold them up at all. (So keeping someone in the air takes different strikes, not the
 * one button.)
 */
export const JUGGLE_DECAY = 0.85;
export const MAX_AIR_MOVES = 2;

/** What the rules can do to the world around the fighters (buildings), where there is one. */
export interface WorldHooks {
	/** Break building chunks round a point (see sim/destruction.ts), by whose doing; returns how many broke. */
	smash(point: Vec3, dir: Vec3, speed: number, by: 0 | 1): number;
	/** A stomp's blast through the street props round it: power 0..1, radius in metres. */
	blast(point: Vec3, radius: number, power: number, by: FighterState): void;
	/** Pick up the nearest prop the fighter can lift, if any (and the opponent isn't close); true if they did. */
	pickUp(f: FighterState, opp: FighterState): Lifted | null;
	/** Something by their feet to kick at the opponent, and how fast they step up to it (m/s: see PUNT); and kick it. */
	puntable(f: FighterState, opp: FighterState): { prop: number; x: number; z: number; at: Vec3 } | null;
	punt(f: FighterState, opp: FighterState, prop: number): void;
	/** Throw the prop held overhead at the opponent. */
	throwAt(f: FighterState, opp: FighterState): void;
	/** Set down (or drop) the prop held. */
	putDown(f: FighterState): void;
}

export interface CombatContext {
	tick: number;
	events: SimEvent[];
	world?: WorldHooks;
	/** How far along a level line from a point the first solid thing is (up to max), if known. */
	room?: (from: Vec3, dirX: number, dirZ: number, max: number) => number;
	/** ...and how far the first thing worth throwing someone into is, with nothing in the way of it (see THROW_ONTO). */
	onto?: (from: Vec3, dirX: number, dirZ: number, max: number) => number;
	/** How far along a line that needn't be level (a unit vector) the first solid thing is (up to max), if known. */
	line?: (from: Vec3, dir: Vec3, max: number) => number;
	/** What's burning in the street, if it burns anyone. */
	fires?: Readonly<Fires>;
	/** How far a fighter could rise straight up before the top of them met anything solid (up to max), if known. */
	headroom?: (f: Readonly<FighterState>, max: number) => number;
	/** How far a fighter could go along the ground (a unit vector) before the whole of them came up against anything solid (up to max), if known. */
	freeWay?: (f: Readonly<FighterState>, dirX: number, dirZ: number, max: number) => number;
	/** A fighter's been put somewhere (a throw letting go of them, a tackle), not moved there: that's where they go on from. */
	placed?: (f: Readonly<FighterState>) => void;
	/** The way down the flight of stairs a fighter's on, along the ground, and how high their feet are there; null if they aren't on one. */
	stairs?: (f: Readonly<FighterState>) => Vec3 | null;
	/** How high the slope of the stairs there is, by somebody whose feet are at `y`; null if there are none. */
	slope?: (x: number, y: number, z: number) => number | null;
	/** Half the width of the (square) arena, for moves that aim at its walls. */
	arenaHalf?: number;
	/** The height of the top of the arena's boundary walls. */
	wallTop?: number;
	/** Every blow does this share of its damage, and nobody is knocked out before this tick (see Rules). */
	damageScale?: number;
	noKoBefore?: number;
	/** Any blow that does anything is the last (see Rules.fatal). */
	fatal?: boolean;
	/** How fast a knockout's strike sends them off, at the least (see Rules.sentOff). */
	sentOff?: readonly [number, number];
	/** The super meter is always full, whatever is spent out of it (training). */
	freeSuper?: boolean;
}

/** States a combo carries on through (a leg smash's victim is held between its hits). */
const isStunned = (k: ActionKind) => k === "hitstun" || k === "launched" || k === "held";

/** Which way the stick pointed relative to the opponent when a button was pressed. */
function stickToward(f: FighterState, opp: FighterState, moveX: number, moveZ: number): Stick {
	if (maths.hypot(moveX, moveZ) < 0.3) return "neutral";
	const dx = opp.pos.x - f.pos.x;
	const dz = opp.pos.z - f.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	const rel = (moveX * dx + moveZ * dz) / d / maths.hypot(moveX, moveZ);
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
	const starts = startersOf(f.def.moveset);
	if (!f.grounded) {
		if (f.airMoves >= MAX_AIR_MOVES) return null;
		// On a wall, in a glide, over someone lying down, with the stick back: each has its own.
		const wall = starts.wall[button];
		if (wall && f.wallRun) return wall;
		const glide = starts.glide[button];
		if (glide && f.gliding) return glide;
		const downed = starts.downed[button];
		if (downed && overDowned(f, opp)) return downed;
		const back = starts.airBack[button];
		if (back && stickToward(f, opp, moveX, moveZ) === "back") return back;
		return starts.air[button];
	}
	// Beside someone lying open: the strikes for the floor.
	const floor = starts.floor[button];
	if (floor && besideDowned(f, opp)) return floor;
	// Running (a strike now would carry the run): the running strikes, whatever the stick.
	if (runUp(f) > 0) return starts.run[button];
	return starts.ground[button][stickToward(f, opp, moveX, moveZ)];
}

/** Someone lying knocked down, not yet punished there (see `floorPunished`). */
export function lyingOpen(v: Readonly<FighterState>): boolean {
	return v.action.kind === "knockdown" && !v.action.floorPunished && !v.koed;
}

/** In the air above an opponent who is lying open (see `lyingOpen`), close enough to come down on them. */
function overDowned(f: Readonly<FighterState>, opp: Readonly<FighterState>): boolean {
	return lyingOpen(opp) && f.pos.y - opp.pos.y > 0.8 && maths.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z) < 2.5;
}

/** On the ground beside an opponent who is lying open, near enough to strike down at them. */
function besideDowned(f: Readonly<FighterState>, opp: Readonly<FighterState>): boolean {
	return (
		lyingOpen(opp) &&
		Math.abs(opp.pos.y - f.pos.y) < 0.8 &&
		maths.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z) < FLOOR_REACH * bodyScale(f.def)
	);
}

/** How near someone lying down has to be (standard body, metres) for Punch and Kick to be the floor strikes. */
const FLOOR_REACH = 2;

/** The run a fighter has behind them goes into what they start now (0 to 1), and is spent. */
function spendRun(f: FighterState): number {
	const run = runUp(f);
	f.sprint = 0;
	f.sprintKeep = 0;
	return run;
}

function startMove(f: FighterState, id: MoveId, ctx: CombatContext, opp?: FighterState): void {
	const move = MOVES[id];
	const run = spendRun(f);
	const was = f.action;
	// (At someone lying there, the dash is over: it's a step up to them and down, as from a standstill.)
	const dashed = was.kind === "dash" && !move.downed;
	if (was.kind === "dash" && !dashed) {
		f.vel.x *= 0.2;
		f.vel.z *= 0.2;
	}
	setAction(f, "attack", totalFrames(move), id);
	if (run > 0) f.action.runUp = run;
	if (dashed) {
		f.action.dashed = true;
		f.action.dodged = (was.dodged ?? 0) + was.frame;
	}
	if (move.fall) f.action.fromY = f.pos.y;
	// Off a wall: kicked back off it first, to turn and come at them (see MoveDef.turnToFoe).
	if (move.turnToFoe !== undefined && f.wallRun) {
		const w = f.wallRun;
		const kick = MOBILITY.wallRun.kick;
		f.vel.x = -w.x * kick[0];
		f.vel.z = -w.z * kick[0];
		f.vel.y = kick[1] * 0.7;
		f.wallRun = null;
		f.wallTicks = MOBILITY.wallRun.max;
	}
	if (move.air) f.airMoves++;
	else if (opp) {
		const how = move.downed ? floorStep : dashed ? dashIn : stepIn;
		f.action.lungeSpeed = how(f, opp, move);
	}
	f.buffer = null;
	ctx.events.push({ type: "attack", tick: ctx.tick, who: f.index, move: id, technique: move.technique });
}

/** The frames a ground strike carries its fighter forward over: the move's own lunge, or its wind-up (all of it, out of a dash). */
function lungeWindow(move: MoveDef, dashed = false): { from: number; to: number } {
	return move.lunge && !dashed ? { from: move.lunge.from, to: move.lunge.to } : { from: 0, to: move.startup };
}

/** How far a strike reaches someone from where its fighter stands when it lands (metres between centres). */
function reachOn(f: Readonly<FighterState>, opp: Readonly<FighterState>, move: MoveDef): number {
	const hb = move.hitbox;
	const far = Math.max(hb.at[2], hb.to ? hb.to[2] : hb.at[2]);
	return (far + hb.radius * FLOW.stepInOverlap) * bodyScale(f.def) + opp.def.radius;
}

/**
 * Stepping in: the speed a ground strike needs to carry its fighter at so it
 * reaches an opponent standing a little out of range, if it's more than the
 * move's own step and no more than a step can be (see FLOW). Otherwise
 * undefined: the move does what it always does.
 */
function stepIn(f: FighterState, opp: FighterState, move: MoveDef): number | undefined {
	if (!f.grounded) return undefined;
	// (About level; or up in the air, and on their way down onto it.)
	const dropping = opp.action.popped === true && !opp.grounded && lowFor(f, opp, move);
	if (Math.abs(opp.pos.y - f.pos.y) > 0.8 && !dropping) return undefined;
	// (Nobody steps in on someone who can't be hit: lying down, getting up, held.)
	if (isInvulnerable(opp)) return undefined;
	const dist = maths.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z);
	const { from, to } = lungeWindow(move);
	// (It has to be there by the time the strike is out.)
	const frames = Math.max(1, Math.min(to, move.startup + 1) - from);
	const need = (dist - reachOn(f, opp, move)) / (frames * DT);
	// (Off a run they're carried in from further away: as fast as they were running.)
	const most = f.action.runUp ? Math.max(FLOW.stepInSpeed, f.def.runSpeed * SPRINT.speed) : FLOW.stepInSpeed;
	if (need <= (move.lunge?.speed ?? 0) || need > most) return undefined;
	return need;
}

/** How fast a fighter dashes (m/s): see DASH. */
export function dashSpeed(f: Readonly<FighterState>): number {
	return f.def.runSpeed * DASH.speed;
}

/** Coming in at the other on a dash: on the way, or carried in by the strike out of it. */
export function dashing(f: Readonly<FighterState>): boolean {
	const a = f.action;
	return a.kind === "dash" || (a.kind === "attack" && a.dashed === true && a.frame <= MOVES[a.move as MoveId].startup);
}

/**
 * A strike thrown out of a dash: how fast it has to carry its fighter to be
 * there as it comes out, wherever the opponent has got to by then (m/s). Both
 * dashing in, each comes half the way, and their strikes meet in the middle.
 */
function dashIn(f: FighterState, opp: FighterState, move: MoveDef): number {
	const time = (move.startup + 1) * DT;
	const far = maths.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z) - reachOn(f, opp, move);
	const need = dashing(opp) ? far / 2 / time : far / time + leaving(f, opp);
	return Math.max(move.lunge?.speed ?? 0, Math.min(dashSpeed(f) + 1, need));
}

/**
 * A strike down at someone lying there steps in just as far as it needs to
 * (the body lies along the ground: from beside it, or from its head or feet,
 * a fixed step would carry the strike past it, or plant a knee on it).
 */
function floorStep(f: FighterState, opp: FighterState, move: MoveDef): number | undefined {
	if (!move.lunge) return undefined;
	const near = lyingContact(opp, f.pos).point;
	const across = maths.hypot(near.x - f.pos.x, near.z - f.pos.z);
	const reach = move.hitbox.at[2] * bodyScale(f.def);
	const { from, to } = lungeWindow(move);
	const frames = Math.max(1, Math.min(to, move.startup + 1) - from);
	return Math.min(FLOW.stepInSpeed, Math.max(0, (across - reach) / (frames * DT)));
}

/** A starter out of a strike cut short is held back while it's the same strike again (see FLOW.recoverOnHit). */
function repeatLocked(f: FighterState, id: MoveId, ctx: CombatContext): boolean {
	return f.noRepeat !== null && f.noRepeat.move === id && ctx.tick < f.noRepeat.until;
}

/** A buffered strike: start it, if there's one to start. True if something began. */
function strikeFromBuffer(f: FighterState, opp: FighterState, ctx: CombatContext): boolean {
	const b = f.buffer;
	if (!b || (b.button !== "Punch" && b.button !== "Kick")) return false;
	if (b.button === "Kick" && startPunt(f, opp, b.moveX, b.moveZ, ctx)) return true;
	const id = starterFor(f, opp, b.button, b.moveX, b.moveZ);
	if (!id || repeatLocked(f, id, ctx)) return false;
	startStarter(f, id, b.button, ctx, opp);
	return true;
}

/**
 * Something light lying loose at their feet, between them and an opponent out of reach: Kick sends it at them (see
 * PUNT). True if there is and they're on their way; with the stick back, or nothing there, a kick is a kick.
 */
function startPunt(f: FighterState, opp: FighterState, moveX: number, moveZ: number, ctx: CombatContext): boolean {
	if (!f.grounded || stickToward(f, opp, moveX, moveZ) === "back") return false;
	const to = ctx.world?.puntable(f, opp);
	if (!to) return false;
	const run = spendRun(f);
	setAction(f, "punt", PUNT.frames);
	f.action.punted = to.prop;
	f.action.stepX = to.x;
	f.action.stepZ = to.z;
	f.action.strikeAt = to.at;
	if (run > 0) f.action.runUp = run;
	f.buffer = null;
	return true;
}

/**
 * A buffered tear, or the hero's own power: true if it began. (Refused, or kept for a moment until it can be had, what
 * they're doing goes on as if nothing had been pressed.)
 */
function bigFromBuffer(f: FighterState, ctx: CombatContext): boolean {
	const b = f.buffer;
	if (b?.button === "Tear") return startTear(f, b.moveX, b.moveZ, ctx);
	return b?.button === "Clap" && startPower(f, ctx);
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
			jumpAgain(f, input, ctx);
			if (bigFromBuffer(f, ctx)) break;
			if (b && (b.button === "Punch" || b.button === "Kick")) {
				strikeFromBuffer(f, opp, ctx);
			} else if (!f.grounded && b?.button === "Dodge") {
				if (ctx.tick >= f.stompRest) startStomp(f, ctx);
				else f.buffer = null;
			} else if (!f.grounded && b?.button === "Grab") {
				// (One of the moves a jump allows: with none left, it waits for the landing.)
				if (f.airMoves < MAX_AIR_MOVES) startAirGrab(f, ctx);
			} else if (f.grounded && b?.button === "Grab") {
				if (wantsPounce(f, opp, b.moveX, b.moveZ)) startPounce(f, ctx);
				else {
					const lifted = ctx.world?.pickUp(f, opp);
					if (lifted) startLift(f, lifted);
					else startGrab(f, ctx);
				}
			} else if (f.grounded && b?.button === "Dodge") {
				startDodge(f, b.moveX, b.moveZ, ctx);
			} else if (f.grounded && (b?.button === "Block" || blockHeld)) {
				startGuard(f, b?.button === "Block" ? b.ticks : 0);
			}
			break;
		}
		case "guard": {
			if (onTheArm(f.holdingKind)) {
				// (Behind a shield there's no parrying: see SHIELD.)
				a.parryOk = false;
				if (throwFromBuffer(f)) break;
				if (b?.button === "Grab") putItDown(f, ctx);
				else if (!blockHeld) setAction(f, "carry");
				break;
			}
			if (bigFromBuffer(f, ctx)) break;
			if (b && (b.button === "Punch" || b.button === "Kick")) {
				strikeFromBuffer(f, opp, ctx);
			} else if (b?.button === "Grab") {
				if (wantsPounce(f, opp, b.moveX, b.moveZ)) startPounce(f, ctx);
				else startGrab(f, ctx);
			} else if (b?.button === "Dodge" && f.grounded) {
				// Straight out of the guard into a dodge.
				startDodge(f, b.moveX, b.moveZ, ctx);
			} else if (f.jumpBuffer > 0 && f.grounded) {
				// ...or a jump (the crouch for it starts this tick).
				f.action = freeAction();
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
			if (a.chargeButton && holdCharge(f, move, isHeld(input, Button[a.chargeButton]), ctx)) break;
			const total = totalFrames(move);
			const afterActive = a.frame >= move.startup + move.active;
			// Follow-ups come once every hit has landed (or the strike has missed).
			const allHit = a.connected && a.hits >= (move.hits ?? 1);
			if ((allHit || afterActive) && b && (b.button === "Punch" || b.button === "Kick")) {
				const next = followOn(f.def.moveset, move.id, b.button);
				if (a.frame < (move.cancelFrom ?? move.startup)) {
					// (What follows has a moment of its own to come at: pressed before it, it's kept till then.)
					if (next) b.ticks = ACTION_BUFFER_TICKS;
				} else if (next && (!MOVES[next].air || !f.grounded)) {
					startMove(f, next, ctx, opp);
					break;
				}
			}
			if (afterActive && f.grounded && !move.air && a.frame < total) {
				const into = a.frame - move.startup - move.active;
				// A dodge cuts the recovery short: at once after a hit, late in it otherwise.
				const done = a.landed || a.clashed;
				if (b?.button === "Dodge" && into >= (done ? 0 : Math.ceil(move.recovery * FLOW.dodgeOutOnMiss))) {
					startDodge(f, b.moveX, b.moveZ, ctx);
					break;
				}
				// Having hit (or met a strike coming the other way), they're free early (once there's been time to
				// press the string on): for anything but the same strike again.
				const strung = ctx.tick - (a.landedAt ?? 0) >= FLOW.stringFor;
				if (done && strung && into >= Math.ceil(move.recovery * FLOW.recoverOnHit)) {
					f.noRepeat = { move: move.id, until: ctx.tick + (total - a.frame) };
					f.action = freeAction();
					decide(f, opp, input, ctx);
					break;
				}
			}
			// (One that has already hit, point-blank on its first frame, keeps its line: there's nothing left to aim
			// at but someone it has just sent flying, and turning to them then is a snap.)
			if (move.turnToFoe !== undefined && a.frame < move.startup) turnTo(f, opp, move.turnToFoe);
			if (move.dive?.aim && a.frame === move.dive.from && !a.connected) aimDive(f, opp, move);
			// Springboard: off the one an air strike just hit, up for one more.
			if (move.air && a.landed && !f.grounded && f.jumpBuffer > 0 && f.springs < SPRINGBOARD.most) {
				springOff(f, ctx);
				break;
			}
			if (move.jumpCancel && a.connected && afterActive && f.jumpBuffer > 0 && f.grounded) {
				f.action = freeAction();
				chaseJump(f, opp);
				break;
			}
			if (a.frame >= total) f.action = freeAction();
			break;
		}
		case "blockstun":
			if (onTheArm(f.holdingKind)) {
				a.parryOk = false;
				if (a.frame < a.duration) break;
				if (blockHeld) startGuard(f, 0);
				else setAction(f, "carry");
				break;
			}
			// Behind a guard, a fresh press of Block is for the next blow: it's parried if it comes in time. One try
			// for each blow, and as with a parry standing free, it's missed if they let go before the blow comes (or
			// tapping away at Block would parry any string there is).
			if (b?.button === "Block" && b.ticks === ACTION_BUFFER_TICKS) {
				a.parryUntil ??= a.frame + PARRY_WINDOW;
				f.buffer = null;
			}
			if (!blockHeld && a.parryUntil !== undefined) a.parryUntil = 0;
			a.parryOk = a.parryUntil !== undefined && a.frame < a.parryUntil;
			if (a.frame >= a.duration) {
				const left = (a.parryUntil ?? 0) - a.frame;
				if (blockHeld) {
					startGuard(f, 0);
					// (Pressed late in it, what's left of that goes on.)
					if (left > 0) f.action.frame = PARRY_WINDOW - left;
					f.action.parryOk = left > 0;
				} else f.action = freeAction();
			}
			break;
		case "deflected":
			// Their strike was parried. Late in it they can get a guard up (and so parry what comes back).
			if (b?.button === "Block" && f.grounded && a.frame >= Math.round(a.duration * PARRY.guardFrom)) {
				startGuard(f, b.ticks);
			} else if (a.frame >= a.duration) f.action = freeAction();
			break;
		case "hitstun":
			// Out of it altogether, if they've asked for that and have what it costs (see BURST).
			if (breakOutOfIt(f, opp, ctx)) break;
			// In the middle of being hit: one try a combo at turning the next blow aside. (Pressed now, while
			// reeling: not a press left over from before the blow.)
			if (b?.button === "Block" && b.ticks === ACTION_BUFFER_TICKS && !f.turnTried) {
				f.turnTried = true;
				a.parryUntil = a.frame + PARRY.reeling;
			}
			a.parryOk = a.parryUntil !== undefined && a.frame < a.parryUntil;
			if (a.frame >= a.duration) f.action = freeAction();
			break;
		case "launched":
			if (breakOutOfIt(f, opp, ctx)) break;
			// Knocked flying: Dodge or Jump, whenever it's pressed, turns it over as soon as it can be (see RECOVER).
			if (b?.button === "Dodge" || f.jumpBuffer > 0) {
				a.riseAsked = true;
				if (b?.button === "Dodge") f.buffer = null;
				f.jumpBuffer = 0;
			}
			if (a.riseAsked && canFlip(f)) startFlip(f, input, ctx);
			break;
		case "recover":
		case "roll":
		case "burst":
			if (a.frame >= a.duration) {
				f.action = freeAction();
				decide(f, opp, input, ctx);
			}
			break;
		case "duck":
			// A strike, a grab or a guard can come straight up out of it.
			if (a.frame >= DUCK.strikeFrom && b && f.grounded) {
				if (strikeFromBuffer(f, opp, ctx)) break;
				if (b.button === "Grab" || b.button === "Block") {
					f.action = freeAction();
					decide(f, opp, input, ctx);
					break;
				}
			}
			if (a.frame >= a.duration) f.action = freeAction();
			break;
		case "knockdown": {
			// Up at once if they ask (once they've stopped sliding), otherwise when the time's up.
			// (A press while still sliding is remembered: they're up the moment they can be.)
			if (b !== null || f.jumpBuffer > 0) {
				a.riseAsked = true;
				f.buffer = null;
				f.jumpBuffer = 0;
			}
			if (a.riseAsked && canRise(f)) {
				// (Off their back in one go: see RECOVER.spring.)
				setAction(f, "getup", RECOVER.spring);
				f.action.spring = true;
			} else if (a.frame >= a.duration) setAction(f, "getup", GETUP);
			break;
		}
		case "tear":
			if (a.frame >= a.duration) {
				f.action = freeAction();
				decide(f, opp, input, ctx);
			}
			break;
		case "clap":
		case "fault":
		case "lash":
			holdPower(f, isHeld(input, Button.Clap), ctx);
			break;
		case "dash":
			dashOn(f, opp, input, ctx);
			break;
		case "dodge":
			// Let go of at once, at someone out of reach: it carries on, all the way in.
			if (!isHeld(input, Button.Dodge) && a.frame <= DASH.tap && startDash(f, opp, ctx)) break;
			// A strike or grab can come straight out of the end of a dodge.
			if (a.frame >= FLOW.dashAttackFrom && a.frame < a.duration && f.grounded && b) {
				if (strikeFromBuffer(f, opp, ctx)) break;
				if (b.button === "Grab") {
					f.action = freeAction();
					decide(f, opp, input, ctx);
					break;
				}
			}
			if (a.frame >= a.duration) f.action = freeAction();
			break;
		case "parryWhiff":
		case "stunned":
		case "landing":
		case "getup":
			if (a.frame < a.duration) break;
			if (a.kind === "getup" && f.dazed > 0) {
				// Up, but not all there: a wall left them dazed (see WALL_HIT).
				setAction(f, "stunned", f.dazed);
				f.dazed = 0;
				break;
			}
			f.action = freeAction();
			// (On their feet and in charge of them in the same tick: a guard held as they rise is up, or a blow timed
			// for that very tick would go through it.)
			if (a.kind === "getup") decide(f, opp, input, ctx);
			break;
		case "pounceMount": {
			// On top of them: Punch rains elbows down on them.
			const mount =
				b && (b.button === "Punch" || b.button === "Kick") ? startersOf(f.def.moveset).mount[b.button] : undefined;
			if (mount && a.frame >= MOUNT_GLIDE && lyingOpen(opp)) {
				startMove(f, mount, ctx, opp);
				break;
			}
			if (a.frame >= a.duration) f.action = freeAction();
			break;
		}
		case "grab":
		case "stompLand":
		case "pounceMiss":
			if (a.frame >= a.duration) f.action = freeAction();
			break;
		// The leap and its landing are in pounce.ts.
		case "pounce":
			if (a.frame === POUNCE.crouch) leapAt(f, opp);
			break;
		case "lift":
			if (a.frame >= a.duration) setAction(f, "carry");
			break;
		case "carry":
			// Punch swings it at them, if it's that sort of thing; Kick throws it (and so does Punch, if it isn't).
			if (b?.button === "Punch" && startSwing(f, opp, ctx)) break;
			if (throwFromBuffer(f)) break;
			if (b?.button === "Grab") putItDown(f, ctx);
			else if (onTheArm(f.holdingKind) && (b?.button === "Block" || blockHeld)) {
				// (On the arm, it's a shield: see SHIELD.)
				if (b?.button === "Block") f.buffer = null;
				startGuard(f, 0);
			}
			break;
		case "throwProp":
			if (a.frame === a.release) ctx.world?.throwAt(f, opp);
			if (a.frame >= a.duration) f.action = freeAction();
			break;
		case "swing":
			if (swingDone(f) && f.action.kind === "free") decide(f, opp, input, ctx);
			break;
		case "punt":
			if (a.frame === PUNT.at && !a.connected) ctx.world?.punt(f, opp, a.punted ?? -1);
			if (a.frame >= a.duration) f.action = freeAction();
			break;
		// Run by grab.ts.
		case "legSmash":
		case "stomp":
			// Hang while Dodge is held (at least a moment, at most holdMax), then plunge.
			// The landing is in stomp.ts.
			if (!a.plunging) {
				const held = isHeld(input, Button.Dodge);
				if (held && (a.stompHold ?? 0) < STOMP.holdMax) a.stompHold = (a.stompHold ?? 0) + 1;
				else if (a.frame >= STOMP.hang) {
					a.plunging = true;
					a.plungeFrom = a.frame;
				}
			}
			break;
		// Grab holds and finishes are run by grab.ts.
		case "airGrab":
		case "plummet":
		case "headbutt":
		case "knees":
		case "vice":
		case "farewell":
		case "drive":
		case "hold":
		case "throw":
		case "takedown":
		case "held":
		case "ko":
			break;
	}
}

/**
 * Knocked flying, can they get back on their feet from it (see RECOVER)? Not out of a throw or a super
 * hurl, nor driven into the ground, nor dazed by a wall or on their way back off one.
 */
function recoverable(f: Readonly<FighterState>): boolean {
	const a = f.action;
	if (f.koed || f.dazed > 0 || a.pinned || a.offWall) return false;
	return a.landDamage === undefined && a.rocketProps === undefined;
}

/** ...and now, in the air: long enough after the blow, and with room under them for it. */
export function canFlip(f: Readonly<FighterState>): boolean {
	const off = f.pos.y - f.stoodAt;
	if (f.action.popped) return false;
	return recoverable(f) && !f.grounded && f.action.frame >= RECOVER.after && (off > RECOVER.height || off < -1);
}

/** Flat on their back, can they spring up off it now (see FLOW.quickRise)? Not while they're still sliding. */
export function canRise(f: Readonly<FighterState>): boolean {
	return f.grounded && maths.hypot(f.vel.x, f.vel.z) < 1 && f.action.frame >= FLOW.quickRise;
}

/** Turning a tumble over in the air: most of the speed gone out of it, a little lift, and off the way the stick points. */
function startFlip(f: FighterState, input: InputFrame, ctx: CombatContext): void {
	const r = RECOVER.flip;
	setAction(f, "recover", r.frames);
	f.vel.x = f.vel.x * r.keeps + input.moveX * r.drift;
	f.vel.z = f.vel.z * r.keeps + input.moveZ * r.drift;
	f.vel.y = Math.max(f.vel.y * r.keeps, r.lift);
	// (Back in the fight: a jump's worth of air moves to spend.)
	f.airMoves = 0;
	f.springs = 0;
	f.airJumps = 0;
	f.airPowers = 0;
	f.wallTicks = 0;
	f.stompRest = ctx.tick + r.frames + r.calm;
	ctx.events.push({ type: "recover", tick: ctx.tick, who: f.index, how: "flip", point: { ...f.pos } });
}

/** Coming down into a roll: on the way they were going (back, from a standstill), further or less far as the stick says. */
function startRoll(f: FighterState, input: InputFrame | undefined, ctx: CombatContext): void {
	const r = RECOVER.roll;
	const going = maths.hypot(f.vel.x, f.vel.z);
	const fwd = forwardOf(f);
	const dirX = going > 1.5 ? f.vel.x / going : -fwd.x;
	const dirZ = going > 1.5 ? f.vel.z / going : -fwd.z;
	const push = (input?.moveX ?? 0) * dirX + (input?.moveZ ?? 0) * dirZ;
	setAction(f, "roll", r.frames);
	f.action.dirX = dirX;
	f.action.dirZ = dirZ;
	f.action.rollSpeed = Math.min(r.speed[1], Math.max(r.speed[0], going * r.keeps)) * (1 + r.steer * push);
	ctx.events.push({ type: "recover", tick: ctx.tick, who: f.index, how: "roll", point: { ...f.pos } });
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
	const inFront = bx * fwd.x + bz * fwd.z > -0.2 && maths.hypot(bx, bz) < DIVE_RANGE;
	// Line from the strike (fist or foot) to the middle of their body.
	const strike = toWorld(f, move.hitbox.at, bodyScale(f.def));
	// (One that can be aimed any way goes to meet someone knocked flying where they'll be by the time it's there.)
	const flying = dive.angles && opp.action.kind === "launched" && !opp.grounded;
	const t0 = flying
		? maths.hypot(opp.pos.x - strike.x, opp.pos.z - strike.z) / maths.hypot(dive.forward, dive.down)
		: 0;
	const fallen = opp.vel.y * t0 - 0.5 * opp.def.gravity * t0 * t0;
	const tx = opp.pos.x + opp.vel.x * t0 - strike.x;
	const tz = opp.pos.z + opp.vel.z * t0 - strike.z;
	// (At the middle of their body: lying down, that's their chest on the floor.)
	let middle = move.downed ? LYING.up * bodyScale(opp.def) : fighterHeight(opp.def) * 0.5;
	// (A swoop that can fly level comes in on someone standing at its own height above their feet, never
	// lower: aimed at their middle from up high, its feet would meet the ground short of them.)
	if (dive.angles && opp.grounded) middle = Math.max(middle, move.hitbox.at[1] * bodyScale(f.def));
	const ty = opp.pos.y + fallen + middle - strike.y;
	const across = maths.hypot(tx, tz);
	const ahead = tx * fwd.x + tz * fwd.z;
	const below = maths.atan2(-ty, Math.max(across, 1e-3));
	// Only aim down at someone below; at someone level or above (a juggle) the dive keeps its usual line.
	// A strike that dives only when it must: not if its own sweep already reaches down to them.
	// Judged from where the jump will have them when the strike comes out, not where they are now.
	const t = Math.max(0, move.startup - dive.from) * DT;
	const feetThen = f.pos.y + f.vel.y * t - 0.5 * f.def.gravity * t * t;
	const outOfReach = opp.pos.y + fighterHeight(opp.def) < feetThen - DIVE_REACH * bodyScale(f.def);
	const lo = dive.angles ? (dive.angles[0] * Math.PI) / 180 : DIVE_ANGLES[0];
	const hi = dive.angles ? (dive.angles[1] * Math.PI) / 180 : DIVE_ANGLES[1];
	if (!inFront || below < lo || (dive.onlyBelow && !outOfReach)) {
		if (dive.onlyBelow) f.action.diveOff = true;
		return;
	}
	const speed = maths.hypot(dive.forward, dive.down);
	if (ahead < 0.2) {
		// Already over them, the leading fist or foot past them: drop on them, drifting back to bring it onto them.
		const k = speed / Math.max(1e-3, maths.hypot(across, ty));
		const v = { x: tx * k, y: Math.min(ty * k, -speed * maths.sin(hi)), z: tz * k };
		// (No faster than the dive goes, for all it's both dropping and drifting.)
		const over = Math.max(1, maths.hypot(v.x, v.y, v.z) / speed);
		f.action.diveVel = { x: v.x / over, y: v.y / over, z: v.z / over };
		return;
	}
	const angle = Math.min(hi, below);
	const dx = tx / across;
	const dz = tz / across;
	f.action.diveVel = {
		x: dx * maths.cos(angle) * speed,
		y: -maths.sin(angle) * speed,
		z: dz * maths.cos(angle) * speed,
	};
	// (Turned toward the line it takes, but never round in one frame: the dive goes where it's aimed either way.)
	const turn = angleDelta(f.facing, maths.atan2(dx, dz));
	f.facing += Math.max(-DIVE_TURN, Math.min(DIVE_TURN, turn));
}

/** Frames a swoop that can fly level takes to come up to its speed. */
const DIVE_RAMP = 4;

/** Most an aimed dive turns its fighter on the frame it's aimed (radians): quick, but not a snap. */
const DIVE_TURN = 0.25;

/**
 * An air strike that connects bounces the attacker up a little, ready for a
 * follow-up. If it was diving, the dive stops there (it doesn't carry on
 * through them); otherwise they keep drifting along with a juggled opponent.
 */
const AIR_HIT_POP = 4;
/** Hopping back off someone lying down after a knee dropped on them (m/s: back, and up), to land beside them, not on them. */
const DOWNED_OFF = [4, 3] as const;
/** Frames of landing after a strike on someone lying down that hit (see MoveDef.downed). */
const DOWNED_HIT_LANDING = 10;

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
	// (A knee dropped on someone lying down doesn't bounce up for more: it hops back off them, to land beside them.)
	if (move.downed) {
		const fwd = forwardOf(f);
		f.vel.x = -fwd.x * DOWNED_OFF[0];
		f.vel.z = -fwd.z * DOWNED_OFF[0];
		f.vel.y = DOWNED_OFF[1];
		return;
	}
	f.vel.y = Math.max(f.vel.y, AIR_HIT_POP);
}

/**
 * Jumping after someone just launched: no time to charge, so the leap goes
 * straight to where they're flying (a little above, to strike down at them).
 */
function chaseJump(f: FighterState, opp: FighterState): void {
	const g = opp.def.gravity;
	const apex = opp.pos.y + maths.pow(Math.max(0, opp.vel.y), 2) / (2 * g);
	leap(f, Math.min(f.def.jumpHeight, Math.max(2, apex - f.pos.y + 0.3)));
}

/** Turn toward the opponent by at most `most` radians this tick. */
function turnTo(f: FighterState, opp: FighterState, most: number): void {
	const dx = opp.pos.x - f.pos.x;
	const dz = opp.pos.z - f.pos.z;
	if (dx * dx + dz * dz < 1e-6) return;
	const d = angleDelta(f.facing, maths.atan2(dx, dz));
	f.facing += Math.max(-most, Math.min(most, d));
	f.facing = maths.atan2(maths.sin(f.facing), maths.cos(f.facing));
}

/** Springboard (see SPRINGBOARD): hop up and back off the one just hit, with an air move given back. */
function springOff(f: FighterState, ctx: CombatContext): void {
	f.springs++;
	f.airMoves = Math.max(0, f.airMoves - 1);
	f.action = freeAction();
	const fwd = forwardOf(f);
	leap(f, SPRINGBOARD.height);
	f.vel.x = -fwd.x * SPRINGBOARD.back;
	f.vel.z = -fwd.z * SPRINGBOARD.back;
	ctx.events.push({ type: "springboard", tick: ctx.tick, who: f.index, point: { ...f.pos } });
}

/** Could they jump again from where they are, off the ground (see AIR_JUMP)? */
export function canJumpAgain(f: Readonly<FighterState>): boolean {
	return (
		f.def.airJump === true &&
		f.action.kind === "free" &&
		!f.grounded &&
		f.coyote <= 0 &&
		f.wallRun === null &&
		f.airTicks >= AIR_JUMP.after &&
		f.airJumps < AIR_JUMP.most
	);
}

/** Jump pressed off the ground, by whoever can: up again from there, off the way the stick points. */
function jumpAgain(f: FighterState, input: InputFrame, ctx: CombatContext): void {
	if (f.jumpBuffer <= 0 || !canJumpAgain(f)) return;
	f.airJumps++;
	f.airMoves = Math.max(0, f.airMoves - 1);
	leap(f, AIR_JUMP.height);
	const pace = f.def.runSpeed * AIR_JUMP.speed;
	f.vel.x = input.moveX * pace;
	f.vel.z = input.moveZ * pace;
	ctx.events.push({ type: "airJump", tick: ctx.tick, who: f.index, point: { ...f.pos } });
}

/** In the air: reach for someone off the ground too (see PLUMMET; the catch is in grab.ts). */
function startAirGrab(f: FighterState, ctx: CombatContext): void {
	setAction(f, "airGrab", PLUMMET.startup + PLUMMET.active + PLUMMET.recovery);
	f.airMoves++;
	f.buffer = null;
	ctx.events.push({ type: "grab", tick: ctx.tick, who: f.index });
}

/** A strike started from neutral: ground ones can be charged by holding the button. */
function startStarter(f: FighterState, id: MoveId, button: AttackButton, ctx: CombatContext, opp?: FighterState): void {
	startMove(f, id, ctx, opp);
	// (The running strikes go as they are, and so does one out of a dash: there's no stopping mid-stride to gather.)
	const running = id === startersOf(f.def.moveset).run[button] || f.action.dashed;
	if (f.grounded && !MOVES[id].air && !running) f.action.chargeButton = button;
}

/**
 * Charging: while the button is held at the end of the wind-up the strike
 * waits there and builds power; letting go (or reaching full power) fires
 * it. Returns true while it's holding, so nothing else happens this tick.
 */
function holdCharge(f: FighterState, move: MoveDef, held: boolean, ctx: CombatContext): boolean {
	const a = f.action;
	const charge = a.charge ?? 0;
	if (a.power !== undefined) return false;
	if (a.frame >= move.startup - 1 && held && charge < CHARGE.max) {
		a.charging = true;
		a.charge = charge + 1;
		if (a.charge === CHARGE.min) ctx.events.push({ type: "chargeStart", tick: ctx.tick, who: f.index, move: move.id });
		return true;
	}
	if (a.frame < move.startup - 1 && held) return false;
	// Let go (or full): a short hold is just the normal strike.
	a.charging = false;
	a.chargeButton = undefined;
	if (charge >= CHARGE.min) {
		// Power rises in a straight line with the hold, from the very first frame of it.
		a.power = Math.min(1, charge / CHARGE.max);
		a.frame = Math.max(0, move.startup - 1 - CHARGE.windBack);
		ctx.events.push({ type: "chargeRelease", tick: ctx.tick, who: f.index, move: move.id, power: a.power });
	}
	return false;
}

/** Damage, knockback and stagger multipliers for a strike: more for a charged one. */
function chargeBoost(a: FighterState["action"]): { damage: number; knockback: number; full: boolean } {
	// A running start multiplies it too: by how long the run was (see SPRINT).
	const ran = runBoost(a.runUp ?? 0);
	if (a.power === undefined) return ran;
	return {
		damage: range(CHARGE.damage, a.power) * ran.damage,
		knockback: range(CHARGE.knockback, a.power) * ran.knockback,
		full: a.power >= CHARGE.full || ran.full,
	};
}

/** What a run-up does to the blow at the end of it: `run` is how much of the longest run it was, 0 to 1. */
export function runBoost(run: number): { damage: number; knockback: number; full: boolean } {
	return {
		damage: 1 + (SPRINT.damage - 1) * run,
		knockback: 1 + (SPRINT.knockback - 1) * run,
		full: run >= SPRINT.floors,
	};
}

/** In the air, start a stomp: hang for a moment, then plunge. */
function startStomp(f: FighterState, ctx: CombatContext): void {
	setAction(f, "stomp");
	f.action.stompFrom = f.pos.y;
	f.buffer = null;
	ctx.events.push({ type: "stomp", tick: ctx.tick, who: f.index });
}

/** Toward + Grab, far enough away: a pounce instead of a grab. */
export function wantsPounce(
	f: Readonly<FighterState>,
	opp: Readonly<FighterState>,
	moveX: number,
	moveZ: number,
): boolean {
	if (stickToward(f, opp, moveX, moveZ) !== "toward") return false;
	const d = maths.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z);
	return d >= POUNCE.minRange && d <= POUNCE.maxRange + 1;
}

function startPounce(f: FighterState, ctx: CombatContext): void {
	const run = spendRun(f);
	setAction(f, "pounce");
	if (run > 0) f.action.runUp = run;
	f.buffer = null;
	ctx.events.push({ type: "pounce", tick: ctx.tick, who: f.index });
}

/**
 * The leap: an arc that comes down where the opponent is standing now
 * (it doesn't follow them after, so they can step or dodge out of it).
 */
function leapAt(f: FighterState, opp: FighterState): void {
	const full = maths.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z);
	// (The way they're facing by now, which is at them: unless they've been jumped over as they crouched.)
	turnTo(f, opp, POUNCE.turn);
	const { x: dx, z: dz } = forwardOf(f);
	// Aim to come down on them, not past them.
	const d = Math.min(POUNCE.maxRange, Math.max(0.6, full - opp.def.radius * 0.5));
	const time = Math.max(0.16, d / POUNCE.speed);
	f.vel.x = (dx * d) / time;
	f.vel.z = (dz * d) / time;
	f.vel.y = (f.def.gravity * time) / 2 + Math.max(0, opp.pos.y - f.pos.y) / time;
	f.grounded = false;
	f.action.dirX = dx;
	f.action.dirZ = dz;
}

function startLift(f: FighterState, lifted: Lifted): void {
	setAction(f, "lift", f.holdingKind ? liftFrames(f.holdingKind) : THROW.lift[0]);
	f.action.lifted = lifted;
	f.buffer = null;
	f.vel.x = 0;
	f.vel.z = 0;
}

/** Lets go of what they're holding at them, if Punch or Kick asks for that. */
function throwFromBuffer(f: FighterState): boolean {
	const b = f.buffer;
	if (!b || !f.holdingKind || (b.button !== "Punch" && b.button !== "Kick")) return false;
	const release = releaseFrame(f.holdingKind);
	setAction(f, "throwProp", release + THROW.after);
	f.action.release = release;
	f.buffer = null;
	return true;
}

/** Sets down what they're holding. */
function putItDown(f: FighterState, ctx: CombatContext): void {
	f.buffer = null;
	ctx.world?.putDown(f);
	f.action = freeAction();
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
	} else {
		// Block held on from before (through a blockstun, getting up): a guard, not a parry, and so nothing
		// missed by letting go of it.
		f.action.frame = PARRY_TAP;
	}
}

function startDodge(f: FighterState, moveX: number, moveZ: number, ctx: CombatContext): void {
	f.buffer = null;
	const d = maths.hypot(moveX, moveZ);
	if (d < 0.3) {
		// No direction: straight down, where they stand.
		setAction(f, "duck", DUCK.frames);
		ctx.events.push({ type: "dodge", tick: ctx.tick, who: f.index, duck: true });
		return;
	}
	setAction(f, "dodge", DODGE);
	f.action.dirX = moveX / d;
	f.action.dirZ = moveZ / d;
	ctx.events.push({ type: "dodge", tick: ctx.tick, who: f.index });
}

/**
 * A dodge at someone out of reach, let go of: on into a dash (see DASH). False
 * if it isn't at them, they're near enough for the dodge or too high or low,
 * or there's something between.
 */
function startDash(f: FighterState, opp: FighterState, ctx: CombatContext): boolean {
	const { dirX = 0, dirZ = 0 } = f.action;
	const dx = opp.pos.x - f.pos.x;
	const dz = opp.pos.z - f.pos.z;
	const far = maths.hypot(dx, dz) || 1;
	const up = opp.action.popped ? DASH.up : DASH.level;
	if (opp.koed || (dirX * dx + dirZ * dz) / far < DASH.toward || !canDash(f, opp.pos, ctx.room, up)) return false;
	const dodged = f.action.frame;
	setAction(f, "dash", DASH.ramp + Math.ceil(DASH.most / (dashSpeed(f) * DT)));
	f.action.dirX = dx / far;
	f.action.dirZ = dz / far;
	f.action.toGo = Math.min(far, DASH.most) - DASH.stop;
	f.action.dodged = dodged;
	ctx.events.push({
		type: "dash",
		tick: ctx.tick,
		who: f.index,
		point: { ...f.pos },
		dirX: dx / far,
		dirZ: dz / far,
		far,
	});
	return true;
}

/**
 * Is there a dash to be had at someone standing there: out of a dodge's own
 * reach, no more than `up` above or below, and nothing solid in the way of
 * shoulders or shins? (`room`: how far along a level line the first solid thing is.)
 */
export function canDash(
	f: Readonly<FighterState>,
	at: Readonly<Vec3>,
	room: CombatContext["room"],
	up: number = DASH.level,
): boolean {
	const dx = at.x - f.pos.x;
	const dz = at.z - f.pos.z;
	const far = maths.hypot(dx, dz);
	if (!f.grounded || far < DASH.from || Math.abs(at.y - f.pos.y) > up) return false;
	if (!room) return true;
	const way = Math.min(far, DASH.most) - DASH.stop * 0.5;
	for (const side of [-DASH.clear.side, DASH.clear.side]) {
		for (const up of DASH.clear.heights) {
			// (It looks a metre up from the point it's given.)
			const from = { x: f.pos.x - (dz / far) * side, y: f.pos.y + up - 1, z: f.pos.z + (dx / far) * side };
			if (room(from, dx, dz, way) < way) return false;
		}
	}
	return true;
}

/** How fast the opponent is going away from a fighter (m/s; coming at them, below zero). */
function leaving(f: Readonly<FighterState>, opp: Readonly<FighterState>): number {
	const dx = opp.pos.x - f.pos.x;
	const dz = opp.pos.z - f.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	return (opp.vel.x * dx + opp.vel.z * dz) / d;
}

/**
 * How fast a dash goes just now: up to speed from the dodge it started as,
 * easing up as they get there, and no further than arm's length of them.
 */
function dashPace(f: Readonly<FighterState>): number {
	const a = f.action;
	const k = Math.min(1, (a.frame + 1) / DASH.ramp);
	const left = Math.max(0, a.toGo ?? 0);
	return Math.min(DODGE_SPEED + (dashSpeed(f) - DODGE_SPEED) * k, DASH.ease.at + DASH.ease.each * left, left / DT);
}

/**
 * Someone up in the air (see `popped`): will they have come down to where a strike thrown now meets them, as it comes
 * out? (Well down onto it: with only their feet in its way, it would have to be right under them.)
 */
function lowFor(f: Readonly<FighterState>, opp: Readonly<FighterState>, move: MoveDef): boolean {
	if (opp.grounded || !opp.action.popped) return true;
	const t = Math.max(0, move.startup + 1 - opp.hitStop) * DT;
	const up = opp.pos.y + opp.vel.y * t - (opp.def.gravity * t * t) / 2 - f.pos.y;
	const { at, to, radius } = move.hitbox;
	return up < Math.max(at[1], (to ?? at)[1]) * bodyScale(f.def) - opp.def.radius + radius;
}

/** On the way in: leaning after them, and whatever is pressed comes out in time for getting there. */
function dashOn(f: FighterState, opp: FighterState, input: InputFrame, ctx: CombatContext): void {
	const a = f.action;
	const b = f.buffer;
	const dirX = a.dirX ?? 0;
	const dirZ = a.dirZ ?? 0;
	const dx = opp.pos.x - f.pos.x;
	const dz = opp.pos.z - f.pos.z;
	const far = maths.hypot(dx, dz) || 1;
	const slow = (to: number) => {
		f.vel.x *= to;
		f.vel.z *= to;
	};
	// Off the edge of something: in the air, and free.
	if (!f.grounded) {
		f.action = freeAction();
		slow(0.4);
		return;
	}
	// Past them (they stepped aside), or run into something (and so nothing like as fast as it was going): off balance.
	const past = dirX * dx + dirZ * dz < far * DASH.lost;
	const pace = maths.hypot(f.vel.x, f.vel.z);
	const stopped = a.frame > DASH.ramp && pace < dashPace(f) * 0.4 && far > DASH.stop + 0.3;
	if (past || stopped) {
		setAction(f, "landing", DASH.stumble);
		slow(0.4);
		return;
	}
	// What gets them out of it comes at once.
	if (b?.button === "Block") {
		slow(0.3);
		startGuard(f, b.ticks);
		return;
	}
	if (b?.button === "Dodge") {
		startDodge(f, b.moveX, b.moveZ, ctx);
		return;
	}
	if (b?.button === "Tear" && startTear(f, b.moveX, b.moveZ, ctx)) return;
	if (f.jumpBuffer > 0) {
		// (The jump itself starts this tick, with some of the dash behind it.)
		f.action = freeAction();
		slow(0.5);
		return;
	}
	// Anything else is for when they get there: pressed early, it keeps.
	if (b) b.ticks = ACTION_BUFFER_TICKS;
	if (b && (b.button === "Punch" || b.button === "Kick")) {
		// Thrown as far off as its wind-up is long, to land as they get there.
		// (At someone lying there: once they're beside them.)
		const id = starterFor(f, opp, b.button, b.moveX, b.moveZ);
		const closing = dashSpeed(f) + (dashing(opp) ? dashSpeed(opp) : -leaving(f, opp));
		const now = (m: MoveDef) =>
			lyingOpen(opp) ? m.downed === true : far - reachOn(f, opp, m) <= m.startup * closing * DT && lowFor(f, opp, m);
		if (id && now(MOVES[id])) {
			startStarter(f, id, b.button, ctx, opp);
			return;
		}
	}
	// (Under someone still on their way down, with a strike pressed: it's kept for when they're low enough.)
	const early = b !== null && opp.action.popped === true && !opp.grounded && a.frame < a.duration;
	if ((far <= DASH.stop + 0.1 && !early) || a.frame >= a.duration) {
		f.action = freeAction();
		slow(0.3);
		decide(f, opp, input, ctx);
		return;
	}
	// Leaning after them.
	const facing = maths.atan2(dirX, dirZ);
	const turn = angleDelta(facing, maths.atan2(dx, dz));
	const way = facing + Math.max(-DASH.lean, Math.min(DASH.lean, turn));
	a.dirX = maths.sin(way);
	a.dirZ = maths.cos(way);
	// (Both dashing in, each comes half the way.)
	a.toGo = (far - DASH.stop) / (dashing(opp) ? 2 : 1);
}

/** Velocity for this tick from the current action; returns the desired movement. */
export function act(f: FighterState, input: InputFrame): Vec3 {
	const a = f.action;
	// Crouching for a jump only lasts while free to move; and so do gliding and running up a wall.
	if (a.kind !== "free") {
		f.jumpCharge = 0;
		f.gliding = false;
		f.wallRun = null;
		restSprint(f);
	}
	switch (a.kind) {
		case "free":
			return locomotion(f, input);
		case "attack": {
			const move = MOVES[a.move as MoveId];
			const fwd = forwardOf(f);
			// Holding a charge: walk (slowly) to line it up, but no jumping.
			if (a.charging) return locomotion(f, input, CHARGE.moveSpeed, false);
			if (move.dive && a.frame >= move.dive.from && !a.diveOff) {
				const v = a.diveVel;
				const vx = v ? v.x : fwd.x * move.dive.forward;
				const vz = v ? v.z : fwd.z * move.dive.forward;
				const vy = v ? v.y : -move.dive.down;
				// (A swoop that can fly level comes up to speed across the ground over a few frames: from a
				// glide or off a wall to flat out in one would be a jump cut. The ones that only drop are
				// quick enough as they are.)
				const k = move.dive.angles ? Math.min(1, (a.frame - move.dive.from + 1) / DIVE_RAMP) : 1;
				// (Along the line it was aimed on: as fast down it as it has got across, so it doesn't come
				// down short of them while it's getting up to speed.)
				f.vel.x += (vx - f.vel.x) * k;
				f.vel.z += (vz - f.vel.z) * k;
				const across = maths.hypot(vx, vz);
				f.vel.y = across > 1e-3 ? vy * Math.min(1, maths.hypot(f.vel.x, f.vel.z) / across) : vy;
				return { x: f.vel.x * DT, y: f.vel.y * DT, z: f.vel.z * DT };
			}
			if (move.rise && a.frame >= move.rise.from && a.frame < move.rise.to) {
				f.vel.y = move.rise.speed;
				f.grounded = false;
				if (move.rise.back) {
					f.vel.x = -fwd.x * move.rise.back;
					f.vel.z = -fwd.z * move.rise.back;
				}
			}
			const lunge = lungeWindow(move, a.dashed);
			const lunging = (move.lunge || a.lungeSpeed !== undefined) && !a.clashed;
			// (Out of a dash, the strike takes the last of it.)
			if (a.dashed && f.grounded && a.frame > move.startup) {
				const left = a.connected || a.clashed ? DASH.after.landed : DASH.after.missed;
				const v = maths.hypot(f.vel.x, f.vel.z);
				if (v > left) {
					f.vel.x *= left / v;
					f.vel.z *= left / v;
				}
			}
			if (lunging && a.frame >= lunge.from && a.frame < lunge.to && f.grounded) {
				// Stepping in to reach them only lasts until the strike is out; after that it's the move's own step.
				const stepping = a.lungeSpeed !== undefined && a.frame <= move.startup;
				const speed = stepping ? (a.lungeSpeed as number) : (move.lunge?.speed ?? 0);
				f.vel.x = fwd.x * speed;
				f.vel.z = fwd.z * speed;
				return fall(f);
			}
			return coast(f, 40);
		}
		case "dodge": {
			const v = dodgeSpeed(a.frame);
			f.vel.x = (a.dirX ?? 0) * v;
			f.vel.z = (a.dirZ ?? 0) * v;
			return fall(f);
		}
		case "dash": {
			const v = dashPace(f);
			f.vel.x = (a.dirX ?? 0) * v;
			f.vel.z = (a.dirZ ?? 0) * v;
			return fall(f);
		}
		case "tear":
			return tearMove(f);
		case "clap":
		case "fault":
		case "lash":
			// Planted where they stand; or hanging in the air.
			return a.aloft === undefined ? coast(f, 60) : hang(f);
		case "burst":
			return burstMove(f);
		case "launched":
		case "recover":
			return coast(f, 0);
		case "roll": {
			// Slowing all the way, to a stop as they come up.
			const v = (a.rollSpeed ?? 0) * Math.max(0, 1 - a.frame / Math.max(1, a.duration));
			f.vel.x = (a.dirX ?? 0) * v;
			f.vel.z = (a.dirZ ?? 0) * v;
			return fall(f);
		}
		case "knockdown":
		case "ko":
			// Skidding to a stop after a hard landing.
			return coast(f, TUMBLE.skidDecel);
		case "pounce":
			// Crouched until the leap, then flying on its arc.
			return a.frame <= POUNCE.crouch ? coast(f, 60) : coast(f, 0);
		case "pounceMount":
			if (a.originX !== undefined && a.originZ !== undefined && a.frame < MOUNT_GLIDE) {
				// Settle onto them over a few frames, not in one leap.
				const k = 1 / (MOUNT_GLIDE - a.frame);
				const mx = (a.originX - f.pos.x) * k;
				const mz = (a.originZ - f.pos.z) * k;
				f.vel.x = 0;
				f.vel.z = 0;
				const drop = fall(f);
				return { x: mx, y: drop.y, z: mz };
			}
			return coast(f, 60);
		case "lift": {
			// A step up to it as they bend for it, if they're a step off, or back from it for room to (see LIFT).
			if (!a.lifted || f.holdingPerson || !f.grounded || a.frame / a.duration > LIFT.over) return coast(f, 60);
			// (Half of what's left of it a tick at the most, so they come up to it easing off.)
			const to = stepsTo(f, a.lifted);
			const pace = Math.min(1 / DT / 2, LIFT.step / Math.max(1e-6, maths.hypot(to.x, to.z)));
			f.vel.x = to.x * pace;
			f.vel.z = to.z * pace;
			return fall(f);
		}
		case "pounceMiss":
			return coast(f, 60);
		case "carry":
			// Walking with it overhead: slower, and no jumping.
			return locomotion(f, input, carrySpeed(f.holdingKind ?? "car"), false);
		case "swing":
			return swingMove(f);
		case "punt": {
			// Up to it, round behind it, by the time the foot gets there.
			if (a.frame >= PUNT.at) return coast(f, 60);
			f.vel.x = a.stepX ?? 0;
			f.vel.z = a.stepZ ?? 0;
			return fall(f);
		}
		case "stomp": {
			if (!a.plunging) {
				// Hang in the air, gathering for the plunge.
				f.vel.x = 0;
				f.vel.y = 0;
				f.vel.z = 0;
				return { x: 0, y: 0, z: 0 };
			}
			f.vel.x = input.moveX * STOMP.drift;
			f.vel.z = input.moveZ * STOMP.drift;
			// Into the plunge over a few frames (from hanging still to full speed in one would look like a jump cut).
			f.vel.y = -STOMP.speed * Math.min(1, (a.frame - (a.plungeFrom ?? a.frame) + 1) / PLUNGE_RAMP);
			return { x: f.vel.x * DT, y: f.vel.y * DT, z: f.vel.z * DT };
		}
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
		case "duck":
			return coast(f, 40);
		default:
			return coast(f, 30);
	}
}

/**
 * A body knocked flying hard doesn't stop where it lands: it bounces once
 * (from this speed, m/s, keeping this share of it and rising by this share)
 * and then skids along on its back, slowing at skidDecel (m/s²), if it's
 * still going faster than skidFrom.
 */
export const TUMBLE = { bounceFrom: 8, keep: 0.75, rise: 0.25, skidFrom: 2.5, skidDecel: 9 } as const;
/** Landing speed treated as the hardest bounce (for the thud). */
const SMASH_SPEED = 16;

/** The least upward speed (m/s) a standing fighter knocked off their feet leaves the floor with. */
const MIN_LIFT = 4.5;

/** Frames a stomp takes to reach full plunging speed. */
const PLUNGE_RAMP = 3;

/**
 * What a stomp has just broken its way through costs it a frame, on its way up to speed: one begun with a roof right
 * underfoot was stopped by it, and then went from a crawl to two thirds of its speed in a tick.
 */
export function plungeThrough(a: FighterState["action"]): void {
	if (a.kind === "stomp" && a.plungeFrom !== undefined && a.frame - a.plungeFrom < PLUNGE_RAMP - 1) a.plungeFrom++;
}

/** Frames a pouncer takes to settle on top of the one they tackled. */
const MOUNT_GLIDE = 6;

/** Falling faster than this (m/s, about a 2 m drop) lands hard enough to need a moment to recover. */
export const HARD_LANDING = 11;
/** Recovery after a hard landing, frames: from just hard enough to the highest jump. */
export const LANDING_LAG: readonly [number, number] = [4, 14];

/**
 * Touching down from a jump or fall while free to move: a hard landing
 * costs a short recovery (bent knees, a puff of dust), scaled by how fast
 * they came down. `fallSpeed` is the downward speed just before touching down.
 */
export function landFromFall(f: FighterState, wasGrounded: boolean, fallSpeed: number, ctx: CombatContext): void {
	if (wasGrounded || !f.grounded || f.action.kind !== "free" || fallSpeed < HARD_LANDING) return;
	const top = Math.sqrt(2 * f.def.gravity * f.def.jumpHeight);
	const impact = Math.min(1, (fallSpeed - HARD_LANDING) / Math.max(1, top - HARD_LANDING));
	setAction(f, "landing", Math.round(range(LANDING_LAG, impact)));
	f.action.impact = impact;
	f.vel.x *= 0.3;
	f.vel.z *= 0.3;
	ctx.events.push({ type: "land", tick: ctx.tick, who: f.index, point: { ...f.pos }, strength: impact });
}

/**
 * Nobody lies on a flight of stairs: whoever's put down on one, or comes down on it off their feet, goes on down it to the
 * foot, a bounce at a time (see `STAIRS.tumble`). True if that's what they're doing.
 */
export function tumbleOn(f: FighterState, ctx: CombatContext): boolean {
	const way = ctx.stairs?.(f);
	if (!way) return false;
	const { along, up } = STAIRS.tumble;
	const again = f.action.kind === "launched" && f.action.onStairs;
	setAction(f, "launched");
	f.action.bounced = true;
	f.action.onStairs = true;
	f.vel.x = way.x * along;
	f.vel.z = way.z * along;
	f.vel.y = up;
	f.pos.y = Math.max(f.pos.y, way.y);
	f.grounded = false;
	ctx.events.push({ type: "land", tick: ctx.tick, who: f.index, point: { ...f.pos }, strength: again ? 0.25 : 0.45 });
	return true;
}

/** Changes that depend on where the move put the fighter (landing). `input`: what they're pressing, to steer a roll by. */
export function afterMove(f: FighterState, ctx: CombatContext, input?: InputFrame): void {
	const a = f.action;
	if (a.kind === "recover" && f.grounded && a.frame > 2) {
		// (Down before it's quite over: onto their feet all the same.)
		setAction(f, "landing", 5);
	} else if (a.kind === "launched" && f.grounded && a.frame > 2) {
		if (a.riseAsked && recoverable(f)) {
			startRoll(f, input, ctx);
			return;
		}
		if (tumbleOn(f, ctx)) return;
		const speed = maths.hypot(f.vel.x, f.vel.z);
		// Knocked flying hard: bounce once off the floor and carry on...
		if (a.landDamage === undefined && !a.bounced && speed >= TUMBLE.bounceFrom) {
			const slammed = a.slammed;
			setAction(f, "launched");
			f.action.bounced = true;
			f.action.slammed = slammed;
			f.vel.x *= TUMBLE.keep;
			f.vel.z *= TUMBLE.keep;
			f.vel.y = speed * TUMBLE.rise;
			f.grounded = false;
			ctx.events.push({
				type: "land",
				tick: ctx.tick,
				who: f.index,
				point: { ...f.pos },
				strength: Math.min(1, speed / SMASH_SPEED),
			});
			return;
		}
		// ...then skid along on their back (see act()), rather than stopping dead.
		if (speed < TUMBLE.skidFrom) {
			f.vel.x = 0;
			f.vel.z = 0;
		}
		if (f.koed) {
			setAction(f, "ko");
		} else {
			setAction(f, "knockdown", KNOCKDOWN);
			ctx.events.push({ type: "knockdown", tick: ctx.tick, who: f.index, by: sentBy(f) });
		}
	} else if (a.kind === "attack" && f.grounded && a.frame > 0) {
		const move = MOVES[a.move as MoveId];
		if (move.air) {
			f.vel.x = 0;
			f.vel.z = 0;
			// (Dropped on someone lying down: a miss leaves them sprawled; a hit, just getting up off them.)
			setAction(f, "landing", move.downed && a.landed ? DOWNED_HIT_LANDING : (move.landing ?? 6));
		}
	} else if (a.aloft !== undefined && f.grounded) {
		// Their own power, begun in the air: down before it has gone off, they go on with it from there; after, that's the
		// rest of getting over it.
		if (a.connected) setAction(f, "landing", Math.max(CLAP.air.landing, a.duration - a.frame));
		else a.aloft = undefined;
	}
}

/** Should the fighter keep turning toward the opponent this tick? */
export function tracksOpponent(f: FighterState): boolean {
	const a = f.action;
	// (Gliding, they face the way they're going; on a wall, the wall.)
	if (a.kind === "free" && (f.gliding || f.wallRun)) return false;
	if (a.kind === "free" || a.kind === "guard" || a.kind === "blockstun" || a.kind === "getup") return true;
	if (a.kind === "duck" || a.kind === "recover" || a.kind === "dash" || a.kind === "burst") return true;
	// (Rolling, once they're over: they come up facing them.)
	if (a.kind === "roll") return a.frame >= RECOVER.roll.safe;
	if (a.charging) return true;
	// (A hero's own power is aimed while it's gathered; once it's let go, it goes where it goes.)
	if (isOwnPower(a.kind)) return gathering(f);
	if (a.kind === "attack") {
		const m = MOVES[a.move as MoveId];
		// (Off a wall it turns by its own measure; a swoop keeps the line of the glide unless it aims.)
		if (m.turnToFoe !== undefined || m.dive?.angles) return false;
		return a.frame < Math.max(1, m.startup - 2);
	}
	if (a.kind === "grab") return a.frame < GRAB.startup - 1;
	if (a.kind === "airGrab") return a.frame < PLUMMET.startup - 1;
	if (a.kind === "pounce") return a.frame < POUNCE.crouch;
	if (a.kind === "carry") return true;
	if (a.kind === "throwProp") return a.frame < (a.release ?? 0);
	if (a.kind === "punt") return a.frame < PUNT.at;
	// (Swinging something, until it's on its way.)
	if (a.kind === "swing") return a.swung !== undefined && a.frame < (swingOf(a.swung)?.startup ?? 0) - 2;
	return false;
}

/** What someone's doing that's meant for the other one: a strike, a grab, something swung or thrown, a dash in. */
const AT_THEM: ReadonlySet<ActionKind> = new Set<ActionKind>([
	"attack",
	"grab",
	"airGrab",
	"pounce",
	"dash",
	"tear",
	...POWER_KINDS,
	"stomp",
	"swing",
	"throwProp",
	"punt",
]);

/** Is this fighter at the other one, just now? */
export const isAttacking = (f: Readonly<FighterState>): boolean => AT_THEM.has(f.action.kind);

export function isInvulnerable(f: Readonly<FighterState>): boolean {
	const a = f.action;
	if (f.koed) return true;
	if (a.kind === "knockdown" || a.kind === "getup" || a.kind === "ko" || a.kind === "held") return true;
	// (Hurled at the far wall, nothing on the way turns them aside: what the flight costs them is its own.)
	if (a.kind === "launched" && a.rocket) return true;
	if (a.kind === "recover") return a.frame < RECOVER.flip.safe;
	if (a.kind === "roll") return a.frame < RECOVER.roll.safe;
	if (a.kind === "burst") return a.frame < BURST.safe;
	return a.kind === "dodge" && a.frame >= DODGE_INVULN[0] && a.frame < DODGE_INVULN[1];
}

/**
 * Out of the way of things: a blast, a thrown car, falling masonry, a
 * thunderclap's wave? As `isInvulnerable`; and a dodge that has carried on
 * into a dash (see DASH) still saves them from those for as long as the dodge
 * itself would have. (Dodging away from a burning car happens to be dodging
 * at whoever is beyond it.) From the other fighter it doesn't.
 */
export function outOfTheWay(f: FighterState): boolean {
	const a = f.action;
	return isInvulnerable(f) || (a.dodged !== undefined && a.dodged + a.frame < DODGE_INVULN[1]);
}

/**
 * Safe from what's burning underfoot: from that, as from any other thing, a dodge saves them. But lying in it doesn't,
 * nor getting up out of it, nor being held there.
 */
export function clearOfFlames(f: FighterState): boolean {
	const { kind } = f.action;
	return kind !== "knockdown" && kind !== "getup" && kind !== "held" && outOfTheWay(f);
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
	const fx = maths.sin(f.facing);
	const fz = maths.cos(f.facing);
	// Left of a fighter facing (fx, fz) is (fz, -fx).
	const x = p[0] * scale;
	const z = p[2] * scale;
	return { x: f.pos.x + fz * x + fx * z, y: f.pos.y + p[1] * scale, z: f.pos.z - fx * x + fz * z };
}

/** Closest point on the fighter's body (a vertical segment) to a point, plus the distance to it. */
export function bodyContact(f: Readonly<FighterState>, p: Vec3): { point: Vec3; dist: number } {
	const r = f.def.radius;
	const lo = f.pos.y + r;
	const hi = f.pos.y + fighterHeight(f.def) - r;
	const y = Math.min(hi, Math.max(lo, p.y));
	const point = { x: f.pos.x, y, z: f.pos.z };
	return { point, dist: maths.hypot(p.x - point.x, p.y - point.y, p.z - point.z) };
}

/**
 * Closest point on a body lying on its back (as the knockdown pose lays it: head
 * behind where they face, feet ahead, chest about a quarter metre up) to a point.
 */
function lyingContact(f: Readonly<FighterState>, p: Vec3): { point: Vec3; dist: number } {
	const s = bodyScale(f.def);
	const fwd = forwardOf(f);
	const y = f.pos.y + LYING.up * s;
	const t = Math.max(LYING.head * s, Math.min(LYING.feet * s, (p.x - f.pos.x) * fwd.x + (p.z - f.pos.z) * fwd.z));
	const point = { x: f.pos.x + fwd.x * t, y, z: f.pos.z + fwd.z * t };
	return { point, dist: maths.hypot(p.x - point.x, p.y - point.y, p.z - point.z) };
}

/** A body lying on its back, along the way it faces (standard body, metres): head end, feet end, and how high. */
const LYING = { head: -0.95, feet: 0.8, up: 0.22 } as const;

export function isInFront(victim: Readonly<FighterState>, attacker: Readonly<FighterState>): boolean {
	const fwd = forwardOf(victim);
	const dx = attacker.pos.x - victim.pos.x;
	const dz = attacker.pos.z - victim.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	return (fwd.x * dx + fwd.z * dz) / d > -0.17;
}

export function isCounterHit(v: Readonly<FighterState>): boolean {
	const a = v.action;
	if (a.kind === "parryWhiff" || a.kind === "stunned" || a.kind === "grab" || a.kind === "airGrab") return true;
	// (Their own strike turned aside; or ducked into a blow that comes in low; or dashed onto one.)
	if (a.kind === "deflected" || a.kind === "duck" || a.kind === "dash") return true;
	if (a.kind === "stomp" || a.kind === "stompLand") return true;
	if (a.kind === "pounceMiss" || (a.kind === "pounce" && a.frame < POUNCE.crouch)) return true;
	if (a.kind === "lift" || a.kind === "throwProp" || a.kind === "swing") return true;
	if (a.kind === "attack") return a.frame < MOVES[a.move as MoveId].startup;
	return a.kind === "dodge" && a.frame >= DODGE_INVULN[1];
}

interface Contact {
	attacker: FighterState;
	victim: FighterState;
	move: MoveDef;
	point: Vec3;
}

/** How heavy a strike is as it's thrown (0..1): its own weight, and what a charge or a run adds. */
const heftOf = (f: Readonly<FighterState>, move: MoveDef): number =>
	strengthOf(move.damage * chargeBoost(f.action).damage);

/** Does this strike go over the head of someone ducking (see DUCK)? By how high it's thrown, wherever its thrower's feet are. */
function goesOver(attacker: Readonly<FighterState>, victim: Readonly<FighterState>, at: Vec3, move: MoveDef): boolean {
	const a = victim.action;
	if (a.kind !== "duck" || a.frame < DUCK.low[0] || a.frame >= DUCK.low[1] || move.downed) return false;
	const thrown = (at.y - attacker.pos.y) / bodyScale(attacker.def);
	return thrown + attacker.pos.y - victim.pos.y >= DUCK.under;
}

/**
 * Two strikes meeting (see CLASH): one reaching its target now, and the target's own, out already or a few
 * frames off it, near enough and level enough to meet it, and about as heavy. (A flurry's blows are too
 * quick to meet; and off the ground, or on someone lying down, a strike goes where it goes.)
 */
function meets({ attacker, victim, move }: Contact): boolean {
	const v = victim.action;
	if (v.kind !== "attack" || v.connected || v.charging) return false;
	const theirs = MOVES[v.move as MoveId];
	for (const m of [move, theirs]) if (m.air || m.downed || (m.hits ?? 1) > 1) return false;
	if (!attacker.grounded || !victim.grounded) return false;
	if (theirs.startup - v.frame > CLASH.window || v.frame >= theirs.startup + theirs.active) return false;
	if (!isInFront(victim, attacker) || !isInFront(attacker, victim)) return false;
	if (Math.abs(heftOf(attacker, move) - heftOf(victim, theirs)) > CLASH.even) return false;
	if (Math.abs(move.hitbox.at[1] - theirs.hitbox.at[1]) > CLASH.level) return false;
	const s = bodyScale(victim.def);
	const { at, to, radius } = theirs.hitbox;
	const gap = Math.min(...[at, to ?? at].map((p) => bodyContact(attacker, toWorld(victim, p, s)).dist));
	return gap <= radius * s + attacker.def.radius + CLASH.slack;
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
		// (A strike for someone lying down reaches only them, once a knockdown, though one that lands
		// several times lands them all; any other strike, never them.)
		if (!hb) continue;
		const again = attacker.action.hits > 0 && victim.action.kind === "knockdown" && !victim.koed;
		if (hb.move.downed ? !lyingOpen(victim) && !again : isInvulnerable(victim)) continue;
		// (Someone lying down is met where they lie, at their body's own surface: not the upright capsule.)
		const lying = hb.move.downed === true;
		const c = lying ? lyingContact(victim, hb.center) : bodyContact(victim, hb.center);
		if (c.dist > hb.radius + (lying ? BODY_SURFACE * bodyScale(victim.def) : victim.def.radius)) continue;
		// (It would have landed, had they been standing.)
		if (goesOver(attacker, victim, hb.center, hb.move)) {
			if (!attacker.action.slipped) {
				attacker.action.slipped = true;
				ctx.events.push({
					type: "slip",
					tick: ctx.tick,
					attacker: attacker.index,
					who: victim.index,
					move: hb.move.id,
					point: { ...hb.center },
				});
			}
			continue;
		}
		const point = {
			x: (hb.center.x + c.point.x) / 2,
			y: (hb.center.y + c.point.y) / 2,
			z: (hb.center.z + c.point.z) / 2,
		};
		contacts.push({ attacker, victim, move: hb.move, point });
	}
	// Both swinging at once: the strikes meet, and neither lands.
	const met = contacts.find(meets);
	if (met) {
		applyClash(met, ctx);
		return;
	}
	// Decide every outcome from the state before any of them is applied.
	const outcomes = contacts.map((c) => ({ c, kind: outcome(c), counter: isCounterHit(c.victim) }));
	for (const { c, kind, counter } of outcomes) {
		if (kind === "parry") applyParry(c, ctx);
		else if (kind === "block") applyBlock(c, ctx);
		else {
			if (kind === "guardBreak") {
				ctx.events.push({
					type: "guardBreak",
					tick: ctx.tick,
					attacker: c.attacker.index,
					victim: c.victim.index,
					point: c.point,
					worn: !breaksGuard(c.attacker),
				});
				renewGuard(c.victim);
			}
			applyHit(c, counter, ctx);
		}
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

function outcome({ victim, attacker, move }: Contact): "parry" | "block" | "guardBreak" | "hit" {
	const a = victim.action;
	const front = isInFront(victim, attacker) && victim.grounded;
	if (front && (a.kind === "guard" || a.kind === "blockstun" || a.kind === "hitstun") && a.parryOk) return "parry";
	if (front && (a.kind === "guard" || a.kind === "blockstun")) {
		return throughGuard(victim, onGuard(attacker, move), breaksGuard(attacker)) ? "guardBreak" : "block";
	}
	return "hit";
}

/** What a strike takes out of a guard that stops it (units of X; for each time it hits): see GUARD. */
function onGuard(f: Readonly<FighterState>, move: MoveDef): number {
	return move.damage * chargeBoost(f.action).damage * (move.pins ? GUARD.over : 1);
}

/** Does the strike this fighter is throwing go through a guard: charged all the way, or off a long run? */
export function breaksGuard(f: Readonly<FighterState>): boolean {
	return f.action.kind === "attack" && chargeBoost(f.action).full;
}

function applyParry({ attacker, victim, move, point }: Contact, ctx: CombatContext): void {
	turnAside(attacker, victim, move.id, heftOf(attacker, move), point, ctx);
}

/**
 * Turned aside: the one who threw it (or swung something) knocked open by how heavy it was, the one who parried it free
 * at once (see PARRY).
 */
export function turnAside(
	attacker: FighterState,
	victim: FighterState,
	move: MoveId | "swing" | "lash",
	strength: number,
	point: Vec3,
	ctx: CombatContext,
): void {
	const reeling = victim.action.kind === "hitstun";
	// (Which strike it was goes with them: it's that arm or leg that's knocked aside.)
	setAction(attacker, "deflected", Math.round(range(PARRY.open, strength)), move in MOVES ? (move as MoveId) : null);
	const fwd = forwardOf(attacker);
	attacker.vel.x = -fwd.x * PARRY.apart;
	attacker.vel.z = -fwd.z * PARRY.apart;
	// (Out of being hit, or of the last blow blocked, and on guard.)
	if (victim.action.kind !== "guard") setAction(victim, "guard");
	victim.vel.x = fwd.x * PARRY.apart;
	victim.vel.z = fwd.z * PARRY.apart;
	victim.action.connected = true;
	victim.action.parryOk = false;
	// (The press that did it is spent. Kept from the middle of being hit, it put a guard up again once they were free,
	// and as that was let go of they'd missed a parry.)
	if (victim.buffer?.button === "Block") victim.buffer = null;
	const stop = Math.round(range(PARRY.stop, strength));
	attacker.hitStop = stop;
	victim.hitStop = stop;
	ctx.events.push({
		type: "parry",
		tick: ctx.tick,
		attacker: attacker.index,
		victim: victim.index,
		move,
		point,
		strength,
		reeling,
	});
}

/** Strike on strike: both stop where they meet, and both are knocked back a little, free to carry on (see CLASH). */
function applyClash({ attacker, victim, move }: Contact, ctx: CombatContext): void {
	const theirs = MOVES[victim.action.move as MoveId];
	const strength = Math.max(heftOf(attacker, move), heftOf(victim, theirs));
	const dx = victim.pos.x - attacker.pos.x;
	const dz = victim.pos.z - attacker.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	// Where they meet: halfway between the two of them, at the height the two are thrown at.
	const point = {
		x: (attacker.pos.x + victim.pos.x) / 2,
		y: (toWorld(attacker, move.hitbox.at).y + toWorld(victim, theirs.hitbox.at).y) / 2,
		z: (attacker.pos.z + victim.pos.z) / 2,
	};
	const stop = Math.round(range(CLASH.stop, strength));
	const apart = range(CLASH.apart, strength);
	for (const [f, m, way] of [
		[attacker, move, -1],
		[victim, theirs, 1],
	] as const) {
		const a = f.action;
		a.connected = true;
		a.clashed = true;
		a.landedAt = ctx.tick;
		a.hits = 1;
		// (Out, if it wasn't quite: and it goes no further than this.)
		a.frame = Math.max(a.frame, m.startup);
		a.chargeButton = undefined;
		a.strikeAt = { ...point };
		const x = (way * dx) / d;
		const z = (way * dz) / d;
		f.vel.x = (x * apart) / f.def.weight;
		f.vel.z = (z * apart) / f.def.weight;
		f.hitStop = stop;
		f.lastHit = {
			tick: ctx.tick,
			dirX: x,
			dirZ: z,
			strength: strength * 0.6,
			height: point.y - f.pos.y,
			blocked: true,
		};
	}
	const moves = attacker.index === 0 ? ([move.id, theirs.id] as const) : ([theirs.id, move.id] as const);
	ctx.events.push({ type: "clash", tick: ctx.tick, moves, point, strength });
}

/** How far the drawn body's surface is from its middle (standard body); the collision capsule is wider. */
const BODY_SURFACE = 0.17;

/** Where a strike meets the drawn body: on its surface, toward the strike, at the strike's height. */
function strikeSpot(victim: Readonly<FighterState>, point: Vec3): Vec3 {
	const dx = point.x - victim.pos.x;
	const dz = point.z - victim.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	const s = bodyScale(victim.def);
	const r = BODY_SURFACE * s;
	// Lying down: on the body where the strike met it (chest, hips or legs), about as high as it lies.
	if (victim.action.kind === "knockdown" || victim.action.kind === "ko") {
		const on = lyingContact(victim, point).point;
		return { x: on.x, y: victim.pos.y + 0.25 * s, z: on.z };
	}
	// Between the hips and the head of a standing body.
	const y = Math.min(victim.pos.y + 1.55 * s, Math.max(victim.pos.y + 0.6 * s, point.y));
	return { x: victim.pos.x + (dx / d) * r, y, z: victim.pos.z + (dz / d) * r };
}

/** A strike out of a dash stops its fighter; what it lands on is shoved on by the rest (m/s; its first hit only). */
function dashShove(attacker: Readonly<FighterState>): number {
	return attacker.action.dashed && attacker.action.hits <= 1 ? DASH.shove : 0;
}

function applyBlock({ attacker, victim, move, point }: Contact, ctx: CombatContext): void {
	attacker.action.connected = true;
	attacker.action.strikeAt = strikeSpot(victim, point);
	airContact(attacker);
	attacker.action.hits++;
	setAction(victim, "blockstun", move.blockstun);
	const boost = chargeBoost(attacker.action);
	// Some gets through a block, but blocking never finishes anyone.
	chip(victim, units(move.damage) * DAMAGE.chip * attacker.def.power * boost.damage * (ctx.damageScale ?? 1));
	wearGuard(victim, onGuard(attacker, move), ctx.tick, breaksGuard(attacker));
	const fwd = forwardOf(attacker);
	const push = (move.knockback[0] * 0.6 * boost.knockback + dashShove(attacker)) / victim.def.weight;
	victim.vel.x = fwd.x * push;
	victim.vel.z = fwd.z * push;
	// (A little less than if it had landed; never more.)
	const stop = Math.min(move.hitStop, Math.max(3, move.hitStop - 2));
	attacker.hitStop = stop;
	victim.hitStop = stop;
	victim.lastHit = {
		tick: ctx.tick,
		dirX: fwd.x,
		dirZ: fwd.z,
		strength: strengthOf(move.damage),
		height: point.y - victim.pos.y,
		blocked: true,
		move: move.id,
		nth: attacker.action.hits,
	};
	ctx.events.push({
		type: "block",
		tick: ctx.tick,
		attacker: attacker.index,
		victim: victim.index,
		move: move.id,
		point,
		strength: strengthOf(move.damage),
		...guardSays(victim),
	});
}

/**
 * The share of its damage a strike that's landing does: less for one its fighter keeps landing (see
 * DAMAGE.stale). Worked out once, as it first lands: a flurry is one strike, however many times it hits.
 */
function forceOf(f: FighterState, id: MoveId): number {
	const a = f.action;
	if (a.force === undefined) {
		const { memory, each, least } = DAMAGE.stale;
		a.force = Math.max(least, 1 - each * f.lately.filter((m) => m === id).length);
		f.lately.push(id);
		if (f.lately.length > memory) f.lately.shift();
	}
	return a.force;
}

/** Going through with a heavy blow of their own, whatever light one lands on them on the way (see ARMOUR)? */
export function goesThrough(v: Readonly<FighterState>): boolean {
	const a = v.action;
	if (!v.def.armour || a.kind !== "attack" || a.shrugged || a.charging || !v.grounded) return false;
	const move = MOVES[a.move as MoveId];
	return move.hitStop > LIGHT_STOP && a.frame < move.startup + move.active;
}

/** One light enough to be gone through: as it comes, not held back for or off a run. */
export function isLight(f: Readonly<FighterState>, move: MoveDef): boolean {
	if (move.hitStop > LIGHT_STOP || move.launch || move.knockdown || move.spike || move.pins) return false;
	return f.action.power === undefined && !f.action.runUp;
}

function applyHit({ attacker, victim, move, point }: Contact, found: boolean, ctx: CombatContext): void {
	const through = goesThrough(victim) && isLight(attacker, move);
	// (It found them starting something of their own; but it isn't what stops them.)
	const counter = found && !through;
	attacker.action.connected = true;
	attacker.action.landed = true;
	attacker.action.landedAt = ctx.tick;
	attacker.action.strikeAt = strikeSpot(victim, point);
	airContact(attacker);
	attacker.action.hits++;
	// The longer they've been being hit, the sooner they recover from each one.
	const worn = Math.max(FLOW.comboFloor, 1 - FLOW.comboDecay * victim.worn);
	const boost = chargeBoost(attacker.action);
	const power = attacker.action.power ?? 0;
	// (One that hits harder for its fall: by the height it came down from.)
	const from = attacker.action.fromY;
	const fell =
		move.fall && from !== undefined ? Math.min(move.fall.most, Math.max(0, from - attacker.pos.y) * move.fall.per) : 0;
	const force = forceOf(attacker, move.id);
	const damage = hurt(
		victim,
		units(move.damage + fell) * attacker.def.power * (counter ? DAMAGE.counter : 1) * boost.damage * force,
		ctx,
	);
	if (victim.comboHits === 1) victim.comboPay = comboPays(move.id, attacker.action.power !== undefined);
	if (move.downed) {
		keepDown(attacker, victim, move, point, damage, fell, ctx);
		return;
	}

	const fwd = forwardOf(attacker);
	const kbF = (move.knockback[0] * boost.knockback + dashShove(attacker)) / victim.def.weight;
	// A full-power strike knocks them off their feet, so it always lifts them a little.
	const kbU = (boost.full ? Math.max(move.knockback[1], 5) : move.knockback[1]) / victim.def.weight;
	const airborne = !victim.grounded || victim.action.kind === "launched";
	// (The later blows of one that lands several times are the same strike, still landing.)
	const first = attacker.action.hits === 1;
	const spent = first && victim.comboBy.includes(move.id);
	if (first) victim.comboBy.push(move.id);
	let launch = Boolean(move.launch || move.knockdown) || airborne || boost.full;

	if (through && victim.hp > 0) {
		// It lands, and he comes on through it.
		victim.action.shrugged = true;
		launch = false;
	} else if (victim.hp <= 0) {
		victim.koed = true;
		launch = true;
		setAction(victim, "launched");
		const [along, lift] = ctx.sentOff ?? [7, 7];
		victim.vel.x = fwd.x * Math.max(kbF, along);
		victim.vel.z = fwd.z * Math.max(kbF, along);
		victim.vel.y = Math.max(kbU, lift);
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: victim.index, winner: attacker.index });
	} else if (launch) {
		setAction(victim, "launched");
		victim.vel.x = fwd.x * kbF;
		victim.vel.z = fwd.z * kbF;
		if (move.pins) victim.action.pinned = true;
		if (move.spike) victim.vel.y = kbU;
		else if (airborne && spent) victim.vel.y = Math.min(victim.vel.y, 0);
		else victim.vel.y = airborne ? Math.max(kbU, 5) * maths.pow(JUGGLE_DECAY, victim.juggles) : kbU;
		if (airborne) victim.juggles++;
	} else {
		setAction(
			victim,
			"hitstun",
			Math.round(
				(move.hitstun +
					(counter ? COUNTER_HITSTUN : 0) +
					(attacker.action.power === undefined ? 0 : Math.round(CHARGE.hitstun * power))) *
					worn,
			),
		);
		victim.vel.x = fwd.x * kbF;
		victim.vel.z = fwd.z * kbF;
	}
	if (launch) {
		victim.grounded = false;
		// Knocked off their feet from standing: always a little lift, so they're seen to go over
		// (a few centimetres would be snapped straight back to the floor, and they'd drop flat at once).
		if (!airborne && !move.spike) victim.vel.y = Math.max(victim.vel.y, MIN_LIFT);
	}

	const charged = attacker.action.power === undefined ? 0 : 2 + Math.round(CHARGE.hitStop * power);
	const shrugged = victim.action.shrugged === true;
	const stop = shrugged ? ARMOUR.stop : move.hitStop + (counter ? COUNTER_HITSTOP : 0) + charged;
	attacker.hitStop = stop;
	victim.hitStop = stop;
	const strength = strengthOf(move.damage * boost.damage);
	victim.lastHit = {
		tick: ctx.tick,
		dirX: fwd.x,
		dirZ: fwd.z,
		strength,
		height: point.y - victim.pos.y,
		blocked: false,
		move: move.id,
		nth: attacker.action.hits,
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
		runUp: attacker.action.runUp,
		force: force < 1 ? force : undefined,
		ender: followsOf(attacker.def.moveset, move.id).length === 0,
	});
	if (shrugged) {
		ctx.events.push({
			type: "armour",
			tick: ctx.tick,
			who: victim.index,
			attacker: attacker.index,
			move: victim.action.move as MoveId,
			point,
		});
	}
}

/**
 * A strike on someone lying down (see MoveDef.downed): they stay down, now
 * punished there (no second floor punishment before they're up), and the
 * ground takes the blow under them.
 */
function keepDown(
	attacker: FighterState,
	victim: FighterState,
	move: MoveDef,
	point: Vec3,
	damage: number,
	fell: number,
	ctx: CombatContext,
): void {
	victim.vel.x = 0;
	victim.vel.z = 0;
	if (victim.hp <= 0) {
		victim.koed = true;
		setAction(victim, "ko");
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: victim.index, winner: attacker.index });
	} else {
		setAction(victim, "knockdown", KNOCKDOWN);
		victim.action.floorPunished = true;
	}
	attacker.hitStop = move.hitStop;
	victim.hitStop = move.hitStop;
	const fwd = forwardOf(attacker);
	const strength = strengthOf(move.damage + fell);
	victim.lastHit = { tick: ctx.tick, dirX: fwd.x, dirZ: fwd.z, strength: strength * 0.3, height: 0.2, blocked: false };
	ctx.events.push({
		type: "slam",
		tick: ctx.tick,
		point: { x: victim.pos.x, y: victim.pos.y, z: victim.pos.z },
		strength,
	});
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: attacker.index,
		victim: victim.index,
		move: move.id,
		damage,
		counter: false,
		launch: false,
		combo: victim.comboHits,
		comboDamage: victim.comboDamage,
		point,
		strength,
		force: attacker.action.force === 1 ? undefined : attacker.action.force,
		ender: true,
	});
}

/**
 * Take damage (health points) as part of the combo the victim is in. The
 * combo cap leaves room for the bonus: hits stop doing damage once the combo
 * has taken its share. Returns the damage actually dealt.
 */
export function hurt(
	v: FighterState,
	hp: number,
	ctx: Pick<CombatContext, "tick" | "damageScale" | "noKoBefore" | "fatal">,
): number {
	const room = Math.max(0, comboCap(v) - v.comboDamage);
	let dealt = Math.round(Math.min(hp * (ctx.damageScale ?? 1), room));
	// (A fight that has a while to run yet: nothing finishes them before it has.)
	if (tooSoon(ctx)) dealt = Math.min(dealt, Math.max(0, v.hp - 1));
	else if (ctx.fatal && hp > 0) dealt = v.hp;
	v.hp = Math.max(0, v.hp - dealt);
	v.comboHits++;
	v.worn++;
	v.comboDamage += dealt;
	v.lastHitTick = ctx.tick;
	return dealt;
}

/** Is it too early in the fight for a knockout (see Rules.noKoBefore)? */
const tooSoon = (ctx: Pick<CombatContext, "tick" | "noKoBefore">) => ctx.tick < (ctx.noKoBefore ?? 0);

/** Most of this fighter's health one combo can take, bonus included. */
const comboCap = (v: FighterState) => DAMAGE.comboCap * v.def.maxHp;

/**
 * The combo is over (the victim has recovered or hit the floor): if it was
 * two or more hits, it pays its bonus now, within the cap. That can KO. (Broken
 * out of, it pays none.)
 */
function endCombo(v: FighterState, ctx: CombatContext): void {
	if (v.comboHits < DAMAGE.comboMinHits || v.koed) return;
	const more = v.action.kind === "burst" ? 0 : v.comboPay - 1;
	let bonus = Math.round(Math.max(0, Math.min(v.comboDamage * more, comboCap(v) - v.comboDamage)));
	if (tooSoon(ctx)) bonus = Math.min(bonus, Math.max(0, v.hp - 1));
	v.hp = Math.max(0, v.hp - bonus);
	const by = (1 - v.index) as 0 | 1;
	ctx.events.push({
		type: "comboEnd",
		tick: ctx.tick,
		attacker: by,
		victim: v.index,
		hits: v.comboHits,
		damage: v.comboDamage,
		bonus,
		bold: v.comboPay >= DAMAGE.comboBonus.risky ? true : undefined,
	});
	if (v.hp <= 0) {
		v.koed = true;
		setAction(v, "ko");
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: by });
	}
}

/** End-of-tick bookkeeping: advance the action clock and end finished combos. */
export function endTick(f: FighterState, ctx: CombatContext): void {
	if (f.hitStop > 0) return;
	// A charging strike waits at the end of its wind-up.
	if (!f.action.charging) f.action.frame++;
	if (!isStunned(f.action.kind)) {
		if (f.comboHits > 0) endCombo(f, ctx);
		f.comboHits = 0;
		f.comboDamage = 0;
		f.comboPay = DAMAGE.comboBonus.usual;
		f.juggles = 0;
		if (f.comboBy.length > 0) f.comboBy = [];
		f.turnTried = false;
		f.walled = false;
		if (f.action.kind === "knockdown" || ctx.tick - f.lastHitTick >= FLOW.breath) f.worn = 0;
	}
	mendGuard(f, ctx.tick);
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
