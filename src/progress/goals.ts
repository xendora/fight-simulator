import type { Difficulty } from "../content/ai";
import { CHALLENGES, type Challenge, goalOf } from "../content/challenges";
import { type FighterDef, heroes } from "../content/fighters";
import { ASKS, GOALS } from "../content/goals";
import type { Profile } from "./profile";
import { FULL_STRINGS, fullStringsFor, type RoundStats } from "./tally";

/**
 * The three goals the player has up (see `GOALS`), as plain rules over the
 * profile: which they are, whether a round does one, and what comes next.
 * Nothing here is by chance: the same profile always has the same goals, so
 * they can be worked out again wherever they're shown, and two tabs agree.
 */
export type GoalKind = "past" | "least" | "string";
export const GOAL_KINDS: readonly GoalKind[] = ["past", "least", "string"];

export interface Goal {
	/** What's asked: a challenge's id and how much of it, or a string's presses (and then `n` is 1). */
	what: string;
	n: number;
	/** The hero it's to be done as ("" for any). */
	hero: string;
	/** Fights it's been up for. */
	fights: number;
}

/** What the profile keeps of them. */
export interface Goals {
	/** The three up now, by kind. */
	now: Record<string, Goal>;
	/** How many of each kind have come and gone: whose turn it is goes by that. */
	past: Record<string, number>;
	/** How many they've done. */
	done: number;
	/** What their last few rounds came to, for everything a goal can ask more of (`ASKS`). */
	lately: Record<string, number[]>;
}

const challenge = (id: string): Challenge | undefined => CHALLENGES.find((c) => c.id === id);

/** Can this goal still be done? (Kept as it should be, with what it asks for and whoever it's for still in the game.) */
function stands(g: Readonly<Goal> | undefined): g is Goal {
	if (!g || typeof g.what !== "string" || !(g.n > 0) || !(g.fights >= 0)) return false;
	if (g.hero !== "" && !heroes().some((h) => h.name === g.hero)) return false;
	return isString(g) || challenge(g.what) !== undefined;
}

/** Is it a string that's asked for? (If not it's a challenge, as every goal is once there are no strings left.) */
const isString = (g: Readonly<Goal>): boolean => FULL_STRINGS.some((p) => p.inputs === g.what);

/** One of the goals up, and which of the three it is. */
export interface GoalUp {
	kind: GoalKind;
	goal: Goal;
}

/** The three up now, any that's missing set. */
export function goalsNow(p: Readonly<Profile>): Record<GoalKind, Goal> {
	const mine = p.last.hero || (heroes()[0] as FighterDef).name;
	const now: Partial<Record<GoalKind, Goal>> = {};
	for (const kind of GOAL_KINDS) {
		const g = p.goals.now[kind];
		now[kind] = stands(g) ? g : fresh(p, kind, mine, now);
	}
	return now as Record<GoalKind, Goal>;
}

/** A challenge's last few measures (0 in any round it wasn't done in at all). */
function lately(p: Readonly<Profile>, id: string): number[] {
	const kept: unknown = p.goals.lately[id];
	return Array.isArray(kept) ? kept.filter((x) => typeof x === "number" && Number.isFinite(x)) : [];
}

const median = (a: readonly number[]): number => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;

/** The hero they've done least as (by mastery), `mine` left out: whoever they are now. */
export function leastPlayed(p: Readonly<Profile>, mine: string): string {
	const others = heroes().filter((h) => h.name !== mine);
	return others.reduce((a, b) => ((p.mastery[b.name] ?? 0) < (p.mastery[a.name] ?? 0) ? b : a)).name;
}

/** A new goal of this kind: not what the last one asked for, nor what either of the others up does. */
function fresh(p: Readonly<Profile>, kind: GoalKind, mine: string, up: Partial<Record<GoalKind, Goal>>): Goal {
	const taken = new Set([p.goals.now[kind], ...Object.values(up)].map((g) => g?.what));
	const turn = p.goals.past[kind] || 0;
	if (kind === "string") {
		const next = neverLanded(p, mine).filter((s) => !taken.has(s.what));
		const s = next[turn % Math.max(1, Math.min(next.length, NEXT_FEW))];
		if (s) return { ...s, n: 1, fights: 0 };
	}
	// (Each goes round everything there is to ask, half the way round from the other.)
	const from = (turn + (kind === "least" ? ASKS.length / 2 : 0)) % ASKS.length;
	const ask = [...ASKS.slice(from), ...ASKS].find((a) => !taken.has(a.id)) as (typeof ASKS)[number];
	const did = lately(p, ask.id);
	// (As somebody they hardly play, what they usually do is enough to ask.)
	if (kind === "least") {
		const usual = Math.floor(median(did) / ask.more) * ask.more;
		return { what: ask.id, n: Math.max(ask.from, usual), hero: leastPlayed(p, mine), fights: 0 };
	}
	const good = [...did].sort((x, y) => y - x)[GOALS.butFor] ?? 0;
	const past = Math.ceil((good + ask.more) / ask.more) * ask.more;
	return { what: ask.id, n: Math.max(ask.from, past), hero: "", fights: 0 };
}

/** Of the strings never landed, a new goal is one of the next few in the move list's order. */
const NEXT_FEW = 5;

/**
 * Every string they've never landed to its end, and who it's to be done as ("": anybody can): the ones they can do
 * as who they are now first, then the other heroes' own.
 */
export function neverLanded(p: Readonly<Profile>, mine: string): { what: string; hero: string }[] {
	const cast = heroes();
	const left = [...new Set(FULL_STRINGS.map((s) => s.inputs))].filter((s) => !p.records.strings.includes(s));
	const whose = left.map((what) => {
		const can = cast.filter((h) => fullStringsFor(h.moveset).some((s) => s.inputs === what)).map((h) => h.name);
		return { what, hero: can.length === cast.length ? "" : can.includes(mine) ? mine : (can[0] ?? "") };
	});
	const theirs = (s: { hero: string }) => s.hero === "" || s.hero === mine;
	return [...whose.filter(theirs), ...whose.filter((s) => !theirs(s))];
}

/** Does this round do it, played as this hero against that level? */
export function doesGoal(g: Readonly<Goal>, s: Readonly<RoundStats>, hero: string, level: Difficulty): boolean {
	if (g.hero !== "" && g.hero !== hero) return false;
	if (isString(g)) return s.strings.includes(g.what);
	return (challenge(g.what)?.measure(s, level) ?? 0) >= g.n;
}

/**
 * A fight's rounds, counted for the goals that were up for it: those it did, which are paid for and have others in
 * their place; those that have been up long enough make way; and what its rounds came to is what they've done lately.
 */
export function playGoals(p: Profile, f: { hero: string; level: Difficulty; rounds: readonly RoundStats[] }): GoalUp[] {
	const up = goalsNow(p);
	const done = GOAL_KINDS.filter((k) => f.rounds.some((s) => doesGoal(up[k], s, f.hero, f.level)));
	for (const { id } of ASKS) {
		const c = challenge(id);
		if (c) p.goals.lately[id] = [...lately(p, id), ...f.rounds.map((s) => c.measure(s, f.level))].slice(-GOALS.lately);
	}
	// (What stays up is put back first, so that nothing new asks for the same.)
	const stay = GOAL_KINDS.filter((k) => !done.includes(k) && up[k].fights + 1 < GOALS.stands);
	const now: Partial<Record<GoalKind, Goal>> = {};
	for (const k of stay) now[k] = { ...up[k], fights: up[k].fights + 1 };
	p.goals.now = up;
	for (const k of GOAL_KINDS) {
		if (now[k]) continue;
		p.goals.past[k] = (p.goals.past[k] || 0) + 1;
		now[k] = fresh(p, k, f.hero, now);
	}
	p.goals.now = now as Record<GoalKind, Goal>;
	p.goals.done += done.length;
	p.mastery[f.hero] = (p.mastery[f.hero] ?? 0) + done.length * GOALS.pays;
	return done.map((kind) => ({ kind, goal: up[kind] }));
}

/** What a goal asks for, in words. `keys` writes out a string's presses (as whatever's in the player's hands: `keysOf`). */
export function goalWords(g: Readonly<Goal>, keys: (inputs: string) => string): string {
	const c = challenge(g.what);
	const what = c ? goalOf(c, g.n) : `Land the whole of ${keys(g.what)}`;
	return g.hero === "" ? what : `As ${g.hero}: ${what.charAt(0).toLowerCase()}${what.slice(1)}`;
}
