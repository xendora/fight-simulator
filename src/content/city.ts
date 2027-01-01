import * as maths from "../maths";
import type { Vec3 } from "../sim/vec";
import type { Step } from "./answer";
import type { ArenaBlock, ArenaDef } from "./arena";
import { type GetawayWay, getawayFrom } from "./getaway";
import { hangOutside, outOf, type Wall } from "./outside";
import { type Cordon, cordonAt } from "./police";
import { cityProps, type PropDef } from "./props";
import {
	BY_STAIRS,
	type FittingSet,
	KIT_OF,
	KITS,
	type Kit,
	type Piece,
	ROOMS,
	type RoomKind,
	SETS,
	STOCKED,
} from "./rooms";
import { type Flight, planStairs, roomFor, STAIRS, stepsOf } from "./stairs";

/**
 * The city: a block of streets around an open plaza, with destructible
 * buildings. Everything is generated here from a few numbers; the look
 * (asphalt, windows, brick, wallpaper) is added by the renderer.
 *
 * A building is a shell of chunks (walls one chunk thick, and a roof) with a
 * home inside it: a floor slab at every storey, interior walls dividing each
 * storey into rooms with doorways between them, a way in from the street,
 * stairs from each floor to the next, and furniture. A chunk is a box that
 * stays put until something breaks it loose, or until what holds it up has
 * gone (see sim/destruction.ts). Most roofs are low enough for a full jump
 * (8 m), so fights can go up onto them. What stands out from one (awnings,
 * drainpipes, what's on its roof) is in content/outside.ts.
 */

/**
 * What a chunk is. Walls, windows, partitions (interior walls) and columns
 * stand and carry; floors, roofs and a roof's trim span between them; a
 * stair is one step of a flight (see `stairs.ts`); fittings (furniture,
 * doors) are what a home has in it. A brick is one
 * that has come out of a wall laid in brick (see `BRICK`): loose from the
 * start, never part of a building.
 */
export type ChunkKind =
	| "wall"
	| "window"
	| "roof"
	| "trim"
	| "floor"
	| "partition"
	| "column"
	| "stair"
	| "fitting"
	| "brick";

/**
 * The things a building has in it (which goes where: see `rooms.ts`): doors, and the window over a street door (a
 * transom: see `STREET_DOOR`); a home's; a shop's; a diner's; an office's, a bank's and a warehouse's; and out in the
 * street, a bus shelter's bench, a newsstand's racks of magazines, and its stall with the papers on it. The last nine
 * are on the outside of buildings (see `outside.ts`).
 */
export type FittingKind =
	| "door"
	| "transom"
	// (A telly is on the low cupboard it stands on; a bedside is a cupboard with a lamp on it.)
	| "sofa"
	| "coffee"
	| "rug"
	| "telly"
	| "lamp"
	| "plant"
	| "bed"
	| "bedside"
	| "wardrobe"
	| "table"
	| "chair"
	| "shelf"
	| "counter"
	| "sink"
	| "cooker"
	| "fridge"
	| "bath"
	| "basin"
	| "toilet"
	| "reception"
	// (Goods are shelves of them; cartons, a few stacked on the floor; a display, a table piled with books.)
	| "till"
	| "goods"
	| "chiller"
	| "cartons"
	| "display"
	// (A booth is the table in one, and a settle one of its benches.)
	| "booth"
	| "settle"
	| "bar"
	| "stool"
	| "grill"
	| "desk"
	| "swivel"
	| "cabinet"
	| "teller"
	| "safe"
	| "racking"
	| "pallet"
	| "jack"
	| "bench"
	| "rack"
	| "stall"
	// (A flue is a cooker's or a boiler's; the hatch, the door of what stands on a roof.)
	| "awning"
	| "aircon"
	| "pipe"
	| "fan"
	| "vent"
	| "flue"
	| "tank"
	| "aerial"
	| "hatch";

export interface ChunkDef {
	center: { x: number; y: number; z: number };
	half: { x: number; y: number; z: number };
	kind: ChunkKind;
	/** A window's bottom row: where someone looking out of it leans. */
	sill?: boolean;
	/**
	 * A window that is only a sheet of glass, standing between two posts (a bus shelter's). It's as solid as a wall till
	 * it breaks, but it holds nothing up, and goes when its posts do (`frameOf` in sim/destruction.ts); and nothing's
	 * left of it but shards.
	 */
	pane?: boolean;
	/**
	 * A fitting: what it is, which way it faces (quarter turns about up; 0 faces +z, 1 faces +x) and which of its
	 * colours (`STREET_DOOR.tint`: its building's own, for the door on the street and the window over it) or, of what
	 * has things on it, which: a rack's papers, a shelf's books. (A sheet of glass faces one way, too, and one of a
	 * shelter's has the timetable: 1.)
	 */
	fitting?: FittingKind;
	turn?: number;
	tint?: number;
	/**
	 * A fitting on the outside of its building (see content/outside.ts): hung on a wall, whose way out it faces, and held
	 * by what's behind both ends of it; or stood on its roof.
	 */
	outside?: "hung" | "stood";
	/**
	 * A step of a flight of stairs: which flight (by the storey it goes up from), which step of it (the lowest is 1), and
	 * how high each of them is. (`turn` is the way up.)
	 */
	stair?: { flight: number; step: number; rise: number };
}

/**
 * What something that breaks is made of, for the sound it makes. (Tin is thin sheet and hollow tube: a duct, a drainpipe.
 * Canvas is on a frame.)
 */
export type Made = "brick" | "concrete" | "plaster" | "glass" | "wood" | "metal" | "tin" | "soft" | "canvas";

/** What a building's walls are made of, by its look; and what each thing in its rooms is. */
export const WALL_MADE: Record<StructureDef["palette"], Made> = {
	brick: "brick",
	concrete: "concrete",
	stucco: "plaster",
	glass: "glass",
	steel: "metal",
};
const FITTING_MADE: Record<FittingKind, Made> = {
	door: "wood",
	transom: "glass",
	sofa: "soft",
	coffee: "wood",
	rug: "soft",
	telly: "glass",
	lamp: "metal",
	plant: "soft",
	bed: "soft",
	bedside: "wood",
	wardrobe: "wood",
	table: "wood",
	chair: "wood",
	shelf: "wood",
	counter: "wood",
	sink: "metal",
	cooker: "metal",
	fridge: "metal",
	bath: "metal",
	basin: "glass",
	toilet: "glass",
	reception: "wood",
	till: "wood",
	goods: "metal",
	chiller: "glass",
	cartons: "soft",
	display: "wood",
	booth: "wood",
	settle: "soft",
	bar: "wood",
	stool: "metal",
	grill: "metal",
	desk: "wood",
	swivel: "soft",
	cabinet: "metal",
	teller: "wood",
	safe: "metal",
	racking: "metal",
	pallet: "wood",
	jack: "metal",
	bench: "wood",
	rack: "metal",
	stall: "wood",
	awning: "canvas",
	aircon: "tin",
	pipe: "tin",
	fan: "tin",
	vent: "tin",
	flue: "tin",
	tank: "wood",
	aerial: "tin",
	hatch: "metal",
};

/** What a chunk of a building is made of. */
export function madeFrom(def: Readonly<ChunkDef>, palette: StructureDef["palette"]): Made {
	if (def.kind === "window") return "glass";
	if (def.kind === "wall") return WALL_MADE[palette];
	if (def.kind === "partition") return "plaster";
	if (def.kind === "fitting") return FITTING_MADE[def.fitting ?? "table"];
	if (def.kind === "brick") return "brick";
	// (Floors, roofs and columns are concrete whatever the walls are: all but what's steel right through.)
	return palette === "steel" ? "metal" : "concrete";
}

/**
 * How a building's walls divide into chunks: where the columns of its front
 * and back walls start (x) and those of its side walls (z), how wide they are,
 * how tall a row is, how many rows make a storey and how many of them its
 * windows take, and where the walls stop and the roof starts. The renderer
 * lays the walls' look out by these.
 */
export interface StructureGrid {
	x0: number;
	z0: number;
	cw: number;
	cd: number;
	rowHeight: number;
	perStorey: number;
	band: number;
	wallTop: number;
}

/** A rectangle on the ground. */
export interface Rect {
	min: { x: number; z: number };
	max: { x: number; z: number };
}

/** One room: which storey it is on, the space between its walls, and its floor and ceiling. */
export interface RoomDef extends Rect {
	storey: number;
	floor: number;
	ceiling: number;
}

/** What a building has inside its walls. */
export interface Inside {
	/** The space inside the outer walls. */
	space: Rect;
	/** Each storey's floor (the top of its slab; the ground, for the first) and its ceiling. */
	floors: number[];
	ceilings: number[];
	rooms: RoomDef[];
	/** The way in from the street: the middle of the doorway on the wall's outer face, which way is out, and how wide it is. */
	door: { x: number; z: number; nx: number; nz: number; width: number; height: number } | null;
	/** Every doorway there is, that one among them: the middle of it (in the wall), its storey, and which way the wall runs. */
	doorways: { storey: number; x: number; z: number; alongX: boolean; width: number }[];
	/** The openings left in its floors for the way up, one above another: the first floor's, then the next one's... */
	openings: Rect[];
	/** The stairs up through them, a flight from each storey to the next (none: there's no room, and there's only the opening). */
	flights: Flight[];
}

/** What a building is for: it decides how it's divided up and what its floors are. (What's in it goes by its `Kit`.) */
export type BuildingUse = "home" | "office" | "shop" | "store";

export interface StructureDef {
	name: string;
	/** Footprint centre on the ground, size, and height. */
	center: { x: number; z: number };
	size: { x: number; z: number };
	height: number;
	/** Wall colour family for the renderer. (Steel is painted posts and a roof: a shelter, a stand.) */
	palette: "brick" | "concrete" | "stucco" | "glass" | "steel";
	use: BuildingUse;
	chunks: ChunkDef[];
	grid: StructureGrid;
	/** Its rooms and floors, or null for something with no inside of its own (a canopy, a newsstand, a bus shelter). */
	inside: Inside | null;
	/** What stands on its roof: a block of plain wall with a roof of its own, and nothing in it. */
	top?: TopDef;
	/** It's a part of another building (its wing, by the other's name), and the same place as that to anyone in it. */
	partOf?: string;
	/**
	 * Open to the street: a roof on posts (a petrol station's canopy; a
	 * newsstand, a bus shelter). The ground under it is street: it's paved, and
	 * blasts dig it. Everything else stands on a footprint that is closed off.
	 */
	open?: boolean;
	/** Panels of light in the underside of its roof (a petrol station's canopy), lit by the hour as the street lamps are. */
	lights?: readonly { x: number; z: number }[];
}

/**
 * A block on a building's roof (a hotel's crown, a stair hut), as wide as some of the roof's own squares: its middle and
 * its size on the ground, the roof it stands on (`base`), how high its walls go, and how high the top of it is.
 */
export interface TopDef {
	center: { x: number; z: number };
	size: { x: number; z: number };
	base: number;
	wallTop: number;
	height: number;
}

export interface CityDef extends ArenaDef {
	structures: StructureDef[];
	props: PropDef[];
	/**
	 * Walls of brick are laid brick by brick (see `BRICK`): they break a brick
	 * at a time and leave loose bricks about. Chosen by the player (it costs
	 * more to simulate and draw); off, a brick wall breaks a chunk at a time
	 * like any other.
	 */
	brickwork: boolean;
	/** How many people are about in the street (left out: `CROWD.count`). A movie's duel empties it. */
	crowd?: number;
	/**
	 * Open country, not a city block (see content/plain.ts): nothing stands on it, what holds the fight in
	 * isn't drawn, and the ground can be dug within so far of the middle (metres), this finely. With `stands`, there are
	 * walls after all, and rows of people behind them (see content/pit.ts).
	 */
	open?: { dug: number; cell: number; stands?: boolean };
	/** How many of one fighter's shades there are to be called up (see `Crowd.summon`): they are the whole of the crowd. */
	shades?: number;
	/** The car there's somebody sitting in, who'll have had enough of it before long (see GETAWAY). */
	getaway?: GetawayWay;
	/** How far the city has got to answering the fight (see ANSWER; left out: not at all): who has come to it goes by this. */
	answer?: Step;
	/** What there is of the police, there or not: that goes by how far it has got, too (see POLICE). */
	cordon?: Cordon;
}

const HALF = 30;
const WALL_H = 3;
const GROUND_THICK = 1;
/** Target chunk size; each wall divides evenly near it. (A fighter is 1.8 m tall: a chunk is a good deal smaller.) */
const CHUNK = 1;
export const WALL_THICK = 0.5;
const ROOF_THICK = 0.4;
/** Storey height: one row of windows per storey. */
const STOREY = 3;

/** The inside of a building. Metres. */
export const INTERIOR = {
	/** Narrower inside than this either way, and a building is left a shell. */
	least: 2.4,
	/** A floor slab's thickness, and about how far across each of its panels is. */
	slab: 0.3,
	panel: 1.4,
	/** An interior wall's thickness, and about how wide each of its panels is. */
	partition: 0.2,
	partitionPanel: 1,
	/** A doorway between rooms: its width and height (the tallest fighter is 1.9 m). */
	doorWidth: 1.3,
	doorHeight: 2.2,
	/** About how far apart the walls across a building are, and how wide it has to be to get a wall along its middle too. */
	room: 4.2,
	spine: 6.5,
	/** An open hall (a warehouse, a garage) is held up by columns instead: this thick, about this far apart. */
	column: 0.5,
	bay: 3.6,
} as const;

/**
 * What each fitting is, as a box: how wide it is along the wall it stands
 * against, how tall, and how far it comes out from the wall.
 */
export const FITTINGS: Record<FittingKind, { w: number; h: number; d: number }> = {
	door: { w: 1.1, h: 2.1, d: 0.08 },
	transom: { w: 1, h: 0.8, d: 0.08 },
	sofa: { w: 1.8, h: 0.8, d: 0.85 },
	coffee: { w: 1, h: 0.42, d: 0.5 },
	rug: { w: 1.9, h: 0.004, d: 1.3 },
	telly: { w: 1.4, h: 1.12, d: 0.42 },
	lamp: { w: 0.38, h: 1.58, d: 0.38 },
	plant: { w: 0.4, h: 1.2, d: 0.4 },
	bed: { w: 1.4, h: 0.6, d: 2 },
	bedside: { w: 0.44, h: 0.88, d: 0.38 },
	wardrobe: { w: 1, h: 1.86, d: 0.54 },
	table: { w: 1.3, h: 0.76, d: 0.8 },
	chair: { w: 0.5, h: 0.9, d: 0.5 },
	shelf: { w: 1, h: 1.9, d: 0.4 },
	counter: { w: 1.7, h: 0.92, d: 0.6 },
	sink: { w: 1.2, h: 1.12, d: 0.6 },
	cooker: { w: 0.6, h: 1.16, d: 0.6 },
	fridge: { w: 0.7, h: 1.8, d: 0.56 },
	bath: { w: 1.65, h: 0.7, d: 0.74 },
	basin: { w: 0.56, h: 1.78, d: 0.44 },
	toilet: { w: 0.4, h: 0.82, d: 0.66 },
	reception: { w: 1.5, h: 1.22, d: 0.56 },
	till: { w: 1.5, h: 1.28, d: 0.6 },
	goods: { w: 1.1, h: 1.22, d: 0.4 },
	chiller: { w: 0.9, h: 2, d: 0.56 },
	cartons: { w: 1.05, h: 0.9, d: 0.7 },
	display: { w: 1.2, h: 1.06, d: 0.8 },
	booth: { w: 0.68, h: 1, d: 1.1 },
	settle: { w: 1.1, h: 1.08, d: 0.56 },
	bar: { w: 2, h: 1.36, d: 0.58 },
	stool: { w: 0.36, h: 0.76, d: 0.36 },
	grill: { w: 1.3, h: 1.5, d: 0.66 },
	desk: { w: 1.4, h: 1.22, d: 0.7 },
	swivel: { w: 0.58, h: 1.04, d: 0.58 },
	cabinet: { w: 0.92, h: 1.32, d: 0.56 },
	teller: { w: 1.6, h: 1.9, d: 0.52 },
	safe: { w: 0.84, h: 1.24, d: 0.72 },
	racking: { w: 1.2, h: 2, d: 0.52 },
	pallet: { w: 1.1, h: 0.86, d: 0.9 },
	jack: { w: 0.56, h: 1.22, d: 1.3 },
	bench: { w: 2.4, h: 0.46, d: 0.4 },
	rack: { w: 1, h: 1.75, d: 0.32 },
	stall: { w: 1.7, h: 0.8, d: 0.56 },
	// (An awning is as low as this only over a shop's window: see `FRONTS`. And a pipe comes in lengths.)
	awning: { w: 1.5, h: 0.72, d: 0.95 },
	aircon: { w: 0.78, h: 0.5, d: 0.42 },
	pipe: { w: 0.13, h: 3, d: 0.13 },
	fan: { w: 1.3, h: 0.86, d: 0.9 },
	vent: { w: 0.46, h: 0.72, d: 0.46 },
	flue: { w: 0.5, h: 1.7, d: 0.5 },
	tank: { w: 1.9, h: 2.9, d: 1.9 },
	aerial: { w: 1.2, h: 2.2, d: 0.5 },
	hatch: { w: 0.94, h: 1.95, d: 0.07 },
};

/**
 * The street door fills its opening, which is cut out of the wall in whole
 * rows of chunks: a little over 2 m of it, or nearly 3. Its leaves come to
 * within `gap` of the opening's sides (and of each other) and of its top. Over
 * a door that would have to be taller than `tallest` for that, the leaves are
 * `FITTINGS.door` tall and a window (a transom) fills the rest: it hangs from
 * the wall over it, and goes when that does or when something reaches it.
 * (`tint`: which of their colours, one that nothing else comes in.)
 */
export const STREET_DOOR = { gap: 0.003, tallest: 2.3, tint: 16 } as const;

/** How many colours what's in a room comes in, or ways it's filled if things are kept on it (`ChunkDef.tint`). */
export const FITTING_WAYS = 8;

/** A steady pseudo-random number in 0..1 from a few whole numbers (the same building every time). */
function steady(a: number, b = 0, c = 0, d = 0): number {
	let h =
		Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(c | 0, 2147483647) ^ Math.imul(d | 0, 40503);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967296;
}

/**
 * How a building's walls divide into rows: how many there are, how many make
 * a storey, and how many of a storey's rows its windows take up (they start
 * one row up from its floor). The renderer draws a window across all of its
 * rows, so it needs the same numbers.
 */
export function storeys(height: number): { rows: number; rowHeight: number; perStorey: number; band: number } {
	const rows = Math.max(1, Math.round((height - ROOF_THICK) / CHUNK));
	const rowHeight = (height - ROOF_THICK) / rows;
	const perStorey = Math.max(2, Math.round(STOREY / rowHeight));
	// (A building too low for a whole storey has what window there is room for.)
	return { rows, rowHeight, perStorey, band: Math.min(perStorey, rows) - 1 };
}

/** What a building has that others haven't. */
export interface Extras {
	/** Its street door is this many columns wide, whatever the width of its front. */
	door?: number;
	/** Another building stands against one of its walls, this high: there are no windows in it up to there. */
	against?: { wall: Wall; to: number };
	/** A block on its roof: over so many of the roof's squares from `at` (counted from its low x and low z), so many rows tall. */
	top?: { at: readonly [i: number, k: number]; of: readonly [nx: number, nz: number]; rows: number };
	/** It's a wing of this one (see `StructureDef.partOf`). */
	partOf?: string;
}

/**
 * A building of chunks. Each storey is a row of wall with a band of windows
 * above it, the windows a chunk wide and the band tall, with a pier of wall
 * between one window and the next (glass buildings are all window). Corners
 * and the ground row are plain wall, but for a doorway on the side that
 * faces the middle of the block. Inside (see `furnish`): floors, rooms,
 * stairs and what's in them. And on the outside, what's in `FRONTS`.
 */
export function building(
	name: string,
	cx: number,
	cz: number,
	sx: number,
	sz: number,
	height: number,
	palette: StructureDef["palette"],
	use: BuildingUse = "home",
	kit: Kit = KIT_OF[use],
	extras: Extras = {},
): StructureDef {
	const chunks: ChunkDef[] = [];
	const nx = Math.max(2, Math.round(sx / CHUNK));
	const nz = Math.max(2, Math.round(sz / CHUNK));
	const { rows: ny, rowHeight: ch, perStorey, band } = storeys(height);
	const cw = sx / nx;
	const cd = sz / nz;
	/** Is that window's storey up against the building next door? */
	const shut = (row: number, side: number, sideWall: boolean) => {
		if (!extras.against) return false;
		const [ox, oz] = outOf(extras.against.wall);
		const storeyUp = (row - (row % perStorey) + 1) * ch;
		return (sideWall ? ox : oz) === side && storeyUp < extras.against.to;
	};
	const kindAt = (row: number, col: number, cols: number, side: number, sideWall: boolean): ChunkKind => {
		if (col === 0 || col === cols - 1) return "wall";
		if (palette !== "glass" && col % 2 === 0) return "wall";
		if (shut(row, side, sideWall)) return "wall";
		// A window only where the whole of it fits under the roof.
		const inStorey = row % perStorey;
		return inStorey >= 1 && inStorey <= band && row - inStorey + band < ny ? "window" : "wall";
	};
	/** The same, on the wall with the street door in it: over the door it's plain wall, not half a window. */
	const besideDoor = (row: number, col: number, cols: number, side: number, sideWall: boolean): ChunkKind => {
		const over =
			hasDoor &&
			sideWall === onSide &&
			side === doorSide &&
			row < perStorey &&
			col >= doorFrom &&
			col < doorFrom + doorWide;
		return over && palette !== "glass" ? "wall" : kindAt(row, col, cols, side, sideWall);
	};
	const inner = sz - 2 * WALL_THICK;
	const nzi = Math.max(1, Math.round(inner / CHUNK));
	const cdi = inner / nzi;
	const sillAt = (row: number, col: number, cols: number, side: number, sideWall: boolean) =>
		row % perStorey === 1 && kindAt(row, col, cols, side, sideWall) === "window";
	const roomy = sx - 2 * WALL_THICK >= INTERIOR.least && inner >= INTERIOR.least;
	// The way in: on the wall that looks toward the middle of the block (the front or back wall, if it's
	// no further round than a side wall), off to one side of its middle, two rows tall.
	// (Tall enough for the tallest fighter, 1.9 m, with something to spare.)
	const doorRows = Math.ceil(1.98 / ch);
	const onSide = Math.abs(cx) > Math.abs(cz);
	const doorCols = onSide ? nzi + 2 : nx;
	const doorWide = extras.door ?? (doorCols >= 8 ? 2 : 1);
	const doorFrom = Math.min(doorCols - 1 - doorWide, Math.round(doorCols * 0.62));
	const doorSide = onSide ? (cx > 0 ? -1 : 1) : cz > 0 ? -1 : 1;
	const hasDoor = roomy && doorRows <= ny && doorFrom >= 1;
	const inDoor = (row: number, col: number, side: number, sideWall: boolean) =>
		hasDoor &&
		sideWall === onSide &&
		side === doorSide &&
		row < doorRows &&
		col >= doorFrom &&
		col < doorFrom + doorWide;
	for (let row = 0; row < ny; row++) {
		const y = (row + 0.5) * ch;
		// Front and back walls, full width.
		for (let i = 0; i < nx; i++) {
			const x = cx - sx / 2 + (i + 0.5) * cw;
			for (const side of [-1, 1]) {
				if (inDoor(row, i, side, false)) continue;
				chunks.push({
					center: { x, y, z: cz + side * (sz / 2 - WALL_THICK / 2) },
					half: { x: cw / 2, y: ch / 2, z: WALL_THICK / 2 },
					kind: besideDoor(row, i, nx, side, false),
					sill: sillAt(row, i, nx, side, false),
				});
			}
		}
		// Side walls, between the front and back walls.
		for (let k = 0; k < nzi; k++) {
			const z = cz - inner / 2 + (k + 0.5) * cdi;
			for (const side of [-1, 1]) {
				if (inDoor(row, k + 1, side, true)) continue;
				chunks.push({
					center: { x: cx + side * (sx / 2 - WALL_THICK / 2), y, z },
					half: { x: WALL_THICK / 2, y: ch / 2, z: cdi / 2 },
					kind: besideDoor(row, k + 1, nzi + 2, side, true),
					sill: sillAt(row, k + 1, nzi + 2, side, true),
				});
			}
		}
	}
	// The roof, resting on the walls.
	for (let i = 0; i < nx; i++) {
		for (let k = 0; k < nz; k++) {
			chunks.push({
				center: { x: cx - sx / 2 + (i + 0.5) * cw, y: height - ROOF_THICK / 2, z: cz - sz / 2 + (k + 0.5) * cd },
				half: { x: cw / 2, y: ROOF_THICK / 2, z: cd / 2 },
				kind: i === 0 || k === 0 || i === nx - 1 || k === nz - 1 ? "trim" : "roof",
			});
		}
	}
	let top: TopDef | undefined;
	if (extras.top) {
		const { at, of, rows } = extras.top;
		const size = { x: of[0] * cw, z: of[1] * cd };
		top = {
			center: { x: cx - sx / 2 + at[0] * cw + size.x / 2, z: cz - sz / 2 + at[1] * cd + size.z / 2 },
			size,
			base: height,
			wallTop: height + rows * CHUNK,
			height: height + rows * CHUNK + ROOF_THICK,
		};
		block(chunks, top, rows, of);
	}
	const grid: StructureGrid = {
		x0: cx - sx / 2,
		z0: cz - inner / 2,
		cw,
		cd: cdi,
		rowHeight: ch,
		perStorey,
		band,
		wallTop: height - ROOF_THICK,
	};
	let inside: Inside | null = null;
	if (roomy) {
		// Where the doorway is: the middle of it, on the wall's outer face.
		const mid = doorFrom + doorWide / 2;
		const door = !hasDoor
			? null
			: onSide
				? {
						x: cx + doorSide * (sx / 2),
						z: cz - sz / 2 + (mid === 0 ? 0 : WALL_THICK + (mid - 1) * cdi),
						nx: doorSide,
						nz: 0,
						width: doorWide * cdi,
						height: doorRows * ch,
					}
				: {
						x: cx - sx / 2 + mid * cw,
						z: cz + doorSide * (sz / 2),
						nx: 0,
						nz: doorSide,
						width: doorWide * cw,
						height: doorRows * ch,
					};
		inside = furnish(chunks, name, { cx, cz, sx, sz }, { rows: ny, rowHeight: ch, perStorey }, use, kit, door);
	}
	const made: StructureDef = {
		name,
		center: { x: cx, z: cz },
		size: { x: sx, z: sz },
		height,
		palette,
		use,
		chunks,
		grid,
		inside,
		...(top && { top }),
		...(extras.partOf && { partOf: extras.partOf }),
	};
	chunks.push(...hangOutside(made, FITTINGS, (x, z) => (underTop(made, x, z) ? tallest(made) : height)));
	return made;
}

/**
 * A block on a roof: plain walls as thick as any (the front and the back full width, the sides between them), so many
 * rows of them, and a roof over them, a chunk to each of the squares it stands on. Nobody can get in, so there's no floor
 * laid in it nor anything to see: only the roof it stands on.
 */
function block(chunks: ChunkDef[], top: TopDef, rows: number, [nx, nz]: readonly [number, number]): void {
	const { center: c, size, base } = top;
	const cw = size.x / nx;
	const cd = size.z / nz;
	const inner = size.z - 2 * WALL_THICK;
	const nzi = Math.max(1, Math.round(inner / CHUNK));
	const t = WALL_THICK / 2;
	for (let row = 0; row < rows; row++) {
		const y = base + (row + 0.5) * CHUNK;
		for (const side of [-1, 1]) {
			for (let i = 0; i < nx; i++) {
				chunks.push({
					center: { x: c.x - size.x / 2 + (i + 0.5) * cw, y, z: c.z + side * (size.z / 2 - t) },
					half: { x: cw / 2, y: CHUNK / 2, z: t },
					kind: "wall",
				});
			}
			for (let k = 0; k < nzi; k++) {
				chunks.push({
					center: { x: c.x + side * (size.x / 2 - t), y, z: c.z - inner / 2 + ((k + 0.5) * inner) / nzi },
					half: { x: t, y: CHUNK / 2, z: inner / nzi / 2 },
					kind: "wall",
				});
			}
		}
	}
	for (let i = 0; i < nx; i++) {
		for (let k = 0; k < nz; k++) {
			chunks.push({
				center: {
					x: c.x - size.x / 2 + (i + 0.5) * cw,
					y: (top.wallTop + top.height) / 2,
					z: c.z - size.z / 2 + (k + 0.5) * cd,
				},
				half: { x: cw / 2, y: ROOF_THICK / 2, z: cd / 2 },
				kind: i === 0 || k === 0 || i === nx - 1 || k === nz - 1 ? "trim" : "roof",
			});
		}
	}
}

/**
 * A canopy: a flat roof on posts, open at the sides (a petrol station's, over
 * its pumps). The posts are columns, a chunk a row, under the roof's edge at
 * `posts` (x, z); the roof is a chunk thick, trimmed round its edge. It
 * stands and falls like anything else: the roof rests on the posts, carried
 * out from them across its panels, and a post gone takes the roof it held.
 * `thick`: how thick its posts and its roof are (as a building's columns and
 * roof, if it doesn't say).
 */
export function canopy(
	name: string,
	cx: number,
	cz: number,
	sx: number,
	sz: number,
	height: number,
	palette: StructureDef["palette"],
	posts: readonly { x: number; z: number }[],
	thick: { post: number; roof: number } = { post: INTERIOR.column, roof: ROOF_THICK },
): StructureDef {
	const chunks: ChunkDef[] = [];
	const top = height - thick.roof;
	const ny = Math.max(1, Math.round(top / CHUNK));
	const rise = top / ny;
	const h = thick.post / 2;
	for (const p of posts) {
		for (let r = 0; r < ny; r++) {
			chunks.push({
				center: { x: p.x, y: (r + 0.5) * rise, z: p.z },
				half: { x: h, y: rise / 2, z: h },
				kind: "column",
			});
		}
	}
	const nx = Math.max(2, Math.round(sx / CHUNK));
	const nz = Math.max(2, Math.round(sz / CHUNK));
	const cw = sx / nx;
	const cd = sz / nz;
	for (let i = 0; i < nx; i++) {
		for (let k = 0; k < nz; k++) {
			chunks.push({
				center: { x: cx - sx / 2 + (i + 0.5) * cw, y: height - thick.roof / 2, z: cz - sz / 2 + (k + 0.5) * cd },
				half: { x: cw / 2, y: thick.roof / 2, z: cd / 2 },
				kind: i === 0 || k === 0 || i === nx - 1 || k === nz - 1 ? "trim" : "roof",
			});
		}
	}
	const grid: StructureGrid = {
		x0: cx - sx / 2,
		z0: cz - sz / 2,
		cw,
		cd,
		rowHeight: rise,
		perStorey: ny,
		band: 0,
		wallTop: top,
	};
	return {
		name,
		center: { x: cx, z: cz },
		size: { x: sx, z: sz },
		height,
		palette,
		use: "shop",
		chunks,
		grid,
		inside: null,
		open: true,
	};
}

/**
 * What's steel in the street: how thick its posts are, how thick a sheet of glass is to whoever walks into it (as an
 * interior wall is; it's drawn far thinner), and how far its end is from the middle of the post it stands by, so that
 * two of them at a corner are clear of each other. Metres.
 */
export const STEEL = { post: 0.16, pane: INTERIOR.partition, clear: 0.1 } as const;

/**
 * A length of wall standing by itself, along x or z, `long` metres of it and `rows` chunks high: brick by brick, if it's
 * brick (one face of a building that isn't there: see `Masonry`), a chunk at a time if not. Open ground on both sides.
 */
export function lengthOfWall(
	name: string,
	cx: number,
	cz: number,
	alongX: boolean,
	long: number,
	rows: number,
	palette: StructureDef["palette"],
): StructureDef {
	const n = Math.max(2, Math.round(long / CHUNK));
	const wide = long / n;
	const chunks: ChunkDef[] = [];
	for (let i = 0; i < n; i++) {
		// (Broken off lower at one end than the other, so it's a wall that something has been at.)
		const high = i === n - 1 ? rows - 1 : rows;
		for (let r = 0; r < high; r++) {
			const off = -long / 2 + (i + 0.5) * wide;
			chunks.push({
				center: { x: cx + (alongX ? off : 0), y: (r + 0.5) * CHUNK, z: cz + (alongX ? 0 : off) },
				half: { x: (alongX ? wide : WALL_THICK) / 2, y: CHUNK / 2, z: (alongX ? WALL_THICK : wide) / 2 },
				kind: "wall",
			});
		}
	}
	// (Its middle is off to one side of it: a wall is on whichever side of its building it's out on.)
	const deep = WALL_THICK;
	const size = { x: alongX ? long : 2 * deep, z: alongX ? 2 * deep : long };
	const center = { x: cx - (alongX ? 0 : deep / 2), z: cz - (alongX ? deep / 2 : 0) };
	return {
		name,
		center,
		size,
		height: rows * CHUNK,
		palette,
		use: "store",
		chunks,
		grid: {
			x0: center.x - size.x / 2,
			z0: center.z - size.z / 2,
			cw: alongX ? wide : size.x,
			cd: alongX ? size.z : wide,
			rowHeight: CHUNK,
			perStorey: rows,
			band: 0,
			wallTop: rows * CHUNK,
		},
		inside: null,
		open: true,
	};
}

/** A sheet of glass in a steel frame, standing by itself: two posts, a rail over them, and glass from one to the other. */
export function glassScreen(name: string, cx: number, cz: number, alongX: boolean, long: number, height: number) {
	const e = long / 2 - 0.12;
	const posts = [-e, 0, e].map((o) => ({ x: cx + (alongX ? o : 0), z: cz + (alongX ? 0 : o) }));
	const [sx, sz] = alongX ? [long, 0.4] : [0.4, long];
	const s = canopy(name, cx, cz, sx, sz, height, "steel", posts, { post: STEEL.post, roof: 0.2 });
	const [mid, at] = alongX ? [cx, cz] : [cz, cx];
	for (const [a, b] of [
		[-e, 0],
		[0, e],
	] as const)
		s.chunks.push(sheet(alongX, at, mid + a, mid + b, s.grid.wallTop));
	return s;
}

/** A sheet of glass from the ground up to a roof, between posts at `a` and `b` along x or z (at `at` on the other). */
function sheet(alongX: boolean, at: number, a: number, b: number, top: number, tint = 0): ChunkDef {
	const [mid, half] = [(a + b) / 2, (b - a) / 2 - STEEL.clear];
	return {
		center: { x: alongX ? mid : at, y: top / 2, z: alongX ? at : mid },
		half: { x: alongX ? half : STEEL.pane / 2, y: top / 2, z: alongX ? STEEL.pane / 2 : half },
		kind: "window",
		pane: true,
		turn: alongX ? 0 : 1,
		tint,
	};
}

/** Something stood on the ground in the open: which way it faces is in quarter turns (0: +z, 1: +x). */
function stood(
	fitting: FittingKind,
	x: number,
	z: number,
	turn: number,
	tint = 0,
	w: number = FITTINGS[fitting].w,
): ChunkDef {
	const { h, d } = FITTINGS[fitting];
	const along = turn % 2 === 0;
	return {
		center: { x, y: h / 2, z },
		half: { x: (along ? w : d) / 2, y: h / 2, z: (along ? d : w) / 2 },
		kind: "fitting",
		fitting,
		turn,
		tint,
	};
}

/**
 * A bus shelter, along z with its back to −x: a roof on steel posts, four down its back and one at each end of its
 * front, glass between them down the back and across both ends, and a bench along the back. Open to the road.
 */
function busShelter(name: string, cx: number, cz: number, sx: number, sz: number, height: number): StructureDef {
	const [back, front] = [cx - sx / 2 + 0.1, cx + sx / 2 - 0.1];
	const end = sz / 2 - 0.12;
	const down = [-1, -1 / 3, 1 / 3, 1].map((k) => cz + k * end);
	const posts = [...down.map((z) => ({ x: back, z })), { x: front, z: cz - end }, { x: front, z: cz + end }];
	const s = canopy(name, cx, cz, sx, sz, height, "steel", posts, { post: STEEL.post, roof: 0.2 });
	const { wallTop } = s.grid;
	// (The timetable's on the last of those down the back.)
	for (let k = 1; k < down.length; k++) {
		const last = k === down.length - 1 ? 1 : 0;
		s.chunks.push(sheet(false, back, down[k - 1] as number, down[k] as number, wallTop, last));
	}
	for (const z of [cz - end, cz + end]) s.chunks.push(sheet(true, z, back, front, wallTop));
	s.chunks.push(stood("bench", back + STEEL.pane / 2 + 0.03 + FITTINGS.bench.d / 2, cz, 1));
	return s;
}

/**
 * A newsstand, its front to +x: a roof on four steel posts, a stall of papers across the front, and racks of magazines
 * round the rest of it, the ones down its sides facing out and the ones at the back facing the front.
 */
function newsstand(name: string, cx: number, cz: number, sx: number, sz: number, height: number): StructureDef {
	const [ex, ez] = [sx / 2 - 0.18, sz / 2 - 0.18];
	const posts = [-1, 1].flatMap((i) => [-1, 1].map((k) => ({ x: cx + i * ex, z: cz + k * ez })));
	const s = canopy(name, cx, cz, sx, sz, height, "steel", posts, { post: STEEL.post, roof: ROOF_THICK });
	const { rack, stall } = FITTINGS;
	const gap = 0.01;
	// (Two and two down the sides, from the back posts on; and two across the back, filling what's between those.)
	const from = cx - ex + STEEL.post / 2 + 2 * gap;
	const wide = ez - rack.d / 2 - 1.5 * gap;
	for (const k of [0, 1]) {
		for (const side of [-1, 1]) {
			const x = from + (k + 0.5) * (rack.w + gap);
			s.chunks.push(stood("rack", x, cz + side * ez, side < 0 ? 2 : 0, k * 2 + (side + 1) / 2));
		}
		s.chunks.push(stood("rack", cx - ex, cz + (k - 0.5) * (wide + gap), 1, 4 + k, wide));
	}
	s.chunks.push(stood("stall", cx + ex + STEEL.post / 2 - stall.d / 2, cz, 1));
	return s;
}

/** The ground something stands on: its centre and half-size. */
interface Foot {
	x: number;
	z: number;
	hx: number;
	hz: number;
}

/** Where buildings stand closed off on the ground: not where one's open to the street. */
export function footprints(structures: readonly StructureDef[]): Foot[] {
	return structures.filter((b) => !b.open).map(footOf);
}

/**
 * Where people in the street don't go: into a building, nor into a shelter or a stand, open as it is (they'd be walking
 * through its glass and its racks). Only under a canopy that's no more than posts and a roof. (`top`: how high its roof
 * is, for a fight that's up there.)
 */
export function keptOut(structures: readonly StructureDef[]): (Foot & { top: number })[] {
	return structures
		.filter((b) => !b.open || b.chunks.some((c) => c.pane || c.fitting))
		.map((b) => ({ ...footOf(b), top: b.height }));
}

/** The ground under each of the buildings' awnings. */
export function underAwnings(structures: readonly StructureDef[]): Foot[] {
	return structures.flatMap((b) =>
		b.chunks
			.filter((c) => c.fitting === "awning")
			.map(({ center, half }) => ({ x: center.x, z: center.z, hx: half.x, hz: half.z })),
	);
}

/** Is a point on the ground under the block on a building's roof (see `TopDef`)? */
export const underTop = (b: Readonly<StructureDef>, x: number, z: number): boolean =>
	b.top !== undefined &&
	Math.abs(x - b.top.center.x) < b.top.size.x / 2 &&
	Math.abs(z - b.top.center.z) < b.top.size.z / 2;

/** How high the highest part of a building is: its roof, or what stands on it. */
export const tallest = (b: Readonly<StructureDef>): number => b.top?.height ?? b.height;

const footOf = (b: StructureDef) => ({ x: b.center.x, z: b.center.z, hx: b.size.x / 2, hz: b.size.z / 2 });

/** An interior wall to build: along x or z at a fixed place on the other, from `a` to `b`. */
/** Somewhere in a room that's kept clear: all the way up, or only of what's higher than so (a step, with room under it). */
interface Kept extends Rect {
	under?: number;
}

interface Run {
	alongX: boolean;
	at: number;
	a: number;
	b: number;
}

/**
 * The inside of a building, added to its chunks: a floor slab at every
 * storey above the first (with an opening in one corner, for the stairs),
 * interior walls with a doorway in each stretch between two rooms (or
 * columns, in an open hall), a door in every doorway and the street door,
 * and in every room what a building of its kind has in it.
 */
function furnish(
	chunks: ChunkDef[],
	name: string,
	at: { cx: number; cz: number; sx: number; sz: number },
	rows: { rows: number; rowHeight: number; perStorey: number },
	use: BuildingUse,
	kit: Kit,
	door: Inside["door"],
): Inside {
	const I = INTERIOR;
	const space: Rect = {
		min: { x: at.cx - at.sx / 2 + WALL_THICK, z: at.cz - at.sz / 2 + WALL_THICK },
		max: { x: at.cx + at.sx / 2 - WALL_THICK, z: at.cz + at.sz / 2 - WALL_THICK },
	};
	const ix = space.max.x - space.min.x;
	const iz = space.max.z - space.min.z;
	const count = Math.max(1, Math.floor(rows.rows / rows.perStorey));
	const wallTop = rows.rows * rows.rowHeight;
	const floors: number[] = [];
	const ceilings: number[] = [];
	for (let k = 0; k < count; k++) {
		const base = k * rows.perStorey * rows.rowHeight;
		floors.push(k === 0 ? 0 : base + I.slab);
		ceilings.push(k === count - 1 ? wallTop : (k + 1) * rows.perStorey * rows.rowHeight);
	}
	let seed = 0;
	for (let i = 0; i < name.length; i++) seed = (Math.imul(seed, 31) + name.charCodeAt(i)) | 0;

	// How each storey is divided: walls across the long way, and one along the middle if it's wide enough.
	const hall = use === "store";
	const longX = ix > iz;
	const long = longX ? ix : iz;
	const short = longX ? iz : ix;
	const l0 = longX ? space.min.x : space.min.z;
	const s0 = longX ? space.min.z : space.min.x;
	const across = hall ? 1 : Math.max(1, Math.min(3, Math.round(long / I.room)));
	const spine = !hall && short >= I.spine;
	const t = I.partition / 2;
	// (The wall that the foot of the stairs faces stands back far enough for them.)
	const back = count > 1 && !hall ? space.min.z + roomFor((floors[1] as number) - (floors[0] as number)) + t : 0;
	const cuts: number[] = [];
	for (let j = 1; j < across; j++) {
		const at = l0 + (long * j) / across;
		cuts.push(j === 1 && !longX && count > 1 ? Math.max(at, back) : at);
	}
	const mid = longX && spine && count > 1 ? Math.max(s0 + short / 2, back) : s0 + short / 2;

	// The stairs, in the corner room, and the floor slabs' panels round the opening for them. (Where there's no room for a
	// flight, there's only the opening: a panel of the floor left out of the corner.)
	const npx = Math.max(1, Math.round(ix / I.panel));
	const npz = Math.max(1, Math.round(iz / I.panel));
	const corner = {
		x: (longX ? (cuts[0] ?? space.max.x + t) - t : spine ? mid - t : space.max.x) - space.min.x,
		z: (longX ? (spine ? mid - t : space.max.z) : (cuts[0] ?? space.max.z + t) - t) - space.min.z,
	};
	const stairs = planStairs(space, corner, floors, ix / npx, I.slab);
	const flights = stairs?.flights ?? [];
	const openings: Rect[] = stairs?.openings ?? [];
	if (!stairs && npx >= 2 && npz >= 2) {
		const max = { x: space.min.x + ix / npx, z: space.min.z + iz / npz };
		for (let k = 1; k < count; k++) openings.push({ min: { ...space.min }, max });
	}
	for (const f of flights) chunks.push(...stepsOf(f));
	for (let k = 1; k < count; k++) {
		const y = (floors[k] as number) - I.slab / 2;
		/** So much of the floor, in panels, about as big as any. */
		const lay = (r: Readonly<Rect>) => {
			const [w, d] = [r.max.x - r.min.x, r.max.z - r.min.z];
			if (w < 0.01 || d < 0.01) return;
			const [nx, nz] = [Math.max(1, Math.round(w / I.panel)), Math.max(1, Math.round(d / I.panel))];
			for (let i = 0; i < nx; i++) {
				for (let j = 0; j < nz; j++) {
					chunks.push({
						center: { x: r.min.x + ((i + 0.5) * w) / nx, y, z: r.min.z + ((j + 0.5) * d) / nz },
						half: { x: w / nx / 2, y: I.slab / 2, z: d / nz / 2 },
						kind: "floor",
					});
				}
			}
		};
		const hole = openings[k - 1];
		if (!hole) {
			lay(space);
			continue;
		}
		// The strip that the opening's in, either side of it; and the rest of the floor beside that.
		const { min, max } = space;
		if (flights[0]?.up === 3) {
			lay({ min, max: { x: hole.min.x, z: hole.max.z } });
			lay({ min: { x: hole.max.x, z: min.z }, max: { x: max.x, z: hole.max.z } });
			lay({ min: { x: min.x, z: hole.max.z }, max });
		} else {
			lay({ min, max: { x: hole.max.x, z: hole.min.z } });
			lay({ min: { x: min.x, z: hole.max.z }, max: { x: hole.max.x, z: max.z } });
			lay({ min: { x: hole.max.x, z: min.z }, max });
		}
	}

	// The interior walls, the same on every storey (one stands on the other, through the slab between).
	const runs: Run[] = [];
	for (const cut of cuts) {
		// (A wall across goes the whole way; the one along the middle stops either side of it.)
		if (spine) {
			runs.push({ alongX: !longX, at: cut, a: s0, b: mid });
			runs.push({ alongX: !longX, at: cut, a: mid, b: s0 + short });
		} else runs.push({ alongX: !longX, at: cut, a: s0, b: s0 + short });
	}
	if (spine) {
		const ends = [l0, ...cuts, l0 + long];
		for (let j = 0; j + 1 < ends.length; j++) {
			runs.push({
				alongX: longX,
				at: mid,
				a: (ends[j] as number) + (j === 0 ? 0 : t),
				b: (ends[j + 1] as number) - (j + 1 === ends.length - 1 ? 0 : t),
			});
		}
	}
	// Columns, in a hall: in a grid, or down the middle of a narrow one.
	const posts: { x: number; z: number }[] = [];
	if (hall) {
		const along = (from: number, len: number) => {
			const bays = Math.max(1, Math.round(len / I.bay));
			const out: number[] = [];
			for (let j = 1; j < bays; j++) out.push(from + (len * j) / bays);
			return out.length > 0 ? out : [from + len / 2];
		};
		for (const x of along(space.min.x, ix)) for (const z of along(space.min.z, iz)) posts.push({ x, z });
	}

	const rooms: RoomDef[] = [];
	const doorways: Inside["doorways"] = [];
	/** Where nothing may stand: doorways and the way through them, the stairs and the way onto them, the columns. */
	const clear: Kept[][] = [];
	for (let k = 0; k < count; k++) {
		const floor = floors[k] as number;
		const ceiling = ceilings[k] as number;
		const keep: Kept[] = [];
		clear.push(keep);
		for (const f of flights) {
			const { min, max } = f.lane;
			/** So much along from the corner, and so much out from the wall it's built into. */
			const part = (from: number, to: number, out: number, off: number): Rect =>
				f.up === 3
					? { min: { x: min.x + from, z: min.z + out }, max: { x: min.x + to, z: min.z + off } }
					: { min: { x: min.x + out, z: min.z + from }, max: { x: min.x + off, z: min.z + to } };
			const long = f.up === 3 ? max.x - min.x : max.z - min.z;
			if (f.storey === k) {
				// The one up from here: its steps (there's room under the high ones), and the way to the foot of it.
				for (const c of stepsOf(f)) {
					const at = long - ((c.stair as { step: number }).step - 0.5) * f.tread;
					keep.push({ ...part(at - f.tread / 2, at + f.tread / 2, 0, f.wide + 0.3), under: c.center.y - c.half.y });
				}
				keep.push(part(long, long + STAIRS.foot, 0, f.wide));
				keep.push(part(long - 0.4, long + STAIRS.foot, f.wide, f.wide + STAIRS.way));
			} else if (f.storey === k - 1) {
				// The opening over the one that comes up here, and the way off the head of it.
				const { min: a, max: b } = openings[k - 1] as Rect;
				keep.push(
					part(0, (f.up === 3 ? b.x - min.x : b.z - min.z) + 0.3, 0, (f.up === 3 ? b.z - a.z : b.x - a.x) + 0.3),
				);
				keep.push(part(0, STAIRS.way, f.wide, f.wide + STAIRS.way));
			}
		}
		if (!stairs && openings[0]) {
			const { min, max } = openings[0];
			keep.push({ min, max: { x: max.x + 0.3, z: max.z + 0.3 } });
		}
		// Each wall is a stack of rows: two up to the top of a doorway, and the rest above it.
		const tops = [I.doorHeight / 2, I.doorHeight];
		const rest = ceiling - floor - I.doorHeight;
		const more = Math.max(1, Math.round(rest / 1.1));
		for (let r = 1; r <= more; r++) tops.push(I.doorHeight + (rest * r) / more);
		const panel = (run: Run, from: number, to: number, lowest: number) => {
			const n = Math.max(1, Math.round((to - from) / I.partitionPanel));
			const w = (to - from) / n;
			for (let c = 0; c < n; c++) {
				const u = from + (c + 0.5) * w;
				for (let r = lowest; r < tops.length; r++) {
					const y0 = r === 0 ? 0 : (tops[r - 1] as number);
					const y1 = tops[r] as number;
					chunks.push({
						center: { x: run.alongX ? u : run.at, y: floor + (y0 + y1) / 2, z: run.alongX ? run.at : u },
						half: { x: run.alongX ? w / 2 : t, y: (y1 - y0) / 2, z: run.alongX ? t : w / 2 },
						kind: "partition",
					});
				}
			}
		};
		for (const [r, run] of runs.entries()) {
			const len = run.b - run.a;
			if (len < I.doorWidth + 0.8) {
				panel(run, run.a, run.b, 0);
				continue;
			}
			// A doorway somewhere along it (a different place on each storey), with the wall carried over the top. (Not in
			// front of the stairs.)
			const lane = flights[0]?.lane;
			const across = lane && run.alongX === (flights[0]?.up === 2) && run.a < (run.alongX ? lane.max.x : lane.max.z);
			const least = Math.max(run.a + 0.4, across ? (run.alongX ? lane.max.x : lane.max.z) + 0.1 : run.a);
			const from = least + steady(seed, k, r, 1) * (run.b - 0.4 - I.doorWidth - least);
			const to = from + I.doorWidth;
			if (from - run.a > 0.05) panel(run, run.a, from, 0);
			panel(run, from, to, 2);
			if (run.b - to > 0.05) panel(run, to, run.b, 0);
			const u = (from + to) / 2;
			doorways.push({
				storey: k,
				x: run.alongX ? u : run.at,
				z: run.alongX ? run.at : u,
				alongX: run.alongX,
				width: I.doorWidth,
			});
			const reach = 1;
			keep.push(
				run.alongX
					? { min: { x: from - 0.1, z: run.at - reach }, max: { x: to + 0.1, z: run.at + reach } }
					: { min: { x: run.at - reach, z: from - 0.1 }, max: { x: run.at + reach, z: to + 0.1 } },
			);
			// (Only the leaf: the frame round it, that fills the doorway, is drawn with it. A leaf that filled it would stick in
			// it when it's knocked off its hinges. All of a building's are painted alike.)
			const [wide, high, thick] = [FITTINGS.door.w / 2, FITTINGS.door.h / 2, FITTINGS.door.d / 2];
			chunks.push({
				center: { x: run.alongX ? u : run.at, y: floor + high, z: run.alongX ? run.at : u },
				half: { x: run.alongX ? wide : thick, y: high, z: run.alongX ? thick : wide },
				kind: "fitting",
				fitting: "door",
				turn: run.alongX ? 0 : 1,
				tint: Math.floor(steady(seed, 0, 0, 2) * FITTING_WAYS),
			});
		}
		for (const p of posts) {
			const h = I.column / 2;
			const n = Math.max(1, Math.round((ceiling - floor) / CHUNK));
			const rise = (ceiling - floor) / n;
			for (let r = 0; r < n; r++) {
				chunks.push({
					center: { x: p.x, y: floor + (r + 0.5) * rise, z: p.z },
					half: { x: h, y: rise / 2, z: h },
					kind: "column",
				});
			}
			keep.push({ min: { x: p.x - h - 0.1, z: p.z - h - 0.1 }, max: { x: p.x + h + 0.1, z: p.z + h + 0.1 } });
		}
		// The rooms the walls leave.
		const longEnds = [l0, ...cuts, l0 + long];
		const shortEnds = spine ? [s0, mid, s0 + short] : [s0, s0 + short];
		for (let a = 0; a + 1 < longEnds.length; a++) {
			for (let b = 0; b + 1 < shortEnds.length; b++) {
				const la = (longEnds[a] as number) + (a === 0 ? 0 : t);
				const lb = (longEnds[a + 1] as number) - (a + 2 === longEnds.length ? 0 : t);
				const sa = (shortEnds[b] as number) + (b === 0 ? 0 : t);
				const sb = (shortEnds[b + 1] as number) - (b + 2 === shortEnds.length ? 0 : t);
				rooms.push({
					storey: k,
					floor,
					ceiling,
					min: { x: longX ? la : sa, z: longX ? sa : la },
					max: { x: longX ? lb : sb, z: longX ? sb : lb },
				});
			}
		}
	}

	// The street door: a leaf in each column of the doorway, a window over it if it's too tall for one, and the way
	// in kept clear.
	if (door) {
		const leaf = FITTINGS.door;
		const { gap, tallest, tint } = STREET_DOOR;
		const wide = Math.max(1, Math.round(door.width / CHUNK));
		const alongX = door.nz !== 0;
		doorways.push({
			storey: 0,
			x: door.x - door.nx * (WALL_THICK / 2),
			z: door.z - door.nz * (WALL_THICK / 2),
			alongX,
			width: door.width,
		});
		const hang = (fitting: FittingKind, u: number, w: number, from: number, to: number, turn: number) => {
			const [across, thick] = [w / 2 - gap, leaf.d / 2];
			chunks.push({
				center: {
					x: door.x + (alongX ? u : -door.nx * (WALL_THICK / 2)),
					y: (from + to) / 2,
					z: door.z + (alongX ? -door.nz * (WALL_THICK / 2) : u),
				},
				half: { x: alongX ? across : thick, y: (to - from) / 2, z: alongX ? thick : across },
				kind: "fitting",
				fitting,
				turn,
				tint,
			});
		};
		const h = door.height - gap <= tallest ? door.height - gap : leaf.h;
		for (let c = 0; c < wide; c++) {
			// (Its handle toward the middle of the opening: the two of a pair are turned opposite ways.)
			const turn = ((alongX ? 0 : 3) + (c >= 1 ? 2 : 0)) % 4;
			hang("door", ((c + 0.5) / wide - 0.5) * door.width, door.width / wide, 0, h, turn);
		}
		// (The window sits on the leaves: at night, a gap between them is a bright line across the front.)
		if (h < door.height - gap) hang("transom", 0, door.width, h, door.height - gap, alongX ? 0 : 1);
		const inX = -door.nx * (WALL_THICK + 1.2);
		const inZ = -door.nz * (WALL_THICK + 1.2);
		const hx = door.nz !== 0 ? door.width / 2 + 0.1 : 0;
		const hz = door.nx !== 0 ? door.width / 2 + 0.1 : 0;
		(clear[0] as Kept[]).push({
			min: { x: Math.min(door.x, door.x + inX) - hx, z: Math.min(door.z, door.z + inZ) - hz },
			max: { x: Math.max(door.x, door.x + inX) + hx, z: Math.max(door.z, door.z + inZ) + hz },
		});
	}

	fitOut(chunks, kit, seed, rooms, clear, door, flights);
	return { space, floors, ceilings, rooms, door, doorways, openings, flights };
}

/** A place in a room: the middle of the back of what might stand there, and which way it would face. */
interface Spot {
	x: number;
	z: number;
	turn: number;
	/** Which of the room's walls it's against (its low x, high x, low z or high z side), and how far from its middle. */
	wall: number;
	off: number;
	/** How far from the nearest corner. */
	end: number;
}

/** The places along a room's walls, a step apart, facing into it. */
function alongWalls(room: Rect): Spot[] {
	const out: Spot[] = [];
	const gap = 0.05;
	for (const [wall, turn] of [1, 3, 0, 2].entries()) {
		const sideways = wall < 2;
		const [lo, hi] = sideways ? [room.min.z, room.max.z] : [room.min.x, room.max.x];
		const steps = Math.ceil((hi - lo) / 0.2);
		for (let i = 1; i < steps; i++) {
			const u = lo + ((hi - lo) * i) / steps;
			out.push({
				x: sideways ? (wall === 0 ? room.min.x + gap : room.max.x - gap) : u,
				z: sideways ? u : wall === 2 ? room.min.z + gap : room.max.z - gap,
				turn,
				wall,
				off: Math.abs(u - (lo + hi) / 2),
				end: Math.min(u - lo, hi - u),
			});
		}
	}
	return out;
}

/** And out in the middle of its floor, for something so deep: from the middle of it outward, along it or across. */
function onFloor(room: Rect, deep: number): Spot[] {
	const out: Spot[] = [];
	const [cx, cz] = [(room.min.x + room.max.x) / 2, (room.min.z + room.max.z) / 2];
	const [wide, long] = [room.max.x - room.min.x, room.max.z - room.min.z];
	for (let x = 0.4 - wide / 2; x < wide / 2; x += 0.4) {
		for (let z = 0.4 - long / 2; z < long / 2; z += 0.4) {
			for (const turn of [0, 1]) {
				const across = (turn === 0) === wide < long;
				const at = { x: cx + x - (turn * deep) / 2, z: cz + z - ((1 - turn) * deep) / 2 };
				out.push({ ...at, turn, wall: 0, off: maths.hypot(x, z) + (across ? 1 : 0), end: 0 });
			}
		}
	}
	return out;
}

/** Each piece of a set where it would stand: its middle, half its size each way, and which way it faces. */
type Stood = { kind: FittingKind; x: number; z: number; hx: number; hz: number; turn: number }[];

/**
 * Everything in a building's rooms, by its kind (`KITS` in rooms.ts). Each set goes where the most of it fits, clear of
 * the doors and of everything else: against a wall (by its middle, or on from a corner), or out in the middle of the
 * floor. And what's tall enough to stand in front of a window goes by a wall that has none, or between two, if it can.
 */
function fitOut(
	chunks: ChunkDef[],
	kit: Kit,
	seed: number,
	rooms: readonly RoomDef[],
	clear: readonly Kept[][],
	door: Inside["door"],
	flights: readonly Flight[],
): void {
	const windows = chunks.filter((c) => c.kind === "window" && c.sill);
	const plan: readonly (readonly RoomKind[])[] = KITS[kit];
	/** How far a room is from the street door. (Upstairs they're as they come.) */
	const from = (r: RoomDef) =>
		r.storey > 0 || !door ? 0 : maths.hypot((r.min.x + r.max.x) / 2 - door.x, (r.min.z + r.max.z) / 2 - door.z);
	const order = rooms
		.map((room, n) => ({ room, n }))
		.sort((a, b) => a.room.storey - b.room.storey || from(a.room) - from(b.room) || a.n - b.n);
	const had = clear.map(() => 0);
	/** The flights are all in the one room of each storey, in the same corner. */
	const lane = flights[0]?.lane;
	for (const { room, n } of order) {
		const k = room.storey;
		const here = plan[Math.min(k, plan.length - 1)] as readonly RoomKind[];
		const stairs = lane && room.min.x <= lane.min.x && room.min.z <= lane.min.z ? BY_STAIRS[kit] : undefined;
		const at = stairs ? 0 : (had[k] as number)++ + (plan.length === 1 ? k : 0);
		const what: readonly (keyof typeof SETS | FittingKind)[] = ROOMS[stairs ?? (here[at % here.length] as RoomKind)];
		const walls = alongWalls(room);
		const taken: Kept[] = [...(clear[k] as Kept[])];
		const colour = Math.floor(steady(seed, n, 0, 4) * FITTING_WAYS);
		/** How many of each kind that has things on it there are so far: no two of them alike. */
		const so: Partial<Record<FittingKind, number>> = {};
		// The windows in its walls: how high each starts, and where something in front of it would be. (A hand's breadth
		// over its edge is neither here nor there.)
		const lights = windows.flatMap((w) => {
			const sill = w.center.y - w.half.y;
			if (sill < room.floor || sill > room.ceiling) return [];
			const [ex, ez] = w.half.x < w.half.z ? [0.15, -0.06] : [-0.06, 0.15];
			const [hx, hz] = [w.half.x + ex, w.half.z + ez];
			const { x, z } = w.center;
			const by = x + hx > room.min.x && x - hx < room.max.x && z + hz > room.min.z && z - hz < room.max.z;
			return by ? [{ up: sill + 0.2 - room.floor, x, z, hx, hz }] : [];
		});
		/** Is there room for something so high there, that much clear of anything else? */
		const free = (x: number, z: number, hx: number, hz: number, high: number, clearOf: number) => {
			if (x - hx < room.min.x + 0.04 || x + hx > room.max.x - 0.04) return false;
			if (z - hz < room.min.z + 0.04 || z + hz > room.max.z - 0.04) return false;
			for (const o of taken) {
				if (o.under !== undefined && room.floor + high < o.under - 0.05) continue;
				if (x - hx - clearOf >= o.max.x || x + hx + clearOf <= o.min.x) continue;
				if (z - hz - clearOf < o.max.z && z + hz + clearOf > o.min.z) return false;
			}
			return true;
		};
		/** What there's room for of a set at a spot, that much clear of anything else (null: not even the first of it). */
		const stand = (pieces: readonly Piece[], spot: Spot, clearOf: number): Stood | null => {
			const c = [1, 0, -1, 0][spot.turn] as number;
			const s = [0, 1, 0, -1][spot.turn] as number;
			let out: Stood | null = null;
			for (const [kind, along, back, turned = 0] of pieces) {
				const f = FITTINGS[kind];
				const to = back + (turned % 2 === 0 ? f.d : f.w) / 2;
				const turn = (spot.turn + turned) % 4;
				const hx = (turn % 2 === 0 ? f.w : f.d) / 2;
				const hz = (turn % 2 === 0 ? f.d : f.w) / 2;
				const x = spot.x + along * c + to * s;
				const z = spot.z - along * s + to * c;
				if (f.h <= room.ceiling - room.floor - 0.1 && free(x, z, hx, hz, f.h, clearOf)) {
					out ??= [];
					out.push({ kind, x, z, hx, hz, turn });
				} else if (!out) return null;
			}
			return out;
		};
		/** How many windows it would stand in front of. */
		const hides = (s: Stood) => {
			let count = 0;
			for (const p of s) {
				if (FITTINGS[p.kind].h < 1.2) continue;
				for (const w of lights) {
					if (FITTINGS[p.kind].h < w.up || Math.abs(p.x - w.x) > p.hx + w.hx) continue;
					if (Math.abs(p.z - w.z) < p.hz + w.hz) count++;
				}
			}
			return count;
		};
		for (const [m, name] of what.entries()) {
			const first = Math.floor(steady(seed, n, m, 3) * 4);
			let best: Stood = [];
			let set: FittingSet | undefined =
				name in SETS ? SETS[name as keyof typeof SETS] : { pieces: [[name as FittingKind, 0, 0]] };
			while (set && best.length === 0) {
				const { pieces, at, least = 1 }: FittingSet = set;
				const middle = at === "floor";
				const deep = Math.max(...pieces.map(([kind, , back]) => back + FITTINGS[kind].d));
				let most = Number.NEGATIVE_INFINITY;
				for (const spot of middle ? onFloor(room, deep) : walls) {
					const rather = middle ? spot.off : 3 * (at === "wall" ? spot.off : spot.end) + 4 * ((spot.wall + first) % 4);
					// (Not worth a look, if all of it standing there would be no better than what there is.)
					if (100 * pieces.length - rather <= most) continue;
					const s = stand(pieces, spot, middle ? 0.45 : 0.05);
					if (!s || s.length < least || 100 * s.length - rather <= most) continue;
					const worth = 100 * s.length - rather - 30 * hides(s);
					if (worth > most) [best, most] = [s, worth];
				}
				set = set.or ? SETS[set.or as keyof typeof SETS] : undefined;
			}
			for (const p of best) {
				const h = FITTINGS[p.kind].h;
				const nth = so[p.kind] ?? 0;
				so[p.kind] = nth + 1;
				taken.push({ min: { x: p.x - p.hx, z: p.z - p.hz }, max: { x: p.x + p.hx, z: p.z + p.hz } });
				chunks.push({
					center: { x: p.x, y: room.floor + h / 2, z: p.z },
					half: { x: p.hx, y: h / 2, z: p.hz },
					kind: "fitting",
					fitting: p.kind,
					turn: p.turn,
					tint: (colour + 3 * (STOCKED.has(p.kind) ? nth : m)) % FITTING_WAYS,
				});
			}
		}
	}
}

/** How high the bank's wing is: two of the storeys that the rest of it has three of. */
const WING = 6.2;
/** And the warehouse, whose roof a round can start on. */
const WAREHOUSE = 6.1;

/**
 * Where the petrol station's canopy stands on the ground: three posts down
 * each island of pumps (a pump either side of the middle one), so no panel
 * of its roof is more than a roof can carry from one.
 */
const FORECOURT_POSTS = [-3, 0, 3].flatMap((x) => [17, 20].map((z) => ({ x, z })));

/** And the lights in it: down both its long sides, over whoever's filling up (each in the middle of a panel of the roof). */
const FORECOURT_LIGHTS = [-4, -2, 0, 2, 4].flatMap((x) => [16, 21].map((z) => ({ x, z })));

/** Where the two of them stand as a round starts, the first of them first. */
type Standing = readonly [{ x: number; z: number }, { x: number; z: number }];

/** Where a round can start (see STARTS). */
interface Start {
	/** The building it's by, which is what it goes by in the menus. */
	by: string;
	at: Standing;
	side?: Standing;
	/** Up on a roof: whose, how high that is, and which of the STARTS it is instead if there's no longer a roof there. */
	roof?: { of: string; up: number; gone: number };
}

/**
 * Where a round can start. Each is on clear ground, the two of them seven
 * metres apart with nothing between, and near a building the others aren't:
 * over a few rounds a fight gets to all of the block. The first named stands
 * where there's room behind them for the camera (no wall, and no parked car it
 * would have to look down over: `tests/match.test.ts` holds every start to
 * opening at eye level), the second with the building
 * a few steps behind (by the kiosk, it's beside them both), so there's
 * something to be sent through from the first good blow.
 *
 * The first is where everything that isn't a round starts (training, trials,
 * most tests). A round's is `startFor` its seed.
 *
 * `side` is where they stand instead for a fight that's seen from the side of
 * them (two people playing each other), with the first of them on the left:
 * for where that would otherwise look at a wall, with the street and everybody
 * watching behind the camera.
 *
 * The last is up on a roof, with its edge behind each of them and the street
 * six metres down.
 */
export const STARTS: readonly Start[] = [
	{
		by: "Kiosk",
		at: [
			{ x: -3.5, z: -16 },
			{ x: 3.5, z: -16 },
		],
		side: [
			{ x: 0, z: -9 },
			{ x: 0, z: -15.5 },
		],
	},
	{
		by: "Newsstand",
		at: [
			{ x: 2.6, z: -2.2 },
			{ x: -3, z: 2 },
		],
	},
	{
		by: "Apartments",
		at: [
			{ x: 23.3, z: -8.7 },
			{ x: 17.5, z: -12.6 },
		],
	},
	{
		by: "Corner shop",
		at: [
			{ x: -24.9, z: -8.4 },
			{ x: -20.2, z: -13.6 },
		],
		side: [
			{ x: -20.2, z: -13.6 },
			{ x: -24.9, z: -8.4 },
		],
	},
	{
		by: "Bank",
		at: [
			{ x: -24.7, z: 10.6 },
			{ x: -19.1, z: 6.4 },
		],
		side: [
			{ x: -24.7, z: 6.4 },
			{ x: -19.1, z: 10.6 },
		],
	},
	{
		by: "Diner",
		at: [
			{ x: 24.6, z: 10.3 },
			{ x: 19, z: 6 },
		],
	},
	{
		by: "Warehouse",
		at: [
			{ x: 7, z: 15.4 },
			{ x: 11.6, z: 20.8 },
		],
	},
	{
		by: "Offices",
		at: [
			{ x: -7.1, z: 16.3 },
			{ x: -12.5, z: 20.7 },
		],
	},
	{
		by: "Rooftop",
		roof: { of: "Warehouse", up: WAREHOUSE, gone: 6 },
		at: [
			{ x: 22.4, z: 21.2 },
			{ x: 16.2, z: 17.9 },
		],
	},
];

/**
 * Which of the STARTS a round with this seed has. Rounds one after another
 * (whose seeds run on) are never in the same place until all have been had,
 * nor next door: each is five places along the list from the last.
 */
export const startFor = (seed: number): number => (Math.abs(Math.trunc(seed)) * 5) % STARTS.length;

/** Where the two of them stand as a fight begins at one of the STARTS (`side`: one that's seen from the side of them). */
export function standingAt(start: number, side = false): [Vec3, Vec3] {
	const place = STARTS[start] ?? (STARTS[0] as (typeof STARTS)[number]);
	const [one, two] = (side ? place.side : undefined) ?? place.at;
	const y = place.roof?.up ?? 0;
	return [
		{ x: one.x, y, z: one.z },
		{ x: two.x, y, z: two.z },
	];
}

/**
 * The city block the fights happen in (`brickwork`: brick walls laid brick by brick; `start`: which of the STARTS;
 * `side`: as it's best seen from the side of them).
 */
export function cityArena(options: { brickwork?: boolean; start?: number; side?: boolean } = {}): CityDef {
	const blocks: ArenaBlock[] = [
		{
			kind: "ground",
			center: { x: 0, y: -GROUND_THICK / 2, z: 0 },
			half: { x: HALF, y: GROUND_THICK / 2, z: HALF },
		},
		// Concrete barriers round the block.
		{ kind: "wall", center: { x: 0, y: WALL_H / 2, z: -HALF - 0.5 }, half: { x: HALF + 1, y: WALL_H / 2, z: 0.5 } },
		{ kind: "wall", center: { x: 0, y: WALL_H / 2, z: HALF + 0.5 }, half: { x: HALF + 1, y: WALL_H / 2, z: 0.5 } },
		{ kind: "wall", center: { x: -HALF - 0.5, y: WALL_H / 2, z: 0 }, half: { x: 0.5, y: WALL_H / 2, z: HALF } },
		{ kind: "wall", center: { x: HALF + 0.5, y: WALL_H / 2, z: 0 }, half: { x: 0.5, y: WALL_H / 2, z: HALF } },
	];
	// Round the plaza: a mix of heights, most reachable with a full jump.
	// (The first five keep their order: tests find them by it.)
	const structures = [
		building("Corner shop", -19, -19, 10, 8, 4.6, "brick", "shop", "grocer"),
		// (Its stairs come up in a hut on the roof.)
		building("Apartments", 19, -19, 9, 10, 12.4, "brick", "home", "flats", {
			top: { at: [1, 6], of: [3, 3], rows: 2 },
		}),
		building("Offices", -19, 19, 9, 9, 7.6, "glass", "office", "offices"),
		building("Warehouse", 19, 19, 12, 9, WAREHOUSE, "brick", "store", "depot"),
		building("Kiosk", 0, -21, 6, 5, 3.1, "stucco", "shop", "kiosk"),
		// Along the sides of the block, between the corners: the streets are walled in. (The bank has a lower wing up
		// against it: a building of its own, the last of these.)
		building("Bank", -21, 2, 8, 6, 9.1, "concrete", "office", "bank", { door: 2, against: { wall: 2, to: WING } }),
		building("Diner", 21, 0, 8, 9, 4.6, "brick", "shop", "diner"),
		// A petrol station: its shop at the back, and the forecourt's canopy over four pumps (see `cityProps`).
		building("Petrol station", 0, 24, 8, 4, 3.6, "stucco", "shop", "station"),
		// A thin tower, stepped back at the top, and a bookshop either side of the kiosk, by where fights start.
		building("Hotel", 8.5, -22.5, 5, 5, 15.4, "glass", "home", "hotel", { top: { at: [0, 0], of: [3, 3], rows: 3 } }),
		building("Bookshop", -9, -23, 5, 4, 6.1, "brick", "shop", "books"),
		// And in the plaza itself, open to it: a newsstand, and a bus shelter with its back to it.
		newsstand("Newsstand", -7, 6, 3, 2.4, 2.8),
		busShelter("Bus shelter", 8.5, 4, 1.6, 4.5, 2.6),
		// The petrol station's canopy, on posts down its two islands of pumps.
		{ ...canopy("Forecourt", 0, 18.5, 9, 6, 4.6, "stucco", FORECOURT_POSTS), lights: FORECOURT_LIGHTS },
		building("Bank wing", -21, -3, 8, 4, WING, "concrete", "office", "strongroom", {
			against: { wall: 0, to: WING },
			partOf: "Bank",
		}),
	];
	const props = cityProps();
	const getaway = getawayFrom(options.start ?? 0, props);
	return {
		name: "City block",
		halfSize: HALF,
		blocks,
		structures,
		props,
		...(getaway && { getaway }),
		cordon: cordonAt(options.start ?? 0),
		brickwork: options.brickwork ?? false,
		spawns: standingAt(options.start ?? 0, options.side),
	};
}

export function isCity(arena: ArenaDef): arena is CityDef {
	return Array.isArray((arena as CityDef).structures);
}

/** How things break. Speeds in m/s, distances in metres. */
export const SMASH = {
	/** Hitting a chunk at least this fast (into its face) breaks it. */
	breakSpeed: 7,
	/** At this speed or more, the hole is as big as it gets. */
	fullSpeed: 20,
	/** Radius of the hole, from just breaking to full speed. */
	radius: [0.9, 2.2] as const,
	/** Broken pieces fly on with this share of the impact's speed, plus some scatter. */
	carry: 0.55,
	scatter: 2.5,
	/** A fighter who breaks through keeps this share of their speed. */
	throughKeeps: 0.7,
	/**
	 * A floor is harder to go through than a wall: coming down onto one breaks it only at this speed or
	 * more (a fall of four metres or so: a knock off their feet in a room leaves the floor alone), and
	 * whoever goes through keeps this share of their speed (so they stop on the floor below, mostly).
	 */
	floorSpeed: 16,
	floorKeeps: 0.4,
	/** Thrown into a wall at least this fast hurts, more the faster (units of X). */
	slamSpeed: 5,
	slamDamage: [1, 3.5] as const,
	/** Loose debris kept at once; the oldest go first. */
	maxLoose: 600,
	/**
	 * What a chunk leaves when it breaks loose: a lump of rubble from the least to the most of its size each
	 * way (most of them small, the odd one big, as broken stone is), and only `kept` of them leave one at all
	 * (the rest is dust, and grit and chips where it was). A wall's chunk, a metre square and half a metre
	 * thick, leaves one from 35 by 35 by 18 cm to 80 by 80 by 40 cm. Whole blocks hid whoever was among them:
	 * the project owner found the player lost behind heaps of it. Its spin dies away (1/s), so it comes to
	 * rest near where it fell, and doesn't roll off down the street like a die. Furniture keeps its size, and
	 * a loose brick is a brick.
	 */
	rubble: { size: [0.35, 0.8] as const, kept: 0.5, damping: 0.2, spinDamping: 1.2 },
	/**
	 * A blow turns what it knocks loose by where it caught it: how much of its push is there and not spread over the
	 * whole of it, and no faster than this (radians a second).
	 */
	spin: { share: 0.14, most: 12 },
	/**
	 * A strike worth at least this much (units of X, charge included) that
	 * lands on a wall knocks a hole in it; at fullStrike or more the hole is
	 * as big as a strike makes. Lighter strikes leave walls alone.
	 */
	strikeBreaks: 1.5,
	fullStrike: 4,
	/** The hole a strike makes, in metres across its radius, from just breaking to full. */
	strikeRadius: [0.8, 1.6] as const,
	/**
	 * A post (what holds up an open hall, or a canopy) cracks before it gives, all of it, and the next blow that would
	 * break it does: so bringing down what it holds is something to set up. It breaks at once under a blast or a wave,
	 * for whoever tears or is hurled through it, and for what goes into it at this speed (m/s) or this heavy (kg: a car).
	 */
	postHolds: { speed: 16, mass: 1000 },
	/** A stomp this strong or more (0..1) blows out the walls round where it lands, out to this share of its shockwave. */
	stompBreaks: 0.35,
	stompShare: 0.55,
	/** Collision shapes are this much smaller than the drawn chunks, so touching chunks don't wedge. */
	inset: 0.02,
	/** Chunk density, kg/m³ (light concrete). */
	density: 600,
} as const;

/**
 * How a building stands, and how it comes down (see sim/destruction.ts).
 * Everything is held up from the ground: a chunk rests on what is directly
 * under it, a floor or a roof also bears on the walls its edges meet, and
 * what has nothing under it can hang off its neighbours for a little way.
 */
export const STRUCTURE = {
	/**
	 * How far a chunk with nothing under it can be carried by the ones beside
	 * it, in chunks from the nearest that is held from below: a wall over an
	 * opening (in its own line only: not round a corner), a floor out from
	 * the wall that bears it, a roof. A column stands or falls. (A fitting
	 * goes with whatever it stands on, however that is held.)
	 */
	span: {
		wall: 2,
		window: 2,
		partition: 1,
		column: 0,
		floor: 1,
		roof: 2,
		trim: 2,
		stair: 1,
		fitting: 200,
		brick: 0,
	} as Record<ChunkKind, number>,
	/**
	 * What a building can bear once it's broken (see `settle` in
	 * sim/destruction.ts). A stretch of it that still holds together comes
	 * down if it weighs more for each square metre of it on the ground than
	 * `over` times as much as the whole did as built (it has lost most of what
	 * held it up: a wall, a post, a pier is left with the rest of it on top),
	 * or if its middle is more than `lean` metres out past the edge of what of
	 * it is on the ground (it would go over), or if what of it is on the
	 * ground is no more than `point` metres across either way (a post, a
	 * stub of wall) and it reaches out more than `lean` past that.
	 */
	load: { over: 2, lean: 0.4, point: 1.2 },
	/**
	 * What has lost its support hangs for a moment before it goes, cracked:
	 * so many ticks, more for a floor (it sags), more the further from the
	 * break (ticks a metre), and a few either way.
	 */
	wait: 5,
	floorWait: 16,
	spread: 2.2,
	jitter: 3,
	/** What goes together comes down in one piece: a section of wall or slab up to this far across (metres). */
	section: 3.2,
	/** A section that loses this much of its fall in a tick (m/s) has landed: it breaks up. */
	landSpeed: 3.5,
	/**
	 * A section of at least this many chunks that lands this hard (m/s) on a
	 * floor or a roof goes through it: what's within `reach` of the section
	 * and no more than `under` below it breaks, and comes down too.
	 */
	pancake: { chunks: 3, speed: 5.5, reach: 0.3, under: 0.9 },
	/**
	 * A section falling at least this fast hurts a fighter it comes down on,
	 * and throws them down: this much (units of X) for a section of two chunks,
	 * up to that much for one of `full` chunks or more. A guard takes a share
	 * (as of a blast); a dodge, nothing.
	 */
	crush: { speed: 3.5, damage: [0.75, 2.5] as const, full: 8, radius: 0.15 },
	/**
	 * A fitting a fighter walks into is knocked flying: with this share of their speed, at least so fast, and up. (Not one
	 * as thin as `flat`, a rug: that's walked over. And one with a wall this near behind it goes along the wall.)
	 */
	knock: { carry: 0.9, least: 2.5, up: 2.5, flat: 0.02, wall: 0.1 },
} as const;

/**
 * Walls laid brick by brick (with `CityDef.brickwork`). A wall chunk of a
 * brick building is a stretch of bricks in courses, in running bond: each
 * course shifted half a brick from the one under it, so the joints step. A
 * blow takes out the bricks it reaches, not the chunk; a brick with nothing
 * left under it (not even half of one) comes out after them, so a hole
 * closes over in steps, as brickwork does; and a chunk left with too little
 * of itself goes altogether. The bricks are the ones painted on the wall
 * (see `brick` in render/facade.ts), so what breaks is what was drawn.
 * Windows are laid too, the window itself a piece of its own (`pane`). Every
 * other kind of wall breaks a chunk at a time.
 */
export const BRICK = {
	/** Courses to a row of chunks, and half bricks across a chunk (four bricks: 250 mm, by 12 courses of about 83 mm). */
	courses: 12,
	halves: 8,
	/**
	 * Where a window's frame and glass are, as shares of its column's width
	 * and of its rows' height from the bottom: as `punchedWindows` paints it
	 * (in render/facade.ts: the frame is 156 of the sheet's 256 px across, and
	 * 388 of its 512 down, 62 up from its foot: the same all round, so one shape
	 * does for both its rows: see render/windowBlock.ts). A half-brick whose
	 * middle is inside it is the window's, not a brick's.
	 */
	pane: { x0: 50 / 256, x1: 206 / 256, y0: 62 / 512, y1: 450 / 512 },
	/** A chunk left with less than this share of its bricks comes out altogether. */
	keep: 0.35,
	/**
	 * Loose bricks: as many as are about at once (the oldest are cleared for
	 * the next), as many as one blow sends flying (the rest are dust), and as
	 * many as come out in one tick however many blows there are (a dash
	 * through a wall is a blow a tick).
	 */
	live: 360,
	perBlow: 70,
	perTick: 45,
	/** A loose brick: its mortar joint (gone, so it's that much smaller than its place in the wall), how deep it is, and its weight (kg/m³). */
	joint: 0.012,
	depth: 0.11,
	density: 1900,
	/** How fast a loose brick's tumbling and sliding die away (so a pile of them comes to rest, and costs nothing, soon). */
	spinDamping: 1.2,
	damping: 0.25,
} as const;
