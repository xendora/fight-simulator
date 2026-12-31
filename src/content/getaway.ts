import type { PropDef } from "./props";

/**
 * Somebody's sitting in one of the parked cars: by whichever place the fight starts at (see STARTS). Once they've had
 * enough of it they start it up and drive off through the streets, as far from it as those go. It's the one car a round,
 * and it stays where it has got to for the rest of the match. They run nobody down but the two whose fault it is: for
 * anybody else in the road they stop, leaning on the horn. Metres, seconds, and ticks.
 */
export const GETAWAY = {
	/**
	 * They sit tight for the first of it. After that they'll stand so much of either of the two this near (ticks, on and off;
	 * no two of them alike), and each fright they have is as bad as so much more of that.
	 */
	waits: 120,
	near: 4.5,
	nerve: [120, 420],
	fright: 150,
	/** It's this long pulling out: the engine turns over, the lamps come on, and the horn goes. */
	starts: 45,
	/** How fast it goes, how quickly it picks up and brakes, and how fast it takes a corner, and how wide (its radius). */
	speed: 8,
	picksUp: 4,
	brakes: 9,
	corner: { speed: 4.2, round: 2.6 },
	/**
	 * Going at least this fast it knocks down whoever of the two is in front of it: this share of what it would do thrown,
	 * and with its `brakes` on it goes on after them at this share of what something thrown would.
	 */
	hits: { from: 3, share: 0.4, brakes: 0.42 },
	/** For anybody else in the road (or one of the two, lying there) it stops, so far short of them; so far to either side of it, too. */
	stops: { short: 0.7, aside: 0.3 },
	/** Held up, it sounds its horn this often; and held up for so long, whoever's in it gives it up. */
	horn: 40,
	held: 120,
	/** So do they once it has been hit for so much (health points), or it has hit somebody: they get out, and run. */
	enough: 30,
	/** They're this long getting out of it, once it has come to rest. */
	out: 25,
} as const;

/** Where a car somebody's sitting in is parked, and the way it takes from there: the corners it goes by, and where it ends up. */
export interface GetawayWay {
	/** Which of the arena's props it is. */
	car: number;
	way: readonly (readonly [x: number, z: number])[];
}

interface Parked {
	from: readonly [number, number];
	way: GetawayWay["way"];
}
/** Each of them by where it's parked, and its way: clear of everything there is in the street as a fight starts. */
const CARS = {
	/** The green one by the kiosk: west past the corner shop, and round behind it. */
	kiosk: {
		from: [-7.5, -12.5],
		way: [
			[-12.2, -12.4],
			[-17, -9.6],
			[-28.1, -9.5],
			[-28.1, -27],
		],
	},
	/** The white van off the plaza: east past the diner, and down behind the warehouse. */
	plaza: {
		from: [12.6, 7.6],
		way: [
			[12.6, 10.2],
			[17, 9.4],
			[28, 9.3],
			[28, 27],
		],
	},
	/** The dark one behind the diner: straight down the back of the block. */
	diner: {
		from: [27.2, -8],
		way: [
			[27.2, -6.5],
			[28.2, -1.5],
			[28.5, 2],
			[28.5, 27],
		],
	},
	/** The brown van by the bank: up the back of the block on that side. */
	bank: {
		from: [-27.3, 9],
		way: [
			[-27.3, 7.5],
			[-28.2, 2.5],
			[-28.5, -1],
			[-28.5, -27],
		],
	},
	/** The yellow one by the petrol station: round into the road beside it, as far as that goes. */
	station: {
		from: [6, 12.5],
		way: [
			[8.8, 12.5],
			[8.8, 23.2],
		],
	},
	/** The taxi behind the warehouse: along the back of that, and up its far side. */
	warehouse: {
		from: [10, 27.3],
		way: [
			[14, 27.3],
			[28.2, 28],
			[28.2, 13],
		],
	},
} as const satisfies Record<string, Parked>;

/** Which of them it is at each of the STARTS, in their order. */
const WHICH: readonly Parked[] = [
	CARS.kiosk,
	CARS.plaza,
	CARS.diner,
	CARS.kiosk,
	CARS.bank,
	CARS.plaza,
	CARS.plaza,
	CARS.station,
	CARS.warehouse,
];

/** The one who has had enough of a fight that starts there (see STARTS), if that car is one of these. */
export function getawayFrom(start: number, props: readonly PropDef[]): GetawayWay | undefined {
	const g = WHICH[start];
	const car = g ? props.findIndex((p) => p.at.x === g.from[0] && p.at.z === g.from[1]) : -1;
	return g && car >= 0 ? { car, way: g.way } : undefined;
}
