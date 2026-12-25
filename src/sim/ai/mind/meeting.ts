/**
 * What it sees coming, and what it does about it.
 */

import { DASH_IN, GUARD_WEAR, HOP, MEET_LASH, OVER_SLUNG, SHADES_MET, WITH_COVER } from "../../../content/ai";
import { DASH, DUCK, FLOW } from "../../../content/flow";
import { MOVES, type MoveDef, STARTERS } from "../../../content/moves";
import { CLAP, FAULT, GATHER, isOwnPower, LASH, type OwnPower, POUNCE } from "../../../content/power";
import { onTheArm, type PropKind, SHIELD } from "../../../content/props";
import { swingOf, swingReach } from "../../../content/swings";
import * as maths from "../../../maths";
import { dashSpeed, PARRY_TAP, PARRY_WINDOW } from "../../combat";
import type { FighterState } from "../../fighter";
import type { Props } from "../../props";
import { type Incoming, incoming } from "../incoming";
import type { Defence, Mind } from "../mind";
import { tired, turning } from "./guarding";
import { getsThere, goesOver, inRecovery, knocksAway, RUSHED, reachOf, type Seen, seesThrown, unseen } from "./seeing";

/** Someone coming at it faster than this (m/s) is sprinting at it... */
const RUN_SEEN = 9;
/** ...and as they come within this many metres (as it sees them, late), it gets out of the way. */
const RUN_REACT = 5;

/** Something thrown at it that it won't catch or duck: how often it steps aside from it, and doesn't only guard. */
const ASIDE = 0.65;

/** Look at what the opponent is doing (as seen, late) and decide whether to react. */
export function spotThreat(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	props?: Readonly<Props>,
): void {
	if (ai.defence) return;
	const k = self.action.kind;
	const covered = onTheArm(self.holdingKind) && (k === "carry" || k === "guard");
	const canAct = k === "free" || k === "guard" || k === "dash" || (k === "attack" && inRecovery(ai, self));
	if ((!canAct && !covered) || !self.grounded) return;
	const dx = seen.pos.x - self.pos.x;
	const dz = seen.pos.z - self.pos.z;
	const dist = maths.hypot(dx, dz) || 1;
	const lv = ai.level;
	const late = ai.tick - seen.tick;

	const thrown = props ? incoming(self, props) : null;
	if (covered) {
		behindCover(ai, self, seen, dist, late, thrown);
		return;
	}
	if (thrown) {
		meetThrown(ai, self, seen, thrown);
		return;
	}
	if (meetShade(ai, self)) return;
	// Coming at us through the air (a jump, or an air strike on its way): up to meet them, and grab them out of it.
	if (antiAirGrab(ai, self, seen, dist)) return;
	if (seen.action === ai.reactedTo) return;

	// Sprinting straight at us: whatever they strike with off the run comes too fast to see coming, but the
	// run itself can be seen. Step aside as they arrive (or, less often, guard).
	const closing = (seen.vel.x * -dx + seen.vel.z * -dz) / dist;
	if (seen.kind === "free" && seen.grounded && closing > RUN_SEEN && dist < RUN_REACT) {
		ai.reactedTo = seen.action;
		if (!ai.rng.chance(lv.defend)) return;
		if (ai.rng.chance(0.65)) dodgeAt(ai, self, seen, ai.tick, true);
		else blockFor(ai, MOVES[STARTERS.run.Punch], 0);
		return;
	}

	// Dashing in at us: what comes out of it comes too fast to see, but the dash itself can be seen. (Dashing in
	// at them ourselves, we meet in the middle.)
	if (seen.kind === "dash") {
		ai.reactedTo = seen.action;
		if (k === "dash" || dist > DASH.most || !ai.rng.chance(lv.defend)) return;
		meetDash(ai, self, other, seen, dist, late);
		return;
	}

	// (Thrown before it turned one aside: that was it. There's nothing to react to.)
	const over = seen.tick - seen.frame <= ai.parriedAt;
	if (seen.kind === "attack" && !seen.connected && seen.move && !over) {
		ai.reactedTo = seen.action;
		const move = MOVES[seen.move];
		if (dist > reachOf(move) + 0.4 && !seen.dashed) return;
		if (seen.charging) {
			// A charging strike: get out of its way, jab it before it's let go, or (worse) block it. (A jab doesn't
			// stop someone who comes on through one: see ARMOUR.)
			if (!ai.rng.chance(lv.defend)) return;
			const stops = other.def.armour !== true;
			if (stops && dist < 1.5 && ai.rng.chance(0.5)) ai.defence = press("jab", ai.tick, ai.tick + 2, 0, 0);
			else ai.defence = press("back", ai.tick, ai.tick + 26, -dx / dist, -dz / dist);
			ai.hands.cancel();
			return;
		}
		const untilActive = move.startup - seen.frame - late;
		if (untilActive < 1) {
			// Too late to see it coming: guard what's left of the string, sometimes.
			if (ai.rng.chance(lv.defend * 0.5)) blockFor(ai, move, untilActive);
			return;
		}
		if (!ai.rng.chance(Math.min(0.97, lv.defend + 0.2 * ai.habits.heavy))) return;
		ai.hands.cancel();
		const parry = Math.min(0.95, (unseen(ai, "parry") ? 0.8 : lv.parry) + 0.3 * ai.habits.heavy);
		if (ai.rng.chance(turning(ai, self, parry))) {
			// Press block just before it lands, inside the parry window.
			const lead = ai.rng.int(1, PARRY_WINDOW - 3);
			const at = ai.tick + Math.max(0, untilActive - lead);
			ai.defence = press("parry", at, at + PARRY_TAP + 4, 0, 0);
		} else if (goesOver(move) && untilActive >= DUCK.low[0] && ai.rng.chance(lv.duck)) {
			// Coming in high: under it, to be low as it arrives, and up out of it with something.
			const lead = ai.rng.int(DUCK.low[0] + 1, DUCK.low[1] - move.active - 2);
			ai.defence = press("duck", ai.tick + Math.max(0, untilActive - lead), ai.tick + 60, 0, 0);
		} else if ((tired(self) || knocksAway(move)) && ai.rng.chance(tired(self) ? GUARD_WEAR.away : 0.5)) {
			dodgeAt(ai, self, seen, ai.tick + Math.max(0, untilActive - 4), false);
		} else {
			blockFor(ai, move, untilActive);
		}
		return;
	}
	if (seen.kind === "swing" && seen.swung) {
		meetSwing(ai, self, seen, seen.swung, dist, late);
		return;
	}
	if (seen.kind === "pounce" && dist < POUNCE.maxRange + 1) {
		ai.reactedTo = seen.action;
		if (!ai.rng.chance(lv.defend)) return;
		ai.hands.cancel();
		// The leap comes at the end of the crouch: a strike or a dodge stops it.
		const leapIn = POUNCE.crouch - seen.frame - late;
		if (dist < 2.2) ai.defence = press("jab", ai.tick, ai.tick + 2, 0, 0);
		else dodgeAt(ai, self, seen, ai.tick + Math.max(0, leapIn + 4), true);
		return;
	}
	if (isOwnPower(seen.kind)) {
		meetPower(ai, self, seen, seen.kind, dist, late);
		return;
	}
	if (seen.kind === "stomp" && maths.hypot(dx, dz) < 3.2) {
		ai.reactedTo = seen.action;
		if (!ai.rng.chance(lv.defend)) return;
		ai.hands.cancel();
		ai.defence = press("back", ai.tick, ai.tick + 30, -dx / dist, -dz / dist);
		return;
	}
	if (seen.kind === "grab" && dist < 1.8 && lv.hitConfirm) {
		// A grab reaching in: a strike beats it, if in time.
		ai.reactedTo = seen.action;
		if (seen.frame + late < 4 && ai.rng.chance(lv.defend * 0.6)) {
			ai.hands.cancel();
			ai.defence = press("jab", ai.tick, ai.tick + 2, 0, 0);
		}
	}
}

/**
 * Someone seen at their hero's own power. Gathering for it, from close to: hit them out of it. Arms wide for a
 * thunderclap, brace for it (there's no telling when it comes). Fists up for a fault line, watch for them coming
 * down: from then on it can be seen coming, and when it gets here goes by how far off they are and how fast it runs.
 * Over it, if there's the time to get off the ground, or out of its way on a dodge, or behind a guard (see HOP). (And a
 * scarf: `meetLash`.)
 */
function meetPower(
	ai: Mind,
	self: Readonly<FighterState>,
	seen: Seen,
	what: OwnPower,
	dist: number,
	late: number,
): void {
	const lv = ai.level;
	// (Its clock stops for as long as it's held, so once it's past there it's been let go.)
	const loose = seen.frame > GATHER.startup;
	const near = dist < 2.4 && !loose;
	if (what === "clap") {
		if (seen.connected || dist >= CLAP.reach[1]) return;
		ai.reactedTo = seen.action;
		if (!ai.rng.chance(lv.defend)) return;
		ai.hands.cancel();
		// (Up in the air with it, they're out of a jab's reach.)
		if (near && seen.grounded && ai.rng.chance(0.6)) {
			ai.defence = press("jab", ai.tick, ai.tick + 2, 0, 0);
		} else ai.defence = press("block", ai.tick, ai.tick + PARRY_TAP + 12, 0, 0);
		return;
	}
	if (what === "lash") {
		meetLash(ai, self, seen, dist, near, loose, late);
		return;
	}
	if (!loose) {
		if (seen.action === ai.gatherSeen) return;
		ai.gatherSeen = seen.action;
		if (near) {
			if (!ai.rng.chance(lv.defend * 0.6)) return;
			ai.hands.cancel();
			ai.defence = press("jab", ai.tick, ai.tick + 2, 0, 0);
			return;
		}
		const soon = Math.round(FAULT.startup + getsThere("fault", dist, 0) - seen.frame - late);
		if (soon < HOP.lead[0] || soon > 60 || !ai.rng.chance(lv.defend * HOP.guess)) return;
		ai.hands.cancel();
		ai.defence = press("hop", ai.tick + soon - ai.rng.int(...HOP.lead), ai.tick + 60, 0, 0);
		return;
	}
	ai.reactedTo = seen.action;
	const power = seen.action.power ?? 0;
	const gets = getsThere("fault", dist, power);
	// (Out of its reach, or well to one side of the way it's going.)
	const off = (seen.pos.x - self.pos.x) * maths.cos(seen.facing) - (seen.pos.z - self.pos.z) * maths.sin(seen.facing);
	if (gets === Number.POSITIVE_INFINITY || Math.abs(off) > FAULT.half + self.def.radius + 0.4) return;
	const until = Math.round(FAULT.startup + gets - seen.frame - late);
	if (until < 0 || !ai.rng.chance(lv.defend)) return;
	ai.hands.cancel();
	if (until >= HOP.lead[0] && ai.rng.chance(HOP.over)) {
		ai.defence = press("hop", ai.tick + until - ai.rng.int(...HOP.lead), ai.tick + 60, 0, 0);
	} else if (power >= FAULT.guardBreak || ai.rng.chance(HOP.aside)) {
		dodgeAt(ai, self, seen, ai.tick + Math.max(0, until - ai.rng.int(3, 7)), true);
	} else {
		ai.defence = press("block", ai.tick, ai.tick + Math.max(PARRY_TAP + 2, until + 10), 0, 0);
	}
}

/**
 * A scarf on its way, or about to be (see MEET_LASH). It's quick: tapped, it's here before much more has been seen than
 * her hand going back, so it's answered for the moment it would come then; a longer one, as it's let go of, by
 * whoever sees that in time.
 */
function meetLash(
	ai: Mind,
	self: Readonly<FighterState>,
	seen: Seen,
	dist: number,
	near: boolean,
	loose: boolean,
	late: number,
): void {
	const lv = ai.level;
	if (!loose && seen.action === ai.gatherSeen) return;
	if (loose) ai.reactedTo = seen.action;
	else ai.gatherSeen = seen.action;
	const gets = getsThere("lash", dist, loose ? (seen.action.power ?? 0) : 0);
	const never = gets === Number.POSITIVE_INFINITY;
	const off = (seen.pos.x - self.pos.x) * maths.cos(seen.facing) - (seen.pos.z - self.pos.z) * maths.sin(seen.facing);
	// (Out of its reach, or well to one side of the way it's going.)
	if (loose ? never || Math.abs(off) > LASH.wide + self.def.radius + 0.4 : dist > LASH.reach[1] + 1) return;
	if (!ai.rng.chance(lv.defend)) return;
	const until = never ? 0 : Math.round(LASH.startup + gets - seen.frame - late);
	if (until < 0) return;
	ai.hands.cancel();
	if (near && ai.rng.chance(MEET_LASH.jab)) {
		ai.defence = press("jab", ai.tick, ai.tick + 2, 0, 0);
	} else if (until >= DUCK.low[0] && ai.rng.chance(lv.duck)) {
		const lead = ai.rng.int(DUCK.low[0] + 1, DUCK.low[0] + 6);
		ai.defence = press("duck", ai.tick + Math.max(0, until - lead), ai.tick + 60, 0, 0);
	} else if (until > 0 && ai.rng.chance(lv.parry)) {
		const at = ai.tick + Math.max(0, until - ai.rng.int(1, PARRY_WINDOW - 3));
		ai.defence = press("parry", at, at + PARRY_TAP + 4, 0, 0);
	} else if (until > 0 && ai.rng.chance(MEET_LASH.aside)) {
		dodgeAt(ai, self, seen, ai.tick + Math.max(0, until - ai.rng.int(2, 6)), true);
	} else {
		ai.defence = press("block", ai.tick, ai.tick + (loose ? until + 10 : MEET_LASH.braced), 0, 0);
	}
}

/**
 * Someone seen swinging what they've got in their hands: it's slower than a strike, and there's more of it. Turned
 * aside in time, it's out of their hands; a bench or a post goes over someone who ducks; and what comes down from
 * overhead can be stepped out from under. Or a guard, for what that's worth.
 */
function meetSwing(
	ai: Mind,
	self: Readonly<FighterState>,
	seen: Seen,
	what: PropKind,
	dist: number,
	late: number,
): void {
	const lv = ai.level;
	const s = swingOf(what);
	// (Out of its reach, even stepping in with it.)
	const reach = swingReach(what, 1, self.def.radius) + (FLOW.stepInSpeed * (s?.startup ?? 0)) / 60;
	if (!s || seen.connected || dist > reach + 0.3) return;
	ai.reactedTo = seen.action;
	// (It gets to them about halfway through the frames it can land on.)
	const until = s.startup + Math.round(s.active * 0.45) - seen.frame - late;
	if (until < 1 || !ai.rng.chance(lv.defend)) return;
	ai.hands.cancel();
	if (ai.rng.chance(lv.parry * 0.7)) {
		const at = ai.tick + Math.max(0, until - ai.rng.int(1, PARRY_WINDOW - 3));
		ai.defence = press("parry", at, at + PARRY_TAP + 4, 0, 0);
	} else if (s.how === "round" && until >= DUCK.low[0] && ai.rng.chance(0.3 + lv.duck)) {
		const lead = ai.rng.int(DUCK.low[0] + 1, DUCK.low[0] + 4);
		ai.defence = press("duck", ai.tick + Math.max(0, until - lead), ai.tick + 60, 0, 0);
	} else if (ai.rng.chance(0.6)) {
		dodgeAt(ai, self, seen, ai.tick + Math.max(0, until - 7), s.how !== "round");
	} else {
		ai.defence = press("block", ai.tick, ai.tick + until + 10, 0, 0);
	}
}

/**
 * Someone seen dashing in: a blow thrown to be out as they arrive, down
 * under theirs, a step to the side, or a guard brought up for it (late
 * enough to turn it aside, if that's what it's trying for). When they'll be
 * there it goes by how far off they were when it saw them, and how fast a
 * dash is.
 */
function meetDash(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	dist: number,
	late: number,
): void {
	const lv = ai.level;
	ai.hands.cancel();
	const there = Math.max(0, Math.round((dist - DASH.stop) / (dashSpeed(other) / 60)) - late);
	const at = (before: number) => ai.tick + Math.max(0, there - before);
	const jab = MOVES.jab.startup;
	if (there >= jab && ai.rng.chance(DASH_IN.meet)) {
		ai.defence = press("jab", at(jab + ai.rng.int(0, 2)), ai.tick + 60, 0, 0);
	} else if (there >= DUCK.low[0] && ai.rng.chance(lv.duck)) {
		ai.defence = press("duck", at(ai.rng.int(2, 5)), ai.tick + 60, 0, 0);
	} else if (there >= DASH_IN.time && ai.rng.chance(DASH_IN.aside)) {
		dodgeAt(ai, self, seen, at(ai.rng.int(4, 7)), true);
	} else if (ai.rng.chance(lv.parry)) {
		const from = at(ai.rng.int(0, PARRY_WINDOW - 2));
		ai.defence = press("parry", from, from + PARRY_TAP + 4, 0, 0);
	} else ai.defence = press("block", ai.tick, ai.tick + there + 16, 0, 0);
}

/**
 * Seen off the ground and coming at us (or down on us), a little above:
 * once a jump, as often as it defends itself (a little less), a hop up as
 * high as they are and an air grab as they come into its hands (see
 * PLUMMET). Showing off, while that's still to be seen, nearly always.
 */
function antiAirGrab(ai: Mind, self: Readonly<FighterState>, seen: Seen, dist: number): boolean {
	if (seen.grounded || seen.jumps === ai.antiAir || self.action.kind !== "free") return false;
	const air = seen.kind === "free" || (seen.kind === "attack" && seen.move !== null && MOVES[seen.move].air);
	const up = seen.pos.y - self.pos.y;
	if (!air || dist > 3.5 || up < 0.5 || up > 3) return false;
	const closing = (seen.vel.x * (self.pos.x - seen.pos.x) + seen.vel.z * (self.pos.z - seen.pos.z)) / dist;
	if (closing < 1 && seen.vel.y > 0) return false;
	ai.antiAir = seen.jumps;
	const keen = ai.showcase && !ai.everShown.has("plummet") ? 0.9 : ai.level.defend * 0.4;
	if (!ai.rng.chance(keen)) return false;
	ai.intent = null;
	ai.hands.takeOff({ grab: true, crouch: Math.max(2, Math.min(30, Math.round((up - 0.6) * 15))) });
	return true;
}

/**
 * A manhole cover on its arm, and something on its way: up with it, if a cover stops that and it means to (see
 * WITH_COVER).
 */
function behindCover(
	ai: Mind,
	self: Readonly<FighterState>,
	seen: Seen,
	dist: number,
	late: number,
	thrown: Incoming | null,
): void {
	const lv = ai.level;
	const hold = (ticks: number) => {
		ai.defence = press("block", ai.tick, ai.tick + Math.max(SHIELD.raise + 2, ticks), 0, 0);
	};
	if (thrown) {
		if (seesThrown(ai, thrown) && ai.rng.chance(lv.defend)) hold(thrown.lands + 14);
		return;
	}
	if (seen.action === ai.reactedTo) return;
	if (seen.kind === "attack" && seen.move && !seen.connected) {
		const move = MOVES[seen.move];
		if (dist > reachOf(move) + 0.8 && !seen.dashed) return;
		ai.reactedTo = seen.action;
		const until = seen.charging ? WITH_COVER.hold : move.startup - seen.frame - late + move.active + 10;
		if (ai.rng.chance(lv.defend)) hold(until);
		return;
	}
	if (seen.kind === "swing" || seen.kind === "pounce" || seen.kind === "stomp" || isOwnPower(seen.kind)) {
		ai.reactedTo = seen.action;
		if (dist < CLAP.reach[0] && ai.rng.chance(lv.defend)) hold(WITH_COVER.hold);
		return;
	}
	// Only on their way in, so far: it waits for them behind it, or lets them have it (see `Hands.carrying`).
	const closing = ((self.pos.x - seen.pos.x) * seen.vel.x + (self.pos.z - seen.pos.z) * seen.vel.z) / dist;
	if (dist > WITH_COVER.near || (closing < RUSHED && seen.kind !== "dash")) return;
	ai.reactedTo = seen.action;
	if (ai.rng.chance(lv.defend * WITH_COVER.wait)) hold(WITH_COVER.hold);
}

/**
 * Something they've thrown is on its way (see CATCH): decided about once a throw, and only when there's been time
 * to see it. As often as it parries, a guard just in time, which catches it or turns it aside; something light,
 * coming in high, it may go under; or it steps out of the way, or takes it on its guard.
 */
function meetThrown(ai: Mind, self: Readonly<FighterState>, seen: Seen, on: Incoming): void {
	if (!seesThrown(ai, on)) return;
	const lv = ai.level;
	if (!ai.rng.chance(lv.defend)) return;
	ai.hands.cancel();
	const at = (before: number) => ai.tick + Math.max(0, on.lands - before);
	if (ai.rng.chance(lv.parry)) {
		const from = at(ai.rng.int(1, PARRY_WINDOW - 3));
		ai.defence = press("parry", from, from + PARRY_TAP + 4, 0, 0);
	} else if (on.high && on.lands >= DUCK.low[0] && ai.rng.chance(lv.duck)) {
		ai.defence = press("duck", at(ai.rng.int(DUCK.low[0] + 1, DUCK.low[0] + 4)), ai.tick + 60, 0, 0);
	} else if (on.low && on.lands >= OVER_SLUNG.lead[0] && ai.rng.chance(OVER_SLUNG.often)) {
		const { crouch, lead } = OVER_SLUNG;
		ai.defence = { ...press("hop", at(ai.rng.int(...lead)), ai.tick + 60, 0, 0), crouch };
	} else if (ai.rng.chance(ASIDE)) dodgeAt(ai, self, seen, at(5), true);
	else ai.defence = press("block", ai.tick, ai.tick + on.lands + 14, 0, 0);
}

/**
 * One of the other one's shades with a blow on its way (survival; see `SHADES_MET`). It's seen as late as anything
 * else is, and decided about once: turned aside, the big one stepped out of the way of, fire ducked under, or taken on
 * a guard (which comes round to face it by itself). True if it's doing something about one.
 */
function meetShade(ai: Mind, self: Readonly<FighterState>): boolean {
	const shades = ai.world?.crowd?.shades;
	if (!shades?.fair) return false;
	const on = shades.coming(self.index, self.pos, 1);
	if (!on) return false;
	const seen = Math.round(on.seen * 60);
	const lands = Math.round(on.lands * 60);
	const began = ai.now - seen;
	if (seen < ai.delay || lands < 3) return false;
	if (on.k === ai.shadeMet.k && Math.abs(began - ai.shadeMet.began) < 5) return false;
	ai.shadeMet = { k: on.k, began };
	const lv = ai.level;
	if (!ai.rng.chance(lv.defend * SHADES_MET[on.kind])) return false;
	ai.hands.cancel();
	const dx = on.x - self.pos.x;
	const dz = on.z - self.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	const at = (before: number) => ai.tick + Math.max(0, lands - before);
	// (With their back to it there's only the guard, held long enough to come round.)
	const front = (maths.sin(self.facing) * dx + maths.cos(self.facing) * dz) / d > 0.5;
	if (front && ai.rng.chance(lv.parry)) {
		const from = at(ai.rng.int(1, PARRY_WINDOW - 3));
		ai.defence = press("parry", from, from + PARRY_TAP + 4, 0, 0);
	} else if (on.kind === "slinger" && lands >= DUCK.low[0] && ai.rng.chance(2 * lv.duck)) {
		ai.defence = press("duck", at(ai.rng.int(DUCK.low[0] + 1, DUCK.low[0] + 4)), ai.tick + 60, 0, 0);
	} else if (on.kind !== "claw" && ai.rng.chance(ASIDE)) {
		// Across the way it's coming, to whichever side there's room.
		const side = (ai.world?.solidAlong(self.pos, -dz / d, dx / d, 3) ?? 3) >= 2 === ai.rng.chance(0.75) ? 1 : -1;
		ai.defence = press("dodge", at(7), at(7) + 1, (-dz / d) * side, (dx / d) * side);
	} else ai.defence = press("block", ai.tick, ai.tick + lands + 8, 0, 0);
	ai.defence.shade = true;
	return true;
}

export function press(kind: Defence["kind"], pressAt: number, until: number, dirX: number, dirZ: number): Defence {
	return { kind, pressAt, until, dirX, dirZ };
}

export function blockFor(ai: Mind, move: MoveDef, untilActive: number): void {
	ai.hands.cancel();
	const hits = (move.hits ?? 1) * (move.hitEvery ?? 0);
	// Hold through the hit, and a while longer in case the string goes on (never short enough to whiff a parry).
	const until = ai.tick + Math.max(PARRY_TAP + 2, untilActive + move.active + hits + 10);
	ai.defence = press("block", ai.tick, until, 0, 0);
}

/** Dodge sideways (or away), at a given tick. */
export function dodgeAt(ai: Mind, self: Readonly<FighterState>, seen: Seen, at: number, sideways: boolean): void {
	ai.hands.cancel();
	const { x, z } = dodgeWay(ai, self, seen, sideways);
	ai.defence = press("dodge", at, at + 1, x, z);
}

/** Which way to dodge: to one side of where it saw them (or away from there), and not into a wall. */
export function dodgeWay(
	ai: Mind,
	self: Readonly<FighterState>,
	seen: Seen,
	sideways: boolean,
): { x: number; z: number } {
	const dx = seen.pos.x - self.pos.x;
	const dz = seen.pos.z - self.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	let x = sideways ? -dz / d : -dx / d;
	let z = sideways ? dx / d : -dz / d;
	if (sideways && ai.rng.chance(0.5)) {
		x = -x;
		z = -z;
	}
	return ai.world && ai.world.solidAlong(self.pos, x, z, 3) < 2 ? { x: -x, z: -z } : { x, z };
}
