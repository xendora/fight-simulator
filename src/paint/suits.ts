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

/** The side of the sheet of wounds, in texels, and what it covers (metres). */
const WOUNDS_TILE = 512;
export const WOUNDS_SPAN = 0.32;

/**
 * What a blow opens in a suit and what's under it, as a tile that wraps: R tears (long slits, frayed along their edges:
 * the deepest in is the first to open), G grazes (patches of fine scratches), B blood (blots of it, and runs down from
 * them; down is toward the first row), A how frayed the cloth is just there. Each is 0..1, and there's more to be seen of
 * it the worse the wound is (see `onBody` in src/render/heroSuit.ts).
 */
export function bakeWounds(size = WOUNDS_TILE): Uint8Array {
	const rand = dice(90917);
	const n = size * size;
	const mm = size / (WOUNDS_SPAN * 1000);
	const wrap = (v: number) => ((v % size) + size) % size;
	const most = (f: Float32Array, x: number, y: number, v: number) => {
		const i = wrap(y) * size + wrap(x);
		if (v > (f[i] as number)) f[i] = v;
	};
	const fine = stretch(wrapNoise(size, 128, rand));
	const less = stretch(wrapNoise(size, 40, rand));
	// Tears: one in every few centimetres each way, most of them across the body's own way and none quite like the next.
	const tears = new Float32Array(n);
	const PER = 5;
	for (let k = 0; k < PER * PER; k++) {
		const cx = (((k % PER) + 0.5 + (rand() - 0.5) * 0.7) * size) / PER;
		const cy = ((Math.floor(k / PER) + 0.5 + (rand() - 0.5) * 0.7) * size) / PER;
		const a = (rand() < 0.3 ? 1.9 : 0.55) + (rand() - 0.5) * 0.9;
		const long = (26 + rand() * 24) * mm;
		const wide = (8 + rand() * 7) * mm;
		const bow = (rand() - 0.5) * 0.35;
		const [c, s] = [Math.cos(a), Math.sin(a)];
		const R = Math.ceil(long + wide);
		for (let dy = -R; dy <= R; dy++) {
			for (let dx = -R; dx <= R; dx++) {
				const u = (dx * c + dy * s) / long;
				if (u <= -1 || u >= 1) continue;
				const i = wrap(Math.floor(cy) + dy) * size + wrap(Math.floor(cx) + dx);
				const v = dy * c - dx * s - bow * long * (u * u - 0.3);
				// (Threads give one by one, so its edges are in teeth.)
				const teeth = 0.72 + 0.34 * (less[i] as number) + 0.22 * ((fine[i] as number) - 0.5);
				const at = Math.abs(v) / (wide * teeth * (1 - u * u) ** 0.7);
				if (at < 1) most(tears, Math.floor(cx) + dx, Math.floor(cy) + dy, 1 - at);
			}
		}
	}
	// Grazes: scratches side by side, all one way in each patch.
	const grazes = new Float32Array(n);
	for (let k = 0; k < 34; k++) {
		const cx = rand() * size;
		const cy = rand() * size;
		const a = rand() * Math.PI;
		const [c, s] = [Math.cos(a), Math.sin(a)];
		const across = (8 + rand() * 12) * mm;
		for (let j = 0, lines = 8 + Math.floor(rand() * 10); j < lines; j++) {
			const off = (rand() - 0.5) * 2 * across;
			const from = (rand() - 0.7) * 22 * mm;
			const long = (10 + rand() * 26) * mm;
			const deep = 0.45 + 0.55 * rand();
			const turn = (rand() - 0.5) * 0.12;
			for (let t = 0; t < long; t += 0.5) {
				const v = off + turn * t;
				const x = cx + (from + t) * c - v * s;
				const y = cy + (from + t) * s + v * c;
				const much = deep * Math.sin((Math.PI * t) / long) ** 0.5;
				most(grazes, Math.floor(x), Math.floor(y), much);
				if (deep > 0.75) most(grazes, Math.floor(x + 1), Math.floor(y), much * 0.6);
			}
		}
	}
	// (Between the scratches it's rubbed as well, only less.)
	const rubbed = stretch(wrapNoise(size, 14, rand));
	for (let i = 0; i < n; i++) grazes[i] = Math.max(grazes[i] as number, (rubbed[i] as number) * 0.6);
	// Blood: blots, and runs down from them.
	const blood = new Float32Array(n);
	for (const [cells, amp] of [
		[5, 1],
		[11, 0.6],
		[25, 0.35],
		[60, 0.2],
	] as const) {
		const f = wrapNoise(size, cells, rand);
		for (let i = 0; i < n; i++) blood[i] = (blood[i] as number) + (f[i] as number) * amp;
	}
	stretch(blood);
	for (let k = 0; k < 46; k++) {
		let x = rand() * size;
		const y0 = rand() * size;
		const long = (14 + rand() * 46) * mm;
		const wide = (0.7 + rand() * 1.1) * mm;
		for (let t = 0; t < long; t++) {
			x += (rand() - 0.5) * 0.5;
			// (Thin, and a drop at the end of it.)
			const r = wide * (t > long - 5 * mm ? 1.7 : 1);
			for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) {
				const cover = Math.min(1, Math.max(0, r - Math.abs(dx) + 0.5));
				if (cover > 0) most(blood, Math.floor(x + dx), Math.floor(y0 - t), cover * (0.95 - (0.25 * t) / long));
			}
		}
	}
	const out = new Uint8Array(n * 4);
	for (let i = 0; i < n; i++) {
		out[i * 4] = Math.round((tears[i] as number) * 255);
		out[i * 4 + 1] = Math.round((grazes[i] as number) * 255);
		out[i * 4 + 2] = Math.round((blood[i] as number) * 255);
		out[i * 4 + 3] = Math.round((fine[i] as number) * 255);
	}
	return out;
}

/** What wounds look like. */
export function paintWounds(): Picture[] {
	return [{ width: WOUNDS_TILE, height: WOUNDS_TILE, texels: bakeWounds() }];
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
