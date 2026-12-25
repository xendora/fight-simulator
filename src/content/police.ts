import type { PropDef } from "./props";

/**
 * The police, once the city has answered a fight (see ANSWER): two cars of theirs, stopped where the streets round it can
 * be shut, each with a pair of low barriers and two officers. All of it is props and people like any other, to be thrown,
 * broken and run down as they are.
 *
 * Where a round starts says where they are (see STARTS): one of them is always where whoever the camera's behind looks,
 * clear of the two of them, of the street's doors, and of the way its parked car drives off by. Each car has places of
 * its own, so the two never want the same one. Metres, and degrees.
 */
export const POLICE = {
	/** What their cars are painted: nobody else's is, which is how a car is known for one of them. */
	paint: 0x161b26,
	/**
	 * The lamps on the roof go round once in so long (seconds), with two beams to a turn: one comes by every other half of
	 * that, coming up and going down as it does, and never on and off. (With "Impact flashes" off they don't go round.)
	 */
	turn: 3.2,
	/** They come up in so long as the round starts, and go out as quickly once the car's too far gone (seconds). */
	lit: 0.4,
} as const;

/** Something stood there: where, and which way round. */
type Stand = readonly [x: number, z: number, degrees: number];
type Spot = readonly [x: number, z: number];

/** One place for a car of theirs: that, its two barriers, and where its two officers keep to. */
interface Stop {
	car: Stand;
	boards: readonly [Stand, Stand];
	posts: readonly [Spot, Spot];
}

/** The first car's places, and the second's. */
const FIRST = {
	/** Across the street between the apartments and the diner. */
	east: {
		car: [21.7, -9.35, 12],
		boards: [
			[21, -12.7, 95],
			[22.4, -5.8, 98],
		],
		posts: [
			[19.9, -10.5],
			[20.9, -6.6],
		],
	},
	/** At the end of the street by the petrol station, along the wall. */
	south: {
		car: [-13, 28, 95],
		boards: [
			[-9.9, 28.2, 84],
			[-15.9, 25.7, 92],
		],
		posts: [
			[-11.9, 26.4],
			[-9.3, 26.6],
		],
	},
	/** Behind the corner shop. */
	corner: {
		car: [-23.5, -28, 95],
		boards: [
			[-25.2, -24.7, 24],
			[-20.3, -28.3, 96],
		],
		posts: [
			[-25.2, -26.2],
			[-23.2, -26.3],
		],
	},
} as const satisfies Record<string, Stop>;
const SECOND = {
	/** Across the street between the bank and the offices. */
	west: {
		car: [-18.1, 9.75, 10],
		boards: [
			[-18.7, 6.35, 96],
			[-17.4, 13.1, 94],
		],
		posts: [
			[-16.4, 11],
			[-17.2, 7.1],
		],
	},
	/** On the plaza, on the kiosk's side of it. */
	plaza: {
		car: [3.6, -6.5, 25],
		boards: [
			[1.9, -9.7, 115],
			[5.3, -2.9, 115],
		],
		posts: [
			[5.6, -6.4],
			[1.7, -5.8],
		],
	},
	/** ...and on the petrol station's. */
	shelter: {
		car: [3.9, 6.3, 160],
		boards: [
			[5, 2.7, 75],
			[3.5, 9.7, 100],
		],
		posts: [
			[5.8, 7.5],
			[5.9, 4.8],
		],
	},
	/** Behind the warehouse. */
	back: {
		car: [16.4, 28.2, 100],
		boards: [
			[13.2, 27.2, 88],
			[19.8, 28.2, 94],
		],
		posts: [
			[14.9, 26.3],
			[13.7, 25.6],
		],
	},
} as const satisfies Record<string, Stop>;

/** Where the two of them are, for each of the STARTS, in their order. */
const STOPS: readonly (readonly [Stop, Stop])[] = [
	[FIRST.east, SECOND.west],
	[FIRST.south, SECOND.west],
	[FIRST.corner, SECOND.plaza],
	[FIRST.corner, SECOND.plaza],
	[FIRST.east, SECOND.plaza],
	[FIRST.south, SECOND.shelter],
	[FIRST.east, SECOND.back],
	[FIRST.south, SECOND.west],
	[FIRST.south, SECOND.west],
];

/** What there is of theirs as a round starts: their cars and their barriers, always as many and in the same order; and where their officers keep to. */
export interface Cordon {
	things: PropDef[];
	posts: { x: number; z: number }[];
}

/** All of it, for a round that starts there. */
export function cordonAt(start: number): Cordon {
	const stops = STOPS[start] ?? (STOPS[0] as (typeof STOPS)[number]);
	const stood = (kind: PropDef["kind"], [x, z, degrees]: Stand, color?: number): PropDef => ({
		kind,
		at: { x, z },
		yaw: (degrees * Math.PI) / 180,
		...(color !== undefined && { color }),
	});
	return {
		things: [
			...stops.map((s) => stood("car", s.car, POLICE.paint)),
			...stops.flatMap((s) => s.boards.map((b) => stood("trestle", b))),
		],
		posts: stops.flatMap((s) => s.posts.map(([x, z]) => ({ x, z }))),
	};
}
