import { type InputFrame, makeInput } from "../sim/input";
import { GamepadSource } from "./gamepad";
import { KeyboardSource, type PadSample } from "./keyboard";

/**
 * Turn a stick direction on screen into a direction on the ground. viewYaw
 * is the camera's yaw (0 = camera on +z looking toward −z).
 */
export function screenToWorld(x: number, y: number, viewYaw: number): { x: number; z: number } {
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
	/** The buttons of the last sample that were only tapped (down and up again before it was taken). */
	private taps = 0;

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
		// (A button the gamepad still holds is held, whatever the keyboard did.)
		this.taps = (k.taps ?? 0) & ~(p?.buttons ?? 0);
		return makeInput(w.x, w.z, k.buttons | (p?.buttons ?? 0));
	}

	/**
	 * The last sample as it stands after its first tick: without the buttons that were only tapped. A frame
	 * that runs several ticks (a slow machine runs up to fifteen) gives the first tick the sample and the rest
	 * this, so a tap is a press for one tick, as it is at full speed. Reused for them all it would be a hold:
	 * a tapped punch held past `CHARGE.min` becomes a charged one, and a tapped dodge a sprint.
	 */
	held(sample: InputFrame): InputFrame {
		if (this.taps === 0) return sample;
		return { moveX: sample.moveX, moveZ: sample.moveZ, buttons: sample.buttons & ~this.taps };
	}

	dispose(): void {
		this.keyboard.dispose();
	}
}
