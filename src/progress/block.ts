import { DIFFICULTIES, type Difficulty } from "../content/ai";
import { BLOCK, BRIEF, HOME, LAST, NEXT, PLACES, type Place, placeBy, placeOfTheirs } from "../content/block";
import { CHALLENGES, medalFor } from "../content/challenges";
import { type Opponent, opponentById, ROSTER } from "../content/ladder";
import { levelNumber } from "../content/levels";
import type { Daily } from "./daily";
import type { FightRecord, Profile } from "./profile";

/**
 * The block as it stands with a player (see `BLOCK`), as plain rules over
 * the profile: whose each place is, what's been done there, and the one thing
 * that's next. Whose a place is goes by `Profile.beaten` and nothing else, so
 * every way of beating somebody takes theirs, and none is ever lost again.
 */

/** What the profile keeps of a place, by its name. */
export interface PlaceRecord {
	/** The best round fought there. */
	best: number;
	/** The best medal won there at each challenge (by its id: 1 to 3). */
	medals: Record<string, number>;
	/** The most waves won in a night of survival there. */
	waves: number;
	/** The levels whoever's place it is has been beaten on, wherever that was. */
	levels: string[];
}

const blankPlace = (): PlaceRecord => ({ best: 0, medals: {}, waves: 0, levels: [] });

/** What there is to read of what was kept of them (anything that isn't a place, or can't be so, is left out). */
export function readPlaces(raw: unknown): Record<string, PlaceRecord> {
	const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
	const some = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? Math.floor(x) : 0);
	const places: Record<string, PlaceRecord> = {};
	if (!isObj(raw)) return places;
	for (const { by } of PLACES) {
		const kept = raw[by];
		if (!isObj(kept)) continue;
		const medals = Object.entries(isObj(kept.medals) ? kept.medals : {})
			.map(([id, medal]) => [id, Math.min(3, some(medal))] as const)
			.filter(([, medal]) => medal > 0);
		places[by] = {
			best: some(kept.best),
			medals: Object.fromEntries(medals),
			waves: some(kept.waves),
			levels: DIFFICULTIES.filter((d) => Array.isArray(kept.levels) && kept.levels.includes(d)),
		};
	}
	return places;
}

/** What's been done at a place (nothing yet, if there's nothing kept of it). */
export const placeRecord = (p: Readonly<Profile>, place: Readonly<Place>): Readonly<PlaceRecord> =>
	p.places[place.by] ?? blankPlace();

const recordOf = (p: Profile, place: Readonly<Place>): PlaceRecord => {
	p.places[place.by] ??= blankPlace();
	return p.places[place.by] as PlaceRecord;
};

/** Is it the player's? */
export const isHeld = (p: Readonly<Profile>, place: Readonly<Place>): boolean =>
	!place.owner || p.beaten.includes(place.owner.id);

/** How many of the others' places are the player's. */
const taken = (p: Readonly<Profile>): number => PLACES.filter((x) => x.owner && isHeld(p, x)).length;

/** How many more have to be taken before this one can be fought for (0: it's open, as all but the last always are). */
export const toOpen = (p: Readonly<Profile>, place: Readonly<Place>): number =>
	place !== LAST || isHeld(p, LAST) ? 0 : Math.max(0, BLOCK.opens - taken(p));

/**
 * The levels its owner's been beaten on, from the bottom. (One who had been before this was kept was on their own, as
 * far as anybody knows.)
 */
export function wonOn(p: Readonly<Profile>, place: Readonly<Place>): Difficulty[] {
	const { levels } = placeRecord(p, place);
	const kept = DIFFICULTIES.filter((d) => levels.includes(d));
	return kept.length === 0 && place.owner && isHeld(p, place) ? [place.owner.rating] : kept;
}

/**
 * The level whoever had a place wants it back on: a step up from the hardest they've been beaten on, and never under
 * their own (null: there's none left, or it was nobody's).
 */
export function backOn(p: Readonly<Profile>, place: Readonly<Place>): Difficulty | null {
	if (!place.owner || !isHeld(p, place)) return null;
	const hardest = wonOn(p, place).at(-1);
	const next = DIFFICULTIES[hardest ? levelNumber(hardest) : 0];
	if (!next) return null;
	return levelNumber(next) < levelNumber(place.owner.rating) ? place.owner.rating : next;
}

/** The level a fight for a place is on, where it isn't its owner's own (null: it is): the one they want it back on. */
export const fightOn = (p: Readonly<Profile>, place: Readonly<Place>): Difficulty | null =>
	place.owner && isHeld(p, place) ? (backOn(p, place) ?? DIFFICULTIES.at(-1) ?? null) : null;

/** Where whoever today's fight is against can be met, till it's been fought (null: it has been). */
export function todaysPlace(p: Readonly<Profile>, daily: Readonly<Daily>): Place | null {
	return p.days[daily.day] ? null : (placeOfTheirs(daily.opponent) ?? HOME);
}

/** A night of survival at a place, as far as it's got: the most waves won there. */
export function recordNight(p: Profile, by: string, waves: number): void {
	const place = placeBy(by);
	if (!place) return;
	const r = recordOf(p, place);
	r.waves = Math.max(r.waves, waves);
}

/** What's next: what kind of thing it is, the place it's about, and how it's put (`brief`: in a few words). */
export interface NextUp {
	what: "take" | "today" | "again" | "best";
	place: Place;
	said: string;
	brief: string;
}

/**
 * The one thing that's next, whatever the player has done. From their second day on, today's fight till it's been
 * fought (with no `daily`, what's next after that). Otherwise the gentlest of those who still have theirs (the ladder's
 * order), the last of them when there's nobody else. And with all of it taken, whoever wants theirs back on the lowest
 * level; or, when nobody's left who does, the place where the player's best is the least.
 */
export function nextUp(p: Readonly<Profile>, daily: Readonly<Daily> | null): NextUp {
	const today = daily && todaysPlace(p, daily);
	if (today && p.played.some((day) => day < daily.day))
		return { ...nextUp(p, null), what: "today", place: today, said: NEXT.today(today, daily.opponent) };

	const theirs = ROSTER.map((o) => placeOfTheirs(o)).filter((x): x is Place => x !== undefined);
	const left = theirs.filter((x) => !isHeld(p, x));
	const at = left.find((x) => x !== LAST) ?? left[0];
	if (at) {
		const who = at.owner as Opponent;
		const more = toOpen(p, LAST);
		const said =
			left.length === theirs.length
				? NEXT.first(at, who)
				: at === LAST
					? NEXT.last(at, who)
					: isHeld(p, LAST)
						? NEXT.rest(at, who, left.length)
						: more > 0
							? NEXT.shut(at, who, more)
							: NEXT.open(at, who);
		return { what: "take", place: at, said, brief: BRIEF.take(at, who, taken(p)) };
	}

	const wanted = theirs
		.map((place) => ({ place, level: backOn(p, place) }))
		.filter((x): x is { place: Place; level: Difficulty } => x.level !== null)
		.sort((a, b) => levelNumber(a.level) - levelNumber(b.level))[0];
	if (wanted) {
		const { place, level } = wanted;
		const who = place.owner as Opponent;
		return { what: "again", place, said: NEXT.again(place, who, level), brief: BRIEF.again(place, who) };
	}
	const place = theirs.reduce((a, b) => (placeRecord(p, b).best < placeRecord(p, a).best ? b : a));
	const { best } = placeRecord(p, place);
	const least = best > 0 ? best.toLocaleString("en") : "";
	return { what: "best", place, said: NEXT.best(place, least), brief: BRIEF.best(place, least) };
}

/** What a fight changed on the block, to tell the player. */
export interface BlockNews {
	/** The last place opened with it. */
	opened: boolean;
	/** There's none left to take after it. */
	whole: boolean;
	/** One that was theirs already, held on a level it hadn't been (null: none was). */
	held: { place: string; level: Difficulty } | null;
}

/**
 * Fold a finished fight into what's kept of the places, once whoever was beaten in it has gone down as that (`first`:
 * for the first time). A round counts for wherever it was fought, whatever kind of fight it was in.
 */
export function playPlaces(p: Profile, f: FightRecord, first: boolean): BlockNews {
	const news: BlockNews = {
		opened: first && !isHeld(p, LAST) && taken(p) === BLOCK.opens,
		whole: first && PLACES.every((x) => isHeld(p, x)),
		held: null,
	};
	if (f.bent) return news;
	for (const [i, round] of f.rounds.entries()) {
		const place = placeBy(f.places?.[i] ?? "");
		if (!place) continue;
		const r = recordOf(p, place);
		r.best = Math.max(r.best, round.score);
		for (const c of CHALLENGES) {
			const medal = medalFor(c, c.measure(round, f.level));
			if (medal > (r.medals[c.id] ?? 0)) r.medals[c.id] = medal;
		}
	}
	const theirs = f.won && f.foe ? opponentById(f.foe) : undefined;
	const place = theirs && placeOfTheirs(theirs);
	if (!place) return news;
	const was = first ? [] : wonOn(p, place);
	recordOf(p, place).levels = DIFFICULTIES.filter((d) => d === f.level || was.includes(d));
	const hardest = was.at(-1);
	if (hardest && levelNumber(f.level) > levelNumber(hardest)) news.held = { place: place.by, level: f.level };
	return news;
}
