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
import { FULL_STRINGS, stringId } from "../src/progress/tally";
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

describe("Block and running without a button held down (Accessibility)", () => {
	/** The player, on a clock of their own, and whether the fight's told Block (or Dodge) is held, frame by frame. */
	function latched(block: boolean, run: boolean) {
		const p = player();
		let now = 0;
		vi.spyOn(performance, "now").mockImplementation(() => now);
		p.human.latch.block = block;
		p.human.latch.run = run;
		const frames = (n: number, of: number = Button.Block, long = 1000 / 60) =>
			Array.from({ length: n }, () => {
				now += long;
				return (p.frame().buttons & of) !== 0;
			});
		return { ...p, frames, all: (n: number, of?: number) => frames(n, of).every(Boolean) };
	}
	afterEach(() => vi.restoreAllMocks());

	it("isn't there unless it's asked for", () => {
		const p = latched(false, false);
		p.tap("KeyL");
		expect(p.frames(4)).toEqual([true, false, false, false]);
		p.down("KeyW");
		for (let i = 0; i < 2; i++) {
			p.tap("ShiftLeft");
			expect(p.frames(4, Button.Dodge)).toEqual([true, false, false, false]);
		}
	});

	it("Block tapped stays up, for every tick of a frame, till it's tapped again", () => {
		const p = latched(true, false);
		p.tap("KeyL");
		const read = p.frame();
		expect(read.buttons & Button.Block).toBeTruthy();
		// (No tap to the fight: the frame's other ticks have it as well.)
		expect(p.human.held(read).buttons & Button.Block).toBeTruthy();
		expect(p.all(300)).toBe(true);
		p.tap("KeyL");
		expect(p.frames(60)).toEqual(Array(60).fill(false));
		// And up again.
		p.tap("KeyL");
		expect(p.all(60)).toBe(true);
	});

	it("a quick press, down for a few frames, is a tap too, both to put it up and to let it down", () => {
		const p = latched(true, false);
		p.down("KeyL");
		expect(p.all(8)).toBe(true);
		p.up("KeyL");
		expect(p.all(60)).toBe(true);
		p.down("KeyL");
		expect(p.frames(8)).toEqual(Array(8).fill(false));
		p.up("KeyL");
		expect(p.frames(60)).toEqual(Array(60).fill(false));
	});

	it("and it's still a tap on a slow machine, where the next look at the keys comes long after it", () => {
		const p = latched(true, false);
		for (const long of [200, 500, 900]) {
			p.tap("KeyL");
			expect(p.frames(10, Button.Block, long), `${long} ms a frame, up`).toEqual(Array(10).fill(true));
			p.tap("KeyL");
			expect(p.frames(10, Button.Block, long), `${long} ms a frame, down`).toEqual(Array(10).fill(false));
			// (Held on to there, it's let go of when it is.)
			p.down("KeyL");
			expect(p.frames(5, Button.Block, long)).toEqual(Array(5).fill(true));
			p.up("KeyL");
			expect(p.frames(5, Button.Block, long)).toEqual(Array(5).fill(false));
		}
	});

	it("held on to, it's a guard for just as long as it's held, as ever; with one already up as well", () => {
		const p = latched(true, false);
		p.down("KeyL");
		expect(p.all(60)).toBe(true);
		p.up("KeyL");
		expect(p.frames(30)).toEqual(Array(30).fill(false));
		p.tap("KeyL");
		expect(p.all(30)).toBe(true);
		p.down("KeyL");
		const seen = p.frames(60);
		// (Let down as if by a tap, and up again as it turns out to be held.)
		expect(seen.lastIndexOf(false)).toBeLessThan(25);
		p.up("KeyL");
		expect(p.frames(30)).toEqual(Array(30).fill(false));
	});

	it.each([
		["Punch", "KeyJ", Button.Punch],
		["Kick", "KeyK", Button.Kick],
		["Grab", "KeyI", Button.Grab],
		["Jump", "Space", Button.Jump],
		["Dodge", "ShiftLeft", Button.Dodge],
	])("%s comes instead of a guard kept up, on the same frame", (_name, code, button) => {
		const p = latched(true, false);
		p.tap("KeyL");
		expect(p.all(30)).toBe(true);
		p.down(code);
		const read = p.frame();
		expect(read.buttons).toBe(button);
		expect(p.frames(30)).toEqual(Array(30).fill(false));
	});

	it("while they're being hit, or hit on it, a tap is a press made afresh, and the guard stays", () => {
		const p = latched(true, false);
		p.tap("KeyL");
		expect(p.all(30)).toBe(true);
		p.human.felt = true;
		for (let i = 0; i < 3; i++) {
			p.tap("KeyL");
			// (Let go of for a frame, for the fight to see it pressed.)
			expect(p.frames(20)).toEqual([false, ...Array(19).fill(true)]);
		}
		p.human.felt = false;
		p.tap("KeyL");
		expect(p.frames(20)).toEqual(Array(20).fill(false));
	});

	it("Block and Grab together, being hit, are both pressed: that's what breaks out of it", () => {
		for (const up of [false, true]) {
			const p = latched(true, false);
			if (up) p.tap("KeyL");
			p.frames(10);
			p.human.felt = true;
			p.down("KeyL");
			p.down("KeyI");
			const seen = Array.from({ length: 4 }, () => p.frame().buttons);
			for (const b of [Button.Block, Button.Grab]) expect(seen.filter((s) => s & b).length, `${up}`).toBeGreaterThan(2);
			// (A guard that was up has been let go of first, or it would be no press at all.)
			if (up) expect((seen[0] ?? 0) & Button.Block).toBe(0);
		}
	});

	it("Dodge tapped twice with a direction held is a run for as long as the direction is", () => {
		const p = latched(false, true);
		p.down("KeyW");
		p.tap("ShiftLeft");
		expect(p.frames(12, Button.Dodge)).toEqual([true, ...Array(11).fill(false)]);
		p.tap("ShiftLeft");
		expect(p.all(200, Button.Dodge)).toBe(true);
		p.up("KeyW");
		expect(p.frames(30, Button.Dodge)).toEqual(Array(30).fill(false));
		p.down("KeyW");
		expect(p.frames(30, Button.Dodge)).toEqual(Array(30).fill(false));
		// Two taps a good while apart are two dodges; and so are two with no direction held.
		p.tap("ShiftLeft");
		p.frames(60);
		p.tap("ShiftLeft");
		expect(p.frames(10, Button.Dodge)).toEqual([true, ...Array(9).fill(false)]);
		p.up("KeyW");
		p.frames(60);
		for (let i = 0; i < 2; i++) {
			p.tap("ShiftLeft");
			expect(p.frames(10, Button.Dodge)).toEqual([true, ...Array(9).fill(false)]);
		}
	});

	it("a blow off that run is thrown on it, and it's over", () => {
		const p = latched(false, true);
		p.down("KeyW");
		for (let i = 0; i < 2; i++) {
			p.tap("ShiftLeft");
			p.frames(5);
		}
		p.frames(60);
		p.tap("KeyJ");
		expect(p.frame().buttons).toBe(Button.Dodge | Button.Punch);
		expect(p.frames(30, Button.Dodge)).toEqual(Array(30).fill(false));
	});

	it("a guard kept up is still up after a pause, and gone with a new fight", () => {
		const p = latched(true, false);
		p.tap("KeyL");
		expect(p.all(10)).toBe(true);
		p.human.inMenu = true;
		p.tap("KeyS");
		p.tap("KeyJ");
		expect(p.frames(10)).toEqual(Array(10).fill(false));
		p.human.inMenu = false;
		expect(p.all(10)).toBe(true);
		p.human.latch.drop();
		expect(p.frames(10)).toEqual(Array(10).fill(false));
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

	it("stays where it was through a cut, however far round that went: they don't turn and run back the way they came", () => {
		const p = player();
		p.down("KeyW");
		expect(ahead(p.frame(0.2, 0))).toBeCloseTo(0.2, 1);
		for (let t = 0; t < 30; t++) expect(ahead(p.frame(0.2 + 2.6, 2.6))).toBeCloseTo(0.2, 1);
		// (From there it's held as before, as the camera goes on round for a wall; and another cut's no different.)
		for (let round = 2.6; round < 3.1; round += 0.05) expect(ahead(p.frame(0.2 + round, round))).toBeCloseTo(0.2, 1);
		expect(ahead(p.frame(0.2 - 1.2, -1.2))).toBeCloseTo(0.2, 1);
		// Let go of and pressed again, it's as the picture has it.
		p.up("KeyW");
		p.frame(0.2 - 1.2, -1.2);
		p.down("KeyW");
		expect(ahead(p.frame(0.2 - 1.2, -1.2))).toBeCloseTo(-1, 1);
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
		const usual = /(?<![\w'’.])(J|K|I|L|U|N|O|Space|Shift|W A S D)(?![\w'’])/g;
		const words = (html: string) => html.replace(/<[^>]*>/g, " ");
		const named = (html: string) => words(html).match(usual) ?? [];
		const lists = () => heroes().map((h) => moveListHtml(h));
		// (As they usually are, all of them are there to be found.)
		expect(new Set(lists().flatMap(named)).size).toBe(10);
		try {
			for (const [i, { action }] of ACTIONS.entries()) rebind(action, i < 10 ? `Numpad${i}` : `F${i}`);
			for (const list of lists()) {
				expect(named(list)).toEqual([]);
				for (const { action } of ACTIONS) expect(words(list)).toContain(keyFor(action));
			}
			for (const row of controls()) expect(row.flatMap(named), row[0]).toEqual([]);
			const told = [
				...[...LESSONS, ...SITUATIONS].flatMap((l) => [l.say, ...Object.values(l.own ?? {})]),
				...Object.values(CAUSES).flatMap((c) => [c.answer, c.drill.say]),
			];
			for (const text of told) expect(named(withKeys(text)), text).toEqual([]);
			for (const what of [...ASKS.map((a) => a.id), ...FULL_STRINGS.map(stringId)])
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
		// (Kept from before there was bullet time: it goes on its own key, or if they've that on something, on another.)
		const { Slow: _, ...before } = JSON.parse(saved);
		const older = fresh();
		loadKeys(JSON.stringify(before), older);
		expect([keyFor("Grab", older), keyFor("Slow", older)]).toEqual(["E", "O"]);
		loadKeys(JSON.stringify({ ...before, Kick: ["KeyO"], Jump: ["KeyY"] }), older);
		expect(["Grab", "Kick", "Jump", "Slow"].map((a) => keyFor(a as "Grab", older))).toEqual(["E", "O", "Y", "H"]);
		// (The game's own table is left alone by all of this.)
		expect(keyFor("Punch", KEYS)).toBe("J");
	});
});
