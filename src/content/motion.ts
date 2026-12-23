/**
 * How somebody carries themselves: what's theirs of what everyone does. Two heroes with the same moves are told apart
 * by it before either has thrown a punch: how they stand, what they do with their weight while they wait, how they run,
 * come down off a jump, get out of the way, take a blow and get up again.
 *
 * It's data, and only to look at: the simulation never reads it, and nothing about a fight goes by it. The poses it
 * makes of everybody's are in anim/library.ts.
 */

/** Metres for the standard 1.8 m body, in their own frame: to their left, up, and forward. */
export type P3 = readonly [number, number, number];

/**
 * How they stand, ready for it. Everything else they do on their feet starts from it. Angles are in degrees, over the
 * ground whichever way the hips are turned: the hips and the chest round to the left, bent forward and to the left, and
 * the head nodded down.
 */
export interface Stance {
	/** How high the hips are. */
	hip: number;
	hips: number;
	chest: number;
	lean: number;
	side: number;
	nod: number;
	handL: P3;
	handR: P3;
	elbowL: P3;
	elbowR: P3;
	/** The ankles: 0.08 up is flat on the ground, any higher is up on the toes. */
	footL: P3;
	footR: P3;
	kneeL: P3;
	kneeR: P3;
}

/** Whose poses they have for what's written by hand for each of the heroes (`OWN` in anim/ownPoses.ts). */
export type Ways = "kestrel" | "basalt" | "vesper";

export interface Motion {
	ways: Ways;
	stance: Stance;
	/**
	 * Standing: up and down on the balls of their feet (times a second, and how far); their weight from one foot to the
	 * other (and how far round the shoulders go with it, degrees); each breath (and how far the shoulders come up); and
	 * how far the hands go round.
	 */
	bounce: { often: number; high: number };
	sway: { often: number; far: number; shoulders: number };
	breath: { often: number; high: number };
	hands: number;
	/**
	 * Getting along. Against the usual: how long their strides are, how high they pick their feet up, how far the arms
	 * swing, how far they rise and fall; how much further apart their feet are (m), and how far round the shoulders go
	 * against the hips (degrees each way).
	 */
	stride: number;
	lift: number;
	arms: number;
	bob: number;
	apart: number;
	shoulders: number;
	/**
	 * At a run: how high the hips are; how far they lean into it, and how much further at a sprint (degrees); where the
	 * left hand is halfway through its swing (the right's is the same the other side), and which way that elbow goes.
	 */
	run: { hip: number; lean: number; sprint: number; hand: P3; elbow: P3 };
	/** How soon their body is where they want it, on their feet and not striking (against the usual). */
	quick: number;
	/** Coming down off a jump, against the usual: how far their knees give, and how soon they're up again. */
	sinks: number;
	springs: number;
	/** How far a blow throws them about (against the usual). */
	rocked: number;
	/**
	 * Dodging, against the usual: how low they go, how far over they lean and how high their feet come; and how far round
	 * they turn, to go shoulder first (degrees).
	 */
	dodge: { low: number; leans: number; high: number; shoulder: number };
}

/** Light on his feet and never still: up on his toes, hands loose and out in front, quick short steps with the knees up. */
const KESTREL: Motion = {
	ways: "kestrel",
	stance: {
		hip: 0.925,
		hips: -8,
		chest: -26,
		lean: 4,
		side: 0,
		nod: 5,
		handL: [0.17, 1.31, 0.39],
		handR: [-0.1, 1.43, 0.17],
		elbowL: [0.7, -0.9, -0.3],
		elbowR: [-0.6, -1, -0.2],
		footL: [0.11, 0.1, 0.17],
		footR: [-0.12, 0.12, -0.2],
		kneeL: [0.25, 0, 1],
		kneeR: [-0.35, 0, 1],
	},
	bounce: { often: 1.9, high: 0.036 },
	sway: { often: 0.55, far: 0.032, shoulders: 6 },
	breath: { often: 0.33, high: 0.007 },
	hands: 0.03,
	stride: 0.93,
	lift: 1.15,
	arms: 1,
	bob: 1.1,
	apart: 0,
	shoulders: 22,
	run: { hip: 0.87, lean: 19, sprint: 14, hand: [0.22, 1.07, 0.12], elbow: [0.35, 0, -1] },
	quick: 1.15,
	sinks: 0.95,
	springs: 1.5,
	rocked: 1.1,
	dodge: { low: 0.75, leans: 1, high: 1.5, shoulder: 0 },
};

/** Wide, low and planted: arms out like a wrestler's, slow about shifting his weight and hard to shift; he runs like a ram. */
const BASALT: Motion = {
	ways: "basalt",
	stance: {
		hip: 0.8,
		hips: 0,
		chest: -8,
		lean: 18,
		side: 0,
		nod: 0,
		handL: [0.31, 1.15, 0.4],
		handR: [-0.31, 1.08, 0.33],
		elbowL: [1, -0.55, -0.2],
		elbowR: [-1, -0.55, -0.2],
		footL: [0.28, 0.08, 0.15],
		footR: [-0.29, 0.08, -0.18],
		kneeL: [0.7, 0, 1],
		kneeR: [-0.75, 0, 1],
	},
	bounce: { often: 0.62, high: 0.013 },
	sway: { often: 0.3, far: 0.045, shoulders: 7 },
	breath: { often: 0.24, high: 0.016 },
	hands: 0.018,
	stride: 0.96,
	lift: 0.72,
	arms: 0.85,
	bob: 1.35,
	apart: 0.05,
	shoulders: 32,
	run: { hip: 0.825, lean: 32, sprint: 11, hand: [0.34, 0.99, 0.14], elbow: [1, 0, -0.9] },
	quick: 0.8,
	sinks: 1,
	springs: 0.6,
	rocked: 0.9,
	dodge: { low: 1.15, leans: 1.15, high: 0.7, shoulder: 40 },
};

/** Upright and side on, one low hand toward them: nothing hurried, long level strides, her arms left out of it. */
const VESPER: Motion = {
	ways: "vesper",
	stance: {
		hip: 0.93,
		hips: -42,
		chest: -58,
		lean: -2,
		side: 0,
		nod: 2,
		handL: [0.13, 1.03, 0.37],
		handR: [-0.05, 1.37, 0.17],
		elbowL: [0.7, -0.6, -0.5],
		elbowR: [-1, -0.7, -0.1],
		footL: [0.04, 0.08, 0.27],
		footR: [-0.08, 0.08, -0.26],
		kneeL: [0, 0, 1],
		kneeR: [-0.9, 0, 0.45],
	},
	bounce: { often: 0.5, high: 0.008 },
	sway: { often: 0.24, far: 0.03, shoulders: 3 },
	breath: { often: 0.22, high: 0.007 },
	hands: 0.026,
	stride: 1.1,
	lift: 0.9,
	arms: 0.55,
	bob: 0.6,
	apart: 0,
	shoulders: 13,
	run: { hip: 0.875, lean: 10, sprint: 15, hand: [0.27, 0.92, -0.06], elbow: [0.5, 0, -1] },
	quick: 1,
	sinks: 0.8,
	springs: 1,
	rocked: 1.02,
	dodge: { low: 0.6, leans: 0.35, high: 0.7, shoulder: 0 },
};

export const MOTIONS: Readonly<Record<Ways, Motion>> = { kestrel: KESTREL, basalt: BASALT, vesper: VESPER };

/** What's somebody's own of how they carry themselves, where the rest is as whoever's body they have (a named opponent's: see ladder.ts). */
export type OwnMotion = Partial<Omit<Motion, "ways" | "stance">> & { stance?: Partial<Stance> };

export const movedAs = (base: Motion, own: OwnMotion | undefined): Motion =>
	own ? { ...base, ...own, stance: { ...base.stance, ...own.stance } } : base;
