/**
 * How combat flows: how soon a fighter can act again, and how far a strike
 * carries them. Frames are simulation ticks (60 a second), distances metres.
 */
export const FLOW = {
	/**
	 * A strike that hit (not one that was blocked) frees its fighter after
	 * this share of its recovery: they can strike again, grab, guard, jump or
	 * run. The same strike can't be started again until the whole recovery
	 * would have run, so a combo has to be made of different things.
	 */
	recoverOnHit: 0.4,
	/** A dodge cuts a strike's recovery short: at once after a hit, after this share of it otherwise. */
	dodgeOutOnMiss: 0.55,
	/** Frames of a dodge before a strike or grab can come out of it (a dash attack). */
	dashAttackFrom: 11,
	/**
	 * Stepping in: a ground strike started a little out of reach carries its
	 * fighter far enough to land, if that takes no more than this speed (m/s).
	 * Further away than that, it's just the strike's own step.
	 */
	stepInSpeed: 10,
	/** How much of the hitbox's radius counts as reach when stepping in (the rest is margin). */
	stepInOverlap: 0.6,
	/**
	 * The longer a combo runs, the sooner its victim recovers: each hit
	 * already in the combo takes this share off the next one's hitstun, down
	 * to a floor. Strings still combo; endless loops of single strikes don't.
	 */
	comboDecay: 0.05,
	comboFloor: 0.5,
	/** Lying knocked down (and no longer sliding): pressing anything after this many frames gets up at once. */
	quickRise: 14,
} as const;

/**
 * Getting about off the ground. Speeds are m/s, frames are ticks.
 *
 * Gliding: hold Jump while falling. The fall slows to a steady sink and the
 * fighter is carried forward the way the stick points (straight ahead if
 * it's let go), turning to face that way.
 *
 * Wall-running: in the air, push the stick into a building's wall. The
 * fighter runs straight up it for as long as the stick is held that way (up
 * to a limit each time off the ground), and carries on over the top onto
 * the roof. Jump while on the wall kicks off it, back and up.
 */
export const MOBILITY = {
	glide: {
		/** How fast a glide sinks, and how fast it carries forward. */
		sink: 2.4,
		speed: 10,
		accel: 16,
		/** Frames off the ground before a glide can start (a jump isn't one). */
		after: 8,
		/** How quickly the fall is brought down to the sink rate (share per frame). */
		ease: 0.25,
	},
	wallRun: {
		/** Speed up the wall. */
		speed: 10,
		/** The most frames on walls for each time off the ground. */
		max: 110,
		/** How squarely the stick must point into the wall (cosine of the angle off straight in). */
		into: 0.5,
		/** Speed pressed into the wall, to stay on it. */
		press: 2,
		/** Kicking off with Jump: speed away from the wall, and up. */
		kick: [7, 9] as const,
	},
} as const;
