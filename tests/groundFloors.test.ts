import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { USE_INDEX } from "../src/anim/floorDamage";
import { DAMAGE_GRID } from "../src/anim/pavingDamage";
import { Terrain } from "../src/anim/terrain";
import { cityArena, type StructureDef } from "../src/content/city";
import { FLOORS, floorTone } from "../src/render/buildingColours";
import { Debris } from "../src/render/debris";
import { floorUseTexture } from "../src/render/floorDamageNodes";
import { FloorImpacts } from "../src/render/floorImpacts";
import { useLook } from "../src/render/look";
import { CEILINGS } from "../src/render/roomLight";
import { streetColours } from "../src/render/streetPaint";
import { type Destruction, INTACT } from "../src/sim/destruction";
import { Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";

/**
 * The ground storey's floors, which are the street's ground to draw, laid and
 * lit as the ones over them are.
 */
describe("the ground storey's floors", () => {
	const city = cityArena();
	const rooms = city.structures.flatMap((s, b) => (s.inside && !s.open ? [{ s, b, space: s.inside.space }] : []));

	it("are told what they're laid with and whose they are, all over every building", () => {
		const texels = floorUseTexture(city).image.data as Uint8Array;
		const n = Math.sqrt(texels.length / 4);
		const told = (x: number, z: number) => {
			const at = (v: number) => Math.floor(((v + city.halfSize) / (2 * city.halfSize)) * n);
			const k = (at(z) * n + at(x)) * 4;
			return [texels[k], texels[k + 1]];
		};
		expect(rooms.length).toBeGreaterThan(8);
		for (const { s, b, space } of rooms) {
			for (let i = 0; i <= 12; i++)
				for (let j = 0; j <= 12; j++) {
					const x = space.min.x + ((space.max.x - space.min.x) * i) / 12;
					const z = space.min.z + ((space.max.z - space.min.z) * j) / 12;
					expect(told(x, z), `${s.name} at ${x}, ${z}`).toEqual([USE_INDEX[s.use] + 1, b]);
				}
		}
		expect(told(0, 0)[0]).toBe(0);
		// (And there's a ceiling's light for every building there is.)
		expect(city.structures.length).toBeLessThanOrEqual(CEILINGS.array.length);
	});

	it("are lit for as long as there's a ceiling over them, and again in the next fight", async () => {
		standInCanvas();
		useLook("gritty");
		const fight = () => Sim.create({ arena: city, seed: 1 });
		const n = DAMAGE_GRID.size;
		const sheet = { data: new Uint8Array(n * n * 4), version: 0 };
		const floors = new FloorImpacts(new Debris());
		const lit = (name: string) => CEILINGS.array[city.structures.findIndex((s) => s.name === name)] as number;
		const sims = [await fight(), await fight()] as const;
		for (const [round, sim] of sims.entries()) {
			const d = sim.destruction as Destruction;
			floors.bind(city, sheet, d, new Terrain(city.halfSize));
			for (const { s } of rooms) expect(lit(s.name), `${s.name}, fight ${round + 1}`).toBe(1);
			if (round > 0) break;
			// One panel of the floor over the Apartments' ground storey knocked out: a little less light there, and
			// nowhere else.
			const first = city.structures.slice(0, 1).reduce((k, s) => k + s.chunks.length, 0);
			const home = city.structures[1] as StructureDef;
			expect(home.name).toBe("Apartments");
			const panel = home.chunks.findIndex((c) => c.kind === "floor" && c.center.y < 4);
			d.smash(d.def(first + panel).center, { x: 0, y: 1, z: 0 }, 30, sim.rng, 0.3);
			expect(d.state(first + panel)).not.toBe(INTACT);
			floors.update(sim);
			expect(lit("Apartments")).toBeLessThan(1);
			expect(lit("Apartments")).toBeGreaterThan(0.6);
			expect(lit("Diner")).toBe(1);
			// A shop's roof is its ceiling, and with the whole of it down there's no light at all. (Nor is it the
			// Apartments' roof that lights the bottom of them.)
			const from = city.structures.findIndex((s) => s.name === "Corner shop");
			expect(from).toBe(0);
			const shop = city.structures[0] as StructureDef;
			for (const i of shop.chunks.keys()) d.smash(d.def(i).center, { x: 0, y: 1, z: 0 }, 30, sim.rng);
			const top = home.chunks.findIndex((c) => c.kind === "roof");
			const before = lit("Apartments");
			d.smash(d.def(first + top).center, { x: 0, y: 1, z: 0 }, 30, sim.rng, 0.3);
			floors.update(sim);
			expect(lit("Corner shop")).toBe(0);
			expect(lit("Apartments")).toBe(before);
		}
		for (const sim of sims) sim.dispose();
	});

	it("are one tone on the street's sheet, whose pixels are too big for a board, and only their scuffs over it", () => {
		standInCanvas();
		useLook("gritty");
		/** Everything filled with a plain colour, in order (pixels). */
		const fills: { css: string; x: number; z: number; w: number; d: number }[] = [];
		const make = document.createElement.bind(document) as unknown as () => { getContext: () => object };
		let css: unknown = null;
		const canvas = { width: 0, height: 0, getContext: () => g };
		const g: object = new Proxy(make().getContext(), {
			get: (t, key) =>
				key === "canvas"
					? canvas
					: key === "fillRect"
						? (x: number, z: number, w: number, d: number) => {
								if (typeof css === "string") fills.push({ css, x, z, w, d });
							}
						: Reflect.get(t, key),
			set: (_t, key, value) => {
				if (key === "fillStyle") css = value;
				return true;
			},
		});
		Object.assign(document, { createElement: () => canvas });
		const own = cityArena();
		const size = (streetColours(own).image as { width: number }).width;
		const px = (v: number) => ((v + own.halfSize) / (2 * own.halfSize)) * size;
		for (const { s, space } of rooms) {
			const [x0, z0, x1, z1] = [px(space.min.x), px(space.min.z), px(space.max.x), px(space.max.z)];
			const solid = fills.filter((f) => f.css.endsWith(",1)"));
			const covering = solid.filter((f) => f.x <= x0 && f.z <= z0 && f.x + f.w >= x1 && f.z + f.d >= z1);
			const tone = new THREE.Color(floorTone(s.use));
			const [r, g, b] = [16, 8, 0].map((shift) => (tone.getHex() >> shift) & 255);
			expect(covering.at(-1)?.css, s.name).toBe(`rgba(${r},${g},${b},1)`);
			const after = solid.slice(solid.indexOf(covering.at(-1) as (typeof solid)[number]) + 1);
			expect(after.filter((f) => f.x >= x0 && f.z >= z0 && f.x + f.w <= x1 && f.z + f.d <= z1)).toEqual([]);
			// (Halfway between its two colours: what the shader takes it for, to tell the scuffs from it.)
			const [A, B] = [new THREE.Color(FLOORS[s.use].a), new THREE.Color(FLOORS[s.use].b)];
			for (const k of ["r", "g", "b"] as const) expect(tone[k]).toBeCloseTo((A[k] + B[k]) / 2, 2);
		}
	});
});
