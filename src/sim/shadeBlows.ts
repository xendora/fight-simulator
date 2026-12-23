import { DAMAGE, strengthOf, units } from "../content/damage";
import { bodyScale } from "../content/fighters";
import { DUCK, PARRY } from "../content/flow";
import { range } from "../content/power";
import { BRUTE, SHADE, type ShadeKind, SLINGER } from "../content/shades";
import { type CombatContext, outOfTheWay } from "./combat";
import { centreOffset, type FighterState, forwardOf, setAction } from "./fighter";
import { guardGone, wearGuard } from "./guard";
import type { ShadeRule } from "./shades";
import type { Vec3 } from "./vec";

/** What came of a shade's blow that got to someone: they were out of its way, it hurt, or their guard took it or turned it. */
export type ShadeMet = "missed" | "landed" | "guarded" | "parried";

/** A shade's blow as it gets there: whose it is, which kind of shade's, the way it's going, and where it lands. */
export interface Coming {
	kind: ShadeKind;
	/** Whose doing it is: whoever called them up (or, for its fire sent back, whoever sent it). */
	by: 0 | 1;
	dirX: number;
	dirZ: number;
	point: Vec3;
	/** A slinger's fire, sent back at the one who called it up. */
	back?: boolean;
}

/** What each kind's blow does (units of X), and how long it holds someone up (ticks). */
function worth({ kind, back }: Readonly<Coming>, rule: Readonly<ShadeRule>): { does: number; stun: number } {
	if (back) return { does: rule.blow * SLINGER.returned, stun: Math.round(rule.stun * SLINGER.stun * 1.5) };
	if (kind === "brute") return { does: rule.blow * BRUTE.blow, stun: rule.stun };
	if (kind === "slinger") return { does: rule.blow * SLINGER.blow, stun: Math.round(rule.stun * SLINGER.stun) };
	return { does: rule.blow, stun: rule.stun };
}

/**
 * A shade's blow getting to a fighter (see `Rules.shades`). A guard facing it takes it, and a little of it; timed as a
 * parry is (Block pressed just before), it's turned aside, and costs the shade (what, is for whoever asked:
 * `Shades`). Out of its way (a dodge), it misses. Otherwise it hurts, and holds them up a moment, but never out of a
 * strike of their own: they're only shades. A brute's charge is another matter: it puts them down, whatever they
 * were at.
 */
export function shadeLands(
	f: FighterState,
	on: Readonly<Coming>,
	rule: Readonly<ShadeRule>,
	ctx: CombatContext,
): ShadeMet {
	if (outOfTheWay(f)) return "missed";
	const { kind, by, dirX, dirZ, point } = on;
	const { does, stun } = worth(on, rule);
	const heavy = kind === "brute";
	const strength = strengthOf(does);
	const facing = forwardOf(f);
	const a = f.action;
	const front = f.grounded && -(dirX * facing.x + dirZ * facing.z) > SHADE.front;
	const guarding = a.kind === "guard" || a.kind === "blockstun";
	const base = { tick: ctx.tick, attacker: by, victim: f.index, move: "shade", shade: kind, point, strength } as const;
	if (front && a.parryOk && (guarding || a.kind === "hitstun")) {
		const reeling = a.kind === "hitstun";
		if (a.kind !== "guard") setAction(f, "guard");
		f.action.connected = true;
		f.action.parryOk = false;
		f.hitStop = Math.round(range(PARRY.stop, strength));
		if (heavy) {
			f.vel.x = dirX * BRUTE.shove;
			f.vel.z = dirZ * BRUTE.shove;
		}
		ctx.events.push({ ...base, type: "parry", reeling });
		return "parried";
	}
	const scale = ctx.damageScale ?? 1;
	if (front && guarding) {
		f.hp = Math.max(1, f.hp - Math.round(units(does) * DAMAGE.chip * scale));
		wearGuard(f, does, ctx.tick);
		if (heavy) {
			setAction(f, "blockstun", BRUTE.guarded);
			f.vel.x = (dirX * BRUTE.shove) / f.def.weight;
			f.vel.z = (dirZ * BRUTE.shove) / f.def.weight;
			f.hitStop = 5;
		} else if (a.kind === "guard") setAction(f, "blockstun", 6);
		ctx.events.push({ ...base, type: "block", gone: guardGone(f) });
		return "guarded";
	}
	// (Not a combo of the other's: a shade's blow is its own, and counts for nothing in one.)
	let dealt = Math.round(units(does) * scale);
	if (ctx.tick < (ctx.noKoBefore ?? 0)) dealt = Math.min(dealt, Math.max(0, f.hp - 1));
	f.hp = Math.max(0, f.hp - dealt);
	f.lastHitTick = ctx.tick;
	const down = f.hp <= 0;
	const k = a.kind;
	if (down || (heavy && k !== "launched")) {
		// (Whatever they were carrying is dropped.)
		if (f.holding >= 0) ctx.world?.putDown(f);
		f.koed ||= down;
		setAction(f, "launched");
		const [along, up] = heavy ? BRUTE.sends : [4, 3.5];
		f.vel.x = (dirX * along) / f.def.weight;
		f.vel.z = (dirZ * along) / f.def.weight;
		f.vel.y = up / f.def.weight;
		f.grounded = false;
		if (down) ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: (1 - f.index) as 0 | 1 });
	} else if (f.grounded && (k === "free" || k === "guard" || k === "hitstun")) {
		setAction(f, "hitstun", stun);
		f.vel.x = (dirX * 1.5) / f.def.weight;
		f.vel.z = (dirZ * 1.5) / f.def.weight;
	}
	f.hitStop = Math.max(f.hitStop, heavy ? 7 : 3);
	f.lastHit = { tick: ctx.tick, dirX, dirZ, strength, height: point.y - f.pos.y, blocked: false };
	ctx.events.push({
		...base,
		type: "hit",
		damage: dealt,
		counter: false,
		launch: down || heavy,
		combo: f.comboHits,
		comboDamage: f.comboDamage,
	});
	return "landed";
}

/** How high the top of them is, for something thrown at their head: less, while they're ducking (see DUCK). */
export function topOf(f: Readonly<FighterState>): number {
	const a = f.action;
	const low = a.kind === "duck" && a.frame >= DUCK.low[0] && a.frame < DUCK.low[1];
	return f.pos.y + (low ? DUCK.tall * bodyScale(f.def) : 2 * centreOffset(f.def));
}
