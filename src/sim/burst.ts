import { BURST, RECOVER } from "../content/flow";
import { SUPER } from "../content/grabs";
import * as maths from "../maths";
import type { CombatContext } from "./combat";
import { centreOffset, coast, type FighterState, forwardOf, setAction, spendSuper, superParts } from "./fighter";
import { refuse } from "./refused";
import type { Vec3 } from "./vec";

/**
 * Breaking out of being hit (see BURST): asked for with Block and Grab in the
 * middle of it (`readInput` keeps the press), paid for out of the super meter,
 * and it throws the two of them apart.
 */

/** Slowing (m/s²) as a burst carries them apart: the same as for anyone shoved back behind a guard. */
const SLOWING = 40;

/** What's in the way of breaking out just now: it isn't that sort of hold, it's still resting, or there's nothing to pay with. */
function against(
	f: Readonly<FighterState>,
	ctx: Pick<CombatContext, "tick" | "freeSuper">,
): "caught" | "resting" | "meter" | null {
	const a = f.action;
	if (f.dazed > 0 || a.landDamage !== undefined || a.rocketProps !== undefined) return "caught";
	if (ctx.tick < f.burstRest) return "resting";
	return superParts(f, ctx.freeSuper) < SUPER.costs.burst ? "meter" : null;
}

/** Could they break out of being hit, this very moment? */
export function canBurst(f: Readonly<FighterState>, ctx: Pick<CombatContext, "tick" | "freeSuper">): boolean {
	const hit = f.action.kind === "hitstun" || f.action.kind === "launched";
	return hit && !f.koed && against(f, ctx) === null;
}

/** Asked for, in the middle of being hit: out of it, if they can be. True if they are. */
export function breakOutOfIt(f: FighterState, opp: FighterState, ctx: CombatContext): boolean {
	if (f.burstAsk <= 0 || f.koed) return false;
	f.burstAsk = 0;
	const why = against(f, ctx);
	if (why) {
		refuse(f, "burst", why, ctx, why === "resting" ? f.burstRest - ctx.tick : 0);
		return false;
	}
	if (!ctx.freeSuper) spendSuper(f, "burst");
	f.burstRest = ctx.tick + BURST.rest;
	const air = !f.grounded;
	setAction(f, "burst", BURST.frames);
	f.buffer = null;
	f.jumpBuffer = 0;
	f.hitStop = BURST.freeze;
	// Which way the other is, and how much there is between them.
	const dx = opp.pos.x - f.pos.x;
	const dz = opp.pos.z - f.pos.z;
	const far = maths.hypot(dx, dz);
	const fwd = forwardOf(f);
	const way = far > 1e-3 ? { x: dx / far, z: dz / far } : { x: fwd.x, z: fwd.z };
	const near = maths.hypot(far, opp.pos.y - f.pos.y) <= BURST.reach;
	const need = near ? Math.max(0, BURST.apart - far) : 0;
	// (Both of them breaking out on the same tick: each goes half the way, whichever of them is asked first.)
	const both = opp.action.kind === "burst" || (opp.burstAsk > 0 && canBurst(opp, ctx));
	const shoved = near && !both && throwable(opp);
	// The other goes most of it; what a wall behind them leaves, the one who broke out goes themselves.
	const share = both ? 0.5 : 1 - BURST.share;
	const back = shoved || both ? Math.min(need * share, behind(opp, way.x, way.z, need, ctx)) : 0;
	const own = Math.min(need - back, behind(f, -way.x, -way.z, need, ctx));
	push(f, -way.x, -way.z, own);
	if (air) f.vel.y = BURST.lift;
	if (shoved) {
		opp.hitStop = BURST.freeze;
		opp.buffer = null;
		if (opp.grounded) {
			setAction(opp, "blockstun", BURST.shoved);
			opp.action.thrownOff = true;
		} else {
			// (Up in the air with them: turned right over by it, and down onto their feet.)
			setAction(opp, "recover", RECOVER.flip.frames);
			opp.vel.y = BURST.lift;
		}
		push(opp, way.x, way.z, need - own);
	}
	const point = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
	ctx.events.push({ type: "burst", tick: ctx.tick, who: f.index, point, air, shoved });
	return true;
}

/** Can a burst throw them back? Not somebody past being hit, nor in the middle of a flight that isn't theirs to stop. */
function throwable(f: Readonly<FighterState>): boolean {
	const k = f.action.kind;
	return !f.koed && k !== "knockdown" && k !== "ko" && k !== "launched";
}

/** Set going along the ground (dx, dz), so as to have gone `far` metres by the time they've slowed to a stop. */
function push(f: FighterState, dx: number, dz: number, far: number): void {
	const v = Math.sqrt(2 * SLOWING * Math.max(0, far));
	f.vel.x = dx * v;
	f.vel.z = dz * v;
}

/** How much room there is behind someone, that way (metres, up to `most`). */
function behind(f: Readonly<FighterState>, dx: number, dz: number, most: number, ctx: CombatContext): number {
	if (!ctx.room || most <= 0) return most;
	const from = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
	return Math.max(0, ctx.room(from, dx, dz, most + f.def.radius) - f.def.radius);
}

/** This tick's movement while breaking out: carried back a little, slowing. */
export function burstMove(f: FighterState): Vec3 {
	return coast(f, SLOWING);
}
