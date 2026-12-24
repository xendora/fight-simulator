import { DAMAGE, strengthOf, units } from "../content/damage";
import { FLOW } from "../content/flow";
import { TEAR } from "../content/power";
import * as maths from "../maths";
import { type CombatContext, hurt, isInvulnerable } from "./combat";
import { coast, type FighterState, fall, forwardOf, setAction, spendSuper } from "./fighter";
import { guardGone, renewGuard, throughGuard, wearGuard } from "./guard";
import { canBuyBack, tooSoon } from "./refused";
import { DT } from "./time";
import { angleDelta, type Vec3 } from "./vec";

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
 * face if it's let go. While the last is still resting it's paid for out of the
 * super meter; false (and nothing happens) if there's nothing there to pay with
 * (see `tooSoon`).
 */
export function startTear(f: FighterState, moveX: number, moveZ: number, ctx: CombatContext): boolean {
	const left = f.tearRest - ctx.tick;
	const bought = left > 0 && canBuyBack(f, "tear", left, ctx.freeSuper);
	if (left > 0 && !bought) {
		tooSoon(f, "tear", left, ctx);
		return false;
	}
	if (bought && !ctx.freeSuper) spendSuper(f, "tear");
	f.buffer = null;
	const len = maths.hypot(moveX, moveZ);
	const dx = len < 0.3 ? maths.sin(f.facing) : moveX / len;
	const dz = len < 0.3 ? maths.cos(f.facing) : moveZ / len;
	const air = !f.grounded;
	setAction(f, "tear", TEAR.startup + TEAR.frames + TEAR.recovery);
	f.action.dirX = dx;
	f.action.dirZ = dz;
	// (Whichever way they were facing, they're round the way it goes by the time it goes: see `tearMove`.)
	f.action.turnFrom = f.facing;
	f.action.turnBy = angleDelta(f.facing, maths.atan2(dx, dz));
	f.tearRest = ctx.tick + TEAR.rest;
	f.sprint = 0;
	f.sprintKeep = 0;
	const point = { ...f.pos };
	ctx.events.push({
		type: "tear",
		tick: ctx.tick,
		who: f.index,
		point,
		dirX: dx,
		dirZ: dz,
		air,
		...(bought && { bought }),
	});
	return true;
}

/** This tick's movement: gathering, then the dash (level: along the ground, or through the air where it started), then out of it. */
export function tearMove(f: FighterState): Vec3 {
	const a = f.action;
	const t = a.frame - TEAR.startup;
	if (t <= 0 && a.turnBy) {
		// (Eased in and out, or from right behind them the first of it would be a snap.)
		const k = Math.min(1, (a.frame + 1) / TEAR.startup);
		const facing = (a.turnFrom ?? 0) + a.turnBy * k * (0.12 + 0.88 * k * (3 - 2 * k));
		f.facing = maths.atan2(maths.sin(facing), maths.cos(facing));
	}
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

/**
 * The opponent in a dash's way (once a dash). Braced against it, they hold. Otherwise it ends on them: driven back
 * over their heels and left reeling (or, off the ground, knocked up), with whoever did it free in time to follow it up.
 */
export function resolveTear(fighters: readonly [FighterState, FighterState], ctx: CombatContext): void {
	for (const g of fighters) {
		const a = g.action;
		if (!tearing(g) || a.connected || g.hitStop > 0) continue;
		const v = fighters[1 - g.index] as FighterState;
		if (isInvulnerable(v) || Math.abs(v.pos.y - g.pos.y) > 1.6) continue;
		if (maths.hypot(v.pos.x - g.pos.x, v.pos.z - g.pos.z) > g.def.radius + v.def.radius + TEAR.reach) continue;
		a.connected = true;
		const dx = a.dirX ?? 0;
		const dz = a.dirZ ?? 0;
		const point = { x: v.pos.x, y: v.pos.y + 1, z: v.pos.z };
		const strength = strengthOf(TEAR.damage);
		const facing = forwardOf(v);
		const braced = -(dx * facing.x + dz * facing.z) > 0.17 && v.grounded;
		const guarding = braced && (v.action.kind === "guard" || v.action.kind === "blockstun");
		if (guarding && !throughGuard(v, TEAR.damage)) {
			// Blocked: some gets through, and they're shoved back.
			wearGuard(v, TEAR.damage, ctx.tick);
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
				gone: guardGone(v),
			});
			continue;
		}
		if (guarding) {
			const base = { tick: ctx.tick, attacker: g.index, victim: v.index, point };
			ctx.events.push({ ...base, type: "guardBreak", worn: true });
			renewGuard(v);
		}
		const worn = Math.max(FLOW.comboFloor, 1 - FLOW.comboDecay * v.worn);
		const damage = hurt(v, units(TEAR.damage) * g.def.power, ctx);
		const out = v.hp <= 0;
		const reels = !out && v.grounded;
		if (reels) {
			setAction(v, "hitstun", Math.round(TEAR.reels * worn));
			v.action.thrownOff = true;
			v.vel.x = dx * TEAR.drives;
			v.vel.z = dz * TEAR.drives;
		} else {
			const [along, up] = out ? TEAR.fells : TEAR.pops;
			setAction(v, "launched");
			v.action.popped = !out;
			v.vel.x = (dx * along) / v.def.weight;
			v.vel.z = (dz * along) / v.def.weight;
			v.vel.y = up / v.def.weight;
			v.grounded = false;
		}
		a.landed = true;
		a.landedAt = ctx.tick;
		a.frame = TEAR.startup + TEAR.frames;
		a.duration = a.frame + TEAR.after;
		g.vel.x = dx * TEAR.keeps;
		g.vel.z = dz * TEAR.keeps;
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
			launch: !reels,
			combo: v.comboHits,
			comboDamage: v.comboDamage,
			point,
			strength,
		});
	}
}
