import * as maths from "../maths";
import type { Ways } from "./motion";
import type { MoveId } from "./moves";
import type { Scene } from "./scenes";

/**
 * The stage behind the select screen (see src/choosing.ts): the hero being chosen stands in the street in the suit they
 * have on, whoever they'd meet on guard behind them, and picked, they throw the hardest blow they have at whoever's
 * looking. Distances in metres, angles in degrees, times in seconds.
 */
export const CHOOSING = {
	/** Where the hero stands, and which way from there they're seen from (from +z round to +x): out in the plaza, the bank behind them and the sun on them. */
	at: { x: 0, z: 0 },
	from: 85,
	/** They're turned this far from square on to the camera; and whoever they'd meet is so far behind them, so far to the right of them, and turned so far. */
	turn: 18,
	foe: { behind: 3.4, right: 1.35, turn: -14 },
	/**
	 * The camera: how far off, how high, what height of them it looks at, and how much it has in its height. In a part of
	 * the window that's no wider than `slim` times its height it's further off, by as much as has their elbows in it.
	 */
	camera: { far: 4, up: 1.15, at: 0.98, fov: 34, slim: 0.72 },
	/** Come to with the keys, or pointed at, for this long, somebody's shown; and it's a press that picks them. */
	pause: 0.12,
	/** They stand beside the screen they're chosen on, or over it, where it leaves at least this share of the window. */
	room: 0.25,
} as const;

/** The blow each throws as they're picked: their own, and as hard as there is (`DAMAGE.heaviest`). And how far it carries them. */
export const PICKED: Readonly<Record<Ways, { readonly move: MoveId; readonly carries: number }>> = {
	kestrel: { move: "scissorKnee", carries: 3.232 },
	basalt: { move: "avalanche", carries: 3.166 },
	vesper: { move: "nightfall", carries: 0.589 },
};

/** Where somebody stands, and which way they face (radians, as the simulation has it). */
export interface Mark {
	readonly x: number;
	readonly z: number;
	readonly facing: number;
}

/** The marks the two of them stand on: whoever's being chosen, and whoever they'd meet. */
export function marks(): readonly [Mark, Mark] {
	const { at, from, turn, foe } = CHOOSING;
	const deg = Math.PI / 180;
	const [s, c] = [maths.sin(from * deg), maths.cos(from * deg)];
	return [
		{ ...at, facing: (from + turn) * deg },
		{
			x: at.x - s * foe.behind + c * foe.right,
			z: at.z - c * foe.behind - s * foe.right,
			facing: (from + foe.turn) * deg,
		},
	];
}

/** What's there besides: the street as it is, with nobody about but those two. */
export function theStage(): Pick<Scene, "crowd" | "spawns"> {
	const [hero, foe] = marks();
	return { crowd: 0, spawns: [hero, foe] };
}
