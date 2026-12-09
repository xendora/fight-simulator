import { type InputFrame, makeInput } from "../sim/input";
import { GamepadSource } from "./gamepad";
import { KeyboardSource, type PadSample } from "./keyboard";

/**
 * Turn a stick direction on screen into a direction on the ground. viewYaw
 * is the camera's yaw (0 = camera on +z looking toward −z).
 */
export function screenToWorld(
	x: number,
	y: number,
	viewYaw: number,
): { x: number; z: number } {
	const fx = -Math.sin(viewYaw);
	const fz = -Math.cos(viewYaw);
	// right = forward × up
	const rx = -fz;
	const rz = fx;
	return { x: rx * x + fx * y, z: rz * x + fz * y };
}

/** Keyboard and gamepad merged into the same input frames the AI produces. */
export class HumanController {
	readonly keyboard: KeyboardSource;
	readonly gamepad = new GamepadSource();

	constructor(target: Window) {
		this.keyboard = new KeyboardSource(target);
	}

	/** Sample devices once per rendered frame. */
	read(viewYaw: number): InputFrame {
		const k = this.keyboard.sample();
		const p: PadSample | null = this.gamepad.sample();
		const x = k.x + (p?.x ?? 0);
		const y = k.y + (p?.y ?? 0);
		const w = screenToWorld(x, y, viewYaw);
		return makeInput(w.x, w.z, k.buttons | (p?.buttons ?? 0));
	}

	dispose(): void {
		this.keyboard.dispose();
	}
}
