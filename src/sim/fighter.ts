import { DAMAGE } from "../content/damage";
import type { FighterDef } from "../content/fighters";
import { MOBILITY, SPRINT } from "../content/flow";
import { type GrabFinish, SUPER } from "../content/grabs";
import type { AttackButton, MoveId } from "../content/moves";
import type { PropKind } from "../content/props";
import type { Checked, Quat } from "../content/swings";
import * as maths from "../maths";
import { Button, type InputFrame, isHeld } from "./input";
import { DT, TICK_RATE } from "./time";
import { angleDelta, type Vec3, vec3 } from "./vec";

/** Ticks after walking off a ledge during which a jump still works. */
export const COYOTE_TICKS = 6;
/** Ticks a jump press is remembered before landing. */
export const JUMP_BUFFER_TICKS = 6;
/** The lowest jump, however short the press. */
export const MIN_HOP = 0.5;
/** Walking speed while crouched charging a jump, as a share of running. */
export const JUMP_CHARGE_SPEED = 0.4;
/** Ticks an attack or block press is remembered until the fighter can act on it. */
export const ACTION_BUFFER_TICKS = 10;

export type ActionKind =
	/** Moving, jumping or standing; can do anything. */
	| "free"
	| "attack"
	/** Holding block. The first few frames after the press are the parry window. */
	| "guard"
	/** Tapped block and missed the parry: briefly open. */
	| "parryWhiff"
	| "blockstun"
	| "hitstun"
	/** In the air after a launcher, a sweep or a KO blow. */
	| "launched"
	| "knockdown"
	| "getup"
	/** Dazed on their feet (a wall, a headbutt, a body thrown at them): can't act, and the next hit is a counter. */
	| "stunned"
	/** Had a strike parried: knocked open for a moment, and the next hit is a counter (see PARRY). */
	| "deflected"
	| "dodge"
	/** Dropped down where they stand, under anything high (see DUCK). */
	| "duck"
	/** Bursting in at an opponent out of reach (see DASH). */
	| "dash"
	/** Knocked flying, and turning the tumble into a flip to come out of it upright (see RECOVER). */
	| "recover"
	/** Down from a flight into a roll, back onto their feet (see RECOVER). */
	| "roll"
	/** Breaking out of being hit, and throwing the two of them apart (see BURST). */
	| "burst"
	/** Tearing through: a dash that goes through whatever is in the way (see TEAR). */
	| "tear"
	/** The thunderclap: arms wide (and held there while it charges), then the hands together (see CLAP). */
	| "clap"
	/** The fault line: both fists up over his head (the same), then into the ground (see FAULT). */
	| "fault"
	/** The undertow: her scarf gathered in behind her (the same), then lashed out, and whoever it has hauled in (see LASH). */
	| "lash"
	/** Recovering from an air attack that hit the ground. */
	| "landing"
	| "ko"
	/** Reaching out to grab (and stuck in place if it catches nothing). */
	| "grab"
	/** Reaching out in the air for someone off the ground too (see PLUMMET). */
	| "airGrab"
	/** Driving the one caught in the air down to the ground. */
	| "plummet"
	/** Holding the opponent, choosing a finish. */
	| "hold"
	/** Throwing the held opponent. */
	| "throw"
	/** Slamming the held opponent to the floor. */
	| "takedown"
	/** Headbutting the held opponent, and letting them go dazed (see CLINCH). */
	| "headbutt"
	/** Kneeing the held opponent three times, then shoving them off (see CLINCH). */
	| "knees"
	| "vice"
	| "farewell"
	/** Running the held opponent into whatever is ahead (see DRIVE). */
	| "drive"
	/** Caught by the opponent's grab. */
	| "held"
	/** Stomp: hanging in the air, then plunging. */
	| "stomp"
	/** Stuck in the crater after a stomp. */
	| "stompLand"
	/** Pounce: crouched gathering, then leaping at the opponent. */
	| "pounce"
	/** On top of the opponent after a pounce landed on them. */
	| "pounceMount"
	/** Sprawled after a pounce that missed. */
	| "pounceMiss"
	/** Swinging a fallen opponent by the ankle: two smashes, then a throw. */
	| "legSmash"
	/** Swinging the held opponent round to let them go at the far wall. */
	| "superHurl"
	/** Bending to pick a prop up and lifting it overhead (or having caught it: `ActionState.caught`). */
	| "lift"
	/** Walking with a prop held overhead. */
	| "carry"
	/** Throwing the prop held overhead. */
	| "throwProp"
	/** Swinging it at them (see SWINGS). */
	| "swing"
	/** Kicking something light lying there at them (see PUNT). */
	| "punt";

export interface ActionState {
	kind: ActionKind;
	/** Ticks spent in this action (not counting hit-stop). */
	frame: number;
	/** Ticks the action lasts, where that is fixed. */
	duration: number;
	move: MoveId | null;
	/** This attack has already hit, been blocked or been parried. */
	connected: boolean;
	/** Contacts this attack has made (multi-hit moves make several). */
	hits: number;
	/** A strike that lands now is parried: a guard still inside its window, or someone being hit who timed it (see PARRY.reeling). */
	parryOk: boolean;
	/** Being hit: the frame that chance runs out on. */
	parryUntil?: number;
	/** Dodge: direction of travel. Thrown: the throw direction. */
	dirX?: number;
	dirZ?: number;
	/**
	 * Held: what the grabber is doing with them, and the frame of this action
	 * it started on. Launched: "throw" while flying from a throw.
	 */
	finish?: GrabFinish | "legSmash" | "superHurl" | "drive";
	finishFrom?: number;
	/** Held in a throw: where the grabber stood when it started. */
	/** Throwing what they hold: the frame it leaves their hands on (see THROW). */
	release?: number;
	/** Lifting something they caught out of the air (see CATCH): where the middle of it was as they did, and how it lay. */
	caught?: Vec3 & { lay: Quat };
	/** Lifting something off the ground: the same, and the way to it (see `Lifted` in lifting.ts). */
	lifted?: Vec3 & { lay: Quat; way: number };
	/** Throwing: the way to what they're being thrown at (radians), if there was anything (see THROW_ONTO); and it's a fire on the ground. */
	onto?: number;
	ontoFire?: boolean;
	originX?: number;
	originZ?: number;
	/** Thrown: damage they take on hitting the floor, and which throw it was. */
	landDamage?: number;
	landKind?: "throw" | "legSmash" | "plummet";
	/** Thrown: the body's forward tilt when let go, and on landing (degrees), for the tumble in between. */
	spinFrom?: number;
	spinTo?: number;
	/** Aimed dive: the velocity it locked in. */
	diveVel?: Vec3;
	/** No dive this time (nothing below to dive at), or the dive ended on contact. */
	diveOff?: boolean;
	/** A ground starter that can still be charged: the button that holds it. */
	chargeButton?: AttackButton;
	/** Frames held at the wind-up so far, and whether it's being held this tick (the clock stops). A hero's own power too. */
	charge?: number;
	charging?: boolean;
	/** Set when a charged strike (or a hero's own power) is let go: 0 (just charged) to 1 (full power). */
	power?: number;
	/** A hero's own power begun off the ground, and not down yet: how far down from level it's aimed (radians; see CLAP.air). */
	aloft?: number;
	/**
	 * A strike that connected: where it met the opponent's body (world), so
	 * the striking hand or foot can be drawn touching it.
	 */
	strikeAt?: Vec3;
	/** A strike that hit the opponent (not blocked, not a prop): its recovery can be cut short (see FLOW); and the tick it (last) did. */
	landed?: boolean;
	landedAt?: number;
	/** The same: the share of its damage it does, for how often it has landed lately (1: all of it; see DAMAGE.stale). */
	force?: number;
	/** A strike that met another coming the other way (see CLASH): neither landed, and either can carry straight on. */
	clashed?: boolean;
	/** A strike that went over the head of someone ducking (it's only told of once). */
	slipped?: boolean;
	/** A heavy strike that has already gone through a light one (see ARMOUR: once each). */
	shrugged?: boolean;
	/** A strike stepping in to reach: the speed it carries its fighter forward at (in place of the move's own). */
	lungeSpeed?: number;
	/** A strike thrown out of a dash (see DASH): carried in on it all through its wind-up. */
	dashed?: boolean;
	/** Dashing in: how far there is to go (metres). */
	toGo?: number;
	/** The same, and a strike out of it: frames of the dodge it started as, and since, before this one (see `outOfTheWay`). */
	dodged?: number;
	/** A strike or pounce off a sprint: how much of the longest run it carries, 0 to 1 (see SPRINT). */
	runUp?: number;
	/** A throw let go as a hurl (far and flat, into buildings); and, on the one thrown, that they were hurled. */
	hurl?: boolean;
	/** Super hurl, the thrower, and a tear: the way they faced as it began, and how far it turns them (radians). */
	turnFrom?: number;
	turnBy?: number;
	/**
	 * Launched by a super hurl: flying level along (dirX, dirZ) at this
	 * height until a wall that holds stops them. Nothing else does.
	 */
	rocket?: boolean;
	rocketY?: number;
	/** In that flight: the frame they last broke through part of a building, and how many props have been counted against them. */
	brokeAt?: number;
	rocketProps?: number;
	/** A strike that has already knocked a hole in a wall (it only does once). */
	brokeWall?: boolean;
	/** Launched: already bounced off the floor once (the next landing skids); and on their way down a flight of stairs. */
	bounced?: boolean;
	onStairs?: boolean;
	/** Flying: already slammed into something this flight (it only hurts once). */
	slammed?: boolean;
	/**
	 * The same, against something upright that held, and as tall as they are: which way it faces (on the ground
	 * plane), and how hard they met it, 0 to 1. Only the views read it: they're drawn flat against it.
	 */
	wall?: { x: number; z: number; hard: number };
	/** Launched: back off that, once they've been held against it for a moment (see WALL_BACK). */
	offWall?: boolean;
	/**
	 * Launched by a stomp, a tear or a hero's own power: up where a string can meet them. There's no flip out of it till
	 * they've been hit again, and a dash goes after them in the air (see STOMP.pop, TEAR.pops, DASH.up).
	 */
	popped?: boolean;
	/**
	 * Driven back over their heels: thrown off by someone breaking out (see BURST), or run into by a tear (see
	 * TEAR.reels). For the views, and for an AI looking for its chance.
	 */
	thrownOff?: boolean;
	/** Dazed by a junction box going off through them (see SHOCK). For the views. */
	shocked?: boolean;
	/** Staggered back out of a grab that was broken, or that met another's: stood as if on guard (`blockstun`), with none up. */
	apart?: boolean;
	/** Landing: how hard it was, 0 (a drop of about 2 m) to 1 (the highest jump). */
	impact?: number;
	/** Knocked down, or flying: they've pressed something, so they get up, or turn it over, as soon as they can (see FLOW.quickRise, RECOVER). */
	riseAsked?: boolean;
	/** Launched: driven into the ground too hard to roll out of it (see MoveDef.pins). */
	pinned?: boolean;
	/** Getting up: springing off their back, quicker than climbing to their feet. */
	spring?: boolean;
	/** Rolling back to their feet: how fast it set off (m/s, along dirX and dirZ). */
	rollSpeed?: number;
	/** Knocked down: already stomped on or leg-grabbed while lying here (only once per knockdown). */
	floorPunished?: boolean;
	/** Stomp: height it started from, ticks Dodge was held, and whether it's plunging yet. */
	stompFrom?: number;
	stompHold?: number;
	plunging?: boolean;
	/** Stomp: the frame the plunge began. */
	plungeFrom?: number;
	/** A strike that hits harder for its fall (see MoveDef.fall): the height it was started from. */
	fromY?: number;
	/** Swinging something: what (it may be out of their hands by the end), and what got in its way (see `swingPlace`). */
	swung?: PropKind;
	checked?: Checked;
	/** The same: held on something it hit part of a tick back, it stays that much behind its frames (see `swingFrame`). */
	behind?: number;
	/** The same: holes it has made in walls (it only makes so many), and the props it has had its say over. */
	holes?: number;
	swept?: number[];
	/** Kicking something at them: which prop, and the step they take to be behind it (m/s). */
	punted?: number;
	/** The undertow: her scarf, from it leaving her hand (see LASH). */
	lash?: Lash;
	/** Caught by one (or tugged by it, behind a guard) and on their way to her: how far from her she lets go of them (metres). */
	hauled?: number;
	stepX?: number;
	stepZ?: number;
}

/** Her scarf, out of her hand (see LASH). */
export interface Lash {
	/** Where it left it, and which way (a unit vector). */
	x: number;
	y: number;
	z: number;
	dirX: number;
	dirY: number;
	dirZ: number;
	/** How far it gets from there with nothing in its way, and how far out its end is, and was a tick ago (metres). */
	reach: number;
	at: number;
	was: number;
	/** On its way back, from how far out, and the frame it turned: it has got as far as it goes, or come to something. */
	turned?: { from: number; frame: number };
	/** It has them, from this frame: she's hauling them in. How many ticks they've got nowhere for, with something in the way of them. */
	has?: { frame: number; stuck: number };
}

/** Where on the body the last blow landed, for hit reactions. */
export interface LastHit {
	tick: number;
	/** Direction the blow pushed, on the ground plane. */
	dirX: number;
	dirZ: number;
	/** 0..1 */
	strength: number;
	/** Height of the contact above the feet, metres. */
	height: number;
	blocked: boolean;
	/** Whose doing it was, where the place did it (a blast, masonry): null, nobody's. Left out: the other fighter's. */
	by?: 0 | 1 | null;
	/**
	 * The strike it was, if it was one, and which of its blows (from 1), for one that lands several. Only the
	 * views read it: how the body goes with it (see anim/reactions.ts).
	 */
	move?: MoveId;
	nth?: number;
	/** Something swung at them: how far down on them it came (0 level, 1 straight down). For the views alone, too. */
	down?: number;
}

/** Who was behind the last thing to hit a fighter, or to throw them (null: nobody). */
export function sentBy(f: Readonly<FighterState>): 0 | 1 | null {
	// (Thrown, and not down yet: whatever hit them last was before that.)
	if (f.action.landKind !== undefined) return (1 - f.index) as 0 | 1;
	const by = f.lastHit?.by;
	return by === undefined ? ((1 - f.index) as 0 | 1) : by;
}

/**
 * Whose doing it is that a fighter is going where they're going: their own, unless they've been knocked about
 * (then it's whoever was behind that; null, nobody) or are in the other one's hands, or on the end of her scarf.
 */
export function movedBy(f: Readonly<FighterState>): 0 | 1 | null {
	if (f.action.hauled !== undefined) return (1 - f.index) as 0 | 1;
	switch (f.action.kind) {
		case "held":
			return (1 - f.index) as 0 | 1;
		case "launched":
		case "knockdown":
		case "ko":
		case "hitstun":
			return sentBy(f);
		default:
			return f.index;
	}
}

export interface BufferedPress {
	button: AttackButton | "Grab" | "Block" | "Dodge" | "Tear" | "Clap";
	/** Stick direction when pressed, in world space. */
	moveX: number;
	moveZ: number;
	ticks: number;
}

export interface FighterState {
	readonly index: 0 | 1;
	def: FighterDef;
	/** Feet position (bottom of the capsule). */
	pos: Vec3;
	/** Position at the previous tick, for render interpolation. */
	prevPos: Vec3;
	vel: Vec3;
	/** Yaw in radians; 0 faces +z. */
	facing: number;
	prevFacing: number;
	grounded: boolean;
	/** The height of the ground they last had under their feet (how far off it a flight has them: see RECOVER). */
	stoodAt: number;
	coyote: number;
	jumpBuffer: number;
	/** Ticks jump has been held on the ground, crouched and charging (0 when not). */
	jumpCharge: number;
	/** Gliding (holding Jump while falling): see MOBILITY. */
	gliding: boolean;
	/**
	 * Running up a wall: the way into the wall (a unit vector along the
	 * ground), set by the simulation each tick the fighter is against one and
	 * pushing into it; null otherwise.
	 */
	wallRun: { x: number; z: number } | null;
	/** Ticks off the ground since last standing on it, and how many of them were spent on walls. */
	airTicks: number;
	wallTicks: number;
	/** A strike cut short after hitting: it can't be started again before this tick (when it would have ended). */
	noRepeat: { move: MoveId; until: number } | null;
	/** The prop held overhead (-1: none), and what it is. */
	holding: number;
	holdingKind: PropKind | null;
	/** How far round from the way they face it points, in their hands: a car held tail first, half a turn (radians). */
	holdingTurn: number;
	/** What's held is a bystander: by the neck, in one hand, out in front (not overhead in two). */
	holdingPerson: boolean;
	/**
	 * What's on their arm for a shield (see SHIELD): how far up it's held (0, by their side, to 1), and what it has stopped
	 * this tick (units of X), which it's still to be the worse for.
	 */
	shield: number;
	shieldTook: number;
	/**
	 * Where it is this tick, and was the last (its middle, then how it lies): noted by the simulation as it's put there,
	 * for their hands to be drawn on it.
	 */
	heldAt: Float64Array;
	heldWas: Float64Array;
	prevButtons: number;
	/** How many jumps this fighter has started (handy for tests and debug readouts). */
	jumps: number;

	hp: number;
	action: ActionState;
	/** Ticks left frozen in hit-stop. */
	hitStop: number;
	buffer: BufferedPress | null;
	/** Hits taken in the current combo (resets once out of stun). */
	comboHits: number;
	comboDamage: number;
	/** How many times that it counts for as it ends, by what opened it (see DAMAGE.comboBonus). */
	comboPay: number;
	/** Hits taken without a breath between them, in this combo or the ones just before it (see FLOW.breath). */
	worn: number;
	/** What their guard has stopped since it was last whole (units of X), and the tick it last stopped anything (see GUARD). */
	guardWorn: number;
	guardHit: number;
	/** Times hit while already airborne in this combo, and the strikes that have hit them in it (each keeps them up only once). */
	juggles: number;
	comboBy: MoveId[];
	/** They've had their one try, this combo, at parrying the next blow of it (see PARRY.reeling). */
	turnTried: boolean;
	/** And they've come back off a wall once in it (see WALL_BACK). */
	walled: boolean;
	/** The strikes they last landed, latest last: landed again while it's among these, one does less (see DAMAGE.stale). */
	lately: MoveId[];
	/** Air attacks used since leaving the ground. */
	airMoves: number;
	/** Springboards off an opponent since leaving the ground (see SPRINGBOARD). */
	springs: number;
	/** Jumps made off the ground since last standing on it (see AIR_JUMP), and their own power done up there (see CLAP.air). */
	airJumps: number;
	airPowers: number;
	lastHit: LastHit | null;
	lastHitTick: number;
	/** Downed for good. */
	koed: boolean;
	/** The super meter, 0 to 1 (see SUPER, and `superParts` for what's there to spend). */
	super: number;
	/** Asked, in the middle of being hit, to break out of it (see BURST): ticks left that it's remembered for. */
	burstAsk: number;
	/** Frames of stun owed for hitting a wall: they stand dazed this long once back on their feet. */
	dazed: number;
	/** No wall stun before this tick (see WALL_HIT.rest). */
	wallRest: number;
	/** Frames sprinted in this run (see SPRINT), and frames left that a strike still carries it once it has ended. */
	sprint: number;
	sprintKeep: number;
	/** Not dazed by a clinch headbutt again before this tick (see CLINCH.rest). */
	clinchRest: number;
	/** No tearing through before this tick (see TEAR.rest). */
	tearRest: number;
	/** None of their own power before this tick (see GATHER.rest), no super hurl (see SUPER_HURL.rest), and no breaking out (see BURST.rest). */
	clapRest: number;
	superRest: number;
	burstRest: number;
	/** Bullet time (see BULLET_TIME): asked for this tick, ticks of it left, and none before this tick. */
	slowAsked: boolean;
	slowLeft: number;
	slowRest: number;
	/** Dodge in the air isn't a stomp before this tick: they've just flipped out of a flight with it (see RECOVER.flip.calm). */
	stompRest: number;
}

export function createFighter(index: 0 | 1, def: FighterDef, spawn: Vec3, facing: number): FighterState {
	return {
		index,
		def,
		pos: { ...spawn },
		prevPos: { ...spawn },
		vel: vec3(),
		facing,
		prevFacing: facing,
		grounded: true,
		stoodAt: spawn.y,
		coyote: COYOTE_TICKS,
		jumpBuffer: 0,
		jumpCharge: 0,
		noRepeat: null,
		gliding: false,
		wallRun: null,
		airTicks: 0,
		wallTicks: 0,
		holding: -1,
		holdingKind: null,
		holdingTurn: 0,
		holdingPerson: false,
		shield: 0,
		shieldTook: 0,
		heldAt: new Float64Array(7),
		heldWas: new Float64Array(7),
		prevButtons: 0,
		jumps: 0,
		hp: def.maxHp,
		action: freeAction(),
		hitStop: 0,
		buffer: null,
		comboHits: 0,
		comboDamage: 0,
		comboPay: DAMAGE.comboBonus.usual,
		worn: 0,
		guardWorn: 0,
		guardHit: 0,
		juggles: 0,
		comboBy: [],
		turnTried: false,
		walled: false,
		lately: [],
		airMoves: 0,
		springs: 0,
		airJumps: 0,
		airPowers: 0,
		lastHit: null,
		lastHitTick: -1000,
		koed: false,
		super: 0,
		dazed: 0,
		wallRest: 0,
		sprint: 0,
		sprintKeep: 0,
		clinchRest: 0,
		tearRest: 0,
		clapRest: 0,
		superRest: 0,
		burstRest: 0,
		slowAsked: false,
		slowLeft: 0,
		slowRest: 0,
		burstAsk: 0,
		stompRest: 0,
	};
}

export function freeAction(): ActionState {
	return { kind: "free", frame: 0, duration: 0, move: null, connected: false, hits: 0, parryOk: false };
}

export function setAction(f: FighterState, kind: ActionKind, duration = 0, move: MoveId | null = null): void {
	f.action = { kind, frame: 0, duration, move, connected: false, hits: 0, parryOk: false };
}

/** Ticks of holding jump for the highest jump. */
export function fullJumpTicks(def: FighterDef): number {
	return Math.max(1, Math.round(def.jumpCharge * TICK_RATE));
}

/** How high a jump goes after holding the button this many ticks: in proportion, up to the highest. */
export function jumpHeightFor(def: FighterDef, ticks: number): number {
	return Math.max(MIN_HOP, def.jumpHeight * Math.min(1, ticks / fullJumpTicks(def)));
}

/** Take-off speed to reach a height (the highest jump by default). */
export function jumpSpeed(def: FighterDef, height = def.jumpHeight): number {
	return Math.sqrt(2 * def.gravity * height);
}

/** Leave the ground with enough speed to rise this high. */
export function leap(f: FighterState, height: number): void {
	f.vel.y = jumpSpeed(f.def, height);
	f.grounded = false;
	f.coyote = 0;
	f.jumpBuffer = 0;
	f.jumpCharge = 0;
	f.jumps++;
}

/** Height from the feet to the capsule centre. */
export function centreOffset(def: FighterDef): number {
	return def.radius + def.halfHeight;
}

/**
 * Turn this tick's raw buttons into presses. Runs every tick, even in
 * hit-stop, so nothing pressed during a freeze is lost.
 */
export function readInput(f: FighterState, input: InputFrame): void {
	const pressed = input.buttons & ~f.prevButtons;
	f.prevButtons = input.buttons;
	if (pressed & Button.Jump) f.jumpBuffer = JUMP_BUFFER_TICKS;
	f.slowAsked = (pressed & Button.Slow) !== 0;
	// Block and Grab together in the middle of being hit, whichever comes second: a way out of it (see BURST).
	const kind = f.action.kind;
	if (pressed & OUT && (input.buttons & OUT) === OUT && (kind === "hitstun" || kind === "launched"))
		f.burstAsk = ACTION_BUFFER_TICKS;
	// Latest press wins; attacks outrank grab, block and dodge when pressed together.
	const order: [number, BufferedPress["button"]][] = [
		[Button.Dodge, "Dodge"],
		[Button.Tear, "Tear"],
		[Button.Clap, "Clap"],
		[Button.Block, "Block"],
		[Button.Grab, "Grab"],
		[Button.Kick, "Kick"],
		[Button.Punch, "Punch"],
	];
	for (const [bit, button] of order) {
		if (pressed & bit) f.buffer = { button, moveX: input.moveX, moveZ: input.moveZ, ticks: ACTION_BUFFER_TICKS };
	}
}

/** The two buttons that together break out of being hit. */
const OUT = Button.Block | Button.Grab;

/** How many whole parts of the super meter they have to spend (see SUPER.costs). `free`: it's always full. */
export function superParts(f: Readonly<FighterState>, free = false): number {
	return free ? SUPER.parts : Math.floor(f.super * SUPER.parts + 1e-6);
}

/** Pay for something out of the super meter. */
export function spendSuper(f: FighterState, what: keyof typeof SUPER.costs): void {
	f.super = Math.max(0, f.super - SUPER.costs[what] / SUPER.parts);
}

/** Age the input buffers by one tick (not called during hit-stop). */
export function ageBuffers(f: FighterState): void {
	if (f.jumpBuffer > 0) f.jumpBuffer--;
	if (f.burstAsk > 0) f.burstAsk--;
	if (f.buffer && --f.buffer.ticks <= 0) f.buffer = null;
}

/**
 * Running and jumping from stick input. Returns the movement the fighter
 * wants this tick; collision is resolved afterwards by the caller.
 *
 * Jumping is charged: holding jump on the ground crouches and builds the
 * jump; letting go leaps, higher the longer it was held (see jumpHeightFor).
 * A press just before landing, or just after walking off a ledge, still counts.
 */
export function locomotion(f: FighterState, input: InputFrame, speedScale = 1, canJump = true): Vec3 {
	const def = f.def;
	const held = isHeld(input, Button.Jump);
	const onGround = f.grounded || f.coyote > 0;
	if (!canJump || !onGround) {
		f.jumpCharge = 0;
	} else if (held && (f.jumpCharge > 0 || f.jumpBuffer > 0)) {
		f.jumpCharge = Math.min(fullJumpTicks(def), f.jumpCharge + 1);
		f.jumpBuffer = 0;
	}
	// Off the ground: up a wall, or gliding, if that's what they're doing.
	f.gliding = false;
	if (canJump && !onGround) {
		const up = wallRunning(f, input);
		if (up) return up;
		if (glide(f, input, held)) return fall(f, MOBILITY.glide.sink);
	}
	const crouched = f.jumpCharge > 0 ? JUMP_CHARGE_SPEED : 1;
	// Sprinting: Dodge held, the stick pushed, feet on the ground and not crouched to jump.
	const sprinting =
		canJump &&
		speedScale === 1 &&
		f.grounded &&
		f.jumpCharge === 0 &&
		isHeld(input, Button.Dodge) &&
		maths.hypot(input.moveX, input.moveZ) >= SPRINT.stick;
	if (sprinting) {
		f.sprint++;
		f.sprintKeep = SPRINT.keep;
	} else if (canJump && speedScale === 1) {
		// (A jump off a run keeps it until they land.)
		restSprint(f, !f.grounded);
	}
	const pace = sprinting ? SPRINT.speed : 1;
	const targetX = input.moveX * def.runSpeed * speedScale * crouched * pace;
	const targetZ = input.moveZ * def.runSpeed * speedScale * crouched * pace;
	approachHorizontal(f, targetX, targetZ, (f.grounded ? def.groundAccel : def.airAccel) * DT);

	if (canJump && onGround && !held && (f.jumpCharge > 0 || f.jumpBuffer > 0)) {
		leap(f, jumpHeightFor(def, f.jumpCharge));
	}
	return fall(f);
}

/** A tick not spent sprinting: the run is lost once its grace is up (which `waits` while they're in the air). */
export function restSprint(f: FighterState, waits = false): void {
	if (f.sprint === 0 || waits) return;
	if (--f.sprintKeep <= 0) f.sprint = 0;
}

/** How much of the longest run a fighter has behind them right now, 0 to 1 (see SPRINT). */
export function runUp(f: Readonly<FighterState>): number {
	return f.sprint < SPRINT.from ? 0 : Math.min(1, f.sprint / SPRINT.full);
}

/**
 * Running up a wall (see MOBILITY): straight up at a steady speed, pressed
 * into it, facing it. Jump kicks off it, back and up. Returns this tick's
 * movement, or null when not on a wall.
 */
function wallRunning(f: FighterState, input: InputFrame): Vec3 | null {
	const wall = f.wallRun;
	const w = MOBILITY.wallRun;
	if (!wall || f.wallTicks >= w.max) return null;
	faceToward(f, { x: f.pos.x + wall.x, y: f.pos.y, z: f.pos.z + wall.z });
	if (f.jumpBuffer > 0) {
		// Kick off: away from the wall and up, and that's the wall done with for this jump.
		f.jumpBuffer = 0;
		f.wallRun = null;
		f.wallTicks = w.max;
		f.vel.x = -wall.x * w.kick[0];
		f.vel.z = -wall.z * w.kick[0];
		f.vel.y = w.kick[1];
		f.jumps++;
		return { x: f.vel.x * DT, y: f.vel.y * DT, z: f.vel.z * DT };
	}
	f.wallTicks++;
	// Along the wall as the stick leans, into it to stay on, and up.
	const along = input.moveX * -wall.z + input.moveZ * wall.x;
	f.vel.x = wall.x * w.press + -wall.z * along * 3;
	f.vel.z = wall.z * w.press + wall.x * along * 3;
	f.vel.y = w.speed;
	return { x: f.vel.x * DT, y: f.vel.y * DT, z: f.vel.z * DT };
}

/**
 * Gliding (see MOBILITY): with Jump held while falling, the fall eases to a
 * steady sink and the fighter is carried the way the stick points (or on
 * the way they face), turning to face it. True while gliding.
 */
function glide(f: FighterState, input: InputFrame, held: boolean): boolean {
	const g = MOBILITY.glide;
	if (!held || f.vel.y >= 0 || f.airTicks < g.after) return false;
	f.gliding = true;
	const stick = maths.hypot(input.moveX, input.moveZ);
	const dx = stick > 0.3 ? input.moveX / stick : maths.sin(f.facing);
	const dz = stick > 0.3 ? input.moveZ / stick : maths.cos(f.facing);
	approachHorizontal(f, dx * g.speed, dz * g.speed, g.accel * DT);
	// The fall is caught, not stopped dead.
	if (f.vel.y < -g.sink) f.vel.y += (-g.sink - f.vel.y) * g.ease;
	// Facing the way they're going (a glide isn't squared up to anyone).
	const want = maths.atan2(f.vel.x, f.vel.z);
	const step = f.def.turnRate * DT;
	f.facing += Math.max(-step, Math.min(step, angleDelta(f.facing, want)));
	return true;
}

/** No steering: slow down on the ground, keep momentum in the air. */
export function coast(f: FighterState, groundDecel = 30): Vec3 {
	if (f.grounded) approachHorizontal(f, 0, 0, groundDecel * DT);
	return fall(f);
}

/**
 * Apply gravity and return this tick's movement. A fighter standing on the
 * ground doesn't push down into it: the character controller's ground snap
 * keeps them on slopes and notices ledges. (Pushing down every tick made the
 * controller stall a running fighter for a tick now and then.)
 */
export function fall(f: FighterState, sink?: number): Vec3 {
	if (f.grounded && f.vel.y <= 0) {
		f.vel.y = 0;
		return { x: f.vel.x * DT, y: 0, z: f.vel.z * DT };
	}
	// (Gliding: gravity only takes the fall as far as the glide's sink rate.)
	if (sink === undefined) f.vel.y -= f.def.gravity * DT;
	else if (f.vel.y > -sink) f.vel.y = Math.max(-sink, f.vel.y - f.def.gravity * DT);
	return { x: f.vel.x * DT, y: f.vel.y * DT, z: f.vel.z * DT };
}

function approachHorizontal(f: FighterState, tx: number, tz: number, maxDelta: number): void {
	const dx = tx - f.vel.x;
	const dz = tz - f.vel.z;
	const d = maths.hypot(dx, dz);
	if (d <= maxDelta) {
		f.vel.x = tx;
		f.vel.z = tz;
	} else {
		f.vel.x += (dx / d) * maxDelta;
		f.vel.z += (dz / d) * maxDelta;
	}
}

/** Apply the movement collision allowed and update ground state. */
export function finishMove(f: FighterState, desired: Vec3, moved: Vec3, grounded: boolean): void {
	f.pos.x += moved.x;
	f.pos.y += moved.y;
	f.pos.z += moved.z;
	// Bumped a ceiling while rising.
	if (f.vel.y > 0 && moved.y < desired.y - 1e-4) f.vel.y = 0;
	// Stopped by a wall: drop the blocked part of the speed.
	if (Math.abs(desired.x) > 1e-6 && Math.abs(moved.x) < Math.abs(desired.x) * 0.5) f.vel.x = moved.x / DT;
	if (Math.abs(desired.z) > 1e-6 && Math.abs(moved.z) < Math.abs(desired.z) * 0.5) f.vel.z = moved.z / DT;
	// Moving up never counts as landing.
	f.grounded = grounded && f.vel.y <= 0;
	if (f.grounded) {
		if (f.vel.y < 0) f.vel.y = 0;
		f.stoodAt = f.pos.y;
		f.coyote = COYOTE_TICKS;
		f.airMoves = 0;
		f.springs = 0;
		f.airJumps = 0;
		f.airPowers = 0;
		f.airTicks = 0;
		f.wallTicks = 0;
		f.gliding = false;
	} else {
		f.airTicks++;
		if (f.coyote > 0) f.coyote--;
	}
}

/** Turn toward a point at the fighter's turn rate. */
export function faceToward(f: FighterState, target: Vec3): void {
	const dx = target.x - f.pos.x;
	const dz = target.z - f.pos.z;
	if (dx * dx + dz * dz < 1e-6) return;
	const want = maths.atan2(dx, dz);
	const step = f.def.turnRate * DT;
	const delta = angleDelta(f.facing, want);
	f.facing += Math.max(-step, Math.min(step, delta));
	// Keep facing in (-π, π] so it never drifts.
	f.facing = maths.atan2(maths.sin(f.facing), maths.cos(f.facing));
}

/** Unit forward vector on the ground plane. */
export function forwardOf(f: Readonly<FighterState>): { x: number; z: number } {
	return { x: maths.sin(f.facing), z: maths.cos(f.facing) };
}
