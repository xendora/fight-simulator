import { Color } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { cityArena, type FittingKind, STREET_DOOR } from "../src/content/city";
import { type FittingPart, fittingTint, furnitureParts, partColour, STREET_DOORS } from "../src/render/furniture";
import { CELL, rubbleCells, STUFFS, type Stuff, stuffIndex } from "../src/render/rubble";

/** How much a field changes across the tile's edge and from one texel to the next inside it, both ways, on average. */
function seams(field: Float32Array, size: number): { edge: number; inside: number } {
	let edge = 0;
	let inside = 0;
	for (let a = 0; a < size; a++) {
		edge += Math.abs((field[a * size] as number) - (field[a * size + size - 1] as number));
		edge += Math.abs((field[a] as number) - (field[(size - 1) * size + a] as number));
		for (let b = 1; b < size; b++) {
			inside += Math.abs((field[a * size + b] as number) - (field[a * size + b - 1] as number));
			inside += Math.abs((field[b * size + a] as number) - (field[(b - 1) * size + a] as number));
		}
	}
	return { edge: edge / (2 * size), inside: inside / (2 * size * (size - 1)) };
}

const FITTINGS: FittingKind[] = ["sofa", "bed", "table", "shelf", "fridge", "counter", "chair", "door", "transom"];

describe("what rubble is made of", () => {
	const cells = rubbleCells();

	it("has a tile of the atlas for every kind", () => {
		expect(cells.length).toBe(8);
		for (const [kind, s] of Object.entries(STUFFS)) {
			expect(s.cell, kind).toBeGreaterThanOrEqual(0);
			expect(s.cell, kind).toBeLessThan(cells.length);
			expect(stuffIndex(kind as Stuff)).toBeGreaterThanOrEqual(0);
		}
	});

	it("tiles without a seam, laid-over courses, stones and flakes and all", () => {
		for (const [k, { f, coat }] of cells.entries()) {
			for (const field of [f.height, f.cavity, f.roughness, f.variation, coat]) {
				expect(field.length).toBe(CELL * CELL);
				let lo = 1;
				let hi = 0;
				for (const v of field) {
					lo = Math.min(lo, v);
					hi = Math.max(hi, v);
				}
				expect(lo, `tile ${k}`).toBeGreaterThanOrEqual(0);
				expect(hi, `tile ${k}`).toBeLessThanOrEqual(1);
				const s = seams(field, CELL);
				expect(s.edge, `tile ${k}`).toBeLessThanOrEqual(s.inside * 2.5 + 0.02);
			}
		}
	});

	it("shows a second colour where there is one: mortar in brick, stones in concrete, block under render, grout", () => {
		for (const kind of ["brick", "clay", "concrete", "render", "tiles"] as const) {
			const { coat } = cells[STUFFS[kind].cell] as (typeof cells)[number];
			const share = coat.reduce((a, v) => a + v, 0) / coat.length;
			expect(share, kind).toBeGreaterThan(0.03);
			expect(share, kind).toBeLessThan(0.5);
			expect(STUFFS[kind].coat, kind).not.toBe(0);
		}
	});

	it("knows what every box of every piece of furniture is made of", () => {
		for (const kind of FITTINGS) {
			for (const part of furnitureParts(kind)) expect(STUFFS[part.made], kind).toBeDefined();
		}
		// (A bed's frame is wood and its bedding cloth; a fridge is enamel with a steel handle.)
		expect(new Set(furnitureParts("bed").map((p) => p.made))).toEqual(new Set(["wood", "cloth"]));
		expect(new Set(furnitureParts("fridge").map((p) => p.made))).toEqual(new Set(["paint", "metal"]));
		// (The window over a street door is a painted frame and its glass, which the paint doesn't colour.)
		expect(new Set(furnitureParts("transom").map((p) => p.made))).toEqual(new Set(["wood", "glass"]));
		const glass = furnitureParts("transom").find((p) => p.made === "glass") as FittingPart;
		expect(partColour(glass, 0xff0000, new Color())).toEqual(glass.color);
	});

	it("paints every building's street door a colour of its own", () => {
		const doors = cityArena().structures.filter((s) => s.inside?.door);
		const colours = doors.map((s) => fittingTint(STREET_DOOR.tint, s.name));
		expect(doors.map((s) => s.name).sort()).toEqual(Object.keys(STREET_DOORS).sort());
		expect(new Set(colours).size).toBe(doors.length);
	});
});
