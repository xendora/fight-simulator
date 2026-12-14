import { FLOW } from "../content/flow";
import { FINISHES, GRAB, type GrabFinish, grabFrames, HIP_THROW } from "../content/grabs";
import { MOVES, type MoveDef, type MoveId, type StrikePart, totalFrames } from "../content/moves";
import type { V } from "./ik";
import { POSES, type PoseName } from "./poses";
import { type Joints, newJoints, solveSkeleton } from "./skeleton";

/** A pose to reach by a given frame of the move. */
export type Key = readonly [frame: number, pose: PoseName];

/** The usual strike: wind up, snap to the hit, hold it, return to guard. */
function strike(m: MoveDef, wind: PoseName, hit: PoseName, end: PoseName = hit): Key[] {
	return [
		[0, "guard"],
		[Math.max(1, m.startup - 3), wind],
		[m.startup, hit],
		[m.startup + m.active - 1, end],
		[m.startup + m.active + Math.floor(m.recovery / 3), end],
		[totalFrames(m), "guard"],
	];
}

function airStrike(m: MoveDef, wind: PoseName, hit: PoseName): Key[] {
	return [
		[0, "jump"],
		[Math.max(1, m.startup - 3), wind],
		[m.startup, hit],
		[totalFrames(m) - 2, hit],
		[totalFrames(m), "jump"],
	];
}

/**
 * A strike that ends far from guard (crouched, or thrown right through): its end pose held
 * only a moment, and mostly back in guard by the time a hit frees its fighter (see
 * `FLOW.recoverOnHit`), so being let go early isn't a lurch back to guard. `windAt` is when
 * the wind-up is reached (a head or a whole body thrown forward needs longer to get there);
 * `from` is where it starts: for a follow-up only ever started out of one strike, that
 * strike's last pose, so the string runs on from it instead of by way of guard. `early`
 * brings the hit pose that many frames before the first active one: the drawn body trails
 * its keys a little, and a head thrown forward should be there when the blow lands.
 */
function strikeBack(
	m: MoveDef,
	wind: PoseName,
	hit: PoseName,
	end: PoseName,
	windAt = m.startup - 3,
	from: PoseName = "guard",
	early = 0,
): Key[] {
	const done = m.startup + m.active - 1;
	const freed = m.startup + m.active + Math.ceil(m.recovery * FLOW.recoverOnHit);
	return [
		[0, from],
		[Math.max(1, windAt), wind],
		[m.startup - early, hit],
		[done, end],
		[done + 2, end],
		[freed + 2, "guard"],
		[totalFrames(m), "guard"],
	];
}

/**
 * A knee that carries them up: it ends tucked as in a jump (they may well be in the air), then
 * guard. (`from` as for `strikeBack`.)
 */
function rising(m: MoveDef, wind: PoseName, hit: PoseName, end: PoseName, from: PoseName = "guard"): Key[] {
	const done = m.startup + m.active - 1;
	return [
		[0, from],
		[Math.max(1, m.startup - 3), wind],
		[m.startup, hit],
		[done, end],
		[done + Math.floor(m.recovery / 3), end],
		[totalFrames(m) - 6, "jump"],
		[totalFrames(m), "guard"],
	];
}

/** Multi-hit strikes: alternate two poses, one per hit. */
function flurry(m: MoveDef, left: PoseName, right: PoseName): Key[] {
	const keys: Key[] = [
		[0, "guard"],
		[Math.max(1, m.startup - 2), right],
	];
	const every = m.hitEvery ?? 4;
	const hits = m.hits ?? 1;
	for (let i = 0; i < hits; i++) keys.push([m.startup + i * every, i % 2 === 0 ? left : right]);
	keys.push([totalFrames(m), "guard"]);
	return keys;
}

const M = MOVES;

/** Key poses for every move, timed from the move's own frame data. */
export const MOVE_ANIMS: Readonly<Record<MoveId, readonly Key[]>> = {
	jab: strike(M.jab, "jabWind", "jabHit"),
	cross: strike(M.cross, "crossWind", "crossHit"),
	hook: strike(M.hook, "hookWind", "hookHit", "hookEnd"),
	uppercut: strike(M.uppercut, "uppercutWind", "uppercutHit", "uppercutEnd"),
	frontKick: strike(M.frontKick, "frontKickWind", "frontKickHit"),
	roundhouse: strike(M.roundhouse, "roundhouseWind", "roundhouseHit", "roundhouseEnd"),
	sweep: strike(M.sweep, "sweepWind", "sweepHit", "sweepEnd"),
	tigerPalm: strike(M.tigerPalm, "tigerPalmWind", "tigerPalmHit"),
	whirlwindKick: [
		[0, "guard"],
		[Math.floor(M.whirlwindKick.startup / 2), "whirlwindWind"],
		[M.whirlwindKick.startup, "whirlwindHit"],
		[M.whirlwindKick.startup + M.whirlwindKick.active - 1, "whirlwindEnd"],
		[M.whirlwindKick.startup + M.whirlwindKick.active + 8, "whirlwindEnd"],
		[totalFrames(M.whirlwindKick), "guard"],
	],
	risingDragon: [
		[0, "guard"],
		[M.risingDragon.startup - 2, "dragonWind"],
		[M.risingDragon.startup, "dragonHit"],
		[M.risingDragon.startup + M.risingDragon.active - 1, "dragonEnd"],
		[totalFrames(M.risingDragon) - 6, "jump"],
		[totalFrames(M.risingDragon), "guard"],
	],
	airPunch: airStrike(M.airPunch, "airPunchWind", "airPunchHit"),
	rushElbow: strike(M.rushElbow, "rushElbowWind", "rushElbowHit"),
	mantisFlurry: flurry(M.mantisFlurry, "mantisL", "mantisR"),
	craneKick: strike(M.craneKick, "craneWind", "craneHit", "craneEnd"),
	sideKick: strike(M.sideKick, "sideKickWind", "sideKickHit"),
	spinBackfist: strike(M.spinBackfist, "backfistWind", "backfistHit", "backfistEnd"),
	hammerFist: strike(M.hammerFist, "hammerWind", "hammerHit", "hammerEnd"),
	lowKick: strike(M.lowKick, "lowKickWind", "lowKickHit"),
	axeKick: strike(M.axeKick, "axeWind", "axeHit", "axeEnd"),
	dragonTail: strike(M.dragonTail, "dragonTailWind", "dragonTailHit", "dragonTailEnd"),
	spinHookKick: strike(M.spinHookKick, "spinHookWind", "spinHookHit", "spinHookEnd"),
	meteorFist: airStrike(M.meteorFist, "meteorWind", "meteorHit"),
	flyingKick: airStrike(M.flyingKick, "flyingKickWind", "flyingKickHit"),
	batteringRam: strike(M.batteringRam, "ramWind", "ramHit"),
	avalanche: strikeBack(M.avalanche, "avalancheWind", "avalancheHit", "avalancheEnd", 9, "ramsHeadHit"),
	cometKnee: rising(M.cometKnee, "cometWind", "cometHit", "cometEnd"),
	twinComet: rising(M.twinComet, "twinWind", "twinHit", "twinEnd", "cometEnd"),
	risingKnee: rising(M.risingKnee, "risingKneeWind", "risingKneeHit", "risingKneeEnd", "backfistEnd"),
	scissorKnee: rising(M.scissorKnee, "scissorWind", "scissorHit", "scissorEnd", "risingKneeEnd"),
	ramsHead: strikeBack(M.ramsHead, "ramsHeadWind", "ramsHeadHit", "ramsHeadHit", 4, "guard", 1),
	stoneBrow: strikeBack(M.stoneBrow, "stoneBrowWind", "stoneBrowHit", "stoneBrowEnd", 5, "frontKickHit", 1),
	turningElbow: strikeBack(M.turningElbow, "turningElbowWind", "turningElbowHit", "turningElbowEnd", 6),
	anvilElbow: strikeBack(M.anvilElbow, "anvilWind", "anvilHit", "anvilEnd", 5, "sweepEnd"),
};

const T = FINISHES.throw;
const H = HIP_THROW;
const D = FINISHES.takedown;
const reachEnd = GRAB.startup + GRAB.active;

/** Key poses for grabs: the grabber's side, and the held fighter's side of each finish. */
export const GRAB_ANIMS: Readonly<{
	reach: readonly Key[];
	finish: Record<GrabFinish, readonly Key[]>;
	held: Record<GrabFinish, readonly Key[]>;
}> = {
	reach: [
		[0, "guard"],
		[GRAB.startup - 1, "grabReach"],
		[reachEnd, "grabReach"],
		[reachEnd + 6, "grabWhiff"],
		[grabFrames() - 4, "grabWhiff"],
		[grabFrames(), "guard"],
	],
	finish: {
		throw: [
			[0, "grabHold"],
			[4, "throwPull"],
			[H.loaded + 2, "throwLoad"],
			[H.release, "throwBow"],
			[H.release + 8, "throwFollow"],
			[T.duration, "guard"],
		],
		takedown: [
			[0, "grabHold"],
			[D.impact - 9, "takedownLift"],
			[D.impact, "takedownSlam"],
			[D.impact + 12, "takedownSlam"],
			[D.duration, "guard"],
		],
	},
	held: {
		throw: [
			[0, "held"],
			[4, "heldPulled"],
			[H.loaded, "heldLoaded"],
			[H.release, "heldOver"],
		],
		takedown: [
			[0, "held"],
			[D.impact - 9, "heldLifted"],
			[D.impact, "down"],
		],
	},
};

/** The two keys around a frame and how far between them it is. */
export function sampleKeys(keys: readonly Key[], frame: number): { a: PoseName; b: PoseName; t: number } {
	const first = keys[0] as Key;
	if (frame <= first[0]) return { a: first[1], b: first[1], t: 0 };
	for (let i = 1; i < keys.length; i++) {
		const k1 = keys[i] as Key;
		if (frame <= k1[0]) {
			const k0 = keys[i - 1] as Key;
			const span = k1[0] - k0[0];
			return { a: k0[1], b: k1[1], t: span > 0 ? (frame - k0[0]) / span : 1 };
		}
	}
	const last = keys[keys.length - 1] as Key;
	return { a: last[1], b: last[1], t: 0 };
}

/** A part of the body a strike can land with, by side: the names the skeleton and the rig give them. */
export type Limb =
	| "fistL"
	| "fistR"
	| "footL"
	| "footR"
	| "elbowL"
	| "elbowR"
	| "kneeL"
	| "kneeR"
	| "head"
	| "shoulderL"
	| "shoulderR";

/** Each part's candidates, and the joint of the solved skeleton that stands for it. */
const PART_LIMBS: Readonly<Record<StrikePart, readonly (readonly [Limb, keyof Joints])[]>> = {
	fist: [
		["fistL", "fistL"],
		["fistR", "fistR"],
	],
	foot: [
		["footL", "ankleL"],
		["footR", "ankleR"],
	],
	elbow: [
		["elbowL", "elbowL"],
		["elbowR", "elbowR"],
	],
	knee: [
		["kneeL", "kneeL"],
		["kneeR", "kneeR"],
	],
	head: [["head", "head"]],
	shoulder: [
		["shoulderL", "shoulderL"],
		["shoulderR", "shoulderR"],
	],
};

const limbs = new Map<MoveId, Limb>();

/**
 * What does the hitting in a move: of the move's part (`MoveDef.part`), the
 * side its hit pose puts nearest the hitbox, as the skeleton solves it.
 */
export function strikingLimb(id: MoveId): Limb {
	const cached = limbs.get(id);
	if (cached) return cached;
	const move = MOVES[id];
	const s = sampleKeys(MOVE_ANIMS[id], move.startup);
	const j = solveSkeleton(POSES[s.b], 1, newJoints());
	const at = move.hitbox.at;
	const d = (v: V) => Math.hypot(v.x - at[0], v.y - at[1], v.z - at[2]);
	const options = PART_LIMBS[move.part];
	let best = options[0] as readonly [Limb, keyof Joints];
	for (const o of options) if (d(j[o[1]] as V) < d(j[best[1]] as V)) best = o;
	limbs.set(id, best[0]);
	return best[0];
}
