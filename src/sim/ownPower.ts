import { DAMAGE, strengthOf, units } from "../content/damage";
import { CLAP, FAULT, GATHER, isOwnPower, LASH, OWN_POWER, type OwnPower, range } from "../content/power";
import { type CombatContext, hurt, isInFront } from "./combat";
import { centreOffset, type FighterState, freeAction, setAction, spendSuper } from "./fighter";
import { guardGone, renewGuard, throughGuard, wearGuard } from "./guard";
import { canBuyBack, refuse, tooSoon } from "./refused";
import type { Vec3 } from "./vec";

/**
 * The Clap button, whichever hero's own it is (see OWN_POWER): starting it,
 * gathering for as long as it's held, and letting it go, which are the same
 * for all of them (GATHER). What leaves them then is each power's own: see
 * `clap.ts`, `fault.ts` and `lash.ts`. (What a front of either of the first
 * two does to whoever it reaches has the same rules, by its own numbers:
 * `reached`.)
 */

/**
 * How long each takes from being let go to going off, and to get over after (frames, weakest to strongest); and for one
 * that can be done off the ground, how many times a jump, and how long it can be held up there (frames).
 */
interface Goes {
	swing: number;
	recovery: readonly [number, number];
	air?: { times: number; holds: number };
}
const GOES: Readonly<Record<OwnPower, Goes>> = {
	clap: CLAP,
	fault: FAULT,
	lash: LASH,
};

/**
 * Start it: on the ground, or off it for one that can be. While the last is
 * still resting it's paid for out of the super meter; false (and nothing
 * happens) if there's nothing there to pay with (see `tooSoon`). What follows
 * is `holdPower`.
 */
export function startPower(f: FighterState, ctx: CombatContext): boolean {
	const what = OWN_POWER[f.def.moveset];
	const left = f.clapRest - ctx.tick;
	const bought = left > 0 && canBuyBack(f, "clap", left, ctx.freeSuper);
	if (left > 0 && !bought) {
		tooSoon(f, "clap", left, ctx);
		return false;
	}
	const { swing, recovery, air } = GOES[what];
	if (!f.grounded && f.airPowers >= (air?.times ?? 0)) {
		// (Pressed in the air, by whoever needs the ground for it or has had their one up there, it waits a moment for the
		// landing.)
		if (f.buffer && f.buffer.ticks <= 1) refuse(f, "clap", air ? "once" : "air", ctx);
		return false;
	}
	if (bought && !ctx.freeSuper) spendSuper(f, "clap");
	f.buffer = null;
	setAction(f, what, GATHER.startup + swing + recovery[0]);
	f.action.charge = 0;
	if (!f.grounded) {
		f.action.aloft = 0;
		f.airPowers++;
	}
	// (Knocked out of it before it goes off, they still wait a while for the next.)
	f.clapRest = ctx.tick + GATHER.spoiled;
	f.sprint = 0;
	f.sprintKeep = 0;
	ctx.events.push({ type: "clapStart", tick: ctx.tick, who: f.index, what, ...(bought && { bought }) });
	return true;
}

/**
 * One under way, a tick on: once they're into it, it holds there, gathering,
 * while the button is held (the action's clock stops, as a charged strike's
 * does); let go, or at full power, it's on its way.
 */
export function holdPower(f: FighterState, held: boolean, ctx: CombatContext): void {
	const a = f.action;
	if (!isOwnPower(a.kind)) return;
	if (a.power !== undefined) {
		if (a.frame >= a.duration) f.action = freeAction();
		return;
	}
	if (a.frame < GATHER.startup) return;
	const { swing, recovery, air } = GOES[a.kind];
	const charge = a.charge ?? 0;
	if (held && charge < (a.aloft !== undefined && air ? air.holds : GATHER.max)) {
		a.charging = true;
		a.charge = charge + 1;
		if (a.charge === GATHER.held) ctx.events.push({ type: "clapCharge", tick: ctx.tick, who: f.index, what: a.kind });
		return;
	}
	a.charging = false;
	a.power = Math.min(1, charge / GATHER.max);
	a.duration = GATHER.startup + swing + Math.round(range(recovery, a.power));
	f.clapRest = ctx.tick + swing + GATHER.rest;
}

/** Gathering for one (getting into it, or holding it there: not yet let go)? */
export function gathering(f: Readonly<FighterState>): boolean {
	return isOwnPower(f.action.kind) && f.action.power === undefined;
}

/** A front reaching someone: what it's worth there, and what it does with them. */
export interface Reach {
	what: OwnPower;
	/** Units of X, and the freeze (frames). */
	worth: number;
	hitStop: number;
	/** The way it sends them along the ground (a unit vector), and how fast along and up (m/s). */
	dirX: number;
	dirZ: number;
	along: number;
	up: number;
	/** How high on them it tells (metres). */
	height: number;
	/** A guard facing it: gone through whatever is left of it; or how long it staggers, how it's shoved along and up (m/s), and what that wears off it (units of X). */
	through: boolean;
	blockstun: number;
	shove: number;
	lifts: number;
	wears: number;
	/** Whoever did it is free so many frames after. */
	after: number;
}

/**
 * A front has reached someone who isn't out of its way: hurt and sent up into
 * the air, with no flip out of it, to be met there. A guard facing it takes a
 * share and is shoved back, unless it goes through. Returns whether it threw
 * them (so whatever they were carrying is dropped).
 */
export function reached(g: FighterState, v: FighterState, r: Readonly<Reach>, ctx: CombatContext): boolean {
	const { what, worth, dirX, dirZ, through } = r;
	const strength = strengthOf(worth);
	const point: Vec3 = { x: v.pos.x, y: v.pos.y + centreOffset(v.def), z: v.pos.z };
	v.hitStop = r.hitStop;
	const guarding = (v.action.kind === "guard" || v.action.kind === "blockstun") && v.grounded && isInFront(v, g);
	if (guarding && !through && !throughGuard(v, r.wears)) {
		// Braced against it: a share gets through, and they're shoved back on their feet.
		wearGuard(v, r.wears, ctx.tick);
		v.hp = Math.max(1, v.hp - Math.round(units(worth) * DAMAGE.chip * g.def.power * (ctx.damageScale ?? 1)));
		setAction(v, "blockstun", r.blockstun);
		v.vel.x = dirX * r.shove;
		v.vel.z = dirZ * r.shove;
		if (r.lifts > 0) {
			v.vel.y = r.lifts;
			v.grounded = false;
		}
		v.lastHit = { tick: ctx.tick, dirX, dirZ, strength, height: r.height, blocked: true };
		ctx.events.push({
			type: "block",
			tick: ctx.tick,
			attacker: g.index,
			victim: v.index,
			move: what,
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
	if (g.action.kind === what) {
		g.action.landed = true;
		g.action.landedAt = ctx.tick;
		g.action.duration = Math.min(g.action.duration, g.action.frame + r.after);
	}
	v.vel.x = dirX * r.along;
	v.vel.z = dirZ * r.along;
	v.vel.y = r.up;
	v.grounded = false;
	v.lastHit = { tick: ctx.tick, dirX, dirZ, strength, height: r.height, blocked: false };
	if (v.hp <= 0) {
		v.koed = true;
		ctx.events.push({ type: "ko", tick: ctx.tick, victim: v.index, winner: g.index });
	}
	ctx.events.push({
		type: "hit",
		tick: ctx.tick,
		attacker: g.index,
		victim: v.index,
		move: what,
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
