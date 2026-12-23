import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CAUSES } from "../src/content/coach";
import { heroes } from "../src/content/fighters";
import { ASKS } from "../src/content/goals";
import { LESSONS } from "../src/content/lessons";
import { SITUATIONS } from "../src/content/situations";
import { HumanController } from "../src/input/humanController";
import { takeUp } from "../src/input/inHand";
import {
	ACTIONS,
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
	withKeys,
} from "../src/input/keyboard";
import { goalWords } from "../src/progress/goals";
import { FULL_STRINGS } from "../src/progress/tally";
import { Button } from "../src/sim/input";
import { moveListHtml } from "../src/ui/hud";
import { controls } from "../src/ui/menu";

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

afterEach(() => {
	vi.unstubAllGlobals();
	takeUp("keyboard");
});

/** Both devices, as the game reads them: once a frame, whether the fight is running or a menu is up. */
function player() {
	const target = new EventTarget();
	const pads: (Gamepad | null)[] = [null, null];
	vi.stubGlobal("navigator", { getGamepads: () => pads });
	const human = new HumanController(target as unknown as Window);
	const send = (type: "keydown" | "keyup", code: string) =>
		target.dispatchEvent(Object.assign(new Event(type), { code, repeat: false }));
	return {
		human,
		down: (code: string) => send("keydown", code),
		up: (code: string) => send("keyup", code),
		tap(code: string) {
			send("keydown", code);
			send("keyup", code);
		},
		/** A gamepad (standard layout), with these of its buttons down; `null`, it's gone. */
		pad(down: readonly number[] | null, index = 0, x = 0, y = 0) {
			const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: down?.includes(i) ?? false }));
			pads[index] = down && ({ index, connected: true, axes: [x, y], buttons } as unknown as Gamepad);
		},
		/** (With the camera turned by this much, so much of it only for having gone round a wall.) */
		frame: (yaw = 0, round = 0) => human.read(yaw, round),
	};
}

describe("the menus and the fight, and which of them a press is for", () => {
	it("a key tapped in a menu is no move once it closes, whichever it was", () => {
		const p = player();
		p.human.inMenu = true;
		p.frame();
		for (const code of Object.values(KEYS.buttons).flat()) {
			p.tap(code);
			expect(p.frame().buttons, code).toBe(0);
		}
		// (The last of them on the very frame it closes, too: the press that closed it.)
		p.tap("KeyJ");
		p.human.inMenu = false;
		for (let i = 0; i < 5; i++) {
			const read = p.frame();
			expect(read.buttons).toBe(0);
			expect(p.human.held(read).buttons).toBe(0);
		}
		// And the first press after it is one.
		p.tap("KeyK");
		expect(p.frame().buttons).toBe(Button.Kick);
	});

	it("pressed in a menu and held on, a key does nothing till it's let go of and pressed again", () => {
		const p = player();
		p.human.inMenu = true;
		p.frame();
		p.down("KeyJ");
		p.frame();
		p.human.inMenu = false;
		for (let i = 0; i < 40; i++) expect(p.frame().buttons).toBe(0);
		p.up("KeyJ");
		expect(p.frame().buttons).toBe(0);
		p.down("KeyJ");
		expect(p.frame().buttons).toBe(Button.Punch);
	});

	it("what was held before a pause, a guard or a direction, is still held after it", () => {
		const p = player();
		p.down("KeyL");
		p.down("KeyD");
		expect(p.frame().buttons).toBe(Button.Block);
		p.human.inMenu = true;
		expect(p.frame().buttons).toBe(0);
		p.human.inMenu = false;
		const after = p.frame();
		expect(after.buttons).toBe(Button.Block);
		expect(Math.hypot(after.moveX, after.moveZ)).toBeCloseTo(1);
		// (Let go of while it was up, it isn't.)
		p.human.inMenu = true;
		p.up("KeyL");
		p.frame();
		p.human.inMenu = false;
		expect(p.frame().buttons).toBe(0);
	});

	it("the gamepad's the same: B goes back from a menu, and grabs nobody", () => {
		const p = player();
		p.pad([]);
		p.frame();
		p.human.inMenu = true;
		p.pad([1]);
		// (Closed by it before it was read this frame.)
		p.human.inMenu = false;
		for (let i = 0; i < 10; i++) expect(p.frame().buttons).toBe(0);
		p.pad([]);
		p.frame();
		p.pad([1]);
		expect(p.frame().buttons).toBe(Button.Grab);
	});

	it("knows which gamepad is being played with, or that it's the keyboard, and says when a button of one goes down", () => {
		const p = player();
		const press = vi.fn();
		p.human.onPadPress = press;
		p.frame();
		expect(p.human.onPad).toBe(-1);
		// (There, and nothing done with it: the keyboard's still what's being played with.)
		p.pad([], 1);
		p.frame();
		expect(p.human.onPad).toBe(-1);
		p.pad([0], 1);
		p.frame();
		p.frame();
		expect(p.human.onPad).toBe(1);
		expect(press).toHaveBeenCalledTimes(1);
		p.pad([], 1, 0.9);
		p.frame();
		expect(press).toHaveBeenCalledTimes(1);
		p.tap("KeyJ");
		p.pad([], 1);
		p.frame();
		expect(p.human.onPad).toBe(-1);
	});
});

describe("forward on the stick, as the camera goes round", () => {
	/** Which way that is on the ground, as a turn (the camera's own `yaw` is that way's opposite). */
	const ahead = (f: { moveX: number; moveZ: number }) => {
		// (An input goes by steps of 1/127, and so does the way it points: half a degree or so.)
		expect(Math.hypot(f.moveX, f.moveZ)).toBeGreaterThan(0.98);
		return Math.atan2(-f.moveX, -f.moveZ);
	};

	it("is to the opponent all the while, wherever they go", () => {
		const p = player();
		p.down("KeyW");
		for (const yaw of [0, 0.4, 1.1, 2.6, -2]) expect(ahead(p.frame(yaw))).toBeCloseTo(yaw, 1);
	});

	it("stays where it was while it's held, though the camera goes round for a wall; pressed again, it's as the picture has it", () => {
		const p = player();
		p.down("KeyW");
		expect(ahead(p.frame(0.2, 0))).toBeCloseTo(0.2, 1);
		// Round it goes, by as much as 50 degrees: they run on as they were running.
		for (let round = 0; round < 0.9; round += 0.05) expect(ahead(p.frame(0.2 + round, round))).toBeCloseTo(0.2, 1);
		// (And after the opponent, if that's who's moving.)
		expect(ahead(p.frame(0.5 + 0.9, 0.9))).toBeCloseTo(0.5, 1);
		p.up("KeyW");
		p.frame(0.5 + 0.9, 0.9);
		p.down("KeyW");
		expect(ahead(p.frame(0.5 + 0.9, 0.9))).toBeCloseTo(1.4, 1);
		// (Now it's the camera coming back that doesn't turn it.)
		expect(ahead(p.frame(0.5, 0))).toBeCloseTo(1.4, 1);
	});

	it("is never more than 60 degrees off the picture, and never jumps", () => {
		const p = player();
		p.down("KeyW");
		let before = ahead(p.frame(0, 0));
		for (let round = 0; round < 3; round += 0.04) {
			const now = ahead(p.frame(round, round));
			expect(round - now).toBeLessThanOrEqual(Math.PI / 3 + 0.01);
			expect(Math.abs(now - before)).toBeLessThanOrEqual(0.04 + 0.02);
			before = now;
		}
		expect(before).toBeGreaterThan(1.8);
	});

	it("goes by the picture again for another direction; a stick that's only not quite still is the same one", () => {
		const p = player();
		/** With the stick this far round from straight up (degrees, clockwise), and the camera gone round by 45. */
		const pushed = (degrees: number) => {
			const way = (degrees * Math.PI) / 180;
			p.pad([], 0, Math.sin(way), -Math.cos(way));
			return (ahead(p.frame(Math.PI / 4, Math.PI / 4)) * 180) / Math.PI;
		};
		p.pad([], 0, 0, -1);
		p.frame(0, 0);
		expect(pushed(10)).toBeCloseTo(-10, 0);
		expect(pushed(-10)).toBeCloseTo(10, 0);
		// Swept on round to the right: to the right in the picture as it is now, and it never jumps on the way there.
		let before = pushed(0);
		for (let to = 1; to <= 90; to++) {
			const now = pushed(to);
			expect(Math.abs(now - before)).toBeLessThan(4);
			before = now;
		}
		expect(before).toBeCloseTo(45 - 90, 0);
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

	it("no key is written into anything by hand: with every one changed, none of the usual ones is named", () => {
		// The usual keys, wherever they stand by themselves (with the "W A S D" that move, since "A" is a word too).
		const usual = /(?<![\w'’.])(J|K|I|L|U|N|Space|Shift|W A S D)(?![\w'’])/g;
		const words = (html: string) => html.replace(/<[^>]*>/g, " ");
		const named = (html: string) => words(html).match(usual) ?? [];
		const lists = () => heroes().map((h) => moveListHtml(h));
		// (As they usually are, all of them are there to be found.)
		expect(new Set(lists().flatMap(named)).size).toBe(9);
		try {
			for (const [i, { action }] of ACTIONS.entries()) rebind(action, i < 10 ? `Numpad${i}` : `F${i}`);
			for (const list of lists()) {
				expect(named(list)).toEqual([]);
				for (const { action } of ACTIONS) expect(words(list)).toContain(keyFor(action));
			}
			for (const row of controls()) expect(row.flatMap(named), row[0]).toEqual([]);
			const told = [
				...[...LESSONS, ...SITUATIONS].map((l) => l.say),
				...Object.values(CAUSES).flatMap((c) => [c.answer, c.drill.say]),
			];
			for (const text of told) expect(named(withKeys(text)), text).toEqual([]);
			for (const what of [...ASKS.map((a) => a.id), ...FULL_STRINGS.map((s) => s.inputs)])
				expect(named(goalWords({ what, n: 2, hero: "", fights: 0 }, keysOf)), what).toEqual([]);
		} finally {
			resetKeys();
		}
		// Nor in what's written out as it's drawn: a key in a box of its own, Esc anywhere, or a gamepad's button (only
		// `src/input` knows what those are called).
		const src = join(import.meta.dirname, "../src");
		const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".ts"));
		const byHand = files
			.filter((f) => !f.startsWith("input"))
			.flatMap((f) => {
				const code = readFileSync(join(src, f), "utf8").replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*/g, "");
				return (code.match(/<kbd>(?!\$\{|<)[^<]*|\bEsc\b|\b[LR][BT3]\b/g) ?? []).map((what) => `${f}: ${what}`);
			});
		expect(files.length).toBeGreaterThan(100);
		expect(byHand).toEqual([]);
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
