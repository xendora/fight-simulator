import { JET } from "../content/props";
import * as maths from "../maths";
import type { FighterState } from "./fighter";
import type { Props } from "./props";
import { DT } from "./time";

/** Someone a jet of water can have its way with: up it (`up`), off to one side of it on the ground (`aside`), or neither. */
function takes(f: Readonly<FighterState>): "up" | "aside" | null {
	const a = f.action;
	switch (a.kind) {
		case "free":
			return f.wallRun ? null : "up";
		case "launched":
			// (Nothing stops a super hurl but the wall.)
			return a.rocket ? null : "up";
		case "recover":
			return "up";
		case "hitstun":
			return f.grounded ? "aside" : "up";
		case "knockdown":
			return "aside";
		// (Whoever is striking, guarding, dodging or holding someone has their weight behind it; and a throw has a path of its own.)
		default:
			return null;
	}
}

/**
 * The mains under hydrants that have been knocked off (see JET): each throws up a column of water for the rest of the
 * fight. What it does to whoever's in it is here; what it puts out is `burn`'s (rules/blasts.ts).
 */
export class Jets {
	/** The hydrants there are. */
	private readonly hydrants: readonly number[];
	/** Who was in the water a tick ago. */
	private readonly wet = [false, false];
	/** How it moves each of them aside this tick (metres). */
	readonly aside: readonly [{ x: number; z: number }, { x: number; z: number }] = [
		{ x: 0, z: 0 },
		{ x: 0, z: 0 },
	];

	constructor(private readonly props: Props | null) {
		this.hydrants = props
			? Array.from({ length: props.count }, (_, i) => i).filter((i) => props.kind(i) === "hydrant")
			: [];
	}

	/** Where each one that's open is, in the street (x, z). */
	*open(): Generator<{ readonly x: number; readonly z: number }> {
		for (const i of this.hydrants) if (!this.props?.present(i)) yield (this.props as Props).def(i).at;
	}

	/**
	 * A tick of the water's push on a fighter, before they're moved: up, to the speed that takes them as high as it goes
	 * and no faster, and off to one side (`aside`, on top of their own way of moving, which in the air would be to stop),
	 * so nobody is held up there, nor comes down in it again. True as they get into it.
	 */
	push(f: FighterState): boolean {
		const how = f.koed ? null : takes(f);
		const was = this.wet[f.index];
		const aside = this.aside[f.index];
		this.wet[f.index] = false;
		aside.x = 0;
		aside.z = 0;
		if (!how) return false;
		for (const at of this.open()) {
			const dx = f.pos.x - at.x;
			const dz = f.pos.z - at.z;
			const off = maths.hypot(dx, dz);
			const left = JET.lifts - f.pos.y;
			if (off > JET.clear || left <= -JET.over) continue;
			const lifts = how === "up" && off <= JET.radius;
			if (lifts) {
				this.wet[f.index] = true;
				const g = f.def.gravity;
				const most = Math.sqrt(2 * g * Math.max(0, left));
				if (f.vel.y < most) {
					// (What gravity will take off it this tick, too. And straight up, till it has them as fast as it goes.)
					f.vel.y = Math.min(most, f.vel.y + (JET.push + g) * DT);
					if (f.vel.y < most) return !was;
				}
			}
			// (On their feet beside it, they stay there.)
			if (!lifts && f.grounded && how === "up") return false;
			// Away from the middle of it; from right on top of it, the way they're going, or backwards.
			const pace = maths.hypot(f.vel.x, f.vel.z);
			if (pace < JET.off) {
				const v = JET.off * DT;
				if (off > 0.05) {
					aside.x = (dx / off) * v;
					aside.z = (dz / off) * v;
				} else if (pace > 0.5) {
					aside.x = (f.vel.x / pace) * v;
					aside.z = (f.vel.z / pace) * v;
				} else {
					aside.x = -maths.sin(f.facing) * v;
					aside.z = -maths.cos(f.facing) * v;
				}
			}
			return lifts && !was;
		}
		return false;
	}
}
