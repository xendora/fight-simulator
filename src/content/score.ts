/**
 * How a fight is scored, as data (see `src/progress/tally.ts`, which counts
 * it from the simulation's events). Nothing here changes the fight: the
 * score only watches it.
 *
 * Points come from damage dealt and from the blows that matter, each times
 * the style multiplier of the moment. Style rises with variety (a blow not
 * landed lately, a counter, a parry, a body put through a building) and falls
 * with repetition, with being hit and with standing about. So the top ranks
 * can't be had by doing one good thing over and over, however well it works.
 */

import { DAMAGE } from "./damage";

/** The style ranks, lowest first (below the first: no rank yet). */
export const RANKS = ["Scrapper", "Bruiser", "Wrecker", "Menace", "Catastrophe"] as const;
export type RankName = (typeof RANKS)[number];

export const SCORE = {
	/** Points for each point of damage dealt. */
	damage: 1,
	/** Each blow that matters, on top of its damage. */
	counter: 120,
	parry: 120,
	guardBreak: 200,
	/** Their strike met with one of your own, and one ducked under. */
	clash: 60,
	slip: 80,
	/** A named technique landing. */
	technique: 80,
	/** A combo of three or more hits ending: this much a hit, and twice its bonus damage. */
	comboHit: 40,
	/** The opponent knocked down. */
	knockdown: 100,
	/** The opponent put through a building's wall, and the most such that pay in a round. */
	building: 400,
	buildingsPaid: 5,
	/** Landing the super hurl. */
	superHurl: 800,
	/** A car or van cut in two by a tear-through dash. */
	slice: 150,
	/** A stomp's blast catching them (power 0.8 or more counts as a big one). */
	stomp: 120,
	bigStomp: 250,
	/** Survival's shades: each one put down, and as much again for each after the first with the same blow. */
	shade: 40,
	/** One of the street's people saved from the other fighter (once for each of them). */
	saved: 200,
	/** The knockout, each second left on the clock at it, and a round won without being touched. */
	knockout: 1000,
	perSecondLeft: 15,
	perfect: 2000,
	/** Winning a round on time. */
	timeWin: 400,
	/** The style multiplier at each rank (the first is no rank at all). */
	multiplier: [1, 1.2, 1.4, 1.7, 2, 2.5],
} as const;

/** How style rises and falls. A rank is `perRank` points of style. */
export const STYLE = {
	perRank: 140,
	max: 140 * RANKS.length + 60,
	/**
	 * A blow that lands, by how many of the last `window` before it were the same one: none, and it's worth a
	 * good deal; the third time round, it costs. (The same window in which a strike
	 * loses its force: see DAMAGE.stale.) One that lands several times, like a flurry, counts once.
	 */
	blow: [32, 8, -8, -18] as const,
	window: DAMAGE.stale.memory,
	/** What the place does to them for you: a wall they're flung into, masonry, a blast. */
	place: 10,
	counter: 22,
	parry: 26,
	guardBreak: 30,
	clash: 12,
	slip: 18,
	/** A named technique, as a fresh blow. */
	technique: 10,
	/** A combo with three or more fresh blows in it, as it ends: this for each of them. */
	comboBlow: 8,
	building: 45,
	superHurl: 70,
	slice: 25,
	stomp: 15,
	thrown: 25,
	/** A shade put down. */
	shade: 8,
	/**
	 * One of the street's people saved; and one killed by this side's own doing, which costs what being hit does. (No
	 * more than once in so many ticks: a stomp that does for ten of them is the one thing done.)
	 */
	saved: 26,
	lost: -30,
	lostRest: 60,
	/** Being hit: this much, and this much more for the heaviest blows. */
	hurt: -30,
	hurtHeavy: -50,
	/** Ticks without gaining style before it drains, and how much it drains a tick after that. */
	idle: 150,
	drain: 0.5,
} as const;

/** The rank for this much style (0: none yet; 1 to 5: `RANKS[n - 1]`). */
export function rankOf(style: number): number {
	return Math.max(0, Math.min(RANKS.length, Math.floor(style / STYLE.perRank)));
}

/** A rank's name (or "" below the first). */
export function rankName(rank: number): string {
	return rank <= 0 ? "" : (RANKS[Math.min(RANKS.length, rank) - 1] ?? "");
}
