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
 * here (`keyFor`, `keysOf`), so a key changed is changed everywhere at once.
 */
export const KEYS: KeyBindings = copyOf(DEFAULT_KEYS);

/** Bumped whenever `KEYS` changes, for anything that writes the keys out once and keeps it. */
export let keysVersion = 0;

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
	{ action: "Clap", name: "Thunderclap" },
];

/** Keys that are always what they are, and can't be given to anything: Esc pauses, M shows the move list. */
export const KEPT_KEYS: ReadonlySet<string> = new Set(["Escape", "KeyM"]);

const MOVES_WAY: ReadonlySet<Action> = new Set(["forward", "back", "left", "right"]);
const codesOf = (keys: KeyBindings, action: Action): string[] =>
	MOVES_WAY.has(action) ? keys[action as "forward"] : keys.buttons[action as ButtonName];

const NAMED: Record<string, string> = {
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

/** The key for something, as it's written (two that read the same, as the two Shifts do, once). */
export function keyFor(action: Action, keys: KeyBindings = KEYS): string {
	return [...new Set(codesOf(keys, action).map(keyName))].join(" / ");
}

/** The four keys that move, in the usual order: "W A S D". */
export function moveKeys(keys: KeyBindings = KEYS): string {
	return (["forward", "left", "back", "right"] as const).map((a) => keyFor(a, keys)).join(" ");
}

/** A string's presses, written as the move list has them (P a punch, K a kick), as the keys that make them. */
export function keysOf(inputs: string, keys: KeyBindings = KEYS): string {
	return inputs.replace(/[PK]/g, (c) => keyFor(c === "P" ? "Punch" : "Kick", keys));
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
	const mine = codesOf(keys, action);
	const old = mine.filter((c) => c !== code);
	for (const a of ACTIONS) {
		if (a.action === action) continue;
		const theirs = codesOf(keys, a.action);
		const at = theirs.indexOf(code);
		if (at < 0) continue;
		theirs.splice(at, 1);
		if (theirs.length === 0) theirs.push(...old);
	}
	mine.length = 0;
	mine.push(code);
	keysVersion++;
	return true;
}

/** Back to the usual keys. */
export function resetKeys(keys: KeyBindings = KEYS): void {
	const usual = copyOf(DEFAULT_KEYS);
	for (const a of ACTIONS) {
		const mine = codesOf(keys, a.action);
		mine.length = 0;
		mine.push(...codesOf(usual, a.action));
	}
	keysVersion++;
}

/** The keys as they're kept between visits (JSON). */
export function keysToSave(keys: KeyBindings = KEYS): string {
	return JSON.stringify(Object.fromEntries(ACTIONS.map((a) => [a.action, codesOf(keys, a.action)])));
}

/**
 * Keys kept from a visit before, read leniently: anything missing or odd is the usual key, and if that
 * leaves a key doing two things, it's the usual keys altogether. False if there were none to read.
 */
export function loadKeys(saved: string | null, keys: KeyBindings = KEYS): boolean {
	if (!saved) return false;
	let read: unknown;
	try {
		read = JSON.parse(saved);
	} catch {
		return false;
	}
	if (!read || typeof read !== "object") return false;
	const usual = copyOf(DEFAULT_KEYS);
	const seen = new Set<string>();
	let clash = false;
	for (const a of ACTIONS) {
		const got = (read as Record<string, unknown>)[a.action];
		const codes =
			Array.isArray(got) && got.length > 0 && got.every((c) => typeof c === "string" && !KEPT_KEYS.has(c))
				? (got as string[])
				: codesOf(usual, a.action);
		for (const c of codes) {
			if (seen.has(c)) clash = true;
			seen.add(c);
		}
		const mine = codesOf(keys, a.action);
		mine.length = 0;
		mine.push(...codes);
	}
	if (clash) resetKeys(keys);
	keysVersion++;
	return true;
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
