/**
 * Goals of the player's own: three at a time, always there to go for in the
 * next fight. One is a little past what they've done lately, one is for the
 * hero they play least, and one is a string they've never landed. Done, a goal
 * pays into the hero's mastery and another takes its place (how they're set
 * and counted: `src/progress/goals.ts`).
 *
 * Challenges are the same for everyone and used up in time. These go by the
 * player's last few rounds, so they're never out of reach, and never done.
 */
export const GOALS = {
	/** What one pays, in points of mastery for whoever it was done as. (A match is worth some 14,000 on normal.) */
	pays: 3000,
	/** Their last so many rounds are what they've done "lately"... */
	lately: 6,
	/** ...and a goal asks for a little more than the best of those but so many (0: than the very best of them). */
	butFor: 2,
	/** Fights a goal stays up for: not done in that many, it makes way for another. */
	stands: 4,
} as const;

/**
 * What a goal can ask for more of: challenges, by id, each with how much past their best of late it asks (`more`), and
 * what it asks of somebody who hasn't played yet, or not to speak of (`from`). In the order they come round in.
 */
export const ASKS: readonly { id: string; more: number; from: number }[] = [
	{ id: "longCombo", more: 1, from: 4 },
	{ id: "variety", more: 1, from: 6 },
	{ id: "score", more: 250, from: 2000 },
	{ id: "counters", more: 1, from: 2 },
	{ id: "techniques", more: 1, from: 3 },
	{ id: "demolition", more: 10, from: 20 },
	{ id: "throughWalls", more: 1, from: 1 },
	{ id: "grabs", more: 1, from: 2 },
	{ id: "parries", more: 1, from: 1 },
	{ id: "air", more: 1, from: 1 },
];
