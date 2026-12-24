import { DAMAGE, strengthOf, units } from "../content/damage";
import { bodyScale } from "../content/fighters";
import { range, STOMP } from "../content/power";
import * as maths from "../maths";
import { type CombatContext, hurt, isInFront, isInvulnerable } from "./combat";
import { type FighterState, forwardOf, setAction } from "./fighter";
import { guardGone, renewGuard, throughGuard, wearGuard } from "./guard";

/** A stomp breaks building chunks as an impact this fast would (m/s), weakest to strongest. */
const STOMP_BREAK: readonly [number, number] = [8, 30];

/**
 * A stomp hitting the ground. Starting one is in combat.ts with the other
 * buttons; this is the landing. Run after the move, before afterMove().
 *
 * The shockwave's size, damage and push all grow with how far the stomper
 * fell, and fade toward its rim. Landing right on top of someone flattens
 * them where they stand. Unlike strikes it also hurts someone lying on the
 * floor, once per knockdown, without knocking them anywhere.
 */
export function landStomp(f: FighterState, opp: FighterState, ctx: CombatContext): void {
	const a = f.action;
	if (a.kind !== "stomp" || !f.grounded || !a.plunging) return;
	const power = stompPower(Math.max(0, (a.stompFrom ?? f.pos.y) - f.pos.y), a.stompHold ?? 0);
	const scale = bodyScale(f.def);
	const radius = range(STOMP.radius, power) * scale;
	setAction(f, "stompLand", Math.round(range(STOMP.recovery, power)));
	f.vel.x = 0;
	f.vel.y = 0;
	f.vel.z = 0;
	const point = { x: f.pos.x, y: f.pos.y, z: f.pos.z };
	ctx.events.push({ type: "stompImpact", tick: ctx.tick, who: f.index, point, power, radius });
	// It breaks what's under and around it: a roof can give way (and down they go).
	const breakAs = STOMP_BREAK[0] + (STOMP_BREAK[1] - STOMP_BREAK[0]) * power;
	ctx.world?.smash({ x: point.x, y: point.y - 0.1, z: point.z }, { x: 0, y: -1, z: 0 }, breakAs, f.index);
	ctx.world?.blast(point, radius, power, f);
	shockwave(f, opp, power, radius, ctx);
}

/**
 * A stomp's power, 0..1: mostly from how far it fell (from the height it was
 * started at), the rest from how long Dodge was held.
 */
export function stompPower(fell: number, held: number): number {
	const fall = Math.min(1, Math.max(0, (fell - STOMP.minFall) / (STOMP.fullFall - STOMP.minFall)));
	const hold = Math.min(1, held / STOMP.holdMax);
	return STOMP.fromFall * fall + STOMP.fromHold * hold;
}

/** Stomping on someone lying down: it hurts (and can KO), but they stay where they are, down. */
function stompDowned(
	f: FighterState,
	v: FighterState,
	worth: number,
	point: { x: number; y: number; z: number },
	strength: number,
	dx: number,
	dz: number,
	ctx: CombatContext,
): void {
	const damage = hurt(v, units(worth) * f.def.power, ctx);
	v.action.floorPunished = true;
	v.koed = v.hp <= 0;
	if (v.koed) {
		setAction(v, "ko");
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: f.index });
	}
	v.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength: strength * 0.3, height: 0.2, blocked: false };
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: f.index,
		victim: v.index,
		move: "stomp",
		damage,
		counter: false,
		launch: false,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
	});
}

function shockwave(f: FighterState, v: FighterState, power: number, radius: number, ctx: CombatContext): void {
	let dx = v.pos.x - f.pos.x;
	let dz = v.pos.z - f.pos.z;
	const d = maths.hypot(dx, dz);
	// Someone already down can be stomped on, once; otherwise the usual invulnerability holds.
	const lying = v.action.kind === "knockdown" && !v.action.floorPunished && !v.koed;
	if (d > radius + v.def.radius || v.pos.y - f.pos.y > STOMP.reachUp || (!lying && isInvulnerable(v))) return;
	if (d > 1e-4) {
		dx /= d;
		dz /= d;
	} else {
		const fwd = forwardOf(f);
		dx = fwd.x;
		dz = fwd.z;
	}
	// 1 at the centre, edgeFalloff at the rim.
	const falloff = 1 - (1 - STOMP.edgeFalloff) * Math.min(1, d / radius);
	const direct = d < f.def.radius + v.def.radius + 0.2;
	const stop = Math.round(range(STOMP.hitStop, power));
	f.hitStop = stop;
	v.hitStop = stop;

	const guarding = (v.action.kind === "guard" || v.action.kind === "blockstun") && v.grounded && isInFront(v, f);
	// In units of X: the stomp's power sets it, the distance from the centre trims it.
	const worth = range(STOMP.damage, power) * falloff * (direct ? STOMP.direct : 1);
	const point = { x: v.pos.x, y: v.pos.y + 0.15, z: v.pos.z };
	const strength = strengthOf(worth);

	const through = power >= STOMP.guardBreak || direct;
	if (guarding && !through && !throughGuard(v, worth)) {
		// Braced against it: chip damage and a shove.
		wearGuard(v, worth, ctx.tick);
		v.hp = Math.max(1, v.hp - Math.round(units(worth) * DAMAGE.chip * f.def.power * (ctx.damageScale ?? 1)));
		setAction(v, "blockstun", STOMP.blockstun);
		const push = (range(STOMP.fling, power) * falloff * 0.6) / v.def.weight;
		v.vel.x = dx * push;
		v.vel.z = dz * push;
		v.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: 0.3, blocked: true };
		ctx.events.push({
			type: "block",
			tick: ctx.tick,
			attacker: f.index,
			victim: v.index,
			move: "stomp",
			point,
			strength,
			gone: guardGone(v),
		});
		return;
	}
	if (guarding) {
		const base = { tick: ctx.tick, attacker: f.index, victim: v.index, point };
		ctx.events.push({ ...base, type: "guardBreak", worn: !through });
		renewGuard(v);
	}
	if (lying) {
		stompDowned(f, v, worth, point, strength, dx, dz, ctx);
		return;
	}

	const damage = hurt(v, units(worth) * f.def.power, ctx);
	v.koed = v.hp <= 0;
	f.action.landed = true;
	f.action.landedAt = ctx.tick;

	const { from, lift, out, after } = STOMP.pop;
	if (power >= from && !v.koed) {
		// The ground comes up under them: straight up, and whoever did it is out of the crater in time to meet them.
		setAction(v, "launched");
		v.action.popped = true;
		v.vel.x = dx * out;
		v.vel.z = dz * out;
		v.vel.y = range(lift, (power - from) / (1 - from));
		v.grounded = false;
		f.action.duration = Math.min(f.action.duration, after);
	} else if (direct && !v.koed) {
		// Stomped flat.
		setAction(v, "knockdown", STOMP.knockdown);
		v.vel.x = 0;
		v.vel.z = 0;
		ctx.events.push({ type: "knockdown", tick: ctx.tick, who: v.index });
	} else {
		// Flung outward and up; they land in a knockdown (or a KO).
		setAction(v, "launched");
		const fling = (range(STOMP.fling, power) * falloff) / v.def.weight;
		v.vel.x = dx * fling;
		v.vel.z = dz * fling;
		v.vel.y = (range(STOMP.lift, power) * falloff) / v.def.weight;
		v.grounded = false;
	}
	if (v.koed) ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: f.index });
	v.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: 0.3, blocked: false };
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: f.index,
		victim: v.index,
		move: "stomp",
		damage,
		counter: false,
		launch: true,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
	});
}
