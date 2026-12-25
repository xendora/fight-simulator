import { clonePose, lerpPose, type P3, type Pose, pose } from "./pose";

/**
 * At ease: stood as someone stands who isn't fighting yet, or any more. Feet
 * under them, arms hanging, breathing. A movie asks for it (see `Show` in
 * content/scenes.ts), before the first blow and after the last; it's laid
 * over whatever the animator has them doing, and only while that's standing
 * or walking.
 */
const STOOD: Readonly<Pose> = pose({
	hip: [0, 0.94, 0],
	lean: 0.03,
	headPitch: 0.08,
	handL: [0.31, 0.84, 0.05],
	handR: [-0.31, 0.84, 0.05],
	openL: 1,
	openR: 1,
	elbowL: [0.5, 0, -1],
	elbowR: [-0.5, 0, -1],
	footL: [0.15, 0.09, 0.02],
	footR: [-0.15, 0.09, -0.03],
	kneeL: [0.15, 0, 1],
	kneeR: [-0.15, 0, 1],
});

/** How fast they settle into it, and come out of it (1/s). */
const IN = 4;
const OUT = 14;

const toward = (a: P3, b: P3, t: number): P3 => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t,
];

export class Ease {
	/** How far into it they're asked to be (0: not at all). */
	want = 0;
	private level = 0;
	private still = 0;
	private breath = 0;
	private readonly stood = clonePose(STOOD);
	private readonly out = clonePose(STOOD);

	/** At once, not easing into it (a cut, a new fight). */
	set(level: number): void {
		this.want = level;
		this.level = level;
		this.still = level;
	}

	/** Their pose this frame. `able`: they're only standing or walking. `speed`: over the ground (m/s). */
	apply(p: Readonly<Pose>, able: boolean, speed: number, dt: number): Readonly<Pose> {
		const goal = able ? this.want : 0;
		this.level += (goal - this.level) * (1 - Math.exp(-(goal > this.level ? IN : OUT) * dt));
		// (The feet are the animator's while they walk: only a body standing still has them put under it.)
		const still = speed < 0.3 ? 1 : 0;
		this.still += (still - this.still) * (1 - Math.exp(-8 * dt));
		this.breath += dt * 1.7;
		if (this.level < 0.002) return p;
		const s = this.stood;
		const b = Math.sin(this.breath);
		s.lean = STOOD.lean + 0.012 * b;
		// Walking, the arms go against the legs.
		const swing = (1 - this.still) * 0.32;
		const reach = (foot: P3) => Math.max(-0.2, Math.min(0.2, foot[2])) * swing * 3;
		s.handL = [STOOD.handL[0], STOOD.handL[1] + 0.006 * b, STOOD.handL[2] + reach(p.footR)];
		s.handR = [STOOD.handR[0], STOOD.handR[1] + 0.006 * b, STOOD.handR[2] + reach(p.footL)];
		const out = lerpPose(this.out, p, s, this.level);
		if (this.still < 0.999) {
			const legs = this.level * this.still;
			for (const k of ["hip", "footL", "footR", "kneeL", "kneeR"] as const) out[k] = toward(p[k], s[k], legs);
			out.spin = p.spin + (s.spin - p.spin) * legs;
			out.pelvisYaw = p.pelvisYaw + (s.pelvisYaw - p.pelvisYaw) * legs;
		}
		return out;
	}
}
