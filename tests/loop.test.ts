import { describe, expect, it } from "vitest";
import { Button, makeInput } from "../src/sim/input";
import { FixedStepLoop } from "../src/sim/loop";

describe("fixed-step loop", () => {
	it("runs one tick per 60 Hz frame", () => {
		const loop = new FixedStepLoop({ dt: 1 / 60 });
		let ticks = 0;
		for (let i = 0; i < 60; i++) ticks += loop.advance(1 / 60).ticks;
		expect(ticks).toBe(60);
	});

	it("runs about half a tick per 120 Hz frame and interpolates between", () => {
		const loop = new FixedStepLoop({ dt: 1 / 60 });
		const first = loop.advance(1 / 120);
		expect(first.ticks).toBe(0);
		expect(first.alpha).toBeCloseTo(0.5);
		const second = loop.advance(1 / 120);
		expect(second.ticks).toBe(1);
		expect(second.alpha).toBeCloseTo(0, 5);
	});

	it("keeps game speed the same at 30, 60 and 144 fps", () => {
		for (const fps of [30, 60, 144]) {
			const loop = new FixedStepLoop({ dt: 1 / 60 });
			let ticks = 0;
			for (let i = 0; i < fps * 10; i++) ticks += loop.advance(1 / fps).ticks;
			expect(Math.abs(ticks - 600)).toBeLessThanOrEqual(1);
		}
	});

	it("caps the ticks after a long stall instead of spiralling", () => {
		const loop = new FixedStepLoop({ dt: 1 / 60, maxTicks: 5, maxFrame: 0.25 });
		expect(loop.advance(3).ticks).toBe(5);
		expect(loop.advance(1 / 60).ticks).toBe(1);
	});

	it("ignores negative time", () => {
		const loop = new FixedStepLoop();
		expect(loop.advance(-1).ticks).toBe(0);
	});
});

describe("input frames", () => {
	it("clamps diagonal movement to length 1", () => {
		const f = makeInput(1, 1, 0);
		expect(Math.hypot(f.moveX, f.moveZ)).toBeLessThanOrEqual(1.0001);
	});

	it("snaps movement to 1/127 steps and keeps buttons", () => {
		const f = makeInput(0.123456, -0.5, Button.Jump | Button.Punch);
		expect(f.moveX * 127).toBeCloseTo(Math.round(f.moveX * 127), 9);
		expect(f.buttons).toBe(Button.Jump | Button.Punch);
	});

	it("treats NaN as no movement", () => {
		expect(makeInput(Number.NaN, 0, 0).moveX).toBe(0);
	});
});
