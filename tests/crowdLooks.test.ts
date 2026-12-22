import { describe, expect, it } from "vitest";
import { HAIRS, WEARS } from "../src/render/crowdBodies";
import { atlasBytes, CUT, FABRICS, PATTERN } from "../src/render/crowdMaterial";
import { outfit } from "../src/render/crowdWardrobe";

describe("the crowd's clothes", () => {
	it("lays every fabric in its cell with a border of itself, so it tiles there", () => {
		const cell = 16;
		const pad = 4;
		const { detail, normal, width } = atlasBytes(cell, pad);
		const pitch = cell + 2 * pad;
		for (const [k] of FABRICS.entries()) {
			const ox = (k % 4) * pitch;
			const oy = Math.floor(k / 4) * pitch;
			for (let y = 0; y < pitch; y++) {
				for (let x = 0; x < pitch; x++) {
					// The texel `cell` along (or back) inside the cell is the same one.
					const ix = x < pad ? x + cell : x >= pad + cell ? x - cell : x;
					const iy = y < pad ? y + cell : y >= pad + cell ? y - cell : y;
					const a = ((oy + y) * width + ox + x) * 4;
					const b = ((oy + iy) * width + ox + ix) * 4;
					for (let c = 0; c < 4; c++) {
						expect(detail[a + c]).toBe(detail[b + c]);
						expect(normal[a + c]).toBe(normal[b + c]);
					}
				}
			}
		}
	});

	it("dresses everyone the same each time, in what there is, with plenty of variety", () => {
		const fabrics = new Set<string>();
		const patterns = new Set<number>();
		for (let look = 0; look < 1000; look++) {
			const wear = WEARS[look % WEARS.length] as (typeof WEARS)[number];
			const hair = HAIRS[look % HAIRS.length] as (typeof HAIRS)[number];
			const o = outfit(look, wear, hair, look % 5 === 0 ? { primary: 0xcc2222, accent: 0xeeeeee } : undefined);
			expect(outfit(look, wear, hair, look % 5 === 0 ? { primary: 0xcc2222, accent: 0xeeeeee } : undefined)).toEqual(o);
			for (const part of [o.top, o.sleeve, o.fore, o.hand, o.face, o.legs, o.shoe, o.hair]) {
				if (!part) continue;
				expect(FABRICS).toContain(part.fabric);
				expect(part.scale).toBeGreaterThan(0);
				for (const c of [part.color, part.trim]) for (const v of [c.r, c.g, c.b]) expect(v).toBeGreaterThanOrEqual(0);
				fabrics.add(part.fabric);
				patterns.add(part.pattern);
			}
			expect(o.face.cut).toBe(CUT.face);
			expect(o.shoe.cut).toBe(CUT.shoe);
		}
		expect(fabrics.size).toBe(FABRICS.length);
		for (const p of Object.values(PATTERN)) expect(patterns).toContain(p);
	});
});
