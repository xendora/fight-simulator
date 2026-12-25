import type { ChunkDef, FittingKind, StructureDef } from "./city";

/**
 * What stands out from the buildings: awnings over the shops' windows, air conditioners under the ones upstairs,
 * drainpipes down the brick, and on the roofs fans, vents, tanks and aerials. No two fronts are alike, and all of it is
 * data (`FRONTS`): where each thing goes is worked out once, as the city's made (`hangOutside`).
 *
 * Each is a fitting, as what's in the rooms is (`ChunkDef.outside` says it's one of these): solid to nothing, so a run
 * up a wall, a pounce or a throw along a front goes as it would with nothing there; and **it comes off at a touch**,
 * before anyone can be drawn inside it (`comesOff` in rules/falling.ts, `Destruction.brush`). A body (on foot, running
 * up the wall, gliding, flung along it), a blow, a thrown thing, a blast or falling masonry does it, and so does losing
 * any of the wall it's fixed to. Then it's falling, and hurts whoever is under it, by what it weighs (`dropped` in
 * rules/falling.ts).
 */
export type OutsideKind = Extract<
	FittingKind,
	"awning" | "aircon" | "pipe" | "fan" | "vent" | "flue" | "tank" | "aerial" | "hatch"
>;

export interface OutsideDef {
	/** What it weighs (kg). */
	weighs: number;
	/** Off its building, it's this share of its size each way (along the wall, up, out from it): an awning folds flat. */
	wreck: readonly [number, number, number];
	/**
	 * There's enough of it to hide somebody behind, or to fill the picture from close by: so the camera keeps to this side
	 * of it (`CityView.clearTo`). Not a pipe, nor an aerial, any more than a street lamp.
	 */
	hides: boolean;
	/** It goes to pieces where it lands, going this fast or faster (m/s). */
	breaks?: number;
}

export const OUTSIDE: Readonly<Record<OutsideKind, OutsideDef>> = {
	awning: { weighs: 16, wreck: [1, 0.36, 1], hides: true },
	aircon: { weighs: 38, wreck: [1, 1, 1], hides: true },
	pipe: { weighs: 11, wreck: [1, 1, 1], hides: false },
	fan: { weighs: 60, wreck: [1, 0.92, 1], hides: true },
	vent: { weighs: 14, wreck: [1, 1, 1], hides: true },
	flue: { weighs: 26, wreck: [1, 1, 1], hides: true },
	// (An empty one, of cedar, on legs that fold under it.)
	tank: { weighs: 190, wreck: [1, 0.72, 1], hides: true, breaks: 4.5 },
	aerial: { weighs: 8, wreck: [1, 1, 1], hides: false },
	hatch: { weighs: 45, wreck: [1, 1, 1], hides: false },
};

export const isOutside = (kind: FittingKind | undefined): kind is OutsideKind =>
	kind !== undefined && Object.hasOwn(OUTSIDE, kind);

/** What one of them weighs (kg), if that's what a fitting is. */
export const weightOf = (kind: FittingKind | undefined): number | undefined =>
	isOutside(kind) ? OUTSIDE[kind].weighs : undefined;

/** How one comes off, and what it does on the way down. Metres, seconds and kilograms. */
export const COMES_OFF = {
	/**
	 * A body knocks one off from this far past its own capsule (its arms and legs reach out of that), and from where it
	 * will be this many ticks on: flung, it goes the length of an awning between one tick and the next.
	 */
	near: 0.28,
	ahead: 2,
	/**
	 * It goes with a share of whatever struck it, and never into the wall it was on: off that at `off` at least. Up a little
	 * (`up`), if it's light: something of `light` kilograms or less goes with all of it, and heavier ones the less. Struck
	 * from below (jumped up into, or run up into), it gives way to one side, faster by `aside` of how fast that was; and
	 * for the first `ticks` of it, no faster upward than `rises`, or it would ride up on their head.
	 */
	carry: 0.7,
	off: 1.4,
	aside: 0.2,
	up: 1.6,
	rises: 3.2,
	ticks: 24,
	light: 40,
	/** Something loose (a thrown crate, a bit of wall) takes one with it if it's going at least this fast, and touches it. */
	speed: 2.5,
	touch: 0.05,
	/**
	 * Going at `hurts` or more, it hurts whoever it comes down on but the one who knocked it off: so many units of X for
	 * what it weighs times how fast it's going, between `least` and `most`. An air conditioner from one floor up is about
	 * a jab, a tank is a good kick. At `fells` or more they're knocked off their feet.
	 */
	hurts: 4,
	per: 420,
	least: 0.2,
	most: 1.6,
	fells: 1,
	/**
	 * It's dangerous for this long (seconds). It lands when it loses this much of its fall in a tick (m/s), and not again
	 * for `rest` ticks. How hard that is (0 to 1) goes by what it weighs, all of it from `heavy`, and how fast it was
	 * coming down, from `fast`.
	 */
	for: 3,
	lands: 2.5,
	rest: 12,
	heavy: 120,
	fast: 10,
} as const;

/** How hard something that comes off lands (0 to 1), going so fast. */
export const landsHard = (kind: OutsideKind, speed: number): number =>
	Math.min(1, 0.1 + OUTSIDE[kind].weighs / COMES_OFF.heavy) * Math.min(1, speed / COMES_OFF.fast);

/** The canvas of an awning (`ChunkDef.tint` is which): its colour, and the stripes on it, or none: then a hem in that. */
export const CANVAS: readonly { cloth: number; other: number; stripes: number }[] = [
	{ cloth: 0x2f7048, other: 0xefe6d2, stripes: 3 },
	{ cloth: 0xb0302c, other: 0xf2ece0, stripes: 4 },
	{ cloth: 0xd89a34, other: 0xf2ece0, stripes: 2 },
	{ cloth: 0x6a2436, other: 0xd0a24c, stripes: 0 },
	{ cloth: 0x2d4a78, other: 0xe6dcc4, stripes: 0 },
];

/** Which wall of a building: the way it looks out, in quarter turns (as `ChunkDef.turn` has it: 0 is +z, 1 is +x). */
export type Wall = 0 | 1 | 2 | 3;

/** What's on the outside of one building. (Along a wall, 0 is its middle, and more is to the right, seen from the street.) */
export interface Front {
	/** Awnings: over the windows with their middles so far along a wall, their tops so high; `tint` is their canvas. */
	awnings?: readonly { wall: Wall; at: readonly number[]; top: number; tint: number; w?: number; h?: number }[];
	/** Air conditioners: each under the window with its middle so far along a wall, so many storeys up (0: the street's). */
	aircon?: readonly { wall: Wall; under: readonly (readonly [along: number, storey: number])[] }[];
	/** Drainpipes, from the edge of the roof to the pavement. */
	pipes?: readonly { wall: Wall; at: number }[];
	/** On its roof: what, where (x and z from the building's middle), and which way round. */
	roof?: readonly (readonly [what: OutsideKind, x: number, z: number, turn?: Wall])[];
	/** The door of what stands on its roof (`StructureDef.top`): in which of its walls. */
	hatch?: Wall;
	/**
	 * Its skylights, no more than `SKYLIGHTS`: the middle of each (x and z from the building's), and how long it is each
	 * way. They lie flat, so they're only painted on, clear of whatever stands up there.
	 */
	skylights?: readonly (readonly [x: number, z: number, wide: number, deep: number])[];
}

/** The most skylights any one roof has. */
export const SKYLIGHTS = 3;

/** Every building's, by its name (see `cityArena`). */
export const FRONTS: Readonly<Record<string, Front>> = {
	"Corner shop": {
		awnings: [
			// (Either side of the sign that hangs down between two of them.)
			{ wall: 0, at: [-3.5, -1.5, 0.5], top: 3.14, tint: 0, w: 1.36 },
			{ wall: 1, at: [-3, -1], top: 3.14, tint: 0 },
		],
		pipes: [
			{ wall: 0, at: -4.72 },
			{ wall: 1, at: 3.78 },
		],
		roof: [
			["fan", -2.6, -1.2, 1],
			["vent", 1.4, 1.6],
			["vent", 2.6, 0.7],
			["aerial", 3.6, -2.4],
		],
		skylights: [
			[0.7, -1.5, 1.8, 1.3],
			[-2.4, 1.7, 1.8, 1.3],
		],
	},
	Apartments: {
		aircon: [
			{
				wall: 0,
				under: [
					[-3, 1],
					[1, 1],
					[3, 2],
					[-1, 2],
					[-3, 3],
					[1, 3],
				],
			},
			{
				wall: 3,
				under: [
					[4, 1],
					[0, 1],
					[-2, 2],
					[2, 3],
					[-4, 3],
				],
			},
			{
				wall: 1,
				under: [
					[-2, 1],
					[2, 2],
					[-4, 3],
				],
			},
		],
		pipes: [
			{ wall: 0, at: 4.22 },
			{ wall: 3, at: 4.76 },
			{ wall: 1, at: 4.76 },
		],
		// (The tank's on top of the stairs' hut.)
		roof: [
			["tank", -2, 2.5],
			["vent", 1.1, 3.4],
			["vent", 2.1, 3.9],
			["aerial", -3.4, -3.6],
			["aerial", 3.7, 1.6, 1],
		],
		hatch: 1,
	},
	Offices: {
		roof: [
			["fan", -2.2, 1.8],
			["fan", -0.2, 1.8],
			["fan", 2.4, -1.4, 1],
			["flue", 3.4, 2.9],
			["aerial", -3.4, -3.2],
		],
		skylights: [[-1, -1.4, 2.5, 1.9]],
	},
	Warehouse: {
		pipes: [
			{ wall: 2, at: -5.62 },
			{ wall: 2, at: 5.62 },
			{ wall: 3, at: 3.6 },
		],
		roof: [
			["fan", -4.8, -2.8],
			["vent", -4.7, 0.6],
			["vent", 4.9, 2.9],
			["flue", 4.8, -3.2],
		],
		// (A row of them down the middle of its hall.)
		skylights: [
			[-2.3, 0.3, 1.5, 3.8],
			[0.3, 0.3, 1.5, 3.8],
			[2.9, 0.3, 1.5, 3.8],
		],
	},
	Kiosk: {
		awnings: [{ wall: 0, at: [-1.5, 0.5], top: 2.69, tint: 2, w: 1, h: 0.44 }],
		roof: [["vent", -1.7, -1.1]],
	},
	Bank: {
		roof: [
			["fan", -1.6, 1],
			["vent", 2.1, -1.2],
			["aerial", 2.9, 2.1],
		],
		skylights: [[0, -1.3, 1.9, 1.3]],
	},
	"Bank wing": {
		aircon: [
			{
				wall: 2,
				under: [
					[2.5, 1],
					[-1.5, 1],
				],
			},
		],
		roof: [
			["fan", 0.4, -0.4, 1],
			["vent", -2.6, 0.7],
		],
	},
	Diner: {
		awnings: [
			{ wall: 3, at: [-3.5, -1.5, 0.5], top: 3.14, tint: 1 },
			{ wall: 0, at: [-2.5, -0.5, 1.5], top: 3.14, tint: 1 },
		],
		pipes: [
			{ wall: 3, at: -4.38 },
			{ wall: 0, at: 3.74 },
		],
		roof: [
			["flue", 1.6, 1.8],
			["fan", -1.4, -1.6],
			["vent", 2.8, -2.6],
			["vent", -2.7, 2.9],
		],
		skylights: [
			[-1.3, 1.1, 1.3, 1.9],
			[1.1, -0.9, 1.3, 1.9],
		],
	},
	"Petrol station": {
		roof: [
			["fan", -1.8, 0.3, 1],
			["vent", 2.4, 0.5],
		],
	},
	Hotel: {
		awnings: [{ wall: 0, at: [-1, 0], top: 3.04, tint: 3, w: 0.97, h: 0.62 }],
		aircon: [
			{
				wall: 0,
				under: [
					[0, 2],
					[-1, 3],
					[1, 3],
					[0, 4],
				],
			},
			{
				wall: 3,
				under: [
					[1.5, 1],
					[-0.5, 2],
					[0.5, 3],
					[-1.5, 3],
					[1.5, 4],
				],
			},
		],
		roof: [
			["vent", 1.6, -1.5],
			["aerial", 1.7, 1.7, 1],
			["aerial", -1.4, -1.6],
		],
		hatch: 0,
	},
	Bookshop: {
		awnings: [{ wall: 0, at: [-1], top: 2.87, tint: 4, h: 0.52 }],
		pipes: [{ wall: 0, at: 2.32 }],
		roof: [
			["vent", 1.3, -0.7],
			["aerial", -1.6, -1.1],
		],
	},
};

/** Which way a wall looks out, and which way is along it to the right, seen from the street (x, z). */
export const outOf = (wall: number): [number, number] =>
	[[0, 1][wall % 2] as number, [1, 0][wall % 2] as number].map((n) => n * (wall < 2 ? 1 : -1)) as [number, number];

/** A drainpipe starts this far off the ground, stops this far short of the roof, and comes in lengths of no more than this. */
const PIPE = { foot: 0.25, under: 0.1, length: 3 };

/**
 * What's on the outside of a building, as chunks of it (see `building`, which adds them after everything else): how big
 * each kind is, and how high the roof is at a point of it, are for whoever's making the building to say.
 */
export function hangOutside(
	s: Readonly<Pick<StructureDef, "name" | "center" | "size" | "grid" | "top">>,
	sizes: Readonly<Record<OutsideKind, { w: number; h: number; d: number }>>,
	roofAt: (x: number, z: number) => number,
): ChunkDef[] {
	const front = FRONTS[s.name];
	const out: ChunkDef[] = [];
	if (!front) return out;
	const { center, size, grid } = s;
	/** On a wall (of the building, or of what stands on its roof): so far along it, from so high to so high. */
	const hang = (
		what: OutsideKind,
		wall: Wall,
		along: number,
		y0: number,
		y1: number,
		tint: number,
		{ w = sizes[what].w, of = { center, size } } = {},
	) => {
		const [nx, nz] = outOf(wall);
		const { d } = sizes[what];
		const [across, deep] = [w / 2, d / 2];
		out.push({
			center: {
				x: of.center.x + nx * (of.size.x / 2 + deep) + nz * along,
				y: (y0 + y1) / 2,
				z: of.center.z + nz * (of.size.z / 2 + deep) - nx * along,
			},
			half: { x: nx === 0 ? across : deep, y: (y1 - y0) / 2, z: nx === 0 ? deep : across },
			kind: "fitting",
			fitting: what,
			turn: wall,
			tint,
			outside: "hung",
		});
	};
	for (const { wall, at, top, tint, w = sizes.awning.w, h = sizes.awning.h } of front.awnings ?? []) {
		for (const along of at) hang("awning", wall, along, top - h, top, tint, { w });
	}
	for (const { wall, under } of front.aircon ?? []) {
		for (const [k, [along, storey]] of under.entries()) {
			// (Its top just under the window's sill: a row up from the storey's floor.)
			const top = (storey * grid.perStorey + 1) * grid.rowHeight - 0.02;
			hang("aircon", wall, along, top - sizes.aircon.h, top, k);
		}
	}
	for (const { wall, at } of front.pipes ?? []) {
		const tall = grid.wallTop - PIPE.under - PIPE.foot;
		const n = Math.ceil(tall / PIPE.length);
		// (The lowest has the shoe on it, and the highest the hopper the gutter runs into.)
		for (let k = 0; k < n; k++) {
			const from = PIPE.foot + (tall * k) / n;
			hang("pipe", wall, at, from, from + tall / n, k === 0 ? 0 : k === n - 1 ? 2 : 1);
		}
	}
	for (const [k, [what, x, z, turn = 0]] of (front.roof ?? []).entries()) {
		const { w, h, d } = sizes[what];
		out.push({
			center: { x: center.x + x, y: roofAt(center.x + x, center.z + z) + h / 2, z: center.z + z },
			half: { x: (turn % 2 === 0 ? w : d) / 2, y: h / 2, z: (turn % 2 === 0 ? d : w) / 2 },
			kind: "fitting",
			fitting: what,
			turn,
			tint: k,
			outside: "stood",
		});
	}
	if (front.hatch !== undefined && s.top) {
		hang("hatch", front.hatch, 0, s.top.base + 0.01, s.top.base + 0.01 + sizes.hatch.h, 0, { of: s.top });
	}
	return out;
}
