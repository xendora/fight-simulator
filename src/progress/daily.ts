import type { Difficulty } from "../content/ai";
import { heroes } from "../content/fighters";
import { type Opponent, ROSTER } from "../content/ladder";
import { TWISTS, type Twist } from "../content/twists";
import { Rng } from "../sim/rng";
import { dayNumber, keyOfDay } from "./profile";

/**
 * Today's fight: one round, the same for everyone on a day (UTC). The day
 * picks the hero you play, who you fight and a twist, and the fight's seed
 * comes from it too, so the opponent's dice roll the same for everybody.
 * Only this file reads the day; the simulation only ever gets the seed.
 */
export interface Daily {
	day: string;
	/** Days since the first one (for the share line). */
	number: number;
	seed: number;
	/** The hero you play: their place in the list (0 Kestrel, 1 Basalt, and on). */
	hero: number;
	opponent: Opponent;
	twist: Twist;
}

/** The first of them all. */
const FIRST = dayNumber("2026-12-01");

/**
 * From this Monday on, days are dealt out (`dealt`), so today's fight is never yesterday's again. Those before it
 * stay as they were drawn, a throw of the dice each day: people have shared their results of them.
 */
const DEALT = dayNumber("2027-01-04");

/** The opponents of the day: the ladder's, but never the rival (she's met at the top). */
const FIELD = ROSTER.filter((o) => !o.rival);

/** Those there were for the days that were drawn: Heron came after. */
const DRAWN = FIELD.filter((o) => o.id !== "heron");

/** `size` things in the order they're dealt, `round` by round. */
function shuffled(size: number, round: number, salt: number): number[] {
	const rng = new Rng((round * 2654435761) ^ salt);
	const deck = Array.from({ length: size }, (_, i) => i);
	for (let i = size - 1; i > 0; i--) {
		const j = rng.int(0, i);
		[deck[i], deck[j]] = [deck[j] as number, deck[i] as number];
	}
	return deck;
}

/** Which of `size` things (three or more) comes up at turn `n`: all of them before any again, and never one twice running. */
function dealt(size: number, n: number, salt: number): number {
	const round = Math.floor(n / size);
	const deck = shuffled(size, round, salt);
	// (The first of a round isn't the last of the one before: that changes places with the next.)
	const last = round > 0 ? shuffled(size, round - 1, salt)[size - 1] : -1;
	if (deck[0] === last) [deck[0], deck[1]] = [deck[1] as number, deck[0] as number];
	return deck[n - round * size] as number;
}

/** Today's fight on a day (its UTC key, "2026-12-14"). */
export function dailyFor(day: string): Daily {
	const n = dayNumber(day);
	const fight = { day, number: n - FIRST + 1, seed: 1_000_000 + n };
	const since = n - DEALT;
	if (since < 0) {
		const rng = new Rng((n * 2654435761) ^ 0x9e3779b9);
		const opponent = DRAWN[(n + rng.int(0, DRAWN.length - 1)) % DRAWN.length] as Opponent;
		const twist = n % 3 === 0 ? (TWISTS[0] as Twist) : rng.pick(TWISTS.slice(1));
		return { ...fight, hero: rng.int(0, heroes().length - 1), opponent, twist };
	}
	// (Seven opponents, so everybody comes up once a week. Every third day is a straight fight; the days between go round
	// the twists.)
	const twists = TWISTS.slice(1);
	const turn = since - Math.floor(since / 3) - 1;
	const twist = since % 3 === 0 ? TWISTS[0] : twists[dealt(twists.length, turn, 0x2545f491)];
	return {
		...fight,
		hero: dealt(heroes().length, since, 0x9e3779b9),
		opponent: FIELD[dealt(FIELD.length, since, 0x51ed270b)] as Opponent,
		twist: twist as Twist,
	};
}

/** The days before `day`, oldest first, for the calendar (`count` of them, `day` last). */
export function recentDays(day: string, count: number): string[] {
	const n = dayNumber(day);
	return Array.from({ length: count }, (_, i) => keyOfDay(n - count + 1 + i));
}

/** The line to copy and send to someone. */
export function shareLine(
	d: Daily,
	heroName: string,
	r: { score: number; won: boolean; seconds: number; rank: string },
): string {
	const how = r.won
		? `won in ${Math.floor(r.seconds / 60)}:${String(Math.floor(r.seconds % 60)).padStart(2, "0")}`
		: "lost";
	const rank = r.rank ? ` · ${r.rank}` : "";
	return `Fight Simulator · Day ${d.number} · ${heroName} vs ${d.opponent.name} (${d.twist.name}) · ${r.score.toLocaleString("en")}${rank} · ${how}`;
}

/** The level today's opponent counts as. */
export function dailyLevel(d: Daily): Difficulty {
	return d.opponent.rating;
}
