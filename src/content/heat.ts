/**
 * How a fight builds, as data. Its heat is one number, from 0 (the first
 * blow) to 1 (both of them nearly done). The hotter it is, the more every
 * blow does to the street round them: first dust blown out from under their
 * feet, then the ground lit up by it, then stones jumping, and under a heavy
 * one the paving cracking; and the heavier it sounds. So the last blow of a
 * fight looks nothing like the first. It never changes what a blow does: it's
 * only to look at and to hear (see `Heat` in src/heat.ts).
 */
export const HEAT = {
	/** What it's made of: the share of their health the worse off of the two has lost, and the other. */
	worse: 0.75,
	better: 0.25,
	/** A match's later rounds start out hotter, each by this much. */
	round: 0.15,
	/** How fast it gets there, and how fast it goes down again when someone is given their health back, in training (1/s). */
	rise: 1.6,
	fall: 0.4,
	/** How hot it has to be for each of these to start (all of it there is, at 1). */
	from: { dust: 0.08, light: 0.25, stones: 0.4, cracks: 0.55, sound: 0.2 },
	/** What the lightest blow has of each, next to the heaviest. */
	least: 0.35,
	/** A blow on a guard, next to one that lands. */
	blocked: 0.5,
	/** The paving cracks only under a blow this heavy (0..1). */
	heavy: 0.55,
	/** A body struck in the air moves less of what's on the ground, the higher it is: nothing from this far up (metres). */
	above: 2.5,
} as const;

/**
 * The light a blow throws on the ground and on the two of them (see
 * `BlowLight`), in the colour of whoever struck it: how bright at most, how
 * far it reaches and how it falls off, how high off the ground it is, and
 * how far out from between them toward the camera (metres), so that it's on
 * the side that's seen and never inside anyone.
 *
 * It must never strobe: however fast the blows come, it flares up no more
 * than once every `rest` seconds (real ones), twice a second at the most; in
 * between, they only keep the ground lit. The picture's negative, in a
 * duel (see src/render/impact.ts), is a flash of its own, so after one of
 * those it waits longer (`afterDark`). And indoors, where pale walls all
 * round throw it back, there's less of it. The player can turn it off with
 * the rest of the flashes (Options: "Impact flashes").
 */
export const BLOW_LIGHT = {
	bright: 8,
	reach: 7,
	decay: 1.4,
	/** It's at its brightest from here in (metres). */
	core: 0.4,
	high: 0.55,
	out: 0.65,
	/** How fast it dies down (1/s), and to what share of the flare while blows keep coming (for this long after each). */
	fade: 5,
	embers: 0.5,
	keeps: 0.55,
	rest: 0.5,
	afterDark: 0.9,
	indoors: 0.35,
} as const;
