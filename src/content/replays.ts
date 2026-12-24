/** Fights kept to be watched again (see src/replay). */
export const REPLAYS = {
	/** The last so many fights are kept by themselves, and as many more as this if the player says to keep them. */
	last: 10,
	kept: 20,
	/**
	 * Most letters in a link, all told. Browsers take far longer ones, but a message in a chat is often no more than two
	 * thousand. A fight that comes to more is sent as its last round alone, the one that decided it.
	 */
	link: 1900,
} as const;

/** Where a fight is watched from: behind either of them, from the side with both in the picture, or shot as a film is. */
export type WatchedFrom = "one" | "two" | "side" | "film";
export const WATCHED_FROM: readonly WatchedFrom[] = ["one", "two", "side", "film"];

/** How fast it's played: to see just what it was that landed. */
export const PACES = [
	{ pace: 1, name: "Full speed" },
	{ pace: 0.5, name: "Half" },
	{ pace: 0.25, name: "A quarter" },
] as const;
