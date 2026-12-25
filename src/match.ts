import type { Opened } from "./progress/coach";
import type { RoundStats } from "./progress/tally";

/**
 * A match: rounds, who has won how many, and what's going on right now
 * (the "Round 1… Fight!" intro, the fight, the moment after a knockout,
 * the result). It only keeps score and time; the app starts each round's
 * fight and tells it how the round ended.
 */

export const MATCH = {
	/** Rounds needed to win the match (best of three). */
	roundsToWin: 2,
	/** A round's time limit, seconds. */
	roundSeconds: 90,
	/**
	 * Every blow does this share of its damage (see `Rules.damageScale`), so that a round lasts: half a minute
	 * or so between two of the AI, where at full damage it was 14, and over before a fighter had filled their
	 * meter, found a building or used a third of what they have. (Cinematic mode and the movies have their own.)
	 */
	damage: 0.6,
	/** Seconds of "Round N" before "Fight!", and how long "Fight!" holds the fighters. */
	announce: 1.5,
	ready: 0.7,
	/**
	 * Seconds after a round ends before the next one starts (the knockout plays out), and how much longer after one
	 * the player lost whose card says what beat them: there's a sentence to read.
	 */
	afterRound: 3.6,
	toRead: 2,
	/** Seconds after the deciding knockout before the result comes up (longer: it's the big one). */
	afterMatch: 4.6,
	/**
	 * A press gets on with it: from this long after the round's last blow (seconds: the knockout has had its moment),
	 * the round's card and `card` seconds of it, then the next round; pressed again, the next round at once. It has to
	 * be a press after `gap` seconds of none: somebody still hitting what's down isn't asking for the next round.
	 */
	skip: { from: 1.5, card: 0.9, gap: 0.4 },
	/**
	 * Most rounds a match can go (draws don't score), after which whoever is ahead wins; the longest it can be without
	 * a draw and two more, for one that's more than best of three.
	 */
	maxRounds: 5,
} as const;

/**
 * Cinematic mode: the AI plays both fighters, and they show everything
 * they can do. A round can't end in a knockout before `minSeconds` are up
 * (until then no blow takes anyone's last sliver of health), and every blow
 * does `damage` of what it would in a match, so a round runs a minute or
 * two and the combos, throws and the rest all get their turn. Each fighter
 * works down a list of everything it can do (`FighterAI.showcase`), and
 * carries on down it from round to round.
 */
export const CINEMATIC = {
	minSeconds: 30,
	damage: 0.2,
	// (Long enough for each of them to get through all there is to show: every string, every move.)
	roundSeconds: 240,
	/** How well they both fight. */
	level: "hard",
} as const;

export type MatchPhase = "intro" | "fight" | "roundOver" | "matchOver";
/** How a round ended ("given": player 1 gave it up). */
export type RoundEnd = "ko" | "time" | "draw" | "given";

export interface RoundResult {
	winner: 0 | 1 | null;
	how: RoundEnd;
	/** The winner took no damage at all. */
	perfect: boolean;
	/** What player 1 did in it, and their score (see `FightTally`). */
	stats?: RoundStats;
	/** Lost by player 1: what opened them up, the costliest first (see `Coach`). */
	beaten?: readonly Opened[];
	/** Where it was fought (one of `STARTS`). */
	start?: number;
}

/** What the match wants the app to do next, once a pause has run its course. */
export type MatchStep = "startRound" | "showResult" | null;

export class Match {
	/** Rounds needed to win it: best of three, or a single round (today's fight, most of the ladder). */
	readonly roundsToWin: number;
	round: number;
	readonly wins: [number, number];
	phase: MatchPhase = "intro";
	/** Seconds spent in the current phase. */
	clock = 0;
	/** How each round so far ended. */
	readonly results: RoundResult[] = [];
	/** The match's winner, from the moment it's decided (null: drawn, or not yet). */
	winner: 0 | 1 | null = null;
	/** Seconds since the player last pressed anything (see `MATCH.skip`). */
	private quiet = 0;

	/** @param from where it's taken up from, if that isn't the start (its last round, watched on its own) */
	constructor(
		roundsToWin: number = MATCH.roundsToWin,
		from: { round: number; wins: readonly [number, number] } = { round: 1, wins: [0, 0] },
	) {
		this.roundsToWin = Math.max(1, roundsToWin);
		this.round = from.round;
		this.wins = [...from.wins];
	}

	/** Are the fighters free to fight? (Not during the intro, or after the round is decided.) */
	get fighting(): boolean {
		return this.phase === "fight";
	}

	/** During the intro: "round" while the round is announced, then "fight". */
	get call(): "round" | "fight" | null {
		if (this.phase === "intro") return this.clock < MATCH.announce ? "round" : "fight";
		return null;
	}

	/** The round that just ended. */
	get last(): RoundResult | null {
		return this.results[this.results.length - 1] ?? null;
	}

	/** The deciding round has been won. */
	get decided(): boolean {
		return this.phase === "matchOver" || (this.phase === "roundOver" && this.isOver());
	}

	/**
	 * Move time on (real seconds). Returns what should happen now, if
	 * anything: start the next round's fight, or show the result.
	 */
	update(dt: number): MatchStep {
		this.clock += dt;
		this.quiet += dt;
		if (this.phase === "intro" && this.clock >= MATCH.announce + MATCH.ready) {
			this.phase = "fight";
			this.clock = 0;
		} else if (this.phase === "roundOver") {
			const over = this.isOver();
			if (this.clock >= (over ? MATCH.afterMatch : this.betweenRounds)) {
				if (over) {
					this.phase = "matchOver";
					this.clock = 0;
					return "showResult";
				}
				this.round++;
				this.phase = "intro";
				this.clock = 0;
				return "startRound";
			}
		}
		return null;
	}

	/** The round's fight ended: a knockout, or time ran out. */
	endRound(result: RoundResult): void {
		if (this.phase !== "fight" && this.phase !== "intro") return;
		this.results.push(result);
		if (result.winner !== null) this.wins[result.winner]++;
		this.phase = "roundOver";
		this.clock = 0;
		if (this.isOver()) this.winner = this.wins[0] === this.wins[1] ? null : this.wins[0] > this.wins[1] ? 0 : 1;
	}

	/** The player pressed something: with a round over, and seen enough of, on to what's next (see `MATCH.skip`). */
	press(): void {
		const meant = this.quiet >= MATCH.skip.gap;
		this.quiet = 0;
		if (!meant || this.phase !== "roundOver" || this.clock < MATCH.skip.from) return;
		const card = this.betweenRounds - MATCH.skip.card;
		this.clock = this.isOver() ? MATCH.afterMatch : this.clock < card ? card : this.betweenRounds;
	}

	/** Seconds from the round just over to the next. */
	private get betweenRounds(): number {
		return MATCH.afterRound + (this.last?.beaten?.length ? MATCH.toRead : 0);
	}

	/** Decided, and seen enough of: its result next, without waiting for the knockout to play out. */
	hurry(): void {
		if (this.phase === "roundOver" && this.isOver()) this.clock = MATCH.afterMatch;
	}

	/**
	 * Player 1 gives the match up before it's decided: it's lost, however it stood, and over at once. `soFar` is what
	 * they'd done in the round under way, and what had opened them up in it (none between two rounds).
	 */
	giveUp(soFar: Pick<RoundResult, "stats" | "beaten" | "start"> = {}): void {
		if (this.decided) return;
		this.results.push({ winner: 1, how: "given", perfect: false, ...soFar });
		this.wins[1]++;
		this.winner = 1;
		this.phase = "matchOver";
		this.clock = 0;
	}

	private isOver(): boolean {
		const most = Math.max(MATCH.maxRounds, this.roundsToWin * 2 + 1);
		return this.wins.some((w) => w >= this.roundsToWin) || this.results.length >= most;
	}
}
