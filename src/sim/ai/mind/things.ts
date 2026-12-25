/**
 * The street's things: which of them it goes for, and when.
 */

import { FETCH } from "../../../content/ai";
import type { FighterState } from "../../fighter";
import { type InputFrame, NEUTRAL } from "../../input";
import type { Props } from "../../props";
import type { Mind } from "../mind";
import { offFeet, type Seen } from "./seeing";
import { ONLY, ONLY_WITH, ONLY_WITHIN, SHOW_ARM, SHOW_FEW, WITH_THINGS } from "./showing";

/** Ticks after a throw before it thinks of throwing again, and before it's as keen on it as ever. */
export const THROW_REST: readonly [number, number] = [180, 420];

/**
 * They're off their feet a good way off, and there's something to be had close by: time enough to have it in hand for
 * when they're up. (Thought of once each time they go down. Showing off, it's the time to do what's still to be seen
 * of what can be done with things: with them on their feet, they were at it before it got there.)
 */
export function armUp(
	ai: Mind,
	self: Readonly<FighterState>,
	other: Readonly<FighterState>,
	seen: Seen,
	dist: number,
	props?: Readonly<Props>,
): InputFrame | null {
	if (!offFeet(seen.kind)) return null;
	if (!props || seen.action === ai.armedFor || !self.grounded) return null;
	const { from, within, fancy, over, here, stomp } = FETCH.down;
	const due = ai.showcase && WITH_THINGS.some((k) => !ai.everShown.has(k));
	if (ai.showcase ? !due || dist < SHOW_ARM : dist < over || ai.tick - ai.threwAt < THROW_REST[0]) return null;
	const reach = ai.showcase ? ai.fetchReach : dist < from ? here : within;
	if (ai.hands.nearestLiftable(self, props, reach) < 0) return null;
	ai.armedFor = seen.action;
	// (Near enough to come down on them, it's as likely to do that, or something else: see `whileDown`.)
	if (!due && !ai.rng.chance(dist < stomp.within ? stomp.fancy : fancy)) return null;
	ai.intent = null;
	fetch(ai, self, seen, props, reach);
	return ai.hands.play(self, other, props) ?? NEUTRAL;
}

/**
 * Something to hit them with: kicked at them from where it lies, if it's light and just about lies their way, or
 * picked up. (Showing off, it's whichever of a kick, a swing and a throw is still to be seen.)
 */
export function fetch(
	ai: Mind,
	self: Readonly<FighterState>,
	seen: Seen,
	props: Readonly<Props>,
	reach = ai.fetchReach,
): void {
	const light = ai.hands.nearestKickable(self, seen.pos, props, ai.kickReach);
	const show = ai.showcase ? ai.showcaseLeft : null;
	const coming = offFeet(seen.kind) ? null : seen.pos;
	const wanted = wantedHere(ai, self, props);
	if (wanted) {
		ai.hands.swings = 0;
		ai.hands.covers = 1;
		ai.hands.fetching = wanted.prop;
		return;
	}
	const heavy = ai.hands.nearestLiftable(self, props, reach, show?.includes("swing"), coming);
	const { kick: often } = FETCH;
	const kick = show ? (show.includes("punt") ? 1 : show.includes("swing") || show.includes("fetch") ? 0 : 0.5) : often;
	if (light >= 0 && (heavy < 0 || ai.rng.chance(kick))) {
		ai.hands.kickAt(light);
		return;
	}
	if (show) ai.hands.swings = show.includes("swing") ? 1 : show.includes("fetch") ? 0 : 0.5;
	ai.hands.fetching = heavy;
}

/**
 * Showing off, with a bike still to be slung or a cover still to be held up (see ONLY_WITH): the nearest of whichever
 * that is. With most of what it has shown already, however far off it is; till then, only if it's by.
 */
export function wantedHere(ai: Mind, self: Readonly<FighterState>, props: Readonly<Props>): { prop: number } | null {
	if (!ai.showcase) return null;
	const left = ai.showcaseLeft;
	const within = left.length <= SHOW_FEW.things ? ONLY_WITHIN : ai.fetchReach;
	for (const k of ONLY) {
		if (!left.includes(k)) continue;
		const prop = ai.hands.nearestLiftable(self, props, within, false, null, ONLY_WITH[k]);
		if (prop >= 0) return { prop };
	}
	return null;
}
