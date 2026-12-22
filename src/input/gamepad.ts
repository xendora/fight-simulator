import { Button } from "../sim/input";
import type { PadSample } from "./keyboard";

const DEADZONE = 0.2;

/** Standard-mapping button index → game button. */
const PAD_BUTTONS: [number, number][] = [
	[0, Button.Jump], // A / Cross
	[2, Button.Punch], // X / Square
	[3, Button.Kick], // Y / Triangle
	[1, Button.Grab], // B / Circle
	[5, Button.Block], // RB / R1
	[7, Button.Block], // RT / R2
	[4, Button.Dodge], // LB / L1
	[6, Button.Tear], // LT / L2
	[11, Button.Clap], // R3 (the right stick, pressed)
];

/** The gamepad that's read: the first there is that's connected, if any. */
export function firstPad(): Gamepad | null {
	const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
	return pads.find((p) => p?.connected) ?? null;
}

/** Reads the first connected gamepad, if any. */
export class GamepadSource {
	/** Which it was that was last read, and what was held on it. */
	index = -1;
	private last = 0;

	sample(): PadSample | null {
		const pad = firstPad();
		if (!pad) {
			this.last = 0;
			return null;
		}
		this.index = pad.index;
		let x = pad.axes[0] ?? 0;
		let y = -(pad.axes[1] ?? 0);
		const len = Math.hypot(x, y);
		if (len < DEADZONE) {
			x = 0;
			y = 0;
		} else {
			// Rescale so movement starts from zero at the edge of the dead zone.
			const scaled = Math.min(1, (len - DEADZONE) / (1 - DEADZONE));
			x = (x / len) * scaled;
			y = (y / len) * scaled;
		}
		let buttons = 0;
		for (const [index, button] of PAD_BUTTONS) if (pad.buttons[index]?.pressed) buttons |= button;
		// D-pad as a fallback stick.
		if (x === 0 && y === 0) {
			x = (pad.buttons[15]?.pressed ? 1 : 0) - (pad.buttons[14]?.pressed ? 1 : 0);
			y = (pad.buttons[12]?.pressed ? 1 : 0) - (pad.buttons[13]?.pressed ? 1 : 0);
		}
		const fresh = buttons & ~this.last;
		this.last = buttons;
		return { x, y, buttons, fresh };
	}
}
