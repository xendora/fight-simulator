import { BUTTON_NAMES, Button, type ButtonName } from "../sim/input";
import { type Bindings, copyTo, give, readInto, written } from "./bindings";
import { buttonsFor } from "./gamepad";
import { type Device, inHand, renamed } from "./inHand";
import { BACK, padPicture, START, STICK } from "./padPictures";
import { PAUSE, THUMB_STICK, thumbPicture } from "./touchPictures";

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
		Slow: ["KeyO"],
	},
};
/** What bullet time goes on for somebody whose own keys, kept from before there was any, have that one taken: what's free of these. */
const SPARE_KEYS = [..."YHEQFGCVXZBTR"].map((c) => `Key${c}`);

function copyOf(k: KeyBindings): KeyBindings {
	return {
		forward: [...k.forward],
		back: [...k.back],
		left: [...k.left],
		right: [...k.right],
		buttons: Object.fromEntries(BUTTON_NAMES.map((n) => [n, [...k.buttons[n]]])) as Record<ButtonName, string[]>,
	};
}

/**
 * The keys in use: the usual ones, unless the player has changed them (Controls, then Change keys). One
 * table, changed in place: the keyboard reads it as it plays, and everything that names a key names it from
 * here (`keyFor`, `keysOf`), so a key changed is changed everywhere at once. (A gamepad has its own: `PAD`.)
 */
export const KEYS: KeyBindings = copyOf(DEFAULT_KEYS);

/**
 * Bumped whenever a key would be named another way (`KEYS` changed, or `PAD`, or the player picked up the other of the
 * two), for anything that writes the names out once and keeps it.
 */
export { namesVersion as keysVersion } from "./inHand";

/** What can be given a key of its own, and what it's called. */
export type Action = "forward" | "back" | "left" | "right" | ButtonName;
export const ACTIONS: readonly { action: Action; name: string }[] = [
	{ action: "forward", name: "Forward" },
	{ action: "back", name: "Back" },
	{ action: "left", name: "Left" },
	{ action: "right", name: "Right" },
	{ action: "Punch", name: "Punch" },
	{ action: "Kick", name: "Kick" },
	{ action: "Grab", name: "Grab" },
	{ action: "Block", name: "Block" },
	{ action: "Jump", name: "Jump" },
	{ action: "Dodge", name: "Dodge" },
	{ action: "Tear", name: "Tear through" },
	{ action: "Clap", name: "Own power" },
	{ action: "Slow", name: "Bullet time" },
];

/** What a key that's always the same does: pause the fight, or show the move list while it waits. */
export type Kept = "pause" | "moves";
/** On the keyboard and on a gamepad (Esc and Start, M and View): they can't be given to anything (`KEPT_BUTTONS`). */
const KEPT: Record<Kept, { key: string; button: number }> = {
	pause: { key: "Escape", button: START },
	moves: { key: "KeyM", button: BACK },
};
export const KEPT_KEYS: ReadonlySet<string> = new Set(Object.values(KEPT).map((k) => k.key));

const MOVES_WAY: ReadonlySet<string> = new Set(["forward", "back", "left", "right"]);
const codesOf = (keys: KeyBindings, action: Action): string[] =>
	MOVES_WAY.has(action) ? keys[action as "forward"] : keys.buttons[action as ButtonName];
const bindings = (keys: KeyBindings): Bindings<Action, string> => ({
	actions: ACTIONS.map((a) => a.action),
	of: (a) => codesOf(keys, a),
	newer: { action: "Slow", spare: SPARE_KEYS },
});

const NAMED: Record<string, string> = {
	Escape: "Esc",
	Space: "Space",
	ShiftLeft: "Shift",
	ShiftRight: "Shift",
	ControlLeft: "Ctrl",
	ControlRight: "Ctrl",
	AltLeft: "Alt",
	AltRight: "Alt",
	ArrowUp: "↑",
	ArrowDown: "↓",
	ArrowLeft: "←",
	ArrowRight: "→",
	Semicolon: ";",
	Quote: "'",
	Comma: ",",
	Period: ".",
	Slash: "/",
	Backslash: "\\",
	BracketLeft: "[",
	BracketRight: "]",
	Minus: "-",
	Equal: "=",
	Backquote: "`",
	CapsLock: "Caps Lock",
};

/** A key as it's written on the keyboard: "J", "Space", "Shift", "↑". */
export function keyName(code: string): string {
	if (NAMED[code]) return NAMED[code];
	const m = /^(Key|Digit)(.)$/.exec(code);
	if (m) return m[2] as string;
	if (code.startsWith("Numpad")) return `Num ${code.slice(6)}`;
	return code;
}

/** Whose keys are meant: a keyboard's with this table, or those of this device. (Not said: whatever's in hand.) */
export type On = KeyBindings | Device;
const deviceOf = (on?: On): Device => (on === undefined ? inHand() : typeof on === "string" ? on : "keyboard");

/**
 * Everything that does something, one by one: the keys as they're written (two that read the same, as the two Shifts
 * do, once), or with a gamepad or a touch screen in hand, pictures of its buttons (HTML). (On a screen the move list
 * hasn't a button of its own: it's in the pause menu.)
 */
function namesOf(action: Action | Kept, on?: On): string[] {
	const kept = action === "pause" || action === "moves" ? KEPT[action] : null;
	const device = deviceOf(on);
	if (device === "keyboard") {
		const codes = kept ? [kept.key] : codesOf(typeof on === "object" ? on : KEYS, action as Action);
		return [...new Set(codes.map(keyName))];
	}
	if (device === "touch") {
		return [kept ? PAUSE : MOVES_WAY.has(action) ? THUMB_STICK : thumbPicture(action as ButtonName)];
	}
	if (kept) return [padPicture(kept.button, device)];
	return MOVES_WAY.has(action) ? [STICK] : buttonsFor(action as ButtonName, device);
}

/** The key for something, for the device in hand: "J", "Shift", or the picture of a button ("RB / X", if two do it). */
export function keyFor(action: Action | Kept, on?: On): string {
	return namesOf(action, on).join(" / ");
}

/** The first of them alone, where there's room for no more (the power icons). */
export function oneKeyFor(action: Action | Kept, on?: On): string {
	return namesOf(action, on)[0] ?? "";
}

/** What moves, in the usual order: "W A S D", or the stick. */
export function moveKeys(on?: On): string {
	const device = deviceOf(on);
	if (device !== "keyboard") return device === "touch" ? THUMB_STICK : STICK;
	return (["forward", "left", "back", "right"] as const).map((a) => keyFor(a, on)).join(" ");
}

/** A string's presses, written as the move list has them (P a punch, K a kick), as the keys that make them. */
export function keysOf(inputs: string, on?: On): string {
	return inputs.replace(/[PK]/g, (c) => keyFor(c === "P" ? "Punch" : "Kick", on));
}

/** What breaks out of being hit: Block and Grab, together. (On a touch screen there's one button for the two of them.) */
export function breakKeys(on?: On): string[] {
	return deviceOf(on) === "touch" ? [thumbPicture("Break")] : [keyFor("Block", on), keyFor("Grab", on)];
}

/** What a super hurl takes, one after the other: hold of them, and then the throw. (There, too, the one button is both.) */
export function hurlKeys(on?: On): readonly [string, string] {
	const hurl = thumbPicture("Hurl");
	return deviceOf(on) === "touch" ? [hurl, hurl] : [keyFor("Grab", on), keyFor("Jump", on)];
}

/**
 * A text with the keys in it as they're set: {Punch} is what punches, {Move} the four that move, and {Break} all it
 * takes to break out of being hit ("L and I together").
 */
export function withKeys(text: string): string {
	const boxed = (key: string) => `<kbd>${key}</kbd>`;
	return text.replace(/\{(\w+)\}/g, (_, a: string) => {
		if (a === "Break") return `${breakKeys().map(boxed).join(" and ")}${breakKeys().length > 1 ? " together" : ""}`;
		return boxed(a === "Move" ? moveKeys() : keyFor(a as Action | Kept));
	});
}

/** What a key does in a fight, if anything. */
export function boundTo(code: string, keys: KeyBindings = KEYS): Action | null {
	return ACTIONS.find((a) => codesOf(keys, a.action).includes(code))?.action ?? null;
}

/**
 * Give something this key. Whatever had it before is given this one's old key in its place, so no key does
 * two things and nothing is left without one. A kept key (Esc, M) can't be given: false.
 */
export function rebind(action: Action, code: string, keys: KeyBindings = KEYS): boolean {
	if (KEPT_KEYS.has(code)) return false;
	give(bindings(keys), action, code);
	renamed();
	return true;
}

/** Back to the usual keys. */
export function resetKeys(keys: KeyBindings = KEYS): void {
	copyTo(bindings(keys), bindings(DEFAULT_KEYS));
	renamed();
}

/** The keys as they're kept between visits (JSON). */
export function keysToSave(keys: KeyBindings = KEYS): string {
	return written(bindings(keys));
}

/**
 * Keys kept from a visit before, read leniently: anything missing or odd is the usual key, and if that
 * leaves a key doing two things, it's the usual keys altogether. False if there were none to read.
 */
export function loadKeys(saved: string | null, keys: KeyBindings = KEYS): boolean {
	const fits = (c: unknown): c is string => typeof c === "string" && !KEPT_KEYS.has(c);
	const read = readInto(bindings(keys), saved, bindings(DEFAULT_KEYS), fits);
	if (read) renamed();
	return read;
}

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
	/** Those that have gone down since the last sample, held or not (a key repeating while it's held isn't down again). */
	fresh?: number;
}

/**
 * Keyboard state, sampled once per frame. A key that went down and up again
 * between two samples still counts as held for one sample, so fast taps are
 * never lost.
 */
export class KeyboardSource {
	private readonly down = new Set<string>();
	private readonly tapped = new Set<string>();

	constructor(
		private readonly target: Window,
		private readonly keys: KeyBindings = KEYS,
	) {
		target.addEventListener("keydown", this.onDown);
		target.addEventListener("keyup", this.onUp);
		target.addEventListener("blur", this.onBlur);
	}

	sample(): PadSample {
		const held = (codes: string[]) => codes.some((c) => this.down.has(c) || this.tapped.has(c));
		const axis = (neg: string[], pos: string[]) => (held(pos) ? 1 : 0) - (held(neg) ? 1 : 0);
		let buttons = 0;
		let taps = 0;
		let fresh = 0;
		for (const name of BUTTON_NAMES) {
			const codes = this.keys.buttons[name];
			if (!held(codes)) continue;
			buttons |= Button[name];
			if (!codes.some((c) => this.down.has(c))) taps |= Button[name];
			if (codes.some((c) => this.tapped.has(c))) fresh |= Button[name];
		}
		const out = {
			x: axis(this.keys.left, this.keys.right),
			y: axis(this.keys.back, this.keys.forward),
			buttons,
			taps,
			fresh,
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
		// (Asked each time: the keys can be changed while it plays.)
		if (boundTo(e.code, this.keys) === null || e.ctrlKey || e.metaKey || e.altKey) return;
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
