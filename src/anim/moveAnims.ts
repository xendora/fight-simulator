import { FLOW } from "../content/flow";
import { CLINCH, FINISHES, GRAB, type GrabFinish, grabFrames, HIP_THROW, PLUMMET, VICE } from "../content/grabs";
import { LIGHT_STOP, MOVES, type MoveDef, type MoveId, type StrikePart, totalFrames } from "../content/moves";
import type { V } from "./ik";
import { FOOT } from "./limbs";
import { POSES, type PoseName } from "./poses";
import { type Joints, newJoints, solveSkeleton } from "./skeleton";

/** A pose to reach by a given frame of the move. */
export type Key = readonly [frame: number, pose: PoseName];

/**
 * The usual strike: wind up, snap to the hit, hold it, return to guard. A
 * light one (see `LIGHT_STOP`) isn't held: it snaps straight back, and is
 * well on its way home by the time the next of a string sets off.
 */
function strike(m: MoveDef, wind: PoseName, hit: PoseName, end: PoseName = hit): Key[] {
	const done = m.startup + m.active - 1;
	const light = m.hitStop <= LIGHT_STOP;
	return [
		[0, "guard"],
		[Math.max(1, m.startup - 3), wind],
		[m.startup, hit],
		[done, end],
		...(light ? [] : [[done + 1 + Math.floor(m.recovery / 3), end] as const]),
		[light ? done + Math.ceil(m.recovery * 0.75) : totalFrames(m), "guard"],
		[totalFrames(m), "guard"],
	];
}

/** A strike in the air, from `from` (a jump, a glide); `windFor` is how many frames before the hit the wind-up is reached. */
function airStrike(m: MoveDef, wind: PoseName, hit: PoseName, from: PoseName = "jump", windFor = 3): Key[] {
	return [
		[0, from],
		[Math.max(1, m.startup - windFor), wind],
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

/** When Windhover has him upside down and curled up (frames), which is where a follow-up of it starts from. */
const WINDHOVER_OVER = M.windhover.cancelFrom ?? 20;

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
		[M.risingDragon.startup + Math.floor(M.risingDragon.active / 2), "dragonRise"],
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
	// Down, up off both feet and laid out flat for the kick, then the feet back under him to land on.
	osprey: [
		[0, "guard"],
		[4, "land"],
		[M.osprey.startup - 4, "ospreyWind"],
		[M.osprey.startup - 1, "ospreyHit"],
		[M.osprey.startup + M.osprey.active, "ospreyHit"],
		[M.osprey.startup + M.osprey.active + 4, "ospreyWind"],
		[M.osprey.startup + M.osprey.active + 9, "land"],
		[M.osprey.startup + M.osprey.active + 13, "land"],
		[totalFrames(M.osprey), "guard"],
	],
	// All the way over backward, curled up once the foot has gone through, and opened out to come down.
	windhover: [
		[0, "guard"],
		[M.windhover.startup - 4, "windhoverWind"],
		[M.windhover.startup, "windhoverHit"],
		[M.windhover.startup + M.windhover.active - 1, "windhoverEnd"],
		[WINDHOVER_OVER, "windhoverOver"],
		[WINDHOVER_OVER + 6, "windhoverRound"],
		[WINDHOVER_OVER + 11, "jumpFall"],
		[totalFrames(M.windhover), "guard"],
	],
	talon: strike(M.talon, "talonWind", "talonHit"),
	keystone: strike(M.keystone, "keystoneWind", "keystoneHit", "keystoneEnd"),
	bedrock: strike(M.bedrock, "bedrockWind", "bedrockHit", "bedrockEnd"),
	headstone: strike(M.headstone, "headstoneWind", "headstoneHit"),
	lunge: strike(M.lunge, "lungeWind", "lungeHit"),
	riposte: strike(M.riposte, "riposteWind", "riposteHit"),
	longKick: strike(M.longKick, "longKickWind", "longKickHit"),
	risingKnee: rising(M.risingKnee, "risingKneeWind", "risingKneeHit", "risingKneeEnd", "backfistEnd"),
	scissorKnee: rising(M.scissorKnee, "scissorWind", "scissorHit", "scissorEnd", "risingKneeEnd"),
	ramsHead: strikeBack(M.ramsHead, "ramsHeadWind", "ramsHeadHit", "ramsHeadHit", 4, "guard", 1),
	stoneBrow: strikeBack(M.stoneBrow, "stoneBrowWind", "stoneBrowHit", "stoneBrowEnd", 5, "frontKickHit", 1),
	// (Off the backfist, the leg swung up the whole of the wind-up; off the shoulder, the turn away.)
	nightfall: strikeBack(M.nightfall, "nightfallWind", "nightfallHit", "nightfallEnd", 8, "backfistEnd"),
	longShadow: strikeBack(M.longShadow, "longShadowWind", "longShadowHit", "longShadowEnd", 7, "ramHit"),
	turningElbow: strikeBack(M.turningElbow, "turningElbowWind", "turningElbowHit", "turningElbowEnd", 6),
	anvilElbow: strikeBack(M.anvilElbow, "anvilWind", "anvilHit", "anvilEnd", 5, "bedrockEnd"),
	// From under them: curled, then up through them elbow first, rising with it (to the top of its
	// sweep a frame after the last active one: the hand would otherwise fly up after a hit's freeze).
	skywardElbow: [
		[0, "jump"],
		[M.skywardElbow.startup - 3, "skywardWind"],
		[M.skywardElbow.startup, "skywardHit"],
		[M.skywardElbow.startup + M.skywardElbow.active, "skywardEnd"],
		[M.skywardElbow.startup + M.skywardElbow.active + 4, "skywardEnd"],
		[totalFrames(M.skywardElbow), "jump"],
	],
	// Out of a glide, gathered, then laid out shoulder first along the swoop (see `ALONG_DIVE`), and
	// up out of it over the recovery: a body laid flat takes a while to come upright.
	stoop: [
		[0, "glide"],
		[M.stoop.startup - 3, "stoopWind"],
		[M.stoop.startup, "stoopHit"],
		[M.stoop.startup + M.stoop.active - 1, "stoopHit"],
		[totalFrames(M.stoop), "jumpFall"],
	],
	// Shoved off the wall, curled up turning to them over the wind-up, and the kick out of the curl.
	ricochet: [
		[0, "wallRunA"],
		[2, "ricochetPush"],
		[7, "ricochetCoil"],
		[M.ricochet.startup - 2, "ricochetCoil"],
		[M.ricochet.startup, "ricochetHit"],
		[totalFrames(M.ricochet) - 2, "ricochetHit"],
		[totalFrames(M.ricochet), "jump"],
	],
	millstone: airStrike(M.millstone, "millstoneWind", "millstoneHit", "jump", 4),
	// Beside someone lying down: down on one knee with the elbow (the drop takes a while: from standing to
	// kneeling); the heel stamped down.
	gavel: strikeBack(M.gavel, "gavelWind", "gavelHit", "gavelHit", M.gavel.startup - 6),
	pestle: strikeBack(M.pestle, "pestleWind", "pestleHit", "pestleHit", M.pestle.startup - 3),
	hailfall: hail(M.hailfall),
};

/**
 * A follow-up that can come out of either of two strikes starts from the last pose of whichever it was: its
 * keys out of the one that isn't in MOVE_ANIMS.
 */
const OUT_OF: Readonly<Partial<Record<MoveId, Partial<Record<MoveId, readonly Key[]>>>>> = {
	// (Off the flurry, the last of its hands taking hold of their head.)
	risingKnee: { mantisFlurry: rising(M.risingKnee, "risingKneeWind", "risingKneeHit", "risingKneeEnd", "mantisL") },
	// (Out of the flip: on round the rest of the way still curled up, and the foot out of it at them.)
	ricochet: {
		windhover: [
			[0, "windhoverOver"],
			[5, "windhoverRound"],
			[M.ricochet.startup - 3, "ricochetCoil"],
			[M.ricochet.startup, "ricochetHit"],
			[totalFrames(M.ricochet) - 2, "ricochetHit"],
			[totalFrames(M.ricochet), "jump"],
		],
	},
};

/** A strike's key poses, out of the strike before it in a string (null: it was started on its own). */
export function keysFor(id: MoveId, before: MoveId | null): readonly Key[] {
	return (before && OUT_OF[id]?.[before]) || MOVE_ANIMS[id];
}

/**
 * Hailfall, from on top of them after a pounce: down onto the knees astride them, then an elbow
 * brought down on each hit, one side, the other, and both together for the last, each raised
 * high first; then up off them.
 */
function hail(m: MoveDef): Key[] {
	const every = m.hitEvery ?? 8;
	const [one, two, three] = [m.startup, m.startup + every, m.startup + 2 * every];
	return [
		[0, "pounceMount"],
		[one - 3, "hailCockR"],
		[one, "hailR"],
		[two - 3, "hailCockL"],
		[two, "hailL"],
		[three - 3, "hailCockBoth"],
		[three, "hailBoth"],
		[three + 4, "hailBoth"],
		[totalFrames(m), "guard"],
	];
}

const T = FINISHES.throw;
const H = HIP_THROW;
const D = FINISHES.takedown;
const B = FINISHES.headbutt;
const [K1, K2, K3] = CLINCH.knees;
const [V1, V2] = VICE.squeezes;
const F = FINISHES.farewell;
const reachEnd = GRAB.startup + GRAB.active;
const P = PLUMMET;
const airReachEnd = P.startup + P.active;

/**
 * Key poses for grabs: the grabber's side, and the held fighter's side of each finish. And in the
 * air (see PLUMMET): the reach, which falls back into a jump's tuck if it catches nothing, and the
 * catch, held through its freeze, then driving them down and easing into the fall.
 */
export const GRAB_ANIMS: Readonly<{
	reach: readonly Key[];
	finish: Record<GrabFinish, readonly Key[]>;
	held: Record<GrabFinish, readonly Key[]>;
	airReach: readonly Key[];
	plummet: readonly Key[];
}> = {
	airReach: [
		[0, "jump"],
		[P.startup - 1, "airGrabReach"],
		[airReachEnd, "airGrabReach"],
		[airReachEnd + 8, "jump"],
	],
	plummet: [
		[0, "airGrabReach"],
		[4, "plummetDrive"],
		[P.frames - 6, "plummetDrive"],
		[P.frames, "jumpFall"],
	],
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
		// Pulled in by the collar, rocking back; the head driven into theirs; then let go.
		headbutt: [
			[0, "grabHold"],
			[B.impact - 4, "headbuttPull"],
			[B.impact, "headbuttHit"],
			[B.impact + 5, "headbuttHit"],
			[B.duration, "guard"],
		],
		// Hands behind their neck, a knee up on each, right, left, right; then shoved off with both hands.
		knees: [
			[0, "grabHold"],
			[K1 - 4, "clinchNeck"],
			[K1, "kneeUpR"],
			[K1 + 4, "clinchNeck"],
			[K2, "kneeUpL"],
			[K2 + 4, "clinchNeck"],
			[K3, "kneeUpR"],
			[K3 + 4, "kneeShove"],
			[K3 + 7, "kneeShove"],
			[FINISHES.knees.duration, "guard"],
		],
		// In under their arms and round them, up off their feet with the back leant against it, squeezed, and again;
		// then set down, and the arms opened.
		vice: [
			[0, "grabHold"],
			[7, "viceRound"],
			[V1 - 3, "viceLift"],
			[V1, "viceCrush"],
			[V1 + 7, "viceLift"],
			[V2 - 3, "viceLift"],
			[V2, "viceCrush"],
			[VICE.release - 1, "viceSet"],
			[VICE.release + 3, "viceSet"],
			[FINISHES.vice.duration, "guard"],
		],
		// Leaning back from the grip as the knee comes up between them, the sole planted; the leg straightened, and
		// down in front of her.
		farewell: [
			[0, "grabHold"],
			[F.impact - 2, "farewellPlant"],
			[F.impact, "farewellPlant"],
			[F.impact + 3, "farewellKick"],
			[F.impact + 7, "farewellKick"],
			[F.duration, "guard"],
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
		// (Let go at the impact, dazed or staggered: that takes over from there.)
		headbutt: [
			[0, "held"],
			[B.impact - 4, "heldYanked"],
			[B.impact, "heldYanked"],
		],
		// Bent over by the grip, doubled up by each knee (the last lets them go, staggering).
		knees: [
			[0, "held"],
			[K1 - 4, "heldBent"],
			[K1, "heldKneed"],
			[K1 + 4, "heldBent"],
			[K2, "heldKneed"],
			[K2 + 4, "heldBent"],
			[K3, "heldKneed"],
		],
		// Arms pinned, off their feet, and thrown back by each squeeze; then down, sagging.
		vice: [
			[0, "held"],
			[7, "heldRound"],
			[V1 - 3, "heldHugged"],
			[V1, "heldCrushed"],
			[V1 + 7, "heldHugged"],
			[V2 - 3, "heldHugged"],
			[V2, "heldCrushed"],
			[VICE.release - 1, "heldSet"],
		],
		// Pulled in onto the foot, and folded over it.
		farewell: [
			[0, "held"],
			[F.impact - 3, "heldYanked"],
			[F.impact, "heldBent"],
		],
	},
};

/**
 * Strikes whose body is laid out along the dive (see `MoveDef.dive`): the part that leads it, and the
 * tilt the hit pose was made for (degrees, as `Pose.bodyPitch`: 90 is flat). The body is tilted to the
 * dive's own line about what leads, so what leads stays where the hit pose has it.
 */
export const ALONG_DIVE: Readonly<Partial<Record<MoveId, { lead: keyof Joints; pitch: number }>>> = {
	stoop: { lead: "shoulderL", pitch: 72 },
};

/** Kicks that land with the sole of the foot, driven out along the leg (the rest land with the heel, the instep or the shin). */
export const SOLES: ReadonlySet<MoveId> = new Set<MoveId>([
	"frontKick",
	"sideKick",
	"flyingKick",
	"ricochet",
	"longShadow",
	"pestle",
	"osprey",
	"bedrock",
	"headstone",
	"longKick",
]);
/** How far the sole is past the ankle (standard body, m). */
export const SOLE_AT = FOOT.down + FOOT.round;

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

/** The joint of the solved skeleton that stands for a part. */
export function jointOf(limb: Limb): keyof Joints {
	for (const options of Object.values(PART_LIMBS)) for (const [name, joint] of options) if (name === limb) return joint;
	return "head";
}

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
