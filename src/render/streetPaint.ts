import * as THREE from "three/webgpu";
import { type GroundRect, hash, indoors, PAVING, type Paving, pavements, type Stone } from "../anim/paving";
import type { CityDef } from "../content/city";
import { FLOORS } from "./facade";
import { muted } from "./look";

/**
 * The street of the gritty look, painted once: two sheets over the whole
 * block, laid onto the ground by where each point is in the world. Where
 * each stone is, and its relief, is the shader's (`street.ts`, by the sums
 * of `src/anim/paving.ts`); these say what colour each place is and what it's
 * made of, worn.
 *
 * - `streetColours`: what colour each place is: the roads' granite setts,
 *   darker where oil has dripped and in the gutters, here and there a patch
 *   relaid; the pale concrete flags of the pavements, the lighter granite of
 *   the kerbs, the plaza's warm stone; grime at the foot of every wall; and
 *   the floors of the buildings' ground storeys as their upstairs floors are
 *   laid.
 * - `streetMask`: what each place is made of, and how wet and worn: R the
 *   kind (`MASK`: road, kerb, pavement, indoors; the plaza is the shader's
 *   own sum), G wetness (puddles where it is high, in low patches and along
 *   the kerbs), B the kerb nearby: which way it runs, which side of it the
 *   road is and where its edge is (`kerbByte`), A how polished the setts are
 *   where the traffic ran.
 *
 * The material lays tiling surfaces under these, so close up the ground is
 * sharp, and from far off the layout and the wear read.
 */

/** The mask's R for each kind (the plaza is worked out from where it is: `PAVING.plazaHalf`). */
export const MASK = { road: 0, kerb: 1 / 3, flag: 2 / 3, indoor: 1 } as const;

/** The colours of the paving (sRGB), before wear. */
export const PAVING_COLOURS = {
	/** Granite setts: dark blue-grey. */
	sett: 0x363a42,
	/** Concrete flags: pale, cool grey. */
	flag: 0x717477,
	/** Kerb stones: a lighter granite than the setts', darker than the flags. */
	kerb: 0x5f6061,
	/** The plaza: warm, pale limestone. */
	plaza: 0x7d7465,
} as const;

/** How far each kind of stone's tone varies from stone to stone (the street's shader, and `stoneShade`). */
export const STONE_TONE = { sett: 0.6, flag: 0.16, plaza: 0.24, kerb: 0.16 } as const;
/** A sett one in so many is paler, or darker (by `hash(id + 0.13)`: from `pale` up, or under `dark`), by these. */
export const ODD_SETTS = { pale: 0.88, dark: 0.11, paler: 0.3, darker: 0.32 } as const;

/** How light or dark a stone is against its kind's colour, as the street's shader draws it. */
export function stoneShade(s: Stone): number {
	if (s.kind === "none") return 1;
	let t = 1 + (hash(s.id + 0.31) - 0.5) * STONE_TONE[s.kind];
	if (s.kind === "sett") {
		const other = hash(s.id + 0.13);
		if (other >= ODD_SETTS.pale) t *= 1 + ODD_SETTS.paler;
		else if (other < ODD_SETTS.dark) t *= 1 - ODD_SETTS.darker;
	}
	return t;
}

/** A stone's own colour, as the street draws it (for what's thrown out of it, or lifted up). */
export function stoneColour(s: Stone, out: THREE.Color): THREE.Color {
	if (s.kind === "none") return out.setHex(PAVING_COLOURS.flag);
	return out.setHex(PAVING_COLOURS[s.kind]).multiplyScalar(stoneShade(s));
}

/** The streets that cross the block: their middle lines (where the traffic runs). */
const LANES = [-12.5, 12.5];

/** Seeded numbers (the same street every visit). */
function dice(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
}

/** A steady pseudo-random number in 0..1. */
function steady(n: number): number {
	let h = Math.imul(n | 0, 374761393);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967295;
}

const css = (hex: number, k = 1, a = 1) => {
	const c = (shift: number) => Math.max(0, Math.min(255, Math.round(((hex >> shift) & 255) * k)));
	return `rgba(${c(16)},${c(8)},${c(0)},${a})`;
};

const inset = (r: GroundRect, by: number): GroundRect => ({
	x0: r.x0 + by,
	z0: r.z0 + by,
	x1: r.x1 - by,
	z1: r.z1 - by,
});

/** A canvas over the block, with `px` from metres to its pixels. */
function sheet(city: CityDef, size: number) {
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
	const half = city.halfSize;
	const px = (m: number) => ((m + half) / (2 * half)) * size;
	const rect = (r: GroundRect, grow = 0) =>
		g.fillRect(px(r.x0 - grow), px(r.z0 - grow), px(r.x1 + grow) - px(r.x0 - grow), px(r.z1 + grow) - px(r.z0 - grow));
	return { canvas, g, px, rect, per: size / (2 * half) };
}

const painted = new WeakMap<CityDef, THREE.CanvasTexture>();

/** The street's colours (sRGB, 2048 px over the block). Painted the first time they're asked for a city, and kept. */
export function streetColours(city: CityDef): THREE.CanvasTexture {
	let sheet = painted.get(city);
	if (!sheet) {
		sheet = paintStreet(city);
		painted.set(city, sheet);
	}
	return sheet;
}

/** A soft round stain (pixels), squashed `sx`, `sy`. */
function stain(g: CanvasRenderingContext2D, x: number, y: number, r: number, inner: string, sx = 1, sy = 1) {
	g.save();
	g.translate(x, y);
	g.scale(sx, sy);
	const s = g.createRadialGradient(0, 0, 0, 0, 0, r);
	s.addColorStop(0, inner);
	s.addColorStop(1, "rgba(0,0,0,0)");
	g.fillStyle = s;
	g.fillRect(-r, -r, r * 2, r * 2);
	g.restore();
}

function paintStreet(city: CityDef): THREE.CanvasTexture {
	const size = 2048;
	const half = city.halfSize;
	const { canvas, g, px, rect, per } = sheet(city, size);
	const rand = dice(11);
	const C = PAVING_COLOURS;

	// The setts, their tone wandering in broad soft patches: dustier and paler, or darker with grime.
	g.fillStyle = css(C.sett);
	g.fillRect(0, 0, size, size);
	for (let i = 0; i < 220; i++) {
		const r = (1 + rand() * 5) * per;
		const dark = rand() > 0.5;
		stain(g, rand() * size, rand() * size, r, dark ? "rgba(12,12,12,0.16)" : "rgba(128,120,106,0.09)");
	}
	// Patches relaid: setts newer and cleaner (paler, bluer), or older and grimier, in rough oblongs.
	for (let i = 0; i < 40; i++) {
		const w = (0.8 + rand() * 2.6) * per;
		const d = (0.6 + rand() * 2) * per;
		const x = rand() * size;
		const y = rand() * size;
		const k = rand();
		// (Relaid in another stone: paler and bluer, browner, or older and grimier.)
		g.fillStyle = k > 0.6 ? "rgba(122,128,138,0.3)" : k > 0.3 ? "rgba(112,92,72,0.28)" : "rgba(20,18,16,0.26)";
		g.fillRect(x, y, w, d);
	}
	// Each street: darker where the wheels have run, oil between them.
	for (const line of LANES) {
		for (const alongX of [true, false]) {
			for (const off of [-2.55, -0.95, 0.95, 2.55]) {
				for (let t = -half; t < half; t += 1.5) {
					const m = line + off;
					g.fillStyle = `rgba(10,10,12,${0.04 + rand() * 0.06})`;
					if (alongX) g.fillRect(px(t), px(m - 0.35), 1.5 * per + 1, 0.7 * per);
					else g.fillRect(px(m - 0.35), px(t), 0.7 * per, 1.5 * per + 1);
				}
			}
			for (let k = 0; k < 34; k++) {
				const t = -half + rand() * 2 * half;
				const m = line + (rand() > 0.5 ? 1 : -1) * (1.75 + (rand() - 0.5) * 0.8);
				const [x, y] = alongX ? [px(t), px(m)] : [px(m), px(t)];
				const r = (0.15 + rand() * 0.45) * per;
				stain(g, x, y, r, `rgba(6,6,5,${0.3 + rand() * 0.3})`, alongX ? 1.8 : 1, alongX ? 1 : 1.8);
			}
		}
	}

	const paved = pavements(city);
	// Grime gathered in the gutter along every kerb.
	g.fillStyle = "rgba(16,13,10,0.3)";
	for (const r of paved) rect(r, 0.4);
	g.fillStyle = "rgba(16,13,10,0.26)";
	for (const r of paved) rect(r, 0.16);
	// Kerb stones, then the flags inside them.
	g.fillStyle = css(C.kerb);
	for (const r of paved) rect(r);
	g.fillStyle = css(C.flag);
	for (const r of paved) rect(inset(r, PAVING.kerb.width));
	// Old stains on the flags: gum, drips, the odd spill.
	for (const r of paved) {
		const area = (r.x1 - r.x0) * (r.z1 - r.z0);
		for (let k = 0; k < area / 6; k++) {
			const x = r.x0 + 0.3 + rand() * (r.x1 - r.x0 - 0.6);
			const z = r.z0 + 0.3 + rand() * (r.z1 - r.z0 - 0.6);
			stain(g, px(x), px(z), (0.08 + rand() * 0.5) * per, `rgba(30,28,24,${0.06 + rand() * 0.12})`);
		}
	}
	// Grime at the foot of each building.
	for (const s of city.structures) {
		const r = {
			x0: s.center.x - s.size.x / 2,
			z0: s.center.z - s.size.z / 2,
			x1: s.center.x + s.size.x / 2,
			z1: s.center.z + s.size.z / 2,
		};
		g.fillStyle = "rgba(16,14,11,0.16)";
		rect(r, 0.55);
		g.fillStyle = "rgba(16,14,11,0.2)";
		rect(r, 0.25);
	}

	// The ground floor of everything that can be gone into: what its upstairs floors are laid with.
	for (const s of city.structures) {
		const space = s.inside?.space;
		if (!space) continue;
		const F = FLOORS[s.use];
		const [x, z] = [px(space.min.x), px(space.min.z)];
		const [w, d] = [px(space.max.x) - x, px(space.max.z) - z];
		g.fillStyle = css(muted(F.a));
		g.fillRect(x - 2, z - 2, w + 4, d + 4);
		g.save();
		g.beginPath();
		g.rect(x - 2, z - 2, w + 4, d + 4);
		g.clip();
		const [cw, cd] = [F.cell[0] * per, F.cell[1] * per];
		const n0 = Math.floor(space.min.x / F.cell[0]);
		const n1 = Math.ceil(space.max.x / F.cell[0]);
		const m0 = Math.floor(space.min.z / F.cell[1]) - 1;
		const m1 = Math.ceil(space.max.z / F.cell[1]);
		for (let n = n0; n < n1; n++) {
			const shift = F.stagger ? steady(n * 17 + 5) : 0;
			for (let m = m0; m < m1; m++) {
				const tx = px(n * F.cell[0]);
				const tz = px((m + (1 - shift)) * F.cell[1]);
				const dark = F.chequer ? (n + m) % 2 !== 0 : steady(n * 131 + m * 7) > 0.5;
				if (dark) {
					g.fillStyle = css(muted(F.b));
					g.globalAlpha = F.chequer ? 1 : 0.4 + 0.6 * steady(n * 31 + m * 3);
					g.fillRect(tx, tz, cw, cd);
					g.globalAlpha = 1;
				}
				if (cw >= 4) {
					g.fillStyle = "rgba(0,0,0,0.22)";
					g.fillRect(tx, tz, 1, cd);
					g.fillRect(tx, tz, cw, 1);
				}
			}
		}
		// Dust and scuffs: nobody has swept in a while.
		for (let k = 0; k < 30; k++) {
			const r = (0.3 + rand() * 1.2) * per;
			stain(g, x + rand() * w, z + rand() * d, r, "rgba(40,36,30,0.14)");
		}
		g.restore();
	}

	// The plaza: big slabs of warm stone, a few stained or cracked.
	const P = PAVING.plazaHalf;
	g.fillStyle = css(C.plaza);
	g.fillRect(px(-P), px(-P), 2 * P * per, 2 * P * per);
	for (let k = 0; k < 60; k++) {
		const x = -P + rand() * 2 * P;
		const z = -P + rand() * 2 * P;
		stain(g, px(x), px(z), (0.2 + rand() * 0.9) * per, `rgba(26,22,16,${0.1 + rand() * 0.16})`);
	}
	const S = PAVING.plaza.size;
	g.strokeStyle = "rgba(24,20,16,0.45)";
	g.lineWidth = 0.8;
	for (let k = 0; k < 18; k++) {
		// A crack across one slab, edge to edge.
		const sx = PAVING.origin + Math.floor(rand() * ((2 * P) / S)) * S;
		const sz = PAVING.origin + Math.floor(rand() * ((2 * P) / S)) * S;
		g.beginPath();
		g.moveTo(px(sx + 0.05 + rand() * (S - 0.1)), px(sz + 0.01));
		g.lineTo(px(sx + rand() * S), px(sz + S * (0.4 + rand() * 0.3)));
		g.lineTo(px(sx + 0.05 + rand() * (S - 0.1)), px(sz + S - 0.01));
		g.stroke();
	}

	// Grime along the foot of the boundary walls.
	for (const [w0, w1] of [
		[0.9, "rgba(14,12,10,0.16)"],
		[0.4, "rgba(14,12,10,0.24)"],
	] as const) {
		g.fillStyle = w1;
		g.fillRect(0, 0, size, w0 * per);
		g.fillRect(0, size - w0 * per, size, w0 * per);
		g.fillRect(0, 0, w0 * per, size);
		g.fillRect(size - w0 * per, 0, w0 * per, size);
	}

	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 8;
	return tex;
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

/** The kerb nearest a point: which way it runs and which side of it the road is (`kerbCode`), and the edge it's on (metres along z for 0 and 1, along x for 2 and 3). */
export interface KerbNear {
	code: number;
	edge: number;
}

/**
 * The kerb nearest a point. Its code: 0 along x with the road toward −z, 1
 * along x toward +z, 2 along z toward −x, 3 along z toward +x. On a pavement
 * it goes by the nearest edge of one it's on (as `Paving.kerbAlongX`); off
 * one, by the nearest edge.
 */
export function kerbNear(rects: readonly GroundRect[], x: number, z: number): KerbNear {
	let best = Number.POSITIVE_INFINITY;
	let code = 0;
	let edge = 0;
	let on = false;
	for (const r of rects) {
		if (!(x >= r.x0 && x < r.x1 && z >= r.z0 && z < r.z1)) continue;
		on = true;
		for (const [d, c, e] of [
			[z - r.z0, 0, r.z0],
			[r.z1 - z, 1, r.z1],
			[x - r.x0, 2, r.x0],
			[r.x1 - x, 3, r.x1],
		] as const) {
			if (d < best) {
				best = d;
				code = c;
				edge = e;
			}
		}
	}
	if (on) return { code, edge };
	for (const r of rects) {
		const dx = Math.max(r.x0 - x, 0, x - r.x1);
		const dz = Math.max(r.z0 - z, 0, z - r.z1);
		const d = Math.hypot(dx, dz);
		if (d < best) {
			best = d;
			if (dz >= dx) [code, edge] = z < r.z0 ? [0, r.z0] : [1, r.z1];
			else [code, edge] = x < r.x0 ? [2, r.x0] : [3, r.x1];
		}
	}
	return { code, edge };
}

/** Which way the kerb nearest a point runs and where its road is (see `kerbNear`). */
export const kerbCode = (rects: readonly GroundRect[], x: number, z: number) => kerbNear(rects, x, z).code;

/** Kerbs' edges lie on a grid this fine (metres): the mask keeps where on it, within a metre, an edge is. */
export const KERB_GRID = 0.05;

/**
 * The mask's B for a kerb: its code and where its edge is within the metre
 * (in `KERB_GRID` steps), as one byte (each value three apart, so filtering
 * between texels of the same kerb can't blur it into another).
 */
export function kerbByte(k: KerbNear): number {
	const steps = Math.round(1 / KERB_GRID);
	const m = ((Math.round(k.edge / KERB_GRID) % steps) + steps) % steps;
	return (k.code * steps + m) * 3 + 1;
}

const lays = new WeakMap<CityDef, THREE.DataTexture>();

/**
 * Which way the setts are laid, block by block (`Paving.settLay`), for the
 * shader to read texel by texel: R 1 where they're laid along x, G which of
 * its neighbours (−x 1, +x 2, −z 4, +z 8) are laid the other way (the seam).
 */
export function settLayTexture(city: CityDef, paving: Paving): THREE.DataTexture {
	let tex = lays.get(city);
	if (tex) return tex;
	const n = PAVING.blocks;
	const lay = paving.settLay;
	const out = new Uint8Array(n * n * 4);
	for (let j = 0; j < n; j++) {
		for (let i = 0; i < n; i++) {
			const own = lay[j * n + i] as number;
			const differs = (di: number, dj: number) => {
				const a = i + di;
				const b = j + dj;
				return a >= 0 && b >= 0 && a < n && b < n && lay[b * n + a] !== own;
			};
			const k = (j * n + i) * 4;
			out[k] = own * 255;
			out[k + 1] =
				(differs(-1, 0) ? 1 : 0) + (differs(1, 0) ? 2 : 0) + (differs(0, -1) ? 4 : 0) + (differs(0, 1) ? 8 : 0);
			out[k + 3] = 255;
		}
	}
	tex = new THREE.DataTexture(out, n, n, THREE.RGBAFormat);
	tex.magFilter = THREE.NearestFilter;
	tex.minFilter = THREE.NearestFilter;
	tex.generateMipmaps = false;
	tex.colorSpace = THREE.NoColorSpace;
	tex.needsUpdate = true;
	lays.set(city, tex);
	return tex;
}

/** What the street is made of, how wet and how worn (linear, 1024 px over the block: see `streetColours`' note). */
export function streetMask(city: CityDef): THREE.DataTexture {
	const size = 1024;
	const half = city.halfSize;
	const { g, rect, px, per } = sheet(city, size);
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
	// Which way each kerb runs, and where its road is: on the kerbs, and a little either side (so the texture's
	// filtering between texels never mixes in another).
	const reach = Math.ceil(0.45 * per);
	for (const r of paved) {
		const x0 = Math.max(0, Math.floor(px(r.x0)) - reach);
		const x1 = Math.min(size - 1, Math.ceil(px(r.x1)) + reach);
		const y0 = Math.max(0, Math.floor(px(r.z0)) - reach);
		const y1 = Math.min(size - 1, Math.ceil(px(r.z1)) + reach);
		const band = Math.ceil(PAVING.kerb.width * per) + reach;
		for (let y = y0; y <= y1; y++) {
			for (let x = x0; x <= x1; x++) {
				const edge = Math.min(x - x0, x1 - x, y - y0, y1 - y);
				if (edge > band * 2) continue;
				out[(y * size + x) * 4 + 2] = kerbByte(kerbNear(paved, at(x), at(y)));
			}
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
	const tex = new THREE.DataTexture(flipRows(out, size), size, size, THREE.RGBAFormat);
	tex.colorSpace = THREE.NoColorSpace;
	tex.generateMipmaps = true;
	tex.magFilter = THREE.LinearFilter;
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.anisotropy = 4;
	tex.needsUpdate = true;
	return tex;
}

/** The rows of an RGBA image the other way up. */
function flipRows(src: Uint8Array, size: number): Uint8Array {
	const out = new Uint8Array(src.length);
	const row = size * 4;
	for (let y = 0; y < size; y++) out.set(src.subarray(y * row, (y + 1) * row), (size - 1 - y) * row);
	return out;
}
