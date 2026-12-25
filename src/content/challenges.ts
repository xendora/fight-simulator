import type { RoundStats } from "../progress/tally";
import type { Difficulty } from "./ai";
import { atLeast } from "./levels";

/**
 * Challenges: goals for a round against the AI, in any match, today's fight
 * or the ladder, each with a bronze, a silver and a gold mark. They're there
 * to send a player to the parts of the game they haven't found: the city,
 * the grabs, the strings, the power moves.
 *
 * `measure` reads a round as the player played it; the medal is the highest
 * tier the measure reaches (or, for `lower`, gets down to). The marks go with
 * how long a round is (half a minute or so: `MATCH.damage`): make rounds longer
 * and they all come easier. They're set by counting: over 300 rounds of the AI
 * on normal, a bronze is had in one round in three to one in ten (or it's for
 * something the AI hardly does), so a first match brings five of them, not all.
 */
export interface Challenge {
	id: string;
	name: string;
	/** What to do, with {n} where the tier's number goes (and {s} where a plural's s does). */
	goal: string;
	measure: (r: Readonly<RoundStats>, level: Difficulty) => number;
	tiers: readonly [number, number, number];
	/** Lower is better (a time): 0 or less doesn't count. */
	lower?: boolean;
	/** The tiers are three of the AI's levels (`BY_LEVEL`): the goal names no number. */
	byLevel?: boolean;
}

/** What bronze, silver and gold ask for, where it goes by the AI's level: this one, or any harder. */
const BY_LEVEL: readonly Difficulty[] = ["easy", "normal", "hard"];
/** Done at this level: 1 from easy up, 2 from normal, 3 from hard (and nothing below easy). */
const onLevel = (done: boolean, level: Difficulty) => (done ? BY_LEVEL.filter((l) => atLeast(level, l)).length : 0);

export const CHALLENGES: readonly Challenge[] = [
	{
		id: "throughWalls",
		name: "Urban renewal",
		goal: "Put them through {n} building{s} in one round",
		measure: (r) => r.buildings.length,
		tiers: [2, 3, 4],
	},
	{
		id: "kicksOnly",
		name: "Hands in pockets",
		goal: "Win a round landing nothing but kicks and stomps",
		measure: (r, level) =>
			onLevel(
				r.won && r.blows.kick + r.blows.stomp > 0 && r.hits === r.blows.kick + r.blows.stomp + r.blows.place,
				level,
			),
		tiers: [1, 2, 3],
		byLevel: true,
	},
	{
		id: "cleanHands",
		name: "Clean hands",
		goal: "Win a round breaking 10 pieces of the city, with nobody in the crowd hurt or killed by your hand",
		// (With nothing broken it's no more than winning: nobody's hurt in nearly half of all rounds.)
		measure: (r, level) => onLevel(r.won && r.bystanders + r.injured === 0 && r.chunks >= 10, level),
		tiers: [1, 2, 3],
		byLevel: true,
	},
	{
		id: "perfect",
		name: "Untouchable",
		goal: "Win a round without being touched",
		measure: (r, level) => onLevel(r.perfect, level),
		tiers: [1, 2, 3],
		byLevel: true,
	},
	{
		id: "quickKo",
		name: "Lights out",
		goal: "Knock them out within {n} seconds (normal or harder)",
		measure: (r, level) => (r.ko && atLeast(level, "normal") ? r.seconds : 0),
		tiers: [26, 22, 18],
		lower: true,
	},
	{
		id: "carCrash",
		name: "Special delivery",
		goal: "Finish a round with something thrown or swung",
		measure: (r, level) => onLevel(r.ko && (r.finisher === "thrownProp" || r.finisher === "swing"), level),
		tiers: [1, 2, 3],
		byLevel: true,
	},
	{
		id: "superHurl",
		name: "Express delivery",
		goal: "Land the super hurl, and send them through {n} building{s} in the round",
		measure: (r) => (r.superHurls > 0 ? Math.max(1, r.buildings.length) : 0),
		tiers: [1, 3, 5],
	},
	{
		id: "counters",
		name: "Beat them to it",
		goal: "Land {n} counter-hit{s} in one round",
		measure: (r) => r.counters,
		tiers: [6, 8, 10],
	},
	{
		id: "parries",
		name: "Read like a book",
		goal: "Parry {n} blow{s} in one round",
		measure: (r) => r.parries,
		tiers: [3, 5, 8],
	},
	{
		id: "longCombo",
		name: "Don't let go",
		goal: "Land a combo of {n} hits",
		measure: (r) => r.bestCombo,
		tiers: [8, 10, 12],
	},
	{
		id: "techniques",
		name: "Old school",
		goal: "Land {n} different named techniques in one round",
		measure: (r) => r.techniques.length,
		tiers: [6, 8, 10],
	},
	{
		id: "variety",
		name: "Full repertoire",
		goal: "Land {n} different moves in one round",
		measure: (r) => r.moves.length,
		tiers: [15, 17, 19],
	},
	{
		id: "runUp",
		name: "Run-up",
		goal: "Land a blow off a sprint with {n}% of the run behind it",
		measure: (r) => Math.round(r.runUp * 100),
		tiers: [50, 80, 100],
	},
	{
		id: "slice",
		name: "Sliced and diced",
		goal: "Cut {n} car{s} in two with a tear-through dash in one round",
		measure: (r) => r.sliced,
		tiers: [1, 2, 3],
	},
	{
		id: "stomp",
		name: "Earthquake",
		goal: "Bring down {n} full-power stomp{s} in one round",
		measure: (r) => r.bigStomps,
		tiers: [1, 2, 4],
	},
	{
		id: "air",
		name: "Sky high",
		goal: "Land {n} blow{s} in the air in one round",
		measure: (r) => r.airHits,
		tiers: [2, 5, 9],
	},
	{
		id: "grabs",
		name: "Grappler",
		goal: "Finish grabs {n} different ways in one round",
		measure: (r) => r.finishes.length,
		// (There are many ways now: a throw, a takedown, a hurl, a headbutt, knees, a drive, a leg smash, a plummet...)
		tiers: [3, 4, 6],
	},
	{
		id: "demolition",
		name: "Demolition",
		goal: "Break {n} pieces of the city in one round",
		measure: (r) => r.chunks,
		tiers: [40, 150, 300],
	},
	{
		id: "style",
		name: "Stylish",
		goal: "Reach a style rank of {n} (of 5) in one round",
		measure: (r) => r.bestRank,
		tiers: [3, 4, 5],
	},
	{
		id: "score",
		name: "High scorer",
		goal: "Score {n} in one round",
		measure: (r) => r.score,
		tiers: [8000, 12000, 20000],
	},
];

/** The medal a measure earns: 0 none, 1 bronze, 2 silver, 3 gold. */
export function medalFor(c: Challenge, value: number): number {
	let medal = 0;
	for (const [i, t] of c.tiers.entries()) {
		const reached = c.lower ? value > 0 && value <= t : value >= t;
		if (reached) medal = i + 1;
	}
	return medal;
}

/** Is `value` a better result than `was` for this challenge? */
export function better(c: Challenge, value: number, was: number): boolean {
	if (c.lower) return value > 0 && (was <= 0 || value < was);
	return value > was;
}

/** The goal as it reads for one tier (1 to 3), or for the next one up from a medal. */
export function goalText(c: Challenge, tier: number): string {
	if (c.byLevel) return `${c.goal} (${BY_LEVEL[tier - 1] ?? "hard"} or harder)`;
	return goalOf(c, c.tiers[Math.max(0, Math.min(2, tier - 1))] as number);
}

/** The goal as it reads for so much of it (as one of the player's own asks for: see `src/content/goals.ts`). */
export const goalOf = (c: Challenge, n: number): string =>
	c.goal.replace("{n}", n.toLocaleString("en")).replace("{s}", n === 1 ? "" : "s");

export const MEDALS = ["", "bronze", "silver", "gold"] as const;
