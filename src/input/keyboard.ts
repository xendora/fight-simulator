import { BUTTON_NAMES, Button, type ButtonName } from "../sim/input";

export interface KeyBindings {
	forward: string[];
	back: string[];
	left: string[];
	right: string[];
	buttons: Record<ButtonName, string[]>;
}

/** Player 1 keys (KeyboardEvent.code, so they follow physical key positions on any layout). */
export const DEFAULT_KEYS: KeyBindings = {
	forward: ["KeyW"],
	back: ["KeyS"],
	left: ["KeyA"],
	right: ["KeyD"],
	buttons: {
		Punch: ["KeyJ"],
		Kick: ["KeyK"],
		Grab: ["KeyI"],
		Block: ["KeyL"],
		Jump: ["Space"],
		Dodge: ["ShiftLeft", "ShiftRight"],
		Tear: ["KeyU"],
		Clap: ["KeyN"],
	},
};

export interface PadSample {
	/** Stick right, −1..1. */
	x: number;
	/** Stick forward (away from the player), −1..1. */
	y: number;
	buttons: number;
	/**
	 * Those of the buttons that were tapped since the last sample and are up again: a press, not a hold.
	 * (A sample is used for every tick of its frame, and on a slow machine that is many: see `HumanController.held`.)
	 */
	taps?: number;
}

/**
 * Keyboard state, sampled once per frame. A key that went down and up again
 * between two samples still counts as held for one sample, so fast taps are
 * never lost.
 */
export class KeyboardSource {
	private readonly down = new Set<string>();
	private readonly tapped = new Set<string>();
	private readonly bound: Set<string>;

	constructor(
		private readonly target: Window,
		private readonly keys: KeyBindings = DEFAULT_KEYS,
	) {
		this.bound = new Set([
			...keys.forward,
			...keys.back,
			...keys.left,
			...keys.right,
			...Object.values(keys.buttons).flat(),
		]);
		target.addEventListener("keydown", this.onDown);
		target.addEventListener("keyup", this.onUp);
		target.addEventListener("blur", this.onBlur);
	}

	sample(): PadSample {
		const held = (codes: string[]) => codes.some((c) => this.down.has(c) || this.tapped.has(c));
		const axis = (neg: string[], pos: string[]) => (held(pos) ? 1 : 0) - (held(neg) ? 1 : 0);
		let buttons = 0;
		let taps = 0;
		for (const name of BUTTON_NAMES) {
			const codes = this.keys.buttons[name];
			if (!held(codes)) continue;
			buttons |= Button[name];
			if (!codes.some((c) => this.down.has(c))) taps |= Button[name];
		}
		const out = {
			x: axis(this.keys.left, this.keys.right),
			y: axis(this.keys.back, this.keys.forward),
			buttons,
			taps,
		};
		this.tapped.clear();
		return out;
	}

	dispose(): void {
		this.target.removeEventListener("keydown", this.onDown);
		this.target.removeEventListener("keyup", this.onUp);
		this.target.removeEventListener("blur", this.onBlur);
	}

	private readonly onDown = (e: KeyboardEvent) => {
		if (!this.bound.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
		e.preventDefault();
		if (!e.repeat) this.tapped.add(e.code);
		this.down.add(e.code);
	};

	private readonly onUp = (e: KeyboardEvent) => {
		this.down.delete(e.code);
	};

	private readonly onBlur = () => {
		this.down.clear();
	};
}
