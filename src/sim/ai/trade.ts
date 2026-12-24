import { DASH, DUCK } from "../../content/flow";
import { MOVES, type MoveId } from "../../content/moves";
import type { Go } from "../../content/scenes";
import * as maths from "../../maths";
import { PARRY_WINDOW } from "../combat";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import { type Hands, stringNamed } from "./hands";

/** Nearer than this (metres between centres) a string is thrown from where they stand; further, they close in first. */
const CLOSE = 1.75;
/** They close in from both sides, further off than this. */
const BOTH = 2.6;
/** Ticks before a blow lands that it's parried, and ducked (late: so he's still down for the one that follows it). */
const PARRY_AT = 3;
const DUCK_AT = 2;
/** Ticks a go may take to get started before it's passed over. */
const GIVE_UP = 240;

/** What became of one blow of a trade: how it was meant to be met. (For tests and tuning.) */
export interface TradeNote {
	go: number;
	blow: number;
	who: 0 | 1;
	move: MoveId;
	meant: string;
	tick: number;
}

/**
 * Plays a trade (see `Act`): both fighters at it at once. Whoever's go it is
 * throws their string; the other one meets each blow as the script says, by
 * pressing what a person would as it comes: nothing, a guard held, a guard
 * put up just in time for a parry, a duck. The next go begins the tick its fighter can
 * throw it, so one who has parried or ducked is straight back at them.
 */
export class Trade {
	/** The go being played. */
	at = 0;
	/** Ticks since it was come to, and since its string was set going (-1: not yet). */
	private waited = 0;
	private since = -1;
	/** The strike under way, as last seen, and how many there have been this go. */
	private seen: FighterState["action"] | null = null;
	private blow = -1;
	/** How many blows this go's string has. */
	private length = 0;
	/** Ducked already for the strike under way. */
	private answered = false;
	readonly notes: TradeNote[] = [];
	private tick = 0;

	constructor(
		private readonly goes: readonly Go[],
		private readonly hands: readonly [Hands, Hands],
	) {}

	/** The go under way (undefined: it's over). */
	get go(): Go | undefined {
		return this.goes[this.at];
	}

	/** This tick's inputs for both, or null once every go has been played. */
	think(both: readonly [Readonly<FighterState>, Readonly<FighterState>]): [InputFrame, InputFrame] | null {
		this.tick++;
		for (;;) {
			const go = this.go;
			if (!go) return null;
			const self = both[go.who];
			const other = both[1 - go.who] as Readonly<FighterState>;
			if (this.since >= 0 && this.spent(self, go)) {
				this.next();
				continue;
			}
			const out: [InputFrame, InputFrame] = [NEUTRAL, NEUTRAL];
			out[go.who] = this.strike(go, self, other);
			out[1 - go.who] = this.answer(go, other, self);
			return out;
		}
	}

	private next(): void {
		const go = this.go;
		if (go) this.hands[go.who].cancel();
		this.at++;
		this.waited = 0;
		this.since = -1;
		this.seen = null;
		this.blow = -1;
		this.answered = false;
	}

	/** Has the whole string been thrown, and its last blow landed, missed or been stopped? */
	private spent(self: Readonly<FighterState>, go: Go): boolean {
		const hands = this.hands[go.who];
		if (hands.busy) return false;
		const a = self.action;
		if (a.kind === "dodge" || a.kind === "dash") return false;
		if (a.kind !== "attack") return this.blow >= 0 || ++this.since > 20;
		// (The last press made, but what it starts isn't out yet: the blow before it is still under way.)
		if (this.blow < this.length - 1 && ++this.since < 24) return false;
		const move = MOVES[a.move as MoveId];
		if (a.connected && a.hits >= (move.hits ?? 1)) return true;
		return a.frame >= move.startup + move.active;
	}

	/** Whoever's go it is: near enough, and at it. */
	private strike(go: Go, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const hands = this.hands[go.who];
		const a = self.action;
		if (this.since < 0) {
			if (++this.waited > GIVE_UP) {
				this.next();
				return NEUTRAL;
			}
			const up = quick(self, this.tick);
			if (up) return up;
			// (Having just parried, the guard comes down first: the next tick.)
			const able = a.kind === "free" || (a.kind === "duck" && a.frame >= DUCK.strikeFrom - 1);
			if (!able || !self.grounded || !onFeet(other)) return NEUTRAL;
			const path = stringNamed(self.def.moveset, go.inputs);
			if (!path) {
				this.next();
				return NEUTRAL;
			}
			const dx = other.pos.x - self.pos.x;
			const dz = other.pos.z - self.pos.z;
			const d = maths.hypot(dx, dz) || 1;
			const dash = go.dash && d > DASH.from + 0.1;
			const run = go.inputs.startsWith("run");
			if (!dash && !run && d > CLOSE * (go.inputs.startsWith("→") ? 1.35 : 1)) return makeInput(dx / d, dz / d, 0);
			hands.string(path);
			this.length = path.moves.length;
			if (dash) hands.dashIn();
			this.since = 0;
		}
		if (a.kind === "attack" && a !== this.seen) {
			this.seen = a;
			this.blow++;
			this.answered = false;
			this.notes.push({
				go: this.at,
				blow: this.blow,
				who: go.who,
				move: a.move as MoveId,
				meant: this.meant(go),
				tick: this.tick,
			});
		}
		return hands.play(self, other) ?? NEUTRAL;
	}

	/** How this blow is to be met. */
	private meant(go: Go, blow = this.blow): string {
		return go.met[Math.min(Math.max(0, blow), go.met.length - 1)] ?? "t";
	}

	/** The other one, as it comes. */
	private answer(go: Go, self: Readonly<FighterState>, them: Readonly<FighterState>): InputFrame {
		const up = quick(self, this.tick);
		if (up) return up;
		const a = them.action;
		const coming =
			a.kind === "attack" && !a.connected && a.move
				? MOVES[a.move as MoveId].startup - a.frame
				: Number.POSITIVE_INFINITY;
		const striking = a.kind === "attack" && a === this.seen && !a.connected;
		const how = this.meant(go, striking || this.blow < 0 ? this.blow : this.blow + 1);
		const dx = them.pos.x - self.pos.x;
		const dz = them.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		// (A guard put up just as a blow lands is a parry: so it's up well before, and kept up.)
		if (how === "b") {
			const held = self.action.kind === "guard" || self.action.kind === "blockstun";
			if (held || coming > PARRY_WINDOW || !Number.isFinite(coming)) return makeInput(0, 0, Button.Block);
			return NEUTRAL;
		}
		// (Block is held till the blow comes: let go of before it does, a parry is a miss.)
		if (striking && how === "p" && coming <= PARRY_AT && coming > -MOVES[a.move as MoveId].active)
			return makeInput(0, 0, Button.Block);
		if (striking && !this.answered) {
			if (how === "d" && coming <= DUCK_AT && coming > 0) {
				const k = self.action.kind;
				if (k === "free" || k === "guard") {
					this.answered = true;
					return makeInput(0, 0, Button.Dodge);
				}
			}
		}
		// Still some way apart: they come in too.
		if (this.since < 0 && !go.dash && d > BOTH && self.action.kind === "free" && self.grounded)
			return makeInput(dx / d, dz / d, 0);
		return NEUTRAL;
	}
}

/** On their feet, and there to be struck. */
function onFeet(f: Readonly<FighterState>): boolean {
	const k = f.action.kind;
	return f.grounded && k !== "knockdown" && k !== "getup" && k !== "launched" && k !== "roll" && k !== "recover";
}

/** Down, or flying: back on their feet as soon as can be (a press now and then, as someone would). */
function quick(f: Readonly<FighterState>, tick: number): InputFrame | null {
	const k = f.action.kind;
	if (k !== "launched" && k !== "knockdown") return null;
	return tick % 4 === 0 ? makeInput(0, 0, Button.Dodge) : NEUTRAL;
}
