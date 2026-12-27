import { afterEach, describe, expect, it, vi } from "vitest";
import { CAUSES } from "../src/content/coach";
import { heroes } from "../src/content/fighters";
import { LESSONS } from "../src/content/lessons";
import {
	DEFAULT_PAD,
	GamepadSource,
	KEPT_BUTTONS,
	loadPad,
	makeOf,
	PAD,
	type PadBindings,
	padBoundTo,
	padToSave,
	rebindPad,
	resetPad,
} from "../src/input/gamepad";
import { HumanController } from "../src/input/humanController";
import { inHand, namesVersion, type PadMake, takeUp } from "../src/input/inHand";
import { ACTIONS, keyFor, keysOf, moveKeys, withKeys } from "../src/input/keyboard";
import { BACK, DPAD, LEFT_STICK, padPicture, RIGHT_STICK, START } from "../src/input/padPictures";
import { BUTTON_NAMES, Button } from "../src/sim/input";
import { moveListHtml } from "../src/ui/hud";
import { controls } from "../src/ui/menu";

/** The gamepad: its buttons and changing them, which of several is read, and what's called what (see input/gamepad.ts). */

const IDS: Record<PadMake, string> = {
	xbox: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)",
	playstation: "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)",
	nintendo: "Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)",
};

/** Gamepads as the browser has them: which are there, what's down on each, and where its stick is. */
function pads() {
	const all: (Gamepad | null)[] = [null, null, null, null];
	vi.stubGlobal("navigator", { getGamepads: () => all });
	return (down: readonly number[] | null, index = 0, stick: readonly [number, number] = [0, 0], id = IDS.xbox) => {
		const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: down?.includes(i) ?? false }));
		all[index] = down && ({ id, index, connected: true, axes: [...stick, 0, 0], buttons } as unknown as Gamepad);
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
	// (There's one of each table, and one device in hand, for every test here.)
	resetPad();
	takeUp("keyboard");
});

/** What's written on a gamepad's buttons in this, picture by picture; and the rest of it, without them. */
const pictured = (html: string) =>
	[...html.matchAll(/<svg class="pad-pic"[^>]*aria-label="([^"]*)"/g)].map((m) => m[1]);
const words = (html: string) => html.replace(/<svg.*?<\/svg>/g, " ").replace(/<[^>]*>/g, " ");

describe("changing the gamepad's buttons", () => {
	const fresh = (): PadBindings => structuredClone(DEFAULT_PAD) as PadBindings;

	it("a button given to something does it at once, and whatever had it gets the old one in its place", () => {
		const pad = pads();
		const table = fresh();
		const source = new GamepadSource(table);
		const press = (button: number) => {
			pad([button]);
			const read = source.sample()?.buttons;
			pad([]);
			source.sample();
			return read;
		};
		expect(press(2)).toBe(Button.Punch);
		expect(rebindPad("Punch", 1, table)).toBe(true);
		expect(press(1)).toBe(Button.Punch);
		expect(press(2)).toBe(Button.Grab);
		// (The hero's own power has two: one of them taken, it has the other.)
		rebindPad("Punch", LEFT_STICK, table);
		expect(table.Clap).toEqual([RIGHT_STICK]);
		expect(press(LEFT_STICK)).toBe(Button.Punch);
		expect(press(1)).toBe(0);
		const all = Object.values(table).flat();
		expect(new Set(all).size).toBe(all.length);
		expect(Object.values(table).every((b) => b.length > 0)).toBe(true);
		resetPad(table);
		expect(table).toEqual(DEFAULT_PAD);
	});

	it("Start, View, the D-pad and the maker's own button are kept", () => {
		const table = fresh();
		for (const b of [START, BACK, ...DPAD, 16]) {
			expect(KEPT_BUTTONS.has(b)).toBe(true);
			expect(rebindPad("Punch", b, table)).toBe(false);
			expect(padBoundTo(b, table)).toBeNull();
		}
		expect(table).toEqual(DEFAULT_PAD);
	});

	it("kept between visits, and read leniently: what's odd is the usual button, and a clash is the usual buttons", () => {
		const table = fresh();
		rebindPad("Tear", 3, table);
		const back = fresh();
		expect(loadPad(padToSave(table), back)).toBe(true);
		expect(back).toEqual(table);
		expect([back.Tear, back.Kick]).toEqual([[3], [6]]);
		for (const none of [null, "", "not json", "7", "null"]) expect(loadPad(none, fresh())).toBe(false);
		const odd = fresh();
		loadPad(JSON.stringify({ Punch: [START], Kick: "3", Grab: [99], Jump: [], Dodge: [1.5], Clap: [10] }), odd);
		expect(odd).toEqual({ ...DEFAULT_PAD, Clap: [10] });
		// (Kept from before there was bullet time, when Block had both on the right: it takes the one Block can spare,
		// and where every one of theirs is only for the one thing, whatever's free. The rest is as they had it.)
		const { Slow: _, ...before } = { ...DEFAULT_PAD, Punch: [3], Kick: [2], Block: [5, 7] };
		const older = fresh();
		loadPad(JSON.stringify(before), older);
		expect(older).toEqual({ ...DEFAULT_PAD, Punch: [3], Kick: [2] });
		loadPad(JSON.stringify({ ...before, Block: [7], Clap: [11] }), older);
		expect([older.Block, older.Clap, older.Slow]).toEqual([[7], [11], [5]]);
		const clash = fresh();
		loadPad(JSON.stringify({ Punch: [3] }), clash);
		expect(clash).toEqual(DEFAULT_PAD);
		// (The game's own table is left alone by all of this.)
		expect(PAD).toEqual(DEFAULT_PAD);
	});

	it("the thunderclap is on either stick, pressed in: but a hard push that clicks the left one isn't one", () => {
		const pad = pads();
		const source = new GamepadSource(fresh());
		const read = () => source.sample()?.buttons ?? 0;
		pad([RIGHT_STICK]);
		expect(read()).toBe(Button.Clap);
		pad([LEFT_STICK]);
		expect(read()).toBe(Button.Clap);
		// (Turned while it's held, it's held still.)
		pad([LEFT_STICK], 0, [1, 0]);
		expect(read()).toBe(Button.Clap);
		pad([], 0, [1, 0]);
		expect(read()).toBe(0);
		pad([LEFT_STICK], 0, [1, 0]);
		for (let i = 0; i < 3; i++) expect(read()).toBe(0);
		// (Nor as the stick comes back to the middle with the click still down.)
		pad([LEFT_STICK]);
		expect(read()).toBe(0);
		pad([]);
		read();
		pad([LEFT_STICK], 0, [0.3, 0]);
		expect(read()).toBe(Button.Clap);
	});
});

describe("which of them is being played with", () => {
	it("of several, the one touched last is the one that's read", () => {
		const pad = pads();
		const source = new GamepadSource(structuredClone(DEFAULT_PAD) as PadBindings);
		// (A wheel, or a pad that isn't there at all but in software, is often first in the list.)
		pad([], 0);
		pad([2], 2);
		expect(source.sample()?.buttons).toBe(Button.Punch);
		expect(source.pad?.index).toBe(2);
		pad([], 2);
		expect(source.sample()?.buttons).toBe(0);
		expect(source.pad?.index).toBe(2);
		pad([3], 0);
		expect(source.sample()?.buttons).toBe(Button.Kick);
		expect(source.pad?.index).toBe(0);
		// (Gone, it's whichever is left.)
		pad(null, 0);
		expect(source.sample()?.buttons).toBe(0);
		expect(source.pad?.index).toBe(2);
		pad(null, 2);
		expect(source.sample()).toBeNull();
		expect(source.pad).toBeNull();
	});

	it("a worn stick that wanders by itself is nobody playing; one pushed over is", () => {
		const pad = pads();
		const source = new GamepadSource();
		pad([], 0, [0.15, 0.1]);
		source.sample();
		expect(source.touched).toBe(false);
		pad([], 0, [0.3, 0.1]);
		source.sample();
		expect(source.touched).toBe(false);
		pad([], 0, [0.8, 0]);
		source.sample();
		expect([source.touched, source.pressed]).toEqual([true, false]);
		// (Once: held over, it doesn't take the game back from a keyboard picked up meanwhile.)
		source.sample();
		expect(source.touched).toBe(false);
	});
});

describe("what a key is called, for the device in hand", () => {
	/** Both devices, as the game reads them. */
	function player() {
		const target = new EventTarget();
		const pad = pads();
		const human = new HumanController(target as unknown as Window);
		const tap = (code: string, key = "") => {
			for (const type of ["keydown", "keyup"])
				target.dispatchEvent(Object.assign(new Event(type), { code, key, repeat: false }));
			human.read(0);
		};
		const press = (button: number, index = 0, id = IDS.xbox) => {
			pad([button], index, [0, 0], id);
			human.read(0);
			pad([], index, [0, 0], id);
			human.read(0);
		};
		return { human, tap, press };
	}

	it("the names go by whichever was touched last, and by the make of the gamepad", () => {
		const p = player();
		expect([keyFor("Punch"), keyFor("pause"), keyFor("moves"), moveKeys()]).toEqual(["J", "Esc", "M", "W A S D"]);
		p.press(2);
		expect(inHand()).toBe("xbox");
		expect(p.human.usedPad).toBe(true);
		const called = () =>
			["Punch", "Jump", "Block", "Dodge", "pause", "moves"].map((a) => pictured(keyFor(a as "Punch")));
		expect(called()).toEqual([["X"], ["A"], ["RB"], ["LB"], ["Menu"], ["View"]]);
		expect(pictured(moveKeys())).toEqual(["left stick"]);
		expect(pictured(keysOf("→P P K"))).toEqual(["X", "X", "Y"]);
		p.tap("KeyJ", "j");
		expect(inHand()).toBe("keyboard");
		expect(keysOf("→P P K")).toBe("→J J K");
		p.press(2, 1, IDS.playstation);
		expect(called()).toEqual([["Square"], ["Cross"], ["R1"], ["L1"], ["Options"], ["Share"]]);
		p.press(2, 2, IDS.nintendo);
		// (Its letters are Xbox's in other places: this is the button on the left.)
		expect(called()).toEqual([["Y"], ["B"], ["R"], ["L"], ["Plus"], ["Minus"]]);
	});

	it("any button picks the gamepad up, the ones the menus use too; a key that's nothing to the game puts nothing down", () => {
		const p = player();
		for (const b of [START, BACK, DPAD[1] as number, RIGHT_STICK]) {
			p.tap("KeyJ", "j");
			expect(inHand()).toBe("keyboard");
			p.press(b);
			expect(inHand(), `button ${b}`).toBe("xbox");
		}
		const was = namesVersion;
		for (const [code, key] of [
			["AudioVolumeUp", "AudioVolumeUp"],
			["PrintScreen", "PrintScreen"],
			["KeyQ", "q"],
		] as const)
			p.tap(code, key);
		expect([inHand(), namesVersion]).toEqual(["xbox", was]);
		// (In a menu, any key that writes something is one: it may be about to be given to a move.)
		p.human.inMenu = true;
		p.tap("AudioVolumeUp", "AudioVolumeUp");
		expect(inHand()).toBe("xbox");
		p.tap("KeyQ", "q");
		expect(inHand()).toBe("keyboard");
	});

	it("knows them apart by what the browser calls them", () => {
		for (const [make, id] of Object.entries(IDS)) expect(makeOf(id)).toBe(make);
		// (As Firefox and Safari have them.)
		expect(makeOf("054c-09cc-Wireless Controller")).toBe("playstation");
		expect(makeOf("Wireless Controller Extended Gamepad")).toBe("playstation");
		expect(makeOf("DualShock 4 Extended Gamepad")).toBe("playstation");
		expect(makeOf("057e-2009-Pro Controller")).toBe("nintendo");
		expect(makeOf("Joy-Con L+R (STANDARD GAMEPAD Vendor: 057e Product: 200e)")).toBe("nintendo");
		// (Nobody's in particular: most of those have Xbox's letters on them.)
		for (const id of ["", undefined, "8BitDo Pro 2 (STANDARD GAMEPAD)", "xinput", "Generic USB Joystick"])
			expect(makeOf(id)).toBe("xbox");
	});

	it("with one in hand, no key of the keyboard's is named anywhere; and with the keyboard, no button of its", () => {
		// The usual keys, wherever they stand by themselves.
		const usual = /(?<![\w'’.])(J|K|I|L|U|N|M|Esc|Space|Shift|W A S D)(?![\w'’])/g;
		const everything = () => [
			...heroes().map((h) => moveListHtml(h)),
			...controls().flat(),
			...ACTIONS.map((a) => keyFor(a.action)),
			// (What the lessons and the drills say to do, and what's said of a round that was lost.)
			...LESSONS.flatMap((l) => [l.say, ...Object.values(l.own ?? {})].map(withKeys)),
			...Object.values(CAUSES).flatMap((c) => [c.what, withKeys(c.answer), withKeys(c.drill.say)]),
			keyFor("pause"),
			keyFor("moves"),
		];
		const named = (html: string) => words(html).match(usual) ?? [];
		expect(everything().flatMap(pictured)).toEqual([]);
		expect(new Set(everything().flatMap(named)).size).toBe(11);
		for (const make of ["xbox", "playstation", "nintendo"] as const) {
			takeUp(make);
			expect(everything().flatMap(named)).toEqual([]);
			const seen = new Set(everything().flatMap(pictured));
			for (const b of [...Object.values(PAD).flat(), START, BACK])
				expect(seen, `${make} ${b}`).toContain(pictured(padPicture(b, make))[0]);
		}
	});

	it("changed, a button is named as it's set, everywhere", () => {
		takeUp("xbox");
		const lists = () => [...heroes().map((h) => moveListHtml(h)), ...controls().flat()].flatMap(pictured);
		const [usual, before] = [lists(), namesVersion];
		rebindPad("Punch", 6);
		expect(namesVersion).toBeGreaterThan(before);
		expect(pictured(keyFor("Punch"))).toEqual(["LT"]);
		expect(pictured(keyFor("Tear"))).toEqual(["X"]);
		expect(lists()).toEqual(usual.map((b) => (b === "X" ? "LT" : b === "LT" ? "X" : b)));
	});

	it("every button has a picture on every make, said to a screen reader in words, and drawn to be read at the text's size", () => {
		for (const make of ["xbox", "playstation", "nintendo"] as const) {
			const labels = [];
			for (let b = 0; b < 12; b++) {
				const drawn = padPicture(b, make);
				expect(drawn).toMatch(/^<svg class="pad-pic" viewBox="0 0 \d+ 24" role="img" aria-label="[^"]+">.*<\/svg>$/);
				// (Nothing left out of the drawing by a letter there's no shape for.)
				expect(drawn).not.toMatch(/undefined|NaN/);
				labels.push(...pictured(drawn));
			}
			expect(new Set(labels).size, make).toBe(12);
		}
		expect(BUTTON_NAMES.every((n) => DEFAULT_PAD[n].length > 0)).toBe(true);
	});
});
