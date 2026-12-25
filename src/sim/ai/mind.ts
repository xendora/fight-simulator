import {
	AI_LEVELS,
	AI_SHOWCASE,
	AI_SHOWN_ALL,
	type AiFinish,
	type AiLevel,
	type Difficulty,
	METER,
	OWN_SPOILT,
	WAY_IN,
} from "../../content/ai";
import type { Moveset } from "../../content/fighters";
import { type ComboPath, MOVES, type MoveId } from "../../content/moves";
import { isOwnPower } from "../../content/power";
import * as maths from "../../maths";
import type { ActionKind, ActionState, FighterState } from "../fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Props } from "../props";
import { Rng } from "../rng";
import { Habits } from "./habits";
import { Hands, KICK_WALK, type StringPools, type Surroundings, stringsFor } from "./hands";
import { aerialStep, airString, chaseUp, downAfter, dropOn, hopAfter, hopOver } from "./mind/air";
import { type Option, openPlay, thinkBetter } from "./mind/choosing";
import { mountUp, nowUp, pursue, risingStep, wakeUp } from "./mind/down";
import { afterClinch, aimThrow, noteFinish } from "./mind/grabbing";
import {
	afterClash,
	answerBlocked,
	behindGuard,
	comeThrough,
	defend,
	feelOnGuard,
	getBack,
	leaveGuard,
	punishParry,
	quickRise,
} from "./mind/guarding";
import { spotThreat } from "./mind/meeting";
import { changeLevel, clearOfFire, mindFires } from "./mind/moving";
import { BUSY, gone, RUSHED, type Seen, Sight } from "./mind/seeing";
import { noteShown, ONLY, ONLY_WITH, SHOW_FEW, SHOW_FINISHES, SHOW_PIECES, SHOW_PIECES_HOPS } from "./mind/showing";
import { startFrom, wholeStrings } from "./mind/strings";
import { THROW_REST } from "./mind/things";
import { UpAndDown } from "./upAndDown";

/** A reaction to something the opponent is doing: when to press what, and until when. */
export interface Defence {
	kind: "parry" | "block" | "dodge" | "duck" | "hop" | "jab" | "back";
	pressAt: number;
	until: number;
	dirX: number;
	dirZ: number;
	/** It's one of the other one's shades that's coming, not them. */
	shade?: boolean;
	/** For a hop: crouched so long for it (ticks), if it has to be a high one. */
	crouch?: number;
}

/** Something the AI does in open play for a while. */
interface Intent {
	kind: "approach" | "hover" | "back" | "guard" | "circle";
	ticks: number;
}

/** States it's been knocked about in, and comes out of wanting to hit back (see `strikeBack`). */
const KNOCKED: ReadonlySet<ActionKind> = new Set<ActionKind>([
	"hitstun",
	"blockstun",
	"deflected",
	"roll",
	"recover",
	"getup",
]);

/**
 * What the AI has in mind: all it goes by from one tick to the next, and what comes before what as it thinks
 * (`carryOn`). How it does each of those things is in `mind/`, as plain functions that take the whole of it.
 *
 * It's for those files alone: everybody else has `FighterAI`, which is this less what's only its own.
 */
export class Mind {
	level: AiLevel;
	readonly habits: Habits;
	readonly rng: Rng;
	readonly hands: Hands;
	readonly sight = new Sight();
	/** How they look to it this tick (late). */
	lastSeen: Seen | null = null;
	tick = 0;
	delay: number;
	nextThink = 0;
	defence: Defence | null = null;
	/** The opponent action last reacted to (each is reacted to once). */
	reactedTo: Readonly<ActionState> | null = null;
	intent: Intent | null = null;
	circleDir = 1;
	/** Closing in at a sprint: the tick it last held Dodge for it (it only keeps holding, never presses up close). */
	sprintedAt = -10;
	/** The knockdown last decided on, and what to do about it. */
	downSeen: Readonly<ActionState> | null = null;
	/** When it last threw something (it doesn't go straight for the next thing to throw). */
	threwAt = -THROW_REST[1];
	/** Whether it starts this fight by going for something to throw (see FETCH_FIRST). */
	opensWith: boolean | null = null;
	/** The time they were last sent flying or put down that it thought of that for (see `armUp`). */
	armedFor: Readonly<ActionState> | null = null;
	/** It has just hit them with something out of its hands (and gets the most out of it: see `think`). */
	brokeOver = false;
	/** When it last went for its own thing (a named opponent's: see `AiLevel.signature`). */
	sigAt = 0;
	/** Backing off to make room for its own thing (a hop back, not a walk). */
	roomFor = false;
	/** The fire it's near: which prop, when it first was, and whether it runs from this one. */
	fire: { prop: number; since: number; runs: boolean } | null = null;
	/** Its own knockdown: the one it has decided about, and the frame it gets up on (-1: it lies there). */
	downFor: Readonly<ActionState> | null = null;
	riseAt = -1;
	downPlan: "leg" | "stomp" | "drop" | "floor" | "wait" = "wait";
	/** The opening last decided on (punish once per opening). */
	openingSeen: Readonly<ActionState> | null = null;
	/** The early recovery (after landing a strike) it last decided whether to follow up. */
	followedFor: FighterState["noRepeat"] = null;
	/** The launcher of its own it last decided whether to jump after. */
	chasedFor: Readonly<ActionState> | null = null;
	/** Their jump it last decided whether to go up and grab them out of. */
	antiAir = -1;
	/** Their knockdown it last decided whether to drop on from the air. */
	droppedFor: Readonly<ActionState> | null = null;
	/** Coming back off a wall it put them into: the flight it last decided about, and the string it means to meet them with. */
	meetingFor: Readonly<ActionState> | null = null;
	meetingWith: ComboPath | null = null;
	/** Its own blow that last knocked them flying, and (meaning to be over them as they land) when they will. */
	pursuedFor: Readonly<ActionState> | null = null;
	pursuit: { land: number } | null = null;
	/** In a glide, the jump (its own) it last decided whether to swoop out of, and whether it will. */
	glideFor = -1;
	swoops = false;
	/** Holding them: the way to push the stick to aim the throw (null: don't). */
	aim: { x: number; z: number } | null = null;
	aimFor: Readonly<ActionState> | null = null;
	/** Holding them with a building in reach: this throw is going to be a hurl into it. */
	hurling = false;
	/** Holding them with the super meter full: this one goes to the far wall. */
	superHurling = false;
	/** The ways it last finished a grab, latest last (it mixes those up too: see `VARIETY.finish`). */
	readonly lastFinishes: AiFinish[] = [];
	/** When its last headbutt landed (a second within `CLINCH.rest` only staggers them), and the blow in the clinch it last followed up. */
	headbuttAt = Number.NEGATIVE_INFINITY;
	clinchFor: Readonly<ActionState> | null = null;
	/** Its own pounce (or Wall Drive's tackle) it last came down on them from. */
	mountedFor: Readonly<ActionState> | null = null;
	/** Its own tear it last counted as shown (see `noteShown`). */
	tearSeen: Readonly<ActionState> | null = null;
	/** Someone gathering for their own power, right in front of it, that it has made up its mind about (see `meetPower`). */
	gatherSeen: Readonly<ActionState> | null = null;
	/** They've gone down, and it has thought of breaking the street under them as they get up; it's going to; and since when it's been at it. */
	waitThought = false;
	waitSoon = false;
	waitingAt = -1;
	/** How often it's been hit out of its own power since one last got to them (see OWN_SPOILT). */
	spoilt = 0;
	/** Its own grab finish it last counted (see `lastFinishes`). */
	finishSeen: Readonly<ActionState> | null = null;
	/**
	 * Showing off (cinematic mode): it goes for whatever it hasn't done yet.
	 * Strings are played to the end, and each in turn; so is each way of
	 * finishing a grab; and the things it does least (stomps, pounces,
	 * charged blows, throwing what's lying about) come up until they've been seen.
	 */
	showing = false;
	readonly shown = new Set<string>();
	/** Everything it has ever shown (`shown` is cleared a part at a time, to go round again). */
	readonly everShown = new Set<string>();
	/** What there's nothing left in the street to do with (see ONLY_WITH). */
	readonly nowhere = new Set<string>();
	grabsShown = 0;
	/** The string it's in the middle of showing (it counts as shown once its last move is thrown). */
	showingString: ComboPath | null = null;

	/**
	 * Showing off in the air: a high jump (off a building's wall, if there's
	 * one to run up), a glide over to them, and something to finish with.
	 */
	aerial: {
		t: number;
		/** Ticks crouched for the jump. */
		crouch: number;
		/** The way to a wall to run up first (null: straight up from here), and ticks spent on it. */
		wall: { x: number; z: number } | null;
		climbed: number;
		leapt: boolean;
		finish: "kick" | "stomp" | "tear";
	} | null = null;
	aerialsShown = 0;
	/**
	 * What it has done lately, so as not to do the same again and again: the strings it last started,
	 * and the last attacks it chose. A person mixes it up; so does it (see `VARIETY`).
	 */
	readonly lately: ComboPath[] = [];
	/** Every move it has thrown this fight. */
	readonly thrown = new Set<MoveId>();
	readonly lastAttacks: Option[] = [];
	/** Every kind of attack it has gone for this fight. */
	readonly did = new Set<Option>();
	/** Whose moves it has (see `FighterDef.moveset`), and whose the other one has: taken from the two as it thinks. */
	moveset: Moveset = "kestrel";
	theirs: Moveset = "kestrel";
	/** Its hero's own rule, if it's one of these: a second jump (AIR_JUMP), and coming on through light blows (ARMOUR). */
	hops = false;
	armoured = false;
	/** When its own strike in the air last landed, and whether it has made up its mind about going up again after them. */
	airHit = -1000;
	/** Its own power let go from the air: just gone, or on its way down after it. Null once it's down. */
	fromAbove: "gone" | "falling" | null = null;
	hopped = false;
	/** The last strike of theirs it made up its mind about going up over. */
	overIt: Readonly<ActionState> | null = null;
	/** The last blow landed, blocked, parried or met, by either of them (its own tick). */
	heatAt = -1000;
	/** Knocked flying: the flight it has decided about, the tick it presses on to get out of it (-1: it doesn't), and which way. */
	flight: Readonly<ActionState> | null = null;
	/** Which throw of theirs it last decided about: the tick it left their hands (see `meetThrown`). */
	thrownAt = -1;
	/** And which shade's blow: whose, and the tick it could first be seen (see `meetShade`). */
	shadeMet = { k: -1, began: -1 };
	flipAt = -1;
	flipWay = 1;
	/** Being hit: after how many blows of this combo it tries to turn the next aside (0: it doesn't), and the tick it presses on. */
	turnAfter = 0;
	turnAt = -1;
	struck: Readonly<ActionState> | null = null;
	/** Being hit, too: after how many blows of this combo it breaks out (0: it doesn't), the last it felt, and the tick it presses on. */
	outAfter = 0;
	felt: Readonly<ActionState> | null = null;
	outAt = -1;
	/** What its meter is for (see METER): is it saving up, how much there was of it when it last looked, and whether it pays for the rest a tear or a clap is in (by the tick that ends). */
	saving: boolean;
	hadMeter = 0;
	readonly deals = { tear: { until: -1, yes: false }, clap: { until: -1, yes: false } };
	/** Its own strike turned aside: the one it has decided about, and the frame it gets a guard up on (-1: it doesn't). */
	asideFor: Readonly<ActionState> | null = null;
	guardAt = -1;
	/** The blow it last felt on its guard, till when it keeps that up for the next of the string, and how long they're open after the last of one (0: no answer to it). */
	blockedFor: Readonly<ActionState> | null = null;
	guardTill = -1;
	/** Behind its guard, it means to come out through the rest of their string with a heavy blow (see THROUGH). */
	through = false;
	answerIn = 0;
	/** Getting out from behind a guard with little left of it: the way it's off, till it has gone (null: it isn't). */
	leaving: { x: number; z: number } | null = null;
	/** Its own strike that last met one of theirs. */
	clashedFor: Readonly<ActionState> | null = null;
	/** When it last turned a strike aside (one thrown before that is nothing to react to any more), and the parry it last decided what to do about. */
	parriedAt = -100;
	parriedFor: Readonly<ActionState> | null = null;
	/** What it was doing last tick, and when it last came out of being knocked about. */
	wasDoing: ActionKind = "free";
	freedAt = -100;
	/** Getting up: what to do as we rise, decided once per get-up, and until when. */
	rising: { kind: "guard" | "jab" | "dodge" | "stand"; until: number } | null = null;
	risingFor: Readonly<ActionState> | null = null;
	/** Standing over them as they get up: the tick they'll be up, and what to do then. */
	wake: { rise: number; kind: "meaty" | "guard" | "grab" | "back"; done: boolean; dashed: boolean } | null = null;
	wakeFor: Readonly<ActionState> | null = null;
	/** Where the last decision came from (for `doing`). */
	note = "";
	/** The opponent was within reach last tick. */
	wasInReach = false;
	/** Getting up or down to them, when they're on another level than it. */
	readonly levels: UpAndDown;
	/** When it last went up on a roof to come down on them from (see ROOF). */
	roofAt = -10000;
	/** Which side of a fire it goes round by (1: it turns left). */
	fireSide = 1;
	/** Standing in one: the way it's getting out, and when it last was. */
	fireOut: { way: number; tick: number } | null = null;
	/** Where it was a while ago, to notice being stuck. */
	stuckAt: { x: number; z: number; tick: number } = { x: 0, z: 0, tick: 0 };

	constructor(
		seed: number,
		difficulty: Difficulty | AiLevel = "normal",
		readonly world?: Surroundings,
	) {
		this.level = typeof difficulty === "string" ? AI_LEVELS[difficulty] : difficulty;
		this.rng = new Rng(seed ^ 0x5bd1e995);
		this.hands = new Hands(this.rng, world);
		this.hands.gone = (self, move) => gone(this, self, MOVES[move]);
		this.habits = new Habits(this.level.learn);
		this.delay = this.rng.int(this.level.reaction[0], this.level.reaction[1]);
		this.saving = this.rng.chance(METER.save);
		this.levels = new UpAndDown(world, new Rng(seed ^ 0x3c6ef372));
	}

	/** What it's up to, for debugging and the sparring report. */
	get doing(): string {
		if (this.defence) return `defending:${this.defence.kind}`;
		if (this.hands.busy) return "plan";
		if (this.intent) return this.intent.kind;
		return `idle:${this.note}`;
	}

	/** How good it is: one of the difficulties, or a level of its own (a named opponent's). */
	setDifficulty(difficulty: Difficulty | AiLevel): void {
		this.level = this.showing ? AI_SHOWCASE : typeof difficulty === "string" ? AI_LEVELS[difficulty] : difficulty;
	}

	get showcase(): boolean {
		return this.showing;
	}

	/** Showing off, or not (see AI_SHOWCASE). */
	set showcase(on: boolean) {
		if (on === this.showing) return;
		this.showing = on;
		if (on) this.level = AI_SHOWCASE;
	}

	/** What it has shown so far: the strings played to their end, and the rest of the set pieces. */
	get shownSoFar(): readonly string[] {
		return [...this.everShown];
	}

	/**
	 * What it has still to show, of everything on its list: every string
	 * played to its end, every set piece, every way of finishing a grab, the
	 * super hurl, and a tear through the air.
	 */
	get showcaseLeft(): string[] {
		const list = [
			...this.strings.whole.map((p) => p.inputs),
			...this.pieces,
			...SHOW_FINISHES,
			"finish:superHurl",
			"tear:air",
			"wallRun",
			"plummet",
			"springboard",
			"flip",
			"roll",
			"parry",
			"burst",
		];
		return list.filter((k) => !this.everShown.has(k) && !this.nowhere.has(k));
	}

	/** Carry on from what another has already shown (the same fighter, in the round before). */
	resume(shown: readonly string[], grabs = 0, aerials = 0): void {
		for (const k of shown) {
			this.shown.add(k);
			this.everShown.add(k);
		}
		this.grabsShown = grabs;
		this.aerialsShown = aerials;
	}

	/** How many grabs and aerial routines it has gone for (to hand on, with `shownSoFar`). */
	get turnsTaken(): readonly [number, number] {
		return [this.grabsShown, this.aerialsShown];
	}

	/** The strings its fighter can play (only its own hero's, of the heroes' own moves). */
	get strings(): StringPools {
		return stringsFor(this.moveset);
	}

	/** What there is of the set pieces for its hero to show. */
	get pieces(): readonly string[] {
		const all: readonly string[] = this.hops ? SHOW_PIECES_HOPS : SHOW_PIECES;
		return this.nowhere.size > 0 ? all.filter((k) => !this.nowhere.has(k)) : all;
	}

	/** How far its hero's way in reaches, and so how far off it likes to stand (see WAY_IN). */
	get wayIn(): (typeof WAY_IN)[Moveset] {
		return WAY_IN[this.moveset];
	}

	think(self: Readonly<FighterState>, other: Readonly<FighterState>, props?: Readonly<Props>): InputFrame {
		return mindFires(this, self, this.carryOn(self, other, props));
	}

	/** What it does this tick, but for minding where it puts its feet. */
	carryOn(self: Readonly<FighterState>, other: Readonly<FighterState>, props?: Readonly<Props>): InputFrame {
		this.tick++;
		this.moveset = self.def.moveset;
		this.theirs = other.def.moveset;
		this.hops = self.def.airJump === true;
		this.armoured = self.def.armour === true;
		this.sight.record(this.tick, other);
		if (this.tick % 90 === 0) this.delay = this.rng.int(this.level.reaction[0], this.level.reaction[1]);
		const seen = this.sight.ago(this.delay);
		this.lastSeen = seen;
		this.habits.observe(seen);
		this.hands.throwChance = 0.04 + 0.06 * this.level.aggression;
		const away = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) || 1;
		const pace = seen.vel.x * (self.pos.x - seen.pos.x) + seen.vel.z * (self.pos.z - seen.pos.z);
		this.hands.rushed = pace / away > RUSHED;
		this.hands.busyThem = BUSY.has(seen.kind);
		this.hands.slipping = seen.kind === "dodge" || seen.kind === "roll" || seen.kind === "recover";

		const doing = self.action.kind;
		if (doing === "throwProp" || doing === "swing" || doing === "punt") this.threwAt = this.tick;
		if (doing === "swing" && self.action.landed) this.brokeOver = true;
		// (She has them in front of her, and it was she who brought them there.)
		if (doing === "lash" && self.action.landed) this.brokeOver = other.action.thrownOff === true;
		noteFinish(this, self);
		if (self.super < this.hadMeter - 0.1) this.saving = this.rng.chance(METER.save);
		this.hadMeter = self.super;
		if (self.action.kind === "attack" && self.action.move) this.thrown.add(self.action.move);
		// (Showing off: a string counts once its last move is on its way. With next to nothing of its own left to show,
		// it eases off, so the other has the room to show theirs.)
		if (this.showing) {
			noteShown(this, self);
			if (this.tick % 30 === 0) {
				this.level = this.showcaseLeft.length <= SHOW_FEW.ease ? AI_SHOWN_ALL : AI_SHOWCASE;
				for (const k of ONLY) {
					if (props && this.hands.nearestLiftable(self, props, 99, false, null, ONLY_WITH[k]) >= 0)
						this.nowhere.delete(k);
					else this.nowhere.add(k);
				}
			}
		}
		const breakOut = this.hands.escape(self, this.level.breakGrab);
		if (breakOut) {
			this.reset();
			return breakOut;
		}
		if (self.koed || other.koed) return NEUTRAL;
		const kind = self.action.kind;
		if (kind === "free" && KNOCKED.has(this.wasDoing)) this.freedAt = this.tick;
		if (isOwnPower(this.wasDoing) && (KNOCKED.has(kind) || kind === "launched")) this.spoilt++;
		else if (isOwnPower(kind) && self.action.connected) this.spoilt = 0;
		const flipped = kind === "free" && this.wasDoing === "recover";
		const broke = this.brokeOver && kind === "free";
		if (kind !== "swing" && kind !== "lash") this.brokeOver = false;
		this.wasDoing = kind;
		if (kind === "guard" && self.action.connected) this.parriedAt = this.tick;
		// (A blow either of them is still feeling: it needs no seeing.)
		if (self.hitStop > 0 || KNOCKED.has(kind) || (kind === "attack" && self.action.connected)) this.heatAt = this.tick;

		// Knocked about: what it can do about that.
		const back = getBack(this, self, other);
		if (back) return back;
		// The last of their string blocked, and they've still to get over it: into them.
		if (kind === "blockstun") feelOnGuard(this, self, other, seen);
		else if (this.answerIn > 0) {
			const answer = answerBlocked(this, self, other, seen);
			if (answer) return answer;
		} else if (this.through) {
			this.through = false;
			const through = comeThrough(this, self, other, seen, 1);
			if (through) return through;
		}
		const out = this.leaving ? leaveGuard(this, self) : null;
		if (out) return out;

		if (self.action.clashed) afterClash(this, self, seen);

		// Something coming at us? Reacting to it comes first.
		spotThreat(this, self, other, seen, props);
		if (this.defence) {
			const input = defend(this, self, other, seen);
			// (Crouched for a jump, waiting its moment: it stays crouched. Let go, it was up in the air when the moment came.)
			return input.buttons === 0 && self.jumpCharge > 0 ? { ...input, buttons: Button.Jump } : input;
		}

		// Something burning nearby is about to blow up: get clear of it first.
		const clear = props ? clearOfFire(this, self, props) : null;
		if (clear) return clear;

		const aimed = aimThrow(this, self);
		if (aimed) return aimed;
		const chasing = chaseUp(this, self, other);
		if (chasing) return chasing;
		const pursuing = pursue(this, self, other);
		if (pursuing) return pursuing;
		if (this.aerial) return aerialStep(this, self, other);
		// Something broken over them, or a scarf round them, and they're left reeling: straight in with a string.
		if (broke && other.grounded && this.rng.chance(this.level.comboFinish)) {
			this.intent = null;
			startFrom(this, self, this.strings.ground, false);
			return this.hands.play(self, other, props) ?? NEUTRAL;
		}
		// Out of a flip and upright in the air: down at them with something, as often as it's inclined to.
		if (flipped && !self.grounded && this.rng.chance(0.3 + 0.5 * this.level.aggression)) {
			airString(this, this.strings.air, 0);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		const dropping =
			dropOn(this, self, other, seen) ??
			hopOver(this, self, seen) ??
			hopAfter(this, self, other) ??
			downAfter(this, self, other, props);
		if (dropping) return dropping;

		mountUp(this, self);
		afterClinch(this, self, seen);
		if (this.waitingAt >= 0 && nowUp(this, self, seen)) this.hands.cancel();
		const quicker = this.hands.crouching ? thinkBetter(this, self, other, seen, props) : null;
		if (quicker) return quicker;
		const playing = this.hands.play(self, other, props);
		if (playing) return playing;

		// They're well above or below: go up after them, or glide down to them.
		const level = changeLevel(this, self, other, seen);
		if (level) return level;

		if (self.action.kind === "getup") return wakeUp(this, self, other, seen);
		if (this.rising && this.tick < this.rising.until) return risingStep(this, self, other, seen);
		this.rising = null;
		if (self.action.kind === "blockstun") return behindGuard(this, self, other);
		if (self.action.kind === "guard") {
			// Parried them: punish the daze.
			if (self.action.connected) return punishParry(this, self, other);
			if (this.intent?.kind !== "guard") {
				this.note = "unguard";
				return this.tick < this.guardTill ? makeInput(0, 0, Button.Block) : NEUTRAL;
			}
		}
		if (self.action.kind === "knockdown") return quickRise(this, self);
		// The dodge a sprint starts with: Dodge stays held through it (let go, it would be pressed again
		// after, and that's another dodge), so it comes out of it running.
		if (self.action.kind === "dodge" && this.sprintedAt === this.tick - 1) {
			this.sprintedAt = this.tick;
			const dx = seen.pos.x - self.pos.x;
			const dz = seen.pos.z - self.pos.z;
			const d = maths.hypot(dx, dz) || 1;
			return makeInput(dx / d, dz / d, Button.Dodge);
		}
		if (self.action.kind !== "free" && self.action.kind !== "guard") {
			this.note = self.action.kind;
			return NEUTRAL;
		}
		return openPlay(this, self, other, seen, props);
	}

	reset(): void {
		this.hands.cancel();
		this.defence = null;
		this.intent = null;
		this.aerial = null;
		this.guardTill = -1;
		this.answerIn = 0;
		this.leaving = null;
	}

	/** The fight's own tick, and whether the super meter's always full in it. */
	get now(): number {
		return this.world?.tick ?? this.tick;
	}

	get freeSuper(): boolean {
		return this.world?.rules?.freeSuper === true;
	}

	/** How far it will go round something light to kick it at them: a step or two, but to show it, a good way. */
	get kickReach(): number {
		return this.showcase && !this.everShown.has("punt") ? this.fetchReach : KICK_WALK;
	}

	/** How far off it looks for something to throw. */
	get fetchReach(): number {
		return this.level.signature?.reach ?? 9;
	}

	/** How much less it fancies its own power for having been hit out of it (1: not at all). In a show it hasn't the time to mind. */
	get wary(): number {
		return this.showcase ? 1 : maths.pow(OWN_SPOILT, this.spoilt);
	}

	/** Showing off: is there a way of finishing a grab that hasn't been seen at all yet? */
	get finishDue(): boolean {
		return SHOW_FINISHES.some((x) => !this.everShown.has(x));
	}

	/** Showing off: is there a running string it has still to play to its end (this time round)? */
	get runUnplayed(): boolean {
		return this.strings.run.some((p) => wholeStrings(this, p) && !this.shown.has(p.inputs));
	}
}
