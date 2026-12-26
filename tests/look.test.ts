import { describe, expect, it } from "vitest";
import { muted } from "../src/render/look";

describe("the look", () => {
	it("mutes the bright colours the HUD and the menus have", () => {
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
});
