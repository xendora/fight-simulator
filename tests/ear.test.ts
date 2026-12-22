import { PerspectiveCamera } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { heardAt } from "../src/render/ear";

/** A camera at eye level, turned `yaw` round from looking along −z and tilted down a little, as in a fight. */
function camera(yaw: number, aspect = 16 / 9): PerspectiveCamera {
	const c = new PerspectiveCamera(50, aspect, 0.1, 500);
	c.position.set(12, 1.7, -7);
	c.rotation.set(-0.1, yaw, 0, "YXZ");
	c.updateMatrixWorld();
	return c;
}

/** A point this far from the camera, `round` degrees to the right of straight ahead. */
function point(c: PerspectiveCamera, yaw: number, round: number, far: number) {
	const a = yaw - (round * Math.PI) / 180;
	return { x: c.position.x - Math.sin(a) * far, y: 1, z: c.position.z - Math.cos(a) * far };
}

describe("where a sound is heard", () => {
	it("on the side it's on, all the way round the camera, and never in the other ear", () => {
		for (const yaw of [0, 0.7, 2.4, -1.9])
			for (let round = 0; round < 360; round += 15)
				for (const far of [3, 9, 30]) {
					const c = camera(yaw);
					const { pan, behind } = heardAt(point(c, yaw, round, far), c);
					const where = `${round}° round, ${far} m off, turned ${yaw}`;
					expect(Math.abs(pan), where).toBeLessThanOrEqual(0.85);
					if (round % 180 === 0) expect(Math.abs(pan), where).toBeLessThan(0.02);
					else if (round < 180) expect(pan, where).toBeGreaterThan(0.1);
					else expect(pan, where).toBeLessThan(-0.1);
					// (Straight to the side is neither, near enough.)
					if (round % 180 !== 90) expect(behind ?? false, where).toBe(round > 90 && round < 270);
				}
	});

	it("goes round smoothly: a step of a degree never jumps it across", () => {
		const c = camera(0.3);
		let last = heardAt(point(c, 0.3, 0, 6), c).pan;
		for (let round = 1; round <= 360; round++) {
			const { pan } = heardAt(point(c, 0.3, round, 6), c);
			expect(Math.abs(pan - last), `${round}° round`).toBeLessThan(0.05);
			last = pan;
		}
	});

	it("sits in front as it does on screen, and gets quieter further off", () => {
		const c = camera(0);
		const at = (round: number, far: number) => heardAt(point(c, 0, round, far), c);
		expect(at(10, 8).pan).toBeGreaterThan(0);
		expect(at(25, 8).pan).toBeGreaterThan(at(10, 8).pan);
		expect(at(0, 5).level).toBeGreaterThan(at(0, 25).level);
		expect(at(0, 300).level).toBeGreaterThan(0.3);
		// (Right on top of the camera, or nowhere at all: heard, in the middle.)
		const here = heardAt(c.position, c);
		expect(here.pan).toBeCloseTo(0);
		expect(here.level).toBe(1);
		expect(heardAt({ x: Number.NaN, y: 0, z: 0 }, c)).toMatchObject({ pan: 0, level: 1 });
	});
});
