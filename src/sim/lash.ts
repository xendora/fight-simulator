import { strengthOf, units } from "../content/damage";
import { bodyScale } from "../content/fighters";
import { DUCK, FLOW } from "../content/flow";
import { LASH, lashBack, lashOut, range } from "../content/power";
import * as maths from "../maths";
import { bodyContact, type CombatContext, hurt, isInFront, isInvulnerable, turnAside } from "./combat";
import { centreOffset, type FighterState, fall, forwardOf, type Lash, setAction } from "./fighter";
import { guardSays, renewGuard, throughGuard, wearGuard } from "./guard";
import { tearing } from "./tear";
import { DT } from "./time";
import { angleDelta, type Vec3 } from "./vec";

/**
 * The undertow (see LASH), once it's let go: her scarf going out and coming
 * back, whom it finds, and hauling them in. (Gathering for one is the same as
 * for any hero's own: `ownPower.ts`. Whoever of the crowd is in its way is the
 * simulation's business: `stepCrowd` in rules/street.ts.)
 */

const DEG = Math.PI / 180;

/** Where it is, so far out from her hand. */
export const alongLash = (l: Readonly<Lash>, d: number): Vec3 => ({
	x: l.x + l.dirX * d,
	y: l.y + l.dirY * d,
	z: l.z + l.dirZ * d,
});

/** Out of her hand: level, the way she faces; or at the middle of them, if they're off the ground, or well above or below her. */
function letLash(f: FighterState, v: Readonly<FighterState>, power: number): Lash {
	const s = bodyScale(f.def);
	const fwd = forwardOf(f);
	const [ahead, up] = LASH.hand;
	const from = { x: f.pos.x + fwd.x * ahead * s, y: f.pos.y + up * s, z: f.pos.z + fwd.z * ahead * s };
	const reach = range(LASH.reach, power);
	let tilt = 0;
	if (Math.abs(v.pos.y - f.pos.y) > LASH.level) {
		const flat = Math.max(0.3, (v.pos.x - from.x) * fwd.x + (v.pos.z - from.z) * fwd.z);
		// (Rising or falling, they'll have gone on by the time it's there.)
		const there = Math.min(1, flat / reach) * LASH.out * 0.6 * DT;
		const rise = v.pos.y + centreOffset(v.def) + v.vel.y * there - from.y;
		tilt = Math.max(LASH.aims[0] * DEG, Math.min(LASH.aims[1] * DEG, maths.atan2(rise, flat)));
	}
	const level = maths.cos(tilt);
	return { ...from, dirX: fwd.x * level, dirY: maths.sin(tilt), dirZ: fwd.z * level, reach, at: 0, was: 0 };
}

/** It's on its way back, from where it is. */
function turn(l: Lash, frame: number): void {
	l.has = undefined;
	l.turned = { from: l.at, frame };
}

/** On its way back with nobody: it came to the end of itself, or up against something. */
function comesBack(g: FighterState, l: Lash, how: "solid" | "air", ctx: CombatContext): void {
	ctx.events.push({ type: "lashEnd", tick: ctx.tick, who: g.index, point: alongLash(l, l.at), far: l.at, how });
	turn(l, g.action.frame);
}

/** Both fighters' scarves, a tick on: out, onto whoever is there, and in again. */
export function resolveLash(fighters: readonly [FighterState, FighterState], ctx: CombatContext): void {
	/** Where each has got to the other, this tick. */
	const found: [Vec3 | null, Vec3 | null] = [null, null];
	for (const g of fighters) {
		const v = fighters[1 - g.index] as FighterState;
		const a = g.action;
		// (Knocked out of it with someone on the end of it: they're loose.)
		if (v.action.hauled !== undefined && !(a.kind === "lash" && a.lash?.has)) loose(v);
		if (a.kind !== "lash" || a.power === undefined || g.hitStop > 0) continue;
		const t = a.frame - LASH.startup - LASH.swing;
		if (t < 0) continue;
		if (!a.lash) {
			a.connected = true;
			a.lash = letLash(g, v, a.power);
			const { x, y, z, dirX, dirY, dirZ, reach } = a.lash;
			const base = { tick: ctx.tick, who: g.index, point: { x, y, z } };
			ctx.events.push({ ...base, type: "lash", dirX, dirY, dirZ, power: a.power, reach });
		}
		const l = a.lash;
		l.was = l.at;
		if (l.has) haulIn(g, v, l, ctx);
		else if (l.turned) l.at = lashBack(a.frame - l.turned.frame, l.turned.from);
		else found[g.index] = goesOut(g, v, l, t, ctx);
	}
	for (const g of fighters) {
		const l = g.action.lash;
		const point = found[g.index];
		if (!l || !point) continue;
		// (Each on the other, the very same tick: the two of them tangle, and neither has anybody.)
		if (found[1 - g.index]) comesBack(g, l, "solid", ctx);
		else finds(g, fighters[1 - g.index] as FighterState, l, point, ctx);
	}
}

/** Its end on its way out, a tick on: as far as the first thing in its way. If that's them, where it touches them. */
function goesOut(g: FighterState, v: FighterState, l: Lash, t: number, ctx: CombatContext): Vec3 | null {
	const from = l.at;
	let to = lashOut(t, l.reach);
	const dir = { x: l.dirX, y: l.dirY, z: l.dirZ };
	const ahead = to - from + LASH.wide;
	const clear = ctx.line?.(alongLash(l, from), dir, ahead) ?? ahead;
	const stopped = clear < ahead;
	if (stopped) to = from + Math.max(0, Math.min(to - from, clear - 0.05));
	if (!isInvulnerable(v) && !tearing(v)) {
		const steps = Math.max(1, Math.ceil((to - from) / 0.15));
		for (let i = 0; i <= steps; i++) {
			const d = from + ((to - from) * i) / steps;
			const at = alongLash(l, d);
			const { point, dist } = bodyContact(v, at);
			if (dist > LASH.wide + v.def.radius) continue;
			if (ducksIt(g, v, at)) {
				if (g.action.slipped) break;
				g.action.slipped = true;
				ctx.events.push({ type: "slip", tick: ctx.tick, attacker: g.index, who: v.index, move: "lash", point });
				break;
			}
			l.at = d;
			return point;
		}
	}
	l.at = to;
	if (stopped || t >= LASH.out) comesBack(g, l, stopped ? "solid" : "air", ctx);
	return null;
}

/** Does it go over the head of someone ducking? By how high it's thrown, as a strike does (see DUCK). */
function ducksIt(g: Readonly<FighterState>, v: Readonly<FighterState>, at: Readonly<Vec3>): boolean {
	const a = v.action;
	if (a.kind !== "duck" || a.frame < DUCK.low[0] || a.frame >= DUCK.low[1]) return false;
	return (at.y - g.pos.y) / bodyScale(g.def) + g.pos.y - v.pos.y >= DUCK.under;
}

/** It has got to them: turned aside, or round the middle of them (behind a guard, too), and in they come. */
function finds(g: FighterState, v: FighterState, l: Lash, point: Vec3, ctx: CombatContext): void {
	const a = g.action;
	const front = v.grounded && isInFront(v, g);
	const guarding = v.action.kind === "guard" || v.action.kind === "blockstun";
	if (front && v.action.parryOk && (guarding || v.action.kind === "hitstun")) {
		turnAside(g, v, "lash", LASH.turned, point, ctx);
		return;
	}
	const worth = range(LASH.damage, a.power ?? 0);
	const strength = strengthOf(worth);
	const near = (LASH.haul.to * (bodyScale(g.def) + bodyScale(v.def))) / 2;
	const far = maths.hypot(g.pos.x - v.pos.x, g.pos.z - v.pos.z) || 1;
	const dirX = (g.pos.x - v.pos.x) / far;
	const dirZ = (g.pos.z - v.pos.z) / far;
	const base = { tick: ctx.tick, attacker: g.index, victim: v.index, point };
	const ends = { type: "lashEnd", tick: ctx.tick, who: g.index, point, far: l.at } as const;
	l.has = { frame: a.frame, stuck: 0 };
	a.landed = true;
	a.landedAt = ctx.tick;
	a.duration = a.frame + LASH.haul.most + LASH.after + 1;
	g.hitStop = LASH.hitStop;
	v.hitStop = LASH.hitStop;
	v.lastHit = { tick: ctx.tick, dirX, dirZ, strength, height: point.y - v.pos.y, blocked: guarding && front };
	if (guarding && front) {
		if (!throughGuard(v, LASH.tug.wears)) {
			// (No hurt, and it holds: but it's a guard with their feet going from under it.)
			wearGuard(v, LASH.tug.wears, ctx.tick);
			setAction(v, "blockstun", LASH.haul.most + LASH.tug.blockstun);
			v.action.hauled = Math.max(near, far - (far - near) * LASH.tug.share);
			ctx.events.push({ ...base, type: "block", move: "lash", strength, ...guardSays(v) });
			ctx.events.push({ ...ends, how: "guard" });
			return;
		}
		ctx.events.push({ ...base, type: "guardBreak", worn: true });
		renewGuard(v);
	}
	const damage = hurt(v, units(worth) * g.def.power, ctx);
	const out = v.hp <= 0;
	if (out) {
		// (Enough to finish them: off their feet, to her.)
		setAction(v, "launched");
		v.vel.x = (dirX * 8) / v.def.weight;
		v.vel.z = (dirZ * 8) / v.def.weight;
		v.vel.y = 6 / v.def.weight;
		v.grounded = false;
		v.koed = true;
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: g.index });
	} else {
		setAction(v, "hitstun", LASH.haul.most + LASH.short);
		v.action.hauled = near;
	}
	const { comboHits: combo, comboDamage } = v;
	ctx.events.push({
		...base,
		type: "hit",
		move: "lash",
		damage,
		counter: false,
		launch: out,
		combo,
		comboDamage,
		strength,
	});
	ctx.events.push({ ...ends, how: "them" });
}

/** Hauling: till they're in front of her, or something in the way won't have it. */
function haulIn(g: FighterState, v: FighterState, l: Lash, ctx: CombatContext): void {
	const a = g.action;
	const { action } = v;
	if (action.hauled === undefined) {
		// (Something else has them now, or they've broken out of it.)
		turn(l, a.frame);
		a.duration = a.frame + LASH.back;
		return;
	}
	const far = maths.hypot(g.pos.x - v.pos.x, g.pos.z - v.pos.z);
	l.at = Math.min(l.at, far);
	const has = l.has as NonNullable<Lash["has"]>;
	const there = far - action.hauled <= 0.06;
	const went = maths.hypot(v.pos.x - v.prevPos.x, v.pos.y - v.prevPos.y, v.pos.z - v.prevPos.z);
	has.stuck = action.frame > LASH.haul.ramp && went < 0.04 ? has.stuck + 1 : 0;
	if (!there && has.stuck < LASH.haul.stuck && action.frame < LASH.haul.most) return;
	const guarded = action.kind === "blockstun";
	if (guarded) {
		action.hauled = undefined;
		action.duration = action.frame + LASH.tug.blockstun;
	} else if (there) {
		// (Worn down by a long run of blows, they're over it sooner: see FLOW.comboDecay. It was one itself.)
		const worn = Math.max(FLOW.comboFloor, 1 - FLOW.comboDecay * (v.worn - 1));
		setAction(v, "hitstun", Math.round(LASH.reels * worn));
		v.action.thrownOff = true;
	} else loose(v);
	v.vel.x = 0;
	v.vel.z = 0;
	const point = { x: v.pos.x, y: v.pos.y + centreOffset(v.def), z: v.pos.z };
	ctx.events.push({ type: "lashHauled", tick: ctx.tick, who: g.index, victim: v.index, point, short: !there });
	turn(l, a.frame);
	a.duration = a.frame + (guarded ? LASH.tug.after : there ? LASH.after : LASH.back);
}

/** Let go of on the way: a moment's stagger, and no further than that takes them. */
function loose(v: FighterState): void {
	v.action.hauled = undefined;
	v.action.duration = Math.min(v.action.duration, v.action.frame + LASH.short);
	const speed = maths.hypot(v.vel.x, v.vel.z);
	if (speed <= LASH.staggers) return;
	v.vel.x *= LASH.staggers / speed;
	v.vel.z *= LASH.staggers / speed;
}

/** This tick's movement of someone being hauled in, along the ground or down out of the air; null if they aren't. */
export function hauledIn(v: FighterState, g: Readonly<FighterState>): Vec3 | null {
	const a = v.action;
	if (a.hauled === undefined) return null;
	const dx = g.pos.x - v.pos.x;
	const dz = g.pos.z - v.pos.z;
	const far = maths.hypot(dx, dz) || 1;
	const left = Math.max(0, far - a.hauled);
	// (Off with a jerk, and slowing as they get there.)
	const speed = Math.min(LASH.haul.speed * Math.min(1, (a.frame + 1) / LASH.haul.ramp), left / (2 * DT));
	v.vel.x = (dx / far) * speed;
	v.vel.z = (dz / far) * speed;
	const turns = LASH.haul.turn * DT;
	const facing = v.facing + Math.max(-turns, Math.min(turns, angleDelta(v.facing, maths.atan2(dx, dz))));
	v.facing = maths.atan2(maths.sin(facing), maths.cos(facing));
	const up = g.pos.y - v.pos.y;
	if (v.grounded && up < 0.25) return fall(v);
	// Down out of the air (or up to her), to be level with her as they get there.
	v.vel.y = Math.max(-16, Math.min(10, (up * speed) / Math.max(0.25, left)));
	v.grounded = false;
	return { x: v.vel.x * DT, y: v.vel.y * DT, z: v.vel.z * DT };
}
