import { GRAB, LEG_SMASH } from "../../content/grabs";
import { type ComboPath, MOVES, type MoveId } from "../../content/moves";
import { canLift, PROP_SPECS, THROW } from "../../content/props";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Props } from "../props";
import type { Rng } from "../rng";

interface Press {
	button: number;
	stick: "neutral" | "toward" | "back";
	/** A grab finish: only press it once holding someone. */
	finish?: boolean;
	/** Only press it if the press before it hit (not blocked or missed). */
	confirm?: boolean;
}

/**
 * The button work shared by the training dummy and the AI: once either has
 * decided on something (a string, a grab, a charged strike, a stomp,
 * fetching something to throw), this presses the buttons for it tick by
 * tick, the way a practised player would. Deciding what to do is up to them.
 */
export class Hands {
	/** Buttons still to press for the current string. */
	private queue: Press[] = [];
	/** Ticks to hold nothing after a press, so the next press registers as new. */
	private rest = 0;
	/** The action that was running when we last pressed; wait for it to change before pressing again. */
	private pressedDuring: FighterState["action"] | null = null;
	private waited = 0;
	/** Held only: the frame of being held on which to press grab and break free (-1: not decided). */
	private breakAt = -1;
	/** Ticks spent pressing grab at a fallen opponent's feet, or a prop (alternate press and release). */
	private tap = 0;
	/** The prop being fetched to throw (-1: none). */
	fetching = -1;
	/** A prop it set out for and couldn't get to (-1: none): not worth setting out for again. */
	private outOfReach = -1;
	/** Walking to a prop, or toward them with one overhead: where it was when it last looked, and ticks since. */
	private readonly walkedFrom = { x: 0, z: 0, ticks: 0 };
	/** Ticks left going round whatever is in the way, and which way round. */
	private detour = 0;
	private detourSide = 1;
	/** Charging: the button being held, for how many more ticks, and the stick (toward them, or still). */
	private charge: { button: number; ticks: number; walk: boolean } | null = null;
	/**
	 * Stomping: ticks into the plan, how long to crouch charging the jump,
	 * how long to hold the stomp, and ticks it has been held so far (-1: not yet).
	 */
	private stompPlan: { t: number; crouch: number; hold: number; held: number; short: number } | null = null;
	/** Throwing what's held: chance per tick of letting fly once in range. */
	throwChance = 0.06;

	constructor(private readonly rng: Rng) {}

	/** Busy with a plan (a string, a charge, a stomp or fetching something). */
	get busy(): boolean {
		return this.queue.length > 0 || this.rest > 0 || this.charge !== null || this.stompPlan !== null;
	}

	get stomping(): boolean {
		return this.stompPlan !== null;
	}

	/** Drop whatever plan is under way. */
	cancel(): void {
		this.queue = [];
		this.rest = 0;
		this.charge = null;
		this.stompPlan = null;
		this.fetching = -1;
		this.pressedDuring = null;
		this.walkedFrom.ticks = 0;
		this.detour = 0;
	}

	/** Walking somewhere (call each tick of it): has it got nowhere for a while? Something is in the way. */
	private gotNowhere(self: Readonly<FighterState>): boolean {
		const w = this.walkedFrom;
		if (w.ticks === 0) {
			w.x = self.pos.x;
			w.z = self.pos.z;
		}
		if (++w.ticks < 45) return false;
		w.ticks = 0;
		return Math.hypot(self.pos.x - w.x, self.pos.z - w.z) < 0.25;
	}

	/**
	 * Play a string. `keep` presses of it are made (the rest are dropped, as a
	 * less practised player would); with `confirm`, each press after the
	 * first is only made if the one before it hit.
	 */
	string(path: ComboPath, keep = Number.POSITIVE_INFINITY, confirm = false): void {
		// (An air string's name starts "air": that's where it's done, not a button.)
		this.queue = path.inputs
			.replace(/^air /, "")
			.split(" ")
			.slice(0, Math.max(1, keep))
			.map((token, i) => ({
				button: token.endsWith("P") ? Button.Punch : Button.Kick,
				stick: token.startsWith("→") ? "toward" : token.startsWith("←") ? "back" : "neutral",
				confirm: confirm && i > 0,
			}));
	}

	/** Grab, then finish with a throw (Punch) or a takedown (Kick). */
	grab(finish: number): void {
		this.queue = [
			{ button: Button.Grab, stick: "neutral" },
			{ button: finish, stick: "neutral", finish: true },
		];
	}

	/** Hold an attack button this many ticks to charge it (or Clap, for a thunderclap); with `walk`, creep toward them meanwhile. */
	chargeUp(button: number, ticks: number, walk = false): void {
		this.charge = { button, ticks, walk };
	}

	/**
	 * Crouch-charge a jump for `crouch` ticks, leap at them, and hold the stomp
	 * `hold` ticks. With `short`, come down that far short of them (someone lying
	 * down is caught by the shockwave without being stood on).
	 */
	stomp(crouch: number, hold: number, short = 0): void {
		this.stompPlan = { t: 0, crouch, hold, held: -1, short };
	}

	/**
	 * Carry on with the plan under way. Returns null when there is none (or
	 * it just ended) and the caller should decide what to do.
	 */
	play(self: Readonly<FighterState>, other: Readonly<FighterState>, props?: Readonly<Props>): InputFrame | null {
		const carried = this.carrying(self, other, props);
		if (carried) return carried;
		if (this.charge) return this.charging(self, other);
		if (this.stompPlan) return this.stompStep(self, other);
		if (this.queue.length > 0 || this.rest > 0) return this.playString(self, other);
		return null;
	}

	/**
	 * When grabbed, press grab once a few frames in, like a player reacting.
	 * With chance `success` that's in time to break free. Returns null when not held.
	 */
	escape(self: Readonly<FighterState>, success: number): InputFrame | null {
		const a = self.action;
		// (A leg smash can't be broken out of: there's no point trying.)
		if (a.kind !== "held" || a.finish === "legSmash") {
			this.breakAt = -1;
			return null;
		}
		if (this.breakAt < 0) {
			this.breakAt = this.rng.chance(success)
				? this.rng.int(2, GRAB.breakWindow - 2)
				: GRAB.breakWindow + this.rng.int(1, 6);
			this.cancel();
		}
		return a.frame === this.breakAt ? makeInput(0, 0, Button.Grab) : NEUTRAL;
	}

	/** The nearest prop it could lift within `within` metres (-1: none). */
	nearestLiftable(self: Readonly<FighterState>, props: Readonly<Props>, within: number): number {
		let best = -1;
		let bestD = within;
		for (let i = 0; i < props.count; i++) {
			if (i === this.outOfReach || !props.loose(i) || !canLift(props.kind(i), self.def.power)) continue;
			// Something that blows up is worth going further for.
			// (And a bystander, who'll run, less far.)
			const kind = props.kind(i);
			const d = props.distanceTo(i, self.pos) * (PROP_SPECS[kind].explodes ? 0.6 : kind === "person" ? 1.5 : 1);
			if (d < bestD) {
				best = i;
				bestD = d;
			}
		}
		return best;
	}

	/**
	 * Throwing things: walk to the prop being fetched and lift it; with one
	 * overhead, get to a good range and let fly. Null when not busy with that.
	 */
	private carrying(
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
			this.fetching = -1;
			this.outOfReach = -1;
			// Get into range, then let fly (from outside the blast, if it's going to blow up).
			const blast = self.holding >= 0 ? PROP_SPECS[props.kind(self.holding)].explodes?.radius : undefined;
			if (dist < (blast === undefined ? 3 : blast + 1.5)) return makeInput(-dx / dist, -dz / dist, 0);
			if (dist > 15) {
				// Something in the way: sidestep round it a while, then make for them again.
				if (this.detour > 0) {
					this.detour--;
					return makeInput((-dz / dist) * this.detourSide, (dx / dist) * this.detourSide, 0);
				}
				if (this.gotNowhere(self)) {
					this.detour = 50;
					this.detourSide = -this.detourSide;
				}
				return makeInput(dx / dist, dz / dist, 0);
			}
			return this.rng.chance(this.throwChance) ? makeInput(0, 0, Button.Punch) : NEUTRAL;
		}
		const i = this.fetching;
		if (i < 0) return null;
		if (k !== "free" || !props.loose(i) || dist < THROW.clearOf) {
			this.fetching = -1;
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
			// A wall between here and it: leave it, and find something else to do.
			if (this.gotNowhere(self)) {
				this.outOfReach = i;
				this.fetching = -1;
				return null;
			}
			return makeInput(px / pd, pz / pd, 0);
		}
		return makeInput(0, 0, this.tap++ % 2 === 0 ? Button.Grab : 0);
	}

	/** Walk to the fallen opponent's feet and take them by the ankle. */
	legSmash(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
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
	private charging(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const c = this.charge;
		const k = self.action.kind;
		if (!c || c.ticks-- <= 0 || (k !== "attack" && k !== "free" && k !== "clap")) {
			this.charge = null;
			return NEUTRAL;
		}
		if (!c.walk) return makeInput(0, 0, c.button);
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = Math.hypot(dx, dz) || 1;
		// Creep in to striking range, no closer.
		return d > 1.1 ? makeInput(dx / d, dz / d, c.button) : makeInput(0, 0, c.button);
	}

	/**
	 * Crouch and charge a jump (creeping toward them), leap, then near the
	 * top (or once over them) hold dodge a while to power the stomp, and let go.
	 */
	private stompStep(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const plan = this.stompPlan;
		if (!plan) return NEUTRAL;
		plan.t++;
		const ox = other.pos.x - self.pos.x;
		const oz = other.pos.z - self.pos.z;
		const od = Math.hypot(ox, oz) || 1;
		// Aim at them, or at a spot just short of them.
		const dx = ox - (ox / od) * Math.min(plan.short, od);
		const dz = oz - (oz / od) * Math.min(plan.short, od);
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
			if (!self.grounded && (self.vel.y < 1.5 || d < 1.1 - Math.min(1, plan.short))) plan.held = 0;
			else return makeInput(dx / d, dz / d, 0);
		}
		if (plan.held++ <= plan.hold) return makeInput(dx / d, dz / d, Button.Dodge);
		return NEUTRAL;
	}

	/**
	 * Press the next button of the string as soon as the current move can
	 * be followed up.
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
			// Hit-confirm: carry on only if that hit landed (they're reeling, not guarding).
			if (ready && next.confirm) {
				const reeling = other.action.kind === "hitstun" || other.action.kind === "launched";
				if (!a.connected || !reeling) {
					this.queue = [];
					return NEUTRAL;
				}
			}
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
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = Math.hypot(dx, dz) || 1;
		const sign = next.stick === "toward" ? 1 : next.stick === "back" ? -1 : 0;
		return makeInput((sign * dx) / d, (sign * dz) / d, next.button);
	}
}
