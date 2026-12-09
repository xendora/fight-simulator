import { MOVES, type V3 } from "../content/moves";
import { type P3, type Pose, pose } from "./pose";

/** Where a strike's hitbox is, so the fist or foot in the pose lands exactly on it. */
const at = (v: V3): P3 => [v[0], v[1], v[2]];
const hb = MOVES;

const guard = pose({
	hip: [0, 0.9, 0],
	lean: 8,
	twist: -15,
	headPitch: 5,
	handL: [0.13, 1.42, 0.3],
	handR: [-0.1, 1.38, 0.14],
	footL: [0.15, 0.08, 0.2],
	footR: [-0.15, 0.08, -0.22],
	elbowL: [0.6, -1, -0.2],
	elbowR: [-0.6, -1, -0.2],
	kneeL: [0.35, 0, 1],
	kneeR: [-0.35, 0, 1],
});

const tucked = { footL: [0.15, 0.45, 0.18] as P3, footR: [-0.15, 0.55, -0.08] as P3 };

/**
 * The pose library. It is a plain object on purpose: the pose editor (dev
 * panel) edits these in place so changes show up live.
 */
export const POSES = {
	guard,
	block: pose(
		{
			hip: [0, 0.86, -0.02],
			lean: 14,
			twist: -5,
			headPitch: 18,
			handL: [0.09, 1.5, 0.24],
			handR: [-0.07, 1.47, 0.2],
			elbowL: [0.3, -1, 0.4],
			elbowR: [-0.3, -1, 0.4],
		},
		guard,
	),
	parrySweep: pose({ lean: 4, twist: 20, handL: [0.45, 1.45, 0.42], handR: [-0.08, 1.4, 0.18] }, guard),
	parryWhiff: pose(
		{
			hip: [0, 0.92, -0.04],
			lean: -10,
			headPitch: -10,
			handL: [0.38, 1.52, 0.32],
			handR: [-0.38, 1.48, 0.28],
		},
		guard,
	),
	jump: pose({ hip: [0, 0.95, 0], lean: 5, handL: [0.25, 1.5, 0.18], handR: [-0.25, 1.45, 0.08], ...tucked }, guard),
	land: pose(
		{
			hip: [0, 0.68, 0],
			lean: 22,
			handL: [0.22, 1.1, 0.35],
			handR: [-0.22, 1.05, 0.3],
			footL: [0.2, 0.08, 0.15],
			footR: [-0.2, 0.08, -0.15],
		},
		guard,
	),
	dodge: pose(
		{
			hip: [0, 0.72, 0],
			lean: 20,
			handL: [0.14, 1.3, 0.25],
			handR: [-0.12, 1.25, 0.15],
			footL: [0.28, 0.08, 0.1],
			footR: [-0.28, 0.08, -0.1],
		},
		guard,
	),

	// Fists.
	jabWind: pose({ twist: -8, handL: [0.15, 1.4, 0.18] }, guard),
	jabHit: pose(
		{ lean: 10, twist: -35, handL: at(hb.jab.hitbox.at), handR: [-0.1, 1.38, 0.1], footL: [0.15, 0.08, 0.3] },
		guard,
	),
	crossWind: pose({ twist: -28, handR: [-0.16, 1.36, 0.04] }, guard),
	crossHit: pose(
		{
			hip: [0, 0.88, 0.05],
			lean: 14,
			twist: 32,
			handR: at(hb.cross.hitbox.at),
			handL: [0.16, 1.38, 0.14],
			footR: [-0.15, 0.12, -0.3],
		},
		guard,
	),
	hookWind: pose({ twist: -40, handL: [0.42, 1.45, 0.12], elbowL: [1, 0.4, -0.3] }, guard),
	hookHit: pose({ lean: 10, twist: -10, handL: at(hb.hook.hitbox.at), elbowL: [1, 0.5, 0] }, guard),
	hookEnd: pose({ lean: 12, twist: 28, handL: at(hb.hook.hitbox.to ?? hb.hook.hitbox.at), elbowL: [1, 0.5, 0] }, guard),
	uppercutWind: pose(
		{ hip: [0, 0.8, 0], lean: 16, twist: -22, handR: [-0.12, 1.0, 0.22], elbowR: [-0.5, -1, 0] },
		guard,
	),
	uppercutHit: pose({ hip: [0, 0.86, 0.02], lean: 10, twist: 10, handR: at(hb.uppercut.hitbox.at) }, guard),
	uppercutEnd: pose(
		{
			hip: [0, 0.97, 0.05],
			lean: -10,
			twist: 22,
			headPitch: -10,
			handR: at(hb.uppercut.hitbox.to ?? hb.uppercut.hitbox.at),
			footR: [-0.15, 0.16, -0.28],
		},
		guard,
	),

	// Legs.
	frontKickWind: pose({ lean: -4, footL: [0.12, 0.6, 0.28], kneeL: [0, 0.6, 1], footR: [-0.12, 0.08, -0.08] }, guard),
	frontKickHit: pose(
		{
			hip: [0, 0.92, -0.05],
			lean: -14,
			footL: at(hb.frontKick.hitbox.at),
			footR: [-0.12, 0.08, -0.1],
			handL: [0.22, 1.38, 0.18],
			handR: [-0.18, 1.32, 0.1],
		},
		guard,
	),
	roundhouseWind: pose(
		{ pelvisYaw: 15, lean: -6, twist: 10, footR: [-0.3, 0.65, -0.12], kneeR: [-1, 0.3, 0.4] },
		guard,
	),
	roundhouseHit: pose(
		{
			pelvisYaw: 40,
			lean: -12,
			side: 22,
			twist: -20,
			footR: at(hb.roundhouse.hitbox.at),
			kneeR: [-0.6, 1, 0.3],
			footL: [0.12, 0.08, 0.05],
			handL: [0.28, 1.25, 0.2],
			handR: [-0.38, 1.15, -0.15],
		},
		guard,
	),
	roundhouseEnd: pose(
		{
			pelvisYaw: 60,
			lean: -12,
			side: 25,
			twist: -35,
			footR: at(hb.roundhouse.hitbox.to ?? hb.roundhouse.hitbox.at),
			kneeR: [-0.2, 1, 0.5],
			footL: [0.12, 0.08, 0.05],
			handL: [0.3, 1.25, 0.15],
			handR: [-0.4, 1.15, -0.2],
		},
		guard,
	),
	sweepWind: pose(
		{
			hip: [0, 0.55, 0],
			lean: 25,
			handL: [0.32, 0.12, 0.15],
			footL: [0.25, 0.08, 0.2],
			footR: [-0.5, 0.15, -0.1],
			kneeL: [0.5, 0.2, 1],
		},
		guard,
	),
	sweepHit: pose(
		{
			hip: [0, 0.5, 0],
			pelvisYaw: 30,
			lean: 28,
			handL: [0.32, 0.12, 0.15],
			handR: [-0.32, 0.6, 0.15],
			footL: [0.25, 0.08, 0.2],
			footR: at(hb.sweep.hitbox.at),
			kneeL: [0.5, 0.2, 1],
			kneeR: [-0.2, 1, 0.3],
		},
		guard,
	),
	sweepEnd: pose(
		{
			hip: [0, 0.5, 0],
			pelvisYaw: 60,
			lean: 28,
			handL: [0.32, 0.12, 0.15],
			handR: [-0.32, 0.6, 0.15],
			footL: [0.25, 0.08, 0.2],
			footR: at(hb.sweep.hitbox.to ?? hb.sweep.hitbox.at),
			kneeL: [0.5, 0.2, 1],
			kneeR: [0, 1, 0.3],
		},
		guard,
	),

	// Kung fu.
	tigerPalmWind: pose(
		{ hip: [0, 0.84, -0.04], lean: 4, twist: -32, handR: [-0.2, 1.28, -0.1], handL: [0.2, 1.3, 0.05] },
		guard,
	),
	tigerPalmHit: pose(
		{
			hip: [0, 0.8, 0.12],
			lean: 16,
			twist: 12,
			handR: at(hb.tigerPalm.hitbox.at),
			handL: [0.14, 1.34, 0.64],
			footL: [0.15, 0.08, 0.5],
			footR: [-0.15, 0.08, -0.3],
		},
		guard,
	),
	whirlwindWind: pose(
		{
			spin: -200,
			hip: [0, 0.92, 0],
			lean: 5,
			side: 8,
			footR: [-0.25, 0.35, -0.15],
			handL: [0.35, 1.4, 0],
			handR: [-0.35, 1.4, 0],
		},
		guard,
	),
	whirlwindHit: pose(
		{
			spin: -30,
			pelvisYaw: 30,
			lean: -8,
			side: 30,
			footR: at(hb.whirlwindKick.hitbox.at),
			kneeR: [-0.6, 1, 0.3],
			footL: [0.12, 0.1, 0],
			handL: [0.4, 1.3, 0],
			handR: [-0.45, 1.25, -0.1],
		},
		guard,
	),
	whirlwindEnd: pose(
		{
			spin: 0,
			pelvisYaw: 45,
			lean: -8,
			side: 30,
			footR: at(hb.whirlwindKick.hitbox.to ?? hb.whirlwindKick.hitbox.at),
			kneeR: [-0.2, 1, 0.5],
			footL: [0.12, 0.1, 0],
			handL: [0.4, 1.3, 0],
			handR: [-0.45, 1.25, -0.1],
		},
		guard,
	),
	dragonWind: pose({ hip: [0, 0.72, 0], lean: 18, twist: -25, handR: [-0.12, 0.95, 0.25] }, guard),
	dragonHit: pose(
		{
			spin: -180,
			hip: [0, 0.95, 0],
			lean: 2,
			twist: 15,
			handR: at(hb.risingDragon.hitbox.at),
			footL: [0.15, 0.5, 0.25],
			kneeL: [0, 0.5, 1],
		},
		guard,
	),
	dragonEnd: pose(
		{
			spin: 0,
			hip: [0, 0.95, 0],
			lean: -6,
			twist: 15,
			headPitch: -20,
			handR: at(hb.risingDragon.hitbox.to ?? hb.risingDragon.hitbox.at),
			handL: [0.25, 1.25, 0.1],
			footL: [0.15, 0.5, 0.25],
			kneeL: [0, 0.5, 1],
		},
		guard,
	),

	// Air.
	airPunchWind: pose({ lean: 0, twist: -25, handR: [-0.15, 1.35, -0.05], ...tucked }, guard),
	airPunchHit: pose({ lean: 22, twist: 25, handR: at(hb.airPunch.hitbox.at), ...tucked }, guard),
	flyingKickWind: pose({ lean: 5, footL: [0.12, 0.6, 0.3], footR: [-0.12, 0.55, -0.1], kneeL: [0, 0.5, 1] }, guard),
	flyingKickHit: pose(
		{
			lean: -22,
			footL: at(hb.flyingKick.hitbox.at),
			footR: [-0.12, 0.6, -0.12],
			handL: [0.3, 1.45, -0.1],
			handR: [-0.3, 1.4, -0.15],
		},
		guard,
	),

	// Being hit.
	hitHigh: pose(
		{
			hip: [0, 0.9, -0.06],
			lean: -16,
			headPitch: -28,
			twist: 10,
			handL: [0.3, 1.3, 0.05],
			handR: [-0.3, 1.25, 0],
		},
		guard,
	),
	hitBody: pose(
		{
			hip: [0, 0.84, -0.06],
			lean: 28,
			headPitch: 18,
			handL: [0.14, 1.05, 0.22],
			handR: [-0.14, 1.05, 0.2],
		},
		guard,
	),
	staggered: pose(
		{
			hip: [0, 0.9, -0.1],
			lean: -20,
			headPitch: -22,
			handL: [0.52, 1.42, -0.1],
			handR: [-0.52, 1.38, -0.1],
			footL: [0.22, 0.08, 0.15],
			footR: [-0.22, 0.08, -0.3],
		},
		guard,
	),
	launched: pose({
		hip: [0, 0.95, 0],
		lean: -30,
		headPitch: -20,
		handL: [0.48, 1.45, -0.2],
		handR: [-0.48, 1.4, -0.2],
		footL: [0.2, 0.35, 0.3],
		footR: [-0.2, 0.25, 0.2],
		elbowL: [0.4, -0.3, -1],
		elbowR: [-0.4, -0.3, -1],
	}),
	down: pose({
		hip: [0, 0.95, 0],
		bodyPitch: -88,
		lift: -0.78,
		headPitch: 10,
		headYaw: 20,
		handL: [0.42, 0.95, -0.05],
		handR: [-0.4, 0.98, -0.02],
		footL: [0.16, 0.12, 0.05],
		footR: [-0.2, 0.1, 0.02],
		kneeL: [0.2, 0, -1],
		kneeR: [-0.2, 0, -1],
	}),
	getupKneel: pose(
		{
			hip: [0, 0.55, -0.05],
			lean: 30,
			handL: [0.32, 0.12, 0.3],
			handR: [-0.25, 0.9, 0.25],
			footL: [0.15, 0.08, 0.35],
			footR: [-0.15, 0.08, -0.4],
			kneeR: [-0.2, -0.4, 1],
		},
		guard,
	),
	ko: pose({
		hip: [0, 0.95, 0],
		bodyPitch: -90,
		lift: -0.8,
		headPitch: -10,
		headYaw: 45,
		handL: [0.6, 1.2, -0.05],
		handR: [-0.62, 1.15, -0.05],
		footL: [0.22, 0.12, 0.02],
		footR: [-0.25, 0.12, 0.05],
		kneeL: [0.2, 0, -1],
		kneeR: [-0.2, 0, -1],
	}),
} satisfies Record<string, Pose>;

export type PoseName = keyof typeof POSES;
export const POSE_NAMES = Object.keys(POSES) as PoseName[];
