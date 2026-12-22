import { BufferAttribute } from "three/webgpu";
import { describe, expect, it } from "vitest";
import { changed } from "../src/render/uploads";

/** What of it will be sent, as [first point, last point]. */
const sent = (a: BufferAttribute) =>
	a.updateRanges
		.map((r) => [r.start / a.itemSize, (r.start + r.count) / a.itemSize - 1])
		.sort((p, q) => (p[0] ?? 0) - (q[0] ?? 0));

describe("sending only what's changed", () => {
	const buffer = () => new BufferAttribute(new Float32Array(3000), 3);

	it("sends the stretch that changed, and marks it to be sent", () => {
		const a = buffer();
		const was = a.version;
		changed(a, 100, 20);
		expect(sent(a)).toEqual([[100, 119]]);
		expect(a.version).toBeGreaterThan(was);
	});

	it("keeps every stretch changed since it was last drawn, those that touch as one", () => {
		const a = buffer();
		changed(a, 100, 20);
		changed(a, 500, 10);
		changed(a, 110, 30);
		changed(a, 140, 5);
		expect(sent(a)).toEqual([
			[100, 144],
			[500, 509],
		]);
	});

	it("never loses one, however many there are, nor keeps a long list of them", () => {
		const a = buffer();
		const touched = new Set<number>();
		for (let i = 0; i < 60; i++) {
			const from = (i * 379) % 990;
			changed(a, from, 4);
			for (let k = 0; k < 4; k++) touched.add(from + k);
		}
		const ranges = sent(a);
		expect(ranges.length).toBeLessThanOrEqual(9);
		for (const p of touched)
			expect(
				ranges.some(([from, to]) => p >= (from ?? 0) && p <= (to ?? -1)),
				`${p}`,
			).toBe(true);
	});
});
