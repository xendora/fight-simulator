import type { Made } from "./city";

/**
 * What a fight leaves lying on the ground besides its holes, its blood and a blast's soot: the dust of a wall that has
 * come down, the oil from under a wreck, the water of a broken main, what something heavy scores in the stones as it
 * slides over them, and the prints of whoever has walked through any of it. Only to look at, and clean again for the
 * next fight. Metres and seconds.
 */
export const STAINS = {
	/**
	 * A piece of a building leaves dust round where it lands, or where it's knocked to bits (`broke`), if that's no
	 * higher than `up`: so far out, and so thick at its middle (0..1; they add up: a wall's worth is all dust, an odd
	 * block's a dusting). And so does what a body flung into a boundary wall brings down off it, this far out from the
	 * wall (as thick as that at its hardest).
	 */
	dust: {
		landed: { reach: [1.8, 3.6], much: 0.27, up: 1.7 },
		broke: { reach: [1, 1.9], much: 0.17, up: 3.2 },
		wall: { reach: [0.7, 1.3], much: 0.5, out: 0.7 },
		/** What there is of it in each stuff, next to stone; and how red brick's is (the rest of it is plaster). */
		of: {
			brick: 1,
			concrete: 1,
			plaster: 1,
			glass: 0.25,
			wood: 0.35,
			metal: 0.1,
			tin: 0.1,
			soft: 0.3,
			canvas: 0.2,
		} satisfies Record<Made, number>,
		brick: 0.75,
	},
	/**
	 * What runs out and spreads: how far it gets, from the least to the most, and how long it takes to. Oil, from the
	 * engine of a car that's wrecked or cut in two, and again wherever that's knocked to (once it has come to rest so
	 * far from the last pool of it: `moved`; so many of them at the `most`). Water, from the main under a hydrant.
	 */
	pools: {
		oil: { radius: [1.35, 1.75], takes: 9, moved: 1.4, most: 3 },
		water: { radius: [2.4, 3], takes: 14 },
	},
	/**
	 * Something at least so heavy (kg) sliding over the ground at so fast or more (m/s) leaves a mark wherever it's
	 * `near` enough to touch: scores in the stone, or a tyre's rubber if it's on its wheels and going sideways; a length
	 * of it every so far, and so wide (half of it). And a car somebody pulls away in leaves rubber under the wheels that
	 * drive it for so far, and one that's stopped short, under all four.
	 */
	slides: {
		mass: 50,
		from: 1.1,
		near: 0.07,
		every: 0.34,
		wide: { scores: 0.17, rubber: 0.1 },
		skids: { goes: 1.7, stops: 3 },
	},
	/**
	 * Prints. A foot is down when its ankle is this near the ground, and has been lifted when it's this far off it. One
	 * that has been in something leaves so many prints of it, each fainter than the last, that are gone after so long.
	 * And one that comes down in dust at least so thick leaves its print in that.
	 */
	prints: {
		down: 0.125,
		up: 0.165,
		size: { long: 0.145, wide: 0.058, ahead: 0.05 },
		steps: { water: 8, oil: 9, dust: 6 },
		lasts: { water: 14, oil: Number.POSITIVE_INFINITY, dust: Number.POSITIVE_INFINITY },
		inDust: 0.3,
	},
	/**
	 * What a mark does to the colour of the stone it's on (times this much of its red, green and blue), on the roads'
	 * dark setts and on anything paler, and how much of it there is at its freshest (0..1).
	 */
	tones: {
		water: { road: [0.42, 0.44, 0.5], pale: [0.55, 0.57, 0.62], much: 1 },
		oil: { road: [0.3, 0.29, 0.28], pale: [0.24, 0.22, 0.2], much: 0.9 },
		dust: { road: [2.7, 2.45, 2.15], pale: [1.16, 1.12, 1.05], much: 0.75 },
		inDust: { road: [0.5, 0.5, 0.52], pale: [0.72, 0.72, 0.72], much: 0.8 },
		scores: { road: [3, 2.8, 2.55], pale: [1.62, 1.58, 1.5], much: 1 },
		rubber: { road: [0.4, 0.4, 0.42], pale: [0.38, 0.37, 0.37], much: 0.8 },
	},
	/** The most marks (prints, scores and rubber) there are at once: the oldest go first. */
	marks: 480,
} as const;

/** What a mark is of. */
export type ToneName = keyof typeof STAINS.tones;
