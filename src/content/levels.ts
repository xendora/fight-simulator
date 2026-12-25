import { DIFFICULTIES, type Difficulty } from "./ai";

/**
 * The AI's levels as the player meets them: a number each, one to eight, the name of each (which is what medals and
 * suits ask for) and a line on what it's like. In a plain match the level follows the player unless they'd rather it
 * didn't (`LeftOff.follows`): a step up after a match won, a step down after one lost, and never inside one.
 * The numbers they play by are `AI_LEVELS`.
 */
export const LEVEL_NOTE: Readonly<Record<Difficulty, string>> = {
	gentle: "Hardly guards, and lets you get on with it. For your very first fights.",
	easy: "Slow to react, drops its combos. A good place to learn.",
	mild: "Still slow, but it guards more, and hits back now and then.",
	fair: "Guards most of what it sees coming, and carries a combo on.",
	normal: "Blocks, punishes mistakes and uses the city.",
	tough: "Quicker, and it makes you pay for most of your mistakes.",
	hard: "Quick reactions, parries slow strikes, learns your habits fast.",
	savage: "Everything hard does, quicker, and it lets nothing go.",
};

/** Its number, from 1. */
export const levelNumber = (level: Difficulty): number => DIFFICULTIES.indexOf(level) + 1;

/** What whoever plays at it is called, with no name of their own. */
export const atLevel = (level: Difficulty): string => `AI · level ${levelNumber(level)}`;

/** Is this level as good as that one, or better? */
export const atLeast = (level: Difficulty, that: Difficulty): boolean => levelNumber(level) >= levelNumber(that);

/** The next match's level, following the player: one up after a win, one down after a loss (a draw leaves it). */
export function levelAfter(level: Difficulty, won: boolean | null): Difficulty {
	const step = won === null ? 0 : won ? 1 : -1;
	return DIFFICULTIES[levelNumber(level) - 1 + step] ?? level;
}

/** What the result says of it: the level it was, and the one the next match is at. */
export function levelSaid(was: Difficulty, now: Difficulty, won: boolean | null, follows: boolean): string {
	const [a, b] = [levelNumber(was), levelNumber(now)];
	if (b !== a) return `Level ${a}, ${b > a ? "up" : "down"} to ${b}`;
	const end = !follows || won === null ? "" : won ? ", and there's none above it" : ", and there's none below it";
	return `Level ${a}${end}`;
}
