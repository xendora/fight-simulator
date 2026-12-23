import { type GroundRect, indoors, PAVING, pavements } from "../anim/paving";
import type { CityDef } from "../content/city";
import { brushOn, type Picture } from "./picture";

/** What the street is made of, and how wet and worn it is, over the whole block (see src/render/streetPaint.ts). */

/** The mask's R for each kind (the plaza is worked out from where it is: `PAVING.plazaHalf`). */
export const MASK = { road: 0, kerb: 1 / 3, flag: 2 / 3, indoor: 1 } as const;

/** The streets that cross the block: their middle lines (where the traffic runs). */
export const LANES = [-12.5, 12.5];

/** Seeded numbers (the same street every visit). */
export function dice(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
}

export const inset = (r: GroundRect, by: number): GroundRect => ({
	x0: r.x0 + by,
	z0: r.z0 + by,
	x1: r.x1 - by,
	z1: r.z1 - by,
});

/** A canvas over the block, with `px` from metres to its pixels. */
export function sheet(city: CityDef, size: number) {
	const g = brushOn(size, size, true);
	const half = city.halfSize;
	const px = (m: number) => ((m + half) / (2 * half)) * size;
	const rect = (r: GroundRect, grow = 0) =>
		g.fillRect(px(r.x0 - grow), px(r.z0 - grow), px(r.x1 + grow) - px(r.x0 - grow), px(r.z1 + grow) - px(r.z0 - grow));
	return { canvas: g.canvas, g, px, rect, per: size / (2 * half) };
}

/** Smooth value noise over the block, `cells` lattice cells across (0..1). */
function noise(size: number, cells: number, rand: () => number): Float32Array {
	const n = cells + 1;
	const lattice = new Float32Array(n * n);
	for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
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
			const a = lattice[iy * n + ix] as number;
			const b = lattice[iy * n + ix + 1] as number;
			const c = lattice[(iy + 1) * n + ix] as number;
			const d = lattice[(iy + 1) * n + ix + 1] as number;
			const top = a + (b - a) * sx;
			out[y * size + x] = top + (c + (d - c) * sx - top) * sy;
		}
	}
	return out;
}

/** Blur a field by a box `r` texels across, both ways (a running sum: cheap however wide). */
function boxBlur(src: Float32Array, size: number, r: number): Float32Array {
	const tmp = new Float32Array(size * size);
	const out = new Float32Array(size * size);
	const pass = (from: Float32Array, to: Float32Array, stride: number, across: number) => {
		for (let line = 0; line < size; line++) {
			const base = line * across;
			let sum = 0;
			for (let k = -r; k <= r; k++) sum += from[base + Math.max(0, Math.min(size - 1, k)) * stride] as number;
			for (let i = 0; i < size; i++) {
				to[base + i * stride] = sum / (2 * r + 1);
				const add = Math.min(size - 1, i + r + 1);
				const drop = Math.max(0, i - r);
				sum += (from[base + add * stride] as number) - (from[base + drop * stride] as number);
			}
		}
	};
	pass(src, tmp, 1, size);
	pass(tmp, out, size, 1);
	return out;
}
export const MASK_SIZE = 1024;

/** The mask: R the kind of ground, G how wet, A how polished. */
export function paintMask(city: CityDef): Picture[] {
	const size = MASK_SIZE;
	const half = city.halfSize;
	const { g, rect, per } = sheet(city, size);
	const paved = pavements(city);
	// The kind: kerb bands first (the whole of each pavement), then the flags inside them, then indoors.
	const level = (v: number) => {
		const b = Math.round(v * 255);
		return `rgb(${b},${b},${b})`;
	};
	g.fillStyle = level(MASK.road);
	g.fillRect(0, 0, size, size);
	g.fillStyle = level(MASK.kerb);
	for (const r of paved) rect(r);
	g.fillStyle = level(MASK.flag);
	for (const r of paved) rect(inset(r, PAVING.kerb.width));
	g.fillStyle = level(MASK.indoor);
	// (A pixel over, under the walls, so the floor's edge never shows the street.)
	for (const r of indoors(city)) rect(r, 1 / per);
	const d = g.getImageData(0, 0, size, size).data;
	const out = new Uint8Array(size * size * 4);
	const at = (i: number) => (i + 0.5) / per - half;
	const P = PAVING.plazaHalf;
	const paving = new Float32Array(size * size);
	for (let y = 0; y < size; y++) {
		for (let x = 0; x < size; x++) {
			const i = y * size + x;
			const r = (d[i * 4] as number) / 255;
			out[i * 4] = d[i * 4] as number;
			paving[i] = Math.abs(at(x)) < P && Math.abs(at(y)) < P ? 1 : Math.min(1, r * 3);
		}
	}
	// Polish: the setts worn smooth where the wheels run, along each street's lanes, and a little everywhere.
	const rand = dice(23);
	const wobble = noise(size, 31, rand);
	const track = (t: number) => {
		let most = 0;
		for (const line of LANES) {
			for (const off of [-2.55, -0.95, 0.95, 2.55]) {
				const k = Math.abs(t - line - off) / 0.55;
				if (k < 1) most = Math.max(most, (1 - k * k) ** 2);
			}
		}
		return most;
	};
	for (let y = 0; y < size; y++) {
		const tz = track(at(y));
		for (let x = 0; x < size; x++) {
			const i = y * size + x;
			const polish = Math.min(1, 0.12 + Math.max(tz, track(at(x))) * (0.55 + 0.45 * (wobble[i] as number)));
			out[i * 4 + 3] = Math.round(polish * (1 - (paving[i] as number)) * 255);
		}
	}
	// The gutters: the road just off a kerb (paving close by, blurred out over half a metre).
	const near = boxBlur(paving, size, Math.round(0.5 * per));
	// Puddles in the low patches, at three sizes.
	const big = noise(size, 9, rand);
	const mid = noise(size, 23, rand);
	const fine = noise(size, 61, rand);
	for (let i = 0; i < paving.length; i++) {
		const n = 0.4 * (big[i] as number) + 0.35 * (mid[i] as number) + 0.25 * (fine[i] as number);
		const p = paving[i] as number;
		const gutter = Math.min(1, (near[i] as number) * 2.2) * (1 - p);
		let wet = (n - 0.5) * 2.6 - 0.08 + gutter * 0.5 * Math.max(0, 1.6 * (fine[i] as number) - 0.35);
		// Paving drains: less stands on it.
		wet = wet * (1 - 0.2 * p) + 0.02 * p;
		if ((out[i * 4] as number) > 212) wet = 0;
		out[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, wet)) * 255);
	}
	// (Rows from −z, as the canvases' are, and flipped as they are: v is 1 at −z.)
	return [{ width: size, height: size, texels: flipRows(out, size) }];
}

/** The rows of an RGBA image the other way up. */
function flipRows(src: Uint8Array, size: number): Uint8Array {
	const out = new Uint8Array(src.length);
	const row = size * 4;
	for (let y = 0; y < size; y++) out.set(src.subarray(y * row, (y + 1) * row), (size - 1 - y) * row);
	return out;
}
