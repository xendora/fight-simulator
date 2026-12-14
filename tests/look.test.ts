import { afterEach, describe, expect, it } from "vitest";
import { LOOK_NAMES, LOOKS, look, lookNamed, muted, useLook } from "../src/render/look";

describe("looks", () => {
	afterEach(() => useLook("gritty"));

	it("gives every look every setting", () => {
		const keys = (o: object): string[] =>
			Object.entries(o)
				.flatMap(([k, v]) => (v && typeof v === "object" && !Array.isArray(v) ? keys(v).map((s) => `${k}.${s}`) : [k]))
				.sort();
		const want = keys(LOOKS.gritty).filter((k) => !k.startsWith("grade"));
		for (const name of LOOK_NAMES) {
			expect(LOOKS[name].name).toBe(name);
			expect(keys(LOOKS[name]).filter((k) => !k.startsWith("grade"))).toEqual(want);
		}
	});

	it("is gritty unless told otherwise, and takes only names it has", () => {
		expect(look().name).toBe("gritty");
		expect(lookNamed("comic")).toBe("comic");
		expect(lookNamed("gritty")).toBe("gritty");
		expect(lookNamed("noir")).toBeNull();
		expect(lookNamed(null)).toBeNull();
		useLook("comic");
		expect(look().name).toBe("comic");
	});

	it("leaves the comic look's colours as they were, and mutes them in the gritty one", () => {
		useLook("comic");
		for (const c of [0xff0000, 0x1f8f8c, 0xf2b632]) expect(muted(c)).toBe(c);
		useLook("gritty");
		const red = muted(0xff0000);
		const r = (red >> 16) & 255;
		const g = (red >> 8) & 255;
		// Duller (some of the other channels come in) and darker.
		expect(r).toBeLessThan(255);
		expect(g).toBeGreaterThan(0);
		// A grey stays a grey.
		const grey = muted(0x808080);
		expect((grey >> 16) & 255).toBe(grey & 255);
	});

	it("keeps the comic look's overlays and the gritty look's restraint", () => {
		expect(LOOKS.comic.overlays).toEqual({
			words: true,
			impactFrame: true,
			stunStars: true,
			numbers: "comic",
			bursts: "comic",
			bodyFlash: 0.9,
			bodyFlashColor: 0xffffff,
			hitDarken: 0,
		});
		expect(LOOKS.comic.grade).toBeNull();
		expect(LOOKS.gritty.overlays.words).toBe(false);
		expect(LOOKS.gritty.outlines).toBe(false);
		expect(LOOKS.gritty.grade).not.toBeNull();
	});
});
