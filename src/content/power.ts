/**
 * Power moves as data: charged strikes and the stomp. Frame counts are
 * simulation ticks (60 a second); distances are metres for a standard
 * 1.8 m body.
 */

/**
 * Charging. Holding the button of a ground starter (J or K from neutral)
 * stops it at the end of its wind-up and builds power; letting go fires it.
 * A tap is untouched: it only charges if still held when the wind-up ends.
 */
export const CHARGE = {
	/** Frames held at the wind-up before it counts as charged at all. */
	min: 10,
	/** Walking speed while holding a charge, as a share of running. */
	moveSpeed: 0.5,
	/** Frames to full power; it fires by itself then. */
	max: 48,
	/** On release the strike backs up this many frames, so the swing is visible before it lands. */
	windBack: 4,
	/** Damage multiplier, rising in a straight line with the hold: 1× with none, 2× at full power. */
	damage: [1, 2] as const,
	knockback: [1.2, 2] as const,
	/** Extra stagger and freeze on a charged hit, at full power. */
	hitstun: 8,
	hitStop: 6,
	/** At full power the strike breaks a guard (a parry still beats it) and knocks them down. */
	full: 1,
} as const;

/**
 * The stomp, inspired by Prototype's ground slam: in the air, press Dodge.
 * The fighter hangs in the air, gathering, for as long as Dodge is held
 * (at least a moment, at most holdMax), then plummets. Its power comes from
 * how high it was started (how far it falls) and how long Dodge was held.
 */
export const STOMP = {
	/** Shortest hang in the air before the plunge, frames. */
	hang: 8,
	/** Holding Dodge longer than this adds nothing; it plunges. */
	holdMax: 60,
	/** Shares of the power from the fall and from the hold (they add up to 1). */
	fromFall: 0.65,
	fromHold: 0.35,
	/** Plunge speed (m/s) and how far the stick can steer it sideways. */
	speed: 32,
	drift: 5,
	/** Falls shorter than this add nothing; the highest jump's fall (8 m) adds the most. */
	minFall: 0.6,
	fullFall: 8,
	/** Shockwave reach, from weakest to strongest stomp. */
	radius: [1.8, 5] as const,
	/**
	 * Damage at the centre in units of X, weakest to strongest (the strongest
	 * matches a fully charged Whirlwind Kick); it falls off to edgeFalloff at the rim.
	 */
	damage: [1, 5] as const,
	edgeFalloff: 0.5,
	/** Landing right on top of someone: this much more damage, and they're flattened where they stand. */
	direct: 1.3,
	/** Fling outward and up (m/s), weakest to strongest, before weight and falloff. */
	fling: [3, 10] as const,
	lift: [4, 9] as const,
	/** Only someone near the ground is caught by the shockwave. */
	reachUp: 1.2,
	/** A stomp this strong or stronger breaks a guard. */
	guardBreak: 0.8,
	blockstun: 16,
	hitStop: [6, 14] as const,
	knockdown: 46,
	/** Frames stuck in the crater afterwards, weakest to strongest. */
	recovery: [16, 30] as const,
} as const;

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const range = (r: readonly [number, number], t: number) => lerp(r[0], r[1], t);

/**
 * Pounce: toward + Grab from a distance. A crouch, then a leap straight at
 * where the opponent stands. Land on them and they're tackled flat, with the
 * pouncer on top; land anywhere else and the pouncer is left sprawled and
 * open. It goes through a block (it's a tackle), but a strike or a dodge
 * stops it.
 */
export const POUNCE = {
	/** Frames crouched, gathering, before the leap. */
	crouch: 9,
	/** Distances it leaps at, metres. Closer than min is a plain grab. */
	minRange: 1.8,
	maxRange: 6.5,
	/** Speed across the ground in the leap, m/s (the arc's height follows from the distance). */
	speed: 13,
	/** Reach past touching when it lands on them. */
	reach: 0.35,
	/** Only catches someone this close to the ground. */
	reachUp: 1.2,
	/** In units of X: as much as a grab takedown, for a move that commits from range. */
	damage: 2.5,
	hitStop: 10,
	/** Frames the victim stays down, and the pouncer stays on top. */
	down: 56,
	mount: 26,
	/** Frames sprawled after missing. */
	miss: 28,
} as const;

/**
 * Tearing through: the Tear button, on the ground or in the air. A moment
 * gathered, then a dash along the stick (or the way they face) that goes
 * straight through whatever is in the way: a hole in a building's wall, a
 * car or a van sliced in half, anything lighter sent flying. It is the way
 * out of a building, and through one. The opponent in its path is knocked
 * down; and what it throws about is dangerous to them for a moment after:
 * pieces of wall, and the crates, bins and benches it sends flying.
 */
export const TEAR = {
	/** Frames gathered before it goes, frames of the dash, and frames coming out of it. */
	startup: 6,
	frames: 16,
	recovery: 12,
	/** Speed of the dash (m/s), reached over `ramp` frames and let go of over as many. */
	speed: 24,
	ramp: 3,
	/** What it breaks: everything within this far of its path (metres), and this far ahead of it. */
	hole: 1.2,
	ahead: 1.5,
	/** Frames before it can be done again. */
	rest: 80,
	/** The opponent in its way: damage (units of X), how far they're knocked (along, up), and the freeze. */
	damage: 2,
	knock: [9, 6] as const,
	hitStop: 8,
	reach: 0.45,
	/** Loose things in its way are sent flying at this (m/s: along the dash, off to the side, up). */
	fling: { along: 15, side: 5, up: 5 },
	/**
	 * Pieces of wall it broke loose hurt the opponent if they hit them: while they're moving at least
	 * `speed`, for `frames` after the dash, each worth `damage`, no more than `most` of them from one dash.
	 */
	debris: { speed: 5, frames: 90, reach: 0.6, damage: 0.5, most: 4 },
} as const;

/**
 * A car or a van torn through is cut in two along the line of the dash,
 * wherever that crossed it and at whatever angle: lengthways, across, or
 * corner to corner. Each part is a wreck of its own, as solid as the car was.
 */
export const CUT = {
	/** The cut passes no further off the middle than this share of the way to the edge (so neither part is a sliver). */
	offCentre: 0.45,
	/** The parts leave each other at this (m/s: each to its side of the line, on along it, up), turning at `spin` (rad/s). */
	apart: 2.6,
	along: 1.4,
	up: 1.6,
	spin: 0.8,
	/** How quickly they come to rest (damping: a car's is 0.2 to 0.4). */
	damping: 1.2,
	/** A part is solid to a fighter once it's this far clear of them (metres). */
	clear: 0.12,
	/** A part torn through again is shoved out of the way at this (m/s: along the dash, off to the side, up). */
	shove: { along: 5, side: 4, up: 2.5 },
} as const;
