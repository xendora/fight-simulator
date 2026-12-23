import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SIZE, sizeIn } from "../src/ui/size";

/** The size of everything written (Accessibility): the page's own zoom, on what's in front of the picture. */

const css = readFileSync("src/style.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("the size of words and bars", () => {
	it("is as ever unless it's asked for, whatever the window", () => {
		for (const [w, h] of [
			[3840, 2160],
			[1280, 720],
			[640, 360],
			[300, 200],
		] as const)
			expect(sizeIn(0, w, h)).toBe(1);
	});

	it("is up to half as big again, on any laptop's window", () => {
		for (const [w, h] of [
			[1280, 720],
			[1366, 657],
			[1920, 1080],
		] as const)
			expect(sizeIn(1, w, h)).toBe(1.5);
		expect(sizeIn(0.4, 1280, 720)).toBeCloseTo(1.2);
	});

	it("never leaves less room than the smallest window everything's been made to fit", () => {
		for (let w = 640; w <= 2000; w += 40)
			for (let h = 360; h <= 1200; h += 40) {
				const size = sizeIn(1, w, h);
				expect(w / size).toBeGreaterThanOrEqual(SIZE.room[0] - 1e-9);
				expect(h / size).toBeGreaterThanOrEqual(SIZE.room[1] - 1e-9);
			}
	});

	it("so nothing in the styles goes by the window itself, but by what's left of it at that size", () => {
		const own = css.replace(/:root \{[^}]*\}/, "");
		expect(own.match(/[\d.]+(vw|vh|vmin|vmax|dvh|svh|lvh)\b/g)).toBeNull();
		expect(own.match(/@media[^{]*(width|height)[^{]*\{/g)).toBeNull();
	});

	it("and what they ask of it is what they're told", () => {
		const asked = new Set([...css.matchAll(/\.((?:short|thin|wide)-\d+)\b/g)].map((m) => m[1]));
		const told = [
			...SIZE.short.map((n) => `short-${n}`),
			...SIZE.thin.map((n) => `thin-${n}`),
			...SIZE.wide.map((n) => `wide-${n}`),
		];
		expect([...asked].sort()).toEqual(told.sort());
		expect(css).toMatch(/\.large\b/);
		expect(SIZE.large).toBeLessThan(SIZE.most);
	});
});
