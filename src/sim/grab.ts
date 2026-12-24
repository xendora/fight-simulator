import { strengthOf, units } from "../content/damage";
import { bodyScale, fighterHeight } from "../content/fighters";
import { GUARD } from "../content/flow";
import {
	CLINCH,
	DRIVE,
	FAREWELL,
	FINISHES,
	type FinishDef,
	GRAB,
	type GrabFinish,
	HIP_THROW,
	HURL,
	isOwnFinish,
	LEG_SMASH,
	OWN_FINISH,
	PLUMMET,
	PLUMMET_LAND,
	SUPER,
	SUPER_HURL,
	smashPath,
	THROW_ONTO,
	throwArc,
	VICE,
} from "../content/grabs";
import { POUNCE } from "../content/power";
import { FIRE } from "../content/props";
import { STAIRS } from "../content/stairs";
import * as maths from "../maths";
import { type CombatContext, hurt, isInFront, isInvulnerable } from "./combat";
import {
	type FighterState,
	fall,
	forwardOf,
	freeAction,
	JUMP_BUFFER_TICKS,
	setAction,
	spendSuper,
	superParts,
} from "./fighter";
import { wearGuard } from "./guard";
import type { InputFrame } from "./input";
import { refuse } from "./refused";
import { DT } from "./time";
import { angleDelta, type Vec3 } from "./vec";

/** Fastest a held fighter is pulled into place, metres per tick. */
const PULL = 0.12;

/**
 * Grab rules: catching, holding, the two finishes and breaking free.
 * Starting a grab is in combat.ts with the other buttons; everything after
 * the reach is here.
 */

/**
 * Can this fighter still break out of the other's hands? Caught standing, for GRAB.breakWindow from the catch, whatever
 * the one holding them does with it, till a blow of it has landed. (Taken by the ankle off the floor, there's no
 * getting out of it.)
 */
export function canBreak(v: Readonly<FighterState>, g: Readonly<FighterState>): boolean {
	const a = v.action;
	const struck = isOwnFinish(g.action.kind) && g.action.hits > 0;
	return a.kind === "held" && a.finish !== "legSmash" && a.frame < GRAB.breakWindow && !struck;
}

/**
 * Whoever is held and has pressed Grab in time breaks free. Asked of both fighters before either of them decides
 * anything this tick, so it comes to the same from either side: a break pressed on the very tick a finish starts, or
 * lands, is in time.
 */
export function breakOut(fighters: readonly [FighterState, FighterState], ctx: CombatContext): void {
	for (const f of fighters) {
		const other = fighters[1 - f.index] as FighterState;
		if (f.buffer?.button === "Grab" && canBreak(f, other)) breakFree(f, other, ctx);
	}
}

/** Is this fighter in a state a grab can catch? Strikes and stagger protect; so does being off the ground. */
function catchable(v: FighterState): boolean {
	if (!v.grounded || isInvulnerable(v)) return false;
	switch (v.action.kind) {
		case "free":
		case "guard":
		case "parryWhiff":
		case "stunned":
		case "deflected":
		case "attack":
		case "dodge":
		// (Under a strike, but not out of reach of two hands. Rolling, once they can be touched at all. Dashing onto them.)
		case "duck":
		case "roll":
		case "dash":
		case "landing":
		case "grab":
			return true;
		default:
			return false;
	}
}

function reaching(f: FighterState): boolean {
	const a = f.action;
	return a.kind === "grab" && a.frame >= GRAB.startup && a.frame < GRAB.startup + GRAB.active;
}

function inReach(g: FighterState, v: FighterState, ctx: CombatContext): boolean {
	const d = maths.hypot(v.pos.x - g.pos.x, v.pos.z - g.pos.z);
	const high = ctx.stairs?.(g) || ctx.stairs?.(v) ? STAIRS.grabs : 0.5;
	return (
		d <= g.def.radius + v.def.radius + GRAB.reach * bodyScale(g.def) &&
		Math.abs(v.pos.y - g.pos.y) < high &&
		isInFront(g, v)
	);
}

/**
 * Check both fighters' grabs. Run after strikes are resolved, so a strike
 * that lands the same tick wins. Two grabs catching each other cancel out.
 */
export function resolveGrabs(fighters: readonly [FighterState, FighterState], ctx: CombatContext): void {
	// In the air, someone off the ground too can be caught and driven down.
	for (const g of fighters) {
		const v = fighters[1 - g.index] as FighterState;
		if (g.hitStop === 0 && reachingInAir(g) && airCatchable(v) && inAirReach(g, v)) {
			startPlummet(g, v, ctx);
			return;
		}
	}
	// Someone lying on the floor can be taken by the ankle.
	for (const g of fighters) {
		const v = fighters[1 - g.index] as FighterState;
		if (g.hitStop === 0 && reaching(g) && byTheAnkle(g, v, ctx.room)) {
			startLegSmash(g, v, ctx);
			return;
		}
	}
	const catches = fighters.filter((g) => {
		const v = fighters[1 - g.index] as FighterState;
		return g.hitStop === 0 && reaching(g) && catchable(v) && inReach(g, v, ctx);
	});
	if (catches.length === 2) {
		breakFree(fighters[0], fighters[1], ctx);
		return;
	}
	const g = catches[0];
	if (!g) return;
	const v = fighters[1 - g.index] as FighterState;
	setAction(g, "hold", GRAB.holdMax);
	setAction(v, "held");
	for (const f of [g, v]) {
		f.vel.x = 0;
		f.vel.z = 0;
		f.hitStop = GRAB.catchStop;
	}
	ctx.events.push({ type: "grabbed", tick: ctx.tick, attacker: g.index, victim: v.index, point: between(g, v) });
}

/** An air grab's hands can catch this frame. */
function reachingInAir(f: FighterState): boolean {
	const a = f.action;
	return (
		a.kind === "airGrab" && !f.grounded && a.frame >= PLUMMET.startup && a.frame < PLUMMET.startup + PLUMMET.active
	);
}

/** Off the ground and open to it: jumping, falling, flying from a launcher (not hurled at the far wall). */
function airCatchable(v: FighterState): boolean {
	if (v.grounded || isInvulnerable(v)) return false;
	const k = v.action.kind;
	// (Already being thrown down: once is enough.)
	if (k === "launched") return v.action.landDamage === undefined;
	return k === "free" || k === "attack" || k === "airGrab" || k === "stomp";
}

function inAirReach(g: FighterState, v: FighterState): boolean {
	const d = maths.hypot(v.pos.x - g.pos.x, v.pos.z - g.pos.z);
	return (
		d <= g.def.radius + v.def.radius + PLUMMET.reach * bodyScale(g.def) &&
		Math.abs(v.pos.y - g.pos.y) <= PLUMMET.reachUp * bodyScale(g.def) &&
		isInFront(g, v)
	);
}

/**
 * The catch: they're turned over and driven straight down, landing on their
 * back (the landing hurts: see `landThrow`); the grabber drops after them,
 * a little back.
 */
function startPlummet(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const fwd = forwardOf(g);
	setAction(g, "plummet", PLUMMET.frames);
	g.vel.x = -fwd.x * PLUMMET.back;
	g.vel.z = -fwd.z * PLUMMET.back;
	g.vel.y = -PLUMMET.follow;
	setAction(v, "launched");
	const a = v.action;
	a.landDamage = units(PLUMMET.damage) * g.def.power;
	a.landKind = "plummet";
	a.dirX = fwd.x;
	a.dirZ = fwd.z;
	a.fromY = v.pos.y;
	a.spinFrom = PLUMMET.spinFrom;
	a.spinTo = PLUMMET.spinTo;
	v.vel.x = fwd.x * PLUMMET.along;
	v.vel.z = fwd.z * PLUMMET.along;
	v.vel.y = -PLUMMET.drive;
	v.grounded = false;
	g.hitStop = PLUMMET.catchStop;
	v.hitStop = PLUMMET.catchStop;
	// (Where the hands took hold, so they're drawn on them: about the chest.)
	g.action.strikeAt = { x: v.pos.x, y: v.pos.y + 1.25 * bodyScale(v.def), z: v.pos.z };
	ctx.events.push({ type: "grabbed", tick: ctx.tick, attacker: g.index, victim: v.index, point: between(g, v) });
	ctx.events.push({ type: "finish", tick: ctx.tick, who: g.index, finish: "plummet" });
}

/** Holding, finishing and breaking free. Called after decide(), not during hit-stop. */
export function decideGrab(f: FighterState, opp: FighterState, ctx: CombatContext): void {
	const a = f.action;
	switch (a.kind) {
		case "airGrab":
			// (Empty-handed: it's over once they're down, or the reach has run its course.)
			if ((f.grounded && a.frame > 1) || a.frame >= a.duration) f.action = freeAction();
			return;
		case "plummet":
			if (a.frame >= a.duration) f.action = freeAction();
			return;
		case "hold": {
			if (opp.action.kind !== "held") {
				f.action = freeAction();
				return;
			}
			// On a flight of stairs there's no standing and holding anybody: once they've had their chance to break out of
			// it, they're thrown down it, whatever's pressed.
			const down = ctx.stairs?.(f) ?? ctx.stairs?.(opp);
			if (down) {
				if (a.frame > GRAB.breakWindow) throwDown(f, opp, down, ctx);
				return;
			}
			const b = f.buffer;
			// Jump, with the meter full: the super hurl.
			if (f.jumpBuffer === JUMP_BUFFER_TICKS) noSuper(f, ctx);
			if (f.jumpBuffer > 0 && superReady(f, ctx)) startSuperHurl(f, opp, ctx);
			// Striking in the clinch, or running them into something (see CLINCH, DRIVE).
			else if (b?.button === "Tear") startFinish(f, opp, "headbutt", ctx);
			else if (b?.button === "Clap") startFinish(f, opp, OWN_FINISH[f.def.moveset], ctx);
			else if (b?.button === "Dodge") startDrive(f, opp, b.moveX, b.moveZ, ctx);
			else if (b?.button === "Kick") startFinish(f, opp, "takedown", ctx);
			else if (b?.button === "Punch" || b?.button === "Grab" || a.frame >= a.duration) {
				// Grab again: the same throw, let go as a hurl.
				const hurl = b?.button === "Grab";
				startFinish(f, opp, "throw", ctx, hurl);
				f.action.hurl = hurl;
			}
			return;
		}
		case "headbutt":
			if (a.frame === FINISHES.headbutt.impact && opp.action.kind === "held") headbutt(f, opp, ctx);
			if (a.frame >= a.duration) f.action = freeAction();
			return;
		case "knees": {
			const holding = opp.action.kind === "held" && opp.action.finish === "knees";
			// Each knee once: its freeze holds the frame, so it would come round again.
			const which = (CLINCH.knees as readonly number[]).indexOf(a.frame);
			if (holding && which >= a.hits) {
				a.hits = which + 1;
				knee(f, opp, which === CLINCH.knees.length - 1, ctx);
			}
			if (a.frame >= a.duration || (!holding && a.hits < CLINCH.knees.length)) f.action = freeAction();
			return;
		}
		case "vice": {
			const holding = opp.action.kind === "held" && opp.action.finish === "vice";
			const which = (VICE.squeezes as readonly number[]).indexOf(a.frame);
			if (holding && which >= a.hits) {
				a.hits = which + 1;
				clinchBlow(f, opp, FINISHES.vice, 1.2, a.hits === VICE.squeezes.length, ctx);
			} else if (holding && a.frame === VICE.release) setDown(f, opp, ctx);
			// (Out of his arms before he let go of them: knocked out in them, or broken free.)
			if (a.frame >= a.duration || (!holding && a.frame < VICE.release)) f.action = freeAction();
			return;
		}
		case "farewell":
			if (a.frame === FINISHES.farewell.impact && opp.action.kind === "held") farewell(f, opp, ctx);
			if (a.frame >= a.duration) f.action = freeAction();
			return;
		case "drive":
			driving(f, opp, ctx);
			return;
		case "throw":
		case "takedown": {
			const fin = FINISHES[a.kind];
			if (a.frame === fin.impact && opp.action.kind === "held") impact(f, opp, fin, ctx);
			if (a.frame >= fin.duration) f.action = freeAction();
			return;
		}
		case "superHurl": {
			if (a.frame === SUPER_HURL.release && opp.action.kind === "held") letFly(f, opp, ctx);
			if (a.frame >= SUPER_HURL.duration || (a.frame < SUPER_HURL.release && opp.action.kind !== "held")) {
				f.action = freeAction();
			}
			return;
		}
		case "legSmash": {
			const holding = opp.action.kind === "held" && opp.action.finish === "legSmash";
			// Each smash once: its freeze holds the frame, so it would come round again.
			const which = (LEG_SMASH.impacts as readonly number[]).indexOf(a.frame);
			if (holding && which >= a.hits) {
				a.hits = which + 1;
				smash(f, opp, ctx);
			}
			if (holding && a.frame === LEG_SMASH.release) toss(f, opp, ctx);
			if (a.frame >= LEG_SMASH.duration || (!holding && a.frame < LEG_SMASH.release)) f.action = freeAction();
			return;
		}
		case "held": {
			const k = opp.action.kind;
			const holding =
				k === "hold" ||
				k === "throw" ||
				k === "takedown" ||
				k === "headbutt" ||
				isOwnFinish(k) ||
				k === "drive" ||
				k === "legSmash" ||
				k === "superHurl";
			// (Breaking free is worked out for both before this: see breakOut.)
			if (!holding) f.action = freeAction();
			return;
		}
	}
}

/**
 * Movement while grabbing or held, or null to leave it to combat.act().
 * While holding, the stick picks where a throw will land: the grabber turns
 * away from it, since a hip throw sends the victim over their back. The one
 * held is kept in front of the grabber, facing them, and during a throw
 * follows the hip throw's path exactly.
 */
export function actGrab(f: FighterState, opp: FighterState, input: InputFrame): Vec3 | null {
	const a = f.action;
	if (a.kind === "hold" && maths.hypot(input.moveX, input.moveZ) > 0.3) {
		const want = maths.atan2(-input.moveX, -input.moveZ);
		const step = f.def.turnRate * GRAB.holdTurn * DT;
		f.facing += Math.max(-step, Math.min(step, angleDelta(f.facing, want)));
		f.facing = maths.atan2(maths.sin(f.facing), maths.cos(f.facing));
	}
	if (a.kind === "throw") return throwerMove(f);
	if (a.kind === "legSmash") return swingerMove(f);
	if (a.kind === "superHurl") return spinnerMove(f);
	if (a.kind === "launched" && a.rocket) return rocketMove(f);
	if (a.kind === "drive") return driverMove(f);
	if (a.kind !== "held") return null;
	if (a.finish === "drive" && opp.action.kind === "drive") return drivenMove(f, opp);
	if (a.finish === "throw" && opp.action.kind === "throw") return thrownMove(f, opp);
	if (a.finish === "superHurl" && opp.action.kind === "superHurl") return spunMove(f, opp);
	if (a.finish === "legSmash" && opp.action.kind === "legSmash") return swungMove(f, opp);
	const fwd = forwardOf(opp);
	const hugged = opp.action.kind === "vice" && opp.action.frame <= (VICE.squeezes.at(-1) as number);
	const gap = ((hugged ? VICE.gap : GRAB.holdGap) * (bodyScale(opp.def) + bodyScale(f.def))) / 2;
	let dx = opp.pos.x + fwd.x * gap - f.pos.x;
	let dz = opp.pos.z + fwd.z * gap - f.pos.z;
	const d = maths.hypot(dx, dz);
	if (d > PULL) {
		dx *= PULL / d;
		dz *= PULL / d;
	}
	f.facing = maths.atan2(-fwd.x, -fwd.z);
	f.vel.x = 0;
	f.vel.z = 0;
	const m = fall(f);
	return { x: dx, y: m.y, z: dz };
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const pairScale = (a: FighterState, b: FighterState) => (bodyScale(a.def) + bodyScale(b.def)) / 2;

/** The grabber steps in and turns their back into the victim. */
function throwerMove(g: FighterState): Vec3 {
	turnOnto(g);
	const a = g.action;
	const dx = a.dirX ?? 0;
	const dz = a.dirZ ?? 0;
	const h = HIP_THROW;
	const step = h.stepIn * bodyScale(g.def) * smoothstep(clamp01(a.frame / h.stepEnd));
	const turn = smoothstep(clamp01((a.frame - h.turnFrom) / (h.turnTo - h.turnFrom)));
	const facing = maths.atan2(-dx, -dz) + Math.PI * turn;
	g.facing = maths.atan2(maths.sin(facing), maths.cos(facing));
	g.vel.x = 0;
	g.vel.z = 0;
	const m = fall(g);
	return { x: (a.originX ?? g.pos.x) - dx * step - g.pos.x, y: m.y, z: (a.originZ ?? g.pos.z) - dz * step - g.pos.z };
}

/** Where the throw has the victim on this frame, on the ground plane. */
function thrownSpot(g: FighterState, v: FighterState, frame: number): { x: number; z: number } {
	const a = g.action;
	const dx = a.dirX ?? 0;
	const dz = a.dirZ ?? 0;
	const p = throwArc(frame);
	const s = pairScale(g, v);
	// Right of someone facing (dx, dz) is (-dz, dx).
	return {
		x: (a.originX ?? g.pos.x) + (dx * p.fwd - dz * p.side) * s,
		z: (a.originZ ?? g.pos.z) + (dz * p.fwd + dx * p.side) * s,
	};
}

/** The victim rides the throw: pulled off balance, loaded on the hip, rotated over it. */
/** Frames over which a thrown body is eased onto the throw's path. */
const THROW_EASE_IN = 4;

function thrownMove(v: FighterState, g: FighterState): Vec3 {
	const spot = thrownSpot(g, v, g.action.frame);
	v.facing = maths.atan2(g.action.dirX ?? 0, g.action.dirZ ?? 0);
	v.vel.x = 0;
	v.vel.z = 0;
	const m = fall(v);
	// Onto the throw's path over its first few frames (wherever the hold had them), not in one jump.
	const k = Math.min(1, (g.action.frame + 1) / THROW_EASE_IN);
	return { x: (spot.x - v.pos.x) * k, y: m.y, z: (spot.z - v.pos.z) * k };
}

/** What a throw from here would find to finish on (see THROW_ONTO): the way to it, radians. */
function findOnto(g: FighterState, v: FighterState, ctx: CombatContext): number | undefined {
	if (!ctx.onto) return undefined;
	const o = THROW_ONTO;
	const way = maths.atan2(g.action.dirX ?? 0, g.action.dirZ ?? 0);
	const r = v.def.radius;
	let best: number | undefined;
	let least = Number.POSITIVE_INFINITY;
	for (let k = 0; k * o.step <= o.off; k++) {
		for (const side of k === 0 ? [1] : [1, -1]) {
			const at = way + side * k * o.step;
			const far = ctx.onto(g.pos, maths.sin(at), maths.cos(at), o.near + r) - r;
			const cost = far + k * o.step * o.fancy;
			if (far >= o.near || cost >= least - 1e-6) continue;
			least = cost;
			best = at;
		}
	}
	return best;
}

/** With nothing solid to finish on: fuel burning where the throw will put them down, and nothing in the way of it. */
function findFire(g: FighterState, v: FighterState, ctx: CombatContext): number | undefined {
	const way = maths.atan2(g.action.dirX ?? 0, g.action.dirZ ?? 0);
	const lands = HIP_THROW.lands * pairScale(g, v);
	let best: number | undefined;
	let least: number = THROW_ONTO.off;
	for (const f of ctx.fires?.list ?? []) {
		const dx = f.at.x - g.pos.x;
		const dz = f.at.z - g.pos.z;
		const d = maths.hypot(dx, dz);
		if (f.prop >= 0 || Math.abs(d - lands) > FIRE.fuel.radius || Math.abs(f.at.y - g.pos.y) > FIRE.fuel.up) continue;
		const at = maths.atan2(dx, dz);
		const off = Math.abs(angleDelta(way, at));
		if (off >= least || (ctx.room?.(g.pos, dx / d, dz / d, lands) ?? lands) < lands) continue;
		least = off;
		best = at;
	}
	return best;
}

/** Brought round toward it, while they're still being pulled off balance. */
function turnOnto(g: FighterState): void {
	const a = g.action;
	if (a.onto === undefined || a.frame > HIP_THROW.loaded) return;
	const way = maths.atan2(a.dirX ?? 0, a.dirZ ?? 0);
	const turn = angleDelta(way, a.onto);
	const at = way + Math.max(-THROW_ONTO.turn, Math.min(THROW_ONTO.turn, turn));
	a.dirX = maths.sin(at);
	a.dirZ = maths.cos(at);
}

function startFinish(g: FighterState, v: FighterState, finish: GrabFinish, ctx: CombatContext, hurl = false): void {
	setAction(g, finish, FINISHES[finish].duration);
	g.buffer = null;
	v.action.finish = finish;
	v.action.finishFrom = v.action.frame;
	if (finish === "throw") {
		// Over the hip means they land behind where the grabber faces now.
		const fwd = forwardOf(g);
		for (const a of [g.action, v.action]) {
			a.dirX = -fwd.x;
			a.dirZ = -fwd.z;
			a.originX = g.pos.x;
			a.originZ = g.pos.z;
		}
		if (!hurl) {
			g.action.onto = findOnto(g, v, ctx);
			if (g.action.onto === undefined) {
				g.action.onto = findFire(g, v, ctx);
				g.action.ontoFire = g.action.onto !== undefined;
			}
		}
	}
	ctx.events.push({ type: "finish", tick: ctx.tick, who: g.index, finish });
}

/** A grab finish's damage in health points (the combo cap is applied when it lands). */
function finishDamage(g: FighterState, fin: FinishDef): number {
	return units(fin.damage) * g.def.power;
}

/** The throw lets go (they fly on), or the takedown hits the floor. */
function impact(g: FighterState, v: FighterState, fin: FinishDef, ctx: CombatContext): void {
	if (fin.id === "throw") {
		release(g, v, ctx);
		return;
	}
	v.vel.x = 0;
	v.vel.z = 0;
	const fwd = forwardOf(g);
	g.hitStop = fin.hitStop;
	hitFloor(v, g.index, fin, finishDamage(g, fin), fwd.x, fwd.z, ctx);
}

/**
 * Let go at the top of the hip: the victim leaves from where the throw has
 * them, at the speed they were already moving, and flies on spinning.
 */
function release(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const h = HIP_THROW;
	const a = g.action;
	const dx = a.dirX ?? 0;
	const dz = a.dirZ ?? 0;
	const sv = bodyScale(v.def);
	const s = pairScale(g, v);
	// The animation had them lifted this far by the hip; from here the simulation carries them.
	// (Across the ground they're already in place; this tick's flight takes them on from there.)
	const rise = (throwArc(h.release).up - h.start.up) * sv;
	const hurl = a.hurl === true;
	const damage = hurl ? units(HURL.damage) * g.def.power : finishDamage(g, FINISHES.throw);
	const speed = hurl ? HURL.speed : a.onto !== undefined && !a.ontoFire ? THROW_ONTO.speed : h.speed;
	const { fwd, up } = speed;
	// (Down some stairs, the underside of the flight over them comes down along with them.)
	lift(v, rise, ctx, ctx.stairs?.(v) ? LIFT_SPARE + fwd * s * DT : LIFT_SPARE);
	setAction(v, "launched");
	v.action.finish = "throw";
	v.action.dirX = dx;
	v.action.dirZ = dz;
	v.action.landDamage = damage;
	v.action.landKind = "throw";
	v.action.spinFrom = h.over.pitch;
	v.action.spinTo = h.landPitch;
	v.action.hurl = hurl;
	v.vel.x = dx * fwd * s;
	v.vel.z = dz * fwd * s;
	v.vel.y = up * sv;
	v.grounded = false;
}

/** Down the stairs they're both on (`way`): over the hip if they're further up it, and otherwise just let go of, hard. */
function throwDown(
	g: FighterState,
	v: FighterState,
	way: Readonly<{ x: number; z: number }>,
	ctx: CombatContext,
): void {
	const fwd = forwardOf(g);
	startFinish(g, v, "throw", ctx, true);
	const from = HIP_THROW.stepIn * bodyScale(g.def);
	const over = fwd.x * way.x + fwd.z * way.z < 0;
	for (const a of [g.action, v.action]) {
		a.dirX = way.x;
		a.dirZ = way.z;
		// (They've done with stepping in to them already.)
		if (!over) {
			a.originX = g.pos.x + way.x * from;
			a.originZ = g.pos.z + way.z * from;
		}
	}
	if (over) return;
	g.action.frame = HIP_THROW.release + 1;
	release(g, v, ctx);
}

/** A thrown fighter hitting the floor: that's where a throw hurts. Run after the move, before afterMove(). */
export function landThrow(f: FighterState, ctx: CombatContext): void {
	const a = f.action;
	if (a.kind !== "launched" || a.landDamage === undefined || !f.grounded || a.frame <= 2) return;
	// Hurled, they don't stop where they come down: they slide on (and into whatever's there).
	const slideX = a.hurl ? f.vel.x * HURL.slide : 0;
	const slideZ = a.hurl ? f.vel.z * HURL.slide : 0;
	f.vel.x = 0;
	f.vel.z = 0;
	const legSmash = a.landKind === "legSmash";
	const plummet = a.landKind === "plummet";
	// A hip throw lands them on their back facing the way they flew, so the floor pushes them
	// backward; a leg-smash toss flies them backward, and a plummet drives them on, so those push
	// them on the way they flew.
	const sign = legSmash || plummet ? 1 : -1;
	const fin = legSmash ? LEG_SMASH.land : plummet ? PLUMMET_LAND : FINISHES.throw;
	// (A plummet is worth more the harder they hit: its damage and how heavy it looks and sounds.)
	const worth = plummet ? PLUMMET.damage + PLUMMET.most * plummetHard(f) : fin.damage;
	const damage = (a.landDamage * worth) / fin.damage;
	hitFloor(f, (1 - f.index) as 0 | 1, fin, damage, sign * (a.dirX ?? 0), sign * (a.dirZ ?? 0), ctx, worth);
	f.vel.x = slideX;
	f.vel.z = slideZ;
	// After a leg smash they can't be grabbed by the leg again before getting up (no loops).
	if (legSmash && f.action.kind === "knockdown") f.action.floorPunished = true;
}

/**
 * How hard a plummet hit the floor, 0 to 1: from how fast they were going,
 * worked out from how far they were driven down (the speed it gave them, then gravity).
 */
function plummetHard(f: FighterState): number {
	const fell = Math.max(0, (f.action.fromY ?? f.pos.y) - f.pos.y);
	const speed = Math.sqrt(PLUMMET.drive * PLUMMET.drive + 2 * f.def.gravity * fell);
	return Math.min(1, Math.max(0, (speed - PLUMMET.drive) / (PLUMMET.fullSpeed - PLUMMET.drive)));
}

/**
 * Damage, knockdown (or KO) and the impact, for a finish putting someone on
 * the floor. (dirX, dirZ) is the way the impact pushes their body.
 */
function hitFloor(
	v: FighterState,
	by: 0 | 1,
	fin: FinishDef,
	damage: number,
	dirX: number,
	dirZ: number,
	ctx: CombatContext,
	/** What it was worth in units of X, for how heavy it looks and sounds (the finish's own, unless said). */
	worth = fin.damage,
): void {
	const dealt = hurt(v, damage, ctx);
	v.koed = v.hp <= 0;
	if (v.koed) {
		setAction(v, "ko");
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: by });
	} else {
		setAction(v, "knockdown", fin.down ?? 40);
		ctx.events.push({ type: "knockdown", tick: ctx.tick, who: v.index });
	}
	v.hitStop = fin.hitStop;
	const strength = strengthOf(worth);
	const point = { x: v.pos.x, y: v.pos.y + 0.2, z: v.pos.z };
	// The floor stops them, so the body barely recoils (a full hit reaction would bend them through it).
	v.lastHit = { tick: ctx.tick, dirX, dirZ, strength: strength * 0.3, height: 0.2, blocked: false };
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: by,
		victim: v.index,
		move: fin.id,
		damage: dealt,
		counter: false,
		launch: true,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
	});
}

/** Lying on the floor, not yet punished there, with the grabber at their feet. */
function legGrabbable(g: FighterState, v: FighterState): boolean {
	if (v.action.kind !== "knockdown" || v.action.floorPunished || v.koed || !g.grounded) return false;
	// Lying on their back, their feet are toward the way they face.
	const fx = v.pos.x + maths.sin(v.facing) * LEG_SMASH.leg * bodyScale(v.def);
	const fz = v.pos.z + maths.cos(v.facing) * LEG_SMASH.leg * bodyScale(v.def);
	return maths.hypot(fx - g.pos.x, fz - g.pos.z) <= g.def.radius + LEG_SMASH.reach * bodyScale(g.def);
}

/**
 * Is there room to swing them? The swing carries the body over the grabber's
 * head from one side to the other, so it needs clear space both ways along
 * it (low down too). Nobody is swung through a wall, a block or a car.
 */
function roomToSwing(g: FighterState, v: FighterState, room: CombatContext["room"]): boolean {
	if (!room) return true;
	let dx = v.pos.x - g.pos.x;
	let dz = v.pos.z - g.pos.z;
	const d = maths.hypot(dx, dz) || 1;
	dx /= d;
	dz /= d;
	const need = LEG_SMASH.room * pairScale(g, v);
	// From where the swing turns: the spot the grabber steps to (see startLegSmash).
	const start = smashPath(0).pelvis.fwd * pairScale(g, v);
	for (const lift of [0, -0.6]) {
		const from = { x: v.pos.x - dx * start, y: g.pos.y + lift, z: v.pos.z - dz * start };
		if (room(from, dx, dz, need) < need || room(from, -dx, -dz, need) < need) return false;
	}
	return true;
}

/** Would a grab from there have them by the ankle: lying there, their feet in reach, and room to swing them? */
export function byTheAnkle(g: FighterState, v: FighterState, room: CombatContext["room"]): boolean {
	return legGrabbable(g, v) && roomToSwing(g, v, room);
}

/**
 * Take a fallen opponent by the ankle. The grabber steps to where the swing
 * starts (so the ankle is in their hands) and turns them to face the grabber.
 */
function startLegSmash(g: FighterState, v: FighterState, ctx: CombatContext): void {
	let dx = v.pos.x - g.pos.x;
	let dz = v.pos.z - g.pos.z;
	const d = maths.hypot(dx, dz);
	if (d > 1e-3) {
		dx /= d;
		dz /= d;
	} else {
		dx = maths.sin(g.facing);
		dz = maths.cos(g.facing);
	}
	const start = smashPath(0).pelvis.fwd * pairScale(g, v);
	setAction(g, "legSmash", LEG_SMASH.duration);
	g.action.dirX = dx;
	g.action.dirZ = dz;
	g.action.originX = v.pos.x - dx * start;
	g.action.originZ = v.pos.z - dz * start;
	g.facing = maths.atan2(dx, dz);
	setAction(v, "held");
	v.action.finish = "legSmash";
	v.action.finishFrom = 0;
	v.facing = maths.atan2(-dx, -dz);
	for (const f of [g, v]) {
		f.vel.x = 0;
		f.vel.z = 0;
		f.hitStop = 4;
	}
	ctx.events.push({ type: "grabbed", tick: ctx.tick, attacker: g.index, victim: v.index, point: { ...v.pos } });
	ctx.events.push({ type: "finish", tick: ctx.tick, who: g.index, finish: "legSmash" });
}

/** The swinger plants at the swing's spot, facing along it. */
function swingerMove(g: FighterState): Vec3 {
	const a = g.action;
	g.facing = maths.atan2(a.dirX ?? 0, a.dirZ ?? 0);
	g.vel.x = 0;
	g.vel.z = 0;
	const m = fall(g);
	let dx = (a.originX ?? g.pos.x) - g.pos.x;
	let dz = (a.originZ ?? g.pos.z) - g.pos.z;
	const d = maths.hypot(dx, dz);
	if (d > 0.2) {
		dx *= 0.2 / d;
		dz *= 0.2 / d;
	}
	return { x: dx, y: m.y, z: dz };
}

/** The one swung goes where the swing has their body, across the ground (height is the pose's). */
function swungMove(v: FighterState, g: FighterState): Vec3 {
	const a = g.action;
	const dx = a.dirX ?? 0;
	const dz = a.dirZ ?? 0;
	const p = smashPath(g.action.frame).pelvis.fwd * pairScale(g, v);
	v.facing = maths.atan2(-dx, -dz);
	v.vel.x = 0;
	v.vel.z = 0;
	const m = fall(v);
	return { x: (a.originX ?? g.pos.x) + dx * p - v.pos.x, y: m.y, z: (a.originZ ?? g.pos.z) + dz * p - v.pos.z };
}

/** One of the smashes into the floor. */
function smash(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const damage = hurt(v, units(LEG_SMASH.smash) * g.def.power, ctx);
	const strength = strengthOf(LEG_SMASH.smash);
	g.hitStop = LEG_SMASH.hitStop;
	v.hitStop = LEG_SMASH.hitStop;
	const point = { x: v.pos.x, y: v.pos.y + 0.2, z: v.pos.z };
	v.lastHit = { tick: ctx.tick, dirX: 0, dirZ: 0, strength: strength * 0.3, height: 0.2, blocked: false };
	ctx.events.push({ type: "slam", tick: ctx.tick, point: { x: v.pos.x, y: v.pos.y, z: v.pos.z }, strength });
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: g.index,
		victim: v.index,
		move: "legSmash",
		damage,
		counter: false,
		launch: false,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
	});
	if (v.hp <= 0) {
		v.koed = true;
		setAction(v, "ko");
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: g.index });
	}
}

/**
 * Up to where a throw has them as it lets go: as far as that, or as far as there's room over them (less a hand's
 * breadth, or `spare`), whichever is less. A height set directly has to leave the body somewhere it fits: let go under
 * a roof as high as in the open, they were inside it, and stuck there.
 */
function lift(v: FighterState, rise: number, ctx: CombatContext, spare: number = LIFT_SPARE): void {
	const room = ctx.headroom ? ctx.headroom(v, rise + spare) - spare : rise;
	const up = Math.max(0, Math.min(rise, room));
	v.pos.y += up;
	v.prevPos.y += up;
	ctx.placed?.(v);
}
/** What a lift leaves between the top of them and a ceiling. */
const LIFT_SPARE = 0.05;

/** Let go at the top of the last swing: they fly off the way the grabber faces and land on their back. */
function toss(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const a = g.action;
	const dx = a.dirX ?? 0;
	const dz = a.dirZ ?? 0;
	const p = smashPath(LEG_SMASH.release);
	const sv = bodyScale(v.def);
	const s = pairScale(g, v);
	const rise = (p.pelvis.up - HIP_THROW.start.up) * sv;
	lift(v, rise, ctx);
	setAction(v, "launched");
	v.action.dirX = dx;
	v.action.dirZ = dz;
	v.action.landDamage = units(LEG_SMASH.land.damage) * g.def.power;
	v.action.landKind = "legSmash";
	v.action.spinFrom = p.pitch;
	v.action.spinTo = -90;
	v.vel.x = dx * LEG_SMASH.toss[0] * s;
	v.vel.z = dz * LEG_SMASH.toss[0] * s;
	v.vel.y = LEG_SMASH.toss[1] * sv;
	v.grounded = false;
}

/** Is the super hurl theirs to use? (The meter's full, or it's free.) */
export function superReady(f: Readonly<FighterState>, ctx: Readonly<CombatContext>): boolean {
	return superParts(f, ctx.freeSuper) >= SUPER.costs.hurl && ctx.tick >= f.superRest;
}

/** Asked for just now, and it isn't: what it wants. (A moment early, the press is kept and it comes: nothing's said.) */
function noSuper(f: Readonly<FighterState>, ctx: CombatContext): void {
	const left = f.superRest - ctx.tick;
	if (superParts(f, ctx.freeSuper) < SUPER.costs.hurl) refuse(f, "hurl", "meter", ctx);
	else if (left >= f.jumpBuffer) refuse(f, "hurl", "resting", ctx, left);
}

/**
 * The way to the boundary wall furthest from a point: straight at it (along
 * x or z). Without an arena to measure, null.
 */
export function farWall(x: number, z: number, half: number | undefined): { x: number; z: number } | null {
	if (half === undefined) return null;
	// How far each wall is: +x, −x, +z, −z. (Ties go to the first, so the same throw always goes the same way.)
	const ways = [
		{ x: 1, z: 0, far: half - x },
		{ x: -1, z: 0, far: half + x },
		{ x: 0, z: 1, far: half - z },
		{ x: 0, z: -1, far: half + z },
	];
	let best = ways[0] as (typeof ways)[number];
	for (const w of ways) if (w.far > best.far + 1e-9) best = w;
	return { x: best.x, z: best.z };
}

/**
 * Start the super hurl: the grabber will swing them a full turn or so,
 * ending up facing the furthest wall, and let go.
 */
function startSuperHurl(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const fwd = forwardOf(g);
	const way = farWall(g.pos.x, g.pos.z, ctx.arenaHalf) ?? fwd;
	const turn = angleDelta(g.facing, maths.atan2(way.x, way.z));
	const from = g.facing;
	setAction(g, "superHurl", SUPER_HURL.duration);
	g.buffer = null;
	g.jumpBuffer = 0;
	g.action.dirX = way.x;
	g.action.dirZ = way.z;
	g.action.turnFrom = from;
	// Round once on the way: the long way if that's nearer one turn, the short way plus a turn if not.
	const side = turn >= 0 ? 1 : -1;
	g.action.turnBy = Math.abs(turn) <= Math.PI / 2 ? turn + side * 2 * Math.PI : turn - side * 2 * Math.PI;
	v.action.finish = "superHurl";
	v.action.finishFrom = v.action.frame;
	ctx.events.push({ type: "finish", tick: ctx.tick, who: g.index, finish: "superHurl" });
}

/** How far through its turn the swing is on a frame, 0 to 1: slow at first, fastest as they're let go. */
export function swingTurn(frame: number): number {
	return maths.pow(clamp01(frame / SUPER_HURL.release), SUPER_HURL.whip);
}

/** The swinger turns on the spot. */
function spinnerMove(g: FighterState): Vec3 {
	const a = g.action;
	const facing = (a.turnFrom ?? g.facing) + (a.turnBy ?? 0) * swingTurn(a.frame);
	g.facing = maths.atan2(maths.sin(facing), maths.cos(facing));
	return coastStill(g);
}

function coastStill(f: FighterState): Vec3 {
	f.vel.x = 0;
	f.vel.z = 0;
	const m = fall(f);
	return { x: 0, y: m.y, z: 0 };
}

/** The one swung is carried round in front of the swinger, further out as the swing whips up. */
function spunMove(v: FighterState, g: FighterState): Vec3 {
	const fwd = forwardOf(g);
	const t = clamp01(g.action.frame / SUPER_HURL.release);
	const arm = SUPER_HURL.arm[0] + (SUPER_HURL.arm[1] - SUPER_HURL.arm[0]) * smoothstep(t);
	const gap = ((GRAB.holdGap * (bodyScale(g.def) + bodyScale(v.def))) / 2) * arm;
	v.facing = maths.atan2(-fwd.x, -fwd.z);
	v.vel.x = 0;
	v.vel.z = 0;
	const m = fall(v);
	// (Held up against a wall for a moment and then let past it, they catch the swing up over a few
	// frames: never in one leap.)
	const dx = g.pos.x + fwd.x * gap - v.pos.x;
	const dz = g.pos.z + fwd.z * gap - v.pos.z;
	const step = maths.hypot(dx, dz);
	const k = step > SUPER_HURL.catchUp ? SUPER_HURL.catchUp / step : 1;
	return { x: dx * k, y: m.y, z: dz * k };
}

/** Let go: they fly level at the far wall (see rocketMove), hurt a little already. */
function letFly(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const dx = g.action.dirX ?? maths.sin(g.facing);
	const dz = g.action.dirZ ?? maths.cos(g.facing);
	const sv = bodyScale(v.def);
	// Paid for now, as they go (if they'd broken free of the swing, the meter would still be there).
	if (!ctx.freeSuper) spendSuper(g, "hurl");
	g.superRest = ctx.tick + SUPER_HURL.rest;
	setAction(v, "launched");
	v.action.rocket = true;
	v.action.dirX = dx;
	v.action.dirZ = dz;
	// (Level with where the thrower stands, so they meet the wall and not the sky above it.)
	const level = Math.min(v.pos.y, g.pos.y) + SUPER_HURL.height * sv;
	v.action.rocketY = ctx.wallTop === undefined ? level : Math.min(level, Math.max(0.3, ctx.wallTop - 2 * sv));
	v.action.rocketProps = 0;
	v.vel.x = 0;
	v.vel.y = 0;
	v.vel.z = 0;
	v.grounded = false;
	// Back first, the way they were held: facing the one who threw them.
	v.facing = maths.atan2(-dx, -dz);
	const point = { x: v.pos.x, y: v.pos.y + 1, z: v.pos.z };
	ctx.events.push({ type: "superHurl", tick: ctx.tick, who: g.index, victim: v.index, point, dirX: dx, dirZ: dz });
	rocketHit(v, SUPER_HURL.damage.release * g.def.power, point, 0.5, ctx);
}

/**
 * A blow taken in a super hurl's flight (let go, through a wall, through a
 * car, into the wall at the end): damage in units of X (the thrower's power already counted).
 */
export function rocketHit(v: FighterState, worth: number, point: Vec3, strength: number, ctx: CombatContext): void {
	if (v.koed) return;
	const damage = hurt(v, units(worth), ctx);
	const by = (1 - v.index) as 0 | 1;
	v.lastHit = {
		tick: ctx.tick,
		dirX: v.action.dirX ?? 0,
		dirZ: v.action.dirZ ?? 0,
		strength: strength * 0.5,
		height: 1,
		blocked: false,
	};
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: by,
		victim: v.index,
		move: "superHurl",
		damage,
		counter: false,
		launch: true,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
	});
	if (v.hp <= 0) {
		v.koed = true;
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: by });
	}
}

/**
 * The flight of a super hurl: straight along its line, level, getting up
 * to speed over the first frames. Gravity waits until something stops them.
 */
function rocketMove(v: FighterState): Vec3 {
	const a = v.action;
	const speed = SUPER_HURL.speed * Math.min(1, (a.frame + 1) / SUPER_HURL.ramp);
	v.vel.x = (a.dirX ?? 0) * speed;
	v.vel.z = (a.dirZ ?? 0) * speed;
	// Up (or down) to the height of the flight over the first few metres.
	const rise = (a.rocketY ?? v.pos.y) - v.pos.y;
	v.vel.y = Math.max(-25, Math.min(25, rise * 12));
	return { x: v.vel.x * DT, y: v.vel.y * DT, z: v.vel.z * DT };
}

/** Both stagger back out of the grab. `who` is the one who broke it. */
function breakFree(who: FighterState, other: FighterState, ctx: CombatContext): void {
	let nx = who.pos.x - other.pos.x;
	let nz = who.pos.z - other.pos.z;
	const d = maths.hypot(nx, nz) || 1;
	nx /= d;
	nz /= d;
	for (const [f, sign] of [
		[who, 1],
		[other, -1],
	] as const) {
		setAction(f, "blockstun", GRAB.breakStagger);
		f.action.apart = true;
		f.buffer = null;
		f.vel.x = (nx * sign * GRAB.breakPush) / f.def.weight;
		f.vel.z = (nz * sign * GRAB.breakPush) / f.def.weight;
		f.hitStop = GRAB.catchStop;
	}
	ctx.events.push({ type: "grabBreak", tick: ctx.tick, who: who.index, point: between(who, other) });
}

// ── Striking in the clinch (see CLINCH) ───────────────────────────────

/** A clinch blow landing: damage and the freeze, the hit event, and a knockout if that's what it was. True if it was. */
function clinchBlow(
	g: FighterState,
	v: FighterState,
	fin: FinishDef,
	height: number,
	last: boolean,
	ctx: CombatContext,
	dazes = false,
): boolean {
	const fwd = forwardOf(g);
	const dealt = hurt(v, units(fin.damage) * g.def.power, ctx);
	g.hitStop = fin.hitStop;
	v.hitStop = fin.hitStop;
	const strength = strengthOf(fin.damage);
	const point = { x: (g.pos.x + v.pos.x) / 2, y: v.pos.y + height * bodyScale(v.def), z: (g.pos.z + v.pos.z) / 2 };
	v.lastHit = { tick: ctx.tick, dirX: fwd.x, dirZ: fwd.z, strength, height: height * bodyScale(v.def), blocked: false };
	const ko = v.hp <= 0;
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: g.index,
		victim: v.index,
		move: fin.id as GrabFinish,
		damage: dealt,
		counter: false,
		launch: ko,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
		ender: last,
		...(dazes && !ko ? { dazed: true } : {}),
	});
	if (!ko) return false;
	// Knocked out of the grip: over backward.
	v.koed = true;
	setAction(v, "launched");
	v.vel.x = fwd.x * 6;
	v.vel.z = fwd.z * 6;
	v.vel.y = 6;
	v.grounded = false;
	ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: g.index });
	return true;
}

/** The headbutt lands: let go of them on their feet, dazed (or, dazed lately, only staggered), a step back. */
function headbutt(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const dazes = ctx.tick >= v.clinchRest;
	if (clinchBlow(g, v, FINISHES.headbutt, 1.6, true, ctx, dazes)) return;
	const fwd = forwardOf(g);
	if (dazes) {
		setAction(v, "stunned", CLINCH.daze);
		v.clinchRest = ctx.tick + CLINCH.rest;
	} else setAction(v, "hitstun", CLINCH.stagger);
	v.vel.x = (fwd.x * CLINCH.push) / v.def.weight;
	v.vel.z = (fwd.z * CLINCH.push) / v.def.weight;
}

/** A knee lands; the last one shoves them off, staggering, to kick range. */
function knee(g: FighterState, v: FighterState, last: boolean, ctx: CombatContext): void {
	if (clinchBlow(g, v, FINISHES.knees, 1.0, last, ctx) || !last) return;
	const fwd = forwardOf(g);
	setAction(v, "hitstun", CLINCH.shoveStun);
	v.vel.x = (fwd.x * CLINCH.shove) / v.def.weight;
	v.vel.z = (fwd.z * CLINCH.shove) / v.def.weight;
}

/** Out of his arms and on their feet again in front of him, the breath gone out of them and half their guard with it. */
function setDown(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const fwd = forwardOf(g);
	setAction(v, "hitstun", VICE.stun);
	v.vel.x = (fwd.x * VICE.push) / v.def.weight;
	v.vel.z = (fwd.z * VICE.push) / v.def.weight;
	wearGuard(v, GUARD.holds * VICE.guard, ctx.tick);
}

/** The leg straightened: off they go, staggering, to the end of her reach. */
function farewell(g: FighterState, v: FighterState, ctx: CombatContext): void {
	if (clinchBlow(g, v, FINISHES.farewell, 1.05, true, ctx)) return;
	const fwd = forwardOf(g);
	setAction(v, "hitstun", FAREWELL.stun);
	v.vel.x = (fwd.x * FAREWELL.push) / v.def.weight;
	v.vel.z = (fwd.z * FAREWELL.push) / v.def.weight;
}

// ── Wall Drive (see DRIVE) ────────────────────────────────────────────

function startDrive(g: FighterState, v: FighterState, mx: number, mz: number, ctx: CombatContext): void {
	setAction(g, "drive", DRIVE.windup + DRIVE.run + DRIVE.follow);
	const len = maths.hypot(mx, mz);
	const fwd = forwardOf(g);
	g.action.dirX = len > 0.3 ? mx / len : fwd.x;
	g.action.dirZ = len > 0.3 ? mz / len : fwd.z;
	g.buffer = null;
	v.action.finish = "drive";
	v.action.finishFrom = v.action.frame;
	ctx.events.push({ type: "finish", tick: ctx.tick, who: g.index, finish: "drive" });
}

/** Each frame of a Wall Drive: turning, then running them at whatever is ahead. */
function driving(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const a = g.action;
	const dx = a.dirX ?? 0;
	const dz = a.dirZ ?? 0;
	const holding = v.action.kind === "held" && v.action.finish === "drive";
	if (a.frame < DRIVE.windup) {
		// Turning to the way it goes, the one held swung round in front.
		const d = angleDelta(g.facing, maths.atan2(dx, dz));
		g.facing += Math.max(-DRIVE.turn, Math.min(DRIVE.turn, d));
		g.facing = maths.atan2(maths.sin(g.facing), maths.cos(g.facing));
	} else if (holding) {
		g.facing = maths.atan2(dx, dz);
		// Something solid just ahead of the one carried (or already holding them back): into it they go.
		if (solidAhead(g, v, dx, dz, ctx)) slamAhead(g, v, ctx);
		else if (a.frame >= DRIVE.windup + DRIVE.run) tackleDown(g, v, ctx);
	}
	// (Running on after letting go: not over them, if they came down just ahead.)
	if (a.hits > 0 && (v.action.kind === "knockdown" || v.action.kind === "ko")) {
		const ax = v.pos.x - g.pos.x;
		const az = v.pos.z - g.pos.z;
		if (ax * dx + az * dz > 0 && maths.hypot(ax, az) < g.def.radius + v.def.radius + 0.5) a.duration = a.frame;
	}
	// (Done: run its course, or the one held got away before being let go.)
	if (g.action.kind === "drive" && (a.frame >= a.duration || (!holding && a.hits === 0))) {
		g.action = freeAction();
	}
}

/**
 * Is something solid just ahead of the one carried? Looked for at waist and
 * chest height (a ray can slip between two blocks of a wall at one height, and
 * a low block is under the chest's), and known for certain once it's holding
 * them back from where they're carried.
 */
function solidAhead(g: FighterState, v: FighterState, dx: number, dz: number, ctx: CombatContext): boolean {
	const fwd = forwardOf(g);
	const gap = (GRAB.holdGap * (bodyScale(g.def) + bodyScale(v.def))) / 2;
	const behind = maths.hypot(g.pos.x + fwd.x * gap - v.pos.x, g.pos.z + fwd.z * gap - v.pos.z);
	if (g.action.frame > DRIVE.windup + 2 && behind > DRIVE.held) return true;
	if (!ctx.room) return false;
	const near = DRIVE.near * bodyScale(v.def) + v.def.radius;
	// (`room` looks a metre up from where it's given: these are about a metre and 0.4 m up.)
	for (const up of [0, -0.6]) {
		if (ctx.room({ x: v.pos.x, y: v.pos.y + up, z: v.pos.z }, dx, dz, 3) <= near) return true;
	}
	return false;
}

/** Let go into whatever is ahead (the flight's own rules do the rest: walls broken, cars dented, a boundary wall's daze). */
function slamAhead(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const a = g.action;
	const dx = a.dirX ?? 0;
	const dz = a.dirZ ?? 0;
	const dealt = hurt(v, units(DRIVE.damage) * g.def.power, ctx);
	setAction(v, "launched");
	v.vel.x = dx * DRIVE.release[0];
	v.vel.z = dz * DRIVE.release[0];
	v.vel.y = DRIVE.release[1];
	v.grounded = false;
	v.koed = v.hp <= 0;
	// The driver runs on behind them a few frames more.
	a.duration = a.frame + DRIVE.follow;
	a.hits = 1;
	const strength = strengthOf(DRIVE.damage);
	const point = { x: v.pos.x, y: v.pos.y + 1.1 * bodyScale(v.def), z: v.pos.z };
	v.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: 1.1, blocked: false };
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: g.index,
		victim: v.index,
		move: "drive",
		damage: dealt,
		counter: false,
		launch: true,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point,
		strength,
		ender: true,
	});
	if (v.koed) ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: g.index });
}

/** Nothing in the way: the charge ends in a tackle, the driver on top of them. */
function tackleDown(g: FighterState, v: FighterState, ctx: CombatContext): void {
	const dx = g.action.dirX ?? 0;
	const dz = g.action.dirZ ?? 0;
	const dealt = hurt(v, units(DRIVE.tackle) * g.def.power, ctx);
	v.koed = v.hp <= 0;
	// Bowled over backward, away from the driver.
	v.facing = maths.atan2(-dx, -dz);
	v.vel.x = 0;
	v.vel.z = 0;
	if (v.koed) {
		setAction(v, "ko");
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: g.index });
	} else {
		setAction(v, "knockdown", DRIVE.down);
		ctx.events.push({ type: "knockdown", tick: ctx.tick, who: v.index });
	}
	setAction(g, "pounceMount", POUNCE.mount);
	g.vel.x = 0;
	g.vel.z = 0;
	g.action.originX = v.pos.x - dx * 0.15;
	g.action.originZ = v.pos.z - dz * 0.15;
	g.facing = maths.atan2(dx, dz);
	g.hitStop = DRIVE.hitStop;
	v.hitStop = DRIVE.hitStop;
	const strength = strengthOf(DRIVE.tackle);
	v.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength: strength * 0.5, height: 1, blocked: false };
	ctx.events.push({ type: "slam", tick: ctx.tick, point: { x: v.pos.x, y: v.pos.y, z: v.pos.z }, strength });
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: g.index,
		victim: v.index,
		move: "drive",
		damage: dealt,
		counter: false,
		launch: true,
		combo: v.comboHits,
		comboDamage: v.comboDamage,
		point: { x: v.pos.x, y: v.pos.y + 0.6, z: v.pos.z },
		strength,
		ender: true,
	});
}

/** The driver: planted while turning, then at a run; after letting go, running on and slowing. */
function driverMove(g: FighterState): Vec3 {
	const a = g.action;
	const into = a.frame - DRIVE.windup;
	let speed = 0;
	if (into >= 0 && a.hits === 0) speed = DRIVE.speed;
	else if (a.hits > 0) speed = DRIVE.speed * Math.max(0, (a.duration - a.frame) / DRIVE.follow);
	g.vel.x = (a.dirX ?? 0) * speed;
	g.vel.z = (a.dirZ ?? 0) * speed;
	const m = fall(g);
	return { x: g.vel.x * DT, y: m.y, z: g.vel.z * DT };
}

/** The one driven: carried at arm's length in front of the driver, facing them. */
function drivenMove(v: FighterState, g: FighterState): Vec3 {
	const fwd = forwardOf(g);
	const gap = (GRAB.holdGap * (bodyScale(g.def) + bodyScale(v.def))) / 2;
	let dx = g.pos.x + fwd.x * gap - v.pos.x;
	let dz = g.pos.z + fwd.z * gap - v.pos.z;
	const d = maths.hypot(dx, dz);
	if (d > DRIVEN_PULL) {
		dx *= DRIVEN_PULL / d;
		dz *= DRIVEN_PULL / d;
	}
	v.facing = maths.atan2(-fwd.x, -fwd.z);
	v.vel.x = 0;
	v.vel.z = 0;
	const m = fall(v);
	return { x: dx, y: m.y, z: dz };
}

/** Fastest the one driven is carried into place, metres a tick (faster than a hold's pull: they're at a run). */
const DRIVEN_PULL = 0.3;

function between(a: FighterState, b: FighterState): Vec3 {
	const y = Math.min(fighterHeight(a.def), fighterHeight(b.def)) * 0.72;
	return { x: (a.pos.x + b.pos.x) / 2, y: (a.pos.y + b.pos.y) / 2 + y, z: (a.pos.z + b.pos.z) / 2 };
}
