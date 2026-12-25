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
	/**
	 * But no sooner than this many frames after it landed: for that long, at least, the next press carries
	 * its string on. (A light blow hardly freezes anyone, and without this its string would have to be
	 * pressed faster than people press.)
	 */
	stringFor: 13,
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
	 * The longer they're hit, the sooner they recover: each hit already taken
	 * takes this share off the next one's hitstun, down to a floor. Strings
	 * still combo; endless loops of single strikes don't.
	 */
	comboDecay: 0.05,
	comboFloor: 0.5,
	/**
	 * And that starts again only once they've had a breath: this many frames
	 * without being hit, or a knockdown. Out of one combo and straight into the
	 * next, they're no less shaken off than if it had never stopped; so the
	 * same string over and over, however fast it's pressed, has a way out of it.
	 */
	breath: 40,
	/**
	 * Lying knocked down (and no longer sliding): pressing anything after this many frames springs them up
	 * off their back at once (see RECOVER.spring).
	 */
	quickRise: 14,
} as const;

/**
 * Breaking out: Block and Grab pressed together in the middle of being hit
 * (reeling, or knocked flying). They burst back out of it and throw the two of
 * them apart, for a part of the super meter (SUPER.costs), and the combo pays
 * no bonus. It hurts nobody and leaves nobody open: the fight starts again from
 * a few steps off.
 *
 * Not out of everything: not out of someone's hands, a throw or a super hurl,
 * nor once a wall has dazed them.
 */
export const BURST = {
	/** Frames of it, and for how many of them nothing can touch them. */
	frames: 26,
	safe: 21,
	/** Both held still for this many frames as it goes. */
	freeze: 7,
	/** Whoever is within this far of them (metres, middle to middle) is thrown back... */
	reach: 3.2,
	/** ...till there's this much between the two of them, */
	apart: 3.2,
	/** and can do nothing about it for this many frames: as long as the one who broke out takes to come out of it. */
	shoved: 26,
	/** The share of the way apart that the one who broke out goes themselves (and whatever a wall behind the other leaves). */
	share: 0.25,
	/** Off the ground, it carries them up this fast (m/s), and whoever was up there with them. */
	lift: 4,
	/** Frames from one to the next. */
	rest: 240,
} as const;

/**
 * Getting back into it. Knocked flying, Dodge (or Jump) turns the tumble into
 * a flip, and they come out of it upright in the air, free to fight; too low
 * for that, or down before they can, and it's a roll as they land, straight
 * back onto their feet. The press is remembered through the flight, so it can
 * be made early. Flat on their back, any press springs them up.
 *
 * Not out of everything: a throw, a blow that drives them into the ground
 * (`MoveDef.pins`), or a wall that dazed them puts them on their back whatever
 * they press. From there it's the spring up.
 */
export const RECOVER = {
	/** Frames into a flight before it can be turned over: every blow in the air starts it again, so a quick follow-up still catches them. */
	after: 24,
	/** How far above the ground they last stood on they must be to flip (metres): lower than that, it waits for the landing. */
	height: 0.7,
	/** The flip: how long, and for how much of it nothing can touch them (frames). */
	flip: {
		frames: 18,
		safe: 12,
		/** What's left of the speed they were flying at, the lift it gives them, and how fast the stick carries them (m/s). */
		keeps: 0.4,
		lift: 6,
		drift: 5,
		/** Frames after it that Dodge does nothing in the air: someone mashing their way out of a flight isn't asking to stomp. */
		calm: 18,
	},
	/** The roll on landing. */
	roll: {
		frames: 24,
		safe: 16,
		/**
		 * It carries on the way they were going, at this share of the speed, but no slower and no faster than
		 * these (m/s), slowing all the while: from a hard knock, a long skid.
		 */
		keeps: 0.85,
		speed: [4.5, 13] as const,
		/** The stick away from the opponent takes it up to this much further; toward them, that much less far. */
		steer: 0.6,
	},
	/** Springing up off their back: how long it takes (untouchable throughout, as getting up always is). */
	spring: 22,
} as const;

/**
 * A parry turns the strike aside and leaves whoever threw it open for a
 * moment: the heavier the blow, the longer. The one who parried is free at
 * once, to strike into it. Late in it the one turned aside can get a guard
 * up, and so parry what comes back.
 *
 * Behind a guard, a fresh press of Block, held on, parries the next blow if it
 * comes in time: one try for each blow blocked. Someone being hit can do it
 * too, but once a combo: Block, timed to meet the next blow of the string,
 * turns that one aside.
 */
export const PARRY = {
	/** Frames left open, from the lightest blow there is to the heaviest. */
	open: [14, 44] as const,
	/** The freeze as it's turned aside, the same. */
	stop: [3, 10] as const,
	/** The share of that after which they can guard. */
	guardFrom: 0.65,
	/** How fast the two come apart (m/s). */
	apart: 1.5,
	/** In the middle of being hit: frames a press of Block waits for the next blow. */
	reeling: 7,
} as const;

/**
 * A guard wears. Everything it stops counts against it, by how hard it was,
 * and the blow that takes it past what it holds comes through it (as one
 * charged all the way does whatever is left of it). So a guard buys time and
 * is no answer for ever: parry, get out from under it, hit back, or be opened
 * up. Left alone it mends. Shown under the health bar while it's anything but
 * whole.
 */
export const GUARD = {
	/** What it holds in all, in units of X stopped without a rest: about two whole strings. */
	holds: 12,
	/** A blow that comes down on it from overhead (`MoveDef.pins`) wears it this many times as fast. */
	over: 2,
	/** What's always left of it by anything but a blow of the other's own (units of X): the next one of those is through it. */
	thread: 0.25,
	/** Frames since it last stopped anything: it starts to come back after so many, and is whole after so many. */
	mends: [60, 120] as const,
	/** With this share of it gone, it's shown as going (two or three blows will be through it). */
	low: 0.6,
} as const;

/**
 * Ducking: Dodge with the stick let go, on the ground. They drop where they
 * stand, under punches and high kicks; a strike to the body, a sweep, an
 * overhead coming down or a grab catches them. A strike can come straight up
 * out of it.
 */
export const DUCK = {
	frames: 20,
	/** Frames [from, to) they're low enough. */
	low: [2, 15] as const,
	/** Frames before a strike or a grab can come out of it. */
	strikeFrom: 8,
	/** A strike this high (metres above the feet it's thrown from, standard body) goes over them. */
	under: 1.25,
	/** How tall they are, that low (standard body): what's thrown goes over or it doesn't, by its own shape. */
	tall: 1.14,
} as const;

/**
 * Strikes that meet: both on their feet, face to face, and about as heavy as
 * each other, thrown so nearly together that neither got there first. Neither
 * lands; both are knocked back a little, and either can carry straight on.
 */
export const CLASH = {
	/** The second strike comes out within this many frames of the first reaching them. */
	window: 4,
	/** The most one can outweigh the other (as `strengthOf`, 0 to 1): past that, the heavier goes through. */
	even: 0.35,
	/** How far short of reaching the second may be and still meet the first (metres), and how far above or below it. */
	slack: 0.25,
	level: 0.6,
	/** The freeze, and how hard they're thrown apart (m/s), from the lightest to the heaviest. */
	stop: [4, 12] as const,
	apart: [1.5, 5] as const,
} as const;

/**
 * Sprinting: hold Dodge with the stick pushed, on the ground. (A press of
 * Dodge still dodges at once; holding it on comes out of the dodge at a
 * sprint.) The longer the run, the more the strike at the end of it does:
 * its damage is multiplied by how long they ran, in a straight line from
 * `from` frames of sprinting up to `damage` times at `full` frames. Only
 * the first strike out of the run carries it (a pounce does too), and it
 * has to start within `keep` frames of the run ending; a jump keeps it for
 * as long as they're in the air, so a flying kick off a run carries it too.
 */
export const SPRINT = {
	/** Running speed, as a multiple of the fighter's own. */
	speed: 1.6,
	/** How hard the stick must be pushed. */
	stick: 0.5,
	/** Frames of sprinting before it counts for anything, and for the most it can. */
	from: 15,
	full: 120,
	/** What a strike off the longest run is multiplied by: damage, and how far it knocks them. */
	damage: 2,
	knockback: 1.5,
	/** A run this near to the longest knocks them off their feet, whatever the strike (0 to 1). */
	floors: 0.75,
	/** Frames after the run ends that a strike still carries it. */
	keep: 14,
} as const;

/**
 * Dashing in: Dodge tapped with the stick toward an opponent out of reach.
 * (Held on, it comes out of the dodge at a sprint, as it always has.) A burst
 * straight at them, all the way to arm's length, leaning after them if they
 * move but not round a sidestep. A strike pressed on the way is thrown in
 * time to land as they get there; a grab waits for it; anything that gets
 * them out of it (a guard, a jump, a dodge) comes at once. Nothing protects
 * them from the other fighter on the way: running into a strike is a
 * counter-hit. (From things, a blast or a thrown car, they're as safe as the
 * dodge would have kept them: see `outOfTheWay`.) Not through anything: with
 * a wall or a car between, it's only a dodge.
 */
export const DASH = {
	/** How fast, in their own run (22 to 26 m/s for the heroes there are), and the frames it takes to get up to it from a dodge's speed. */
	speed: 3,
	ramp: 4,
	/** Let go of within this many frames, it was a tap. */
	tap: 12,
	/** From nearer than this a dodge gets there by itself; and this is as far as one carries (metres). */
	from: 3,
	most: 13,
	/** How squarely the stick points at them (cosine). */
	toward: 0.8,
	/**
	 * They're about level (metres). But someone sent up by a stomp, a tear or a hero's own power is gone after wherever
	 * they are, up to this high: a strike pressed on the way waits till they've come down to where it can meet them.
	 */
	level: 1,
	up: 6,
	/** Where it stops: this far off them (metres between centres)... */
	stop: 1.25,
	/** ...easing up over the last of it: no faster than this (m/s) and so much more for each metre still to go. */
	ease: { at: 4, each: 15 },
	/**
	 * Their weight stops with the strike: what they have left of the dash (m/s) once it lands, or misses. What
	 * it lands on takes the rest: shoved back by so much more (m/s).
	 */
	after: { landed: 3, missed: 9 },
	shove: 2.5,
	/** What has to be clear all the way: this far either side of the line, at these heights off the ground (metres). */
	clear: { side: 0.32, heights: [0.35, 1.05] },
	/** How far it turns after them (radians a frame), and how far off its line they have to be for it to have lost them (cosine). */
	lean: 0.035,
	lost: 0.6,
	/** Frames off balance, having gone past them or run into something. */
	stumble: 14,
} as const;

/**
 * Springboard: an air strike that hit (not blocked), Jump: they hop up off
 * the one they hit, with one more air move to spend. Once a jump.
 */
export const SPRINGBOARD = {
	/** How high the hop takes them (metres). */
	height: 2.2,
	/** And a little back off them (m/s), so the next strike has room. */
	back: 2,
	/** How many a jump allows. */
	most: 1,
} as const;

/**
 * Kestrel's own (`FighterDef.airJump`): a second jump. Jump pressed off the
 * ground hops him up again from wherever he is, off the way the stick points,
 * with an air move given back. Once each time off the ground. (Held on, it's
 * the glide as he comes down, as it is for everyone.)
 */
export const AIR_JUMP = {
	/** How high it takes him from where he is (metres). */
	height: 2.4,
	/** How many each time off the ground, and how many frames he has to have been off it. */
	most: 1,
	after: 6,
	/** How fast it sends him the way the stick points (a share of his run); let go of, straight up. */
	speed: 1,
} as const;

/**
 * Basalt's own (`FighterDef.armour`): a light blow doesn't stop a heavy one
 * of his. From the moment he starts one until it's out, whatever freezes
 * nobody (`LIGHT_STOP`) hurts him and no more. Once a strike: the next one
 * stops him, light or not; and so does a heavy one, a launch, one held back
 * for or off a run, or a grab. Not while he's holding a charge.
 */
export const ARMOUR = {
	/** Both held still for this many frames, so it's seen what it was: it landed, and he's coming on through it. */
	stop: 4,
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
