import { AI_RANGE, CLAP_ALOFT, HOP_AGAIN, LET_FLY, WITH_COVER } from "../../content/ai";
import { units } from "../../content/damage";
import { bodyScale, type Moveset } from "../../content/fighters";
import { AIR_JUMP, DASH, DUCK, FLOW, MOBILITY, SPRINGBOARD, SPRINT } from "../../content/flow";
import { DRIVE, GRAB, isOwnFinish, LEG_SMASH, PLUMMET } from "../../content/grabs";
import { type ComboPath, comboPaths, followsOf, MOVES, type MoveDef, type MoveId, STARTERS } from "../../content/moves";
import { GATHER, isOwnPower } from "../../content/power";
import { canLift, onTheArm, PROP_SPECS, type PropSpec, PUNT, THROW } from "../../content/props";
import { swingOf, swingReach } from "../../content/swings";
import * as maths from "../../maths";
import { canDash, canJumpAgain, lyingOpen, MAX_AIR_MOVES } from "../combat";
import type { Crowd } from "../crowd";
import type { Destruction } from "../destruction";
import { type FighterState, runUp } from "../fighter";
import type { Fires } from "../fires";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Props } from "../props";
import type { Rng } from "../rng";
import { DT } from "../time";
import type { Vec3 } from "../vec";

/** What an AI can find out about the place: how far the nearest solid thing is along a line. */
export interface Surroundings {
	/** The fight's own tick (for what a fighter's state says in ticks: when it can tear through again). */
	readonly tick?: number;
	solidAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number;
	/** The same, counting only building walls that can still be smashed through. */
	buildingAlong?(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number;
	/** And the first thing worth throwing someone into, if nothing's in the way of it (see THROW_ONTO). */
	ontoAlong?(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number;
	/** The fight's rules, as far as they change what a fighter can pay for, or has to keep clear of. */
	readonly rules?: { readonly freeSuper?: boolean; readonly harmlessFire?: boolean };
	/** What's burning in the street (see `Fires`). */
	readonly fires?: Readonly<Fires>;
	/** The people about, and any shades to be called up (see `Crowd.summon`). */
	readonly crowd?: Crowd | null;
	/** Put someone knocked out back on their feet (see `Sim.revive`). */
	revive?(who: 0 | 1): void;
	/** Bring the next one in, in the place of someone knocked out (see `Sim.enter`). */
	enter?(who: 0 | 1): boolean;
	/** The buildings, as they stand; and the block they're in (for the way through them: see `Ways`). */
	readonly destruction?: Destruction | null;
	readonly arena?: { readonly halfSize: number };
}

interface Press {
	button: number;
	stick: "neutral" | "toward" | "back";
	/** A grab finish: only press it once holding someone. */
	finish?: boolean;
	/** Only press it if the press before it hit (not blocked or missed). */
	confirm?: boolean;
	/** The first press of a string. */
	first?: boolean;
	/** A running strike: sprint at them first, and press it with the run behind it (see `runIn`). */
	run?: boolean;
	/** Springboard: Jump off the one the strike before it hit (only if it hit, in the air), for one more. */
	spring?: boolean;
	/** In the air: wait to press it until they're in its reach (see `airReach`); give it up on landing. */
	near?: boolean;
	/** On the ground beside someone lying open: walk to where it reaches them first (see `besideStep`). */
	beside?: boolean;
	/** On top of them after a pounce: pressed once it's there (see `mountStep`). */
	mount?: boolean;
	/** Done off a dash: dash in at them first, and press it on the way (see `dashStep`). */
	dash?: boolean;
	/** A grab finish pressed with the stick this way (a Wall Drive goes where the stick points). */
	aim?: { x: number; z: number };
	/** The strike it's meant to start. */
	move?: MoveId;
}

/** What comes after a springboard: an air string, or an air grab. */
export type SpringThen = ComboPath | "grab";

/**
 * Getting off the ground for something done there (see `takeOff`): a jump
 * (or a run at a building's wall and up it), and once in place, the press.
 */
interface Sky {
	t: number;
	/** What it's for: an air string, a glide's, a wall's, one over someone lying down, an air grab, or its hero's own power. */
	then: "air" | "glide" | "wall" | "downed" | "grab" | "clap";
	/** That power: held for so many ticks. */
	hold: number;
	path: ComboPath | null;
	keep: number;
	confirm: boolean;
	spring: SpringThen | null;
	/** Ticks to crouch charging the jump (0: it's already on its way up, or up). */
	crouch: number;
	/** Crouch and rise without coming their way (to glide in from where it is). */
	still: boolean;
	/** The way to the wall it runs up (along the ground), ticks to climb before the press, and ticks climbed. */
	wall: { x: number; z: number } | null;
	climb: number;
	climbed: number;
	leapt: boolean;
	/** For whoever has a second jump: that one goes over their head, and what it's for waits till they're past it. */
	over: boolean;
	/** The way it went over them, once it has. */
	past: { x: number; z: number } | null;
}

/** The strings a fighter with a set of moves can play, by where they're started (see `stringsFor`). */
export interface StringPools {
	ground: readonly ComboPath[];
	air: readonly ComboPath[];
	run: readonly ComboPath[];
	/** Started in a glide, on a wall, and in the air over someone lying down. */
	glide: readonly ComboPath[];
	wall: readonly ComboPath[];
	downed: readonly ComboPath[];
	/** Started on the ground beside someone lying open, and on top of them after a pounce. */
	floor: readonly ComboPath[];
	mount: readonly ComboPath[];
	/** The whole strings among them: nothing of theirs follows the last move (not just the start of a longer one). */
	whole: readonly ComboPath[];
}

const POOLS = new Map<Moveset, StringPools>();

/** Every string a fighter with this set of moves can play, split by where it's started. Worked out once a set. */
export function stringsFor(set: Moveset): StringPools {
	let pools = POOLS.get(set);
	if (!pools) {
		const all = comboPaths(set);
		pools = {
			ground: all.filter((p) => p.context === "ground"),
			air: all.filter((p) => p.context === "air"),
			run: all.filter((p) => p.context === "run"),
			glide: all.filter((p) => p.context === "glide"),
			wall: all.filter((p) => p.context === "wall"),
			downed: all.filter((p) => p.context === "downed"),
			floor: all.filter((p) => p.context === "floor"),
			mount: all.filter((p) => p.context === "mount"),
			whole: all.filter((p) => isWhole(p, set)),
		};
		POOLS.set(set, pools);
	}
	return pools;
}

/**
 * How far round it something would hurt whoever threw it, going off on what it hit: a drum of fuel always does, a car once
 * there's hardly anything left of it (0: nothing to fear).
 */
function blastOf(props: Readonly<Props>, i: number): number {
	const { explodes, bursts } = PROP_SPECS[props.kind(i)];
	return explodes && (bursts || props.health(i) < units(TOUCHY)) ? explodes.radius : 0;
}

/** Are they lying there, or only just getting up? */
function lying(them: Readonly<FighterState>): boolean {
	return them.action.kind === "knockdown" || them.action.kind === "getup";
}

/** Find a string by its inputs among those this set of moves can play. */
export function stringNamed(set: Moveset, inputs: string): ComboPath | undefined {
	return comboPaths(set).find((p) => p.inputs === inputs);
}

/** Is this the whole of a string, for a fighter with this set of moves (nothing they have follows its last move)? */
export function isWhole(p: ComboPath, set: Moveset): boolean {
	return followsOf(set, p.moves[p.moves.length - 1] as MoveId).length === 0;
}

/**
 * Sprinting in for a running strike: from this far off or more, straight at them (there's room for the run to
 * count before it gets there, even with them coming on).
 */
export const RUN_FROM = AI_RANGE.sprint + 1;
/** Nearer than that, it runs round them first, keeping about this far off until the run counts (see `runIn`)... */
const RUN_ROUND = 6;
/** ...and from no nearer than this does it start a run at all (Dodge pressed up close is just a dodge). */
export const RUN_NEAR = 4.5;
/** Ticks it carries something about, trying to get into range, before it throws it anyway. */
const CARRY_GIVE_UP = 600;
/** With them this near (metres), it throws what it's carrying at once, and doesn't wait for the right range. */
const CARRY_CLOSE = 3.4;
/** Going in to hit them with what it's carrying: for so long (ticks), and then it's thrown at them instead. */
const SWING_AFTER = 150;
/** A car with less than this left (units of X) is as good as a bomb: a swing or a throw could set it burning. */
const TOUCHY = 2.5;
/** One of those is thrown from this far outside its blast (metres), and backed off to there from anyone nearer. */
const OUTSIDE = 1.5;
/** Having one up from where it stands takes about this long (seconds), and whoever it's for comes in this fast meanwhile (m/s). */
const UP_IN = 0.3;
const COMING = 5;
/** It starts the swing from as near as this much of the furthest it could step in from. */
const SWING_FROM = 0.6;
/** Against someone on their way in, only what's round as soon as this (frames) is swung. */
const SWING_IN_TIME = 14;
/** Going round something to kick it at them: only for this short a walk (metres), and given up after so long (ticks, and for each metre of it). */
export const KICK_WALK = 4;
const KICK_AFTER = [40, 18] as const;
/**
 * How far off (metres, from the one holding) something solid can be for a Wall Drive to run the one held into it:
 * the run, and the one held ahead of them at arm's length.
 */
export const DRIVE_REACH = (DRIVE.speed * DRIVE.run) / 60 + GRAB.holdGap;
/** Ticks to get the run going and into reach before giving it up. */
const RUN_GIVE_UP = 150;
/** Ticks to get beside someone lying down (and for its own blow to be over) before giving up on a floor strike. */
const BESIDE_GIVE_UP = 45;
/**
 * Where to be for a floor strike (metres between centres, standard body): near enough that the blow comes down on
 * them, not so near it goes past them (see Gavel's and Pestle's hitboxes and lunges), and inside `FLOOR_REACH`.
 */
const BESIDE = { near: 0.75, far: 1.45 } as const;

/**
 * How near (metres between centres) to press a running strike: well inside
 * what it reaches, carried on by its own lunge through its startup and
 * active frames.
 */
export function runReach(move: MoveDef): number {
	const l = move.lunge;
	const travel = l ? (l.speed * Math.max(0, Math.min(l.to, move.startup + move.active) - l.from)) / 60 : 0;
	const hb = move.hitbox;
	const far = Math.max(hb.at[2], hb.to ? hb.to[2] : hb.at[2]);
	return (far + hb.radius + travel + 0.3) * 0.85;
}

/** Horizontal distance and height (theirs above ours) to the opponent. */
function apart(self: Readonly<FighterState>, other: Readonly<FighterState>) {
	const dx = other.pos.x - self.pos.x;
	const dz = other.pos.z - self.pos.z;
	return { dx, dz, across: maths.hypot(dx, dz), up: other.pos.y - self.pos.y };
}

/**
 * Gliding, with them ahead and in a swoop's reach: near enough for the dive
 * to get there before it's spent, and at an angle it aims at (see the
 * Stoop's `dive.angles`, with a margin).
 */
export function inSwoop(self: Readonly<FighterState>, other: Readonly<FighterState>): boolean {
	if (!self.gliding) return false;
	const { dx, dz, across, up } = apart(self, other);
	if (across < 1 || across > 5.2) return false;
	const ahead = (dx * maths.sin(self.facing) + dz * maths.cos(self.facing)) / across;
	// (Their middle, from the shoulder it leads with.)
	const below = (maths.atan2(-(up - 0.2), across) * 180) / Math.PI;
	return ahead > 0.85 && below > -25 && below < 45;
}

/** No higher over them than this, there's a swoop down at them from as far off as it reaches (metres). */
const SWOOP_FROM = 6;

/**
 * On the way up into a glide at them from `across` metres off: toward them (1), or back from them if they've come in
 * under it (a swoop needs them a few metres ahead by the time it's coming down, not below).
 */
function glideWay(across: number): number {
	return across > 4.5 ? 1 : across > 3.4 ? 0 : -1;
}

/** Going up to clap down at them from `across` metres off: after them (1), back from them (−1), or where it is (see CLAP_ALOFT). */
function clapWay(across: number): number {
	return across > CLAP_ALOFT.far ? 1 : across < CLAP_ALOFT.near ? -1 : 0;
}

/**
 * On a wall, with them behind (away from it) and within the reach of a kick
 * back off it, turning, and the dive at them that follows (see Ricochet).
 */
export function inRicochet(self: Readonly<FighterState>, other: Readonly<FighterState>): boolean {
	const w = self.wallRun;
	if (!w) return false;
	const { dx, dz, across, up } = apart(self, other);
	if (across < 1 || across > 6.5) return false;
	const behind = -(dx * w.x + dz * w.z) / across;
	return behind > 0.2 && up < 1.5 && -up < across * 2.5 + 1;
}

/** Over someone lying open (see `lyingOpen`), high enough and near enough to come down on them (see Millstone). */
export function overDowned(self: Readonly<FighterState>, other: Readonly<FighterState>): boolean {
	const { across, up } = apart(self, other);
	return lyingOpen(other) && !self.grounded && -up > 0.85 && across < 2.3;
}

/** Crouching for a strong stomp, it creeps no nearer than this (metres: out of the way of a quick blow). */
const HIGH_STOMP = 2.4;

/** Is there a dash to be had from here that gets to someone there, no more than `up` above or below (see `canDash`; it only carries so far)? */
export function dashTo(
	self: Readonly<FighterState>,
	at: Readonly<Vec3>,
	world?: Surroundings,
	up: number = DASH.level,
): boolean {
	if (maths.hypot(at.x - self.pos.x, at.z - self.pos.z) > DASH.most) return false;
	return canDash(self, at, world && ((from, x, z, max) => world.solidAlong(from, x, z, max)), up);
}

/** In the air, near enough an opponent in the air to catch them with an air grab pressed now (it reaches a few frames on). */
export function airGrabReach(self: Readonly<FighterState>, other: Readonly<FighterState>): boolean {
	if (self.grounded || other.grounded) return false;
	// Where they'll be, each to the other, as the hands come out.
	const t = (PLUMMET.startup + 1) / 60;
	const dx = other.pos.x - self.pos.x + (other.vel.x - self.vel.x) * t;
	const dz = other.pos.z - self.pos.z + (other.vel.z - self.vel.z) * t;
	const up = other.pos.y - self.pos.y + (other.vel.y - self.vel.y) * t;
	const s = bodyScale(self.def);
	return (
		maths.hypot(dx, dz) < self.def.radius + other.def.radius + PLUMMET.reach * s - 0.1 &&
		Math.abs(up) < PLUMMET.reachUp * s - 0.2
	);
}

/** In the air, within reach of an air strike. */
function airReach(self: Readonly<FighterState>, other: Readonly<FighterState>): boolean {
	const { across, up } = apart(self, other);
	return across < 2.2 && Math.abs(up) < 1.5;
}

/** Coming down fast from over their head: pressed now, does this strike land with it still up there, level with them? */
function inTime(self: Readonly<FighterState>, other: Readonly<FighterState>, move: MoveDef): boolean {
	const { across, up } = apart(self, other);
	const t = (move.startup + 1) / 60;
	return across < 2.2 && -up + (self.vel.y - other.vel.y) * t - (self.def.gravity * t * t) / 2 < 0.8;
}

/** Off the ground with the first jump nearly spent, and they're still well above, or well off: up again (whoever can). */
function hopsAgain(self: Readonly<FighterState>, other: Readonly<FighterState>): boolean {
	if (!canJumpAgain(self) || self.vel.y > HOP_AGAIN.rising) return false;
	const { across, up } = apart(self, other);
	return up > HOP_AGAIN.above || across > HOP_AGAIN.across;
}

/** The presses of a string. (Its name's first word, when it's where the string is started, isn't a button.) */
function presses(path: ComboPath, keep: number, confirm: boolean): Press[] {
	const run = path.context === "run";
	return path.inputs
		.replace(/^(air|run|glide|wall|downed|floor|mount) /, "")
		.split(" ")
		.slice(0, Math.max(1, keep))
		.map((token, i) => ({
			button: token.endsWith("P") ? Button.Punch : Button.Kick,
			stick: token.startsWith("→") ? "toward" : token.startsWith("←") ? "back" : "neutral",
			confirm: confirm && i > 0,
			first: i === 0,
			run: run && i === 0,
			beside: path.context === "floor" && i === 0,
			move: path.moves[i],
			mount: path.context === "mount" && i === 0,
		}));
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
	/** The strike the last press of a string was meant to start (null: none, or not a string's). */
	private meant: MoveId | null = null;
	/** Ticks spent on the start of the string: the run-up to a running strike, or waiting for a run to lapse. */
	private starting = 0;
	/** Running round them before coming in for a running strike: which way (0: straight at them). */
	private runSide = 0;
	/** Dodge has been tapped for a dash. */
	private tapped = false;
	/** Held only: the frame of being held on which to press grab and break free (-1: not decided). */
	private breakAt = -1;
	/** Ticks spent pressing grab at a fallen opponent's feet, or a prop (alternate press and release). */
	private tap = 0;
	/** The prop being fetched to throw (-1: none). */
	fetching = -1;
	/** Fetching it: it was in the middle of picking it up, and how many times it has had it slip out of its hands. */
	private lifted = false;
	private dropped = 0;
	private droppedOf = -1;
	/** Ticks it has been carrying what it holds without throwing it. */
	private carried = 0;
	/** How often it goes in to hit them with what it's picked up, if that can be swung; the rest of the time it's thrown. */
	swings = 0.5;
	/** With a manhole cover pulled up: how often it means to hold it up in front of itself, before it throws it. */
	covers: number = WITH_COVER.means;
	private meansToCover = false;
	/** How long it has been behind it (ticks; 0: it isn't), and whether that has stopped anything. */
	private behindIt = 0;
	private stopped = false;
	/** They were coming at it, as it last saw them (the AI's say): a swing with a long wind-up would never get round. */
	rushed = false;
	/** They were last seen in the middle of something they can't get out of: the moment to let fly at them. (Said by whoever has the hands, as `rushed` is.) */
	busyThem = false;
	/** They were last seen getting out of the way of something: no use swinging at them till they're done. (As `rushed` is.) */
	slipping = false;
	private meansToSwing = false;
	/** Something light lying loose that it's going to kick at them (-1: nothing), and ticks spent getting round to it. */
	private kicking = -1;
	private kickFor = 0;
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
	private stompPlan: {
		t: number;
		crouch: number;
		hold: number;
		held: number;
		short: number;
		high: boolean;
		again: boolean;
		/** Off something high: how far over them it's left till, if it isn't over them before (metres; 0: not off one). */
		low: number;
	} | null = null;
	/**
	 * A running strike is started (Dodge pressed for the sprint) only from
	 * further off than this: from nearer than `RUN_FROM`, it runs round them first.
	 */
	runNear = RUN_NEAR;
	/** Throwing what's held: chance per tick of letting fly once in range. */
	throwChance = 0.06;
	/**
	 * Asked as each strike of a string is about to be thrown: have they gone, so that it would be thrown at nobody?
	 * Then the rest of the string is let go of. (Whoever has the hands says, by what they have seen. None: never.)
	 */
	gone: ((self: Readonly<FighterState>, move: MoveId) => boolean) | null = null;
	/** Getting off the ground for something done there (see `takeOff`). */
	private sky: Sky | null = null;

	constructor(
		private readonly rng: Rng,
		private readonly world?: Surroundings,
	) {}

	/** Busy with a plan (a string, a charge, a stomp, something in the air, or fetching something). */
	get busy(): boolean {
		return (
			this.queue.length > 0 ||
			this.rest > 0 ||
			this.charge !== null ||
			this.stompPlan !== null ||
			this.sky !== null ||
			this.kicking >= 0
		);
	}

	get stomping(): boolean {
		return this.stompPlan !== null;
	}

	/** Only crouched for a stomp as yet: any other press now, and it's that instead. */
	get crouching(): boolean {
		return this.stompPlan !== null && this.stompPlan.t < this.stompPlan.crouch;
	}

	/** Drop whatever plan is under way. */
	cancel(): void {
		this.queue = [];
		this.rest = 0;
		this.charge = null;
		this.stompPlan = null;
		this.sky = null;
		this.fetching = -1;
		this.kicking = -1;
		this.pressedDuring = null;
		this.walkedFrom.ticks = 0;
		this.detour = 0;
		this.starting = 0;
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
		return maths.hypot(self.pos.x - w.x, self.pos.z - w.z) < 0.25;
	}

	/**
	 * Play a string. `keep` presses of it are made (the rest are dropped, as a
	 * less practised player would); with `confirm`, each press after the
	 * first is only made if the one before it hit. A running string ("run
	 * P P") starts with a sprint at them (see `runIn`).
	 */
	string(path: ComboPath, keep = Number.POSITIVE_INFINITY, confirm = false, spring: SpringThen | null = null): void {
		this.queue = presses(path, keep, confirm);
		this.meant = null;
		// Off the ground, and it lands: up off them (see SPRINGBOARD), and something more on the way down.
		if (spring && path.context !== "ground" && path.context !== "run") {
			this.queue.push({ button: Button.Jump, stick: "neutral", spring: true });
			if (spring === "grab") this.queue.push({ button: Button.Grab, stick: "neutral", near: true });
			else
				this.queue.push(...presses(spring, Number.POSITIVE_INFINITY, confirm).map((p, i) => ({ ...p, near: i === 0 })));
		}
		this.starting = 0;
	}

	/**
	 * What was just set (a string, a grab) is done off a dash: in at them
	 * first (see DASH), the press made on the way, to come out as it gets there.
	 */
	dashIn(): void {
		const first = this.queue[0];
		if (first) first.dash = true;
		this.tapped = false;
	}

	/**
	 * And after what's under way, a string (a floor strike after a takedown;
	 * a string on someone a headbutt has dazed): pressed once it's over.
	 */
	andThen(path: ComboPath, keep = Number.POSITIVE_INFINITY, confirm = false): void {
		this.queue.push(...presses(path, keep, confirm));
	}

	/**
	 * In the middle of a string: on with it, by these buttons for these moves (whatever was still to come of it is
	 * off). With `confirm`, each after the first only if the one before it hit.
	 */
	carryOn(steps: readonly { button: number; move: MoveId }[], confirm = false): void {
		this.queue = steps.map(({ button, move }, i) => ({ button, move, stick: "neutral", confirm: confirm && i > 0 }));
		this.meant = null;
		this.starting = 0;
	}

	/**
	 * Something done off the ground: an air string (`path` in the "air"
	 * context), a swoop out of a glide ("glide"), a kick off a building's
	 * wall ("wall"), a drop onto someone lying down ("downed"), or with
	 * `grab`, an air grab, or with `clap`, its hero's own power held for so
	 * many ticks (for one that can be done up there). It crouches `crouch` ticks and jumps their way
	 * (`still`: straight up), or with `wall`, runs that way to a wall, hops
	 * onto it and runs up it `climb` ticks; then waits until they're where
	 * that can reach them, and presses it. (With `crouch` 0 it's already on
	 * its way up, or up.) With `over`, whoever has a second jump goes over
	 * their head with it first, to the far side of them. Given up on landing,
	 * or if knocked out of it.
	 */
	takeOff(o: {
		path?: ComboPath;
		grab?: boolean;
		clap?: number;
		crouch?: number;
		still?: boolean;
		wall?: { x: number; z: number } | null;
		climb?: number;
		keep?: number;
		confirm?: boolean;
		spring?: SpringThen | null;
		over?: boolean;
	}): void {
		this.cancel();
		const c = o.path?.context;
		const own = o.clap !== undefined ? "clap" : null;
		const then = own ?? (o.grab || !o.path ? "grab" : c === "glide" || c === "wall" || c === "downed" ? c : "air");
		this.sky = {
			t: 0,
			then,
			hold: o.clap ?? 0,
			path: o.path ?? null,
			keep: o.keep ?? Number.POSITIVE_INFINITY,
			confirm: o.confirm ?? false,
			spring: o.spring ?? null,
			crouch: o.crouch ?? 0,
			still: o.still ?? false,
			wall: then === "wall" ? (o.wall ?? null) : null,
			climb: o.climb ?? 10,
			climbed: 0,
			leapt: false,
			over: o.over ?? false,
			past: null,
		};
	}

	/**
	 * The nearest building wall within `within` metres with nothing else in
	 * the way of getting to it, looking eight ways round from `toward`
	 * (radians): the way to it, and how far. Null without one (or without a
	 * way of telling).
	 */
	findWall(self: Readonly<FighterState>, toward: number, within = 7): { x: number; z: number; d: number } | null {
		const world = this.world;
		if (!world?.buildingAlong) return null;
		let best: { x: number; z: number; d: number } | null = null;
		for (let k = 0; k < 8; k++) {
			const way = toward + (k * Math.PI) / 4;
			const x = maths.sin(way);
			const z = maths.cos(way);
			const d = world.buildingAlong(self.pos, x, z, within);
			if (d < (best?.d ?? within) && world.solidAlong(self.pos, x, z, within) >= d - 0.3) best = { x, z, d };
		}
		return best;
	}

	/**
	 * Grab, then finish: a throw (Punch), a takedown (Kick), a hurl (Grab),
	 * the super hurl (Jump, with the meter full), a headbutt (Tear), knees
	 * (Clap), or a Wall Drive (Dodge), pressed with the stick toward `aim`
	 * if given (it goes where the stick points).
	 */
	grab(finish: number, aim?: { x: number; z: number }): void {
		this.queue = [
			{ button: Button.Grab, stick: "neutral" },
			aim
				? { button: finish, stick: "neutral", finish: true, aim }
				: { button: finish, stick: "neutral", finish: true },
		];
	}

	/** The grab finish it means to press (once holding someone), if that's what it's about: its button, and where to aim it. */
	get finishing(): { button: number; aim?: { x: number; z: number } } | null {
		const next = this.queue.find((p) => p.finish);
		return next ? { button: next.button, aim: next.aim } : null;
	}

	/** Aim the grab finish it means to press another way (a Wall Drive: at what's nearest, now it has hold of them). */
	aimFinish(aim: { x: number; z: number }): void {
		const next = this.queue.find((p) => p.finish);
		if (next) next.aim = aim;
	}

	/** Hold an attack button this many ticks to charge it (or Clap, for the hero's own power); with `walk`, creep toward them meanwhile. */
	chargeUp(button: number, ticks: number, walk = false): void {
		this.charge = { button, ticks, walk };
	}

	/**
	 * Crouch-charge a jump for `crouch` ticks, leap at them, and hold the stomp
	 * `hold` ticks. With `short`, come down that far short of them (someone lying
	 * down is caught by the shockwave without being stood on). With `high`, it's a strong one that's wanted (see
	 * STOMP.pop): the jump from out of their reach, and to the top of it before the stomp, over them or not. With
	 * `again`, whoever has a second jump goes up on that first.
	 */
	stomp(crouch: number, hold: number, short = 0, high = false, again = false): void {
		this.stompPlan = { t: 0, crouch, hold, held: -1, short, high, again, low: 0 };
	}

	/** A stomp off something high: off it at them, and the stomp once it's over them, or no more than so far (metres) above. */
	stompFrom(crouch: number, hold: number, low: number): void {
		this.stompPlan = { t: 0, crouch, hold, held: -1, short: 0, high: false, again: false, low };
	}

	/**
	 * Carry on with the plan under way. Returns null when there is none (or
	 * it just ended) and the caller should decide what to do.
	 */
	play(self: Readonly<FighterState>, other: Readonly<FighterState>, props?: Readonly<Props>): InputFrame | null {
		const carried = this.carrying(self, other, props);
		if (carried) return carried;
		const kicked = this.kickStep(self, other, props);
		if (kicked) return kicked;
		if (this.charge) return this.charging(self, other);
		if (this.stompPlan) return this.stompStep(self, other);
		if (this.sky) return this.skyStep(self, other);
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

	/**
	 * The nearest prop it could lift within `within` metres (-1: none). `toSwing`: and one to hit them with, not to throw.
	 * `them`: where they are, if they're free to come at it meanwhile (nothing then that would blow up on both of them).
	 * `only`: of these kinds.
	 */
	nearestLiftable(
		self: Readonly<FighterState>,
		props: Readonly<Props>,
		within: number,
		toSwing = false,
		them: Readonly<Vec3> | null = null,
		only: ((spec: Readonly<PropSpec>) => boolean) | null = null,
	): number {
		let best = -1;
		let bestD = within;
		for (let i = 0; i < props.count; i++) {
			if (i === this.outOfReach || !props.loose(i) || !canLift(props.kind(i), self.def)) continue;
			// Something that blows up is worth going further for.
			// (And a bystander, who'll run, less far.)
			const kind = props.kind(i);
			if (only && !only(PROP_SPECS[kind])) continue;
			if (toSwing && (!swingOf(kind) || PROP_SPECS[kind].bursts)) continue;
			const off = props.distanceTo(i, self.pos);
			// (But not with them on top of it by the time it's up: it would only be put down again.)
			const blast = blastOf(props, i);
			if (them && blast > 0) {
				const p = props.position(i);
				const far = maths.hypot(them.x - p.x, them.z - p.z) - COMING * (off / self.def.runSpeed + UP_IN);
				if (far < blast + OUTSIDE) continue;
			}
			const d = off * (PROP_SPECS[kind].explodes ? 0.6 : kind === "person" ? 1.5 : 1);
			if (d < bestD) {
				best = i;
				bestD = d;
			}
		}
		return best;
	}

	/**
	 * Something light lying loose, a step or two from where a kick would send it at them (see PUNT; -1: nothing).
	 * `them` is where they are, or were when last seen.
	 */
	nearestKickable(
		self: Readonly<FighterState>,
		them: Readonly<Vec3>,
		props: Readonly<Props>,
		within = KICK_WALK,
	): number {
		if (maths.hypot(them.x - self.pos.x, them.z - self.pos.z) < PUNT.clearOf + 1.2) return -1;
		let best = -1;
		let bestD = within;
		for (let i = 0; i < props.count; i++) {
			if (i === this.outOfReach || !props.kickable(i)) continue;
			// (Not one that would blow up in its own face.)
			const p = props.position(i);
			const blast = PROP_SPECS[props.kind(i)].explodes?.radius ?? 0;
			if (maths.hypot(them.x - p.x, them.z - p.z) < Math.max(PUNT.clearOf, blast + 1.5)) continue;
			const at = this.kickFrom(self, them, props, i);
			const d = maths.hypot(at.x - self.pos.x, at.z - self.pos.z);
			if (d < bestD) {
				best = i;
				bestD = d;
			}
		}
		return best;
	}

	/** Go round that and kick it at them. */
	kickAt(prop: number): void {
		this.cancel();
		this.kicking = prop;
		this.kickFor = 0;
	}

	/** Where to stand to kick that at them: on the far side of it. */
	private kickFrom(
		self: Readonly<FighterState>,
		them: Readonly<Vec3>,
		props: Readonly<Props>,
		i: number,
	): { x: number; z: number } {
		const p = props.position(i);
		const dx = them.x - p.x;
		const dz = them.z - p.z;
		const d = maths.hypot(dx, dz) || 1;
		const out = Math.max(props.half(i).x, props.half(i).z) + self.def.radius + PUNT.reach * 0.5;
		return { x: p.x - (dx / d) * out, z: p.z - (dz / d) * out };
	}

	/** Kicking something at them: round to behind it, and through it. Null when not busy with that. */
	private kickStep(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		props?: Readonly<Props>,
	): InputFrame | null {
		const i = this.kicking;
		if (i < 0) return null;
		const k = self.action.kind;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = maths.hypot(dx, dz) || 1;
		if (!props || k !== "free" || !self.grounded || !props.kickable(i) || dist < PUNT.clearOf) {
			this.kicking = -1;
			return null;
		}
		const p = props.position(i);
		const px = p.x - self.pos.x;
		const pz = p.z - self.pos.z;
		const near = props.distanceTo(i, { x: self.pos.x, y: self.pos.y + 0.3, z: self.pos.z });
		// (Behind it, near enough, and it's in line with them: a little more so than the kick asks.)
		const line = (px * dx + pz * dz) / ((maths.hypot(px, pz) || 1) * dist);
		if (near < self.def.radius + PUNT.reach * 0.8 && line > Math.min(0.92, PUNT.toward + 0.35)) {
			this.kicking = -1;
			return makeInput(0, 0, Button.Kick);
		}
		const at = this.kickFrom(self, other.pos, props, i);
		let wx = at.x - self.pos.x;
		let wz = at.z - self.pos.z;
		if (this.kickFor === 0) this.kickFor = KICK_AFTER[0] + Math.round(KICK_AFTER[1] * maths.hypot(wx, wz));
		if (--this.kickFor <= 0 || this.gotNowhere(self)) {
			this.outOfReach = i;
			this.kicking = -1;
			return null;
		}
		// (On their side of it: round it, not into it.)
		if (line < 0 && near < self.def.radius + 0.5) {
			const side = px * dz - pz * dx > 0 ? 1 : -1;
			wx += -pz * side * 1.5;
			wz += px * side * 1.5;
		}
		const w = maths.hypot(wx, wz) || 1;
		return makeInput(wx / w, wz / w, 0);
	}

	/**
	 * Throwing things: walk to the prop being fetched and lift it; with one
	 * overhead, go in and hit them with it, or get to a good range and let fly.
	 * Null when not busy with that.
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
		const dist = maths.hypot(dx, dz) || 1;
		if (k === "lift" || k === "throwProp" || k === "swing" || k === "punt") {
			if (k === "lift") this.lifted = true;
			this.carried = 0;
			return NEUTRAL;
		}
		// Behind a cover it has put up: till it has stopped something, or for long enough. Then they get it.
		if ((k === "guard" || k === "blockstun") && this.behindIt > 0 && onTheArm(self.holdingKind)) {
			if (k === "blockstun") this.stopped = true;
			const theirs = this.busyThem && dist < WITH_COVER.from;
			const enough = k === "guard" && (this.stopped ? !theirs : ++this.behindIt > WITH_COVER.most);
			if (!enough) return makeInput(0, 0, Button.Block);
			this.behindIt = 0;
			return makeInput(0, 0, Button.Kick);
		}
		if (k === "carry") {
			this.fetching = -1;
			this.outOfReach = -1;
			this.lifted = false;
			this.dropped = 0;
			// Carried long enough without getting into range (they're somewhere it can't get to): let fly anyway.
			// (Every other tick, so that each is a fresh press.)
			const press = (button: number) => makeInput(0, 0, this.carried % 2 === 0 ? button : 0);
			const kind = self.holding >= 0 ? props.kind(self.holding) : null;
			const swing = kind && swingOf(kind);
			if (this.carried === 0) {
				this.meansToSwing = !!swing && this.rng.chance(this.swings);
				this.meansToCover = onTheArm(kind) && this.rng.chance(this.covers);
				this.behindIt = 0;
			}
			if (this.meansToCover) {
				if (dist < WITH_COVER.from && !lying(other)) {
					this.meansToCover = false;
					this.stopped = false;
					this.behindIt = 1;
					return makeInput(0, 0, Button.Block);
				}
				// (In to where they'd come at it.)
				if (this.carried < WITH_COVER.bored && !this.gotNowhere(self)) {
					this.carried++;
					return makeInput(dx / dist, dz / dist, 0);
				}
				this.meansToCover = false;
			}
			// (Showing off, with a swing still to be seen: nothing else will do.)
			const only = this.meansToSwing && this.swings >= 1;
			if (++this.carried > CARRY_GIVE_UP) return press(Button.Kick);
			// Get into range, then let fly: from outside the blast, if it's going to blow up. (A drum of fuel does, on
			// whatever it meets; a car or a van only once there's hardly anything left of it.)
			const spec = kind ? PROP_SPECS[kind] : null;
			const blast = kind ? blastOf(props, self.holding) : 0;
			const touchy = blast > 0;
			// They're where it would reach them, or near enough to step in: round (or down) it comes. Not at someone
			// lying there, though: when they're up.
			const down = lying(other);
			if (kind && swing && Math.abs(other.pos.y - self.pos.y) < 0.8) {
				const steps = FLOW.stepInSpeed * swing.startup * DT * SWING_FROM;
				const reach = swingReach(kind, bodyScale(self.def), other.def.radius) + steps;
				// (With them on their way in, something heavy leaves its hands sooner than it comes down. And what's touchy is
				// only ever thrown.)
				if (dist < reach && !touchy) {
					if (this.slipping && dist > reach - steps) return NEUTRAL;
					const swung = this.meansToSwing && (only || !this.rushed || swing.startup <= SWING_IN_TIME);
					return down ? NEUTRAL : press(swung ? Button.Punch : Button.Kick);
				}
			}
			// They've come right up to it, and if it backed off they'd only keep up: at them with it from here, or
			// if that would blow up in both their faces, down with it and fight.
			if (!touchy && dist < CARRY_CLOSE && !down && !only) return press(Button.Kick);
			if (touchy && dist < THROW.clearOf + 0.4 && !down) return press(Button.Grab);
			if (touchy && dist < blast + OUTSIDE) return makeInput(-dx / dist, -dz / dist, 0);
			// (No further off than it gets to before they've had all day to see it coming: see LET_FLY.)
			const flies = spec ? spec.throwSpeed * (this.busyThem ? LET_FLY.caught : LET_FLY.within) : 0;
			const far = flies + (this.rushed ? LET_FLY.rushed : 0);
			if (dist > far || (this.meansToSwing && (only || this.carried < SWING_AFTER))) {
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
			// (Nor is anything thrown at someone lying there, but what goes off beside them.)
			if (down && !spec?.bursts) return NEUTRAL;
			const now = this.rushed ? 1 : this.throwChance * (this.busyThem ? LET_FLY.busy : 1);
			return this.rng.chance(now) ? makeInput(0, 0, Button.Kick) : NEUTRAL;
		}
		this.carried = 0;
		const i = this.fetching;
		if (i < 0) return null;
		// Picked up and out of its hands again before it was carrying it (a wall, a ceiling over it): after
		// a second time, it's not to be had from here.
		if (this.lifted) {
			this.lifted = false;
			if (this.droppedOf !== i) this.dropped = 0;
			this.droppedOf = i;
			if (++this.dropped >= 2) {
				this.outOfReach = i;
				this.fetching = -1;
				this.dropped = 0;
				return null;
			}
		}
		if (k !== "free" || !props.loose(i) || (dist < THROW.clearOf && other.action.kind !== "knockdown")) {
			this.fetching = -1;
			return null;
		}
		// Walk up to it, then pick it up (pressing grab on alternate ticks).
		const p = props.position(i);
		const px = p.x - self.pos.x;
		const pz = p.z - self.pos.z;
		const pd = maths.hypot(px, pz) || 1;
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
		const fx = other.pos.x + maths.sin(other.facing) * (LEG_SMASH.leg + 0.4);
		const fz = other.pos.z + maths.cos(other.facing) * (LEG_SMASH.leg + 0.4);
		const dx = fx - self.pos.x;
		const dz = fz - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		if (d > 0.35) return makeInput(dx / d, dz / d, 0);
		// There: grab (every other tick, so each is a fresh press).
		return makeInput(0, 0, this.tap++ % 2 === 0 ? Button.Grab : 0);
	}

	/** Hold the button until the charge is done (or something knocks it out of us). */
	private charging(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const c = this.charge;
		const k = self.action.kind;
		if (!c || c.ticks-- <= 0 || (k !== "attack" && k !== "free" && !isOwnPower(k))) {
			this.charge = null;
			return NEUTRAL;
		}
		if (!c.walk) return makeInput(0, 0, c.button);
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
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
		const od = maths.hypot(ox, oz) || 1;
		// Aim at them, or at a spot just short of them.
		const dx = ox - (ox / od) * Math.min(plan.short, od);
		const dz = oz - (oz / od) * Math.min(plan.short, od);
		const d = maths.hypot(dx, dz) || 1;
		const k = self.action.kind;
		const done = k === "stompLand" || k === "launched" || k === "hitstun" || k === "knockdown";
		const landedWithout = plan.t > plan.crouch + 6 && self.grounded && k !== "stomp";
		if (done || landedWithout || plan.t > plan.crouch + 260) {
			this.stompPlan = null;
			return NEUTRAL;
		}
		if (plan.t <= plan.crouch) {
			const stay = plan.high && d < HIGH_STOMP;
			return stay ? makeInput(0, 0, Button.Jump) : makeInput(dx / d, dz / d, Button.Jump);
		}
		if (plan.held < 0) {
			// (From higher still, for whoever can: once the first jump's nearly spent.)
			if (plan.again && canJumpAgain(self) && self.vel.y < HOP_AGAIN.rising) {
				plan.again = false;
				return makeInput(dx / d, dz / d, Button.Jump);
			}
			// In the air: start the stomp near the top of the jump, or once over them (a strong one waits for the top).
			const over = d < 1.1 - Math.min(1, plan.short);
			const time = plan.low > 0 ? self.pos.y - other.pos.y < plan.low : self.vel.y < 1.5;
			if (!self.grounded && (time || (over && !plan.high))) plan.held = 0;
			else return over ? NEUTRAL : makeInput(dx / d, dz / d, 0);
		}
		if (plan.held++ <= plan.hold) return makeInput(dx / d, dz / d, Button.Dodge);
		return NEUTRAL;
	}

	/** The next tick of getting into the air for something, and doing it once there (see `takeOff`). */
	private skyStep(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const s = this.sky as Sky;
		s.t++;
		const { dx, dz, across } = apart(self, other);
		const d = across || 1;
		const x = dx / d;
		const z = dz / d;
		const end = () => {
			this.sky = null;
			return NEUTRAL;
		};
		// (Knocked out of it, too long about it, no air moves left, or down again without it.)
		if (self.action.kind !== "free" || s.t > 360 || self.airMoves >= MAX_AIR_MOVES) return end();
		// (Off the ground before the jump, it isn't the jump: a step off a kerb, a stumble.)
		if (!self.grounded) s.leapt ||= s.t > s.crouch;
		else if (s.leapt) return end();
		if (self.grounded) {
			const wall = s.wall;
			if (wall) {
				// Run at the wall, and hop as it's reached (two ticks of Jump, and let go).
				if (s.t > 150) return end();
				const gap = this.world ? this.world.solidAlong(self.pos, wall.x, wall.z, 3) : 0;
				return makeInput(wall.x, wall.z, gap < 1.1 && s.t % 30 < 2 ? Button.Jump : 0);
			}
			// Crouch for the jump (creeping their way, unless it's to stay put), then let go.
			if (s.t > s.crouch + 4) return end();
			const creep = s.still ? 0 : s.then === "glide" ? glideWay(across) : s.then === "clap" ? clapWay(across) : 1;
			return makeInput(x * creep, z * creep, s.t <= s.crouch ? Button.Jump : 0);
		}
		// (Whoever has a second jump in them, off the ground and short of them: up again. Or over their head with it.)
		if (s.over && self.def.airJump) {
			if (self.vel.y >= HOP_AGAIN.rising) return makeInput(x, z, 0);
			s.over = false;
			if (canJumpAgain(self)) {
				s.past = { x, z };
				return makeInput(x, z, Button.Jump);
			}
		}
		if ((s.then === "air" || s.then === "grab") && hopsAgain(self, other)) return makeInput(x, z, Button.Jump);
		// (On over, slowing as it gets there, so as to come down a step beyond them; or coming down fast, wherever it is.)
		if (s.past) {
			const short = dx * s.past.x + dz * s.past.z;
			const on = short > HOP_AGAIN.slow ? 1 : -1;
			if (short > 0 && self.vel.y > -HOP_AGAIN.down) return makeInput(s.past.x * on, s.past.z * on, 0);
		}
		switch (s.then) {
			case "wall": {
				const on = self.wallRun;
				if (!on) {
					// Not on it yet: into it. (Come off it, or falling short of it: that's that.)
					if (s.climbed > 0 || !s.wall || self.vel.y < -2) return end();
					return makeInput(s.wall.x, s.wall.z, 0);
				}
				// Up it a way, then off it at them once they're behind, in reach (or before the wall runs out).
				s.climbed++;
				const late = s.climbed >= s.climb + 12 || self.wallTicks >= MOBILITY.wallRun.max - 3;
				if (s.climbed < s.climb || (!late && !inRicochet(self, other))) return makeInput(on.x, on.z, 0);
				return this.pressFromSky(self, other);
			}
			case "glide":
				// Rising: as it was. Falling: gliding their way, and swooping once they're in reach.
				if (inSwoop(self, other)) return this.pressFromSky(self, other);
				if (self.vel.y > 0) return s.still ? NEUTRAL : makeInput(x * glideWay(across), z * glideWay(across), 0);
				// (Over their heads, there's no swoop at them: off from there again. And from higher up than one goes down from,
				// off a roof say, it drops to where it does; lower yet, for whoever goes up again first on that press.)
				return makeInput(
					x * glideWay(across),
					z * glideWay(across),
					self.pos.y - other.pos.y > SWOOP_FROM - (canJumpAgain(self) ? AIR_JUMP.height : 0) ? 0 : Button.Jump,
				);
			case "clap": {
				// As high as it goes, on both its jumps, and to where it wants to be from them; and there, down at them.
				const way = clapWay(across);
				if (self.vel.y >= HOP_AGAIN.rising) return makeInput(x * way, z * way, 0);
				if (canJumpAgain(self)) return makeInput(x * way, z * way, Button.Jump);
				this.sky = null;
				this.chargeUp(Button.Clap, GATHER.startup + s.hold + 1);
				return this.charging(self, other);
			}
			case "downed":
				// Over them (or, near the top of the hop, as near over them as it's going to be): down onto them. (Up
				// again, or never down: that's that.)
				if (!lyingOpen(other) && other.action.kind !== "launched") return end();
				if (overDowned(self, other) && (across < 1.6 || self.vel.y < 2)) return this.pressFromSky(self, other);
				return makeInput(x, z, 0);
			case "grab":
				if (airGrabReach(self, other)) {
					this.sky = null;
					this.rest = 1;
					return makeInput(0, 0, Button.Grab);
				}
				return makeInput(x, z, 0);
			case "air": {
				const first = s.past && s.path ? MOVES[s.path.moves[0] as MoveId] : null;
				if (first ? inTime(self, other, first) : airReach(self, other) && self.vel.y < 2)
					return this.pressFromSky(self, other);
				return makeInput(x, z, 0);
			}
		}
	}

	/** In place, off the ground: the string it got up there for. */
	private pressFromSky(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const s = this.sky as Sky;
		this.sky = null;
		if (!s.path) return NEUTRAL;
		this.string(s.path, s.keep, s.confirm, s.spring);
		return this.playString(self, other);
	}

	/**
	 * A springboard (see SPRINGBOARD): Jump, as soon as the air strike it
	 * follows has hit. Blocked, missed, or down already: the rest is given up.
	 */
	private springStep(self: Readonly<FighterState>): InputFrame {
		const a = self.action;
		const move = a.kind === "attack" ? MOVES[a.move as MoveId] : null;
		if (move?.air && !self.grounded) {
			if (a.landed && self.springs < SPRINGBOARD.most) {
				this.queue.shift();
				this.rest = 1;
				this.pressedDuring = a;
				this.waited = 0;
				return makeInput(0, 0, Button.Jump);
			}
			// (Not hit yet: it still might.)
			if (!a.connected && a.frame < move.startup + move.active) return NEUTRAL;
		}
		this.queue = [];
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
		if (next.run) return this.runIn(self, other, next);
		if (next.dash) return this.dashStep(self, other, next);
		if (next.spring) return this.springStep(self);
		if (next.mount) return this.mountStep(self, other);
		if (next.beside) {
			// (Its own blow that put them down, or its grab's finish, still under way: wait for it to be over.)
			if (a.kind === "takedown" || a.kind === "throw") return NEUTRAL;
			if (a.kind !== "free") {
				if (a.kind !== "attack" || ++this.starting > BESIDE_GIVE_UP) this.queue = [];
				return NEUTRAL;
			}
			if (!this.besideStep(self, other)) return this.besideWalk(self, other);
		}
		if (next.near) {
			// Up off them: on the way down, in at them again once they're in reach.
			if (a.kind !== "free" || self.grounded) {
				this.queue = [];
				return NEUTRAL;
			}
			const reach =
				next.button === Button.Grab ? airGrabReach(self, other) : airReach(self, other) || overDowned(self, other);
			if (!reach) {
				const { dx, dz, across } = apart(self, other);
				return makeInput(dx / (across || 1), dz / (across || 1), 0);
			}
		}
		// Still carrying a run: a strike pressed now would be a running one, not the start of this string.
		// Let it lapse first (it soon does, with Dodge let go).
		if (next.first && a.kind === "free" && self.grounded && runUp(self) > 0) {
			if (++this.starting > SPRINT.keep + 4) this.queue = [];
			return NEUTRAL;
		}
		// (Down under their strike: up out of it with this as soon as that can be done.)
		if (a.kind === "duck" && a.frame < DUCK.strikeFrom - 1) return NEUTRAL;
		// (A strike comes straight out of a guard too: off a parry, or a blow just blocked.)
		let ready = a.kind === "free" || a.kind === "duck" || a.kind === "guard";
		if (a.kind === "attack") {
			const move = MOVES[a.move as MoveId];
			// What it pressed came out as a strike on someone lying down (they were down beside it): the rest of
			// the string, for someone standing, is no use.
			if (move.downed && this.meant !== null && !MOVES[this.meant].downed && !next.finish) {
				this.queue = [];
				return NEUTRAL;
			}
			const allHit = a.connected && a.hits >= (move.hits ?? 1);
			ready = allHit || a.frame >= move.startup + move.active;
			// Hit-confirm: carry on only if that hit landed (they're reeling, not guarding).
			if (ready && next.confirm) {
				// (Met by a strike of theirs, neither has the better of it: carry on.)
				const reeling = other.action.kind === "hitstun" || other.action.kind === "launched" || a.clashed;
				if (!a.connected || !reeling) {
					this.queue = [];
					return NEUTRAL;
				}
			}
		}
		// A finish waits for the grab to catch; a strike can't follow a grab.
		if (next.finish) ready = a.kind === "hold" && a.frame >= this.rng.int(0, 8);
		if (!ready) {
			// The string was broken (parried, knocked down, grab missed…): give up on it. (Its own blows in the
			// clinch are over soon enough: what's next comes after.)
			const own = a.kind === "headbutt" || isOwnFinish(a.kind);
			if (a.kind !== "attack" && a.kind !== "grab" && a.kind !== "hold" && !own) this.queue = [];
			if (next.finish && a.kind === "free") this.queue = [];
			return NEUTRAL;
		}
		if (next.move && this.gone?.(self, next.move)) {
			this.queue = [];
			return NEUTRAL;
		}
		this.queue.shift();
		this.rest = 1;
		this.pressedDuring = a;
		this.waited = 0;
		this.meant = next.move ?? null;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		this.starting = 0;
		if (next.aim) return makeInput(next.aim.x, next.aim.z, next.button);
		const sign = next.stick === "toward" ? 1 : next.stick === "back" ? -1 : 0;
		return makeInput((sign * dx) / d, (sign * dz) / d, next.button);
	}

	/**
	 * A floor strike: is it where one comes down on them (beside them, near
	 * enough and not too near), with them lying open still?
	 */
	private besideStep(self: Readonly<FighterState>, other: Readonly<FighterState>): boolean {
		const { across, up } = apart(self, other);
		const s = bodyScale(self.def);
		return lyingOpen(other) && Math.abs(up) < 0.8 && across > BESIDE.near * s && across < BESIDE.far * s;
	}

	/**
	 * Not there yet: walk to beside them (or back off a step, too near). They
	 * aren't lying open any more (or on their way down, about to be), or it's
	 * taking too long: given up.
	 */
	private besideWalk(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const { dx, dz, across } = apart(self, other);
		const falling = other.action.kind === "launched" && !other.koed;
		if ((!lyingOpen(other) && !falling) || !self.grounded || ++this.starting > BESIDE_GIVE_UP) {
			this.queue = [];
			this.starting = 0;
			return NEUTRAL;
		}
		const d = across || 1;
		const s = bodyScale(self.def);
		if (across <= BESIDE.near * s) return makeInput(-dx / d, -dz / d, 0);
		// (Beside the body, not at its head or feet: lying on their back, they lie along the way they face.)
		const fx = maths.sin(other.facing);
		const fz = maths.cos(other.facing);
		const side = -dx * fz + dz * fx >= 0 ? 1 : -1;
		const want = ((BESIDE.near + BESIDE.far) / 2) * s;
		const tx = other.pos.x + fz * side * want - self.pos.x;
		const tz = other.pos.z - fx * side * want - self.pos.z;
		const td = maths.hypot(tx, tz) || 1;
		return makeInput(tx / td, tz / td, 0);
	}

	/**
	 * On top of them after a pounce (or a Wall Drive's tackle): press it,
	 * every other tick so each is a fresh press, until it's started. (Off
	 * them, or they're not lying open: given up.)
	 */
	private mountStep(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const next = this.queue[0] as Press;
		const a = self.action;
		if (a.kind === "attack" && a.move === STARTERS.mount[next.button === Button.Punch ? "Punch" : "Kick"]) {
			this.queue.shift();
			this.pressedDuring = a;
			this.waited = 0;
			return NEUTRAL;
		}
		if (a.kind === "pounce" || a.kind === "drive") return NEUTRAL;
		if (a.kind !== "pounceMount" || !lyingOpen(other)) {
			this.queue = [];
			return NEUTRAL;
		}
		return makeInput(0, 0, this.tap++ % 2 === 0 ? next.button : 0);
	}

	/**
	 * Dashing in: Dodge tapped with the stick at them and let go, and then, on
	 * the way, the press itself (which the dash keeps until it can reach them).
	 * If no dash comes of it (something in the way, or they've come nearer),
	 * it's pressed from where it stands, if that's near enough to be any use.
	 */
	private dashStep(self: Readonly<FighterState>, other: Readonly<FighterState>, next: Press): InputFrame {
		const a = self.action;
		const { dx, dz, across } = apart(self, other);
		const x = dx / (across || 1);
		const z = dz / (across || 1);
		if (a.kind === "dash") {
			this.queue.shift();
			this.rest = 1;
			this.pressedDuring = a;
			this.waited = 0;
			this.starting = 0;
			this.meant = next.move ?? null;
			const sign = next.stick === "toward" ? 1 : next.stick === "back" ? -1 : 0;
			return makeInput(sign * x, sign * z, next.button);
		}
		if (a.kind === "dodge") return makeInput(x, z, 0);
		const ready = (a.kind === "free" || a.kind === "guard") && self.grounded;
		if (!ready || (this.tapped && across > AI_RANGE.rush)) {
			this.queue = [];
			return NEUTRAL;
		}
		if (this.tapped) {
			next.dash = false;
			return NEUTRAL;
		}
		// (Still held from a sprint, it has to be let go before it can be tapped.)
		if ((self.prevButtons & Button.Dodge) !== 0) return makeInput(x, z, 0);
		this.tapped = true;
		return makeInput(x, z, Button.Dodge);
	}

	/**
	 * The start of a running string: a sprint (Dodge pressed only from far
	 * off, and only with feet on the ground, and held from then on: through
	 * the dodge a sprint starts with, and on), then, once the run counts and
	 * they're in the strike's reach, the strike, pressed with Dodge still held.
	 * From far enough off the sprint is straight at them. From nearer (but
	 * never close), there isn't room for the run to count before it's on top
	 * of them, so it runs round them a little way out first and comes in once
	 * it does. Knocked out of it, off the ground, too near before the run
	 * counts, or too long about it: the string is given up.
	 */
	private runIn(self: Readonly<FighterState>, other: Readonly<FighterState>, next: Press): InputFrame {
		const a = self.action;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		const fx = dx / d;
		const fz = dz / d;
		// (Held last tick: holding it on isn't a press. Let go, pressing it again would be another dodge.)
		const held = (self.prevButtons & Button.Dodge) !== 0;
		const running = runUp(self) > 0;
		// Which way to run: at them, or (going round, before the run counts) across, keeping the distance.
		const way = () => {
			if (running || this.runSide === 0) return makeInput(fx, fz, Button.Dodge);
			const pull = Math.max(-1, Math.min(1, (d - RUN_ROUND) / 2));
			const x = -fz * this.runSide + fx * pull;
			const z = fx * this.runSide + fz * pull;
			const n = maths.hypot(x, z) || 1;
			return makeInput(x / n, z / n, Button.Dodge);
		};
		const giveUp = () => {
			this.queue = [];
			this.starting = 0;
			this.walkedFrom.ticks = 0;
			return NEUTRAL;
		};
		if (++this.starting > RUN_GIVE_UP) return giveUp();
		// The dodge the sprint starts with: hold on through it.
		if (a.kind === "dodge") return held ? way() : giveUp();
		if (a.kind !== "free" || !self.grounded) return giveUp();
		if (running && d <= runReach(MOVES[STARTERS.run[next.button === Button.Punch ? "Punch" : "Kick"]])) {
			this.queue.shift();
			this.rest = 1;
			this.pressedDuring = a;
			this.waited = 0;
			this.starting = 0;
			this.walkedFrom.ticks = 0;
			return makeInput(fx, fz, next.button | (held ? Button.Dodge : 0));
		}
		if (held) {
			// Run into them before the run counted for anything: no running strike to be had. (Or into
			// something in the way, and got nowhere for a while.)
			if (!running && d < self.def.radius + other.def.radius + 0.5) return giveUp();
			if (this.gotNowhere(self)) return giveUp();
			return way();
		}
		// Not sprinting: start it, from far enough off (straight at them, or round them).
		if (running || d <= this.runNear) return giveUp();
		this.runSide = d > RUN_FROM ? 0 : this.rng.chance(0.5) ? 1 : -1;
		return way();
	}
}
