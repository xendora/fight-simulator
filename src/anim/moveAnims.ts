import { FINISHES, GRAB, type GrabFinish, grabFrames, HIP_THROW } from "../content/grabs";
import { MOVES, type MoveDef, type MoveId, totalFrames } from "../content/moves";
import type { P3 } from "./pose";
import { POSES, type PoseName } from "./poses";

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

export type Limb = "fistL" | "fistR" | "footL" | "footR";
const limbs = new Map<MoveId, Limb>();

/** The fist or foot that does the hitting in a move: whichever its hit pose puts on the hitbox. */
export function strikingLimb(id: MoveId): Limb {
	const cached = limbs.get(id);
	if (cached) return cached;
	const move = MOVES[id];
	const s = sampleKeys(MOVE_ANIMS[id], move.startup);
	const p = POSES[s.b];
	const at = move.hitbox.at;
	const d = (v: P3) => Math.hypot(v[0] - at[0], v[1] - at[1], v[2] - at[2]);
	const options: [Limb, P3][] = [
		["fistL", p.handL],
		["fistR", p.handR],
		["footL", p.footL],
		["footR", p.footR],
	];
	let best = options[0] as [Limb, P3];
	for (const o of options) if (d(o[1]) < d(best[1])) best = o;
	limbs.set(id, best[0]);
	return best[0];
}
