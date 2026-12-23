import type { Picture } from "./picture";
import { bakeSurface, detailBytes, normalsFromHeight, type SurfaceKind } from "./surfaces";

/** What the heroes' suits are painted with (see src/render/heroSuit.ts): what they're made of, and what a fight leaves on it. */

/** Seeded numbers (the same grime every visit). */
function dice(seed: number): () => number {
	let s = seed % 2147483647;
	if (s <= 0) s += 2147483646;
	return () => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};
}

/** Value noise that wraps round the tile, `cells` across. */
function wrapNoise(size: number, cells: number, rand: () => number): Float32Array {
	const lattice = new Float32Array(cells * cells);
	for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
	const at = (x: number, y: number) => lattice[(y % cells) * cells + (x % cells)] as number;
	const out = new Float32Array(size * size);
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
			const c = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
			out[y * size + x] = a + (c - a) * sy;
		}
	}
	return out;
}

/** Stretch a field to fill 0..1. */
function stretch(f: Float32Array): Float32Array {
	let lo = Number.POSITIVE_INFINITY;
	let hi = Number.NEGATIVE_INFINITY;
	for (const v of f) {
		lo = Math.min(lo, v);
		hi = Math.max(hi, v);
	}
	for (let i = 0; i < f.length; i++) f[i] = ((f[i] as number) - lo) / (hi - lo || 1);
	return f;
}

/** The side of the grime tile, in texels. */
const GRIME_TILE = 256;

/**
 * What a fight leaves on a suit, as a tile that wraps: R where dust and
 * dirt gather (blotches), G scuffs and scratches, B spatter, A where sweat
 * soaks through (broad patches of its own). Each is 0..1, and a part shows
 * more of it the higher its value is over a threshold the fight lowers.
 */
export function bakeGrime(size = GRIME_TILE): Uint8Array {
	const rand = dice(4243);
	const n = size * size;
	const blotch = new Float32Array(n);
	for (const [cells, amp] of [
		[3, 1],
		[6, 0.5],
		[12, 0.3],
		[24, 0.18],
	] as const) {
		const f = wrapNoise(size, cells, rand);
		for (let i = 0; i < n; i++) blotch[i] = (blotch[i] as number) + (f[i] as number) * amp;
	}
	stretch(blotch);
	// Scuffs: short straight scratches.
	const scuff = new Float32Array(n);
	for (let k = 0; k < 140; k++) {
		const x0 = rand() * size;
		const y0 = rand() * size;
		const a = rand() * Math.PI;
		const len = 6 + rand() * 26;
		const depth = 0.35 + 0.65 * rand();
		for (let s = 0; s < len; s++) {
			const x = (((Math.round(x0 + Math.cos(a) * s) % size) + size) % size) as number;
			const y = (((Math.round(y0 + Math.sin(a) * s) % size) + size) % size) as number;
			const i = y * size + x;
			scuff[i] = Math.max(scuff[i] as number, depth);
		}
	}
	// Spatter: drops in clusters, bigger in the middle of each.
	const spatter = new Float32Array(n);
	for (let c = 0; c < 26; c++) {
		const cx = rand() * size;
		const cy = rand() * size;
		const drops = 6 + Math.floor(rand() * 14);
		const reach = 6 + rand() * 18;
		const weight = rand();
		for (let d = 0; d < drops; d++) {
			const a = rand() * Math.PI * 2;
			const far = rand() * reach;
			const r = Math.max(0.8, (1 - far / reach) * (1.5 + rand() * 3.5));
			const px = cx + Math.cos(a) * far;
			const py = cy + Math.sin(a) * far;
			const R = Math.ceil(r);
			for (let dy = -R; dy <= R; dy++) {
				for (let dx = -R; dx <= R; dx++) {
					const t = Math.hypot(dx, dy) / r;
					if (t >= 1) continue;
					const x = (((Math.floor(px) + dx) % size) + size) % size;
					const y = (((Math.floor(py) + dy) % size) + size) % size;
					const i = y * size + x;
					spatter[i] = Math.max(spatter[i] as number, (0.4 + 0.6 * weight) * (1 - t * t * 0.5));
				}
			}
		}
	}
	// Sweat: broad soft patches, not where the dust is.
	const damp = new Float32Array(n);
	for (const [cells, amp] of [
		[2, 1],
		[4, 0.6],
		[8, 0.25],
	] as const) {
		const f = wrapNoise(size, cells, rand);
		for (let i = 0; i < n; i++) damp[i] = (damp[i] as number) + (f[i] as number) * amp;
	}
	stretch(damp);
	const out = new Uint8Array(n * 4);
	for (let i = 0; i < n; i++) {
		out[i * 4] = Math.round((blotch[i] as number) * 255);
		out[i * 4 + 1] = Math.round((scuff[i] as number) * 255);
		out[i * 4 + 2] = Math.round((spatter[i] as number) * 255);
		out[i * 4 + 3] = Math.round((damp[i] as number) * (1 - 0.5 * (blotch[i] as number)) * 255);
	}
	return out;
}

/** The grime. */
export function paintGrime(): Picture[] {
	return [{ width: GRIME_TILE, height: GRIME_TILE, texels: bakeGrime() }];
}

/**
 * A kind of surface's maps packed into one (a suit lays three of them on every point): R and G its relief's slope, B its
 * roughness, A its shade (colour variation, darker in its pits). One sample a layer, not two.
 */
export function paintSuitCloth(kind: SurfaceKind): Picture[] {
	const f = bakeSurface(kind);
	const normal = normalsFromHeight(f.height, f.size, f.relief);
	const detail = detailBytes(f);
	const out = new Uint8Array(f.size * f.size * 4);
	for (let i = 0; i < f.size * f.size; i++) {
		const cavity = (detail[i * 4] as number) / 255;
		const variation = (detail[i * 4 + 2] as number) / 255;
		const tone = variation - 0.5 - 0.6 * (1 - cavity);
		out[i * 4] = normal[i * 4] as number;
		out[i * 4 + 1] = normal[i * 4 + 1] as number;
		out[i * 4 + 2] = detail[i * 4 + 1] as number;
		out[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, 0.5 + 0.5 * tone)) * 255);
	}
	return [{ width: f.size, height: f.size, texels: out }];
}
