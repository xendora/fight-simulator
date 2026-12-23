/** The people in the street, and what becomes of them (see `Crowd`). Distances in metres, speeds in m/s, times in seconds. */
export const CROWD = {
	/** How many people are in the street. */
	count: 44,
	walkSpeed: 1.3,
	runSpeed: 4.6,
	/** A fighter this close sets the nervous running (metres), and for how long (seconds). */
	scareRange: 8,
	fleeFor: 3.5,
	/** Shares of the street: who stops to watch, and who has somewhere to be (the rest are nervous). */
	curious: 0.64,
	busy: 0.12,
	/** Of those who watch, the share who've picked a side and brought a banner. */
	fans: 0.72,
	/** How many slogans each fighter has to choose from (see content/slogans.ts). */
	slogans: 20,
	/** They notice a fight within this far (metres), a moment after it comes in sight (seconds: each their own). */
	noticeRange: 30,
	noticeAfter: [0.4, 7] as const,
	/** The fighters count as one fight to watch when they're within this far of each other; apart, people watch the nearer. */
	together: 13,
	/** They watch from this far off (metres: each their own), and never mind being this much out either way. */
	ring: [6.2, 11.5] as const,
	ringSlack: 1.6,
	/** A fighter this close sends even the curious (and the busy) running. */
	tooClose: 3.3,
	/** How long they watch before moving on (seconds), and how long before they drift back. Those with a banner stay. */
	patience: [25, 75] as const,
	away: [8, 22] as const,
	/** Watchers keep this far from each other (metres). */
	elbowRoom: 0.95,
	/** How many watch from windows. */
	peepers: 12,
	/** A body going faster than this (m/s) within this distance bowls them over. */
	bowlSpeed: 6,
	bowlRange: 1.1,
	/** Bowled over by a body going at least this fast (m/s: a sprint, a body flung or thrown), they don't get up. */
	killSpeed: 10,
	/** Those who see someone killed within this far (metres) run. */
	horror: 7,
	/** A piece of a building kills whoever it lands on while it's moving at least this fast (m/s), for this many ticks after it broke loose. */
	debrisSpeed: 3,
	debrisFor: 150,
	/** How long they lie where they fell (seconds). */
	downFor: 2.4,
	/** Their size for keeping them out of things (metres). */
	radius: 0.3,
	/** They start at least this far from where the fight does (metres). */
	clearOfFight: 7,
	gravity: 20,
} as const;
