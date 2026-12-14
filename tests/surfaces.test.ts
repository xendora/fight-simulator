import { describe, expect, it } from "vitest";
import { bakeSurface, detailBytes, normalsFromHeight, SURFACE_KINDS, type SurfaceFields } from "../src/render/surfaces";

const SIZE = 256;

/** How much a field changes from one column to the next, on average: across the tile's edge, and inside it. */
function seam(field: Float32Array, size: number): { edge: number; inside: number } {
	let edge = 0;
	let inside = 0;
	for (let y = 0; y < size; y++) {
		edge += Math.abs((field[y * size] as number) - (field[y * size + size - 1] as number));
		for (let x = 1; x < size; x++)
			inside += Math.abs((field[y * size + x] as number) - (field[y * size + x - 1] as number));
	}
	return { edge: edge / size, inside: inside / (size * (size - 1)) };
}

/** The same, from one row to the next. */
function seamRows(field: Float32Array, size: number): { edge: number; inside: number } {
	const t = new Float32Array(size * size);
	for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) t[x * size + y] = field[y * size + x] as number;
	return seam(t, size);
}

const FIELDS: (keyof Pick<SurfaceFields, "height" | "cavity" | "roughness" | "variation">)[] = [
	"height",
	"cavity",
	"roughness",
	"variation",
];

describe("surfaces", () => {
	it.each(SURFACE_KINDS)("%s tiles without a seam", (kind) => {
		const f = bakeSurface(kind, SIZE);
		for (const name of FIELDS) {
			for (const s of [seam(f[name], SIZE), seamRows(f[name], SIZE)]) {
				// Across the edge it changes no more than from one texel to the next inside (give or take).
				expect(s.edge, `${kind} ${name}`).toBeLessThanOrEqual(s.inside * 2.5 + 0.02);
			}
		}
	});

	it.each(SURFACE_KINDS)("%s stays within 0..1 and isn't flat", (kind) => {
		const f = bakeSurface(kind, SIZE);
		for (const name of FIELDS) {
			let lo = 1;
			let hi = 0;
			for (const v of f[name]) {
				expect(v).toBeGreaterThanOrEqual(0);
				expect(v).toBeLessThanOrEqual(1);
				lo = Math.min(lo, v);
				hi = Math.max(hi, v);
			}
			if (name === "height") expect(hi - lo, `${kind} has relief`).toBeGreaterThan(0.1);
		}
	});

	it("bakes the same tile every time", () => {
		const a = bakeSurface("concrete", 64);
		const b = bakeSurface("concrete", 64);
		expect(Array.from(a.height)).toEqual(Array.from(b.height));
		expect(Array.from(detailBytes(a))).toEqual(Array.from(detailBytes(b)));
	});

	it("makes unit normals pointing out of the surface", () => {
		const f = bakeSurface("brick", 64);
		const n = normalsFromHeight(f.height, 64, f.relief);
		for (let i = 0; i < 64 * 64; i++) {
			const x = ((n[i * 4] as number) / 255) * 2 - 1;
			const y = ((n[i * 4 + 1] as number) / 255) * 2 - 1;
			const z = ((n[i * 4 + 2] as number) / 255) * 2 - 1;
			expect(Math.hypot(x, y, z)).toBeCloseTo(1, 1);
			expect(z).toBeGreaterThan(0.2);
		}
	});
});
