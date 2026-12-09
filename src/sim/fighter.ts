import type { FighterDef } from "../content/fighters";
import type { GrabFinish } from "../content/grabs";
import type { AttackButton, MoveId } from "../content/moves";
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
export const ACTION_BUFFER_TICKS = 8;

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
	/** Had an attack parried: dazed, can't act, and the next hit is a counter. */
	| "stunned"
	| "dodge"
	/** Recovering from an air attack that hit the ground. */
	| "landing"
	| "ko"
	/** Reaching out to grab (and stuck in place if it catches nothing). */
	| "grab"
	/** Holding the opponent, choosing a finish. */
	| "hold"
	/** Throwing the held opponent. */
	| "throw"
	/** Slamming the held opponent to the floor. */
	| "takedown"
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
	/** Bending to pick a prop up and lifting it overhead. */
	| "lift"
	/** Walking with a prop held overhead. */
	| "carry"
	/** Throwing the prop held overhead. */
	| "throwProp";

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
	/** Guard only: still inside the parry window. */
	parryOk: boolean;
	/** Dodge: direction of travel. Thrown: the throw direction. */
	dirX?: number;
	dirZ?: number;
	/**
	 * Held: what the grabber is doing with them, and the frame of this action
	 * it started on. Launched: "throw" while flying from a throw.
	 */
	finish?: GrabFinish | "legSmash";
	finishFrom?: number;
	/** Held in a throw: where the grabber stood when it started. */
	originX?: number;
	originZ?: number;
	/** Thrown: damage they take on hitting the floor, and which throw it was. */
	landDamage?: number;
	landKind?: "throw" | "legSmash";
	/** Thrown: the body's forward tilt when let go, and on landing (degrees), for the tumble in between. */
	spinFrom?: number;
	spinTo?: number;
	/** Aimed dive: the velocity it locked in. */
	diveVel?: Vec3;
	/** No dive this time (nothing below to dive at), or the dive ended on contact. */
	diveOff?: boolean;
	/** A ground starter that can still be charged: the button that holds it. */
	chargeButton?: AttackButton;
	/** Frames held at the wind-up so far, and whether it's being held this tick (the clock stops). */
	charge?: number;
	charging?: boolean;
	/** Set when a charged strike is let go: 0 (just charged) to 1 (full power). */
	power?: number;
	/**
	 * A strike that connected: where it met the opponent's body (world), so
	 * the striking hand or foot can be drawn touching it.
	 */
	strikeAt?: Vec3;
	/** Launched: already bounced off the floor once (the next landing skids). */
	bounced?: boolean;
	/** Flying: already slammed into something this flight (it only hurts once). */
	slammed?: boolean;
	/** Landing: how hard it was, 0 (a drop of about 2 m) to 1 (the highest jump). */
	impact?: number;
	/** Knocked down: already stomped on or leg-grabbed while lying here (only once per knockdown). */
	floorPunished?: boolean;
	/** Stomp: height it started from, ticks Dodge was held, and whether it's plunging yet. */
	stompFrom?: number;
	stompHold?: number;
	plunging?: boolean;
	/** Stomp: the frame the plunge began. */
	plungeFrom?: number;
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
}

export interface BufferedPress {
	button: AttackButton | "Grab" | "Block" | "Dodge";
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
	coyote: number;
	jumpBuffer: number;
	/** Ticks jump has been held on the ground, crouched and charging (0 when not). */
	jumpCharge: number;
	/** The prop held overhead (-1: none), and its half-width (for where the hands go). */
	holding: number;
	holdingHalf: number;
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
	/** Times hit while already airborne in this combo (keeps juggles finite). */
	juggles: number;
	/** Air attacks used since leaving the ground. */
	airMoves: number;
	lastHit: LastHit | null;
	lastHitTick: number;
	/** Downed for good. */
	koed: boolean;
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
		coyote: COYOTE_TICKS,
		jumpBuffer: 0,
		jumpCharge: 0,
		holding: -1,
		holdingHalf: 0,
		prevButtons: 0,
		jumps: 0,
		hp: def.maxHp,
		action: freeAction(),
		hitStop: 0,
		buffer: null,
		comboHits: 0,
		comboDamage: 0,
		juggles: 0,
		airMoves: 0,
		lastHit: null,
		lastHitTick: -1000,
		koed: false,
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
	// Latest press wins; attacks outrank grab, block and dodge when pressed together.
	const order: [number, BufferedPress["button"]][] = [
		[Button.Dodge, "Dodge"],
		[Button.Block, "Block"],
		[Button.Grab, "Grab"],
		[Button.Kick, "Kick"],
		[Button.Punch, "Punch"],
	];
	for (const [bit, button] of order) {
		if (pressed & bit) f.buffer = { button, moveX: input.moveX, moveZ: input.moveZ, ticks: ACTION_BUFFER_TICKS };
	}
}

/** Age the input buffers by one tick (not called during hit-stop). */
export function ageBuffers(f: FighterState): void {
	if (f.jumpBuffer > 0) f.jumpBuffer--;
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
	const crouched = f.jumpCharge > 0 ? JUMP_CHARGE_SPEED : 1;
	const targetX = input.moveX * def.runSpeed * speedScale * crouched;
	const targetZ = input.moveZ * def.runSpeed * speedScale * crouched;
	approachHorizontal(f, targetX, targetZ, (f.grounded ? def.groundAccel : def.airAccel) * DT);

	if (canJump && onGround && !held && (f.jumpCharge > 0 || f.jumpBuffer > 0)) {
		leap(f, jumpHeightFor(def, f.jumpCharge));
	}
	return fall(f);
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
export function fall(f: FighterState): Vec3 {
	if (f.grounded && f.vel.y <= 0) {
		f.vel.y = 0;
		return { x: f.vel.x * DT, y: 0, z: f.vel.z * DT };
	}
	f.vel.y -= f.def.gravity * DT;
	return { x: f.vel.x * DT, y: f.vel.y * DT, z: f.vel.z * DT };
}

function approachHorizontal(f: FighterState, tx: number, tz: number, maxDelta: number): void {
	const dx = tx - f.vel.x;
	const dz = tz - f.vel.z;
	const d = Math.hypot(dx, dz);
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
		f.coyote = COYOTE_TICKS;
		f.airMoves = 0;
	} else if (f.coyote > 0) {
		f.coyote--;
	}
}

/** Turn toward a point at the fighter's turn rate. */
export function faceToward(f: FighterState, target: Vec3): void {
	const dx = target.x - f.pos.x;
	const dz = target.z - f.pos.z;
	if (dx * dx + dz * dz < 1e-6) return;
	const want = Math.atan2(dx, dz);
	const step = f.def.turnRate * DT;
	const delta = angleDelta(f.facing, want);
	f.facing += Math.max(-step, Math.min(step, delta));
	// Keep facing in (-π, π] so it never drifts.
	f.facing = Math.atan2(Math.sin(f.facing), Math.cos(f.facing));
}

/** Unit forward vector on the ground plane. */
export function forwardOf(f: Readonly<FighterState>): { x: number; z: number } {
	return { x: Math.sin(f.facing), z: Math.cos(f.facing) };
}
