import { Vector3 } from "three/webgpu";
import { afterEach, describe, expect, it } from "vitest";
import { ChargeGlow } from "../src/render/chargeGlow";
import { useLook } from "../src/render/look";

/** The light on a charging fist beats faster as it charges. It must never strobe, however long the game has been on. */

const DT = 1 / 60;
afterEach(() => useLook("gritty"));

describe("the glow of a charging strike", () => {
	it("beats smoothly as it charges, the same after an hour's play as at the start", () => {
		// (The comic look's, which needs no page to paint its light on. Both looks count their beats the same way.)
		useLook("comic");
		/** The most it changes size from one frame to the next through a charge, `played` seconds into the game. */
		const jump = (played: number) => {
			const glow = new ChargeGlow(0xff8040);
			const core = glow.group.children[0] as { scale: { x: number } };
			const at = new Vector3();
			for (let t = 0; t < played; t += 0.25) glow.update(0, at, 0.25);
			// (Null until it shows: it has no size of its own before.)
			let was: number | null = null;
			let most = 0;
			for (let f = 0; f <= 90; f++) {
				glow.update(Math.min(1, f / 72), at, DT);
				if (!glow.group.visible) continue;
				if (was !== null) most = Math.max(most, Math.abs(core.scale.x - was) / was);
				was = core.scale.x;
			}
			return most;
		};
		const first = jump(0);
		expect(first).toBeLessThan(0.1);
		for (const played of [60, 300, 3600]) expect(jump(played), `${played} s in`).toBeCloseTo(first, 5);
	});
});
