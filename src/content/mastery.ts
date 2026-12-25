import * as maths from "../maths";
import type { Profile } from "../progress/profile";

/**
 * What keeps coming after the first dozen fights: a hero's mastery, and the
 * feats of a whole career. Challenges and their medals come thick and fast at
 * first and then stop (most of them in the first match); these go on.
 */

/**
 * A hero's mastery: everything they've scored against the AI (any fight: a match, today's fight, the ladder,
 * survival) takes them up its levels, each needing more than the last: level k at `points` × k^`curve`. With a
 * match worth some 14,000 points (on normal, for a player about as good as the AI there), that's the first level in
 * the first fight, the tenth some twenty fights in as that hero, the fifteenth (a suit) some thirty-seven, the
 * twentieth some fifty-five.
 */
export const MASTERY = {
	points: 9000,
	curve: 1.5,
	/** What a hero is called from each level on. */
	titles: [
		[1, "Rookie"],
		[5, "Brawler"],
		[10, "Bruiser"],
		[15, "Wrecker"],
		[20, "Headliner"],
		[25, "Legend"],
		[30, "Myth"],
	] as const,
};

/** The points a hero needs for level `k`. */
export const masteryPoints = (k: number): number => Math.round(MASTERY.points * maths.pow(k, MASTERY.curve));

/** The level these points make. */
export function masteryLevel(points: number): number {
	let k = 0;
	while (masteryPoints(k + 1) <= points) k++;
	return k;
}

/** What a hero at this level is called ("" below the first). */
export function masteryTitle(level: number): string {
	let title = "";
	for (const [from, name] of MASTERY.titles) if (level >= from) title = name;
	return title;
}

/**
 * A feat: something done over a whole career, counted from what the profile keeps, in four tiers (I to IV), the
 * last of them a long way off.
 */
export interface Feat {
	id: string;
	name: string;
	/** What it counts, with {n} where the tier's number goes. */
	goal: string;
	tiers: readonly [number, number, number, number];
	count: (p: Readonly<Profile>) => number;
}

export const FEATS: readonly Feat[] = [
	{ id: "victor", name: "Victor", goal: "Win {n} fights", tiers: [10, 50, 150, 500], count: (p) => p.wins },
	{
		id: "knockouts",
		name: "Knockout artist",
		goal: "Knock out {n} opponents",
		tiers: [10, 50, 150, 400],
		count: (p) => p.totals.knockouts,
	},
	{
		id: "wrecker",
		name: "Wrecking crew",
		goal: "Put opponents through {n} buildings",
		tiers: [5, 25, 100, 300],
		count: (p) => p.totals.buildings,
	},
	{
		id: "orbit",
		name: "Into orbit",
		goal: "Land {n} super hurls",
		tiers: [3, 15, 50, 150],
		count: (p) => p.totals.superHurls,
	},
	{
		id: "hands",
		name: "Wall of hands",
		goal: "Parry {n} blows",
		tiers: [25, 150, 500, 1500],
		count: (p) => p.totals.parries,
	},
	{
		id: "untouchable",
		name: "Untouchable",
		goal: "Win {n} rounds without being hit",
		tiers: [1, 5, 20, 50],
		count: (p) => p.records.perfects,
	},
	{
		id: "repertoire",
		name: "Repertoire",
		goal: "Land {n} different strings to their end",
		tiers: [10, 20, 30, 40],
		count: (p) => p.records.strings.length,
	},
	{
		id: "regular",
		name: "Regular",
		goal: "Fight on {n} different days",
		tiers: [3, 7, 30, 100],
		count: (p) => p.played.length,
	},
	{
		id: "climber",
		name: "Climber",
		goal: "Clear the ladder {n} times",
		tiers: [1, 3, 10, 25],
		count: (p) => p.ladder.cleared,
	},
	{
		id: "survivor",
		name: "Last one standing",
		goal: "Last {n} waves in one survival run",
		tiers: [3, 7, 14, 21],
		count: (p) => p.survival.best,
	},
	{
		id: "shades",
		name: "Shade-breaker",
		goal: "Put down {n} shades",
		tiers: [50, 250, 1000, 3000],
		count: (p) => p.survival.felled,
	},
];

/** The tier of a feat a count reaches (0: none yet; 4: all of them). */
export function featTier(f: Feat, n: number): number {
	let t = 0;
	for (const x of f.tiers) if (n >= x) t++;
	return t;
}

export const TIER_NAMES = ["", "I", "II", "III", "IV"] as const;
