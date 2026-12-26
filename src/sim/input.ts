import * as maths from "../maths";

/** One button per bit. The AI and the human both produce these. */
export const Button = {
	Punch: 1 << 0,
	Kick: 1 << 1,
	Grab: 1 << 2,
	Block: 1 << 3,
	Jump: 1 << 4,
	Dodge: 1 << 5,
	Tear: 1 << 6,
	Clap: 1 << 7,
	/** Bullet time (see BULLET_TIME). */
	Slow: 1 << 8,
} as const;
export type ButtonName = keyof typeof Button;
export const BUTTON_NAMES = Object.keys(Button) as ButtonName[];

/**
 * What a controller says for one tick. Movement is already in world space
 * (x, z on the ground plane, length ≤ 1), so the simulation never needs to
 * know where the camera is.
 */
export interface InputFrame {
	readonly moveX: number;
	readonly moveZ: number;
	readonly buttons: number;
}

export const NEUTRAL: InputFrame = Object.freeze({
	moveX: 0,
	moveZ: 0,
	buttons: 0,
});

const STEPS = 127;
/** Every button there is. */
const ALL = Object.values(Button).reduce((all, b) => all | b, 0);

/**
 * Clamp to the unit circle and snap to 1/127 steps so inputs record compactly and replay exactly. (And no minus nought:
 * written down and read back it's a nought like any other, and the way it points is half a turn from there, `atan2`
 * says. Two fights in six went another way for it.)
 */
export function makeInput(moveX: number, moveZ: number, buttons: number): InputFrame {
	let x = Number.isFinite(moveX) ? moveX : 0;
	let z = Number.isFinite(moveZ) ? moveZ : 0;
	const len = maths.hypot(x, z);
	if (len > 1) {
		x /= len;
		z /= len;
	}
	let qx = Math.round(x * STEPS);
	let qz = Math.round(z * STEPS);
	// Rounding can push a diagonal just past length 1; round toward zero instead.
	if (qx * qx + qz * qz > STEPS * STEPS) {
		qx = Math.trunc(x * STEPS);
		qz = Math.trunc(z * STEPS);
	}
	return { moveX: qx / STEPS + 0, moveZ: qz / STEPS + 0, buttons: buttons & ALL };
}

export function isHeld(input: InputFrame, button: number): boolean {
	return (input.buttons & button) !== 0;
}
