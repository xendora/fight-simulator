import * as THREE from "three/webgpu";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Debris } from "../src/render/debris";
import { InPicture } from "../src/render/inPicture";
import { LIGHTS, useLook } from "../src/render/look";
import type { Stuff } from "../src/render/rubble";
import { standInCanvas } from "./support/canvas";

/** The bits lying about in the street: how they move, and which of them are drawn (src/render/debris.ts). */

beforeAll(standInCanvas);
afterAll(() => useLook("gritty"));
afterEach(() => vi.restoreAllMocks());

const DT = 1 / 60;
const STUFFS: readonly Stuff[] = ["concrete", "brick", "glass", "wood"];

/** From here on chance is the same as it was the last time it was asked for by this number. */
function chance(seed: number): (from: number, to: number) => number {
	let s = seed * 7919 + 1;
	const next = () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
	vi.spyOn(Math, "random").mockImplementation(next);
	return (from, to) => from + next() * (to - from);
}

/** All that's drawn of it, by its colour (they've each one of their own): what it is and how big, and where it is. */
function drawn({ mesh }: Debris): Map<string, { stuff: string; at: THREE.Matrix4 }> {
	const out = new Map<string, { stuff: string; at: THREE.Matrix4 }>();
	const stuff = mesh.geometry.getAttribute("stuff");
	const colour = (mesh.geometry.getAttribute("tint") ?? mesh.instanceColor) as THREE.BufferAttribute;
	for (let i = 0; mesh.visible && i < mesh.count; i++) {
		const at = new THREE.Matrix4();
		mesh.getMatrixAt(i, at);
		const key = `${colour.getX(i)} ${colour.getY(i)} ${colour.getZ(i)}`;
		expect(out.has(key), "the same one twice").toBe(false);
		out.set(key, { stuff: [0, 1, 2, 3].map((c) => stuff.getComponent(i, c)).join(), at });
	}
	return out;
}

/** Throw some, about the block, no two of a colour (`from`: how many there have been). */
function throwSome(debris: Debris, from: number, count: number, rnd: (from: number, to: number) => number): void {
	for (let n = from; n < from + count; n++) {
		debris.fling({
			...{ x: rnd(-28, 28), y: rnd(0.2, 5), z: rnd(-28, 28) },
			...{ vx: rnd(-6, 6), vy: rnd(-1, 6), vz: rnd(-6, 6) },
			...{ size: rnd(0.02, 0.4), long: rnd(0.8, 3), flat: rnd(0.1, 1), spin: rnd(0, 14) },
			color: new THREE.Color((n % 64) / 64, (Math.floor(n / 64) + 0.5) / 64, 0.25),
			stuff: STUFFS[n % STUFFS.length],
		});
	}
}

describe("the bits that are drawn", () => {
	for (const look of ["gritty", "comic"] as const) {
		it(`are all of those that can be seen, or their shadows, each once and as it is (${look})`, () => {
			useLook(look);
			const [seen, all] = [new Debris(), new Debris()];
			const picture = new InPicture();
			const suns = [LIGHTS.day, LIGHTS.evening].map((l) => new THREE.Vector3(...l[look].sun.from));
			const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
			const [frustum, p] = [new THREE.Frustum(), new THREE.Vector3()];
			const corners = all.mesh.geometry.getAttribute("position");
			const were = new Set<string>();
			const did = { drawn: 0, left: 0, come: 0, gone: 0 };
			let thrown = 0;
			for (let n = 0; n < 240; n++) {
				// (More of them than there's room for: the oldest are taken up for the next.)
				const more = n < 180 && n % 4 === 0 ? 60 : 0;
				for (const debris of [seen, all]) {
					throwSome(debris, thrown, more, chance(n + 1));
					debris.update(DT);
				}
				thrown += more;
				const sun = suns[Math.floor(n / 60) % 2] as THREE.Vector3;
				camera.position.set(12 * Math.sin(n / 50), 2.3, 12 * Math.cos(n / 50));
				camera.lookAt(8 * Math.sin(n / 21), 1, 8 * Math.cos(n / 30));
				seen.look(picture.by(camera, sun));
				expect(seen.count).toBe(all.count);
				if (n % 6) continue;
				frustum.setFromProjectionMatrix(
					new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
				);
				const [mine, whole] = [drawn(seen), drawn(all)];
				expect(whole.size).toBe(all.count);
				for (const [key, { stuff, at }] of mine) {
					const it = whole.get(key);
					expect(it?.stuff).toBe(stuff);
					expect(it?.at.equals(at)).toBe(true);
					if (!were.has(key)) did.come++;
				}
				for (const [key, { at }] of whole) {
					if (mine.has(key)) {
						did.drawn++;
						were.add(key);
						continue;
					}
					did.left++;
					if (were.delete(key)) did.gone++;
					// None of it's in the picture, nor any of its shadow, on the ground or on something over that.
					for (let k = 0; k < corners.count; k++) {
						p.fromBufferAttribute(corners, k).applyMatrix4(at);
						const down = p.y / 4;
						for (let step = 0; step <= 4; step++) {
							if (frustum.containsPoint(p)) throw new Error(`one that's in the picture isn't drawn, at tick ${n}`);
							p.addScaledVector(sun, -down / sun.y);
						}
					}
				}
			}
			expect(all.count).toBe(2400);
			expect(did.left / (did.left + did.drawn)).toBeGreaterThan(0.4);
			expect(did.drawn).toBeGreaterThan(5000);
			expect(Math.min(did.come, did.gone)).toBeGreaterThan(300);
			seen.reset();
			expect(drawn(seen).size).toBe(0);
			throwSome(seen, 0, 5, chance(1));
			expect(drawn(seen).size).toBe(5);
		});
	}

	it("go to the graphics card only as they change", () => {
		useLook("gritty");
		const debris = new Debris();
		const { mesh } = debris;
		const sent = () =>
			[mesh.instanceMatrix, ...["stuff", "tint"].map((name) => mesh.geometry.getAttribute(name))].map((a) => {
				const b = a as THREE.BufferAttribute;
				const count = b.updateRanges.reduce((sum, r) => sum + r.count, 0) / b.itemSize;
				b.clearUpdateRanges();
				return count;
			});
		// (three.js sends whatever's marked as changing all the time whole, at every drawing.)
		for (const a of [mesh.instanceMatrix, mesh.geometry.getAttribute("stuff"), mesh.geometry.getAttribute("tint")])
			expect((a as THREE.BufferAttribute).usage).toBe(THREE.StaticDrawUsage);
		throwSome(debris, 0, 800, chance(1));
		expect(sent()).toEqual([800, 800, 800]);
		for (let n = 0; n < 600 && debris.inFlight > 0; n++) debris.update(DT);
		expect(debris.inFlight).toBe(0);
		expect(sent()).toEqual([800, 0, 0]);
		const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
		camera.position.set(0, 2, 12);
		const picture = new InPicture().by(camera, new THREE.Vector3(1, 2, 1));
		debris.look(picture);
		const { count } = mesh;
		expect(count).toBeLessThan(500);
		expect(Math.max(...sent())).toBeLessThanOrEqual(800);
		// Nothing's stirred since, nor has the camera.
		debris.update(DT);
		debris.look(picture);
		expect(sent()).toEqual([0, 0, 0]);
		// One more, in front of it.
		debris.fling({
			...{ x: 0, y: 1, z: 0, vx: 0, vy: 0, vz: 0, size: 0.1, long: 1, flat: 1, spin: 0 },
			color: new THREE.Color(1, 1, 1),
		});
		debris.look(picture);
		expect(sent()).toEqual([1, 1, 1]);
		expect(mesh.count).toBe(count + 1);
	});

	it("are none at all with none lying about, but for the one its shader's made ready with", () => {
		const debris = new Debris();
		const { mesh } = debris;
		expect(mesh.visible).toBe(false);
		debris.showExtras(true);
		expect([mesh.visible, mesh.count]).toEqual([true, 1]);
		const at = new THREE.Matrix4();
		mesh.getMatrixAt(0, at);
		expect(at.getMaxScaleOnAxis()).toBe(0);
		debris.showExtras(false);
		expect(mesh.visible).toBe(false);
		// (Another place is made ready with the last fight's lying there.)
		throwSome(debris, 0, 3, chance(1));
		for (const on of [true, false]) {
			debris.showExtras(on);
			expect([mesh.visible, mesh.count]).toEqual([true, 3]);
		}
	});
});

describe("the bits as they move", () => {
	it("hang there while it's paused, lie on the ground as it is by now, and fly again once they're taken up", () => {
		useLook("gritty");
		const debris = new Debris();
		let level = 0;
		const ground = () => level;
		const heights = () => [...drawn(debris).values()].map(({ at }) => at.elements[13] as number);
		const land = (version: number) => {
			for (let n = 0; n < 900 && debris.inFlight > 0; n++) debris.update(DT, ground, version);
			expect(debris.inFlight).toBe(0);
			for (const y of heights()) {
				expect(y).toBeGreaterThan(level);
				expect(y).toBeLessThan(level + 0.3);
			}
		};
		throwSome(debris, 0, 200, chance(4));
		debris.update(DT, ground, 1);
		const were = heights();
		expect(Math.max(...were)).toBeGreaterThan(3);
		debris.update(0, ground, 1);
		expect(heights()).toEqual(were);
		land(1);
		// The ground's dug away under them.
		const lay = heights();
		level = -0.5;
		debris.update(DT, ground, 2);
		heights().forEach((y, k) => {
			expect(y).toBeCloseTo((lay[k] as number) - 0.5, 5);
		});
		// As many as there's room for: those that lay there first are taken up for the last of them.
		throwSome(debris, 200, 2400, chance(5));
		expect(debris.inFlight).toBe(2400);
		land(2);
		expect(heights()).toHaveLength(2400);
	});
});
