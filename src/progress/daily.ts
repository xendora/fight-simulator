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

/** Today's fight on a day (its UTC key, "2026-12-14"). */
export function dailyFor(day: string): Daily {
	const n = dayNumber(day);
	const rng = new Rng((n * 2654435761) ^ 0x9e3779b9);
	// (Every day of a week a different opponent from the ladder, the rival never: she's met at the top.)
	const field = ROSTER.filter((o) => !o.rival);
	const opponent = field[(n + rng.int(0, field.length - 1)) % field.length] as Opponent;
	const twist = n % 3 === 0 ? (TWISTS[0] as Twist) : rng.pick(TWISTS.slice(1));
	return {
		day,
		number: n - FIRST + 1,
		seed: 1_000_000 + n,
		// (One draw: with two heroes, the same one either way as when it was a toss of a coin.)
		hero: rng.int(0, heroes().length - 1),
		opponent,
		twist,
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
