import type { SimEvent } from "./events";
import type { FighterState } from "./fighter";

type Refused = Extract<SimEvent, { type: "refused" }>;

/** A press that comes to nothing: said (once), so that whoever made it can be told why. */
export function refuse(
	f: Readonly<FighterState>,
	what: Refused["what"],
	why: Refused["why"],
	ctx: { tick: number; events: SimEvent[] },
	left = 0,
	prop?: number,
): void {
	ctx.events.push({
		type: "refused",
		tick: ctx.tick,
		who: f.index,
		what,
		why,
		left,
		...(prop === undefined ? {} : { prop }),
	});
}

/**
 * Pressed while it rests, with `left` ticks of that to go. A moment early, the press is kept, as any other is, and it
 * comes out on the first tick it can. Otherwise it's thrown away, and refused.
 */
export function tooSoon(
	f: FighterState,
	what: Refused["what"],
	left: number,
	ctx: { tick: number; events: SimEvent[] },
): void {
	if (f.buffer && left < f.buffer.ticks) return;
	f.buffer = null;
	refuse(f, what, "resting", ctx, left);
}
