/**
 * Somebody's body going into things: flung into a building, a wall or a car, hurled through a row of them, or tearing
 * through by themselves.
 */

import { SMASH } from "../../content/city";
import { units } from "../../content/damage";
import { bodyScale } from "../../content/fighters";
import { SUPER_HURL, WALL_BACK, WALL_HIT } from "../../content/grabs";
import { CUT, range, TEAR } from "../../content/power";
import { PROP_SPECS } from "../../content/props";
import * as maths from "../../maths";
import { type CombatContext, hurt, plungeThrough } from "../combat";
import { centreOffset, type FighterState, movedBy, sentBy, setAction } from "../fighter";
import { rocketHit } from "../grab";
import { tearing } from "../tear";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { solidAlong } from "./lines";
import type { ChunkHit, Collided } from "./moving";
import { propWasHit, smashAt } from "./strikes";

/** A fighter's mass for shoving things, kg (times their weight). */
const FIGHTER_MASS = 90;
/** Share of a flung body's momentum that goes into the prop it hits. */
const PROP_SHOVE = 2;

/**
 * A fighter who ran into building chunks this tick: flying fast into one
 * breaks through (keeping some speed) and, if they were sent flying,
 * hurts; slamming into one a little slower just hurts.
 */
export function hitBuildings(sim: Works, f: FighterState, m: Collided, vel: Vec3, ctx: CombatContext): void {
	const hits = m.hits;
	const rocket = f.action.kind === "launched" && f.action.rocket === true;
	if (hits.length === 0) {
		// A super hurl stopped dead by something that isn't on record: that's the end of it all the same.
		const asked = maths.hypot(m.asked.x, m.asked.z);
		if (rocket && f.action.frame >= SUPER_HURL.ramp && maths.hypot(m.moved.x, m.moved.z) < asked * 0.3) {
			const dir = { x: f.action.dirX ?? 0, z: f.action.dirZ ?? 0 };
			const r = f.def.radius;
			const point = { x: f.pos.x + dir.x * r, y: f.pos.y + centreOffset(f.def), z: f.pos.z + dir.z * r };
			hitWall(sim, f, { point, normal: { x: -dir.x, y: 0, z: -dir.z }, wall: true }, 0, ctx);
		}
		return;
	}
	// The hardest hit: speed straight into the face of what was hit.
	let best: ChunkHit | null = null;
	let into = 0;
	for (const h of hits) {
		const s = -(vel.x * h.normal.x + vel.y * h.normal.y + vel.z * h.normal.z);
		// (A floor is ground to land on, like the street: only coming down on it very hard is a hit at all.)
		if (h.floor && s < SMASH.floorSpeed) continue;
		if (s > into) {
			into = s;
			best = h;
		}
	}
	if (!best) return;
	if (best.wall) {
		hitWall(sim, f, best, into, ctx);
		return;
	}
	// Flying, or skidding along the floor after a hard knock.
	const skidding = (f.action.kind === "knockdown" || f.action.kind === "ko") && maths.hypot(vel.x, vel.z) > 1;
	const thrown = f.action.kind === "launched" || skidding;
	const flying = thrown || f.action.kind === "pounce" || (f.action.kind === "stomp" && f.action.plunging);
	let broke = 0;
	let cracked = false;
	// One slam per flight: a car shoved along by the body doesn't get hit again and again.
	const fresh = !f.action.slammed;
	if (best.prop !== undefined) {
		// A prop: dented or snapped and shoved by the body's momentum; the body stops.
		if (flying && fresh && into >= SMASH.slamSpeed && slamProp(sim, best.prop, best.point, vel, into, f)) {
			// It gave way (a post snapped, a crate burst): on through it, a little slower, like a wall.
			f.vel.x = vel.x * SMASH.throughKeeps;
			f.vel.y = vel.y * SMASH.throughKeeps;
			f.vel.z = vel.z * SMASH.throughKeeps;
		}
	} else if (flying && into >= SMASH.breakSpeed) {
		broke = smashAt(sim, best.point, vel, into, movedBy(f), f.index);
		cracked = sim.destruction?.cracks === true;
	}
	if (broke > 0) {
		// Through the wall: carry on, a little slower. (Through a floor: a good deal slower.)
		const keeps = best.floor ? SMASH.floorKeeps : SMASH.throughKeeps;
		f.vel.x = vel.x * keeps;
		f.vel.y = vel.y * keeps;
		f.vel.z = vel.z * keeps;
		f.grounded = false;
		plungeThrough(f.action);
	}
	if (thrown && fresh && into >= SMASH.slamSpeed && !f.koed) {
		f.action.slammed = true;
		const k = Math.min(1, (into - SMASH.slamSpeed) / (SMASH.fullSpeed - SMASH.slamSpeed));
		if (broke === 0) flatten(sim, f, best, k);
		const damage = hurt(f, units(SMASH.slamDamage[0] + (SMASH.slamDamage[1] - SMASH.slamDamage[0]) * k), ctx);
		if (f.hp <= 0) {
			f.koed = true;
			ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: (1 - f.index) as 0 | 1 });
		}
		ctx.events.push({
			type: "hit",
			tick: ctx.tick,
			attacker: (1 - f.index) as 0 | 1,
			victim: f.index,
			by: sentBy(f),
			move: "wallSlam",
			damage,
			counter: false,
			launch: true,
			combo: f.comboHits,
			comboDamage: f.comboDamage,
			point: { ...best.point },
			strength: Math.min(1, 0.3 + k),
		});
		// One that held sends them back, a car's side too; or a building's wall leaves them as dazed as any other.
		// (Into a live junction box, it's that which has them now: see `shock`.)
		if (broke > 0 || sim.inTheBox === f.index) return;
		if (!backOff(sim, f, best.point, ctx) && best.prop === undefined) daze(f, k, ctx);
	}
	// (One that cracked has said so: see `smashAt`.)
	if (broke === 0 && !cracked && thrown && into >= SMASH.slamSpeed && best.prop === undefined) {
		const strength = Math.min(1, into / SMASH.fullSpeed);
		ctx.events.push({
			type: "smash",
			tick: ctx.tick,
			point: { ...best.point },
			strength,
			chunks: 0,
			made: sim.destruction?.madeAt(best.point) ?? "concrete",
			glass: false,
			by: sentBy(f),
			through: f.index,
		});
	}
}

/**
 * A body flung into one of the arena's own walls (or blocks), which never
 * break: it hurts by the speed, cracks the wall, and leaves them dazed. A
 * super hurl ends here, with its heaviest blow.
 */
function hitWall(sim: Works, f: FighterState, hit: ChunkHit, into: number, ctx: CombatContext): void {
	const a = f.action;
	const other = sim.fighters[1 - f.index] as FighterState;
	if (a.kind === "launched" && a.rocket) {
		a.rocket = false;
		a.slammed = true;
		f.vel.x = 0;
		f.vel.y = 0;
		f.vel.z = 0;
		rocketHit(f, SUPER_HURL.damage.end * other.def.power, { ...hit.point }, 1, ctx);
		f.hitStop = SUPER_HURL.hitStop;
		flatten(sim, f, hit, 1);
		ctx.events.push({
			type: "wallCrack",
			tick: ctx.tick,
			point: { ...hit.point },
			normal: { ...hit.normal },
			strength: 1,
		});
		daze(f, 1, ctx);
		return;
	}
	const skidding = (a.kind === "knockdown" || a.kind === "ko") && maths.hypot(f.vel.x, f.vel.z) > 1;
	// (Only a wall's face: coming down on top of a block is a landing.)
	if (Math.abs(hit.normal.y) > 0.5 || into < SMASH.slamSpeed || a.slammed) return;
	if (a.kind !== "launched" && !skidding) return;
	a.slammed = true;
	const k = Math.min(1, (into - SMASH.slamSpeed) / (SMASH.fullSpeed - SMASH.slamSpeed));
	flatten(sim, f, hit, k);
	ctx.events.push({
		type: "wallCrack",
		tick: ctx.tick,
		point: { ...hit.point },
		normal: { ...hit.normal },
		strength: 0.35 + 0.65 * k,
	});
	if (f.koed) return;
	const damage = hurt(f, units(SMASH.slamDamage[0] + (SMASH.slamDamage[1] - SMASH.slamDamage[0]) * k), ctx);
	if (f.hp <= 0) {
		f.koed = true;
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: other.index });
	}
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: other.index,
		victim: f.index,
		by: sentBy(f),
		move: "wallSlam",
		damage,
		counter: false,
		launch: true,
		combo: f.comboHits,
		comboDamage: f.comboDamage,
		point: { ...hit.point },
		strength: Math.min(1, 0.3 + k),
	});
	if (!backOff(sim, f, hit.point, ctx)) daze(f, k, ctx);
}

/**
 * Flung into something upright that held, this hard (0..1): noted for the views, who draw them flat against it.
 * Not over what's lower than they are (the bonnet of a car, a bench, what's left of a wall): there has to be
 * something there at chest height for their back to be on.
 */
function flatten(sim: Works, f: FighterState, hit: ChunkHit, hard: number): void {
	const { x, y, z } = hit.normal;
	const l = maths.hypot(x, z);
	if (f.action.kind !== "launched" || Math.abs(y) > 0.5 || l === 0) return;
	// (`solidAlong` looks along a line a metre up from where it's asked from.)
	const chest = { x: f.pos.x, y: f.pos.y + 1.35 * bodyScale(f.def) - 1, z: f.pos.z };
	const reach = f.def.radius + 0.15;
	if (solidAlong(sim, chest, -x / l, -z / l, reach) >= reach) return;
	f.action.wall = { x: x / l, z: z / l, hard };
}

/**
 * Flat against something that held, and not far from whoever sent them there: back off it to them, once a combo
 * (see WALL_BACK). Not out of a throw, whose landing is still to come.
 */
function backOff(sim: Works, f: FighterState, point: Readonly<Vec3>, ctx: CombatContext): boolean {
	const { wall, landDamage, rocketProps } = f.action;
	const other = sim.fighters[1 - f.index] as FighterState;
	if (!wall || f.walled || f.koed || other.koed || landDamage !== undefined || rocketProps !== undefined) return false;
	const w = WALL_BACK;
	let x = other.pos.x - f.pos.x;
	let z = other.pos.z - f.pos.z;
	const far = maths.hypot(x, z);
	const down = f.pos.y - f.stoodAt;
	if (sentBy(f) !== other.index || far > w.near || Math.abs(other.pos.y - f.stoodAt) > w.level) return false;
	// Toward them, but clear of the wall whatever it's an angle to.
	const straight = far > 1e-3 ? (x * wall.x + z * wall.z) / far : 1;
	const more = Math.max(0, w.out - straight) * far;
	x += wall.x * more;
	z += wall.z * more;
	const l = maths.hypot(x, z) || 1;
	const g = f.def.gravity;
	const falls = (w.lift + Math.sqrt(maths.pow(w.lift, 2) + 2 * g * Math.max(0, down))) / g;
	const speed = Math.min(w.speed[1], Math.max(w.speed[0], (far - w.to) / falls));
	setAction(f, "launched");
	f.action.wall = wall;
	f.action.slammed = true;
	f.action.offWall = true;
	f.vel.x = (x / l) * speed;
	f.vel.y = w.lift;
	f.vel.z = (z / l) * speed;
	f.grounded = false;
	f.hitStop = w.freeze;
	f.walled = true;
	f.wallRest = ctx.tick + WALL_HIT.rest;
	ctx.events.push({ type: "offWall", tick: ctx.tick, who: f.index, point: { ...point }, after: w.freeze });
	return true;
}

/** A wall that held leaves them dazed (by how hard they hit it, 0..1): they stand stunned once they're up. */
function daze(f: FighterState, k: number, ctx: CombatContext): void {
	if (f.koed || ctx.tick < f.wallRest || k < WALL_HIT.from) return;
	f.dazed = Math.round(range(WALL_HIT.stun, k));
	f.wallRest = ctx.tick + WALL_HIT.rest;
	ctx.events.push({ type: "dazed", tick: ctx.tick, who: f.index, frames: f.dazed });
}

/**
 * A super hurl in flight: nothing between the one thrown and the far wall
 * stops them. Building walls ahead are smashed open, props knocked out of
 * the way (and wrecked), each costing them a little more.
 */
export function boreThrough(sim: Works, f: FighterState, ctx: CombatContext): void {
	const a = f.action;
	if (a.kind !== "launched" || !a.rocket) return;
	if (a.frame === 0) sim.bored.clear();
	if (f.koed || a.frame > SUPER_HURL.maxFrames) {
		// Out cold on the way (or going nowhere): the rest is an ordinary fall.
		a.rocket = false;
		f.vel.x *= 0.4;
		f.vel.z *= 0.4;
		return;
	}
	const dir = { x: a.dirX ?? 0, y: 0, z: a.dirZ ?? 0 };
	const mid = f.pos.y + centreOffset(f.def);
	const power = (sim.fighters[1 - f.index] as FighterState).def.power;
	// Walls: a hole where they are, and one ahead, so the way is open before they get there.
	// (What costs them is a building's outside walls, as ever: the walls between its rooms just go.)
	let broke = 0;
	for (const ahead of [0, SUPER_HURL.ahead]) {
		const point = { x: f.pos.x + dir.x * ahead, y: mid, z: f.pos.z + dir.z * ahead };
		if (smashAt(sim, point, dir, SUPER_HURL.speed, sentBy(f), f.index) > 0) broke += sim.destruction?.outer ?? 0;
	}
	if (broke > 0) {
		// One wall, however many frames it takes to get through all of it.
		if (a.brokeAt === undefined || a.frame - a.brokeAt > SUPER_HURL.wallGap) {
			rocketHit(f, SUPER_HURL.damage.wall * power, { x: f.pos.x, y: mid, z: f.pos.z }, 0.7, ctx);
		}
		a.brokeAt = a.frame;
	}
	const props = sim.props;
	if (!props) return;
	const fling = SUPER_HURL.fling;
	for (let i = 0; i < props.count; i++) {
		if (sim.bored.has(i) || !props.present(i) || props.personOf(i) >= 0 || props.heldBy(i) >= 0) continue;
		const p = props.position(i);
		const half = props.half(i);
		const reach = Math.max(half.x, half.z);
		const along = (p.x - f.pos.x) * dir.x + (p.z - f.pos.z) * dir.z;
		if (along < -reach || along > SUPER_HURL.ahead + reach) continue;
		const off = (p.x - f.pos.x) * dir.z - (p.z - f.pos.z) * dir.x;
		if (Math.abs(off) > SUPER_HURL.bore + Math.min(half.x, half.z)) continue;
		if (Math.abs(p.y - mid) > SUPER_HURL.bore + half.y) continue;
		sim.bored.add(i);
		// Off to whichever side it's already on (dead centre: one side for odd, the other for even).
		const side = Math.abs(off) > 0.05 ? Math.sign(off) : i % 2 === 0 ? 1 : -1;
		const mass = props.mass(i);
		const impulse = {
			x: (dir.x * fling.along + dir.z * side * fling.side) * mass,
			y: fling.up * mass,
			z: (dir.z * fling.along - dir.x * side * fling.side) * mass,
		};
		const hit = props.hit(i, p, impulse, props.health(i));
		propWasHit(sim, i, p, 1, hit, sentBy(f));
		const counted = a.rocketProps ?? 0;
		if (counted < SUPER_HURL.damage.maxProps) {
			a.rocketProps = counted + 1;
			rocketHit(f, SUPER_HURL.damage.prop * power, { x: p.x, y: mid, z: p.z }, 0.45, ctx);
		}
		if (f.koed) return;
	}
}

/**
 * Tearing through (see TEAR): whatever is in the dash's way is broken as
 * they come to it. A building's wall gets a hole the size of them, and the
 * pieces go on ahead (dangerous to the opponent for a moment: see
 * `shrapnelHits`). A car or a van is cut in two. Posts snap. Anything
 * loose is sent flying, as dangerous as if it had been thrown.
 */
export function tearThrough(sim: Works, f: FighterState, ctx: CombatContext): void {
	if (!tearing(f)) return;
	const a = f.action;
	if (a.frame === TEAR.startup) sim.torn[f.index]?.clear();
	const dir = { x: a.dirX ?? 0, y: 0, z: a.dirZ ?? 0 };
	const mid = f.pos.y + centreOffset(f.def);
	// Walls: a hole where they are, and one ahead, so the way is open before they get there.
	for (const ahead of [0, TEAR.ahead]) {
		const point = { x: f.pos.x + dir.x * ahead, y: mid, z: f.pos.z + dir.z * ahead };
		if (smashAt(sim, point, dir, TEAR.speed, f.index, f.index, TEAR.hole) === 0 || !sim.destruction) continue;
		for (const chunk of sim.destruction.loosened) {
			// (What was on the outside of it falls as what it is: `dropped`.)
			if (sim.destruction.def(chunk).outside) continue;
			sim.shrapnel.push({ chunk, by: f.index, until: ctx.tick + TEAR.frames + TEAR.debris.frames });
		}
	}
	const props = sim.props;
	const torn = sim.torn[f.index];
	if (!props || !torn) return;
	const fling = TEAR.fling;
	for (let i = 0; i < props.count; i++) {
		if (torn.has(i) || !props.present(i) || props.personOf(i) >= 0 || props.heldBy(i) >= 0) continue;
		const p = props.position(i);
		const half = props.half(i);
		const reach = Math.max(half.x, half.z);
		const along = (p.x - f.pos.x) * dir.x + (p.z - f.pos.z) * dir.z;
		if (along < -reach || along > TEAR.ahead + reach) continue;
		const off = (p.x - f.pos.x) * dir.z - (p.z - f.pos.z) * dir.x;
		if (Math.abs(off) > f.def.radius + reach) continue;
		if (Math.abs(p.y - mid) > centreOffset(f.def) + half.y) continue;
		torn.add(i);
		// Off to whichever side it's already on (dead centre: one side for odd, the other for even).
		const side = Math.abs(off) > 0.05 ? Math.sign(off) : i % 2 === 0 ? 1 : -1;
		const spec = PROP_SPECS[props.kind(i)];
		if (spec.breaks === "wreck") {
			// A car, a van: cut in two along the line they went through it on, each part to its own side.
			const other = props.slice(i, f.pos, dir.x, dir.z);
			if (other >= 0) {
				torn.add(other);
				sim.events.push({
					type: "propSliced",
					tick: sim.tick,
					prop: i,
					by: f.index,
					point: { ...p },
					dirX: dir.x,
					dirZ: dir.z,
				});
				propWasHit(sim, i, p, 1, { broke: true, damage: 0 }, f.index);
			} else if (props.sliced(i) && props.distanceTo(i, { x: f.pos.x, y: mid, z: f.pos.z }) < f.def.radius + 0.5) {
				// What's left of one, torn through again: shoved out of the way.
				const shove = CUT.shove;
				props.part(i, {
					x: dir.x * shove.along + dir.z * side * shove.side,
					y: shove.up,
					z: dir.z * shove.along - dir.x * side * shove.side,
				});
			}
		} else if (spec.anchored || props.broken(i)) {
			// A post or a hydrant: snapped off and knocked aside.
			const mass = props.mass(i);
			const impulse = {
				x: (dir.x * fling.along + dir.z * side * fling.side) * mass,
				y: fling.up * mass,
				z: (dir.z * fling.along - dir.x * side * fling.side) * mass,
			};
			propWasHit(sim, i, p, 1, props.hit(i, p, impulse, props.health(i)), f.index);
		} else {
			// Anything loose: sent flying ahead and aside, and as dangerous as if it had been thrown.
			props.release(
				i,
				{
					x: dir.x * fling.along + dir.z * side * fling.side,
					y: fling.up,
					z: dir.z * fling.along - dir.x * side * fling.side,
				},
				f.index,
				sim.tick,
				true,
			);
			sim.events.push({ type: "propThrow", tick: sim.tick, who: f.index, prop: i });
		}
	}
}

/**
 * A body flung into a prop: it takes damage by the speed, and the body's
 * momentum shoves it. Returns whether that broke it out of the way (a
 * wreck stays in the way).
 */
function slamProp(sim: Works, i: number, point: Vec3, vel: Vec3, into: number, f: FighterState): boolean {
	const props = sim.props;
	if (!props) return false;
	const k = Math.min(1, (into - SMASH.slamSpeed) / (SMASH.fullSpeed - SMASH.slamSpeed));
	const momentum = FIGHTER_MASS * f.def.weight * PROP_SHOVE;
	// Pushed through its middle, so it slides more than it rocks.
	const middle = { x: point.x, y: props.position(i).y, z: point.z };
	const hit = props.hit(
		i,
		middle,
		{ x: vel.x * momentum, y: Math.max(0, vel.y) * momentum, z: vel.z * momentum },
		units(1 + 2 * k),
	);
	propWasHit(sim, i, point, 0.3 + 0.7 * k, hit, movedBy(f));
	if (hit.broke && props.crackling(i) >= 0) {
		// (All of it there and then, through whoever has just put its door in.)
		props.goesOff(i);
		sim.inTheBox = f.index;
	}
	return hit.broke && PROP_SPECS[props.kind(i)].breaks !== "wreck";
}
