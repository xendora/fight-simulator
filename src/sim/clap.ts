import { bodyScale } from "../content/fighters";
import { CLAP, lerp, range } from "../content/power";
import * as maths from "../maths";
import { type CombatContext, outOfTheWay } from "./combat";
import { centreOffset, coast, type FighterState, forwardOf } from "./fighter";
import { reached } from "./ownPower";
import { tearing } from "./tear";
import { DT } from "./time";
import type { Vec3 } from "./vec";
import { levelOf, waveLeft } from "./wave";

/**
 * The thunderclap (see CLAP), once it's let go: the shockwave that leaves the
 * hands, and what it does to the opponent. (Gathering for one is the same as
 * for any hero's own: `ownPower.ts`.) What the wave does to the street (walls,
 * rubble, props, bystanders) as it travels is the simulation's business
 * (`shockwaves` in rules/waves.ts).
 */

/** A shockwave on its way: whose, from where, which way, how strong, and how far its front has got. */
export interface Wave {
	by: 0 | 1;
	x: number;
	y: number;
	z: number;
	dirX: number;
	dirZ: number;
	/** How far down it's aimed (see `Front.dirY`): 0, but from off the ground. */
	dirY: number;
	/** 0 (a tap) to 1 (held to full power). */
	power: number;
	/** How far it will get, and how far it has (metres). */
	reach: number;
	at: number;
	/** How far above and below where it began it reaches. */
	up: number;
	down: number;
	/** It has had its say over the opponent (hit, blocked, dodged or out of its way): it only has one. */
	met: boolean;
	/** Chunks of standing wall it has broken so far (it only breaks so many). */
	broke: number;
	/** It has reached the boundary wall ahead of it. */
	cracked: boolean;
	/** Aimed down: where its line comes to the ground, and how far out along it that is; null if it doesn't, or once it has. */
	lands: { at: number; point: Vec3 } | null;
}

/** As steep as it's aimed (radians). */
const STEEP = (CLAP.air.steep * Math.PI) / 180;

/** Off the ground, how far down from level it's aimed at them as they are now (radians). Never up. */
function downTo(f: Readonly<FighterState>, foe: Readonly<FighterState>): number {
	const fwd = forwardOf(f);
	const ahead = (foe.pos.x - f.pos.x) * fwd.x + (foe.pos.z - f.pos.z) * fwd.z;
	const under = f.pos.y + CLAP.hands[1] * bodyScale(f.def) - foe.pos.y - centreOffset(foe.def);
	return Math.max(0, Math.min(STEEP, maths.atan2(under, Math.max(0, ahead))));
}

/** Off the ground, gathering for it: he hangs there, the speed going out of him, till his hands meet; and then he falls. */
export function hang(f: FighterState): Vec3 {
	if (f.action.connected) return coast(f, 0);
	const { eases, sink } = CLAP.air;
	f.vel.x -= f.vel.x * eases;
	f.vel.z -= f.vel.z * eases;
	f.vel.y -= (f.vel.y + sink) * eases;
	return { x: f.vel.x * DT, y: f.vel.y * DT, z: f.vel.z * DT };
}

/**
 * The frame the hands meet: the wave leaves them (once). Null on any other
 * frame. It sets off from in front of the chest, the way they face; off the
 * ground, down at them, and it kicks him up and back.
 */
export function letClap(f: FighterState, foe: Readonly<FighterState>, ctx: CombatContext): Wave | null {
	const a = f.action;
	if (a.kind !== "clap" || a.connected) return null;
	if (a.aloft !== undefined) a.aloft = downTo(f, foe);
	if (a.power === undefined || f.hitStop > 0 || a.frame < CLAP.startup + CLAP.swing) return null;
	a.connected = true;
	const fwd = forwardOf(f);
	const s = bodyScale(f.def);
	const power = a.power;
	const { aloft = 0 } = a;
	const { air } = CLAP;
	const out = lerp(CLAP.hands[0], air.hands[0], aloft / STEEP) * s;
	const high = lerp(CLAP.hands[1], air.hands[1], aloft / STEEP) * s;
	const wave: Wave = {
		by: f.index,
		x: f.pos.x + fwd.x * out,
		y: f.pos.y + high,
		z: f.pos.z + fwd.z * out,
		dirX: fwd.x,
		dirZ: fwd.z,
		dirY: aloft > 0 ? -maths.sin(aloft) : 0,
		power,
		reach: range(CLAP.reach, power),
		at: 0,
		up: range(CLAP.height, power),
		// (Down to the ground they stand on and a little under: what lies on it is swept along.)
		down: high + 0.4,
		met: false,
		broke: 0,
		cracked: false,
		lands: null,
	};
	if (a.aloft !== undefined) {
		f.vel.x = -fwd.x * air.kick.back;
		f.vel.z = -fwd.z * air.kick.back;
		f.vel.y = air.kick.up;
	}
	ctx.events.push({
		type: "clap",
		tick: ctx.tick,
		who: f.index,
		point: { x: wave.x, y: wave.y, z: wave.z },
		dirX: wave.dirX,
		dirZ: wave.dirZ,
		power,
		reach: wave.reach,
		speed: CLAP.speed,
		height: wave.up,
		...(a.aloft !== undefined && { down: aloft }),
	});
	return wave;
}

/**
 * The wave reaching the opponent, `d` metres out: hurt and flung along it,
 * by how strong it was and how far it had come (see `reached`); from above,
 * more up than along (see `CLAP.air.lift`). A dodge takes nothing, and nor
 * does anyone already down or tearing through it. Returns whether it threw
 * them.
 */
export function clapHits(g: FighterState, v: FighterState, w: Readonly<Wave>, d: number, ctx: CombatContext): boolean {
	if (outOfTheWay(v) || tearing(v)) return false;
	let dirX = v.pos.x - w.x;
	let dirZ = v.pos.z - w.z;
	const flat = maths.hypot(dirX, dirZ);
	if (flat > 1e-3) {
		dirX /= flat;
		dirZ /= flat;
	} else {
		dirX = w.dirX;
		dirZ = w.dirZ;
	}
	const p = w.power;
	const left = waveLeft(d, w.reach, CLAP.edge);
	const worth = range(CLAP.damage, p) * left;
	// (Up nearly as hard however far off: it's the wave under them that takes their feet.)
	let up = Math.max(CLAP.least, (range(CLAP.lift, p) * (0.6 + 0.4 * left)) / v.def.weight);
	if (w.dirY < 0) {
		const { from, up: most } = CLAP.air.lift;
		const over = (w.y - CLAP.hands[1] * bodyScale(g.def) - v.pos.y) / from;
		up = lerp(up, Math.max(up, most), Math.max(0, Math.min(1, over)));
	}
	return reached(
		g,
		v,
		{
			what: "clap",
			worth,
			hitStop: Math.round(range(CLAP.hitStop, p) * left),
			dirX,
			dirZ,
			along: ((range(CLAP.fling, p) * left) / v.def.weight) * levelOf(w),
			up,
			height: 1.2,
			through: p >= CLAP.guardBreak,
			blockstun: CLAP.blockstun,
			shove: (CLAP.shove * left) / v.def.weight,
			lifts: 0,
			wears: worth,
			after: CLAP.after,
		},
		ctx,
	);
}
