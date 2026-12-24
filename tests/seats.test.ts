import { afterEach, describe, expect, it, vi } from "vitest";
import { heroes } from "../src/content/fighters";
import { resetPad } from "../src/input/gamepad";
import { HumanController } from "../src/input/humanController";
import { inHand, type PlaysOn, takeUp } from "../src/input/inHand";
import { DPAD, PAD_BACK, PAD_PICK, START } from "../src/input/padPictures";
import { Pair } from "../src/input/pair";
import { Button, type InputFrame } from "../src/sim/input";
import { type SeatKey, Seats } from "../src/ui/seats";

/** Two people at the one screen: how each gets a side and a hero (ui/seats.ts), and a device each (input/pair.ts). */

describe("two people sitting down", () => {
	const seats = () => new Seats(heroes().length);
	const press = (s: Seats, on: PlaysOn, ...keys: SeatKey[]) => keys.map((k) => s.press(on, k));

	it("each takes a side with what they'll play on, and starts as a hero of their own", () => {
		const s = seats();
		expect(s.free).toBe(0);
		expect(s.sit(2, 0)).toBe(true);
		expect(s.free).toBe(1);
		expect(s.sit("keyboard", 1)).toBe(true);
		expect(s.free).toBeNull();
		expect([s.side(2), s.side("keyboard"), s.side(0)]).toEqual([0, 1, null]);
		expect(s.seats.map((x) => x.hero)).toEqual([0, 1]);
		expect(s.set).toBeNull();
	});

	it("nobody can have a side that's taken, and whoever sits down on the other has changed over", () => {
		const s = seats();
		s.sit("keyboard", 0);
		expect(s.sit(0, 0)).toBe(false);
		expect(s.side("keyboard")).toBe(0);
		expect(s.sit("keyboard", 1)).toBe(true);
		expect(s.seats.map((x) => x.on)).toEqual([null, "keyboard"]);
	});

	it("each chooses for their own side and no other, round and round, and both may be the same", () => {
		const s = seats();
		s.sit("keyboard", 0);
		s.sit(1, 1);
		const n = heroes().length;
		press(s, "keyboard", "right");
		expect(s.seats.map((x) => x.hero)).toEqual([1, 1]);
		press(s, "keyboard", "left", "left");
		expect(s.seats.map((x) => x.hero)).toEqual([n - 1, 1]);
		for (let i = 0; i < n; i++) press(s, 1, "right");
		expect(s.seats.map((x) => x.hero)).toEqual([n - 1, 1]);
	});

	it("it's on once both have said they're ready, and not before; ready, what they've chosen stays", () => {
		const s = seats();
		s.sit("keyboard", 0);
		s.sit(0, 1);
		press(s, "keyboard", "pick");
		expect(s.set).toBeNull();
		expect(press(s, "keyboard", "right")).toEqual(["back"]);
		expect(s.seats[0].hero).toBe(0);
		press(s, 0, "right", "pick");
		expect(s.set).toEqual({ on: ["keyboard", 0], heroes: [0, 2] });
	});

	it("going back is first not being ready, then not being there; and it's nothing to the other", () => {
		const s = seats();
		s.sit("keyboard", 0);
		s.sit(0, 1);
		press(s, "keyboard", "pick");
		press(s, 0, "pick");
		press(s, 0, "back");
		expect(s.set).toBeNull();
		expect(s.side(0)).toBe(1);
		press(s, 0, "back");
		expect(s.side(0)).toBeNull();
		expect(s.seats[0]).toEqual({ on: "keyboard", hero: 0, ready: true });
		// (With no side, it's as any other device on any other screen.)
		expect(press(s, 0, "back", "pick", "left")).toEqual([null, null, null]);
	});

	it("after a fight they're both still there as they were, to say again that they're ready", () => {
		const s = seats();
		s.sit("keyboard", 0);
		s.sit(3, 1);
		press(s, "keyboard", "right", "pick");
		press(s, 3, "right", "pick");
		s.again();
		expect(s.set).toBeNull();
		expect(s.seats).toEqual([
			{ on: "keyboard", hero: 1, ready: false },
			{ on: 3, hero: 2, ready: false },
		]);
	});
});

/** What there is to press: a window that hears keys, and gamepads as the browser has them. */
function hands() {
	const heard = new Map<string, ((e: unknown) => void)[]>();
	const target = {
		addEventListener: (type: string, f: (e: unknown) => void) => heard.set(type, [...(heard.get(type) ?? []), f]),
		removeEventListener: (type: string, f: (e: unknown) => void) =>
			heard.set(
				type,
				(heard.get(type) ?? []).filter((g) => g !== f),
			),
	} as unknown as Window;
	const send = (type: string, code: string) => {
		for (const f of heard.get(type) ?? []) f({ code, key: code, repeat: false, preventDefault: () => {} });
	};
	const all: (Gamepad | null)[] = [null, null, null, null];
	vi.stubGlobal("navigator", { getGamepads: () => all });
	return {
		target,
		heard,
		down: (code: string) => send("keydown", code),
		up: (code: string) => send("keyup", code),
		/** This gamepad, with these down and its stick there (null: it's gone). */
		pad(index: number, down: readonly number[] | null = [], stick: readonly [number, number] = [0, 0]) {
			const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: down?.includes(i) ?? false }));
			const id = "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)";
			all[index] = down && ({ id, index, connected: true, axes: [...stick, 0, 0], buttons } as unknown as Gamepad);
		},
	};
}

afterEach(() => {
	vi.unstubAllGlobals();
	resetPad();
	takeUp("keyboard");
});

describe("a device each", () => {
	const still = (f: InputFrame) => Math.hypot(f.moveX, f.moveZ) === 0 && f.buttons === 0;

	it("what's pressed on the keyboard is only ever the one's, and on the gamepad the other's", () => {
		const h = hands();
		h.pad(0);
		const pair = new Pair(h.target, ["keyboard", 0]);
		pair.read(0);
		h.down("KeyD");
		h.down("KeyJ");
		let [one, two] = pair.read(0);
		expect(one.moveX).toBeCloseTo(1);
		expect(one.buttons).toBe(Button.Punch);
		expect(still(two)).toBe(true);
		h.up("KeyD");
		h.up("KeyJ");
		h.pad(0, [3], [-1, 0]);
		[one, two] = pair.read(0);
		expect(still(one)).toBe(true);
		expect(two.moveX).toBeCloseTo(-1);
		expect(two.buttons).toBe(Button.Kick);
		pair.dispose();
	});

	it("with two gamepads each has their own, whichever was touched last, and the keyboard is nobody's", () => {
		const h = hands();
		h.pad(1);
		h.pad(2);
		const pair = new Pair(h.target, [2, 1]);
		pair.read(0);
		h.pad(1, [2], [0, -1]);
		h.pad(2, [3], [1, 0]);
		h.down("KeyI");
		h.down("KeyA");
		for (let i = 0; i < 3; i++) {
			const [one, two] = pair.read(0);
			expect([one.buttons, two.buttons]).toEqual([Button.Kick, Button.Punch]);
			expect([one.moveX, one.moveZ, two.moveX, two.moveZ].map((v) => Math.round(v) + 0)).toEqual([1, 0, 0, -1]);
		}
		// (A third one is nobody's either.)
		h.pad(1);
		h.pad(2);
		h.pad(0, [2, 3], [1, 0]);
		expect(pair.read(0).every(still)).toBe(true);
		pair.dispose();
	});

	it("either way a tap is a press for one tick only, each for themselves", () => {
		const h = hands();
		h.pad(0);
		const pair = new Pair(h.target, [0, "keyboard"]);
		pair.read(0);
		h.down("KeyK");
		h.up("KeyK");
		h.pad(0, [2]);
		const sample = pair.read(0);
		expect(sample.map((s) => s.buttons)).toEqual([Button.Punch, Button.Kick]);
		// (On the gamepad it's still down: held, for the rest of the frame's ticks. The key had gone up again.)
		expect(pair.held(sample).map((s) => s.buttons)).toEqual([Button.Punch, 0]);
		pair.dispose();
	});

	it("what said they were ready, still down as the fight begins, isn't a move; let go of and pressed again it is", () => {
		const h = hands();
		h.pad(0, [PAD_PICK]);
		h.pad(1, [PAD_PICK]);
		const pair = new Pair(h.target, [0, 1]);
		expect(pair.read(0).map((s) => s.buttons)).toEqual([0, 0]);
		h.pad(0);
		h.pad(1);
		pair.read(0);
		h.pad(1, [PAD_PICK]);
		expect(pair.read(0).map((s) => s.buttons)).toEqual([0, Button.Jump]);
		pair.dispose();
	});

	it("while a menu's up nothing either presses is a move", () => {
		const h = hands();
		h.pad(0);
		const pair = new Pair(h.target, ["keyboard", 0]);
		pair.read(0);
		pair.inMenu = true;
		h.down("KeyJ");
		h.pad(0, [DPAD[0] ?? 12, PAD_BACK, START], [1, 0]);
		expect(pair.read(0).every(still)).toBe(true);
		h.up("KeyJ");
		h.pad(0);
		pair.inMenu = false;
		expect(pair.read(0).every(still)).toBe(true);
		pair.dispose();
	});

	it("one whose gamepad has gone is missed, and a button on another gives them that; never the other player's", () => {
		const h = hands();
		h.pad(0);
		h.pad(1);
		const pair = new Pair(h.target, [0, 1]);
		pair.read(0);
		expect(pair.missing).toBeNull();
		h.pad(1, null);
		expect(pair.missing).toBe(1);
		// (Whoever still has theirs plays on with it: that isn't an offer.)
		h.pad(0, [2]);
		pair.read(0);
		expect(pair.on).toEqual([0, 1]);
		// (Nor is one that's only been plugged in.)
		h.pad(3);
		pair.read(0);
		expect(pair.missing).toBe(1);
		h.pad(3, [0]);
		pair.read(0);
		expect(pair.on).toEqual([0, 3]);
		expect(pair.missing).toBeNull();
		h.pad(0);
		h.pad(3);
		pair.read(0);
		h.pad(3, [3]);
		expect(pair.read(0).map((s) => s.buttons)).toEqual([0, Button.Kick]);
		// (The keyboard can't go.)
		const keyed = new Pair(h.target, ["keyboard", 3]);
		h.pad(3, null);
		expect(keyed.missing).toBe(1);
		pair.dispose();
		keyed.dispose();
	});

	it("neither changes what the menus and the single player's keys are named by", () => {
		const h = hands();
		h.pad(0);
		const pair = new Pair(h.target, ["keyboard", 0]);
		h.pad(0, [2]);
		pair.read(0);
		pair.read(0);
		expect(inHand()).toBe("keyboard");
		expect([pair.device(0), pair.device(1)]).toEqual(["keyboard", "xbox"]);
		pair.dispose();
	});

	it("done with, they hear nothing any more", () => {
		const h = hands();
		new Pair(h.target, ["keyboard", 0]).dispose();
		expect([...h.heard.values()].flat()).toEqual([]);
	});

	it("whoever plays alone still has the lot of it at once", () => {
		const h = hands();
		h.pad(0);
		const me = new HumanController(h.target);
		me.read(0);
		h.down("KeyD");
		h.pad(0, [3]);
		const f = me.read(0);
		expect(f.moveX).toBeCloseTo(1);
		expect(f.buttons).toBe(Button.Kick);
		me.dispose();
	});
});
