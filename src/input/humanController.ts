import { type InputFrame, makeInput, NEUTRAL } from "../sim/input";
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
	/** Is a menu up? What's pressed is the menu's then, not the fight's. */
	private menu = false;
	/** Buttons pressed for a menu and still held: nothing to the fight until they're let go of. */
	private spent = 0;
	/** Did a button go down in the last sample (with no menu up)? */
	pressed = false;
	/** The gamepad last played with (its index), or -1 if the last thing pressed was on the keyboard. */
	onPad = -1;
	/** Called as a button of the gamepad goes down (the browser says nothing when one does). */
	onPadPress: (() => void) | null = null;

	constructor(target: Window) {
		this.keyboard = new KeyboardSource(target);
	}

	/**
	 * A menu has come up, or gone. While one is up, nothing pressed is a move, and nothing pressed for it is one
	 * afterwards: tapped, it's forgotten, and held on, it does nothing till it's let go of. (Every button tapped in
	 * the pause menu once came out as moves on Resume, all at once.) What was held from before it came up, a guard
	 * or a charge, is still held after if it is; and a direction counts whenever it's held.
	 */
	set inMenu(up: boolean) {
		// (Going, by a press: that was the menu's too, and may not have been read yet.)
		if (this.menu && !up) this.sample();
		this.menu = up;
	}

	get inMenu(): boolean {
		return this.menu;
	}

	/** Sample devices once per rendered frame (while a menu's up too: what it's given has to be seen to go by). */
	read(viewYaw: number): InputFrame {
		const { x, y, buttons } = this.sample();
		if (this.menu) return NEUTRAL;
		const w = screenToWorld(x, y, viewYaw);
		return makeInput(w.x, w.z, buttons);
	}

	private sample(): PadSample {
		const k = this.keyboard.sample();
		const p: PadSample | null = this.gamepad.sample();
		const all = k.buttons | (p?.buttons ?? 0);
		const fresh = (k.fresh ?? 0) | (p?.fresh ?? 0);
		this.pressed = !this.menu && fresh !== 0;
		// (Let go of, or pressed again for the fight, a button is the fight's again.)
		this.spent = this.menu ? (this.spent | fresh) & all : this.spent & all & ~fresh;
		if (k.x !== 0 || k.y !== 0 || k.buttons !== 0) this.onPad = -1;
		else if (p && (p.x !== 0 || p.y !== 0 || p.buttons !== 0)) this.onPad = this.gamepad.index;
		if (p?.fresh) this.onPadPress?.();
		// (A button the gamepad still holds is held, whatever the keyboard did.)
		this.taps = this.menu ? 0 : (k.taps ?? 0) & ~(p?.buttons ?? 0);
		return { x: k.x + (p?.x ?? 0), y: k.y + (p?.y ?? 0), buttons: all & ~this.spent };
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
