import type { ButtonName } from "../sim/input";

/**
 * What a thumb has on a touch screen: the buttons there are on anything else, and two more, for what takes two of them
 * anywhere else. **Break** is every way out of being hit or held (Block and Grab together, or Grab), and **Hurl** the
 * super hurl (Grab, and then Jump while holding them). They and the two powers are the HUD's own icons (`POWERS` in
 * powerIcons.ts), big enough to press.
 */
export type ThumbButton = ButtonName | "Break" | "Hurl";

/**
 * Where each is: in from the side of the screen, up from its foot, and how big (the radius of it), all in the page's
 * pixels, of which a phone held sideways has six to a millimetre (one with a small screen, five).
 *
 * The thumb comes in over the corner, and rests between Punch and Kick, the two that are pressed over and over: a roll
 * of it does either, Punch over Kick as a fist's over a foot. The four round those are a stretch of it, and the four
 * past them, the furthest there is to go, are within 40 mm of the corner. What's beside what goes by what has to be
 * **slid** onto with something else still held, since there's only the one thumb for it:
 *
 * - from Dodge onto Punch or Kick, for a blow off a run (nothing's in the way of either);
 * - from Jump onto Punch, for the swoop out of a glide;
 * - from Block onto Grab, or back, which is the two together: breaking out, as Break itself is, just past them both.
 *
 * Tear, the hero's own power, Break and Hurl are in the order they have under a health bar, and Hurl's beside Grab,
 * which is where the thumb is when it's wanted.
 */
export const UNDER_THUMB: Readonly<Record<ThumbButton, readonly [aside: number, up: number, r: number]>> = {
	Punch: [48, 104, 34],
	Kick: [104, 48, 34],
	Jump: [40, 176, 27],
	Dodge: [101, 152, 27],
	Block: [152, 101, 27],
	Grab: [176, 40, 27],
	Tear: [88, 213, 24],
	Clap: [163, 163, 24],
	Break: [213, 88, 24],
	Hurl: [237, 32, 24],
};

export const TOUCH = {
	/**
	 * How far all of that is kept from the edges of the screen (px; or clear of the notch and the home bar, where they
	 * take more): so much of its width and of its height, between a least and a most. Right in the corner is where a
	 * thumb has to be bent double.
	 */
	aside: { share: 0.03, least: 12, most: 28 },
	foot: { share: 0.04, least: 10, most: 18 },
	/** On a screen higher than this (px) they're bigger by as much, up to so many times. */
	usual: { height: 390, most: 1.12 },
	/** Asked for bigger, so many times; but never up into the top of the picture, nor over so much of its width. */
	big: { times: 1.2, top: 96, share: 0.46 },
	/** A thumb put down so far outside a button (px) is on it all the same: on the nearest, if there are two. */
	slop: 12,
	/**
	 * The stick. All of a push is `full` px (8 mm) from where the thumb was put down, and under `dead` it's none, which
	 * is as much as a thumb rolls by itself. (The fight takes nothing under a third for a direction: 20 px.) `least` is
	 * how little it can come to with the edge of the screen in the way. `rest` is where its ring waits for a thumb, in
	 * from the side and up from the foot, and `r` how big that is.
	 */
	stick: { full: 48, dead: 8, least: 24, edge: 4, rest: [104, 80], r: 46 },
} as const;
