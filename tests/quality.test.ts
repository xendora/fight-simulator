import { describe, expect, it } from "vitest";
import { AutoQuality, QUALITIES, QUALITY_NAMES, type QualityName } from "../src/render/quality";

/** Feed `n` frames, each as long as `ms` says for the setting it's on; returns every setting it changed to. */
function run(auto: AutoQuality, n: number, ms: number | Record<QualityName, number>): string[] {
	const steps: string[] = [];
	for (let i = 0; i < n; i++) {
		const to = auto.frame(typeof ms === "number" ? ms : ms[auto.level]);
		if (to) steps.push(to);
	}
	return steps;
}

describe("graphics settings", () => {
	it("each setting down does no more work than the one above", () => {
		const [low, medium, high] = QUALITY_NAMES.map((n) => QUALITIES[n]);
		expect(low?.pixelRatio).toBeLessThanOrEqual(medium?.pixelRatio ?? 0);
		expect(medium?.pixelRatio).toBeLessThanOrEqual(high?.pixelRatio ?? 0);
		expect(low?.shadowMap).toBeLessThanOrEqual(medium?.shadowMap ?? 0);
		expect(medium?.shadowMap).toBeLessThanOrEqual(high?.shadowMap ?? 0);
	});
});

describe("auto quality", () => {
	it("stays put while the frames come at 60 a second", () => {
		const auto = new AutoQuality("high");
		expect(run(auto, 3000, 16.7)).toEqual([]);
		expect(auto.level).toBe("high");
	});

	it("steps down a setting at a time while that makes the frames come faster, and stops at low", () => {
		const auto = new AutoQuality("high");
		expect(run(auto, 3000, { high: 45, medium: 33, low: 25 })).toEqual(["medium", "low"]);
		expect(auto.level).toBe("low");
		expect(run(auto, 3000, 80)).toEqual([]);
	});

	it("stops stepping down once the frames are fast enough", () => {
		const auto = new AutoQuality("high");
		expect(run(auto, 3000, { high: 40, medium: 16.7, low: 16.7 })).toEqual(["medium"]);
		expect(auto.level).toBe("medium");
	});

	it("goes back up when stepping down doesn't help (the frame rate is held down by something else)", () => {
		// A browser saving power draws 30 frames a second whatever the setting.
		const auto = new AutoQuality("high");
		expect(run(auto, 3000, 33.3)).toEqual(["medium", "high"]);
		expect(auto.level).toBe("high");
		// Likewise a step from medium to low that changes nothing.
		const other = new AutoQuality("high");
		expect(run(other, 3000, { high: 45, medium: 30, low: 30 })).toEqual(["medium", "low", "medium"]);
		expect(run(other, 3000, 60)).toEqual([]);
	});

	it("needs a couple of seconds of slow frames, not a few", () => {
		const auto = new AutoQuality("high");
		expect(run(auto, 60, 40)).toEqual([]);
		expect(run(auto, 3000, 16.7)).toEqual([]);
		expect(auto.level).toBe("high");
	});

	it("takes no notice of stalls: a switched tab, a hitch, a clock that stood still", () => {
		const auto = new AutoQuality("high");
		for (let i = 0; i < 3000; i++) {
			// Mostly fine, with a long stall every so often and the odd bad reading.
			const ms = i % 50 === 0 ? 900 : i % 77 === 0 ? 0 : i % 9 === 0 ? 30 : 16.7;
			expect(auto.frame(ms)).toBeNull();
		}
		expect(auto.level).toBe("high");
	});

	it("gives a new setting time to settle before judging it", () => {
		const auto = new AutoQuality("high");
		run(auto, 2000, 16.7);
		// Slow for long enough to step down once; the frames just after the change (slow or not) don't count.
		expect(run(auto, 120, 40)).toEqual(["medium"]);
		expect(run(auto, 40, 200)).toEqual([]);
		expect(run(auto, 3000, 16.7)).toEqual([]);
		expect(auto.level).toBe("medium");
	});
});
