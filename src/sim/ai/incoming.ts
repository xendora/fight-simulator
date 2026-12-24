import { bodyScale } from "../../content/fighters";
import { DUCK } from "../../content/flow";
import { CATCH, type PropKind } from "../../content/props";
import * as maths from "../../maths";
import type { FighterState } from "../fighter";
import { WORLD_GRAVITY } from "../physics";
import type { Props } from "../props";

/** Something thrown at a fighter by the other one, on its way. */
export interface Incoming {
	prop: number;
	kind: PropKind;
	/** Which throw of it this is (the tick it left their hands): decided about once. */
	thrown: number;
	/** Ticks until it's on them. */
	lands: number;
	/** Can it be caught, or broken with a blow (or is it too heavy for either)? */
	light: boolean;
	/** Does it come in high enough to go over someone ducking? */
	high: boolean;
}

/** How far ahead it's looked for (seconds), and how far to one side of them it can be going and still be theirs to deal with (metres). */
const AHEAD = 0.6;
const WIDE = 1.6;

/** What the other one has thrown at this one, if it's coming their way and not here already. */
export function incoming(f: Readonly<FighterState>, props: Readonly<Props>): Incoming | null {
	const chest = { x: f.pos.x, y: f.pos.y + 1.2 * bodyScale(f.def), z: f.pos.z };
	for (let i = 0; i < props.count; i++) {
		if (props.thrownBy(i) !== 1 - f.index || props.goingPast(i)) continue;
		const p = props.position(i);
		const v = props.velocity(i);
		const x = f.pos.x - p.x;
		const z = f.pos.z - p.z;
		const pace = maths.hypot(v.x, v.z);
		if (pace < 1) continue;
		// (When it's alongside them, and how far off it is then.)
		const t = (x * v.x + z * v.z) / (pace * pace);
		if (t < 0 || t > AHEAD || maths.hypot(x - v.x * t, z - v.z * t) > WIDE) continue;
		const gap = Math.max(0, props.distanceTo(i, chest) - f.def.radius);
		const { y: hy, z: hz } = props.half(i);
		const up = p.y + v.y * t + 0.5 * WORLD_GRAVITY * t * t - f.pos.y;
		const light = props.mass(i) <= CATCH.mass;
		return {
			prop: i,
			kind: props.kind(i),
			thrown: props.thrownAt(i),
			lands: Math.round((gap / pace) * 60),
			light,
			high: light && up - maths.hypot(hy, hz) >= DUCK.tall * bodyScale(f.def),
		};
	}
	return null;
}
