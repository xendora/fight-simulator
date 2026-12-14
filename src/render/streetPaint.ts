import * as THREE from "three/webgpu";
import type { CityDef } from "../content/city";
import { FLOORS } from "./facade";
import { muted } from "./look";

/**
 * The street of the gritty look, painted once: two canvases over the whole
 * block, laid onto the ground by where each point is in the world.
 *
 * - `streetColours`: what colour each place is, worn: dark grey-brown
 *   asphalt with patches, cracks, tyre-darkened lanes and oil, faded broken
 *   lane markings, grey pavements and plaza slabs a little different each,
 *   kerbs, grime along them and at the foot of every wall, and the floors of
 *   the buildings' ground storeys as their upstairs floors are laid.
 * - `streetMask`: what each place is made of, and how wet it is: R
 *   concrete paving (0 is asphalt), G wetness (puddles where it is high, in
 *   low patches and along the kerbs), B a floor indoors.
 *
 * The material (`street.ts`) lays tiling surfaces under these, so close up
 * the ground is sharp, and from far off the layout and the wear read.
 */

/** Where paving slab joints fall: lines every `SLAB` metres from −11 (the plaza's edge), twice as close on pavements. */
export const SLAB = 1.5;
export const SLAB_ORIGIN = -11;
/** The plaza: paved slabs, half this either way of the middle. */
export const PLAZA = 11;
/** How far a pavement reaches out round a building, and its kerb. */
const PAD = 2.5;
const KERB = 0.16;
/** The streets that cross the block: their middle lines. */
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

interface Rect {
	x0: number;
	z0: number;
	x1: number;
	z1: number;
}

/** The pavement round each building (metres). */
function pavements(city: CityDef): Rect[] {
	return city.structures.map((s) => ({
		x0: s.center.x - s.size.x / 2 - PAD,
		z0: s.center.z - s.size.z / 2 - PAD,
		x1: s.center.x + s.size.x / 2 + PAD,
		z1: s.center.z + s.size.z / 2 + PAD,
	}));
}

/** A canvas over the block, with `px` from metres to its pixels. */
function sheet(city: CityDef, size: number) {
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const half = city.halfSize;
	const px = (m: number) => ((m + half) / (2 * half)) * size;
	const rect = (r: Rect, grow = 0) =>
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

function paintStreet(city: CityDef): THREE.CanvasTexture {
	const size = 2048;
	const half = city.halfSize;
	const { canvas, g, px, rect, per } = sheet(city, size);
	const rand = dice(11);
	const ASPHALT = 0x36342f;

	// Asphalt, its tone wandering in broad soft patches.
	g.fillStyle = css(ASPHALT);
	g.fillRect(0, 0, size, size);
	for (let i = 0; i < 260; i++) {
		const x = rand() * size;
		const y = rand() * size;
		const r = (1 + rand() * 5) * per;
		const blob = g.createRadialGradient(x, y, 0, x, y, r);
		const dark = rand() > 0.45;
		blob.addColorStop(0, dark ? "rgba(10,9,8,0.16)" : "rgba(120,114,104,0.07)");
		blob.addColorStop(1, "rgba(0,0,0,0)");
		g.fillStyle = blob;
		g.fillRect(x - r, y - r, r * 2, r * 2);
	}
	// Patches: newer tar (darker) or older (paler), each with its sealed seam.
	for (let i = 0; i < 46; i++) {
		const w = (0.8 + rand() * 3.2) * per;
		const d = (0.6 + rand() * 2.4) * per;
		const x = rand() * size;
		const y = rand() * size;
		g.fillStyle = rand() > 0.35 ? "rgba(18,17,16,0.42)" : "rgba(92,88,80,0.22)";
		g.fillRect(x, y, w, d);
		g.strokeStyle = "rgba(12,11,10,0.55)";
		g.lineWidth = 1.5;
		g.strokeRect(x, y, w, d);
	}
	// Cracks, wandering and forking.
	g.lineCap = "round";
	for (let i = 0; i < 90; i++) {
		let x = rand() * size;
		let y = rand() * size;
		let a = rand() * Math.PI * 2;
		g.strokeStyle = `rgba(10,9,8,${0.35 + rand() * 0.3})`;
		g.lineWidth = 1 + rand() * 1.2;
		g.beginPath();
		g.moveTo(x, y);
		const steps = 4 + Math.floor(rand() * 10);
		for (let k = 0; k < steps; k++) {
			a += (rand() - 0.5) * 1.1;
			const len = (0.15 + rand() * 0.5) * per;
			x += Math.cos(a) * len;
			y += Math.sin(a) * len;
			g.lineTo(x, y);
		}
		g.stroke();
	}
	// Each street: its lanes darkened where the wheels run, and oil between them.
	const along = (m: number, w: number, fill: () => string, alongX: boolean, step: number) => {
		for (let t = -half; t < half; t += step) {
			g.fillStyle = fill();
			if (alongX) g.fillRect(px(t), px(m - w / 2), step * per + 1, w * per);
			else g.fillRect(px(m - w / 2), px(t), w * per, step * per + 1);
		}
	};
	for (const line of LANES) {
		for (const alongX of [true, false]) {
			for (const off of [-2.55, -0.95, 0.95, 2.55]) {
				along(line + off, 0.5, () => `rgba(8,8,7,${0.08 + rand() * 0.1})`, alongX, 1.5);
				along(line + off, 0.22, () => `rgba(8,8,7,${0.05 + rand() * 0.08})`, alongX, 2.5);
			}
			for (let k = 0; k < 34; k++) {
				const t = -half + rand() * 2 * half;
				const m = line + (rand() > 0.5 ? 1 : -1) * (1.75 + (rand() - 0.5) * 0.8);
				const [x, y] = alongX ? [px(t), px(m)] : [px(m), px(t)];
				const r = (0.15 + rand() * 0.45) * per;
				g.save();
				g.translate(x, y);
				g.scale(alongX ? 1.8 : 1, alongX ? 1 : 1.8);
				const stain = g.createRadialGradient(0, 0, 0, 0, 0, r);
				stain.addColorStop(0, `rgba(6,6,5,${0.3 + rand() * 0.3})`);
				stain.addColorStop(0.6, "rgba(10,9,8,0.15)");
				stain.addColorStop(1, "rgba(10,9,8,0)");
				g.fillStyle = stain;
				g.fillRect(-r, -r, r * 2, r * 2);
				g.restore();
			}
		}
	}
	// Lane markings: dashes of faded off-white paint, worn through and grimed.
	const DASH = 1.2;
	const GAP = 0.9;
	const WIDTH = 0.14;
	for (const line of LANES) {
		for (const alongX of [true, false]) {
			for (let t = -half; t < half; t += DASH + GAP) {
				// Some barely there, some cut short.
				const worn = rand();
				const a = 0.3 + 0.45 * worn;
				const t0 = t + (rand() < 0.25 ? rand() * 0.5 : 0);
				const t1 = t + DASH - (rand() < 0.25 ? rand() * 0.5 : 0);
				g.fillStyle = css(0xc8c1a2, 1, a);
				const [x, y, w, d] = alongX
					? [px(t0), px(line - WIDTH / 2), (t1 - t0) * per, WIDTH * per]
					: [px(line - WIDTH / 2), px(t0), WIDTH * per, (t1 - t0) * per];
				g.fillRect(x, y, w, d);
				// Worn through in specks, back to the asphalt.
				for (let k = 0; k < 30; k++) {
					g.fillStyle = css(ASPHALT, 0.9 + rand() * 0.3, 0.3 + rand() * 0.5);
					const s = 1 + rand() * 3;
					g.fillRect(x + rand() * w - s / 2, y + rand() * d - s / 2, s, s);
				}
			}
		}
	}

	const paved = pavements(city);
	// Grime gathered in the gutter along every kerb.
	g.fillStyle = "rgba(14,12,10,0.32)";
	for (const r of paved) rect(r, 0.35);
	g.fillStyle = "rgba(14,12,10,0.25)";
	for (const r of paved) rect(r, 0.15);
	// Kerb stones, then the slabs inside them, each a shade of its own.
	g.fillStyle = css(0x7f7c75);
	for (const r of paved) rect(r);
	const small = SLAB / 2;
	for (const r of paved) {
		g.save();
		g.beginPath();
		g.rect(px(r.x0 + KERB), px(r.z0 + KERB), (r.x1 - r.x0 - 2 * KERB) * per, (r.z1 - r.z0 - 2 * KERB) * per);
		g.clip();
		slabs(r.x0, r.z0, r.x1, r.z1, small, 0x6f6d68, 0.045);
		g.restore();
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
			const bx = x + rand() * w;
			const bz = z + rand() * d;
			const r = (0.3 + rand() * 1.2) * per;
			const dust = g.createRadialGradient(bx, bz, 0, bx, bz, r);
			dust.addColorStop(0, "rgba(40,36,30,0.14)");
			dust.addColorStop(1, "rgba(40,36,30,0)");
			g.fillStyle = dust;
			g.fillRect(bx - r, bz - r, r * 2, r * 2);
		}
		g.restore();
	}

	// The plaza: big slabs, a few cracked or stained.
	slabs(-PLAZA, -PLAZA, PLAZA, PLAZA, SLAB, 0x68665f, 0.05);
	for (let k = 0; k < 60; k++) {
		const x = -PLAZA + rand() * 2 * PLAZA;
		const z = -PLAZA + rand() * 2 * PLAZA;
		const r = (0.2 + rand() * 0.9) * per;
		const stain = g.createRadialGradient(px(x), px(z), 0, px(x), px(z), r);
		stain.addColorStop(0, `rgba(20,18,14,${0.12 + rand() * 0.18})`);
		stain.addColorStop(1, "rgba(20,18,14,0)");
		g.fillStyle = stain;
		g.fillRect(px(x) - r, px(z) - r, r * 2, r * 2);
	}
	g.strokeStyle = "rgba(14,13,11,0.4)";
	g.lineWidth = 0.8;
	for (let k = 0; k < 18; k++) {
		// A crack across one slab, corner to corner-ish.
		const sx = SLAB_ORIGIN + Math.floor(rand() * ((2 * PLAZA) / SLAB)) * SLAB;
		const sz = SLAB_ORIGIN + Math.floor(rand() * ((2 * PLAZA) / SLAB)) * SLAB;
		g.beginPath();
		g.moveTo(px(sx + rand() * SLAB), px(sz));
		g.lineTo(px(sx + rand() * SLAB), px(sz + SLAB * (0.4 + rand() * 0.3)));
		g.lineTo(px(sx + rand() * SLAB), px(sz + SLAB));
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

	/** Slabs over a rectangle (metres), on the joint grid, each a shade of its own. */
	function slabs(x0: number, z0: number, x1: number, z1: number, step: number, base: number, spread: number) {
		const i0 = Math.floor((x0 - SLAB_ORIGIN) / step);
		const i1 = Math.ceil((x1 - SLAB_ORIGIN) / step);
		const j0 = Math.floor((z0 - SLAB_ORIGIN) / step);
		const j1 = Math.ceil((z1 - SLAB_ORIGIN) / step);
		for (let i = i0; i < i1; i++) {
			for (let j = j0; j < j1; j++) {
				const sx = Math.max(x0, SLAB_ORIGIN + i * step);
				const sz = Math.max(z0, SLAB_ORIGIN + j * step);
				const ex = Math.min(x1, SLAB_ORIGIN + (i + 1) * step);
				const ez = Math.min(z1, SLAB_ORIGIN + (j + 1) * step);
				if (ex <= sx || ez <= sz) continue;
				const k = 1 + (steady(i * 7919 + j * 104729 + Math.round(step * 100)) - 0.5) * 2 * spread;
				g.fillStyle = css(base, k);
				g.fillRect(px(sx), px(sz), (ex - sx) * per + 0.5, (ez - sz) * per + 0.5);
			}
		}
	}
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

/** What the street is made of and how wet it is (linear, 1024 px over the block). */
export function streetMask(city: CityDef): THREE.CanvasTexture {
	const size = 1024;
	const { canvas, g, rect, px, per } = sheet(city, size);
	g.fillStyle = "#000";
	g.fillRect(0, 0, size, size);
	// Paving: pavements and the plaza.
	g.fillStyle = "#f00";
	for (const r of pavements(city)) rect(r);
	g.fillRect(px(-PLAZA), px(-PLAZA), 2 * PLAZA * per, 2 * PLAZA * per);
	// Indoors: the ground storeys' floors (over the pavement they stand in).
	g.fillStyle = "#00f";
	for (const s of city.structures) {
		const space = s.inside?.space;
		if (!space) continue;
		g.fillRect(
			px(space.min.x) - 1,
			px(space.min.z) - 1,
			(space.max.x - space.min.x) * per + 2,
			(space.max.z - space.min.z) * per + 2,
		);
	}
	const img = g.getImageData(0, 0, size, size);
	const d = img.data;
	const paved = new Float32Array(size * size);
	for (let i = 0; i < paved.length; i++) paved[i] = (d[i * 4] as number) / 255;
	// The gutters: asphalt just off a kerb (paving close by, blurred out over half a metre).
	const near = boxBlur(paved, size, Math.round(0.5 * per));
	// Puddles in the low patches, at three sizes.
	const rand = dice(23);
	const big = noise(size, 9, rand);
	const mid = noise(size, 23, rand);
	const fine = noise(size, 61, rand);
	for (let i = 0; i < paved.length; i++) {
		const n = 0.4 * (big[i] as number) + 0.35 * (mid[i] as number) + 0.25 * (fine[i] as number);
		const p = paved[i] as number;
		const gutter = Math.min(1, (near[i] as number) * 2.2) * (1 - p);
		let wet = (n - 0.5) * 2.6 - 0.08 + gutter * 0.5 * Math.max(0, 1.6 * (fine[i] as number) - 0.35);
		// Paving drains: less stands on it.
		wet = wet * (1 - 0.2 * p) + 0.02 * p;
		if ((d[i * 4 + 2] as number) > 127) wet = 0;
		d[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, wet)) * 255);
		d[i * 4 + 3] = 255;
	}
	g.putImageData(img, 0, 0);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.NoColorSpace;
	tex.generateMipmaps = true;
	tex.minFilter = THREE.LinearMipmapLinearFilter;
	tex.anisotropy = 4;
	return tex;
}
