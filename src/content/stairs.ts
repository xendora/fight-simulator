import type { ChunkDef, Rect } from "./city";

/**
 * Stairs: how anybody gets upstairs on their own two feet. In the corner of a building's first room there's a straight
 * flight from each storey to the next, along the outer wall and built into it, all of them one above another, and in each
 * floor an opening over the flight that comes up through it. It goes up toward the corner and ends at a landing there: off
 * that to the side is the floor, and back along the opening's edge the foot of the next.
 *
 * A step is a block like any other of a building's (`ChunkDef`, kind `stair`): solid, and breaks. What's walked up isn't
 * the steps but a slope from the edge of one to the edge of the next (`Destruction.stairsUnder`, `onStairs` in
 * rules/moving.ts), so nobody goes up in jerks; what's drawn is the steps, and the feet of whoever's on them (see
 * anim/treads.ts).
 *
 * A building with no room for a flight (its corner room is shorter than `least` both ways) has only the opening.
 */
export const STAIRS = {
	/**
	 * A step's no higher than this, and a flight's no steeper than so much up for each metre along (44 degrees: from 45 on,
	 * a body goes up it at half the pace, and at 48 at a crawl).
	 */
	rise: 0.31,
	steepest: 0.965,
	/** Where there's room, a tread's this deep, and there's this much floor between the foot and the wall it faces. */
	deepest: 0.34,
	foot: 0.75,
	/**
	 * How far the landing at the head of it comes out from the corner (not as far as anybody's wide: they step off to the
	 * side with a heel on the stairs yet): so much, where there's room; and how much floor's left clear beside that, and
	 * the foot.
	 */
	landing: [0.12, 0.3],
	way: 0.9,
	/**
	 * How thick a step is, from its tread to the underside of it. (No more, or there's no headroom under the flight over
	 * it. The next one up comes down past the top of this one by the rest, so there's no seeing through.)
	 */
	thick: 0.36,
	/** The shortest room, along the flight, that one fits in; and how wide one is where that isn't a panel of the floor. */
	least: 3.85,
	wide: 1.3,
	/**
	 * How far up somebody steps onto one from beside it, at the most, and how much of that in a tick; and how far round the
	 * open edge of it they can be, of their own width, and not go over that.
	 */
	climbs: 0.36,
	rises: 0.12,
	edge: 0.6,
	/** Whoever's no further than this from the head of one, on the floor beside it, is stepping onto it from there (m). */
	top: 1.3,
	/** One whose steps by them are further over their feet than this, or under them, is another than they're by (m). */
	by: 1,
	/**
	 * Whoever's put down on one goes on down it to the foot, a bounce at a time (`tumbleOn`): how fast along and up they
	 * go off each, and how high over the foot of it they are, for that.
	 */
	tumble: { along: 4.5, up: 2.6, from: 0.4 },
	/** On one, a grab catches somebody this much further up it or down it (m): as near as two of them can come there. */
	grabs: 1.1,
	/** Who has to get up under the edge of the floor over it: how tall, and how far out from their middle. */
	heads: [
		[1.94, 0.39],
		[1.9, 0.45],
	],
	spare: 0.02,
} as const;

/** One flight, from the floor of a storey to the next one's. */
export interface Flight {
	/** Which storey it goes up from. */
	storey: number;
	/** Which way is up it (quarter turns about up, as a fitting's: 0 is +z, 1 is +x). */
	up: number;
	/** ...and which way is off it, into the room (the other side of it is the wall it's built into). */
	off: number;
	/** The middle of its first step's front edge, on the floor; and of the edge of the landing, at the top. */
	foot: { x: number; y: number; z: number };
	head: { x: number; y: number; z: number };
	/** The underside of the floor it goes up through. */
	lid: number;
	/** How wide it is, how deep each tread is, how high each step is, and how many times they step up. */
	wide: number;
	tread: number;
	rise: number;
	steps: number;
	/** What of the floor it stands on, or goes over. */
	lane: Rect;
}

/** All of a building's: the flights, and in each floor above the ground's the opening over the one that comes up through it. */
export interface Stairs {
	flights: Flight[];
	openings: Rect[];
}

/** How many times a flight steps up, to climb so far. */
const stepsUp = (high: number) => Math.ceil(high / STAIRS.rise - 1e-6);

/** How long a flight that climbs so far is, at the least. */
const shortest = (high: number) => (high * (1 - 1 / stepsUp(high))) / STAIRS.steepest;

/** How long a room has to be for a flight up from it to fit, with room to come to the foot of it. */
export const roomFor = (high: number): number => STAIRS.landing[0] + shortest(high) + STAIRS.foot;

/** Which way a quarter turn points. */
const WAYS = [
	[0, 1],
	[1, 0],
	[0, -1],
	[-1, 0],
] as const;

/** Which way is up a flight or a step, on the ground. */
export const upWay = (up: number): readonly [x: number, z: number] => WAYS[up % 4] as readonly [number, number];

/**
 * The stairs in a corner room (`room`: from the corner of `space` with the lowest x and z, so far each way) of a building
 * with these floors. (`panel`: how wide a panel of its floors is, which a flight along z is, too.) Null: there's no room.
 */
export function planStairs(
	space: Readonly<Rect>,
	room: Readonly<{ x: number; z: number }>,
	floors: readonly number[],
	panel: number,
	slab: number,
): Stairs | null {
	const S = STAIRS;
	const alongX = room.z < S.least;
	const long = alongX ? room.x : room.z;
	if (long < S.least || floors.length < 2) return null;
	const wide = alongX ? S.wide : panel;
	const up = alongX ? 3 : 2;
	const climb = (k: number) => (floors[k + 1] as number) - (floors[k] as number);
	// The first is the highest of them, so the longest; and they all start from under the same place.
	const treads = stepsUp(climb(0)) - 1;
	const least = shortest(climb(0));
	const landing = Math.max(S.landing[0], Math.min(S.landing[1], long - S.foot - least));
	const run = Math.min(treads * S.deepest, Math.max(least, long - landing - S.foot));
	const foot = landing + run;
	/** A rectangle from so far out from the corner to so far, across the flight. */
	const lane = (from: number, to: number): Rect =>
		alongX
			? { min: { x: space.min.x + from, z: space.min.z }, max: { x: space.min.x + to, z: space.min.z + wide } }
			: { min: { x: space.min.x, z: space.min.z + from }, max: { x: space.min.x + wide, z: space.min.z + to } };
	const at = (out: number, y: number) => ({
		x: space.min.x + (alongX ? out : wide / 2),
		y,
		z: space.min.z + (alongX ? wide / 2 : out),
	});
	const flights: Flight[] = [];
	const openings: Rect[] = [];
	for (let k = 0; k + 1 < floors.length; k++) {
		const steps = stepsUp(climb(k));
		const rise = climb(k) / steps;
		const tread = run / (steps - 1);
		flights.push({
			storey: k,
			up,
			off: alongX ? 0 : 1,
			foot: at(foot, floors[k] as number),
			head: at(landing, floors[k + 1] as number),
			lid: (floors[k + 1] as number) - slab,
			wide,
			tread,
			rise,
			steps,
			lane: lane(0, foot),
		});
		// The opening goes on over it for as long as anybody on it would knock their head on the floor. (A body's a capsule,
		// and on a slope it stands a little over it.)
		const slope = rise / tread;
		const steep = Math.sqrt(1 + slope * slope);
		const over = Math.max(...S.heads.map(([tall, r]) => slab + tall - 2 * r + (2 * r + S.spare) * steep));
		openings.push(lane(landing, landing + over / slope));
	}
	return { flights, openings };
}

/** How far along a flight somewhere is, up from its foot, and how far out from the middle of it, into the room. */
export function alongFlight(f: Readonly<Flight>, x: number, z: number): { along: number; out: number } {
	const [ux, uz] = upWay(f.up);
	const [ox, oz] = upWay(f.off);
	const [dx, dz] = [x - f.foot.x, z - f.foot.z];
	return { along: dx * ux + dz * uz, out: dx * ox + dz * oz };
}

/** How long a flight is, from the front edge of its first step to the landing. */
export const runOf = (f: Readonly<Flight>): number => (f.steps - 1) * f.tread;

/**
 * How high over the foot of a flight the middle of a ball of this radius is, set down on it there; null if it isn't over
 * any of it. (What's walked on is the slope from the edge of one step to the edge of the next, begun a step out in front
 * of the first; and out past the open edge of it, a ball goes down round that.)
 */
export function ballOn(f: Readonly<Flight>, along: number, out: number, r: number): { up: number; at: number } | null {
	const run = runOf(f);
	const past = Math.max(0, Math.abs(out) - f.wide / 2);
	if (along < -f.tread - r || along > run || past >= r) return null;
	const slope = f.rise / f.tread;
	const steep = Math.sqrt(1 + slope * slope);
	// (What's left of it that's round, that far out; and where on the slope that touches, which is up from its middle.)
	const round = Math.sqrt(r * r - past * past);
	const at = along + (round * slope) / steep;
	// (Off the end of it, it's on the edge of the landing.)
	if (at >= run)
		return { up: f.head.y - f.foot.y + Math.sqrt(Math.max(0, round * round - (run - along) * (run - along))), at: run };
	return { up: (along + f.tread) * slope + round * steep, at };
}

/**
 * How high somebody's feet are, stood on a flight there: null if they aren't over any of it. (They're round underneath,
 * `radius` across, and kept `gap` off whatever they're on, which is solid this much further in than it's built: `inset`.
 * So it's with their side that they're on a slope, and it's the foot of them that's over it.) And how far along what's
 * under them is.
 */
export function feetOn(
	f: Readonly<Flight>,
	along: number,
	out: number,
	radius: number,
	gap: number,
	inset: number,
): { up: number; at: number } | null {
	const r = radius + gap;
	const ball = ballOn(f, along, out, r);
	if (!ball) return null;
	// (The street's own ground is solid all the way up to where it's drawn.)
	const floor = f.storey === 0 ? inset : 0;
	return { up: f.foot.y - inset + Math.max(ball.up, floor + r) - radius, at: ball.at };
}

/** The steps of a flight, the lowest first. (The last time it steps up, it's onto the landing.) */
export function stepsOf(f: Readonly<Flight>): ChunkDef[] {
	const S = STAIRS;
	const [ux, uz] = upWay(f.up);
	const out: ChunkDef[] = [];
	for (let n = 1; n < f.steps; n++) {
		const top = n * f.rise;
		const under = Math.max(0, top - S.thick);
		const along = (n - 0.5) * f.tread;
		out.push({
			center: { x: f.foot.x + ux * along, y: f.foot.y + (top + under) / 2, z: f.foot.z + uz * along },
			half: {
				x: ux === 0 ? f.wide / 2 : f.tread / 2,
				y: (top - under) / 2,
				z: ux === 0 ? f.tread / 2 : f.wide / 2,
			},
			kind: "stair",
			turn: f.up,
			stair: { flight: f.storey, step: n, rise: f.rise },
		});
	}
	return out;
}
