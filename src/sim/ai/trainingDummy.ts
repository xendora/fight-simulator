import { GRAB } from "../../content/grabs";
import { type ComboPath, comboPaths, MOVES, type MoveId } from "../../content/moves";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import { Rng } from "../rng";
import { PlaceholderBot } from "./placeholderBot";

export type DummyMode = "stand" | "block" | "parry" | "attack" | "wander";
export const DUMMY_MODES: readonly DummyMode[] = ["stand", "block", "parry", "attack", "wander"];

/** Ground strings the dummy can throw, from the move data. */
const GROUND_STRINGS: readonly ComboPath[] = comboPaths().filter((p) => !p.inputs.startsWith("air"));

interface Press {
	button: number;
	stick: "neutral" | "toward" | "back";
	/** A grab finish: only press it once holding someone. */
	finish?: boolean;
}

/** Close enough to try a grab (the grab steps in a little). */
const GRAB_RANGE = 1.5;

/**
 * Practice partner. Every mode works through the same input frames a player
 * produces:
 * - stand: does nothing
 * - block: holds block
 * - parry: parries your strikes, then punishes the stun with a combo; breaks most grabs
 * - attack: walks up and throws strings from the whole move list at you, and
 *   grabs now and then (more often when you block)
 * - wander: the old placeholder bot
 */
export class TrainingDummy {
	mode: DummyMode = "stand";
	private readonly rng: Rng;
	private readonly wanderer: PlaceholderBot;
	private blockTicks = 0;
	private cooldown = 60;
	/** Buttons still to press for the current string. */
	private queue: Press[] = [];
	/** Ticks to hold nothing after a press, so the next press registers as new. */
	private rest = 0;
	/** The action that was running when we last pressed; wait for it to change before pressing again. */
	private pressedDuring: FighterState["action"] | null = null;
	private waited = 0;
	/** Held only: the frame of being held on which to press grab and break free (-1: not decided). */
	private breakAt = -1;

	constructor(seed: number) {
		this.rng = new Rng(seed ^ 0x9e3779b9);
		this.wanderer = new PlaceholderBot(seed);
	}

	think(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		switch (this.mode) {
			case "stand":
				return NEUTRAL;
			case "block":
				return makeInput(0, 0, Button.Block);
			case "parry":
				return this.parry(self, other);
			case "attack":
				return this.attack(self, other);
			case "wander":
				return this.wanderer.think(self, other);
		}
	}

	/**
	 * When grabbed, press grab once a few frames in, like a player reacting.
	 * Most of the time that's in time to break free.
	 */
	private escape(self: Readonly<FighterState>, success: number): InputFrame | null {
		const a = self.action;
		if (a.kind !== "held") {
			this.breakAt = -1;
			return null;
		}
		if (this.breakAt < 0) {
			this.breakAt = this.rng.chance(success)
				? this.rng.int(2, GRAB.breakWindow - 2)
				: GRAB.breakWindow + this.rng.int(1, 6);
			this.queue = [];
			this.rest = 0;
		}
		return a.frame === this.breakAt ? makeInput(0, 0, Button.Grab) : NEUTRAL;
	}

	private parry(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const breakOut = this.escape(self, 0.8);
		if (breakOut) return breakOut;
		if (this.queue.length > 0 || this.rest > 0) return this.playString(self, other);
		if (self.action.kind === "guard" && self.action.connected) {
			// Parried: the attacker is stunned, so punish with a full string.
			this.blockTicks = 0;
			this.startString(this.rng.pick(GROUND_STRINGS.filter((p) => p.moves.length >= 3)));
			return NEUTRAL;
		}
		if (this.blockTicks > 0) {
			this.blockTicks--;
			return makeInput(0, 0, Button.Block);
		}
		const a = other.action;
		if (a.kind === "attack" && !a.connected) {
			const move = MOVES[a.move as MoveId];
			const untilActive = move.startup - a.frame;
			const near = Math.hypot(other.pos.x - self.pos.x, other.pos.z - self.pos.z) < 2.6;
			if (near && untilActive >= 1 && untilActive <= 4) {
				this.blockTicks = 20;
				return makeInput(0, 0, Button.Block);
			}
		}
		return NEUTRAL;
	}

	private attack(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const breakOut = this.escape(self, 0.35);
		if (breakOut) return breakOut;
		if (this.queue.length > 0 || this.rest > 0) return this.playString(self, other);
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = Math.hypot(dx, dz) || 1;
		if (this.cooldown > 0) this.cooldown--;
		if (self.action.kind !== "free") return NEUTRAL;
		const guarding = other.action.kind === "guard" || other.action.kind === "blockstun";
		if (this.cooldown === 0 && dist < GRAB_RANGE && this.rng.chance(guarding ? 0.7 : 0.2)) {
			// Grab, then throw or slam.
			this.cooldown = this.rng.int(50, 110);
			this.queue = [
				{ button: Button.Grab, stick: "neutral" },
				{ button: this.rng.chance(0.5) ? Button.Punch : Button.Kick, stick: "neutral", finish: true },
			];
			return this.playString(self, other);
		}
		if (this.cooldown === 0 && dist < 3.2) {
			// Rushing starters (→P, →K) work from further out than the rest.
			const pool = GROUND_STRINGS.filter((p) => (dist < 1.5 ? true : p.inputs.startsWith("→")));
			if (pool.length > 0) {
				this.cooldown = this.rng.int(40, 100);
				this.startString(this.rng.pick(pool));
				return this.playString(self, other);
			}
		}
		if (dist > 1.4) return makeInput(dx / dist, dz / dist, 0);
		return NEUTRAL;
	}

	private startString(path: ComboPath): void {
		this.queue = path.inputs.split(" ").map((token) => ({
			button: token.endsWith("P") ? Button.Punch : Button.Kick,
			stick: token.startsWith("→") ? "toward" : token.startsWith("←") ? "back" : "neutral",
		}));
	}

	/**
	 * Press the next button of the string as soon as the current move can
	 * be followed up, the way a practised player would.
	 */
	private playString(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		if (this.rest > 0) {
			this.rest--;
			return NEUTRAL;
		}
		const next = this.queue[0];
		if (!next) return NEUTRAL;
		const a = self.action;
		// One buffered press at a time: a second press would overwrite the first.
		if (this.pressedDuring) {
			if (a === this.pressedDuring && ++this.waited < 30) return NEUTRAL;
			this.pressedDuring = null;
		}
		let ready = a.kind === "free";
		if (a.kind === "attack") {
			const move = MOVES[a.move as MoveId];
			const allHit = a.connected && a.hits >= (move.hits ?? 1);
			ready = allHit || a.frame >= move.startup + move.active;
		}
		// A finish waits for the grab to catch; a strike can't follow a grab.
		if (next.finish) ready = a.kind === "hold" && a.frame >= this.rng.int(0, 8);
		if (!ready) {
			// The string was broken (parried, knocked down, grab missed…): give up on it.
			if (a.kind !== "attack" && a.kind !== "grab" && a.kind !== "hold") this.queue = [];
			if (next.finish && a.kind === "free") this.queue = [];
			return NEUTRAL;
		}
		this.queue.shift();
		this.rest = 1;
		this.pressedDuring = a;
		this.waited = 0;
		return this.frameFor(next, self, other);
	}

	private frameFor(p: Press, self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = Math.hypot(dx, dz) || 1;
		const sign = p.stick === "toward" ? 1 : p.stick === "back" ? -1 : 0;
		return makeInput((sign * dx) / d, (sign * dz) / d, p.button);
	}
}
