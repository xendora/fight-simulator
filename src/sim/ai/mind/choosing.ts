/**
 * What it does next, with nothing else to see to: everything it might, weighed.
 */

import {
	AI_RANGE,
	type AiOption,
	BIG_MOVES,
	DASH_IN,
	EXCHANGE,
	FETCH,
	FETCH_FIRST,
	GUARD_WEAR,
	HERO_STYLE,
	HOP_AGAIN,
	METER,
	OWN_FIRST,
	OWN_MOVES,
	ROOF,
	SHADES_HOLD,
	SIGNATURE,
	VARIETY,
	WITH_COVER,
} from "../../../content/ai";
import { SUPER } from "../../../content/grabs";
import { MOVES, totalFrames } from "../../../content/moves";
import { LASH, OWN_POWER, POUNCE, POWER_KINDS } from "../../../content/power";
import { THROW } from "../../../content/props";
import { swingReach } from "../../../content/swings";
import * as maths from "../../../maths";
import { type ActionKind, type FighterState, runUp, superParts } from "../../fighter";
import { type InputFrame, NEUTRAL } from "../../input";
import type { Props } from "../../props";
import { RUN_NEAR } from "../hands";
import type { Mind } from "../mind";
import { meetInAir } from "./air";
import { clapsNow, dashAt, doOption } from "./doing";
import { dropAsTheyLand, lieInWait, whileDown } from "./down";
import { QUICK, strikeBack } from "./guarding";
import { buildingBehind, clearTo, dashes, dashTicks, fireOn, moveFor, roofBy, runsTo, wallBehind } from "./moving";
import { BUSY, type Seen } from "./seeing";
import { roomToShow, SHOW_DASH, SHOW_FEW, SHOW_FINISHES, SHOW_HOP, SHOW_ROOM_FROM, wayToShow } from "./showing";
import { startFrom, wholeStrings } from "./strings";
import { armUp, THROW_REST, wantedHere } from "./things";

export type Option = AiOption;

/** The big moves (see BIG_MOVES). */
const BIG = ["tear", "clap", "stomp", "pounce"] as const satisfies readonly Option[];

/** How much it fancies sprinting in with a running strike, from some way off (see `choose`). */
const RUN_WEIGHT = 0.6;

/** What has them standing there for as long as it takes to come down on them out of the air. */
const STOOD: ReadonlySet<ActionKind> = new Set(["stunned", ...POWER_KINDS]);
/** Seen doing any of these, they'll still be there when something slow gets to them (a fault line). */
const TIED: ReadonlySet<ActionKind> = new Set([...STOOD, "hitstun", "lift", "stompLand", "pounceMiss", "parryWhiff"]);
/**
 * And what's no time to be up there: something about to come round or fly at it (or on its way up into their hands), or
 * they're reeling, and it takes something quicker.
 */
const NO_STOMP: ReadonlySet<ActionKind> = new Set(["lift", "swing", "throwProp", "punt", "hitstun"]);
/** In reach of what they're carrying: as far off as it comes, and what they'd step in to use it (metres). */
const UNDER = 1.2;
/** Ticks after it threw something in which it goes in after it, if it hit them. */
const AFTER_THROW = 75;

/** What it holds off from while its shades do the work (see `SHADES_HOLD`). */
const HOLD_OFF = [
	"string",
	"rush",
	"dash",
	"approach",
	"grab",
	"charge",
	"pounce",
	"runUp",
	"tear",
	"clap",
	"jumpIn",
	"aerial",
	"stomp",
] as const;

/**
 * Crouched for a stomp, and they've left themselves open meanwhile, or got something up in their hands: in at them on
 * a dash instead, if there's the time for it. (Anything that lands on them knocks it out of their hands; up in the
 * air in front of them, it's what gets hit with it.)
 */
export function thinkBetter(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	props?: Readonly<Props>,
): InputFrame | null {
	if (ai.showcase || seen.action === ai.openingSeen) return null;
	const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
	const armed = seen.kind === "lift" || seen.kind === "carry";
	if (!armed && seen.kind !== "hitstun" && !opening(ai, seen, dist)) return null;
	const left = seen.action.duration - seen.frame - (ai.tick - seen.tick);
	if ((!armed && left <= dashTicks(self, dist)) || !dashes(ai, self, seen.pos)) return null;
	ai.openingSeen = seen.action;
	if (!ai.rng.chance(ai.level.punish)) return null;
	ai.hands.cancel();
	ai.intent = null;
	return dashAt(ai, self, other, seen, props);
}

/** An opening they've left: a whiffed strike, a missed pounce, the crater after a stomp… */
function opening(ai: Mind, seen: Seen, dist: number): boolean {
	const late = ai.tick - seen.tick;
	const k = seen.kind;
	if (k === "stunned" || k === "parryWhiff" || k === "pounceMiss" || k === "stompLand") return true;
	if (k === "deflected") return seen.action.duration - seen.frame - late > QUICK;
	// (Its tear has run into them, and left them reeling: see TEAR.reels.)
	if (k === "hitstun") return seen.action.thrownOff === true && seen.action.duration - seen.frame - late > QUICK;
	if (k === "grab" && seen.frame + late > 12) return dist < ai.wayIn.rush;
	// (Her scarf has been all the way out, and found nobody.)
	if (k === "lash") {
		const now = seen.frame + late;
		return now > LASH.startup + LASH.swing + LASH.out && seen.action.duration - now > QUICK;
	}
	if (k === "attack" && seen.move && !seen.connected) {
		const move = MOVES[seen.move];
		const now = seen.frame + late;
		const left = totalFrames(move) - now;
		return now > move.startup + move.active && left > 8;
	}
	return false;
}

export function openPlay(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	props?: Readonly<Props>,
): InputFrame {
	const dx = seen.pos.x - self.pos.x;
	const dz = seen.pos.z - self.pos.z;
	const dist = maths.hypot(dx, dz) || 1;
	const lv = ai.level;

	// They're down: stomp them, take a leg, drop on them, or wait by them for when they get up. (Seen
	// coming down near, they're as good as down: up, to come down on them as they land.)
	ai.note = "open";
	const met = meetInAir(ai, self, other, seen, props);
	if (met) return met;
	const landing = dropAsTheyLand(ai, self, other, seen, dist);
	if (landing) return landing;
	const waiting = lieInWait(ai, self, other, seen, props);
	if (waiting) return waiting;
	const armed = armUp(ai, self, other, seen, dist, props);
	if (armed) return armed;
	if (seen.kind === "knockdown" || seen.kind === "getup" || seen.kind === "roll") {
		ai.note = "down";
		return whileDown(ai, self, other, seen, dist);
	}

	// Out of being knocked about ourselves: back at them.
	const back = strikeBack(ai, self, other, seen, dist, props);
	if (back) return back;

	// An opening: go for it.
	if (seen.action !== ai.openingSeen && opening(ai, seen, dist) && dist < ai.wayIn.rush + 0.4) {
		ai.openingSeen = seen.action;
		if (ai.rng.chance(lv.punish)) {
			ai.intent = null;
			const pool = ai.strings.ground.filter((p) =>
				dist < AI_RANGE.close ? !p.inputs.startsWith("←") : p.inputs.startsWith("→"),
			);
			startFrom(ai, self, pool);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		}
	}

	// (From further off, on a dash, if they'll still be open when it gets there.)
	if (seen.action !== ai.openingSeen && opening(ai, seen, dist) && dashes(ai, self, seen.pos)) {
		const left = seen.action.duration - seen.frame - (ai.tick - seen.tick);
		if (left > dashTicks(self, dist)) {
			ai.openingSeen = seen.action;
			if (ai.rng.chance(lv.punish)) {
				ai.intent = null;
				return dashAt(ai, self, other, seen, props);
			}
		}
	}

	// What it threw has hit them from a way off: in after it, while they're still reeling, or on their way down.
	const hurled = ai.tick - ai.threwAt < AFTER_THROW && (seen.kind === "hitstun" || seen.kind === "launched");
	if (hurled && seen.action !== ai.openingSeen && dashes(ai, self, seen.pos)) {
		const left = seen.action.duration - seen.frame - (ai.tick - seen.tick);
		if (seen.kind === "launched" || left > dashTicks(self, dist)) {
			ai.openingSeen = seen.action;
			if (ai.rng.chance(lv.punish)) {
				ai.intent = null;
				return dashAt(ai, self, other, seen, props);
			}
		}
	}

	// Our strike landed and we're free early (see FLOW): keep the pressure on with something else.
	const freed = self.noRepeat;
	if (freed && freed !== ai.followedFor && ai.tick < freed.until && !ai.hands.busy) {
		ai.followedFor = freed;
		const last = MOVES[freed.move];
		if (!last.launch && !last.knockdown && dist < ai.wayIn.rush && ai.rng.chance(lv.comboFinish * lv.aggression)) {
			ai.intent = null;
			const pool = ai.strings.ground.filter(
				(p) =>
					p.moves[0] !== freed.move && (dist < AI_RANGE.close ? !p.inputs.startsWith("←") : p.inputs.startsWith("→")),
			);
			ai.note = "follow";
			startFrom(ai, self, pool);
			return ai.hands.play(self, other, props) ?? NEUTRAL;
		}
	}

	// They've just stepped into reach: that changes things, so think again now.
	const inReach = dist < AI_RANGE.close * 1.15;
	if (inReach && !ai.wasInReach) ai.nextThink = ai.tick;
	ai.wasInReach = inReach;

	if (ai.intent && ai.intent.ticks > 0 && ai.tick < ai.nextThink) {
		ai.intent.ticks--;
		return moveFor(ai, self, other, seen, dist);
	}
	ai.nextThink = ai.tick + ai.rng.int(lv.thinkEvery[0], lv.thinkEvery[1]);
	const choice = choose(ai, self, seen, dist, props);
	return doOption(ai, choice, self, other, seen, dist, props);
}

/** Weigh every option and pick one, loosely. */
function choose(ai: Mind, self: Readonly<FighterState>, seen: Seen, dist: number, props?: Readonly<Props>): Option {
	const lv = ai.level;
	const h = ai.habits;
	const agg = lv.aggression * (self.hp < self.def.maxHp * 0.3 ? 0.75 : 1) * (seen.hp < seen.maxHp * 0.3 ? 1.25 : 1);
	// (Staggering out of a grab isn't guarding. Taken for it, by both of two whose grabs had met, a grab was the answer
	// every time, and they went on at that till the clock ran out.)
	const theyGuard = seen.kind === "guard" || (seen.kind === "blockstun" && !seen.action.apart);
	const theyCarry = seen.holding >= 0;
	// (A string at a guard: seldom, unless there's little left of it.)
	const ring = seen.covered ? WITH_COVER : null;
	const at = theyGuard ? (0.4 + (GUARD_WEAR.press - 0.4) * seen.worn) * (ring?.string ?? 1) : 1;
	// Coming at us: closing in fast, likely to swing.
	const closing = (seen.vel.x * (self.pos.x - seen.pos.x) + seen.vel.z * (self.pos.z - seen.pos.z)) / dist > 2;
	const wallBehindThem = wallBehind(ai, seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
	const wallBehindMe = wallBehind(ai, self.pos, self.pos.x - seen.pos.x, self.pos.z - seen.pos.z);
	const cornered = wallBehindMe < AI_RANGE.cornered;
	// A building not far behind them: knock them through it.
	const drive = buildingBehind(ai, seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.drive;
	// A building just behind us: a hip throw puts them through it.
	const throwInto = buildingBehind(ai, self.pos, self.pos.x - seen.pos.x, self.pos.z - seen.pos.z) < 4;
	const close = dist < AI_RANGE.close;
	// (The big moves: with them in the middle of something, and so not about to guard or get out of the way.)
	// Not a slow one in reach of what they've got in their hands, though; nor with something of its own on its way
	// to them, to be gone in after.
	const against = theyGuard ? BIG_MOVES.guarded : 1;
	const chance = (BUSY.has(seen.kind) ? BIG_MOVES.busy : 1) * against;
	const held = props && theyCarry && seen.kind === "carry" ? props.kind(seen.holding) : null;
	const under = held !== null && dist < swingReach(held, 1, self.def.radius) + UNDER;
	const stomp =
		NO_STOMP.has(seen.kind) || under || ai.tick - ai.threwAt < AFTER_THROW
			? 0
			: BIG_MOVES.stomp * agg * (STOOD.has(seen.kind) ? BIG_MOVES.busy : 1) * against;
	const w: Partial<Record<Option, number>> = {};
	// Up close it's rock-paper-scissors: a strike beats a grab, a guard beats a strike, a grab beats a guard.
	if (close) {
		w.string = (0.6 + agg) * at * (1 + 0.8 * h.grab) * (1 - 0.5 * h.guard);
		w.grab =
			0.45 *
			(0.5 + agg) *
			(1 + 2.5 * h.guard) *
			(theyGuard ? 2.2 * (ring?.grab ?? 1) : 1) *
			(1 - 0.6 * h.strike) *
			(wallBehindMe < 3 ? 1.5 : 1);
		w.guard =
			0.6 * (1.4 - agg) * (1 + 1.5 * h.strike) * (closing ? 1.6 : 1) * (theyGuard ? 0.3 : 1) * (theyCarry ? 0 : 1);
		w.back = 0.35 * (1.3 - agg) * (1 + h.grab) * (cornered ? 0.1 : 1);
		w.charge =
			0.15 *
			(1 + 2 * h.guard) *
			(1 - 0.6 * h.strike) *
			(wallBehindThem < AI_RANGE.wall ? 1.4 : 1) *
			(ring?.charge ?? 1);
		// Under whatever they throw next, on a hunch, and up out of it at them. (Not more against someone who never
		// stops: what it comes up into is the next blow of their string.)
		w.weave = 2.6 * lv.duck * (theyGuard ? 0.2 : 1) * (theyCarry ? 0 : 1);
		// Over their head, by whoever has a second jump to do it with, and at them from the far side.
		if (ai.hops) w.jumpIn = HOP_AGAIN.close * (cornered ? HOP_AGAIN.out : 1);
	} else if (dist < ai.wayIn.rush) {
		w.rush = 0.7 * (0.5 + agg) * at * (theyCarry ? 2 : 1);
		w.approach = 0.5 * (0.4 + agg) * (theyCarry ? 2 : 1);
		w.hover = 0.8 * (1.3 - agg) * (1 + h.strike);
		w.guard = 0.25 * (1 + h.strike) * (1.2 - agg);
		w.charge = 0.12 * (1 + 2 * h.guard) * (1 - 0.6 * h.strike);
		if (dist > 2.4) w.stomp = stomp;
		if (dist > 2.4) w.jumpIn = 0.3 * (1 - h.jump);
	} else {
		w.approach = 0.4 + agg;
		w.hover = 0.5 * (1.2 - agg);
		if (dist < 6) w.stomp = stomp;
		if (dist < 4.2) w.jumpIn = 0.25;
	}
	// (Up in the air at someone with a bench in their hands is asking for it.)
	if (theyCarry && w.jumpIn !== undefined) w.jumpIn *= 0.2;
	if (drive) {
		if (w.string !== undefined) w.string *= 1.4;
		if (w.rush !== undefined) w.rush *= 1.4;
		if (w.charge !== undefined) w.charge *= 2.5;
		if (w.hover !== undefined) w.hover *= 0.6;
	}
	if (throwInto && w.grab !== undefined) w.grab *= 2.5;
	if (!ai.showcase && w.grab !== undefined && hurlReady(ai, self)) w.grab *= METER.grab;
	// (A pounce comes down on someone on the ground, about level with it: not on someone in the air.)
	if (
		dist > POUNCE.minRange + 0.4 &&
		dist < POUNCE.maxRange - 0.5 &&
		seen.grounded &&
		Math.abs(seen.pos.y - self.pos.y) < 1
	) {
		w.pounce = BIG_MOVES.pounce * (1 + 2 * h.guard) * (1 - 0.5 * h.strike) * (1 - h.dodge);
	}
	// (Feet on the ground: nothing's picked up in mid-air, and walking to it isn't getting down to them.)
	if (
		props &&
		self.grounded &&
		dist > THROW.clearOf + 1.5 &&
		(ai.hands.nearestLiftable(self, props, ai.fetchReach, false, seen.pos) >= 0 ||
			ai.hands.nearestKickable(self, seen.pos, props, ai.kickReach) >= 0)
	) {
		// (The street is full of things to throw: having just thrown one, it comes in and fights for a while.)
		const rested = Math.min(1, Math.max(0, (ai.tick - ai.threwAt - THROW_REST[0]) / (THROW_REST[1] - THROW_REST[0])));
		const thing = ai.hands.nearestLiftable(self, props, ai.fetchReach, false, seen.pos);
		const by = thing < 0 ? 1 : Math.max(0, 1 - props.distanceTo(thing, self.pos) / ai.fetchReach);
		const { after, by: full, much } = FETCH.due;
		// (Showing off, what's still to be seen says whose turn it is.)
		const since = ai.showcase ? 0 : (ai.tick - Math.max(0, ai.threwAt)) / 60;
		const due = Math.min(1, Math.max(0, (since - after) / (full - after)));
		w.fetch =
			(FETCH.near * by + (dist > FETCH.off ? FETCH.apart : 0)) *
			(FETCH.walk + (1 - FETCH.walk) * by) *
			rested *
			(1 + (much - 1) * due);
		// (Nor is it the first thing it thinks of, even with something right by it.)
		const first = !ai.showcase && ai.tick < FETCH_FIRST.ticks && !lv.signature?.options.includes("fetch");
		if (first) {
			const right = ai.hands.nearestLiftable(self, props, FETCH_FIRST.near, false, seen.pos) >= 0;
			ai.opensWith ??= ai.rng.chance(right ? FETCH_FIRST.by : FETCH_FIRST.walk);
			if (!ai.opensWith) {
				w.hover = (w.hover ?? 0) + w.fetch;
				w.fetch = 0;
			}
		}
	}
	// (Showing off, there's something it would go a good way for.)
	if (props && self.grounded && dist > THROW.clearOf + 1.5 && wantedHere(ai, self, props)) {
		w.fetch = Math.max(w.fetch ?? 0, FETCH.near);
	}
	if (cornered && dist < 2.6) w.circle = 1.5;
	// A building's wall a few steps off with them not far: up it, and off it down on them (a Ricochet). The
	// more so backed against it.
	if (!ai.showcase && self.grounded && dist > 2 && dist < 7) {
		const wall = ai.hands.findWall(self, maths.atan2(self.pos.x - seen.pos.x, self.pos.z - seen.pos.z), 4);
		if (wall) w.aerial = Math.max(w.aerial ?? 0, 0.3 * (0.5 + agg));
	}
	if (
		self.grounded &&
		cornered &&
		dist < 5 &&
		buildingBehind(ai, self.pos, self.pos.x - seen.pos.x, self.pos.z - seen.pos.z) < 2
	) {
		w.aerial = 0.5 * (0.5 + agg);
	}
	// Up a building close by, and down off the roof of it at them.
	if (!ai.showcase && self.action.kind === "free" && dist > ROOF.from && dist < ROOF.to && roofBy(ai, self, seen)) {
		w.roof = ROOF.keen * (0.5 + agg) * (theyCarry ? 0.5 : 1);
	}
	// A running strike: from far enough off for the run to count before it gets there (from not so far,
	// it runs out round them and in), more with a building behind them to put them through, or something
	// in their hands to knock out of them.
	if (self.grounded && dist > RUN_NEAR + 0.5 && dist < 18) {
		w.runUp = RUN_WEIGHT * (0.4 + agg) * (drive ? 1.5 : 1) * (theyCarry ? 1.5 : 1);
	}
	// Tearing through: straight at them from a little way off, now and then; and whenever something
	// solid stands between (a wall, a car), since through it is quicker than round it.
	if (self.grounded && canTear(ai, self)) {
		if (dist > 3 && dist < 7.5) w.tear = BIG_MOVES.tear * agg * chance;
		const fx = (seen.pos.x - self.pos.x) / dist;
		const fz = (seen.pos.z - self.pos.z) / dist;
		if (ai.world && dist > 2 && dist < 16 && ai.world.solidAlong(self.pos, fx, fz, dist) < dist - 0.8) {
			w.tear = 0.5 + agg;
		}
	}
	// Its hero's own power, from where that gets to them, and more with something in their hands to knock out of them:
	// a thunderclap from a little way off or down at them out of a jump (see `clapsNow`), and up close with our back to a
	// wall, to make room; a fault line with their feet on the ground and no wall between; a scarf wherever they are,
	// with nothing at all between.
	if (self.grounded && canClap(ai, self)) {
		const what = OWN_POWER[self.def.moveset];
		const own = OWN_MOVES[what];
		const first = ai.showcase || ai.tick > OWN_FIRST ? 1 : own.first;
		const more = (0.5 + agg) * first * (under ? 0.3 : theyCarry ? own.armed : 1) * ai.wary;
		if (what === "clap") {
			const { along, down } = clapsNow(ai, self, seen, dist);
			w.clap = (along + down) * more * against;
			if (close && cornered) w.clap = Math.max(w.clap, 0.3);
		} else if (
			dist > own.from &&
			dist < own.to &&
			(what === "fault" ? runsTo(ai, self, seen, dist) : clearTo(ai, self, seen.pos, dist))
		) {
			// (They're a while coming, those two: for someone who'll be a while at what they're doing, and not with
			// something they've just thrown on its way here, nor with them on theirs, or swinging at it already.)
			const thrown = seen.kind === "throwProp" || seen.kind === "punt";
			const at = !ai.showcase && (ai.hands.rushed || seen.kind === "attack");
			w.clap = thrown || at ? 0 : own.keen * more * against * (TIED.has(seen.kind) ? BIG_MOVES.busy : 1);
		}
	}
	// From some way off, up in the air: off a wall at them, or gliding in to swoop on them, now and then.
	if (!ai.showcase && self.grounded && dist > 5.5 && dist < 14) w.aerial = Math.max(w.aerial ?? 0, 0.45 * (0.5 + agg));
	// Dashing in: from out of reach, with a clear way to them. (And then it isn't so keen on walking in, and
	// keener on the other things it does from out here.)
	if (seen.grounded && dashes(ai, self, seen.pos)) {
		w.dash = (DASH_IN.keen + DASH_IN.aggressive * agg) * (drive ? 1.2 : 1) * (theyCarry ? 1.4 : 1);
		if (w.approach !== undefined) w.approach *= DASH_IN.walk;
		for (const o of ["fetch", "pounce", "runUp", "tear", "clap"] as const) {
			const x = w[o];
			if (x !== undefined) w[o] = x * DASH_IN.others;
		}
	}
	if (ai.showcase) {
		// Showing off in the air, from far enough off to have somewhere to glide to (and again, until a
		// wall has been run up, the air torn through, and a swoop and a kick off a wall seen).
		if (self.grounded && dist > 5) {
			const unseen = [ai.strings.wall[0], ai.strings.glide[0]].some((p) => p && !ai.everShown.has(p.inputs));
			// (There's more to see up close since the clinch and the floor came in: the air gets its turn too.)
			w.aerial = ai.everShown.has("wallRun") && ai.everShown.has("tear:air") && !unseen ? 0.2 : 2.4;
		}
		// (A kick off a wall still to be seen, and a wall to run up not far off: that, from nearer too.)
		const kick = ai.strings.wall[0];
		if (self.grounded && dist > 2.5 && kick && !ai.everShown.has(kick.inputs)) {
			const toward = maths.atan2(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
			if (ai.hands.findWall(self, toward, 10)) w.aerial = Math.max(w.aerial ?? 0, 1.2);
		}
		// The meter's full: a grab now is the super hurl.
		if (hurlReady(ai, self) && w.grab !== undefined) w.grab *= 3;
		// On top of them after a pounce: the elbows, while they're still to be seen.
		const rain = ai.strings.mount[0];
		if (rain && !ai.everShown.has(rain.inputs) && w.pounce !== undefined) w.pounce *= 3;
	}
	// Showing off: what hasn't been seen yet is far the likeliest thing to come next.
	if (ai.showcase) {
		for (const o of new Set(ai.pieces.filter((piece) => !ai.shown.has(piece)).map(wayToShow))) {
			const x = o ? w[o] : undefined;
			if (o && x !== undefined) w[o] = Math.max(x, 0.25) * 5;
		}
		// A grab, while there's a way of finishing one still to be seen; a string, while there's one unplayed.
		// (Or the super hurl, with the meter full.)
		const finishes = SHOW_FINISHES.some((x) => !ai.shown.has(x)) || !ai.everShown.has("finish:superHurl");
		if (finishes && dist < AI_RANGE.close * 1.15 && self.grounded) w.grab = Math.max(w.grab ?? 0, 0.5) * 3;
		// (And from out of reach, in at them for one: see `dashAt`. There are six ways to finish one, and waiting to be
		// near enough for a grab, half the matches were over with some of them not seen.)
		if (ai.finishDue && w.dash !== undefined) w.dash = Math.max(w.dash, 0.25) * SHOW_DASH;
		const unplayed = (o: "string" | "rush") =>
			ai.strings.ground.some(
				(p) => (o === "rush") === p.inputs.startsWith("→") && wholeStrings(ai, p) && !ai.shown.has(p.inputs),
			);
		// A hop in, while there's an air string unplayed.
		if (ai.strings.air.some((p) => wholeStrings(ai, p) && !ai.shown.has(p.inputs))) {
			w.jumpIn = Math.max(w.jumpIn ?? 0, 0.25) * (dist < 6 ? 5 : 1);
		}
		// A running strike, while there's a running string unplayed (and once they've all been seen, less).
		if (w.runUp !== undefined) w.runUp = ai.runUnplayed ? Math.max(w.runUp, 0.25) * 5 : w.runUp * 0.3;
		if (w.string !== undefined && unplayed("string")) w.string *= 1.6;
		if (w.rush !== undefined && unplayed("rush")) w.rush *= 1.6;
		// (And the big ones it has shown make way for what it hasn't.)
		const still = new Set(ai.showcaseLeft.map(wayToShow));
		for (const o of BIG) if (w[o] !== undefined && !still.has(o)) w[o] *= BIG_MOVES.shown;
		// (Nearly through it all: the last few of them before anything else. One charge, stopped each time it was
		// tried, was once all a fighter had left for a minute.)
		// (And no one way of them ahead of the others: with something to throw nearly always at hand, it went for that
		// two times in three, and the gliding, the clap and the rest waited till the time ran out.)
		const left = ai.showcaseLeft;
		if (left.length <= SHOW_FEW.from) {
			const ways = [...new Set(left.map(wayToShow))].filter((o): o is Option => !!o && !!w[o]);
			const top = Math.max(0, ...ways.map((o) => w[o] ?? 0));
			for (const o of ways) w[o] = top * SHOW_FEW.push;
		}
	}
	// In the middle of an exchange: it stays in it (see EXCHANGE).
	if (!ai.showcase && ai.tick - ai.heatAt < EXCHANGE.lasts) {
		const press = 1 + EXCHANGE.press * lv.aggression;
		const stand = 1 - EXCHANGE.stand * lv.aggression;
		for (const o of ["string", "rush", "dash", "approach"] as const) if (w[o] !== undefined) w[o] *= press;
		if (w.dash !== undefined) w.dash *= DASH_IN.exchange;
		for (const o of ["hover", "back", "circle", "fetch", "stomp"] as const) if (w[o] !== undefined) w[o] *= stand;
	}
	// Mixing it up: an attack it has just used, less likely again straight away (more so the more often); and one of
	// the big ones it hasn't done yet, the likelier the longer it's been.
	if (!ai.showcase) {
		const { after, by, much } = BIG_MOVES.due;
		const due = 1 + (much - 1) * Math.min(1, Math.max(0, (ai.tick / 60 - after) / (by - after)));
		for (const o of BIG) if (w[o] !== undefined && !ai.did.has(o)) w[o] *= due;
		for (const o of ai.lastAttacks) {
			const x = w[o];
			if (x !== undefined) w[o] = x * VARIETY.repeat;
		}
	}
	// Something burning on the way to them: nothing that goes straight through it.
	if (fireOn(ai, self, seen.pos)) {
		delete w.tear;
		delete w.pounce;
	}
	// Still carrying a run: a strike now is a running one, and those can't be held to charge.
	if (self.grounded && runUp(self) > 0) delete w.charge;
	// Its hero's way of fighting, and its own (a named opponent's), on top of everything above. (Showing off, it's
	// what's still to be seen that counts.)
	const { style } = lv;
	const hero = ai.showcase ? null : HERO_STYLE[ai.moveset];
	if (style || hero) {
		for (const [o, x] of Object.entries(w) as [Option, number][]) w[o] = x * (hero?.[o] ?? 1) * (style?.[o] ?? 1);
	}
	// Its shades at them (survival): they do the work, and it comes in once they're down.
	if (leavesItToShades(ai, self)) {
		for (const o of HOLD_OFF) if (w[o] !== undefined) w[o] *= SHADES_HOLD.attack;
		for (const o of ["hover", "back"] as const) if (w[o] !== undefined) w[o] *= SHADES_HOLD.wait;
	} else signatureDue(ai, w, dist);
	return weighted(ai, Object.entries(w) as [Option, number][]);
}

/** Has it enough shades of its own at them to hold off meanwhile? (See `SHADES_HOLD`.) */
export function leavesItToShades(ai: Mind, self: Readonly<FighterState>): boolean {
	if (ai.showcase) return false;
	return (ai.world?.crowd?.shades.up((1 - self.index) as 0 | 1) ?? 0) >= SHADES_HOLD.from;
}

/**
 * A named opponent's own thing, gone too long without: that, if it can from here; if not, room for it (or in
 * closer for it). Not while showing off.
 */
function signatureDue(ai: Mind, w: Partial<Record<Option, number>>, dist: number): void {
	ai.roomFor = false;
	const sig = ai.level.signature;
	if (ai.showcase) {
		// (All it has left to show needs room, and they're right there: a hop back, to where it can be done. Two of
		// them who never let go of each other had nothing new to show for the last eighty seconds of a match.)
		if (dist > SHOW_ROOM_FROM) return;
		// (With some of it left that needs room and some that doesn't, it's a turn of each: now and then, the hop.)
		const left = ai.showcaseLeft;
		const far = left.filter((k) => dist < roomToShow(k)).length;
		if (far === 0 || (far < left.length && !ai.rng.chance((SHOW_HOP * far) / left.length))) return;
		ai.roomFor = true;
		w.back = Math.max(SIGNATURE.least, ...Object.values(w)) * SIGNATURE.push;
		return;
	}
	if (!sig || ai.tick - ai.sigAt < sig.every * 60) return;
	// (Ahead of whatever else it would have done.)
	const top = Math.max(SIGNATURE.least, ...Object.values(w));
	let can = false;
	for (const o of sig.options) {
		const x = w[o];
		if (x === undefined) continue;
		w[o] = Math.max(x, top) * SIGNATURE.push;
		can = true;
	}
	if (can) return;
	// Too near for it: a hop back, to where it can be done. Otherwise, in at them.
	ai.roomFor = sig.options.some((o) => dist < (SIGNATURE.room[o] ?? 0));
	for (const o of ai.roomFor ? (["back"] as const) : (["approach", "dash"] as const)) {
		w[o] = Math.max(w[o] ?? 0, top) * SIGNATURE.push;
	}
}

/**
 * Pick one of several things by weight. The less whimsical the AI, the
 * more it favours the heavier ones, but anything can come up.
 */
export function weighted<T>(ai: Mind, entries: readonly (readonly [T, number])[]): T {
	const sharp = 1 + (1 - Math.min(1, ai.level.whim)) * 2;
	let total = 0;
	const ws = entries.map(([o, x]) => {
		const v = maths.pow(Math.max(0, x), sharp);
		total += v;
		return [o, v] as const;
	});
	let r = ai.rng.next() * total;
	for (const [o, v] of ws) {
		r -= v;
		if (r <= 0) return o;
	}
	return (ws[ws.length - 1] as readonly [T, number])[0];
}

/** Could it use its hero's own power right now (the last one was long enough ago, or it means to pay for it)? */
export function canClap(ai: Mind, self: Readonly<FighterState>): boolean {
	return self.action.kind === "free" && (ai.now >= self.clapRest || pays(ai, self, "clap", self.clapRest));
}

/** Could it tear through right now (the last one was long enough ago, or it means to pay for it)? */
export function canTear(ai: Mind, self: Readonly<FighterState>): boolean {
	return self.action.kind === "free" && (ai.now >= self.tearRest || pays(ai, self, "tear", self.tearRest));
}

/** Does it pay for one that's still resting (till that tick), out of its super meter? Decided once a rest. */
function pays(ai: Mind, self: Readonly<FighterState>, what: "tear" | "clap", until: number): boolean {
	const deal = ai.deals[what];
	if (deal.until !== until) {
		deal.until = until;
		deal.yes = !ai.showcase && !ai.saving && ai.rng.chance(METER.buy);
	}
	return deal.yes && superParts(self, ai.freeSuper) >= SUPER.costs[what];
}

/** Could it tear through right now, from the air or the ground? */
export function canTearNow(ai: Mind, self: Readonly<FighterState>): boolean {
	return ai.now >= self.tearRest;
}

/** Is the whole meter there for a super hurl, and the last one long enough ago? */
export function hurlReady(ai: Mind, self: Readonly<FighterState>): boolean {
	return ai.now >= self.superRest && superParts(self, ai.freeSuper) >= SUPER.costs.hurl;
}
