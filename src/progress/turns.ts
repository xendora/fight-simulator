import { MOVES, type MoveId } from "../content/moves";
import { POWER_KINDS } from "../content/power";
import type { SimEvent } from "../sim/events";
import type { ActionKind, FighterState } from "../sim/fighter";

type Hit = Extract<SimEvent, { type: "hit" }>;
type Block = Extract<SimEvent, { type: "block" }>;

/** What an exchange turned on: whose blow it was, which, and what came of it. */
export type Blow =
	| { by: 0 | 1; move: Hit["move"] | Block["move"]; how: "landed" | "blocked" | "parried" }
	/** Their strikes met; or one of them got out of the other's hands, or out of being hit (`by`: whoever did). */
	| { by: null; how: "met" }
	| { by: 0 | 1; how: "brokeFree" | "brokeOut" };

/** An exchange that's over: whose turn it is. */
export interface Turn {
	/** Who could do something else first (null: both on the same tick)... */
	first: 0 | 1 | null;
	/** ...by how many ticks (null: a good many, and the other isn't up yet). */
	by: number | null;
	blow: Blow;
	/** Whoever it put off their feet. */
	down: 0 | 1 | null;
}

/** Something that's happening to them, or that they're stuck in till it's over: nothing they press gets them out of it. */
const STUCK: ReadonlySet<ActionKind> = new Set<ActionKind>([
	"hitstun",
	"blockstun",
	"deflected",
	"stunned",
	"held",
	"launched",
	"knockdown",
	"getup",
	"recover",
	"roll",
	"burst",
	"landing",
	"stompLand",
	"pounceMiss",
	"parryWhiff",
	"ko",
]);

/** What a blow is thrown with: until it's over, they're not free either. */
const THROWING: ReadonlySet<ActionKind> = new Set<ActionKind>([
	"attack",
	"tear",
	...POWER_KINDS,
	"pounce",
	"pounceMount",
	"throw",
	"takedown",
	"headbutt",
	"knees",
	"vice",
	"farewell",
	"drive",
	"plummet",
	"legSmash",
	"superHurl",
	"swing",
	"throwProp",
	"punt",
]);

const OFF_THEIR_FEET: ReadonlySet<ActionKind> = new Set<ActionKind>(["launched", "knockdown", "getup"]);

/** What the place does to them (or a shade): it's no turn of its own, but whoever it hits isn't free yet. */
const NOT_A_BLOW: ReadonlySet<Hit["move"]> = new Set<Hit["move"]>([
	"wallSlam",
	"explosion",
	"shock",
	"debris",
	"collapse",
	"shade",
]);

/** What this event came to between the two of them, if anything. */
function exchangeOf(e: SimEvent): Blow | null {
	switch (e.type) {
		case "hit":
			return NOT_A_BLOW.has(e.move) ? null : { by: e.attacker, move: e.move, how: "landed" };
		case "block":
			return NOT_A_BLOW.has(e.move) ? null : { by: e.attacker, move: e.move, how: "blocked" };
		case "parry":
			return e.move === "shade" ? null : { by: e.attacker, move: e.move, how: "parried" };
		case "clash":
			return { by: null, how: "met" };
		case "grabBreak":
			return { by: e.who, how: "brokeFree" };
		case "burst":
			return { by: e.who, how: "brokeOut" };
		default:
			return null;
	}
}

/** Is this strike the next of the string that one began? */
function goesOn(from: FighterState["action"], to: FighterState["action"]): boolean {
	if (to.kind !== "attack" || !to.move) return false;
	// (Off a pounce: elbows down on them.)
	if (from.kind === "pounceMount") return true;
	if (from.kind !== "attack" || !from.move) return false;
	return (MOVES[from.move as MoveId].cancels ?? []).some((c) => c.to === to.move);
}

/**
 * Whose turn it is: after each exchange between the two, who's free first and by how many ticks. For training, where
 * it's the thing to learn: a blow that leaves them free first is one to go on from, and one that doesn't isn't.
 *
 * It's watched as it happens, not looked up: from the last blow of the exchange, the first tick each of them could do
 * something of their own (or did). So it goes by what they did about it, too: a flip out of a flight, a guard, a dodge
 * that cuts a strike short. The next strike of a string is still the same turn; if it lands or is stopped, it starts over.
 *
 * A plain state machine: shown the two of them and the tick's events after every tick.
 */
export class Turns {
	/** How the last exchange came out (null: there hasn't been one). */
	last: Turn | null = null;
	/** Moves on whenever `last` says something else. */
	version = 0;
	/** The exchange that's on: what it turns on, what each was in the middle of, and the tick they were free (-1: not yet). */
	private blow: Blow | null = null;
	private readonly doing: [FighterState["action"] | null, FighterState["action"] | null] = [null, null];
	private readonly free: [number, number] = [-1, -1];
	private down: 0 | 1 | null = null;
	private told = false;

	reset(): void {
		this.last = null;
		this.version++;
		this.blow = null;
	}

	/** A tick has gone: that one's events (others are passed over), and the two of them as it left them. */
	watch(tick: number, fighters: readonly Readonly<FighterState>[], events: readonly SimEvent[]): void {
		for (const e of events) {
			if (e.tick !== tick) continue;
			const blow = exchangeOf(e);
			if (blow) this.begin(blow, fighters);
			// (Into a wall, or under what's coming down: they're longer about it.)
			else if (e.type === "hit" && this.blow) this.free[e.victim] = -1;
		}
		if (!this.blow) return;
		if (fighters.some((f) => f.koed)) {
			this.blow = null;
			return;
		}
		for (const f of fighters) {
			if (OFF_THEIR_FEET.has(f.action.kind)) this.down = f.index;
			if (this.free[f.index] < 0 && this.isFree(f)) this.free[f.index] = tick;
		}
		const [a, b] = this.free;
		if (a >= 0 && b >= 0) {
			this.say(a === b ? null : a < b ? 0 : 1, Math.abs(a - b));
			this.blow = null;
		} else if (!this.told && this.down !== null && (this.down === 0 ? b : a) >= 0) {
			// (Off their feet, it'll be a while: whose turn it is can be said now, and how long they had once it's over.)
			this.told = true;
			this.say(this.down === 0 ? 1 : 0, null);
		}
	}

	private begin(blow: Blow, fighters: readonly Readonly<FighterState>[]): void {
		this.blow = blow;
		this.down = null;
		this.told = false;
		for (const f of fighters) {
			this.doing[f.index] = f.action;
			this.free[f.index] = -1;
		}
	}

	private say(first: 0 | 1 | null, by: number | null): void {
		if (!this.blow) return;
		this.last = { first, by, blow: this.blow, down: this.down };
		this.version++;
	}

	/** Can they do something of their own by now (or have they)? */
	private isFree(f: Readonly<FighterState>): boolean {
		const a = f.action;
		if (f.hitStop > 0 || STUCK.has(a.kind)) return false;
		if (!THROWING.has(a.kind)) return true;
		const was = this.doing[f.index];
		if (was === a) return false;
		if (!was || !goesOn(was, a)) return true;
		this.doing[f.index] = a;
		return false;
	}
}
