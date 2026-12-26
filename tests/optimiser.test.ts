import { describe, expect, it } from "vitest";
import { Optimiser, SAVINGS } from "../src/render/optimiser";
import { pixelRatioFor, QUALITIES } from "../src/render/quality";

const LAST = SAVINGS.length - 1;

/** So many seconds of frames, each as long as `ms` says for the step it's on. Returns every step it went to. */
function run(o: Optimiser, seconds: number, ms: (step: number) => number, quiet = false): number[] {
	const steps: number[] = [];
	for (let t = 0; t < seconds * 1000; ) {
		const long = ms(o.step);
		t += long;
		const to = o.frame(long, quiet);
		if (to !== null) steps.push(to);
	}
	return steps;
}
/** A graphics card that takes this long at the setting's own pixels, on a screen of 60 a second. */
const card = (full: number) => (step: number) => Math.max(16.7, full * (SAVINGS[step]?.share ?? 1) ** 2);

describe("auto-optimise", () => {
	it("does nothing at all on a machine that keeps up, fighting or not", () => {
		for (const quiet of [false, true]) {
			const o = new Optimiser();
			expect(run(o, 120, () => 16.7, quiet)).toEqual([]);
			expect(o.leavesIt).toBe(true);
		}
	});

	it("gives up what's hardly missed first, and only as much as it takes", () => {
		const o = new Optimiser();
		expect(run(o, 30, (step) => (step === 0 ? 19 : 16.7))).toEqual([1]);
		const slower = new Optimiser();
		run(slower, 30, card(24));
		expect(slower.step).toBeGreaterThan(1);
		expect(slower.step).toBeLessThan(LAST);
	});

	it("is there within a few seconds on a machine that's far too slow, and leaves the rest to the setting", () => {
		const o = new Optimiser();
		expect(run(o, 3, card(80))[0]).toBe(LAST);
		expect(o.leavesIt).toBe(false);
		run(o, 4, card(80));
		expect(o.step).toBe(LAST);
		expect(o.leavesIt).toBe(true);
	});

	it("gives it all back, for good, if it makes no difference", () => {
		// (A browser held to 30 frames a second, or a slow processor.)
		const o = new Optimiser();
		expect(run(o, 60, () => 33.3)).toEqual([LAST, 0]);
		expect(o.leavesIt).toBe(true);
		o.reset();
		expect(o.leavesIt).toBe(false);
	});

	it("puts nothing back in the middle of a fight, only between them", () => {
		const o = new Optimiser();
		run(o, 10, card(30));
		const down = o.step;
		expect(down).toBeGreaterThan(1);
		expect(run(o, 120, () => 16.7)).toEqual([]);
		expect(run(o, 3, () => 16.7, true)).toEqual([down - 1]);
	});

	it("doesn't go to and fro: each time it's too much, it waits longer to try again", () => {
		const o = new Optimiser();
		const steps = run(o, 1200, card(24), true);
		// (Twenty minutes: down at first, then up and down again a handful of times, further and further apart.)
		expect(steps.length).toBeLessThan(16);
	});

	it("takes a frame that stalls for that, and a row of them for how slow it is", () => {
		const o = new Optimiser();
		for (let i = 0; i < 40; i++) {
			expect(o.frame(900, false)).toBeNull();
			expect(run(o, 1, () => 16.7)).toEqual([]);
		}
		expect(run(o, 20, () => 900)[0]).toBe(LAST);
	});

	it("draws fewer pixels with each step, but never fewer than low does, nor more than the setting", () => {
		for (const [w, h, screen] of [
			[1366, 768, 1],
			[1512, 982, 2],
			[3840, 2160, 1],
			[844, 390, 3],
		] as const) {
			for (const q of [QUALITIES.high, QUALITIES.medium, QUALITIES.low]) {
				const all = pixelRatioFor(q, w, h, screen);
				const low = pixelRatioFor(QUALITIES.low, w, h, screen);
				let last = all;
				for (const { share } of SAVINGS) {
					const r = pixelRatioFor(q, w, h, screen, share);
					expect(r).toBeLessThanOrEqual(last);
					expect(r).toBeGreaterThanOrEqual(Math.min(all, low));
					last = r;
				}
			}
		}
	});
});
