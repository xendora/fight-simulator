import type { Difficulty } from "./ai";
import { STARTS } from "./city";
import { type Opponent, RIVAL, ROSTER } from "./ladder";
import { levelNumber } from "./levels";
import type { Twist } from "./twists";

/**
 * The block: the places a round can start in (`STARTS`), as a map of who has
 * which. It's what the game's modes have in common. One is home, the player's
 * from the start; each of the others is one of the named opponents' (where
 * their own fights start: `Opponent.corner`), and the player's for good from
 * the first time they beat them, in any kind of fight there is. The last is
 * shut till enough of the rest have been taken.
 *
 * What follows from a profile (who has what, and what to do next) is worked
 * out in src/progress/block.ts; the map itself is src/ui/blockMap.ts.
 */
export const BLOCK = {
	/** The player's own. */
	home: "Kiosk",
	/** How many of the others open the last of them, the rival's. */
	opens: 4,
	/**
	 * The places as they are on the map, a row at a time, the far side of the street first; and where the flag at each
	 * stands: on a roof or in the street, so far east, so far south and so high up (metres). (Each has a plate over it
	 * with its name on, and on a phone held upright there's just the room for the nine of them.)
	 */
	rows: [
		[
			{ by: "Corner shop", flag: [-19, -16.4, 4.6] },
			{ by: "Kiosk", flag: [0, -19.6, 3.1] },
			{ by: "Apartments", flag: [19.6, -15.2, 12.4] },
		],
		[
			{ by: "Bank", flag: [-22, 4, 9.1] },
			{ by: "Newsstand", flag: [-3, 2.9, 0] },
			{ by: "Diner", flag: [20.6, 0, 4.6] },
		],
		[
			{ by: "Offices", flag: [-19.4, 23, 7.6] },
			{ by: "Warehouse", flag: [11.4, 26, 0] },
			{ by: "Rooftop", flag: [20.8, 17, 6.1] },
		],
	],
} as const;

/** A place on the map. */
export interface Place {
	/** What it's called: its name among the `STARTS`. */
	by: string;
	/** Which of the `STARTS` it is. */
	start: number;
	/** Whose it is till they've been beaten (null: it's home). */
	owner: Opponent | null;
	/** Which of the map's rows it's in, and where along that. */
	row: number;
	col: number;
	/** Where its flag stands. */
	flag: readonly [x: number, z: number, up: number];
}

/** All of them, in the map's order. */
export const PLACES: readonly Place[] = BLOCK.rows.flatMap((places, row) =>
	places.map(({ by, flag }, col) => {
		const start = STARTS.findIndex((s) => s.by === by);
		return { by, start, owner: ROSTER.find((o) => o.corner === start) ?? null, row, col, flag };
	}),
);

export const placeBy = (by: string): Place | undefined => PLACES.find((p) => p.by === by);
/** The place that's theirs. */
export const placeOfTheirs = (o: Readonly<Opponent>): Place | undefined => PLACES.find((p) => p.owner?.id === o.id);
export const HOME = placeBy(BLOCK.home) as Place;
export const LAST = placeOfTheirs(RIVAL) as Place;

/** Which of the `STARTS` a night of survival there is spent at: always in the street, as no shade gets up on a roof. */
export const nightAt = ({ start }: Readonly<Place>): number => STARTS[start]?.roof?.gone ?? start;

/** Those that there are more than one of ("the Offices are yours"). */
const MANY: readonly string[] = ["Apartments", "Offices"];
const NUMBERS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight"];

/** So many, in words, to begin a sentence with. */
const count = (n: number) => {
	const word = NUMBERS[n] ?? String(n);
	return word.charAt(0).toUpperCase() + word.slice(1);
};
const is = (place: Readonly<Place>) => (MANY.includes(place.by) ? "are" : "is");
/** (The rival is a "she" wherever she's spoken of; nobody has said of the others.) */
const them = (who: Readonly<Opponent>) => (who.rival ? "her" : "them");

/** What to do next, in a sentence or two (which of them, and about what place: `nextUp`). */
export const NEXT = {
	/** Nothing taken yet: whoever's the gentlest. */
	first: (at: Place, who: Opponent) => `Take the ${at.by} from ${who.name}. They're the gentlest of them.`,
	/** So many more to take before the last one opens. */
	shut: (at: Place, who: Opponent, more: number) =>
		`Next, take the ${at.by} from ${who.name}. ${count(more)} more and the ${LAST.by} opens.`,
	/** It's open, and there are others left besides. */
	open: (at: Place, who: Opponent) =>
		`Next, take the ${at.by} from ${who.name}. The ${LAST.by} is open too, if you'd rather meet ${RIVAL.name}.`,
	/** That one's theirs already, and there are others left. */
	rest: (at: Place, who: Opponent, more: number) =>
		more === 1
			? `Take the ${at.by} from ${who.name}, and the whole block is yours.`
			: `Next, take the ${at.by} from ${who.name}. ${count(more)} more and the whole block is yours.`,
	/** Only that one's left. */
	last: (at: Place, who: Opponent) =>
		`Only the ${at.by} is left. Take it from ${who.name}, and the whole block is yours.`,
	/** They've all been taken: somebody is always after having theirs back, on a harder level than they lost it on. */
	again: (at: Place, who: Opponent, level: Difficulty) =>
		`The whole block is yours. ${who.name} wants the ${at.by} back, on level ${levelNumber(level)}.`,
	/** Every one has been held on every level there is. (`best`: the least of their best rounds; empty, it has none.) */
	best: (at: Place, best: string) =>
		`The whole block is yours, on every level there is. ${
			best ? `Your lowest best round is at the ${at.by}: beat ${best}.` : `You've no best round at the ${at.by} yet.`
		}`,
	/** Today's fight hasn't been fought. */
	today: (at: Place, who: Opponent) =>
		`First, today's fight: ${who.name}, at the ${at.by}. Your first try is the one that's kept.`,
} as const;

/** The same in a few words, for the title (but for today's fight, which it speaks of itself). */
export const BRIEF = {
	take: (at: Place, who: Opponent, taken: number) =>
		`${who.name}, at the ${at.by} · ${taken > 0 ? taken : "none"} of ${ROSTER.length} places taken`,
	again: (at: Place, who: Opponent) => `All yours · ${who.name} wants the ${at.by} back`,
	best: (at: Place, best: string) =>
		`All yours · ${best ? "your lowest best round is" : "no best round yet"} at the ${at.by}`,
} as const;

/** What's said of a place that's picked: whose it is, and of the last while it's shut. */
export const HELD = {
	home: "Yours from the start.",
	theirs: (who: Opponent) => `${who.name} has it. Beat ${them(who)}, here or in any other fight, and it's yours.`,
	shut: (who: Opponent, more: number) =>
		`${who.name} has it. It's shut till you've taken ${NUMBERS[BLOCK.opens]} of the others: ${NUMBERS[more] ?? more} to go.`,
	again: (who: Opponent, level: Difficulty) => `Yours. ${who.name} wants it back, on level ${levelNumber(level)}.`,
	/** Beaten on every level there is. */
	settled: (who: Opponent) => `Yours, on every level there is. ${who.name} would still like it back.`,
} as const;

/** And what there is to do there, besides fighting for it. */
export const THERE = {
	/** Any of the player's own. */
	night: "Survival can be spent here: one wave after another, for as long as you last.",
	/** One up on a roof (see `nightAt`). */
	yard: "Survival can be spent here, down in the yard: shades don't climb.",
	/** Today's fight, till it's been fought. */
	today: (hero: string, twist: Readonly<Twist>) =>
		`Today's fight is here: one round as ${hero}, ${twist.name.toLowerCase()}. ${twist.line}`,
} as const;

/** What the map leads to that isn't at any one place. */
export const ALSO = `The ladder is all ${NUMBERS[ROSTER.length]} of them, one after another, on one life. Survival is wave after wave of them, at a place of yours.`;

/** What the result of a fight says of it. */
export const TOLD = {
	/** Somebody beaten for the first time: their place is the player's. */
	taken: (at: Place, who: Opponent) =>
		`Beaten · ${who.name}: the ${at.by} ${is(at)} yours, and you can meet ${them(who)} in a match, too`,
	/** With that, the last of them's open. */
	opens: `The ${LAST.by} is open · ${RIVAL.name} is waiting there`,
	/** Or there's none left to take. */
	whole: "The whole block is yours",
	/** One that was theirs already, held on a harder level. */
	held: (at: Place, level: Difficulty) => `The ${at.by} · held on level ${levelNumber(level)}`,
	/** A fight for a place that wasn't won: it's whoever's it was. */
	kept: (at: Place, who: Opponent) => `${who.name} keeps the ${at.by}`,
	/** (Nothing that's been taken is ever lost again.) */
	still: (at: Place) => `The ${at.by} ${is(at)} still yours`,
} as const;
