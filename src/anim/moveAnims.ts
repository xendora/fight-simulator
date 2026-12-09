import { MOVES, type MoveDef, type MoveId, totalFrames } from "../content/moves";
import type { PoseName } from "./poses";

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
	flyingKick: airStrike(M.flyingKick, "flyingKickWind", "flyingKickHit"),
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
