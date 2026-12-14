import { type ComboPath, comboPaths, MOVES, type MoveId } from "../../content/moves";
import { CHARGE, CLAP, POUNCE } from "../../content/power";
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
	/** Attack mode: ticks it could have torn through before it next does, and how many grabs it has gone for. */
	private tearIn = 120;
	/** Attack mode: the same for a thunderclap, and how many it has done (a tap, a half, a full one in turn). */
	private clapIn = 200;
	private claps = 0;
	private grabs = 0;
	/** Attack mode: closing in at a sprint (Dodge was held last tick). */
	private sprinting = false;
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
		const wasSprinting = this.sprinting;
		this.sprinting = false;
		const breakOut = this.hands.escape(self, 0.35);
		if (breakOut) return breakOut;
		const playing = this.hands.play(self, other, props);
		if (playing) return playing;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = Math.hypot(dx, dz) || 1;
		if (this.cooldown > 0) this.cooldown--;
		// The dodge a sprint starts with: Dodge stays held through it, so it comes out of it running.
		if (self.action.kind === "dodge" && wasSprinting) {
			this.sprinting = true;
			return makeInput(dx / dist, dz / dist, Button.Dodge);
		}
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
		if (this.cooldown === 0 && dist > 2.5 && dist < 7 && --this.tearIn <= 0) {
			// Tearing through, straight at them (and through whatever's between): every so often.
			this.tearIn = 260;
			this.cooldown = 70;
			return makeInput(dx / dist, dz / dist, Button.Tear);
		}
		if (this.cooldown === 0 && self.grounded && dist > 2 && dist < 9 && --this.clapIn <= 0) {
			// A thunderclap, every so often: a tap, a half-held one, one held to full power.
			this.clapIn = 420;
			this.cooldown = 80;
			const hold = [0, CLAP.max / 2, CLAP.max + 4][this.claps++ % 3] as number;
			this.hands.chargeUp(Button.Clap, CLAP.startup + hold + 1);
			return this.hands.play(self, other) ?? NEUTRAL;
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
			// (Every finish in turn: a throw, a takedown, the throw let go as a hurl, and the super hurl, when it's to be had.)
			this.hands.grab([Button.Punch, Button.Kick, Button.Grab, Button.Jump][this.grabs++ % 4] as number);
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
		// From a long way off it sprints in, so what it does when it gets there comes off a run. (Dodge
		// is only ever pressed from far off, and held from then on: pressed up close it would be a dodge.)
		// (And only with its feet on the ground: in the air, Dodge is a stomp.)
		this.sprinting = self.grounded && (dist > 5 || (wasSprinting && dist > 1.4));
		if (dist > 1.4) return makeInput(dx / dist, dz / dist, this.sprinting ? Button.Dodge : 0);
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
