import { MATCH } from "../match";
import { STARTS } from "./city";
import { CHOICE_NAMES, type CityLight, type LightChoice, lightChoice, lightWords } from "./lights";
import { TWISTS, type Twist, twistById } from "./twists";

/**
 * The terms of a match, as the player sets them beside whom they fight and at
 * what level: where it is, in what light, by which rules and how many rounds
 * it takes. Left alone, a match is as it always was: somewhere new each
 * round, the lights in turn (a named opponent's own corner and light), the
 * usual rules, best of three. They're kept for the next match, and from one
 * visit to the next.
 */
export interface Terms {
	/** Where every round of it is fought (one of `STARTS`, by the building it's beside), or "": as the rounds come. */
	place: string;
	/** Its light, or "changes": as it comes. */
	light: LightChoice;
	/** Its rules (one of `TWISTS`, by id). */
	twist: string;
	/** Rounds to win it (one of `LENGTHS`). */
	wins: number;
}

/** Best of one, three or five, by the rounds it takes to win. */
export const LENGTHS: readonly { wins: number; name: string }[] = [
	{ wins: 1, name: "One round" },
	{ wins: MATCH.roundsToWin, name: "Best of three" },
	{ wins: 3, name: "Best of five" },
];

export const PLAIN_TERMS: Terms = {
	place: "",
	light: "changes",
	twist: (TWISTS[0] as Twist).id,
	wins: MATCH.roundsToWin,
};

/** Terms as they were kept, or as chosen: whatever isn't there any more is as it's left alone. */
export function readTerms(kept: Readonly<{ place: string; light: string; twist: string; wins: number }>): Terms {
	return {
		place: STARTS.some((s) => s.by === kept.place) ? kept.place : PLAIN_TERMS.place,
		light: lightChoice(kept.light) ?? PLAIN_TERMS.light,
		twist: twistById(kept.twist).id,
		wins: LENGTHS.some((l) => l.wins === kept.wins) ? kept.wins : PLAIN_TERMS.wins,
	};
}

/** Where all of its rounds are (a place in `STARTS`), or null: as they come. */
export function placeOf(t: Readonly<Terms>): number | null {
	const at = STARTS.findIndex((s) => s.by === t.place);
	return at < 0 ? null : at;
}

/** Its light (null: the look's own, an afternoon), or undefined: as it comes. */
export function lightOf(t: Readonly<Terms>): CityLight | null | undefined {
	return t.light === "changes" ? undefined : t.light === "afternoon" ? null : t.light;
}

/** Is a rule of it bent? Then it's for the fun of it: there's nothing to compare it with (see `FightRecord.bent`). */
export const isBent = (t: Readonly<Terms>): boolean => t.twist !== PLAIN_TERMS.twist;

/** What the choices of a light are called here. */
export const lightName = (choice: LightChoice): string => (choice === "changes" ? "as it comes" : CHOICE_NAMES[choice]);

/** The terms in a line: "By the bank · at night · glass jaw · best of five, 90 seconds each". */
export function termsSaid(t: Readonly<Terms>, named: boolean): string {
	const light = lightOf(t);
	const length = (LENGTHS.find((l) => l.wins === t.wins)?.name ?? "").toLowerCase();
	const seconds = twistById(t.twist).roundSeconds ?? MATCH.roundSeconds;
	return [
		t.place ? `By the ${t.place.toLowerCase()}` : named ? "Their own corner first" : "Somewhere new each round",
		light !== undefined ? lightWords(light) : named ? "in their own light" : "the light as it comes",
		isBent(t) ? twistById(t.twist).name.toLowerCase() : "the usual rules",
		`${length}, ${seconds} seconds${t.wins > 1 ? " each" : ""}`,
	].join(" · ");
}
