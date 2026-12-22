import {
	abs,
	cameraPosition,
	cameraViewMatrix,
	clamp,
	dFdx,
	dFdy,
	Fn,
	float,
	floor,
	fract,
	If,
	max,
	min,
	mix,
	normalWorld,
	normalWorldGeometry,
	positionWorld,
	reflect,
	sin,
	smoothstep,
	step,
	texture,
	uniform,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { USE_INDEX } from "../anim/floorDamage";
import { BRICK, type BuildingUse, INTERIOR, type StructureDef } from "../content/city";
import { SIGN_GLOW, SIGNS, type SignDef } from "../content/signs";
import { boardShiftNode, upperFloorMarks } from "./floorDamageNodes";
import { look, muted } from "./look";
import { ROOF, type RoofUniforms, roofNodes } from "./roofCover";
import { signPlans } from "./signPlans";
import { type SurfaceKind, surface } from "./surfaces";
import { WEATHER } from "./weather";
import { ROOMS, type RoomUniforms, roomNodes } from "./windowRooms";

/**
 * What a building's walls look like: brick in courses, cast concrete, stucco
 * or a glass curtain wall, with a stone band at each floor and windows two
 * chunks tall. A building is still a grid of chunks underneath, but nothing
 * here is drawn chunk by chunk: the wall's pattern is laid out in the world
 * (by where each point of a face is, not by which chunk it belongs to), so it
 * runs unbroken across the joins and the grid doesn't show.
 *
 * Everything is painted once, when the city is built.
 *
 * In a physically based look (the gritty one) every sheet is painted with
 * soot and rain streaks, and beside it a relief sheet laid out the same way:
 * the height of each point (recessed mortar and joins, sills and bands
 * standing proud), turned into normals once, and its roughness. The walls'
 * shader adds grime by where a point is in the world. All of it differs
 * between buildings only in textures and uniforms, so every building's walls
 * are still the same two shader programs.
 */

export type Palette = StructureDef["palette"];
type Colors = { wall: number; trim: number; roof: number };

/** Wall colours for each building palette (the comic look). */
export const PALETTES: Record<Palette, Colors> = {
	brick: { wall: 0x9c4a36, trim: 0xd9cbb3, roof: 0x4a4a4e },
	concrete: { wall: 0x9ea2a6, trim: 0x7d8186, roof: 0x55595e },
	stucco: { wall: 0xe0c9a0, trim: 0xf3ead6, roof: 0x6b5a4c },
	glass: { wall: 0x7f97a8, trim: 0xc9d3da, roof: 0x4c5660 },
};

/** The same, worn: sooty brick, stained grey concrete, a dirty grey-green render, dark glass. */
export const GRITTY_PALETTES: Record<Palette, Colors> = {
	// (Sooty, but light enough to read as brick in full shade under the grade.)
	brick: { wall: 0x6e4535, trim: 0x77726a, roof: 0x2b2d2f },
	concrete: { wall: 0x7c7f7e, trim: 0x626665, roof: 0x3a3d3e },
	stucco: { wall: 0x9b9c8a, trim: 0xaaa797, roof: 0x433e38 },
	glass: { wall: 0x2f3c44, trim: 0x50585b, roof: 0x313639 },
};

/**
 * How a sheet of walls and windows is painted, worn: its palette's colours
 * with any of them changed, and how its windows are glazed. Each palette has
 * a few, and each building is dressed in one of its palette's (`DRESS`), so
 * no two brick buildings need look alike. (A sheet is a texture: a building
 * painted from another is still the same shader program.)
 */
interface SheetSpec {
	wall?: number;
	trim?: number;
	/** Brick: the mortar; a second brick colour some are toward; and the share of bricks overfired dark, and pale. */
	mortar?: number;
	mix?: number;
	burnt?: number;
	pale?: number;
	/** How its windows are glazed, and the colour of their frames. */
	frames: "sash" | "georgian" | "casement" | "grid" | "bands";
	frame: number;
	/** A glass front: the colour of its coating, which is what it gives the sky back in (see `GLASS`). */
	coat?: number;
	seed: number;
}

const SHEETS: Record<Palette, readonly SheetSpec[]> = {
	brick: [
		// Sooty red with dark mortar, and sash windows.
		{ mortar: 0x4b4640, mix: 0x744030, burnt: 0.08, pale: 0.07, frames: "sash", frame: 0x1f2426, seed: 5 },
		// Warmer, orange-red stock in pale lime mortar, with small-paned windows painted white.
		{
			wall: 0x7c4630,
			trim: 0x8f897d,
			mortar: 0x857e72,
			mix: 0x8a5634,
			burnt: 0.05,
			pale: 0.12,
			frames: "georgian",
			frame: 0xc4c0b4,
			seed: 17,
		},
		// Dark purple-brown, hard and smooth, with plain dark casements.
		{
			wall: 0x5d3a32,
			trim: 0x6e6a63,
			mortar: 0x5c5851,
			mix: 0x4c3436,
			burnt: 0.2,
			pale: 0.04,
			frames: "casement",
			frame: 0x1a1d20,
			seed: 29,
		},
	],
	concrete: [{ frames: "casement", frame: 0x2b2f31, seed: 9 }],
	// (Render is painted a plain light grey, and coloured building by building: see `Dress.tint`.)
	stucco: [
		{ wall: 0xa9a49a, trim: 0xb8b4aa, frames: "sash", frame: 0x272b2d, seed: 13 },
		{ wall: 0xa9a49a, trim: 0xb8b4aa, frames: "casement", frame: 0xcfcbc1, seed: 31 },
	],
	glass: [
		{ frames: "grid", frame: 0x50585b, coat: 0xd3e2e6, seed: 3 },
		// Bronze glass in dark frames, in bands.
		{ wall: 0x3b3631, trim: 0x3d3b37, frames: "bands", frame: 0x34332f, coat: 0xe6d3bb, seed: 7 },
	],
};

/** How each building is dressed (the gritty look): by name, or else by its palette and its name. */
interface Dress {
	/** Which of its palette's sheets. */
	sheet: number;
	/** Its walls' colour, as a share of the sheet's (render is painted grey, and coloured by this). */
	tint: readonly [number, number, number];
	/** How weathered it is (1: as painted). */
	soot: number;
	/** What its roof is covered with, and the stone along its edge. */
	roof: "felt" | "gravel" | "pavers";
	coping: number;
	/** Its ground storey grooved, as a bank's or an old house's render is. */
	rustic: boolean;
}

const DRESS: Record<string, Partial<Dress>> = {
	"Corner shop": { sheet: 0, roof: "felt", soot: 1.1 },
	Apartments: { sheet: 1, roof: "gravel", soot: 1.2, coping: 0x8f897d },
	Warehouse: { sheet: 2, roof: "felt", soot: 1.35 },
	Diner: { sheet: 0, roof: "gravel", soot: 0.85, tint: [1.06, 1, 0.97] },
	Bookshop: { sheet: 1, roof: "felt", soot: 1 },
	Kiosk: { sheet: 0, roof: "felt", tint: [1.08, 1, 0.84], soot: 1.05 },
	"Petrol station": { sheet: 1, roof: "felt", tint: [1.12, 1.11, 1.07], soot: 0.8 },
	Newsstand: { sheet: 1, roof: "felt", tint: [1.12, 0.9, 0.76], soot: 1.15 },
	Forecourt: { sheet: 1, roof: "felt", tint: [1.12, 1.11, 1.07], soot: 0.7 },
	Bank: { sheet: 0, roof: "gravel", tint: [1.04, 1.01, 0.96], soot: 1.1, rustic: true, coping: 0xa39e93 },
	Offices: { sheet: 0, roof: "pavers", soot: 0.8 },
	Hotel: { sheet: 1, roof: "pavers", soot: 0.9 },
	"Bus shelter": { sheet: 0, roof: "felt", soot: 0.7 },
};

/** A steady number in 0..1 from a name. */
function nameRoll(name: string, salt = 0): number {
	let h = 2166136261 ^ salt;
	for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
	return ((h >>> 0) % 10007) / 10007;
}

function dressOf(structure: StructureDef): Dress {
	const set = DRESS[structure.name] ?? {};
	const sheets = SHEETS[structure.palette].length;
	const roll = nameRoll(structure.name);
	return {
		sheet: Math.min(sheets - 1, set.sheet ?? Math.floor(roll * sheets)),
		tint: set.tint ?? [1, 1, 1],
		soot: set.soot ?? 0.8 + 0.5 * nameRoll(structure.name, 1),
		roof: set.roof ?? (roll < 0.5 ? "felt" : "gravel"),
		coping: set.coping ?? 0x9e998f,
		rustic: set.rustic ?? false,
	};
}

/** Is the look in use physically based (and so worn, with relief)? */
function pbr(): boolean {
	return look().shading === "pbr";
}

/** A palette's colours, in the look in use. */
export function paletteOf(palette: Palette): Colors {
	return (pbr() ? GRITTY_PALETTES : PALETTES)[palette];
}

/** A colour of a room (plaster, floor, skirting), in the look in use: muted in the gritty one. */
export function indoor(hex: number): number {
	return pbr() ? new THREE.Color(muted(hex, 1.2)).multiplyScalar(0.82).getHex() : hex;
}

/** A canvas texture drawn once by `paint`. */
export function canvasTexture(w: number, h: number, paint: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	paint(canvas.getContext("2d") as CanvasRenderingContext2D);
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	return tex;
}

/** A colour as CSS, made lighter or darker by `k`. */
function css(hex: number, k = 1): string {
	const c = (shift: number) => Math.max(0, Math.min(255, Math.round(((hex >> shift) & 255) * k)));
	return `rgb(${c(16)},${c(8)},${c(0)})`;
}

/** The same numbers every time (the walls look the same every visit). */
function dice(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
}

/** A wall tile is two columns of chunks wide and one storey tall (about 2 m by 3 m). */
const TILE_W = 512;
const TILE_H = 768;

/** Draw something at a point and again wherever it wraps round the tile's edges, so the tile repeats without a seam. */
function wrapped(x: number, y: number, reach: number, draw: (x: number, y: number) => void): void {
	for (const ox of [-TILE_W, 0, TILE_W]) {
		for (const oy of [-TILE_H, 0, TILE_H]) {
			const px = x + ox;
			const py = y + oy;
			if (px < -reach || px > TILE_W + reach || py < -reach || py > TILE_H + reach) continue;
			draw(px, py);
		}
	}
}

/** Soft patches of light and dark: weather, patching, uneven mixing. */
function mottle(g: CanvasRenderingContext2D, rand: () => number, count: number, strength: number): void {
	for (let i = 0; i < count; i++) {
		const r = 30 + rand() * 90;
		const dark = rand() > 0.45;
		wrapped(rand() * TILE_W, rand() * TILE_H, r, (x, y) => {
			const blot = g.createRadialGradient(x, y, 0, x, y, r);
			blot.addColorStop(0, dark ? `rgba(0,0,0,${strength})` : `rgba(255,255,255,${strength})`);
			blot.addColorStop(1, "rgba(0,0,0,0)");
			g.fillStyle = blot;
			g.fillRect(x - r, y - r, r * 2, r * 2);
		});
	}
}

/**
 * Cloudy noise over a whole sheet, 0 to 1, repeating at its edges: value
 * noise on a lattice of `cx` by `cy` cells, and as many finer octaves as
 * asked, each half as strong. (Weathering painted with it has no shape of
 * its own: round blots of it looked like stickers.)
 */
function noiseField(w: number, h: number, seed: number, cx: number, cy: number, octaves = 4): Float32Array {
	const out = new Float32Array(w * h);
	const ease = (t: number) => t * t * (3 - 2 * t);
	let amp = 1;
	let total = 0;
	for (let o = 0; o < octaves; o++) {
		const nx = cx << o;
		const ny = cy << o;
		const rand = dice(seed * 7919 + o * 104729 + 12345);
		for (let i = 0; i < 4; i++) rand();
		const lattice = Float32Array.from({ length: nx * ny }, rand);
		for (let y = 0; y < h; y++) {
			const fy = (y / h) * ny;
			const y0 = Math.floor(fy);
			const ty = ease(fy - y0);
			const r0 = (y0 % ny) * nx;
			const r1 = ((y0 + 1) % ny) * nx;
			for (let x = 0; x < w; x++) {
				const fx = (x / w) * nx;
				const x0 = Math.floor(fx);
				const tx = ease(fx - x0);
				const xa = x0 % nx;
				const xb = (x0 + 1) % nx;
				const a = (lattice[r0 + xa] as number) + ((lattice[r0 + xb] as number) - (lattice[r0 + xa] as number)) * tx;
				const b = (lattice[r1 + xa] as number) + ((lattice[r1 + xb] as number) - (lattice[r1 + xa] as number)) * tx;
				out[y * w + x] = (out[y * w + x] as number) + (a + (b - a) * ty) * amp;
			}
		}
		total += amp;
		amp *= 0.5;
	}
	for (let i = 0; i < out.length; i++) out[i] = (out[i] as number) / total;
	return out;
}

/** Paint a field over a canvas, a pixel at a time: `paint` gives each its colour and how much of it (null: nothing). */
function overlay(
	g: CanvasRenderingContext2D,
	w: number,
	h: number,
	paint: (i: number, x: number, y: number) => readonly [number, number, number, number] | null,
): void {
	const canvas = document.createElement("canvas");
	canvas.width = w;
	canvas.height = h;
	const c = canvas.getContext("2d") as CanvasRenderingContext2D;
	const img = c.createImageData(w, h);
	const d = img.data;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const i = y * w + x;
			const p = paint(i, x, y);
			if (!p) continue;
			d[i * 4] = p[0];
			d[i * 4 + 1] = p[1];
			d[i * 4 + 2] = p[2];
			d[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, p[3])) * 255);
		}
	}
	c.putImageData(img, 0, 0);
	g.drawImage(canvas, 0, 0);
}

/** Add to a grey layer of a relief, a texel at a time. */
function nudge(
	layer: CanvasRenderingContext2D,
	w: number,
	h: number,
	by: (i: number, x: number, y: number) => number,
): void {
	const img = layer.getImageData(0, 0, w, h);
	const d = img.data;
	for (let y = 0; y < h; y++) {
		for (let x = 0; x < w; x++) {
			const i = y * w + x;
			const v = Math.max(0, Math.min(255, (d[i * 4] as number) + by(i, x, y)));
			d[i * 4] = v;
			d[i * 4 + 1] = v;
			d[i * 4 + 2] = v;
		}
	}
	layer.putImageData(img, 0, 0);
}

/**
 * What a sheet's relief is painted on, beside its colours and laid out the
 * same way: a height (128 is the wall's face; lower is recessed, higher
 * stands proud), a roughness (0 to 255), and, for windows, where a lamp is
 * on behind the glass. Each is a grey canvas.
 */
class Relief {
	readonly h: CanvasRenderingContext2D;
	readonly r: CanvasRenderingContext2D;
	readonly glow: CanvasRenderingContext2D | null;
	constructor(
		readonly w: number,
		readonly height: number,
		glows: boolean,
	) {
		const layer = (fill: string) => {
			const canvas = document.createElement("canvas");
			canvas.width = w;
			canvas.height = height;
			const g = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
			g.fillStyle = fill;
			g.fillRect(0, 0, w, height);
			return g;
		};
		this.h = layer("rgb(128,128,128)");
		this.r = layer("rgb(220,220,220)");
		this.glow = glows ? layer("rgb(0,0,0)") : null;
	}

	/** A box at a height and a roughness (null: that is left as it is). */
	box(x: number, y: number, w: number, h: number, height: number | null, rough: number | null, alpha = 1): void {
		if (height !== null) {
			this.h.fillStyle = grey(height, alpha);
			this.h.fillRect(x, y, w, h);
		}
		if (rough !== null) {
			this.r.fillStyle = grey(rough, alpha);
			this.r.fillRect(x, y, w, h);
		}
	}

	/** Mark where the glass can be seen through (255), or not (0). */
	see(x: number, y: number, w: number, h: number, v: number): void {
		if (!this.glow) return;
		this.glow.fillStyle = grey(v);
		this.glow.fillRect(x, y, w, h);
	}

	/** A round pit or boss. */
	dot(x: number, y: number, radius: number, height: number, rough: number): void {
		for (const [g, v] of [
			[this.h, height],
			[this.r, rough],
		] as const) {
			g.fillStyle = grey(v);
			g.beginPath();
			g.arc(x, y, radius, 0, Math.PI * 2);
			g.fill();
		}
	}
}

function grey(v: number, alpha = 1): string {
	const c = Math.round(Math.max(0, Math.min(255, v)));
	return alpha >= 1 ? `rgb(${c},${c},${c})` : `rgba(${c},${c},${c},${alpha})`;
}

/**
 * A relief's maps, as one texture: the slope of its height as a normal (x
 * along the wall, y up it), its roughness, and its glow. The height is
 * softened a little first, so every edge has a bevel to catch the light.
 * `depth`: how many texels deep the full range of height is.
 */
function bakeRelief(R: Relief, depth: number, wrap: boolean): THREE.DataTexture {
	const { w, height: H } = R;
	const hd = R.h.getImageData(0, 0, w, H).data;
	const rd = R.r.getImageData(0, 0, w, H).data;
	const gd = R.glow ? R.glow.getImageData(0, 0, w, H).data : null;
	const n = w * H;
	const raw = new Float32Array(n);
	for (let i = 0; i < n; i++) raw[i] = (hd[i * 4] as number) / 255;
	const xAt = (x: number) => (wrap ? (x + w) % w : Math.max(0, Math.min(w - 1, x)));
	const yAt = (y: number) => (wrap ? (y + H) % H : Math.max(0, Math.min(H - 1, y)));
	// (Blurred once, three texels across: along the rows, then down the columns.)
	const across = new Float32Array(n);
	for (let y = 0; y < H; y++) {
		const r = y * w;
		for (let x = 0; x < w; x++) {
			across[r + x] = ((raw[r + xAt(x - 1)] as number) + (raw[r + x] as number) + (raw[r + xAt(x + 1)] as number)) / 3;
		}
	}
	const soft = new Float32Array(n);
	for (let y = 0; y < H; y++) {
		const above = yAt(y - 1) * w;
		const r = y * w;
		const below = yAt(y + 1) * w;
		for (let x = 0; x < w; x++) {
			soft[r + x] = ((across[above + x] as number) + (across[r + x] as number) + (across[below + x] as number)) / 3;
		}
	}
	const out = new Uint8Array(n * 4);
	const at = (rowStart: number, col: number) => soft[rowStart + col] as number;
	for (let y = 0; y < H; y++) {
		// (A canvas texture is flipped as it's sent: its top row is the top of the wall. So is this.)
		const row = H - 1 - y;
		const above = yAt(y - 1) * w;
		const r = y * w;
		const below = yAt(y + 1) * w;
		for (let x = 0; x < w; x++) {
			const left = xAt(x - 1);
			const right = xAt(x + 1);
			const dx =
				at(above, right) + 2 * at(r, right) + at(below, right) - at(above, left) - 2 * at(r, left) - at(below, left);
			// (Down the canvas is down the wall: the slope up it is the other way.)
			const dy =
				at(below, left) + 2 * at(below, x) + at(below, right) - at(above, left) - 2 * at(above, x) - at(above, right);
			const nx = (-dx / 8) * depth;
			const ny = (dy / 8) * depth;
			const l = Math.hypot(nx, ny, 1);
			const i = y * w + x;
			const o = (row * w + x) * 4;
			out[o] = Math.round((nx / l / 2 + 0.5) * 255);
			out[o + 1] = Math.round((ny / l / 2 + 0.5) * 255);
			out[o + 2] = rd[i * 4] as number;
			out[o + 3] = gd ? (gd[i * 4] as number) : 0;
		}
	}
	const t = new THREE.DataTexture(out, w, H, THREE.RGBAFormat);
	t.wrapS = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
	t.wrapT = wrap ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = 8;
	t.colorSpace = THREE.NoColorSpace;
	t.needsUpdate = true;
	return t;
}

/**
 * The band of stone along the bottom of each storey (a plinth, on the ground
 * floor), standing a little proud of the wall: lit along its top, with its
 * shadow on the storey below.
 */
function floorBand(g: CanvasRenderingContext2D, color: number, height: number, R: Relief | null = null): void {
	const top = TILE_H - height;
	g.fillStyle = css(color);
	g.fillRect(0, top, TILE_W, height);
	g.fillStyle = css(color, 1.1);
	g.fillRect(0, top, TILE_W, 4);
	g.fillStyle = css(color, 0.8);
	g.fillRect(0, TILE_H - 5, TILE_W, 5);
	// (The storey below starts where this tile does.)
	const shade = g.createLinearGradient(0, 0, 0, 16);
	shade.addColorStop(0, "rgba(0,0,0,0.3)");
	shade.addColorStop(1, "rgba(0,0,0,0)");
	g.fillStyle = shade;
	g.fillRect(0, 0, TILE_W, 16);
	if (!R) return;
	// Proud of the wall, with a weathered top (rougher where the rain sits) and a drip at its foot.
	R.box(0, top, TILE_W, height, 200, 195);
	R.box(0, top, TILE_W, 5, 215, 235);
	R.box(0, TILE_H - 4, TILE_W, 4, 185, null);
	// Grime along its top, where dirt settles, and its underside's shadow is darker.
	g.fillStyle = "rgba(20,18,14,0.28)";
	g.fillRect(0, top, TILE_W, 6);
}

/**
 * Weather on a wall (the gritty look): soot washed down from the ledge above
 * (the band of the storey over this one), streaks where rain has run off it,
 * and dirt gathering over the band at the foot.
 */
function weather(g: CanvasRenderingContext2D, rand: () => number, band: number, strength = 1): void {
	const soot = g.createLinearGradient(0, 0, 0, 300);
	soot.addColorStop(0, `rgba(16,14,12,${0.34 * strength})`);
	soot.addColorStop(1, "rgba(16,14,12,0)");
	g.fillStyle = soot;
	g.fillRect(0, 0, TILE_W, 300);
	const foot = TILE_H - band;
	const settle = g.createLinearGradient(0, foot - 110, 0, foot);
	settle.addColorStop(0, "rgba(24,22,16,0)");
	settle.addColorStop(1, `rgba(24,22,16,${0.24 * strength})`);
	g.fillStyle = settle;
	g.fillRect(0, foot - 110, TILE_W, 110);
	for (let i = 0; i < 46; i++) {
		const x = rand() * TILE_W;
		const from = 10 + rand() * 14;
		const len = 90 + rand() * rand() * 560;
		const width = 1.5 + rand() * 8;
		const a = (0.06 + rand() * 0.2) * strength;
		wrapped(x, from, width, (px, py) => {
			const streak = g.createLinearGradient(0, py, 0, py + len);
			streak.addColorStop(0, `rgba(14,12,10,${a})`);
			streak.addColorStop(0.6, `rgba(14,12,10,${a * 0.5})`);
			streak.addColorStop(1, "rgba(14,12,10,0)");
			g.fillStyle = streak;
			g.fillRect(px, py, width, len);
		});
	}
}

function brick(
	g: CanvasRenderingContext2D,
	colors: Colors,
	R: Relief | null = null,
	spec: SheetSpec | null = null,
): void {
	if (R) {
		wornBrick(g, colors, R, spec ?? (SHEETS.brick[0] as SheetSpec));
		return;
	}
	const rand = dice(5);
	g.fillStyle = "#b3a797";
	g.fillRect(0, 0, TILE_W, TILE_H);
	const { courses, perRow, h, w } = brickGrid();
	for (let row = 0; row < courses; row++) {
		// (A brick cut by the tile's edge is one brick: the same colour both sides.)
		const shades = Array.from({ length: perRow }, () => {
			const roll = rand();
			return roll < 0.08 ? 0.68 + 0.1 * rand() : roll > 0.93 ? 1.16 : 0.88 + 0.24 * rand();
		});
		const shift = (courses - 1 - row) % 2 === 1 ? w / 2 : 0;
		for (let i = -1; i < perRow; i++) {
			const x = i * w + shift;
			const shade = shades[(i + perRow) % perRow] as number;
			g.fillStyle = css(colors.wall, shade);
			g.fillRect(x + 2, row * h + 2, w - 3, h - 3);
			// A little light along the top of each, so the courses read from a distance.
			g.fillStyle = "rgba(255,255,255,0.07)";
			g.fillRect(x + 2, row * h + 2, w - 3, 3);
		}
	}
	mottle(g, rand, 26, 0.07);
	// (Two courses deep, so it ends on a joint.)
	floorBand(g, colors.trim, Math.round(2 * h));
}

/**
 * The bricks the simulation lays (see BRICK): a tile is a storey of three rows of chunks, and two chunks
 * across, so 36 courses up and 8 bricks across. Counting up from the storey's floor (the bottom of the
 * sheet, which is drawn upside down), odd courses are shifted half a brick: so a brick painted here is
 * a brick that can come out of the wall.
 */
function brickGrid(): { courses: number; perRow: number; h: number; w: number } {
	const courses = BRICK.courses * 3;
	const perRow = BRICK.halves;
	return { courses, perRow, h: TILE_H / courses, w: TILE_W / perRow };
}

/**
 * Worn brick: each brick its own shade and a little its own colour, some
 * overfired dark and some pale, flecked, its face never quite flat and its
 * arrises chipped; set in mortar sunk back between them (in shadow under
 * each brick above it); soot, and white salt bloomed out of it where it's
 * been wet.
 */
function wornBrick(g: CanvasRenderingContext2D, colors: Colors, R: Relief, spec: SheetSpec): void {
	const rand = dice(spec.seed);
	const mortar = spec.mortar ?? 0x4b4640;
	g.fillStyle = css(mortar);
	g.fillRect(0, 0, TILE_W, TILE_H);
	R.box(0, 0, TILE_W, TILE_H, 58, 250);
	const { courses, perRow, h, w } = brickGrid();
	const second = spec.mix ?? colors.wall;
	const burnt = spec.burnt ?? 0.08;
	const pale = spec.pale ?? 0.07;
	/** A colour between the two brick colours, made lighter or darker. */
	const brickColour = (toward: number, shade: number): number => {
		const a = new THREE.Color(colors.wall).lerp(new THREE.Color(second), toward).multiplyScalar(shade);
		return a.getHex();
	};
	for (let row = 0; row < courses; row++) {
		// (A brick cut by the tile's edge is one brick: the same both sides.)
		const bricks = Array.from({ length: perRow }, () => {
			const roll = rand();
			const shade = roll < burnt ? 0.62 + 0.12 * rand() : roll > 1 - pale ? 1.14 + 0.08 * rand() : 0.86 + 0.26 * rand();
			return { shade, toward: rand(), chips: rand(), flecks: Math.floor(rand() * 7), seed: Math.floor(rand() * 1e6) };
		});
		const shift = (courses - 1 - row) % 2 === 1 ? w / 2 : 0;
		const y = row * h;
		for (let i = -1; i < perRow; i++) {
			const x = i * w + shift;
			const b = bricks[(i + perRow) % perRow] as (typeof bricks)[number];
			const colour = brickColour(b.toward, b.shade);
			g.fillStyle = css(colour);
			g.fillRect(x + 2, y + 2, w - 3, h - 3);
			// Fired unevenly: one end, or its top, a shade off the rest.
			const across = g.createLinearGradient(x, 0, x + w, 0);
			const end = b.toward > 0.5 ? 0.1 : -0.08;
			across.addColorStop(0, `rgba(${end > 0 ? "0,0,0" : "255,240,220"},${Math.abs(end)})`);
			across.addColorStop(1, "rgba(0,0,0,0)");
			g.fillStyle = across;
			g.fillRect(x + 2, y + 2, w - 3, h - 3);
			// Each brick sits a little in or out, the burnt ones harder and smoother.
			R.box(x + 2, y + 2, w - 3, h - 3, 150 + (b.shade - 1) * 60, 214 - (b.shade < 0.8 ? 34 : 0));
			const r2 = dice(b.seed + 1);
			// Flecks of grit and iron in the clay.
			for (let k = 0; k < b.flecks; k++) {
				const fx = x + 4 + r2() * (w - 8);
				const fy = y + 4 + r2() * (h - 8);
				g.fillStyle = r2() > 0.4 ? css(colour, 0.55) : css(colour, 1.3);
				g.fillRect(fx, fy, 1 + r2() * 2, 1 + r2() * 1.5);
			}
			// An arris knocked off here and there, the mortar showing in the chip.
			if (b.chips > 0.62) {
				const cx = r2() > 0.5 ? x + 2 : x + w - 1;
				const cy = r2() > 0.5 ? y + 2 : y + h - 1;
				const s = 3 + r2() * 5;
				const sx = cx === x + 2 ? 1 : -1;
				const sy = cy === y + 2 ? 1 : -1;
				for (const [ctx, fill] of [
					[g, css(colour, 0.7)],
					[R.h, grey(92)],
					[R.r, grey(240)],
				] as const) {
					ctx.fillStyle = fill;
					ctx.beginPath();
					ctx.moveTo(cx, cy);
					ctx.lineTo(cx + sx * s, cy);
					ctx.lineTo(cx, cy + sy * s * 0.7);
					ctx.fill();
				}
			}
		}
		// The joint under each course is in the shadow of the brick over it; the one over it catches the light.
		g.fillStyle = "rgba(0,0,0,0.32)";
		g.fillRect(0, y + h - 1, TILE_W, 2);
		g.fillStyle = "rgba(255,255,255,0.05)";
		g.fillRect(0, y + 1, TILE_W, 1);
	}
	// The faces are never flat: a little rough, and dished here and there.
	const grain = noiseField(TILE_W, TILE_H, spec.seed + 3, 32, 48, 3);
	nudge(R.h, TILE_W, TILE_H, (i) => ((grain[i] as number) - 0.5) * 26);
	// Weather: a faint cloud of soot over all of it, with no shape of its own. (What has a shape, the salt along a
	// tide line and the runs of dirt, is laid on in the shader, by where it is, so it doesn't repeat with the sheet.)
	const cloud = noiseField(TILE_W, TILE_H, spec.seed + 5, 3, 4, 4);
	overlay(g, TILE_W, TILE_H, (i) => {
		const c = (cloud[i] as number) - 0.5;
		return c > 0 ? [18, 15, 12, c * 0.3] : [255, 246, 232, -c * 0.08];
	});
	weather(g, rand, 44, 0.75);
	// (Two courses deep, so it ends on a joint.)
	floorBand(g, colors.trim, Math.round(2 * h), R);
}

function concrete(g: CanvasRenderingContext2D, colors: Colors, R: Relief | null = null): void {
	const rand = dice(9);
	g.fillStyle = css(colors.wall);
	g.fillRect(0, 0, TILE_W, TILE_H);
	R?.box(0, 0, TILE_W, TILE_H, 140, 212);
	if (R) {
		// Cast against plywood: each pour a cloud of lighter and darker (no shape of its own), the faint seams of
		// the sheets, and a fine roughness over the face.
		const cloud = noiseField(TILE_W, TILE_H, 41, 4, 6, 5);
		overlay(g, TILE_W, TILE_H, (i) => {
			const c = (cloud[i] as number) - 0.5;
			return c > 0 ? [20, 18, 15, c * 0.34] : [255, 250, 240, -c * 0.22];
		});
		g.fillStyle = "rgba(0,0,0,0.08)";
		g.fillRect(TILE_W / 4 + TILE_W / 2, 0, 1, TILE_H);
		g.fillRect(0, TILE_H / 4, TILE_W, 1);
		const grain = noiseField(TILE_W, TILE_H, 43, 64, 96, 2);
		nudge(R.h, TILE_W, TILE_H, (i) => ((grain[i] as number) - 0.5) * 14);
	} else mottle(g, rand, 40, 0.06);
	for (let i = 0; i < 2600; i++) {
		g.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.07)";
		g.fillRect(rand() * TILE_W, rand() * TILE_H, 2, 2);
	}
	// Cast in panels, two columns wide and half a storey tall (the joins fall mid-chunk, not on the grid).
	const joins = { x: TILE_W / 4, y: [TILE_H / 2 - 22, TILE_H - 22] };
	// Streaks where rain has run down from the joins.
	for (let i = 0; i < 16; i++) {
		const x = rand() * TILE_W;
		const from = joins.y[i % 2] as number;
		const len = 50 + rand() * 170;
		wrapped(x, from, len, (px, py) => {
			const streak = g.createLinearGradient(0, py, 0, py + len);
			streak.addColorStop(0, R ? "rgba(0,0,0,0.2)" : "rgba(0,0,0,0.1)");
			streak.addColorStop(1, "rgba(0,0,0,0)");
			g.fillStyle = streak;
			g.fillRect(px, py, 5 + ((i * 7) % 9), len);
		});
	}
	g.fillStyle = "rgba(0,0,0,0.32)";
	g.fillRect(joins.x - 1, 0, 3, TILE_H);
	g.fillRect(0, joins.y[0] as number, TILE_W, 3);
	g.fillStyle = "rgba(255,255,255,0.14)";
	g.fillRect(joins.x + 2, 0, 2, TILE_H);
	g.fillRect(0, (joins.y[0] as number) + 3, TILE_W, 2);
	if (R) {
		R.box(joins.x - 2, 0, 5, TILE_H, 40, 245);
		R.box(0, (joins.y[0] as number) - 1, TILE_W, 5, 40, 245);
	}
	// The holes the formwork's ties left.
	for (const y of [TILE_H * 0.14, TILE_H * 0.36, TILE_H * 0.62, TILE_H * 0.84]) {
		for (const x of [joins.x + 56, joins.x + TILE_W / 2, joins.x + TILE_W - 56]) {
			wrapped(x, y, 8, (px, py) => {
				g.fillStyle = "rgba(0,0,0,0.34)";
				g.beginPath();
				g.arc(px, py, 5, 0, Math.PI * 2);
				g.fill();
				g.fillStyle = "rgba(255,255,255,0.16)";
				g.beginPath();
				g.arc(px + 1, py + 2, 3, 0, Math.PI * 2);
				g.fill();
				R?.dot(px, py, 6, 30, 250);
			});
		}
	}
	if (R) {
		// Rust bleeding from a few of the ties.
		for (let i = 0; i < 5; i++) {
			const x = joins.x + 56 + Math.floor(rand() * 3) * (TILE_W / 2 - 56);
			const y = TILE_H * ([0.14, 0.36, 0.62, 0.84][Math.floor(rand() * 4)] as number);
			wrapped(x, y, 10, (px, py) => {
				const run = g.createLinearGradient(0, py, 0, py + 90);
				run.addColorStop(0, "rgba(96,52,24,0.32)");
				run.addColorStop(1, "rgba(96,52,24,0)");
				g.fillStyle = run;
				g.fillRect(px - 2, py, 5, 90);
			});
		}
		weather(g, rand, 44, 0.9);
	}
	floorBand(g, colors.trim, 44, R);
}

function stucco(g: CanvasRenderingContext2D, colors: Colors, R: Relief | null = null): void {
	if (R) {
		wornStucco(g, colors, R);
		return;
	}
	const rand = dice(13);
	g.fillStyle = css(colors.wall);
	g.fillRect(0, 0, TILE_W, TILE_H);
	mottle(g, rand, 46, 0.05);
	for (let i = 0; i < 4200; i++) {
		g.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.06)" : "rgba(90,60,20,0.07)";
		g.fillRect(rand() * TILE_W, rand() * TILE_H, 2, 2);
	}
	// Hairline cracks.
	g.strokeStyle = "rgba(70,50,30,0.3)";
	g.lineWidth = 1.5;
	for (let i = 0; i < 3; i++) {
		let x = 60 + rand() * (TILE_W - 120);
		let y = 90 + rand() * (TILE_H - 420);
		g.beginPath();
		g.moveTo(x, y);
		for (let k = 0; k < 7; k++) {
			x += (rand() - 0.5) * 34;
			y += 14 + rand() * 26;
			g.lineTo(x, y);
		}
		g.stroke();
	}
	// Grime gathering above the band.
	const grime = g.createLinearGradient(0, TILE_H - 150, 0, TILE_H - 40);
	grime.addColorStop(0, "rgba(60,45,25,0)");
	grime.addColorStop(1, "rgba(60,45,25,0.16)");
	g.fillStyle = grime;
	g.fillRect(0, TILE_H - 150, TILE_W, 110);
	floorBand(g, colors.trim, 40);
}

/**
 * Worn render: trowelled on, so never quite flat (broad undulations in its
 * relief, a sand grain over them), its colour cloudy where it has weathered
 * unevenly, with no shape to it. (What comes and goes across a building,
 * the soot and the streaks, is laid on in the shader by where a point is,
 * so it doesn't repeat with the sheet: anything with a shape of its own,
 * painted here, came back every two metres like a sticker.)
 */
function wornStucco(g: CanvasRenderingContext2D, colors: Colors, R: Relief): void {
	const rand = dice(13);
	g.fillStyle = css(colors.wall);
	g.fillRect(0, 0, TILE_W, TILE_H);
	R.box(0, 0, TILE_W, TILE_H, 140, 226);
	const cloud = noiseField(TILE_W, TILE_H, 51, 3, 4, 5);
	const trowel = noiseField(TILE_W, TILE_H, 53, 8, 12, 3);
	const sand = noiseField(TILE_W, TILE_H, 57, 128, 192, 1);
	overlay(g, TILE_W, TILE_H, (i) => {
		const c = (cloud[i] as number) - 0.5 + ((sand[i] as number) - 0.5) * 0.25;
		return c > 0 ? [40, 32, 22, c * 0.3] : [255, 252, 244, -c * 0.26];
	});
	nudge(R.h, TILE_W, TILE_H, (i) => ((trowel[i] as number) - 0.5) * 12 + ((sand[i] as number) - 0.5) * 10);
	nudge(R.r, TILE_W, TILE_H, (i) => ((sand[i] as number) - 0.5) * 30);
	// Grime gathering above the band.
	const grime = g.createLinearGradient(0, TILE_H - 150, 0, TILE_H - 40);
	grime.addColorStop(0, "rgba(60,45,25,0)");
	grime.addColorStop(1, "rgba(60,45,25,0.16)");
	g.fillStyle = grime;
	g.fillRect(0, TILE_H - 150, TILE_W, 110);
	weather(g, rand, 40, 0.7);
	floorBand(g, colors.trim, 40, R);
}

/** A glass building's solid panels (between its bands of windows, and at its corners): dark glass in a frame. */
function curtainWall(g: CanvasRenderingContext2D, colors: Colors, R: Relief | null = null): void {
	const cell = TILE_W / 2;
	for (let col = 0; col < 2; col++) {
		for (let row = 0; row < 3; row++) {
			const x = col * cell;
			const y = row * cell;
			const pane = g.createLinearGradient(x, y, x + cell, y + cell);
			pane.addColorStop(0, css(colors.wall, 0.86));
			pane.addColorStop(1, css(colors.wall, 0.58));
			g.fillStyle = pane;
			g.fillRect(x, y, cell, cell);
			// (Worn, the sky's reflection is the environment's, not painted.)
			g.fillStyle = R ? "rgba(255,255,255,0.025)" : "rgba(255,255,255,0.07)";
			g.beginPath();
			g.moveTo(x + 40, y + cell);
			g.lineTo(x + 130, y);
			g.lineTo(x + 176, y);
			g.lineTo(x + 86, y + cell);
			g.fill();
			// Each pane a touch out of flat, as big glass is, and filmed with dirt toward its foot.
			R?.box(x, y, cell, cell, 118 + ((col * 3 + row) % 4) * 4, 22 + ((col + row) % 3) * 8);
			if (R) {
				const film = g.createLinearGradient(0, y + cell * 0.55, 0, y + cell);
				film.addColorStop(0, "rgba(40,38,32,0)");
				film.addColorStop(1, "rgba(40,38,32,0.22)");
				g.fillStyle = film;
				g.fillRect(x, y, cell, cell);
				R.r.fillStyle = "rgba(120,120,120,0.35)";
				R.r.fillRect(x, y + cell * 0.8, cell, cell * 0.2);
			}
		}
	}
	frame(g, colors.trim, 2, 3, TILE_W, TILE_H, R);
}

/** The bars of a curtain wall: round every pane of a grid. */
function frame(
	g: CanvasRenderingContext2D,
	color: number,
	cols: number,
	rows: number,
	w: number,
	h: number,
	R: Relief | null = null,
	ox = 0,
): void {
	const bar = 10;
	for (let c = 0; c <= cols; c++) {
		const x = (c * w) / cols;
		g.fillStyle = css(color);
		g.fillRect(x - bar / 2, 0, bar, h);
		g.fillStyle = css(color, 0.7);
		g.fillRect(x + bar / 2 - 2, 0, 2, h);
		R?.box(ox + x - bar / 2, 0, bar, h, 205, 120);
		R?.see(ox + x - bar / 2, 0, bar, h, 0);
	}
	for (let r = 0; r <= rows; r++) {
		const y = (r * h) / rows;
		g.fillStyle = css(color);
		g.fillRect(0, y - bar / 2, w, bar);
		g.fillStyle = css(color, 0.7);
		g.fillRect(0, y + bar / 2 - 2, w, 2);
		R?.box(ox, y - bar / 2, w, bar, 205, 120);
		R?.see(ox, y - bar / 2, w, bar, 0);
	}
}

/** A sheet of windows is this many across, each a column of chunks wide and a window tall (about 1 m by 2 m). */
const KINDS = 4;
/**
 * Worn, there are two of each window, a clean one and a grubbier: what's behind the glass (a room, the blinds and
 * curtains in it, a lamp on) is worked out in the shader, window by window, and not painted.
 */
const GRITTY_KINDS = 2;
const PANE_W = 256;
const PANE_H = 512;

function kinds(): number {
	return pbr() ? GRITTY_KINDS : KINDS;
}

/** Glass, with the sky in it (the comic look: worn, the sky is the reflection's, and the room the shader's). */
function glass(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, dark: number): void {
	const sky = g.createLinearGradient(x, y, x + w * 0.4, y + h);
	sky.addColorStop(0, css(0x9fc3e0, dark));
	sky.addColorStop(0.55, css(0x5d84a8, dark));
	sky.addColorStop(1, css(0x35506e, dark));
	g.fillStyle = sky;
	g.fillRect(x, y, w, h);
	g.save();
	g.beginPath();
	g.rect(x, y, w, h);
	g.clip();
	g.fillStyle = "rgba(255,255,255,0.22)";
	g.beginPath();
	g.moveTo(x + w * 0.1, y + h);
	g.lineTo(x + w * 0.55, y);
	g.lineTo(x + w * 0.8, y);
	g.lineTo(x + w * 0.35, y + h);
	g.fill();
	g.restore();
}

/**
 * Windows set into a wall, four different ones side by side: a stone
 * surround with a lintel and a sill, and two sashes. Clear round the
 * outside, where the wall shows.
 */
function punchedWindows(
	g: CanvasRenderingContext2D,
	colors: Colors,
	R: Relief | null = null,
	spec: SheetSpec | null = null,
): void {
	if (R) {
		wornWindows(g, colors, R, spec ?? (SHEETS.brick[0] as SheetSpec));
		return;
	}
	const rand = dice(21);
	for (let kind = 0; kind < KINDS; kind++) {
		const x = kind * PANE_W;
		surround(g, colors, x, null);
		// The frame, and the two sashes in it (they meet where the two chunks of the window do).
		g.fillStyle = "#232d39";
		g.fillRect(x + 50, 62, 156, 394);
		const sashes = [
			{ y: 72, h: 178 },
			{ y: 262, h: 184 },
		];
		const inside = kind === 3 ? 0.5 : kind === 2 ? 0.7 : 1;
		for (const s of sashes) {
			glass(g, x + 60, s.y, 64, s.h, inside);
			glass(g, x + 132, s.y, 64, s.h, inside);
		}
		if (kind === 1) {
			// A blind, most of the way down the top sash.
			for (let y = 72; y < 226; y += 11) {
				g.fillStyle = y % 22 === 6 ? "#e6dcc4" : "#d6cab0";
				g.fillRect(x + 60, y, 136, 9);
			}
			g.fillStyle = "#b8ab90";
			g.fillRect(x + 60, 226, 136, 5);
		} else if (kind === 2) {
			// Curtains, drawn back to the sides.
			g.fillStyle = "#a25448";
			for (const [edge, dir] of [
				[60, 1],
				[196, -1],
			] as const) {
				g.beginPath();
				g.moveTo(x + edge, 72);
				g.lineTo(x + edge + dir * 52, 72);
				g.quadraticCurveTo(x + edge + dir * 40, 250, x + edge + dir * 14, 446);
				g.lineTo(x + edge, 446);
				g.fill();
			}
			g.fillStyle = "#232d39";
			g.fillRect(x + 60, 250, 136, 12);
			g.fillRect(x + 124, 72, 8, 374);
		} else if (kind === 3) {
			// A lamp on inside, and a box of flowers on the sill.
			const lamp = g.createRadialGradient(x + 150, 330, 4, x + 150, 330, 90);
			lamp.addColorStop(0, "rgba(255,205,120,0.85)");
			lamp.addColorStop(1, "rgba(255,205,120,0)");
			g.fillStyle = lamp;
			g.fillRect(x + 60, 262, 136, 184);
			g.fillStyle = "#232d39";
			g.fillRect(x + 124, 262, 8, 184);
			g.fillStyle = "#6a4a32";
			g.fillRect(x + 56, 432, 144, 26);
			for (let i = 0; i < 26; i++) {
				g.fillStyle = i % 4 === 0 ? "#d8433f" : i % 4 === 1 ? "#f0c648" : "#3f7a3c";
				g.beginPath();
				g.arc(x + 62 + rand() * 132, 420 + rand() * 14, 6 + rand() * 4, 0, Math.PI * 2);
				g.fill();
			}
		}
	}
}

/** A window's stone surround: its reveal, a lintel and a sill a little wider than the opening, and the sill's shadow. */
function surround(g: CanvasRenderingContext2D, colors: Colors, x: number, R: Relief | null): void {
	g.fillStyle = "rgba(0,0,0,0.3)";
	g.fillRect(x + 30, 484, 196, 12);
	g.fillStyle = css(colors.trim);
	g.fillRect(x + 36, 44, 184, 420);
	g.fillRect(x + 26, 28, 204, 34);
	g.fillRect(x + 20, 456, 216, 28);
	g.fillStyle = css(colors.trim, 1.1);
	g.fillRect(x + 26, 28, 204, 4);
	g.fillRect(x + 20, 456, 216, 5);
	g.fillStyle = css(colors.trim, 0.72);
	g.fillRect(x + 26, 58, 204, 4);
	g.fillRect(x + 20, 479, 216, 5);
	if (!R) return;
	R.box(x + 36, 44, 184, 420, 172, 205);
	R.box(x + 26, 28, 204, 34, 214, 200);
	R.box(x + 20, 456, 216, 28, 222, 232);
}

/** The panes of a window in a wall, as `[x, y, w, h]` across its frame (which is 50 to 206 across, 62 to 456 down). */
function panesOf(frames: SheetSpec["frames"]): [number, number, number, number][] {
	const sashes: [number, number][] = [
		[72, 178],
		[262, 184],
	];
	if (frames === "casement") {
		// A top light over one big pane.
		return [
			[60, 72, 136, 94],
			[60, 176, 136, 270],
		];
	}
	if (frames === "georgian") {
		// Six panes to a sash, in glazing bars.
		const out: [number, number, number, number][] = [];
		const bar = 5;
		const w = (136 - 2 * bar) / 3;
		for (const [y, h] of sashes) {
			const ph = (h - bar) / 2;
			for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) out.push([60 + c * (w + bar), y + r * (ph + bar), w, ph]);
		}
		return out;
	}
	// Sashes: two panes each, side by side.
	return sashes.flatMap(([y, h]) => [
		[60, y, 64, h] as [number, number, number, number],
		[132, y, 64, h] as [number, number, number, number],
	]);
}

/**
 * Worn glass: dark (what's seen through it is the shader's: see `facade`), set back in its frame, with
 * dirt gathered in its corners and along its foot (more of it on the grubbier one), and marked as glass
 * that can be seen through.
 */
function wornPane(
	g: CanvasRenderingContext2D,
	R: Relief,
	x: number,
	y: number,
	w: number,
	h: number,
	glassColour: number,
	grubby: boolean,
): void {
	const base = g.createLinearGradient(x, y, x, y + h);
	base.addColorStop(0, css(glassColour, 1.05));
	base.addColorStop(1, css(glassColour, 0.9));
	g.fillStyle = base;
	g.fillRect(x, y, w, h);
	const dirt = grubby ? 0.46 : 0.26;
	const edge = (
		x0: number,
		y0: number,
		x1: number,
		y1: number,
		a: number,
		rx: number,
		ry: number,
		rw: number,
		rh: number,
	) => {
		const grad = g.createLinearGradient(x0, y0, x1, y1);
		grad.addColorStop(0, `rgba(62,56,46,${a})`);
		grad.addColorStop(1, "rgba(62,56,46,0)");
		g.fillStyle = grad;
		g.fillRect(rx, ry, rw, rh);
	};
	const reach = Math.min(w, h) * 0.35;
	edge(x, y + h, x, y + h - h * 0.4, dirt, x, y + h * 0.6, w, h * 0.4);
	edge(x, 0, x + reach, 0, dirt * 0.5, x, y, reach, h);
	edge(x + w, 0, x + w - reach, 0, dirt * 0.5, x + w - reach, y, reach, h);
	edge(x, y, x, y + reach, dirt * 0.35, x, y, w, reach);
	R.box(x, y, w, h, 96, grubby ? 30 : 16);
	// Putty, a hair proud of the glass, round its edge.
	R.box(x, y, w, 2, 118, 160);
	R.box(x, y + h - 2, w, 2, 118, 160);
	R.box(x, y, 2, h, 118, 160);
	R.box(x + w - 2, y, 2, h, 118, 160);
	R.see(x + 2, y + 2, w - 4, h - 4, 255);
}

/**
 * Worn windows in a wall: a stone surround, the frame in the sheet's colour, and its panes as the sheet
 * has them glazed (sashes, small panes, or a casement under a top light). Two of each: clean, and grubby.
 */
function wornWindows(g: CanvasRenderingContext2D, colors: Colors, R: Relief, spec: SheetSpec): void {
	const rand = dice(spec.seed + 21);
	for (let kind = 0; kind < GRITTY_KINDS; kind++) {
		const x = kind * PANE_W;
		const grubby = kind === 1;
		surround(g, colors, x, R);
		// The frame, standing a little proud in its reveal, lit along its top and shadowed under its head.
		g.fillStyle = css(spec.frame);
		g.fillRect(x + 50, 62, 156, 394);
		g.fillStyle = "rgba(0,0,0,0.35)";
		g.fillRect(x + 50, 62, 156, 8);
		R.box(x + 50, 62, 156, 394, 150, 150);
		for (const [px, py, pw, ph] of panesOf(spec.frames)) {
			wornPane(g, R, x + px, py, pw, ph, 0x161b1e, grubby);
			// The bar under each pane catches the light along its top.
			g.fillStyle = css(spec.frame, 1.25);
			g.fillRect(x + px, py + ph, pw, 2);
		}
		// Dirt washed off the sill, down the wall under it.
		for (let i = 0; i < 12; i++) {
			const sx = x + 24 + rand() * 200;
			const w = 2 + rand() * 9;
			const streak = g.createLinearGradient(0, 484, 0, 512);
			const a = 0.14 + rand() * 0.24;
			streak.addColorStop(0, `rgba(10,9,8,${a})`);
			streak.addColorStop(1, `rgba(10,9,8,${a * 0.7})`);
			g.fillStyle = streak;
			g.fillRect(sx, 484, w, 28);
		}
	}
}

/** A glass building's windows: a pane the full width of its column, in the same frame as the panels. */
function glazing(
	g: CanvasRenderingContext2D,
	colors: Colors,
	R: Relief | null = null,
	spec: SheetSpec | null = null,
): void {
	if (R) {
		// Worn: what's behind the glass is the shader's; the sheet has the glass, its dirt, and its frame.
		for (let kind = 0; kind < GRITTY_KINDS; kind++) {
			const x = kind * PANE_W;
			wornPane(g, R, x, 0, PANE_W, PANE_H, new THREE.Color(colors.wall).multiplyScalar(0.55).getHex(), kind === 1);
			g.save();
			g.translate(x, 0);
			g.beginPath();
			g.rect(0, 0, PANE_W, PANE_H);
			g.clip();
			const bands = spec?.frames === "bands";
			frame(g, spec?.frame ?? colors.trim, 1, bands ? 3 : 2, PANE_W, PANE_H, R, x);
			g.restore();
		}
		return;
	}
	for (let kind = 0; kind < KINDS; kind++) {
		const x = kind * PANE_W;
		glass(g, x, 0, PANE_W, PANE_H, [1, 0.82, 0.92, 0.7][kind] as number);
		if (kind === 2) {
			// Blinds, part of the way down.
			for (let y = 8; y < 190; y += 13) {
				g.fillStyle = "rgba(232,228,214,0.82)";
				g.fillRect(x + 6, y, PANE_W - 12, 9);
			}
		}
		g.save();
		g.translate(x, 0);
		g.beginPath();
		g.rect(0, 0, PANE_W, PANE_H);
		g.clip();
		frame(g, colors.trim, 1, 2, PANE_W, PANE_H, null, x);
		g.restore();
	}
}

interface Sheets {
	wall: THREE.Texture;
	windows: THREE.Texture;
	/** Their relief (in a physically based look). */
	wallRelief: THREE.DataTexture | null;
	windowsRelief: THREE.DataTexture | null;
}

const sheets = new Map<string, Sheets>();

/** A palette's wall and its windows (worn: as one of its sheets is painted), painted the first time they're asked for. */
function sheetsFor(palette: Palette, variant = 0): Sheets {
	const worn = pbr();
	const key = worn ? `${palette}:${variant}` : palette;
	const made = sheets.get(key);
	if (made) return made;
	const spec = worn ? (SHEETS[palette][variant] ?? (SHEETS[palette][0] as SheetSpec)) : null;
	const base = paletteOf(palette);
	const colors: Colors = spec ? { ...base, wall: spec.wall ?? base.wall, trim: spec.trim ?? base.trim } : base;
	const wallR = worn ? new Relief(TILE_W, TILE_H, false) : null;
	const wall = canvasTexture(TILE_W, TILE_H, (g) => {
		if (palette === "brick") brick(g, colors, wallR, spec);
		else if (palette === "concrete") concrete(g, colors, wallR);
		else if (palette === "stucco") stucco(g, colors, wallR);
		else curtainWall(g, colors, wallR);
	});
	wall.wrapS = THREE.RepeatWrapping;
	wall.wrapT = THREE.RepeatWrapping;
	wall.anisotropy = 8;
	const n = kinds();
	const windowsR = worn ? new Relief(PANE_W * n, PANE_H, true) : null;
	const windows = canvasTexture(PANE_W * n, PANE_H, (g) => {
		if (palette === "glass") glazing(g, colors, windowsR, spec);
		else punchedWindows(g, colors, windowsR, spec);
	});
	windows.anisotropy = 8;
	const both: Sheets = {
		wall,
		windows,
		wallRelief: wallR ? bakeRelief(wallR, 6, true) : null,
		windowsRelief: windowsR ? bakeRelief(windowsR, 6, false) : null,
	};
	sheets.set(key, both);
	return both;
}

/** The fine surface laid over each palette's wall up close (the gritty look), and how big its tile is (metres). */
const MICRO: Record<Palette, { kind: SurfaceKind; tile: number; relief: number; colour: number }> = {
	brick: { kind: "brick", tile: 0.7, relief: 0.55, colour: 0.25 },
	concrete: { kind: "concrete", tile: 1.1, relief: 0.4, colour: 0.35 },
	// (Plaster's own surface has hairline cracks, which on a whole building came back every metre: the render is
	// concrete's, finer.)
	stucco: { kind: "concrete", tile: 0.8, relief: 0.45, colour: 0.3 },
	glass: { kind: "concrete", tile: 1.1, relief: 0.08, colour: 0.1 },
};

/** How strong the painted relief is, and the grime laid on in the shader (the gritty look). */
export const GRIME = {
	/** How far a wall's relief tips its normals (1: as baked). */
	relief: 1,
	/** Splashed dirt at the foot of a wall: how dark, and how high (metres). */
	splash: 0.95,
	splashHeight: 1.0,
	/** Moss at the very foot: how much, how high (metres), and its colour. */
	moss: 0.65,
	mossHeight: 0.3,
	mossColor: 0x3d4a27,
	/** Darker in the top of every storey, under the band of the one above. */
	underBand: 0.28,
	/** Dirt run down from every window's sill. */
	underSill: 0.42,
	/** How bright a lamp left on behind a window glows (into the bloom), and a room's own light. */
	lamp: 1.1,
	room: 0.35,
};

/** Weathering laid on in the shader (the gritty look), by where a point is, so it never repeats with the sheet. */
export const WEAR = {
	/** A broad cloud of weathering over each building: how far across one of its patches is (metres), and how dark. */
	cloud: 7.3,
	cloudDark: 0.55,
	/**
	 * Damp at the foot of a wall: how high its tide line is (metres, before it wanders), how dark below it, and the salt
	 * along it: in patches, which come round every so far (metres). None of it on glass, which draws up no damp.
	 */
	damp: 0.42,
	dampDark: 0.12,
	salt: 0.15,
	saltPatch: 5.3,
	saltColor: 0xd9d4c8,
	/** Dirt run down from the roof's edge: how dark, and how far down the longest runs (metres). */
	roofRun: 0.4,
	runLength: 3.6,
	/** A concrete building's panels: how much their shades differ. */
	panels: 0.12,
	/** Rusticated render: a groove every this many metres. */
	rustic: 0.42,
	/** Rain: how much darker a wet wall is. */
	wet: 0.16,
};

/**
 * A glass building's front (the gritty look). It's coated, as an office block's is, so it gives back a good share of
 * what's in front of it, more the more it's seen at a slant: seen into, like a window on a dark room, two landmarks
 * were black slabs in the middle of the day. What it gives back is the sky, which is the light's own (so it follows
 * the hour and the weather); and before the sky, across the street, a row of buildings, stood for by blocks each its
 * own height, dark against it. Each pane is a hair out of true, so what's seen in them breaks from one to the next.
 */
export const GLASS = {
	/** Of the light that meets it straight on, how much it gives back. */
	mirror: 0.42,
	/** How far a pane can be out of true (a slope), and how rough a clean one is. */
	tilt: 0.011,
	/** The row across the street: how far off it is, how wide its blocks are, how tall the lowest and the highest (metres). */
	street: 24,
	block: 8.5,
	low: 5,
	high: 17,
	/** How bright they are beside the sky, how much brighter their windows are than their walls, and the street before them. */
	shade: 0.42,
	windows: 0.22,
	ground: 0.5,
	/** By night, the share of their windows that are lit, and how brightly. */
	lit: 0.34,
	glow: 0.42,
} as const;

/** A building's rooms, by what it's for (homes curtained, offices with blinds). */
function roomUniforms(structure: StructureDef): RoomUniforms {
	const c = (hex: number) => uniform(new THREE.Color(indoor(hex)));
	const use = structure.use;
	const homely = use === "home";
	const office = use === "office";
	const rooms = structure.inside ? 1 : 0;
	return {
		wallA: c(office ? 0xd9d8d2 : (PLASTER[0] as number)),
		wallB: c(office ? 0xc8ccd0 : (PLASTER[2] as number)),
		floor: c(FLOORS[use].a),
		ceiling: c(CEILING),
		stuff: c(office ? 0x4c5056 : use === "shop" ? 0x7a6a58 : 0x5a4436),
		dressing: uniform(
			new THREE.Vector4(homely ? 0.22 : office ? 0.38 : 0.3, homely ? 0.36 : 0, homely ? 0.12 : 0.05, rooms),
		),
	};
}

/**
 * What a building's floors are laid with, by what it's for: boards, carpet
 * tiles, a chequer of tiles, bare concrete. Each is a grid of cells (this
 * big, metres), every one a shade between two colours, with a dark line
 * round it this wide (a share of the cell). Boards are laid staggered.
 * (Its colours are the look's: muted in the gritty one.)
 */
interface Floor {
	cell: [number, number];
	readonly a: number;
	readonly b: number;
	seam: number;
	chequer: boolean;
	stagger: boolean;
}

function floorOf(f: Omit<Floor, "a" | "b"> & { a: number; b: number }): Floor {
	const { a, b, ...rest } = f;
	return {
		...rest,
		get a() {
			return indoor(a);
		},
		get b() {
			return indoor(b);
		},
	};
}

export const FLOORS: Record<BuildingUse, Floor> = {
	home: floorOf({ cell: [0.16, 1.3], a: 0xa5713f, b: 0x80552f, seam: 0.07, chequer: false, stagger: true }),
	office: floorOf({ cell: [0.5, 0.5], a: 0x5d6673, b: 0x545c68, seam: 0.03, chequer: false, stagger: false }),
	shop: floorOf({ cell: [0.45, 0.45], a: 0xd6d0c2, b: 0x8a9698, seam: 0.035, chequer: true, stagger: false }),
	store: floorOf({ cell: [2.4, 2.4], a: 0x8e8d88, b: 0x83827d, seam: 0.012, chequer: false, stagger: false }),
};

/** What the walls of a building's rooms are painted, a storey at a time; its skirting boards, ceilings, and the concrete of its slabs. (Pass through `indoor` for the look's.) */
export const PLASTER = [0xe6dcc6, 0xc9d6cf, 0xe3cdb8, 0xd3d0dc] as const;
export const SKIRTING = 0x5b4a3c;
export const CEILING = 0xecebe4;
export const SLAB = 0x8c8a85;

/** The sheet: every sign painted once, the board and its letters in its cell. Its alpha says which of them lights. */
const SIGN_SHEET = { width: 2048, height: 1024, board: [1024, 112] as const, down: [128, 512] as const };
/** Alpha on the sheet, of what doesn't light: the board (or, on a lit box, the letters). What does is opaque. */
const UNLIT = 0.5;

let signSheet: { texture: THREE.CanvasTexture; cells: Map<string, [number, number, number, number]> } | null = null;

/**
 * Every sign, painted once on one sheet (each board in a cell of its own, each sign down a front in a column), as
 * the look has them (muted in the gritty one). The letters are opaque and the board half so (the other way round on
 * a lit box: `SignDef.box`): that's how the shader knows which lights.
 */
function signs(): NonNullable<typeof signSheet> {
	if (signSheet) return signSheet;
	const canvas = document.createElement("canvas");
	canvas.width = SIGN_SHEET.width;
	canvas.height = SIGN_SHEET.height;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const cells = new Map<string, [number, number, number, number]>();
	const tint = (c: number) => css(pbr() ? muted(c, 0.6) : c);
	const [bw, bh] = SIGN_SHEET.board;
	const [dw, dh] = SIGN_SHEET.down;
	let board = 0;
	let down = 0;
	const fontOf = (sign: SignDef, size: number) =>
		sign.serif ? `bold ${size}px Georgia, "Times New Roman", serif` : `900 ${size}px Impact, "Arial Black", sans-serif`;
	g.textAlign = "center";
	g.textBaseline = "middle";
	g.lineWidth = 4;
	/** One sign in the cell at (x, y), `w` by `h`: its board, then a frame `inset` from its edge and what `letter` draws, in its ink. */
	const paint = (
		key: string,
		sign: SignDef,
		[x, y, w, h]: [number, number, number, number],
		inset: number,
		letter: () => void,
	) => {
		const inked = () => {
			g.strokeRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset);
			letter();
		};
		g.globalAlpha = sign.box ? 1 : UNLIT;
		g.fillStyle = tint(sign.board);
		g.fillRect(x + 2, y + 2, w - 4, h - 4);
		g.globalAlpha = 1;
		g.fillStyle = tint(sign.ink);
		g.strokeStyle = tint(sign.ink);
		inked();
		if (sign.box) {
			// (Dark letters on a board that lights: they're the part that doesn't.)
			g.globalCompositeOperation = "destination-out";
			g.globalAlpha = 1 - UNLIT;
			inked();
			g.globalCompositeOperation = "source-over";
			g.globalAlpha = 1;
		}
		cells.set(key, [
			x / SIGN_SHEET.width,
			1 - (y + h) / SIGN_SHEET.height,
			(x + w) / SIGN_SHEET.width,
			1 - y / SIGN_SHEET.height,
		]);
	};
	for (const [name, sign] of Object.entries(SIGNS)) {
		const x = (board % 2) * bw;
		const y = Math.floor(board / 2) * bh;
		board++;
		let size = bh * 0.8;
		g.font = fontOf(sign, size);
		const fit = (bw * 0.9) / g.measureText(sign.text).width;
		if (fit < 1) size *= fit;
		g.font = fontOf(sign, size);
		paint(name, sign, [x, y, bw, bh], 7, () => g.fillText(sign.text, x + bw / 2, y + bh * 0.53));
		if (!sign.down) continue;
		// Down the front: the letters one over another, on a board of its own.
		const dx = SIGN_SHEET.width - (down + 1) * dw;
		const dy = SIGN_SHEET.height - dh;
		down++;
		const letters = sign.down.split("");
		const step = (dh - 24) / letters.length;
		g.font = fontOf(sign, Math.floor(Math.min(step * 0.82, dw * 0.7)));
		paint(`${name}:down`, sign, [dx, dy, dw, dh], 8, () => {
			for (const [i, ch] of letters.entries()) g.fillText(ch, dx + dw / 2, dy + 12 + step * (i + 0.55));
		});
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 8;
	signSheet = { texture, cells };
	return signSheet;
}

/**
 * A building's signs, as nodes: how far a point is on a sign (`mask`: 0 or 1, and between the two along its edge) and
 * on what lights of it (`lit`), and the colour there. Per building in uniforms (two signs at the most; one it hasn't
 * is nowhere), so every building's walls stay one program. Where each goes is `signPlans`.
 */
function signNodes(structure: StructureDef, face: THREE.Node<"vec3">) {
	const plans = signPlans(structure);
	const { texture: sheet, cells } = signs();
	let mask: THREE.Node<"float"> = float(0);
	let lit: THREE.Node<"float"> = float(0);
	let colour: THREE.Node<"vec3"> = vec3(0, 0, 0);
	for (let k = 0; k < 2; k++) {
		const plan = plans[k];
		const corner = uniform(new THREE.Vector3(...(plan?.corner ?? [0, -1e4, 0])));
		const right = uniform(new THREE.Vector2(...(plan?.right ?? [1, 0])));
		const out = uniform(new THREE.Vector2(...(plan?.out ?? [0, 1])));
		const size = uniform(new THREE.Vector2(...(plan?.size ?? [1, 1])));
		const cell = uniform(new THREE.Vector4(...((plan && cells.get(plan.key)) ?? [0, 0, 0, 0])));
		const rel = positionWorld.sub(corner);
		const u = rel.x.mul(right.x).add(rel.z.mul(right.y)).div(size.x);
		const v = rel.y.div(size.y);
		// (On the wall's outer face only, looking out: not its inner face, nor anything broken off it.)
		const depth = abs(rel.x.mul(out.x).add(rel.z.mul(out.y)));
		const looking = step(0.9, face.x.mul(out.x).add(face.z.mul(out.y)));
		const on = step(0, u).mul(step(u, 1)).mul(step(0, v)).mul(step(v, 1)).mul(step(depth, 0.03)).mul(looking);
		// (Read off the sheet only where there's a sign: almost all of a wall has none, and the reading is what costs.
		// Its slopes are taken outside that, so from far off it's read as small as it's drawn: read at its full size,
		// a sign's frame broke up into dots.)
		const t = Fn(() => {
			const read = vec4(0, 0, 0, 0).toVar();
			const at = vec2(mix(cell.x, cell.z, u), mix(cell.y, cell.w, v)).toVar();
			const gx = dFdx(at).toVar();
			const gy = dFdy(at).toVar();
			If(on.greaterThan(0.5), () => {
				read.assign(texture(sheet, at).grad(gx, gy));
			});
			return read;
		})();
		const here = on.mul(clamp(t.a.div(UNLIT), 0, 1));
		colour = mix(colour, t.rgb, here);
		mask = max(mask, here);
		lit = max(lit, on.mul(clamp(t.a.sub(UNLIT).div(1 - UNLIT), 0, 1)));
	}
	// (Lit a little by day; as the lamps are by night.)
	const glow = WEATHER.lamps.mul(SIGN_GLOW.night - SIGN_GLOW.day).add(SIGN_GLOW.day);
	return { mask, lit, colour, glow, bare: float(1).sub(mask) };
}

/**
 * Paint a building's signs over what a material draws there, their letters lit. A sign is a board: nothing of the
 * wall behind it shows, not its light (a lit room's) nor, in the gritty look, its relief (which goes by `bare` in
 * `facade`: how far a point isn't on a sign).
 */
function signed(m: THREE.MeshStandardNodeMaterial, sign: ReturnType<typeof signNodes>, rough: number): void {
	const col = m.colorNode as THREE.Node<"vec3"> | null;
	if (col) m.colorNode = mix(col, sign.colour, sign.mask);
	const glow = sign.colour.mul(sign.lit).mul(sign.glow);
	const light = m.emissiveNode as THREE.Node<"vec3"> | null;
	m.emissiveNode = light ? light.mul(sign.bare).add(glow) : glow;
	const r = m.roughnessNode as THREE.Node<"float"> | null;
	if (r) m.roughnessNode = mix(r, float(rough), sign.mask);
}

export interface Facade {
	/** For the building's wall, roof and trim chunks. */
	solid: THREE.Material;
	/** For its window chunks. */
	windows: THREE.Material;
}

/**
 * The two materials a building is drawn with. An instance's colour tints
 * what's drawn: white for a wall chunk (darker once it's cracked), and the
 * roof's or the trim's own colour for those, which are otherwise plain.
 */
export function facade(structure: StructureDef): Facade {
	const worn = pbr();
	const grid = structure.grid;
	const colors = paletteOf(structure.palette);
	const dress = dressOf(structure);
	const made = sheetsFor(structure.palette, dress.sheet);
	const { wall: wallSheet, windows: windowSheet } = made;
	const x0 = uniform(grid.x0);
	const z0 = uniform(grid.z0);
	const cw = uniform(grid.cw);
	const cd = uniform(grid.cd);
	const rowHeight = uniform(grid.rowHeight);
	const perStorey = uniform(grid.perStorey);
	const band = uniform(grid.band);
	const wallTop = uniform(grid.wallTop + 0.02);
	// What a chunk is made of, where it shows: its top and underside, once its neighbours are gone.
	const core = uniform(new THREE.Color(colors.wall).multiplyScalar(0.62));

	// (Worn, the wall's normal is bent by its relief: which way a face looks is the face's own.)
	const face = worn ? normalWorldGeometry : normalWorld;
	const facing = abs(face);
	// On a face that looks along x, the columns run along z.
	const sideways = step(0.5, facing.x);
	const upright = float(1).sub(step(0.5, facing.y));
	/** Where a point is on its wall: in columns along it, and in rows up it. */
	const along = mix(positionWorld.x.sub(x0).div(cw), positionWorld.z.sub(z0).div(cd), sideways);
	const up = positionWorld.y.div(rowHeight);
	const wallAt = vec2(along.mul(0.5), up.div(perStorey));
	const wall = texture(wallSheet, wallAt).rgb;

	// Indoors: anything within the space the outer walls enclose (their inner faces, and the whole of every
	// floor slab and wall between rooms) is plaster, skirting, floor and ceiling, laid out in the world like
	// the walls outside. (A building with nothing inside has no such space.)
	const space = structure.inside?.space;
	const edge = 0.07;
	const in0 = uniform(new THREE.Vector2(space ? space.min.x - edge : 1e6, space ? space.min.z - edge : 1e6));
	const in1 = uniform(new THREE.Vector2(space ? space.max.x + edge : -1e6, space ? space.max.z + edge : -1e6));
	const here = positionWorld.xz;
	const indoors = step(in0.x, here.x).mul(step(here.x, in1.x)).mul(step(in0.y, here.y)).mul(step(here.y, in1.y));
	// (A flat face is indoors only well inside: the top of a wall broken off, brick by brick, is what it's made of
	// right through, not floor along its inner edge.)
	const inset = uniform(edge + 0.01);
	const flatIn = step(in0.x.add(inset), here.x)
		.mul(step(here.x, in1.x.sub(inset)))
		.mul(step(in0.y.add(inset), here.y))
		.mul(step(here.y, in1.y.sub(inset)));
	// (And an upright face is plaster only within a couple of centimetres of the room: the broken end of a wall
	// shows its plaster as the thin skin it is.)
	const skin = uniform(edge - 0.02);
	const plastered = step(in0.x.add(skin), here.x)
		.mul(step(here.x, in1.x.sub(skin)))
		.mul(step(in0.y.add(skin), here.y))
		.mul(step(here.y, in1.y.sub(skin)));
	const storeyHeight = uniform(grid.rowHeight * grid.perStorey);
	const level = floor(positionWorld.y.add(0.01).div(storeyHeight));
	// How far up its storey a point is, and how thick the slab at the bottom of that storey is (none, on the ground).
	const rise = positionWorld.y.sub(level.mul(storeyHeight));
	const slab = step(0.5, level).mul(INTERIOR.slab);
	const inSlab = step(rise, slab.sub(0.004));
	const skirting = step(rise, slab.add(0.11)).mul(float(1).sub(inSlab));
	const pick = fract(sin(level.mul(12.9898).add(x0.mul(3.17)).add(z0.mul(1.31))).mul(43758.5453));
	const colour = (hex: number) => uniform(new THREE.Color(indoor(hex)));
	const paint = (i: number) => colour(PLASTER[i] as number);
	const plaster = mix(
		mix(paint(0), paint(1), step(0.25, pick)),
		mix(paint(2), paint(3), step(0.75, pick)),
		step(0.5, pick),
	);
	// (A little darker toward the floor, as a room is.)
	const lit = clamp(rise.sub(slab).div(storeyHeight), 0, 1).mul(0.14).add(0.88);
	const room = mix(mix(plaster.mul(lit), colour(SKIRTING), skirting), colour(SLAB), inSlab);
	// The floor: a grid of boards or tiles, each its own shade, with a line round it.
	// (What differs from one kind of floor to another is all in uniforms, never in the code: every building's
	// walls are then one shader program, not one a kind. Each program is time at the start to build.)
	const F = FLOORS[structure.use];
	const staggered = uniform(F.stagger ? 1 : 0);
	const chequered = uniform(F.chequer ? 1 : 0);
	const seam = uniform(F.seam);
	const cell = uniform(new THREE.Vector2(F.cell[0], F.cell[1]));
	const column0 = floor(here.x.div(cell.x));
	// (Each column of boards moved along as the ground storey's are painted, and as src/anim/floorDamage.ts has them.)
	const shift = boardShiftNode(column0).mul(staggered);
	const laid = vec2(here.x.div(cell.x), here.y.div(cell.y).add(shift));
	const tile = floor(laid);
	const roll0 = fract(sin(tile.x.mul(12.9898).add(tile.y.mul(78.233))).mul(43758.5453));
	const shade = mix(roll0, fract(tile.x.add(tile.y).mul(0.5)).mul(2), chequered);
	const within = fract(laid);
	const fromEdge = min(
		min(within.x, float(1).sub(within.x)),
		min(within.y, float(1).sub(within.y)).mul(cell.y.div(cell.x)),
	);
	const boards = mix(uniform(new THREE.Color(F.a)), uniform(new THREE.Color(F.b)), shade).mul(
		mix(float(0.62), float(1), step(seam, fromEdge)),
	);
	// (Only the top of a slab is floor: the top of a broken wall is what the wall is made of.)
	const onSlab = step(abs(rise.sub(slab)), 0.03).mul(step(0.5, level));
	const facingUp = step(0, face.y);
	// What a fight has done to the floor up here (see floorDamageNodes.ts): only on the top of a slab, indoors.
	const floorTop = onSlab.mul(facingUp).mul(flatIn);
	const use = uniform(USE_INDEX[structure.use]);
	const marked = upperFloorMarks({ here, level, tile, within, cell, shift, use, base: boards, on: floorTop });
	const flatIndoors = mix(colour(CEILING), mix(colour(SLAB), marked, onSlab), facingUp);

	// Rooms have light of their own (lamps, and daylight thrown about off pale walls), which nothing
	// outdoors gives them: a ceiling most of all, which the sky never reaches.
	const below = step(positionWorld.y, wallTop);
	const glow = indoors.mul(below).mul(mix(mix(float(0.5), float(0.16), facingUp), float(0.2), upright));
	const lamp = mix(flatIndoors, room, upright).mul(glow);

	// Which of the windows this one is: the same for the whole of it, different from its neighbours.
	const column = floor(along);
	const storey = floor(up.div(perStorey));
	const roll = fract(sin(column.mul(12.9898).add(storey.mul(78.233)).add(sideways.mul(37.719))).mul(43758.5453));
	// (Worn, lit windows are few by day: a warm lamp in one in sixteen, a cold light in one in eighteen. At night
	// nearly half are lit, in the same proportions.)
	const litShare = mix(float(0.12), float(0.46), WEATHER.lamps);
	const litWarm = step(roll, litShare.mul(0.065 / 0.12));
	const litCold = step(roll, litShare).sub(litWarm);
	const nKinds = kinds();
	// (Worn, which of the sheet's two, clean or grubby, has nothing to do with whether it's lit.)
	const kind = worn ? floor(fract(roll.mul(91.7).add(0.31)).mul(nKinds)) : floor(roll.mul(KINDS));
	// How far up the window: it starts a row above the storey's floor, and is `band` rows tall.
	const paneRise = clamp(up.sub(storey.mul(perStorey)).sub(1).div(band), 0, 1);
	// (Sampled with the slope of where the point is on the wall, which runs smoothly from one window to the next: the
	// place on the sheet jumps between them, and would otherwise leave a line of blur down every join.)
	const slope = vec2(along.div(nKinds), up.div(band));
	const paneAt = vec2(fract(along).add(kind).div(nKinds), paneRise);
	const pane = texture(windowSheet, paneAt).grad(dFdx(slope), dFdy(slope));

	const solid = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0.02 });
	const windows = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0.02 });

	if (!worn) {
		solid.emissiveNode = lamp;
		solid.colorNode = mix(
			mix(mix(core, flatIndoors, flatIn), mix(wall, room, plastered), upright),
			vec3(1, 1, 1),
			step(wallTop, positionWorld.y),
		);
		// (Clear parts of the sheet are black: the window is laid over the wall, not blended with it.)
		// (From indoors it's the same window, set in the room's wall.)
		const front = mix(wall, room, plastered).mul(float(1).sub(pane.a)).add(pane.rgb);
		windows.colorNode = mix(mix(core, flatIndoors, flatIn), front, upright);
		windows.emissiveNode = lamp;
		windows.roughnessNode = mix(float(0.85), float(0.32), pane.a.mul(upright));
		const sign = signNodes(structure, face);
		signed(solid, sign, 0.6);
		signed(windows, sign, 0.6);
		return { solid, windows };
	}

	// ---- Worn: relief, a fine surface up close, grime, roofs, and rooms behind the glass. ----
	const micro = MICRO[structure.palette];
	const fine = surface(micro.kind);
	const outdoors = float(1).sub(indoors);
	const roofed = step(wallTop, positionWorld.y);
	// Out on a wall's face (and up its parapet): where the painted relief and the grime go.
	const outside = upright.mul(outdoors);
	// Where a point is in metres: along and up an upright face, or across a flat one.
	const metres = mix(positionWorld.xz, vec2(mix(positionWorld.x, positionWorld.z, sideways), positionWorld.y), upright);
	const microTile = uniform(micro.tile);
	const fineAt = metres.div(microTile);
	const detail = texture(fine.detail, fineAt);
	const fineNormal = texture(fine.normal, fineAt).xy.mul(2).sub(1);
	const relief = texture(made.wallRelief as THREE.DataTexture, wallAt);
	const reliefStrength = uniform(GRIME.relief);
	const microRelief = uniform(micro.relief);
	const microColour = uniform(micro.colour);
	// The face's own frame: along it (as `along` runs), and up it; across a flat face, x and z.
	const tangent = mix(vec3(1, 0, 0), mix(vec3(1, 0, 0), vec3(0, 0, 1), sideways), upright);
	const bitangent = mix(vec3(0, 0, 1), vec3(0, 1, 0), upright);
	const bend = (slopes: THREE.Node<"vec2">) => {
		const n = face.add(tangent.mul(slopes.x)).add(bitangent.mul(slopes.y)).normalize();
		return cameraViewMatrix.mul(vec4(n, 0)).xyz.normalize();
	};
	const y = positionWorld.y;
	const soot = uniform(dress.soot);
	const seed = uniform(new THREE.Vector2(nameRoll(structure.name, 2) * 17, nameRoll(structure.name, 3) * 17));

	// Its ground storey grooved (rusticated): a V cut every `WEAR.rustic` metres, lit along its lower lip.
	const rustic = uniform(dress.rustic ? 1 : 0)
		.mul(step(0.3, y))
		.mul(step(y, storeyHeight.sub(0.2)))
		.mul(outside)
		.mul(float(1).sub(roofed));
	const course = uniform(WEAR.rustic);
	const inCourse = fract(y.div(course)).mul(course);
	const grooveTop = float(1).sub(smoothstep(0, 0.016, inCourse));
	const grooveFoot = smoothstep(course.sub(0.016), course, inCourse);
	const rusticSlope = vec2(0, grooveFoot.sub(grooveTop).mul(0.8).mul(rustic));
	const grooved = grooveTop.add(grooveFoot).mul(rustic);

	const wallSlope = relief.xy.mul(2).sub(1).mul(reliefStrength).mul(outside).add(rusticSlope);
	const fineSlope = fineNormal.mul(microRelief).mul(mix(float(1), float(0.35), indoors));
	// The fine surface's colour, as `surfaces` lays it: variation, and its cracks and pits darker.
	const grain = float(1)
		.add(detail.z.sub(0.5).mul(microColour).mul(2))
		.mul(mix(float(1).sub(microColour), float(1), detail.x));

	// Grime, by where a point is in the world (so it never repeats with the sheet): splashed dirt at the foot of
	// the wall and damp above it, up to a ragged tide line with salt left along it, moss at the very foot; the
	// top of every storey darker under the band of the one above; dirt run down from each window's sill, and
	// from the roof's edge; and over all of it a broad cloud of weathering, a building's own.
	const cloudy = texture(fine.detail, metres.div(uniform(WEAR.cloud)).add(seed)).z;
	const blotch = detail.z.mul(2.2).sub(0.6).clamp(0.15, 1.3);
	const splash = float(1)
		.sub(smoothstep(0, uniform(GRIME.splashHeight), y))
		.mul(uniform(GRIME.splash))
		.mul(blotch);
	const tideAt = uniform(WEAR.damp).mul(soot).add(cloudy.sub(0.5).mul(0.7)).add(detail.z.sub(0.5).mul(0.16));
	// (Glass is no wall: it draws up no damp, and nothing grows on it.)
	const drawsUp = uniform(structure.palette === "glass" ? 0 : 1);
	const damp = float(1)
		.sub(smoothstep(tideAt.sub(0.1), tideAt, y))
		.mul(uniform(WEAR.dampDark))
		.mul(drawsUp);
	// (The salt comes and goes along the wall: a line of it unbroken round every building was a pattern, not weather.)
	const salted = texture(fine.detail, vec2(metres.x.div(uniform(WEAR.saltPatch)), 0.37).add(seed.mul(1.7))).z;
	const tide = float(1)
		.sub(smoothstep(0, 0.06, abs(y.sub(tideAt).sub(0.03))))
		.mul(smoothstep(0.485, 0.53, salted))
		.mul(uniform(WEAR.salt))
		.mul(soot)
		.mul(drawsUp);
	const underBand = smoothstep(storeyHeight.mul(0.72), storeyHeight, rise).mul(uniform(GRIME.underBand));
	// (Which columns have windows: every other one but the corners, every one but the corners on a glass building;
	// and a storey has them only if they fit under the roof.)
	const cols = uniform(
		new THREE.Vector2(
			Math.round(structure.size.x / grid.cw),
			Math.round((2 * (structure.center.z - grid.z0)) / grid.cd) + 2,
		),
	);
	const allWindows = uniform(structure.palette === "glass" ? 1 : 0);
	const col = column.add(sideways);
	const nCols = mix(cols.x, cols.y, sideways);
	const odd = step(0.25, fract(col.mul(0.5)));
	const windowed = mix(odd, float(1), allWindows)
		.mul(step(1, col))
		.mul(step(col, nCols.sub(2)))
		.mul(step(level.mul(perStorey).add(band).add(0.5), uniform(Math.round(grid.wallTop / grid.rowHeight))));
	// (Long streaks: the fine surface's variation drawn out long. Under a window, from the row under its sill; from the
	// roof, from where the variation is low, so the two are different streaks.)
	const runs = texture(fine.detail, vec2(metres.x.mul(1.7), metres.y.mul(0.06)));
	const underSill = windowed
		.mul(step(rise, rowHeight))
		.mul(smoothstep(rowHeight.mul(0.1), rowHeight, rise))
		.mul(smoothstep(0.42, 0.62, runs.z))
		.mul(uniform(GRIME.underSill));
	const fromRoof = wallTop.sub(y);
	const roofRun = float(1)
		.sub(smoothstep(0.38, 0.62, runs.z))
		.mul(clamp(float(1).sub(fromRoof.div(runs.w.mul(uniform(WEAR.runLength)).add(0.6))), 0, 1))
		.mul(step(0, fromRoof))
		.mul(uniform(WEAR.roofRun))
		.mul(soot);
	const dirt = clamp(splash.add(underBand).add(underSill).add(roofRun).add(damp).add(grooved.mul(0.3)), 0, 0.88).mul(
		outside,
	);
	const moss = float(1)
		.sub(smoothstep(0, uniform(GRIME.mossHeight), y))
		.mul(uniform(GRIME.moss))
		.mul(smoothstep(0.38, 0.62, detail.z))
		.mul(outside)
		.mul(drawsUp);
	const weathering = float(1).sub(
		cloudy.sub(0.45).mul(uniform(WEAR.cloudDark)).mul(soot).clamp(-0.06, 0.3).mul(outside),
	);
	// Rain darkens a wall, and gives it a sheen.
	const wetWall = WEATHER.wet.mul(uniform(WEAR.wet)).mul(outside);
	const weathered = (c: THREE.Node<"vec3">) =>
		mix(
			mix(
				c.mul(weathering).mul(float(1).sub(dirt)).mul(float(1).sub(wetWall)),
				uniform(new THREE.Color(WEAR.saltColor)),
				tide.mul(outside),
			),
			uniform(new THREE.Color(GRIME.mossColor)),
			moss,
		);
	// A concrete building's panels, each cast a shade of its own; its walls in the building's own colour.
	const panelled = uniform(structure.palette === "concrete" ? WEAR.panels : 0);
	const panel = vec2(floor(along.sub(0.5).mul(0.5)), floor(up.div(perStorey).sub(0.03).mul(2)));
	const panelShade = float(1).add(
		fract(sin(panel.x.mul(12.9898).add(panel.y.mul(78.233)).add(seed.x)).mul(43758.5453))
			.sub(0.5)
			.mul(panelled),
	);
	const tint = uniform(new THREE.Color(dress.tint[0], dress.tint[1], dress.tint[2]));
	const wallFace = weathered(mix(wall.mul(tint).mul(panelShade), room, plastered));
	// (At night the rooms' own light is all there is to them, and stronger.)
	const roomLight = uniform(GRIME.room).mul(WEATHER.lamps.mul(1.2).add(1));

	// Rough by the painted sheet outside (and a little by the fine surface); indoors and on the broken tops, matt.
	const fineRough = detail.y.sub(0.5).mul(0.18);
	const wallRough = mix(float(0.88), relief.z, outside)
		.add(fineRough)
		.add(dirt.mul(0.1))
		.mul(float(1).sub(wetWall.mul(1.6)))
		.clamp(0.04, 1);
	// (Floors are a little smoother than the walls.)
	const flatRough = mix(float(0.92), float(0.62), onSlab.mul(indoors));

	// The roof: its parapet's face is the wall, under a coping stone with a drip; its top is covered as the
	// building is dressed (see `roofNodes`), worked out only where there's roof.
	const R: RoofUniforms = {
		foot: uniform(
			new THREE.Vector4(structure.center.x, structure.center.z, structure.size.x / 2, structure.size.z / 2),
		),
		cover: uniform(
			new THREE.Vector3(
				dress.roof === "felt" ? 1 : 0,
				dress.roof === "gravel" ? 1 : 0,
				dress.roof === "pavers" ? 1 : 0,
			),
		),
		coping: uniform(new THREE.Color(dress.coping)),
		seed,
		across: uniform(structure.size.x >= structure.size.z ? 1 : 0),
	};
	const fromTop = uniform(structure.height).sub(y);
	const copingFace = step(fromTop, ROOF.copingDrop);
	const drip = step(fromTop, ROOF.copingDrop + 0.035).sub(copingFace);
	// (An upright face of the roof inside its edge is the join between two of its slabs, or where one has broken
	// out: the slab's broken concrete, in shadow.)
	const inFoot = R.foot.zw.sub(abs(positionWorld.xz.sub(R.foot.xy)));
	const onEdge = step(min(inFoot.x, inFoot.y), 0.04);
	const parapet = mix(
		core.mul(0.45).mul(grain),
		mix(wallFace.mul(grain).mul(float(1).sub(drip.mul(0.6))), R.coping.mul(grain), copingFace),
		onEdge,
	);
	const onTop = roofed.mul(step(0.5, face.y));
	const roofTop = Fn(() => {
		const out = vec4(0, 0, 0, 0.9).toVar();
		const here = onTop.toVar();
		const p = positionWorld.xz.toVar();
		const gx = dFdx(p).toVar();
		const gy = dFdy(p).toVar();
		If(here.greaterThan(0.5), () => {
			const r = roofNodes(p, gx, gy, R, fine.detail);
			out.assign(vec4(r.colour, r.rough));
		});
		return out;
	})();
	const roofSlope = Fn(() => {
		const out = vec2(0, 0).toVar();
		const here = onTop.toVar();
		const p = positionWorld.xz.toVar();
		const gx = dFdx(p).toVar();
		const gy = dFdy(p).toVar();
		If(here.greaterThan(0.5), () => {
			out.assign(roofNodes(p, gx, gy, R, fine.detail).slope);
		});
		return out;
	})();

	// A glass front's panes (see `GLASS`): what each gives back, as the light it's lit by sees it (a metal does just
	// that: gives back the colour it has, and nothing of its own), where the sheets have glass and no sign's over it.
	const sign = signNodes(structure, face);
	const glazed = uniform(structure.palette === "glass" ? 1 : 0).mul(sign.bare);
	const coat = uniform(new THREE.Color(SHEETS.glass[dress.sheet]?.coat ?? 0xffffff).multiplyScalar(GLASS.mirror));
	/**
	 * The pane in this row of them: which way it gives the light back (`slope`), how much of it (`colour`), and the
	 * lit windows in it (`light`). Worked out only on a glass building: in a branch on a uniform, so the others, all in
	 * the same program, do none of it.
	 */
	const paneOf = (row: THREE.Node<"float">) => {
		const id = column.mul(12.9898).add(row.mul(78.233)).add(sideways.mul(37.719)).add(seed.x);
		// The slope, the share of the light, and how lit a window seen in it is (below 0: a cold light).
		const got = Fn(() => {
			const out = vec4(0, 0, 1, 0).toVar();
			If(glazed.greaterThan(0.004), () => {
				const looking = positionWorld.sub(cameraPosition).normalize().toVar();
				const tilt = vec2(fract(sin(id).mul(43758.5453)), fract(sin(id.add(4.13)).mul(24634.6345)))
					.sub(0.5)
					.mul(GLASS.tilt * 2);
				const flat = face.add(tangent.mul(tilt.x)).add(bitangent.mul(tilt.y)).normalize();
				const back = reflect(looking, flat).toVar();
				// Where that line comes to the row across the street, and the block of it that's there.
				const hit = positionWorld.add(back.mul(float(GLASS.street).div(max(back.dot(face), 0.05)))).toVar();
				const at = mix(hit.x, hit.z, sideways).toVar();
				const block = floor(at.div(GLASS.block)).mul(91.345).add(sideways.mul(7.7));
				const rolled = fract(sin(block).mul(47453.5453)).toVar();
				const tall = rolled.mul(GLASS.high - GLASS.low).add(GLASS.low);
				const there = float(1).sub(smoothstep(tall.sub(0.15), tall.add(0.15), hit.y));
				const pane = vec2(at.div(1.9), hit.y.div(3.1)).toVar();
				const lights = step(0.42, fract(pane.x)).mul(step(0.45, fract(pane.y)));
				const front = lights.mul(GLASS.windows).add(rolled.mul(0.5).add(0.75)).mul(GLASS.shade);
				// Down at its foot, the street. (The sky's own light has nothing below the horizon but dark earth, so
				// what's seen down there is lit as the haze just over it is: the pane is turned up to it.)
				const ground = float(1).sub(smoothstep(-0.4, 0.4, hit.y));
				const from = vec3(back.x, max(back.y, 0.03), back.z).normalize();
				const half = from.sub(looking).normalize().toVar();
				const seen = mix(mix(float(1), front, there), float(GLASS.ground), ground);
				// (By night, those of its windows with someone in.)
				const home = fract(sin(floor(pane.x).mul(127.1).add(floor(pane.y).mul(311.7))).mul(43758.5453)).toVar();
				const lit = lights
					.mul(there)
					.mul(float(1).sub(ground))
					.mul(step(1 - GLASS.lit, home))
					.mul(mix(float(1), float(-1), step(1 - GLASS.lit * 0.3, home)));
				out.assign(vec4(vec2(half.dot(tangent), half.dot(bitangent)).div(max(half.dot(face), 0.2)), seen, lit));
			});
			return out;
		})();
		const clean = coat.mul(float(1).sub(dirt.mul(0.6)));
		const lamps = mix(vec3(0.8, 0.9, 1), vec3(1, 0.72, 0.4), step(0, got.w)).mul(abs(got.w));
		return {
			slope: got.xy,
			colour: clean.mul(got.z),
			light: clean.mul(lamps).mul(WEATHER.lamps).mul(GLASS.glow),
		};
	};
	// (On the walls' sheet, glass is what's smooth: the bars round it aren't.)
	const wallGlass = glazed
		.mul(outside)
		.mul(float(1).sub(roofed))
		.mul(float(1).sub(smoothstep(0.3, 0.4, relief.z)));
	const panel0 = paneOf(floor(up));
	const glassRough = (sheet: THREE.Node<"float">) => sheet.add(dirt.mul(0.12)).clamp(0.05, 1);

	solid.colorNode = mix(
		mix(mix(mix(core, flatIndoors, flatIn), wallFace, upright).mul(grain), mix(roofTop.xyz, parapet, upright), roofed),
		panel0.colour,
		wallGlass,
	);
	solid.metalnessNode = mix(float(0.02), float(1), wallGlass);
	solid.emissiveNode = lamp.mul(roomLight).add(panel0.light.mul(wallGlass));
	solid.normalNode = bend(
		mix(mix(wallSlope.add(fineSlope), roofSlope, onTop), wallSlope.add(panel0.slope), wallGlass).mul(sign.bare),
	);
	solid.roughnessNode = mix(
		mix(mix(flatRough, wallRough, upright), mix(roofTop.w, wallRough, upright), roofed),
		glassRough(relief.z),
		wallGlass,
	);

	// The window's relief, sampled as its colours are: its slope, roughness, and where its glass can be seen through.
	const paneRelief = texture(made.windowsRelief as THREE.DataTexture, paneAt).grad(dFdx(slope), dFdy(slope));
	const inPane = pane.a.mul(upright);
	const front = wallFace.mul(grain).mul(float(1).sub(pane.a)).add(pane.rgb);
	// What's seen through the glass from outside: a room, worked out window by window (see `roomNodes`).
	const see = paneRelief.w.mul(inPane).mul(float(1).sub(plastered)).mul(outdoors);
	const paneGlass = glazed.mul(see);
	const lights = uniform(SHEETS.glass[dress.sheet]?.frames === "bands" ? 3 : 2);
	const pane0 = paneOf(
		storey
			.mul(3)
			.add(floor(paneRise.mul(lights)))
			.add(0.5),
	);
	windows.colorNode = mix(mix(mix(core, flatIndoors, flatIn).mul(grain), front, upright), pane0.colour, paneGlass);
	windows.metalnessNode = mix(float(0.02), float(1), paneGlass);
	const W: RoomUniforms = roomUniforms(structure);
	const behind = Fn(() => {
		const out = vec3(0, 0, 0).toVar();
		const seen = see.toVar();
		const at = vec4(fract(along), paneRise, rise.sub(slab), roll).toVar();
		const width = mix(cw, cd, sideways).toVar();
		const across = mix(vec3(1, 0, 0), vec3(0, 0, 1), sideways).toVar();
		const out_ = face.toVar();
		const warmCold = vec2(litWarm, litCold).toVar();
		If(seen.greaterThan(0.004), () => {
			out.assign(
				roomNodes(
					{
						u: at.x,
						v: at.y,
						height: at.z,
						roll: at.w,
						width,
						tall: band.mul(rowHeight),
						ceiling: storeyHeight.sub(slab).sub(ROOMS.ceilingDrop),
						across,
						out: out_,
						warm: warmCold.x,
						cold: warmCold.y,
					},
					W,
				).mul(seen),
			);
		});
		return out;
	})();
	// (Over a lit room there's no seeing what's in the glass: what's behind it is far the brighter.)
	const drowned = float(1).sub(smoothstep(0.02, 0.2, max(behind.x, max(behind.y, behind.z))));
	windows.emissiveNode = lamp.mul(roomLight).add(behind).add(pane0.light.mul(paneGlass).mul(drowned));
	const paneSlope = paneRelief.xy.mul(2).sub(1).mul(reliefStrength).mul(upright);
	// (The glass is smooth: the fine surface only shows round it.)
	windows.normalNode = bend(
		mix(wallSlope.add(fineSlope), paneSlope.add(pane0.slope.mul(paneGlass)), pane.a.mul(upright)).mul(sign.bare),
	);
	windows.roughnessNode = mix(
		mix(mix(flatRough, wallRough, upright), paneRelief.z, inPane).clamp(0.03, 1),
		glassRough(paneRelief.z),
		paneGlass,
	);
	signed(solid, sign, 0.55);
	signed(windows, sign, 0.55);
	return { solid, windows };
}
