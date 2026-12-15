import type { SimEvent } from "./sim/events";

/**
 * Slow motion: when time slows, how much, and for how long. A plain state
 * machine, fed each frame's events and the real time that has passed. It
 * only says how fast the game's clock should run; the simulation's ticks
 * are the same either way.
 */

/** Seconds of slow motion after a knockout, and how slow. */
export const KO_SLOWMO = { seconds: 1.4, scale: 0.25 };
/** The same for the knockout that wins the match: longer and slower. */
export const FINISH_SLOWMO = { seconds: 2.6, scale: 0.16 };

/**
 * A beat of slow motion when a blow that matters lands:
 *
 * - a critical hit: a counter-hit, or a guard broken;
 * - a combo: its third hit (and every third after), and the last move of a
 *   string landing as part of one;
 * - one of the heaviest blows there are, and a plummet's landing (every one:
 *   it is a grab's finish from the air, worth more than its strength says);
 * - a headbutt in the clinch (Skull Bell) that leaves them dazed: a light
 *   blow by its damage, but the opening it makes is the moment;
 * - a super hurl, twice: as they're let go, and as they hit the far wall.
 *
 * Short, and not again for `rest` seconds after unless what lands then
 * matters more (a string's last move after a counter-hit opened it, the
 * wall at the end of a super hurl after anything), so it stays a
 * punctuation mark.
 */
export const HIT_SLOWMO = {
	seconds: 0.3,
	scale: 0.3,
	rest: 1.1,
	comboEvery: 3,
	heavy: 0.85,
	/** A string's last move counts from this hit of the combo on. */
	finisherFrom: 2,
	/** The super hurl: as they're let go, and into the wall at the end of the flight. */
	release: { seconds: 0.5, scale: 0.22 },
	wall: { seconds: 0.75, scale: 0.18 },
} as const;

export type Beat = "counter" | "combo" | "heavy" | "daze" | "guardBreak" | "finisher" | "release" | "wall";

/** How much each matters: one that matters more than the last may follow it straight away. */
const WEIGHT: Record<Beat, number> = {
	counter: 1,
	combo: 1,
	heavy: 2,
	daze: 2,
	guardBreak: 2,
	finisher: 2,
	release: 3,
	wall: 4,
};

/** The blow that matters most among a frame's events, if any does. */
export function beatIn(events: readonly SimEvent[]): Beat | null {
	let best: Beat | null = null;
	const take = (b: Beat) => {
		if (best === null || WEIGHT[b] > WEIGHT[best]) best = b;
	};
	for (const e of events) {
		if (e.type === "superHurl") take("release");
		else if (e.type === "guardBreak") take("guardBreak");
		else if (e.type === "hit") {
			if (e.move === "superHurl") {
				// (Whatever it cost them: a combo that has taken all it may still ends at the wall.)
				if (e.strength >= 0.95) take("wall");
				continue;
			}
			// (Dazed all the same when a combo has taken all it may.)
			if (e.dazed) take("daze");
			if (e.damage <= 0) continue;
			if (e.strength >= HIT_SLOWMO.heavy || e.move === "plummet") take("heavy");
			// (The last of a string for whoever struck it: another hero's own follow-up doesn't count.)
			if (e.ender && e.combo >= HIT_SLOWMO.finisherFrom) take("finisher");
			if (e.counter) take("counter");
			if (e.combo >= HIT_SLOWMO.comboEvery && e.combo % HIT_SLOWMO.comboEvery === 0) take("combo");
		}
	}
	return best;
}

export class SlowMotion {
	/** Seconds of slow motion left, and how slow it is. */
	private left = 0;
	private slow = 1;
	/** Seconds before a blow that matters no more than the last can slow time again, and how much the last mattered. */
	private rest = 0;
	private weight = 0;
	/**
	 * A hit-stop on every blow that lands (a movie shot to give each strike its moment), on top of the
	 * beats above: so slow, for so long. Null: none.
	 */
	everyHit: { seconds: number; scale: number } | null = null;
	/** How many times a blow has slowed time, and the last that did (for tests). */
	beats = 0;
	last: Beat | null = null;

	/** How fast the game's clock runs right now: 1, or less in slow motion. */
	get scale(): number {
		return this.left > 0 ? this.slow : 1;
	}

	/** Real time passing. */
	advance(dt: number): void {
		if (this.left > 0) this.left -= dt;
		if (this.rest > 0) this.rest -= dt;
	}

	/** A new fight: time runs as usual. */
	reset(): void {
		this.left = 0;
		this.rest = 0;
		this.weight = 0;
	}

	/** A knockout: the long slow motion, which nothing interrupts. */
	knockout(final: boolean): void {
		const slow = final ? FINISH_SLOWMO : KO_SLOWMO;
		this.left = slow.seconds;
		this.slow = slow.scale;
		this.rest = slow.seconds;
		this.weight = Number.POSITIVE_INFINITY;
	}

	/** This frame's events: a blow that matters slows time. Returns the beat, if there was one. */
	watch(events: readonly SimEvent[]): Beat | null {
		const beat = beatIn(events);
		// (Every blow a moment of its own, unless something longer is already slowing time.)
		const stop = this.everyHit;
		if (stop && this.left <= 0 && events.some((e) => e.type === "hit" && e.damage > 0)) {
			this.left = stop.seconds;
			this.slow = stop.scale;
		}
		if (beat === null) return null;
		if ((this.left > 0 || this.rest > 0) && WEIGHT[beat] <= this.weight) return null;
		const how = beat === "release" ? HIT_SLOWMO.release : beat === "wall" ? HIT_SLOWMO.wall : HIT_SLOWMO;
		this.left = how.seconds;
		this.slow = how.scale;
		this.rest = how.seconds + HIT_SLOWMO.rest;
		this.weight = WEIGHT[beat];
		this.beats++;
		this.last = beat;
		return beat;
	}
}
