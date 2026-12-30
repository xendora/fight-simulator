import * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { CityView } from "../src/render/cityView";
import { InPicture } from "../src/render/inPicture";
import { PropView } from "../src/render/propView";
import { seenBySun } from "../src/render/shadows";
import type { Destruction } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import { standInCanvas } from "./support/canvas";

/** The buildings and the street's things that can't be in the picture, nor their shadows, aren't drawn (src/render/inPicture.ts). */

beforeAll(standInCanvas);

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function street(): Promise<Sim> {
	const arena = cityArena();
	arena.crowd = 0;
	const sim = await Sim.create({ arena, seed: 1 });
	sims.push(sim);
	return sim;
}

/** From the middle of the block, looking this way (radians, round from -z). */
function lens(way: number): THREE.PerspectiveCamera {
	const c = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
	c.position.set(0, 2, 0);
	c.lookAt(-Math.sin(way), 1.8, -Math.cos(way));
	c.updateMatrixWorld();
	return c;
}
const WAYS = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => (k * Math.PI) / 4);
const SUN = { x: 20, y: 30, z: 12 };
const frustum = (c: THREE.Camera) =>
	new THREE.Frustum().setFromProjectionMatrix(
		new THREE.Matrix4().multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse),
	);

describe("what's out of the picture", () => {
	it("isn't drawn, of the street's things, and all that's in it is", async () => {
		const sim = await street();
		const props = sim.props as Props;
		const picture = new InPicture();
		const view = new PropView(props, picture);
		/** Where everything that's drawn is, and how many draws it takes. */
		const drawn = () => {
			const at: THREE.Vector3[] = [];
			let draws = 0;
			for (const o of view.group.children) {
				if (!o.visible) continue;
				draws++;
				if (!(o instanceof THREE.InstancedMesh)) at.push(o.position.clone());
				else
					for (let k = 0; k < o.count; k++)
						at.push(new THREE.Vector3().fromArray(o.instanceMatrix.array as Float32Array, k * 16 + 12));
			}
			return { at, draws };
		};
		view.update(1);
		const all = drawn();
		const there = Array.from({ length: props.count }, (_, i) => i).filter((i) => {
			return props.present(i) && props.kind(i) !== "person";
		});
		const has = (at: THREE.Vector3[], i: number) => {
			const { x, z } = props.position(i);
			return at.some((p) => Math.hypot(p.x - x, p.z - z) < 0.05);
		};
		for (const i of there) expect(has(all.at, i), props.kind(i)).toBe(true);
		let [seen, left] = [0, 0];
		for (const way of WAYS) {
			const camera = lens(way);
			picture.by(camera, SUN);
			view.update(1);
			const now = drawn();
			expect(now.draws).toBeLessThan(all.draws);
			const sees = frustum(camera);
			for (const i of there) {
				const { x, y, z } = props.position(i);
				if (sees.containsPoint(new THREE.Vector3(x, y, z))) {
					seen++;
					expect(has(now.at, i), `${props.kind(i)}, looking ${way}`).toBe(true);
				} else if (!has(now.at, i)) left++;
			}
		}
		expect(seen).toBeGreaterThan(there.length / 2);
		expect(left).toBeGreaterThan(there.length * 3);
		// (Warming up, all of them are, wherever the camera is.)
		view.showExtras(true);
		expect(drawn().draws).toBeGreaterThanOrEqual(all.draws);
	});

	it("isn't drawn, of the buildings, but for a shadow that comes into it, or while any of one is coming down", async () => {
		const sim = await street();
		const d = sim.destruction as Destruction;
		const picture = new InPicture();
		const view = new CityView(sim.arena as ReturnType<typeof cityArena>, d, null, null, picture);
		const buildings = (
			view as unknown as {
				buildings: { solid: THREE.InstancedMesh; round: THREE.Box3; first: number; slots: unknown[]; falls: boolean }[];
			}
		).buildings;
		// (The sun as it is on every setting but Low, and on Low.)
		const [sun, low] = [new THREE.Layers(), new THREE.Layers()];
		seenBySun(sun, true);
		seenBySun(low, false);
		const count = { drawn: 0, shade: 0, left: 0 };
		for (const way of WAYS) {
			const camera = lens(way);
			picture.by(camera, SUN);
			view.update(1, camera, [], 1 / 60);
			const sees = frustum(camera);
			for (const { solid, round } of buildings) {
				const pictured = solid.visible && solid.layers.test(camera.layers);
				const shades = solid.visible && solid.layers.test(sun) && solid.layers.test(low);
				if (sees.containsPoint(round.getCenter(new THREE.Vector3()))) expect(pictured).toBe(true);
				// (Whatever's drawn throws its shadow.)
				if (pictured) expect(shades).toBe(true);
				count[pictured ? "drawn" : shades ? "shade" : "left"]++;
			}
		}
		for (const [what, times] of Object.entries(count)) expect(times, what).toBeGreaterThan(0);

		// With part of it on its way down, one's drawn whichever way the camera looks.
		const { center } = d.def(0);
		for (let i = 0; i < d.count; i++) {
			const c = d.def(i);
			if (c.kind !== "fitting" && c.center.y < 1.6 && Math.hypot(c.center.x - center.x, c.center.z - center.z) < 30)
				d.smash(c.center, { x: 0, y: 1, z: 1 }, 18, sim.rng);
		}
		let fell = 0;
		for (let t = 0; t < 120; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			const camera = lens(WAYS[t % 8] as number);
			picture.by(camera, SUN);
			view.update(1, camera, [], 1 / 60);
			for (const b of buildings) {
				const falls = b.slots.some((_, k) => d.joined((b.slots[k] as { chunk: number }).chunk));
				expect(b.falls).toBe(falls);
				if (!falls) continue;
				fell++;
				expect(b.solid.visible && b.solid.layers.test(camera.layers)).toBe(true);
			}
		}
		expect(fell).toBeGreaterThan(10);
		// Warming up, and with no picture being taken, all of them are.
		picture.by(lens(0), SUN);
		view.update(1, lens(0), [], 1 / 60);
		view.showExtras(true);
		for (const { solid } of buildings) expect(solid.visible && solid.layers.isEnabled(0)).toBe(true);
	});
});
