/**
 * What one round leaves of the street for the next one of the same match (see `Wreck` in src/sim/wreck.ts): the holes, the
 * posts down, the wrecks where they came to rest, and some of the rubble. Between the two it has been cleared up a
 * little, and most of all where the next round starts. Distances in metres.
 */
export const WRECK = {
	/** The share of the rubble, and of the furniture that's been knocked about, that's left lying there after each round. */
	left: 0.5,
	/**
	 * What isn't where it was put is cleared away this near to either fighter's start, or to the line between them. And up
	 * on a roof there has to be all of it this near to that, or the round starts down beside it.
	 */
	clear: { rubble: 1.4, things: 1.6, roof: 0.8 },
	/** A thing that has only been pushed about there goes back to its place, if there's this much room round it. */
	room: 0.15,
	/** What has come to the fight since (see POLICE) stands on clear ground: no rubble this near to it, and nothing that touches it. */
	come: { rubble: 0.6, things: 0.1 },
	/** How long it's all left to come to rest before anybody sees it, at most (ticks), and how still is still (m/s). */
	settles: 180,
	still: 0.06,
};
