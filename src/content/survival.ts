import { AI_LEVELS, type AiLevel, type Difficulty } from "./ai";
import { type Opponent, ROSTER } from "./ladder";

/**
 * Survival: one fight after another for as long as the player lasts. Each
 * wave is one round against a named opponent (round the ladder's seven, in
 * order, and round again), each fighting their own way but as well as the
 * wave says (`SURVIVAL.levels`), who calls up their shades as it starts
 * and again whenever most of them are down: shadows of a fighter, as in the
 * movie Ash and Gold, that run at the player and must be fought through.
 * Here their blows land (see `Rules.shades`), and two more kinds come with
 * them as the waves go on: one that stands off and throws, and a big one
 * that charges. The player's health carries from wave to wave, with some
 * given back after each. Times in seconds.
 */
export const SURVIVAL = {
	/** Of the player's whole health, this much is given back after a wave won. */
	heal: 0.5,
	/** How well they fight: from the first wave as easy, from the fifth as normal, from the eleventh as hard. */
	levels: { normal: 5, hard: 11 },
	/** Shades to a call: so many in the first wave, so many more each wave after it, and no more than this. */
	shades: { first: 3, more: 1, most: 10 },
	/** Of those, so many throw their fire and so many are the big ones: from this wave on, one, and another every so many waves. */
	slingers: { from: 2, each: 4, most: 3 },
	brutes: { from: 3, each: 5, most: 3 },
	/** The first call (after the round starts), and how long between calls. */
	call: { first: 1.5, every: 10 },
	/**
	 * A shade's blow: its damage (units of X) in the first time round the seven, and so much more each time round
	 * after it; and how long it holds the player up (ticks).
	 */
	blow: { damage: 0.35, lap: 0.1, stun: 8 },
} as const;

/** One wave: whom it's against (at what level), and their shades. */
export interface Wave {
	/** The wave's number, from 1. */
	n: number;
	opponent: Opponent;
	/** How many times round the seven it is (0: the first time). */
	lap: number;
	/** Shades to a call (so many of them slingers, so many brutes: see `ShadeKind`), and the damage of a claw's blow. */
	shades: number;
	slingers: number;
	brutes: number;
	blow: number;
}

/** So many of a kind to a call, by the wave. */
const kindOf = (k: Readonly<{ from: number; each: number; most: number }>, n: number) =>
	n < k.from ? 0 : Math.min(k.most, 1 + Math.floor((n - k.from) / k.each));

/**
 * The `n`th wave (from 1): its opponent fights their own way (their style and signature kept), as well as the wave
 * says.
 */
export function waveOf(n: number): Wave {
	const i = Math.max(0, n - 1);
	const lap = Math.floor(i / ROSTER.length);
	const base = ROSTER[i % ROSTER.length] as Opponent;
	const rating: Difficulty = n >= SURVIVAL.levels.hard ? "hard" : n >= SURVIVAL.levels.normal ? "normal" : "easy";
	const level: AiLevel = {
		...AI_LEVELS[rating],
		...(base.level.style ? { style: base.level.style } : {}),
		...(base.level.signature ? { signature: base.level.signature } : {}),
	};
	const opponent: Opponent = { ...base, level, rating };
	return {
		n,
		opponent,
		lap,
		shades: Math.min(SURVIVAL.shades.most, SURVIVAL.shades.first + SURVIVAL.shades.more * i),
		slingers: kindOf(SURVIVAL.slingers, n),
		brutes: kindOf(SURVIVAL.brutes, n),
		blow: SURVIVAL.blow.damage + SURVIVAL.blow.lap * lap,
	};
}
