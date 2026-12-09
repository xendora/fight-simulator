import type { FighterDef } from "../content/fighters";
import type { GrabFinish } from "../content/grabs";
import type { AttackButton, MoveId } from "../content/moves";
import { Button, type InputFrame, isHeld } from "./input";
import { DT } from "./time";
import { angleDelta, type Vec3, vec3 } from "./vec";

/** Ticks after walking off a ledge during which a jump still works. */
export const COYOTE_TICKS = 6;
/** Ticks a jump press is remembered before landing. */
export const JUMP_BUFFER_TICKS = 6;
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
	| "held";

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
	finish?: GrabFinish;
	finishFrom?: number;
	/** Held in a throw: where the grabber stood when it started. */
	originX?: number;
	originZ?: number;
	/** Thrown: damage they take on hitting the floor. */
	landDamage?: number;
	/** Aimed dive: the velocity it locked in. */
	diveVel?: Vec3;
	/** No dive this time (nothing below to dive at), or the dive ended on contact. */
	diveOff?: boolean;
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
	/** Rising from a jump that can still be cut short by releasing the button. */
	jumpRising: boolean;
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
		jumpRising: false,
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

export function jumpSpeed(def: FighterDef): number {
	return Math.sqrt(2 * def.gravity * def.jumpHeight);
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
 */
export function locomotion(f: FighterState, input: InputFrame, speedScale = 1): Vec3 {
	const def = f.def;
	const targetX = input.moveX * def.runSpeed * speedScale;
	const targetZ = input.moveZ * def.runSpeed * speedScale;
	approachHorizontal(f, targetX, targetZ, (f.grounded ? def.groundAccel : def.airAccel) * DT);

	// Jump, with coyote time and an input buffer.
	if (f.jumpBuffer > 0 && (f.grounded || f.coyote > 0)) {
		f.vel.y = jumpSpeed(def);
		f.grounded = false;
		f.coyote = 0;
		f.jumpBuffer = 0;
		f.jumpRising = true;
		f.jumps++;
	}
	if (f.jumpRising && f.vel.y > 0 && !isHeld(input, Button.Jump)) {
		f.vel.y *= def.jumpCut;
		f.jumpRising = false;
	}
	if (f.vel.y <= 0) f.jumpRising = false;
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
