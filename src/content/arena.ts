import type { Vec3 } from "../sim/vec";

export type BlockKind = "ground" | "wall" | "block" | "ramp";

export interface ArenaBlock {
	kind: BlockKind;
	center: Vec3;
	half: Vec3;
	/** Rotation about the x axis in radians (used for ramps). */
	tiltX?: number;
}

export interface ArenaDef {
	name: string;
	/** Half the side length of the square play area. */
	halfSize: number;
	blocks: ArenaBlock[];
	spawns: [Vec3, Vec3];
}

const HALF = 30;
const WALL_H = 3;
const GROUND_THICK = 1;

/** Phase 0 test arena: flat ground, a boundary wall, and a few boxes and a ramp to move around. */
export function testArena(): ArenaDef {
	const blocks: ArenaBlock[] = [
		{
			kind: "ground",
			center: { x: 0, y: -GROUND_THICK / 2, z: 0 },
			half: { x: HALF, y: GROUND_THICK / 2, z: HALF },
		},
		// Boundary walls.
		{
			kind: "wall",
			center: { x: 0, y: WALL_H / 2, z: -HALF - 0.5 },
			half: { x: HALF + 1, y: WALL_H / 2, z: 0.5 },
		},
		{
			kind: "wall",
			center: { x: 0, y: WALL_H / 2, z: HALF + 0.5 },
			half: { x: HALF + 1, y: WALL_H / 2, z: 0.5 },
		},
		{
			kind: "wall",
			center: { x: -HALF - 0.5, y: WALL_H / 2, z: 0 },
			half: { x: 0.5, y: WALL_H / 2, z: HALF },
		},
		{
			kind: "wall",
			center: { x: HALF + 0.5, y: WALL_H / 2, z: 0 },
			half: { x: 0.5, y: WALL_H / 2, z: HALF },
		},
		// Stand-ins for cars and buildings.
		{
			kind: "block",
			center: { x: -10, y: 0.75, z: -8 },
			half: { x: 2.25, y: 0.75, z: 1 },
		},
		{
			kind: "block",
			center: { x: 12, y: 3, z: -14 },
			half: { x: 4, y: 3, z: 4 },
		},
		{
			kind: "block",
			center: { x: -16, y: 1.5, z: 12 },
			half: { x: 3, y: 1.5, z: 3 },
		},
		{
			kind: "block",
			center: { x: 6, y: 0.25, z: 10 },
			half: { x: 1.5, y: 0.25, z: 1.5 },
		},
		// A ramp up onto the 3 m block.
		{
			kind: "ramp",
			center: { x: -16, y: 1.35, z: 5.3 },
			half: { x: 1.5, y: 0.15, z: 4 },
			tiltX: -0.385,
		},
	];
	return {
		name: "Test arena",
		halfSize: HALF,
		blocks,
		spawns: [
			{ x: -4, y: 0, z: 0 },
			{ x: 4, y: 0, z: 0 },
		],
	};
}
