import { BULLET_TIME } from "../content/bulletTime";
import { SUPER } from "../content/grabs";
import type { SimEvent } from "./events";
import { type FighterState, spendSuper, superParts } from "./fighter";
import { refuse } from "./refused";
import type { Rules } from "./sim";

/**
 * Bullet time (see BULLET_TIME), once a tick: asked for by the player (the first fighter, and nobody else), paid for with a
 * part of the super meter, and over so many ticks later (`Rules.bulletTime`), or as the round is. It changes nothing in
 * the fight but the meter: how slowly it's seen to go is the clock's business, by the events (see `SlowMotion`).
 */
export function bulletTime(
	me: FighterState,
	rules: Readonly<Rules>,
	over: boolean,
	ctx: { tick: number; events: SimEvent[] },
): void {
	const asked = me.slowAsked;
	me.slowAsked = false;
	if (!rules.bulletTime) return;
	if (me.slowLeft > 0) {
		me.slowLeft = over ? 0 : me.slowLeft - 1;
		if (me.slowLeft > 0) return;
		me.slowRest = ctx.tick + BULLET_TIME.rest;
		ctx.events.push({ type: "bulletTime", tick: ctx.tick, who: me.index, on: false });
		return;
	}
	if (!asked || over) return;
	if (ctx.tick < me.slowRest) {
		refuse(me, "slow", "resting", ctx, me.slowRest - ctx.tick);
		return;
	}
	if (superParts(me, rules.freeSuper) < SUPER.costs.slow) {
		refuse(me, "slow", "meter", ctx);
		return;
	}
	if (!rules.freeSuper) spendSuper(me, "slow");
	me.slowLeft = rules.bulletTime;
	ctx.events.push({ type: "bulletTime", tick: ctx.tick, who: me.index, on: true });
}
