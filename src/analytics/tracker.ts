/**
 * What is counted of how the game is played, for the site's own figures: how
 * many games are started and how they end, and how long is spent in each mode.
 * A plain state machine, like `SlowMotion` and `FightTally`: fed what is being
 * played each frame, it says what to send (see `ga.ts` for where it goes). It
 * knows nothing of the browser, the app or who is playing: no name, no key
 * pressed, nothing of a fight but who was in it and who won.
 *
 * Three events:
 * - `game_start`: something to play begun (a match, a training session, a movie…), with its mode and who's in it.
 * - `game_end`: one of the player's own matches over, with its result.
 * - `play_time`: seconds spent in a mode since the last one sent for it.
 */

/** What is being played, as the figures tell it apart: the title screen and its menus, or a mode of the game. */
export type PlayMode =
	| "title"
	| "match"
	| "daily"
	| "ladder"
	| "survival"
	| "training"
	| "trial"
	| "lesson"
	| "cinematic"
	| "movie";

export type Params = Record<string, string | number>;
/** Where an event goes. */
export type Send = (event: string, params: Params) => void;

/** What's being played just now. */
export interface Playing {
	mode: PlayMode;
	/**
	 * The thing being played, told from the next by being another (a match, a movie's run, a trial's string): a new
	 * one is a game started. Null for nothing in particular (the title screen).
	 */
	game: unknown;
	/** Time is passing in it: not paused, not over, the page in view. */
	active: boolean;
	/** Who is in it, and whatever else is to be told of it (the hero, the opponent, how good they are). */
	about: Params;
}

/** How one of the player's own matches ended. */
export interface Ended {
	/** Whether the player won it (null: drawn). */
	won: boolean | null;
	/** Rounds to the player, and to the opponent. */
	rounds: readonly [number, number];
	score: number;
}

export const TRACKING = {
	/** Time in a mode is sent every so many seconds of it (and when the mode changes, and when the page is left). */
	every: 60,
} as const;

export class Tracker {
	private mode: PlayMode | null = null;
	private game: unknown = null;
	/** Seconds in this mode not yet sent. */
	private unsent = 0;
	/** Seconds this game has been played. */
	private played = 0;
	/** Games whose end has been sent (each is told once). */
	private ended: unknown = null;

	constructor(private readonly send: Send) {}

	/** One frame: what's being played, and the real seconds since the last. */
	frame(now: Playing, dt: number): void {
		this.see(now);
		if (!now.active || !(dt > 0)) return;
		this.unsent += dt;
		this.played += dt;
		if (this.unsent >= TRACKING.every) this.flush();
	}

	/** The match being played is over. */
	over(now: Playing, end: Ended): void {
		this.see(now);
		if (now.game === null || this.ended === now.game) return;
		this.ended = now.game;
		this.send("game_end", {
			mode: now.mode,
			...now.about,
			result: end.won === null ? "draw" : end.won ? "win" : "loss",
			// (Counted, so a sum of it over the games ended is the share won.)
			won: end.won ? 1 : 0,
			rounds_won: end.rounds[0],
			rounds_lost: end.rounds[1],
			score: Math.round(end.score),
			seconds: Math.round(this.played),
		});
		this.flush();
	}

	/**
	 * Send the time not yet sent (the page is being left, or hidden). To the nearest second, the difference carried to
	 * the next, so what's sent adds up to what was spent.
	 */
	flush(): void {
		const seconds = Math.round(this.unsent);
		if (this.mode === null || seconds < 1) return;
		this.unsent -= seconds;
		this.send("play_time", { mode: this.mode, seconds });
	}

	/** A change of mode closes the last one's time; another thing to play is a game started. */
	private see(now: Playing): void {
		if (now.mode !== this.mode) {
			this.flush();
			// (What's left is a fraction of a second of the mode before: not this one's.)
			this.unsent = 0;
			this.mode = now.mode;
		}
		if (now.game === this.game) return;
		this.game = now.game;
		this.played = 0;
		if (now.game !== null) this.send("game_start", { mode: now.mode, ...now.about });
	}
}
