/**
 * How thick a fighter is round their joints, as they're drawn (one skin sculpted over them: `src/paint/body`): where a
 * blow of theirs ends, what one lands on, and what their cape lies on. Only to look at: the simulation's capsules and
 * hitboxes are something else, and so are the balls clearance goes by (see `Clearance`), which are bigger.
 */

/** Metres, a body of ordinary size; and all but a head is wider by its wearer's build (`HeroLook.bulk`). */
export interface Thick {
	/** Half a head: across, up, and from front to back. */
	head: readonly [across: number, up: number, deep: number];
	/** The trunk from its middle to its front: between two joints, or at one. */
	throat: number;
	chest: number;
	ribs: number;
	abs: number;
	belly: number;
	pelvis: number;
	/** Limbs, half way along each. */
	forearm: number;
	thigh: number;
	shin: number;
	/** How far what strikes goes on past its own joint. */
	fist: number;
	foot: number;
	elbow: number;
	knee: number;
	shoulder: number;
}

export const THICK: Readonly<Thick> = {
	// (Each measured on the three of them as they're made: see tests/bodies.test.ts.)
	head: [0.083, 0.117, 0.108],
	throat: 0.097,
	chest: 0.114,
	ribs: 0.108,
	abs: 0.098,
	belly: 0.122,
	pelvis: 0.115,
	forearm: 0.049,
	thigh: 0.083,
	shin: 0.055,
	fist: 0.065,
	foot: 0.06,
	elbow: 0.039,
	knee: 0.05,
	shoulder: 0.085,
};
