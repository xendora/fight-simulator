import { type ComboPath, MOVES, type MoveId } from "../../content/moves";
import { CHARGE, CLAP, POUNCE } from "../../content/power";
import { THROW } from "../../content/props";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Props } from "../props";
import { Rng } from "../rng";
import { Hands, stringsFor } from "./hands";
import { PlaceholderBot } from "./placeholderBot";

export type DummyMode = "stand" | "block" | "parry" | "attack" | "wander";
export const DUMMY_MODES: readonly DummyMode[] = ["stand", "block", "parry", "attack", "wander"];

/** A running strike is started from further off than this (just outside any string's reach): see `Hands.runNear`. */
const RUN_NEAR = 3.4;

/** Close enough to try a grab (the grab steps in a little). */
export const GRAB_RANGE = 1.5;

/**
 * Practice partner. Every mode works through the same input frames a player
 * produces:
 * - stand: does nothing
 * - block: holds block
 * - parry: parries your strikes, then punishes the stun with a combo; breaks most grabs
 * - attack: walks up and throws strings from the whole of its hero's move
 *   list at you (from a long way off, sprinting in with a running strike),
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
	/** Attack mode: ticks before it next sprints in with a running strike. */
	private runIn = 60;
	/** How many times it has started each move, and the strike it last counted. */
	private readonly used = new Map<MoveId, number>();
	private counted: FighterState["action"] | null = null;
	/** Attack mode: a string it means to throw once it has stepped in close enough, and ticks spent stepping in. */
	private next: ComboPath | null = null;
	private steppingIn = 0;
	/** The player's knockdown last decided on, and whether to go for the leg this time. */
	private downSeen: FighterState["action"] | null = null;
	private legChoice = false;

	constructor(seed: number) {
		this.rng = new Rng(seed ^ 0x9e3779b9);
		this.hands = new Hands(this.rng);
		this.hands.runNear = RUN_NEAR;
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
			this.hands.string(this.rng.pick(stringsFor(self.def.moveset).ground.filter((p) => p.moves.length >= 3)));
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
		if (self.action.kind === "attack" && self.action !== this.counted) {
			this.counted = self.action;
			const id = self.action.move as MoveId;
			this.used.set(id, (this.used.get(id) ?? 0) + 1);
		}
		const breakOut = this.hands.escape(self, 0.35);
		if (breakOut) return breakOut;
		const playing = this.hands.play(self, other, props);
		if (playing) return playing;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = Math.hypot(dx, dz) || 1;
		if (this.cooldown > 0) this.cooldown--;
		if (this.runIn > 0) this.runIn--;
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
			// (Every finish in turn: the super hurl, when it's to be had (otherwise the hold runs out and it's a
			// throw), a throw, a takedown, and the throw let go as a hurl.)
			this.hands.grab([Button.Jump, Button.Punch, Button.Kick, Button.Grab][this.grabs++ % 4] as number);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		const strings = stringsFor(self.def.moveset);
		if (this.cooldown === 0 && dist < 3.2) {
			// Rushing starters (→P, →K) work from further out than the rest: any other string it has a mind
			// to throw, it steps in for first (for a while).
			const next = this.next ?? this.leastUsed(strings.ground);
			this.next = null;
			if (dist < 1.5 || next.inputs.startsWith("→")) {
				this.cooldown = this.rng.int(40, 100);
				this.steppingIn = 0;
				this.hands.string(next);
				return this.hands.play(self, other) ?? NEUTRAL;
			}
			if (++this.steppingIn < 40) this.next = next;
			else this.steppingIn = 0;
		} else this.steppingIn = 0;
		if (
			this.cooldown === 0 &&
			self.grounded &&
			dist > RUN_NEAR &&
			this.runIn <= 0 &&
			strings.run.length > 0 &&
			this.rng.chance(0.05)
		) {
			// Every so often, from further off, it sprints in and strikes off the run: out round them and in, if
			// it has to (the hands see to the sprint).
			// (Its own clock is all the rest it takes after one: it gets there ready to go on.)
			this.runIn = this.rng.int(90, 200);
			this.hands.string(this.leastUsed(strings.run));
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		if (dist > 1.4) return makeInput(dx / dist, dz / dist, 0);
		return NEUTRAL;
	}

	/**
	 * A string from the pool, any of them, but the likelier the less it has
	 * used the least used move in it: so before long it has thrown everything
	 * on its move list, and goes on throwing all of it.
	 */
	private leastUsed(pool: readonly ComboPath[]): ComboPath {
		const weights = pool.map((p) => 1 / (1 + Math.min(...p.moves.map((m) => this.used.get(m) ?? 0))) ** 2);
		let r = this.rng.next() * weights.reduce((a, b) => a + b, 0);
		for (const [i, p] of pool.entries()) {
			r -= weights[i] as number;
			if (r <= 0) return p;
		}
		return pool[pool.length - 1] as ComboPath;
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
