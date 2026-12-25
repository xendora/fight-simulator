import type { ActionState } from "../fighter";
import type { Seen } from "./mind/seeing";

/** What a fighter's habits come to, as numbers (see `Habits`). */
export interface HabitsSnapshot {
	guard: number;
	strike: number;
	grab: number;
	dodge: number;
	jump: number;
	pounce: number;
	heavy: number;
}
export const HABIT_KEYS: readonly (keyof HabitsSnapshot)[] = [
	"guard",
	"strike",
	"grab",
	"dodge",
	"jump",
	"pounce",
	"heavy",
];

/**
 * The opponent's habits, as shares of what they choose to do, learned as
 * the fight goes on.
 */
export class Habits {
	/** Of the things they start: guarding, striking, grabbing, dodging, jumping, pouncing. */
	guard = 0.2;
	strike = 0.5;
	grab = 0.1;
	dodge = 0.1;
	jump = 0.05;
	pounce = 0.05;
	/** Of their strikes, the share they charge up. */
	heavy = 0.1;
	private last: Readonly<ActionState> | null = null;
	private wasGrounded = true;
	private chargeSeen: Readonly<ActionState> | null = null;

	constructor(private readonly rate: number) {}

	observe(s: Seen): void {
		if (s.action !== this.last) {
			// (Out of a broken grab they stand on guard for a moment: that's none of their choosing.)
			const apart = this.last?.apart;
			this.last = s.action;
			const k = s.kind;
			if (k === "guard" && !apart) this.bump("guard");
			else if (k === "attack" && s.grounded) this.bump("strike");
			else if (k === "grab") this.bump("grab");
			else if (k === "dodge" || k === "duck") this.bump("dodge");
			else if (k === "dash") this.bump("strike");
			else if (k === "pounce") this.bump("pounce");
			if (k === "attack" && s.grounded) this.heavy *= 1 - this.rate;
		}
		if (s.charging && this.chargeSeen !== s.action) {
			this.chargeSeen = s.action;
			this.heavy += this.rate * 3 * (1 - this.heavy);
		}
		if (this.wasGrounded && !s.grounded && s.kind === "free") this.bump("jump");
		this.wasGrounded = s.grounded;
	}

	/** What it has learned, to keep (a rival remembers a player from one fight to the next). */
	snapshot(): HabitsSnapshot {
		const { guard, strike, grab, dodge, jump, pounce, heavy } = this;
		return { guard, strike, grab, dodge, jump, pounce, heavy };
	}

	/** Start from what was learned before (anything not a share from 0 to 1 is left as it is). */
	restore(s: Partial<HabitsSnapshot>): void {
		for (const k of HABIT_KEYS) {
			const v = s[k];
			if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1) this[k] = v;
		}
	}

	private bump(which: "guard" | "strike" | "grab" | "dodge" | "jump" | "pounce"): void {
		const r = this.rate;
		this.guard *= 1 - r;
		this.strike *= 1 - r;
		this.grab *= 1 - r;
		this.dodge *= 1 - r;
		this.jump *= 1 - r;
		this.pounce *= 1 - r;
		this[which] += r;
	}
}
