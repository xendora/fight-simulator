import { BULLET_TIME } from "./content/bulletTime";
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
 * A beat of slow motion when one of the biggest blows lands:
 *
 * - the last move of a string, landing as part of a combo;
 * - one of the heaviest blows there are, and a plummet's landing (every one:
 *   it is a grab's finish from the air, worth more than its strength says);
 * - a super hurl, twice: as they're let go, and as they hit the far wall.
 *
 * And nothing else. Time slowing is what says a blow was one of these: it
 * once marked counter-hits, broken guards and every third hit of a combo
 * too, and came so often (every two or three seconds) that it said nothing,
 * and held the fight up.
 *
 * Short, and not again for `rest` seconds after unless what lands then
 * matters more (the wall at the end of a super hurl, after anything), so it
 * stays a punctuation mark.
 */
export const HIT_SLOWMO = {
	seconds: 0.3,
	scale: 0.3,
	rest: 2.5,
	heavy: 0.95,
	/** A string's last move counts from this hit of the combo on. */
	finisherFrom: 2,
	/** The super hurl: as they're let go, and into the wall at the end of the flight. */
	release: { seconds: 0.5, scale: 0.22 },
	wall: { seconds: 0.75, scale: 0.18 },
} as const;

/** How fast time runs, point by point, from the moment of a blow: [real seconds after it, how fast]; straight lines in between. */
export type Curve = readonly (readonly [number, number])[];

/** What a stretch of bullet time is for. */
export type BulletKind = "windUp" | "blow" | "release" | "wall" | "ko";

/**
 * Bullet time: a film shot in one take (`Cutting.oneTake`) doesn't cut to a blow, it all but stops time for it, and the
 * camera goes round it. Held on the contact, then slowly on as they're sent, then up to speed. A knockout has it from
 * before it lands, too: the blow's seen coming.
 */
export const BULLET: Record<BulletKind, Curve> & { rest: number; hit: { seconds: number; scale: number } } = {
	windUp: [
		[0, 1],
		[0.14, 0.22],
		[1.5, 0.22],
		[1.9, 1],
	],
	blow: [
		[0, 0.03],
		[0.5, 0.06],
		[0.8, 0.35],
		[1.05, 1],
	],
	release: [
		[0, 0.06],
		[0.5, 0.16],
		[1.2, 0.35],
		[1.6, 1],
	],
	wall: [
		[0, 0.03],
		[0.8, 0.06],
		[1.3, 0.3],
		[1.7, 1],
	],
	ko: [
		[0, 0.02],
		[1.3, 0.05],
		[2.3, 0.25],
		[2.9, 1],
	],
	/** Seconds before a blow no bigger than the last has it again: any oftener, and it says nothing. */
	rest: 9,
	/** Every other blow that lands: a touch of a hold, so it's felt. */
	hit: { seconds: 0.05, scale: 0.12 },
};

/** Seconds into a wind-up that it's held at, till the blow lands. */
const WOUND = 1;

/** The bullet time that's on: which it is (a number of its own), and what for. */
export interface BulletMoment {
	id: number;
	kind: BulletKind;
}

export type Beat = "heavy" | "finisher" | "release" | "wall";

/** How much each matters: one that matters more than the last may follow it straight away. */
const WEIGHT: Record<Beat, number> = {
	finisher: 1,
	heavy: 1,
	release: 2,
	wall: 3,
};

/** The blow that matters most among a frame's events, if any does. */
export function beatIn(events: readonly SimEvent[]): Beat | null {
	let best: Beat | null = null;
	const take = (b: Beat) => {
		if (best === null || WEIGHT[b] > WEIGHT[best]) best = b;
	};
	for (const e of events) {
		if (e.type === "superHurl") take("release");
		else if (e.type === "hit") {
			if (e.move === "superHurl") {
				// (Whatever it cost them: a combo that has taken all it may still ends at the wall.)
				if (e.strength >= 0.95) take("wall");
				continue;
			}
			if (e.damage <= 0) continue;
			if (e.strength >= HIT_SLOWMO.heavy || e.move === "plummet") take("heavy");
			// (The last of a string for whoever struck it: another hero's own follow-up doesn't count.)
			if (e.ender && e.combo >= HIT_SLOWMO.finisherFrom) take("finisher");
		}
	}
	return best;
}

/** How fast time's running so long into a curve. */
export function speedAt(curve: Curve, t: number): number {
	for (const [i, [at, speed]] of curve.entries()) {
		if (t > at) continue;
		const [from, was] = curve[i - 1] ?? [at, speed];
		return at > from ? was + ((speed - was) * (t - from)) / (at - from) : speed;
	}
	return 1;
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

	/** Bullet time, in place of a beat of slow motion (see `BULLET`). */
	bullet = false;
	private curve: { kind: BulletKind; t: number; held?: number } | null = null;
	/** The last of it there was (for the camera). */
	moment: BulletMoment | null = null;

	/** How fast everything goes besides (a movie's beat can be slower than life: see `Beat.pace`). */
	pace = 1;

	/**
	 * The player's own bullet time, which they press for (see BULLET_TIME; a film's is `bullet`, above): whether it's on,
	 * and how much of it there is just now, 0..1, as it comes on and goes over a moment.
	 */
	private asked = false;
	slowed = 0;

	/** How fast the game's clock runs right now: 1, or less in slow motion. (With both, the slower of the two.) */
	get scale(): number {
		const asked = 1 - (1 - BULLET_TIME.scale) * this.slowed;
		if (this.curve) return Math.min(speedAt(BULLET[this.curve.kind], this.curve.t), asked) * this.pace;
		return Math.min(this.left > 0 ? this.slow : 1, asked) * this.pace;
	}

	/** Real time passing. */
	advance(dt: number): void {
		if (this.left > 0) this.left -= dt;
		if (this.rest > 0) this.rest -= dt;
		const step = dt / BULLET_TIME.ease;
		this.slowed = this.asked ? Math.min(1, this.slowed + step) : Math.max(0, this.slowed - step);
		const c = this.curve;
		if (!c) return;
		c.t += dt;
		if (c.t >= (BULLET[c.kind].at(-1)?.[0] ?? 0)) this.curve = null;
	}

	/** A new fight: time runs as usual. */
	reset(): void {
		this.left = 0;
		this.rest = 0;
		this.weight = 0;
		this.pace = 1;
		this.asked = false;
		this.slowed = 0;
		this.curve = null;
		this.moment = null;
	}

	private stretch(kind: BulletKind): void {
		this.curve = { kind, t: 0 };
		this.moment = { id: (this.moment?.id ?? 0) + 1, kind };
		this.left = 0;
	}

	/** The blow that ends it is on its way (called for as long as it is): time slows for it before it lands. */
	windUp(): void {
		if (!this.bullet || this.curve?.kind === "ko") return;
		const c = this.curve;
		if (c?.kind !== "windUp") this.stretch("windUp");
		// (Slow till it's there, however long that takes: within reason.)
		else if (c.t > WOUND && (c.held ?? 0) < 2) {
			c.held = (c.held ?? 0) + c.t - WOUND;
			c.t = WOUND;
		}
	}

	/** A knockout: the long slow motion, which nothing interrupts. */
	knockout(final: boolean): void {
		if (this.bullet) {
			this.stretch("ko");
			this.rest = BULLET.rest;
			this.weight = 1;
			return;
		}
		const slow = final ? FINISH_SLOWMO : KO_SLOWMO;
		this.left = slow.seconds;
		this.slow = slow.scale;
		this.rest = slow.seconds;
		this.weight = Number.POSITIVE_INFINITY;
	}

	/** This frame's events: a blow that matters slows time. Returns the beat, if there was one. */
	watch(events: readonly SimEvent[]): Beat | null {
		for (const e of events) if (e.type === "bulletTime") this.asked = e.on;
		const beat = beatIn(events);
		// (Every blow a moment of its own, unless something longer is already slowing time.)
		const stop = this.everyHit;
		if (stop && this.left <= 0 && !this.curve && events.some((e) => e.type === "hit" && e.damage > 0)) {
			this.left = stop.seconds;
			this.slow = stop.scale;
		}
		if (beat === null) return null;
		if ((this.rest > 0 || (this.left > 0 && !this.bullet)) && WEIGHT[beat] <= this.weight) return null;
		if (this.bullet) {
			// (A knockout has its own: nothing takes over from it.)
			if (this.curve?.kind === "ko") return null;
			this.stretch(beat === "release" || beat === "wall" ? beat : "blow");
			this.rest = BULLET.rest;
			this.weight = WEIGHT[beat];
			this.beats++;
			this.last = beat;
			return beat;
		}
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
