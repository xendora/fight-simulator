import {
	abs,
	clamp,
	dFdx,
	dFdy,
	float,
	floor,
	fract,
	mix,
	normalWorld,
	positionWorld,
	sin,
	step,
	texture,
	uniform,
	vec2,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { StructureDef } from "../content/city";

/**
 * What a building's walls look like: brick in courses, cast concrete, stucco
 * or a glass curtain wall, with a stone band at each floor and windows two
 * chunks tall. A building is still a grid of chunks underneath, but nothing
 * here is drawn chunk by chunk: the wall's pattern is laid out in the world
 * (by where each point of a face is, not by which chunk it belongs to), so it
 * runs unbroken across the joins and the grid doesn't show.
 *
 * Everything is painted once, when the city is built.
 */

export type Palette = StructureDef["palette"];

/** Wall colours for each building palette. */
export const PALETTES: Record<Palette, { wall: number; trim: number; roof: number }> = {
	brick: { wall: 0x9c4a36, trim: 0xd9cbb3, roof: 0x4a4a4e },
	concrete: { wall: 0x9ea2a6, trim: 0x7d8186, roof: 0x55595e },
	stucco: { wall: 0xe0c9a0, trim: 0xf3ead6, roof: 0x6b5a4c },
	glass: { wall: 0x7f97a8, trim: 0xc9d3da, roof: 0x4c5660 },
};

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
 * The band of stone along the bottom of each storey (a plinth, on the ground
 * floor), standing a little proud of the wall: lit along its top, with its
 * shadow on the storey below.
 */
function floorBand(g: CanvasRenderingContext2D, color: number, height: number): void {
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
}

function brick(g: CanvasRenderingContext2D, colors: (typeof PALETTES)[Palette]): void {
	const rand = dice(5);
	g.fillStyle = "#b3a797";
	g.fillRect(0, 0, TILE_W, TILE_H);
	const courses = 32;
	const perRow = 8;
	const h = TILE_H / courses;
	const w = TILE_W / perRow;
	for (let row = 0; row < courses; row++) {
		// (A brick cut by the tile's edge is one brick: the same colour both sides.)
		const shades = Array.from({ length: perRow }, () => {
			const roll = rand();
			return roll < 0.08 ? 0.68 + 0.1 * rand() : roll > 0.93 ? 1.16 : 0.88 + 0.24 * rand();
		});
		const shift = row % 2 === 0 ? 0 : w / 2;
		for (let i = -1; i < perRow; i++) {
			const x = i * w + shift;
			g.fillStyle = css(colors.wall, shades[(i + perRow) % perRow] as number);
			g.fillRect(x + 2, row * h + 2, w - 3, h - 3);
			// A little light along the top of each, so the courses read from a distance.
			g.fillStyle = "rgba(255,255,255,0.07)";
			g.fillRect(x + 2, row * h + 2, w - 3, 3);
		}
	}
	mottle(g, rand, 26, 0.07);
	floorBand(g, colors.trim, 44);
}

function concrete(g: CanvasRenderingContext2D, colors: (typeof PALETTES)[Palette]): void {
	const rand = dice(9);
	g.fillStyle = css(colors.wall);
	g.fillRect(0, 0, TILE_W, TILE_H);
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
			streak.addColorStop(0, "rgba(0,0,0,0.1)");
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
			});
		}
	}
	floorBand(g, colors.trim, 44);
}

function stucco(g: CanvasRenderingContext2D, colors: (typeof PALETTES)[Palette]): void {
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

/** A glass building's solid panels (between its bands of windows, and at its corners): dark glass in a frame. */
function curtainWall(g: CanvasRenderingContext2D, colors: (typeof PALETTES)[Palette]): void {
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
			g.fillStyle = "rgba(255,255,255,0.07)";
			g.beginPath();
			g.moveTo(x + 40, y + cell);
			g.lineTo(x + 130, y);
			g.lineTo(x + 176, y);
			g.lineTo(x + 86, y + cell);
			g.fill();
		}
	}
	frame(g, colors.trim, 2, 3, TILE_W, TILE_H);
}

/** The bars of a curtain wall: round every pane of a grid. */
function frame(g: CanvasRenderingContext2D, color: number, cols: number, rows: number, w: number, h: number): void {
	const bar = 10;
	for (let c = 0; c <= cols; c++) {
		const x = (c * w) / cols;
		g.fillStyle = css(color);
		g.fillRect(x - bar / 2, 0, bar, h);
		g.fillStyle = css(color, 0.7);
		g.fillRect(x + bar / 2 - 2, 0, 2, h);
	}
	for (let r = 0; r <= rows; r++) {
		const y = (r * h) / rows;
		g.fillStyle = css(color);
		g.fillRect(0, y - bar / 2, w, bar);
		g.fillStyle = css(color, 0.7);
		g.fillRect(0, y + bar / 2 - 2, w, 2);
	}
}

/** A sheet of windows is this many across, each a column of chunks wide and a window tall (about 1 m by 2 m). */
const KINDS = 4;
const PANE_W = 256;
const PANE_H = 512;

/** Glass, with the sky in it. */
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
function punchedWindows(g: CanvasRenderingContext2D, colors: (typeof PALETTES)[Palette]): void {
	const rand = dice(21);
	for (let kind = 0; kind < KINDS; kind++) {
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

/** A glass building's windows: a pane the full width of its column, in the same frame as the panels. */
function glazing(g: CanvasRenderingContext2D, colors: (typeof PALETTES)[Palette]): void {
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
		frame(g, colors.trim, 1, 2, PANE_W, PANE_H);
		g.restore();
	}
}

interface Sheets {
	wall: THREE.Texture;
	windows: THREE.Texture;
}

const sheets = new Map<Palette, Sheets>();

/** A palette's wall and its windows, painted the first time they're asked for. */
function sheetsFor(palette: Palette): Sheets {
	const made = sheets.get(palette);
	if (made) return made;
	const colors = PALETTES[palette];
	const wall = canvasTexture(TILE_W, TILE_H, (g) => {
		if (palette === "brick") brick(g, colors);
		else if (palette === "concrete") concrete(g, colors);
		else if (palette === "stucco") stucco(g, colors);
		else curtainWall(g, colors);
	});
	wall.wrapS = THREE.RepeatWrapping;
	wall.wrapT = THREE.RepeatWrapping;
	wall.anisotropy = 8;
	const windows = canvasTexture(PANE_W * KINDS, PANE_H, (g) => {
		if (palette === "glass") glazing(g, colors);
		else punchedWindows(g, colors);
	});
	windows.anisotropy = 8;
	const both = { wall, windows };
	sheets.set(palette, both);
	return both;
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
	const grid = structure.grid;
	const colors = PALETTES[structure.palette];
	const { wall: wallSheet, windows: windowSheet } = sheetsFor(structure.palette);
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

	const facing = abs(normalWorld);
	// On a face that looks along x, the columns run along z.
	const sideways = step(0.5, facing.x);
	const upright = float(1).sub(step(0.5, facing.y));
	/** Where a point is on its wall: in columns along it, and in rows up it. */
	const along = mix(positionWorld.x.sub(x0).div(cw), positionWorld.z.sub(z0).div(cd), sideways);
	const up = positionWorld.y.div(rowHeight);
	const wall = texture(wallSheet, vec2(along.mul(0.5), up.div(perStorey))).rgb;

	const solid = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0.02 });
	solid.colorNode = mix(mix(core, wall, upright), vec3(1, 1, 1), step(wallTop, positionWorld.y));

	// Which of the windows this one is: the same for the whole of it, different from its neighbours.
	const column = floor(along);
	const storey = floor(up.div(perStorey));
	const roll = fract(sin(column.mul(12.9898).add(storey.mul(78.233)).add(sideways.mul(37.719))).mul(43758.5453));
	const kind = floor(roll.mul(KINDS));
	// How far up the window: it starts a row above the storey's floor, and is `band` rows tall.
	const rise = clamp(up.sub(storey.mul(perStorey)).sub(1).div(band), 0, 1);
	// (Sampled with the slope of where the point is on the wall, which runs smoothly from one window to the next: the
	// place on the sheet jumps between them, and would otherwise leave a line of blur down every join.)
	const slope = vec2(along.div(KINDS), up.div(band));
	const pane = texture(windowSheet, vec2(fract(along).add(kind).div(KINDS), rise)).grad(dFdx(slope), dFdy(slope));
	// (Clear parts of the sheet are black: the window is laid over the wall, not blended with it.)
	const front = wall.mul(float(1).sub(pane.a)).add(pane.rgb);

	const windows = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0.02 });
	windows.colorNode = mix(core, front, upright);
	windows.roughnessNode = mix(float(0.85), float(0.32), pane.a.mul(upright));
	return { solid, windows };
}
