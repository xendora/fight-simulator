import type { Picture } from "./picture";

/** The boundary walls' concrete, painted (seeded: the same every visit): what's under its paint, and it broken. */

/** Seeded numbers. */
function dice(seed: number): () => number {
	let s = seed >>> 0 || 1;
	return () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 4294967296;
	};
}

/** Smooth noise that tiles: `cells` lattice squares across a `size` square, `octaves` of it. */
function tiling(size: number, cells: number, octaves: number, rand: () => number): Float32Array {
	const out = new Float32Array(size * size);
	let amp = 1;
	let total = 0;
	for (let o = 0; o < octaves; o++) {
		const n = cells << o;
		const lattice = new Float32Array(n * n);
		for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
		const at = (i: number, j: number) => lattice[((j + n) % n) * n + ((i + n) % n)] as number;
		for (let y = 0; y < size; y++) {
			const fy = (y / size) * n;
			const j = Math.floor(fy);
			const ty = fy - j;
			const sy = ty * ty * (3 - 2 * ty);
			for (let x = 0; x < size; x++) {
				const fx = (x / size) * n;
				const i = Math.floor(fx);
				const tx = fx - i;
				const sx = tx * tx * (3 - 2 * tx);
				const a = at(i, j) + (at(i + 1, j) - at(i, j)) * sx;
				const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * sx;
				out[y * size + x] = (out[y * size + x] as number) + (a + (b - a) * sy) * amp;
			}
		}
		total += amp;
		amp *= 0.5;
	}
	for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) / total;
	return out;
}

/** Size of the detail map's tile, in texels. */
export const WALL_DETAIL_SIZE = 256;

/**
 * The walls' detail map: R and G two independent noises (laid stretched
 * down the wall they're streaks, laid broad they're blotches), B the height
 * of the aggregate's stones in broken concrete (0 the cement between), and
 * A each stone's own shade.
 */
export function paintWallDetail(): Picture[] {
	const size = WALL_DETAIL_SIZE;
	const rand = dice(4242);
	const r = tiling(size, 8, 4, rand);
	const g = tiling(size, 6, 4, rand);
	// The aggregate: stones of every size packed in a sandy cement, each rounded and its own shade.
	const height = new Float32Array(size * size);
	const shade = new Float32Array(size * size);
	const sand = tiling(size, 64, 2, rand);
	for (let i = 0; i < height.length; i++) {
		height[i] = 0.12 * (sand[i] as number);
		shade[i] = sand[i] as number;
	}
	// Crushed stone: angular pieces, each a convex polygon of a few sides, about half the area between them.
	const stones = 480;
	for (let s = 0; s < stones; s++) {
		const cx = rand() * size;
		const cy = rand() * size;
		// (Most small, a few big.)
		const radius = 2 + 9 * rand() ** 2;
		const tone = rand();
		const sides = 4 + Math.floor(rand() * 4);
		const turn = rand() * Math.PI * 2;
		const faces: [number, number, number][] = [];
		for (let k = 0; k < sides; k++) {
			const a = turn + ((k + (rand() - 0.5) * 0.6) / sides) * Math.PI * 2;
			faces.push([Math.cos(a), Math.sin(a), radius * (0.65 + 0.5 * rand())]);
		}
		const reach = Math.ceil(radius * 1.2) + 1;
		for (let dy = -reach; dy <= reach; dy++) {
			for (let dx = -reach; dx <= reach; dx++) {
				const px = Math.floor(cx) + dx - cx;
				const py = Math.floor(cy) + dy - cy;
				// How far out toward its nearest side (1 on the edge).
				let d = 0;
				for (const [nx, ny, r] of faces) d = Math.max(d, (px * nx + py * ny) / r);
				if (d >= 1) continue;
				// (Broken through, its face is flat, with a narrow bevel to its edge.)
				const h = 0.5 + 0.5 * Math.min(1, (1 - d) * 4);
				const x = (((Math.floor(cx) + dx) % size) + size) % size;
				const y = (((Math.floor(cy) + dy) % size) + size) % size;
				const k = y * size + x;
				if (h > (height[k] as number)) {
					height[k] = h;
					shade[k] = tone;
				}
			}
		}
	}
	const bytes = new Uint8Array(size * size * 4);
	const to = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
	// (The noises stretched to fill 0..1: smooth noise bunches up round the middle.)
	const spread = (v: number) => 0.5 + (v - 0.5) * 2.2;
	for (let i = 0; i < size * size; i++) {
		bytes[i * 4] = to(spread(r[i] as number));
		bytes[i * 4 + 1] = to(spread(g[i] as number));
		bytes[i * 4 + 2] = to(height[i] as number);
		bytes[i * 4 + 3] = to(shade[i] as number);
	}
	return [{ width: size, height: size, texels: bytes }];
}

/** Size of the fracture map's tile, in texels. */
export const WALL_FRACTURE_SIZE = 256;

/**
 * The relief of broken concrete, as slopes (it tiles): concrete breaks in
 * chips, conchoidal and flat, and each chip has smaller ones broken off it.
 * Two sizes of them, each a cell of a jittered grid's Voronoi pattern (a
 * point belongs to the chip whose middle is nearest), each flat at a slant
 * of its own, so the relief is planes meeting at sharp edges, never smooth
 * bumps. R and G are the slope along and up (0.5 is flat, ±`FRACTURE_SLOPE`
 * at the ends), B how far in a point is from a chip's edge (the crevice
 * between two chips is 0), A each big chip's own shade.
 */
export function paintWallFracture(): Picture[] {
	const size = WALL_FRACTURE_SIZE;
	const rand = dice(9091);
	const level = (cells: number, tilt: number) => {
		const seeds = new Float32Array(cells * cells * 5);
		for (let k = 0; k < cells * cells; k++) {
			seeds[k * 5] = 0.15 + 0.7 * rand();
			seeds[k * 5 + 1] = 0.15 + 0.7 * rand();
			// (Its slant: any way, mostly gentle, some steep.)
			const a = rand() * Math.PI * 2;
			const m = tilt * (0.25 + 0.75 * rand() ** 1.5);
			seeds[k * 5 + 2] = Math.cos(a) * m;
			seeds[k * 5 + 3] = Math.sin(a) * m;
			seeds[k * 5 + 4] = rand();
		}
		return { cells, seeds };
	};
	const big = level(7, 0.3);
	const small = level(19, 0.3);
	/** The nearest chip's number, and how far the point is from its edge (texels). */
	const nearest = (l: { cells: number; seeds: Float32Array }, x: number, y: number): [number, number] => {
		const per = size / l.cells;
		const ci = Math.floor(x / per);
		const cj = Math.floor(y / per);
		let best = -1;
		let d1 = Number.POSITIVE_INFINITY;
		let bx = 0;
		let by = 0;
		const near: [number, number][] = [];
		for (let dj = -1; dj <= 1; dj++) {
			for (let di = -1; di <= 1; di++) {
				const i = ci + di;
				const j = cj + dj;
				const k = (((j % l.cells) + l.cells) % l.cells) * l.cells + (((i % l.cells) + l.cells) % l.cells);
				const sx = (i + (l.seeds[k * 5] as number)) * per;
				const sy = (j + (l.seeds[k * 5 + 1] as number)) * per;
				near.push([sx, sy]);
				const d = (x - sx) ** 2 + (y - sy) ** 2;
				if (d < d1) {
					d1 = d;
					best = k;
					bx = sx;
					by = sy;
				}
			}
		}
		// (How far to the line halfway to each other chip's middle: the nearest of those is its edge.)
		let edge = Number.POSITIVE_INFINITY;
		for (const [sx, sy] of near) {
			if (sx === bx && sy === by) continue;
			const ex = sx - bx;
			const ey = sy - by;
			const len = Math.hypot(ex, ey);
			edge = Math.min(edge, ((sx + bx) / 2 - x) * (ex / len) + ((sy + by) / 2 - y) * (ey / len));
		}
		return [best, edge];
	};
	const bytes = new Uint8Array(size * size * 4);
	const to = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const [b, eb] = nearest(big, x + 0.5, y + 0.5);
			const [s, es] = nearest(small, x + 0.5, y + 0.5);
			// (The small chips broken off the big ones only here and there: some big ones are whole.)
			const chipped = (big.seeds[b * 5 + 4] as number) > 0.3 ? 1 : 0.35;
			const gx = (big.seeds[b * 5 + 2] as number) + chipped * (small.seeds[s * 5 + 2] as number);
			const gy = (big.seeds[b * 5 + 3] as number) + chipped * (small.seeds[s * 5 + 3] as number);
			const i = (y * size + x) * 4;
			bytes[i] = to(0.5 + (0.5 * gx) / FRACTURE_SLOPE);
			bytes[i + 1] = to(0.5 + (0.5 * gy) / FRACTURE_SLOPE);
			bytes[i + 2] = to(Math.min(eb / 3, 0.35 + (0.65 * es * chipped) / 2.5 + (1 - chipped) * 0.65));
			bytes[i + 3] = to(big.seeds[b * 5 + 4] as number);
		}
	}
	return [{ width: size, height: size, texels: bytes }];
}

/** The steepest slope the fracture map holds, each way. */
export const FRACTURE_SLOPE = 1.25;
