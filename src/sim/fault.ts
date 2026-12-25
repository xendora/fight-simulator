import { bodyScale } from "../content/fighters";
import { FAULT, range } from "../content/power";
import { type CombatContext, outOfTheWay } from "./combat";
import { type FighterState, forwardOf } from "./fighter";
import { reached } from "./ownPower";
import { tearing } from "./tear";
import type { Vec3 } from "./vec";
import { waveLeft } from "./wave";

/**
 * The fault line (see FAULT), once it's let go: the fists going into the
 * ground, the break that sets off along it from there, and what that does to
 * the opponent. (Gathering for one is the same as for any hero's own:
 * `ownPower.ts`.) How it runs, and what it does to the street on the way, is
 * the simulation's business (`faultLines` in rules/waves.ts).
 */

/** A break on its way: whose, from where, which way, how strong, and how far it has got. */
export interface Fault {
	by: 0 | 1;
	/** Where it set off from, and the height of the ground where it has got to. */
	x: number;
	y: number;
	z: number;
	dirX: number;
	dirZ: number;
	/** 0 (a tap) to 1 (held to full power). */
	power: number;
	/** How far it will get, how far it has (metres), and how fast it's going (m/s). */
	reach: number;
	at: number;
	speed: number;
	/** How far out it next breaks the ground (see FAULT.step). */
	next: number;
	/** It has had its say over the opponent (hit, blocked, or gone under or past them): it only has one. */
	met: boolean;
	/** The props it has had its say over. */
	shaken: number[];
	/** Places along a floor upstairs that give way once it's well past them. */
	floor: Vec3[];
}

/** The frame the fists go in: the break sets off from under them (once). Null on any other, and if there's no ground under him. */
export function letFault(f: FighterState, ctx: CombatContext): Fault | null {
	const a = f.action;
	if (a.kind !== "fault" || a.power === undefined || a.connected || f.hitStop > 0) return null;
	if (a.frame < FAULT.startup + FAULT.swing) return null;
	a.connected = true;
	if (!f.grounded) return null;
	const fwd = forwardOf(f);
	const out = FAULT.from * bodyScale(f.def);
	const { power } = a;
	const [x, z] = [f.pos.x + fwd.x * out, f.pos.z + fwd.z * out];
	const fault: Fault = {
		by: f.index,
		x,
		// (On some stairs, it's higher there than where they stand, or lower.)
		y: ctx.slope?.(x, f.pos.y, z) ?? f.pos.y,
		z,
		dirX: fwd.x,
		dirZ: fwd.z,
		power,
		reach: range(FAULT.reach, power),
		at: 0,
		speed: range(FAULT.speed, power),
		next: FAULT.step,
		met: false,
		shaken: [],
		floor: [],
	};
	ctx.events.push({
		type: "fault",
		tick: ctx.tick,
		who: f.index,
		point: { x: fault.x, y: fault.y, z: fault.z },
		dirX: fault.dirX,
		dirZ: fault.dirZ,
		power,
		reach: fault.reach,
		speed: fault.speed,
	});
	return fault;
}

/**
 * The break getting to the opponent, `d` metres out, as they stand on it:
 * hurt and thrown straight up, by how strong it was and how far it had come
 * (see `reached`). A dodge takes nothing, and nor does anyone already down or
 * tearing through it. Returns whether it threw them.
 */
export function faultHits(
	g: FighterState,
	v: FighterState,
	w: Readonly<Fault>,
	d: number,
	ctx: CombatContext,
): boolean {
	if (outOfTheWay(v) || tearing(v)) return false;
	const p = w.power;
	const left = waveLeft(d, w.reach, FAULT.edge);
	const worth = range(FAULT.damage, p) * left;
	return reached(
		g,
		v,
		{
			what: "fault",
			worth,
			hitStop: Math.round(range(FAULT.hitStop, p) * left),
			dirX: w.dirX,
			dirZ: w.dirZ,
			along: FAULT.out / v.def.weight,
			// (Up nearly as hard however far it has come: it's what's under them that takes their feet.)
			up: Math.max(FAULT.least, (range(FAULT.lift, p) * (0.6 + 0.4 * left)) / v.def.weight),
			height: 0.2,
			through: p >= FAULT.guardBreak,
			blockstun: FAULT.blockstun,
			shove: (FAULT.shove * left) / v.def.weight,
			lifts: FAULT.lifts / v.def.weight,
			wears: worth * FAULT.wears,
			after: FAULT.after,
		},
		ctx,
	);
}
