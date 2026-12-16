import { describe, expect, it } from "vitest";
import { BLOOD, Blood, STAIN } from "../src/anim/blood";
import { Rng } from "../src/sim/rng";

const at = { x: 2, y: 1.4, z: -3 };
const random = (seed = 1) => {
	const rng = new Rng(seed);
	return () => rng.next();
};

/** Let every drop in the air fall. */
function settle(b: Blood, dip?: (x: number, z: number) => number): void {
	const r = random(9);
	for (let i = 0; i < 240 && b.dropCount > 0; i++) b.step(1 / 60, dip, r);
}

describe("blood", () => {
	it("a harder blow spills more, between a least and a most; a blow that didn't hurt spills none", () => {
		expect(Blood.dropsFor(0)).toBe(0);
		expect(Blood.dropsFor(5)).toBe(BLOOD.least);
		expect(Blood.dropsFor(40)).toBe(3);
		expect(Blood.dropsFor(130)).toBe(10);
		expect(Blood.dropsFor(5000)).toBe(BLOOD.most);
		for (let d = 0; d < 400; d += 7) expect(Blood.dropsFor(d + 7)).toBeGreaterThanOrEqual(Blood.dropsFor(d));

		const b = new Blood();
		expect(b.spill(at, 1, 0, 0, 0, random())).toBe(0);
		expect(b.dropCount).toBe(0);
		expect(b.spill(at, 1, 0, 40, 0, random())).toBe(3);
		expect(b.dropCount).toBe(3);
	});

	it("drops start clear of where the blow landed, which is the thing to see, and already on their way", () => {
		const b = new Blood();
		b.spill(at, 1, 0, 400, 0, random());
		expect(b.dropCount).toBe(BLOOD.most);
		for (let i = 0; i < b.dropCount; i++) {
			const [x, y, z, vx, vy, vz] = b.drops.subarray(i * 8, i * 8 + 6) as unknown as [
				number,
				number,
				number,
				number,
				number,
				number,
			];
			const out = [x - at.x, y - at.y, z - at.z] as const;
			expect(Math.hypot(...out)).toBeGreaterThan(0.07);
			expect(out[0] * vx + out[1] * vy + out[2] * vz).toBeGreaterThan(0);
		}
	});

	it("drops fly the way the blow pushed, fall, and every one leaves a stain where it lands", () => {
		const b = new Blood();
		const drops = b.spill(at, 1, 0, 80, 0, random());
		expect(b.stainCount).toBe(0);
		settle(b);
		expect(b.dropCount).toBe(0);
		expect(b.stainCount).toBe(drops);
		// Mostly thrown on past the blow (toward +x), all on the floor it was told about.
		let beyond = 0;
		for (let i = 0; i < b.stainCount; i++) {
			if ((b.stains[i * STAIN] as number) > at.x) beyond++;
			expect(b.stains[i * STAIN + 2]).toBe(0);
			expect(b.stains[i * STAIN + 3]).toBeGreaterThan(0.03);
		}
		expect(beyond).toBeGreaterThan(drops * 0.7);
	});

	it("a heavy blow leaves a pool as well, at once", () => {
		const b = new Blood();
		b.spill(at, 0, 1, BLOOD.poolFrom, 0, random());
		expect(b.stainCount).toBe(1);
		const light = new Blood();
		light.spill(at, 0, 1, BLOOD.poolFrom - 1, 0, random());
		expect(light.stainCount).toBe(0);
	});

	it("blood from a blow on a roof stays on the roof; in the street it falls into a crater", () => {
		const roof = new Blood();
		roof.spill({ x: 0, y: 6, z: 0 }, 1, 0, 60, 4.6, random());
		// (A dip in the street below makes no difference up there.)
		settle(roof, () => -0.5);
		for (let i = 0; i < roof.stainCount; i++) expect(roof.stains[i * STAIN + 2]).toBeCloseTo(4.6, 4);

		const street = new Blood();
		street.spill({ x: 0, y: 1, z: 0 }, 1, 0, 60, 0, random());
		let lowest = 9;
		const dip = () => -0.5;
		const r = random(4);
		for (let i = 0; i < 240 && street.dropCount > 0; i++) {
			street.step(1 / 60, dip, r);
			for (let k = 0; k < street.dropCount; k++) lowest = Math.min(lowest, street.drops[k * 8 + 1] as number);
		}
		// They kept falling below the flat floor, into the hole.
		expect(lowest).toBeLessThan(-0.2);
		expect(street.stainCount).toBeGreaterThan(0);
	});

	it("stains stay for the whole fight (the oldest go only when there are too many), and a new fight is clean", () => {
		const b = new Blood();
		const r = random(2);
		for (let i = 0; i < 400; i++) {
			b.spill({ x: i % 20, y: 1, z: 0 }, 1, 0, 60, 0, r);
			settle(b);
		}
		expect(b.stainCount).toBe(BLOOD.maxStains);
		expect(b.dropCount).toBe(0);
		// Never more in the air than there's room for.
		for (let i = 0; i < 40; i++) b.spill(at, 1, 0, 5000, 0, r);
		expect(b.dropCount).toBe(BLOOD.maxDrops);
		const v = b.version;
		b.reset();
		expect(b.dropCount).toBe(0);
		expect(b.stainCount).toBe(0);
		expect(b.version).toBeGreaterThan(v);
	});
});
