import type { Picture } from "./picture";
import { bakeSurface, normalsFromHeight, type SurfaceFields } from "./surfaces";

/**
 * The grains of everything broken (see src/render/rubble.ts): an atlas of tiles, each one of the surfaces everything
 * else is made of with what it needs laid over it.
 */

/** The atlas: so many tiles across and down, each this many texels. */
export const COLS = 4;
export const ROWS = 2;
export const CELL = 256;

/** The same numbers every time. */
function dice(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
}

/** Smooth noise that wraps, `cells` across, summed over `octaves`. */
function fractal(size: number, cells: number, octaves: number, rand: () => number): Float32Array {
	const out = new Float32Array(size * size);
	let amp = 1;
	let total = 0;
	for (let o = 0; o < octaves; o++) {
		const c = cells << o;
		const grid = new Float32Array(c * c).map(() => rand());
		for (let y = 0; y < size; y++) {
			const gy = (y / size) * c;
			const y0 = Math.floor(gy);
			const fy = gy - y0;
			const sy = fy * fy * (3 - 2 * fy);
			for (let x = 0; x < size; x++) {
				const gx = (x / size) * c;
				const x0 = Math.floor(gx);
				const fx = gx - x0;
				const sx = fx * fx * (3 - 2 * fx);
				const g = (i: number, j: number) => grid[((j % c) * c + (i % c)) | 0] as number;
				const a = g(x0, y0) + (g(x0 + 1, y0) - g(x0, y0)) * sx;
				const b = g(x0, y0 + 1) + (g(x0 + 1, y0 + 1) - g(x0, y0 + 1)) * sx;
				out[y * size + x] = (out[y * size + x] as number) + (a + (b - a) * sy) * amp;
			}
		}
		total += amp;
		amp *= 0.5;
	}
	for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) / total;
	return out;
}

/** Round stones (or blobs) of sizes between two radii (texels), each 1 in the middle and fading at its edge; they wrap. */
function stones(size: number, count: number, radius: [number, number], rand: () => number): Float32Array {
	const out = new Float32Array(size * size);
	for (let k = 0; k < count; k++) {
		const cx = rand() * size;
		const cy = rand() * size;
		const r = radius[0] + rand() * (radius[1] - radius[0]);
		const squash = 0.6 + rand() * 0.6;
		for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++) {
			for (let dx = -Math.ceil(r / squash); dx <= Math.ceil(r / squash); dx++) {
				const d = Math.hypot(dx * squash, dy) / r;
				if (d >= 1) continue;
				const x = (((Math.floor(cx) + dx) % size) + size) % size;
				const y = (((Math.floor(cy) + dy) % size) + size) % size;
				const i = y * size + x;
				out[i] = Math.max(out[i] as number, Math.min(1, (1 - d) * 3));
			}
		}
	}
	return out;
}

/** A tile of the atlas: the surface's fields, and the share of the second colour. */
export interface Cell {
	f: SurfaceFields;
	coat: Float32Array;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The tiles, in the atlas's order (see `STUFFS`' cells), each `CELL` texels across. */
export function rubbleCells(): Cell[] {
	const rand = dice(4127);
	const n = CELL * CELL;
	const none = () => new Float32Array(n);
	const at = (a: Float32Array, i: number) => a[i] as number;

	// 0: concrete broken open: the sand and cement, and the stones in it, pale and dark, standing a little proud.
	const concrete = bakeSurface("concrete", CELL);
	const pale = stones(CELL, 110, [1.5, 4.5], rand);
	const dark = stones(CELL, 80, [1.2, 4], rand);
	for (let i = 0; i < n; i++) {
		concrete.height[i] = clamp01(at(concrete.height, i) + 0.3 * at(pale, i) + 0.25 * at(dark, i));
		concrete.variation[i] = clamp01(at(concrete.variation, i) - 0.35 * at(dark, i) * (1 - at(pale, i)));
		concrete.roughness[i] = clamp01(at(concrete.roughness, i) - 0.25 * Math.max(at(pale, i), at(dark, i)));
	}

	// 1: brick as it was laid: bricks with mortar between, six courses and two bricks to the tile, every other
	// course half a brick along (so it wraps); the mortar sunk a little and rough.
	const brick = bakeSurface("brick", CELL);
	const mortar = none();
	const course = CELL / 6;
	const joint = course * 0.14;
	const crumb = fractal(CELL, 16, 2, rand);
	for (let y = 0; y < CELL; y++) {
		const row = Math.floor(y / course);
		const inRow = y - row * course;
		for (let x = 0; x < CELL; x++) {
			const along = (x + (row % 2) * (CELL / 4)) % (CELL / 2);
			const edge = Math.min(inRow, course - inRow, along, CELL / 2 - along);
			const i = y * CELL + x;
			// (Ragged: the mortar's edge crumbles into the brick here and there.)
			const m = clamp01((joint - edge) / 1.5 + 0.6 * (at(crumb, i) - 0.5));
			mortar[i] = m;
			brick.height[i] = clamp01(at(brick.height, i) * (1 - m) + 0.2 * m);
			brick.cavity[i] = clamp01(at(brick.cavity, i) - 0.25 * m * (1 - m) * 4);
			brick.roughness[i] = clamp01(at(brick.roughness, i) + 0.2 * m);
		}
	}

	// 2: render over block: the trowelled coat, and where it has flaked off the grey block behind it, sunk, its
	// broken edge dark.
	const render = bakeSurface("plaster", CELL);
	const flaked = none();
	const flakes = fractal(CELL, 5, 4, rand);
	const blockGrain = fractal(CELL, 48, 2, rand);
	for (let i = 0; i < n; i++) {
		const f = clamp01((at(flakes, i) - 0.52) * 9);
		flaked[i] = f;
		render.height[i] = clamp01(at(render.height, i) * (1 - f) + (0.15 + 0.2 * at(blockGrain, i)) * f);
		render.cavity[i] = clamp01(at(render.cavity, i) - 0.8 * f * (1 - f) * 4);
		render.variation[i] = clamp01(at(render.variation, i) + 0.2 * f * (at(blockGrain, i) - 0.5));
	}

	// 6: tiles, two by two, with grout between, each tile a shade of its own and nearly flat.
	const tiles = bakeSurface("concrete", CELL);
	const grout = none();
	const shades = [0.06, -0.04, -0.07, 0.05];
	for (let y = 0; y < CELL; y++) {
		for (let x = 0; x < CELL; x++) {
			const tx = x % (CELL / 2);
			const ty = y % (CELL / 2);
			const edge = Math.min(tx, CELL / 2 - tx, ty, CELL / 2 - ty);
			const g = clamp01((3 - edge) / 1.5);
			const i = y * CELL + x;
			const which = (x < CELL / 2 ? 0 : 1) + (y < CELL / 2 ? 0 : 2);
			grout[i] = g;
			tiles.height[i] = clamp01(0.6 + 0.08 * (at(tiles.height, i) - 0.5) - 0.45 * g);
			tiles.roughness[i] = clamp01(0.15 + 0.2 * at(tiles.roughness, i) + 0.6 * g);
			tiles.variation[i] = clamp01(0.5 + (shades[which] as number) * (1 - g) + 0.1 * (at(tiles.variation, i) - 0.5));
			tiles.cavity[i] = clamp01(1 - 0.5 * g);
		}
	}

	// 7: a piece of brick on its own: fired clay, with crusts of the mortar it was laid in still on it.
	const clay = bakeSurface("brick", CELL);
	const crust = none();
	const lumps = fractal(CELL, 4, 4, rand);
	for (let i = 0; i < n; i++) {
		const m = clamp01((at(lumps, i) - 0.6) * 8 + 0.4 * (at(crumb, i) - 0.5));
		crust[i] = m;
		clay.height[i] = clamp01(at(clay.height, i) + 0.25 * m);
		clay.roughness[i] = clamp01(at(clay.roughness, i) + 0.15 * m);
	}

	return [
		{ f: concrete, coat: pale },
		{ f: brick, coat: mortar },
		{ f: render, coat: flaked },
		{ f: bakeSurface("wood", CELL), coat: none() },
		{ f: bakeSurface("cloth", CELL), coat: none() },
		{ f: bakeSurface("paint", CELL), coat: none() },
		{ f: tiles, coat: grout },
		{ f: clay, coat: crust },
	];
}

/** The atlas: its tiles' relief, and their detail (cavity, roughness, variation, and the second colour's share). */
export function paintRubble(): Picture[] {
	const w = COLS * CELL;
	const normal = new Uint8Array(w * ROWS * CELL * 4);
	const detail = new Uint8Array(w * ROWS * CELL * 4);
	for (const [k, { f, coat }] of rubbleCells().entries()) {
		const ox = (k % COLS) * CELL;
		const oy = Math.floor(k / COLS) * CELL;
		const nm = normalsFromHeight(f.height, CELL, f.relief);
		for (let y = 0; y < CELL; y++) {
			for (let x = 0; x < CELL; x++) {
				const i = y * CELL + x;
				const o = ((oy + y) * w + ox + x) * 4;
				for (let c = 0; c < 4; c++) normal[o + c] = nm[i * 4 + c] as number;
				detail[o] = Math.round((f.cavity[i] as number) * 255);
				detail[o + 1] = Math.round((f.roughness[i] as number) * 255);
				detail[o + 2] = Math.round((f.variation[i] as number) * 255);
				detail[o + 3] = Math.round((coat[i] as number) * 255);
			}
		}
	}
	return [normal, detail].map((texels) => ({ width: w, height: ROWS * CELL, texels }));
}
