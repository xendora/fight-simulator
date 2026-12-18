import { describe, expect, it } from "vitest";
import { fractured } from "../src/render/fracture";

/** Every corner of every triangle, and each triangle's own normal. */
function triangles(seed: number, cuts?: number, bite?: number) {
	const g = fractured(seed, cuts, bite);
	const p = g.getAttribute("position");
	const n = g.getAttribute("normal");
	const out: { a: number[]; b: number[]; c: number[]; n: number[] }[] = [];
	for (let i = 0; i < p.count; i += 3) {
		const v = (k: number) => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)];
		out.push({ a: v(0), b: v(1), c: v(2), n: [n.getX(i), n.getY(i), n.getZ(i)] });
	}
	return out;
}

describe("broken pieces of masonry", () => {
	it("are solid, fill their box, and are chunky, with sharp, flat breaks: no two the same", () => {
		const volumes: number[] = [];
		for (let seed = 1; seed <= 40; seed++) {
			const t = triangles(seed);
			const all = t.flatMap((x) => [x.a, x.b, x.c]);
			// (Each side of the unit box touched, so it's drawn as big as the piece it stands for.)
			for (let k = 0; k < 3; k++) {
				expect(Math.min(...all.map((v) => v[k] as number))).toBeCloseTo(-0.5, 5);
				expect(Math.max(...all.map((v) => v[k] as number))).toBeCloseTo(0.5, 5);
			}
			// Closed and the right way out: by the divergence theorem, a positive volume, and every face facing away from the middle.
			let volume = 0;
			for (const { a, b, c, n } of t) {
				const [ax, ay, az] = a as [number, number, number];
				const [bx, by, bz] = b as [number, number, number];
				const [cx, cy, cz] = c as [number, number, number];
				volume += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
				const [nx, ny, nz] = n as [number, number, number];
				expect(((ax + bx + cx) * nx + (ay + by + cy) * ny + (az + bz + cz) * nz) / 3).toBeGreaterThan(-1e-6);
			}
			// (Broken, and well broken, but still a lump: not a sliver.)
			expect(volume).toBeGreaterThan(0.35);
			expect(volume).toBeLessThan(0.93);
			volumes.push(+volume.toFixed(4));
			// (More faces than a box's six: it was broken.)
			expect(new Set(t.map((x) => x.n.map((v) => v.toFixed(3)).join())).size).toBeGreaterThan(8);
		}
		expect(new Set(volumes).size).toBe(volumes.length);
	});
});
