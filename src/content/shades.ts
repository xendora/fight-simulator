/**
 * Shades: a fighter's shadows, called up to fight for them (see
 * `Crowd.shades`). In a movie they're only something to fight through; in
 * survival their blows land (`Rules.shades`), and two more kinds come with
 * them. Distances in metres, speeds in m/s, times in seconds.
 */

/** A shade with a claw; a big one that charges; one that stands off and throws. */
export type ShadeKind = "claw" | "brute" | "slinger";

/** Every shade, and the claw: the usual kind, which runs at them and rakes. */
export const SHADE = {
	/** They rise in ranks behind whoever called them, so far back to begin with, so far apart, so many abreast. */
	behind: 1.6,
	apart: 1.15,
	abreast: 7,
	/** And so many a second. */
	rise: 22,
	/** Running at them (each a little faster or slower). */
	run: [6.2, 8] as const,
	/** This many of them close in at once; the rest wait, this far off, ready to take a turn. */
	most: 4,
	wait: 2.9,
	/**
	 * They keep to the line they were sent along, to either side of whoever it is: no further off it than this,
	 * but for getting round to the far side, which takes them this wide.
	 */
	lane: 0.75,
	round: 1.7,
	/** Near enough to throw a blow, how long that takes, and how long before the next. Nobody's any nearer than `least`. */
	reach: 1.25,
	least: 0.85,
	swing: 0.42,
	rest: 0.5,
	/** How far through its swing the blow comes home (a share of it: as `CrowdView` draws the arm coming round). */
	land: 0.65,
	/**
	 * Where their blows land, being hit by one has to be fair. So a blow from out of sight is gathered for this much
	 * longer first, the claw up and everything in it that glows lit: it lands 0.7 s after it begins, and is heard for
	 * all of that. And no more than so many of them swing at once, so many of those out of sight.
	 */
	warn: 0.43,
	swings: 2,
	unseen: 1,
	/** In sight is in front of them, as a guard has it (how far round: the cosine). */
	front: 0.17,
	/** Put down, it lies this long and then it's dust. */
	lies: 0.55,
	/** A fighter turns to one this near that's coming at them; and on guard, to one with a blow this soon (seconds). */
	minds: 4.5,
	looks: 0.9,
} as const;

/**
 * The brute: half as big again. It stands off, puts its head down, and runs straight at where they are as it sets
 * off: whoever is still there goes down. Out of its way, it goes on past; into something solid, or put back on its
 * heels by a first blow, it's open. The second blow puts it down.
 */
export const BRUTE = {
	scale: [1.36, 1.44] as const,
	/** How it walks, and how far off them it sets off from. */
	walk: 2.8,
	from: [4.2, 8.5] as const,
	/** Its head down, before it goes. It's still turning to them for this share of that, and then the line is fixed. */
	gather: 1,
	aims: 0.8,
	/** The charge: how fast, how far on past where they were, and how near it has to come to them. */
	run: 10.5,
	past: 3.5,
	reach: 0.7,
	/** Then it stands, spent. Having run into something solid it's that much longer about it. */
	rest: 1.5,
	dazed: 2.2,
	/** Blows it takes, how long the first leaves it on its heels, and for how much of that nothing more counts. */
	tough: 2,
	reel: 0.9,
	spared: 0.35,
	/** But a blow this heavy (as fast as it would send a person off, m/s), or anything thrown or blown up, fells it at once. */
	felled: 10,
	/** What it does, in claws' blows; how it sends them (m/s: along, up); and a guard: shoved back, and held there (ticks). */
	blow: 3,
	sends: [7, 4.6] as const,
	shove: 4.5,
	guarded: 16,
} as const;

/**
 * The slinger: it keeps its distance, works up a ball of its own fire between its hands and throws it at their
 * head. It can be ducked, dodged or taken on a guard; a guard timed right sends it straight back, and that's the end
 * of whichever shade it meets.
 */
export const SLINGER = {
	/** It keeps this far off them, and goes this fast to do it. */
	from: [5.8, 9] as const,
	walk: 3.6,
	/** Working it up, and then how long before the next; for the first of that it stands there, its arm coming down. */
	gather: 0.9,
	rest: 2.6,
	stands: 0.45,
	/** What it throws: how fast it goes, how big it is, where on whoever it's for it's thrown (a share of their height). */
	speed: 11,
	radius: 0.2,
	at: 0.86,
	/** Sent back, it goes this many times faster; and it goes out after so long. */
	back: 1.7,
	lasts: 2.4,
	/** What it does, in claws' blows, and how long it holds them up, the same. Sent back at the one who called them: that many. */
	blow: 1.5,
	stun: 1.6,
	returned: 4,
} as const;

/** The most of their fire there is in the air at once. */
export const BOLTS = 6;
