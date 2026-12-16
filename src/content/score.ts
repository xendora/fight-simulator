/**
 * How a fight is scored, as data (see `src/progress/tally.ts`, which counts
 * it from the simulation's events). Nothing here changes the fight: the
 * score only watches it.
 *
 * Points come from damage dealt and from the blows that matter, each times
 * the style multiplier of the moment. Style rises with variety (a move not
 * used lately, a counter, a parry, a body put through a building) and falls
 * with repetition, with being hit and with standing about.
 */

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
	perRank: 100,
	max: 100 * RANKS.length + 60,
	/** A blow that lands. */
	hit: 10,
	/** A move not among the last `window` moves landed. */
	fresh: 22,
	window: 6,
	/** The same move as the last one, again. */
	repeat: -14,
	counter: 22,
	parry: 26,
	guardBreak: 30,
	clash: 12,
	slip: 18,
	technique: 10,
	/** Each hit of a combo of three or more, as it ends. */
	comboHit: 6,
	building: 45,
	superHurl: 70,
	slice: 25,
	stomp: 15,
	thrown: 25,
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
