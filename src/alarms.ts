import { ALARM } from "./content/props";
import type { SimEvent } from "./sim/events";
import type { Sim } from "./sim/sim";

/** Does this set an alarm off (heard, and seen in its lights)? A car or a van's, hit hard and not wrecked by it, with nobody in it. */
export function alarmed(e: Extract<SimEvent, { type: "propHit" }>, sim: Pick<Sim, "props" | "getaway">): boolean {
	const kind = sim.props?.kind(e.prop);
	if ((kind !== "car" && kind !== "van") || e.broke || e.strength < ALARM.from) return false;
	return sim.getaway?.car !== e.prop || sim.getaway.phase === "empty";
}
