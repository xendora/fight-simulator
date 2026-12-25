/**
 * How the city answers a fight that goes on (see `Answer` in src/answer.ts). One number says how far that has got: 0,
 * nobody has noticed; 1, there are sirens, far off; 2, they're here, the press and the police; 3, there's a helicopter
 * over it, and a medic in the street. What a round brought on is there from the start of the next. Within a round, only
 * what's no more than heard, or is out of everybody's reach, can still come, as the fight heats up: what can be touched is
 * there from its start or not at all.
 */
export type Step = 0 | 1 | 2 | 3;

const NEVER = Number.POSITIVE_INFINITY;

export const ANSWER = {
	/**
	 * From when on each of the three (the sirens; the press and the police; the helicopter and the medic) is there from the
	 * start: which round of a match, which wave of survival and which rung of the ladder (a long night, either of those, so
	 * a step at a time); and today's fight, which is one round and no more, has the sirens. (In a match the first two are
	 * both there in the second round: a good many have no third.)
	 */
	from: {
		match: [2, 2, 3],
		survival: [2, 3, 4],
		ladder: [2, 3, 5],
		daily: [1, NEVER, NEVER],
	},
	/**
	 * How hot a fight has to be (see HEAT) for the first siren in a round that began with none, and for the helicopter to
	 * come to one that began with the police there.
	 */
	heat: { sirens: 0.2, helicopter: 0.45 },
	/** How far it has to have got, as a round starts, for each of those who come to it to be there. */
	there: { press: 2, police: 2, medics: 3 },
} as const;

/**
 * Which siren it is, by its sound: a patrol car's, up and down; an ambulance's, high and low; a fire engine's, wound up
 * and run down.
 */
export type SirenLoop = "wail" | "hilo" | "growl";

/**
 * The sirens. Each goes about the city in its own time: one comes by, on some road or other beyond the walls, and it's a
 * good while before the next of them. So it's a city, and not an alarm. Seconds, and metres.
 */
export const SIRENS = {
	/** How often one of each comes by, how long that can be heard for, and when the first of them does. */
	each: [
		{ loop: "wail", every: 31, long: 14, first: 0 },
		{ loop: "hilo", every: 47, long: 12, first: 17 },
		{ loop: "growl", every: 67, long: 18, first: 33 },
	] as readonly Readonly<{ loop: SirenLoop; every: number; long: number; first: number }>[],
	/**
	 * How fast it goes (m/s), and how far out the road it's on is, one or the other of these (see OUTSKIRTS: the roads
	 * there are beyond the walls): before they're here, and once they are.
	 */
	speed: 16,
	roads: { far: [118, 158], near: [78, 118] },
	/**
	 * Once they're here, so many of them are coming to it too: to a corner of the road round the walls, this far from the
	 * middle each way, where it's cut off as it stops, and runs down for so long.
	 */
	comes: 0.4,
	corner: 38,
	runsDown: 0.45,
	/** It's as loud as it gets this near (m, from the middle of the block: that corner), and less by the distance to this power. */
	loudest: 54,
	falls: 1,
	/** As near as the first of these it's in the clear, and from the second on there's only the dulled of it left. */
	dulls: [54, 200],
	/** It comes round the last corner, and goes round the next: it's so long coming up, and going. */
	fades: 3,
	/**
	 * How long there have been sirens for as a round starts that has them, by how far it has got: one's heard going by as
	 * it's called; or, with the police there, the last of them is only now pulling up, and is cut off on "Fight!".
	 */
	already: [0, 5, 12.2, 12.2],
} as const;
