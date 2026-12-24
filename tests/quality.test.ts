import { describe, expect, it } from "vitest";
import {
	AutoQuality,
	FEWEST_PIXELS,
	pixelRatioFor,
	QUALITIES,
	QUALITY_NAMES,
	type QualityName,
	startAt,
} from "../src/render/quality";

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

	it("there's a shadow on every one of them", () => {
		// (Turned off, everyone floats; and turning it off built every lit material's shader again, mid-fight.)
		for (const n of QUALITY_NAMES) expect(QUALITIES[n].shadowMap, n).toBeGreaterThan(0);
	});
});

describe("how many pixels are drawn", () => {
	/** Screens by the page's size in a full window, and the screen's pixels to each of the page's. */
	const SCREENS: readonly [string, number, number, number][] = [
		["a small laptop", 1366, 768, 1],
		["an ordinary one", 1920, 1080, 1],
		["the same, at 125%", 1536, 864, 1.25],
		["a sharp laptop", 1512, 982, 2],
		["a bigger one", 1728, 1117, 2],
		["a wide screen", 3440, 1440, 1],
		["a 4K one", 3840, 2160, 1],
		["a 4K one at 150%", 2560, 1440, 1.5],
		["a 5K one", 2560, 1440, 2],
	];
	const drawn = (q: QualityName, w: number, h: number, screen: number) =>
		w * h * pixelRatioFor(QUALITIES[q], w, h, screen) ** 2;

	it("high draws all a screen has, up to a 4K one's", () => {
		for (const [name, w, h, screen] of SCREENS) {
			const all = Math.min(w * h * screen ** 2, 3840 * 2160);
			expect(drawn("high", w, h, screen), name).toBeCloseTo(all, 0);
		}
	});

	it("low is a real saving on every one, and medium on any that's sharp or big", () => {
		for (const [name, w, h, screen] of SCREENS) {
			const [low, medium, high] = QUALITY_NAMES.map((q) => drawn(q, w, h, screen)) as [number, number, number];
			expect(medium, name).toBeLessThanOrEqual(high);
			expect(low, name).toBeLessThan(high * 0.6);
			expect(low, name).toBeLessThan(medium * 0.6);
			if (high > 5e6) expect(medium, name).toBeLessThan(high * 0.6);
		}
	});

	it("on a phone, a small page on a very sharp screen, low is a saving and still a picture", () => {
		for (const [w, h, screen] of [
			[640, 360, 2],
			[667, 375, 2],
			[844, 390, 3],
			[932, 430, 3],
		] as const) {
			const [low, medium, high] = QUALITY_NAMES.map((q) => drawn(q, w, h, screen)) as [number, number, number];
			expect(low, `${w} by ${h}`).toBeGreaterThan(FEWEST_PIXELS - 1);
			expect(low, `${w} by ${h}`).toBeLessThan(medium * 0.6);
			expect(medium, `${w} by ${h}`).toBeLessThan(high * 0.6);
		}
		// (Never more than the screen has.)
		expect(pixelRatioFor(QUALITIES.low, 640, 360, 1)).toBe(1);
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
		expect(run(auto, 3000, 33.3)).toEqual(["medium", "low", "high"]);
		expect(auto.level).toBe("high");
		// Likewise a step from medium to low that changes nothing.
		const other = new AutoQuality("high");
		expect(run(other, 3000, { high: 45, medium: 30, low: 30 })).toEqual(["medium", "low", "medium"]);
		expect(run(other, 3000, 60)).toEqual([]);
	});

	it("tries the lowest before giving up: medium needn't be any quicker than high", () => {
		// (With no more pixels to the screen than to the page, as on most, medium draws as many as high does.)
		const auto = new AutoQuality("high");
		expect(run(auto, 3000, { high: 38, medium: 37, low: 22 })).toEqual(["medium", "low"]);
		expect(auto.level).toBe("low");
		// Hardly quicker, but quick enough: that'll do.
		const near = new AutoQuality("high");
		expect(run(near, 3000, { high: 22, medium: 21, low: 14 })).toEqual(["medium"]);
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
		const other = new AutoQuality("high");
		for (let i = 0; i < 200 && !other.frame(40); i++);
		expect(other.level).toBe("medium");
		// (Judged by time, not by how many: half a second of them, a third as long again as those that brought it down.)
		expect(run(other, 10, 53)).toEqual([]);
		expect(run(other, 3000, 16.7)).toEqual([]);
		expect(other.level).toBe("medium");
	});

	/** How long it takes to come down to `level`, in milliseconds of frames as long as `ms`. */
	const downTo = (level: QualityName, ms: number): number => {
		const auto = new AutoQuality("high");
		for (let t = ms; t < 60_000; t += ms) if (auto.frame(ms) === level) return t;
		return Number.POSITIVE_INFINITY;
	};

	it("helps the slowest machines, and soonest: straight to low, within three seconds", () => {
		// (Frames of a fifth of a second and over were all taken for stalls: at four a second it stayed on high for good.)
		for (const ms of [60, 100, 167, 199, 201, 250, 400])
			expect(downTo("low", ms), `${ms} ms`).toBeLessThanOrEqual(3000);
		expect(downTo("low", 1000)).toBeLessThan(8000);
		const auto = new AutoQuality("high");
		expect(run(auto, 3000, { high: 250, medium: 120, low: 40 })).toEqual(["low"]);
	});

	it("isn't slow to act on one that's a bit slow, either", () => {
		expect(downTo("medium", 33.3)).toBeLessThan(3500);
	});

	it("takes a few long frames in a row for a stall, whether or not it's keeping up", () => {
		const fine = new AutoQuality("high");
		const slow = new AutoQuality("high");
		run(fine, 300, 16.7);
		for (let i = 0; i < 40; i++) {
			expect(run(fine, 3, 1000)).toEqual([]);
			expect(run(fine, 60, 16.7)).toEqual([]);
		}
		expect(fine.level).toBe("high");
		// (Not so slow that it needs the lowest, whatever a hitch says.)
		run(slow, 30, 30);
		expect(run(slow, 1, 1000)).toEqual([]);
		expect(run(slow, 90, 30)).toEqual(["medium"]);
	});

	it("tells what it found, for the next visit to start one above", () => {
		const told: QualityName[] = [];
		const auto = new AutoQuality("high", (q) => told.push(q));
		run(auto, 3000, { high: 45, medium: 33, low: 25 });
		expect(told.at(-1)).toBe("low");
		expect(startAt("low", "high")).toBe("medium");
		// The next visit's machine keeps up there: the one after starts on high again.
		const next = new AutoQuality(startAt(told.at(-1) ?? null, "high"), (q) => told.push(q));
		expect(run(next, 3000, 16.7)).toEqual([]);
		expect(told.at(-1)).toBe("medium");
		expect(startAt("medium", "high")).toBe("high");
		// The first visit, one with nothing to go by, and a small machine, never started above medium.
		expect(startAt(null, "high")).toBe("high");
		expect(startAt("what", "medium")).toBe("medium");
		expect(startAt("high", "medium")).toBe("medium");
		expect(startAt("high", "high")).toBe("high");
	});
});
