import { DAMAGE, strengthOf, units } from "../content/damage";
import { bodyScale } from "../content/fighters";
import { DUCK, FLOW } from "../content/flow";
import type { PropKind } from "../content/props";
import { type Quat, SWUNG, type SwingPlace, swingOf, swingPlace, swingReach, swungAs } from "../content/swings";
import * as maths from "../maths";
import {
	COUNTER_HITSTOP,
	COUNTER_HITSTUN,
	type CombatContext,
	hurt,
	isCounterHit,
	isInFront,
	isInvulnerable,
	JUGGLE_DECAY,
	turnAside,
} from "./combat";
import { coast, type FighterState, fall, forwardOf, freeAction, setAction } from "./fighter";
import { guardGone, renewGuard, throughGuard, wearGuard } from "./guard";
import { DT } from "./time";
import type { Vec3 } from "./vec";

/**
 * Swinging what's been picked up (see SWINGS): starting it, stepping in with it, and what it does to the opponent when
 * it comes round or down on them. What it does on its way to everything else (walls, props, whoever is in the street)
 * is the simulation's business (`Sim.swingOn`).
 */

/** Punch, with something in hand that can be swung. False (and nothing happens) if it can only be thrown. */
export function startSwing(f: FighterState, opp: Readonly<FighterState>, ctx: CombatContext): boolean {
	const kind = f.holdingKind;
	const s = kind && swingOf(kind);
	if (!kind || !s || !f.grounded) return false;
	const prop = f.holding;
	f.buffer = null;
	setAction(f, "swing", s.startup + s.active + s.recovery);
	f.action.swung = kind;
	f.action.lungeSpeed = stepIn(f, opp, kind, s.startup);
	ctx.events.push({ type: "swing", tick: ctx.tick, who: f.index, prop, how: s.how });
	return true;
}

/** How fast they have to go to be near enough by the time it comes round (m/s): none, if they are or can't be. */
function stepIn(f: Readonly<FighterState>, opp: Readonly<FighterState>, kind: PropKind, frames: number): number {
	if (Math.abs(opp.pos.y - f.pos.y) > 0.8 || isInvulnerable(opp)) return 0;
	const far = maths.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z);
	const need = (far - swingReach(kind, bodyScale(f.def), opp.def.radius)) / (frames * DT);
	return need > 0 && need <= FLOW.stepInSpeed ? need : 0;
}

/** This tick's movement: up to them while it's wound back, and planted once it's on its way. */
export function swingMove(f: FighterState): Vec3 {
	const a = f.action;
	const s = a.swung && swingOf(a.swung);
	if (s && a.lungeSpeed && a.frame < s.startup) {
		const fwd = forwardOf(f);
		f.vel.x = fwd.x * a.lungeSpeed;
		f.vel.z = fwd.z * a.lungeSpeed;
		return fall(f);
	}
	return coast(f, 50);
}

/** A swing under way: when it's over (sooner once it has landed), and whether they still have hold of it. True if they're free. */
export function swingDone(f: FighterState): boolean {
	const a = f.action;
	const s = a.swung && swingOf(a.swung);
	const early = s && a.landed && f.holding < 0 && a.frame >= s.startup + s.active + Math.ceil(s.recovery * s.landed);
	if (a.frame < a.duration && !early) return false;
	// (Swept round, it's back over their head by now.)
	if (f.holding >= 0) setAction(f, "carry");
	else f.action = freeAction();
	return true;
}

/** The frame a swing is really on: held on something part of a tick back, it's that much behind for the rest of it. */
export function swingFrame(f: Readonly<FighterState>): number {
	return Math.max(0, f.action.frame - (f.action.behind ?? 0));
}

/** Can it land, this many frames in? */
export function swingLands(kind: PropKind, frame: number): boolean {
	const s = swingOf(kind);
	return s !== null && frame > s.startup && frame <= s.startup + s.active;
}

/** Something swung, in the world: where the middle of it is, how it lies, and which way it's on its way (a unit vector). */
export interface Swung {
	at: Vec3;
	q: Quat;
	way: Vec3;
	/** Along the ground from whoever swings it, toward its far end (a unit vector). */
	out: { x: number; z: number };
	/** How it is against them (see `swingPlace`). */
	place: SwingPlace;
}

/** Where a fighter's swing has it, so many frames in (whole or part). */
export function swungAt(f: Readonly<FighterState>, kind: PropKind, frame: number): Swung {
	const place = { x: 0, y: 0, z: 0, turn: 0, tip: 0, into: 0 };
	swingPlace(kind, frame, bodyScale(f.def), place, f.action.checked);
	const facing = f.facing + place.turn;
	const x = maths.sin(facing);
	const z = maths.cos(facing);
	const at = {
		x: f.pos.x + z * place.x + x * place.z,
		y: f.pos.y + place.y,
		z: f.pos.z - x * place.x + z * place.z,
	};
	// (Round to their left; or over and down in front of them.)
	const way = swingOf(kind)?.how === "round" ? { x: z, y: 0, z: -x } : { x: x * 0.6, y: -0.8, z: z * 0.6 };
	return { at, q: swungAs(kind, place, f.facing, f.holdingTurn), way, out: { x, z }, place };
}

/** What came of a swing that reached them: null, if it went over them or they weren't there to be hit. */
export type SwungOnto = "hit" | "block" | "parry" | null;

/** It has come round (or down) on the opponent, there: `mass` is how heavy it is (kg). */
export function swingOnto(
	f: FighterState,
	v: FighterState,
	kind: PropKind,
	point: Vec3,
	swung: Readonly<Swung>,
	mass: number,
	ctx: CombatContext,
): SwungOnto {
	const s = swingOf(kind);
	const a = f.action;
	if (!s || isInvulnerable(v)) return null;
	const low = v.action.kind === "duck" && v.action.frame >= DUCK.low[0] && v.action.frame < DUCK.low[1];
	if (s.how === "round" && low) {
		if (!a.slipped) {
			a.slipped = true;
			ctx.events.push({ type: "slip", tick: ctx.tick, attacker: f.index, who: v.index, move: "swing", point });
		}
		return null;
	}
	const strength = strengthOf(s.damage);
	const front = v.grounded && isInFront(v, f);
	const guarding = v.action.kind === "guard" || v.action.kind === "blockstun";
	if (front && v.action.parryOk && (guarding || v.action.kind === "hitstun")) {
		turnAside(f, v, "swing", strength, point, ctx);
		return "parry";
	}
	a.connected = true;
	a.landedAt = ctx.tick;
	// Away from them, and the way it was going.
	const sideways = s.how === "round" ? 0.75 : 0;
	const fx = swung.out.x + swung.way.x * sideways;
	const fz = swung.out.z + swung.way.z * sideways;
	const l = maths.hypot(fx, fz) || 1;
	const dir = { x: fx / l, z: fz / l };
	const height = point.y - v.pos.y;
	const lastHit = { tick: ctx.tick, dirX: dir.x, dirZ: dir.z, strength, height, down: s.onto };
	if (front && guarding && !throughGuard(v, s.damage)) {
		// Some gets through, and it moves them: more, the heavier it is.
		wearGuard(v, s.damage, ctx.tick);
		v.hp = Math.max(1, v.hp - Math.round(units(s.damage) * DAMAGE.chip * f.def.power * (ctx.damageScale ?? 1)));
		setAction(v, "blockstun", SWUNG.guard);
		const k = Math.min(1, mass / SWUNG.stops);
		const push = (SWUNG.shoved[0] + (SWUNG.shoved[1] - SWUNG.shoved[0]) * k) / v.def.weight;
		v.vel.x = dir.x * push;
		v.vel.z = dir.z * push;
		f.hitStop = s.freeze - 2;
		v.hitStop = s.freeze - 2;
		v.lastHit = { ...lastHit, blocked: true };
		ctx.events.push({
			type: "block",
			tick: ctx.tick,
			attacker: f.index,
			victim: v.index,
			move: "swing",
			point,
			strength,
			gone: guardGone(v),
		});
		return "block";
	}
	if (front && guarding) {
		const base = { tick: ctx.tick, attacker: f.index, victim: v.index, point };
		ctx.events.push({ ...base, type: "guardBreak", worn: true });
		renewGuard(v);
	}
	a.landed = true;
	const counter = isCounterHit(v);
	const airborne = !v.grounded || v.action.kind === "launched";
	const worn = Math.max(FLOW.comboFloor, 1 - FLOW.comboDecay * v.worn);
	const damage = hurt(v, units(s.damage) * f.def.power * (counter ? DAMAGE.counter : 1), ctx);
	const launch = v.hp <= 0 || s.reels === null || airborne;
	v.vel.x = (dir.x * s.off) / v.def.weight;
	v.vel.z = (dir.z * s.off) / v.def.weight;
	if (launch) {
		setAction(v, "launched");
		const up = Math.max(s.up, airborne ? 5 : 4.5) / v.def.weight;
		v.vel.y = airborne ? up * maths.pow(JUGGLE_DECAY, v.juggles++) : up;
		v.grounded = false;
	} else setAction(v, "hitstun", Math.round(((s.reels ?? 0) + (counter ? COUNTER_HITSTUN : 0)) * worn));
	if (v.hp <= 0) {
		v.koed = true;
		const [along, lift] = ctx.sentOff ?? [7, 7];
		v.vel.x = dir.x * Math.max(s.off, along);
		v.vel.z = dir.z * Math.max(s.off, along);
		v.vel.y = Math.max(s.up, lift);
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: f.index });
	}
	f.hitStop = s.freeze + (counter ? COUNTER_HITSTOP : 0);
	v.hitStop = f.hitStop;
	v.lastHit = { ...lastHit, blocked: false };
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: f.index,
		victim: v.index,
		move: "swing",
		damage,
		counter,
		launch,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
	});
	return "hit";
}
