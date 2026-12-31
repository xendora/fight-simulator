/**
 * What's been thrown, slung or kicked, and the car that drives off: on its way, and whatever it meets.
 */

import { SMASH } from "../../content/city";
import { DAMAGE, units } from "../../content/damage";
import { bodyScale } from "../../content/fighters";
import { DUCK } from "../../content/flow";
import { GETAWAY } from "../../content/getaway";
import { range } from "../../content/power";
import {
	against,
	bulk,
	CATCH,
	canLift,
	LANDS,
	landsAs,
	PLOUGH,
	PROP_SPECS,
	PUNT,
	SLING,
	THROW,
} from "../../content/props";
import { carriedAs, type Quat, turned } from "../../content/swings";
import * as maths from "../../maths";
import { type CombatContext, hurt, outOfTheWay, runBoost } from "../combat";
import { centreOffset, type FighterState, forwardOf, setAction } from "../fighter";
import { chip, guardSays, wearGuard } from "../guard";
import { lob } from "../physics";
import type { Props } from "../props";
import { DT } from "../time";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { emptyHands, saved, takeHold } from "./carrying";
import { solidAlong } from "./lines";
import { propWasHit, smashAt } from "./strikes";

/**
 * What it takes to land something on someone from there at this speed (m/s along the ground): a little ahead of them if
 * they're on the move, in an arc that comes down on `to`, or to that height so far `past` it (metres). (Right on top of
 * them, it goes the way its thrower faces.)
 */
function aim(
	from: Readonly<Vec3>,
	to: Vec3,
	at: Readonly<FighterState>,
	speed: number,
	facing = 0,
	past = 0,
	falling = 1,
): { dir: { x: number; z: number }; vel: Vec3 } {
	const pace = maths.hypot(at.vel.x, at.vel.z);
	if (pace > 0.5) {
		const there = maths.hypot(to.x - from.x, to.z - from.z) / speed;
		const lead = Math.min(THROW.lead, pace * there) / pace;
		to.x += at.vel.x * lead;
		to.z += at.vel.z * lead;
	}
	const d = maths.hypot(to.x - from.x, to.z - from.z);
	const dir =
		d < 0.5 ? { x: maths.sin(facing), z: maths.cos(facing) } : { x: (to.x - from.x) / d, z: (to.z - from.z) / d };
	return { dir, vel: { x: dir.x * speed, y: lob(d + past, to.y - from.y, speed, 1.2, falling), z: dir.z * speed } };
}

/** The turn from one way of lying to another, the short way: about which axis of the world, as long as it's far (radians). */
function turnFrom(a: Readonly<Quat>, b: Readonly<Quat>): Vec3 {
	const q = turned(b, { x: -a.x, y: -a.y, z: -a.z, w: a.w });
	const way = q.w < 0 ? -1 : 1;
	const s = maths.hypot(q.x, q.y, q.z);
	const far = s < 1e-9 ? 0 : ((2 * maths.atan2(s, q.w * way)) / s) * way;
	return { x: q.x * far, y: q.y * far, z: q.z * far };
}

/**
 * Throw the held prop in an arc that comes down on the opponent's chest, or a little ahead of them on the move: at
 * the head, if it's light, and a drum of fuel at their feet. (A cover flies flat; and a motorbike goes along the ground.)
 */
export function throwAt(sim: Works, f: FighterState, opp: FighterState): void {
	const props = sim.props;
	const i = f.holding;
	if (!props || i < 0) return;
	const from = props.position(i);
	const to = { x: opp.pos.x, y: opp.pos.y + centreOffset(opp.def) * 1.1, z: opp.pos.z };
	const { half, mass, throwSpeed, bursts, shield, slung, falls } = PROP_SPECS[props.kind(i)];
	let past = 0;
	if (slung) {
		sling(sim, f, opp, i);
		return;
	}
	if (bursts) {
		// (It goes off on whatever it meets, so that's them or the ground by them. At the head, it was over someone who
		// ducked or stepped back, and off down the street.)
		to.y = opp.pos.y + half.x;
	} else if (mass <= CATCH.mass && !f.holdingPerson) {
		// At the head, with the light things, so that they go over someone who ducks (see CATCH): clear of all of them,
		// to their far side. (It goes over and over as it flies, so it's as deep as it is from corner to corner.)
		const deep = shield ? half.y : maths.hypot(half.y, half.z);
		to.y = Math.max(to.y, opp.pos.y + DUCK.tall * bodyScale(opp.def) + deep + CATCH.clear);
		past = opp.def.radius + deep;
	}
	const { vel } = aim(from, to, opp, throwSpeed, f.facing, past, falls);
	props.release(i, vel, f.index, sim.tick, true);
	emptyHands(f);
	sim.events.push({ type: "propThrow", tick: sim.tick, who: f.index, prop: i });
}

/**
 * Slung down at the street in front of them, to slide on into their legs (see SLING): over onto its side as it goes,
 * and round till it's broadside on.
 */
function sling(sim: Works, f: FighterState, opp: FighterState, i: number): void {
	const props = sim.props as Props;
	const { half, throwSpeed } = PROP_SPECS[props.kind(i)];
	const from = props.position(i);
	const x = opp.pos.x - from.x;
	const z = opp.pos.z - from.z;
	const d = maths.hypot(x, z) || 1;
	const [near, far] = SLING.lands;
	// (Right in front of them, it's at the ground just short of them.)
	const lands = Math.min(Math.max(near, Math.min(far, d * SLING.share)), Math.max(0.5, d - opp.def.radius - half.y));
	const to = { x: from.x + (x / d) * lands, y: f.pos.y + half.x + 0.03, z: from.z + (z / d) * lands };
	const { dir, vel } = aim(from, to, opp, throwSpeed, f.facing);
	// Lying on its side, its length across the way it's going: whichever way over and round is less of a turn.
	const yaw = maths.atan2(dir.x, dir.z);
	const lay = props.lay(i);
	let turn: Vec3 = { x: 0, y: 0, z: 0 };
	let least = Number.POSITIVE_INFINITY;
	for (const over of [1, -1]) {
		for (const round of [1, -1]) {
			const s = Math.SQRT1_2;
			const q = turned(carriedAs("bike", yaw + (round * Math.PI) / 2), { x: 0, y: 0, z: s * over, w: s });
			const by = turnFrom(lay, q);
			const much = maths.hypot(by.x, by.y, by.z);
			if (much < least - 1e-6) {
				least = much;
				turn = by;
			}
		}
	}
	// (All but there as it leaves their hands: what's left of it goes on the way down.)
	const time = Math.max(0.08, lands / throwSpeed);
	props.release(i, vel, f.index, sim.tick, true, { x: turn.x / time, y: turn.y / time, z: turn.z / time });
	emptyHands(f);
	sim.events.push({ type: "propThrow", tick: sim.tick, who: f.index, prop: i });
}

/**
 * Something light lying loose at a fighter's feet, between them and an opponent who's out of reach of a kick (see
 * PUNT): which, how fast they step (m/s) to be behind it as the foot gets there, and where on it that lands. The
 * nearest, if there's more.
 */
export function puntable(
	sim: Works,
	f: FighterState,
	opp: FighterState,
): { prop: number; x: number; z: number; at: Vec3 } | null {
	const props = sim.props;
	const tx = opp.pos.x - f.pos.x;
	const tz = opp.pos.z - f.pos.z;
	const far = maths.hypot(tx, tz);
	if (!props || far < PUNT.clearOf) return null;
	const feet = { x: f.pos.x, y: f.pos.y + 0.3, z: f.pos.z };
	let best = -1;
	let bestD = f.def.radius + PUNT.reach;
	for (let i = 0; i < props.count; i++) {
		if (!props.kickable(i)) continue;
		const d = props.distanceTo(i, feet);
		if (d > bestD) continue;
		const p = props.position(i);
		const x = p.x - f.pos.x;
		const z = p.z - f.pos.z;
		const l = maths.hypot(x, z);
		// (On the way to them, and not past them. Right on top of it, any way will do.)
		if (l > 0.1 && (x * tx + z * tz) / (l * far) < PUNT.toward) continue;
		if (maths.hypot(opp.pos.x - p.x, opp.pos.z - p.z) < 0.6) continue;
		best = i;
		bestD = d;
	}
	if (best < 0) return null;
	// To the far side of it from them.
	const p = props.position(best);
	const ax = opp.pos.x - p.x;
	const az = opp.pos.z - p.z;
	const a = maths.hypot(ax, az) || 1;
	const out = reachOf(sim, best, -ax / a, -az / a) + f.def.radius + PUNT.near;
	const sx = p.x - (ax / a) * out - f.pos.x;
	const sz = p.z - (az / a) * out - f.pos.z;
	const speed = Math.min(1, (PUNT.step * PUNT.at * DT) / (maths.hypot(sx, sz) || 1)) / (PUNT.at * DT);
	const x = sx * speed;
	const z = sz * speed;
	const foot = { x: f.pos.x + x * PUNT.at * DT, y: f.pos.y + 0.24 * bodyScale(f.def), z: f.pos.z + z * PUNT.at * DT };
	return { prop: best, x, z, at: props.nearest(best, foot) };
}

/** How far a prop reaches from its middle along the ground, that way (a unit vector). */
function reachOf(sim: Works, i: number, x: number, z: number): number {
	const props = sim.props as Props;
	const p = props.position(i);
	const far = props.nearest(i, { x: p.x + x * 5, y: p.y, z: p.z + z * 5 });
	return maths.hypot(far.x - p.x, far.z - p.z);
}

/** Kick what's at their feet at the opponent (see PUNT): a shot at the middle of them, a little ahead of them on the move. */
export function punt(sim: Works, f: FighterState, opp: FighterState, i: number): void {
	const props = sim.props;
	if (!props || i < 0 || !props.kickable(i)) return;
	const feet = { x: f.pos.x, y: f.pos.y + 0.3, z: f.pos.z };
	// (It has gone from there, or they never got to it.)
	if (props.distanceTo(i, feet) > f.def.radius + PUNT.reach) return;
	const from = props.position(i);
	const speed = PROP_SPECS[props.kind(i)].throwSpeed * PUNT.speed * runBoost(f.action.runUp ?? 0).knockback;
	const to = { x: opp.pos.x, y: opp.pos.y + PUNT.high * 2 * centreOffset(opp.def), z: opp.pos.z };
	const { dir, vel } = aim(from, to, opp, speed);
	f.action.connected = true;
	f.hitStop = PUNT.freeze;
	// (End over end.)
	const spin = { x: dir.z * 7, y: 1.5, z: -dir.x * 7 };
	props.kick(i, vel, spin, f.index, sim.tick + PUNT.freeze + 1, PUNT.force);
	sim.events.push({ type: "propThrow", tick: sim.tick, who: f.index, prop: i, kicked: true });
}

/** The car that's fleeing, if there is one (see GETAWAY): on its way, and into whichever of the two of them is in it. */
export function drives(sim: Works, ctx: CombatContext): void {
	const g = sim.getaway;
	const { props, crowd } = sim;
	if (!g || !props || !crowd) return;
	g.step(sim.tick, sim.fighters, sim.events);
	props.driven = g.hits ? g.car : -1;
	props.drivenFrom = g.left;
	crowd.coming = null;
	if (!g.running) return;
	const i = g.car;
	const at = props.position(i);
	const half = props.half(i);
	const yaw = props.yaw(i);
	const dirX = maths.sin(yaw);
	const dirZ = maths.cos(yaw);
	crowd.coming = { x: at.x + dirX * half.z, z: at.z + dirZ * half.z, dirX, dirZ, half: half.x };
	if (!g.hits) return;
	const v = props.velocity(i);
	const speed = maths.hypot(v.x, v.z);
	for (const f of sim.fighters) {
		// (Along the side of it, it's only a car going by: it's what's in front of it that it runs into.)
		const ahead = (f.pos.x - at.x) * dirX + (f.pos.z - at.z) * dirZ;
		if (f.koed || ahead < half.z * 0.6 || g.carries(f.pos)) continue;
		const on = comesOnto(sim, i, f, v, 2 * centreOffset(f.def));
		if (on === null) continue;
		// (Nothing touches them just now, or they're down, and there's no stopping any more: it goes on by.)
		if (outOfTheWay(f)) {
			props.letBy(i);
			continue;
		}
		if (!meetMissile(sim, i, f, v, on * DT, speed, ctx))
			missileHit(sim, i, f, null, v, on * DT, speed, ctx, GETAWAY.hits.share);
		props.driven = -1;
		crowd.coming = null;
		g.stop(sim.tick, sim.events);
		return;
	}
}

/**
 * Thrown props in flight: they hit the opponent (or are blocked, or
 * dodged), smash into buildings, and stop being dangerous once they slow.
 */
export function missiles(sim: Works, ctx: CombatContext): void {
	const props = sim.props;
	if (!props) return;
	props.goOn(sim.tick);
	for (let i = 0; i < props.count; i++) {
		bores(sim, i);
		carriesAlong(sim, i);
		const by = props.thrownBy(i);
		// (Kicked, it's held on the foot for a moment first.)
		if (by < 0 || !props.present(i) || props.waiting(i)) continue;
		const v = props.velocity(i);
		const speed = maths.hypot(v.x, v.y, v.z);
		const age = sim.tick - props.thrownAt(i);
		if (age > THROW.deadlyFrames || (age > 6 && speed < THROW.deadlySpeed)) {
			props.spent(i);
			continue;
		}
		// Into a building: it smashes through, a little slower.
		if (speed >= SMASH.breakSpeed && props.mass(i) < PLOUGH.mass) {
			const now = props.position(i);
			const ahead = { x: now.x + v.x * DT * 3, y: now.y + v.y * DT * 3, z: now.z + v.z * DT * 3 };
			const mass = props.mass(i);
			const post = { outright: mass >= SMASH.postHolds.mass, same: props.thrownAt(i) * props.count + i };
			smashAt(sim, ahead, v, speed * Math.min(1, mass / 300 + 0.6), by === 0 ? 0 : 1, undefined, undefined, post);
		}
		const victim = sim.fighters[1 - by] as FighterState;
		const thrower = sim.fighters[by] as FighterState;
		if (outOfTheWay(victim)) continue;
		if (props.goingPast(i)) continue;
		const tall = 2 * centreOffset(victim.def);
		const on = comesOnto(sim, i, victim, v, tall);
		if (on === null) continue;
		// Ducked: does it go over them? (By its own shape, turned as it is.)
		const { kind, frame } = victim.action;
		const low = kind === "duck" && frame >= DUCK.low[0] && frame < DUCK.low[1];
		if (low && comesOnto(sim, i, victim, v, DUCK.tall * bodyScale(victim.def)) === null) {
			// (To the physics they're as tall as ever: it's solid to nobody while it's over them. And it hasn't missed
			// them till most of it has gone by: coming up into it, or it coming down on their back, it's hit them.)
			props.letBy(i);
			const at = props.position(i);
			if ((at.x - victim.pos.x) * v.x + (at.z - victim.pos.z) * v.z < 0) continue;
			props.goPast(i, victim.index);
			ctx.events.push({
				type: "slip",
				tick: ctx.tick,
				attacker: thrower.index,
				who: victim.index,
				move: "thrownProp",
				point: { x: victim.pos.x, y: at.y - props.half(i).y, z: victim.pos.z },
			});
			continue;
		}
		if (!meetMissile(sim, i, victim, v, on * DT, speed, ctx))
			missileHit(sim, i, victim, thrower, v, on * DT, speed, ctx);
	}
}

/**
 * A car on its way into a building goes through the front of it, and is slowed by what it takes with it (see PLOUGH):
 * thrown, and for as long as it's going fast enough, whoever it has hit on the way. (It goes by its nose. By its middle,
 * two metres behind that, it had hit the wall and been stopped by it before there was anything to break.)
 */
function bores(sim: Works, i: number): void {
	const props = sim.props as Props;
	const by = props.ploughing(i);
	if (by < 0 || !sim.destruction) return;
	const v = props.velocity(i);
	const speed = maths.hypot(v.x, v.y, v.z);
	const along = maths.hypot(v.x, v.z);
	if (along * PLOUGH.throws < SMASH.breakSpeed) return;
	const x = v.x / along;
	const z = v.z / along;
	const at = props.position(i);
	const nose = reachOf(sim, i, x, z);
	const wide = (reachOf(sim, i, -z, x) + reachOf(sim, i, z, -x)) / 2;
	const tall = props.top(i) - at.y;
	// (To its corners. And a storey's floor that's in its way goes as well, but not one it's only over: `level`.)
	const hole = Math.min(props.half(i).z, maths.hypot(tall, wide)) + PLOUGH.hole;
	// (The middle of the hole is as far behind its nose as the hole is deep: so what's by its sides goes too.)
	const on = Math.max(0, nose - hole) + along * DT * PLOUGH.ahead;
	const point = { x: at.x + x * on, y: at.y + v.y * DT * PLOUGH.ahead, z: at.z + z * on };
	const post = { outright: true, same: props.thrownAt(i) * props.count + i, level: tall };
	const broke = smashAt(sim, point, v, speed * PLOUGH.throws, by === 0 ? 0 : 1, undefined, hole, post);
	const mass = props.mass(i);
	if (broke > 0) props.slowed(i, mass / (mass + broke * PLOUGH.chunk));
}

/**
 * Whoever a car has hit goes along on the front of it till it has slowed (see PLOUGH): it's as fast as they are, and
 * once it had caught them up it was solid to nothing of theirs, and sent off sideways round them like a toy.
 */
function carriesAlong(sim: Works, i: number): void {
	const props = sim.props as Props;
	if (props.ploughing(i) < 0 || props.thrownBy(i) >= 0) return;
	const v = props.velocity(i);
	const speed = maths.hypot(v.x, v.z);
	const { from, within, before } = PLOUGH.carries;
	if (speed < from) return;
	const x = v.x / speed;
	const z = v.z / speed;
	const at = props.position(i);
	for (const f of sim.fighters) {
		const { kind, rocket } = f.action;
		if ((kind !== "launched" && kind !== "knockdown" && kind !== "ko") || rocket || f.hitStop > 0) continue;
		if ((f.pos.x - at.x) * x + (f.pos.z - at.z) * z <= 0) continue;
		if (comesOnto(sim, i, f, { x: v.x * within, y: 0, z: v.z * within }, 2 * centreOffset(f.def)) === null) continue;
		const more = speed * before - (f.vel.x * x + f.vel.z * z);
		if (more <= 0) continue;
		f.vel.x += x * more;
		f.vel.z += z * more;
	}
}

/**
 * A guard pressed just as it gets there (see CATCH): something light is caught, and what's too heavy for that is
 * turned aside. False if it wasn't met so, and hits them (or their guard).
 */
function meetMissile(
	sim: Works,
	i: number,
	f: FighterState,
	v: Vec3,
	on: number,
	speed: number,
	ctx: CombatContext,
): boolean {
	const props = sim.props as Props;
	const a = f.action;
	const guarding = a.kind === "guard" || a.kind === "blockstun" || a.kind === "hitstun";
	const len = maths.hypot(v.x, v.z) || 1;
	const dir = { x: v.x / len, z: v.z / len };
	const facing = forwardOf(f);
	if (!guarding || !a.parryOk || !f.grounded || -(dir.x * facing.x + dir.z * facing.z) <= 0.17) return false;
	const kind = props.kind(i);
	const reeling = a.kind === "hitstun";
	const strength = bulk(kind);
	const at = props.position(i);
	const chest = { x: f.pos.x, y: f.pos.y + 1.4 * centreOffset(f.def), z: f.pos.z };
	const point = props.nearest(i, chest);
	point.x += v.x * on;
	point.z += v.z * on;
	if (props.mass(i) <= CATCH.mass && canLift(kind, f.def)) {
		const lay = props.lay(i);
		takeHold(sim, f, i, lay, f.facing);
		setAction(f, "lift", CATCH.take);
		f.action.caught = { x: at.x + v.x * on, y: at.y + v.y * on, z: at.z + v.z * on, lay };
		f.buffer = null;
		f.vel.x = dir.x * CATCH.give;
		f.vel.z = dir.z * CATCH.give;
		f.hitStop = CATCH.freeze;
		ctx.events.push({ type: "catch", tick: ctx.tick, who: f.index, prop: i, point, strength });
		saved(sim, props.personOf(i), f.index, "caught");
		return true;
	}
	// Too heavy: off to the side it's already more to (or, dead ahead, the side with more room).
	const off = (at.x - f.pos.x) * -dir.z + (at.z - f.pos.z) * dir.x;
	const room = (s: number) => solidAlong(sim, f.pos, -dir.z * s, dir.x * s, 6);
	const side = Math.abs(off) > 0.15 ? Math.sign(off) : room(1) >= room(-1) ? 1 : -1;
	const across = Math.max(CATCH.least, speed * CATCH.across) * side;
	const still = len * CATCH.on;
	const stop = Math.round(range(CATCH.held, strength));
	const after = { x: -dir.z * across + dir.x * still, y: CATCH.up, z: dir.x * across + dir.z * still };
	props.struck(i, on, after, ctx.tick + stop + 1);
	props.goPast(i, f.index);
	if (a.kind !== "guard") setAction(f, "guard");
	f.action.connected = true;
	f.action.parryOk = false;
	f.vel.x = dir.x * still;
	f.vel.z = dir.z * still;
	f.hitStop = stop;
	ctx.events.push({
		type: "parry",
		tick: ctx.tick,
		attacker: (1 - f.index) as 0 | 1,
		victim: f.index,
		move: "thrownProp",
		point,
		strength,
		reeling,
	});
	return true;
}

/**
 * What the physics step brought loose things up against (see LANDS). Anything that comes down makes itself heard,
 * and the ground takes it. Something thrown does to whatever else it meets a good part of what it'd do to a
 * person, once each: a car dents another, a post snaps, a petrol pump goes up. And it's worn by it itself: a drum of
 * fuel bursts on the first thing in its way.
 */
export function propsMeet(sim: Works): void {
	const props = sim.props;
	if (!props) return;
	const way = sim.jolt;
	for (let i = 0; i < props.count; i++) {
		const lost = props.jolted(i, way);
		const threw = props.threw(i);
		const flying = threw >= 0 && props.wentAt(i) >= LANDS.from;
		if (props.personOf(i) >= 0) {
			props.bumped(i, lost);
			continue;
		}
		if (lost < LANDS.from && !flying) continue;
		const by = threw < 0 ? null : (threw as 0 | 1);
		let wall = false;
		if (flying && by !== null) {
			for (const handle of upAgainst(sim, i)) {
				const j = props.propOf(handle);
				if (j === undefined) wall ||= sim.arenaWalls.has(handle);
				else if (props.present(j) && props.meets(i, j)) propMeets(sim, i, j, by);
			}
		}
		if (lost >= LANDS.from && by !== null && props.ploughing(i) >= 0) throughThem(sim, i, by);
		if (lost < LANDS.from || !props.present(i)) continue;
		const kind = props.kind(i);
		const spec = PROP_SPECS[kind];
		const hard = Math.min(1, (lost - LANDS.from) / (LANDS.hard - LANDS.from));
		const strength = landsAs(kind, hard);
		// (What it met is the way it was pushed from.)
		const point = props.foremost(i, { x: -way.x, y: -way.y, z: -way.z });
		const down = way.y > 0.6;
		if (down) {
			if (props.lands(i, sim.tick, LANDS.rest))
				sim.events.push({ type: "propLand", tick: sim.tick, prop: i, point, strength, by });
		} else if (wall) {
			const l = maths.hypot(way.x, way.z) || 1;
			const normal = { x: way.x / l, y: 0, z: way.z / l };
			sim.events.push({ type: "wallCrack", tick: sim.tick, point, normal, strength });
		}
		if (!flying || by === null || props.broken(i)) continue;
		const hit = props.hit(i, point, { x: 0, y: 0, z: 0 }, spec.bursts ? spec.health : units(LANDS.wear * hard));
		if (hit.broke || !down) propWasHit(sim, i, point, strength, hit, by);
	}
}

/**
 * Somebody caught between a thrown car and another thing doesn't keep the one from the other: its weight goes through
 * them. (Pinned against a parked car, they stopped the one coming at them dead, and the other hardly stirred.)
 */
function throughThem(sim: Works, i: number, by: 0 | 1): void {
	const props = sim.props as Props;
	const { x, z } = props.wentWay(i, { x: 0, y: 0, z: 0 });
	for (const f of sim.fighters) {
		const { kind } = f.action;
		if (kind !== "launched" && kind !== "knockdown" && kind !== "ko") continue;
		const near = f.def.radius + PLOUGH.pinned;
		const chest = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
		if (props.distanceTo(i, chest) > near) continue;
		for (let j = 0; j < props.count; j++) {
			if (j === i || !props.pushed(j) || props.distanceTo(j, chest) > near) continue;
			const at = props.position(j);
			if ((at.x - chest.x) * x + (at.z - chest.z) * z > 0 && props.meets(i, j)) propMeets(sim, i, j, by);
		}
	}
}

/** Something thrown has met another thing in the street. */
function propMeets(sim: Works, i: number, j: number, by: 0 | 1): void {
	const props = sim.props as Props;
	const spec = PROP_SPECS[props.kind(i)];
	const thrower = sim.fighters[by] as FighterState;
	const fast = range(THROW.speedFactor, Math.min(1, props.wentAt(i) / spec.throwSpeed));
	const point = props.nearest(j, props.position(i));
	// (The physics has already had the one shove the other, but not what's planted in the ground: it goes with it as it snaps.)
	const to = props.position(j);
	const from = props.position(i);
	const l = maths.hypot(to.x - from.x, to.z - from.z) || 1;
	const push = props.standing(j) ? Math.min(props.mass(i), props.mass(j)) * spec.throwSpeed * 0.5 : 0;
	const shove = { x: ((to.x - from.x) / l) * push, y: 0, z: ((to.z - from.z) / l) * push };
	const does = against(props.kind(i));
	const hit = props.hit(j, point, shove, units(does) * fast * thrower.def.power * props.force(i));
	const ram = props.ploughing(i) >= 0;
	if (ram) ploughs(sim, i, j, point, hit.broke);
	propWasHit(sim, j, point, Math.min(1, does / 1.75), hit, by, undefined, ram);
}

/**
 * A car has hit something else in the street, and weighs what it weighs (see PLOUGH). What breaks it goes through. What
 * doesn't, it takes with it: they go on together, at what's left between the two of them, the other slewed round.
 */
function ploughs(sim: Works, i: number, j: number, point: Readonly<Vec3>, broke: boolean): void {
	const props = sim.props as Props;
	const mass = props.mass(i);
	const other = props.mass(j);
	const share = mass / (mass + other);
	if (broke && mass >= PLOUGH.over * other) props.carriesOn(i, share);
	const way = props.wentWay(i, { x: 0, y: 0, z: 0 });
	const speed = maths.hypot(way.x, way.z);
	if (speed < LANDS.from || !props.pushed(j)) return;
	const x = way.x / speed;
	const z = way.z / speed;
	if (!broke) props.carriesOn(i, share);
	props.nudge(j, x, z, speed * share);
	const at = props.position(j);
	const { x: hx, z: hz } = props.half(j);
	const off = (point.z - at.z) * x - (point.x - at.x) * z;
	props.slew(j, ((off * speed * share * 3) / (hx * hx + hz * hz)) * PLOUGH.slews);
}

/** What a prop is touching, as the physics step left it (its colliders). */
function upAgainst(sim: Works, i: number): number[] {
	const own = sim.props?.colliderOf(i);
	if (!own) return [];
	const near: (typeof own)[] = [];
	// (What has broken since the step is still among them, as nothing at all.)
	sim.world.contactPairsWith(own, (other: typeof own | null) => {
		if (other) near.push(other);
	});
	const touching: number[] = [];
	for (const other of near) {
		let on = false;
		sim.world.contactPair(own, other, (m) => {
			for (let k = 0; k < m.numContacts(); k++) on ||= m.contactDist(k) < 0.02;
		});
		if (on) touching.push(other.handle);
	}
	return touching;
}

/**
 * Does a prop in flight come up against a fighter this tick? Its own shape, going and turning as it is, against
 * their body where the tick leaves them: found before the physics step, which would have it bounce off them first.
 * Answers how far it has gone from where it began the tick when it touches them (0 to 1 ticks' travel; less than 0
 * if they've run onto it), or null if it doesn't. (`tall`: how tall they are just now.)
 */
function comesOnto(sim: Works, i: number, f: FighterState, v: Readonly<Vec3>, tall: number): number | null {
	const props = sim.props as Props;
	const r = f.def.radius + THROW.touch;
	const low = f.pos.y + f.def.radius;
	const high = f.pos.y + tall - f.def.radius;
	const half = props.half(i);
	const p = props.position(i);
	const most = maths.hypot(half.x, half.y, half.z) + (high - low) / 2 + r + maths.hypot(v.x, v.y, v.z) * DT;
	if (maths.hypot(p.x - f.pos.x, p.y - (low + high) / 2, p.z - f.pos.z) > most) return null;
	const w = props.spin(i);
	const turned = sim.probe;
	const touching = (k: number): boolean => {
		// (Its shape is known as it was at the start of the tick: rather than move and turn it on, a place on them is
		// moved and turned back.)
		const away = (y: number): number => {
			const x = f.pos.x - v.x * DT * k - p.x;
			const up = y - v.y * DT * k - p.y;
			const z = f.pos.z - v.z * DT * k - p.z;
			turned.x = p.x + x - (w.y * z - w.z * up) * DT * k;
			turned.y = p.y + up - (w.z * x - w.x * z) * DT * k;
			turned.z = p.z + z - (w.x * up - w.y * x) * DT * k;
			return props.distanceTo(i, turned);
		};
		// The nearest it comes to the line up the middle of them. (It's convex: one place is nearest, found by thirds.)
		let from = low;
		let to = high;
		for (let n = 0; n < 10; n++) {
			const third = (to - from) / 3;
			const a = away(from + third);
			const b = away(to - third);
			if (Math.min(a, b) <= r) return true;
			if (a < b) to -= third;
			else from += third;
		}
		return false;
	};
	let clear = -1;
	let on = 0;
	if (touching(0)) {
		// (Well inside it already, whichever way it came: it's left where it is.)
		if (touching(clear)) return 0;
	} else {
		for (on = 0.25; on <= 1 && !touching(on); on += 0.25);
		if (on > 1) return null;
		clear = on - 0.25;
	}
	for (let n = 0; n < 6; n++) {
		const mid = (clear + on) / 2;
		if (touching(mid)) on = mid;
		else clear = mid;
	}
	return clear;
}

/**
 * Something thrown hits a fighter, `on` seconds' travel from where it began the tick. (Or a car nobody threw, on its
 * way down the street: then it's nobody's doing, and does this `share` of it.)
 */
function missileHit(
	sim: Works,
	i: number,
	victim: FighterState,
	thrower: FighterState | null,
	v: Vec3,
	on: number,
	speed: number,
	ctx: CombatContext,
	share = 1,
): void {
	const props = sim.props as Props;
	const other = (1 - victim.index) as 0 | 1;
	const doing = thrower ? {} : { by: null };
	const kind = props.kind(i);
	const spec = PROP_SPECS[kind];
	const k = Math.min(1, speed / spec.throwSpeed);
	const force = share * (thrower?.def.power ?? 1) * props.force(i);
	const damage = units(spec.weight) * range(THROW.speedFactor, k) * force;
	const len = maths.hypot(v.x, v.z) || 1;
	const dir = { x: v.x / len, z: v.z / len };
	// Where it touches them: its nearest point to their chest.
	const moved = { x: v.x * on, y: v.y * on, z: v.z * on };
	// They go the way it's going. (Past them already, it has caught them from above as it went over: they're knocked
	// back off it, not on after it.)
	const at = props.position(i);
	const backX = victim.pos.x - at.x - moved.x;
	const backZ = victim.pos.z - at.z - moved.z;
	const back = maths.hypot(backX, backZ);
	if (back > 0.1 && backX * dir.x + backZ * dir.z < 0) {
		dir.x = backX / back;
		dir.z = backZ / back;
	}
	const chest = victim.pos.y + 1.4 * centreOffset(victim.def);
	const point = props.nearest(i, { x: victim.pos.x - moved.x, y: chest - moved.y, z: victim.pos.z - moved.z });
	point.x += moved.x;
	point.y += moved.y;
	point.z += moved.z;
	const strength = Math.min(1, spec.weight / 2.5);
	const facing = forwardOf(victim);
	const front = -(dir.x * facing.x + dir.z * facing.z) > 0.17;
	const guarded = front && victim.grounded && (victim.action.kind === "guard" || victim.action.kind === "blockstun");
	// Both are held on the contact. Then something light springs back off them, and something heavy goes on through.
	const mass = props.mass(i);
	const theirs = THROW.stand * (guarded ? THROW.braced : 1);
	const weighs = (mass * mass) / (mass * mass + theirs * theirs);
	victim.hitStop = Math.round(range(THROW.held, weighs));
	// (With somebody at the wheel, they've their foot on the brake.)
	const keeps = (weighs * (THROW.roll + THROW.bounce) - THROW.bounce) * (thrower ? 1 : GETAWAY.hits.brakes);
	// (Not straight back, but off to the side of them it's on: whoever threw it is coming in after it.)
	const side = (at.x - victim.pos.x) * dir.z - (at.z - victim.pos.z) * dir.x < 0 ? -1 : 1;
	const [c, s] = keeps < 0 ? [maths.cos(THROW.aside), maths.sin(THROW.aside) * side] : [1, 0];
	const after = {
		x: (v.x * c - v.z * s) * keeps,
		y: THROW.hop * (1 - weighs),
		z: (v.z * c + v.x * s) * keeps,
	};
	props.struck(i, on, after, ctx.tick + victim.hitStop + 1, Math.max(THROW.spin, keeps));
	if (guarded) {
		// Blocked: some gets through, and a shove.
		chip(victim, damage * DAMAGE.chip * (ctx.damageScale ?? 1));
		setAction(victim, "blockstun", 16);
		const back = range(THROW.shove, weighs);
		victim.vel.x = dir.x * back;
		victim.vel.z = dir.z * back;
		wearGuard(victim, damage / units(1), ctx.tick);
		ctx.events.push({
			type: "block",
			tick: ctx.tick,
			attacker: other,
			victim: victim.index,
			move: "thrownProp",
			point,
			strength,
			...guardSays(victim),
		});
		return;
	}
	const dealt = hurt(victim, damage, ctx);
	const heavy = mass > CATCH.mass && spec.stuns === undefined;
	if (spec.stuns !== undefined && victim.hp > 0 && victim.grounded) {
		// Hit by a body: left dazed where they stand.
		setAction(victim, "stunned", spec.stuns);
		victim.vel.x = (dir.x * 2) / victim.def.weight;
		victim.vel.z = (dir.z * 2) / victim.def.weight;
	} else if (victim.hp <= 0 || heavy || spec.stuns !== undefined) {
		// (Sent off ahead of it: the heavier it is, the faster.)
		const away = Math.max(THROW.least, len * weighs * THROW.off) / victim.def.weight;
		setAction(victim, "launched");
		victim.vel.x = dir.x * away;
		victim.vel.z = dir.z * away;
		victim.vel.y = range(THROW.up, weighs) / victim.def.weight;
		victim.grounded = false;
	} else {
		const from = thrower?.pos ?? at;
		const off = maths.hypot(victim.pos.x - from.x, victim.pos.z - from.z);
		const far = Math.min(1, Math.max(0, (off - THROW.from[0]) / (THROW.from[1] - THROW.from[0])));
		setAction(victim, "hitstun", Math.round(range(THROW.stagger, far)));
		victim.vel.x = (dir.x * 4) / victim.def.weight;
		victim.vel.z = (dir.z * 4) / victim.def.weight;
	}
	if (victim.hp <= 0) {
		victim.koed = true;
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: victim.index, winner: other });
	}
	victim.lastHit = {
		tick: ctx.tick,
		dirX: dir.x,
		dirZ: dir.z,
		strength,
		height: point.y - victim.pos.y,
		blocked: false,
		...doing,
	};
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: other,
		victim: victim.index,
		...doing,
		move: "thrownProp",
		damage: dealt,
		counter: false,
		launch: heavy,
		combo: victim.comboHits,
		comboDamage: victim.comboDamage,
		point,
		strength,
	});
	// Light things break on the hit; heavy ones dent.
	const hit = props.hit(i, point, { x: 0, y: 0, z: 0 }, units(spec.breaks === "smash" ? 1.5 : 0.75));
	propWasHit(sim, i, point, strength, hit, thrower ? thrower.index : null, undefined, !guarded && mass >= PLOUGH.mass);
}
