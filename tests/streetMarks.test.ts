import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { type GroundRect, PAVING, Paving } from "../src/anim/paving";
import { cityArena, footprints, STARTS } from "../src/content/city";
import { INSETS, MARKINGS } from "../src/content/streetMarks";
import { useLook } from "../src/render/look";
import { INLAY_COLOURS, stoneColour } from "../src/render/streetPaint";

/** What's set into the street (src/content/streetMarks.ts), and where. */
const city = cityArena();
const paving = new Paving(city);

const overlap = (a: GroundRect, b: GroundRect, near = 0) =>
	a.x0 - near < b.x1 && a.x1 + near > b.x0 && a.z0 - near < b.z1 && a.z1 + near > b.z0;

describe("what's set into the street", () => {
	it("is no more than one marking and one thing let in to a block, which is all the shader is told of", () => {
		// (A sett is a marking's by its middle: half of one may lie in the next block.)
		const over = Math.max(...PAVING.sett.lengths) / 2;
		const b = paving.block;
		for (let j = 0; j < PAVING.blocks; j++) {
			for (let i = 0; i < PAVING.blocks; i++) {
				const [x0, z0] = [-paving.half + i * b + 1e-6, -paving.half + j * b + 1e-6];
				const at = { x0, z0, x1: x0 + b - 2e-6, z1: z0 + b - 2e-6 };
				const where = `${x0.toFixed(2)}, ${z0.toFixed(2)}`;
				expect(MARKINGS.filter((m) => overlap(m.at, at, over)).length, where).toBeLessThanOrEqual(1);
				expect(INSETS.filter((m) => overlap(m.at, at)).length, where).toBeLessThanOrEqual(1);
			}
		}
		// (Four bits and seven: see `layTexture`.)
		expect(MARKINGS.length).toBeLessThan(16);
		expect(INSETS.length).toBeLessThan(128);
	});

	it("leaves no doubt which setts are a marking's: none has its middle on an edge", () => {
		const hair = 2e-5;
		for (const m of MARKINGS) {
			const { at, line, stripes } = m;
			for (let z = at.z0 - 0.3; z < at.z1 + 0.3; z += 0.05) {
				for (let x = at.x0 - 0.3; x < at.x1 + 0.3; x += 0.05) {
					const s = paving.stoneAt(x, z);
					if (s.kind !== "sett") continue;
					const toEdge = Math.min(s.cx - at.x0, at.x1 - s.cx, s.cz - at.z0, at.z1 - s.cz);
					const where = `${s.cx}, ${s.cz}`;
					expect(Math.abs(toEdge), where).toBeGreaterThan(hair);
					if (toEdge < 0) continue;
					if (line !== undefined) expect(Math.abs(toEdge - line), where).toBeGreaterThan(hair);
					if (!stripes) continue;
					const along = (s.cx - at.x0) / (stripes.x ?? Infinity) + (s.cz - at.z0) / (stripes.z ?? Infinity);
					const f = along - Math.floor(along);
					expect(Math.min(f, 1 - f, Math.abs(f - stripes.share)), where).toBeGreaterThan(hair);
				}
			}
		}
	});

	it("lets nothing in across a kerb, or under a building", () => {
		const K = PAVING.kerb.width;
		const built = footprints(city.structures);
		const p = PAVING.plazaHalf;
		const plaza = { x0: -p, z0: -p, x1: p, z1: p };
		const holds = (r: GroundRect, at: GroundRect) =>
			r.x0 <= at.x0 + 1e-9 && r.z0 <= at.z0 + 1e-9 && r.x1 >= at.x1 - 1e-9 && r.z1 >= at.z1 - 1e-9;
		for (const { of, at } of INSETS) {
			const where = `${of} ${JSON.stringify(at)}`;
			for (const r of built) {
				const wall = { x0: r.x - r.hx, z0: r.z - r.hz, x1: r.x + r.hx, z1: r.z + r.hz };
				expect(overlap(wall, at, 0.05), where).toBe(false);
			}
			// All of it on the plaza (which is laid over the pavements that reach it), or on a pavement, inside its kerbs.
			if (overlap(plaza, at, -1e-6)) expect(holds(plaza, at), where).toBe(true);
			else {
				for (const r of paving.pavements) {
					if (!overlap(r, at, -1e-6)) continue;
					expect(holds({ x0: r.x0 + K, z0: r.z0 + K, x1: r.x1 - K, z1: r.z1 - K }, at), where).toBe(true);
				}
			}
		}
	});

	it("tells every street from the rest: no two markings alike, something different wherever a round starts", () => {
		const shape = MARKINGS.map(({ of, line, stripes }) => JSON.stringify([of, line ?? 0, stripes ?? 0]));
		expect(new Set(shape).size).toBe(MARKINGS.length);
		// What can be seen on the ground from where they start: the markings within a few metres of the two of them, or
		// the plaza they're on.
		const about = STARTS.map(({ at: spawns }) => {
			const near = MARKINGS.flatMap((m, k) =>
				spawns.some((s) => overlap(m.at, { x0: s.x, z0: s.z, x1: s.x, z1: s.z }, 6)) ? [k] : [],
			);
			const on = spawns.every((s) => paving.kindAt(s.x, s.z) === "plaza");
			return on ? "the plaza" : near.join(" ");
		});
		for (const [k, seen] of about.entries()) expect(seen, `start ${k}`).not.toBe("");
		expect(new Set(about).size).toBe(STARTS.length);
	});

	it("is made in stone: a marking's setts are paler than the road's, in the road and thrown out of it", () => {
		useLook("gritty");
		const c = new THREE.Color();
		const light = (s: Parameters<typeof stoneColour>[0]) => {
			stoneColour(s, c);
			return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
		};
		const setts = paving.markedSetts();
		const means = { white: 0, ochre: 0, plain: 0 };
		for (const of of ["white", "ochre"] as const) {
			const some = setts.filter((s) => s.inlay === of);
			expect(some.length).toBeGreaterThan(300);
			means[of] = some.reduce((sum, s) => sum + light(s), 0) / some.length;
			// (All much of a tone: each within a third of the rest.)
			for (const s of some) expect(Math.abs(light(s) / means[of] - 1)).toBeLessThan(0.34);
		}
		let n = 0;
		for (let k = 0; k < 4000; k++) {
			const s = paving.stoneAt(-14 + (k % 25) * 0.12, -10 + Math.floor(k / 25) * 0.12);
			if (s.kind !== "sett" || s.inlay) continue;
			means.plain += light(s);
			n++;
		}
		means.plain /= n;
		expect(means.white).toBeGreaterThan(means.plain * 4);
		expect(means.ochre).toBeGreaterThan(means.plain * 2.5);
		expect(new Set(Object.values(INLAY_COLOURS)).size).toBeGreaterThanOrEqual(4);
	});
});
