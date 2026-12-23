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
	/**
	 * This strong or stronger, the ground comes up under whoever it catches on their feet: they go straight up, at
	 * `lift` (m/s, by how strong it was) and only `out` along, with no flip out of it, to be met on the way down.
	 * Whoever did it is out of the crater `after` so many frames, in time for that.
	 */
	pop: { from: 0.25, lift: [9.5, 12] as const, out: 0.8, after: 12 },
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
	/** How far round they can still turn to them as they leap (radians), on top of following them as they crouch. */
	turn: 0.3,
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
 * out of a building, and through one. Only the opponent stops it: it ends on
 * them, and they're driven back over their heels and left reeling, long enough
 * for a string (in the air, they're knocked up instead, to be met there). And
 * what it throws about is dangerous to them for a moment after: pieces of wall,
 * and the crates, bins and benches it sends flying.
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
	/** Frames before it can be done again (from the moment it sets off): two and a half seconds. */
	rest: 150,
	/** The opponent in its way: damage (units of X), and the freeze. */
	damage: 2,
	hitStop: 8,
	reach: 0.45,
	/** On their feet, they're driven back at this (m/s), and reel for so many frames. In the air, they go this far along and up. */
	drives: 6.5,
	reels: 34,
	pops: [4, 9] as const,
	/** ...and out cold, this. */
	fells: [9, 6] as const,
	/** The dash is over as it lands: what's left of its speed (m/s), and the frames before they can follow it up. */
	keeps: 3,
	after: 10,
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

/**
 * The thunderclap: the Clap button, on the ground. The arms go wide, and
 * for as long as the button is held power gathers (a tap is the weakest;
 * `max` frames the strongest, and it goes off by itself then). The hands
 * come together, and the clap throws a shockwave out ahead: a front that
 * spreads as it travels and hurls whatever it reaches. The opponent is
 * hurt and flung (a guard facing it takes a share and keeps their feet,
 * unless the clap is near full power; a dodge takes nothing; so does a
 * jump over it, or a wall it couldn't break). Crates, bins, benches and
 * drums are thrown ahead of it, as dangerous as if they'd been thrown by
 * hand; cars are shoved and dented; posts snap. Rubble lying in its way is
 * swept off, furniture is sent flying, and the walls nearest are blown in
 * (what that leaves unsupported comes down). Bystanders in its way are
 * killed. All by how hard it was (0 to 1) and how far it has come.
 */
export const CLAP = {
	/** Frames for the arms to go wide: the hold counts from the end of them. */
	startup: 10,
	/** Frames held to full power; and held this long, it shows (and sounds) that it's being charged. */
	max: 54,
	held: 8,
	/** Frames from letting go to the hands meeting. */
	swing: 6,
	/** Frames after the clap before they can do anything else, weakest to strongest. */
	recovery: [22, 34] as const,
	/** Frames before the next, counted from the clap; one knocked out of them before the hands met costs `spoiled`. */
	rest: 360,
	spoiled: 150,
	/** Where the hands meet: this far in front of the fighter, this high (metres, standard body). */
	hands: [0.5, 1.25] as const,
	/** How fast the front travels (m/s), and how far it gets (metres), weakest to strongest. */
	speed: 28,
	reach: [6, 15] as const,
	/** How it spreads: this wide each side where it leaves the hands (metres), and that much more for every metre on (0.84: forty degrees each side). */
	mouth: 0.7,
	spread: 0.84,
	/** How far above the hands it reaches (metres), weakest to strongest: jump higher than this and it passes underneath. */
	height: [1.5, 2.6] as const,
	/** What is left of its strength where it gives out. */
	edge: 0.35,
	/** The opponent: damage in units of X at the hands, weakest to strongest. */
	damage: [1.2, 3.6] as const,
	/**
	 * They're flung along it and up at this (m/s, before their weight; never less than `least` up, however heavy they
	 * are or far off), with no flip out of it: so there's time to go after them on a dash and meet them on the way down
	 * (see DASH.up). Whoever clapped is free `after` so many frames from its reaching them, if that's sooner than they
	 * would have been.
	 */
	fling: [7, 12] as const,
	lift: [9.5, 13] as const,
	least: 8.5,
	after: 6,
	/** This strong or stronger, it goes through a guard. Weaker, a guard holds: a share gets through, and a shove. */
	guardBreak: 0.85,
	blockstun: 20,
	shove: 7,
	hitStop: [5, 12] as const,
	/** The opponent is caught if the front finds them within this far of it (metres): they can't slip through it between two frames. */
	catch: 0.6,
	props: {
		/** Thrown ahead of it and up at this (m/s). */
		fling: [7, 18] as const,
		up: [2.5, 6] as const,
		/** Anything heavier than this (kg) is thrown that much less, though never less than `least` of it. */
		heavy: 260,
		least: 0.3,
		/** What it does to a car, a post, a drum (units of X). */
		damage: [1, 3] as const,
	},
	walls: {
		/** It breaks standing walls within this far of the hands (metres), and no more than this many chunks of them. */
		reach: [2.5, 11] as const,
		most: [4, 48] as const,
		/** Rubble, furniture and the pieces of wall it breaks leave at this (m/s). */
		speed: [9, 20] as const,
		up: [2, 5] as const,
	},
	/** Bystanders are thrown at this (m/s). */
	crowd: [6, 11] as const,
	/** A boundary wall it reaches with at least this much of its strength left cracks. */
	cracks: 0.45,
} as const;
