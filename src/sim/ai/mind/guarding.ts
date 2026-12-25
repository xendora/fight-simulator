/**
 * Being hit, or with its guard up: how it gets out of it, and hits back.
 */

import { AI_RANGE, COVER, GUARD_WEAR, METER, THROUGH } from "../../../content/ai";
import { PARRY } from "../../../content/flow";
import { type ComboPath, followsOf, LIGHT_STOP, MOVES, type MoveId, startersOf } from "../../../content/moves";
import { isOwnPower } from "../../../content/power";
import { releaseFrame } from "../../../content/props";
import * as maths from "../../../maths";
import { canBurst } from "../../burst";
import { PARRY_TAP, PARRY_WINDOW } from "../../combat";
import type { FighterState } from "../../fighter";
import { guardGone, shielded } from "../../guard";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../../input";
import type { Props } from "../../props";
import type { Defence, Mind } from "../mind";
import { airString } from "./air";
import { dashAt } from "./doing";
import { blockFor, dodgeAt, dodgeWay, press } from "./meeting";
import { dashes } from "./moving";
import { GUESS, nextLands, type Seen, unseen } from "./seeing";
import { startFrom } from "./strings";

/** A string to strike back with starts with a blow at least this quick (frames to land). */
export const QUICK = 9;
/** Or this many, for a heavy blow of someone who comes on through a light one with it (see ARMOUR): no jab gets in first. */
const QUICK_THROUGH = 12;

/**
 * Knocked down: get straight up (by pressing something) and not lie there
 * to be stomped on, as often as this level defends itself, and as soon as
 * its reactions allow.
 */
export function quickRise(ai: Mind, self: Readonly<FighterState>): InputFrame {
	const a = self.action;
	if (a !== ai.downFor) {
		ai.downFor = a;
		// (It has felt itself go down: it's on its way up as soon as it can react, or as soon as can be.)
		const lv = ai.level;
		ai.riseAt = ai.rng.chance(Math.max(lv.defend, lv.recover)) ? ai.rng.int(lv.reaction[0], lv.reaction[1] + 8) : -1;
	}
	ai.note = "down";
	return ai.riseAt >= 0 && a.frame >= ai.riseAt ? makeInput(0, 0, Button.Dodge) : NEUTRAL;
}

/**
 * Knocked flying, in the middle of being hit, or its own strike turned
 * aside: what there is to do about each. It feels the blow that did it at
 * once, as anyone does; what comes next it can only guess at. Null when
 * it's none of those.
 */
export function getBack(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
	const a = self.action;
	const lv = ai.level;
	if (a.kind !== "launched" && a.kind !== "hitstun" && a.kind !== "deflected") return null;
	// (Whatever it was about to do is off.)
	ai.reset();
	if (a.kind !== "deflected") {
		const out = wayOut(ai, self);
		if (out) return out;
	}
	if (a.kind === "launched") {
		// Turn it over (or roll out of the landing): once a flight, a little after it starts, at them or away.
		if (a !== ai.flight) {
			ai.flight = a;
			// (It felt the blow land: from then, as long as it takes to react. Showing off, every time while a
			// flip or a roll is still to be seen.)
			const keen = unseen(ai, "flip", "roll") ? 1 : lv.recover;
			ai.flipAt = ai.rng.chance(keen) ? ai.tick + ai.rng.int(lv.reaction[0], lv.reaction[1] + 4) : -1;
			// (With them right underneath, away: turning over only to come down on their fists is no way out.)
			const under = maths.hypot(other.pos.x - self.pos.x, other.pos.z - self.pos.z) < AI_RANGE.rush;
			ai.flipWay = ai.rng.chance(lv.aggression * (under ? 0.25 : 1)) ? 1 : -1;
		}
		ai.note = "flying";
		if (ai.flipAt < 0 || ai.tick < ai.flipAt) return NEUTRAL;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		return makeInput((dx / d) * ai.flipWay, (dz / d) * ai.flipWay, a.riseAsked ? 0 : Button.Dodge);
	}
	if (a.kind === "hitstun") {
		if (a !== ai.struck) {
			ai.struck = a;
			// The first blow of a combo: whether to try for it, and how far in. Then the blow it goes for.
			const keen = unseen(ai, "parry") ? 0.8 : lv.turn;
			if (self.comboHits <= 1) ai.turnAfter = ai.rng.chance(keen) ? ai.rng.int(1, 2) : 0;
			ai.turnAt = -1;
			const lands =
				self.turnTried || self.comboHits !== ai.turnAfter || ai.turnAfter === 0 ? null : nextLands(ai, self, other);
			if (lands !== null) ai.turnAt = ai.tick + Math.max(1, lands - ai.rng.int(1, PARRY.reeling - 1));
		}
		ai.note = "hit";
		return ai.tick === ai.turnAt ? makeInput(0, 0, Button.Block) : NEUTRAL;
	}
	// Turned aside: a guard up as soon as that can be done, to meet what comes back, as often as it parries at all.
	if (a !== ai.asideFor) {
		ai.asideFor = a;
		const from = Math.round(a.duration * PARRY.guardFrom);
		ai.guardAt = ai.rng.chance(lv.parry) ? from + ai.rng.int(0, 4) : -1;
	}
	ai.note = "aside";
	return ai.guardAt >= 0 && a.frame >= ai.guardAt ? makeInput(0, 0, Button.Block) : NEUTRAL;
}

/**
 * In the middle of being hit, and there's the meter to pay for a way out (see BURST). Whether it wants one is
 * decided once a combo, as the first blow of it lands, and after how many; and then it takes it as long as it
 * takes to react to anything to press for it. It feels each blow as it lands, so there's nothing to see.
 */
function wayOut(ai: Mind, self: Readonly<FighterState>): InputFrame | null {
	const a = self.action;
	const lv = ai.level;
	if (a !== ai.felt) {
		ai.felt = a;
		if (self.comboHits <= 1) {
			const low = self.hp < self.def.maxHp * METER.low;
			// (Showing off, it's to be seen once; and never at the cost of the super hurl that's still to be.)
			const keen = ai.showcase
				? unseen(ai, "burst")
					? 1
					: 0
				: (ai.saving && !low ? 0 : lv.burst) * (low ? METER.desperate : 1);
			ai.outAfter = ai.rng.chance(keen) ? ai.rng.int(METER.after[0], METER.after[1]) : 0;
			ai.outAt = -1;
		}
		if (ai.outAfter > 0 && ai.outAt < 0 && self.comboHits >= ai.outAfter)
			ai.outAt = ai.tick + ai.rng.int(lv.reaction[0], lv.reaction[1]);
	}
	if (ai.outAt < 0 || ai.tick < ai.outAt || ai.outAfter === 0) return null;
	ai.outAfter = 0;
	if (!canBurst(self, { tick: ai.now, freeSuper: ai.freeSuper })) return null;
	ai.note = "breaking out";
	return makeInput(0, 0, Button.Block | Button.Grab);
}

/**
 * Just out of being knocked about: covered up, if they're on top of it
 * (see `coverUp`); or straight back at them, with something quick if
 * they're still in reach, or on a dash if they aren't, as often as it's
 * aggressive. Null if neither.
 */
export function strikeBack(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	dist: number,
	props?: Readonly<Props>,
): InputFrame | null {
	if (ai.tick - ai.freedAt > 3 || !self.grounded || ai.hands.busy) return null;
	ai.freedAt = -100;
	const through = comeThrough(ai, self, other, seen, THROUGH.freed);
	if (through) return through;
	const covered = coverUp(ai, self, dist);
	if (covered) return covered;
	const far = dist > ai.wayIn.rush;
	if ((far && !dashes(ai, self, seen.pos)) || !ai.rng.chance(ai.level.aggression)) return null;
	ai.intent = null;
	ai.note = "back at them";
	if (far) return dashAt(ai, self, other, seen, props);
	const near = dist < AI_RANGE.close * 1.2;
	startFrom(
		ai,
		self,
		ai.strings.ground.filter((p) => (near ? quick(ai, p) : p.inputs.startsWith("→"))),
	);
	return ai.hands.play(self, other, props) ?? NEUTRAL;
}

/**
 * Just out of being hit, and they're still on top of it: cover up before doing anything else (see COVER).
 * It can't have seen the next blow start, so what's coming, and when, is a guess. Null if it doesn't.
 * (Showing off, it never does: this is what keeps one button from beating it, and in a show it only gets
 * in the way of what there is to see.)
 */
function coverUp(ai: Mind, self: Readonly<FighterState>, dist: number): InputFrame | null {
	const lv = ai.level;
	if (ai.showcase || dist > COVER.within || !ai.rng.chance(lv.defend * (lv.style?.guard ?? 1))) return null;
	ai.intent = null;
	ai.note = "cover";
	// (What it reckons is coming is what they'd begin with from there, whoever they are, and it goes by how long that
	// takes to land.)
	const { Punch: p, Kick: k } = startersOf(ai.theirs).ground;
	const next = MOVES[ai.rng.pick([p.neutral, p.toward, k.neutral])];
	if (ai.rng.chance(turning(ai, self, lv.parry))) {
		const at = ai.tick + Math.max(0, next.startup - ai.rng.int(1, PARRY_WINDOW - 3));
		ai.defence = press("parry", at, at + PARRY_TAP + 4, 0, 0);
		return NEUTRAL;
	}
	blockFor(ai, next, next.startup);
	return makeInput(0, 0, Button.Block);
}

/**
 * With them on top of it and a light blow likely on its way: a heavy one of its own there and then, straight through
 * that, for whoever can (see THROUGH). Null if it doesn't.
 */
export function comeThrough(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	often: number,
): InputFrame | null {
	const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
	const can = ai.armoured && !ai.showcase && dist < COVER.within && self.grounded;
	if (!can || (self.action.kind !== "free" && self.action.kind !== "guard")) return null;
	if (!ai.rng.chance(often * (0.4 + ai.level.aggression))) return null;
	ai.defence = null;
	ai.intent = null;
	ai.note = "through it";
	startFrom(
		ai,
		self,
		ai.strings.ground.filter(
			(p) =>
				MOVES[p.moves[0] as MoveId].hitStop > LIGHT_STOP && (dist < AI_RANGE.close * 1.2 || p.inputs.startsWith("→")),
		),
	);
	return ai.hands.play(self, other);
}

/** Is there little enough left of its guard to be going on with something else? (see GUARD_WEAR) */
export function tired(self: Readonly<FighterState>): boolean {
	return guardGone(self) >= GUARD_WEAR.from;
}

/** The chance it tries to turn a blow aside: this, and more with its guard nearly gone. */
export function turning(ai: Mind, self: Readonly<FighterState>, chance: number): number {
	return tired(self) ? chance + (1 - chance) * GUARD_WEAR.parry * ai.level.defend : chance;
}

/**
 * Behind its guard with a blow just blocked: it holds it, and now and then
 * lets go and presses again to parry the next of the string, on a guess at
 * when that comes (see `nextLands`).
 */
export function behindGuard(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
	const a = self.action;
	if (a !== ai.struck) {
		ai.struck = a;
		// (There's no turning one aside with a cover: it stays up.)
		const turns = !shielded(self) && ai.rng.chance(turning(ai, self, ai.level.parry));
		const lands = turns ? nextLands(ai, self, other) : null;
		ai.turnAt = lands === null ? -1 : ai.tick + Math.max(2, lands - ai.rng.int(1, PARRY_WINDOW - 2));
	}
	return makeInput(0, 0, ai.tick === ai.turnAt - 1 ? 0 : Button.Block);
}

/**
 * A blow of theirs on its guard. It knows which it was, having felt it, and so what there is to come: if the
 * string can go on from there, the guard stays up for that, as often as it defends itself; and if that was
 * the end of one, it knows how long they're left getting over it, and means to use it, as often as it
 * punishes anything. With little left of its guard, it's rather out from behind it than there for the next.
 */
export function feelOnGuard(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): void {
	const a = self.action;
	// (Showing off, it lets a string run on: as for `coverUp`.)
	if (a === ai.blockedFor || ai.showcase) return;
	ai.blockedFor = a;
	ai.guardTill = -1;
	ai.answerIn = 0;
	const by = other.action.kind === "attack" && other.action.move ? MOVES[other.action.move] : null;
	if (!by) return;
	const lv = ai.level;
	const more = followsOf(other.def.moveset, by.id).map((c) => MOVES[c.to]);
	const next = more.map((m) => m.startup);
	ai.through =
		ai.armoured && more.some((m) => m.hitStop <= LIGHT_STOP) && ai.rng.chance(THROUGH.guarding * (0.4 + lv.aggression));
	if (next.length > 0) {
		if (tired(self) && !shielded(self) && ai.rng.chance(lv.defend * GUARD_WEAR.away)) {
			ai.hands.cancel();
			ai.defence = null;
			ai.leaving = dodgeWay(ai, self, seen, false);
		}
		// (As late as they're likely to press it.)
		else if (ai.rng.chance(lv.defend)) ai.guardTill = ai.tick + self.hitStop + 1 + Math.max(...next) + 2 * GUESS;
	} else if (ai.rng.chance(tired(self) ? lv.punish + (1 - lv.punish) * GUARD_WEAR.punish : lv.punish)) {
		ai.answerIn = Math.max(0, by.active + by.recovery - a.duration);
	}
}

/** Off, then: Dodge pressed and pressed again, so it comes out as soon as the blow on its guard lets go. */
export function leaveGuard(ai: Mind, self: Readonly<FighterState>): InputFrame | null {
	const [way, k] = [ai.leaving, self.action.kind];
	if (!way || (k !== "blockstun" && k !== "guard" && k !== "free")) {
		ai.leaving = null;
		return null;
	}
	ai.note = "out from behind it";
	return makeInput(way.x, way.z, ai.tick % 4 < 2 ? Button.Dodge : 0);
}

/** Out of that: the quickest thing that will catch them still getting over it, if anything will. Null if not. */
export function answerBlocked(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
): InputFrame | null {
	const open = ai.answerIn - 2;
	ai.answerIn = 0;
	const k = self.action.kind;
	if ((k !== "free" && k !== "guard") || !self.grounded) return null;
	if (shielded(self)) {
		// (From behind a cover, it's that they get.)
		if (open < releaseFrame("cover")) return null;
		ai.defence = null;
		return makeInput(0, 0, Button.Kick);
	}
	const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
	const near = dist < AI_RANGE.close * 1.2;
	const pool = ai.strings.ground.filter(
		(p) =>
			p.moves.length >= 2 &&
			MOVES[p.moves[0] as MoveId].startup <= open &&
			(near ? !p.inputs.startsWith("←") : dist < ai.wayIn.rush && p.inputs.startsWith("→")),
	);
	if (pool.length === 0) return null;
	ai.defence = null;
	ai.intent = null;
	ai.note = "answer";
	startFrom(ai, self, pool);
	return ai.hands.play(self, other);
}

/**
 * Its strike has met one of theirs, and whoever is quicker to carry on has it: so on with the quickest thing
 * that can follow the one it threw, whatever it was going to do, and more of the string after that (as far as
 * it gets with any: see `keepOf`). Nothing quick to follow it, and it's out of there: a dodge comes out of a
 * strike that has met something at once, where a guard would be too late.
 */
export function afterClash(ai: Mind, self: Readonly<FighterState>, seen: Seen): void {
	const a = self.action;
	if (a === ai.clashedFor) return;
	ai.clashedFor = a;
	// (Showing off, a string is played as it was meant to be, or it isn't seen.)
	if (ai.showcase && ai.hands.busy) return;
	const lv = ai.level;
	const follows = (id: MoveId) => [...followsOf(self.def.moveset, id)];
	const quickest = follows(a.move as MoveId).sort((p, q) => MOVES[p.to].startup - MOVES[q.to].startup)[0];
	if (quickest && MOVES[quickest.to].startup <= QUICK && ai.rng.chance(lv.comboFinish)) {
		const steps: { button: number; move: MoveId }[] = [];
		for (let c: typeof quickest | undefined = quickest; c; ) {
			steps.push({ button: c.button === "Punch" ? Button.Punch : Button.Kick, move: c.to });
			const more = follows(c.to);
			c = more.length > 0 && ai.rng.chance(lv.comboFinish) ? ai.rng.pick(more) : undefined;
		}
		ai.hands.carryOn(steps, lv.hitConfirm);
	} else if (ai.rng.chance(lv.defend)) dodgeAt(ai, self, seen, ai.tick, true);
}

/** A string that starts with something quick, from where it stands. */
export function quick(ai: Mind, p: ComboPath): boolean {
	const first = MOVES[p.moves[0] as MoveId];
	const through = ai.armoured && first.hitStop > LIGHT_STOP;
	return !p.inputs.startsWith("←") && first.startup <= (through ? QUICK_THROUGH : QUICK);
}

export function defend(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): InputFrame {
	const d = ai.defence as Defence;
	const k = self.action.kind;
	// Hit anyway, grabbed, knocked down: the reaction is moot.
	if (k === "hitstun" || k === "launched" || k === "knockdown" || k === "held" || k === "stunned") {
		ai.defence = null;
		return NEUTRAL;
	}
	if (ai.tick < d.pressAt) return NEUTRAL;
	switch (d.kind) {
		case "parry":
		case "block": {
			if (k === "guard" && self.action.connected && d.kind === "parry") {
				// Parried: straight on to punishing (if it's them it parried, and not a shade).
				ai.defence = null;
				return d.shade ? NEUTRAL : punishParry(ai, self, other);
			}
			// (A power being gathered is still coming for as long as it's held.)
			const stillComing = (seen.kind === "attack" || isOwnPower(seen.kind)) && !seen.connected;
			if (ai.tick >= d.until && ai.tick >= ai.guardTill && (!stillComing || d.kind === "parry")) {
				ai.defence = null;
				return NEUTRAL;
			}
			return makeInput(0, 0, Button.Block);
		}
		case "dodge":
			ai.defence = null;
			return makeInput(d.dirX, d.dirZ, Button.Dodge);
		case "duck":
			// Down, and (as often as it takes its chances) up out of it at them.
			ai.defence = null;
			if (ai.rng.chance(ai.level.punish))
				startFrom(
					ai,
					self,
					ai.strings.ground.filter((p) => quick(ai, p)),
				);
			return makeInput(0, 0, Button.Dodge);
		case "hop":
			// Up over it, and down at them with something if that brings them into reach.
			ai.defence = null;
			airString(ai, ai.strings.air, d.crouch ?? 1);
			return ai.hands.play(self, other) ?? NEUTRAL;
		case "jab":
			ai.defence = null;
			return makeInput(0, 0, Button.Punch);
		case "back":
			if (ai.tick >= d.until) ai.defence = null;
			return makeInput(d.dirX, d.dirZ, 0);
	}
}

/** The opponent's strike turned aside, and they're open for a moment: into them with something quick enough to catch it. */
export function punishParry(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
	// (Once a parry: it's some ticks of the freeze before anything it presses comes out.)
	if (self.action === ai.parriedFor) return NEUTRAL;
	ai.parriedFor = self.action;
	if (!ai.rng.chance(ai.level.punish)) return NEUTRAL;
	const pool = ai.strings.ground.filter((p) => p.moves.length >= 2 && quick(ai, p));
	startFrom(ai, self, pool);
	return ai.hands.play(self, other) ?? NEUTRAL;
}
