import type { Moveset } from "../content/fighters";
import type { ComboPath } from "../content/moves";
import type { SimEvent } from "../sim/events";
import { LESSON_PAUSE } from "./lesson";
import { FULL_STRINGS, fullStringsFor } from "./tally";

/**
 * The combo trials: every full string of the move list started standing
 * (not in the air, nor off a run: a trial is against the dummy standing
 * still), to land on the practice dummy. Each hero's own are in it too; a
 * player is offered only their hero's (`trialsFor`).
 */
export const TRIALS: readonly ComboPath[] = FULL_STRINGS.filter((p) => p.context === "ground");

/** The presses that are one hero's own string and another's too. */
const SHARED = new Set(TRIALS.filter((p) => TRIALS.some((q) => q !== p && q.inputs === p.inputs)).map((p) => p.inputs));

/**
 * What a trial passed is kept as: its presses, and whose it is where two
 * heroes have a string of their own on the same ones.
 */
export const trialId = (p: ComboPath): string => (SHARED.has(p.inputs) ? `${p.inputs} (${p.only})` : p.inputs);

/** The trials a hero with this set of moves can do (the very same paths as in `TRIALS`, in its order). */
export function trialsFor(set: Moveset | undefined): ComboPath[] {
	const theirs = fullStringsFor(set);
	return TRIALS.filter((p) => theirs.includes(p));
}

/** The trial after this one, for a hero with this set of moves (null: that was the last of theirs). */
export function trialAfter(path: ComboPath, set: Moveset | undefined): ComboPath | null {
	const theirs = trialsFor(set);
	return theirs[theirs.indexOf(path) + 1] ?? null;
}

/**
 * One combo trial: land this string's moves, in order, in one combo. A
 * blow that isn't the next one (or a combo that drops) starts it over; the
 * later hits of a move that hits several times are the same blow. (`shown`:
 * it's being shown to the player, by their own fighter, and counts for
 * nothing.)
 */
export class TrialRun {
	/** Moves landed so far, in order. */
	landed = 0;
	done = false;
	tries = 0;
	private last = "";
	/** Seconds since it was done. */
	private doneFor = 0;

	constructor(
		readonly path: ComboPath,
		readonly me: 0 | 1 = 0,
		readonly shown = false,
	) {}

	/** Time going by (real seconds): true once it's done, and has been shown as done for a moment. */
	update(dt: number): boolean {
		if (!this.done) return false;
		this.doneFor += dt;
		return this.doneFor >= LESSON_PAUSE;
	}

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
