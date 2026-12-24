/**
 * What's set into the streets, so each can be told from the rest by its ground alone. Only to look at: the
 * simulation never reads it. It's all made as the street is, in stone and iron, never painted on:
 *
 * - `MARKINGS`: setts of a paler stone, or of ochre, laid among the grey ones: crossings, the lines down the
 *   middle of a road, parking bays, a bus stop. They're picked stone by stone (every sett whose own middle is in
 *   one), so their edges step as the setts do.
 * - `INSETS`: what's let into the ground in place of its stones: covers and gutter grates of iron, and the slabs
 *   with blisters at the ends of a crossing. Each is a stone of its own, and lifts or goes with those round it.
 * - `CAST`: pavements cast on the spot in big slabs of concrete.
 *
 * Where each is drawn and broken is worked out from here by `Paving` (src/anim/paving.ts).
 */

/** A rectangle of ground (metres). */
interface Area {
	x0: number;
	z0: number;
	x1: number;
	z1: number;
}

/** What a marking's setts are of. */
export type MarkStone = "white" | "ochre";

export interface Marking {
	of: MarkStone;
	at: Area;
	/** Only this near the rectangle's edge (metres): an outline. Left out, all over it. */
	line?: number;
	/**
	 * In stripes, from its first corner on: so many metres from one to the next as you go along x, and along z
	 * (left out: they run that way; both: aslant), each taking up this share of that.
	 */
	stripes?: { x?: number; z?: number; share: number };
}

/** What can be let into the ground: slabs with blisters to feel underfoot, iron covers (round, square) and grates. */
export type InsetKind = "blisters" | "manhole" | "hatch" | "grate";

export interface Inset {
	of: InsetKind;
	at: Area;
	/** How many there are side by side in it, along x and along z (left out: one). */
	grid?: readonly [number, number];
}

/** A sett in so many of a marking's is an ordinary one, relaid since (a share of them). */
export const RELAID = 0.05;

/**
 * The markings, no more than fifteen, and no two within a block of each other (`PAVING.blocks`). Where a line runs
 * across the setts' courses (0.12 m each) its ends are on the joins between them, so none is only half in it.
 */
export const MARKINGS: readonly Marking[] = [
	// The crossings: in front of the kiosk, wide pale stripes; to the bank, two lines right across the road.
	{ of: "white", at: { x0: -1.56, z0: -15.75, x1: 1.44, z1: -11.25 }, stripes: { z: 1, share: 0.5 } },
	{ of: "white", at: { x0: -15, z0: 1.92, x1: -10.5, z1: 4.32 }, line: 0.36 },
	// The bus stop by its shelter, and along the kerb of the petrol station's forecourt a line to keep it clear.
	{ of: "ochre", at: { x0: 11.96, z0: -0.6, x1: 13.93, z1: 8.64 }, line: 0.24 },
	{ of: "ochre", at: { x0: -6.84, z0: 12.58, x1: 6.84, z1: 12.9 } },
	// Down the middle of the roads either side of the bank: dashes by the corner shop, a double line by the offices.
	{ of: "white", at: { x0: -29.4, z0: -10.12, x1: -15, z1: -9.8 }, stripes: { x: 3, share: 0.52 } },
	{ of: "white", at: { x0: -29.4, z0: 9.52, x1: -15, z1: 10.18 }, line: 0.22 },
	// Parking: square to the kerb by the apartments, aslant outside the diner.
	{ of: "white", at: { x0: 16.8, z0: -11.4, x1: 27.8, z1: -9.52 }, stripes: { x: 2.64, share: 0.0909 } },
	{ of: "white", at: { x0: 15.6, z0: 7.05, x1: 27.6, z1: 9.22 }, stripes: { x: 2.64, z: 3.6, share: 0.12 } },
	// Bands across the road by the offices, to slow what comes; and outside the warehouse, where lorries load.
	{ of: "white", at: { x0: -12, z0: 14.4, x1: -7, z1: 18.36 }, stripes: { z: 1.2, share: 0.3 } },
	{ of: "ochre", at: { x0: 8.55, z0: 15, x1: 10.5, z1: 21.6 }, stripes: { x: 1.5, z: 1.5, share: 0.34 } },
	// And a bay for deliveries in the yard in front of the bookshop.
	{ of: "white", at: { x0: -11.2, z0: -18.36, x1: -6, z1: -16.2 }, line: 0.24 },
];

/** What's let in, no two in one block (`PAVING.blocks`), and none under a building or across a kerb. */
export const INSETS: readonly Inset[] = [
	// The blisters where a crossing meets the pavement, and the plaza.
	{ of: "blisters", at: { x0: -1.66, z0: -17.05, x1: 1.54, z1: -16.25 }, grid: [8, 2] },
	{ of: "blisters", at: { x0: -1.66, z0: -10.75, x1: 1.54, z1: -9.95 }, grid: [8, 2] },
	{ of: "blisters", at: { x0: -15.55, z0: 1.92, x1: -14.75, z1: 4.32 }, grid: [2, 6] },
	{ of: "blisters", at: { x0: -10.75, z0: 1.92, x1: -9.95, z1: 4.32 }, grid: [2, 6] },
	// In the roads: round covers, and square ones.
	{ of: "manhole", at: { x0: -13.11, z0: -4.2, x1: -12.39, z1: -3.48 } },
	{ of: "manhole", at: { x0: 12.44, z0: -2.52, x1: 13.16, z1: -1.8 } },
	{ of: "manhole", at: { x0: 3.84, z0: -13.96, x1: 4.56, z1: -13.24 } },
	{ of: "manhole", at: { x0: -9.86, z0: 21.24, x1: -9.14, z1: 21.96 } },
	{ of: "manhole", at: { x0: 19.2, z0: -8.56, x1: 19.92, z1: -7.84 } },
	{ of: "manhole", at: { x0: -20.76, z0: -11.71, x1: -20.04, z1: -10.99 } },
	{ of: "hatch", at: { x0: -18.72, z0: 10.76, x1: -17.76, z1: 11.48 } },
	{ of: "hatch", at: { x0: 18.72, z0: 10.5, x1: 19.68, z1: 11.22 } },
	{ of: "hatch", at: { x0: 7.5, z0: 24, x1: 8.22, z1: 24.96 } },
	{ of: "hatch", at: { x0: -8.88, z0: -15.96, x1: -7.92, z1: -15.24 } },
	// The gutters' grates, up against a kerb.
	{ of: "grate", at: { x0: -14.48, z0: -5.04, x1: -14.18, z1: -4.56 } },
	{ of: "grate", at: { x0: -14.48, z0: 5.4, x1: -14.18, z1: 5.88 } },
	{ of: "grate", at: { x0: 14.18, z0: -4.56, x1: 14.48, z1: -4.08 } },
	{ of: "grate", at: { x0: 14.18, z0: 5.4, x1: 14.48, z1: 5.88 } },
	{ of: "grate", at: { x0: -3.84, z0: -15.98, x1: -3.36, z1: -15.68 } },
	{ of: "grate", at: { x0: -23.04, z0: -12.48, x1: -22.56, z1: -12.18 } },
	{ of: "grate", at: { x0: -18, z0: -7.82, x1: -17.52, z1: -7.52 } },
	{ of: "grate", at: { x0: -23.04, z0: 11.68, x1: -22.56, z1: 11.98 } },
	{ of: "grate", at: { x0: 23.04, z0: -7.32, x1: 23.52, z1: -7.02 } },
	{ of: "grate", at: { x0: 22.56, z0: 11.68, x1: 23.04, z1: 11.98 } },
	{ of: "grate", at: { x0: -11.98, z0: 23.04, x1: -11.68, z1: 23.52 } },
	{ of: "grate", at: { x0: 7.02, z0: 22.08, x1: 7.32, z1: 22.56 } },
	// The forecourt: a drain right along the front of it, against its kerb, and the covers over where the tanks are
	// filled.
	{ of: "grate", at: { x0: -6.5, z0: 13.25, x1: 6.5, z1: 13.43 }, grid: [26, 1] },
	{ of: "manhole", at: { x0: 4.4, z0: 14.2, x1: 6.2, z1: 14.8 }, grid: [3, 1] },
];

/** The pavements cast in slabs, by the name of what stands on them (see `cityArena`). */
export const CAST: readonly string[] = ["Forecourt"];
