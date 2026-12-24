import * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { CityView } from "../src/render/cityView";
import type { Destruction } from "../src/sim/destruction";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { meets } from "./support/camera";
import { standInCanvas } from "./support/canvas";

/**
 * Seen from the side, a building is cut open for whoever it hides with nowhere better to see them from (see
 * `SideView.hides`): just where it's in the way, the walls and what's in the room alike, and only for as long as it is.
 */

beforeAll(standInCanvas);

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Everything the view draws many of, each where it is: which mesh and which of them, its middle and its size. */
function drawn(view: CityView): Map<string, { at: THREE.Vector3; size: THREE.Vector3; furniture: boolean }> {
	const all = new Map();
	const m = new THREE.Matrix4();
	for (const [k, o] of view.group.children.entries()) {
		if (!(o instanceof THREE.InstancedMesh)) continue;
		for (let i = 0; i < o.instanceMatrix.count; i++) {
			o.getMatrixAt(i, m);
			const at = new THREE.Vector3().setFromMatrixPosition(m);
			// (By its sides: `decompose` calls something drawn at no size a metre each way.)
			const [x, y, z] = [0, 1, 2].map((c) => new THREE.Vector3().setFromMatrixColumn(m, c).length());
			const size = new THREE.Vector3(x, y, z);
			all.set(`${k}:${i}`, { at, size, furniture: o.name === "furniture" });
		}
	}
	return all;
}

/** How far off the line from one point to another something is, and how far along it (0..1). */
function off(at: THREE.Vector3, from: THREE.Vector3, to: Vec3): { far: number; along: number } {
	const line = new THREE.Line3(from, new THREE.Vector3(to.x, to.y, to.z));
	const along = line.closestPointToPointParameter(at, false);
	return { far: line.at(along, new THREE.Vector3()).distanceTo(at), along };
}

describe("a building cut open for whoever's behind its wall", () => {
	it("is open just there, furniture and all, and whole again once they can be seen some other way", async () => {
		const arena = cityArena();
		const sim = await Sim.create({ arena, seed: 1 });
		sims.push(sim);
		const d = sim.destruction as Destruction;
		const view = new CityView(arena, d);
		const flat = arena.structures.find((s) => s.name === "Apartments");
		if (!flat) throw new Error("missing");
		// (Somebody in the middle of the ground floor, seen from out in the street in front.)
		const chest = { x: flat.center.x, y: 1.2, z: flat.center.z };
		const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
		camera.position.set(flat.center.x - 1, 2.6, flat.center.z + flat.size.z / 2 + 6);
		const second = (chests: Vec3[]) => {
			for (let i = 0; i < 60; i++) view.update(1, camera, chests, 1 / 60);
		};
		// (Shut, a building draws only its shell: cut open, it has its rooms and what's in them from then on.)
		second([chest]);
		second([]);
		const whole = drawn(view);
		second([chest]);
		const cut = drawn(view);
		const gone = [...cut].filter(([id, now]) => now.size.length() < 1e-3 && (whole.get(id)?.size.length() ?? 0) > 0.05);
		expect(gone.some(([, now]) => now.furniture)).toBe(true);
		expect(gone.some(([, now]) => !now.furniture)).toBe(true);
		for (const [id] of gone) {
			const was = whole.get(id);
			if (!was) continue;
			const { far, along } = off(was.at, camera.position, chest);
			expect(far).toBeLessThan(4);
			expect(along).toBeLessThan(1.2);
		}
		// (Nothing of the building is left between the two.)
		for (const c of flat.chunks) {
			if (c.kind === "fitting") continue;
			if (meets(chest, camera.position, c.center, c.half) >= 1) continue;
			const there = [...cut.values()].some(
				(now) => !now.furniture && now.at.distanceTo(new THREE.Vector3(c.center.x, c.center.y, c.center.z)) < 0.01,
			);
			const left = [...cut.values()].filter(
				(now) =>
					now.size.length() > 0.05 && now.at.distanceTo(new THREE.Vector3(c.center.x, c.center.y, c.center.z)) < 0.01,
			);
			expect(there ? left.length : 0).toBe(0);
		}
		second([]);
		const after = drawn(view);
		for (const [id, was] of whole) {
			const now = after.get(id);
			expect(now?.at.distanceTo(was.at)).toBeLessThan(1e-4);
			expect(now?.size.distanceTo(was.size)).toBeLessThan(1e-3);
		}
	});
});
