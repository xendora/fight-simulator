import { strengthOf, units } from "../content/damage";
import { bodyScale } from "../content/fighters";
import { POUNCE } from "../content/power";
import * as maths from "../maths";
import { type CombatContext, hurt, isInvulnerable, runBoost } from "./combat";
import { type FighterState, setAction } from "./fighter";

/**
 * The pounce landing: on the opponent it's a tackle (they go down, the
 * pouncer on top); anywhere else the pouncer sprawls. Starting it and the
 * leap itself are in combat.ts with the other buttons.
 */

/** Did a pouncer in flight come down on the opponent? Run after strikes, so one that hits the pouncer first wins. */
export function resolvePounce(fighters: readonly [FighterState, FighterState], ctx: CombatContext): void {
	for (const g of fighters) {
		const a = g.action;
		if (a.kind !== "pounce" || a.frame <= POUNCE.crouch || g.grounded || g.hitStop > 0) continue;
		const v = fighters[1 - g.index] as FighterState;
		if (isInvulnerable(v) || v.pos.y - g.pos.y > POUNCE.reachUp || g.pos.y - v.pos.y > POUNCE.reachUp) continue;
		const d = maths.hypot(v.pos.x - g.pos.x, v.pos.z - g.pos.z);
		if (d > g.def.radius + v.def.radius + POUNCE.reach * bodyScale(g.def)) continue;
		tackle(g, v, ctx);
		return;
	}
}

/** A pounce that came down on nothing. Run after the move, before afterMove(). */
export function landPounce(f: FighterState): void {
	const a = f.action;
	if (a.kind !== "pounce" || a.frame <= POUNCE.crouch + 1 || !f.grounded) return;
	setAction(f, "pounceMiss", POUNCE.miss);
	f.vel.x = 0;
	f.vel.z = 0;
}

function tackle(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const dx = g.action.dirX ?? maths.sin(g.facing);
	const dz = g.action.dirZ ?? maths.cos(g.facing);
	// (Off a sprint it hits harder, by how long the run was.)
	const run = g.action.runUp;
	const worth = POUNCE.damage * runBoost(run ?? 0).damage;
	const damage = hurt(v, units(worth) * g.def.power, ctx);
	v.koed = v.hp <= 0;
	// Bowled over backward, away from the pouncer, who lands on top of them.
	v.facing = maths.atan2(-dx, -dz);
	v.vel.x = 0;
	v.vel.z = 0;
	// (Never into anything solid: a body put inside a boundary wall is thrown back out the next tick, and one put inside a
	// building's stays there.)
	const room = ctx.arenaHalf === undefined ? Number.POSITIVE_INFINITY : ctx.arenaHalf - v.def.radius - 0.02;
	const shoved = (at: number, by: number) =>
		Math.abs(at + by) > room ? Math.sign(at) * Math.max(room, Math.abs(at)) : at + by;
	const by = ctx.freeWay?.(v, dx, dz, 0.3) ?? 0.3;
	v.pos.x = shoved(v.pos.x, dx * by);
	v.pos.z = shoved(v.pos.z, dz * by);
	ctx.placed?.(v);
	if (v.koed) {
		setAction(v, "ko");
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: g.index });
	} else {
		setAction(v, "knockdown", POUNCE.down);
		ctx.events.push({ type: "knockdown", tick: ctx.tick, who: v.index });
	}
	setAction(g, "pounceMount", POUNCE.mount);
	g.vel.x = 0;
	g.vel.y = Math.min(0, g.vel.y);
	g.vel.z = 0;
	// Onto them: the pouncer glides the last of the way over the first frames on top (see act()).
	g.action.originX = v.pos.x - dx * 0.15;
	g.action.originZ = v.pos.z - dz * 0.15;
	g.facing = maths.atan2(dx, dz);
	g.hitStop = POUNCE.hitStop;
	v.hitStop = POUNCE.hitStop;
	const point = { x: v.pos.x, y: v.pos.y + 0.6, z: v.pos.z };
	const strength = strengthOf(worth);
	v.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength: strength * 0.5, height: 1, blocked: false };
	ctx.events.push({ type: "slam", tick: ctx.tick, point: { x: v.pos.x, y: v.pos.y, z: v.pos.z }, strength });
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: g.index,
		victim: v.index,
		move: "pounce",
		damage,
		counter: false,
		launch: true,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
		runUp: run,
	});
}
