import * as THREE from "three/webgpu";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { groundOf } from "../src/anim/groundOf";
import type { Terrain } from "../src/anim/terrain";
import { cityArena } from "../src/content/city";
import { plainArena } from "../src/content/plain";
import { GroundTiles, TILE } from "../src/render/groundTiles";
import { InPicture } from "../src/render/inPicture";
import { useLook } from "../src/render/look";
import { TerrainView } from "../src/render/terrainView";
import { standInCanvas } from "./support/canvas";

/** Which triangles the ground's drawn in (src/render/groundTiles.ts), and what it goes by (src/render/terrainView.ts). */

beforeAll(standInCanvas);
afterAll(() => useLook("gritty"));

const city = cityArena();
const laid = groundOf(city);
const n = laid.n;
const row = n + 1;
/** The smallest tiles: how many go along a side, and how many triangles there are to one that's drawn square by square. */
const LONG = TILE.least;
const across = n / LONG;
const IN_FULL = LONG * LONG * 2;
const tileOf = (i: number, j: number) => Math.floor(j / LONG) * across + Math.floor(i / LONG);

type Triangles = { index: ArrayLike<number>; count: number };

/** The column and row of each corner of each triangle. */
function* corners({ index, count }: Triangles): Generator<[number, number][]> {
	for (let k = 0; k < count; k += 3) {
		yield [0, 1, 2].map((c) => {
			const p = index[k + c] as number;
			return [p % row, Math.floor(p / row)] as [number, number];
		});
	}
}

/** Which of the smallest tiles are drawn square by square: each is all of its own triangles, one after another. */
function inFull({ index, count }: Triangles): number[] {
	const out: number[] = [];
	for (let at = 0; at + IN_FULL * 3 <= count; ) {
		const first = index[at] as number;
		const [i, j] = [first % row, Math.floor(first / row)];
		const own: number[] = [];
		for (let b = 0; b < LONG; b++) {
			for (let a = 0; a < LONG; a++) {
				const k = first + b * row + a;
				own.push(k, k + row, k + 1, k + row, k + row + 1, k + 1);
			}
		}
		if (i % LONG === 0 && j % LONG === 0 && own.every((k, c) => index[at + c] === k)) {
			out.push(tileOf(i, j));
			at += own.length;
		} else at += 3;
	}
	return out.sort((p, q) => p - q);
}

/** Every one of them that a point `is` so of is in: one on an edge is in the tiles on both sides of it. */
function tilesWith(is: (k: number) => boolean): number[] {
	const out = new Set<number>();
	for (let k = 0; k < row * row; k++) {
		if (!is(k)) continue;
		const [i, j] = [k % row, Math.floor(k / row)];
		for (const x of [i - 1, i])
			for (const z of [j - 1, j]) if (x >= 0 && z >= 0 && x < n && z < n) out.add(tileOf(x, z));
	}
	return [...out].sort((a, b) => a - b);
}

/**
 * All of the ground is covered, once, the right way up; and wherever two triangles meet, they meet from point to point:
 * no edge runs on past a point that others end at.
 */
function expectWhole(drawn: Triangles, name = ""): void {
	const edges = new Set<number>();
	const key = (a: readonly [number, number], b: readonly [number, number]) =>
		(a[1] * row + a[0]) * row * row + b[1] * row + b[0];
	let covered = 0;
	for (const c of corners(drawn)) {
		const [a, b, d] = c as [[number, number], [number, number], [number, number]];
		const area = ((b[1] - a[1]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[1] - a[1])) / 2;
		if (area <= 0) throw new Error(`${name}: a triangle that's empty, or upside down: ${c.join(" ")}`);
		covered += area;
		for (const [p, q] of [
			[a, b],
			[b, d],
			[d, a],
		] as const) {
			if (edges.has(key(p, q))) throw new Error(`${name}: two triangles one over the other, at ${p}`);
			edges.add(key(p, q));
		}
	}
	expect(covered, name).toBe(n * n);
	for (const c of corners(drawn)) {
		for (const [p, q] of [
			[c[0], c[1]],
			[c[1], c[2]],
			[c[2], c[0]],
		] as [[number, number], [number, number]][]) {
			const outside = [0, 1].some((k) => p[k] === q[k] && (p[k] === 0 || p[k] === n));
			if (!outside && !edges.has(key(q, p))) throw new Error(`${name}: from ${p} to ${q} there's nothing to meet it`);
		}
	}
}

/** With no picture being taken of it: all of the ground's drawn. */
const ALL = new InPicture();

/** The tiles by themselves, with only these points changed. */
function tiles(changed: ReadonlySet<number>): { index: Uint16Array; count: number; tiles: GroundTiles } {
	const index = new Uint16Array(n * n * 6);
	const made = new GroundTiles(n, laid.levels?.base ?? null, (k) => !changed.has(k), laid.cell);
	made.lookOver([0, n, 0, n]);
	return { index, count: made.draw(index, ALL), tiles: made };
}

describe("the ground's triangles", () => {
	it("are few where nothing has touched it, and make the same shape as it has square by square", () => {
		const drawn = tiles(new Set());
		expect(drawn.count / 3).toBeLessThan(1700);
		expect(inFull(drawn)).toEqual([]);
		expectWhole(drawn);
		// Each half of each square is as high as it is with the ground drawn in full, under the kerbs as well.
		const base = laid.levels?.base as Float32Array;
		const high = (i: number, j: number) => base[j * row + i] as number;
		let halves = 0;
		for (const c of corners(drawn)) {
			const [a, b, d] = c as [[number, number], [number, number], [number, number]];
			const [x, z] = [c.map((p) => p[0]), c.map((p) => p[1])];
			const twice = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
			for (let j = Math.min(...z); j < Math.max(...z); j++) {
				for (let i = Math.min(...x); i < Math.max(...x); i++) {
					for (const half of [
						[i, j, i, j + 1, i + 1, j],
						[i, j + 1, i + 1, j + 1, i + 1, j],
					] as [number, number, number, number, number, number][]) {
						const [px, pz] = [(half[0] + half[2] + half[4]) / 3, (half[1] + half[3] + half[5]) / 3];
						const u = ((px - a[0]) * (d[1] - a[1]) - (pz - a[1]) * (d[0] - a[0])) / twice;
						const v = ((b[0] - a[0]) * (pz - a[1]) - (b[1] - a[1]) * (px - a[0])) / twice;
						if (u <= 0 || v <= 0 || u + v >= 1) continue;
						halves++;
						const here = high(...a) * (1 - u - v) + high(...b) * u + high(...d) * v;
						const own = (high(half[0], half[1]) + high(half[2], half[3]) + high(half[4], half[5])) / 3;
						if (Math.abs(here - own) > 1e-6) throw new Error(`${here} high, not ${own}, at ${px}, ${pz}`);
					}
				}
			}
		}
		// (Nearly all of them have their middle inside a triangle and not on an edge between two.)
		expect(halves).toBeGreaterThan(n * n * 1.8);
	});

	it("are square by square within half a metre of a changed point, and hardly more anywhere else", () => {
		const at = (i: number, j: number) => j * row + i;
		const few = tiles(new Set()).count / 3;
		// In the middle of one of the smallest tiles, on an edge between two, where four of the biggest meet, and at the
		// corner of the block.
		const { most } = TILE;
		for (const [i, j, many] of [
			[5 * most + 3, 7 * most + 5, 1],
			[5 * most, 7 * most + 5, 2],
			[5 * most + 3, 7 * most, 2],
			[5 * most, 7 * most, 4],
			[0, 0, 1],
			[n, n, 1],
		] as const) {
			const drawn = tiles(new Set([at(i, j)]));
			expect(inFull(drawn)).toHaveLength(many);
			expect(inFull(drawn)).toEqual(tilesWith((k) => k === at(i, j)));
			expectWhole(drawn, `${i}, ${j}`);
			// (Each of the biggest it's in is split, and split again, each time into three that are flat and the one it's in:
			// not a quarter of what it comes to square by square.)
			expect(drawn.count / 3 - few).toBeLessThan((many * most * most * 2) / 4);
		}
	});

	it("meet from point to point however the tiles in full lie among the others", () => {
		let s = 5;
		const rnd = () => {
			s = (s * 16807) % 2147483647;
			return s / 2147483647;
		};
		for (let round = 0; round < 25; round++) {
			const changed = new Set<number>();
			for (let k = 0; k < 3 ** (round % 6); k++) changed.add(Math.floor(rnd() * row * row));
			const drawn = tiles(changed);
			expect(inFull(drawn)).toEqual(tilesWith((k) => changed.has(k)));
			expectWhole(drawn, `round ${round}`);
		}
	});

	it("change only when there's something new, and come out as they began once it's been put back", () => {
		const changed = new Set<number>();
		const { tiles: t, index, count } = tiles(changed);
		const before = index.slice(0, count);
		expect(t.draw(index, ALL)).toBe(-1);
		// (Where four of the smallest meet.)
		const [i, j] = [60, 90];
		const at = j * row + i;
		changed.add(at);
		t.lookOver([i, i, j, j]);
		const more = t.draw(index, ALL);
		expect(more).toBeGreaterThan(count);
		expect(inFull({ index, count: more })).toHaveLength(4);
		// Something else in one of the same tiles is nothing new.
		changed.add(at + row + 1);
		t.lookOver([i, i + 1, j, j + 1]);
		expect(t.draw(index, ALL)).toBe(-1);
		// As it was laid again, once all of it's been looked over: the triangles it began with.
		changed.clear();
		t.lookOver([i - 1, i + 1, j - 1, j + 1]);
		expect(t.draw(index, ALL)).toBe(-1);
		t.lookOver([0, n, 0, n]);
		expect(t.draw(index, ALL)).toBe(count);
		expect(index.slice(0, count)).toEqual(before);
	});

	it("are drawn wherever they can be in the picture, a tile at a time, and hardly further", () => {
		let s = 9;
		const rnd = (from: number, to: number) => {
			s = (s * 16807) % 2147483647;
			return from + (s / 2147483647) * (to - from);
		};
		const changed = new Set<number>();
		for (let k = 0; k < 300; k++) changed.add(Math.floor(rnd(0, 1) * row * row));
		const { tiles: t, index, count: all } = tiles(changed);
		const key = (a: ArrayLike<number>, k: number) => `${a[k]} ${a[k + 1]} ${a[k + 2]}`;
		const whole = Array.from({ length: all / 3 }, (_, k) => key(index, k * 3));
		// (Which of the biggest tiles each of them is in, by its middle.)
		const long = TILE.most;
		const tileFor = (triangle: string) => {
			const points = triangle.split(" ").map(Number);
			const middle = (of: (k: number) => number) => Math.floor(points.reduce((sum, k) => sum + of(k), 0) / 3 / long);
			return middle((k) => Math.floor(k / row)) * n + middle((k) => k % row);
		};
		const by = new Map<number, string[]>();
		for (const triangle of whole) by.set(tileFor(triangle), [...(by.get(tileFor(triangle)) ?? []), triangle]);
		const picture = new InPicture();
		const [frustum, p] = [new THREE.Frustum(), new THREE.Vector3()];
		let [drawn, of, seen] = [0, 0, 0];
		let count = all;
		for (let shot = 0; shot < 80; shot++) {
			const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
			camera.position.set(rnd(-26, 26), rnd(1, 4), rnd(-26, 26));
			camera.lookAt(camera.position.x + rnd(-1, 1), camera.position.y - rnd(0, 0.5), camera.position.z + rnd(-1, 1));
			const next = t.draw(index, picture.by(camera));
			if (next >= 0) count = next;
			const now = Array.from({ length: count / 3 }, (_, k) => key(index, k * 3));
			const has = new Set(now);
			expect(has.size).toBe(now.length);
			// Every one that's drawn is one of the whole, and its tile's all there.
			const there = new Set(now.map(tileFor));
			let triangles = 0;
			for (const k of there) {
				expect((by.get(k) as string[]).every((triangle) => has.has(triangle))).toBe(true);
				triangles += (by.get(k) as string[]).length;
			}
			expect(triangles).toBe(now.length);
			// And any spot of the ground that's in the picture is in one that is.
			frustum.setFromProjectionMatrix(
				new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
			);
			for (let k = 0; k < 400; k++) {
				p.set(rnd(-laid.half, laid.half), 0, rnd(-laid.half, laid.half));
				if (!frustum.containsPoint(p)) continue;
				seen++;
				const [i, j] = [p.x, p.z].map((v) => Math.floor((v + laid.half) / laid.cell / long)) as [number, number];
				expect(there.has(j * n + i), `${p.x}, ${p.z}`).toBe(true);
			}
			drawn += there.size;
			of += by.size;
		}
		expect(seen).toBeGreaterThan(3000);
		expect(drawn / of).toBeLessThan(0.6);
	});
});

describe("the ground as it's drawn", () => {
	const mesh = (view: TerrainView) =>
		view.group.children.find(
			(o) => o instanceof THREE.Mesh && Number.isFinite(o.geometry.drawRange.count),
		) as THREE.Mesh;
	const drawn = (view: TerrainView): Triangles => {
		const { geometry } = mesh(view);
		return { index: (geometry.index as THREE.BufferAttribute).array, count: geometry.drawRange.count };
	};
	/** Every tile there's a point in that has been dug, or slopes for one beside it that has. */
	const dug = (t: Terrain) => {
		const high = (i: number, j: number) =>
			t.heights[Math.max(0, Math.min(n, j)) * row + Math.max(0, Math.min(n, i))] as number;
		return tilesWith((k) => {
			const [i, j] = [k % row, Math.floor(k / row)];
			return (
				high(i, j) !== 0 || high(i - 1, j) !== high(i + 1, j) || high(i, j - 1) !== high(i, j + 1) || t.soot[k] !== 0
			);
		});
	};
	const both = (a: number[], b: number[]) => [...new Set([...a, ...b])].sort((p, q) => p - q);

	for (const look of ["gritty", "comic"] as const) {
		it(`is in full where it's been dug, burnt or stained, and as it was laid for a new fight (${look})`, () => {
			useLook(look);
			const terrain = groundOf(city);
			const view = new TerrainView(terrain, city);
			const few = drawn(view).count;
			expect(few / 3).toBeLessThan(1700);
			view.update();
			expect(inFull(drawn(view))).toEqual([]);

			terrain.crater(3, 3, 1.1, 0.3);
			view.update();
			const one = inFull(drawn(view));
			expect(one.length).toBeGreaterThan(0);
			expect(one).toEqual(dug(terrain));
			expectWhole(drawn(view), "dug");

			// (Across a kerb, too.)
			terrain.burn(-14, -9, 2.5);
			view.update();
			const two = inFull(drawn(view));
			expect(two.length).toBeGreaterThan(one.length);
			expect(two).toEqual(dug(terrain));

			const { stains } = view;
			if (!stains) throw new Error("nothing lies on it");
			stains.settle(12, -20, 1.6, 0.6, 0.4);
			stains.spread("oil", -4, 21, 1.2);
			view.update();
			const three = inFull(drawn(view));
			expect(three.length).toBeGreaterThan(two.length);
			// (The comic look has a pool's edge only where it's drawn: the thin of it is as clean as the rest.)
			const lain = tilesWith((k) => stains.bytes.subarray(k * 4, k * 4 + 4).some((b) => b > 0));
			if (look === "gritty") expect(three).toEqual(both(dug(terrain), lain));
			else expect(both(dug(terrain), lain)).toEqual(expect.arrayContaining(three));
			expectWhole(drawn(view), "stained");

			// A match's next round goes on with it as it is, and it can be put back so (as a knockout's clip has it).
			const was = [...(drawn(view).index as Uint16Array).slice(0, drawn(view).count)];
			view.update();
			expect(drawn(view).count).toBe(was.length);
			const back = [terrain.asItIs(), view.asItIs()];
			terrain.crater(-20, 20, 1.4, 0.3);
			view.update();
			expect(inFull(drawn(view)).length).toBeGreaterThan(three.length);
			for (const put of back) put();
			view.update();
			expect(inFull(drawn(view))).toEqual(three);
			expect(drawn(view).count).toBe(was.length);
			expectWhole(drawn(view), "put back");

			// And a new fight has it as it was laid.
			terrain.reset();
			view.reset();
			view.update();
			expect(inFull(drawn(view))).toEqual([]);
			expect(drawn(view).count).toBe(few);
		});
	}

	it("sends its triangles only when they've changed, or others of them are in the picture", () => {
		useLook("gritty");
		const terrain = groundOf(city);
		const picture = new InPicture();
		const view = new TerrainView(terrain, city, picture);
		const index = mesh(view).geometry.index as THREE.BufferAttribute;
		// (Drawn: what was waiting has gone.)
		const sent = () => {
			const all = index.updateRanges.reduce((sum, r) => sum + r.count, 0);
			index.clearUpdateRanges();
			return all;
		};
		const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
		camera.position.set(0, 2, 12);
		const look = (z: number) => {
			camera.lookAt(0, 1, z);
			picture.by(camera);
			view.update();
		};
		look(0);
		sent();
		look(0);
		expect(sent()).toBe(0);
		// (Of 345,600 there's room for: never more than are drawn.)
		terrain.crater(3, 3, 1.1, 0.3);
		look(0);
		const { count } = mesh(view).geometry.drawRange;
		expect(sent()).toBe(count);
		expect(count).toBeGreaterThan(30 * IN_FULL * 3);
		expect(count).toBeLessThan(6000);
		// A blow where it's in full already.
		const { version } = index;
		terrain.crater(3, 3, 0.6, 0.1);
		look(0);
		expect(index.version).toBe(version);
		expect(sent()).toBe(0);
		// Looking round, from what's in front of the camera to what was behind it.
		look(30);
		expect(sent()).toBe(mesh(view).geometry.drawRange.count);
		expect(inFull(drawn(view))).toEqual([]);
	});

	it("shows the cracks over a crater wherever any of them can be seen, and no others", () => {
		useLook("comic");
		const terrain = groundOf(city);
		const picture = new InPicture();
		const view = new TerrainView(terrain, city, picture);
		for (let k = 0; k < 40; k++)
			terrain.crater(-24 + (k % 8) * 6.8, -22 + Math.floor(k / 8) * 11, 0.8 + (k % 5) * 0.25, 0.3);
		view.update();
		const patches = view.group.children.filter((o) => o.renderOrder === 1 && o.visible) as THREE.Mesh[];
		expect(patches).toHaveLength(40);
		const [frustum, p] = [new THREE.Frustum(), new THREE.Vector3()];
		const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
		let [seen, not, shown] = [0, 0, 0];
		for (let shot = 0; shot < 120; shot++) {
			camera.position.set(14 * Math.sin(shot), 1 + (shot % 4), 14 * Math.cos(shot * 1.7));
			camera.lookAt(20 * Math.sin(shot * 2.3), 0, 20 * Math.cos(shot * 0.9));
			picture.by(camera);
			view.update();
			frustum.setFromProjectionMatrix(
				new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
			);
			for (const { geometry, visible } of patches) {
				const at = geometry.getAttribute("position");
				let any = false;
				for (let k = 0; k < at.count && !any; k++) any = frustum.containsPoint(p.fromBufferAttribute(at, k));
				if (any) expect(visible).toBe(true);
				if (any) seen++;
				else not++;
				if (visible && !any) shown++;
			}
		}
		expect(seen).toBeGreaterThan(500);
		expect(shown / not).toBeLessThan(0.25);
	});

	it("goes the same way out on the plain, which is all on one level", () => {
		useLook("gritty");
		const plain = plainArena();
		const terrain = groundOf(plain);
		expect(terrain.n).toBe(n);
		const view = new TerrainView(terrain, plain);
		expect(drawn(view).count / 3).toBe((n / TILE.most) ** 2 * 2);
		terrain.crater(3, 3, 1.1, 0.3);
		view.update();
		expect(inFull(drawn(view))).toEqual(dug(terrain));
		expectWhole(drawn(view), "the plain");
	});
});
