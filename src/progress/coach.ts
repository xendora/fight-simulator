import type { CauseId } from "../content/coach";
import { KICKING_PARTS, MOVES, type MoveId } from "../content/moves";
import { breaksGuard, canFlip, canRise, isInFront } from "../sim/combat";
import type { SimEvent } from "../sim/events";
import type { FighterState } from "../sim/fighter";

type Side = 0 | 1;
type Hit = Extract<SimEvent, { type: "hit" }>;

/** Ticks out of a strike of their own, or a guard, that a blow still finds them just out of it. */
const JUST_AFTER = 20;
/** Ticks remembered: more than ever go by in one frame (see `FixedStepLoop`). */
const KEPT = 32;

/** What comes down on a guard and isn't stopped by it, whoever's under it (a strike that isn't: see `breaksGuard`). */
const OVER_A_GUARD: ReadonlySet<Hit["move"]> = new Set(["stomp", "pounce"]);
/** Nothing there's one clear answer to: the place's doing, a shade's, or something thrown or swung at them. */
const NO_BLOW: ReadonlySet<Hit["move"]> = new Set([
	"explosion",
	"collapse",
	"shock",
	"wallSlam",
	"shade",
	"debris",
	"thrownProp",
	"swing",
]);

/** One reason they were opened up in a round: how many times, and what it came to. */
export interface Opened {
	cause: CauseId;
	times: number;
	damage: number;
	/** The strikes of their own it was about, by what they land with. */
	punches: number;
	kicks: number;
	/** What it was that got them, and how many times each. */
	by: Partial<Record<Hit["move"] | "grab", number>>;
}

/**
 * What they could be caught at as a tick starts: a reason (see `CauseId`), behind a guard, still in the last thing
 * that happened to them, or null: something with no one answer to it.
 */
type Doing = CauseId | "guarding" | "still" | null;

interface Moment {
	tick: number;
	doing: Doing;
	/** The strike of their own it's about. */
	own: MoveId | null;
	/** The strike the opponent is throwing goes through a guard. */
	heavy: boolean;
}

/**
 * What beat a player in a round: for every combo and every grab that started
 * on them, what they were doing as it did, which move it was, and what it all
 * cost (see `src/content/coach.ts`).
 *
 * A plain state machine like `FightTally`, never touching the simulation:
 * it's given each frame's events, and before every tick it's shown the two of
 * them, since what a blow finds someone doing is gone the moment it lands.
 */
export class Coach {
	private readonly seen: Moment[] = Array.from({ length: KEPT }, () => ({
		tick: -1,
		doing: null,
		own: null,
		heavy: false,
	}));
	private readonly causes = new Map<CauseId, Opened>();
	/** What everything that's happening to them is put down to (null: nothing with a name). */
	private under: Opened | null = null;
	/** Caught in a grab, by its doing, and nothing has come of it yet: out of it now, and it has cost them nothing. */
	private caught: Doing = null;
	/** The last strike of their own, the last tick they were in it, and whether it followed straight on from another. */
	private swung: { move: MoveId; tick: number; strung: boolean } | null = null;
	/** The last tick they had a guard up, and the last on which it was worn through. */
	private guardAt = Number.NEGATIVE_INFINITY;
	private wornAt = Number.NEGATIVE_INFINITY;

	constructor(
		/** Whose round it is. */
		readonly me: Side = 0,
	) {}

	/** A new round: nothing has gone wrong yet. */
	reset(): void {
		for (const m of this.seen) m.tick = -1;
		this.causes.clear();
		this.under = null;
		this.caught = null;
		this.swung = null;
		this.guardAt = Number.NEGATIVE_INFINITY;
		this.wornAt = Number.NEGATIVE_INFINITY;
	}

	/** The two of them as they stand before a tick is played. */
	look(tick: number, fighters: readonly [Readonly<FighterState>, Readonly<FighterState>]): void {
		const me = fighters[this.me];
		const them = fighters[1 - this.me] as Readonly<FighterState>;
		const a = me.action;
		const m = this.seen[tick % KEPT] as Moment;
		m.tick = tick;
		if (a.kind === "attack") {
			const last = this.swung?.tick === tick - 1 ? this.swung : null;
			if (last?.move === a.move) last.tick = tick;
			else this.swung = { move: a.move as MoveId, tick, strung: last !== null };
		} else if (a.kind === "guard" || (a.kind === "blockstun" && this.guardAt === tick - 1)) {
			// (Staggering back out of a grab is blockstun as well, but there was no guard to let go of.)
			this.guardAt = tick;
			// (With a guard up since, a blow isn't just after what they'd thrown.)
			this.swung = null;
		}
		m.doing = this.doing(tick, me, them);
		m.own = a.kind === "deflected" || a.kind === "attack" || m.doing === "after" ? (this.swung?.move ?? null) : null;
		m.heavy = breaksGuard(them);
	}

	private doing(tick: number, me: Readonly<FighterState>, them: Readonly<FighterState>): Doing {
		const a = me.action;
		switch (a.kind) {
			case "free":
				// (Off the ground there's no guard to be had, and no one answer.)
				if (!me.grounded) return null;
				if (this.swung && tick - this.swung.tick <= JUST_AFTER) return "after";
				return tick - this.guardAt <= JUST_AFTER ? "dropped" : "open";
			case "guard":
			case "blockstun":
				// (In the back, there's no guard, and no one answer either.)
				return isInFront(me, them) ? "guarding" : null;
			case "parryWhiff":
				return "dropped";
			case "duck":
				return "ducking";
			case "deflected":
				return "parried";
			case "attack": {
				const move = MOVES[a.move as MoveId];
				if (move.air || !me.grounded) return null;
				// (Not the first of a string: it's stopping before the last one that would have kept them out of it.)
				if (a.frame < move.startup) return a.dashed ? "dashing" : this.swung?.strung ? "after" : "windup";
				// (Both of them landing at once is only bad luck.)
				return a.frame < move.startup + move.active ? null : "after";
			}
			case "grab":
				return "reaching";
			case "dash":
				return "dashing";
			case "launched":
				return canFlip(me) ? "down" : "still";
			case "knockdown":
				return canRise(me) ? "down" : "still";
			case "hitstun":
			case "held":
			case "stunned":
			case "getup":
				return "still";
			default:
				return null;
		}
	}

	/** A frame's events, once its ticks have been played. */
	watch(events: readonly SimEvent[]): void {
		for (const e of events) {
			if (e.type === "grabbed" && e.victim === this.me) {
				const doing = this.at(e.tick)?.doing ?? null;
				// (Out of the air, or by the ankle, there's no breaking out of it.)
				this.caught = doing === null || doing === "still" || doing === "down" ? doing : "grabbed";
			} else if (e.type === "grabBreak") this.caught = null;
			// (It comes just before the blow that did it.)
			else if (e.type === "guardBreak" && e.victim === this.me) this.wornAt = e.worn ? e.tick : this.wornAt;
			else if (e.type === "hit" && e.victim === this.me) this.hit(e);
			else if (e.type === "comboEnd" && e.victim === this.me && this.under) this.under.damage += e.bonus;
		}
	}

	private hit(e: Hit): void {
		const m = this.at(e.tick);
		if (this.caught !== null && m?.doing === "still") this.open(this.caught, null, "grab");
		// (In the middle of a combo, the place and whatever's thrown are part of what it did to them; on their own, nobody's.)
		else if (NO_BLOW.has(e.move)) {
			if (e.combo <= 1) this.under = null;
		} else if (this.wornAt === e.tick) this.open("worn", null, e.move);
		else if (e.combo <= 1 || m?.doing === "down") this.open(this.guarded(m, e.move), m?.own ?? null, e.move);
		this.caught = null;
		if (this.under) this.under.damage += e.damage;
	}

	/** What they were doing; or if a guard, up or not, would have made no difference to it, that. */
	private guarded(m: Moment | null, move: Hit["move"]): Doing {
		const doing = m?.doing ?? null;
		const over = OVER_A_GUARD.has(move) || m?.heavy === true;
		// (Behind one as it landed, and it's a blow that a guard stops: they'd let go of it that very tick.)
		if (doing === "guarding") return over ? "through" : "dropped";
		return over && doing !== null && ["open", "dropped", "ducking", "windup", "after"].includes(doing)
			? "through"
			: doing;
	}

	/** Something has started on them: everything from here on is put down to this (still in the last thing, still to that). */
	private open(doing: Doing, own: MoveId | null, by: Hit["move"] | "grab"): void {
		if (doing === "still") return;
		this.under = null;
		if (doing === null || doing === "guarding") return;
		let o = this.causes.get(doing);
		if (!o) {
			o = { cause: doing, times: 0, damage: 0, punches: 0, kicks: 0, by: {} };
			this.causes.set(doing, o);
		}
		o.times++;
		o.by[by] = (o.by[by] ?? 0) + 1;
		if (own) o[KICKING_PARTS.has(MOVES[own].part) ? "kicks" : "punches"]++;
		this.under = o;
	}

	private at(tick: number): Moment | null {
		const m = this.seen[tick % KEPT] as Moment;
		return m.tick === tick ? m : null;
	}

	/** Every reason they were opened up, the one that cost the most first. */
	report(): Opened[] {
		return beatenBy([[...this.causes.values()]]);
	}
}

/** Several rounds' reasons taken together, the one that cost the most first. */
export function beatenBy(rounds: readonly (readonly Opened[])[]): Opened[] {
	const all = new Map<CauseId, Opened>();
	for (const o of rounds.flat()) {
		const sum = all.get(o.cause) ?? { cause: o.cause, times: 0, damage: 0, punches: 0, kicks: 0, by: {} };
		sum.times += o.times;
		sum.damage += o.damage;
		sum.punches += o.punches;
		sum.kicks += o.kicks;
		for (const [by, n] of Object.entries(o.by) as [Hit["move"], number][]) sum.by[by] = (sum.by[by] ?? 0) + n;
		all.set(o.cause, sum);
	}
	return [...all.values()].sort((a, b) => b.damage - a.damage || b.times - a.times);
}
