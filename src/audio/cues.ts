import { SUPER } from "../content/grabs";
import { superParts } from "../sim/fighter";
import type { Sim } from "../sim/sim";

/**
 * What the player needs to know and can't look away to see, heard: a power back, another part of the super meter
 * there to spend, and all of it, the clock's last seconds, standing dazed, a parry that caught nothing, a press that came to nothing (see the `refused`
 * event), and their own heart when there's little left of them. Only for whoever is playing (player 1); the other's
 * are theirs to notice.
 */
export type Cue = "tear" | "clap" | "part" | "super" | "tick" | "last" | "dazed" | "missed" | "refused" | "heart";

export const CUES = {
	/** There are never two within this long (s): any more, and it's a noise of its own over the fight. */
	apart: 0.5,
	/**
	 * One that comes too soon after another waits its turn for so long, and is then let go (s). The answer to a press
	 * hardly waits: any later, and it would seem to be for another.
	 */
	waits: 1.2,
	answers: 0.3,
	/** The clock is heard over its last so many seconds, higher over the last few. */
	clock: 10,
	last: 3,
	/** Under this share of their health their heart is heard: so often with that much left, and with none (s). */
	low: 0.3,
	beat: [1.2, 0.75],
} as const;

/** Of those waiting, which goes first. */
const FIRST: readonly Cue[] = ["refused", "dazed", "super", "part", "tear", "clap", "missed"];

/** A plain state machine: shown the fight every frame, it says what's to be heard, if anything. */
export class Cues {
	private sim: Sim | null = null;
	/** Seconds till there can be another; and to the next heartbeat. */
	private rest = 0;
	private beatIn = 0;
	private left: number | null = null;
	/** What was so last frame: a power resting, the super there, and so on; and how many parts of the meter there were. */
	private was: Partial<Record<Cue, boolean>> = {};
	private parts = 0;
	/** Asked for and not heard yet: how much longer each will wait. */
	private readonly waiting = new Map<Cue, number>();

	/** Something they pressed for came to nothing. */
	refuse(): void {
		this.waiting.set("refused", CUES.answers);
	}

	/**
	 * The fight as it is now (null: nobody's playing one), and what's left of its clock (whole seconds, null: none).
	 * `both`: there are two people playing it, at the one pair of speakers, so all that's heard is what's as much for one
	 * of them as for the other: the clock, and a press of either's that came to nothing.
	 */
	frame(sim: Sim | null, dt: number, timeLeft: number | null, both = false): Cue | null {
		this.rest = Math.max(0, this.rest - dt);
		this.beatIn -= dt;
		const me = sim?.fighters[0];
		if (!sim || !me || sim.fighters.some((f) => f.koed)) {
			this.sim = null;
			this.waiting.clear();
			return null;
		}
		const parts = both ? 0 : superParts(me, sim.rules.freeSuper === true);
		const now: Partial<Record<Cue, boolean>> = both
			? {}
			: {
					tear: sim.tick >= me.tearRest,
					clap: sim.tick >= me.clapRest,
					super: parts >= SUPER.costs.hurl && sim.tick >= me.superRest,
					dazed: me.action.kind === "stunned",
					missed: me.action.kind === "parryWhiff",
				};
		// (How things stand as a fight begins is no news.)
		const fresh = this.sim !== sim;
		if (fresh) {
			this.sim = sim;
			this.waiting.clear();
			this.beatIn = 0;
			this.left = timeLeft;
		}
		for (const [cue, left] of this.waiting) {
			if (left <= dt) this.waiting.delete(cue);
			else this.waiting.set(cue, left - dt);
		}
		for (const cue of FIRST) if (!fresh && now[cue] && !this.was[cue]) this.waiting.set(cue, CUES.waits);
		// (The last part of it is all of it, and has notes of its own.)
		if (!fresh && parts > this.parts && parts < SUPER.parts) this.waiting.set("part", CUES.waits);
		this.was = now;
		this.parts = parts;
		// The clock's ticks are on the second, or not at all.
		const ticked = timeLeft !== null && timeLeft !== this.left && timeLeft > 0 && timeLeft <= CUES.clock;
		this.left = timeLeft;
		if (this.rest > 0) return null;
		let cue: Cue | undefined;
		if (ticked) cue = timeLeft <= CUES.last ? "last" : "tick";
		else cue = FIRST.find((c) => this.waiting.has(c));
		if (cue) this.waiting.delete(cue);
		else {
			// Their heart, under everything else (and never in the way of the clock: it stops a second before that starts).
			const share = me.hp / me.def.maxHp;
			const counting = timeLeft !== null && timeLeft <= CUES.clock + 1;
			if (both || share >= CUES.low || counting || this.beatIn > 0) return null;
			this.beatIn = CUES.beat[1] + (CUES.beat[0] - CUES.beat[1]) * (share / CUES.low);
			cue = "heart";
		}
		this.rest = CUES.apart;
		return cue;
	}
}
