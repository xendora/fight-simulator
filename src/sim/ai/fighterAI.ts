import { Mind } from "./mind";

/** What anybody may see of it. The rest is for the AI's own files (see `Mind`), and stays with them unless it's put here. */
type Open =
	| "level"
	| "habits"
	| "doing"
	| "setDifficulty"
	| "showcase"
	| "shownSoFar"
	| "showcaseLeft"
	| "resume"
	| "turnsTaken"
	| "think";

/**
 * The AI opponent. It plays through the same controller a person does:
 * every tick it returns the buttons and stick it's pressing.
 *
 * - It sees the opponent late (by difficulty), so it reacts like a person:
 *   slow wind-ups can be parried or dodged on reaction, quick jabs can't.
 * - Every few ticks in open play it weighs its options (strings, grabs,
 *   charged strikes, stomps, pounces, throwing things, moving about) and
 *   picks one, loosely, so it isn't predictable.
 * - It learns the opponent's habits and leans against them: more grabs
 *   against a blocker, more parries against heavy hitters.
 * - It uses the place: it drives the opponent into walls and cars, and
 *   gets out of corners.
 */
export interface FighterAI extends Pick<Mind, Open> {}
export const FighterAI: new (...its: ConstructorParameters<typeof Mind>) => FighterAI = Mind;
