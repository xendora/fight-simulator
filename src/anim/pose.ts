import { TOES } from "./limbs";

/**
 * A pose, written the way a person would describe it: where the hands and
 * feet are, how the torso leans and twists. Arms and legs are then solved
 * with two-bone IK, so poses never need joint angles.
 *
 * Positions are metres in the fighter's own frame for a standard 1.8 m body
 * (x = toward their left, y = up from the feet, z = forward). Angles are in
 * degrees.
 */
export type P3 = [number, number, number];

export interface Pose {
	/** Centre of the pelvis. */
	hip: P3;
	/** Whole-body turn about the vertical (spins). Positive turns left. */
	spin: number;
	/** Whole-body tilt about the hips. Negative falls backward. */
	bodyPitch: number;
	/** Raise or lower the whole body (after bodyPitch), metres. */
	lift: number;
	/** Hips turn, positive to the left. */
	pelvisYaw: number;
	/** Spine bend forward. */
	lean: number;
	/** Spine bend toward the left. */
	side: number;
	/** Chest turn relative to the hips, positive to the left. */
	twist: number;
	/** Positive nods down. */
	headPitch: number;
	headYaw: number;
	/** How far each foot's toes are pointed past square to the shin, wherever there's room for it (see limbs.ts). Under 0, the heel leads. */
	toesL: number;
	toesR: number;
	/** 1: put down on the ground, so up on its toes just as far as there's room for, and pointing the way its knee goes. 0: as it comes. */
	downL: number;
	downR: number;
	handL: P3;
	handR: P3;
	/** How open each hand is: 0 a fist, 1 round something (or easy), 2 flat (see hands.ts). */
	openL: number;
	openR: number;
	/** The way each palm faces, where that matters (nothing: as the arm brings it). It's put on whatever a fist would have touched. */
	palmL: P3;
	palmR: P3;
	/** The way a post that a hand is round runs, which its fingers go square across (nothing: whichever way the arm has them). */
	postL: P3;
	postR: P3;
	footL: P3;
	footR: P3;
	/** Directions the elbows and knees bend toward. */
	elbowL: P3;
	elbowR: P3;
	kneeL: P3;
	kneeR: P3;
}

const VEC_KEYS = [
	"hip",
	"handL",
	"handR",
	"palmL",
	"palmR",
	"postL",
	"postR",
	"footL",
	"footR",
	"elbowL",
	"elbowR",
	"kneeL",
	"kneeR",
] as const;
const NUM_KEYS = [
	"spin",
	"bodyPitch",
	"lift",
	"pelvisYaw",
	"lean",
	"side",
	"twist",
	"headPitch",
	"headYaw",
	"toesL",
	"toesR",
	"downL",
	"downR",
	"openL",
	"openR",
] as const;
export const POSE_VEC_KEYS: readonly (typeof VEC_KEYS)[number][] = VEC_KEYS;
export const POSE_NUM_KEYS: readonly (typeof NUM_KEYS)[number][] = NUM_KEYS;

/** The defaults every pose starts from: standing straight, arms down. */
export const NEUTRAL_POSE: Readonly<Pose> = {
	hip: [0, 0.95, 0],
	spin: 0,
	bodyPitch: 0,
	lift: 0,
	pelvisYaw: 0,
	lean: 0,
	side: 0,
	twist: 0,
	headPitch: 0,
	headYaw: 0,
	toesL: TOES,
	toesR: TOES,
	downL: 0,
	downR: 0,
	handL: [0.25, 0.85, 0],
	handR: [-0.25, 0.85, 0],
	openL: 0,
	openR: 0,
	palmL: [0, 0, 0],
	palmR: [0, 0, 0],
	postL: [0, 0, 0],
	postR: [0, 0, 0],
	footL: [0.12, 0.08, 0],
	footR: [-0.12, 0.08, 0],
	elbowL: [0.4, -0.3, -1],
	elbowR: [-0.4, -0.3, -1],
	kneeL: [0.15, 0, 1],
	kneeR: [-0.15, 0, 1],
};

export function clonePose(p: Readonly<Pose>): Pose {
	const out = { ...p } as Pose;
	for (const k of VEC_KEYS) out[k] = [...p[k]] as P3;
	return out;
}

/** Fill in a partial pose from the neutral one (or another base). */
export function pose(partial: Partial<Pose>, base: Readonly<Pose> = NEUTRAL_POSE): Pose {
	const out = clonePose(base);
	Object.assign(out, partial);
	for (const k of VEC_KEYS) out[k] = [...(partial[k] ?? base[k])] as P3;
	return out;
}

/** Lean a pose further this way over the ground (degrees: forward, and to their left), whichever way its hips are turned. */
export function leanTo(p: Pose, fwd: number, left: number): void {
	const c = Math.cos((p.pelvisYaw * Math.PI) / 180);
	const s = Math.sin((p.pelvisYaw * Math.PI) / 180);
	p.lean += fwd * c + left * s;
	p.side += left * c - fwd * s;
}

/** Turn a pose's hips this far to its left (degrees), with the rest of it left as it was over the ground: how it leans, and where the chest faces. */
export function turnHips(p: Pose, by: number): void {
	const { lean, side } = p;
	const c = Math.cos((by * Math.PI) / 180);
	const s = Math.sin((by * Math.PI) / 180);
	p.lean = lean * c + side * s;
	p.side = side * c - lean * s;
	p.pelvisYaw += by;
	p.twist -= by;
}

/** out = a + (b − a)·t, written into out (which may be a or b). */
export function lerpPose(out: Pose, a: Readonly<Pose>, b: Readonly<Pose>, t: number): Pose {
	for (const k of NUM_KEYS) out[k] = a[k] + (b[k] - a[k]) * t;
	// Spins and tumbles take the short way round, so a 360° spin ending at 0
	// doesn't rewind. (Keep consecutive keys less than 180° apart.)
	out.spin = a.spin + shortest(a.spin, b.spin) * t;
	out.bodyPitch = a.bodyPitch + shortest(a.bodyPitch, b.bodyPitch) * t;
	for (const k of VEC_KEYS) {
		const o = out[k];
		const va = a[k];
		const vb = b[k];
		o[0] = va[0] + (vb[0] - va[0]) * t;
		o[1] = va[1] + (vb[1] - va[1]) * t;
		o[2] = va[2] + (vb[2] - va[2]) * t;
	}
	return out;
}

/** Signed difference b − a in degrees, the short way round. */
const shortest = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

export function copyPose(out: Pose, p: Readonly<Pose>): Pose {
	return lerpPose(out, p, p, 0);
}

/** Pose as TypeScript, for pasting back into poses.ts from the pose editor. */
export function poseToCode(p: Readonly<Pose>): string {
	const r = (n: number) => Math.round(n * 1000) / 1000;
	const parts: string[] = [];
	for (const k of NUM_KEYS) if (p[k] !== NEUTRAL_POSE[k]) parts.push(`${k}: ${r(p[k])}`);
	for (const k of VEC_KEYS) {
		const v = p[k];
		const n = NEUTRAL_POSE[k];
		if (v[0] !== n[0] || v[1] !== n[1] || v[2] !== n[2]) parts.push(`${k}: [${v.map(r).join(", ")}]`);
	}
	return `pose({ ${parts.join(", ")} })`;
}
