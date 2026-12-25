/**
 * Bits of building: flung out by a tear or a wave, coming down with nothing left to hold them, or knocked off the outside
 * of one. And whoever's under them.
 */

import { type Made, madeFrom, SMASH, STRUCTURE, type StructureDef } from "../../content/city";
import { CROWD, HARM, harmOf } from "../../content/crowd";
import { DAMAGE, strengthOf, units } from "../../content/damage";
import { COMES_OFF, isOutside, landsHard, OUTSIDE, weightOf } from "../../content/outside";
import { range, TEAR } from "../../content/power";
import { BLAST, THROW } from "../../content/props";
import * as maths from "../../maths";
import { activeHitbox, type CombatContext, hurt, outOfTheWay } from "../combat";
import type { Crowd } from "../crowd";
import { type Destruction, LOOSE, type Section } from "../destruction";
import { centreOffset, type FighterState, forwardOf, movedBy, setAction } from "../fighter";
import { chip, guardSays, wearGuard } from "../guard";
import { type Props, unrotate } from "../props";
import { swingFrame, swungAt } from "../swing";
import { tearing } from "../tear";
import { DT } from "../time";
import type { Vec3 } from "../vec";
import type { Works } from "../works";
import { putDown } from "./carrying";
import { nearestOn } from "./lines";

/** Something off the outside of a building, on its way down (see `dropped`). */
export interface Dropping {
	chunk: number;
	/** Whose doing it is, and whose body it was that touched it (null: nobody's): it hurts neither of them. */
	by: 0 | 1 | null;
	spares: 0 | 1 | null;
	/** The tick it's as good as down by, the one it last landed on, and how fast it was going up a tick ago (m/s). */
	until: number;
	landed: number;
	vy: number;
}

/**
 * Pieces of wall a tear-through broke loose: for a moment after, one that
 * hits the opponent while it's still moving fast hurts them (a few from
 * any one dash, at most). A guard facing it takes a share; a dodge, nothing.
 */
export function shrapnelHits(sim: Works, ctx: CombatContext): void {
	const d = sim.destruction;
	if (!d || sim.shrapnel.length === 0) return;
	for (let n = sim.shrapnel.length - 1; n >= 0; n--) {
		const s = sim.shrapnel[n] as (typeof sim.shrapnel)[number];
		if (ctx.tick > s.until || d.state(s.chunk) !== LOOSE) {
			sim.shrapnel.splice(n, 1);
			continue;
		}
		const victim = sim.fighters[1 - s.by] as FighterState;
		const o = s.chunk * 7;
		const x = d.now[o] as number;
		const y = d.now[o + 1] as number;
		const z = d.now[o + 2] as number;
		const vx = (x - (d.before[o] as number)) / DT;
		const vy = (y - (d.before[o + 1] as number)) / DT;
		const vz = (z - (d.before[o + 2] as number)) / DT;
		const speed = maths.hypot(vx, vy, vz);
		// (Spent: lying about, or as good as.)
		if (speed < TEAR.debris.speed) {
			if (ctx.tick > s.until - TEAR.debris.frames + 20) sim.shrapnel.splice(n, 1);
			continue;
		}
		if (outOfTheWay(victim) || tearing(victim)) continue;
		const top = victim.pos.y + 2 * centreOffset(victim.def) - victim.def.radius;
		const at = Math.max(victim.pos.y + victim.def.radius, Math.min(top, y));
		if (maths.hypot(x - victim.pos.x, y - at, z - victim.pos.z) > victim.def.radius + TEAR.debris.reach) continue;
		sim.shrapnel.splice(n, 1);
		const count = sim.struckByDebris[s.by] ?? { tick: -1000, hits: 0 };
		// (Counted afresh for each dash.)
		if (ctx.tick - count.tick > TEAR.frames + TEAR.debris.frames) count.hits = 0;
		if (count.hits >= TEAR.debris.most) continue;
		count.hits++;
		count.tick = ctx.tick;
		sim.struckByDebris[s.by] = count;
		const by = sim.fighters[s.by] as FighterState;
		const flat = maths.hypot(vx, vz) || 1;
		const dir = { x: vx / flat, z: vz / flat };
		const point = { x, y, z };
		const damage = units(TEAR.debris.damage) * by.def.power;
		const strength = strengthOf(TEAR.debris.damage);
		const facing = forwardOf(victim);
		const front = -(dir.x * facing.x + dir.z * facing.z) > 0.17;
		if (front && victim.grounded && (victim.action.kind === "guard" || victim.action.kind === "blockstun")) {
			chip(victim, damage * DAMAGE.chip * (ctx.damageScale ?? 1));
			setAction(victim, "blockstun", 10);
			wearGuard(victim, TEAR.debris.damage, ctx.tick);
			ctx.events.push({
				type: "block",
				tick: ctx.tick,
				attacker: s.by,
				victim: victim.index,
				move: "debris",
				point,
				strength,
				...guardSays(victim),
			});
			continue;
		}
		const dealt = hurt(victim, damage, ctx);
		if (victim.hp <= 0) {
			victim.koed = true;
			setAction(victim, "launched");
			victim.vel.x = (dir.x * 5) / victim.def.weight;
			victim.vel.z = (dir.z * 5) / victim.def.weight;
			victim.vel.y = 4 / victim.def.weight;
			victim.grounded = false;
			ctx.events.push({ type: "ko", tick: ctx.tick, victim: victim.index, winner: s.by });
		} else if (victim.grounded && victim.action.kind !== "knockdown" && victim.action.kind !== "getup") {
			setAction(victim, "hitstun", THROW.stagger[0]);
			victim.vel.x = (dir.x * 3) / victim.def.weight;
			victim.vel.z = (dir.z * 3) / victim.def.weight;
		}
		victim.hitStop = 4;
		victim.lastHit = { tick: ctx.tick, dirX: dir.x, dirZ: dir.z, strength, height: y - victim.pos.y, blocked: false };
		ctx.events.push({
			type: "hit",
			tick: ctx.tick,
			attacker: s.by,
			victim: victim.index,
			move: "debris",
			damage: dealt,
			counter: false,
			launch: victim.koed,
			combo: victim.comboHits,
			comboDamage: victim.comboDamage,
			point,
			strength,
		});
	}
}

/**
 * Buildings, a tick on: what has lost its support comes down (see
 * `Destruction.step`). A section of wall or floor that comes down on a
 * fighter hurts them and throws them down (a guard takes a share of it, a
 * dodge takes nothing), and one that lands on anyone in the street kills
 * them, or hurts them, if it's only the edge of it that has. Whoever walks
 * into furniture sends it flying. (What's on the outside: `comesOff`.)
 */
export function collapses(sim: Works, ctx: CombatContext): void {
	const d = sim.destruction;
	if (!d) return;
	d.step(sim.rng);
	const crowd = sim.crowd;
	const C = STRUCTURE.crush;
	if (d.fell.chunks > 0) {
		const point = { x: d.fell.x, y: d.fell.y, z: d.fell.z };
		ctx.events.push({ type: "collapse", tick: ctx.tick, point, chunks: d.fell.chunks, landed: false, strength: 0 });
		crowd?.scare("collapse", point, 9);
	}
	for (const l of d.landings) {
		const point = { x: l.x, y: l.y, z: l.z };
		const strength = Math.min(1, (l.speed / 12) * Math.min(1, l.chunks / 6));
		ctx.events.push({ type: "collapse", tick: ctx.tick, point, chunks: l.chunks + l.broke, landed: true, strength });
		// (Set down gently, it only frightens them.)
		const knock = l.speed >= C.speed ? l.radius + 0.4 : 0;
		crowd?.scare("collapse", point, 8, knock, sim.wreckedBy[l.structure] ?? null, l.speed * HARM.under);
	}
	for (const chunk of d.cameOff) {
		// (With the wall it was on gone: whoever broke that.)
		const by = sim.wreckedBy[d.structureOf(chunk)] ?? null;
		letDrop(sim, chunk, by, null);
		const made = madeOf(sim, chunk);
		const point = { ...d.def(chunk).center };
		ctx.events.push({ type: "smash", tick: ctx.tick, point, strength: 0.15, chunks: 0, made, glass: false, by });
	}
	for (const sec of d.sections) {
		if (!sec || sec.vy > -C.speed) continue;
		for (const f of sim.fighters) {
			if ((sec.hit & (1 << f.index)) !== 0) continue;
			const height = 2 * centreOffset(f.def);
			if (!d.over(sec, f.pos, height, f.def.radius + C.radius)) continue;
			sec.hit |= 1 << f.index;
			crush(sim, f, sec, ctx);
		}
	}
	for (const f of sim.fighters) {
		if (d.knock(f.pos, 2 * centreOffset(f.def), f.def.radius + 0.08, f.vel, sim.rng) === 0) continue;
		const point = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
		ctx.events.push({ type: "smash", tick: ctx.tick, point, strength: 0.15, chunks: 0, ...d.went(), by: f.index });
	}
}

/** What a chunk of a building is made of. */
function madeOf(sim: Works, chunk: number): Made {
	const d = sim.destruction as Destruction;
	return madeFrom(d.def(chunk), (d.structures[d.structureOf(chunk)] as StructureDef).palette);
}

/** Something off the outside of a building is on its way down, by whose doing (`spares`: who touched it). */
function letDrop(sim: Works, chunk: number, by: 0 | 1 | null, spares: 0 | 1 | null): void {
	sim.dropping.push({ chunk, by, spares, until: sim.tick + COMES_OFF.for / DT, landed: -999, vy: 0 });
	if (sim.crowd) sim.falling.push({ chunk, until: sim.tick + CROWD.debrisFor, by });
}

/** Tells of what the last blow or touch took off the outside of a building, if it did (and broke nothing else). */
export function sayOff(sim: Works, by: 0 | 1 | null): void {
	const d = sim.destruction;
	const one = d?.loosened.find((i) => d.def(i).outside);
	if (!d || one === undefined) return;
	const point = { ...d.def(one).center };
	sim.events.push({ type: "smash", tick: sim.tick, point, strength: 0.15, chunks: 0, ...d.went(), by });
}

/**
 * What's on the outside of the buildings comes off at a touch (see content/outside.ts), before anybody can be drawn
 * inside it: whoever goes by it, or is flung along it, takes it with them; and so does a strike, however light, what's
 * in somebody's hands, and anything loose on its way past. (A blow that breaks walls has taken all it reached.)
 */
export function comesOff(sim: Works): void {
	const d = sim.destruction;
	if (!d) return;
	const props = sim.props;
	const C = COMES_OFF;
	const touched = (at: Vec3, tall: number, radius: number, vel: Vec3, by: 0 | 1 | null, spares = by) => {
		if (d.brush(at, tall, radius, vel, sim.rng) === 0) return;
		noteDebris(sim, by, spares);
		sayOff(sim, by);
	};
	for (const f of sim.fighters) {
		const r = f.def.radius;
		// (By where they've really got to: in a throw, say, that isn't what their speed says.)
		const vel = {
			x: (f.pos.x - f.prevPos.x) / DT,
			y: (f.pos.y - f.prevPos.y) / DT,
			z: (f.pos.z - f.prevPos.z) / DT,
		};
		const feet = { x: f.pos.x, y: f.pos.y + r, z: f.pos.z };
		touched(feet, 2 * (centreOffset(f.def) - r), r + C.near, vel, movedBy(f), f.index);
		const hb = f.hitStop === 0 && f.action.kind === "attack" ? activeHitbox(f) : null;
		if (hb) {
			const way = forwardOf(f);
			const fast = 4 + 2 * hb.move.damage;
			touched(hb.center, 0, hb.radius, { x: way.x * fast, y: 0, z: way.z * fast }, f.index);
		}
		if (f.holding < 0 || !props) continue;
		// Held, or swung: all along it, where it has got to.
		const at = sim.place;
		props.placed(f.holding, at);
		let going = vel;
		if (f.action.kind === "swing" && f.holdingKind) {
			const { way } = swungAt(f, f.holdingKind, swingFrame(f));
			going = { x: way.x * 9, y: way.y * 9, z: way.z * 9 };
		}
		alongProp(sim, f.holding, at, (p, radius) => touched(p, 0, radius, going, f.index));
	}
	const fast = (v: Vec3) => v.x * v.x + v.y * v.y + v.z * v.z >= C.speed * C.speed;
	for (let i = 0; props && i < props.count; i++) {
		if (!props.present(i) || props.heldBy(i) >= 0) continue;
		const v = props.velocity(i);
		if (!fast(v)) continue;
		props.placed(i, sim.place);
		const threw = props.threw(i);
		alongProp(sim, i, sim.place, (p, radius) => touched(p, 0, radius, v, threw < 0 ? null : (threw as 0 | 1)));
	}
	// (Counting down: whatever it takes with it is put on the end.)
	for (let n = d.looseCount - 1; n >= 0; n--) {
		const i = d.strays[n];
		const o = (i ?? 0) * 7;
		if (i === undefined || d.joined(i)) continue;
		const v = { x: 0, y: 0, z: 0 };
		for (const [k, c] of (["x", "y", "z"] as const).entries())
			v[c] = ((d.now[o + k] as number) - (d.before[o + k] as number)) / DT;
		if (!fast(v)) continue;
		const half = d.size(i);
		const at = { x: d.now[o] as number, y: d.now[o + 1] as number, z: d.now[o + 2] as number };
		const radius = Math.min(half.x, half.y, half.z) + C.touch;
		// (Something of the sort itself, on its way down through another: as it came off.)
		const it = sim.dropping.find((x) => x.chunk === i);
		const home = d.structureOf(i);
		if (it) touched(at, 0, radius, v, it.by, it.spares);
		else touched(at, 0, radius, v, (home >= 0 ? sim.wreckedBy[home] : null) ?? null);
	}
}

/** Balls all along a prop, that between them are about as big as it is, where it is (as `Props.placed` has it). */
function alongProp(sim: Works, i: number, at: Readonly<Float64Array>, each: (p: Vec3, radius: number) => void): void {
	const h = (sim.props as Props).half(i);
	const long = h.x >= h.y && h.x >= h.z ? "x" : h.y >= h.z ? "y" : "z";
	const [a, b] = (["x", "y", "z"] as const).filter((k) => k !== long).map((k) => h[k]) as [number, number];
	const radius = Math.max(a, b);
	const reach = Math.max(0, h[long] - radius);
	const n = Math.ceil(reach / Math.max(0.2, radius));
	const back = { x: -(at[3] as number), y: -(at[4] as number), z: -(at[5] as number), w: at[6] as number };
	for (let k = -n; k <= n; k++) {
		const o = unrotate(back, { x: 0, y: 0, z: 0, [long]: n === 0 ? 0 : (reach * k) / n });
		each({ x: (at[0] as number) + o.x, y: (at[1] as number) + o.y, z: (at[2] as number) + o.z }, radius);
	}
}

/**
 * What has come off the outside of the buildings, a tick further down: it hurts whoever it comes down on, by what it
 * weighs and how fast it's going (but not whoever knocked it off, nor whoever's body did), and is heard as it lands.
 */
export function dropped(sim: Works, ctx: CombatContext): void {
	const d = sim.destruction;
	if (!d) return;
	const C = COMES_OFF;
	for (let n = sim.dropping.length - 1; n >= 0; n--) {
		const it = sim.dropping[n] as Dropping;
		const { fitting } = d.def(it.chunk);
		if (ctx.tick > it.until || d.state(it.chunk) !== LOOSE || !isOutside(fitting)) {
			sim.dropping.splice(n, 1);
			continue;
		}
		if (it.until - ctx.tick > C.for / DT - C.ticks) d.keepDown(it.chunk, C.rises);
		const o = it.chunk * 7;
		const at = { x: d.now[o] as number, y: d.now[o + 1] as number, z: d.now[o + 2] as number };
		const vy = (at.y - (d.before[o + 1] as number)) / DT;
		const across = maths.hypot(at.x - (d.before[o] as number), at.z - (d.before[o + 2] as number)) / DT;
		const q = {
			x: d.now[o + 3] as number,
			y: d.now[o + 4] as number,
			z: d.now[o + 5] as number,
			w: d.now[o + 6] as number,
		};
		const half = d.size(it.chunk);
		if (Math.min(0, vy) - it.vy >= C.lands && ctx.tick - it.landed >= C.rest) {
			// Down: on the ground, or on something (or somebody) it may fall off yet.
			const up = [2 * (q.x * q.y + q.w * q.z), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z - q.w * q.x)];
			const low = up.map(Math.abs) as [number, number, number];
			const point = { ...at, y: at.y - (low[0] * half.x + low[1] * half.y + low[2] * half.z) };
			const strength = landsHard(fitting, -it.vy);
			const made = madeOf(sim, it.chunk);
			ctx.events.push({ type: "fittingLand", tick: ctx.tick, point, made, strength, by: it.by });
			if (-it.vy >= (OUTSIDE[fitting].breaks ?? Number.POSITIVE_INFINITY)) d.shatter(it.chunk);
			it.landed = ctx.tick;
			it.vy = vy;
			continue;
		}
		it.vy = vy;
		const speed = maths.hypot(across, vy);
		if (speed < C.hurts) continue;
		for (const f of sim.fighters) {
			if (f.index === it.by || f.index === it.spares) continue;
			// (Its box, as it's turned, against the line up the middle of them.)
			const { radius } = f.def;
			const top = f.pos.y + 2 * centreOffset(f.def) - radius;
			const p = { x: f.pos.x, y: Math.max(f.pos.y + radius, Math.min(top, at.y)), z: f.pos.z };
			const on = nearestOn(half, at, q, p);
			if (maths.hypot(on.x - p.x, on.y - p.y, on.z - p.z) > radius + C.touch) continue;
			const worth = Math.max(C.least, Math.min(C.most, ((weightOf(fitting) ?? 0) * speed) / C.per));
			if (comesDownOn(sim, f, worth, it.by, at, worth >= C.fells, { move: "debris", made: madeOf(sim, it.chunk) }, ctx))
				it.spares = f.index;
		}
	}
}

/** A falling section of a building comes down on a fighter. */
function crush(sim: Works, f: FighterState, sec: Section, ctx: CombatContext): void {
	const C = STRUCTURE.crush;
	const worth = range(C.damage, Math.min(1, (sec.count - 2) / (C.full - 2)));
	const at = { x: 0, y: 0, z: 0, radius: 0 };
	(sim.destruction as Destruction).whereabouts(sec, at);
	comesDownOn(sim, f, worth, sim.wreckedBy[sec.structure] ?? null, at, true, { move: "collapse" }, ctx);
}

/**
 * Part of a building has come down on a fighter, from there: worth so much (units of X), by whose doing. It throws
 * them down (`fells`), or only staggers them; a guard takes a share of it, and a dodge or a tear nothing (false: it
 * hasn't touched them, nor if something has just come down on them already).
 */
function comesDownOn(
	sim: Works,
	f: FighterState,
	worth: number,
	by: 0 | 1 | null,
	from: Readonly<{ x: number; z: number }>,
	fells: boolean,
	what: { move: "collapse" | "debris"; made?: Made },
	ctx: CombatContext,
): boolean {
	if (outOfTheWay(f) || tearing(f) || ctx.tick < (sim.crushRest[f.index] ?? 0)) return false;
	sim.crushRest[f.index] = ctx.tick + 40;
	const other = (1 - f.index) as 0 | 1;
	const mid = f.pos.y + centreOffset(f.def);
	const hitAt = { x: f.pos.x, y: mid + centreOffset(f.def) * 0.8, z: f.pos.z };
	const strength = strengthOf(worth);
	f.hitStop = fells ? 6 : 4;
	if (f.grounded && (f.action.kind === "guard" || f.action.kind === "blockstun")) {
		chip(f, units(worth) * BLAST.guarded * (ctx.damageScale ?? 1));
		setAction(f, "blockstun", 18);
		wearGuard(f, worth, ctx.tick);
		ctx.events.push({
			type: "block",
			tick: ctx.tick,
			attacker: other,
			victim: f.index,
			move: what.move,
			point: hitAt,
			strength,
			...guardSays(f),
		});
		return true;
	}
	if (f.holding >= 0) putDown(sim, f, by);
	const dealt = hurt(f, units(worth), ctx);
	// Thrown down, and out from under it the way they were facing away from its middle.
	let dx = f.pos.x - from.x;
	let dz = f.pos.z - from.z;
	const flat = maths.hypot(dx, dz);
	if (flat > 1e-3) {
		dx /= flat;
		dz /= flat;
	} else {
		const fwd = forwardOf(f);
		dx = -fwd.x;
		dz = -fwd.z;
	}
	const down = fells || f.hp <= 0;
	if (down) {
		setAction(f, "launched");
		f.vel.x = (dx * 4) / f.def.weight;
		f.vel.z = (dz * 4) / f.def.weight;
		f.vel.y = 3 / f.def.weight;
		f.grounded = false;
	} else if (f.grounded && f.action.kind !== "knockdown" && f.action.kind !== "getup") {
		setAction(f, "hitstun", THROW.stagger[0]);
		f.vel.x = (dx * 2) / f.def.weight;
		f.vel.z = (dz * 2) / f.def.weight;
	}
	if (f.hp <= 0) {
		f.koed = true;
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: other });
	}
	f.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: mid - f.pos.y, blocked: false, by };
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: other,
		victim: f.index,
		by,
		...what,
		damage: dealt,
		counter: false,
		launch: down,
		combo: f.comboHits,
		comboDamage: f.comboDamage,
		point: hitAt,
		strength,
	});
	return true;
}

/**
 * Whatever a smash or a blast has just broken loose is dangerous to the street's people while it falls; and that,
 * with whatever comes down for want of it, is `by`'s doing (null: nobody's). What was on the outside of the building
 * is dangerous to the fighters too (but not to whoever's body took it off: `spares`).
 */
export function noteDebris(sim: Works, by: 0 | 1 | null, spares: 0 | 1 | null = null): void {
	const d = sim.destruction;
	if (!d) return;
	for (const chunk of d.loosened) {
		if (d.def(chunk).outside) {
			letDrop(sim, chunk, by, spares);
			continue;
		}
		const home = d.structureOf(chunk);
		if (home >= 0) sim.wreckedBy[home] = by;
		if (sim.crowd) sim.falling.push({ chunk, until: sim.tick + CROWD.debrisFor, by });
	}
}

/**
 * Falling masonry hurts whoever it lands on, or kills them, by how big a
 * piece it is and how fast it's coming: any of a building still moving at
 * speed, for a while after it broke loose.
 */
export function debrisOnCrowd(sim: Works, crowd: Crowd): void {
	const d = sim.destruction;
	if (!d) return;
	for (let n = sim.falling.length - 1; n >= 0; n--) {
		const piece = sim.falling[n] as (typeof sim.falling)[number];
		if (sim.tick > piece.until || d.state(piece.chunk) !== LOOSE) {
			sim.falling.splice(n, 1);
			continue;
		}
		const o = piece.chunk * 7;
		const x = d.now[o] as number;
		const y = d.now[o + 1] as number;
		const z = d.now[o + 2] as number;
		const vx = (x - (d.before[o] as number)) / DT;
		const vy = (y - (d.before[o + 1] as number)) / DT;
		const vz = (z - (d.before[o + 2] as number)) / DT;
		if (maths.hypot(vx, vy, vz) < CROWD.debrisSpeed) continue;
		// (Knocked the way it's going across the ground; straight down, away from under it.)
		const across = maths.hypot(vx, vz);
		const size = d.size(piece.chunk);
		const reach = Math.max(size.x, size.z) + 0.1;
		const weighs = weightOf(d.def(piece.chunk).fitting) ?? size.x * size.y * size.z * SMASH.density;
		// (Only as it comes down has it the ground to crush them against.)
		const hard = maths.hypot(vx, vy < 0 ? vy * HARM.under : vy, vz);
		crowd.strike(
			{ x, y, z },
			reach,
			across > 0.5 ? vx / across : 0,
			across > 0.5 ? vz / across : 0,
			Math.min(7, 2 + across * 0.6),
			undefined,
			piece.by,
			true,
			harmOf(hard, weighs),
		);
	}
}
