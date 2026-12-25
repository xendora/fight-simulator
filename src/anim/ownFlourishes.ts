import type { Ways } from "../content/motion";
import type { Entrance, Flourish } from "./flourish";
import { type Pose, pose } from "./pose";

/**
 * Each hero's entrance, and what they do when they've won (see flourish.ts): written by hand, from how they stand and
 * back to it. An entrance is over as the fight starts (`MATCH.announce` and `ready`), or as good as. What they do on winning a round has a second or two before the next: whatever it is, they're at it well
 * inside the first.
 */
export interface Flourishes {
	enter: Entrance;
	wins: readonly [Flourish, Flourish];
	/** Which of those has them as they stand to be chosen (see src/choosing.ts): the one that ends up looking at whoever's looking. */
	stands: 0 | 1;
}

/** Kestrel comes down out of the sky onto one hand, and he's up again before the dust is. */
const kestrel = (stance: Readonly<Pose>): Flourishes => {
	const crouched = pose({
		hip: [0, 0.38, -0.1],
		lean: 56,
		side: 14,
		twist: 10,
		headPitch: -40,
		headYaw: -8,
		handL: [0.17, 0.065, 0.36],
		handR: [-0.43, 0.82, -0.09],
		openL: 2,
		openR: 2,
		palmL: [0, -1, 0],
		elbowL: [0.8, 0.2, -0.4],
		elbowR: [-0.7, 0.5, -0.6],
		footL: [0.17, 0.1, 0.16],
		footR: [-0.18, 0.12, -0.2],
		kneeL: [0.6, 0.3, 1],
		kneeR: [-0.5, 0.1, 1],
	});
	const hipsHeld = pose({
		hip: [0, 0.945, 0],
		lean: -5,
		headPitch: -6,
		handL: [0.26, 0.99, 0.05],
		handR: [-0.26, 0.99, 0.05],
		elbowL: [1, 0, -0.35],
		elbowR: [-1, 0, -0.35],
		footL: [0.17, 0.08, 0.05],
		footR: [-0.17, 0.08, -0.05],
		kneeL: [0.25, 0, 1],
		kneeR: [-0.25, 0, 1],
	});
	/** An arm flung out behind him, and the cape with it. */
	const flicked = pose({
		hip: [0, 0.94, 0],
		lean: -7,
		twist: -22,
		headPitch: -4,
		headYaw: 20,
		handL: [0.27, 0.94, 0.16],
		handR: [-0.63, 1.14, -0.16],
		openR: 2,
		elbowL: [0.8, -0.2, -0.6],
		elbowR: [-0.5, -0.8, -0.2],
		footL: [0.14, 0.08, 0.1],
		footR: [-0.15, 0.09, -0.12],
		kneeL: [0.2, 0, 1],
		kneeR: [-0.35, 0, 1],
	});
	const reaching = pose(
		{
			hip: [0, 0.86, 0],
			lean: 10,
			twist: 10,
			headPitch: 0,
			headYaw: -6,
			handR: [-0.3, 0.8, 0.1],
			elbowR: [-0.8, 0, -0.6],
			openR: 1,
		},
		flicked,
	);
	return {
		enter: {
			keys: [
				{
					at: 0,
					pose: pose({
						hip: [0, 0.95, 0],
						lift: 3.2,
						lean: 10,
						headPitch: 20,
						handL: [0.58, 1.56, 0.02],
						handR: [-0.58, 1.52, -0.04],
						openL: 2,
						openR: 2,
						elbowL: [0.4, -0.8, -0.5],
						elbowR: [-0.4, -0.8, -0.5],
						footL: [0.13, 0.3, 0.12],
						footR: [-0.13, 0.12, -0.1],
						kneeL: [0.25, 0, 1],
						kneeR: [-0.3, 0, 1],
					}),
				},
				{
					at: 0.45,
					falls: true,
					mark: "land",
					pose: pose({
						hip: [0, 0.66, -0.06],
						lean: 32,
						headPitch: -14,
						handL: [0.44, 0.86, 0.3],
						handR: [-0.5, 1.12, -0.06],
						openL: 2,
						openR: 2,
						palmL: [0, -1, 0],
						elbowL: [0.7, -0.2, -0.5],
						elbowR: [-0.7, -0.4, -0.4],
						footL: [0.17, 0.1, 0.16],
						footR: [-0.18, 0.12, -0.2],
						kneeL: [0.5, 0, 1],
						kneeR: [-0.5, 0, 1],
					}),
				},
				{ at: 0.56, pose: crouched },
				{ at: 0.95, pose: pose({ hip: [0, 0.385, -0.09], lean: 54 }, crouched) },
				{ at: 1.25, pose: reaching },
				{ at: 1.45, pose: flicked, mark: "cloth" },
				{ at: 2, pose: stance },
			],
			from: [0, -0.85],
			again: 0.7,
		},
		stands: 0,
		wins: [
			// A fist to the sky.
			{
				holds: true,
				keys: [
					{ at: 0, pose: stance },
					{
						at: 0.28,
						heed: 0.6,
						pose: pose({
							hip: [0, 0.78, -0.02],
							lean: 16,
							twist: 14,
							headPitch: 14,
							handL: [0.26, 1.06, 0.26],
							handR: [-0.3, 0.88, 0.02],
							elbowL: [0.8, -0.5, -0.4],
							elbowR: [-0.7, 0, -0.8],
							footL: [0.16, 0.08, 0.1],
							footR: [-0.16, 0.08, -0.12],
							kneeL: [0.35, 0, 1],
							kneeR: [-0.4, 0, 1],
						}),
					},
					{
						at: 0.52,
						heed: 0,
						mark: "cloth",
						pose: pose({
							hip: [0, 0.95, 0],
							lean: -8,
							side: 3,
							twist: -16,
							headPitch: -30,
							headYaw: -4,
							handL: [0.27, 0.98, 0.05],
							handR: [-0.19, 1.91, 0.02],
							elbowL: [1, 0, -0.35],
							elbowR: [-0.8, -0.2, 0.3],
							footL: [0.16, 0.08, 0.08],
							footR: [-0.16, 0.08, -0.1],
							kneeL: [0.25, 0, 1],
							kneeR: [-0.3, 0, 1],
						}),
					},
					{
						at: 1.6,
						heed: 0,
						pose: pose({
							hip: [0, 0.94, 0],
							lean: -6,
							side: 2,
							twist: -12,
							headPitch: -20,
							headYaw: 4,
							handL: [0.27, 0.98, 0.05],
							handR: [-0.2, 1.89, 0.04],
							elbowL: [1, 0, -0.35],
							elbowR: [-0.8, -0.2, 0.3],
							footL: [0.16, 0.08, 0.08],
							footR: [-0.16, 0.08, -0.1],
							kneeL: [0.25, 0, 1],
							kneeR: [-0.3, 0, 1],
						}),
					},
					{ at: 2.4, heed: 0.5, pose: hipsHeld },
				],
			},
			// The cape flung back, and his hands on his hips.
			{
				holds: true,
				keys: [
					{ at: 0, pose: stance },
					{ at: 0.35, pose: pose({ hip: [0, 0.9, 0], lean: 6 }, reaching), turn: 8 },
					{ at: 0.58, pose: flicked, turn: 28, heed: 0.6, mark: "cloth" },
					{ at: 1.05, pose: hipsHeld, turn: 40, heed: 0.7 },
					{ at: 1.7, pose: pose({ lean: -8, headPitch: -12 }, hipsHeld), turn: 40, heed: 0.2 },
				],
			},
		],
	};
};

/** Basalt lifts his head, and knocks his fists together. */
const basalt = (stance: Readonly<Pose>): Flourishes => {
	const planted = {
		footL: [0.25, 0.08, 0.06],
		footR: [-0.25, 0.08, -0.06],
		kneeL: [0.5, 0, 1],
		kneeR: [-0.5, 0, 1],
	} satisfies Partial<Pose>;
	const hanging = pose({
		...planted,
		hip: [0, 0.91, 0],
		lean: 8,
		handL: [0.43, 0.84, 0.12],
		handR: [-0.43, 0.84, 0.12],
		openL: 1,
		openR: 1,
		elbowL: [1, -0.1, -0.7],
		elbowR: [-1, -0.1, -0.7],
	});
	const met = pose({
		...planted,
		hip: [0, 0.83, -0.02],
		lean: 15,
		headPitch: 4,
		handL: [0.08, 1.17, 0.4],
		handR: [-0.08, 1.17, 0.4],
		elbowL: [1, -0.1, 0.1],
		elbowR: [-1, -0.1, 0.1],
	});
	const folded = pose({
		...planted,
		hip: [0, 0.92, 0],
		lean: -6,
		headPitch: 12,
		// (One hand on the other arm, over it, and the other tucked in under that.)
		handL: [-0.2, 1.21, 0.21],
		handR: [0.15, 1.1, 0.24],
		openL: 1,
		palmL: [-0.2, 0, -1],
		elbowL: [0.9, -0.6, 0.5],
		elbowR: [-0.9, -0.6, 0.5],
	});
	return {
		enter: {
			keys: [
				{ at: 0, heed: 0, pose: pose({ headPitch: 30 }, hanging) },
				{
					at: 0.45,
					pose: pose({ lean: 0, hip: [0, 0.92, 0], handL: [0.47, 0.86, 0.04], handR: [-0.47, 0.86, 0.04] }, hanging),
				},
				{
					at: 0.8,
					pose: pose({
						...planted,
						hip: [0, 0.89, 0],
						lean: -8,
						headPitch: -2,
						handL: [0.62, 1.2, 0.2],
						handR: [-0.62, 1.2, 0.2],
						elbowL: [1, -0.4, -0.7],
						elbowR: [-1, -0.4, -0.7],
					}),
				},
				{ at: 0.93, pose: met, mark: "fists" },
				{ at: 1.35, pose: pose({ hip: [0, 0.81, -0.03], lean: 18 }, met) },
				{ at: 1.95, pose: stance },
			],
			from: [0.3, -0.7],
			again: 0.45,
		},
		stands: 1,
		wins: [
			// Curled up over it, and then the whole street hears him.
			{
				holds: true,
				keys: [
					{ at: 0, pose: stance },
					{
						at: 0.4,
						heed: 0.3,
						pose: pose({
							...planted,
							hip: [0, 0.76, -0.06],
							lean: 36,
							headPitch: 14,
							handL: [0.17, 0.98, 0.36],
							handR: [-0.17, 0.96, 0.36],
							elbowL: [1, -0.2, -0.2],
							elbowR: [-1, -0.2, -0.2],
						}),
					},
					{
						at: 0.68,
						heed: 0,
						mark: "roar",
						pose: pose({
							...planted,
							hip: [0, 0.87, 0.02],
							lean: -16,
							headPitch: -34,
							handL: [0.61, 1.12, 0.08],
							handR: [-0.61, 1.12, 0.08],
							openL: 1,
							openR: 1,
							elbowL: [0.7, -0.6, -0.9],
							elbowR: [-0.7, -0.6, -0.9],
						}),
					},
					{
						at: 1.4,
						heed: 0,
						pose: pose({
							...planted,
							hip: [0, 0.86, 0.02],
							lean: -13,
							headPitch: -28,
							handL: [0.6, 1.07, 0.12],
							handR: [-0.6, 1.07, 0.12],
							openL: 1,
							openR: 1,
							elbowL: [0.7, -0.6, -0.9],
							elbowR: [-0.7, -0.6, -0.9],
						}),
					},
					{ at: 2, heed: 0.7, pose: pose({ headPitch: 10 }, hanging) },
				],
			},
			// Arms folded over whoever that was; and he nods.
			{
				holds: true,
				keys: [
					{ at: 0, pose: stance },
					{
						at: 0.4,
						pose: pose({
							...planted,
							hip: [0, 0.9, 0],
							lean: -2,
							headPitch: 4,
							handL: [0.4, 1.06, 0.28],
							handR: [-0.4, 1.02, 0.28],
							elbowL: [1, -0.4, -0.4],
							elbowR: [-1, -0.4, -0.4],
						}),
					},
					{ at: 0.8, pose: folded, heed: 0.6 },
					{ at: 1.25, pose: pose({ headPitch: 26 }, folded), heed: 0.2 },
					{ at: 1.6, pose: pose({ headPitch: 4 }, folded), heed: 0.6 },
				],
			},
		],
	};
};

/** Vesper lifts her head under the hood, and puts the scarf back over her shoulder. */
const vesper = (stance: Readonly<Pose>): Flourishes => {
	const waiting = pose({
		hip: [0, 0.945, 0],
		pelvisYaw: -42,
		lean: 1,
		twist: -14,
		headYaw: 56,
		handL: [0.15, 0.84, 0.12],
		handR: [-0.14, 0.84, -0.16],
		openL: 1,
		openR: 1,
		elbowL: [0.7, 0, -0.7],
		elbowR: [-0.7, 0, -0.7],
		footL: [0.05, 0.08, 0.17],
		footR: [-0.08, 0.08, -0.17],
		kneeL: [0, 0, 1],
		kneeR: [-0.9, 0, 0.45],
	});
	const upright = pose({
		hip: [0, 0.95, 0],
		lean: -2,
		headPitch: -2,
		handL: [0.25, 0.85, 0.05],
		handR: [-0.25, 0.85, 0.05],
		openL: 1,
		openR: 1,
		elbowL: [0.5, 0, -1],
		elbowR: [-0.5, 0, -1],
		footL: [0.1, 0.08, 0.05],
		footR: [-0.1, 0.08, -0.05],
		kneeL: [0.12, 0, 1],
		kneeR: [-0.12, 0, 1],
	});
	return {
		enter: {
			keys: [
				{ at: 0, heed: 0, pose: pose({ headPitch: 32, headYaw: 36 }, waiting) },
				{ at: 0.6, pose: pose({ headPitch: -2 }, waiting) },
				{
					at: 1,
					pose: pose({ handR: [-0.1, 1.38, 0.19], elbowR: [-1, -0.4, 0.2], headPitch: 0 }, waiting),
				},
				{
					at: 1.3,
					mark: "cloth",
					pose: pose(
						{ lean: -4, twist: -24, headYaw: 64, handR: [-0.34, 1.24, -0.56], elbowR: [-0.8, -0.6, 0.2], openR: 2 },
						waiting,
					),
				},
				{ at: 2, pose: stance },
			],
			from: [0.45, -0.4],
			again: 0.6,
		},
		stands: 1,
		wins: [
			// She turns her back on it, and looks once over her shoulder.
			{
				holds: true,
				keys: [
					{ at: 0, pose: stance },
					{ at: 0.4, pose: pose({ pelvisYaw: -18, twist: -8, headYaw: 24 }, upright), turn: 10 },
					{ at: 1, pose: pose({ headPitch: 6 }, upright), turn: 120, heed: 0 },
					{
						at: 1.25,
						pose: pose({ headPitch: 4, handR: [0.04, 1.4, 0.18], elbowR: [-1, -0.4, 0.3] }, upright),
						turn: 145,
						heed: 0,
					},
					{
						at: 1.5,
						mark: "cloth",
						pose: pose(
							{ twist: -14, headYaw: -40, handR: [-0.5, 1.22, -0.26], elbowR: [-0.7, -0.6, 0.1], openR: 2 },
							upright,
						),
						turn: 150,
						heed: 0,
					},
					{ at: 2, pose: pose({ twist: -16, headYaw: -58, headPitch: 4 }, upright), turn: 150, heed: 0 },
				],
			},
			// A duellist's bow.
			{
				holds: true,
				keys: [
					{ at: 0, pose: stance },
					{
						at: 0.4,
						pose: pose(
							{
								pelvisYaw: -10,
								twist: -4,
								headYaw: 12,
								handR: [-0.56, 1.24, 0.2],
								elbowR: [-0.5, -0.8, 0.1],
								openR: 2,
								handL: [0.36, 0.92, -0.1],
							},
							upright,
						),
					},
					{
						at: 0.85,
						heed: 0.2,
						pose: pose(
							{
								hip: [0, 0.93, -0.1],
								lean: 36,
								headPitch: 20,
								handL: [0.46, 0.96, -0.16],
								handR: [0.05, 1.02, 0.34],
								openL: 2,
								openR: 2,
								palmR: [0, 0.4, -1],
								elbowL: [0.7, 0.2, -0.7],
								elbowR: [-1, -0.2, 0.2],
							},
							upright,
						),
					},
					{
						at: 1.25,
						heed: 0.2,
						pose: pose(
							{
								hip: [0, 0.93, -0.1],
								lean: 38,
								headPitch: 22,
								handL: [0.47, 0.98, -0.18],
								handR: [0.05, 1, 0.34],
								openL: 2,
								openR: 2,
								palmR: [0, 0.4, -1],
								elbowL: [0.7, 0.2, -0.7],
								elbowR: [-1, -0.2, 0.2],
							},
							upright,
						),
					},
					{ at: 1.8, pose: pose({ headPitch: -4 }, upright) },
				],
			},
		],
	};
};

export const FLOURISHES: Readonly<Record<Ways, (stance: Readonly<Pose>) => Flourishes>> = { kestrel, basalt, vesper };
