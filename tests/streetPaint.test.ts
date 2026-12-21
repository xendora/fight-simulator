import { describe, expect, it } from "vitest";
import { PAVING, Paving, pavements } from "../src/anim/paving";
import { cityArena } from "../src/content/city";
import { kerbCode } from "../src/render/streetPaint";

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
});
