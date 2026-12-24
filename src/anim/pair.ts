import { bodyScale } from "../content/fighters";
import type { FighterState } from "../sim/fighter";
import type { Animator } from "./animator";
import type { Drawn, Place } from "./contact";
import { heldUp } from "./grip";
import type { V } from "./ik";
import type { Pose } from "./pose";
import type { Joints } from "./skeleton";
import { newStand, type Stand, type Terrain } from "./terrain";

/** The character controller keeps bodies this far off the ground; they're drawn lower by the same. */
export const SKIN = 0.02;

/** How somebody's drawn on the ground (or the stairs) under them, as the simulation has them now. */
export function standOn(ground: Terrain | null | undefined, { pos, def }: Readonly<FighterState>): Readonly<Stand> {
	const stand = newStand();
	return ground ? ground.stand(pos.x, pos.y, pos.z, def.radius, stand) : stand;
}

type Two = readonly [Readonly<FighterState>, Readonly<FighterState>];
const FIRST = [0, 1] as const;
const SECOND = [1, 0] as const;

/**
 * Which of the two is posed first: whoever was hit last. What struck them is then put where it lands on
 * them as they're drawn this frame (see Contact), not where they were a frame ago.
 */
export function poseOrder([a, b]: Two): readonly [0 | 1, 0 | 1] {
	return (b.lastHit?.tick ?? -1) > (a.lastHit?.tick ?? -1) ? SECOND : FIRST;
}

/**
 * The two of them posed for a tick just as the game does it, each knowing how the other is drawn: for whatever
 * looks at them without drawing them (sparring, the tests). The poses are the animators' own (`out`).
 * @param shifts how far clearance last moved each of them, which is where they're drawn from
 * @param limp one of them who has gone limp (and so isn't posed), as last drawn
 * @param ground the ground they're drawn on, where it isn't flat
 */
export function posePair(
	fighters: Two,
	animators: readonly [Animator, Animator],
	dt: number,
	shifts?: readonly [Readonly<V>, Readonly<V>],
	limp?: { who: 0 | 1; joints: Readonly<Joints>; place: Readonly<Place> } | null,
	ground?: Terrain | null,
): readonly [Pose, Pose] {
	const drawn = (i: 0 | 1): Drawn => {
		const state = fighters[i];
		const body = { state, pose: animators[i].out, scale: bodyScale(state.def) };
		if (limp?.who === i) return { ...body, ...limp.place, limp: limp.joints };
		const { pos } = state;
		const { x, y, z } = shifts?.[i] ?? { x: 0, y: 0, z: 0 };
		const yaw = state.facing + animators[i].yawed;
		const { down, levels, level, low } = standOn(ground, state);
		const held = ground ? heldUp(state, 1, ground, down, low) : 0;
		return { ...body, x: pos.x + x, y: pos.y - SKIN + down + y, z: pos.z + z, yaw, levels, level, low, held };
	};
	for (const i of poseOrder(fighters)) {
		if (limp?.who !== i) animators[i].update(fighters[i], 1, dt, drawn(i), drawn(i === 0 ? 1 : 0));
	}
	return [animators[0].out, animators[1].out];
}
