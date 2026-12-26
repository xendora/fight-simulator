/**
 * Room for a body among the street's things: what's knocked out from under one, what gives way on top of one, and what
 * one slides off.
 */

import { bodyScale } from "../../content/fighters";
import { CUT } from "../../content/power";
import { CARRY, ON_FIGHTER, PROP_SPECS } from "../../content/props";
import * as maths from "../../maths";
import { centreOffset, type FighterState } from "../fighter";
import { RAPIER } from "../physics";
import type { Props } from "../props";
import { tearing } from "../tear";
import { DT } from "../time";
import type { Works } from "../works";
import { stopsCarried } from "./carrying";

/**
 * A body lying down, for knocking things out from under it, and off it: half its length, half its width, and how high
 * the middle of it is (metres, standard size).
 */
const BODY_HALF_LENGTH = 1.05;
const BODY_HALF_WIDTH = 0.75;
const LYING_AT = 0.22;
/** How fast a body lying across a post slides off it (m/s). */
const SLIDE_OFF = 3;
/** How fast a light prop is knocked out of a falling body's way (m/s). */
const KNOCK_ASIDE = 3.5;

/**
 * Nothing rests on a fighter. A prop that comes down on one (a van dropped
 * as its carrier is hit, a car a blast tumbles onto them) can't be held up
 * by their head; and with something solid inside the body it moves, the
 * character controller puts that body through the street to get it out.
 * So the prop gives way: it's solid to nothing of theirs until they're
 * clear of it (`settleHalves`), falls past them, and is sent off to its
 * side, away from them.
 */
export function offFighters(sim: Works): void {
	const props = sim.props;
	if (!props) return;
	const at = sim.probe;
	const side = sim.wayOff;
	for (let i = 0; i < props.count; i++) {
		// (What falls faster has less time to be clear of them.)
		const quick = Math.sqrt(PROP_SPECS[props.kind(i)].falls ?? 1);
		// (Or it has given way already, and come to rest on them: sent into something that stopped it, say.)
		const again = props.parted(i) && props.still(i, ON_FIGHTER.still);
		// (Or it was turned aside, and they've gone in under it since: a van, on its way down onto the two of them.)
		if (!again && !props.gonePast(i) && !props.inTheWay(i)) continue;
		const p = props.position(i);
		const half = props.half(i);
		const reach = maths.hypot(half.x, half.y, half.z);
		let falling = -1;
		let on = false;
		let awayX = 0;
		let awayZ = 0;
		let widest = 0;
		for (const f of sim.fighters) {
			const r = f.def.radius;
			const height = 2 * centreOffset(f.def);
			const dx = p.x - f.pos.x;
			const dz = p.z - f.pos.z;
			if (maths.hypot(dx, dz) > reach + r || Math.abs(p.y - f.pos.y - height / 2) > reach + height) continue;
			// (What it falls in the next tick or two counts as there already: it's caught before it's deep.)
			const drop = Math.max(0, -props.velocity(i).y);
			if (falling < 0) falling = drop * DT * 2 * quick;
			at.x = f.pos.x;
			at.z = f.pos.z;
			// Bearing on the top of their head...
			at.y = f.pos.y + height;
			let touching = props.distanceTo(i, at) < r * ON_FIGHTER.crown + ON_FIGHTER.slack + falling;
			// ...or well inside them.
			for (const y of [f.pos.y + r, f.pos.y + height / 2, f.pos.y + height - r]) {
				at.y = y;
				if (props.distanceTo(i, at) < r - ON_FIGHTER.depth) touching = true;
			}
			// ...or coming down on them where they lie: across their legs, say, and nowhere near the middle of them.
			const down = drop > ON_FIGHTER.falling;
			if (!touching && down) touching = fromLying(sim, i, f) < ON_FIGHTER.lying + falling;
			if (!touching) continue;
			on = true;
			awayX += dx;
			awayZ += dz;
			widest = Math.max(widest, r);
		}
		if (!on) continue;
		// Off sideways (a car across its width: the short way), to the side further from them; dead over
		// them, the way it's going already (out of the hands of whoever was carrying it: forward).
		if (maths.hypot(awayX, awayZ) < 0.2) {
			const v = props.velocity(i);
			awayX = v.x;
			awayZ = v.z;
		}
		// The first of these ways it has room to go: across it to that side, or to the other, or along it. (The most
		// room, if none has. A van sent into a lamp post was stopped where it was, over the heads of the two of them.)
		const way = sim.wayRoom;
		let most = -1;
		let fast = 0;
		for (let n = 0; n < 4 && most < 1; n++) {
			const to = n % 2 === 0 ? 1 : -1;
			const far = props.wayOff(i, awayX * to, awayZ * to, side, n > 1) + widest + CUT.clear;
			const room = roomToGo(sim, i, side, far);
			if (room <= most) continue;
			most = room;
			way.x = side.x;
			way.z = side.z;
			fast = (far / ON_FIGHTER.within) * quick;
		}
		if (!again || most > ON_FIGHTER.room) props.giveWay(i, way.x, way.z, fast, ON_FIGHTER.up * quick);
	}
}

/** How much of the way there (0 to 1: `far` metres along the ground) a loose prop can go before something stops it. */
function roomToGo(sim: Works, i: number, way: Readonly<{ x: number; z: number }>, far: number): number {
	const props = sim.props as Props;
	const half = props.half(i);
	const least = props.mass(i) * ON_FIGHTER.stops;
	const hit = sim.world.castShape(
		props.position(i),
		props.lay(i),
		{ x: way.x * far, y: 0, z: way.z * far },
		new RAPIER.Cuboid(half.x - CARRY.skin, half.y - CARRY.skin, half.z - CARRY.skin),
		0,
		1,
		false,
		RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		undefined,
		undefined,
		undefined,
		(c) => {
			// (A wall, a post, or something about as heavy: anything lighter it takes along.)
			if (stopsCarried(sim, c.handle)) return true;
			const other = props.propOf(c.handle);
			return other !== undefined && other !== i && (props.standing(other) || props.mass(other) >= least);
		},
	);
	return hit ? hit.time_of_impact : 1;
}

/**
 * A prop that isn't solid to fighters for now (the parts of a car just cut
 * in two: whoever cut it is in the middle of it as it parts; something
 * that came down on one of them: `offFighters`) becomes solid, like
 * anything else, once both fighters are clear of it.
 */
export function settleHalves(sim: Works): void {
	const props = sim.props;
	if (!props) return;
	for (let i = 0; i < props.count; i++) {
		if (!props.parted(i)) continue;
		let clear = true;
		for (const f of sim.fighters) {
			const r = f.def.radius;
			const top = f.pos.y + 2 * centreOffset(f.def) - r;
			// (Still over their head is not clear of them: solid, it would come down on them again.)
			const p = props.position(i);
			const over = Math.max(top, p.y);
			let gap = Infinity;
			for (const y of [f.pos.y + r, f.pos.y + centreOffset(f.def), top, over]) {
				gap = Math.min(gap, props.distanceTo(i, { x: f.pos.x, y, z: f.pos.z }) - r);
			}
			if (tearing(f) || gap < CUT.clear) clear = false;
			// (Off whoever it was going past, and on its way: it has left them behind.)
			if (props.passing(i) !== f.index || gap <= 0 || props.waiting(i)) continue;
			const v = props.velocity(i);
			if ((p.x - f.pos.x) * v.x + (p.z - f.pos.z) * v.z > 0) props.leaveBehind(i);
		}
		if (clear) props.solidify(i);
	}
}

/** How far a prop is from someone lying down: from the line they lie along, head to foot (on their feet: Infinity). */
function fromLying(sim: Works, i: number, f: Readonly<FighterState>): number {
	const k = f.action.kind;
	if (k !== "knockdown" && k !== "ko" && k !== "getup") return Infinity;
	const props = sim.props as Props;
	const scale = bodyScale(f.def);
	const at = sim.probe;
	at.y = f.pos.y + LYING_AT * scale;
	let least = Infinity;
	// (Every third of a metre or so: nothing heavy enough to matter is narrower.)
	for (let n = -3; n <= 3; n++) {
		const along = (n / 3) * BODY_HALF_LENGTH * scale;
		at.x = f.pos.x + maths.sin(f.facing) * along;
		at.z = f.pos.z + maths.cos(f.facing) * along;
		least = Math.min(least, props.distanceTo(i, at));
	}
	return least;
}

/**
 * A body coming down, or lying where it fell, knocks light loose things
 * (crates, bins, drums, benches) out from under it: there has to be room
 * on the ground for all of it, not just for its capsule.
 */
export function knockAside(sim: Works): void {
	const props = sim.props;
	if (!props) return;
	for (const f of sim.fighters) {
		const k = f.action.kind;
		const falling = k === "launched" && f.vel.y < 0;
		if (!falling && k !== "knockdown" && k !== "ko" && k !== "roll") continue;
		const scale = bodyScale(f.def);
		// The body, laid out along the way it faces: about a metre either side of its middle.
		const reach = BODY_HALF_LENGTH * scale;
		const fx = maths.sin(f.facing);
		const fz = maths.cos(f.facing);
		for (let i = 0; i < props.count; i++) {
			if (!props.light(i)) continue;
			const p = props.position(i);
			const half = props.half(i);
			// (Only what it's about to land among: within a body's height below it, or beside it.)
			if (p.y - half.y > f.pos.y + 1 || p.y + half.y < f.pos.y - 1.8) continue;
			const rx = p.x - f.pos.x;
			const rz = p.z - f.pos.z;
			const along = Math.max(-reach, Math.min(reach, rx * fx + rz * fz));
			const ox = rx - fx * along;
			const oz = rz - fz * along;
			const off = maths.hypot(ox, oz);
			if (off >= maths.hypot(half.x, half.z) + BODY_HALF_WIDTH * scale) continue;
			// Out sideways from the body (or, dead on its line, to one side of it).
			if (off > 1e-3) props.nudge(i, ox / off, oz / off, KNOCK_ASIDE);
			else props.nudge(i, -fz, fx, KNOCK_ASIDE);
		}
	}
}

/**
 * A body knocked flying, or lying where it fell, can't come to rest
 * across a standing post (a lamp post, a traffic light, a hydrant): its
 * capsule fits beside one, but the whole of it lying down doesn't. So it
 * slides off sideways, a little each tick, until all of it is clear.
 * Returns that tick's sideways move, if any.
 */
export function offPosts(sim: Works, f: FighterState): { x: number; z: number } | null {
	const props = sim.props;
	const k = f.action.kind;
	if (!props || (k !== "launched" && k !== "knockdown" && k !== "ko")) return null;
	const scale = bodyScale(f.def);
	const reach = BODY_HALF_LENGTH * scale;
	const fx = maths.sin(f.facing);
	const fz = maths.cos(f.facing);
	for (let i = 0; i < props.count; i++) {
		if (!props.standing(i)) continue;
		const p = props.position(i);
		const half = props.half(i);
		if (p.y - half.y > f.pos.y + 1.2 || p.y + half.y < f.pos.y - 0.5) continue;
		const rx = p.x - f.pos.x;
		const rz = p.z - f.pos.z;
		const along = rx * fx + rz * fz;
		if (Math.abs(along) > reach + half.x) continue;
		const ox = rx - fx * along;
		const oz = rz - fz * along;
		const off = maths.hypot(ox, oz);
		const short = maths.hypot(half.x, half.z) + BODY_HALF_WIDTH * scale - off;
		if (short <= 0) continue;
		const step = Math.min(short, SLIDE_OFF * DT);
		// Away from the post (dead on the body's line: to one side of it).
		return off > 1e-3 ? { x: (-ox / off) * step, z: (-oz / off) * step } : { x: fz * step, z: -fx * step };
	}
	return null;
}
