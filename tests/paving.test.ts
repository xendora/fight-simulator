import { describe, expect, it } from "vitest";
import { hash, PAVING, Paving, stoneOf } from "../src/anim/paving";
import { cityArena } from "../src/content/city";

describe("paving", () => {
	const city = cityArena();
	const paving = new Paving(city);

	it("has a sett, a flag, a plaza slab and a kerb stone somewhere", () => {
		const kinds = new Set<string>();
		for (let x = -29; x < 29; x += 0.37) for (let z = -29; z < 29; z += 0.41) kinds.add(paving.kindAt(x, z));
		for (const k of ["sett", "flag", "plaza", "kerb"]) expect(kinds).toContain(k);
	});

	it("puts every point of a stone on the same stone", () => {
		for (const kind of ["sett", "flag", "plaza"] as const) {
			for (let k = 0; k < 200; k++) {
				const x = -20 + hash(k) * 40;
				const z = -20 + hash(k + 0.5) * 40;
				const s = stoneOf(kind, x, z);
				expect(s.u).toBeGreaterThanOrEqual(0);
				expect(s.u).toBeLessThan(1);
				expect(Math.abs(x - s.cx)).toBeLessThanOrEqual(s.hx + 1e-6);
				expect(Math.abs(z - s.cz)).toBeLessThanOrEqual(s.hz + 1e-6);
				// Its middle is on itself.
				const m = stoneOf(kind, s.cx, s.cz);
				expect(m.cx).toBeCloseTo(s.cx, 6);
				expect(m.cz).toBeCloseTo(s.cz, 6);
			}
		}
	});

	it("lays setts no smaller than a tenth of a metre each way", () => {
		expect(Math.min(...PAVING.sett.lengths)).toBeGreaterThan(0.1);
		expect(PAVING.sett.course).toBeGreaterThan(0.1);
	});

	it("finds the stones round an impact", () => {
		const near = paving.stonesNear(0, 0, 1);
		expect(near.length).toBeGreaterThan(0);
		expect(near.every((s) => s.kind === "plaza")).toBe(true);
	});
});
