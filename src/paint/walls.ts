import { BRICK, type StructureDef } from "../content/city";
import { brushOn, onCanvas, type Picture } from "./picture";

/**
 * What the buildings' walls and windows are painted with: a sheet of wall and one of windows for each palette, and
 * the relief of each. (What's laid on them by the shader, and which building wears which, is
 * src/render/facade.ts's.)
 */

export type Palette = StructureDef["palette"];
/** What's painted on a sheet: everything but steel, which is one colour all over (see `Dress.paint`). */
export type Sheeted = Exclude<Palette, "steel">;
export type Colors = { wall: number; trim: number; roof: number };

/** Each palette's colours: sooty brick, stained grey concrete, a dirty grey-green render, dark glass. */
export const PALETTES: Record<Sheeted, Colors> = {
	// (Sooty, but light enough to read as brick in full shade under the grade.)
	brick: { wall: 0x6e4535, trim: 0x77726a, roof: 0x2b2d2f },
	concrete: { wall: 0x7c7f7e, trim: 0x626665, roof: 0x3a3d3e },
	stucco: { wall: 0x9b9c8a, trim: 0xaaa797, roof: 0x433e38 },
	glass: { wall: 0x2f3c44, trim: 0x50585b, roof: 0x313639 },
};

/**
 * How a sheet of walls and windows is painted: its palette's colours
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

export const SHEETS: Record<Sheeted, readonly SheetSpec[]> = {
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

/** A colour as CSS, made lighter or darker by `k`. */
export function css(hex: number, k = 1): string {
	const c = (shift: number) => Math.max(0, Math.min(255, Math.round(((hex >> shift) & 255) * k)));
	return `rgb(${c(16)},${c(8)},${c(0)})`;
}

/** A colour as light (red, green, blue), which can be added up and shared out as a colour's own numbers can't. */
export function lightOf(hex: number): [number, number, number] {
	const part = (shift: number) => {
		const c = ((hex >> shift) & 255) / 255;
		return c < 0.04045 ? c * 0.0773993808 : (c * 0.9478672986 + 0.0521327014) ** 2.4;
	};
	return [part(16), part(8), part(0)];
}

/** And light as a colour. */
export function colourOf(light: readonly [number, number, number]): number {
	const [r, g, b] = light.map((v) => {
		const c = v < 0.0031308 ? v * 12.92 : 1.055 * v ** 0.41666 - 0.055;
		return Math.round(Math.max(0, Math.min(255, c * 255)));
	}) as [number, number, number];
	return (r << 16) | (g << 8) | b;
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
	const c = brushOn(w, h);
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
	g.drawImage(c.canvas, 0, 0);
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
			const g = brushOn(w, height, true);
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
function bakeRelief(R: Relief, depth: number, wrap: boolean): Picture {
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
	return { width: w, height: H, texels: out };
}

/**
 * The band of stone along the bottom of each storey (a plinth, on the ground
 * floor), standing a little proud of the wall: lit along its top, with its
 * shadow on the storey below.
 */
function floorBand(g: CanvasRenderingContext2D, color: number, height: number, R: Relief): void {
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
	// Proud of the wall, with a weathered top (rougher where the rain sits) and a drip at its foot.
	R.box(0, top, TILE_W, height, 200, 195);
	R.box(0, top, TILE_W, 5, 215, 235);
	R.box(0, TILE_H - 4, TILE_W, 4, 185, null);
	// Grime along its top, where dirt settles, and its underside's shadow is darker.
	g.fillStyle = "rgba(20,18,14,0.28)";
	g.fillRect(0, top, TILE_W, 6);
}

/**
 * Weather on a wall: soot washed down from the ledge above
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
function brick(g: CanvasRenderingContext2D, colors: Colors, R: Relief, spec: SheetSpec): void {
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
		const [a, b] = [lightOf(colors.wall), lightOf(second)];
		return colourOf(a.map((v, i) => (v + ((b[i] as number) - v) * toward) * shade) as [number, number, number]);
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

function concrete(g: CanvasRenderingContext2D, colors: Colors, R: Relief): void {
	const rand = dice(9);
	g.fillStyle = css(colors.wall);
	g.fillRect(0, 0, TILE_W, TILE_H);
	R.box(0, 0, TILE_W, TILE_H, 140, 212);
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
			streak.addColorStop(0, "rgba(0,0,0,0.2)");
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
	R.box(joins.x - 2, 0, 5, TILE_H, 40, 245);
	R.box(0, (joins.y[0] as number) - 1, TILE_W, 5, 40, 245);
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
				R.dot(px, py, 6, 30, 250);
			});
		}
	}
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
	floorBand(g, colors.trim, 44, R);
}

/**
 * Render: trowelled on, so never quite flat (broad undulations in its
 * relief, a sand grain over them), its colour cloudy where it has weathered
 * unevenly, with no shape to it. (What comes and goes across a building,
 * the soot and the streaks, is laid on in the shader by where a point is,
 * so it doesn't repeat with the sheet: anything with a shape of its own,
 * painted here, came back every two metres like a sticker.)
 */
function stucco(g: CanvasRenderingContext2D, colors: Colors, R: Relief): void {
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
function curtainWall(g: CanvasRenderingContext2D, colors: Colors, R: Relief): void {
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
			// (The sky's reflection is the environment's, not painted.)
			g.fillStyle = "rgba(255,255,255,0.025)";
			g.beginPath();
			g.moveTo(x + 40, y + cell);
			g.lineTo(x + 130, y);
			g.lineTo(x + 176, y);
			g.lineTo(x + 86, y + cell);
			g.fill();
			// Each pane a touch out of flat, as big glass is, and filmed with dirt toward its foot.
			R.box(x, y, cell, cell, 118 + ((col * 3 + row) % 4) * 4, 22 + ((col + row) % 3) * 8);
			const film = g.createLinearGradient(0, y + cell * 0.55, 0, y + cell);
			film.addColorStop(0, "rgba(40,38,32,0)");
			film.addColorStop(1, "rgba(40,38,32,0.22)");
			g.fillStyle = film;
			g.fillRect(x, y, cell, cell);
			R.r.fillStyle = "rgba(120,120,120,0.35)";
			R.r.fillRect(x, y + cell * 0.8, cell, cell * 0.2);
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
	R: Relief,
	ox = 0,
): void {
	const bar = 10;
	for (let c = 0; c <= cols; c++) {
		const x = (c * w) / cols;
		g.fillStyle = css(color);
		g.fillRect(x - bar / 2, 0, bar, h);
		g.fillStyle = css(color, 0.7);
		g.fillRect(x + bar / 2 - 2, 0, 2, h);
		R.box(ox + x - bar / 2, 0, bar, h, 205, 120);
		R.see(ox + x - bar / 2, 0, bar, h, 0);
	}
	for (let r = 0; r <= rows; r++) {
		const y = (r * h) / rows;
		g.fillStyle = css(color);
		g.fillRect(0, y - bar / 2, w, bar);
		g.fillStyle = css(color, 0.7);
		g.fillRect(0, y + bar / 2 - 2, w, 2);
		R.box(ox, y - bar / 2, w, bar, 205, 120);
		R.see(ox, y - bar / 2, w, bar, 0);
	}
}

/**
 * A sheet of windows is this many across, each a column of chunks wide and a window tall (about 1 m by 2 m): a clean one
 * and a grubbier. What's behind the glass (a room, the blinds and curtains in it, a lamp on) is worked out in the shader,
 * window by window, and not painted.
 */
export const KINDS = 2;
export const PANE_W = 256;
export const PANE_H = 512;

/** A window's stone surround: its reveal, a lintel and a sill a little wider than the opening, and the sill's shadow. */
function surround(g: CanvasRenderingContext2D, colors: Colors, x: number, R: Relief): void {
	g.fillStyle = "rgba(0,0,0,0.3)";
	g.fillRect(x + 30, 478, 196, 12);
	g.fillStyle = css(colors.trim);
	g.fillRect(x + 36, 44, 184, 414);
	g.fillRect(x + 26, 28, 204, 34);
	g.fillRect(x + 20, 450, 216, 28);
	g.fillStyle = css(colors.trim, 1.1);
	g.fillRect(x + 26, 28, 204, 4);
	g.fillRect(x + 20, 450, 216, 5);
	g.fillStyle = css(colors.trim, 0.72);
	g.fillRect(x + 26, 58, 204, 4);
	g.fillRect(x + 20, 473, 216, 5);
	R.box(x + 36, 44, 184, 414, 172, 205);
	R.box(x + 26, 28, 204, 34, 214, 200);
	R.box(x + 20, 450, 216, 28, 222, 232);
}

/**
 * The panes of a window in a wall, as `[x, y, w, h]` across its frame (which is 50 to 206 across, 62 to 450 down: as
 * `BRICK.pane` has it, where the wall's cut in for it).
 */
function panesOf(frames: SheetSpec["frames"]): [number, number, number, number][] {
	const sashes: [number, number][] = [
		[72, 178],
		[262, 178],
	];
	if (frames === "casement") {
		// A top light over one big pane.
		return [
			[60, 72, 136, 94],
			[60, 176, 136, 264],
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
function pane(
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
 * Windows set into a wall: a stone surround, the frame in the sheet's colour, and its panes as the sheet
 * has them glazed (sashes, small panes, or a casement under a top light). Two of each: clean, and grubby.
 */
function punched(g: CanvasRenderingContext2D, colors: Colors, R: Relief, spec: SheetSpec): void {
	const rand = dice(spec.seed + 21);
	for (let kind = 0; kind < KINDS; kind++) {
		const x = kind * PANE_W;
		const grubby = kind === 1;
		surround(g, colors, x, R);
		// The frame, standing a little proud in its reveal, lit along its top and shadowed under its head.
		g.fillStyle = css(spec.frame);
		g.fillRect(x + 50, 62, 156, 388);
		g.fillStyle = "rgba(0,0,0,0.35)";
		g.fillRect(x + 50, 62, 156, 8);
		R.box(x + 50, 62, 156, 388, 150, 150);
		for (const [px, py, pw, ph] of panesOf(spec.frames)) {
			pane(g, R, x + px, py, pw, ph, 0x161b1e, grubby);
			// The bar under each pane catches the light along its top.
			g.fillStyle = css(spec.frame, 1.25);
			g.fillRect(x + px, py + ph, pw, 2);
		}
		// Dirt washed off the sill, down the wall under it.
		for (let i = 0; i < 12; i++) {
			const sx = x + 24 + rand() * 200;
			const w = 2 + rand() * 9;
			const streak = g.createLinearGradient(0, 478, 0, 512);
			const a = 0.14 + rand() * 0.24;
			streak.addColorStop(0, `rgba(10,9,8,${a})`);
			streak.addColorStop(1, `rgba(10,9,8,${a * 0.7})`);
			g.fillStyle = streak;
			g.fillRect(sx, 478, w, 34);
		}
	}
}

/** A glass building's windows: a pane the full width of its column, in the same frame as the panels. */
function glazing(g: CanvasRenderingContext2D, colors: Colors, R: Relief, spec: SheetSpec): void {
	// What's behind the glass is the shader's; the sheet has the glass, its dirt, and its frame.
	for (let kind = 0; kind < KINDS; kind++) {
		const x = kind * PANE_W;
		pane(
			g,
			R,
			x,
			0,
			PANE_W,
			PANE_H,
			colourOf(lightOf(colors.wall).map((v) => v * 0.55) as [number, number, number]),
			kind === 1,
		);
		g.save();
		g.translate(x, 0);
		g.beginPath();
		g.rect(0, 0, PANE_W, PANE_H);
		g.clip();
		const bands = spec.frames === "bands";
		frame(g, spec.frame ?? colors.trim, 1, bands ? 3 : 2, PANE_W, PANE_H, R, x);
		g.restore();
	}
}

/** A palette's wall and its windows, and the relief of each, as one of its sheets has them (`variant`: which). */
export function paintWalls(palette: Sheeted, variant: number): Picture[] {
	const spec = SHEETS[palette][variant] ?? (SHEETS[palette][0] as SheetSpec);
	const base = PALETTES[palette];
	const colors: Colors = { ...base, wall: spec.wall ?? base.wall, trim: spec.trim ?? base.trim };
	const wallR = new Relief(TILE_W, TILE_H, false);
	const wall = brushOn(TILE_W, TILE_H);
	if (palette === "brick") brick(wall, colors, wallR, spec);
	else if (palette === "concrete") concrete(wall, colors, wallR);
	else if (palette === "stucco") stucco(wall, colors, wallR);
	else curtainWall(wall, colors, wallR);
	const windowsR = new Relief(PANE_W * KINDS, PANE_H, true);
	const windows = brushOn(PANE_W * KINDS, PANE_H);
	if (palette === "glass") glazing(windows, colors, windowsR, spec);
	else punched(windows, colors, windowsR, spec);
	return [onCanvas(wall), onCanvas(windows), bakeRelief(wallR, 6, true), bakeRelief(windowsR, 6, false)];
}
