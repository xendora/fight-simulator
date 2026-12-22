import { describe, expect, it } from "vitest";
import { PAVING, Paving, pavements } from "../src/anim/paving";
import { cityArena } from "../src/content/city";
import { KERB_GRID, kerbByte, kerbCode, kerbNear } from "../src/render/streetPaint";

describe("the street's mask", () => {
	const city = cityArena();
	const paving = new Paving(city);
	const rects = pavements(city);

	it("says which way each kerb runs, as the layout does, and which side its road is", () => {
		let kerbs = 0;
		let roadward = 0;
		for (let x = -29.5; x < 29.5; x += 0.043) {
			for (let z = -29.5; z < 29.5; z += 0.047) {
				if (paving.kindAt(x, z) !== "kerb") continue;
				kerbs++;
				const code = kerbCode(rects, x, z);
				expect(code < 2, `kerb at ${x.toFixed(2)}, ${z.toFixed(2)}`).toBe(paving.kerbAlongX(x, z));
				// A step off the kerb on the side it says is the road's is off the pavement.
				const step = PAVING.kerb.width + 0.05;
				const [dx, dz] = [
					[0, -step],
					[0, step],
					[-step, 0],
					[step, 0],
				][code] as [number, number];
				const off = paving.kindAt(x + dx, z + dz);
				if (off === "sett" || off === "plaza" || off === "kerb") roadward++;
			}
		}
		expect(kerbs).toBeGreaterThan(500);
		// (Where two pavements meet at a corner, the road may be the other way: rarely.)
		expect(roadward / kerbs).toBeGreaterThan(0.95);
	});

	it("goes by the nearest kerb off the pavement too", () => {
		// (The diner's: road all round it.)
		const r = rects[6] as (typeof rects)[number];
		expect(kerbCode(rects, (r.x0 + r.x1) / 2, r.z0 - 0.1)).toBe(0);
		expect(kerbCode(rects, (r.x0 + r.x1) / 2, r.z1 + 0.1)).toBe(1);
		expect(kerbCode(rects, r.x0 - 0.1, (r.z0 + r.z1) / 2)).toBe(2);
		expect(kerbCode(rects, r.x1 + 0.1, (r.z0 + r.z1) / 2)).toBe(3);
	});

	it("keeps where each kerb is, so the shader finds its middle as the layout does", () => {
		const steps = Math.round(1 / KERB_GRID);
		let checked = 0;
		for (let x = -29.5; x < 29.5; x += 0.071) {
			for (let z = -29.5; z < 29.5; z += 0.067) {
				if (paving.kindAt(x, z) !== "kerb") continue;
				const s = paving.stoneAt(x, z);
				// As the shader decodes it (street.ts).
				const value = Math.round((kerbByte(kerbNear(rects, x, z)) - 1) / 3);
				const code = Math.floor(value / steps);
				const edgeIn = (value - code * steps) * KERB_GRID;
				const toward = code % 2 === 1 ? 1 : -1;
				const c = code < 2 ? z : x;
				const edge = toward > 0 ? Math.ceil(c - edgeIn) + edgeIn : Math.floor(c - edgeIn) + edgeIn;
				const mid = edge - (toward * PAVING.kerb.width) / 2;
				expect(code < 2).toBe(paving.kerbAlongX(x, z));
				expect(mid).toBeCloseTo(code < 2 ? s.cz : s.cx, 6);
				checked++;
			}
		}
		expect(checked).toBeGreaterThan(500);
	});
});
