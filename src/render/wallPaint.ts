import * as THREE from "three/webgpu";

/**
 * What the boundary walls' material paints with, made in code (seeded, the
 * same every visit; never a picture), each once and kept:
 * - `wallDetail`: a tiling map of noise for the weathering (two channels),
 *   and the stones of the aggregate that broken concrete shows (two more);
 * - `wallFracture`: the relief of a broken face of concrete, chips and the
 *   chips broken off them, each flat at its own slant;
 * - `wallMarks`: a sheet of what people leave on a wall in a city: tags,
 *   a throw-up, a piece, posters pasted over posters, a stencil, a patch
 *   painted out, which the material puts here and there along the walls;
 * - `wallCracks`: the cracks running out of a dent (the gritty look).
 */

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

let detail: THREE.DataTexture | null = null;

/** Size of the detail map's tile, in texels. */
export const WALL_DETAIL_SIZE = 256;

/**
 * The walls' detail map: R and G two independent noises (laid stretched
 * down the wall they're streaks, laid broad they're blotches), B the height
 * of the aggregate's stones in broken concrete (0 the cement between), and
 * A each stone's own shade.
 */
export function wallDetail(): THREE.DataTexture {
	if (detail) return detail;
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
	const t = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = 8;
	t.colorSpace = THREE.NoColorSpace;
	t.needsUpdate = true;
	detail = t;
	return t;
}

let fracture: THREE.DataTexture | null = null;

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
export function wallFracture(): THREE.DataTexture {
	if (fracture) return fracture;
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
	const t = new THREE.DataTexture(bytes, size, size, THREE.RGBAFormat);
	t.wrapS = THREE.RepeatWrapping;
	t.wrapT = THREE.RepeatWrapping;
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = 8;
	t.colorSpace = THREE.NoColorSpace;
	t.needsUpdate = true;
	fracture = t;
	return t;
}

/** The steepest slope the fracture map holds, each way. */
export const FRACTURE_SLOPE = 1.25;

/** The marks sheet: cells across and down (each one mark, square). */
export const MARKS = { cols: 4, rows: 2, cell: 256 } as const;

let marks: THREE.CanvasTexture | null = null;

/**
 * A sheet of what's been left on the walls, a mark to a square cell (with a
 * clear margin, so a mark's edge never picks up its neighbour's): a hand
 * style tag, a silver throw-up, a coloured piece, posters pasted over and
 * torn, a flyer with tear-off strips, a stencil, a tag rollered out in a
 * grey that doesn't quite match, and a cluster of marker tags and
 * stickers. Seeded, so always the same. Alpha is premultiplied (the
 * material lays it as paint over the concrete).
 */
export function wallMarks(): THREE.CanvasTexture {
	if (marks) return marks;
	const { cols, rows, cell } = MARKS;
	const canvas = document.createElement("canvas");
	canvas.width = cols * cell;
	canvas.height = rows * cell;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const rand = dice(1977);
	const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)] as T;
	const draw = [tag, throwUp, piece, posters, flyers, stencil, buffed, markers];
	for (const [n, mark] of draw.entries()) {
		g.save();
		g.translate((n % cols) * cell, Math.floor(n / cols) * cell);
		g.beginPath();
		g.rect(6, 6, cell - 12, cell - 12);
		g.clip();
		mark(g, cell, rand, pick);
		g.restore();
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.premultiplyAlpha = true;
	tex.anisotropy = 4;
	marks = tex;
	return tex;
}

type Rand = () => number;
type Pick = <T>(list: readonly T[]) => T;

/** Paint running down from the bottom of strokes: a few thin drips. */
function drips(g: CanvasRenderingContext2D, x0: number, x1: number, y: number, colour: string, rand: Rand, n: number) {
	g.strokeStyle = colour;
	g.lineCap = "round";
	for (let i = 0; i < n; i++) {
		const x = x0 + rand() * (x1 - x0);
		const len = 8 + rand() * 38;
		g.lineWidth = 1.2 + rand() * 1.6;
		g.beginPath();
		g.moveTo(x, y + rand() * 6);
		g.lineTo(x + (rand() - 0.5) * 2, y + len);
		g.stroke();
		g.beginPath();
		g.arc(x, y + len, g.lineWidth * 0.8, 0, Math.PI * 2);
		g.fillStyle = colour;
		g.fill();
	}
}

/** Text laid as sprayed letters: a soft overspray under a hard line. */
function sprayText(
	g: CanvasRenderingContext2D,
	text: string,
	x: number,
	y: number,
	font: string,
	width: number,
	colour: string,
	skew: number,
) {
	g.save();
	g.translate(x, y);
	g.transform(1, 0, skew, 1, 0, 0);
	g.font = font;
	g.textAlign = "center";
	g.textBaseline = "alphabetic";
	g.lineJoin = "round";
	g.lineCap = "round";
	g.strokeStyle = colour;
	g.shadowColor = colour;
	g.shadowBlur = 5;
	g.lineWidth = width;
	g.strokeText(text, 0, 0);
	g.restore();
}

function tag(g: CanvasRenderingContext2D, size: number, rand: Rand, pick: Pick) {
	// A hand style: one word in a fast, joined, leaning line, with a flourish under it, in black.
	const word = pick(["KASE", "DREK", "SIVO", "NUKS"]);
	sprayText(g, word, size / 2, size * 0.62, `italic bold ${size * 0.3}px sans-serif`, 7, "rgba(18,18,20,0.92)", -0.35);
	g.strokeStyle = "rgba(18,18,20,0.9)";
	g.lineWidth = 5;
	g.lineCap = "round";
	g.beginPath();
	g.moveTo(size * 0.16, size * 0.7);
	g.bezierCurveTo(size * 0.4, size * 0.78, size * 0.7, size * 0.62, size * 0.88, size * 0.72);
	g.stroke();
	drips(g, size * 0.2, size * 0.8, size * 0.66, "rgba(18,18,20,0.85)", rand, 5);
	// A smaller crown over it, in red.
	g.strokeStyle = "rgba(196,30,36,0.9)";
	g.lineWidth = 4;
	g.beginPath();
	g.moveTo(size * 0.62, size * 0.36);
	g.lineTo(size * 0.66, size * 0.26);
	g.lineTo(size * 0.7, size * 0.33);
	g.lineTo(size * 0.74, size * 0.24);
	g.lineTo(size * 0.78, size * 0.34);
	g.stroke();
}

function throwUp(g: CanvasRenderingContext2D, size: number, rand: Rand, pick: Pick) {
	// Bubble letters, quick: silver filled, a black outline, a line of light along them.
	const word = pick(["RUK", "BOZ", "OMS"]);
	g.save();
	g.translate(size / 2, size * 0.66);
	g.rotate(-0.06);
	g.font = `900 ${size * 0.42}px sans-serif`;
	g.textAlign = "center";
	g.lineJoin = "round";
	g.strokeStyle = "rgba(14,14,16,0.95)";
	g.lineWidth = 22;
	g.strokeText(word, 0, 0);
	g.strokeStyle = "rgba(170,172,176,1)";
	g.lineWidth = 10;
	g.strokeText(word, 0, 0);
	g.fillStyle = "rgba(178,180,184,1)";
	g.fillText(word, 0, 0);
	g.strokeStyle = "rgba(245,246,248,0.7)";
	g.lineWidth = 2;
	g.strokeText(word, -3, -3);
	g.restore();
	drips(g, size * 0.2, size * 0.8, size * 0.7, "rgba(190,192,196,0.85)", rand, 4);
}

function piece(g: CanvasRenderingContext2D, size: number, rand: Rand, pick: Pick) {
	// A piece: letters in a fade of two colours, a block of shadow behind, a black outline, and a cloud behind it all.
	const word = pick(["VEXA", "ZORK", "HAZE"]);
	const [a, b, back] = pick([
		["#e0306a", "#f6a623", "#2b6fd6"],
		["#24c0a8", "#f2e33a", "#8a2bd6"],
		["#ff5a1f", "#ffd23a", "#1aa0c8"],
	] as const);
	g.save();
	g.translate(size / 2, size * 0.64);
	g.rotate(-0.04);
	g.font = `900 ${size * 0.3}px sans-serif`;
	g.textAlign = "center";
	g.lineJoin = "round";
	// The cloud behind.
	g.fillStyle = back;
	g.globalAlpha = 0.9;
	for (let i = 0; i < 9; i++) {
		g.beginPath();
		g.ellipse(
			(i - 4) * size * 0.1 + (rand() - 0.5) * 10,
			-size * 0.1 + (rand() - 0.5) * size * 0.12,
			size * (0.09 + rand() * 0.06),
			size * (0.1 + rand() * 0.06),
			0,
			0,
			Math.PI * 2,
		);
		g.fill();
	}
	g.globalAlpha = 1;
	// The block of shadow, then the outline, then the fill.
	g.fillStyle = "#121214";
	for (let k = 8; k > 0; k--) g.fillText(word, k, k);
	g.strokeStyle = "#121214";
	g.lineWidth = 12;
	g.strokeText(word, 0, 0);
	const fade = g.createLinearGradient(0, -size * 0.25, 0, 0);
	fade.addColorStop(0, a);
	fade.addColorStop(1, b);
	g.fillStyle = fade;
	g.fillText(word, 0, 0);
	g.strokeStyle = "rgba(255,255,255,0.85)";
	g.lineWidth = 2;
	g.strokeText(word, -2, -2);
	g.restore();
	drips(g, size * 0.2, size * 0.8, size * 0.68, b, rand, 3);
}

/** A sheet of paper pasted up, its edge torn, turned a little. */
function paper(
	g: CanvasRenderingContext2D,
	x: number,
	y: number,
	w: number,
	h: number,
	turn: number,
	colour: string,
	rand: Rand,
	torn: number,
) {
	g.save();
	g.translate(x + w / 2, y + h / 2);
	g.rotate(turn);
	g.beginPath();
	const edge = (x0: number, y0: number, x1: number, y1: number, rough: number) => {
		const n = 14;
		for (let i = 1; i <= n; i++) {
			const t = i / n;
			g.lineTo(x0 + (x1 - x0) * t + (rand() - 0.5) * rough, y0 + (y1 - y0) * t + (rand() - 0.5) * rough);
		}
	};
	g.moveTo(-w / 2, -h / 2);
	edge(-w / 2, -h / 2, w / 2, -h / 2, 3);
	edge(w / 2, -h / 2, w / 2, h / 2 - h * torn, 3);
	// The bottom torn away, raggedly.
	edge(w / 2, h / 2 - h * torn, -w / 2, h / 2 - h * torn * 0.3, 22 * torn + 3);
	edge(-w / 2, h / 2 - h * torn * 0.3, -w / 2, -h / 2, 3);
	g.closePath();
	g.fillStyle = colour;
	g.fill();
	g.clip();
	g.translate(-w / 2, -h / 2);
}

function posters(g: CanvasRenderingContext2D, size: number, rand: Rand) {
	// Older posters under newer ones, the newest torn half away.
	paper(g, size * 0.08, size * 0.12, size * 0.5, size * 0.72, -0.03, "#d8cfae", rand, 0.1);
	g.fillStyle = "#2a4f8a";
	g.fillRect(0, size * 0.05, size * 0.5, size * 0.2);
	g.fillStyle = "#f2efe6";
	g.font = `bold ${size * 0.11}px sans-serif`;
	g.fillText("LIVE", size * 0.05, size * 0.2);
	g.fillStyle = "#3a3a3a";
	for (let i = 0; i < 6; i++) g.fillRect(size * 0.05, size * (0.32 + i * 0.06), size * (0.25 + rand() * 0.15), 5);
	g.restore();
	paper(g, size * 0.38, size * 0.08, size * 0.5, size * 0.78, 0.02, "#e8e2d4", rand, 0.45);
	g.fillStyle = "#c8282e";
	g.fillRect(0, 0, size * 0.5, size * 0.78);
	g.fillStyle = "#f4eee0";
	g.font = `900 ${size * 0.12}px sans-serif`;
	g.fillText("FRI", size * 0.05, size * 0.17);
	g.fillText("13", size * 0.05, size * 0.3);
	g.fillStyle = "#151515";
	g.beginPath();
	g.arc(size * 0.32, size * 0.48, size * 0.12, 0, Math.PI * 2);
	g.fill();
	g.fillStyle = "#f4eee0";
	for (let i = 0; i < 3; i++) g.fillRect(size * 0.05, size * (0.62 + i * 0.05), size * 0.3, 4);
	g.restore();
	// Glue and dirt over all of it.
	g.globalCompositeOperation = "source-atop";
	for (let i = 0; i < 40; i++) {
		g.fillStyle = `rgba(60,52,40,${0.05 + rand() * 0.1})`;
		g.beginPath();
		g.arc(rand() * size, rand() * size, 4 + rand() * 18, 0, Math.PI * 2);
		g.fill();
	}
	g.globalCompositeOperation = "source-over";
}

function flyers(g: CanvasRenderingContext2D, size: number, rand: Rand) {
	// A flyer with tear-off strips along its foot (a few gone), and a smaller one, yellowed, beside it.
	paper(g, size * 0.14, size * 0.1, size * 0.4, size * 0.62, -0.05, "#efece4", rand, 0);
	g.fillStyle = "#1c1c1c";
	g.font = `bold ${size * 0.075}px sans-serif`;
	g.fillText("ROOM", size * 0.04, size * 0.1);
	g.fillText("TO LET", size * 0.04, size * 0.18);
	for (let i = 0; i < 5; i++) g.fillRect(size * 0.04, size * (0.25 + i * 0.045), size * (0.22 + rand() * 0.1), 3);
	g.strokeStyle = "#555";
	g.lineWidth = 1;
	const strips = 7;
	const sw = (size * 0.4) / strips;
	for (let i = 0; i < strips; i++) {
		if (rand() < 0.35) {
			g.clearRect(i * sw, size * 0.5, sw, size * 0.12);
			continue;
		}
		g.strokeRect(i * sw, size * 0.5, sw, size * 0.12);
		g.save();
		g.translate(i * sw + sw * 0.6, size * 0.61);
		g.rotate(-Math.PI / 2);
		g.fillStyle = "#333";
		g.fillRect(0, 0, size * 0.09, 2);
		g.restore();
	}
	g.restore();
	paper(g, size * 0.56, size * 0.3, size * 0.3, size * 0.36, 0.08, "#ddd29c", rand, 0.25);
	g.fillStyle = "#2b2b2b";
	g.font = `bold ${size * 0.06}px sans-serif`;
	g.fillText("CASH 4", size * 0.02, size * 0.08);
	g.fillText("GOLD", size * 0.02, size * 0.15);
	g.restore();
}

function stencil(g: CanvasRenderingContext2D, size: number, rand: Rand) {
	// Stencilled letters (with the stencil's bridges) in black, with the overspray round them.
	g.save();
	g.translate(size / 2, size * 0.5);
	g.font = `900 ${size * 0.13}px monospace`;
	g.textAlign = "center";
	g.fillStyle = "rgba(20,20,22,0.18)";
	g.filter = "blur(4px)";
	g.fillText("POST NO", 0, -size * 0.02);
	g.fillText("BILLS", 0, size * 0.13);
	g.filter = "none";
	g.fillStyle = "rgba(20,20,22,0.9)";
	g.fillText("POST NO", 0, -size * 0.02);
	g.fillText("BILLS", 0, size * 0.13);
	// The bridges: thin gaps across each line of letters.
	g.globalCompositeOperation = "destination-out";
	for (const y of [-size * 0.07, size * 0.08]) {
		for (let x = -size * 0.4; x < size * 0.4; x += size * (0.06 + rand() * 0.03)) g.fillRect(x, y, 3, size * 0.05);
	}
	g.globalCompositeOperation = "source-over";
	g.restore();
}

function buffed(g: CanvasRenderingContext2D, size: number, rand: Rand) {
	// An old tag, painted out with a roller in a grey that doesn't match: the tag still shows faintly through.
	sprayText(g, "MERK", size / 2, size * 0.6, `italic bold ${size * 0.26}px sans-serif`, 8, "rgba(30,30,34,0.9)", -0.3);
	g.fillStyle = "rgba(146,142,134,0.88)";
	const x0 = size * 0.12;
	const x1 = size * 0.88;
	g.beginPath();
	g.moveTo(x0, size * 0.3);
	for (let x = x0; x <= x1; x += 8) g.lineTo(x, size * 0.3 + (rand() - 0.5) * 8);
	for (let y = size * 0.3; y <= size * 0.74; y += 8) g.lineTo(x1 + (rand() - 0.5) * 10, y);
	for (let x = x1; x >= x0; x -= 8) g.lineTo(x, size * 0.74 + (rand() - 0.5) * 8);
	g.closePath();
	g.fill();
	// The roller's passes.
	for (let y = size * 0.3; y < size * 0.74; y += size * 0.11) {
		g.fillStyle = `rgba(${130 + rand() * 20},${126 + rand() * 20},${118 + rand() * 20},0.35)`;
		g.fillRect(x0, y, x1 - x0, size * 0.1);
	}
}

function markers(g: CanvasRenderingContext2D, size: number, rand: Rand, pick: Pick) {
	// Little tags in marker and stickers, a cluster of them at about head height.
	g.lineCap = "round";
	g.lineJoin = "round";
	for (let i = 0; i < 6; i++) {
		const colour = pick(["rgba(20,20,22,0.9)", "rgba(30,60,160,0.85)", "rgba(170,20,30,0.85)", "rgba(20,110,60,0.8)"]);
		sprayText(
			g,
			pick(["ox", "J3B", "KRA", "mif", "TOS", "ek"]),
			size * (0.2 + rand() * 0.6),
			size * (0.25 + rand() * 0.55),
			`italic ${size * (0.08 + rand() * 0.06)}px sans-serif`,
			2,
			colour,
			-0.3,
		);
	}
	for (let i = 0; i < 4; i++) {
		g.save();
		g.translate(size * (0.15 + rand() * 0.7), size * (0.2 + rand() * 0.6));
		g.rotate((rand() - 0.5) * 0.8);
		g.fillStyle = pick(["#f2f2ee", "#f6d33a", "#3ab0e8", "#e8463a"]);
		const w = size * (0.08 + rand() * 0.06);
		g.fillRect(-w / 2, -w * 0.35, w, w * 0.7);
		g.fillStyle = "#1a1a1a";
		g.fillRect(-w * 0.35, -w * 0.1, w * 0.7, w * 0.08);
		g.restore();
	}
}

let cracks: THREE.CanvasTexture | null = null;

/**
 * The cracks round a dent in a concrete wall (laid over it in the gritty
 * look): fine, jagged cracks running out from the rim of the hollow, some
 * forking, a broken ring or two where the face has split into plates, the
 * edges chipped pale and a little dust fanned out round them. Nothing in
 * the middle: the hollow is broken concrete in its own right. Painted once.
 */
export function wallCracks(): THREE.CanvasTexture {
	if (cracks) return cracks;
	const size = 512;
	const canvas = document.createElement("canvas");
	canvas.width = size;
	canvas.height = size;
	const g = canvas.getContext("2d") as CanvasRenderingContext2D;
	const c = size / 2;
	const rand = dice(23);
	g.lineCap = "round";
	g.lineJoin = "round";
	const crack = (
		x: number,
		y: number,
		a: number,
		steps: number,
		len: number,
		w: number,
		alpha: number,
		forks: number,
	) => {
		for (let k = 0; k < steps; k++) {
			a += (rand() - 0.5) * 0.8;
			const step = len * (0.6 + rand() * 0.8);
			const nx = x + Math.cos(a) * step;
			const ny = y + Math.sin(a) * step;
			// (Never past the edge of the patch: it fades out before it.)
			if (Math.hypot(nx - c, ny - c) > c * 0.97) return;
			const fade = 1 - k / steps;
			g.strokeStyle = `rgba(214,206,192,${0.1 * fade})`;
			g.lineWidth = w * fade + 1.2;
			g.beginPath();
			g.moveTo(x + 1, y + 1);
			g.lineTo(nx + 1, ny + 1);
			g.stroke();
			g.strokeStyle = `rgba(14,12,10,${alpha * (0.35 + 0.65 * fade)})`;
			g.lineWidth = Math.max(0.6, w * fade);
			g.beginPath();
			g.moveTo(x, y);
			g.lineTo(nx, ny);
			g.stroke();
			if (forks > 0 && k > 0 && rand() < 0.32) {
				crack(
					nx,
					ny,
					a + (rand() > 0.5 ? 1 : -1) * (0.5 + rand() * 0.6),
					steps - k - 1,
					len * 0.8,
					w * fade * 0.6,
					alpha * 0.8,
					forks - 1,
				);
			}
			x = nx;
			y = ny;
		}
	};
	// Running out from the rim of the hollow: a few long ones, more short ones.
	const n = 16;
	for (let i = 0; i < n; i++) {
		const a = (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.5;
		const r = c * (0.4 + rand() * 0.14);
		const long = rand() < 0.45;
		crack(c + Math.cos(a) * r, c + Math.sin(a) * r, a, long ? 10 : 4 + Math.floor(rand() * 4), c * 0.07, 1.6, 0.9, 2);
	}
	// Broken rings round it, here and there, where the face split into plates.
	for (const [ring, pieces] of [
		[0.6, 4],
		[0.78, 3],
	] as const) {
		for (let k = 0; k < pieces; k++) {
			const from = rand() * Math.PI * 2;
			const span = 0.35 + rand() * 0.6;
			const r0 = c * ring * (0.92 + rand() * 0.16);
			g.strokeStyle = `rgba(16,14,12,${0.5 + rand() * 0.25})`;
			g.lineWidth = 1.1 + rand() * 0.9;
			g.beginPath();
			for (let t = 0; t <= 10; t++) {
				const a = from + (span * t) / 10;
				const r = r0 * (1 + (rand() - 0.5) * 0.07);
				const x = c + Math.cos(a) * r;
				const y = c + Math.sin(a) * r;
				if (t === 0) g.moveTo(x, y);
				else g.lineTo(x, y);
			}
			g.stroke();
		}
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.anisotropy = 4;
	cracks = tex;
	return tex;
}
