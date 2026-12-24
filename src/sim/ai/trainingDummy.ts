import { DASH } from "../../content/flow";
import { isOwnFinish } from "../../content/grabs";
import { type ComboPath, MOVES, type MoveId, startersOf } from "../../content/moves";
import { CHARGE, CLAP, GATHER, OWN_POWER, POUNCE } from "../../content/power";
import { THROW } from "../../content/props";
import * as maths from "../../maths";
import { lyingOpen, MAX_AIR_MOVES } from "../combat";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Props } from "../props";
import { Rng } from "../rng";
import {
	DRIVE_REACH,
	dashTo,
	Hands,
	type SpringThen,
	type StringPools,
	type Surroundings,
	stringNamed,
	stringsFor,
} from "./hands";
import { incoming } from "./incoming";
import { PlaceholderBot } from "./placeholderBot";

export type DummyMode =
	| "stand"
	| "block"
	| "parry"
	| "attack"
	| "wander"
	| "jab"
	| "string"
	| "guard"
	| "grab"
	| "launch"
	| "answer"
	| "meet"
	| "press"
	| "pair"
	| "whirlwind"
	| "rise";
/** The modes to choose between in training (the rest are the guided first fight's, the drills' and the situations' own). */
export const DUMMY_MODES: readonly DummyMode[] = ["stand", "block", "parry", "attack", "wander"];

/** The lessons' and drills' modes: how near it walks up (metres between the two), and ticks between its punches... */
const JAB = { near: 1.3, every: 120 } as const;
/** ...between its strings... */
const STRING_EVERY = 150;
/** ...between its grabs, and between the kicks that send them flying (wound up all the way, so through a guard too). */
const GRAB_EVERY = 150;
const LAUNCH_EVERY = 90;
/** Press mode: its strings come this far apart (ticks): time to get out from behind a guard, and none for one to mend. */
const PRESS_EVERY = 24;
/** Answer mode: from further than this it walks up to them (metres). */
const ANSWER_FROM = 3;
/** Meet mode: how far off someone dashing in is as it swings (metres). (That gives them a quarter of a second from the dash.) */
const MEET_AT = 2;
/**
 * Pair mode's two blows. (Of all the pairs there are, the ones furthest apart: a quarter of a second from the first
 * on a guard to the second, where two quick punches have half that, which is no time to press again in.)
 */
const PAIR = "←P P";
/** Whirlwind mode's string: a whirlwind kick is its last. */
const WHIRLWIND = "P P K K";
/** Rise mode's: only the first of it, a kick that's slow to come. (No quick punch meets it halfway.) */
const RISING = "←K K";

const PUNCH = makeInput(0, 0, Button.Punch);
const GUARD = makeInput(0, 0, Button.Block);

/** A running strike is started from further off than this (just outside any string's reach): see `Hands.runNear`. */
const RUN_NEAR = 3.4;

/**
 * The ways of finishing a grab, and the button for each: the super hurl (when it's to be had: otherwise the hold
 * runs out and it's a throw), a throw, a takedown, the throw let go as a hurl, a headbutt, its hero's own (see
 * OWN_FINISH) and a Wall Drive.
 */
const FINISH_BUTTONS = {
	superHurl: Button.Jump,
	throw: Button.Punch,
	takedown: Button.Kick,
	hurl: Button.Grab,
	headbutt: Button.Tear,
	own: Button.Clap,
	drive: Button.Dodge,
} as const;
type FinishWay = keyof typeof FINISH_BUTTONS;
const FINISH_WAYS = Object.keys(FINISH_BUTTONS) as FinishWay[];

/** Attack mode: of the combos it's caught in, the share it breaks out of. */
const BREAK_OUT = 0.25;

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
 *   dashes in with a string or a grab, grabs now and then and charges up
 *   strikes (both more often when you block), finishing each grab every way in turn (throws, a takedown, a
 *   hurl, the super hurl, a headbutt, its hero's own, and a Wall Drive into
 *   whatever's near, or a tackle in the open), jumps in to stomp or pounces
 *   from further out (and on top of you, rains elbows down), picks up
 *   crates, barriers (and cars, if strong enough) to throw at you, and if
 *   you're down, takes you by the leg, drops a knee on you, or strikes down
 *   at you from beside you. It gets off the
 *   ground too: hops in with air strings (springing off you for one more
 *   now and then), jumps after you when its launcher sends you up, grabs
 *   you out of the air, glides in to swoop on you from further off, and
 *   (given the place, to find a building's wall) runs up a wall and kicks
 *   off it at you. Half the time you send it flying or put it down, it flips
 *   or rolls out of it or springs straight up; now and then it breaks out
 *   of a combo, or parries or ducks one of your strikes
 * - wander: the old placeholder bot
 * - jab: walks up to arm's length and throws one punch every two seconds,
 *   and nothing else: something to learn to block, parry and dodge against
 *   (the guided first fight's: see LESSONS)
 * - string: the same, with three punches run together: something to break
 *   out of
 *
 * And the drills' own (see CAUSES), each one thing over and over:
 * - guard: as jab, holding its guard up in between
 * - grab: walks up and grabs you, then throws you
 * - launch: walks up and sends you flying
 * - answer: guards your string, and hits straight back as it ends
 * - meet: stands there till you dash in, and punches as you get to it
 * - press: walks up and throws string after string, hardly stopping
 *
 * And the situations' (see SITUATIONS):
 * - pair: as string, with two blows, the second a moment after the first
 * - whirlwind: as string, with one that ends in a whirlwind kick
 * - rise: stands there till it's put down, and comes up sweeping at your legs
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
	/** Attack mode: ticks it could have torn through before it next does. */
	private tearIn = 120;
	/** Attack mode: the same for its hero's own power, and how many it has done (a tap, a half, a full one in turn). */
	private clapIn = 200;
	private claps = 0;
	/** Attack mode: how many times it has finished a grab each way, and the finish it last counted. */
	private readonly finished = new Map<FinishWay, number>();
	private finishSeen: FighterState["action"] | null = null;
	/** Attack mode: ticks before it next pounces, from a pounce's range. */
	private pounceIn = 200;
	/** Attack mode: ticks before it next sprints in with a running strike. */
	private runIn = 60;
	/** Attack mode: the same for dashing in, and how many times it has (a grab off one every third time, a string otherwise). */
	private dashIn = 100;
	private dashes = 0;
	/** How many times it has started each move, and the strike it last counted. */
	private readonly used = new Map<MoveId, number>();
	private counted: FighterState["action"] | null = null;
	/** Attack mode: a string it means to throw once it has stepped in close enough, and ticks spent stepping in. */
	private next: ComboPath | null = null;
	private steppingIn = 0;
	/** The player's knockdown last decided on, and what to do about it this time. */
	private downSeen: FighterState["action"] | null = null;
	private downChoice: "leg" | "drop" | "floor" | "none" = "none";
	/** Its own pounce (or Wall Drive's tackle) it last came down on them from, to rain elbows on them. */
	private mounted: FighterState["action"] | null = null;
	/** Attack mode: ticks before it next hops in with an air string, glides in, or runs up a wall (and how many of each). */
	private over = false;
	private hopIn = 150;
	private glideIn = 200;
	private wallIn = 240;
	private hops = 0;
	/** Knocked flying or down: the action it has decided about, and the frame of it it presses on to get out of it (-1: it doesn't). */
	private downFor: FighterState["action"] | null = null;
	private upAt = -1;
	/** Attack mode, being hit: the blow it last felt. (Now and then it breaks out at the second.) */
	private felt: FighterState["action"] | null = null;
	/** The player's strike it last decided about, what it does about it, and ticks of holding Block left. */
	private answered: FighterState["action"] | null = null;
	private answer: "parry" | "duck" | "none" = "none";
	private thrownAt = -1;
	private holdBlock = 0;
	/** The launcher of its own it last decided whether to jump after, and how many times it has. */
	private chased: FighterState["action"] | null = null;
	private chases = 0;

	/** The lessons' and drills' modes: ticks before it next does its one thing. */
	private nextIn: number = JAB.every;
	/** Answer, meet and rise modes: they've thrown something, dashed in or put it down, and it hasn't hit back yet. */
	private owes = false;

	/** With the place to look round (`world`), it can find a building's wall to run up. */
	constructor(
		seed: number,
		private readonly world?: Surroundings,
	) {
		this.rng = new Rng(seed ^ 0x9e3779b9);
		this.hands = new Hands(this.rng, world);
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
				return this.parry(self, other, props);
			case "attack":
				return this.attack(self, other, props);
			case "wander":
				return this.wanderer.think(self, other);
			case "jab":
				return this.overAndOver(self, other, JAB.every, PUNCH);
			case "string":
			case "press":
				return this.overAndOver(self, other, this.mode === "press" ? PRESS_EVERY : STRING_EVERY, () =>
					this.hands.string(this.named(self, "P P P")),
				);
			case "pair":
				return this.overAndOver(self, other, STRING_EVERY, () => this.hands.string(this.named(self, PAIR)));
			case "whirlwind":
				return this.overAndOver(self, other, STRING_EVERY, () => this.hands.string(this.named(self, WHIRLWIND)));
			case "guard":
				return this.overAndOver(self, other, JAB.every, PUNCH, GUARD);
			case "grab":
				return this.overAndOver(self, other, GRAB_EVERY, () => this.hands.grab(Button.Punch));
			case "launch":
				return this.overAndOver(self, other, LAUNCH_EVERY, () =>
					this.hands.chargeUp(
						Button.Kick,
						MOVES[startersOf(self.def.moveset).ground.Kick.neutral].startup + CHARGE.max + 4,
					),
				);
			case "answer":
				return this.answerBack(self, other);
			case "meet":
				return this.meetDash(self, other);
			case "rise":
				return this.riseSweeping(self, other);
		}
	}

	/** One of its hero's strings, by what's pressed for it (they all have these). */
	private named(self: Readonly<FighterState>, inputs: string): ComboPath {
		return stringNamed(self.def.moveset, inputs) ?? (stringsFor(self.def.moveset).ground[0] as ComboPath);
	}

	/** One thing and nothing else: up to arm's length, and there, every so often, that (and `between` meanwhile). */
	private overAndOver(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		every: number,
		what: InputFrame | (() => void),
		between: InputFrame = NEUTRAL,
	): InputFrame {
		const playing = this.hands.play(self, other);
		if (playing) return playing;
		if (self.action.kind !== "free" && self.action.kind !== "guard") return between;
		const closer = this.walkUp(self, other);
		if (closer) return closer;
		if (--this.nextIn > 0) return between;
		this.nextIn = every;
		if (typeof what !== "function") return what;
		what();
		return this.hands.play(self, other) ?? NEUTRAL;
	}

	/**
	 * Answer mode: behind its guard till what they throw is over, then a punch straight back, from where it stands.
	 * It never parries: the guard is up well before they're near enough to strike, or stays down till they've finished.
	 */
	private answerBack(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const guarding = self.action.kind === "guard" || self.action.kind === "blockstun";
		if (other.action.kind === "attack") this.owes = true;
		else if (self.action.kind === "free" || self.action.kind === "guard") {
			if (!this.owes) return this.walkUp(self, other, ANSWER_FROM) ?? GUARD;
			this.owes = false;
			return PUNCH;
		}
		return guarding ? GUARD : NEUTRAL;
	}

	/**
	 * Meet mode: two punches at someone dashing in, as they get there; or if they've stopped short of it (a guard
	 * does that), as soon as it has walked up to them, so there's always something for that guard to stop.
	 */
	private meetDash(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const playing = this.hands.play(self, other);
		if (playing) return playing;
		const dashing = other.action.kind === "dash";
		if (dashing) this.owes = true;
		if (!this.owes || self.action.kind !== "free") return NEUTRAL;
		if (dashing && maths.hypot(other.pos.x - self.pos.x, other.pos.z - self.pos.z) > MEET_AT) return NEUTRAL;
		const closer = dashing ? null : this.walkUp(self, other);
		if (closer) return closer;
		this.owes = false;
		const punches = stringNamed(self.def.moveset, "P P");
		if (punches) this.hands.string(punches);
		return this.hands.play(self, other) ?? NEUTRAL;
	}

	/**
	 * Rise mode: nothing, till it's put down. Then it comes up with a sweep: a blow already on its way as it gets to
	 * its feet lands first, and one thrown once it's seen to be up is too late.
	 */
	private riseSweeping(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const playing = this.hands.play(self, other);
		if (playing) return playing;
		const k = self.action.kind;
		if (k === "knockdown" || k === "getup") this.owes = true;
		else if (this.owes && k !== "launched") {
			this.owes = false;
			// (Met already, it has been hit, and that's the end of it.)
			if (k === "free") this.hands.string(this.named(self, RISING), 1);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		return NEUTRAL;
	}

	/** Toward them, till it's as near as that (null: it is). */
	private walkUp(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		near: number = JAB.near,
	): InputFrame | null {
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz);
		return d > near + 0.4 ? makeInput(dx / d, dz / d, 0) : null;
	}

	private parry(self: Readonly<FighterState>, other: Readonly<FighterState>, props?: Readonly<Props>): InputFrame {
		const breakOut = this.hands.escape(self, 0.8);
		if (breakOut) return breakOut;
		const playing = this.hands.play(self, other, props);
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
		// (Something thrown at it, too: it's caught, and comes back.)
		const thrown = props ? incoming(self, props) : null;
		if (thrown && thrown.lands <= 4) {
			this.blockTicks = 12;
			return makeInput(0, 0, Button.Block);
		}
		const a = other.action;
		// A charging strike is parried as it's let go, not while it's held.
		if (a.kind === "attack" && !a.connected && !a.charging) {
			const move = MOVES[a.move as MoveId];
			const untilActive = move.startup - a.frame;
			const near = maths.hypot(other.pos.x - self.pos.x, other.pos.z - self.pos.z) < 2.6;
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
		this.countFinish(self);
		const breakOut = this.hands.escape(self, 0.35);
		if (breakOut) return breakOut;
		const back = this.breakOut(self) ?? this.getBack(self, other) ?? this.answerStrike(self, other, props);
		if (back) return back;
		const strings = stringsFor(self.def.moveset);
		// On top of them after its pounce (or a Wall Drive's tackle): elbows down on them.
		const mount = strings.mount[0];
		if (self.action.kind === "pounceMount" && self.action !== this.mounted && mount) {
			this.mounted = self.action;
			this.hands.string(mount);
		}
		const playing = this.hands.play(self, other, props);
		if (playing) return playing;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = maths.hypot(dx, dz) || 1;
		if (this.cooldown > 0) this.cooldown--;
		if (this.runIn > 0) this.runIn--;
		if (this.dashIn > 0) this.dashIn--;
		this.hopIn--;
		this.glideIn--;
		this.wallIn--;
		this.pounceIn--;
		const chase = this.chaseUp(self, other, strings);
		if (chase) return chase;
		if (self.action.kind !== "free") return NEUTRAL;
		const off = this.offTheGround(self, other, dist, strings);
		if (off) return off;
		if (props && this.cooldown === 0 && dist > THROW.clearOf + 2 && this.rng.chance(0.012)) {
			// (Something light that lies their way is kicked at them as often as it's picked up.)
			const light = this.hands.nearestKickable(self, other.pos, props);
			if (light >= 0 && this.rng.chance(0.5)) {
				this.hands.kickAt(light);
				this.cooldown = this.rng.int(80, 160);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
			const prop = this.hands.nearestLiftable(self, props, 7);
			if (prop >= 0) {
				this.hands.fetching = prop;
				this.cooldown = this.rng.int(80, 160);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
		}
		const guarding = other.action.kind === "guard" || other.action.kind === "blockstun";
		// A pounce from its range: now and then, and once in a while for sure (on top of them, it rains elbows down).
		const pounceRange = dist > POUNCE.minRange + 0.6 && dist < POUNCE.maxRange;
		if (this.cooldown === 0 && pounceRange && (this.pounceIn <= 0 || this.rng.chance(0.015))) {
			this.cooldown = this.rng.int(60, 120);
			this.pounceIn = this.rng.int(240, 420);
			return makeInput(dx / dist, dz / dist, Button.Grab);
		}
		if (this.cooldown === 0 && dist > 2.5 && dist < 7 && --this.tearIn <= 0) {
			// Tearing through, straight at them (and through whatever's between): every so often.
			this.tearIn = 260;
			this.cooldown = 70;
			return makeInput(dx / dist, dz / dist, Button.Tear);
		}
		if (this.cooldown === 0 && self.grounded && dist > 2 && dist < 9 && --this.clapIn <= 0) {
			// Its hero's own power, every so often: a tap, a half-held one, one held to full power.
			// (And every other one from the air, by the one who can.)
			this.clapIn = 420;
			this.cooldown = 80;
			const turn = this.claps++;
			if (OWN_POWER[self.def.moveset] === "clap" && turn % 2 === 1) {
				this.hands.takeOff({ clap: turn % 4 === 1 ? 0 : CLAP.air.holds, crouch: this.rng.int(4, 16) });
				return this.hands.play(self, other) ?? NEUTRAL;
			}
			const hold = [0, GATHER.max / 2, GATHER.max + 4][turn % 3] as number;
			this.hands.chargeUp(Button.Clap, GATHER.startup + hold + 1);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		if (this.cooldown === 0 && dist < 1.5 && this.rng.chance(guarding ? 0.35 : 0.06)) {
			// Wind up a big one: long enough to break a guard most of the time.
			const button = this.rng.chance(0.5) ? Button.Punch : Button.Kick;
			const startup =
				MOVES[startersOf(self.def.moveset).ground[button === Button.Punch ? "Punch" : "Kick"].neutral].startup;
			this.hands.chargeUp(button, startup + this.rng.int(CHARGE.max - 12, CHARGE.max + 4));
			this.cooldown = this.rng.int(60, 120);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		// (Often enough to be seen among everything else it does from this far.)
		if (this.cooldown === 0 && dist > 2.2 && dist < 4.5 && this.rng.chance(0.25)) {
			this.hands.stomp(this.rng.int(40, 120), this.rng.int(0, 60));
			this.cooldown = this.rng.int(70, 130);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		if (this.cooldown === 0 && dist < GRAB_RANGE && this.rng.chance(guarding ? 0.7 : 0.3)) {
			// Grab, then throw or slam.
			this.cooldown = this.rng.int(50, 110);
			// (Every finish in turn: the super hurl, when it's to be had (otherwise the hold runs out and it's a
			// throw), a throw, a takedown, the throw let go as a hurl, a headbutt, its hero's own, and a Wall Drive: at
			// the nearest thing solid, if there's something near, or a tackle in the open. With something solid
			// near, a Wall Drive into it as often as not.)
			const solid = this.nearestSolid(self);
			const finish = solid && this.rng.chance(0.4) ? Button.Dodge : FINISH_BUTTONS[this.leastFinished()];
			this.hands.grab(finish, finish === Button.Dodge ? (solid ?? undefined) : undefined);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		const far = dist > 4.5 && dist < DASH.most;
		if (this.cooldown === 0 && this.dashIn === 0 && far && dashTo(self, other.pos, this.world)) {
			// In at them on a dash, every so often, with something as it gets there. (Nearer, it stomps and the rest.)
			this.dashIn = this.rng.int(160, 300);
			this.cooldown = this.rng.int(30, 80);
			if (this.dashes++ % 3 === 2) this.hands.grab(FINISH_BUTTONS[this.leastFinished()]);
			else this.hands.string(this.leastUsed(strings.ground.filter((p) => !p.inputs.startsWith("←"))));
			this.hands.dashIn();
			return this.hands.play(self, other) ?? NEUTRAL;
		}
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

	/** Knocked flying, or down: half the time, out of it (a flip, a roll on landing, or a spring up), one way or the other. */
	private getBack(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
		const a = self.action;
		if (a.kind !== "launched" && a.kind !== "knockdown") return null;
		// (Whatever it was in the middle of is off.)
		this.hands.cancel();
		if (a !== this.downFor) {
			this.downFor = a;
			this.upAt = this.rng.chance(0.5) ? this.rng.int(4, 24) : -1;
		}
		if (this.upAt < 0 || a.frame < this.upAt) return NEUTRAL;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = (maths.hypot(dx, dz) || 1) * (this.upAt % 2 === 0 ? 1 : -1);
		return makeInput(dx / d, dz / d, a.riseAsked ? 0 : Button.Dodge);
	}

	/** Being hit: now and then, out of it at the second blow (see BURST), if there's the meter for it. */
	private breakOut(self: Readonly<FighterState>): InputFrame | null {
		const a = self.action;
		if ((a.kind !== "hitstun" && a.kind !== "launched") || a === this.felt) return null;
		this.felt = a;
		if (self.comboHits !== 2 || !this.rng.chance(BREAK_OUT)) return null;
		this.hands.cancel();
		return makeInput(0, 0, Button.Block | Button.Grab);
	}

	/** One of their strikes on its way in, close: now and then it's parried, or ducked. */
	private answerStrike(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		props?: Readonly<Props>,
	): InputFrame | null {
		if (this.holdBlock > 0) {
			this.holdBlock--;
			return makeInput(0, 0, Button.Block);
		}
		const a = other.action;
		if (self.action.kind !== "free" || !self.grounded) return null;
		// Something thrown at it: now and then it's caught, or turned aside, or gone under.
		const thrown = props ? incoming(self, props) : null;
		if (thrown && thrown.thrown !== this.thrownAt && thrown.lands <= 4) {
			this.thrownAt = thrown.thrown;
			const r = this.rng.next();
			if (r < 0.4) this.holdBlock = 12;
			else if (r > 0.6 || !thrown.high) return null;
			this.hands.cancel();
			return makeInput(0, 0, r < 0.4 ? Button.Block : Button.Dodge);
		}
		if (a.kind !== "attack" || a.connected || a.charging) return null;
		if (a !== this.answered) {
			this.answered = a;
			const r = this.rng.next();
			this.answer = r < 0.2 ? "parry" : r < 0.4 ? "duck" : "none";
		}
		const off = MOVES[a.move as MoveId].startup - a.frame;
		if (this.answer === "none" || off < 1 || off > 4) return null;
		if (maths.hypot(other.pos.x - self.pos.x, other.pos.z - self.pos.z) > 2.4) return null;
		this.hands.cancel();
		if (this.answer === "parry") this.holdBlock = 16;
		const button = this.answer === "parry" ? Button.Block : Button.Dodge;
		this.answer = "none";
		return makeInput(0, 0, button);
	}

	/** A grab of its own being finished: count the way it was (see `leastFinished`). */
	private countFinish(self: Readonly<FighterState>): void {
		const a = self.action;
		if (a === this.finishSeen) return;
		const k = a.kind;
		const way: FinishWay | null =
			k === "throw"
				? a.hurl
					? "hurl"
					: "throw"
				: k === "takedown" || k === "headbutt" || k === "drive" || k === "superHurl"
					? k
					: isOwnFinish(k)
						? "own"
						: null;
		if (!way) return;
		this.finishSeen = a;
		this.finished.set(way, (this.finished.get(way) ?? 0) + 1);
	}

	/** The way of finishing a grab it has used least (any of those, if several): so it gets round to all of them. */
	private leastFinished(): FinishWay {
		const least = Math.min(...FINISH_WAYS.map((w) => this.finished.get(w) ?? 0));
		return this.rng.pick(FINISH_WAYS.filter((w) => (this.finished.get(w) ?? 0) === least));
	}

	/** The way to the nearest solid thing (a wall, a car) within a Wall Drive's run, looking eight ways round. */
	private nearestSolid(self: Readonly<FighterState>): { x: number; z: number } | null {
		const world = this.world;
		if (!world) return null;
		let best: { x: number; z: number } | null = null;
		let near = DRIVE_REACH;
		for (let k = 0; k < 8; k++) {
			const x = maths.sin((k * Math.PI) / 4);
			const z = maths.cos((k * Math.PI) / 4);
			const d = world.solidAlong(self.pos, x, z, DRIVE_REACH);
			if (d < near) {
				near = d;
				best = { x, z };
			}
		}
		return best;
	}

	/**
	 * A string from the pool, any of them, but the likelier the less it has
	 * used the least used move in it: so before long it has thrown everything
	 * on its move list, and goes on throwing all of it.
	 */
	private leastUsed(pool: readonly ComboPath[]): ComboPath {
		const weights = pool.map((p) => 1 / maths.pow(1 + Math.min(...p.moves.map((m) => this.used.get(m) ?? 0)), 2));
		let r = this.rng.next() * weights.reduce((a, b) => a + b, 0);
		for (const [i, p] of pool.entries()) {
			r -= weights[i] as number;
			if (r <= 0) return p;
		}
		return pool[pool.length - 1] as ComboPath;
	}

	/**
	 * Its own launcher has sent them up: straight out of it with a jump
	 * after them (mostly), for an air string or (every third time) to grab
	 * them out of the air.
	 */
	private chaseUp(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		strings: StringPools,
	): InputFrame | null {
		const a = self.action;
		if (a.kind !== "attack" || !a.connected || a === this.chased || other.action.kind !== "launched") return null;
		const move = MOVES[a.move as MoveId];
		if (!move.jumpCancel || a.frame < move.startup + move.active || !self.grounded) return null;
		this.chased = a;
		if (!this.rng.chance(0.75)) return null;
		if (this.chases++ % 3 === 0) this.hands.takeOff({ grab: true });
		else this.hands.takeOff({ path: this.leastUsed(strings.air), spring: this.springThen(strings) });
		return makeInput(0, 0, Button.Jump);
	}

	/**
	 * Off the ground: onto someone lying down (or by the leg instead), up
	 * after someone in the air to grab them, and every so often, a hop in
	 * with an air string, a glide in from further off and a run up a wall.
	 */
	private offTheGround(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		dist: number,
		strings: StringPools,
	): InputFrame | null {
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const play = () => this.hands.play(self, other) ?? NEUTRAL;
		if (self.airMoves >= MAX_AIR_MOVES) return null;
		// Each time they go down: take them by the leg, drop a knee on them from a hop, or neither. (As they
		// come down, near enough, it's off the ground already.)
		const falling = other.action.kind === "launched" && other.vel.y < 0 && other.pos.y - self.pos.y < 1.2;
		if (lyingOpen(other) || (falling && dist < 2.5)) {
			if (this.downSeen !== other.action) {
				this.downSeen = other.action;
				const r = this.rng.next();
				this.downChoice = r < 0.3 ? "leg" : r < 0.55 ? "drop" : r < 0.9 ? "floor" : "none";
			}
			if (this.downChoice === "leg" && self.grounded && lyingOpen(other)) return this.hands.legSmash(self, other);
			// Beside them (walking there, if it isn't), an elbow or a heel down into them.
			if (this.downChoice === "floor" && self.grounded && lyingOpen(other) && strings.floor.length > 0) {
				this.downChoice = "none";
				this.hands.string(this.leastUsed(strings.floor));
				return play();
			}
			const drop = strings.downed[0];
			if (this.downChoice === "drop" && drop) {
				if (dist > 3) return self.grounded ? makeInput(dx / dist, dz / dist, 0) : null;
				this.downChoice = "none";
				this.hands.takeOff({ path: drop, crouch: self.grounded ? this.rng.int(14, 18) : 0 });
				return play();
			}
		}
		if (!self.grounded || this.cooldown > 0) return null;
		// Up after them, to catch them in the air: a hop as high as they are.
		const up = other.pos.y - self.pos.y;
		const k = other.action.kind;
		const open =
			k === "free" || k === "attack" || k === "stomp" || (k === "launched" && other.action.landDamage === undefined);
		if (!other.grounded && open && dist < 3 && up > 0.4 && up < 3.2 && this.rng.chance(0.08)) {
			this.cooldown = 60;
			this.hands.takeOff({ grab: true, crouch: Math.max(2, Math.min(40, Math.round((up - 0.6) * 15))) });
			return play();
		}
		// A hop their way from up close, and an air string as they come into reach. (From further off, it's
		// a jump in to stomp: see below.)
		if (this.hopIn <= 0 && dist < 2.4) {
			this.hopIn = this.rng.int(150, 260);
			this.cooldown = 60;
			// (Over their head first, every other time, for whoever has a second jump to do it with.)
			this.over = !this.over;
			this.hands.takeOff({
				path: this.leastUsed(strings.air),
				crouch: this.rng.int(14, 26),
				spring: this.springThen(strings),
				over: this.over,
			});
			return play();
		}
		// From further off (knocked some way away): up, and glide in to swoop on them.
		const glide = strings.glide[0];
		if (this.glideIn <= 0 && dist > 5 && dist < 9 && glide) {
			this.glideIn = this.rng.int(200, 360);
			this.cooldown = 60;
			// (From not far off, straight up and in from there; from further, on its way as it goes up.)
			const near = dist < 6.5;
			this.hands.takeOff({ path: glide, crouch: near ? this.rng.int(35, 45) : this.rng.int(22, 30), still: near });
			return play();
		}
		// A building's wall near, and them not far: up it, and off it at them. (It looks for one now and then.)
		const wall = strings.wall[0];
		if (this.wallIn <= 0 && dist > 1.5 && dist < 7 && wall) {
			const at = this.hands.findWall(self, maths.atan2(-dx, -dz), 6);
			if (!at) {
				this.wallIn = 30;
				return null;
			}
			this.wallIn = this.rng.int(180, 320);
			this.cooldown = 60;
			this.hands.takeOff({ path: wall, wall: at, climb: this.rng.int(4, 10) });
			return play();
		}
		return null;
	}

	/** What follows an air string's last blow, if it lands: a springboard off them now and then, into an air grab or another. */
	private springThen(strings: StringPools): SpringThen | null {
		const turn = this.hops++ % 3;
		return turn === 0 ? null : turn === 1 ? "grab" : this.leastUsed(strings.air);
	}
}
