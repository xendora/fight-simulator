import { describe, expect, it } from "vitest";
import {
	DEFAULT_KEYS,
	KEYS,
	type KeyBindings,
	KeyboardSource,
	keyFor,
	keysOf,
	keysToSave,
	loadKeys,
	moveKeys,
	rebind,
	resetKeys,
} from "../src/input/keyboard";
import { Button } from "../src/sim/input";

/** A stand-in for the window: only what the keyboard listens to. */
function keys() {
	const target = new EventTarget();
	const source = new KeyboardSource(target as unknown as Window);
	const send = (type: "keydown" | "keyup", code: string) => {
		const e = new Event(type) as Event & { code: string; repeat: boolean };
		e.code = code;
		e.repeat = false;
		target.dispatchEvent(e);
	};
	return { source, down: (code: string) => send("keydown", code), up: (code: string) => send("keyup", code) };
}

describe("the keyboard, sampled once a frame", () => {
	it("never loses a tap: down and up between two samples still counts for one", () => {
		const k = keys();
		k.down("KeyJ");
		k.up("KeyJ");
		expect(k.source.sample().buttons & Button.Punch).toBeTruthy();
		expect(k.source.sample().buttons).toBe(0);
	});

	it("tells a tap from a hold, so a slow frame's many ticks don't turn a tapped punch into a charged one", () => {
		const k = keys();
		// Tapped: a press, marked as one (the frame's later ticks leave it out).
		k.down("KeyJ");
		k.up("KeyJ");
		const tapped = k.source.sample();
		expect(tapped.buttons).toBe(Button.Punch);
		expect(tapped.taps).toBe(Button.Punch);
		// Still down when sampled: held, and held for every tick.
		k.down("KeyJ");
		const held = k.source.sample();
		expect(held.buttons).toBe(Button.Punch);
		expect(held.taps).toBe(0);
		expect(k.source.sample().taps).toBe(0);
		k.up("KeyJ");
		// One key tapped while another is held: only the tapped one is a tap.
		k.down("KeyN");
		k.down("KeyK");
		k.up("KeyK");
		const both = k.source.sample();
		expect(both.buttons).toBe(Button.Clap | Button.Kick);
		expect(both.taps).toBe(Button.Kick);
	});
});

describe("changing the keys", () => {
	/** A table of keys of the test's own, the usual ones to start with. */
	const fresh = (): KeyBindings => structuredClone(DEFAULT_KEYS);

	it("a key given to something does it at once, and whatever had it gets the old key in its place", () => {
		const keys = fresh();
		const target = new EventTarget();
		const source = new KeyboardSource(target as unknown as Window, keys);
		const press = (code: string) => {
			for (const type of ["keydown", "keyup"]) {
				const e = new Event(type) as Event & { code: string; repeat: boolean };
				e.code = code;
				e.repeat = false;
				target.dispatchEvent(e);
			}
			return source.sample().buttons;
		};
		expect(rebind("Punch", "KeyF", keys)).toBe(true);
		expect(press("KeyF")).toBe(Button.Punch);
		expect(press("KeyJ")).toBe(0);
		// Kick's key, given to Punch: Kick has Punch's old one.
		rebind("Punch", "KeyK", keys);
		expect(keyFor("Punch", keys)).toBe("K");
		expect(keyFor("Kick", keys)).toBe("F");
		expect(press("KeyK")).toBe(Button.Punch);
		expect(press("KeyF")).toBe(Button.Kick);
		// No key does two things.
		const all = [...keys.forward, ...keys.back, ...keys.left, ...keys.right, ...Object.values(keys.buttons).flat()];
		expect(new Set(all).size).toBe(all.length);
	});

	it("Esc and M are kept; and every key named in the game is the one set", () => {
		const keys = fresh();
		expect(rebind("Block", "Escape", keys)).toBe(false);
		expect(rebind("Block", "KeyM", keys)).toBe(false);
		expect(keyFor("Block", keys)).toBe("L");
		expect(keyFor("Dodge", keys)).toBe("Shift");
		expect(moveKeys(keys)).toBe("W A S D");
		expect(keysOf("→P P P K", keys)).toBe("→J J J K");
		rebind("Punch", "ArrowUp", keys);
		rebind("Kick", "Semicolon", keys);
		expect(keysOf("→P P P K", keys)).toBe("→↑ ↑ ↑ ;");
		resetKeys(keys);
		expect(keyFor("Punch", keys)).toBe("J");
	});

	it("kept between visits, and read leniently: what's odd is the usual key, and a clash is the usual keys", () => {
		const keys = fresh();
		rebind("Grab", "KeyE", keys);
		const saved = keysToSave(keys);
		const back = fresh();
		expect(loadKeys(saved, back)).toBe(true);
		expect(keyFor("Grab", back)).toBe("E");
		expect(loadKeys("not json", fresh())).toBe(false);
		expect(loadKeys(null, fresh())).toBe(false);
		const odd = fresh();
		loadKeys(JSON.stringify({ Punch: ["KeyQ"], Kick: 7, Block: ["Escape"] }), odd);
		expect([keyFor("Punch", odd), keyFor("Kick", odd), keyFor("Block", odd)]).toEqual(["Q", "K", "L"]);
		const clash = fresh();
		loadKeys(JSON.stringify({ Punch: ["KeyK"] }), clash);
		expect([keyFor("Punch", clash), keyFor("Kick", clash)]).toEqual(["J", "K"]);
		// (The game's own table is left alone by all of this.)
		expect(keyFor("Punch", KEYS)).toBe("J");
	});
});
