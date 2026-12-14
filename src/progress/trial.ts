import type { ComboPath } from "../content/moves";
import type { SimEvent } from "../sim/events";
import { FULL_STRINGS } from "./tally";

/** The combo trials: every full ground string of the move list, to land on the practice dummy. */
export const TRIALS: readonly ComboPath[] = FULL_STRINGS.filter((p) => !p.inputs.startsWith("air"));

/**
 * One combo trial: land this string's moves, in order, in one combo. A
 * blow that isn't the next one (or a combo that drops) starts it over; the
 * later hits of a move that hits several times are the same blow.
 */
export class TrialRun {
	/** Moves landed so far, in order. */
	landed = 0;
	done = false;
	tries = 0;
	private last = "";

	constructor(
		readonly path: ComboPath,
		readonly me: 0 | 1 = 0,
	) {}

	watch(events: readonly SimEvent[]): "landed" | "done" | "dropped" | null {
		let said: "landed" | "done" | "dropped" | null = null;
		for (const e of events) {
			if (this.done || e.type !== "hit" || e.attacker !== this.me) continue;
			const move = e.move as string;
			const moves = this.path.moves as readonly string[];
			// The same blow again (a flurry's later hits) changes nothing.
			if (this.landed > 0 && move === this.last && e.combo > 1) continue;
			this.last = move;
			if (e.combo > 1 && moves[this.landed] === move) {
				this.landed++;
			} else if (moves[0] === move) {
				if (this.landed > 0) said = "dropped";
				this.tries++;
				this.landed = 1;
			} else {
				if (this.landed > 0) said = "dropped";
				this.landed = 0;
				continue;
			}
			said = "landed";
			if (this.landed >= moves.length) {
				this.done = true;
				return "done";
			}
		}
		return said;
	}
}
