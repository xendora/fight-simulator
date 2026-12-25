import { ANSWER, SIRENS, type Step } from "./content/answer";
import { HELICOPTER } from "./content/helicopter";
import type { TapedKind } from "./replay/tape";

const reached = (from: readonly number[], n: number): Step => from.filter((k) => n >= k).length as Step;

/**
 * How far the city has got to answering it as a round starts: by what the fight's for, which rung or wave it is, and which
 * round of it (each from 1).
 */
export function answerFor(kind: TapedKind, n: number, round: number): Step {
	const { from } = ANSWER;
	if (kind === "daily") return reached(from.daily, round);
	if (kind === "survival") return reached(from.survival, n);
	const match = reached(from.match, round);
	return kind === "ladder" ? (Math.max(match, reached(from.ladder, n)) as Step) : match;
}

/**
 * How far the city has got to answering the fight (see ANSWER): a plain state machine, fed each frame like `Heat`. A
 * round has where it starts from (`RoundStart.answer`, which is all the simulation knows of it), and within one the
 * fight's heat can bring on what nobody can touch: the first sirens, and the helicopter.
 */
export class Answer {
	/** How far it has got: nobody (0), sirens (1), the press and the police (2), a helicopter (3). */
	step: Step = 0;
	/** How long there have been sirens for (the fight's seconds; null: there are none, or the round's over). */
	sirens: number | null = null;
	/** How long there has been a helicopter for (the same; it stays for the end of a round). */
	air: number | null = null;
	/** What's by chance in it goes by this: the round's own seed, so it's the same however often it's watched. */
	seed = 0;
	private from: Step | null = null;

	/** A round begins, with this much of it there (null: it's none of the city's business: training, a film, the title). */
	reset(from: Step | null, seed = 0): void {
		this.from = from;
		this.seed = seed;
		this.step = from ?? 0;
		this.sirens = this.step > 0 ? SIRENS.already[this.step] : null;
		this.air = this.step >= 3 ? HELICOPTER.already : null;
	}

	/**
	 * @param dt the fight's own seconds, @param heat how hot it is (see `Heat`), @param over whether the round's decided:
	 * nothing wails over the call that ends it, nor comes on after it
	 */
	update(dt: number, heat: number, over: boolean): void {
		if (this.air !== null) this.air += dt;
		if (over || this.from === null) {
			this.sirens = null;
			return;
		}
		if (this.sirens !== null) this.sirens += dt;
		if (this.step === 0 && heat >= ANSWER.heat.sirens) {
			this.step = 1;
			this.sirens = 0;
		}
		if (this.step === 2 && heat >= ANSWER.heat.helicopter) {
			this.step = 3;
			this.air = 0;
		}
	}
}
