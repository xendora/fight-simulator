import { MOVES, type MoveId } from "../content/moves";
import type { SimEvent } from "../sim/events";
import type { Vec3 } from "../sim/vec";
import { HIT_SLOWMO } from "../slowmo";

/**
 * How a heavy blow is shown: it knocks the colour out of the picture. On the
 * frame it lands, with the sound of it, what's round it is black and white,
 * and colour smears off the two of them (`Grade.struck`): whose colours they
 * are says who landed it (`HeroLook.smear`; a knockout's are its own), and
 * which way they go, and how far, says how (`driven`). Both of them are held
 * on the contact (the simulation's own freeze: see `MoveDef.hitStop`), and as
 * it lets go of them the body is away at full speed. An ordinary blow has
 * none of this, which is what makes this one heavy.
 *
 * Nothing is drawn over the blow: it's still the picture, and what lands on
 * whom is the thing to see in it. (Stars, shafts of light and lines bursting
 * out of it were tried. They looked like a cartoon, and hid it.)
 *
 * For the biggest moments it's the whole picture: a knockout, and in a
 * movie's duel the last blow of an exchange. A duel's turn white and black
 * as well, as a negative is, for a frame of film or two, once the blow has
 * been seen to land: the camera cuts in on it the very frame it does.
 *
 * All of it is timed from the blow, in real seconds, never from the end of
 * the freeze: slow motion stretches that to half a second and more, and what
 * comes that late goes with nothing that's happening.
 *
 * A picture that strobes is a danger to some people. Black and white is about
 * as light or dark as the colour was, but from close in, where the two of them
 * fill the picture, it can be a flash; a negative always is. So there's a rest
 * between one and the next (`REST`), and all of it can be turned off (Options:
 * "Impact flashes").
 */
export interface Moment {
	/** How long the colour's gone, and how long it takes to come back (real seconds). */
	gone: number;
	back: number;
	/** Gone out of the whole picture, or only round the blow. */
	whole: boolean;
	/** How long it's white and black, once the blow has been seen (0: never). */
	negative: number;
}

/** What a heavy blow does, the last of a string, and a knockout. */
export interface ImpactStyle {
	/** How heavy is heavy (0..1, see `showWeight`), and whether any counter counts as it. */
	from: number;
	counters: boolean;
	heavy: Moment;
	last: Moment;
	ko: Moment;
}

/** A frame of a film (seconds): two of the screen's. */
const FRAME = 1 / 30;
/** How long a blow is seen as it is before the picture turns white and black. */
export const SEEN = 2 * FRAME;

const HEAVY: Moment = { gone: 3 * FRAME, back: 0.16, whole: false, negative: 0 };

const NOTHING: Moment = { gone: 0, back: 0, whole: false, negative: 0 };

export const IMPACTS: Record<"fight" | "duel" | "exchange" | "rumble", ImpactStyle> = {
	fight: {
		from: 0.85,
		counters: false,
		heavy: HEAVY,
		last: HEAVY,
		ko: { gone: 0.28, back: 0.4, whole: true, negative: 0 },
	},
	duel: {
		from: 0.62,
		counters: true,
		heavy: HEAVY,
		last: { gone: 0.16, back: 0.25, whole: true, negative: FRAME },
		ko: { gone: 0.28, back: 0.4, whole: true, negative: 2 * FRAME },
	},
	/** An exchange shot as it runs: a fight's, the last blow of a string the whole picture's, and a knockout held long. */
	exchange: {
		from: 0.85,
		counters: false,
		heavy: HEAVY,
		last: { gone: 0.16, back: 0.25, whole: true, negative: FRAME },
		ko: { gone: 0.7, back: 0.6, whole: true, negative: 2 * FRAME },
	},
	/** A rumble: nothing at all. Time stops for its blows, and what lands is there to be looked at. */
	rumble: {
		from: Number.POSITIVE_INFINITY,
		counters: false,
		heavy: NOTHING,
		last: NOTHING,
		ko: NOTHING,
	},
};

/**
 * No negative sooner than this after the last one began, so never more than two in a second; and no moment sooner
 * than this after the last, but for a bigger one.
 */
export const REST = { negative: 0.5, moment: 0.5 } as const;

/**
 * Real seconds a knockout's blow has the picture to itself: no number, no call-out, and "K.O." only once they're
 * up and the colour is back (`IMPACTS.fight.ko`).
 */
export const KO_CLEAR = 0.7;

/** How much heavier than an ordinary blow one is: nothing up to about a hook's weight (0.55), all of it for the heaviest. */
export function heft(strength: number): number {
	const t = Math.min(1, Math.max(0, (strength - 0.55) / 0.45));
	return t * t * (3 - 2 * t);
}

/**
 * How big a hit looks: its strength, but a clinch headbutt (it dazes) and a
 * Wall Drive (the run ending) are moments bigger than their damage says.
 */
export function showWeight(move: string, strength: number): number {
	if (move === "headbutt") return Math.max(strength, 0.8);
	if (move === "drive") return Math.max(strength, 0.75);
	return strength;
}

/**
 * How big a moment a hit is: its weight, and whether it's the last blow of a
 * string, which is one of the big ones if there's any weight in it (see
 * `HIT_SLOWMO`).
 */
export function weighHit(e: Readonly<Extract<SimEvent, { type: "hit" }>>): { weight: number; last: boolean } {
	const shown = showWeight(e.move, e.strength);
	const last = e.ender === true && e.combo >= HIT_SLOWMO.finisherFrom && shown >= 0.7;
	return { weight: last ? Math.max(shown, IMPACTS.fight.from) : shown, last };
}

/** What hurts someone without either of them striking a blow: these do nothing to the picture. */
export const NOT_BLOWS: ReadonlySet<string> = new Set([
	"explosion",
	"shock",
	"thrownProp",
	"debris",
	"collapse",
	"shade",
]);

/** A blow that landed. */
export interface Blow {
	victim: 0 | 1;
	/** How heavy it is (0..1, see `showWeight`). */
	weight: number;
	/** What did it, as the hit event has it. */
	move: string;
	/** Who landed it, and where. */
	by?: 0 | 1;
	at?: Readonly<Vec3>;
	/** Which way it drove them, and how far what smears off them reaches (see `driven`). */
	way?: Readonly<Vec3>;
	reach?: number;
	ko?: boolean;
	/** The last blow of a string that landed as a combo. */
	last?: boolean;
	counter?: boolean;
}

/** What isn't a strike and puts them into the ground, not away from it. */
const DOWN: ReadonlySet<string> = new Set(["stomp", "pounce", "takedown", "throw", "legSmash", "plummet"]);

/**
 * How a blow drove them: the way they're sent, or down, for one that puts
 * them into the ground; and by how fast they go, how far what smears off them
 * reaches (1 for an ordinary heavy blow, up to `REACH` for a charge at full
 * run). It's all in the moves already, so a new one needs nothing said about
 * it.
 * @param going how they're going, now it has landed (m/s)
 * @param struck the way it struck, across the ground (a unit long)
 */
export function driven(
	move: string,
	going: Readonly<Vec3>,
	struck: Readonly<{ x: number; z: number }>,
): { way: Vec3; reach: number } {
	const m = move in MOVES ? MOVES[move as MoveId] : null;
	const speed = Math.hypot(going.x, going.y, going.z);
	const reach = 1 + (REACH - 1) * Math.min(1, Math.max(0, (speed - 6) / 8));
	if (m ? m.pins || m.spike || m.downed : DOWN.has(move))
		return { way: { x: struck.x * 0.3, y: -1, z: struck.z * 0.3 }, reach };
	if (speed < 1) return { way: { x: struck.x, y: 0, z: struck.z }, reach };
	return { way: { x: going.x / speed, y: going.y / speed, z: going.z / speed }, reach };
}

/** How much further than an ordinary blow's the smear of the hardest reaches. */
const REACH = 1.8;

/**
 * Two blows as one. A knockout is told of by itself, before the blow that did
 * it as often as after, and says nothing else of it. And of two that land on
 * one frame, or in one freeze, it's the heavier that counts.
 */
function heavier(a: Readonly<Blow>, b: Readonly<Blow>): Blow {
	const [most, other] = (b.ko || b.weight >= a.weight) && !(a.ko && !b.ko) ? [b, a] : [a, b];
	if (most.victim !== other.victim) return { ...most };
	return { ...other, ...most, last: most.last || other.last };
}

/** A hair's breadth of time: sixtieths of a second added up one by one don't come to quite what they should. */
const HAIR = 1e-4;

/**
 * When all of that comes. A plain state machine: told of each blow as it
 * lands, and each frame whether the one hit is still held on it. Only to look
 * at.
 */
export class Impact {
	style: ImpactStyle = IMPACTS.fight;
	/** Off: blows are still held and let go of, but they do nothing to the picture. */
	flashes = true;
	/** The blow whose moment it is, or was last. */
	blow: Readonly<Blow> | null = null;
	/** How many moments there have been, and negatives (for tests). */
	moments = 0;
	negatives = 0;
	/** The last there was (over by now or not: the next waits its turn after it). */
	private moment: Moment | null = null;
	/** Real seconds since its blow landed, and since the last negative began. */
	private t = 0;
	private sinceNegative = Number.POSITIVE_INFINITY;
	private fresh: Blow | null = null;
	private held: Blow | null = null;

	/** How far the colour has gone, 0..1. */
	get drained(): number {
		const m = this.moment;
		if (!m) return 0;
		const back = (this.t - m.gone + HAIR) / m.back;
		return back <= 0 ? 1 : Math.max(0, 1 - back) ** 2;
	}

	/** Out of the whole picture, or only round the blow? */
	get whole(): boolean {
		return this.drained > 0 && (this.moment?.whole ?? false);
	}

	/** Is the picture white and black this frame? */
	get negative(): boolean {
		const m = this.moment;
		return m !== null && this.t + HAIR >= SEEN && this.t + HAIR < SEEN + m.negative;
	}

	/** Is the picture held still? For the biggest, till the blow has been seen (and the negative is over): then it's shaken. */
	get still(): boolean {
		return this.whole && this.t + HAIR < SEEN + (this.moment?.negative ?? 0);
	}

	landed(blow: Readonly<Blow>): void {
		this.fresh = this.fresh ? heavier(this.fresh, blow) : { ...blow };
		this.held = this.held?.victim === blow.victim ? heavier(this.held, blow) : { ...blow };
	}

	/**
	 * A frame, `dt` real seconds after the last, with whatever has landed since. `frozen`: is this fighter
	 * still held on the blow that hit them? Returns the blow that has just let go of someone, if one has.
	 */
	update(dt: number, frozen: (who: 0 | 1) => boolean): Readonly<Blow> | null {
		const was = this.negative;
		this.t += dt;
		this.sinceNegative += dt;
		if (this.fresh && this.flashes) this.show(this.fresh);
		this.fresh = null;
		if (this.negative && !was) {
			this.sinceNegative = 0;
			this.negatives++;
		}
		const h = this.held;
		if (!h || frozen(h.victim)) return null;
		this.held = null;
		return h;
	}

	private show(b: Readonly<Blow>): void {
		const s = this.style;
		const heavy = !NOT_BLOWS.has(b.move) && (b.weight >= s.from || b.last || (s.counters && b.counter));
		if (!b.ko && !heavy) return;
		const next = b.ko ? s.ko : b.last ? s.last : s.heavy;
		if (next === NOTHING) return;
		// (One at a time, and a while between them, unless this is a bigger one.)
		const was = this.moment;
		if (was && this.t + HAIR < REST.moment && !(next.whole && (!was.whole || b.ko))) return;
		// (It would be due a little after the blow: far enough from the last?)
		const due = this.sinceNegative + SEEN + HAIR >= REST.negative;
		this.moment = due ? next : { ...next, negative: 0 };
		this.t = 0;
		this.blow = b;
		this.moments++;
	}

	/** A new fight: nothing held, and all the colour there. */
	reset(): void {
		this.fresh = null;
		this.held = null;
		this.moment = null;
		this.t = 0;
		this.sinceNegative = Number.POSITIVE_INFINITY;
		this.blow = null;
	}
}
