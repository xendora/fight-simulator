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
	/** They watch from this far off (metres: each their own), and stay where they are till they're this much out. */
	ring: [7.5, 12.5] as const,
	ringSlack: 3,
	/** (But they step back sooner: from a fight this much nearer than that, or a fighter within so far of them.) */
	stepBack: 1.2,
	shy: 5.5,
	/** Running from something, the curious go this much further off than they like to watch from, and turn to look (metres). */
	enough: 2.5,
	/** A banner stays up over whoever's going no faster than this: anything short of a run (m/s). */
	carries: 3,
	/** And it's down over whoever's under an awning, or this near to being (metres): it's as wide as that each side of them. */
	cloth: 0.8,
	/** A fighter this close sends even the curious (and the busy) running. */
	tooClose: 3.3,
	/** Out of the way of a car that's coming, so far ahead of it, and no further off to its side than this (metres). */
	aside: { ahead: 7, off: 1.2 },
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
	/** A body going at least this fast (m/s: a sprint, a body flung or thrown) puts a shade down. (What it does to a person: see HARM.) */
	killSpeed: 10,
	/** Someone hurt or killed is seen to be from this far off (metres). */
	horror: 7,
	/** They keep this far off what's burning, and off a shade that has come up beside them (metres). */
	heat: 5,
	haunted: 3.2,
	/** A piece of a building hits whoever it lands on while it's moving at least this fast (m/s), for this many ticks after it broke loose. */
	debrisSpeed: 3,
	debrisFor: 150,
	/** How long they lie where they fell, if they're none the worse for it (seconds). */
	downFor: 2.4,
	/** Their size for keeping them out of things (metres). */
	radius: 0.3,
	/** They start at least this far from where the fight does (metres). */
	clearOfFight: 7,
	gravity: 20,
} as const;

/**
 * A fight has its crowd from the first punch: so many of the curious (of the whole street; fewer of a smaller one) are
 * there as a round starts, watching, each about as far off as they like to be and clear of the two of them
 * (`CROWD.clearOfFight`). The camera's behind one of those two and looks past them at the other, so `share` of the crowd
 * are within `ahead` of straight on from there, and nobody's within `behind` of straight back (radians, either side).
 * They're `apart` from each other (metres), so that each has room for a banner.
 */
export const GATHERED = {
	many: [16, 20] as const,
	share: 0.75,
	ahead: (70 * Math.PI) / 180,
	behind: (45 * Math.PI) / 180,
	apart: 1.4,
} as const;

/**
 * Whoever's watching has a place of their own round the fight, some way round it and about as far off as they like to be
 * (`CROWD.ring`), and goes along with it as it moves, so the ring stays a ring. They choose it as they come, and look for
 * a better one every so often (`again`, seconds): somewhere there's a clear view of the fight (no nearer than `least`
 * metres; `offWalls`: and they stand this far short of whatever's behind them), with nobody else within `room` (radians
 * round it), not far to go (`far`: what a radian of it counts for, where all the room there is counts for one), and best of
 * all where the camera looks. That's from behind one of the two, and in close from half way round to one side: the nearer
 * to straight back past that one, the worse (up to `behind`). They don't change for next to nothing (`better`). `ways`:
 * how many places round it they look at.
 *
 * The crowd takes the way the two of them stand as the camera does, turning no faster than `turns` (radians a second).
 */
export const PLACES = {
	ways: 24,
	again: [1, 2.5] as const,
	least: 6,
	offWalls: 1.5,
	room: (30 * Math.PI) / 180,
	far: 0.25,
	behind: 0.6,
	better: 0.35,
	turns: 1.5,
} as const;

/** What somebody's there for, if it's their work, once the city has answered a fight (see ANSWER in content/answer.ts). */
export type Job = "camera" | "sound" | "police" | "medic";

/**
 * The press: two of those who are watching as a round starts, side by side where the fight's best seen from, one with a
 * camera on their shoulder and one with a microphone on a pole. They're people like any other to everything else.
 */
export const PRESS = {
	/**
	 * The one with the camera likes to be this far off (metres), or a little further; and this far round from straight on
	 * (radians), to either side, or as near that as there's room, a step at a time: no further round than would be `seen`
	 * from behind whoever the player's own camera's behind, if it can be helped.
	 */
	ring: 8,
	further: [0, 0.8, 1.6, 2.4, 3.2] as const,
	round: { best: 0.32, step: 0.06, least: 0.08, seen: 1 },
	/** The one with the microphone goes this far to the side of them, and after them once it's this much further off (metres). */
	beside: 1.15,
	slack: 0.7,
	/** Neither of them starts nearer than this to anything standing in the street (metres), nor where there's a van in the way of it, with their eyes this high. */
	clear: 0.35,
	eyes: 1.6,
	/** They keep to where the camera looks more than most do: what being behind it counts for (see PLACES). */
	behind: 1.5,
} as const;

/**
 * The police, by their cars (see POLICE in content/police.ts): each of them keeps to one spot, watching the fight. They run
 * from it like anybody else, but only once it's on top of them, and then they come back. Metres, metres a second, seconds.
 */
export const OFFICER = {
	/** They're there once they're this near to it, and go after it again once they've been pushed this far off. */
	near: 0.3,
	off: 0.6,
	/** How fast they go back to it. */
	speed: 2.2,
	/** They wait to, for as long as either of the fighters is this near to it; and if they can't get there in this long, where they are will do. */
	clear: 6,
	tries: 12,
} as const;

/**
 * Somebody hurt before a round began, and a medic with them: sat on the ground a little way back from the fight, and on a
 * knee beside them. They're two of those who'd only be passing. They stay at it till the fight comes near them; and from
 * then on the medic's there for whoever is killed. Metres, seconds, metres a second, radians.
 */
export const MEDIC = {
	/**
	 * Where: from so far off the middle of it to so far, no nearer than this to either of the two (or, with nowhere better
	 * to be, than the `least`), and with so much room for each of them.
	 */
	ring: [7.5, 15] as const,
	clear: 7.2,
	least: 5.2,
	room: 1.15,
	/**
	 * ...and where they're seen as the round's called: past the fight, with nothing in the way as `low` down as they are and
	 * nobody stood in front of them. No more than so many of those who are watching are `moved` along for it.
	 */
	low: 0.6,
	moved: 3,
	/**
	 * Of all those places it's the nearest to the camera: with a radian off the middle of the picture as good as so many
	 * metres further off (and none more than so `wide` of it), and so is being nearer the two of them than they'd like.
	 */
	middle: 12,
	wide: 0.52,
	close: 9,
	/**
	 * Where the picture's taken from: so far back from the middle of the fight, so far over to one side of that and so high
	 * up. Behind whichever of the two it is; or side on, and from further over where there's a wall in its way.
	 */
	eyes: {
		behind: [{ back: 8.5, aside: 2.7, up: 4.1 }],
		side: [
			{ back: 6.8, aside: 0, up: 2.8 },
			{ back: 6.8, aside: -3.5, up: 2.8 },
		],
	},
	/** The medic's this far from whoever it is, and so far round to one side of them from there, or square to it: not in front of them. */
	beside: 0.82,
	off: [0.85, 1.5],
	/** They're this far to the side of the way a parked car may drive off by (see GETAWAY: from its middle to theirs). */
	road: 2,
	/** Whoever's hurt is up and off once either of the two is this near, or after so long. */
	near: 4.4,
	lasts: 45,
	/** The medic goes to somebody killed before anyone who isn't so many times nearer, from as much further off, and this fast. */
	reach: 2.5,
	speed: 3.4,
} as const;

/**
 * What the fight does to one of them that it hits, by how hard it was and nothing else: the speed it puts into them
 * (m/s). From `kills` they don't get up again. Less, it hurts: they lie where they land for a while, get slowly to their
 * feet and limp away for good; and hit again, by anything at all, it kills them. (What comes in the same `moment` as what
 * hurt them, the next car along going up, the pieces of a wall, is no other blow: it does what it would have by itself.)
 * Only somebody run into by a fighter at no more than a run, which is under `hurts`, or put down again, or shoved out of
 * the way by someone breaking out, is none the worse for it.
 *
 * What's run, flung or thrown into them puts in its own speed, by what weighs behind it against them (`harmOf`): a sprint
 * or a crate hurts, a dash or a car kills. What has no weight of its own to go by is given as so hard at the heart of it,
 * and comes down to `hurts` as far out as it takes anyone off their feet.
 */
export const HARM = {
	kills: 8,
	hurts: 5,
	moment: 1.5,
	/** What one of them weighs, and what a fighter's body counts as (kg). */
	mass: 70,
	body: 90,
	/** The heart of a blast. */
	blast: 11,
	/** Under a stomp, from the weakest there is to one from as high as they can jump. */
	stomp: [6, 13] as const,
	/** Right beside a wall as it's smashed in, from the least of a hole to the biggest. */
	wall: [5, 10] as const,
	/** A fighter's strike: this, and so much more for each X it's worth. */
	strike: [5, 1.2] as const,
	/** How fast what's swung in both hands is going when it gets there (m/s). */
	swing: 14,
	/** What comes down on them has the ground to crush them against: its speed counts so many times over. */
	under: 2,
	/** Hurt: how long they lie there and how long it takes them to get up (seconds), and how fast they limp (m/s). */
	lies: [3, 5] as const,
	rise: 1.6,
	limp: 0.9,
	/** They look for somewhere to go this far from the fight or more (metres), out of so many places. */
	away: 20,
	places: 12,
} as const;

/** What has frightened somebody, the most urgent first: for one of these they leave off whatever they were doing about one after it. */
export const CAUSES = ["fighter", "blast", "shade", "fire", "collapse", "death", "loud", "blow"] as const;
export type Cause = (typeof CAUSES)[number];

/** What they do about it (how each of them looks: `holdOf` in anim/crowdActs.ts). (Sat on the ground, it's that they're hurt: see MEDIC.) */
export type Act =
	| "run"
	| "crouch"
	| "duck"
	| "ward"
	| "shield"
	| "mouth"
	| "ears"
	| "flinch"
	| "point"
	| "kneel"
	| "sit";

/** One thing they do: for how long (seconds: each their own), and backing away from it how fast meanwhile (m/s). */
export interface Reaction {
	act: Act;
	lasts: readonly [number, number];
	backs?: number;
	/** The share of them who do it at all (left out: everybody). */
	odds?: number;
}

/**
 * What they do about whatever has frightened them, by what it was: one thing after another, and then back to what they
 * were about. `near` is for whoever is near enough to it to be in trouble (`FEAR.near`), `far` for the rest of those it
 * frightens (left out: it's the same for them). The nervous end any of it by running.
 */
export const FRIGHT: Readonly<Record<Cause, { near: readonly Reaction[]; far?: readonly Reaction[] }>> = {
	/** A fighter coming at them: they run for it. */
	fighter: { near: [{ act: "run", lasts: [CROWD.fleeFor, CROWD.fleeFor] }] },
	/** Something blowing up: thrown into a crouch, a hand to the ground; and from near it, off as soon as they can. */
	blast: {
		near: [
			{ act: "crouch", lasts: [0.35, 0.8] },
			{ act: "run", lasts: [2.7, 3.5] },
		],
		far: [{ act: "crouch", lasts: [0.5, 1.2] }],
	},
	/** A shade come up beside them: back from it with their hands out in front of them, for as long as it's there. */
	shade: { near: [{ act: "ward", lasts: [0.4, 0.9], backs: 2.3 }] },
	/** Something burning: back from the heat of it, a forearm up against it, till they're clear of it. */
	fire: { near: [{ act: "shield", lasts: [0.6, 1.3], backs: 1.7 }] },
	/** A building coming down: they duck, arms over their heads; get out from under it, if they are; and point at it. */
	collapse: {
		near: [
			{ act: "duck", lasts: [0.25, 0.55] },
			{ act: "run", lasts: [1.3, 2.2] },
			{ act: "point", lasts: [1.5, 2.8], odds: 0.5 },
		],
		far: [
			{ act: "duck", lasts: [0.7, 1.5] },
			{ act: "point", lasts: [1.5, 3], odds: 0.6 },
		],
	},
	/** Somebody killed, or lying there hurt: a hand to their mouth, and a step back from it. */
	death: {
		near: [{ act: "mouth", lasts: [2.5, 4.5], backs: 0.5 }],
		far: [{ act: "mouth", lasts: [2.5, 4.5] }],
	},
	/** A stomp, a thunderclap: their hands over their ears. */
	loud: {
		near: [
			{ act: "ears", lasts: [0.7, 1.2], backs: 1 },
			{ act: "run", lasts: [2, 3] },
		],
		far: [{ act: "ears", lasts: [0.9, 1.8] }],
	},
	/** A heavy blow, or something broken over somebody: they flinch from it. */
	blow: {
		near: [
			{ act: "flinch", lasts: [0.2, 0.4] },
			{ act: "run", lasts: [2.5, 3.5] },
		],
		far: [{ act: "flinch", lasts: [0.35, 0.7] }],
	},
};

/** How frights go (see FRIGHT). Distances in metres, times in seconds. */
export const FEAR = {
	/** Within this share of how far off a thing frightens anyone, they're near it. */
	near: 0.6,
	/** Running, what they're running from counts from within this far. */
	from: 12,
	/** Someone who's seen a body isn't shocked by another for so long. */
	shock: 12,
	/** For this long after someone's killed, nobody within this far of the body cheers, or holds a banner up. */
	hush: { lasts: 10, within: 10 },
	/**
	 * And later, somebody goes over to them and down on a knee: this long after (and so long after the first of them, the
	 * next: up to `most`), from no further off than `from`, if neither fighter is within `clear` of it. They go at `speed`
	 * (m/s), kneel this far from the middle of whoever it is, and stay a while. Nobody goes to one that's lain there
	 * longer than `till`.
	 */
	mourn: {
		after: [4, 7] as const,
		next: [1, 3] as const,
		most: 2,
		from: 14,
		clear: 6,
		speed: 1.9,
		beside: 1,
		lasts: [7, 13] as const,
		till: 30,
	},
} as const;

/** How hard something of that weight (kg) is on one of them, going at that speed (m/s): the speed it puts into them. */
export const harmOf = (speed: number, mass: number): number => (speed * mass) / (mass + HARM.mass);
