import { describe, expect, it } from "vitest";
import { KeyboardSource } from "../src/input/keyboard";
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
