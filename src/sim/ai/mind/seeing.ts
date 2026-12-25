/**
 * What the AI sees, as late as it does, and what it makes of it.
 */

import { GONE } from "../../../content/ai";
import { DUCK } from "../../../content/flow";
import { followsOf, MOVES, type MoveDef, type MoveId } from "../../../content/moves";
import { CLAP, FAULT, LASH, lashThere, type OwnPower, POWER_KINDS, range } from "../../../content/power";
import { type PropKind, releaseFrame } from "../../../content/props";
import * as maths from "../../../maths";
import type { ActionKind, ActionState, FighterState } from "../../fighter";
import { guardGone, shielded } from "../../guard";
import type { Vec3 } from "../../vec";
import type { Incoming } from "../incoming";
import type { Mind } from "../mind";

/** The opponent as the AI last saw them: a copy, some ticks old. */
export interface Seen {
	/** The AI's tick when this was seen. */
	tick: number;
	pos: Vec3;
	vel: Vec3;
	facing: number;
	grounded: boolean;
	/** The action itself, to tell a new action from the same one going on. */
	action: Readonly<ActionState>;
	kind: ActionKind;
	frame: number;
	move: MoveId | null;
	connected: boolean;
	charging: boolean;
	/** A strike out of a dash: coming from further off than it would reach. */
	dashed: boolean;
	/** Swinging something: what it is. */
	swung: PropKind | null;
	floorPunished: boolean;
	holding: number;
	/** Ticks still to be held on a blow that has just landed. */
	still: number;
	/** Jumps they've made (to tell one jump from the next). */
	jumps: number;
	hp: number;
	maxHp: number;
	/** How much of their guard has gone (0 to 1: see GUARD). It's there to be seen, as their health is. */
	worn: number;
	/** Behind a manhole cover (see SHIELD). */
	covered: boolean;
}

const HISTORY = 40;

/**
 * Remembers what the opponent did, to see it late like a person does: the
 * AI decides from how they were `delay` ticks ago.
 */
export class Sight {
	private readonly seen: Seen[] = [];
	private next = 0;

	record(tick: number, o: Readonly<FighterState>): void {
		const a = o.action;
		const s: Seen = {
			tick,
			pos: { x: o.pos.x, y: o.pos.y, z: o.pos.z },
			vel: { x: o.vel.x, y: o.vel.y, z: o.vel.z },
			facing: o.facing,
			grounded: o.grounded,
			action: a,
			kind: a.kind,
			frame: a.frame,
			move: a.move,
			connected: a.connected,
			charging: Boolean(a.charging),
			dashed: Boolean(a.dashed),
			swung: a.swung ?? null,
			floorPunished: Boolean(a.floorPunished),
			holding: o.holding,
			still: o.hitStop,
			jumps: o.jumps,
			hp: o.hp,
			maxHp: o.def.maxHp,
			worn: guardGone(o),
			covered: shielded(o),
		};
		this.seen[this.next] = s;
		this.next = (this.next + 1) % HISTORY;
	}

	/** How they looked `delay` ticks ago (or as long ago as remembered). */
	ago(delay: number): Seen {
		const n = this.seen.length;
		const back = Math.min(delay, n - 1);
		return this.seen[(this.next - 1 - back + HISTORY * 2) % HISTORY] as Seen;
	}
}

/** Ticks of reach a strike has, roughly, in metres between centres: hitbox, lunge and both bodies. */
export function reachOf(move: MoveDef): number {
	const lunge = move.lunge ? (move.lunge.speed * (move.lunge.to - move.lunge.from)) / 60 : 0;
	return move.hitbox.at[2] + move.hitbox.radius + lunge + 0.5;
}

/**
 * How many ticks after it's let go of a hero's own power gets to someone so far off, at this strength: a wave or a break
 * in the street as fast as it runs, a scarf as fast as it goes out. (Never, where it doesn't reach.)
 */
export function getsThere(what: OwnPower, dist: number, power: number): number {
	if (what === "lash") {
		return LASH.swing + lashThere(dist - LASH.hand[0] - LASH.wide - BODY, range(LASH.reach, power));
	}
	const clap = what === "clap";
	const out = Math.max(0, dist - (clap ? CLAP.hands[0] + BODY : FAULT.from));
	if (out > range(clap ? CLAP.reach : FAULT.reach, power)) return Number.POSITIVE_INFINITY;
	return (clap ? CLAP.swing : FAULT.swing) + (out / (clap ? CLAP.speed : range(FAULT.speed, power))) * 60;
}
/** Roughly how thick anyone is, from their middle to the front of them. */
const BODY = 0.4;

export const knocksAway = (m: MoveDef) => Boolean(m.launch || m.knockdown) || m.knockback[0] >= 5;

/** How far out its guess is at when the next blow of a string lands, either way (ticks; see `nextLands`). */
export const GUESS = 5;

/** Off their feet, or only just getting back on them. */
export const offFeet = (kind: ActionKind) => kind === "launched" || kind === "knockdown" || kind === "getup";
/** They're on their way at it if they're coming this fast (m/s): no time for bringing a car down on them. */
export const RUSHED = 3;
/** Seen doing any of these, they aren't getting out of the way of what's thrown at them now (see LET_FLY). */
export const BUSY: ReadonlySet<ActionKind> = new Set([
	"attack",
	"hitstun",
	"stunned",
	"deflected",
	"landing",
	"lift",
	"throwProp",
	"swing",
	"punt",
	...POWER_KINDS,
	"stompLand",
	"grab",
]);

/** Showing off, with any of these never shown yet. */
export function unseen(ai: Mind, ...what: readonly string[]): boolean {
	return ai.showcase && what.some((x) => !ai.everShown.has(x));
}

/**
 * Having just felt a strike of theirs, hit or blocked: how many ticks on it
 * reckons the next of the string lands. It goes by what can follow that one,
 * pressed as soon as it can be or a little after: a guess at which, and at
 * when. Null if nothing follows it.
 */
export function nextLands(ai: Mind, self: Readonly<FighterState>, other: Readonly<FighterState>): number | null {
	const by = other.action.kind === "attack" && other.action.move ? followsOf(other.def.moveset, other.action.move) : [];
	if (by.length === 0) return null;
	const next = MOVES[ai.rng.pick(by).to];
	return self.hitStop + 1 + next.startup + ai.rng.int(-GUESS, GUESS);
}

/**
 * About to throw this as part of a string: have they gone, well out of its reach (see GONE)? It can only go by
 * how they were when it last saw them and the way they were going. (Someone sent flying goes on that way until
 * it lands, too.) And it doesn't always notice (`AiLevel.letGo`).
 */
export function gone(ai: Mind, self: Readonly<FighterState>, move: MoveDef): boolean {
	const seen = ai.lastSeen;
	if (!seen) return false;
	// (Held on a blow that has just landed, they haven't gone anywhere yet.)
	const since = (Math.max(0, ai.tick - seen.tick - seen.still) + (seen.grounded ? 0 : move.startup)) / 60;
	const x = seen.pos.x + seen.vel.x * since - self.pos.x;
	const z = seen.pos.z + seen.vel.z * since - self.pos.z;
	const reach = move.dive ? GONE.dive : reachOf(move);
	return maths.hypot(x, z) > reach + GONE.past && ai.rng.chance(ai.level.letGo);
}

/** Has it had time to see that coming, and is there still time to do something about it? (Asked once a throw.) */
export function seesThrown(ai: Mind, on: Incoming): boolean {
	if (on.thrown === ai.thrownAt) return false;
	// (The heave could be seen before it left their hands. And there's no reacting to what's here already.)
	if (ai.now - on.thrown + releaseFrame(on.kind) < ai.delay || on.lands <= ai.delay * 0.25) return false;
	ai.thrownAt = on.thrown;
	return true;
}

/** Does this strike come in high all the way (so that someone ducking is under it)? */
export function goesOver(move: MoveDef): boolean {
	const { at, to } = move.hitbox;
	return !move.air && (move.hits ?? 1) === 1 && Math.min(at[1], (to ?? at)[1]) >= DUCK.under;
}

export function inRecovery(ai: Mind, self: Readonly<FighterState>): boolean {
	const a = self.action;
	if (a.kind !== "attack") return false;
	const move = MOVES[a.move as MoveId];
	return a.frame >= move.startup + move.active && !ai.hands.busy;
}
