/**
 * The police's helicopter, which comes to a fight that has gone on long enough (see ANSWER): how it flies and what its
 * light is. How it's flown is `Flight` (src/helicopter.ts); it's drawn by `HelicopterView`, and heard as a loop of its own
 * (`rotor` in src/audio/around.ts). Nobody can touch it and it touches nobody: the simulation knows nothing of it. Metres,
 * seconds and radians.
 */
export const HELICOPTER = {
	/** How long there's taken to have been one, as a round starts that has it from the start (s; one that's only now coming: none). */
	already: 100,
	/** How fast it goes about over a fight, and coming in from far off; and how soon it's up to it, or stopped (m/s for each second). */
	speed: 8,
	far: 30,
	picksUp: 4,
	/** How far over it leans for each m/s² of a turn, how far its nose is down for each m/s, and how fast it can come round. */
	leans: 0.05,
	dips: 0.011,
	turns: 0.9,
	/** It comes down one of the roads round the block, from so far off and so high, and is there once it's this near. */
	comes: { from: 230, up: 27, near: 30 },
	/**
	 * With its light lit it goes round the fight, this high over it, so that the light gets down between the roofs, and
	 * goes over the head of whoever's looking. The places it can be are on the far side of the fight from the picture: so
	 * far round to one side of straight ahead, and so far out from the middle of it. The first of them for choice; from
	 * nearly over the top with nothing else for it.
	 */
	dark: {
		up: 30,
		places: [
			[0.55, 21],
			[-0.55, 21],
			[0.95, 21],
			[-0.95, 21],
			[0.2, 21],
			[-0.2, 21],
			[0.6, 10],
			[-0.6, 10],
		],
	},
	/**
	 * By day it's out over the road round the block, this high (over most of the roofs), where there's now and then a sight
	 * of it past them: ahead of the picture again, so far round from the middle of that, and so far out from the middle of
	 * the block.
	 */
	bright: {
		up: 13,
		places: [
			[0.25, 39],
			[-0.25, 39],
			[0.5, 39],
			[-0.5, 39],
			[0, 39],
		],
	},
	/** Over the block itself it's no lower than this: over every roof there is. */
	over: 20.5,
	/** How often it looks at one of those places, how much worse one is for being so far round from here, and how much better one has to be. */
	looks: 0.12,
	round: 0.35,
	better: 0.3,
	/**
	 * By day, a round that starts with it there starts with it going over: its shadow crosses the street between the two of
	 * them (or the roof they're on), or as near to that as there's sun on it, just as "Fight!" is called (so long into the
	 * round), this fast. It goes on to where it's going after so long. And there's none with the sun lower than this (the
	 * sine of how high it is): its shadow would be streets away.
	 */
	pass: { at: 1.75, speed: 4.5, until: 3.6, sun: 0.45 },
} as const;

/** Its searchlight. */
export const SEARCH = {
	color: 0xdfe9ff,
	/** How wide the pool of it is on the ground right below, for each metre it comes from (a tangent), and how much of that is its soft edge. */
	wide: 0.122,
	soft: 0.24,
	/** How bright it is on whatever it falls on, at night; and on top of a roof, so much more (they're nearly black: it would hardly show). */
	strength: 1.5,
	roofs: 2.8,
	/** How far behind the fight it is (s), and how far apart the two can be before it goes with the one the picture isn't behind. */
	behind: 0.45,
	apart: [7, 13],
	/**
	 * It's never on the wrong side of a wall: with something in the way for so long, or a roof over them, it goes down,
	 * slowly, and waits; and once it has seen them for so long it comes up again, slowly.
	 */
	lost: 0.25,
	found: 0.6,
	down: 0.8,
	up: 1.2,
	/** The beam: how much of what's behind it covers, at its thickest, and in the rain. */
	beam: { covers: 0.13, wet: 0.16 },
	/** The light of it on the two of them, lent by one of the street lamps' (see `StreetLamps`): how bright, and from how far up the beam. */
	lent: { bright: 17, up: 5.5 },
} as const;
