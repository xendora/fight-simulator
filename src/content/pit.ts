import type { ArenaBlock } from "./arena";
import { type CityDef, canopy, glassScreen, INTERIOR, lengthOfWall, type StructureDef } from "./city";
import type { PropDef } from "./props";

/**
 * The pit: a square of packed earth with concrete round it, and rows of people up behind that on every side, under
 * floodlights. For a movie where more than one of them dies: everybody who goes in is there till the end.
 *
 * In a ring round it stand things to be thrown through, and thrown: screens of glass, wrecks, crates and drums of fuel,
 * and against its walls lengths of brick and concrete gateways. The middle is left clear (`PIT.clear`): it's where the fights are.
 *
 * To the simulation it's a very small city, and all of it breaks as a city's things do; its walls are as solid (and dent
 * as readily) as the city's own. The people are only drawn (see `src/render/stands.ts`): nothing in here can reach them.
 */
export const PIT = {
	half: 17,
	/** How high the walls are, and how thick. */
	wall: 3,
	thick: 1,
	cell: 0.25,
	/** Nothing stands nearer the middle than this (metres). */
	clear: 7.4,
} as const;

const QUARTER = Math.PI / 2;

/** What's built in it. */
function standing(): StructureDef[] {
	const gateway = (name: string, x: number, z: number, alongX: boolean) => {
		const posts = [-1.6, 1.6].map((o) => (alongX ? { x: x + o, z } : { x, z: z + o }));
		const [sx, sz] = alongX ? [4, 0.9] : [0.9, 4];
		return canopy(name, x, z, sx, sz, 3.6, "concrete", posts, { post: INTERIOR.column * 1.5, roof: 0.5 });
	};
	// (Up against the pit's own walls, whatever can't be seen through: with room behind one, that's where they'd end up,
	// and nobody would see it.)
	const edge = PIT.half - 0.6;
	return [
		lengthOfWall("West wall", -edge, -6, false, 5, 3, "brick"),
		lengthOfWall("East wall", edge, 6, false, 5, 3, "brick"),
		lengthOfWall("North wall", 6, -edge, true, 5, 3, "brick"),
		lengthOfWall("South wall", -6, edge, true, 5, 3, "brick"),
		gateway("North gateway", -4.6, -edge, true),
		gateway("South gateway", 4.6, edge, true),
		gateway("West gateway", -edge, 4.6, false),
		gateway("East gateway", edge, -4.6, false),
		glassScreen("North screen", 0.6, -12.6, true, 3.6, 2.8),
		glassScreen("South screen", -0.6, 12.6, true, 3.6, 2.8),
		glassScreen("West screen", -13.2, 0.4, false, 3.6, 2.8),
		glassScreen("East screen", 13.2, -0.4, false, 3.6, 2.8),
	];
}

/** And what's stood about in it. */
const about = (): PropDef[] => [
	{ kind: "car", at: { x: -9.2, z: 0.05 }, yaw: 0.25, color: 0x8a2f24 },
	{ kind: "car", at: { x: 9.2, z: -0.05 }, yaw: Math.PI - 0.25, color: 0x3a5c7a },
	{ kind: "car", at: { x: 14, z: 14 }, yaw: 0.8, color: 0xb98a2c },
	{ kind: "car", at: { x: -14, z: -14 }, yaw: 0.8, color: 0x55605a },
	{ kind: "barrel", at: { x: -8.4, z: -8.2 }, yaw: 0 },
	{ kind: "barrel", at: { x: -9.1, z: -8.1 }, yaw: 0 },
	{ kind: "barrel", at: { x: 8.4, z: 8.4 }, yaw: 0 },
	{ kind: "barrel", at: { x: 12.8, z: -8.6 }, yaw: 0 },
	{ kind: "barrel", at: { x: -12.8, z: 8.6 }, yaw: 0 },
	{ kind: "crate", at: { x: 8.2, z: -8.2 }, yaw: 0.3 },
	{ kind: "crate", at: { x: 9.2, z: -8.7 }, yaw: -0.2 },
	{ kind: "crate", at: { x: 8.6, z: -9.75 }, yaw: 0.6 },
	{ kind: "crate", at: { x: -8.2, z: 8.2 }, yaw: 0.2 },
	{ kind: "crate", at: { x: -9.2, z: 8.9 }, yaw: -0.4 },
	{ kind: "crate", at: { x: -8.3, z: 10 }, yaw: 0.1 },
	{ kind: "crate", at: { x: 0.2, z: 8.2 }, yaw: 0.5 },
	{ kind: "crate", at: { x: -0.4, z: -8.2 }, yaw: 0.1 },
	{ kind: "barrier", at: { x: -1.2, z: -14.6 }, yaw: 0.1 },
	{ kind: "barrier", at: { x: 1.4, z: 14.7 }, yaw: -0.1 },
	{ kind: "barrier", at: { x: 14.7, z: 3.6 }, yaw: QUARTER },
	{ kind: "barrier", at: { x: -14.7, z: -3.4 }, yaw: QUARTER },
	{ kind: "trestle", at: { x: 12.6, z: -12.8 }, yaw: 0.7 },
	{ kind: "trestle", at: { x: -12.6, z: 12.8 }, yaw: 0.7 },
];

export function pitArena(): CityDef {
	const { half, wall: high, thick, cell } = PIT;
	const out = half + thick / 2;
	const wall = (x: number, z: number, hx: number, hz: number): ArenaBlock => ({
		kind: "wall",
		center: { x, y: high / 2, z },
		half: { x: hx, y: high / 2, z: hz },
	});
	return {
		name: "The pit",
		halfSize: half,
		blocks: [
			{ kind: "ground", center: { x: 0, y: -0.5, z: 0 }, half: { x: half, y: 0.5, z: half } },
			wall(0, -out, half + thick, thick / 2),
			wall(0, out, half + thick, thick / 2),
			wall(-out, 0, thick / 2, half),
			wall(out, 0, thick / 2, half),
		],
		structures: standing(),
		props: about(),
		brickwork: true,
		crowd: 0,
		open: { dug: half, cell, stands: true },
		spawns: [
			{ x: -5, y: 0, z: 0 },
			{ x: 5, y: 0, z: 0 },
		],
	};
}
