import { Animator } from "../../src/anim/animator";
import { Clearance } from "../../src/anim/clearance";
import type { Step } from "../../src/anim/gait";
import { posePair, SKIN } from "../../src/anim/pair";
import { type Joints, newJoints } from "../../src/anim/skeleton";
import type { ArenaDef } from "../../src/content/arena";
import { bodyScale } from "../../src/content/fighters";
import type { Sim } from "../../src/sim/sim";
import { DT } from "../../src/sim/time";
import type { Vec3 } from "../../src/sim/vec";

/** Every joint of a body, in the world. */
export type Body = Record<
	Exclude<keyof Joints, "qBody" | "qPelvis" | "qSpine" | "qChest" | "qHead" | "settled" | "step">,
	Vec3
>;

/**
 * The two of them as the game draws them, with nothing drawn: posed together, each knowing how the other is, and
 * kept clear of everything solid (see `FighterView`). Call `pose` after every tick.
 */
export class DrawnPair {
	readonly animators: readonly [Animator, Animator];
	readonly shifts = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: 0 },
	] as const;
	readonly bodies: readonly [Body, Body] = [{} as Body, {} as Body];
	/** Their joints, each in their own frame. */
	readonly joints = [newJoints(), newJoints()] as const;
	/** The most any part of each was inside anything, as last posed (m), and which. */
	readonly deep: [number, number] = [0, 0];
	readonly part: [string, string] = ["", ""];
	private readonly clearance: Clearance;

	constructor(
		private readonly sim: Sim,
		arena: ArenaDef,
	) {
		this.clearance = new Clearance(arena, sim.destruction ?? undefined, sim.props ?? undefined);
		const [a, b] = sim.fighters;
		this.animators = [new Animator(a.def.look), new Animator(b.def.look)];
	}

	/** The feet that came down as they were last posed. */
	steps(): Step[] {
		const out: Step[] = [];
		for (const f of this.sim.fighters) this.animators[f.index].gait.steps(f.index, f.pos.y, out);
		return out;
	}

	pose(dt = DT): void {
		const poses = posePair(this.sim.fighters, this.animators, dt, this.shifts);
		for (const f of this.sim.fighters) {
			const yaw = f.facing + this.animators[f.index].yawed;
			const at = { x: f.pos.x, y: f.pos.y - SKIN, z: f.pos.z, yaw, scale: bodyScale(f.def) };
			const j = this.joints[f.index];
			const shift = this.shifts[f.index];
			this.deep[f.index] = this.clearance.fit(poses[f.index], f.def.look.bulk, at, j, shift);
			this.part[f.index] = this.clearance.deepestPart;
			const c = Math.cos(at.yaw);
			const s = Math.sin(at.yaw);
			for (const [name, p] of Object.entries(j)) {
				if (typeof p !== "object" || !("x" in p) || "w" in p) continue;
				this.bodies[f.index][name as keyof Body] = {
					x: at.x + shift.x + (p.x * c + p.z * s) * at.scale,
					y: at.y + shift.y + p.y * at.scale,
					z: at.z + shift.z + (-p.x * s + p.z * c) * at.scale,
				};
			}
		}
	}
}
