import type { Ways } from "../content/motion";
import { leanTo, type P3, type Pose, pose } from "./pose";
import { POSES, type PoseName } from "./poses";

/**
 * What each hero does their own way, written by hand: how they cover up, jump and come down, stand dazed, and get up off
 * their back. The rest of what they do is everybody's, carried as they carry themselves (see library.ts).
 *
 * Each is written from how they stand, so what it doesn't say (their feet, under a guard) is as it was: a named opponent
 * who stands some other way covers up from there.
 */

/** Poses gone through one after another, by the share of the time it takes. */
export type Stages = readonly (readonly [at: number, Readonly<Pose>])[];

export interface Own {
	poses: Partial<Record<PoseName, Pose>>;
	/** How they stand with next to nothing left in them (see `SPENT` in animator.ts): on their guard, as good as. */
	spent: Pose;
	/** Getting up off their back, from lying to standing: what comes between. */
	climb: Stages;
}

/** Everybody's way up: curl up, sit up on the hands, roll onto a hand and knee, kneel pushing on the knee. */
const PUSHED: Stages = [
	[0.13, POSES.getupCurl],
	[0.3, POSES.getupSit],
	[0.52, POSES.getupRoll],
	[0.76, POSES.getupKneel],
];

/** From the hips up to between the shoulders (m). */
const TRUNK = 0.42;

/**
 * Somebody who can hardly stand: lower than they stood by `down` (m), and bent this much further forward and to their left
 * (degrees). Their hands hang off them, so they're from between the shoulders, however bent whoever it is stands.
 */
function spent(
	stance: Readonly<Pose>,
	{ down, fwd, left, handL, handR }: { down: number; fwd: number; left: number; handL: P3; handR: P3 },
	rest: Partial<Pose>,
): Pose {
	const p = pose(rest, stance);
	p.hip[1] -= down;
	p.hip[2] -= 0.02;
	leanTo(p, fwd, left);
	const yaw = (p.pelvisYaw * Math.PI) / 180;
	const bent = ((p.lean * Math.cos(yaw) - p.side * Math.sin(yaw)) * Math.PI) / 180;
	const [y, z] = [p.hip[1] + TRUNK * Math.cos(bent), p.hip[2] + TRUNK * Math.sin(bent)];
	p.handL = [handL[0], y + handL[1], z + handL[2]];
	p.handR = [handR[0], y + handR[1], z + handR[2]];
	return p;
}

/** Kestrel: tucked up tight in the air and stretched out of it, down on his toes, and up off his back off one hand. */
const kestrel = (stance: Readonly<Pose>): Own => ({
	// One hand to his ribs, and the other hanging in front of him.
	spent: spent(
		stance,
		{ down: 0.05, fwd: 17, left: -7, handL: [0.24, -0.28, 0.18], handR: [-0.09, -0.2, 0.13] },
		{ elbowL: [0.8, -0.4, -0.6], elbowR: [-1, -0.35, -0.5], openL: 1, openR: 1 },
	),
	poses: {
		block: pose(
			{
				hip: [0, (stance.hip[1] as number) - 0.04, -0.02],
				lean: 12,
				twist: -10,
				headPitch: 17,
				headYaw: 18,
				handL: [0.1, 1.5, 0.27],
				handR: [-0.07, 1.47, 0.2],
				elbowL: [0.35, -1, 0.35],
				elbowR: [-0.35, -1, 0.35],
			},
			stance,
		),
		jumpRise: pose({
			hip: [0, 0.95, 0],
			lean: -5,
			twist: 12,
			headPitch: -14,
			headYaw: -8,
			handL: [0.18, 1.12, -0.16],
			handR: [-0.14, 1.91, 0.14],
			elbowL: [0.5, -0.4, -1],
			elbowR: [-0.7, -0.2, 0.3],
			footL: [0.12, 0.42, 0.14],
			footR: [-0.1, 0.08, -0.16],
			kneeL: [0.15, 0.2, 1],
			kneeR: [-0.1, 0, 1],
		}),
		jump: pose({
			hip: [0, 0.95, 0],
			lean: 14,
			twist: -12,
			headPitch: 4,
			handL: [0.36, 1.28, 0.24],
			handR: [-0.38, 1.3, 0.04],
			elbowL: [0.8, -0.8, -0.3],
			elbowR: [-0.8, -0.8, -0.3],
			footL: [0.12, 0.54, 0.2],
			footR: [-0.13, 0.6, -0.12],
			kneeL: [0.25, 0.2, 1],
			kneeR: [-0.35, 0, 1],
		}),
		jumpFall: pose({
			hip: [0, 0.95, 0],
			lean: 7,
			twist: -8,
			headPitch: 16,
			handL: [0.6, 1.52, 0.04],
			handR: [-0.6, 1.48, -0.02],
			openL: 2,
			openR: 2,
			elbowL: [0.4, -0.8, -0.5],
			elbowR: [-0.4, -0.8, -0.5],
			footL: [0.12, 0.08, 0.1],
			footR: [-0.13, 0.24, -0.08],
			kneeL: [0.2, 0, 1],
			kneeR: [-0.3, 0, 1],
		}),
		land: pose(
			{
				hip: [0, 0.66, -0.03],
				lean: 26,
				twist: -8,
				headPitch: -4,
				headYaw: 14,
				handL: [0.44, 0.92, 0.16],
				handR: [-0.42, 0.86, 0.02],
				openL: 2,
				openR: 2,
				elbowL: [0.7, -0.3, -0.7],
				elbowR: [-0.7, -0.3, -0.7],
				footL: [0.16, 0.12, 0.16],
				footR: [-0.17, 0.13, -0.18],
				kneeL: [0.45, 0, 1],
				kneeR: [-0.55, 0, 1],
			},
			stance,
		),
		dodge: pose(
			{
				hip: [0, 0.8, 0],
				lean: 16,
				handL: [0.24, 1.33, 0.41],
				handR: [-0.22, 1.3, 0.28],
				elbowL: [0.8, -0.8, -0.2],
				elbowR: [-0.8, -0.8, -0.2],
				footL: [0.17, 0.1, 0.12],
				footR: [-0.18, 0.11, -0.14],
			},
			stance,
		),
	},
	climb: [
		[0.12, POSES.getupCurl],
		[0.28, POSES.getupSit],
		// Off that hand and straight up over his feet.
		[
			0.55,
			pose({
				hip: [-0.08, 0.33, -0.06],
				lean: 26,
				twist: -30,
				side: -36,
				headPitch: -6,
				headYaw: 24,
				handL: [0.3, 0.86, 0.4],
				handR: [-0.48, 0.065, -0.12],
				openL: 1,
				openR: 2,
				palmR: [0, -1, 0],
				elbowL: [0.7, -0.6, 0],
				elbowR: [-0.5, 0.2, -1],
				footL: [0.17, 0.1, 0.24],
				footR: [-0.14, 0.12, 0.06],
				kneeL: [0.35, 0.3, 1],
				kneeR: [-0.45, 0.3, 1],
			}),
		],
		[
			0.8,
			pose({
				hip: [0, 0.76, -0.02],
				lean: 22,
				twist: -22,
				headPitch: -4,
				headYaw: 20,
				handL: [0.28, 1.18, 0.36],
				handR: [-0.3, 1.0, 0.02],
				elbowL: [0.7, -0.8, -0.3],
				elbowR: [-0.7, -0.6, -0.5],
				footL: [0.14, 0.1, 0.2],
				footR: [-0.13, 0.12, -0.12],
				kneeL: [0.3, 0, 1],
				kneeR: [-0.4, 0, 1],
			}),
		],
	],
});

/** Basalt: forearms up like a door; his legs hardly come up off the ground, and it shakes when they're back on it. */
const basalt = (stance: Readonly<Pose>): Own => ({
	// Bent like an ox, his arms hanging off his shoulders.
	spent: spent(
		stance,
		{ down: 0.02, fwd: 13, left: 3, handL: [0.36, -0.38, 0.15], handR: [-0.35, -0.41, 0.1] },
		{ headPitch: stance.headPitch - 6, elbowL: [0.9, 0.1, -0.5], elbowR: [-0.9, 0.1, -0.5], openL: 1, openR: 1 },
	),
	poses: {
		block: pose(
			{
				hip: [0, (stance.hip[1] as number) - 0.03, -0.03],
				lean: 24,
				twist: -4,
				headPitch: 2,
				headYaw: 4,
				handL: [0.14, 1.41, 0.36],
				handR: [-0.13, 1.38, 0.33],
				elbowL: [0.5, -1, 0.25],
				elbowR: [-0.5, -1, 0.25],
			},
			stance,
		),
		jumpRise: pose({
			hip: [0, 0.95, 0],
			lean: 6,
			headPitch: -8,
			handL: [0.33, 1.64, 0.26],
			handR: [-0.33, 1.6, 0.22],
			elbowL: [1, -0.5, 0],
			elbowR: [-1, -0.5, 0],
			footL: [0.2, 0.09, 0.02],
			footR: [-0.21, 0.13, -0.12],
			kneeL: [0.5, 0, 1],
			kneeR: [-0.5, 0, 1],
		}),
		jump: pose({
			hip: [0, 0.95, 0],
			lean: 18,
			headPitch: 0,
			handL: [0.46, 1.24, 0.24],
			handR: [-0.46, 1.2, 0.18],
			elbowL: [1, -0.4, -0.4],
			elbowR: [-1, -0.4, -0.4],
			footL: [0.26, 0.3, 0.1],
			footR: [-0.26, 0.36, -0.08],
			kneeL: [0.8, 0, 1],
			kneeR: [-0.8, 0, 1],
		}),
		jumpFall: pose({
			hip: [0, 0.95, 0],
			lean: 18,
			headPitch: 6,
			handL: [0.5, 1.64, 0.04],
			handR: [-0.5, 1.6, 0.02],
			openL: 1,
			openR: 1,
			elbowL: [1, -0.4, -0.3],
			elbowR: [-1, -0.4, -0.3],
			footL: [0.28, 0.08, 0.1],
			footR: [-0.28, 0.1, -0.1],
			kneeL: [0.7, 0, 1],
			kneeR: [-0.7, 0, 1],
		}),
		land: pose(
			{
				hip: [0, 0.6, -0.08],
				lean: 40,
				twist: 0,
				headPitch: -16,
				handL: [0.4, 0.66, 0.38],
				handR: [-0.4, 0.63, 0.36],
				elbowL: [1, 0, -0.4],
				elbowR: [-1, 0, -0.4],
				footL: [0.33, 0.08, 0.14],
				footR: [-0.34, 0.08, -0.16],
				kneeL: [0.9, 0, 1],
				kneeR: [-0.9, 0, 1],
			},
			stance,
		),
		dodge: pose(
			{
				hip: [0, 0.66, 0],
				lean: 28,
				handL: [0.34, 0.96, 0.5],
				handR: [-0.31, 0.9, 0.38],
				footL: [0.31, 0.08, 0.13],
				footR: [-0.32, 0.08, -0.15],
			},
			stance,
		),
		// (Hands on his knees, getting his breath.)
		stunned: pose(
			{
				hip: [0, 0.76, -0.12],
				lean: 40,
				twist: 0,
				headPitch: 20,
				handL: [0.3, 0.74, 0.3],
				handR: [-0.3, 0.72, 0.26],
				openL: 2,
				openR: 2,
				palmL: [0, -1, -0.4],
				palmR: [0, -1, -0.4],
				elbowL: [1, 0.1, -0.5],
				elbowR: [-1, 0.1, -0.5],
				footL: [0.29, 0.08, 0.16],
				footR: [-0.3, 0.08, -0.12],
			},
			stance,
		),
	},
	climb: PUSHED,
});

/** Vesper: a parry held out in front of her, long legs trailing under her in the air, and up off the floor with no hands. */
const vesper = (stance: Readonly<Pose>): Own => ({
	// Still side on, but folded over the arm she's holding to herself.
	spent: spent(
		stance,
		{ down: 0.04, fwd: 15, left: 6, handL: [0.17, -0.44, 0.28], handR: [0.02, -0.22, 0.16] },
		{ headPitch: stance.headPitch + 4, elbowL: [0.7, -0.3, -0.7], elbowR: [-1, -0.5, 0.1], openL: 1, openR: 1 },
	),
	poses: {
		block: pose(
			{
				hip: [0, (stance.hip[1] as number) - 0.02, -0.03],
				lean: -5,
				twist: -14,
				headPitch: 8,
				headYaw: 56,
				handL: [0.04, 1.47, 0.36],
				handR: [-0.08, 1.3, 0.2],
				elbowL: [0.45, -1, 0.1],
				elbowR: [-0.8, -0.8, -0.1],
			},
			stance,
		),
		jumpRise: pose({
			hip: [0, 0.95, 0],
			lean: -2,
			twist: -10,
			headPitch: -10,
			headYaw: 10,
			handL: [0.33, 0.95, -0.12],
			handR: [-0.32, 0.9, -0.18],
			elbowL: [0.6, 0, -1],
			elbowR: [-0.6, 0, -1],
			footL: [0.07, 0.44, 0.16],
			footR: [-0.07, 0.08, -0.12],
			kneeL: [0.05, 0.3, 1],
			kneeR: [-0.05, 0, 1],
		}),
		jump: pose({
			hip: [0, 0.95, 0],
			lean: 4,
			twist: -10,
			headPitch: 6,
			headYaw: 10,
			handL: [0.42, 1.06, 0],
			handR: [-0.42, 1.04, -0.08],
			elbowL: [0.6, 0, -1],
			elbowR: [-0.6, 0, -1],
			footL: [0.07, 0.36, 0.04],
			footR: [-0.07, 0.22, -0.24],
			kneeL: [0.05, 0, 1],
			kneeR: [-0.05, 0, 1],
		}),
		jumpFall: pose({
			hip: [0, 0.95, 0],
			lean: 2,
			twist: -10,
			headPitch: 18,
			headYaw: 10,
			handL: [0.55, 1.18, 0.04],
			handR: [-0.55, 1.22, -0.06],
			openL: 2,
			openR: 2,
			elbowL: [0.3, -0.5, -1],
			elbowR: [-0.3, -0.5, -1],
			footL: [0.07, 0.32, 0.12],
			footR: [-0.07, 0.08, 0],
			kneeL: [0.05, 0.2, 1],
			kneeR: [-0.05, 0, 1],
		}),
		land: pose({
			hip: [0, 0.74, -0.02],
			pelvisYaw: -22,
			lean: 12,
			twist: -12,
			headPitch: 4,
			headYaw: 30,
			handL: [0.32, 0.92, 0.26],
			handR: [-0.38, 1.08, -0.2],
			openL: 2,
			openR: 2,
			elbowL: [0.6, -0.4, -0.7],
			elbowR: [-0.6, -0.4, -0.7],
			footL: [0.07, 0.08, 0.3],
			footR: [-0.1, 0.14, -0.32],
			kneeL: [0.1, 0, 1],
			kneeR: [-0.45, 0, 1],
		}),
		dodge: pose(
			{
				hip: [0, 0.84, 0],
				lean: 2,
				handL: [0.16, 1.05, 0.33],
				handR: [-0.08, 1.33, 0.16],
				footL: [0.09, 0.08, 0.17],
				footR: [-0.11, 0.08, -0.18],
			},
			stance,
		),
		// (A hand up to her brow.)
		stunned: pose(
			{
				hip: [0, 0.88, -0.04],
				lean: 4,
				twist: 6,
				headPitch: 22,
				headYaw: 22,
				handL: [0.24, 0.9, 0.14],
				handR: [-0.03, 1.55, 0.2],
				openL: 1,
				openR: 2,
				palmR: [0, 0, -1],
				elbowL: [0.6, -0.3, -1],
				elbowR: [-1, -0.7, 0.2],
			},
			stance,
		),
	},
	climb: [
		[0.13, POSES.getupCurl],
		// Sat up with her ankles crossed, hands held out in front; and straight up over them.
		[
			0.36,
			pose({
				hip: [0, 0.18, -0.08],
				lean: 16,
				headPitch: -4,
				handL: [0.24, 0.62, 0.34],
				handR: [-0.22, 0.6, 0.32],
				openL: 2,
				openR: 2,
				elbowL: [0.8, -0.4, -0.3],
				elbowR: [-0.8, -0.4, -0.3],
				footL: [-0.07, 0.08, 0.3],
				footR: [0.09, 0.08, 0.2],
				kneeL: [1, 0.7, 0.4],
				kneeR: [-1, 0.7, 0.4],
			}),
		],
		[
			0.62,
			pose({
				hip: [0, 0.48, 0.02],
				lean: 34,
				headPitch: -16,
				handL: [0.26, 0.74, 0.42],
				handR: [-0.2, 0.68, 0.45],
				openL: 2,
				openR: 2,
				elbowL: [0.8, -0.4, -0.3],
				elbowR: [-0.8, -0.4, -0.3],
				footL: [-0.05, 0.09, 0.22],
				footR: [0.07, 0.1, -0.02],
				kneeL: [0.7, 0, 1],
				kneeR: [-0.7, 0, 1],
			}),
		],
		[
			0.82,
			pose({
				hip: [0, 0.78, 0],
				pelvisYaw: -20,
				lean: 12,
				twist: -12,
				headPitch: 0,
				headYaw: 28,
				handL: [0.2, 0.92, 0.32],
				handR: [-0.18, 1.04, 0.18],
				elbowL: [0.8, -0.5, -0.4],
				elbowR: [-0.9, -0.6, -0.2],
				footL: [0.02, 0.08, 0.24],
				footR: [-0.03, 0.09, -0.12],
				kneeL: [0.2, 0, 1],
				kneeR: [-0.7, 0, 0.8],
			}),
		],
	],
});

export const OWN: Readonly<Record<Ways, (stance: Readonly<Pose>) => Own>> = { kestrel, basalt, vesper };
