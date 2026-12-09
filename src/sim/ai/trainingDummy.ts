import { GRAB, LEG_SMASH } from "../../content/grabs";
import { type ComboPath, comboPaths, MOVES, type MoveId } from "../../content/moves";
import { CHARGE, POUNCE } from "../../content/power";
import { canLift, THROW } from "../../content/props";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Props } from "../props";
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
 * - attack: walks up and throws strings from the whole move list at you,
 *   grabs now and then and charges up strikes (both more often when you
 *   block), jumps in to stomp or pounces from further out, picks up crates,
 *   barriers (and cars, if strong enough) to throw at you, and if you're
 *   down, takes you by the leg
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
	/** Ticks spent pressing grab at a fallen player's feet (alternate press and release). */
	private tap = 0;
	/** The prop being fetched to throw (-1: none). */
	private fetch = -1;
	/** The player's knockdown last decided on, and whether to go for the leg this time. */
	private downSeen: FighterState["action"] | null = null;
	private legChoice = false;
	/** Charging: the button being held and for how many more ticks. */
	private charge: { button: number; ticks: number } | null = null;
	/**
	 * Stomping: ticks into the plan, how long to crouch charging the jump,
	 * how long to hold the stomp, and ticks it has been held so far (-1: not yet).
	 */
	private stompPlan: { t: number; crouch: number; hold: number; held: number } | null = null;

	constructor(seed: number) {
		this.rng = new Rng(seed ^ 0x9e3779b9);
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
		const breakOut = this.escape(self, 0.35);
		if (breakOut) return breakOut;
		const thrown = this.throwing(self, other, props);
		if (thrown) return thrown;
		if (this.charge) return this.charging(self);
		if (this.stompPlan) return this.stomp(self, other);
		if (this.queue.length > 0 || this.rest > 0) return this.playString(self, other);
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = Math.hypot(dx, dz) || 1;
		if (this.cooldown > 0) this.cooldown--;
		if (self.action.kind !== "free") return NEUTRAL;
		const guarding = other.action.kind === "guard" || other.action.kind === "blockstun";
		if (other.action.kind === "knockdown" && !other.action.floorPunished && this.goForLeg(other)) {
			return this.legSmash(self, other);
		}
		if (this.cooldown === 0 && dist > POUNCE.minRange + 0.6 && dist < POUNCE.maxRange && this.rng.chance(0.015)) {
			this.cooldown = this.rng.int(60, 120);
			return makeInput(dx / dist, dz / dist, Button.Grab);
		}
		if (this.cooldown === 0 && dist < 1.5 && this.rng.chance(guarding ? 0.35 : 0.06)) {
			// Wind up a big one: long enough to break a guard most of the time.
			const button = this.rng.chance(0.5) ? Button.Punch : Button.Kick;
			const startup = MOVES[button === Button.Punch ? "jab" : "frontKick"].startup;
			this.charge = { button, ticks: startup + this.rng.int(CHARGE.max - 12, CHARGE.max + 4) };
			this.cooldown = this.rng.int(60, 120);
			return this.charging(self);
		}
		if (this.cooldown === 0 && dist > 2.2 && dist < 4.5 && this.rng.chance(0.1)) {
			this.stompPlan = { t: 0, crouch: this.rng.int(40, 120), hold: this.rng.int(0, 60), held: -1 };
			this.cooldown = this.rng.int(70, 130);
			return this.stomp(self, other);
		}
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

	/** Each time the player goes down, decide once whether to go for their leg. */
	private goForLeg(other: Readonly<FighterState>): boolean {
		if (this.downSeen !== other.action) {
			this.downSeen = other.action;
			this.legChoice = this.rng.chance(0.5);
		}
		return this.legChoice;
	}

	/**
	 * Throwing things: now and then, with the player out of reach, fetch a
	 * prop nearby and lift it; with one overhead, close to a good range and
	 * throw it. Returns null when not busy with that.
	 */
	private throwing(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		props?: Readonly<Props>,
	): InputFrame | null {
		if (!props) return null;
		const k = self.action.kind;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = Math.hypot(dx, dz) || 1;
		if (k === "lift" || k === "throwProp") return NEUTRAL;
		if (k === "carry") {
			this.fetch = -1;
			// Get into range, then let fly.
			if (dist < 3) return makeInput(-dx / dist, -dz / dist, 0);
			if (dist > 15) return makeInput(dx / dist, dz / dist, 0);
			return this.rng.chance(0.06) ? makeInput(0, 0, Button.Punch) : NEUTRAL;
		}
		if (k !== "free") {
			this.fetch = -1;
			return null;
		}
		if (this.fetch < 0 && this.cooldown === 0 && dist > THROW.clearOf + 2 && this.rng.chance(0.012)) {
			let best = -1;
			let bestD = 7;
			for (let i = 0; i < props.count; i++) {
				if (!props.loose(i) || !canLift(props.kind(i), self.def.power)) continue;
				const d = props.distanceTo(i, self.pos);
				if (d < bestD) {
					best = i;
					bestD = d;
				}
			}
			this.fetch = best;
		}
		const i = this.fetch;
		if (i < 0) return null;
		if (!props.loose(i) || dist < THROW.clearOf) {
			this.fetch = -1;
			return null;
		}
		// Walk up to it, then pick it up (pressing grab on alternate ticks).
		const p = props.position(i);
		const px = p.x - self.pos.x;
		const pz = p.z - self.pos.z;
		const pd = Math.hypot(px, pz) || 1;
		if (
			props.distanceTo(i, { x: self.pos.x, y: self.pos.y + 0.4, z: self.pos.z }) >
			self.def.radius + THROW.reach * 0.6
		) {
			return makeInput(px / pd, pz / pd, 0);
		}
		this.cooldown = this.rng.int(80, 160);
		return makeInput(0, 0, this.tap++ % 2 === 0 ? Button.Grab : 0);
	}

	/** Walk to the fallen player's feet and take them by the ankle. */
	private legSmash(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		// Lying on their back, their feet point the way they face.
		const fx = other.pos.x + Math.sin(other.facing) * (LEG_SMASH.leg + 0.4);
		const fz = other.pos.z + Math.cos(other.facing) * (LEG_SMASH.leg + 0.4);
		const dx = fx - self.pos.x;
		const dz = fz - self.pos.z;
		const d = Math.hypot(dx, dz) || 1;
		if (d > 0.35) return makeInput(dx / d, dz / d, 0);
		// There: grab (every other tick, so each is a fresh press).
		return makeInput(0, 0, this.tap++ % 2 === 0 ? Button.Grab : 0);
	}

	/** Hold the button until the charge is done (or something knocks it out of us). */
	private charging(self: Readonly<FighterState>): InputFrame {
		const c = this.charge;
		const k = self.action.kind;
		if (!c || c.ticks-- <= 0 || (k !== "attack" && k !== "free")) {
			this.charge = null;
			return NEUTRAL;
		}
		return makeInput(0, 0, c.button);
	}

	/**
	 * Crouch and charge a jump (creeping toward them), leap, then near the
	 * top (or once over them) hold dodge a while to power the stomp, and let go.
	 */
	private stomp(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const plan = this.stompPlan;
		if (!plan) return NEUTRAL;
		plan.t++;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = Math.hypot(dx, dz) || 1;
		const k = self.action.kind;
		const done = k === "stompLand" || k === "launched" || k === "hitstun" || k === "knockdown";
		const landedWithout = plan.t > plan.crouch + 6 && self.grounded && k !== "stomp";
		if (done || landedWithout || plan.t > plan.crouch + 260) {
			this.stompPlan = null;
			return NEUTRAL;
		}
		if (plan.t <= plan.crouch) return makeInput(dx / d, dz / d, Button.Jump);
		if (plan.held < 0) {
			// In the air: start the stomp near the top of the jump, or once over them.
			if (!self.grounded && (self.vel.y < 1.5 || d < 1.1)) plan.held = 0;
			else return makeInput(dx / d, dz / d, 0);
		}
		if (plan.held++ <= plan.hold) return makeInput(dx / d, dz / d, Button.Dodge);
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
