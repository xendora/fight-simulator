/**
 * A knockout's clip (see movie/clip.ts): the end of a match played again and
 * shot by a movie's director, to keep or to share. Times are the clip's own
 * seconds, which slow motion stretches the fight over, but for `before`,
 * which is the fight's.
 */
export const CLIP = {
	/** The picture: 1280 by 720, 30 frames a second, and the bits a second the encoder aims for. */
	width: 1280,
	height: 720,
	fps: 30,
	bitrate: 5_000_000,
	/** Seconds of the fight before the knockout it starts at, and of the clip after the knockout it ends at. */
	before: 6,
	after: 3.5,
	/** In from black over its first moment, with the two names and the round up, and then going. */
	fadeIn: 0.8,
	titleFor: 1.6,
	titleFade: 0.6,
	/** "Knockout" comes up so long after it came, taking so long, and the last of it goes to black. */
	koAfter: 1.1,
	koFade: 0.5,
	outFor: 0.7,
} as const;
