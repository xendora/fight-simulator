import {
	cameraViewMatrix,
	float,
	materialColor,
	mix,
	normalGeometry,
	normalLocal,
	normalView,
	normalWorld,
	positionGeometry,
	positionLocal,
	positionView,
	positionWorld,
	step,
	texture,
	transformNormalToView,
	uniform,
	uv,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";

/**
 * What things are made of, for physically based materials: tiling maps of
 * relief and wear for each kind of surface, made in code (seeded noise and
 * patterns, never a picture), and the shader nodes that lay them onto a
 * material.
 *
 * A surface is two maps, each a tile that repeats without a seam:
 * - a normal map (the relief, from a height field), and
 * - a detail map: R cavity (1 open, 0 in a crack or pit), G roughness
 *   (0..1 within the material's own range), B colour variation (0.5 is
 *   the material's colour), A height.
 *
 * Each is baked the first time it's asked for and kept (a few tens of
 * milliseconds each, before any fight), so nothing is made mid-fight.
 */

export type SurfaceKind =
	| "asphalt"
	| "concrete"
	| "brick"
	| "plaster"
	| "paint"
	| "rust"
	| "rubber"
	| "cloth"
	| "leather"
	| "plate"
	| "wood"
	| "granite"
	| "weave"
	| "rib"
	| "scale"
	| "grip"
	| "denim"
	| "knit"
	| "wool"
	| "skin"
	| "hair";

export const SURFACE_KINDS: readonly SurfaceKind[] = [
	"asphalt",
	"concrete",
	"brick",
	"plaster",
	"paint",
	"rust",
	"rubber",
	"cloth",
	"leather",
	"plate",
	"wood",
	"granite",
	"weave",
	"rib",
	"scale",
	"grip",
	"denim",
	"knit",
	"wool",
	"skin",
	"hair",
];

/** The side of a tile, in texels. */
export const TILE = 512;

/** A baked surface: its fields, a value per texel, each 0..1. */
export interface SurfaceFields {
	size: number;
	height: Float32Array;
	cavity: Float32Array;
	roughness: Float32Array;
	variation: Float32Array;
	/** How strongly the height turns into relief (normal map slope per unit height per texel). */
	relief: number;
}

/** Seeded numbers (the same tile every visit). */
function dice(seed: number): () => number {
	let s = seed % 2147483647;
	if (s <= 0) s += 2147483646;
	return () => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};
}

/**
 * Smooth value noise that wraps round the tile: `cells` lattice cells
 * across, so it repeats without a seam. Returns a field of `size`².
 */
function tiledNoise(size: number, cells: number, rand: () => number): Float32Array {
	const lattice = new Float32Array(cells * cells);
	for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
	const out = new Float32Array(size * size);
	const at = (x: number, y: number) => lattice[(y % cells) * cells + (x % cells)] as number;
	for (let y = 0; y < size; y++) {
		const fy = (y / size) * cells;
		const iy = Math.floor(fy);
		const ty = fy - iy;
		const sy = ty * ty * (3 - 2 * ty);
		for (let x = 0; x < size; x++) {
			const fx = (x / size) * cells;
			const ix = Math.floor(fx);
			const tx = fx - ix;
			const sx = tx * tx * (3 - 2 * tx);
			const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
			const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
			out[y * size + x] = a + (b - a) * sy;
		}
	}
	return out;
}

/** Octaves of tiled noise, from `cells` across up, each half as strong: 0..1. */
function fractal(size: number, cells: number, octaves: number, rand: () => number, falloff = 0.5): Float32Array {
	const out = new Float32Array(size * size);
	let amp = 1;
	let total = 0;
	for (let o = 0; o < octaves; o++) {
		const n = tiledNoise(size, cells << o, rand);
		for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) + (n[i] as number) * amp;
		total += amp;
		amp *= falloff;
	}
	for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) / total;
	return out;
}

/** Round pits or stones scattered over the tile (wrapping): their depth at each texel, 0..1. */
function speckle(size: number, count: number, radius: [number, number], rand: () => number): Float32Array {
	const out = new Float32Array(size * size);
	for (let k = 0; k < count; k++) {
		const cx = rand() * size;
		const cy = rand() * size;
		const r = radius[0] + rand() * (radius[1] - radius[0]);
		const depth = 0.5 + 0.5 * rand();
		const reach = Math.ceil(r);
		for (let dy = -reach; dy <= reach; dy++) {
			for (let dx = -reach; dx <= reach; dx++) {
				const d = Math.hypot(dx, dy) / r;
				if (d >= 1) continue;
				const x = (((Math.floor(cx) + dx) % size) + size) % size;
				const y = (((Math.floor(cy) + dy) % size) + size) % size;
				const i = y * size + x;
				out[i] = Math.max(out[i] as number, depth * (1 - d * d));
			}
		}
	}
	return out;
}

/** Thin wandering lines (scratches, cracks), wrapping: their depth at each texel. */
function scratches(size: number, count: number, length: [number, number], width: number, rand: () => number) {
	const out = new Float32Array(size * size);
	for (let k = 0; k < count; k++) {
		let x = rand() * size;
		let y = rand() * size;
		let a = rand() * Math.PI * 2;
		const steps = Math.floor(length[0] + rand() * (length[1] - length[0]));
		const depth = 0.4 + 0.6 * rand();
		for (let s = 0; s < steps; s++) {
			a += (rand() - 0.5) * 0.25;
			x += Math.cos(a);
			y += Math.sin(a);
			for (let w = -width; w <= width; w++) {
				const px = (((Math.round(x - Math.sin(a) * w) % size) + size) % size) as number;
				const py = (((Math.round(y + Math.cos(a) * w) % size) + size) % size) as number;
				const i = py * size + px;
				out[i] = Math.max(out[i] as number, depth * (1 - Math.abs(w) / (width + 1)));
			}
		}
	}
	return out;
}

/** Noise along one way only, wrapping: `cells` lattice cells across the tile, as many values as `size`. */
function strand(size: number, cells: number, rand: () => number): Float32Array {
	return tiledNoise(size, cells, rand).slice(0, size);
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Bake one kind of surface's fields (pure: arrays only, so it can be tested without a renderer). */
export function bakeSurface(kind: SurfaceKind, size = TILE): SurfaceFields {
	const seed = 1 + SURFACE_KINDS.indexOf(kind) * 7919;
	const rand = dice(seed);
	const n = size * size;
	const height = new Float32Array(n);
	const cavity = new Float32Array(n).fill(1);
	const roughness = new Float32Array(n);
	const variation = new Float32Array(n);
	let relief = 3;
	const fill = (f: (i: number) => [number, number, number, number]) => {
		for (let i = 0; i < n; i++) {
			const [h, c, r, v] = f(i);
			height[i] = clamp01(h);
			cavity[i] = clamp01(c);
			roughness[i] = clamp01(r);
			variation[i] = clamp01(v);
		}
	};
	const at = (field: Float32Array, i: number) => field[i] as number;
	switch (kind) {
		case "asphalt": {
			// Fine grain of stones in tar, a few pits, and broad patches of wear (smoother, paler).
			const grain = fractal(size, 64, 3, rand);
			const stones = speckle(size, 2600, [1.2, 3.2], rand);
			const wear = fractal(size, 4, 3, rand);
			const pits = speckle(size, 120, [2, 5], rand);
			relief = 4;
			fill((i) => [
				0.5 + 0.35 * at(stones, i) + 0.2 * (at(grain, i) - 0.5) - 0.5 * at(pits, i),
				1 - 0.75 * at(pits, i) - 0.2 * (1 - at(stones, i)) * at(grain, i),
				0.65 + 0.3 * at(grain, i) - 0.3 * at(wear, i) + 0.15 * at(pits, i),
				0.5 + 0.18 * (at(wear, i) - 0.5) + 0.12 * at(stones, i) - 0.2 * at(pits, i),
			]);
			break;
		}
		case "concrete": {
			// Cast concrete: blotchy, with air holes, and fine sand.
			const blotch = fractal(size, 6, 4, rand);
			const sand = fractal(size, 96, 2, rand);
			const holes = speckle(size, 700, [0.8, 2.6], rand);
			relief = 3;
			fill((i) => [
				0.5 + 0.1 * (at(blotch, i) - 0.5) + 0.15 * (at(sand, i) - 0.5) - 0.6 * at(holes, i),
				1 - 0.8 * at(holes, i),
				0.7 + 0.25 * (at(blotch, i) - 0.5) + 0.2 * at(holes, i),
				0.5 + 0.22 * (at(blotch, i) - 0.5) + 0.06 * (at(sand, i) - 0.5) - 0.15 * at(holes, i),
			]);
			break;
		}
		case "brick": {
			// The face of fired clay: pitted and sandy (the courses themselves are laid out by the wall).
			const grain = fractal(size, 48, 3, rand);
			const pits = speckle(size, 1400, [0.8, 2.2], rand);
			const fire = fractal(size, 5, 3, rand);
			relief = 3.5;
			fill((i) => [
				0.5 + 0.25 * (at(grain, i) - 0.5) - 0.5 * at(pits, i),
				1 - 0.6 * at(pits, i),
				0.75 + 0.2 * at(grain, i),
				0.5 + 0.3 * (at(fire, i) - 0.5) + 0.08 * (at(grain, i) - 0.5),
			]);
			break;
		}
		case "plaster": {
			// Trowelled render: gentle swells, a fine float finish, a few hairline cracks.
			const swell = fractal(size, 5, 4, rand);
			const fine = fractal(size, 128, 2, rand);
			const cracks = scratches(size, 14, [60, 180], 0, rand);
			relief = 2;
			fill((i) => [
				0.5 + 0.2 * (at(swell, i) - 0.5) + 0.1 * (at(fine, i) - 0.5) - 0.4 * at(cracks, i),
				1 - 0.7 * at(cracks, i),
				0.7 + 0.2 * (at(fine, i) - 0.5),
				0.5 + 0.2 * (at(swell, i) - 0.5) - 0.15 * at(cracks, i),
			]);
			break;
		}
		case "paint": {
			// Painted metal: smooth, with scratches and a few chips down to dull primer.
			const orange = fractal(size, 32, 2, rand);
			const scratch = scratches(size, 90, [20, 90], 0, rand);
			const chips = speckle(size, 60, [2, 6], rand);
			const dirt = fractal(size, 4, 3, rand);
			relief = 1.5;
			fill((i) => [
				0.5 + 0.04 * (at(orange, i) - 0.5) - 0.3 * at(scratch, i) - 0.4 * at(chips, i),
				1 - 0.3 * at(scratch, i) - 0.5 * at(chips, i),
				0.15 + 0.25 * at(dirt, i) + 0.5 * at(scratch, i) + 0.7 * at(chips, i),
				0.5 + 0.08 * (at(dirt, i) - 0.5) - 0.25 * at(chips, i) + 0.1 * at(scratch, i),
			]);
			break;
		}
		case "rust": {
			// Rusted iron: flaking, crusted, rough throughout.
			const crust = fractal(size, 12, 5, rand, 0.6);
			const flakes = speckle(size, 400, [1.5, 5], rand);
			relief = 4;
			fill((i) => [
				0.5 + 0.4 * (at(crust, i) - 0.5) + 0.25 * at(flakes, i),
				1 - 0.4 * (1 - at(crust, i)),
				0.75 + 0.25 * at(crust, i),
				0.5 + 0.35 * (at(crust, i) - 0.5) + 0.1 * at(flakes, i),
			]);
			break;
		}
		case "rubber": {
			// Moulded rubber: a fine matte grain.
			const grain = fractal(size, 80, 2, rand);
			const wear = fractal(size, 6, 2, rand);
			relief = 1.5;
			fill((i) => [
				0.5 + 0.2 * (at(grain, i) - 0.5),
				1,
				0.8 + 0.15 * (at(grain, i) - 0.5) - 0.2 * (at(wear, i) - 0.5),
				0.5 + 0.1 * (at(wear, i) - 0.5),
			]);
			break;
		}
		case "cloth": {
			// A tight weave: threads over and under, with a little unevenness.
			const threads = 64;
			const slub = fractal(size, 16, 2, rand);
			relief = 1.1;
			fill((i) => {
				const x = (i % size) / size;
				const y = Math.floor(i / size) / size;
				const wx = Math.sin(x * threads * Math.PI * 2);
				const wy = Math.sin(y * threads * Math.PI * 2);
				// Over one way in one cell, the other way in the next.
				const over = (Math.floor(x * threads) + Math.floor(y * threads)) % 2 === 0;
				const h = over ? 0.5 + 0.35 * Math.abs(wy) : 0.5 + 0.35 * Math.abs(wx);
				return [
					h + 0.08 * (at(slub, i) - 0.5),
					0.75 + 0.25 * h,
					0.85 + 0.1 * (at(slub, i) - 0.5),
					0.5 + 0.1 * (h - 0.5) + 0.08 * (at(slub, i) - 0.5),
				];
			});
			break;
		}
		case "leather": {
			// Pebbled hide: cells, creases, worn smoother on the high points.
			const cells = speckle(size, 3800, [2.5, 4.5], rand);
			const crease = scratches(size, 30, [40, 140], 0, rand);
			const wear = fractal(size, 6, 3, rand);
			relief = 2.5;
			fill((i) => [
				0.45 + 0.4 * at(cells, i) - 0.35 * at(crease, i),
				1 - 0.5 * at(crease, i) - 0.3 * (1 - at(cells, i)),
				0.55 + 0.2 * (1 - at(cells, i)) - 0.25 * (at(wear, i) - 0.5),
				0.5 + 0.15 * (at(wear, i) - 0.5) - 0.12 * at(crease, i),
			]);
			break;
		}
		case "plate": {
			// Armour plate: smooth, with a panel line round each tile, and fine scuffs.
			const scuffs = scratches(size, 70, [15, 60], 0, rand);
			const mottle = fractal(size, 8, 3, rand);
			relief = 2.5;
			fill((i) => {
				const x = (i % size) / size;
				const y = Math.floor(i / size) / size;
				// Two panels a tile each way, a groove round each (the grooves a quarter in, so none lies on the tile's edge).
				const px = (x * 2 + 0.5) % 1;
				const py = (y * 2 + 0.5) % 1;
				const fromGroove = Math.min(Math.min(px, 1 - px), Math.min(py, 1 - py)) / 2;
				const groove = Math.max(0, 1 - (fromGroove * size) / 1.5);
				return [
					0.6 - 0.5 * groove - 0.15 * at(scuffs, i),
					1 - 0.8 * groove - 0.2 * at(scuffs, i),
					0.25 + 0.2 * at(mottle, i) + 0.4 * at(scuffs, i),
					0.5 + 0.12 * (at(mottle, i) - 0.5) + 0.1 * at(scuffs, i) - 0.2 * groove,
				];
			});
			break;
		}
		case "wood": {
			// Weathered planks' grain: long fibres along the tile, knots, and checks.
			const fibre = fractal(size, 8, 4, rand);
			const knots = speckle(size, 8, [6, 14], rand);
			relief = 1.3;
			fill((i) => {
				const x = (i % size) / size;
				const y = Math.floor(i / size) / size;
				const lines = Math.sin((x * 46 + at(fibre, i) * 6 + Math.sin(y * Math.PI * 2) * 0.4) * Math.PI * 2);
				return [
					0.5 + 0.07 * lines + 0.12 * (at(fibre, i) - 0.5) + 0.2 * at(knots, i),
					1 - 0.25 * (lines < -0.7 ? 1 : 0) - 0.3 * at(knots, i),
					0.75 + 0.08 * lines,
					0.5 + 0.05 * lines - 0.18 * at(knots, i) + 0.14 * (at(fibre, i) - 0.5),
				];
			});
			break;
		}
		case "granite": {
			// Dressed granite (setts, kerbs): a salt and pepper of crystals, dark mica and pale feldspar and quartz
			// in a grey ground, a little proud or pitted, the quartz glinting; over a hewn, uneven face.
			const hewn = fractal(size, 6, 4, rand, 0.55);
			const grain = fractal(size, 80, 2, rand);
			const dark = speckle(size, 5200, [0.9, 2.4], rand);
			const pale = speckle(size, 3800, [1.1, 3], rand);
			const glint = speckle(size, 1600, [0.6, 1.4], rand);
			const pits = speckle(size, 260, [1, 2.6], rand);
			relief = 3.2;
			fill((i) => [
				0.5 + 0.32 * (at(hewn, i) - 0.5) + 0.08 * (at(grain, i) - 0.5) + 0.12 * at(pale, i) - 0.35 * at(pits, i),
				1 - 0.7 * at(pits, i) - 0.25 * at(dark, i),
				0.72 + 0.2 * (at(grain, i) - 0.5) - 0.45 * at(glint, i) + 0.2 * at(pits, i),
				0.5 + 0.42 * at(pale, i) - 0.48 * at(dark, i) + 0.12 * (at(grain, i) - 0.5) + 0.08 * (at(hewn, i) - 0.5),
			]);
			break;
		}
		case "weave": {
			// A technical suit fabric: a fine plain weave with a ripstop grid of heavier threads every sixth, the grid a
			// little glossier (nylon), and the odd slub.
			const threads = 96;
			const slub = fractal(size, 12, 3, rand);
			const fuzz = fractal(size, 128, 1, rand);
			relief = 1.2;
			fill((i) => {
				const x = (i % size) / size;
				const y = Math.floor(i / size) / size;
				const wx = Math.abs(Math.sin(x * threads * Math.PI));
				const wy = Math.abs(Math.sin(y * threads * Math.PI));
				const over = (Math.floor(x * threads) + Math.floor(y * threads)) % 2 === 0;
				const h = over ? wy : wx;
				// (The grid: every sixth thread each way, doubled; none on the tile's edge.)
				const gx = Math.max(0, 1 - Math.abs((((x * threads) / 6) % 1) - 0.5) * 12);
				const gy = Math.max(0, 1 - Math.abs((((y * threads) / 6) % 1) - 0.5) * 12);
				const grid = Math.max(gx, gy);
				return [
					0.42 + 0.3 * h + 0.1 * grid + 0.06 * (at(slub, i) - 0.5) + 0.04 * (at(fuzz, i) - 0.5),
					0.78 + 0.22 * h,
					0.78 + 0.12 * (at(fuzz, i) - 0.5) - 0.12 * grid,
					0.5 + 0.06 * (h - 0.5) + 0.025 * grid + 0.1 * (at(slub, i) - 0.5),
				];
			});
			break;
		}
		case "rib": {
			// A ribbed stretch panel: ribs running up the tile (along a limb, laid by its texture coordinates), each a
			// rounded cord with a fine knit on it.
			const ribs = 32;
			const knit = fractal(size, 128, 2, rand);
			const slub = fractal(size, 8, 2, rand);
			relief = 2.2;
			fill((i) => {
				const x = (i % size) / size;
				const y = Math.floor(i / size) / size;
				const cord = Math.abs(Math.sin(x * ribs * Math.PI));
				const loops = Math.abs(Math.sin(y * 160 * Math.PI + x * ribs * Math.PI * 0.5));
				const h = cord ** 0.6 * (0.85 + 0.15 * loops);
				return [
					0.25 + 0.6 * h + 0.06 * (at(knit, i) - 0.5),
					0.55 + 0.45 * cord,
					0.82 + 0.1 * (at(knit, i) - 0.5) - 0.12 * h,
					0.5 + 0.12 * (h - 0.5) + 0.06 * (at(slub, i) - 0.5),
				];
			});
			break;
		}
		case "scale": {
			// Moulded armour: raised hexagonal cells with bevelled edges in a groove, each cell a touch domed and its own
			// shade, scuffed. (The lattice is squashed a little up and down so a whole number of rows fits the tile.)
			const cols = 8;
			const rows = 10;
			const shade = new Float32Array(cols * rows);
			for (let k = 0; k < shade.length; k++) shade[k] = rand();
			const scuffs = scratches(size, 60, [10, 40], 0, rand);
			const grain = fractal(size, 64, 2, rand);
			relief = 3;
			fill((i) => {
				const x = ((i % size) + 0.5) / size;
				const y = (Math.floor(i / size) + 0.5) / size;
				let d1 = 9;
				let d2 = 9;
				let near = 0;
				const fy = y * rows;
				const jy = Math.floor(fy);
				for (let dj = -1; dj <= 1; dj++) {
					const j = jy + dj;
					const shift = (((j % rows) + rows) % rows) % 2 === 0 ? 0 : 0.5;
					const fx = x * cols - shift;
					const ix = Math.floor(fx);
					for (let di = -1; di <= 1; di++) {
						const k = ix + di;
						const px = (k + 0.5 + shift) / cols;
						const py = (j + 0.5) / rows;
						// (Distances in the tile, cells about as wide as they're tall.)
						const d = Math.hypot((x - px) * cols, ((y - py) * rows * 0.866 * cols) / rows / 0.866);
						if (d < d1) {
							d2 = d1;
							d1 = d;
							near = ((((j % rows) + rows) % rows) * cols + (((k % cols) + cols) % cols)) as number;
						} else if (d < d2) d2 = d;
					}
				}
				const edge = (d2 - d1) / 2;
				const bevel = Math.min(1, edge / 0.09);
				const dome = 1 - 0.25 * d1;
				return [
					0.15 + 0.6 * bevel * dome + 0.04 * (at(grain, i) - 0.5) - 0.12 * at(scuffs, i),
					1 - 0.85 * (1 - Math.min(1, edge / 0.035)),
					0.3 + 0.15 * at(grain, i) + 0.45 * at(scuffs, i) + 0.2 * (1 - bevel),
					0.5 + 0.16 * ((shade[near] as number) - 0.5) + 0.1 * at(scuffs, i) - 0.15 * (1 - bevel),
				];
			});
			break;
		}
		case "grip": {
			// Rubberised grip: a knurl of raised diamonds (two sets of grooves crossing), matte, worn smoother on top.
			const n = 28;
			const grain = fractal(size, 96, 2, rand);
			const wear = fractal(size, 5, 2, rand);
			relief = 2.4;
			fill((i) => {
				const x = (i % size) / size;
				const y = Math.floor(i / size) / size;
				const a = Math.abs(Math.sin((x + y) * n * Math.PI));
				const b = Math.abs(Math.sin((x - y) * n * Math.PI));
				const h = Math.min(a, b) ** 0.5;
				return [
					0.2 + 0.65 * h + 0.06 * (at(grain, i) - 0.5),
					0.45 + 0.55 * Math.min(1, h * 1.5),
					0.85 + 0.1 * (at(grain, i) - 0.5) - 0.25 * h * at(wear, i),
					0.5 + 0.06 * (at(wear, i) - 0.5) + 0.05 * h,
				];
			});
			break;
		}
		case "denim": {
			// A 3/1 twill: ridges of indigo warp running up across the tile, the white weft showing in the grooves
			// between them, and slubs: threads thicker or paler for a stretch, down the warp.
			const threads = 56;
			const slub = strand(size, 48, rand);
			const pale = strand(size, 20, rand);
			const nap = fractal(size, 24, 2, rand);
			relief = 1.4;
			fill((i) => {
				const x = (i % size) / size;
				const y = Math.floor(i / size) / size;
				const t = (x + y) * threads;
				const f = t - Math.floor(t);
				// (Over three, under one: high for most of the repeat, a narrow groove.)
				const ridge = f < 0.75 ? Math.sin((f / 0.75) * Math.PI) : 0;
				const sx = i % size;
				return [
					0.3 + 0.55 * ridge + 0.1 * ((slub[sx] as number) - 0.5),
					0.7 + 0.3 * ridge,
					0.8 + 0.12 * (at(nap, i) - 0.5),
					0.5 - 0.2 * (ridge - 0.5) + 0.25 * ((pale[sx] as number) - 0.5) + 0.08 * (at(nap, i) - 0.5),
				];
			});
			break;
		}
		case "knit": {
			// Stockinette: columns of V-shaped stitches, two leaning legs each, and a little fuzz.
			const cols = 18;
			const rows = 24;
			const fuzz = fractal(size, 64, 2, rand);
			const yarn = fractal(size, 8, 2, rand);
			relief = 1.8;
			const leg = (fx: number, fy: number, cx: number, lean: number) => {
				const dx = (fx - cx - (fy - 0.5) * lean) / 0.17;
				const dy = (fy - 0.5) / 0.5;
				return Math.max(0, 1 - dx * dx - dy * dy);
			};
			fill((i) => {
				const x = ((i % size) / size) * cols;
				const y = (Math.floor(i / size) / size) * rows;
				const fx = x - Math.floor(x);
				const fy = y - Math.floor(y);
				const h = Math.max(leg(fx, fy, 0.3, 0.3), leg(fx, fy, 0.7, -0.3));
				return [
					0.2 + 0.65 * Math.sqrt(h) + 0.08 * (at(fuzz, i) - 0.5),
					0.45 + 0.55 * Math.sqrt(h),
					0.85 + 0.1 * (at(fuzz, i) - 0.5),
					0.5 + 0.2 * (Math.sqrt(h) - 0.5) + 0.1 * (at(yarn, i) - 0.5),
				];
			});
			break;
		}
		case "wool": {
			// Felted wool cloth: a fine fuzz of fibres over soft lumps, and flecks of other colours (a tweed's).
			const fibre = fractal(size, 96, 2, rand);
			const lumps = fractal(size, 12, 3, rand);
			const flecks = speckle(size, 900, [0.6, 1.4], rand);
			const dark = speckle(size, 700, [0.6, 1.3], rand);
			relief = 1.3;
			fill((i) => [
				0.5 + 0.35 * (at(fibre, i) - 0.5) + 0.25 * (at(lumps, i) - 0.5),
				0.85 + 0.15 * at(fibre, i),
				0.9 + 0.1 * (at(fibre, i) - 0.5),
				0.5 + 0.12 * (at(lumps, i) - 0.5) + 0.25 * at(flecks, i) - 0.22 * at(dark, i),
			]);
			break;
		}
		case "skin": {
			// Skin: fine pores, the finest lines, and blotches of a little more or less colour.
			const pores = speckle(size, 1800, [0.5, 1.1], rand);
			const fine = fractal(size, 64, 2, rand);
			const blotch = fractal(size, 5, 3, rand);
			relief = 1;
			fill((i) => [
				0.55 + 0.2 * (at(fine, i) - 0.5) - 0.4 * at(pores, i),
				1 - 0.5 * at(pores, i),
				0.45 + 0.3 * (at(fine, i) - 0.5) + 0.25 * at(pores, i),
				0.5 + 0.28 * (at(blotch, i) - 0.5) + 0.05 * (at(fine, i) - 0.5),
			]);
			break;
		}
		case "hair": {
			// Hair: strands down the tile (up and down it), each its own shade, wandering a little sideways; the
			// strands catch the light, between them it's dull.
			const fine = strand(size, 128, rand);
			const coarse = strand(size, 32, rand);
			const wander = fractal(size, 4, 2, rand);
			relief = 2;
			fill((i) => {
				const x = i % size;
				const sx = (((x + Math.round((at(wander, i) - 0.5) * 24)) % size) + size) % size;
				const s = 0.6 * (fine[sx] as number) + 0.4 * (coarse[sx] as number);
				return [0.15 + 0.75 * s, 0.55 + 0.45 * s, 0.75 - 0.5 * s, 0.5 + 0.45 * (s - 0.5)];
			});
			break;
		}
	}
	return { size, height, cavity, roughness, variation, relief };
}

/**
 * A tangent-space normal map (RGBA bytes) from a height field that wraps. The field's first row is the bottom of
 * the texture (v = 0), as a data texture's is: x leans along +u, y along +v, each away from where it's higher.
 */
export function normalsFromHeight(height: Float32Array, size: number, relief: number): Uint8Array {
	const out = new Uint8Array(size * size * 4);
	const h = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)] as number;
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			// (Sobel, so it's smooth: how much higher the next column is than the last, and the next row than the last.)
			const dx =
				h(x + 1, y - 1) + 2 * h(x + 1, y) + h(x + 1, y + 1) - h(x - 1, y - 1) - 2 * h(x - 1, y) - h(x - 1, y + 1);
			const dy =
				h(x - 1, y + 1) + 2 * h(x, y + 1) + h(x + 1, y + 1) - h(x - 1, y - 1) - 2 * h(x, y - 1) - h(x + 1, y - 1);
			// (Sobel's weights sum to 8: per texel, the slope is an eighth of it.)
			const nx = (-dx / 8) * relief * (size / 64);
			const ny = (-dy / 8) * relief * (size / 64);
			const l = Math.hypot(nx, ny, 1);
			const i = (y * size + x) * 4;
			out[i] = Math.round((nx / l / 2 + 0.5) * 255);
			out[i + 1] = Math.round((ny / l / 2 + 0.5) * 255);
			out[i + 2] = Math.round((1 / l / 2 + 0.5) * 255);
			out[i + 3] = 255;
		}
	}
	return out;
}

/** The detail map's bytes: cavity, roughness, variation, height. */
export function detailBytes(f: SurfaceFields): Uint8Array {
	const n = f.size * f.size;
	const out = new Uint8Array(n * 4);
	for (let i = 0; i < n; i++) {
		out[i * 4] = Math.round((f.cavity[i] as number) * 255);
		out[i * 4 + 1] = Math.round((f.roughness[i] as number) * 255);
		out[i * 4 + 2] = Math.round((f.variation[i] as number) * 255);
		out[i * 4 + 3] = Math.round((f.height[i] as number) * 255);
	}
	return out;
}

export interface Surface {
	normal: THREE.DataTexture;
	detail: THREE.DataTexture;
}

const baked = new Map<SurfaceKind, Surface>();

function dataTexture(bytes: Uint8Array, size: number): THREE.DataTexture {
	const t = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = 8;
	t.colorSpace = THREE.NoColorSpace;
	t.needsUpdate = true;
	return t;
}

/** A kind of surface's maps, baked the first time they're asked for. */
export function surface(kind: SurfaceKind): Surface {
	const made = baked.get(kind);
	if (made) return made;
	const f = bakeSurface(kind);
	const s = {
		normal: dataTexture(normalsFromHeight(f.height, f.size, f.relief), f.size),
		detail: dataTexture(detailBytes(f), f.size),
	};
	baked.set(kind, s);
	return s;
}

/** How a surface's maps are laid onto a material. */
export interface SurfaceOptions {
	/**
	 * How the tile is laid: `world` by where each point is in the world (so
	 * it runs on unbroken across neighbouring objects: walls, the ground),
	 * `local` by where it is on the object (so it moves and turns with it:
	 * cars), `object` the same for things drawn many to a mesh (street props:
	 * by where the point is on the shape as made, which three.js has already
	 * moved to each one's place by the time the material sees `local`), or
	 * `uv` by the mesh's own texture coordinates (rounded bodies: heroes,
	 * capes).
	 */
	mapping: "world" | "local" | "object" | "uv";
	/** Metres a tile covers (for `uv`: tiles across the mesh's 0..1). */
	tile: number;
	/** How strong the relief is (1: as baked). A number, or a node where it changes as the fight goes. */
	relief?: number | THREE.Node<"float">;
	/** The material's roughness at the map's smoothest and roughest. */
	roughness: [number, number];
	/** How far the colour varies over the tile (0: not at all), and how dark cracks and pits are (0: not at all). */
	variation?: number;
	cavity?: number;
	/** Break up the tiling with a second, much larger sample of the colour variation (worth it on big flat things). */
	macro?: boolean;
}

/** The nodes that lay a surface onto a material: a colour multiplier, a roughness and a (view-space) normal. */
type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;
type V3 = THREE.Node<"vec3">;
type V4 = THREE.Node<"vec4">;

export interface SurfaceNodes {
	color: F;
	roughness: F;
	normal: V3;
	/** The detail map's sample (cavity, roughness, variation, height), for anything else to use. */
	detail: V4;
}

/**
 * Where a point is on its tile, by the face's main axis (world or object
 * space), with the tangent frame that goes with it: right-handed, so the
 * relief is lit from the side the light is on.
 */
function projected(space: "world" | "local" | "object", tile: THREE.Node<"float">) {
	const p = space === "world" ? positionWorld : space === "object" ? positionGeometry : positionLocal;
	const n = space === "world" ? normalWorld : space === "object" ? normalGeometry : normalLocal;
	const a = n.abs();
	const sign = (v: typeof a.x) => step(0, v).mul(2).sub(1);
	const onX = step(a.y, a.x).mul(step(a.z, a.x));
	const onY = float(1).sub(onX).mul(step(a.x, a.y)).mul(step(a.z, a.y));
	const onZ = float(1).sub(onX).sub(onY);
	const sx = sign(n.x);
	const sy = sign(n.y);
	const sz = sign(n.z);
	const u = onX
		.mul(sx.negate().mul(p.z))
		.add(onY.mul(p.x))
		.add(onZ.mul(sz.mul(p.x)));
	const v = onX
		.mul(p.y)
		.add(onY.mul(sy.negate().mul(p.z)))
		.add(onZ.mul(p.y));
	const t = vec3(onY.add(onZ.mul(sz)), float(0), onX.mul(sx.negate()));
	const b = vec3(float(0), onX.add(onZ), onY.mul(sy.negate()));
	return { uv: vec2(u, v).div(tile), t, b, n };
}

/** The nodes for laying `kind` onto a material (see `applySurface`). */
export function surfaceNodes(kind: SurfaceKind, o: SurfaceOptions): SurfaceNodes {
	const s = surface(kind);
	const relief = typeof o.relief === "object" ? o.relief : uniform(o.relief ?? 1);
	const varies = uniform(o.variation ?? 0.35);
	const cavities = uniform(o.cavity ?? 0.5);
	// (Sizes and ranges are uniforms, not numbers in the code: materials that differ only in them, or only in
	// which kind of surface, are then one shader program, which matters for how long the game takes to start.)
	const tile = uniform(o.tile);
	const rough0 = uniform(o.roughness[0]);
	const rough1 = uniform(o.roughness[1]);
	let coord: V2;
	let tangentNormal: V3;
	let viewNormal: V3;
	const sampled = (c: V2): V3 => texture(s.normal, c).xyz.mul(2).sub(1);
	if (o.mapping === "uv") {
		coord = uv().mul(tile);
		tangentNormal = sampled(coord);
		// (The mesh's own frame, from its texture coordinates: three.js's normal map node does that.)
		viewNormal = vec3(normalMapFromUV(s.normal, coord, relief));
	} else if (o.mapping === "object") {
		const pr = projected("object", tile);
		coord = pr.uv;
		tangentNormal = sampled(coord);
		viewNormal = acrossScreen(coord, vec3(tangentNormal.xy.mul(relief), tangentNormal.z));
	} else {
		const pr = projected(o.mapping, tile);
		coord = pr.uv;
		tangentNormal = sampled(coord);
		const tn = vec3(tangentNormal.xy.mul(relief), tangentNormal.z);
		const bent = pr.t.mul(tn.x).add(pr.b.mul(tn.y)).add(pr.n.mul(tn.z)).normalize();
		viewNormal =
			o.mapping === "world"
				? cameraViewMatrix.mul(vec4(bent, 0)).xyz.normalize()
				: transformNormalToView(bent).normalize();
	}
	const detail: V4 = texture(s.detail, coord);
	let shade: F = detail.z.sub(0.5);
	if (o.macro) shade = shade.mul(0.6).add(texture(s.detail, coord.mul(0.137)).z.sub(0.5).mul(0.9));
	const color = float(1)
		.add(shade.mul(varies).mul(2))
		.mul(mix(float(1).sub(cavities), float(1), detail.x));
	const roughness = mix(rough0, rough1, detail.y);
	return { color, roughness, normal: viewNormal, detail };
}

/**
 * A normal bent by `bent` (in the tile's own frame) where the tile is laid by
 * `coord`, its frame worked out from how `coord` and the point run across the
 * screen (Schüler's "normal mapping without precomputed tangents", as three.js
 * does for a mesh's UVs). So it's right wherever the thing has been moved to,
 * which is why `object` mapping needs it: the shape's own frame isn't in reach
 * of the material once it's one of many in a mesh.
 */
function acrossScreen(coord: V2, bent: V3): V3 {
	const n = normalView;
	const q0 = positionView.dFdx();
	const q1 = positionView.dFdy();
	const st0 = coord.dFdx();
	const st1 = coord.dFdy();
	const q1perp = q1.cross(n);
	const q0perp = n.cross(q0);
	const t = q1perp.mul(st0.x).add(q0perp.mul(st1.x));
	const b = q1perp.mul(st0.y).add(q0perp.mul(st1.y));
	const det = t.dot(t).max(b.dot(b));
	const scale = det.equal(0).select(float(0), det.inverseSqrt());
	return t
		.mul(scale.mul(bent.x))
		.add(b.mul(scale.mul(bent.y)))
		.add(n.mul(bent.z))
		.normalize();
}

/** Three.js's own tangent-space normal mapping (frame from the mesh's UVs), for `uv` mapping. */
function normalMapFromUV(map: THREE.Texture, coord: V2, relief: THREE.Node<"float">) {
	return new THREE.NormalMapNode(texture(map, coord), vec2(relief, relief));
}

/**
 * Lay a surface onto a physically based node material: its colour (the
 * material's own colour or map, times the surface's variation), its
 * roughness and its relief. Anything the material already does with its
 * colour can be passed as `base` (a colour node) to be kept.
 */
export function applySurface(
	material: THREE.MeshStandardNodeMaterial,
	kind: SurfaceKind,
	o: SurfaceOptions,
	base?: V3,
): SurfaceNodes {
	const nodes = surfaceNodes(kind, o);
	material.colorNode = vec4((base ?? materialColor.rgb).mul(nodes.color), 1);
	material.roughnessNode = nodes.roughness;
	material.normalNode = nodes.normal;
	return nodes;
}
