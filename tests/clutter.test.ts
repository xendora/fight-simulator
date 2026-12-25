import { PerspectiveCamera, Quaternion, Vector3 } from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { CityView } from "../src/render/cityView";
import type { Destruction } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { standInCanvas } from "./support/canvas";
import { WHOLE_CITY } from "./support/limits";

/**
 * What a film's camera has to look past that isn't a wall, nor one of the street's things (`CityView.clutter`). Without it
 * a lump of rubble filled the picture for most of a second, and a fridge that had been knocked over for longer.
 */

beforeAll(standInCanvas);

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

describe("what's in a film camera's way", () => {
	it("is what's lying loose of a building, and the furniture of one that's open: each as big as it is", {
		timeout: WHOLE_CITY,
	}, async () => {
		const arena = cityArena();
		const flat = arena.structures.find((s) => s.name === "Apartments");
		if (!flat) throw new Error("missing");
		const sim = await Sim.create({ arena, seed: 1 });
		sims.push(sim);
		const d = sim.destruction as Destruction;
		const view = new CityView(arena, d);
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
		camera.position.set(0, 30, 0);
		interface Box {
			c: Vec3;
			h: Vec3;
		}
		const clutter = (): Box[] => {
			const out: Box[] = [];
			view.clutter((c, h) => out.push({ c: { x: c.x, y: c.y, z: c.z }, h: { x: h.x, y: h.y, z: h.z } }));
			return out;
		};
		const step = () => {
			sim.step([NEUTRAL, NEUTRAL]);
			view.update(1, camera, [], 1 / 60);
		};
		step();
		// (Every building's shut, and there's nothing lying about.)
		expect(clutter()).toHaveLength(0);

		const front = flat.center.z + flat.size.z / 2;
		d.smash({ x: flat.center.x + 2.6, y: 1.5, z: front }, { x: 0, y: 0, z: -1 }, 16, new Rng(3), 2);
		const of = (n: number) => d.now.subarray(n * 7, n * 7 + 7);
		const fast = (n: number) => {
			const [a, b] = [of(n), d.before.subarray(n * 7, n * 7 + 3)];
			return Math.hypot(...[0, 1, 2].map((k) => (a[k] as number) - (b[k] as number))) > 0.06;
		};
		const at = (n: number) =>
			clutter().find(
				({ c }) =>
					Math.hypot(c.x - (of(n)[0] as number), c.z - (of(n)[2] as number), c.y - (of(n)[1] as number)) < 1e-4,
			);
		const big = (n: number) => Math.max(...Object.values(d.size(n))) >= 0.25;
		let flew = 0;
		for (let i = 0; i < 240; i++) {
			step();
			if (i > 20 && i % 40) continue;
			// (What's still flying is gone again before it would matter.)
			for (const n of d.strays.filter((n) => big(n) && fast(n))) {
				flew++;
				expect(at(n), `chunk ${n}, tick ${i}`).toBeUndefined();
			}
		}
		expect(flew).toBeGreaterThan(5);

		const lying = d.strays.filter((n) => big(n) && !fast(n));
		expect(lying.length).toBeGreaterThan(2);
		const v = new Vector3();
		for (const n of lying) {
			const box = at(n) as Box;
			expect(box, `chunk ${n}`).toBeDefined();
			// All of it's in that, and there's no more of that than there is of it.
			const [p, s] = [of(n), d.size(n)];
			const reach = { x: 0, y: 0, z: 0 };
			for (const k of [0, 1, 2, 3, 4, 5, 6, 7]) {
				v.set(k & 1 ? s.x : -s.x, k & 2 ? s.y : -s.y, k & 4 ? s.z : -s.z);
				v.applyQuaternion(new Quaternion(p[3], p[4], p[5], p[6]));
				for (const a of ["x", "y", "z"] as const) reach[a] = Math.max(reach[a], Math.abs(v[a]));
			}
			for (const a of ["x", "y", "z"] as const) expect(box.h[a], `chunk ${n}, ${a}`).toBeCloseTo(reach[a], 3);
		}
		// And what still stands in its rooms, now that it's open: none of what's in the others, nor a thing that isn't there.
		const inside = clutter().filter(({ c }) => !d.strays.some((n) => at(n)?.c.x === c.x && at(n)?.c.z === c.z));
		expect(inside.length).toBeGreaterThan(10);
		for (const { c } of inside) {
			expect(Math.abs(c.x - flat.center.x)).toBeLessThan(flat.size.x / 2 + 0.5);
			expect(Math.abs(c.z - flat.center.z)).toBeLessThan(flat.size.z / 2 + 0.5);
		}
	});
});
