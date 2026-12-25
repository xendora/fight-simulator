import { bodyScale } from "../content/fighters";
import { SHIELD } from "../content/props";
import { between, carriedAs, type Quat, turned } from "../content/swings";
import * as maths from "../maths";
import type { FighterState } from "./fighter";
import type { Vec3 } from "./vec";

/**
 * A manhole cover on somebody's arm (see SHIELD): where it is as it's pulled out of the road, carried, held up and let
 * fly. The simulation puts it there, and the animation has their hands on it wherever it has got to (`FighterState.heldAt`).
 */

/** A way of having it: against whoever has it, as SHIELD tells it. */
export interface OnArm {
	round: number;
	out: number;
	up: number;
	tip: number;
	turn: number;
}

const clamp = (t: number) => Math.min(1, Math.max(0, t));
const smooth = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Part of the way from having it one way to another: round them, never straight across, which would be through them. */
const part = (a: Readonly<OnArm>, b: Readonly<OnArm>, t: number): OnArm => ({
	round: mix(a.round, b.round, t),
	out: mix(a.out, b.out, t),
	up: mix(a.up, b.up, t),
	tip: mix(a.tip, b.tip, t),
	turn: mix(a.turn, b.turn, t),
});

/** How they have it just now: by their side, held up in front, or on its way out of their hands. */
export function armPlace(f: Readonly<FighterState>): OnArm {
	const { kind, frame, release } = f.action;
	const held = part(SHIELD.low, SHIELD.high, smooth(f.shield));
	// (What it stopped is felt: through the freeze it's as far back as it goes, and then it's out in front of them again.)
	if (kind === "blockstun")
		return part(held, SHIELD.struck, clamp(1 - frame / SHIELD.gives) * clamp(1 - frame / SHIELD.gives) * f.shield);
	if (kind !== "throwProp" || !release) return held;
	const gone = clamp(frame / release);
	const { wind, wound, flung } = SHIELD;
	if (gone < wind) return part(held, wound, smooth(gone / wind));
	const out = (gone - wind) / (1 - wind);
	return part(wound, flung, out * out * (2 - out));
}

/** The middle of it had that way, and how it lies, in the world. (`f.holdingTurn`: how far round it is about its own middle.) */
export function onArm(f: Readonly<FighterState>, held: Readonly<OnArm> = armPlace(f)): { at: Vec3; q: Quat } {
	const size = bodyScale(f.def);
	const way = f.facing + held.round;
	const tipped = turned(carriedAs("cover", f.facing + held.turn), {
		x: maths.sin(held.tip / 2),
		y: 0,
		z: 0,
		w: maths.cos(held.tip / 2),
	});
	return {
		at: {
			x: f.pos.x + maths.sin(way) * held.out * size,
			y: f.pos.y + held.up * size,
			z: f.pos.z + maths.cos(way) * held.out * size,
		},
		q: turned(tipped, carriedAs("cover", f.holdingTurn)),
	};
}

/** Being round, it can be held any way round: the way that's the least of a turn from how it lay (radians, for `holdingTurn`). */
export function armTurn(f: Readonly<FighterState>, lay: Readonly<Quat>): number {
	const { q } = onArm({ ...f, holdingTurn: 0 }, SHIELD.low);
	const about = turned(q, { x: 0, y: 1, z: 0, w: 0 });
	const same = q.x * lay.x + q.y * lay.y + q.z * lay.z + q.w * lay.w;
	const other = about.x * lay.x + about.y * lay.y + about.z * lay.z + about.w * lay.w;
	return 2 * maths.atan2(other, same);
}

/** On its way up onto their arm, `gone` (0 to 1) of the way: where it was (`from`, and `lay`), till they've bent down to it. */
export function takenUp(
	f: Readonly<FighterState>,
	from: Readonly<Vec3>,
	lay: Readonly<Quat>,
	gone: number,
	bend: number = SHIELD.bend,
): { at: Vec3; q: Quat } {
	const t = clamp((gone - bend) / (1 - bend));
	const k = smooth(t);
	const { at, q } = onArm(f, SHIELD.low);
	return {
		at: { x: mix(from.x, at.x, k), y: mix(from.y, at.y, k), z: mix(from.z, at.z, k) },
		q: between(lay, q, k),
	};
}
