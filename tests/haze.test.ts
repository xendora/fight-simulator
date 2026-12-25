import * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { Eye } from "../src/render/contactShade";
import { banks, HAZE, Haze } from "../src/render/haze";
import { LIGHTS, type LightName, LOOKS } from "../src/render/look";

/** The light in the haze (see haze.ts): what can be told of it with no graphics card. */

const SIDE = 32;
const at = (b: Uint8Array, x: number, y: number, z: number) =>
	b[(x % SIDE) + SIDE * ((y % SIDE) + SIDE * (z % SIDE))] as number;

const haze = () => {
	const sun = new THREE.DirectionalLight();
	const depth = new THREE.TextureNode(new THREE.DepthTexture(1, 1));
	return new Haze(depth, new Eye(new THREE.PerspectiveCamera()), sun, LOOKS.gritty);
};
/** Its uniforms, which are its own. */
const inside = (h: Haze) =>
	h as unknown as {
		thick: { value: number };
		drift: { value: THREE.Vector3 };
		toSun: { value: THREE.Vector3 };
		sunlight: { value: THREE.Color };
	};

describe("the banks of haze", () => {
	it("are the same every time, and use the whole of what there is, thin to thick", () => {
		const b = banks();
		expect(b).toEqual(banks());
		expect(b.length).toBe(SIDE ** 3);
		expect(Math.min(...b)).toBe(0);
		expect(Math.max(...b)).toBe(255);
		// (As much of it thin as thick, near enough: `thick` is what it comes to on the whole.)
		const mean = b.reduce((sum, v) => sum + v, 0) / b.length / 255;
		expect(mean).toBeGreaterThan(0.4);
		expect(mean).toBeLessThan(0.6);
	});

	it("go on without a seam where they come round again, whichever way", () => {
		const b = banks();
		/** The most it changes from one slice to the next, going this way: between any two, and across the join. */
		const jump = (from: number, way: (i: number, j: number, k: number) => [number, number, number]) => {
			let most = 0;
			for (let j = 0; j < SIDE; j++)
				for (let k = 0; k < SIDE; k++)
					most = Math.max(most, Math.abs(at(b, ...way(from, j, k)) - at(b, ...way(from + 1, j, k))));
			return most;
		};
		for (const way of [
			(i: number, j: number, k: number): [number, number, number] => [i, j, k],
			(i: number, j: number, k: number): [number, number, number] => [j, i, k],
			(i: number, j: number, k: number): [number, number, number] => [j, k, i],
		]) {
			const within = Math.max(...Array.from({ length: SIDE - 1 }, (_, i) => jump(i, way)));
			expect(jump(SIDE - 1, way)).toBeLessThanOrEqual(within * 1.1);
		}
	});

	it("drift by the game's clock, not at all while it's stopped, and never so far that the numbers get big", () => {
		const h = haze();
		const { drift } = inside(h);
		h.step(0);
		expect(drift.value.length()).toBe(0);
		h.step(1);
		expect(drift.value.toArray()).toEqual([...HAZE.wind]);
		for (let i = 0; i < 1000; i++) h.step(1);
		for (const v of drift.value.toArray()) expect(Math.abs(v)).toBeLessThan(HAZE.round);
	});
});

describe("the haze in each light", () => {
	it("goes by that light's sun, and how thick it says it is", () => {
		const h = haze();
		const { thick, toSun, sunlight } = inside(h);
		for (const name of Object.keys(LIGHTS) as LightName[]) {
			const l = LIGHTS[name].gritty;
			h.relight(l);
			expect(thick.value, name).toBe(l.haze ?? 1);
			expect(toSun.value.length(), name).toBeCloseTo(1, 6);
			expect(toSun.value.angleTo(new THREE.Vector3(...l.sun.from)), name).toBeLessThan(1e-6);
			const sun = new THREE.Color(l.sun.color).multiplyScalar(l.sun.intensity);
			expect(sunlight.value.toArray(), name).toEqual(sun.toArray());
		}
	});

	it("leaves the two of them plain to see: as near as the camera is to them, it hides next to nothing", () => {
		// (At its very thickest, right through a bank, from as far off as the camera ever keeps from the player.)
		const thickest = HAZE.thick * (1 + HAZE.uneven);
		for (const name of Object.keys(LIGHTS) as LightName[]) {
			const hidden = 1 - Math.exp(-thickest * (LIGHTS[name].gritty.haze ?? 1) * 8);
			expect(hidden, name).toBeLessThan(0.12);
		}
	});
});
