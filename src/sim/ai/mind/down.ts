/**
 * With them flying, coming down, lying there or getting up; and getting up itself.
 */

import { AI_RANGE, AS_THEY_RISE, SHADES_HOLD } from "../../../content/ai";
import { RECOVER } from "../../../content/flow";
import { LEG_SMASH } from "../../../content/grabs";
import { MOVES, type MoveDef, type MoveId, STARTERS } from "../../../content/moves";
import { GATHER, OWN_POWER } from "../../../content/power";
import * as maths from "../../../maths";
import { KNOCKDOWN } from "../../combat";
import type { FighterState } from "../../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../../input";
import type { Props } from "../../props";
import type { Mind } from "../mind";
import { canClap, leavesItToShades, weighted } from "./choosing";
import { dashAt } from "./doing";
import { grabWith } from "./grabbing";
import { clearTo, dashes, dashTicks, openGround, roomToSwing } from "./moving";
import { getsThere, offFeet, type Seen } from "./seeing";
import { freshString, noteString, pickString, startFrom, startString } from "./strings";

/** Taking someone lying there by the ankle: ticks to set off for their feet and get hold, besides the way there. */
const ANKLE = 8;

/** The slower of the two floor strikes to land (frames): how long one takes, for whether there's time for it. */
const FLOOR_STARTUP = Math.max(...(["Punch", "Kick"] as const).map((b) => MOVES[STARTERS.floor[b] ?? "jab"].startup));

/**
 * They're off their feet some way off, and its power gets to them there: gathered while they're down (see
 * AS_THEY_RISE). When it's let go of goes by how they get up: `nowUp`.
 */
export function lieInWait(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	props?: Readonly<Props>,
): InputFrame | null {
	if (!offFeet(seen.kind)) {
		ai.waitThought = false;
		ai.waitSoon = false;
		return null;
	}
	const what = OWN_POWER[self.def.moveset];
	const best = AS_THEY_RISE[what];
	if (ai.waitThought && !ai.waitSoon) return null;
	if (ai.showcase || seen.action.popped || !self.grounded || !canClap(ai, self)) return null;
	// Where they'll come down, and when.
	const g = other.def.gravity;
	const up = Math.max(0, seen.pos.y - self.pos.y);
	const t = seen.kind === "launched" ? (seen.vel.y + Math.sqrt(maths.pow(seen.vel.y, 2) + 2 * g * up)) / g : 0;
	const to = { x: seen.pos.x + seen.vel.x * t, y: self.pos.y, z: seen.pos.z + seen.vel.z * t };
	const dist = maths.hypot(to.x - self.pos.x, to.z - self.pos.z) || 1;
	const open = what === "lash" ? clearTo(ai, self, to, dist) : openGround(ai, self, to, dist);
	if (dist < best.from || dist > best.to || !open) {
		ai.waitSoon = false;
		return null;
	}
	if (!ai.waitThought) {
		ai.waitThought = true;
		ai.waitSoon = ai.rng.chance(best.often * ai.wary * (leavesItToShades(ai, self) ? SHADES_HOLD.attack : 1));
		if (!ai.waitSoon) return null;
	}
	ai.note = "lie in wait";
	const down = seen.kind === "launched" ? t * 60 + seen.still : -seen.frame;
	if (down - (ai.tick - seen.tick) > best.before) return NEUTRAL;
	ai.waitSoon = false;
	if (ai.level.signature?.options.includes("clap")) ai.sigAt = ai.tick;
	ai.intent = null;
	ai.waitingAt = ai.tick;
	ai.did.add("clap");
	ai.hands.chargeUp(Button.Clap, GATHER.startup + GATHER.max + 4);
	return ai.hands.play(self, other, props) ?? NEUTRAL;
}

/** Gathered, and them on their way up again: time to let go, for it to be there as they are? */
export function nowUp(ai: Mind, self: Readonly<FighterState>, seen: Seen): boolean {
	const a = self.action;
	const what = OWN_POWER[self.def.moveset];
	if (a.kind !== what || a.power !== undefined) {
		// (Not up yet, on the first tick or two; otherwise it's gone, or been knocked out of it.)
		if (ai.tick > ai.waitingAt + 2) ai.waitingAt = -1;
		return false;
	}
	if (a.frame < GATHER.startup) return false;
	// (Still lying there or in the air, there's no telling yet.)
	if (seen.kind === "launched" || seen.kind === "knockdown") return false;
	const now = seen.frame + ai.tick - seen.tick;
	const left =
		seen.kind === "getup"
			? seen.action.duration - now
			: seen.kind === "roll"
				? RECOVER.roll.safe - now
				: seen.kind === "recover"
					? RECOVER.flip.frames - now
					: 0;
	const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
	const gets = getsThere(what, dist, (a.charge ?? 0) / GATHER.max);
	// (Not before it would reach them, unless they're nearly here.)
	if (gets === Number.POSITIVE_INFINITY) return left <= 0 && dist <= ai.wayIn.rush;
	return gets >= left + AS_THEY_RISE[what].after;
}

/**
 * They're down: decide once per knockdown whether to stomp them, take a
 * leg, or wait close by (or, showing off, hop up and drop a knee on
 * them). As they get up, it knows the rhythm of a get-up and times what
 * it does to the moment they're up: a strike landing right then, a
 * guard, a grab, or stepping back.
 */
export function whileDown(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	dist: number,
): InputFrame {
	const lv = ai.level;
	if (seen.kind === "knockdown" && seen.action !== ai.downSeen) {
		ai.downSeen = seen.action;
		const r = ai.rng.next();
		ai.downPlan = seen.floorPunished ? "wait" : r < 0.35 ? "leg" : r < 0.65 + 0.2 * lv.aggression ? "stomp" : "wait";
		// No room to swing them by the leg (a wall or car beside them): stomp instead.
		if (ai.downPlan === "leg" && !roomToSwing(ai, seen)) ai.downPlan = "stomp";
		// Already beside them: an elbow or a heel down into them, quicker than anything else. (It sees them
		// go down late, and a knockdown is soon over: from further off, there isn't the time to get there.)
		// Showing off, while one of those is still to be seen, from a step or two further too.
		const floor = ai.strings.floor;
		const beside = dist < 1.9;
		const unshown = ai.showcase && floor.some((p) => !ai.shown.has(p.inputs));
		// (Down this long, as it sees them now: with the time a strike takes to land, and a step or two to get
		// there, is there time before the shortest knockdown is over?)
		const down = seen.frame + ai.tick - seen.tick;
		const time = KNOCKDOWN - down - FLOOR_STARTUP - (beside ? 0 : 10) > 0;
		if (
			!seen.floorPunished &&
			floor.length > 0 &&
			time &&
			((beside && ai.rng.chance(0.45 + 0.35 * lv.aggression)) || (unshown && dist < 3))
		) {
			ai.downPlan = "floor";
		}
		// (Showing off, while dropping a knee on someone lying there is still to be seen: that. In a fight
		// it's from a hop as they land, or from the air: from the ground, by the time it's over them they're
		// mostly up. See `pursue`.)
		const drop = ai.strings.downed[0];
		// (But a leg smash before anything, once, as soon as there's the time to get to their feet for it. It needs
		// someone who stays down till it's there, so it can't be promised, and isn't on the list a round waits for:
		// left till after the rest, whole matches went without.)
		const feet = maths.hypot(
			seen.pos.x + maths.sin(seen.facing) * (LEG_SMASH.leg + 0.4) - self.pos.x,
			seen.pos.z + maths.cos(seen.facing) * (LEG_SMASH.leg + 0.4) - self.pos.z,
		);
		const ankle = ai.showcase && !seen.floorPunished && !ai.everShown.has("legSmash") && roomToSwing(ai, seen);
		if (ankle && KNOCKDOWN - down > (feet / self.def.runSpeed) * 60 + ANKLE) ai.downPlan = "leg";
		else if (ai.showcase && drop && !ai.shown.has(drop.inputs)) ai.downPlan = "drop";
		else if (ankle && ai.downPlan !== "floor") ai.downPlan = "leg";
		// (And a stomp, while that's still to be seen: on their feet, they're seldom there when it comes down.)
		else if (ai.showcase && ai.downPlan !== "floor" && !ai.everShown.has("stomp")) ai.downPlan = "stomp";
	}
	const live = other.action.kind;
	if (seen.kind === "knockdown" && !seen.floorPunished && live === "knockdown" && !other.action.floorPunished) {
		if (ai.downPlan === "leg") return ai.hands.legSmash(self, other);
		if (ai.downPlan === "floor") {
			// (The hands walk it to beside them, if it isn't quite, and give it up if they're up first.)
			ai.downPlan = "wait";
			const floor = ai.strings.floor;
			startString(ai, ai.showcase ? freshString(ai, floor) : pickString(ai, floor, false));
			return ai.hands.play(self, other) ?? NEUTRAL;
		}
		const drop = ai.strings.downed[0];
		if (ai.downPlan === "drop" && drop && dist < 3.2) {
			// A hop high enough to come down on them hard, and the knee as it's over them.
			ai.downPlan = "wait";
			ai.hands.takeOff({ path: drop, crouch: ai.rng.int(15, 18) });
			noteString(ai, drop);
			return ai.hands.play(self, other) ?? NEUTRAL;
		}
		if (ai.downPlan === "stomp" && dist > 1.2 && dist < 5.5) {
			ai.downPlan = "wait";
			// Coming down just short of the body: the shockwave catches them, nobody stands on them. (From further off,
			// a strong one, to come down as they're up.)
			if (dist > 3) ai.hands.stomp(ai.rng.int(24, 32), ai.rng.int(18, 34), 1.2, true);
			else ai.hands.stomp(ai.rng.int(20, 40), ai.rng.int(0, 20), 1.2);
			return ai.hands.play(self, other) ?? NEUTRAL;
		}
	}
	// (Getting up, quickly or slowly, or rolling up out of a landing: it can tell which, and knows how long each takes.)
	const rising = seen.kind === "getup" || seen.kind === "roll";
	if (rising && seen.action !== ai.wakeFor) {
		ai.wakeFor = seen.action;
		const h = ai.habits;
		const kind = weighted(ai, [
			["meaty", 0.3 + lv.aggression],
			["guard", 0.6 * (1.2 - lv.aggression) * (1 + h.strike)],
			["grab", 0.3 * (1 + 2 * h.guard)],
			["back", 0.2],
		] as const);
		ai.wake = { rise: seen.tick + (seen.action.duration - seen.frame), kind, done: false, dashed: false };
	}
	const dx = seen.pos.x - self.pos.x;
	const dz = seen.pos.z - self.pos.z;
	const w = ai.wake;
	if (w && rising) {
		const left = w.rise - ai.tick;
		// Some way off: in on a dash, to be there as they're up.
		if ((w.kind === "meaty" || w.kind === "grab") && !w.dashed && left <= dashTicks(self, dist) - 2) {
			if (self.action.kind === "free" && dashes(ai, self, seen.pos)) {
				w.dashed = true;
				if (ai.rng.chance(lv.punish)) return dashAt(ai, self, other, seen);
			}
		}
		switch (w.kind) {
			case "meaty":
				// Pressed so the strike comes out just as they're up.
				if (!w.done && left <= MOVES.jab.startup - 1 && dist < AI_RANGE.close + 0.2) {
					w.done = true;
					startFrom(
						ai,
						self,
						ai.strings.ground.filter((p) => p.inputs.startsWith("P") || p.inputs.startsWith("K")),
					);
					return ai.hands.play(self, other) ?? NEUTRAL;
				}
				break;
			case "grab":
				if (!w.done && left <= 3 && dist < AI_RANGE.close) {
					w.done = true;
					grabWith(ai, self, seen);
					return ai.hands.play(self, other) ?? NEUTRAL;
				}
				break;
			case "guard":
				if (left <= 6) {
					ai.intent = { kind: "guard", ticks: 20 };
					ai.nextThink = ai.tick + 20;
					return makeInput(0, 0, Button.Block);
				}
				break;
			case "back":
				if (left <= 10) {
					ai.intent = { kind: "back", ticks: 18 };
					ai.nextThink = ai.tick + 18;
					return makeInput(-dx / dist, -dz / dist, 0);
				}
				break;
		}
	}
	// Wait close by, off their feet (lying on their back, the feet point the way they face),
	// clear of the body that's about to get up.
	const want = w?.kind === "meaty" || w?.kind === "grab" ? 1.25 : 1.75;
	const sx = seen.pos.x + maths.sin(seen.facing) * want - self.pos.x;
	const sz = seen.pos.z + maths.cos(seen.facing) * want - self.pos.z;
	const off = maths.hypot(sx, sz);
	if (off < 0.2) return NEUTRAL;
	// Going round them, not over them.
	const across = dist < want * 0.9 ? 1 : 0;
	return makeInput(sx / off - (across * dx) / dist, sz / off - (across * dz) / dist, 0);
}

/**
 * Seen flying and on the way down near us, low enough to be landing soon:
 * once a fall, now and then, a hop now to be over them as they land, and a
 * knee dropped on them there (a Millstone). (Up after them in time: as they
 * hit the floor and before they're up.)
 */
export function dropAsTheyLand(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	dist: number,
): InputFrame | null {
	const drop = ai.strings.downed[0];
	if (!drop || seen.kind !== "launched" || seen.action === ai.droppedFor || !self.grounded) return null;
	if (seen.vel.y > -2 || seen.pos.y - self.pos.y > 2.5 || dist > 3.5) return null;
	ai.droppedFor = seen.action;
	const keen = ai.showcase && !ai.shown.has(drop.inputs) ? 0.9 : 0.25 * (0.5 + ai.level.aggression);
	if (!ai.rng.chance(keen)) return null;
	ai.intent = null;
	ai.hands.takeOff({ path: drop, crouch: ai.rng.int(13, 16) });
	noteString(ai, drop);
	return ai.hands.play(self, other) ?? NEUTRAL;
}

/** Getting up: decide once what to do the moment we're up. */
export function wakeUp(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): InputFrame {
	const a = self.action;
	if (ai.risingFor !== a) {
		ai.risingFor = a;
		ai.hands.cancel();
		ai.defence = null;
		const lv = ai.level;
		const near = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < 2.2;
		const kind = near
			? weighted(ai, [
					["guard", 0.8 * (1.3 - lv.aggression) * (1 + ai.habits.strike)],
					["jab", 0.25 + 0.4 * lv.aggression],
					["dodge", 0.3],
					["stand", 0.25 * (1 - lv.aggression)],
				] as const)
			: ("stand" as const);
		ai.rising = { kind, until: 0 };
	}
	const r = ai.rising;
	if (!r) return NEUTRAL;
	// The last few frames of the get-up: buffer the press so it comes out right away.
	if (a.frame < a.duration - 5) return NEUTRAL;
	r.until = ai.tick + (r.kind === "guard" ? 22 : 6);
	return risingStep(ai, self, other, seen);
}

export function risingStep(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
): InputFrame {
	const r = ai.rising;
	if (!r) return NEUTRAL;
	const dx = seen.pos.x - self.pos.x;
	const dz = seen.pos.z - self.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	switch (r.kind) {
		case "guard":
			return makeInput(0, 0, Button.Block);
		case "jab":
			r.until = 0;
			return makeInput(0, 0, Button.Punch);
		case "dodge":
			r.until = 0;
			return makeInput(-dx / d, -dz / d, Button.Dodge);
		case "stand":
			void other;
			return NEUTRAL;
	}
}

/**
 * Its own blow has knocked them flying, or off their feet, and it isn't
 * going up after them: now and then it means to be over them as they
 * land, to drop a knee on them there (a Millstone). It knows its own
 * blow, so it knows when they'll come down: a hop's crouch ahead of that,
 * it goes.
 */
export function pursue(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
	const a = self.action;
	const drop = ai.strings.downed[0];
	if (!drop) {
		// (No knee to drop on them: still, a floor strike after its own blow.)
		if (a.kind === "attack" && a.landed && a !== ai.pursuedFor) {
			ai.pursuedFor = a;
			floorAfter(ai, MOVES[a.move as MoveId]);
		}
		return null;
	}
	if (a.kind === "attack" && a.landed && a !== ai.pursuedFor) {
		ai.pursuedFor = a;
		const move = MOVES[a.move as MoveId];
		const down = other.action.kind === "launched" || other.action.kind === "knockdown";
		// Put down where they stood, a step away: an elbow or a heel down into them as soon as it's free.
		if (floorAfter(ai, move)) return null;
		if ((move.launch || move.knockdown) && !move.jumpCancel && !move.air && down) {
			const keen = ai.showcase && !ai.shown.has(drop.inputs) ? 0.9 : 0.3 * (0.5 + ai.level.aggression);
			if (ai.rng.chance(keen)) {
				// (The fall from here, as its blow left them.)
				const g = other.def.gravity;
				const vy = other.action.kind === "launched" ? other.vel.y : 0;
				const t = (vy + Math.sqrt(vy * vy + 2 * g * Math.max(0, other.pos.y - self.pos.y))) / g;
				ai.pursuit = { land: ai.tick + move.hitStop + Math.round(t * 60) };
			}
		}
	}
	const p = ai.pursuit;
	if (!p) return null;
	if (ai.tick > p.land + 12) {
		ai.pursuit = null;
		return null;
	}
	if (self.action.kind !== "free" || !self.grounded || ai.hands.busy || ai.tick < p.land - 20) return null;
	ai.pursuit = null;
	ai.intent = null;
	ai.hands.takeOff({ path: drop, crouch: 14 });
	noteString(ai, drop);
	return ai.hands.play(self, other) ?? NEUTRAL;
}

/**
 * Its own blow has just put them down where they stood (not flying: a
 * sweep, an axe kick), so they're lying a step away (it knows what its
 * blow does): now and then (showing off, while one is still to be seen,
 * always) a floor strike, pressed as soon as it's free, from beside them.
 * True if that's what it's doing.
 */
function floorAfter(ai: Mind, move: MoveDef): boolean {
	const floor = ai.strings.floor;
	if (!move.knockdown || move.launch || move.air || move.downed || floor.length === 0) return false;
	// (More of the string to come: strikes for someone standing, on someone lying down, are no use. Showing
	// off, though, a string is played to its end.)
	if (ai.hands.busy && ai.showcase) return false;
	const unshown = ai.showcase && floor.some((p) => !ai.shown.has(p.inputs));
	const lv = ai.level;
	const keen = ai.showcase ? (unshown ? 1 : 0.35) : 0.25 + 0.5 * lv.comboFinish * lv.aggression;
	if (!ai.rng.chance(keen)) return false;
	ai.intent = null;
	ai.hands.cancel();
	startString(ai, ai.showcase ? freshString(ai, floor) : pickString(ai, floor, false));
	return true;
}

/**
 * On top of them after its own pounce, or its Wall Drive's tackle (it
 * knows where it is): elbows down on them, as often as it finishes what
 * it starts (showing off, while that's still to be seen, always).
 */
export function mountUp(ai: Mind, self: Readonly<FighterState>): void {
	const a = self.action;
	if (a.kind !== "pounceMount" || a === ai.mountedFor) return;
	ai.mountedFor = a;
	const rain = ai.strings.mount[0];
	if (!rain || ai.hands.busy) return;
	const keen = ai.showcase ? (ai.shown.has(rain.inputs) ? 0.6 : 1) : 0.4 + 0.6 * ai.level.comboFinish;
	if (ai.rng.chance(keen)) startString(ai, rain);
}
