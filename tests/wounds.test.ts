import type { Mesh } from "three/webgpu";
import { beforeAll, describe, expect, it } from "vitest";
import { deeper, markOf, WOUNDS } from "../src/anim/wounds";
import { heroes } from "../src/content/fighters";
import { bakeWounds } from "../src/paint/suits";
import { HeroRig } from "../src/render/heroRig";
import { Rng } from "../src/sim/rng";
import { standInCanvas } from "./support/canvas";

/** Every blow that landed on somebody who lost a round to the AI on normal: how heavy it was, and what it took. */
const LOST: readonly (readonly [weight: number, damage: number])[] = [
	[0.7, 43],
	[0.4, 25],
	[0.4, 25],
	[0.5, 31],
	[0.8, 49],
	[1, 62],
	[0.432, 32],
	[0.4, 20],
	[0.5, 25],
	[0.579, 41],
	[0.8, 49],
	[0.3, 18],
	[0.4, 19],
	[0.4, 20],
	[0.8, 49],
	[0.8, 49],
	[0.4, 15],
	[0.6, 37],
	[1, 80],
	[1, 74],
	[0.4, 15],
	[0.5, 31],
	[0.8, 49],
];

describe("what a blow leaves on them", () => {
	it("is a scuff from a light one, a cut from a heavier one, and a tear only from the heaviest", () => {
		const jab = markOf(0.4, () => 0.5);
		const hook = markOf(0.6, () => 0.5);
		const kick = markOf(1, () => 0.5);
		for (const m of [jab, hook, kick]) expect(m.scuffed.much).toBeGreaterThan(0.4);
		expect([jab.blood, jab.torn, hook.torn]).toEqual([null, null, null]);
		expect(hook.blood?.much).toBeGreaterThanOrEqual(WOUNDS.cut.much[0]);
		expect(kick.blood?.much).toBeGreaterThan(hook.blood?.much ?? 1);
		expect(kick.torn?.much).toBeCloseTo(1);
		// Worse for a heavier one, and so wider too.
		const scuffs = [0.1, 0.3, 0.5, 0.7, 0.9].map((w) => markOf(w, () => 0.5).scuffed);
		for (const k of ["much", "r"] as const)
			for (const [i, b] of scuffs.entries()) if (i) expect(b[k]).toBeGreaterThan(scuffs[i - 1]?.[k] ?? 0);
		// (A round's worth of blows: some of them tear, most don't.)
		const tears = LOST.filter(([w]) => markOf(w).torn).length;
		expect(tears).toBeGreaterThanOrEqual(3);
		expect(tears).toBeLessThan(LOST.length / 2);
	});

	it("goes deeper where there was one before, and never past all there is", () => {
		let was = 0;
		for (let i = 0; i < 6; i++) {
			const now = deeper(was, 0.6);
			expect(now).toBeGreaterThan(was);
			was = now;
		}
		expect(was).toBeLessThanOrEqual(1);
	});

	describe("in a round", () => {
		beforeAll(standInCanvas);

		/** How much there is on a rig of each thing: over all its points. */
		const marked = (rig: HeroRig) => {
			let all = new Uint8Array();
			rig.root.traverse((o) => {
				const hurt = (o as Mesh).geometry?.getAttribute("hurt");
				if (hurt) all = hurt.array as Uint8Array<ArrayBuffer>;
			});
			const sum = [0, 0, 0];
			for (let i = 0; i < all.length; i++)
				if (i % 4 < 3) sum[i % 4] = (sum[i % 4] as number) + (all[i] as number) / 255;
			return { blood: sum[0] as number, torn: sum[1] as number, scuffed: sum[2] as number };
		};

		it.each(heroes().map((h) => [h.name, h] as const))(
			"shows more of itself on %s with every quarter of their health gone, to the last",
			(_name, hero) => {
				const rig = new HeroRig(hero.look);
				const rng = new Rng(11);
				const whole = LOST.reduce((s, [, d]) => s + d, 0);
				let [gone, before] = [0, 0];
				let quarter = 1;
				const seen: number[] = [];
				for (const [weight, damage] of LOST) {
					const way = rng.range(-1.1, 1.1);
					rig.wound(rng.range(0.4, 1.7), Math.sin(way), Math.cos(way), damage, weight, () => rng.next());
					// (Each of them leaves something, wherever the ones before it were.)
					const m = marked(rig);
					const now = m.blood + m.torn + m.scuffed;
					expect(now, `${damage}`).toBeGreaterThan(before + 1);
					before = now;
					gone += damage;
					if (gone >= (whole * quarter) / 4 - 1e-6) {
						seen.push(now);
						quarter++;
					}
				}
				expect(seen).toHaveLength(4);
				for (let q = 1; q < 4; q++) expect(seen[q], `quarter ${q + 1}`).toBeGreaterThan((seen[q - 1] as number) * 1.1);
				const all = marked(rig);
				expect(Math.min(all.blood, all.torn, all.scuffed)).toBeGreaterThan(5);
				expect(rig.woundCount).toBe(LOST.length);
				rig.clearWounds();
				expect(marked(rig)).toEqual({ blood: 0, torn: 0, scuffed: 0 });
				expect(rig.woundCount).toBe(0);
			},
			120_000,
		);
	});

	it("is painted on a sheet that has it all, and repeats without a seam", () => {
		const sheet = bakeWounds();
		const size = Math.sqrt(sheet.length / 4);
		const at = (x: number, y: number, k: number) =>
			(sheet[(((y % size) * size + (x % size)) * 4 + k) | 0] as number) / 255;
		const over = (k: number, least: number) => {
			let n = 0;
			for (let i = k; i < sheet.length; i += 4) if ((sheet[i] as number) > least * 255) n++;
			return n / (size * size);
		};
		// Even a suit torn all over is never all gone; and there's blood to be had anywhere.
		expect(over(0, 0.3)).toBeGreaterThan(0.1);
		expect(over(0, 0.3)).toBeLessThan(0.3);
		expect(over(2, 0.3)).toBeGreaterThan(0.6);
		for (const k of [0, 1, 2]) {
			const step = (a: number, across: boolean) => {
				let s = 0;
				for (let i = 0; i < size; i++)
					s += across ? Math.abs(at(a, i, k) - at(a + 1, i, k)) : Math.abs(at(i, a, k) - at(i, a + 1, k));
				return s / size;
			};
			for (const across of [true, false]) {
				// (No more of a step there than there is anywhere else.)
				const inside = Array.from({ length: size - 1 }, (_, i) => step(i, across));
				expect(step(size - 1, across), `${k}`).toBeLessThan(Math.max(...inside));
			}
		}
	});
});
