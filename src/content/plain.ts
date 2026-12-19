import type { ArenaBlock } from "./arena";
import type { CityDef } from "./city";

/**
 * The plain: bare dry ground under a big sky, a city no more than a ragged
 * line along the horizon. Nothing to hide behind and nothing to break but
 * the ground itself, for a movie that is only about the two of them.
 *
 * To the simulation it is a city with nothing in it, so the ground still
 * takes craters and the shades (see `Crowd.summon`) have somewhere to run.
 * What holds the fight in is a long way out and never drawn: a scene keeps
 * well inside it.
 */
const HALF = 90;
/** The ground can be dug this far out from the middle (metres); past it, it only runs on to the horizon. */
const DUG = 36;

export function plainArena(): CityDef {
	const wall = (x: number, z: number, hx: number, hz: number): ArenaBlock => ({
		kind: "wall",
		center: { x, y: 10, z },
		half: { x: hx, y: 10, z: hz },
	});
	return {
		name: "The plain",
		halfSize: HALF,
		blocks: [
			{ kind: "ground", center: { x: 0, y: -0.5, z: 0 }, half: { x: HALF, y: 0.5, z: HALF } },
			wall(0, -HALF - 0.5, HALF + 1, 0.5),
			wall(0, HALF + 0.5, HALF + 1, 0.5),
			wall(-HALF - 0.5, 0, 0.5, HALF),
			wall(HALF + 0.5, 0, 0.5, HALF),
		],
		structures: [],
		props: [],
		brickwork: false,
		crowd: 0,
		open: { dug: DUG, cell: 0.3 },
		spawns: [
			{ x: -10, y: 0, z: 0 },
			{ x: 10, y: 0, z: 0 },
		],
	};
}
