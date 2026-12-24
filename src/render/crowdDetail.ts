import type { InPicture } from "./inPicture";

/** How somebody's drawn in a frame: not at all (they're out of the picture), simply (small in it), or in full. */
export const NOT = 0;
export const SIMPLY = 1;
export const IN_FULL = 2;

export const DETAIL = {
	/**
	 * Somebody's drawn in full from where a metre of them takes this much of the picture's height: 50 pixels of 720, or
	 * some 15 m off as a fight's camera mostly sees them. (By that, and not how far off they are: a film's long lens
	 * brings near whoever's across the street.)
	 */
	full: 1 / 14.4,
	/**
	 * And simply again only once they're this share of that size, or some 26 m off: a fight's camera is forever coming in
	 * and going back, and whoever's near the line would go back and forth with it.
	 */
	margin: 0.6,
	/** The furthest any of somebody is from their hips, whatever they're doing (metres, for the standard figure). */
	reach: 1.5,
} as const;

/** Who's drawn how, by the picture that's being taken of them. */
export class Detail {
	/** How each of them was, last frame. */
	private readonly was: Uint8Array;

	constructor(people: number) {
		this.was = new Uint8Array(people);
	}

	/** How whoever's hips are here is drawn in this one (`size`: how big they are). */
	of(
		who: number,
		{ x, y, z }: Readonly<{ x: number; y: number; z: number }>,
		size: number,
		picture: InPicture,
	): number {
		let as: number = NOT;
		if (picture.sees(x, y, z, DETAIL.reach * size)) {
			const line = DETAIL.full * (this.was[who] === IN_FULL ? DETAIL.margin : 1);
			as = picture.size(x, y, z) >= line ? IN_FULL : SIMPLY;
		}
		this.was[who] = as;
		return as;
	}
}
