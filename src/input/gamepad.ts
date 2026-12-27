import { BUTTON_NAMES, Button, type ButtonName } from "../sim/input";
import { type Bindings, copyTo, give, readInto, written } from "./bindings";
import { type PadMake, renamed } from "./inHand";
import type { PadSample } from "./keyboard";
import { BACK, DPAD, GUIDE, LEFT_STICK, padPicture, RIGHT_STICK, START } from "./padPictures";

const DEADZONE = 0.2;
/** How far over the stick has to go to be somebody's doing: worn ones wander a little by themselves. */
const PUSHED = 0.5;
/**
 * Pressed in with it as far over as this, the left stick is no thunderclap: it's a hard push that clicked it, and the
 * clap would root them where they stand in the middle of a run.
 */
const SLIP = 0.6;

/** What each button of a gamepad does, by its place in the browser's standard layout (see padPictures.ts). */
export type PadBindings = Record<ButtonName, number[]>;

export const DEFAULT_PAD: Readonly<PadBindings> = {
	Punch: [2], // X / Square
	Kick: [3], // Y / Triangle
	Grab: [1], // B / Circle
	Block: [5], // RB / R1
	Jump: [0], // A / Cross
	Dodge: [4], // LB / L1
	Tear: [6], // LT / L2
	// (The left one leaves the thumb on the punches where it is, and nobody walks while they gather a clap.)
	Clap: [RIGHT_STICK, LEFT_STICK],
	Slow: [7], // RT / R2
};
/** Every one that can be given to anything, for whoever's own buttons are from before there was bullet time. */
const SPARE_BUTTONS = [7, 6, 5, 4, LEFT_STICK, RIGHT_STICK, 3, 2, 1, 0];

const copyOf = (p: Readonly<PadBindings>): PadBindings =>
	Object.fromEntries(BUTTON_NAMES.map((n) => [n, [...p[n]]])) as PadBindings;

/**
 * The gamepad's buttons in use: the usual ones, unless the player has changed them (Controls, then Change buttons, with
 * a gamepad in hand). One table, changed in place, as the keyboard's is (`KEYS`): it's read as it plays, and everything
 * that names a button names it from here.
 */
export const PAD: PadBindings = copyOf(DEFAULT_PAD);

/**
 * Buttons that are always what they are, and can't be given to anything: Start pauses, View (or Back, or Share) shows
 * the move list, and the D-pad moves, as the stick does. (The one in the middle is the system's.)
 */
export const KEPT_BUTTONS: ReadonlySet<number> = new Set([BACK, START, ...DPAD, GUIDE]);

const bindings = (pad: PadBindings): Bindings<ButtonName, number> => ({
	actions: BUTTON_NAMES,
	of: (a) => pad[a],
	newer: { action: "Slow", spare: SPARE_BUTTONS },
});

/** What a button does in a fight, if anything. */
export function padBoundTo(button: number, pad: PadBindings = PAD): ButtonName | null {
	return BUTTON_NAMES.find((n) => pad[n].includes(button)) ?? null;
}

/** Give something this button, and whatever had it before this one's old one. A kept one can't be given: false. */
export function rebindPad(action: ButtonName, button: number, pad: PadBindings = PAD): boolean {
	if (KEPT_BUTTONS.has(button)) return false;
	give(bindings(pad), action, button);
	renamed();
	return true;
}

/** Back to the usual buttons. */
export function resetPad(pad: PadBindings = PAD): void {
	copyTo(bindings(pad), bindings(DEFAULT_PAD));
	renamed();
}

/** The buttons as they're kept between visits (JSON). */
export function padToSave(pad: PadBindings = PAD): string {
	return written(bindings(pad));
}

/** Buttons kept from a visit before, read leniently (see `readInto`). False if there were none to read. */
export function loadPad(saved: string | null, pad: PadBindings = PAD): boolean {
	const fits = (b: unknown): b is number =>
		Number.isInteger(b) && (b as number) >= 0 && (b as number) < GUIDE && !KEPT_BUTTONS.has(b as number);
	const read = readInto(bindings(pad), saved, bindings(DEFAULT_PAD), fits);
	if (read) renamed();
	return read;
}

/** The buttons that do something, as this make of gamepad has them on it. */
export function buttonsFor(action: ButtonName, make: PadMake, pad: PadBindings = PAD): string[] {
	return pad[action].map((b) => padPicture(b, make));
}

/** Whose make a gamepad is, by what the browser says it is (Xbox's lettering is on most of the others). */
export function makeOf(id: string | undefined): PadMake {
	if (/054c|playstation|dualshock|dualsense|^wireless controller/i.test(id ?? "")) return "playstation";
	if (/057e|joy-con|^pro controller/i.test(id ?? "")) return "nintendo";
	return "xbox";
}

/** The gamepads there are. */
export const connected = (): Gamepad[] =>
	(typeof navigator.getGamepads === "function" ? navigator.getGamepads() : []).filter(
		(p): p is Gamepad => p?.connected === true,
	);

/** Every button that's down on it, a bit each. */
export function heldOn(pad: Gamepad): number {
	let held = 0;
	for (let i = 0; i <= GUIDE; i++) if (pad.buttons[i]?.pressed) held |= 1 << i;
	return held;
}

/**
 * Reads the gamepad being played with: of those there are, the one last touched (the first, till one has been). Or only
 * ever the one (`only`, by its index), for whoever has one of their own (see pair.ts).
 */
export class GamepadSource {
	/** Which it was that was last read. */
	index = -1;
	/** Has one been touched since the last sample: a button gone down (any of them), or the stick pushed over? */
	touched = false;
	/** Has a button gone down? */
	pressed = false;
	/** What each of them was doing at the last sample: the buttons down, and whether its stick was over. */
	private was = new Map<number, { held: number; over: boolean }>();
	/** The game's buttons held at the last sample. */
	private last = 0;
	/** The left stick was clicked by being pushed hard, and hasn't been let go of since (see `SLIP`). */
	private slipped = false;

	constructor(
		private readonly table: PadBindings = PAD,
		public only: number | null = null,
	) {}

	/** The one being played with, as it is now (null: there's none). */
	get pad(): Gamepad | null {
		return this.among(this.there());
	}

	/** Those it can read. */
	private there(): Gamepad[] {
		const all = connected();
		return this.only === null ? all : all.filter((p) => p.index === this.only);
	}

	private among(pads: readonly Gamepad[]): Gamepad | null {
		return pads.find((p) => p.index === this.index) ?? pads[0] ?? null;
	}

	/** Which of them has been touched since the last sample, if any has: that's the one to read. */
	private look(pads: readonly Gamepad[]): void {
		const was = this.was;
		this.was = new Map();
		this.touched = false;
		this.pressed = false;
		for (const p of pads) {
			const now = { held: heldOn(p), over: Math.hypot(p.axes[0] ?? 0, p.axes[1] ?? 0) > PUSHED };
			const before = was.get(p.index);
			this.was.set(p.index, now);
			const down = (now.held & ~(before?.held ?? 0)) !== 0;
			if (!down && (!now.over || before?.over)) continue;
			this.index = p.index;
			this.touched = true;
			this.pressed ||= down;
		}
	}

	sample(): PadSample | null {
		const pads = this.there();
		this.look(pads);
		const pad = this.among(pads);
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
		const down = (i: number) => pad.buttons[i]?.pressed === true;
		if (!down(LEFT_STICK)) this.slipped = false;
		else if (len > SLIP && (this.last & (Button.Clap | Button.Slow)) === 0) this.slipped = true;
		let buttons = 0;
		for (const name of BUTTON_NAMES) {
			const slip = (name === "Clap" || name === "Slow") && this.slipped;
			if (this.table[name].some((i) => down(i) && !(slip && i === LEFT_STICK))) buttons |= Button[name];
		}
		// D-pad as a fallback stick.
		if (x === 0 && y === 0) {
			const [up, back, left, right] = DPAD.map(down);
			x = (right ? 1 : 0) - (left ? 1 : 0);
			y = (up ? 1 : 0) - (back ? 1 : 0);
		}
		const fresh = buttons & ~this.last;
		this.last = buttons;
		return { x, y, buttons, fresh };
	}
}
