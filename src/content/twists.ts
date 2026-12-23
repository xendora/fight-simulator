/**
 * Twists: one rule of a fight bent, for today's fight, or for a match the
 * player has set up so (see `terms.ts`). Each only sets rules the simulation
 * already has (`Rules`) and the round's length, so the AI still knows how to
 * fight in it, and nothing about who is solid changes.
 */
export interface Twist {
	id: string;
	name: string;
	line: string;
	/** The super meter is always full, for both of them, whatever they spend. */
	freeSuper?: boolean;
	/** Every blow does this share of its usual damage (in a match: `MATCH.damage`). */
	damageScale?: number;
	/** Seconds in the round. */
	roundSeconds?: number;
}

export const TWISTS: readonly Twist[] = [
	{ id: "straight", name: "Straight fight", line: "No tricks: the usual rules." },
	{ id: "fullMeter", name: "Full meter", line: "The super bar is always full, for both of you.", freeSuper: true },
	// (About as long as a round is anyway: half of them go to the clock.)
	{ id: "shortFuse", name: "Short fuse", line: "Twenty-five seconds on the clock.", roundSeconds: 25 },
	{ id: "glassJaw", name: "Glass jaw", line: "Every blow does half as much again.", damageScale: 1.5 },
	{
		id: "longHaul",
		name: "Long haul",
		line: "Blows do two thirds as much, and the round runs two minutes.",
		damageScale: 0.66,
		roundSeconds: 120,
	},
];

export function twistById(id: string | undefined): Twist {
	return TWISTS.find((t) => t.id === id) ?? (TWISTS[0] as Twist);
}
