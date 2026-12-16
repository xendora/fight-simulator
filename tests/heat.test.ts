import { describe, expect, it } from "vitest";
import { BLOW_LIGHT, HEAT } from "../src/content/heat";
import { Heat, heatOver } from "../src/heat";
import { Flare } from "../src/render/blowLight";

/** How a fight builds (see HEAT), and the light its blows throw late in it, which must never strobe. */

const DT = 1 / 60;
const settle = (h: Heat, left: [number, number], least = 0) => {
	for (let i = 0; i < 600; i++) h.update(DT, left, least);
	return h.level;
};

describe("a fight's heat", () => {
	it("nothing at the first blow, and all of it with both nearly done", () => {
		const h = new Heat();
		h.reset(1);
		expect(h.level).toBe(0);
		expect(settle(h, [1, 1])).toBe(0);
		expect(settle(h, [0, 0])).toBeCloseTo(1, 2);
	});

	it("follows the health lost, the worse off of the two most, whichever that is", () => {
		const at = (a: number, b: number) => settle(new Heat(), [a, b]);
		expect(at(0.5, 1)).toBeCloseTo(at(1, 0.5), 5);
		expect(at(0.5, 1)).toBeGreaterThan(at(0.8, 1));
		// A close fight runs hotter than a one-sided one.
		expect(at(0.2, 0.2)).toBeGreaterThan(at(0.2, 1) + 0.1);
	});

	it("climbs smoothly: never a jump, however big the blow", () => {
		const h = new Heat();
		let was = 0;
		for (let i = 0; i < 120; i++) {
			h.update(DT, [0, 0.1]);
			expect(h.level - was).toBeGreaterThanOrEqual(0);
			expect(h.level - was).toBeLessThan(0.04);
			was = h.level;
		}
		expect(was).toBeGreaterThan(0.8);
	});

	it("a match's later rounds start hotter than its first, and end as hot", () => {
		const h = new Heat();
		const starts = [1, 2, 3].map((round) => {
			h.reset(round);
			return h.level;
		});
		expect(starts).toEqual([0, HEAT.round, 2 * HEAT.round]);
		expect(settle(h, [0, 0])).toBeCloseTo(1, 2);
		// (And never cooler than it started.)
		h.reset(3);
		expect(settle(h, [1, 1])).toBeCloseTo(2 * HEAT.round, 5);
	});

	it("goes down again when someone's given their health back (training), slower than it climbed", () => {
		const h = new Heat();
		settle(h, [0.2, 0.2]);
		const hot = h.level;
		for (let i = 0; i < 60; i++) h.update(DT, [1, 1]);
		expect(h.level).toBeLessThan(hot);
		expect(h.level).toBeGreaterThan(hot * 0.5);
	});

	it("a movie's builds by how far through it is", () => {
		expect(settle(new Heat(), [1, 1], 0.6)).toBeCloseTo(0.6, 2);
	});

	it("each thing comes in from its own heat on, dust first and the paving cracking last", () => {
		const { dust, light, stones, cracks } = HEAT.from;
		expect(dust).toBeGreaterThan(0);
		expect([dust, light, stones, cracks]).toEqual([dust, light, stones, cracks].sort((a, b) => a - b));
		for (const from of Object.values(HEAT.from)) {
			expect(heatOver(0, from)).toBe(0);
			expect(heatOver(from, from)).toBe(0);
			expect(heatOver(1, from)).toBe(1);
		}
	});
});

describe("the light a blow throws", () => {
	/** Blows every `every` seconds for so long, this strong: how often it flared up, at most, in any one second. */
	const mostInASecond = (every: number, strong: (n: number) => number, dark?: (n: number) => boolean) => {
		const f = new Flare();
		const rises: number[] = [];
		let next = 0;
		let n = 0;
		for (let t = 0; t < 20; t += DT) {
			const was = f.level;
			if (t >= next) {
				next += every;
				if (dark?.(n)) f.darkened();
				f.strike(strong(n++));
				if (f.level > was) rises.push(t);
			}
			f.update(DT);
		}
		expect(rises.length).toBe(f.count);
		return Math.max(...rises.map((t) => rises.filter((x) => x >= t && x < t + 1).length));
	};

	it("never flares up more than twice a second, however fast the blows come", () => {
		// (Three a second, over enough of the picture, is where flashing starts to be a danger to some people.)
		for (const every of [0.04, 0.1, 0.17, 0.25, 0.34, 0.5]) {
			expect(mostInASecond(every, () => 1)).toBeLessThanOrEqual(2);
			// (Not even for each one stronger than the last.)
			expect(mostInASecond(every, (n) => Math.min(1, 0.2 + (n % 8) * 0.1))).toBeLessThanOrEqual(2);
		}
	});

	it("nor again so soon after the picture has gone dark for a heavy blow", () => {
		const f = new Flare();
		f.darkened();
		let waited = 0;
		while (!f.strike(1)) {
			f.update(DT);
			waited += DT;
		}
		expect(waited).toBeGreaterThanOrEqual(BLOW_LIGHT.afterDark - DT);
		expect(BLOW_LIGHT.afterDark).toBeGreaterThan(BLOW_LIGHT.rest);
	});

	it("stays lit between blows in an exchange, then goes out", () => {
		const f = new Flare();
		f.strike(1);
		let least = 1;
		for (let i = 0; i < 90; i++) {
			if (i % 12 === 0) f.strike(1);
			f.update(DT);
			least = Math.min(least, f.level);
		}
		expect(least).toBeGreaterThan(BLOW_LIGHT.embers * 0.9);
		for (let i = 0; i < 180; i++) f.update(DT);
		expect(f.level).toBe(0);
	});

	it("nothing from no blow, and nothing left over for the next fight", () => {
		const f = new Flare();
		expect(f.strike(0)).toBe(false);
		f.update(DT);
		expect(f.level).toBe(0);
		f.strike(1);
		f.reset();
		f.update(DT);
		expect(f.level).toBe(0);
		expect(f.strike(1)).toBe(true);
	});
});
