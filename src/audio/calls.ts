import type { Match } from "../match";
import { resultCall, type Sfx } from "./sfx";

/**
 * What's called out of a fight as it goes on: each round of a match and its "Fight!", how the round went and how the
 * match did, and that a movie's fight is won. Shown how things stand every frame, it has the sound say whatever has
 * just come, once; for as long as they're fighting that's nothing.
 */
export class Calls {
	/** How things stood when it last looked. */
	private stood = "";

	constructor(private readonly sfx: Pick<Sfx, "sting" | "ended">) {}

	/**
	 * `m`: the match that's on, if one is. `won`: a movie's fight is over, with the game's music there to say so.
	 * `show`: nobody's playing.
	 */
	frame(m: Match | null, won: boolean, show: boolean): void {
		const stands = m ? `${m.round}:${m.phase}:${m.call ?? ""}` : won ? "won" : "";
		if (stands === this.stood) return;
		this.stood = stands;
		if (!m) {
			if (won) this.sfx.ended("win", false);
		} else if (m.call) this.sfx.sting(m.call);
		else if (m.phase === "roundOver")
			this.sfx.ended(resultCall(m.decided ? m.winner : (m.last?.winner ?? null), show), m.decided);
		else if (m.phase === "matchOver") this.sfx.sting(resultCall(m.winner, show));
	}
}
