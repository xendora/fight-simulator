import type { ArenaBlock, ArenaDef } from "./arena";
import { cityProps, type PropDef } from "./props";

/**
 * The city: a block of streets around an open plaza, with destructible
 * buildings. Everything is generated here from a few numbers; the look
 * (asphalt, windows, brick) is added by the renderer.
 *
 * Buildings are hollow shells of chunks: walls one chunk thick, and a roof.
 * A chunk is a box that stays put until something breaks it loose (see
 * sim/destruction.ts). Most roofs are low enough for a full jump (8 m),
 * so fights can go up onto them.
 */

export type ChunkKind = "wall" | "window" | "roof" | "trim";

export interface ChunkDef {
	center: { x: number; y: number; z: number };
	half: { x: number; y: number; z: number };
	kind: ChunkKind;
}

export interface StructureDef {
	name: string;
	/** Footprint centre on the ground, size, and height. */
	center: { x: number; z: number };
	size: { x: number; z: number };
	height: number;
	/** Wall colour family for the renderer. */
	palette: "brick" | "concrete" | "stucco" | "glass";
	chunks: ChunkDef[];
}

export interface CityDef extends ArenaDef {
	structures: StructureDef[];
	props: PropDef[];
}

const HALF = 30;
const WALL_H = 3;
const GROUND_THICK = 1;
/** Target chunk size; each wall divides evenly near it. */
const CHUNK = 1.5;
const WALL_THICK = 0.5;
const ROOF_THICK = 0.4;
/** Storey height: one row of windows per storey. */
const STOREY = 3;

/**
 * A hollow building of chunks. Rows alternate wall and window by storey
 * (window band in the upper half of each storey), corners and the ground
 * row are plain wall.
 */
export function building(
	name: string,
	cx: number,
	cz: number,
	sx: number,
	sz: number,
	height: number,
	palette: StructureDef["palette"],
): StructureDef {
	const chunks: ChunkDef[] = [];
	const nx = Math.max(2, Math.round(sx / CHUNK));
	const nz = Math.max(2, Math.round(sz / CHUNK));
	const ny = Math.max(1, Math.round((height - ROOF_THICK) / CHUNK));
	const cw = sx / nx;
	const cd = sz / nz;
	const ch = (height - ROOF_THICK) / ny;
	const kindAt = (row: number, col: number, cols: number): ChunkKind => {
		if (row === 0 || col === 0 || col === cols - 1) return "wall";
		const y = (row + 0.5) * ch;
		return y % STOREY > STOREY * 0.4 ? "window" : "wall";
	};
	for (let row = 0; row < ny; row++) {
		const y = (row + 0.5) * ch;
		// Front and back walls, full width.
		for (let i = 0; i < nx; i++) {
			const x = cx - sx / 2 + (i + 0.5) * cw;
			for (const side of [-1, 1]) {
				chunks.push({
					center: { x, y, z: cz + side * (sz / 2 - WALL_THICK / 2) },
					half: { x: cw / 2, y: ch / 2, z: WALL_THICK / 2 },
					kind: kindAt(row, i, nx),
				});
			}
		}
		// Side walls, between the front and back walls.
		const inner = sz - 2 * WALL_THICK;
		const nzi = Math.max(1, Math.round(inner / CHUNK));
		const cdi = inner / nzi;
		for (let k = 0; k < nzi; k++) {
			const z = cz - inner / 2 + (k + 0.5) * cdi;
			for (const side of [-1, 1]) {
				chunks.push({
					center: { x: cx + side * (sx / 2 - WALL_THICK / 2), y, z },
					half: { x: WALL_THICK / 2, y: ch / 2, z: cdi / 2 },
					kind: kindAt(row, k + 1, nzi + 2),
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
	return { name, center: { x: cx, z: cz }, size: { x: sx, z: sz }, height, palette, chunks };
}

/** The city block the fights happen in. */
export function cityArena(): CityDef {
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
		building("Corner shop", -19, -19, 10, 8, 4.6, "stucco"),
		building("Apartments", 19, -19, 9, 10, 12.4, "brick"),
		building("Offices", -19, 19, 9, 9, 7.6, "glass"),
		building("Warehouse", 19, 19, 12, 9, 6.1, "concrete"),
		building("Kiosk", 0, -21, 6, 5, 3.1, "stucco"),
		// Along the sides of the block, between the corners: the streets are walled in.
		building("Bank", -21, 0, 8, 10, 9.1, "concrete"),
		building("Diner", 21, 0, 8, 9, 4.6, "stucco"),
		building("Garage", 0, 22, 10, 6, 4.6, "concrete"),
		// A thin tower and a bookshop either side of the kiosk, by where fights start.
		building("Hotel", 8.5, -22.5, 5, 5, 15.4, "glass"),
		building("Bookshop", -9, -23, 5, 4, 6.1, "brick"),
		// And in the plaza itself: a newsstand and a bus shelter.
		building("Newsstand", -7, 6, 3, 2.4, 2.8, "stucco"),
		building("Bus shelter", 8.5, 4, 1.6, 4.5, 2.6, "glass"),
	];
	return {
		name: "City block",
		halfSize: HALF,
		blocks,
		structures,
		props: cityProps(),
		// On the south side of the plaza, each with a building at their back (the corner shop
		// and the apartments) and the kiosk beside them: there's something to be smashed into.
		spawns: [
			{ x: -3.5, y: 0, z: -16 },
			{ x: 3.5, y: 0, z: -16 },
		],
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
	/** Thrown into a wall at least this fast hurts, more the faster (units of X). */
	slamSpeed: 5,
	slamDamage: [0.5, 1.5] as const,
	/** Loose debris kept at once; the oldest go first. */
	maxLoose: 600,
	/**
	 * A strike worth at least this much (units of X, charge included) that
	 * lands on a wall knocks a hole in it; at fullStrike or more the hole is
	 * as big as a strike makes. Lighter strikes leave walls alone.
	 */
	strikeBreaks: 1.5,
	fullStrike: 4,
	/** The hole a strike makes, in metres across its radius, from just breaking to full. */
	strikeRadius: [0.8, 1.6] as const,
	/** A stomp this strong or more (0..1) blows out the walls round where it lands, out to this share of its shockwave. */
	stompBreaks: 0.35,
	stompShare: 0.55,
	/** Collision shapes are this much smaller than the drawn chunks, so touching chunks don't wedge. */
	inset: 0.02,
	/** Chunk density, kg/m³ (light concrete). */
	density: 600,
} as const;
