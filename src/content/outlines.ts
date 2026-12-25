/**
 * A line round each of the two of them in a colour that's always the same (Options, then Accessibility; off unless
 * it's asked for): blue for the first of them, the player, and orange for the other. Heroes, suits and opponents have
 * colours of their own, and a good many pairs of those are near enough the same, more still to somebody who can't tell
 * red from green. These two are far apart to every kind of sight there is (`tests/outlines.test.ts`).
 */
export const OUTLINES = {
	/** Whose is which: the first fighter's, and the second's. */
	colours: [0x3aa0ff, 0xffa020] as const,
	/** What each is called. */
	names: ["blue", "orange"] as const,
	/** How far out it goes from them, and how far out the dark edge round that does (pixels of a picture 720 high). */
	line: 1.8,
	edge: 3.1,
	/** How dark that edge is (0: none, 1: black): so that it's seen against a wall or a sky of its own colour. */
	dark: 0.7,
} as const;
