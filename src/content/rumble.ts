/**
 * How a gamepad shakes, in the hands of whoever's playing with it. It has two motors: a big slow one, felt as a thump
 * (`strong`), and a small quick one, a buzz (`weak`), 0 to 1 each, for so many milliseconds. (Much under 40 and they
 * never get going.)
 */
export interface Shake {
	strong: number;
	weak: number;
	ms: number;
}

/** What the player feels of a fight: from the light one, next to nothing, to the heavy one for the heaviest blow there is. */
export const RUMBLE = {
	/** A blow of theirs that lands, one that's caught on the other's guard, and one that's parried. */
	given: { light: { strong: 0.05, weak: 0.25, ms: 50 }, heavy: { strong: 0.6, weak: 0.5, ms: 170 } },
	stopped: { light: { strong: 0, weak: 0.15, ms: 45 }, heavy: { strong: 0.3, weak: 0.3, ms: 110 } },
	turned: { light: { strong: 0.2, weak: 0.3, ms: 100 }, heavy: { strong: 0.5, weak: 0.4, ms: 180 } },
	/** One they take (more than the same blow given), one on their own guard, and one they parry: hardly a thump, all buzz. */
	taken: { light: { strong: 0.25, weak: 0.35, ms: 90 }, heavy: { strong: 1, weak: 0.8, ms: 300 } },
	guarded: { light: { strong: 0.1, weak: 0.25, ms: 60 }, heavy: { strong: 0.5, weak: 0.4, ms: 150 } },
	parried: { light: { strong: 0.1, weak: 0.7, ms: 90 }, heavy: { strong: 0.4, weak: 1, ms: 150 } },
	/** Breaking out of being hit: a thump, and gone. */
	burst: { light: { strong: 0.7, weak: 0.5, ms: 160 }, heavy: { strong: 0.7, weak: 0.5, ms: 160 } },
	/** Coming down hard on their feet (or in a stomp), and flung into a wall. */
	landed: { light: { strong: 0.2, weak: 0, ms: 60 }, heavy: { strong: 0.7, weak: 0.3, ms: 200 } },
	wall: { light: { strong: 0.5, weak: 0.4, ms: 150 }, heavy: { strong: 1, weak: 1, ms: 350 } },
	/** The knockout: theirs, and their own. */
	won: { light: { strong: 0.9, weak: 0.7, ms: 400 }, heavy: { strong: 0.9, weak: 0.7, ms: 400 } },
	lost: { light: { strong: 1, weak: 1, ms: 650 }, heavy: { strong: 1, weak: 1, ms: 650 } },
} as const satisfies Record<string, { light: Shake; heavy: Shake }>;

export type Felt = keyof typeof RUMBLE;

/**
 * A phone has the one motor, and it's either on or off: so how hard a blow was is how long it's on for (ms), from the
 * least it can be told to do to a knockout. (By a shake's own strength, from a jab's 0.3 to 1.5. Much longer than this
 * and it's a phone ringing.)
 */
export const BUZZ = { least: 12, more: 44 } as const;
