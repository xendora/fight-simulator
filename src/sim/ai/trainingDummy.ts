import { type ComboPath, comboPaths, MOVES, type MoveId } from "../../content/moves";
import { CHARGE, POUNCE } from "../../content/power";
import { THROW } from "../../content/props";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Props } from "../props";
import { Rng } from "../rng";
import { Hands } from "./hands";
import { PlaceholderBot } from "./placeholderBot";

export type DummyMode = "stand" | "block" | "parry" | "attack" | "wander";
export const DUMMY_MODES: readonly DummyMode[] = ["stand", "block", "parry", "attack", "wander"];

/** Ground strings the dummy can throw, from the move data. */
export const GROUND_STRINGS: readonly ComboPath[] = comboPaths().filter((p) => !p.inputs.startsWith("air"));

/** Close enough to try a grab (the grab steps in a little). */
export const GRAB_RANGE = 1.5;

/**
 * Practice partner. Every mode works through the same input frames a player
 * produces:
 * - stand: does nothing
 * - block: holds block
 * - parry: parries your strikes, then punishes the stun with a combo; breaks most grabs
 * - attack: walks up and throws strings from the whole move list at you,
 *   grabs now and then and charges up strikes (both more often when you
 *   block), jumps in to stomp or pounces from further out, picks up crates,
 *   barriers (and cars, if strong enough) to throw at you, and if you're
 *   down, takes you by the leg
 * - wander: the old placeholder bot
 *
 * Unlike the AI opponent it sees everything at once and follows simple
 * routines: it's for practising against, not for a fight.
 */
export class TrainingDummy {
	mode: DummyMode = "stand";
	private readonly rng: Rng;
	private readonly hands: Hands;
	private readonly wanderer: PlaceholderBot;
	private blockTicks = 0;
	private cooldown = 60;
	/** The player's knockdown last decided on, and whether to go for the leg this time. */
	private downSeen: FighterState["action"] | null = null;
	private legChoice = false;

	constructor(seed: number) {
		this.rng = new Rng(seed ^ 0x9e3779b9);
		this.hands = new Hands(this.rng);
		this.wanderer = new PlaceholderBot(seed);
	}

	think(self: Readonly<FighterState>, other: Readonly<FighterState>, props?: Readonly<Props>): InputFrame {
		switch (this.mode) {
			case "stand":
				return NEUTRAL;
			case "block":
				return makeInput(0, 0, Button.Block);
			case "parry":
				return this.parry(self, other);
			case "attack":
				return this.attack(self, other, props);
			case "wander":
				return this.wanderer.think(self, other);
		}
	}

	private parry(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const breakOut = this.hands.escape(self, 0.8);
		if (breakOut) return breakOut;
		const playing = this.hands.play(self, other);
		if (playing) return playing;
		if (self.action.kind === "guard" && self.action.connected) {
			// Parried: the attacker is stunned, so punish with a full string.
			this.blockTicks = 0;
			this.hands.string(this.rng.pick(GROUND_STRINGS.filter((p) => p.moves.length >= 3)));
			return NEUTRAL;
		}
		if (this.blockTicks > 0) {
			this.blockTicks--;
			return makeInput(0, 0, Button.Block);
		}
		const a = other.action;
		// A charging strike is parried as it's let go, not while it's held.
		if (a.kind === "attack" && !a.connected && !a.charging) {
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

	private attack(self: Readonly<FighterState>, other: Readonly<FighterState>, props?: Readonly<Props>): InputFrame {
		const breakOut = this.hands.escape(self, 0.35);
		if (breakOut) return breakOut;
		const playing = this.hands.play(self, other, props);
		if (playing) return playing;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = Math.hypot(dx, dz) || 1;
		if (this.cooldown > 0) this.cooldown--;
		if (self.action.kind !== "free") return NEUTRAL;
		if (props && this.cooldown === 0 && dist > THROW.clearOf + 2 && this.rng.chance(0.012)) {
			const prop = this.hands.nearestLiftable(self, props, 7);
			if (prop >= 0) {
				this.hands.fetching = prop;
				this.cooldown = this.rng.int(80, 160);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
		}
		const guarding = other.action.kind === "guard" || other.action.kind === "blockstun";
		if (other.action.kind === "knockdown" && !other.action.floorPunished && this.goForLeg(other)) {
			return this.hands.legSmash(self, other);
		}
		if (this.cooldown === 0 && dist > POUNCE.minRange + 0.6 && dist < POUNCE.maxRange && this.rng.chance(0.015)) {
			this.cooldown = this.rng.int(60, 120);
			return makeInput(dx / dist, dz / dist, Button.Grab);
		}
		if (this.cooldown === 0 && dist < 1.5 && this.rng.chance(guarding ? 0.35 : 0.06)) {
			// Wind up a big one: long enough to break a guard most of the time.
			const button = this.rng.chance(0.5) ? Button.Punch : Button.Kick;
			const startup = MOVES[button === Button.Punch ? "jab" : "frontKick"].startup;
			this.hands.chargeUp(button, startup + this.rng.int(CHARGE.max - 12, CHARGE.max + 4));
			this.cooldown = this.rng.int(60, 120);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		if (this.cooldown === 0 && dist > 2.2 && dist < 4.5 && this.rng.chance(0.1)) {
			this.hands.stomp(this.rng.int(40, 120), this.rng.int(0, 60));
			this.cooldown = this.rng.int(70, 130);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		if (this.cooldown === 0 && dist < GRAB_RANGE && this.rng.chance(guarding ? 0.7 : 0.2)) {
			// Grab, then throw or slam.
			this.cooldown = this.rng.int(50, 110);
			// (Every finish: a throw, a takedown, the throw let go as a hurl, or the super hurl, when it's to be had.)
			const finish = this.rng.next();
			this.hands.grab(
				finish < 0.3 ? Button.Punch : finish < 0.55 ? Button.Kick : finish < 0.8 ? Button.Grab : Button.Jump,
			);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		if (this.cooldown === 0 && dist < 3.2) {
			// Rushing starters (→P, →K) work from further out than the rest.
			const pool = GROUND_STRINGS.filter((p) => (dist < 1.5 ? true : p.inputs.startsWith("→")));
			if (pool.length > 0) {
				this.cooldown = this.rng.int(40, 100);
				this.hands.string(this.rng.pick(pool));
				return this.hands.play(self, other) ?? NEUTRAL;
			}
		}
		if (dist > 1.4) return makeInput(dx / dist, dz / dist, 0);
		return NEUTRAL;
	}

	/** Each time the player goes down, decide once whether to go for their leg. */
	private goForLeg(other: Readonly<FighterState>): boolean {
		if (this.downSeen !== other.action) {
			this.downSeen = other.action;
			this.legChoice = this.rng.chance(0.5);
		}
		return this.legChoice;
	}
}
