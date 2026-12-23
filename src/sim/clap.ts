import { DAMAGE, strengthOf, units } from "../content/damage";
import { bodyScale } from "../content/fighters";
import { CLAP, range } from "../content/power";
import { type CombatContext, hurt, isInFront, outOfTheWay } from "./combat";
import { centreOffset, type FighterState, forwardOf, freeAction, setAction, spendSuper } from "./fighter";
import { guardGone, renewGuard, throughGuard, wearGuard } from "./guard";
import { canBuyBack, refuse, tooSoon } from "./refused";
import { tearing } from "./tear";
import type { Vec3 } from "./vec";
import { waveLeft } from "./wave";

/**
 * The thunderclap (see CLAP): starting it, holding it, letting it go, and
 * what its shockwave does to the opponent. What the wave does to the street
 * (walls, rubble, props, bystanders) as it travels is the simulation's
 * business (`Sim.shockwaves`).
 */

/** A shockwave on its way: whose, from where, which way, how strong, and how far its front has got. */
export interface Wave {
	by: 0 | 1;
	x: number;
	y: number;
	z: number;
	dirX: number;
	dirZ: number;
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
}

/**
 * Start one, on the ground. While the last is still resting it's paid for out
 * of the super meter; false (and nothing happens) if there's nothing there to
 * pay with (see `tooSoon`). The arms go wide; what follows is `holdClap`.
 */
export function startClap(f: FighterState, ctx: CombatContext): boolean {
	const left = f.clapRest - ctx.tick;
	const bought = left > 0 && canBuyBack(f, "clap", left, ctx.freeSuper);
	if (left > 0 && !bought) {
		tooSoon(f, "clap", left, ctx);
		return false;
	}
	if (!f.grounded) {
		// (Pressed in the air, it waits a moment for the landing.)
		if (f.buffer && f.buffer.ticks <= 1) refuse(f, "clap", "air", ctx);
		return false;
	}
	if (bought && !ctx.freeSuper) spendSuper(f, "clap");
	f.buffer = null;
	setAction(f, "clap", CLAP.startup + CLAP.swing + CLAP.recovery[0]);
	f.action.charge = 0;
	// (Knocked out of it before the hands meet, they still wait a while for the next.)
	f.clapRest = ctx.tick + CLAP.spoiled;
	f.sprint = 0;
	f.sprintKeep = 0;
	ctx.events.push({ type: "clapStart", tick: ctx.tick, who: f.index, ...(bought && { bought }) });
	return true;
}

/**
 * A clap under way, a tick on: with the arms wide it holds there, gathering,
 * while the button is held (the action's clock stops, as a charged strike's
 * does); let go, or at full power, the hands come in.
 */
export function holdClap(f: FighterState, held: boolean, ctx: CombatContext): void {
	const a = f.action;
	if (a.power !== undefined) {
		if (a.frame >= a.duration) f.action = freeAction();
		return;
	}
	if (a.frame < CLAP.startup) return;
	const charge = a.charge ?? 0;
	if (held && charge < CLAP.max) {
		a.charging = true;
		a.charge = charge + 1;
		if (a.charge === CLAP.held) ctx.events.push({ type: "clapCharge", tick: ctx.tick, who: f.index });
		return;
	}
	a.charging = false;
	a.power = Math.min(1, charge / CLAP.max);
	a.duration = CLAP.startup + CLAP.swing + Math.round(range(CLAP.recovery, a.power));
	f.clapRest = ctx.tick + CLAP.swing + CLAP.rest;
}

/** Gathering for one (arms wide or going wide, the hands not yet on their way in)? */
export function gathering(f: Readonly<FighterState>): boolean {
	return f.action.kind === "clap" && f.action.power === undefined;
}

/**
 * The frame the hands meet: the wave leaves them (once). Null on any other
 * frame. It sets off from in front of the chest, the way they face.
 */
export function letClap(f: FighterState, ctx: CombatContext): Wave | null {
	const a = f.action;
	if (a.kind !== "clap" || a.power === undefined || a.connected || f.hitStop > 0) return null;
	if (a.frame < CLAP.startup + CLAP.swing) return null;
	a.connected = true;
	const fwd = forwardOf(f);
	const s = bodyScale(f.def);
	const power = a.power;
	const wave: Wave = {
		by: f.index,
		x: f.pos.x + fwd.x * CLAP.hands[0] * s,
		y: f.pos.y + CLAP.hands[1] * s,
		z: f.pos.z + fwd.z * CLAP.hands[0] * s,
		dirX: fwd.x,
		dirZ: fwd.z,
		power,
		reach: range(CLAP.reach, power),
		at: 0,
		up: range(CLAP.height, power),
		// (Down to the ground they stand on and a little under: what lies on it is swept along.)
		down: CLAP.hands[1] * s + 0.4,
		met: false,
		broke: 0,
		cracked: false,
	};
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
	});
	return wave;
}

/**
 * The wave reaching the opponent, `d` metres out: hurt and flung along it,
 * by how strong it was and how far it had come. A guard facing it takes a
 * share and is shoved back (near full power it goes through); a dodge takes
 * nothing, and nor does anyone already down or tearing through it. Returns
 * whether it threw them (so whatever they were carrying is dropped).
 */
export function clapHits(g: FighterState, v: FighterState, w: Readonly<Wave>, d: number, ctx: CombatContext): boolean {
	if (outOfTheWay(v) || tearing(v)) return false;
	let dx = v.pos.x - w.x;
	let dz = v.pos.z - w.z;
	const flat = Math.hypot(dx, dz);
	if (flat > 1e-3) {
		dx /= flat;
		dz /= flat;
	} else {
		dx = w.dirX;
		dz = w.dirZ;
	}
	const left = waveLeft(d, w.reach, CLAP.edge);
	const worth = range(CLAP.damage, w.power) * left;
	const strength = strengthOf(worth);
	const point: Vec3 = { x: v.pos.x, y: v.pos.y + centreOffset(v.def), z: v.pos.z };
	const stop = Math.round(range(CLAP.hitStop, w.power) * left);
	v.hitStop = stop;
	const guarding = (v.action.kind === "guard" || v.action.kind === "blockstun") && v.grounded && isInFront(v, g);
	const through = w.power >= CLAP.guardBreak;
	if (guarding && !through && !throughGuard(v, worth)) {
		// Braced against it: a share gets through, and they're shoved back on their feet.
		wearGuard(v, worth, ctx.tick);
		v.hp = Math.max(1, v.hp - Math.round(units(worth) * DAMAGE.chip * g.def.power * (ctx.damageScale ?? 1)));
		setAction(v, "blockstun", CLAP.blockstun);
		v.vel.x = (dx * CLAP.shove * left) / v.def.weight;
		v.vel.z = (dz * CLAP.shove * left) / v.def.weight;
		v.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: 1.2, blocked: true };
		ctx.events.push({
			type: "block",
			tick: ctx.tick,
			attacker: g.index,
			victim: v.index,
			move: "clap",
			point,
			strength,
			gone: guardGone(v),
		});
		return false;
	}
	if (guarding) {
		const base = { tick: ctx.tick, attacker: g.index, victim: v.index, point };
		ctx.events.push({ ...base, type: "guardBreak", worn: !through });
		renewGuard(v);
	}
	const damage = hurt(v, units(worth) * g.def.power, ctx);
	setAction(v, "launched");
	v.action.popped = v.hp > 0;
	if (g.action.kind === "clap") {
		g.action.landed = true;
		g.action.landedAt = ctx.tick;
		g.action.duration = Math.min(g.action.duration, g.action.frame + CLAP.after);
	}
	v.vel.x = (dx * range(CLAP.fling, w.power) * left) / v.def.weight;
	v.vel.z = (dz * range(CLAP.fling, w.power) * left) / v.def.weight;
	// (Up nearly as hard however far off: it's the wave under them that takes their feet.)
	v.vel.y = Math.max(CLAP.least, (range(CLAP.lift, w.power) * (0.6 + 0.4 * left)) / v.def.weight);
	v.grounded = false;
	v.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: 1.2, blocked: false };
	if (v.hp <= 0) {
		v.koed = true;
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: g.index });
	}
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: g.index,
		victim: v.index,
		move: "clap",
		damage,
		counter: false,
		launch: true,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
	});
	return true;
}
