import type { FighterDef } from "../content/fighters";
import { Button, type InputFrame, isHeld } from "./input";
import { DT } from "./time";
import { angleDelta, type Vec3, vec3 } from "./vec";

/** Ticks after walking off a ledge during which a jump still works. */
export const COYOTE_TICKS = 6;
/** Ticks a jump press is remembered before landing. */
export const JUMP_BUFFER_TICKS = 6;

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
}

export function createFighter(
	index: 0 | 1,
	def: FighterDef,
	spawn: Vec3,
	facing: number,
): FighterState {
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
	};
}

export function jumpSpeed(def: FighterDef): number {
	return Math.sqrt(2 * def.gravity * def.jumpHeight);
}

/** Height from the feet to the capsule centre. */
export function centreOffset(def: FighterDef): number {
	return def.radius + def.halfHeight;
}

/**
 * Work out the velocity for this tick from input and return the movement the
 * fighter wants to make. Collision is resolved afterwards by the caller.
 */
export function planMove(f: FighterState, input: InputFrame): Vec3 {
	const def = f.def;
	const pressed = input.buttons & ~f.prevButtons;
	if (pressed & Button.Jump) f.jumpBuffer = JUMP_BUFFER_TICKS;

	// Horizontal: move the velocity toward the target by at most accel·dt.
	const targetX = input.moveX * def.runSpeed;
	const targetZ = input.moveZ * def.runSpeed;
	const maxDelta = (f.grounded ? def.groundAccel : def.airAccel) * DT;
	const dx = targetX - f.vel.x;
	const dz = targetZ - f.vel.z;
	const d = Math.hypot(dx, dz);
	if (d <= maxDelta) {
		f.vel.x = targetX;
		f.vel.z = targetZ;
	} else {
		f.vel.x += (dx / d) * maxDelta;
		f.vel.z += (dz / d) * maxDelta;
	}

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

	f.vel.y -= def.gravity * DT;
	return { x: f.vel.x * DT, y: f.vel.y * DT, z: f.vel.z * DT };
}

/** Apply the movement collision allowed and update ground state. */
export function finishMove(
	f: FighterState,
	desired: Vec3,
	moved: Vec3,
	grounded: boolean,
	input: InputFrame,
): void {
	f.pos.x += moved.x;
	f.pos.y += moved.y;
	f.pos.z += moved.z;
	// Bumped a ceiling while rising.
	if (f.vel.y > 0 && moved.y < desired.y - 1e-4) f.vel.y = 0;
	f.grounded = grounded;
	if (grounded) {
		if (f.vel.y < 0) f.vel.y = 0;
		f.coyote = COYOTE_TICKS;
	} else if (f.coyote > 0) {
		f.coyote--;
	}
	if (f.jumpBuffer > 0) f.jumpBuffer--;
	f.prevButtons = input.buttons;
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
