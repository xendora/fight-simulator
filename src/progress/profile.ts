import type { OwnKind } from "../app";
import { DIFFICULTIES, type Difficulty } from "../content/ai";
import { better, CHALLENGES, medalFor } from "../content/challenges";
import { atLeast } from "../content/levels";
import { FEATS, featTier, masteryLevel, masteryTitle } from "../content/mastery";
import { SUITS, type Suit, type SuitUnlock } from "../content/suits";
import { PLAIN_TERMS } from "../content/terms";
import { MATCH } from "../match";
import type { HabitsSnapshot } from "../sim/ai/fighterAI";
import { type BlockNews, type PlaceRecord, playPlaces, readPlaces } from "./block";
import { type Goals, type GoalUp, goalsNow, playGoals } from "./goals";
import { readSetting, type Store, writeSetting } from "./settings";
import type { RoundStats } from "./tally";

export { browserStore, readSetting, type Store, writeSetting } from "./settings";

/**
 * Everything the game remembers about a player, between visits: records,
 * medals, the days played, suits earned, the ladder, the rival's file. One
 * versioned blob in local storage. It can be lost (a cleared browser, a
 * private window), so nothing in the game depends on it being there, and it
 * can be copied out as a code and pasted into another browser.
 */

export const PROFILE_KEY = "fight.profile";
export const PROFILE_VERSION = 1;
/** Where a kept profile that couldn't be read is put by, as it was, before a new one is written over it. */
export const UNREAD_KEY = "fight.profile.unread";

export interface Records {
	/** Best score in a round, and in a whole fight (a match, today's fight, a ladder run). */
	bestRound: number;
	bestFight: number;
	bestCombo: number;
	hardest: number;
	/** Fastest knockout in seconds (0: none yet). */
	fastestKo: number;
	mostBuildings: number;
	bestRank: number;
	perfects: number;
	/** Everything ever landed: moves, named techniques, full strings, ways of finishing a grab. */
	moves: string[];
	techniques: string[];
	strings: string[];
	finishes: string[];
}

/** Today's fight, on one day: the first try's score, the best, and how many tries. */
export interface DayResult {
	first: number;
	best: number;
	won: boolean;
	tries: number;
}

/**
 * Where the player left off, so that the next visit starts somewhere new, and as whoever they last were: how many
 * fights they've begun (of any kind), how many have taken a turn of the lights, and what they last chose for a match
 * (the heroes by name, "" being nobody yet; for the opponent, the next in the list; `named` is a named opponent chosen
 * instead, by id; and the terms: see `Terms`). The level's the one their next match is at: it follows them, a step up
 * after a win and down after a loss, unless they've turned that off.
 */
export interface LeftOff {
	begun: number;
	lights: number;
	hero: string;
	foe: string;
	named: string;
	level: string;
	follows: boolean;
	place: string;
	light: string;
	twist: string;
	wins: number;
}

export interface Profile {
	v: number;
	last: LeftOff;
	/** Fights against the AI (a match, today's fight, a ladder rung), and won. */
	fights: number;
	wins: number;
	/** Matches by hero and level ("Kestrel:hard"): played and won. */
	byHero: Record<string, { played: number; won: number }>;
	records: Records;
	/** UTC days on which a fight against the AI was finished ("2026-12-14"). */
	played: string[];
	days: Record<string, DayResult>;
	medals: Record<string, { medal: number; best: number }>;
	trials: string[];
	/** The situations done (by id: see SITUATIONS). */
	situations: string[];
	/** Which of the main keys they've used in a fight (by what they do: see `KeyStrip`). */
	tried: string[];
	/** The suit each hero wears (by id). */
	suits: Record<string, string>;
	ladder: { runs: number; best: number; bestScore: number; cleared: number };
	/**
	 * The named opponents they've beaten, in any fight (by id): these they can choose to meet again, and each one's place
	 * on the block is the player's (see `BLOCK`).
	 */
	beaten: string[];
	/** What's been done at each place on the block, by its name. */
	places: Record<string, PlaceRecord>;
	/** Survival: runs, the most waves won in one, its best score, and all the waves won and shades put down. */
	survival: { runs: number; best: number; bestScore: number; waves: number; felled: number };
	/** The rival's file on the player: their habits as last seen, and how often they've met and the player won. */
	rival: { habits: HabitsSnapshot | null; met: number; beaten: number };
	/** Each hero's mastery: all they've scored against the AI (see `MASTERY`). */
	mastery: Record<string, number>;
	/** The tier of each feat reached so far (see `FEATS`). */
	feats: Record<string, number>;
	/** Their own goals: the three up now, and what those to come are set by. */
	goals: Goals;
	totals: {
		rounds: number;
		hits: number;
		damage: number;
		knockouts: number;
		buildings: number;
		chunks: number;
		superHurls: number;
		/** The street's people: killed by their doing, and saved. */
		bystanders: number;
		saved: number;
		parries: number;
	};
}

export function blankProfile(): Profile {
	return {
		v: PROFILE_VERSION,
		last: { begun: 0, lights: 0, hero: "", foe: "", named: "", level: "", follows: true, ...PLAIN_TERMS },
		fights: 0,
		wins: 0,
		byHero: {},
		records: {
			bestRound: 0,
			bestFight: 0,
			bestCombo: 0,
			hardest: 0,
			fastestKo: 0,
			mostBuildings: 0,
			bestRank: 0,
			perfects: 0,
			moves: [],
			techniques: [],
			strings: [],
			finishes: [],
		},
		played: [],
		days: {},
		medals: {},
		trials: [],
		situations: [],
		tried: [],
		suits: {},
		ladder: { runs: 0, best: 0, bestScore: 0, cleared: 0 },
		beaten: [],
		places: {},
		survival: { runs: 0, best: 0, bestScore: 0, waves: 0, felled: 0 },
		rival: { habits: null, met: 0, beaten: 0 },
		mastery: {},
		feats: {},
		goals: { now: {}, past: {}, done: 0, lately: {} },
		totals: {
			rounds: 0,
			hits: 0,
			damage: 0,
			knockouts: 0,
			buildings: 0,
			chunks: 0,
			superHurls: 0,
			bystanders: 0,
			saved: 0,
			parries: 0,
		},
	};
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** `raw` laid over `base`, field by field, keeping only what has the same type as in `base`. */
function overlay<T>(base: T, raw: unknown): T {
	if (Array.isArray(base)) return (Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : base) as T;
	if (!isObj(base)) return (typeof raw === typeof base ? raw : base) as T;
	if (!isObj(raw)) return base;
	const out: Record<string, unknown> = { ...base };
	const empty = Object.keys(base).length === 0;
	for (const [k, v] of Object.entries(raw)) {
		// (Open-ended maps, like `days` or `medals`, are empty in the blank: whatever is in them is kept.)
		if (empty) out[k] = v;
		else if (k in base) out[k] = overlay((base as Record<string, unknown>)[k], v);
	}
	return out as T;
}

/** Is there anything in what was stored to read a profile from? (Cut short, or not a profile at all, there isn't.) */
export function canRead(text: string): boolean {
	try {
		return isObj(JSON.parse(text));
	} catch {
		return false;
	}
}

/** The named opponents, in the order they came when nothing was kept of which had been beaten (see `beatenBefore`). */
const ONCE = ["tinder", "magpie", "bulwark", "clamp", "comet", "rampart", "nightjar"];

/**
 * Whom a profile from then had certainly beaten: as many of them as rungs of the ladder climbed, or waves of survival
 * won, and the last of them, the rival, if she had been anywhere.
 */
const beatenBefore = (p: Readonly<Profile>): string[] => {
	const climbed = Math.max(p.ladder.best, p.survival.best);
	return ONCE.filter((_, i) => i < climbed || (i === ONCE.length - 1 && p.rival.beaten > 0));
};

/** A profile from whatever was stored (anything missing or malformed comes back as new). */
export function readProfile(text: string | null): Profile {
	if (!text) return blankProfile();
	try {
		const raw: unknown = JSON.parse(text);
		const p = overlay(blankProfile(), raw);
		// (The rival's file is all numbers or nothing.)
		if (!isObj(p.rival.habits)) p.rival.habits = null;
		if (!isObj(raw) || !("beaten" in raw)) p.beaten = beatenBefore(p);
		p.places = readPlaces(p.places);
		p.v = PROFILE_VERSION;
		return p;
	} catch {
		return blankProfile();
	}
}

export function loadProfile(store: Store | null): Profile {
	return readProfile(readSetting(store, PROFILE_KEY));
}

/**
 * The seed a visit starts from: the first is 1, and every fight begun since moves it on. (Five at a time: a match's
 * rounds have the seeds after it, so nothing comes round again next visit, and as many visits as there are places a round
 * can start in go through all of them: see `startFor`. By the fights and not the clock: only the keeper reads the date.)
 */
export const visitSeed = (last: Readonly<LeftOff>): number => 1 + 5 * Math.max(0, Math.floor(last.begun));

/**
 * Keep the profile: true if it was. One already there that can't be read is put by first (somebody may yet mend it):
 * if there's no room even for that, nothing is written over it. (Of two, the longer is kept: there's more in it.)
 */
export function saveProfile(store: Store | null, p: Profile): boolean {
	const was = readSetting(store, PROFILE_KEY);
	if (was && !canRead(was)) {
		const kept = readSetting(store, UNREAD_KEY);
		if ((kept === null || kept.length < was.length) && !writeSetting(store, UNREAD_KEY, was)) return false;
	}
	return writeSetting(store, PROFILE_KEY, JSON.stringify(p));
}

/** The profile as a code to copy into another browser. */
export function exportCode(p: Profile): string {
	const bytes = new TextEncoder().encode(JSON.stringify(p));
	let s = "";
	for (const b of bytes) s += String.fromCharCode(b);
	return `FS1.${btoa(s)}`;
}

/** A profile from a code, or null if it isn't one. */
export function importCode(code: string): Profile | null {
	const m = /^FS1\.([A-Za-z0-9+/=]+)$/.exec(code.trim());
	if (!m) return null;
	try {
		const s = atob(m[1] as string);
		const bytes = Uint8Array.from(s, (c) => c.charCodeAt(0));
		const text = new TextDecoder().decode(bytes);
		JSON.parse(text);
		return readProfile(text);
	} catch {
		return null;
	}
}

/** The day, as the calendar has it in UTC ("2026-12-14"): today's fight is the same for everyone. */
export function dayKey(date: Date): string {
	return date.toISOString().slice(0, 10);
}

/** Days since 1 January 1970 (UTC) for a day key. */
export function dayNumber(key: string): number {
	return Math.floor(Date.parse(`${key}T00:00:00Z`) / 86_400_000);
}

export function keyOfDay(n: number): string {
	return new Date(n * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Days played in a row up to today (or yesterday, if today isn't played
 * yet). One day missed is forgiven: the run goes on across it, but two in a
 * row end it. `alive` is false once even today can't save it.
 */
export function streak(played: readonly string[], today: string): { days: number; alive: boolean; today: boolean } {
	const set = new Set(played);
	const t = dayNumber(today);
	const playedToday = set.has(today);
	// Where the run is counted back from: today, or the last day played if that's no more than two days ago
	// (yesterday missed is forgiven; the day before as well is not).
	let at = t;
	while (!set.has(keyOfDay(at)) && at > t - 2) at--;
	if (!set.has(keyOfDay(at))) return { days: 0, alive: false, today: false };
	let days = 0;
	let gap = 0;
	for (let d = at; ; d--) {
		if (set.has(keyOfDay(d))) {
			days++;
			gap = 0;
		} else if (++gap > 1) break;
	}
	return { days, alive: true, today: playedToday };
}

/** A fight against the AI, finished: who played it, against what, and every round. */
export interface FightRecord {
	kind: OwnKind;
	hero: string;
	/** The named opponent it was against (by id), if it was one. */
	foe?: string;
	/** The level the opponent counts as. */
	level: Difficulty;
	/**
	 * A match whose rules the player had bent (see `Terms`). It's a fight like any other but for whatever is compared
	 * with other fights, which it would make easy: it sets no records, wins no medals and does no goals.
	 */
	bent?: boolean;
	rounds: readonly RoundStats[];
	/** Where each of them was fought (by its name among the `STARTS`). */
	places?: readonly string[];
	won: boolean;
	/** The fight's score (its rounds', added). */
	score: number;
}

/** What a fight changed, to tell the player. */
export interface FightNews {
	/** Records broken, as they read ("Best combo: 9 hits"). */
	records: string[];
	/** Medals won or bettered: the challenge and the medal (1 to 3). */
	medals: { id: string; medal: number }[];
	/** Suits newly earned. */
	suits: Suit[];
	/** Moves, techniques and strings landed for the first time ever. */
	firsts: string[];
	/** The hero's mastery, gone up a level (or more) in this fight. */
	mastery?: { hero: string; level: number; title: string };
	/** Feats that have reached a new tier (see `newFeats`). */
	feats: { id: string; tier: number }[];
	/** Goals of their own done in it (each has paid: see `playGoals`). */
	goals: GoalUp[];
	/** Named opponents beaten for the first time (by id): each one's place on the block is the player's from here on. */
	beaten: string[];
	/** What else changed there. */
	block: BlockNews;
}

/** What one fight changed and the next one after it, told together (of a thing bettered in both, the later). */
export function bothNews(first: FightNews, then: FightNews): FightNews {
	const what = (record: string) => record.split(":")[0];
	const again = new Set(then.records.map(what));
	const mastery = then.mastery ?? first.mastery;
	return {
		records: [...first.records.filter((r) => !again.has(what(r))), ...then.records],
		medals: [...first.medals.filter((m) => !then.medals.some((x) => x.id === m.id)), ...then.medals],
		suits: [...first.suits, ...then.suits],
		firsts: [...first.firsts, ...then.firsts],
		...(mastery ? { mastery } : {}),
		feats: [...first.feats.filter((f) => !then.feats.some((x) => x.id === f.id)), ...then.feats],
		goals: [...first.goals, ...then.goals],
		beaten: [...first.beaten, ...then.beaten],
		block: {
			opened: first.block.opened || then.block.opened,
			whole: first.block.whole || then.block.whole,
			held: then.block.held ?? first.block.held,
		},
	};
}

const addAll = (to: string[], from: readonly string[], firsts?: string[], label = (s: string) => s) => {
	for (const x of from) {
		if (to.includes(x)) continue;
		to.push(x);
		firsts?.push(label(x));
	}
};

/** Fold a finished fight into the profile (in place) and say what it changed. */
export function recordFight(p: Profile, f: FightRecord, today: string): FightNews {
	const before = earnedSuits(p);
	const news: FightNews = {
		records: [],
		medals: [],
		suits: [],
		firsts: [],
		feats: [],
		goals: [],
		beaten: [],
		block: { opened: false, whole: false, held: null },
	};
	// (Their goals as they were going into it: some are set by the records this is about to change.)
	p.goals.now = goalsNow(p);
	const r = p.records;
	const brokeOnce = new Set<string>();
	const broke = (label: string) => {
		if (!brokeOnce.has(label)) news.records.push(label);
		brokeOnce.add(label);
	};
	p.fights++;
	if (f.won) p.wins++;
	if (f.won && f.foe) addAll(p.beaten, [f.foe], news.beaten);
	news.block = playPlaces(p, f, news.beaten.length > 0);
	if (f.kind === "match" && !f.bent) {
		const k = `${f.hero}:${f.level}`;
		const h = p.byHero[k] ?? { played: 0, won: 0 };
		h.played++;
		if (f.won) h.won++;
		p.byHero[k] = h;
	}
	if (!p.played.includes(today)) {
		p.played.push(today);
		p.played.sort();
		if (p.played.length > 400) p.played.splice(0, p.played.length - 400);
	}
	// (A first fight sets records without fanfare: there was nothing to beat.)
	const fresh = p.totals.rounds === 0;
	// (A match of five rounds isn't a better fight than one of three for being longer: its best three are what count.)
	const best = f.rounds.map((s) => s.score).sort((a, b) => b - a);
	const score = best.slice(0, MATCH.roundsToWin * 2 - 1).reduce((a, b) => a + b, 0);
	if (score > r.bestFight && !f.bent) {
		if (!fresh) broke(`Best fight score: ${score.toLocaleString("en")}`);
		r.bestFight = score;
	}
	for (const s of f.rounds) {
		p.totals.rounds++;
		p.totals.hits += s.hits;
		p.totals.damage += s.damage;
		p.totals.buildings += s.buildings.length;
		p.totals.chunks += s.chunks;
		p.totals.superHurls += s.superHurls;
		p.totals.bystanders += s.bystanders;
		p.totals.saved += s.saved;
		p.totals.parries += s.parries;
		if (s.ko) p.totals.knockouts++;
		if (s.perfect) r.perfects++;
		addAll(r.moves, s.moves);
		addAll(r.techniques, s.techniques, news.firsts, (t) => `technique:${t}`);
		addAll(r.strings, s.strings, news.firsts, (t) => `string:${t}`);
		addAll(r.finishes, s.finishes);
		if (f.bent) continue;
		if (s.score > r.bestRound) {
			if (!fresh) broke(`Best round score: ${s.score.toLocaleString("en")}`);
			r.bestRound = s.score;
		}
		if (s.bestCombo > r.bestCombo) {
			if (!fresh) broke(`Longest combo: ${s.bestCombo} hits`);
			r.bestCombo = s.bestCombo;
		}
		if (s.hardest > r.hardest) {
			if (!fresh) broke(`Hardest blow: ${Math.round(s.hardest)}`);
			r.hardest = s.hardest;
		}
		if (s.ko && s.seconds > 0 && (r.fastestKo <= 0 || s.seconds < r.fastestKo)) {
			if (!fresh || r.fastestKo > 0) broke(`Fastest knockout: ${s.seconds.toFixed(1)} s`);
			r.fastestKo = s.seconds;
		}
		if (s.buildings.length > r.mostBuildings) {
			if (!fresh) broke(`Most buildings in a round: ${s.buildings.length}`);
			r.mostBuildings = s.buildings.length;
		}
		if (s.bestRank > r.bestRank) {
			if (!fresh) broke(`Highest style rank: ${s.bestRank} of 5`);
			r.bestRank = s.bestRank;
		}
		for (const c of CHALLENGES) {
			const value = c.measure(s, f.level);
			const had = p.medals[c.id] ?? { medal: 0, best: 0 };
			const medal = medalFor(c, value);
			const next = { medal: Math.max(had.medal, medal), best: better(c, value, had.best) ? value : had.best };
			if (next.medal > had.medal) {
				const known = news.medals.find((m) => m.id === c.id);
				if (known) known.medal = next.medal;
				else news.medals.push({ id: c.id, medal: next.medal });
			}
			p.medals[c.id] = next;
		}
	}
	// The hero's mastery: what this fight scored, on top of all before it, and what the goals done in it pay.
	const had = p.mastery[f.hero] ?? 0;
	const was = masteryLevel(had);
	p.mastery[f.hero] = had + Math.max(0, f.score);
	if (!f.bent) news.goals = playGoals(p, f);
	const level = masteryLevel(p.mastery[f.hero] ?? 0);
	if (level > was) news.mastery = { hero: f.hero, level, title: masteryTitle(level) };
	news.suits = earnedSuits(p).filter((s) => !before.includes(s));
	news.feats = newFeats(p);
	return news;
}

/**
 * Feats that have reached a tier they hadn't (each kept as reached, so it's told once). Call after anything that
 * feeds them has been kept.
 */
export function newFeats(p: Profile): { id: string; tier: number }[] {
	const out: { id: string; tier: number }[] = [];
	for (const f of FEATS) {
		const tier = featTier(f, f.count(p));
		if (tier > (p.feats[f.id] ?? 0)) {
			out.push({ id: f.id, tier });
			p.feats[f.id] = tier;
		}
	}
	return out;
}

/** Today's fight, finished: kept as the day's first try (if it was) and its best. */
export function recordDay(p: Profile, day: string, score: number, won: boolean): { first: boolean; best: boolean } {
	const d = p.days[day];
	if (!d) {
		p.days[day] = { first: score, best: score, won, tries: 1 };
		return { first: true, best: true };
	}
	d.tries++;
	d.won = d.won || won;
	const best = score > d.best;
	if (best) d.best = score;
	return { first: false, best };
}

/** Counts the unlock conditions look at. */
function counts(p: Profile) {
	const medals = Object.values(p.medals);
	return {
		medals: medals.filter((m) => m.medal > 0).length,
		golds: medals.filter((m) => m.medal >= 3).length,
		days: p.played.length,
		trials: p.trials.length,
	};
}

/** Has the player done what earns this? */
export function meets(p: Profile, u: SuitUnlock): boolean {
	const c = counts(p);
	switch (u.kind) {
		case "start":
			return true;
		case "medals":
			return c.medals >= u.n;
		case "golds":
			return c.golds >= u.n;
		case "days":
			return c.days >= u.n;
		case "trials":
			return c.trials >= u.n;
		case "ladder":
			// (Someone who cleared it when there were only seven on it keeps what they won.)
			return p.ladder.best >= u.rung || p.ladder.cleared > 0;
		case "mastery":
			return masteryLevel(p.mastery[u.hero] ?? 0) >= u.level;
		case "survival":
			return p.survival.best >= u.waves;
		case "win":
			return DIFFICULTIES.some((l) => atLeast(l, u.level) && (p.byHero[`${u.hero}:${l}`]?.won ?? 0) > 0);
	}
}

/** How far along the player is toward it, as they'd read it ("3 of 5 medals"). */
export function progressToward(p: Profile, u: SuitUnlock): string {
	const c = counts(p);
	switch (u.kind) {
		case "start":
			return "";
		case "medals":
			return `${Math.min(c.medals, u.n)} of ${u.n} challenge medals`;
		case "golds":
			return `${Math.min(c.golds, u.n)} of ${u.n} gold medals`;
		case "days":
			return `${Math.min(c.days, u.n)} of ${u.n} days played`;
		case "trials":
			return `${Math.min(c.trials, u.n)} of ${u.n} combo trials`;
		case "ladder":
			return `reach rung ${u.rung} of the ladder (best so far: ${p.ladder.best})`;
		case "mastery":
			return `${u.hero} to mastery ${u.level} (now ${masteryLevel(p.mastery[u.hero] ?? 0)})`;
		case "survival":
			return `last ${u.waves} waves in survival (best so far: ${p.survival.best})`;
		case "win":
			return `win a match as ${u.hero} on ${u.level} or harder`;
	}
}

/** The suits the player has earned. */
export function earnedSuits(p: Profile): Suit[] {
	return SUITS.filter((s) => meets(p, s.unlock));
}

/** The suit nearest to being earned (the most of its way along; of this hero's, if one's named), to be pointed at. */
export function nextSuit(p: Profile, hero?: string): Suit | null {
	const c = counts(p);
	const share = (u: SuitUnlock): number => {
		switch (u.kind) {
			case "medals":
				return c.medals / u.n;
			case "golds":
				return c.golds / u.n;
			case "days":
				return c.days / u.n;
			case "trials":
				return c.trials / u.n;
			case "ladder":
				return p.ladder.best / u.rung;
			case "mastery":
				return masteryLevel(p.mastery[u.hero] ?? 0) / u.level;
			case "survival":
				return p.survival.best / u.waves;
			default:
				return 0.3;
		}
	};
	const left = SUITS.filter((s) => (!hero || s.hero === hero) && !meets(p, s.unlock));
	left.sort((a, b) => share(b.unlock) - share(a.unlock));
	return left[0] ?? null;
}
