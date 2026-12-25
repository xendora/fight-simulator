/**
 * Which string, so that it isn't the same one over and over.
 */

import { GUARD_WEAR, VARIETY } from "../../../content/ai";
import { type ComboPath, comboPays, LIGHT_STOP, MOVES, type MoveDef, type MoveId } from "../../../content/moves";
import * as maths from "../../../maths";
import { type FighterState, runUp } from "../../fighter";
import { Button } from "../../input";
import { isWhole } from "../hands";
import type { Mind } from "../mind";
import { weighted } from "./choosing";
import { knocksAway } from "./seeing";

const totalDamage = (p: ComboPath) => p.moves.reduce((sum, id) => sum + MOVES[id].damage, 0);
const ends = (p: ComboPath) => MOVES[p.moves[p.moves.length - 1] as MoveId];

/**
 * Opening with something slow counts against it by how many frames it takes, over 20 of them; and over so many for
 * whoever comes on through whatever light blow meets them on the way.
 */
const SHRUGS = 60;

/** Sends them flying fast enough to go through a wall. */
const flings = (m: MoveDef) => Boolean(m.launch) && m.knockback[0] >= 7;

/** Choose a string from a pool: more damage is better, and a big finisher near a wall better still. */
export function pickString(ai: Mind, pool: readonly ComboPath[], wall: boolean, drive = false): ComboPath {
	if (pool.length === 0) return ai.strings.ground[0] as ComboPath;
	const lv = ai.level;
	const last = ai.lastSeen;
	const guarded = last?.kind === "guard" || (last?.kind === "blockstun" && !last.action.apart);
	const scored = pool.map((p) => {
		const last = ends(p);
		// (Damage counts, but not so much that the longest string always wins: see VARIETY.greed.)
		const worth = totalDamage(p) * comboPays(p.moves[0] as MoveId);
		let s = maths.pow(worth, VARIETY.greed) * maths.pow(lv.comboFinish, p.moves.length - 1);
		// (A spike puts them into the floor where they stand, at its feet to be stomped on: no use for a wall
		// behind them, but as good as anything without one.)
		if (last.spike) s *= 1.5;
		else if (knocksAway(last)) s *= wall ? 1.8 : 1.15;
		// A building behind them: finish with something that sends them flying through it. (A spike leaves
		// them at its feet to stomp on wherever they are: the building is neither here nor there.)
		if (drive) s *= flings(last) ? 3 : last.launch || last.knockback[0] >= 7 ? 1.5 : last.spike ? 1 : 0.7;
		// Its hero's own blows are its best: what it goes to when it can.
		if (last.only) s *= VARIETY.own;
		// And something it hasn't thrown yet this fight is worth a try.
		if (p.moves.some((m) => !ai.thrown.has(m))) s *= VARIETY.untried;
		// A quick first hit is safer against someone who strikes a lot. (Or one it comes on through theirs with.)
		const first = MOVES[p.moves[0] as MoveId];
		s /= 1 + first.startup / (ai.armoured && first.hitStop > LIGHT_STOP ? SHRUGS : 20);
		// (At a guard, something that comes down on it from overhead wears it twice as fast.)
		if (guarded && p.moves.some((m) => MOVES[m].pins)) s *= GUARD_WEAR.over;
		// Not the same again: a string it played lately, or one that opens or ends as the last did, less.
		s *= staleness(ai, p);
		return [p, s] as const;
	});
	const best = Math.max(...scored.map(([, x]) => x));
	if (ai.showcase) return freshString(ai, pool);
	return weighted(
		ai,
		scored.map(([p, x]) => [p, x / best] as const),
	);
}

/** How much less it fancies a string for having played it, or one like it, lately (1: not at all). */
function staleness(ai: Mind, p: ComboPath): number {
	let x = 1;
	for (const was of ai.lately) {
		if (was.inputs === p.inputs) {
			x *= VARIETY.again;
			continue;
		}
		if (was.moves[0] === p.moves[0]) x *= VARIETY.sameStart;
		if (ends(was) === ends(p)) x *= VARIETY.sameEnd;
	}
	return x;
}

/**
 * Showing off: a whole string from the pool that it hasn't played to its
 * end yet, if there's one to be had (and once they've all been played,
 * round again).
 */
export function freshString(ai: Mind, from: readonly ComboPath[]): ComboPath {
	// (From close in, the starters that step back are to be seen too, wherever the choice came from.)
	const close = from.some((p) => p.context === "ground" && !p.inputs.startsWith("→"));
	const pool = close ? [...new Set([...from, ...ai.strings.ground.filter((p) => p.inputs.startsWith("←"))])] : from;
	const whole = pool.filter((p) => wholeStrings(ai, p));
	const fresh = whole.filter((p) => !ai.shown.has(p.inputs));
	if (whole.length > 0 && fresh.length === 0) for (const p of whole) ai.shown.delete(p.inputs);
	return ai.rng.pick(fresh.length > 0 ? fresh : whole.length > 0 ? whole : pool);
}

/** Is this the whole of a string (nothing of its fighter's follows its last move), and not just the start of a longer one? */
export function wholeStrings(ai: Mind, p: ComboPath): boolean {
	return isWhole(p, ai.moveset);
}

/**
 * Start a string from a pool, chosen as `pickString` does. Still sprinting
 * with the run counting, a strike pressed now would be a running one: then
 * it's one of the running strings instead.
 */
export function startFrom(
	ai: Mind,
	self: Readonly<FighterState>,
	pool: readonly ComboPath[],
	wall = false,
	drive = false,
): void {
	const running = self.grounded && runUp(self) > 0 && (self.prevButtons & Button.Dodge) !== 0;
	startString(ai, pickString(ai, running ? ai.strings.run : pool, wall, drive));
}

/** Start a string, dropping the end of it as a less practised player would. */
export function startString(ai: Mind, path: ComboPath): void {
	ai.hands.string(path, keepOf(ai, path), ai.level.hitConfirm);
	noteString(ai, path);
}

/** How much of a string it plays: as far as it gets before it drops the rest (as a less practised player would). */
export function keepOf(ai: Mind, path: ComboPath): number {
	let keep = 1;
	while (keep < path.moves.length && (ai.showcase || ai.rng.chance(ai.level.comboFinish))) keep++;
	return keep;
}

/** A string started: the one it's showing, and one of those it has played lately. */
export function noteString(ai: Mind, path: ComboPath): void {
	ai.showingString = ai.showcase ? path : null;
	ai.lately.push(path);
	if (ai.lately.length > VARIETY.strings) ai.lately.shift();
}
