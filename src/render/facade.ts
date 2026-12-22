import {
	abs,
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
import { type SurfaceKind, surface } from "./surfaces";
import { WEATHER } from "./weather";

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

function brick(g: CanvasRenderingContext2D, colors: Colors, R: Relief | null = null): void {
	const rand = dice(5);
	// (Worn, the mortar is dark with soot, and sunk back between the bricks.)
	g.fillStyle = R ? "#4b4640" : "#b3a797";
	g.fillRect(0, 0, TILE_W, TILE_H);
	R?.box(0, 0, TILE_W, TILE_H, 62, 250);
	// The bricks the simulation lays (see BRICK): a tile is a storey of three rows of chunks, and two chunks
	// across, so 36 courses up and 8 bricks across. Counting up from the storey's floor (the bottom of the
	// sheet, which is drawn upside down), odd courses are shifted half a brick: so a brick painted here is
	// a brick that can come out of the wall.
	const courses = BRICK.courses * 3;
	const perRow = BRICK.halves;
	const h = TILE_H / courses;
	const w = TILE_W / perRow;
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
			if (R) {
				// Each brick sits a little in or out, the burnt ones harder and smoother.
				R.box(x + 2, row * h + 2, w - 3, h - 3, 150 + (shade - 1) * 70, 212 - (shade < 0.8 ? 30 : 0));
				continue;
			}
			// A little light along the top of each, so the courses read from a distance.
			g.fillStyle = "rgba(255,255,255,0.07)";
			g.fillRect(x + 2, row * h + 2, w - 3, 3);
		}
	}
	mottle(g, rand, 26, 0.07);
	if (R) {
		mottle(g, rand, 20, 0.09);
		weather(g, rand, 44);
	}
	// (Two courses deep, so it ends on a joint.)
	floorBand(g, colors.trim, Math.round(2 * h), R);
}

function concrete(g: CanvasRenderingContext2D, colors: Colors, R: Relief | null = null): void {
	const rand = dice(9);
	g.fillStyle = css(colors.wall);
	g.fillRect(0, 0, TILE_W, TILE_H);
	R?.box(0, 0, TILE_W, TILE_H, 140, 212);
	mottle(g, rand, 40, 0.06);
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
	const rand = dice(13);
	g.fillStyle = css(colors.wall);
	g.fillRect(0, 0, TILE_W, TILE_H);
	R?.box(0, 0, TILE_W, TILE_H, 140, 228);
	mottle(g, rand, 46, 0.05);
	for (let i = 0; i < 4200; i++) {
		g.fillStyle = rand() > 0.5 ? "rgba(255,255,255,0.06)" : "rgba(90,60,20,0.07)";
		g.fillRect(rand() * TILE_W, rand() * TILE_H, 2, 2);
	}
	// Hairline cracks.
	g.strokeStyle = "rgba(70,50,30,0.3)";
	g.lineWidth = 1.5;
	if (R) {
		R.h.strokeStyle = grey(70);
		R.h.lineWidth = 2;
	}
	for (let i = 0; i < 3; i++) {
		let x = 60 + rand() * (TILE_W - 120);
		let y = 90 + rand() * (TILE_H - 420);
		g.beginPath();
		g.moveTo(x, y);
		R?.h.beginPath();
		R?.h.moveTo(x, y);
		for (let k = 0; k < 7; k++) {
			x += (rand() - 0.5) * 34;
			y += 14 + rand() * 26;
			g.lineTo(x, y);
			R?.h.lineTo(x, y);
		}
		g.stroke();
		R?.h.stroke();
	}
	// Grime gathering above the band.
	const grime = g.createLinearGradient(0, TILE_H - 150, 0, TILE_H - 40);
	grime.addColorStop(0, "rgba(60,45,25,0)");
	grime.addColorStop(1, "rgba(60,45,25,0.16)");
	g.fillStyle = grime;
	g.fillRect(0, TILE_H - 150, TILE_W, 110);
	if (R) {
		// Render come away in places, showing the blocks behind.
		for (let i = 0; i < 2; i++) {
			const x = 40 + rand() * (TILE_W - 140);
			const y = 140 + rand() * (TILE_H - 360);
			const pw = 40 + rand() * 60;
			const ph = 24 + rand() * 40;
			// (A ragged edge round it.)
			const edge: [number, number][] = [];
			for (let k = 0; k < 14; k++) {
				const a = (k / 14) * Math.PI * 2;
				const reach = 0.65 + 0.35 * rand();
				edge.push([x + pw / 2 + Math.cos(a) * (pw / 2) * reach, y + ph / 2 + Math.sin(a) * (ph / 2) * reach]);
			}
			for (const [ctx, fill] of [
				[g, "rgba(84,80,70,0.8)"],
				[R.h, grey(92)],
				[R.r, grey(248)],
			] as const) {
				ctx.fillStyle = fill;
				ctx.beginPath();
				for (const [px, py] of edge) ctx.lineTo(px, py);
				ctx.fill();
			}
			// The courses of the blocks behind.
			g.fillStyle = "rgba(30,28,24,0.45)";
			g.fillRect(x + pw * 0.2, y + ph / 2 - 1, pw * 0.6, 2);
		}
		mottle(g, rand, 22, 0.08);
		weather(g, rand, 40, 1.1);
	}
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
	}
	for (let r = 0; r <= rows; r++) {
		const y = (r * h) / rows;
		g.fillStyle = css(color);
		g.fillRect(0, y - bar / 2, w, bar);
		g.fillStyle = css(color, 0.7);
		g.fillRect(0, y + bar / 2 - 2, w, 2);
		R?.box(ox, y - bar / 2, w, bar, 205, 120);
	}
}

/** A sheet of windows is this many across, each a column of chunks wide and a window tall (about 1 m by 2 m). */
const KINDS = 4;
/** Worn, there's one more: a cold light on (a screen, a strip light), beside the warm lamp. */
const GRITTY_KINDS = 5;
const PANE_W = 256;
const PANE_H = 512;

function kinds(): number {
	return pbr() ? GRITTY_KINDS : KINDS;
}

/** Glass, with the sky in it (worn: dark, with the room behind it, and the sky left to the reflection). */
function glass(
	g: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	dark: number,
	worn = false,
): void {
	const sky = g.createLinearGradient(x, y, x + w * 0.4, y + h);
	if (worn) {
		sky.addColorStop(0, css(0x2c3437, dark));
		sky.addColorStop(0.55, css(0x1a2023, dark));
		sky.addColorStop(1, css(0x101416, dark));
	} else {
		sky.addColorStop(0, css(0x9fc3e0, dark));
		sky.addColorStop(0.55, css(0x5d84a8, dark));
		sky.addColorStop(1, css(0x35506e, dark));
	}
	g.fillStyle = sky;
	g.fillRect(x, y, w, h);
	g.save();
	g.beginPath();
	g.rect(x, y, w, h);
	g.clip();
	g.fillStyle = worn ? "rgba(255,255,255,0.035)" : "rgba(255,255,255,0.22)";
	g.beginPath();
	g.moveTo(x + w * 0.1, y + h);
	g.lineTo(x + w * 0.55, y);
	g.lineTo(x + w * 0.8, y);
	g.lineTo(x + w * 0.35, y + h);
	g.fill();
	if (worn) {
		// Grime in the corners of the pane.
		const film = g.createLinearGradient(0, y + h * 0.6, 0, y + h);
		film.addColorStop(0, "rgba(50,46,38,0)");
		film.addColorStop(1, "rgba(50,46,38,0.3)");
		g.fillStyle = film;
		g.fillRect(x, y, w, h);
	}
	g.restore();
}

/** A lamp on behind the glass: its light painted, and where it is marked to glow. */
function lit(
	g: CanvasRenderingContext2D,
	R: Relief,
	x: number,
	y: number,
	w: number,
	h: number,
	rgb: string,
	strength: number,
	round: boolean,
): void {
	const paint = (ctx: CanvasRenderingContext2D, color: string, a: number) => {
		const grad = round
			? ctx.createRadialGradient(x + w / 2, y + h * 0.6, 4, x + w / 2, y + h * 0.6, Math.max(w, h) * 0.6)
			: ctx.createLinearGradient(0, y, 0, y + h);
		grad.addColorStop(0, `rgba(${color},${a})`);
		grad.addColorStop(1, `rgba(${color},${round ? 0 : a * 0.35})`);
		ctx.fillStyle = grad;
		ctx.fillRect(x, y, w, h);
	};
	paint(g, rgb, strength);
	if (R.glow) paint(R.glow, "255,255,255", 1);
}

/**
 * Windows set into a wall, four different ones side by side: a stone
 * surround with a lintel and a sill, and two sashes. Clear round the
 * outside, where the wall shows.
 */
function punchedWindows(g: CanvasRenderingContext2D, colors: Colors, R: Relief | null = null): void {
	const rand = dice(21);
	for (let kind = 0; kind < (R ? GRITTY_KINDS : KINDS); kind++) {
		const x = kind * PANE_W;
		// The sill's shadow on the wall under it.
		g.fillStyle = "rgba(0,0,0,0.3)";
		g.fillRect(x + 30, 484, 196, 12);
		g.fillStyle = css(colors.trim);
		g.fillRect(x + 36, 44, 184, 420);
		// Lintel and sill, a little wider than the opening.
		g.fillRect(x + 26, 28, 204, 34);
		g.fillRect(x + 20, 456, 216, 28);
		g.fillStyle = css(colors.trim, 1.1);
		g.fillRect(x + 26, 28, 204, 4);
		g.fillRect(x + 20, 456, 216, 5);
		g.fillStyle = css(colors.trim, 0.72);
		g.fillRect(x + 26, 58, 204, 4);
		g.fillRect(x + 20, 479, 216, 5);
		// The frame, and the two sashes in it (they meet where the two chunks of the window do).
		g.fillStyle = R ? "#1b2023" : "#232d39";
		g.fillRect(x + 50, 62, 156, 394);
		if (R) {
			R.box(x + 36, 44, 184, 420, 172, 205);
			R.box(x + 26, 28, 204, 34, 214, 200);
			R.box(x + 20, 456, 216, 28, 222, 232);
			R.box(x + 50, 62, 156, 394, 140, 140);
		}
		const sashes = [
			{ y: 72, h: 178 },
			{ y: 262, h: 184 },
		];
		const inside = R ? 0.9 : kind === 3 ? 0.5 : kind === 2 ? 0.7 : 1;
		for (const s of sashes) {
			glass(g, x + 60, s.y, 64, s.h, inside, R !== null);
			glass(g, x + 132, s.y, 64, s.h, inside, R !== null);
			R?.box(x + 60, s.y, 64, s.h, 96, 16);
			R?.box(x + 132, s.y, 64, s.h, 96, 16);
		}
		if (kind === 1) {
			// A blind, most of the way down the top sash.
			for (let y = 72; y < 226; y += 11) {
				g.fillStyle = R ? (y % 22 === 6 ? "#6f6a5e" : "#625d52") : y % 22 === 6 ? "#e6dcc4" : "#d6cab0";
				g.fillRect(x + 60, y, 136, 9);
			}
			g.fillStyle = R ? "#4f4b42" : "#b8ab90";
			g.fillRect(x + 60, 226, 136, 5);
		} else if (kind === 2) {
			// Curtains, drawn back to the sides.
			g.fillStyle = R ? "#3d2c28" : "#a25448";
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
			g.fillStyle = R ? "#1b2023" : "#232d39";
			g.fillRect(x + 60, 250, 136, 12);
			g.fillRect(x + 124, 72, 8, 374);
		} else if (kind === 3 && R) {
			// A lamp on inside, low and warm, behind a net curtain.
			lit(g, R, x + 60, 262, 136, 184, "160,112,64", 0.7, true);
			g.fillStyle = "rgba(150,140,120,0.16)";
			g.fillRect(x + 60, 262, 136, 184);
			g.fillStyle = "#1b2023";
			g.fillRect(x + 124, 262, 8, 184);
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
		} else if (kind === 4 && R) {
			// A cold light: a screen's flicker, or a strip light in the room behind.
			lit(g, R, x + 60, 72, 136, 178, "84,104,112", 0.5, false);
			lit(g, R, x + 60, 262, 136, 184, "64,80,86", 0.3, false);
			g.fillStyle = "#1b2023";
			g.fillRect(x + 124, 72, 8, 374);
			g.fillRect(x + 60, 250, 136, 12);
		}
		if (R) {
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
}

/** A glass building's windows: a pane the full width of its column, in the same frame as the panels. */
function glazing(g: CanvasRenderingContext2D, colors: Colors, R: Relief | null = null): void {
	for (let kind = 0; kind < (R ? GRITTY_KINDS : KINDS); kind++) {
		const x = kind * PANE_W;
		glass(g, x, 0, PANE_W, PANE_H, (R ? [1, 0.9, 0.95, 0.85, 0.9] : [1, 0.82, 0.92, 0.7])[kind] as number, R !== null);
		R?.box(x, 0, PANE_W, PANE_H, 112, 14);
		if (kind === 2) {
			// Blinds, part of the way down.
			for (let y = 8; y < 190; y += 13) {
				g.fillStyle = R ? "rgba(112,110,102,0.8)" : "rgba(232,228,214,0.82)";
				g.fillRect(x + 6, y, PANE_W - 12, 9);
			}
		}
		if (R && kind === 3) {
			// An office left lit: a dull warm wash, low in the room.
			lit(g, R, x + 6, 150, PANE_W - 12, 350, "150,118,76", 0.55, true);
		} else if (R && kind === 4) {
			// Strip lights across a ceiling, and the cold light they throw.
			lit(g, R, x + 6, 20, PANE_W - 12, 300, "92,110,116", 0.42, false);
			for (const y of [36, 92]) lit(g, R, x + 24, y, PANE_W - 48, 7, "190,206,210", 0.85, false);
		}
		g.save();
		g.translate(x, 0);
		g.beginPath();
		g.rect(0, 0, PANE_W, PANE_H);
		g.clip();
		frame(g, colors.trim, 1, 2, PANE_W, PANE_H, R, x);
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

const sheets = new Map<Palette, Sheets>();

/** A palette's wall and its windows, painted the first time they're asked for. */
function sheetsFor(palette: Palette): Sheets {
	const made = sheets.get(palette);
	if (made) return made;
	const colors = paletteOf(palette);
	const worn = pbr();
	const wallR = worn ? new Relief(TILE_W, TILE_H, false) : null;
	const wall = canvasTexture(TILE_W, TILE_H, (g) => {
		if (palette === "brick") brick(g, colors, wallR);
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
		if (palette === "glass") glazing(g, colors, windowsR);
		else punchedWindows(g, colors, windowsR);
	});
	windows.anisotropy = 8;
	const both: Sheets = {
		wall,
		windows,
		wallRelief: wallR ? bakeRelief(wallR, 6, true) : null,
		windowsRelief: windowsR ? bakeRelief(windowsR, 6, false) : null,
	};
	sheets.set(palette, both);
	return both;
}

/** The fine surface laid over each palette's wall up close (the gritty look), and how big its tile is (metres). */
const MICRO: Record<Palette, { kind: SurfaceKind; tile: number; relief: number; colour: number }> = {
	brick: { kind: "brick", tile: 0.7, relief: 0.55, colour: 0.25 },
	concrete: { kind: "concrete", tile: 1.1, relief: 0.8, colour: 0.4 },
	stucco: { kind: "plaster", tile: 0.9, relief: 0.9, colour: 0.35 },
	glass: { kind: "concrete", tile: 1.1, relief: 0.08, colour: 0.1 },
};

/** How strong the painted relief is, and the grime laid on in the shader (the gritty look). */
export const GRIME = {
	/** How far a wall's relief tips its normals (1: as baked). */
	relief: 1,
	/** Splashed dirt at the foot of a wall: how dark, and how high (metres). */
	splash: 1.3,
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

/** Where a sign is on its wall: its bottom left corner (seen from outside), the way along it, out of it, and its size. */
interface SignPlan {
	corner: [number, number, number];
	right: [number, number];
	out: [number, number];
	size: [number, number];
	/** Its cell on the sheet every sign is painted on (u0, v0, u1, v1). */
	cell: [number, number, number, number];
}

/** The sheet: every sign painted once, the board and its letters in its cell. Its alpha says which is which. */
const SIGN_SHEET = { width: 2048, height: 1024, board: [1024, 112] as const, down: [128, 512] as const };
/** Alpha on the sheet: the board, and its letters (which light). */
const BOARD_ALPHA = 128;

let signSheet: { texture: THREE.CanvasTexture; cells: Map<string, [number, number, number, number]> } | null = null;

/**
 * Every sign, painted once on one sheet (each board in a cell of its own, each sign down a front in a column), as
 * the look has them (muted in the gritty one). The letters are opaque and the board half so: that's how the shader
 * knows which lights.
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
	for (const [name, sign] of Object.entries(SIGNS)) {
		// The board: its paint (half opaque), a frame of its letters' colour, and the words (opaque).
		const x = (board % 2) * bw;
		const y = Math.floor(board / 2) * bh;
		board++;
		g.globalAlpha = BOARD_ALPHA / 255;
		g.fillStyle = tint(sign.board);
		g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
		g.globalAlpha = 1;
		g.strokeStyle = tint(sign.ink);
		g.lineWidth = 4;
		g.strokeRect(x + 7, y + 7, bw - 14, bh - 14);
		g.fillStyle = tint(sign.ink);
		g.textAlign = "center";
		g.textBaseline = "middle";
		let size = bh * 0.8;
		g.font = fontOf(sign, size);
		const fit = (bw * 0.9) / g.measureText(sign.text).width;
		if (fit < 1) size *= fit;
		g.font = fontOf(sign, size);
		g.fillText(sign.text, x + bw / 2, y + bh * 0.53);
		cells.set(name, [
			x / SIGN_SHEET.width,
			1 - (y + bh) / SIGN_SHEET.height,
			(x + bw) / SIGN_SHEET.width,
			1 - y / SIGN_SHEET.height,
		]);
		if (!sign.down) continue;
		// Down the front: the letters one over another, on a board of its own.
		const dx = SIGN_SHEET.width - (down + 1) * dw;
		const dy = SIGN_SHEET.height - dh;
		down++;
		g.globalAlpha = BOARD_ALPHA / 255;
		g.fillStyle = tint(sign.board);
		g.fillRect(dx + 2, dy + 2, dw - 4, dh - 4);
		g.globalAlpha = 1;
		g.strokeRect(dx + 8, dy + 8, dw - 16, dh - 16);
		const letters = sign.down.split("");
		const step = (dh - 24) / letters.length;
		g.font = fontOf(sign, Math.floor(Math.min(step * 0.82, dw * 0.7)));
		for (const [i, ch] of letters.entries()) g.fillText(ch, dx + dw / 2, dy + 12 + step * (i + 0.55));
		cells.set(`${name}:down`, [
			dx / SIGN_SHEET.width,
			1 - (dy + dh) / SIGN_SHEET.height,
			(dx + dw) / SIGN_SHEET.width,
			1 - dy / SIGN_SHEET.height,
		]);
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 8;
	signSheet = { texture, cells };
	return signSheet;
}

/**
 * Where a building's signs go: over its door, on the wall it's in (the one looking toward the middle of the block:
 * see `building`), and if it's tall enough one down that wall's far end, over the ground floor.
 */
export function signsOf(structure: StructureDef): SignPlan[] {
	const sign = SIGNS[structure.name];
	if (!sign) return [];
	const { center: c, size, height } = structure;
	const onSide = Math.abs(c.x) > Math.abs(c.z);
	const toward = onSide ? (c.x > 0 ? -1 : 1) : c.z > 0 ? -1 : 1;
	const out: [number, number] = onSide ? [toward, 0] : [0, toward];
	// (Seen from outside, along the wall to the right.)
	const right: [number, number] = [out[1], -out[0]];
	const wide = onSide ? size.z : size.x;
	const face = onSide ? c.x + toward * (size.x / 2) : c.z + toward * (size.z / 2);
	const { cells } = signs();
	const plans: SignPlan[] = [];
	const at = (along: number, y: number): [number, number, number] =>
		onSide ? [face, y, (onSide ? c.z : c.x) + along * right[1]] : [c.x + along * right[0], y, face];
	const width = Math.min(wide - 0.8, Math.max(2.2, 0.36 * sign.text.length + 1));
	const high = Math.min(0.62, Math.max(0.45, height * 0.12));
	const bottom = Math.min(2.25, height - high - 0.25);
	plans.push({
		corner: at(-width / 2, bottom),
		right,
		out,
		size: [width, high],
		cell: cells.get(structure.name) as [number, number, number, number],
	});
	const down = sign.down;
	const room = height - 0.6 - (bottom + high + 0.5);
	if (down && room >= 1.2) {
		const tall = Math.min(room, 0.55 * down.length + 0.3);
		const w = tall / 4;
		plans.push({
			corner: at(wide / 2 - 0.45 - w, bottom + high + 0.5),
			right,
			out,
			size: [w, tall],
			cell: cells.get(`${structure.name}:down`) as [number, number, number, number],
		});
	}
	return plans;
}

/**
 * A building's signs, as nodes: where on its walls a sign is (`mask`), and where its letters are (`lit`), and the
 * colour there. Per building in uniforms (two signs at the most; one it hasn't is nowhere), so every building's
 * walls stay one program.
 */
function signNodes(structure: StructureDef, face: THREE.Node<"vec3">) {
	const plans = signsOf(structure);
	const { texture: sheet } = signs();
	let mask: THREE.Node<"float"> = float(0);
	let lit: THREE.Node<"float"> = float(0);
	let colour: THREE.Node<"vec3"> = vec3(0, 0, 0);
	for (let k = 0; k < 2; k++) {
		const plan = plans[k];
		const corner = uniform(new THREE.Vector3(...(plan?.corner ?? [0, -1e4, 0])));
		const right = uniform(new THREE.Vector2(...(plan?.right ?? [1, 0])));
		const out = uniform(new THREE.Vector2(...(plan?.out ?? [0, 1])));
		const size = uniform(new THREE.Vector2(...(plan?.size ?? [1, 1])));
		const cell = uniform(new THREE.Vector4(...(plan?.cell ?? [0, 0, 0, 0])));
		const rel = positionWorld.sub(corner);
		const u = rel.x.mul(right.x).add(rel.z.mul(right.y)).div(size.x);
		const v = rel.y.div(size.y);
		// (On the wall's outer face only, looking out: not its inner face, nor anything broken off it.)
		const depth = abs(rel.x.mul(out.x).add(rel.z.mul(out.y)));
		const looking = step(0.9, face.x.mul(out.x).add(face.z.mul(out.y)));
		const on = step(0, u).mul(step(u, 1)).mul(step(0, v)).mul(step(v, 1)).mul(step(depth, 0.03)).mul(looking);
		// (Read off the sheet only where there's a sign: almost all of a wall has none, and the reading is what costs.)
		const t = Fn(() => {
			const read = vec4(0, 0, 0, 0).toVar();
			If(on.greaterThan(0.5), () => {
				read.assign(texture(sheet, vec2(mix(cell.x, cell.z, u), mix(cell.y, cell.w, v))).level(float(0)));
			});
			return read;
		})();
		const here = on.mul(step(0.25, t.a));
		colour = mix(colour, t.rgb, here);
		mask = max(mask, here);
		lit = max(lit, on.mul(step(0.75, t.a)));
	}
	// (Lit a little by day; as the lamps are by night.)
	const glow = WEATHER.lamps.mul(SIGN_GLOW.night - SIGN_GLOW.day).add(SIGN_GLOW.day);
	return { mask, lit, colour, glow };
}

/** Paint a building's signs over what a material draws there, their letters lit. */
function signed(m: THREE.MeshStandardNodeMaterial, sign: ReturnType<typeof signNodes>, rough: number): void {
	const col = m.colorNode as THREE.Node<"vec3"> | null;
	if (col) m.colorNode = mix(col, sign.colour, sign.mask);
	const glow = sign.colour.mul(sign.lit).mul(sign.glow);
	m.emissiveNode = m.emissiveNode ? (m.emissiveNode as THREE.Node<"vec3">).add(glow) : glow;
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
	const made = sheetsFor(structure.palette);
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
	const kind = worn
		? mix(
				floor(roll.sub(litShare).div(float(1).sub(litShare)).mul(3)).max(0),
				mix(float(4), float(3), step(roll, litShare.mul(0.065 / 0.12))),
				step(roll, litShare),
			)
		: floor(roll.mul(KINDS));
	const nKinds = kinds();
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

	// ---- Worn: relief, a fine surface up close, and grime. ----
	const micro = MICRO[structure.palette];
	const fine = surface(micro.kind);
	const outdoors = float(1).sub(indoors);
	const roofed = step(wallTop, positionWorld.y);
	// Out on a wall's face, below the roof: where the painted relief and the grime go.
	const outside = upright.mul(outdoors).mul(float(1).sub(roofed));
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
	const wallSlope = relief.xy.mul(2).sub(1).mul(reliefStrength).mul(outside);
	const fineSlope = fineNormal.mul(microRelief).mul(mix(float(1), float(0.35), indoors));
	// The fine surface's colour, as `surfaces` lays it: variation, and its cracks and pits darker.
	const grain = float(1)
		.add(detail.z.sub(0.5).mul(microColour).mul(2))
		.mul(mix(float(1).sub(microColour), float(1), detail.x));

	// Grime, by where a point is in the world: splashed dirt at the foot of the wall, moss at the very foot,
	// the top of every storey darker under the band of the one above, and dirt run down from each window's sill.
	const y = positionWorld.y;
	const blotch = detail.z.mul(2.2).sub(0.6).clamp(0.15, 1.3);
	const splash = float(1)
		.sub(smoothstep(0, uniform(GRIME.splashHeight), y))
		.mul(uniform(GRIME.splash))
		.mul(blotch);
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
	// (The row under a window, fading down from its sill; in streaks, from the fine surface's variation drawn out long.)
	const streaks = texture(fine.detail, vec2(metres.x.mul(1.7), metres.y.mul(0.06))).z;
	const underSill = windowed
		.mul(step(rise, rowHeight))
		.mul(smoothstep(rowHeight.mul(0.1), rowHeight, rise))
		.mul(smoothstep(0.42, 0.62, streaks))
		.mul(uniform(GRIME.underSill));
	const dirt = clamp(splash.add(underBand).add(underSill), 0, 0.85).mul(outside);
	const moss = float(1)
		.sub(smoothstep(0, uniform(GRIME.mossHeight), y))
		.mul(uniform(GRIME.moss))
		.mul(smoothstep(0.38, 0.62, detail.z))
		.mul(outside);
	const weathered = (c: THREE.Node<"vec3">) =>
		mix(c.mul(float(1).sub(dirt)), uniform(new THREE.Color(GRIME.mossColor)), moss);
	// (At night the rooms' own light is all there is to them, and stronger.)
	const roomLight = uniform(GRIME.room).mul(WEATHER.lamps.mul(1.2).add(1));

	// Rough by the painted sheet outside (and a little by the fine surface); indoors and on the broken tops, matt.
	const fineRough = detail.y.sub(0.5).mul(0.18);
	const wallRough = mix(float(0.88), relief.z, outside).add(fineRough).add(dirt.mul(0.1)).clamp(0.04, 1);
	// (Floors are a little smoother than the walls.)
	const flatRough = mix(float(0.92), float(0.62), onSlab.mul(indoors));

	solid.colorNode = mix(
		mix(mix(core, flatIndoors, flatIn), weathered(mix(wall, room, plastered)), upright).mul(grain),
		grain.mul(0.9),
		roofed,
	);
	solid.emissiveNode = lamp.mul(roomLight);
	solid.normalNode = bend(wallSlope.add(fineSlope));
	solid.roughnessNode = mix(flatRough, wallRough, upright);

	// The window's relief and glow, sampled as its colours are.
	const paneRelief = texture(made.windowsRelief as THREE.DataTexture, paneAt).grad(dFdx(slope), dFdy(slope));
	const inPane = pane.a.mul(upright);
	const front = weathered(mix(wall, room, plastered))
		.mul(grain)
		.mul(float(1).sub(pane.a))
		.add(pane.rgb);
	windows.colorNode = mix(mix(core, flatIndoors, flatIn).mul(grain), front, upright);
	const lampLit = uniform(GRIME.lamp).mul(WEATHER.lamps.mul(1.6).add(1));
	windows.emissiveNode = lamp.mul(roomLight).add(pane.rgb.mul(paneRelief.w).mul(inPane).mul(lampLit));
	const paneSlope = paneRelief.xy.mul(2).sub(1).mul(reliefStrength).mul(upright);
	// (The glass is smooth: the fine surface only shows round it.)
	windows.normalNode = bend(mix(wallSlope.add(fineSlope), paneSlope, pane.a.mul(upright)));
	windows.roughnessNode = mix(mix(flatRough, wallRough, upright), paneRelief.z, inPane).clamp(0.03, 1);
	const sign = signNodes(structure, face);
	signed(solid, sign, 0.55);
	signed(windows, sign, 0.55);
	return { solid, windows };
}
