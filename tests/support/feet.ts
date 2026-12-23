import { FOOT } from "../../src/anim/limbs";
import { SKIN } from "../../src/anim/pair";
import { type Joints, rotateBy } from "../../src/anim/skeleton";
import { bodyScale } from "../../src/content/fighters";
import type { Sim } from "../../src/sim/sim";
import type { Vec3 } from "../../src/sim/vec";
import type { DrawnPair } from "./drawn";

/** Lower than this off the ground, the ball of a foot is on it (m). */
export const ON_IT = 0.012;

/** The underside of the ball of each foot (left, right) as they're drawn, in the world. */
export function soles(pair: DrawnPair, sim: Sim, who: 0 | 1 = 0): [Vec3, Vec3] {
	const f = sim.fighters[who];
	const j = pair.joints[who];
	const shift = pair.shifts[who];
	const k = bodyScale(f.def);
	const yaw = f.facing + pair.animators[who].yawed;
	const c = Math.cos(yaw);
	const s = Math.sin(yaw);
	return (["L", "R"] as const).map((side) => {
		const ankle = j[`ankle${side}`];
		const ball = rotateBy(j[`qFoot${side}`], 0, -FOOT.down, FOOT.toe, { x: 0, y: 0, z: 0 });
		const x = ankle.x + ball.x;
		const z = ankle.z + ball.z;
		return {
			x: f.pos.x + shift.x + (x * c + z * s) * k,
			y: f.pos.y - SKIN + shift.y + (ankle.y + ball.y - FOOT.round) * k,
			z: f.pos.z + shift.z + (-x * s + z * c) * k,
		};
	}) as [Vec3, Vec3];
}

/** The nearest two bones of a body come to each other (m, in the size of the standard body). */
export function between(j: Readonly<Joints>, a: readonly [Bone, Bone], b: readonly [Bone, Bone]): number {
	let least = Number.POSITIVE_INFINITY;
	const at = ([from, to]: readonly [Bone, Bone], t: number): Vec3 => ({
		x: j[from].x + (j[to].x - j[from].x) * t,
		y: j[from].y + (j[to].y - j[from].y) * t,
		z: j[from].z + (j[to].z - j[from].z) * t,
	});
	for (let u = 0; u <= 1; u += 0.05)
		for (let v = 0; v <= 1; v += 0.05) {
			const p = at(a, u);
			const q = at(b, v);
			least = Math.min(least, Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
		}
	return least;
}
type Bone = "kneeL" | "kneeR" | "ankleL" | "ankleR";

/** Feet on the ground, watched: how far each has slid over it since it came down (m), most of all of them. */
export class Prints {
	private readonly down: [Vec3 | null, Vec3 | null] = [null, null];
	/** The furthest each spell on the ground slid. */
	readonly slides: number[] = [];
	private readonly most: [number, number] = [0, 0];
	/** Ticks with neither foot on the ground, and the highest either has been. */
	up = 0;
	high = 0;

	look(at: readonly [Vec3, Vec3]): void {
		let up = 0;
		for (const i of [0, 1] as const) {
			const p = at[i];
			this.high = Math.max(this.high, p.y);
			const from = this.down[i];
			if (p.y > ON_IT) {
				up++;
				if (from) this.slides.push(this.most[i]);
				this.down[i] = null;
				continue;
			}
			if (!from) {
				this.down[i] = { ...p };
				this.most[i] = 0;
			} else this.most[i] = Math.max(this.most[i], Math.hypot(p.x - from.x, p.z - from.z));
		}
		if (up === 2) this.up++;
	}

	/** Everything so far, with the feet that are still down. */
	all(): number[] {
		return [...this.slides, ...([0, 1] as const).filter((i) => this.down[i]).map((i) => this.most[i])];
	}
}
