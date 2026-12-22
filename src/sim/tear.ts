import { DAMAGE, strengthOf, units } from "../content/damage";
import { TEAR } from "../content/power";
import { type CombatContext, hurt, isInvulnerable } from "./combat";
import { coast, type FighterState, fall, forwardOf, setAction } from "./fighter";
import { tooSoon } from "./refused";
import { DT } from "./time";
import type { Vec3 } from "./vec";

/**
 * Tearing through (see TEAR): the dash itself. What it does to the walls,
 * cars and street furniture in its way is the simulation's business
 * (`Sim.tearThrough`); starting it and its strike on the opponent are here.
 */

/** In the dash itself (not gathering for it, nor coming out of it)? */
export function tearing(f: Readonly<FighterState>): boolean {
	const a = f.action;
	return a.kind === "tear" && a.frame >= TEAR.startup && a.frame < TEAR.startup + TEAR.frames;
}

/**
 * Start one, on the ground or in the air: along the stick, or the way they
 * face if it's let go. False (and nothing happens) if the last was too recent
 * (see `tooSoon`).
 */
export function startTear(f: FighterState, moveX: number, moveZ: number, ctx: CombatContext): boolean {
	if (ctx.tick < f.tearRest) {
		tooSoon(f, "tear", f.tearRest - ctx.tick, ctx);
		return false;
	}
	f.buffer = null;
	const len = Math.hypot(moveX, moveZ);
	const dx = len < 0.3 ? Math.sin(f.facing) : moveX / len;
	const dz = len < 0.3 ? Math.cos(f.facing) : moveZ / len;
	const air = !f.grounded;
	setAction(f, "tear", TEAR.startup + TEAR.frames + TEAR.recovery);
	f.action.dirX = dx;
	f.action.dirZ = dz;
	f.facing = Math.atan2(dx, dz);
	f.tearRest = ctx.tick + TEAR.rest;
	f.sprint = 0;
	f.sprintKeep = 0;
	ctx.events.push({ type: "tear", tick: ctx.tick, who: f.index, point: { ...f.pos }, dirX: dx, dirZ: dz, air });
	return true;
}

/** This tick's movement: gathering, then the dash (level: along the ground, or through the air where it started), then out of it. */
export function tearMove(f: FighterState): Vec3 {
	const a = f.action;
	const t = a.frame - TEAR.startup;
	if (t < 0) {
		// Gathering: slowing, and hanging where they are if they're in the air.
		f.vel.x *= 0.7;
		f.vel.z *= 0.7;
		if (f.grounded) return fall(f);
		f.vel.y = 0;
		return { x: f.vel.x * DT, y: 0, z: f.vel.z * DT };
	}
	if (t < TEAR.frames) {
		// (Up to speed over a few frames and off it again: a body may move fast, but never leap.)
		const k = Math.min(1, (t + 1) / TEAR.ramp, (TEAR.frames - t) / TEAR.ramp);
		f.vel.x = (a.dirX ?? 0) * TEAR.speed * k;
		f.vel.z = (a.dirZ ?? 0) * TEAR.speed * k;
		if (f.grounded) return fall(f);
		f.vel.y = 0;
		return { x: f.vel.x * DT, y: 0, z: f.vel.z * DT };
	}
	return coast(f, 50);
}

/** The opponent in a dash's way: knocked down by it (once a dash), unless they're braced against it. */
export function resolveTear(fighters: readonly [FighterState, FighterState], ctx: CombatContext): void {
	for (const g of fighters) {
		const a = g.action;
		if (!tearing(g) || a.connected || g.hitStop > 0) continue;
		const v = fighters[1 - g.index] as FighterState;
		if (isInvulnerable(v) || Math.abs(v.pos.y - g.pos.y) > 1.6) continue;
		if (Math.hypot(v.pos.x - g.pos.x, v.pos.z - g.pos.z) > g.def.radius + v.def.radius + TEAR.reach) continue;
		a.connected = true;
		const dx = a.dirX ?? 0;
		const dz = a.dirZ ?? 0;
		const point = { x: v.pos.x, y: v.pos.y + 1, z: v.pos.z };
		const strength = strengthOf(TEAR.damage);
		const facing = forwardOf(v);
		const braced = -(dx * facing.x + dz * facing.z) > 0.17 && v.grounded;
		if (braced && (v.action.kind === "guard" || v.action.kind === "blockstun")) {
			// Blocked: some gets through, and they're shoved back.
			const chip = Math.round(units(TEAR.damage) * DAMAGE.chip * g.def.power * (ctx.damageScale ?? 1));
			v.hp = Math.max(1, v.hp - chip);
			setAction(v, "blockstun", 18);
			v.vel.x = (dx * 6) / v.def.weight;
			v.vel.z = (dz * 6) / v.def.weight;
			ctx.events.push({
				type: "block",
				tick: ctx.tick,
				attacker: g.index,
				victim: v.index,
				move: "tear",
				point,
				strength,
			});
			continue;
		}
		const damage = hurt(v, units(TEAR.damage) * g.def.power, ctx);
		setAction(v, "launched");
		v.vel.x = (dx * TEAR.knock[0]) / v.def.weight;
		v.vel.z = (dz * TEAR.knock[0]) / v.def.weight;
		v.vel.y = TEAR.knock[1] / v.def.weight;
		v.grounded = false;
		g.hitStop = TEAR.hitStop;
		v.hitStop = TEAR.hitStop;
		v.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: 1, blocked: false };
		if (v.hp <= 0) {
			v.koed = true;
			ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: g.index });
		}
		ctx.events.push({
			type: "hit",
			tick: ctx.tick,
			attacker: g.index,
			victim: v.index,
			move: "tear",
			damage,
			counter: false,
			launch: true,
			combo: v.comboHits,
			comboDamage: v.comboDamage,
			point,
			strength,
		});
	}
}
