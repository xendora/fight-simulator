import * as THREE from "three/webgpu";
import { lidAt } from "../paint/insets";

/**
 * What the street furniture has painted on it: one sheet for every kind
 * (`propAtlas`), drawn in code the first time it's asked for and kept. Each
 * part of a prop has its texture coordinates in one cell of it (`CELLS`):
 * a drum's label and rust runs, a crate's planks and stencils, a barrier's
 * reflective strips and chipped edges, the stickers and flyers on a post,
 * a pump's labels and price display. Plain parts sit in one of the swatches
 * (`SWATCHES`), a patch of one colour.
 *
 * So every material of the props reads the same texture through its `map`
 * (and the lit parts through their `emissiveMap`), and the colour of a thing
 * is the sheet's, not the material's: the painted metal's shader is still
 * one program however many colours it's in, and the drums lose their
 * separate bands. The comic look gets the same sheet drawn clean: flat
 * colours, no grime, no rust.
 */

/** A cell of the sheet, in pixels from its top left. */
export interface Cell {
	x: number;
	y: number;
	w: number;
	h: number;
}

export const ATLAS_W = 2048;
export const ATLAS_H = 1280;

const cell = (x: number, y: number, w: number, h: number): Cell => ({ x, y, w, h });

/** Where everything is on the sheet. */
export const CELLS = {
	drumSide: cell(0, 0, 512, 256),
	drumTop: cell(512, 0, 256, 256),
	binBody: cell(768, 0, 512, 256),
	binRing: cell(1280, 0, 256, 128),
	binLid: cell(1280, 128, 256, 128),
	hydrant: cell(1536, 0, 256, 256),
	hydrantCap: cell(1792, 0, 256, 128),
	/** Lit: three signal lenses (red, amber, green) along its top half, a pump's price display below. */
	lit: cell(1792, 128, 256, 128),
	barrierSide: cell(0, 256, 1024, 256),
	barrierEnd: cell(1024, 256, 256, 256),
	pumpFront: cell(1280, 256, 256, 512),
	pumpSide: cell(1536, 256, 256, 512),
	pole: cell(1792, 256, 256, 512),
	crateA: cell(0, 512, 384, 384),
	crateB: cell(384, 512, 384, 384),
	batten: cell(768, 512, 512, 64),
	slat: cell(768, 576, 512, 64),
	barrierTop: cell(768, 640, 512, 64),
	plinth: cell(768, 704, 512, 64),
	swatches: cell(768, 768, 512, 64),
	lampBase: cell(768, 832, 256, 128),
	button: cell(1024, 832, 128, 128),
	backplate: cell(1152, 832, 128, 128),
	pumpHead: cell(1280, 768, 512, 128),
	crateEnd: cell(1792, 768, 256, 256),
	coverTop: cell(0, 1024, 256, 256),
	coverBack: cell(256, 1024, 256, 256),
	boxFront: cell(512, 1024, 256, 256),
	boxInside: cell(768, 1024, 256, 256),
	boxSide: cell(1024, 1024, 256, 256),
	bikeTank: cell(1280, 1024, 256, 128),
	bikeEngine: cell(1280, 1152, 128, 128),
	bikePlate: cell(1408, 1152, 128, 64),
	trestle: cell(1280, 896, 512, 70),
} as const;

export type CellName = keyof typeof CELLS;

/** Patches of one colour, sixteen to a row in `CELLS.swatches`: [gritty, comic]. */
export const SWATCHES = {
	darkPaint: ["#30353a", "#3b4048"],
	galvanised: ["#8b8f8f", "#9aa0a6"],
	black: ["#1c1d1e", "#24262a"],
	housing: ["#24302a", "#2c3a30"],
	drumRed: ["#8a2f22", "#c23a2b"],
	white: ["#d8d4c8", "#f2f2ee"],
	silver: ["#a9aba6", "#c8ccd0"],
	hose: ["#151617", "#1d1e20"],
	nozzleGreen: ["#2f7a3c", "#34c759"],
	nozzleBlack: ["#202224", "#2a2c30"],
	yellow: ["#c9a227", "#f2c21a"],
	iron: ["#262422", "#33302c"],
	hydrantRed: ["#9a3028", "#d0342c"],
	cabinet: ["#b8b6ae", "#e9e7e0"],
	steel: ["#6e7274", "#8a9096"],
	brass: ["#8a7340", "#c9a14a"],
	binGreen: ["#2f4a3a", "#2f5d43"],
	nozzleRed: ["#a3322a", "#e0453a"],
	nozzleBlue: ["#2d4f7a", "#3a6fb5"],
	rubber: ["#121212", "#1a1a1a"],
	bikeRed: ["#7d1f1a", "#d8302a"],
	leather: ["#1d1a18", "#2b2522"],
	chrome: ["#83878a", "#d3d9de"],
	lens: ["#8f9087", "#f4f2e4"],
	concrete: ["#97938a", "#d9d6cf"],
	boxGreen: ["#55614f", "#6d8f6a"],
	tailRed: ["#8f1712", "#ff3b30"],
	scorched: ["#1b1815", "#2a2622"],
	copper: ["#8a5232", "#d98a4e"],
	cableBlue: ["#2b4a78", "#3a78d8"],
	cableRed: ["#7a2420", "#e04a3a"],
} as const;

export type SwatchName = keyof typeof SWATCHES;

/** The cell a swatch fills. */
export function swatch(name: SwatchName): Cell {
	const k = Object.keys(SWATCHES).indexOf(name);
	const s = CELLS.swatches;
	return { x: s.x + (k % 16) * 32, y: s.y + Math.floor(k / 16) * 32, w: 32, h: 32 };
}

type G = CanvasRenderingContext2D;

/** Seeded numbers, so the sheet is the same every visit. */
function seeded(seed: number): () => number {
	let s = seed >>> 0 || 1;
	return () => {
		s ^= s << 13;
		s ^= s >>> 17;
		s ^= s << 5;
		return (s >>> 0) / 4294967296;
	};
}

let rand = seeded(1);
const between = (a: number, b: number) => a + (b - a) * rand();

/** Everything drawn into a cell is clipped to it, and in its own coordinates. */
function inCell(g: G, c: Cell, draw: () => void): void {
	g.save();
	g.beginPath();
	g.rect(c.x, c.y, c.w, c.h);
	g.clip();
	g.translate(c.x, c.y);
	draw();
	g.restore();
}

function fill(g: G, color: string, x: number, y: number, w: number, h: number): void {
	g.fillStyle = color;
	g.fillRect(x, y, w, h);
}

/** A soft blot of colour (grime, a stain, a scuff). */
function blot(g: G, x: number, y: number, r: number, color: string, alpha: number, squash = 1): void {
	g.save();
	g.translate(x, y);
	g.scale(1, squash);
	const grad = g.createRadialGradient(0, 0, 0, 0, 0, r);
	grad.addColorStop(0, color);
	grad.addColorStop(1, "rgba(0,0,0,0)");
	g.globalAlpha = alpha;
	g.fillStyle = grad;
	g.beginPath();
	g.arc(0, 0, r, 0, Math.PI * 2);
	g.fill();
	g.restore();
}

/** Fine noise over the whole of a rectangle: grain in paint, aggregate in concrete. */
function speckle(g: G, w: number, h: number, count: number, size: number, light: string, dark: string, alpha: number) {
	g.save();
	g.globalAlpha = alpha;
	for (let k = 0; k < count; k++) {
		g.fillStyle = rand() < 0.5 ? light : dark;
		const s = size * between(0.5, 1.5);
		g.fillRect(rand() * w, rand() * h, s, s);
	}
	g.restore();
}

/** Grime rising from the foot of a cell (its bottom edge `y0` in it), blotchy and darkest at the bottom. */
function grimeUp(g: G, w: number, y0: number, reach: number, color: string, strength: number): void {
	const grad = g.createLinearGradient(0, y0, 0, y0 - reach);
	grad.addColorStop(0, color);
	grad.addColorStop(1, "rgba(0,0,0,0)");
	g.save();
	g.globalAlpha = strength;
	g.fillStyle = grad;
	g.fillRect(0, y0 - reach, w, reach);
	g.restore();
	for (let k = 0; k < Math.floor(w / 12); k++)
		blot(g, rand() * w, y0 - rand() * reach * 0.5, between(4, reach * 0.4), color, strength * 0.5, 0.6);
}

/** Rust running down from a point, as streaks that thin and fade. */
function rustRun(g: G, x: number, y: number, length: number, width: number, alpha: number): void {
	g.save();
	for (let k = 0; k < 3; k++) {
		const len = length * between(0.4, 1);
		const grad = g.createLinearGradient(0, y, 0, y + len);
		grad.addColorStop(0, `rgba(${between(90, 120) | 0},${between(40, 55) | 0},20,${alpha})`);
		grad.addColorStop(1, "rgba(90,45,20,0)");
		g.fillStyle = grad;
		const xx = x + between(-width, width);
		const ww = width * between(0.3, 0.9);
		g.beginPath();
		g.moveTo(xx - ww, y);
		g.quadraticCurveTo(xx + between(-2, 2), y + len * 0.6, xx, y + len);
		g.quadraticCurveTo(xx + between(-2, 2), y + len * 0.6, xx + ww, y);
		g.fill();
	}
	blot(g, x, y, width * 1.6, "rgb(95,45,22)", alpha * 0.9);
	g.restore();
}

/** Paint chipped off: small sharp-edged flakes showing what's under it (and a dark rim of rust round the bigger ones). */
function chip(g: G, x: number, y: number, r: number, under: string, rim?: string): void {
	const n = 5 + ((rand() * 4) | 0);
	const pts: [number, number][] = [];
	for (let k = 0; k < n; k++) {
		const a = (k / n) * Math.PI * 2 + between(-0.3, 0.3);
		const d = r * between(0.45, 1);
		pts.push([x + Math.cos(a) * d, y + Math.sin(a) * d * between(0.6, 1)]);
	}
	const path = () => {
		g.beginPath();
		for (const [k, [px, py]] of pts.entries()) {
			if (k) g.lineTo(px, py);
			else g.moveTo(px, py);
		}
		g.closePath();
	};
	if (rim && r > 2.5) {
		g.save();
		g.strokeStyle = rim;
		g.globalAlpha = 0.6;
		g.lineWidth = 1.5;
		path();
		g.stroke();
		g.restore();
	}
	g.fillStyle = under;
	path();
	g.fill();
}

/** Lettering, worn: drawn on its own sheet, nibbled away in specks, then laid on. */
let scratch: HTMLCanvasElement | null = null;
function worn(
	g: G,
	text: string,
	x: number,
	y: number,
	size: number,
	color: string,
	o: { wear?: number; gritty: boolean; width?: number; weight?: string; rotate?: number },
): void {
	const c = scratch ?? document.createElement("canvas");
	scratch = c;
	c.width = 512;
	c.height = 160;
	const s = c.getContext("2d") as G;
	s.clearRect(0, 0, 512, 160);
	s.fillStyle = color;
	s.textBaseline = "middle";
	s.textAlign = "center";
	s.font = `${o.weight ?? "bold"} ${size}px "Arial Narrow", "Liberation Sans Narrow", "DejaVu Sans Condensed", sans-serif`;
	const fit = o.width ? Math.min(1, o.width / Math.max(1, s.measureText(text).width)) : 1;
	s.save();
	s.translate(256, 80);
	s.scale(fit, 1);
	s.fillText(text, 0, 0);
	s.restore();
	if (o.gritty && (o.wear ?? 0.5) > 0) {
		// Stencil bridges, and the paint worn off in specks.
		s.globalCompositeOperation = "destination-out";
		for (let k = 0; k < 400 * (o.wear ?? 0.5); k++) {
			const r = between(0.5, 2.4);
			s.fillRect(between(0, 512), between(80 - size, 80 + size), r, r);
		}
		s.globalCompositeOperation = "source-over";
	}
	g.save();
	g.translate(x, y);
	if (o.rotate) g.rotate(o.rotate);
	g.globalAlpha = o.gritty ? 0.88 : 1;
	g.drawImage(c, -256, -80);
	g.restore();
}

/** A sticker or a flyer: a pale rectangle, some lines of print, torn and faded. */
function flyer(g: G, x: number, y: number, w: number, h: number, paper: string, ink: string, gritty: boolean): void {
	g.save();
	g.translate(x, y);
	g.rotate(between(-0.12, 0.12));
	fill(g, paper, -w / 2, -h / 2, w, h);
	g.fillStyle = ink;
	g.fillRect(-w / 2 + w * 0.1, -h / 2 + h * 0.1, w * 0.8, h * 0.18);
	for (let k = 0; k < 4; k++)
		g.fillRect(-w / 2 + w * 0.12, -h / 2 + h * (0.4 + k * 0.13), w * between(0.4, 0.75), h * 0.05);
	if (gritty) {
		// Weathered: torn off at a corner, faded and dirty.
		g.globalCompositeOperation = "destination-out";
		g.beginPath();
		g.moveTo(w / 2, h / 2);
		g.lineTo(w / 2 - w * between(0.2, 0.5), h / 2);
		g.lineTo(w / 2, h / 2 - h * between(0.2, 0.5));
		g.fill();
		g.globalCompositeOperation = "source-over";
		g.globalAlpha = 0.25;
		g.fillStyle = "#6a6458";
		g.fillRect(-w / 2, -h / 2, w, h);
	}
	g.restore();
}

/** Wood: boards along the cell's width with grain, knots and checks; `boards` across its height. */
function planks(g: G, w: number, h: number, boards: number, base: string, gritty: boolean): void {
	fill(g, base, 0, 0, w, h);
	const bh = h / boards;
	for (let b = 0; b < boards; b++) {
		const y0 = b * bh;
		// Each board its own shade.
		g.fillStyle = gritty
			? `rgba(${between(40, 80) | 0},${between(30, 60) | 0},${between(20, 40) | 0},${between(0.05, 0.25)})`
			: `rgba(255,220,160,${between(0, 0.15)})`;
		g.fillRect(0, y0, w, bh);
		// Grain: long wavering lines.
		g.lineWidth = 1;
		for (let k = 0; k < bh / 2.2; k++) {
			const yy = y0 + rand() * bh;
			g.strokeStyle = gritty ? `rgba(40,30,20,${between(0.08, 0.3)})` : `rgba(120,70,30,${between(0.15, 0.35)})`;
			g.beginPath();
			g.moveTo(0, yy);
			const amp = between(0.5, 2.5);
			const f = between(0.01, 0.04);
			const ph = rand() * 6;
			for (let x = 0; x <= w; x += 8) g.lineTo(x, yy + Math.sin(x * f + ph) * amp);
			g.stroke();
		}
		// A knot or two, with the grain bent round it.
		for (let k = 0; k < (rand() < 0.6 ? 1 : 0); k++) {
			const kx = rand() * w;
			const ky = y0 + bh * between(0.3, 0.7);
			g.strokeStyle = gritty ? "rgba(40,28,18,0.35)" : "rgba(110,60,25,0.4)";
			for (let r = 2; r < bh * 0.4; r += 2.5) {
				g.beginPath();
				g.ellipse(kx, ky, r * 2.2, r, 0, 0, Math.PI * 2);
				g.stroke();
			}
			g.fillStyle = gritty ? "rgba(35,25,15,0.7)" : "rgba(100,55,20,0.7)";
			g.beginPath();
			g.ellipse(kx, ky, 3, 2, 0, 0, Math.PI * 2);
			g.fill();
		}
		// Checks: thin splits along the grain from the board's ends.
		if (gritty)
			for (let k = 0; k < 3; k++) {
				const cy = y0 + rand() * bh;
				const fromLeft = rand() < 0.5;
				const len = between(20, w * 0.25);
				g.strokeStyle = "rgba(20,14,10,0.55)";
				g.lineWidth = between(0.8, 1.6);
				g.beginPath();
				g.moveTo(fromLeft ? 0 : w, cy);
				g.lineTo(fromLeft ? len : w - len, cy + between(-2, 2));
				g.stroke();
			}
		// The gap between boards.
		g.fillStyle = gritty ? "rgba(15,11,8,0.9)" : "rgba(90,50,20,0.9)";
		g.fillRect(0, y0, w, 2);
	}
	if (gritty) {
		speckle(g, w, h, (w * h) / 40, 1.4, "rgba(255,240,220,1)", "rgba(20,15,10,1)", 0.08);
	}
}

/** Nail heads in a row. */
function nails(g: G, pts: [number, number][], gritty: boolean): void {
	for (const [x, y] of pts) {
		g.fillStyle = gritty ? "#3a3a36" : "#555";
		g.beginPath();
		g.arc(x, y, 2.6, 0, Math.PI * 2);
		g.fill();
		if (gritty) blot(g, x, y + 4, 5, "rgb(90,45,20)", 0.4, 1.8);
		g.fillStyle = gritty ? "#77756c" : "#999";
		g.beginPath();
		g.arc(x - 0.7, y - 0.7, 1, 0, Math.PI * 2);
		g.fill();
	}
}

/** Painted metal, worn: the paint's colour with grain, scratches, chips to primer and bare steel, and rust. */
function paintedPanel(g: G, w: number, h: number, paint: string, gritty: boolean, wear = 1): void {
	fill(g, paint, 0, 0, w, h);
	if (!gritty) return;
	speckle(g, w, h, (w * h) / 30, 1.2, "rgba(255,255,255,1)", "rgba(0,0,0,1)", 0.06);
	// Faded in broad patches.
	for (let k = 0; k < 6; k++) blot(g, rand() * w, rand() * h, between(30, 90), "rgb(200,195,185)", 0.06);
	// Scratches.
	g.lineWidth = 0.8;
	for (let k = 0; k < 40 * wear; k++) {
		const x = rand() * w;
		const y = rand() * h;
		const a = between(-0.6, 0.6) + (rand() < 0.5 ? 0 : Math.PI / 2);
		const l = between(4, 26);
		g.strokeStyle = rand() < 0.5 ? "rgba(210,205,195,0.35)" : "rgba(30,25,20,0.35)";
		g.beginPath();
		g.moveTo(x, y);
		g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
		g.stroke();
	}
	// Chips through to grey primer, some to bare rusting steel.
	for (let k = 0; k < 26 * wear; k++)
		chip(g, rand() * w, rand() * h, between(1, 4.5), rand() < 0.6 ? "#7d7a72" : "#5a3a26", "rgb(70,35,18)");
}

/** The edges of a cell chipped: flakes along its left and right sides (the arrises of a thing). */
function edgeChips(g: G, w: number, h: number, under: string, count: number, side: "x" | "y", at: number[]): void {
	for (const a of at)
		for (let k = 0; k < count; k++) {
			const along = rand() * (side === "x" ? h : w);
			const off = a + between(-4, 4);
			if (side === "x") chip(g, off, along, between(1.5, 6), under);
			else chip(g, along, off, between(1.5, 6), under);
		}
}

/** The drum's side: red paint, its label (a placard and a stencil) between the hoops, rust running from the rims. */
function drumSide(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#8a2f22" : "#c23a2b", gritty, 1.4);
	// A white stencil on one side and the hazard placard on the other (u runs once round the drum).
	worn(g, "DIESEL", w * 0.25, h * 0.47, 46, gritty ? "#ddd8cc" : "#ffffff", { gritty, width: w * 0.36 });
	worn(g, "UN 1202  •  200 L", w * 0.25, h * 0.6, 18, gritty ? "#d3cdbf" : "#ffffff", { gritty, width: w * 0.36 });
	const px = w * 0.72;
	const py = h * 0.5;
	g.save();
	g.translate(px, py);
	g.rotate(Math.PI / 4);
	fill(g, gritty ? "#d9d4c4" : "#ffffff", -34, -34, 68, 68);
	fill(g, gritty ? "#b23a26" : "#e0302a", -30, -30, 60, 60);
	g.restore();
	// The flame and the class number.
	g.fillStyle = gritty ? "#e8e1d0" : "#ffffff";
	g.beginPath();
	g.moveTo(px, py - 26);
	g.quadraticCurveTo(px + 13, py - 8, px + 7, py + 2);
	g.quadraticCurveTo(px, py - 6, px - 7, py + 2);
	g.quadraticCurveTo(px - 13, py - 8, px, py - 26);
	g.fill();
	g.font = "bold 16px sans-serif";
	g.textAlign = "center";
	g.fillText("3", px, py + 28);
	// A barcode sticker.
	fill(g, gritty ? "#cfcabb" : "#ffffff", w * 0.53, h * 0.3, 40, 24);
	g.fillStyle = "#222";
	for (let k = 0; k < 14; k++) g.fillRect(w * 0.53 + 4 + k * 2.4, h * 0.3 + 4, rand() < 0.5 ? 1 : 1.8, 14);
	if (!gritty) return;
	// The rolling hoops scuffed bright (they're what it rolls on), rust running down from rims and hoops.
	for (const y of [h * 0.33, h * 0.67]) {
		g.fillStyle = "rgba(120,110,100,0.25)";
		g.fillRect(0, y - 3, w, 6);
		for (let k = 0; k < 7; k++) rustRun(g, rand() * w, y + 3, between(10, 40), between(2, 4), 0.5);
	}
	for (let k = 0; k < 14; k++) rustRun(g, rand() * w, between(0, 6), between(18, 70), between(2, 5), 0.55);
	// Dented spots catch dirt.
	for (let k = 0; k < 5; k++) blot(g, rand() * w, between(h * 0.2, h * 0.9), between(8, 20), "rgb(40,20,12)", 0.25);
	grimeUp(g, w, h, h * 0.3, "rgb(45,35,25)", 0.55);
}

/** The drum's lid: the rim, two bungs' worth of grime, rust pooled where rain stands. */
function drumTop(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#842d21" : "#c23a2b", gritty, 1.6);
	if (!gritty) return;
	// Water stands on a lid: rings of rust and dirt round where it pooled.
	for (let k = 0; k < 4; k++)
		blot(g, w * between(0.3, 0.7), h * between(0.3, 0.7), between(25, 60), "rgb(90,45,22)", 0.35);
	g.strokeStyle = "rgba(70,40,25,0.5)";
	g.lineWidth = 3;
	g.beginPath();
	g.arc(w / 2, h / 2, w * 0.46, 0, Math.PI * 2);
	g.stroke();
	speckle(g, w, h, 800, 1.5, "rgba(120,80,50,1)", "rgba(30,20,10,1)", 0.25);
}

/** A litter bin's body: green, with LITTER in gold, the council's crest, stickers, a tag, scuffs. */
function binBody(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#2f4a3a" : "#2f5d43", gritty, 0.8);
	// Vertical flutes catch the light: lighter and darker stripes.
	for (let x = 0; x < w; x += 16) {
		g.fillStyle = "rgba(255,255,255,0.05)";
		g.fillRect(x, 0, 5, h);
		g.fillStyle = "rgba(0,0,0,0.12)";
		g.fillRect(x + 11, 0, 3, h);
	}
	for (const u of [0.25, 0.75]) {
		worn(g, "LITTER", w * u, h * 0.32, 40, gritty ? "#c8a64e" : "#f2c21a", { gritty, wear: 0.25, width: w * 0.3 });
		// The crest: a shield.
		const cx = w * u;
		const cy = h * 0.58;
		g.fillStyle = gritty ? "#b89a4a" : "#f2c21a";
		g.beginPath();
		g.moveTo(cx - 16, cy - 18);
		g.lineTo(cx + 16, cy - 18);
		g.lineTo(cx + 16, cy + 2);
		g.quadraticCurveTo(cx, cy + 22, cx - 16, cy + 2);
		g.closePath();
		g.fill();
		g.fillStyle = gritty ? "#7a2a22" : "#c0392b";
		g.fillRect(cx - 12, cy - 14, 24, 8);
	}
	// Stickers.
	flyer(g, w * 0.5, h * 0.45, 34, 26, gritty ? "#cfc9b6" : "#ffffff", "#2a5fa0", gritty);
	flyer(g, w * 0.06, h * 0.7, 22, 22, gritty ? "#c64b3a" : "#ff5a4a", "#f0f0f0", gritty);
	flyer(g, w * 0.9, h * 0.5, 28, 18, gritty ? "#d8cc5a" : "#ffe24a", "#222", gritty);
	if (!gritty) return;
	// A tag, sprayed.
	g.save();
	g.strokeStyle = "rgba(225,225,235,0.75)";
	g.lineWidth = 3.5;
	g.lineCap = "round";
	g.beginPath();
	let x = w * 0.58;
	let y = h * 0.62;
	g.moveTo(x, y);
	for (let k = 0; k < 9; k++) {
		x += between(6, 14);
		y = h * 0.62 + between(-18, 18);
		g.quadraticCurveTo(x - 6, y + between(-20, 20), x, y);
	}
	g.stroke();
	g.restore();
	// Kicked and knocked: scuffs low down, a dribble of something down from the rim.
	for (let k = 0; k < 10; k++) blot(g, rand() * w, h * between(0.7, 0.95), between(6, 18), "rgb(25,25,22)", 0.4, 0.5);
	for (let k = 0; k < 5; k++) rustRun(g, rand() * w, 2, between(20, 60), 3, 0.35);
	grimeUp(g, w, h, h * 0.35, "rgb(40,38,30)", 0.6);
}

/** The bin's rim with its openings (dark), and its domed lid. */
function binRing(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#2c4637" : "#2f5d43", gritty, 0.6);
	// A gold line round its foot.
	fill(g, gritty ? "#a88d45" : "#f2c21a", 0, h * 0.9, w, h * 0.05);
	// The openings: four dark mouths round the rim (u runs once round).
	for (let k = 0; k < 4; k++) {
		const x = (k + 0.5) * (w / 4);
		fill(g, "#060606", x - w * 0.09, h * 0.18, w * 0.18, h * 0.64);
		if (gritty) blot(g, x, h * 0.85, 14, "rgb(60,50,35)", 0.5, 0.4);
	}
}

function binLid(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#2a4335" : "#2f5d43", gritty, 0.8);
	if (!gritty) return;
	// Bird droppings and the dust of a dry week.
	for (let k = 0; k < 6; k++) blot(g, rand() * w, rand() * h, between(2, 5), "rgb(220,215,200)", 0.8);
	speckle(g, w, h, 600, 1.4, "rgba(150,140,120,1)", "rgba(10,10,10,1)", 0.3);
}

/** A hydrant's body: red, flaking to old yellow under it, rust at the foot, a reflective band. */
function hydrantBody(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#9a3028" : "#d0342c", gritty, 1.2);
	// A reflective collar near the top.
	fill(g, gritty ? "#cfcac0" : "#ffffff", 0, h * 0.12, w, h * 0.08);
	if (!gritty) return;
	// Painted over many times: older coats, yellow and silver, show through the flaking.
	for (let k = 0; k < 30; k++)
		chip(g, rand() * w, rand() * h, between(2, 7), rand() < 0.5 ? "#a38a3a" : "#8f8f88", "rgb(70,30,18)");
	for (let k = 0; k < 6; k++) rustRun(g, rand() * w, h * between(0.1, 0.4), between(20, 50), 3, 0.5);
	grimeUp(g, w, h, h * 0.4, "rgb(50,35,25)", 0.7);
	// Dogs.
	blot(g, w * 0.3, h * 0.92, 30, "rgb(70,60,30)", 0.35, 0.4);
}

function hydrantCap(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#aaa79e" : "#e8e8e8", gritty, 1.6);
	if (!gritty) return;
	for (let k = 0; k < 20; k++) chip(g, rand() * w, rand() * h, between(1.5, 5), "#8a3a2c", "rgb(70,30,18)");
	speckle(g, w, h, 500, 1.2, "rgba(255,255,255,1)", "rgba(40,30,20,1)", 0.2);
}

/** What lights: the signals' three lenses, each as it is lit (the material says which of them are) and a pump's price display. */
function lit(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, "#050505", 0, 0, w, h);
	const lens = (x: number, color: string) => {
		const grad = g.createRadialGradient(x, 32, 2, x, 32, 30);
		grad.addColorStop(0, "#ffffff");
		grad.addColorStop(0.35, color);
		grad.addColorStop(1, color);
		g.fillStyle = grad;
		g.fillRect(x - 32, 0, 64, 64);
		// The lens's ribs.
		g.strokeStyle = "rgba(255,255,255,0.15)";
		for (let r = 6; r < 30; r += 5) {
			g.beginPath();
			g.arc(x, 32, r, 0, Math.PI * 2);
			g.stroke();
		}
	};
	lens(32, gritty ? "#ff2a1a" : "#ff3b30");
	lens(96, "#ffb02e");
	lens(160, "#34c759");
	// The price display: amber segments on black.
	fill(g, "#0b0b0a", 0, 64, w, 64);
	g.fillStyle = gritty ? "#ffb347" : "#ffd27a";
	g.font = "bold 30px monospace";
	g.textBaseline = "middle";
	g.textAlign = "left";
	g.fillText("1.58", 14, 84);
	g.font = "bold 18px monospace";
	g.fillText("€/L", 100, 86);
	g.fillStyle = gritty ? "#9fe8ff" : "#c6f2ff";
	g.font = "bold 22px monospace";
	g.fillText("00.00", 150, 84);
	g.fillStyle = "#3a3a36";
	g.fillRect(0, 108, w, 20);
	g.fillStyle = gritty ? "#e8e0c0" : "#ffffff";
	g.font = "bold 14px sans-serif";
	g.fillText("UNLEADED 95   DIESEL", 12, 118);
}

/** A concrete road barrier's face: cast concrete, chipped along its arrises, red and white reflective strips, scuffs and grime. */
function barrierSide(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, gritty ? "#b4b0a6" : "#d9d6cf", 0, 0, w, h);
	// Where the barrier's faces meet (v up from its foot): the toe, the slope's break and the top.
	const at = (v: number) => h * (1 - v);
	const lines = [at(0.095), at(0.298), at(0.976)];
	if (gritty) {
		// Cast: pours and lift lines, the shutter's marks, pits.
		for (let k = 0; k < 10; k++) blot(g, rand() * w, rand() * h, between(40, 120), "rgb(150,145,135)", 0.15, 0.4);
		g.strokeStyle = "rgba(90,85,78,0.25)";
		g.lineWidth = 1;
		for (const x of [w * 0.33, w * 0.67]) {
			g.beginPath();
			g.moveTo(x, 0);
			g.lineTo(x + between(-3, 3), h);
			g.stroke();
		}
		speckle(g, w, h, 9000, 1.6, "rgba(235,230,220,1)", "rgba(60,58,54,1)", 0.25);
	}
	// A reflective strip along the steep upper face: red and white blocks.
	const sy = at(0.68);
	for (let k = 0; k < 12; k++) {
		fill(g, k % 2 ? (gritty ? "#d8d6cf" : "#ffffff") : gritty ? "#a8251c" : "#e0302a", (k * w) / 12, sy, w / 12, 22);
	}
	// The ends painted in red and white stripes, slanting.
	g.save();
	for (const side of [0, 1]) {
		g.save();
		g.beginPath();
		g.rect(side ? w - 70 : 0, at(0.95), 70, at(0.36) - at(0.95));
		g.clip();
		for (let k = -6; k < 12; k++) {
			g.fillStyle = k % 2 ? (gritty ? "#d4d0c6" : "#ffffff") : gritty ? "#a3281f" : "#e0302a";
			g.beginPath();
			const x0 = (side ? w - 70 : 0) + k * 22;
			g.moveTo(x0, at(0.95));
			g.lineTo(x0 + 22, at(0.95));
			g.lineTo(x0 + 22 - 80, at(0.36));
			g.lineTo(x0 - 80, at(0.36));
			g.fill();
		}
		g.restore();
	}
	g.restore();
	// Its number, sprayed through a stencil.
	worn(g, "B-14", w * 0.5, at(0.5), 40, gritty ? "#2b2a28" : "#333", { gritty, width: 120, wear: 0.4 });
	worn(g, "HIGHWAYS", w * 0.5, at(0.4), 18, gritty ? "#2b2a28" : "#333", { gritty, width: 120, wear: 0.4 });
	if (!gritty) return;
	if (gritty) {
		// Overspray round the number.
		blot(g, w * 0.5, at(0.46), 70, "rgb(40,40,40)", 0.12, 0.6);
	}
	// Chipped along the arrises (the edges where the faces meet, and its ends): bright broken aggregate.
	edgeChips(g, w, h, "#d6d2c8", 40, "y", lines);
	edgeChips(g, w, h, "#d6d2c8", 14, "x", [0, w]);
	for (const y of lines) {
		g.strokeStyle = "rgba(60,55,50,0.35)";
		g.lineWidth = 1.2;
		g.beginPath();
		g.moveTo(0, y);
		g.lineTo(w, y);
		g.stroke();
	}
	// Tyres have rubbed the toe black; cars have scraped the slope.
	for (let k = 0; k < 14; k++) {
		const x = rand() * w;
		blot(g, x, at(between(0.08, 0.25)), between(20, 60), "rgb(20,20,20)", 0.35, 0.25);
	}
	g.lineWidth = 1;
	for (let k = 0; k < 25; k++) {
		const x = rand() * w;
		const y = at(between(0.1, 0.6));
		g.strokeStyle = rand() < 0.5 ? "rgba(30,30,30,0.35)" : "rgba(160,60,50,0.3)";
		g.beginPath();
		g.moveTo(x, y);
		g.lineTo(x + between(30, 90), y + between(-6, 6));
		g.stroke();
	}
	// Rust from the lifting eyes and the slots' steel, grime and moss at the foot.
	for (let k = 0; k < 4; k++) rustRun(g, rand() * w, at(0.97), between(30, 80), 4, 0.35);
	grimeUp(g, w, h, h * 0.35, "rgb(55,52,40)", 0.75);
	for (let k = 0; k < 14; k++) blot(g, rand() * w, at(between(0, 0.05)), between(6, 16), "rgb(60,75,35)", 0.35, 0.5);
}

function barrierEnd(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, gritty ? "#ada99f" : "#d9d6cf", 0, 0, w, h);
	if (!gritty) return;
	speckle(g, w, h, 2500, 1.6, "rgba(235,230,220,1)", "rgba(60,58,54,1)", 0.25);
	// The steel of the joint pin's loops, rusting, and the edges knocked off.
	rustRun(g, w * 0.5, h * 0.2, 80, 6, 0.6);
	rustRun(g, w * 0.5, h * 0.65, 60, 6, 0.6);
	edgeChips(g, w, h, "#d6d2c8", 18, "x", [w * 0.06, w * 0.94]);
	grimeUp(g, w, h, h * 0.35, "rgb(55,52,40)", 0.75);
}

function barrierTop(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, gritty ? "#b8b4aa" : "#e2dfd8", 0, 0, w, h);
	if (!gritty) return;
	speckle(g, w, h, 2500, 1.6, "rgba(235,230,220,1)", "rgba(60,58,54,1)", 0.3);
	// The two lifting eyes, and the dirt the rain leaves on top.
	for (const x of [w * 0.25, w * 0.75]) {
		blot(g, x, h / 2, 14, "rgb(90,45,22)", 0.7);
		g.fillStyle = "#3a2c22";
		g.fillRect(x - 6, h / 2 - 3, 12, 6);
	}
	edgeChips(g, w, h, "#d8d4ca", 25, "y", [2, h - 2]);
	for (let k = 0; k < 10; k++) blot(g, rand() * w, rand() * h, between(6, 18), "rgb(60,58,50)", 0.3);
}

/** A pump's front: the cabinet's enamel, the brand panel, the display's bezel, the product buttons, the warning labels. */
function pumpFront(g: G, c: Cell, gritty: boolean, side: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#b8b6ae" : "#e9e7e0", gritty, 0.5);
	// The brand's band of colour across the top, and down the corners.
	fill(g, gritty ? "#a12a20" : "#d8352a", 0, 0, w, h * 0.12);
	fill(g, gritty ? "#a12a20" : "#d8352a", 0, 0, w * 0.06, h);
	fill(g, gritty ? "#a12a20" : "#d8352a", w * 0.94, 0, w * 0.06, h);
	fill(g, gritty ? "#c9a227" : "#f2c21a", 0, h * 0.12, w, h * 0.02);
	worn(g, side ? "FUEL" : "PETROL", w / 2, h * 0.06, 38, gritty ? "#eae4d4" : "#ffffff", {
		gritty,
		wear: 0.1,
		width: w * 0.8,
	});
	if (!side) {
		// The display's bezel (the lit glass is a part of its own).
		fill(g, "#1a1b1c", w * 0.12, h * 0.18, w * 0.76, h * 0.2);
		// Product buttons, a card reader and its keypad.
		const products: [string, string][] = [
			["95", gritty ? "#2f7a3c" : "#34c759"],
			["98", gritty ? "#2d4f7a" : "#3a6fb5"],
			["D", gritty ? "#202224" : "#2a2c30"],
		];
		products.forEach(([label, color], k) => {
			const x = w * (0.2 + k * 0.3);
			fill(g, color, x - 22, h * 0.42, 44, 28);
			g.fillStyle = "#f2f2ee";
			g.font = "bold 16px sans-serif";
			g.textAlign = "center";
			g.textBaseline = "middle";
			g.fillText(label, x, h * 0.42 + 14);
		});
		fill(g, "#2a2b2d", w * 0.3, h * 0.52, w * 0.4, h * 0.1);
		for (let r = 0; r < 3; r++)
			for (let k = 0; k < 4; k++) fill(g, "#8c8f92", w * 0.33 + k * 23, h * 0.535 + r * 14, 16, 10);
	} else {
		// The side: the hose's number and the litres.
		worn(g, "2", w / 2, h * 0.3, 90, gritty ? "#2a2b2d" : "#333", { gritty, wear: 0.1 });
	}
	// Warning labels: no smoking, no phones, engine off.
	for (let k = 0; k < 3; k++) {
		const x = w * (0.22 + k * 0.28);
		const y = h * 0.72;
		g.fillStyle = gritty ? "#e8e4d8" : "#ffffff";
		g.beginPath();
		g.arc(x, y, 18, 0, Math.PI * 2);
		g.fill();
		g.strokeStyle = gritty ? "#b0281f" : "#e0302a";
		g.lineWidth = 4;
		g.beginPath();
		g.arc(x, y, 15, 0, Math.PI * 2);
		g.moveTo(x - 10, y - 10);
		g.lineTo(x + 10, y + 10);
		g.stroke();
		fill(g, "#222", x - 7, y - 3, 12, 4);
	}
	worn(g, "SWITCH OFF ENGINE", w / 2, h * 0.8, 16, gritty ? "#2a2b2d" : "#333", { gritty, wear: 0.1, width: w * 0.8 });
	// The kick plate at the foot.
	fill(g, gritty ? "#6e7274" : "#8a9096", 0, h * 0.9, w, h * 0.1);
	if (!gritty) return;
	for (let k = 0; k < 12; k++) blot(g, rand() * w, h * between(0.88, 1), between(6, 18), "rgb(20,20,20)", 0.5, 0.6);
	// Fuel spilt down the front from the nozzle, dirt from hands round the buttons.
	for (let k = 0; k < 3; k++) rustRun(g, w * between(0.1, 0.9), h * between(0.3, 0.6), between(40, 120), 4, 0.3);
	grimeUp(g, w, h, h * 0.3, "rgb(40,38,32)", 0.55);
}

function pumpHead(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, gritty ? "#a12a20" : "#d8352a", 0, 0, w, h);
	fill(g, gritty ? "#c9a227" : "#f2c21a", 0, h * 0.78, w, h * 0.08);
	for (const u of [0.25, 0.75])
		worn(g, "FUEL", w * u, h * 0.42, 44, gritty ? "#eee8d8" : "#ffffff", { gritty, wear: 0.1 });
	if (gritty) speckle(g, w, h, 1500, 1.2, "rgba(255,255,255,1)", "rgba(0,0,0,1)", 0.08);
}

/** The concrete a pump stands on: a yellow and black edge, oil stains. */
function plinth(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, gritty ? "#a9a59b" : "#d9d6cf", 0, 0, w, h);
	for (let k = -2; k < w / 16 + 2; k++) {
		g.fillStyle = k % 2 ? (gritty ? "#c9a227" : "#f2c21a") : "#1c1c1c";
		g.beginPath();
		g.moveTo(k * 16, h * 0.15);
		g.lineTo(k * 16 + 16, h * 0.15);
		g.lineTo(k * 16 + 16 - 14, h * 0.55);
		g.lineTo(k * 16 - 14, h * 0.55);
		g.fill();
	}
	if (!gritty) return;
	speckle(g, w, h, 3000, 1.5, "rgba(235,230,220,1)", "rgba(60,58,54,1)", 0.3);
	for (let k = 0; k < 40; k++) chip(g, rand() * w, h * between(0.1, 0.6), between(1.5, 4), "#a9a59b");
	for (let k = 0; k < 6; k++) blot(g, rand() * w, h * between(0.5, 1), between(10, 30), "rgb(25,22,18)", 0.5);
}

/** The lower part of a post: paint, a band of stickers and flyers at eye level, rust and dirt at the foot. */
function pole(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#30353a" : "#3b4048", gritty, 1.2);
	// Flyers taped and stapled on, layer over layer (v up: the cell's bottom is the foot).
	const at = (m: number) => h * (1 - m / 2.6);
	const papers = gritty
		? ["#d8d2c0", "#c9b85a", "#c45a48", "#e2dccb", "#9fb7c9", "#d7cfa0"]
		: ["#ffffff", "#ffe24a", "#ff6a5a", "#ffffff", "#9fd2ff", "#fff3a0"];
	for (let k = 0; k < 9; k++)
		flyer(
			g,
			rand() * w,
			at(between(1.1, 1.9)),
			between(30, 60),
			between(40, 80),
			papers[k % papers.length] as string,
			k % 3 ? "#222" : "#a02a20",
			gritty,
		);
	// Stickers, small and round and bright.
	for (let k = 0; k < 12; k++) {
		const x = rand() * w;
		const y = at(between(0.8, 2.1));
		g.fillStyle = ["#e04a3a", "#f2f2ee", "#2a6fd0", "#f2c21a", "#1c1c1c"][k % 5] as string;
		g.beginPath();
		if (k % 2) g.arc(x, y, between(5, 9), 0, Math.PI * 2);
		else g.rect(x - 8, y - 5, 16, 10);
		g.fill();
	}
	// Tape and staples left from flyers torn down.
	if (gritty) {
		for (let k = 0; k < 8; k++) fill(g, "rgba(200,190,160,0.5)", rand() * w, at(between(1, 2)), 14, 4);
		for (let k = 0; k < 30; k++) fill(g, "#9a9890", rand() * w, at(between(0.9, 2.1)), 3, 1);
		grimeUp(g, w, h, h * 0.25, "rgb(60,40,25)", 0.6);
		for (let k = 0; k < 10; k++) rustRun(g, rand() * w, at(between(0.2, 0.6)), between(20, 50), 3, 0.5);
		for (let k = 0; k < 8; k++) blot(g, rand() * w, at(between(0, 0.3)), between(8, 22), "rgb(95,45,22)", 0.5);
	}
}

/** A lamp post's base: the access door, its bolts, and rust at the ground. */
function lampBase(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#30353a" : "#3b4048", gritty, 1.5);
	// The door (once round the base: u 0.4 to 0.6).
	g.strokeStyle = "rgba(0,0,0,0.8)";
	g.lineWidth = 2;
	g.strokeRect(w * 0.42, h * 0.2, w * 0.16, h * 0.55);
	fill(g, "rgba(255,255,255,0.08)", w * 0.42 + 2, h * 0.2 + 2, w * 0.16 - 4, 3);
	nails(
		g,
		[
			[w * 0.5, h * 0.27],
			[w * 0.5, h * 0.68],
		],
		gritty,
	);
	worn(g, "L27", w * 0.5, h * 0.12, 14, gritty ? "#c9c3b2" : "#ffffff", { gritty, wear: 0.3 });
	if (!gritty) return;
	grimeUp(g, w, h, h * 0.6, "rgb(60,40,25)", 0.7);
	for (let k = 0; k < 10; k++) rustRun(g, rand() * w, h * between(0.1, 0.5), between(10, 40), 3, 0.5);
	// Kicked and pissed on.
	blot(g, w * 0.2, h * 0.9, 30, "rgb(70,60,30)", 0.4, 0.4);
}

/** The pedestrian crossing's button box: yellow, its sign and button. */
function button(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#c9a227" : "#f2c21a", gritty, 0.5);
	fill(g, "#1a1a1a", w * 0.2, h * 0.15, w * 0.6, h * 0.3);
	worn(g, "WAIT", w / 2, h * 0.3, 18, gritty ? "#e8c070" : "#ffd27a", { gritty, wear: 0.1 });
	g.fillStyle = gritty ? "#cfcac0" : "#ffffff";
	g.beginPath();
	g.arc(w / 2, h * 0.65, 14, 0, Math.PI * 2);
	g.fill();
	worn(g, "PUSH BUTTON", w / 2, h * 0.88, 11, "#222", { gritty, wear: 0.1 });
	if (gritty) for (let k = 0; k < 6; k++) blot(g, w / 2 + between(-10, 10), h * 0.65, 10, "rgb(40,35,25)", 0.25);
}

/** A signal's backboard: black with a white reflective border. */
function backplate(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, gritty ? "#d8d4c8" : "#ffffff", 0, 0, w, h);
	fill(g, gritty ? "#1a1b1c" : "#202226", 8, 8, w - 16, h - 16);
	if (gritty) {
		speckle(g, w, h, 300, 1.2, "rgba(255,255,255,1)", "rgba(0,0,0,1)", 0.15);
		for (let k = 0; k < 4; k++) rustRun(g, rand() * w, 6, between(10, 40), 2, 0.4);
	}
}

/** A crate's face: horizontal boards, a shipping stencil, wear (`marked`: the faces that carry the stencil). */
function crateFace(g: G, c: Cell, gritty: boolean, marked: boolean): void {
	const { w, h } = c;
	planks(g, w, h, 5, gritty ? "#8c7c62" : "#c58f52", gritty);
	// (Kept clear of the diagonal brace across the middle: in a band at the top and the bottom, and either side.)
	const ink = gritty ? "#2a2520" : "#222";
	if (marked) {
		worn(g, "FRAGILE", w / 2, h * 0.16, 40, gritty ? "#7a2620" : "#b0281f", { gritty, wear: 0.6, width: w * 0.46 });
		// THIS WAY UP: an arrow either side of the brace.
		g.fillStyle = ink;
		for (const x of [w * 0.24, w * 0.76]) {
			g.beginPath();
			g.moveTo(x, h * 0.4);
			g.lineTo(x + 18, h * 0.5);
			g.lineTo(x + 7, h * 0.5);
			g.lineTo(x + 7, h * 0.62);
			g.lineTo(x - 7, h * 0.62);
			g.lineTo(x - 7, h * 0.5);
			g.lineTo(x - 18, h * 0.5);
			g.fill();
		}
		worn(g, "No 47 · 38 KG", w / 2, h * 0.84, 22, ink, { gritty, wear: 0.5, width: w * 0.44 });
	} else {
		worn(g, "HANDLE WITH", w / 2, h * 0.14, 24, ink, { gritty, wear: 0.7, width: w * 0.44 });
		worn(g, "CARE", w / 2, h * 0.22, 24, ink, { gritty, wear: 0.7, width: w * 0.44 });
		worn(g, "ROTTERDAM", w / 2, h * 0.84, 22, ink, { gritty, wear: 0.6, width: w * 0.44 });
	}
	if (!gritty) return;
	// Darker where hands and rain have been, at the foot most of all.
	for (let k = 0; k < 6; k++) blot(g, rand() * w, rand() * h, between(20, 60), "rgb(50,40,30)", 0.18);
	grimeUp(g, w, h, h * 0.25, "rgb(45,38,28)", 0.5);
	// Water stains running from the top.
	for (let k = 0; k < 5; k++) {
		const x = rand() * w;
		const grad = g.createLinearGradient(0, 0, 0, between(40, 140));
		grad.addColorStop(0, "rgba(50,40,30,0.3)");
		grad.addColorStop(1, "rgba(50,40,30,0)");
		g.fillStyle = grad;
		g.fillRect(x, 0, between(6, 20), 140);
	}
}

/** A crate's top: boards, and a shipping label stapled on. */
function crateEnd(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	planks(g, w, h, 5, gritty ? "#857660" : "#c58f52", gritty);
	flyer(g, w * 0.66, h * 0.4, 80, 56, gritty ? "#d8d2c0" : "#ffffff", "#222", gritty);
}

/** A batten or a bench slat: one board along the cell's length, nailed at both ends. */
function board(g: G, c: Cell, gritty: boolean, base: string, comic: string, nailed: boolean): void {
	const { w, h } = c;
	planks(g, w, h, 1, gritty ? base : comic, gritty);
	if (nailed)
		nails(
			g,
			[
				[10, h * 0.35],
				[10, h * 0.65],
				[w - 10, h * 0.35],
				[w - 10, h * 0.65],
				[w / 2, h / 2],
			],
			gritty,
		);
	if (gritty) {
		// Ends darker (end grain drinks the rain), edges worn pale.
		for (const x of [0, w]) blot(g, x, h / 2, 40, "rgb(40,32,24)", 0.5, 0.4);
		fill(g, "rgba(220,210,190,0.15)", 0, 0, w, 3);
	}
}

/** Cast iron, from how high and how light it is at each point (u, v: from its middle, 1 at its edge), lit from up and to the left. */
function cast(g: G, c: Cell, gritty: boolean, at: (u: number, v: number) => { height: number; tone: number }): void {
	const { w, h } = c;
	const picture = g.createImageData(w, h);
	const [r, gr, b] = gritty ? [112, 104, 96] : [128, 134, 142];
	const go = (i: number, j: number) => at(((i + 0.5) / w) * 2 - 1, ((j + 0.5) / h) * 2 - 1);
	for (let j = 0; j < h; j++) {
		for (let i = 0; i < w; i++) {
			const here = go(i, j);
			const leans = go(i + 1.5, j + 1.5).height - go(i - 1.5, j - 1.5).height;
			const light = Math.max(0.05, here.tone * 1.5 - leans * (gritty ? 90 : 60));
			const k = (j * w + i) * 4;
			picture.data[k] = Math.min(255, r * light);
			picture.data[k + 1] = Math.min(255, gr * light);
			picture.data[k + 2] = Math.min(255, b * light);
			picture.data[k + 3] = 255;
		}
	}
	// (Straight onto the sheet: it knows nothing of the cell it's in.)
	g.putImageData(picture, c.x, c.y);
}

/** A manhole cover's face, as the street has it. */
function coverTop(g: G, c: Cell, gritty: boolean): void {
	cast(g, c, gritty, lidAt);
	if (!gritty) return;
	for (let k = 0; k < 9; k++)
		blot(g, rand() * c.w, rand() * c.h, between(18, 50), "rgb(105,52,24)", between(0.12, 0.3));
	speckle(g, c.w, c.h, 1800, 1.3, "rgba(200,190,175,1)", "rgba(20,16,12,1)", 0.16);
}

/** And its back, which nobody has seen: ribs from its middle to its rim, black with damp, the dirt still on it. */
function coverBack(g: G, c: Cell, gritty: boolean): void {
	cast(g, c, gritty, (u, v) => {
		const r = Math.hypot(u, v);
		const a = Math.atan2(v, u);
		const spoke = Math.abs(((a / Math.PI) * 4 + 8.5) % 1) - 0.5;
		const rib = Math.abs(spoke) * r * 0.78 < 0.045 || Math.abs(r - 0.5) < 0.035 || r > 0.86;
		return { height: rib ? 0.006 : 0, tone: rib ? 0.42 : 0.24 };
	});
	if (!gritty) return;
	for (let k = 0; k < 16; k++)
		blot(g, rand() * c.w, rand() * c.h, between(12, 44), "rgb(70,40,22)", between(0.2, 0.45));
	speckle(g, c.w, c.h, 2600, 1.6, "rgba(120,100,80,1)", "rgba(10,8,6,1)", 0.25);
}

/** The sign for live cable: a bolt in a yellow triangle. */
function boltSign(g: G, x: number, y: number, size: number, gritty: boolean): void {
	const side = (color: string, s: number) => {
		g.fillStyle = color;
		g.beginPath();
		g.moveTo(x, y - s);
		g.lineTo(x + s * 0.95, y + s * 0.66);
		g.lineTo(x - s * 0.95, y + s * 0.66);
		g.closePath();
		g.fill();
	};
	side("#16150f", size);
	side(gritty ? "#cfa51f" : "#ffd21f", size * 0.82);
	g.fillStyle = "#16150f";
	g.beginPath();
	for (const [k, [px, py]] of (
		[
			[0.08, -0.5],
			[-0.24, 0.1],
			[-0.02, 0.1],
			[-0.12, 0.5],
			[0.24, -0.1],
			[0.02, -0.1],
		] as const
	).entries()) {
		if (k) g.lineTo(x + px * size, y + py * size);
		else g.moveTo(x + px * size, y + py * size);
	}
	g.closePath();
	g.fill();
}

/** Slots for the air, one under another, each folded out over the next. */
function louvres(g: G, x: number, y: number, w: number, n: number): void {
	for (let k = 0; k < n; k++) {
		fill(g, "rgba(0,0,0,0.75)", x, y + k * 9, w, 4);
		fill(g, "rgba(255,255,255,0.22)", x, y + k * 9 + 4, w, 1.6);
	}
}

/** A junction box's doors: two of them, their hinges and their lock, slots at the top, and the sign that says to leave it be. */
function boxFront(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#55614f" : "#6d8f6a", gritty, 0.9);
	g.strokeStyle = "rgba(0,0,0,0.8)";
	g.lineWidth = 2.5;
	for (const s of [0, 1]) g.strokeRect(8 + s * (w / 2 - 6), 8, w / 2 - 10, h - 20);
	fill(g, "rgba(255,255,255,0.14)", 10, 10, w - 20, 2);
	for (const s of [0, 1]) louvres(g, 22 + s * (w / 2 - 4), 20, w / 2 - 38, 4);
	for (const x of [3, w - 9]) for (const y of [36, h - 58]) fill(g, "rgba(20,22,18,0.85)", x, y, 6, 20);
	// The lock: a plate, a turning handle.
	fill(g, "rgba(20,22,18,0.7)", w / 2 + 6, h * 0.5, 13, 40);
	fill(g, gritty ? "#8d9088" : "#c4c9c0", w / 2 + 10, h * 0.5 + 6, 5, 26);
	boltSign(g, w * 0.27, h * 0.48, 34, gritty);
	fill(g, gritty ? "#cfc9b8" : "#ffffff", w * 0.1, h * 0.66, w * 0.34, 34);
	worn(g, "DANGER", w * 0.27, h * 0.66 + 11, 17, "#9c1f16", { gritty, wear: 0.25, width: w * 0.3 });
	worn(g, "LIVE CABLE", w * 0.27, h * 0.66 + 26, 11, "#1c1c1a", { gritty, wear: 0.2, width: w * 0.3 });
	worn(g, "JB 41", w * 0.76, h * 0.42, 20, gritty ? "#d8d4c4" : "#ffffff", { gritty, wear: 0.5, width: 60 });
	if (!gritty) return;
	flyer(g, w * 0.77, h * 0.72, 44, 60, "#c9b85a", "#222", gritty);
	// Somebody's name on it.
	g.save();
	g.translate(w * 0.6, h * 0.6);
	g.rotate(-0.16);
	g.strokeStyle = "rgba(28,42,96,0.75)";
	g.lineWidth = 5;
	g.lineCap = "round";
	g.beginPath();
	g.moveTo(-34, 16);
	g.bezierCurveTo(-26, -34, -10, 34, -4, -12);
	g.bezierCurveTo(4, -36, 10, 30, 20, -4);
	g.bezierCurveTo(28, -26, 34, 12, 44, 8);
	g.stroke();
	g.restore();
	for (let k = 0; k < 7; k++) rustRun(g, rand() * w, h * between(0.05, 0.6), between(20, 60), 3, 0.4);
	grimeUp(g, w, h, h * 0.3, "rgb(55,45,30)", 0.7);
}

/** What's behind them: the back plate, three bars of copper with their fuses, coils, and cable down out of it all; burnt. */
function boxInside(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, gritty ? "#2b2a28" : "#3a3c42", 0, 0, w, h);
	fill(g, gritty ? "#55544f" : "#8b9098", 18, 16, w - 36, h - 44);
	const copper = gritty ? "#9a5c36" : "#e09a5c";
	for (let k = 0; k < 3; k++) {
		const y = 40 + k * 26;
		fill(g, copper, 30, y, w - 60, 8);
		fill(g, "rgba(255,230,200,0.35)", 30, y, w - 60, 2);
		for (let n = 0; n < 5; n++) {
			fill(g, gritty ? "#cfc8b8" : "#f4f1ea", 44 + n * 38, y - 7, 14, 22);
			fill(g, "rgba(0,0,0,0.5)", 44 + n * 38, y + 13, 14, 3);
		}
	}
	for (const [x, y] of [
		[70, 168],
		[146, 160],
	] as const) {
		for (let r = 32; r > 5; r -= 4) {
			g.strokeStyle = r % 8 ? copper : "rgba(30,16,8,0.9)";
			g.lineWidth = 3;
			g.beginPath();
			g.arc(x, y, r, 0, Math.PI * 2);
			g.stroke();
		}
	}
	const cables = gritty ? ["#7a2420", "#2b4a78", "#c9a227", "#1b1b1b"] : ["#e04a3a", "#3a78d8", "#f2c21a", "#222"];
	for (let k = 0; k < 9; k++) {
		g.strokeStyle = cables[k % cables.length] as string;
		g.lineWidth = between(3, 6);
		g.beginPath();
		const x = between(30, w - 30);
		g.moveTo(x, between(60, 120));
		g.bezierCurveTo(x + between(-40, 40), 150, x + between(-50, 50), 190, x + between(-30, 30), h);
		g.stroke();
	}
	for (let k = 0; k < 8; k++) blot(g, rand() * w, rand() * h, between(20, 60), "rgb(8,7,6)", 0.6);
	if (gritty) speckle(g, w, h, 1200, 1.4, "rgba(200,190,170,1)", "rgba(0,0,0,1)", 0.2);
}

/** Its sides: slots at the top, and what gets stuck on such a thing. */
function boxSide(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	paintedPanel(g, w, h, gritty ? "#515c4b" : "#668762", gritty, 0.9);
	louvres(g, w * 0.16, 20, w * 0.68, 5);
	const papers = gritty ? ["#d8d2c0", "#c45a48", "#9fb7c9"] : ["#ffffff", "#ff6a5a", "#9fd2ff"];
	for (let k = 0; k < 3; k++)
		flyer(
			g,
			w * between(0.2, 0.8),
			h * between(0.36, 0.7),
			between(60, 96),
			between(44, 70),
			papers[k] as string,
			"#222",
			gritty,
		);
	if (!gritty) return;
	for (let k = 0; k < 5; k++) rustRun(g, rand() * w, h * between(0.1, 0.6), between(20, 60), 4, 0.4);
	grimeUp(g, w, h, h * 0.3, "rgb(55,45,30)", 0.7);
}

/** A motorbike's tank (u along it, v round it): its paint, a pale flash with the maker's name in it, a few years of knees and keys. */
function bikeTank(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, gritty ? "#7d1f1a" : "#d8302a", 0, 0, w, h);
	for (const s of [0.27, 0.73]) {
		g.fillStyle = gritty ? "#cbc4b2" : "#ffffff";
		g.beginPath();
		g.moveTo(w * 0.08, h * (s - 0.02));
		g.quadraticCurveTo(w * 0.5, h * (s - 0.16), w * 0.94, h * (s - 0.03));
		g.quadraticCurveTo(w * 0.5, h * (s + 0.17), w * 0.08, h * (s + 0.03));
		g.fill();
		worn(g, "MERLE 650", w * 0.52, h * s, 19, gritty ? "#231a16" : "#1c1c20", { gritty, wear: 0.15, width: w * 0.46 });
	}
	if (!gritty) return;
	speckle(g, w, h, 900, 1.1, "rgba(255,255,255,1)", "rgba(0,0,0,1)", 0.05);
	for (let k = 0; k < 12; k++) chip(g, rand() * w, rand() * h, between(0.8, 2.4), "#8b8780");
}

/** An engine's side: the fins of its barrels, and a polished cover held on by five bolts. */
function bikeEngine(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, gritty ? "#5e6062" : "#8f959c", 0, 0, w, h);
	for (let y = 4; y < h * 0.52; y += 8) {
		fill(g, "rgba(0,0,0,0.6)", 0, y, w, 4);
		fill(g, "rgba(255,255,255,0.2)", 0, y + 4, w, 1);
	}
	const [x, y, r] = [w * 0.5, h * 0.74, h * 0.23];
	g.fillStyle = gritty ? "#97999a" : "#c8ced4";
	g.beginPath();
	g.arc(x, y, r, 0, Math.PI * 2);
	g.fill();
	g.strokeStyle = "rgba(0,0,0,0.6)";
	g.lineWidth = 2;
	g.stroke();
	nails(
		g,
		[0, 1, 2, 3, 4].map((k) => [x + Math.sin(k * 1.257) * r * 0.78, y + Math.cos(k * 1.257) * r * 0.78]),
		false,
	);
	if (gritty) for (let k = 0; k < 10; k++) blot(g, rand() * w, rand() * h, between(8, 22), "rgb(20,16,12)", 0.4);
}

/** Its number. */
function bikePlate(g: G, c: Cell, gritty: boolean): void {
	const { w, h } = c;
	fill(g, "#1b1b1b", 0, 0, w, h);
	fill(g, gritty ? "#cdc089" : "#ffe679", 4, 4, w - 8, h - 8);
	worn(g, "M 650", w / 2, h / 2 + 2, 36, "#1b1b1b", { gritty, wear: 0.15, width: w - 22 });
}

/** The board of the police's barriers: white, slanted bars of dark blue in from each end, and the word between them. */
function trestle(g: G, c: Cell, gritty: boolean): void {
	const [ground, ink] = gritty ? ["#cfccc1", "#1d2a4a"] : ["#f2f2ee", "#1f3f8f"];
	fill(g, ground, 0, 0, c.w, c.h);
	g.fillStyle = ink;
	for (const [from, to] of [
		[0, 0.27],
		[0.73, 1],
	] as const) {
		g.save();
		g.beginPath();
		g.rect(from * c.w, 0, (to - from) * c.w, c.h);
		g.clip();
		for (let x = -c.h; x < c.w; x += 46) {
			g.beginPath();
			g.moveTo(x, c.h);
			g.lineTo(x + 23, c.h);
			g.lineTo(x + 23 + c.h * 0.7, 0);
			g.lineTo(x + c.h * 0.7, 0);
			g.fill();
		}
		g.restore();
	}
	g.font = `bold 64px "Arial", "Liberation Sans", "DejaVu Sans", sans-serif`;
	g.textAlign = "center";
	g.textBaseline = "alphabetic";
	const wide = g.measureText("POLICE").width || 240;
	g.save();
	g.translate(c.w / 2, c.h * 0.83);
	g.scale((c.w * 0.4) / wide, 1.02);
	g.fillText("POLICE", 0, 0);
	g.restore();
	if (!gritty) return;
	blot(g, c.w * 0.2, c.h, c.h * 0.9, "#4a4235", 0.35, 0.5);
	blot(g, c.w * 0.8, c.h, c.h * 1.1, "#4a4235", 0.3, 0.4);
	for (let k = 0; k < 14; k++)
		chip(g, between(0, c.w), rand() < 0.5 ? between(0, 5) : between(c.h - 5, c.h), between(1.5, 4), "#8a7a5e");
}

let made: { texture: THREE.CanvasTexture; gritty: boolean } | null = null;

/** The sheet, drawn the first time it's asked for (in the look's own style). */
export function propAtlas(gritty: boolean): THREE.CanvasTexture {
	if (made && made.gritty === gritty) return made.texture;
	rand = seeded(1729);
	const canvas = document.createElement("canvas");
	canvas.width = ATLAS_W;
	canvas.height = ATLAS_H;
	const g = canvas.getContext("2d") as G;
	g.fillStyle = "#ffffff";
	g.fillRect(0, 0, ATLAS_W, ATLAS_H);
	const C = CELLS;
	const paint: [Cell, (g: G, c: Cell, gritty: boolean) => void][] = [
		[C.drumSide, drumSide],
		[C.drumTop, drumTop],
		[C.binBody, binBody],
		[C.binRing, binRing],
		[C.binLid, binLid],
		[C.hydrant, hydrantBody],
		[C.hydrantCap, hydrantCap],
		[C.lit, lit],
		[C.barrierSide, barrierSide],
		[C.barrierEnd, barrierEnd],
		[C.barrierTop, barrierTop],
		[C.pumpFront, (g, c, gr) => pumpFront(g, c, gr, false)],
		[C.pumpSide, (g, c, gr) => pumpFront(g, c, gr, true)],
		[C.pumpHead, pumpHead],
		[C.plinth, plinth],
		[C.pole, pole],
		[C.lampBase, lampBase],
		[C.button, button],
		[C.backplate, backplate],
		[C.crateA, (g, c, gr) => crateFace(g, c, gr, true)],
		[C.crateB, (g, c, gr) => crateFace(g, c, gr, false)],
		[C.crateEnd, crateEnd],
		[C.batten, (g, c, gr) => board(g, c, gr, "#7e6e56", "#b5874f", true)],
		[C.slat, (g, c, gr) => board(g, c, gr, "#6e5a44", "#8a5a33", true)],
		[C.coverTop, coverTop],
		[C.coverBack, coverBack],
		[C.boxFront, boxFront],
		[C.boxInside, boxInside],
		[C.boxSide, boxSide],
		[C.bikeTank, bikeTank],
		[C.bikeEngine, bikeEngine],
		[C.bikePlate, bikePlate],
		[C.trestle, trestle],
	];
	for (const [c, draw] of paint) inCell(g, c, () => draw(g, c, gritty));
	for (const [name, colors] of Object.entries(SWATCHES)) {
		const s = swatch(name as SwatchName);
		fill(g, colors[gritty ? 0 : 1], s.x, s.y, s.w, s.h);
	}
	const texture = new THREE.CanvasTexture(canvas);
	texture.colorSpace = THREE.SRGBColorSpace;
	texture.anisotropy = 8;
	texture.generateMipmaps = true;
	texture.minFilter = THREE.LinearMipmapLinearFilter;
	made = { texture, gritty };
	return texture;
}
