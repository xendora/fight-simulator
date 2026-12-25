import * as THREE from "three/webgpu";
import { type ChunkDef, FITTING_WAYS, FITTINGS, type FittingKind, INTERIOR, STREET_DOOR } from "../content/city";
import { CANVAS, OUTSIDE } from "../content/outside";
import { STOCKED } from "../content/rooms";
import { look, muted } from "./look";
import type { Stuff } from "./rubble";

/**
 * What is in a building's rooms, to look at (which goes where is in
 * content/rooms.ts): a home's sofa, bed and cooker, a shop's shelves and its
 * till, a diner's booths, a bank's tellers, desks, racks of cartons, doors.
 * And what stands in the open: a shelter's bench and what holds its glass, a
 * newsstand's racks and its stall; and what's on the outside of the buildings
 * (content/outside.ts), their awnings and drainpipes, and the plant and the
 * tanks on their roofs. Each is a few boxes, each box a colour,
 * and fills a unit box (so the same shape is drawn at whatever size its
 * fitting is): its width along x, its back at −z (against the wall) and its
 * front at +z. Most are written in centimetres (`cm`).
 *
 * Parts in a pale colour take the tint of the one drawn (the cloth of a
 * sofa, the paint on a door); wood is dark enough that it hardly shows on it,
 * and metal, glass and paper take none (`partColour`).
 *
 * In the gritty look every colour is muted (`muted`), a little more than
 * most: worn rooms, not a catalogue.
 */

/** A colour of the furniture's, as the look in use has it. */
function tone(hex: number): number {
	return look().shading === "pbr" ? muted(hex, 1.2) : hex;
}

/**
 * (`sheets`: not fixed to it, so gone when it's knocked. Paper, so many sheets of it flying; or 0, none. `drop`: its
 * front is so much lower than its back, which is where it says: a sloping canvas. `turn`: turned about its own middle,
 * so far round, looking down: only in something as deep as it's wide.)
 */
type Part = readonly [
	x0: number,
	x1: number,
	y0: number,
	y1: number,
	z0: number,
	z1: number,
	color: number,
	sheets?: number,
	drop?: number,
	turn?: number,
];

/** What's drawn of boxes: the fittings, and what holds a shelter's sheet of glass (`ChunkDef.pane`). */
type Boxed = FittingKind | "pane";

const CLOTH = 0xf2f0ec;
const CLOTH_DARK = 0xc9c6c0;
const WOOD = 0x8a5f3c;
const WOOD_DARK = 0x5e3f28;
const WOOD_PALE = 0xb98f5f;
const WHITE = 0xecebe6;
const STEEL = 0x4a4d52;
const BRASS = 0xc9a24a;
/** A pane with a room behind it: dark, and what's in front of it reflected. */
const PANE = 0x2a363b;
/** Magazines' covers, and the bands across the tops of them; newsprint, and what's printed on it. */
const COVERS = [0xd8372f, 0x2f7fd0, 0xf2c230, 0x3fa35c, 0xe86fa0, 0xf4f1e8, 0x23262c, 0xf08a2c, 0x7a4fc0, 0x35b8c4];
const BANDS = [0xf6f3ea, 0xffe14a, 0x16181c, 0xd8372f];
const NEWSPRINT = 0xd9d4c4;
const PRINT = 0x2c2c2e;
const PICTURES = [0x7f8a92, 0xa57a5a, 0x5f7f9a, 0x8a8478];
const BOOKS = [0xa8433a, 0x3f6a8f, 0xd9b44a, 0x4f7d55, 0x7a4f8a, 0xd8d2c2, 0x2f3a4a, 0xb8703a];
const CHROME = 0xb9bdc2;
const BLACK = 0x1f2126;
const GREY = 0x8d9296;
const CREAM = 0xe9dfc6;
const RED = 0xb0282b;
const YELLOW = 0xe6b32e;
const BLUE = 0x2c5590;
const ORANGE = 0xd96a24;
const SAFE = 0x46524c;
/** A screen that's on. */
const LIT = 0x86b8de;
/** Cartons, and the tape on them. */
const CARD = 0xb58d5c;
const CARD_DARK = 0x9b7547;
const TAPE = 0xdcc691;
/** What's on the outside of a building: painted iron, galvanised steel, a casing out in the weather for years. */
const IRON = 0x39443f;
const ZINC = 0x9fa5a6;
const ZINC_DARK = 0x6c7274;
const CASINGS = [0xc9c4b4, 0xb4b6b2, 0xbfae8c];
const LEAF = 0x4f7f42;
const LEAF_DARK = 0x376232;
const POT = 0x9c5c40;
/** What a shop's packets and tins come in, and its bottles and cans. */
const PACKS = [0xd23a30, 0xe9c13a, 0x2f74b5, 0x3f9a58, 0xf0ede2, 0xe07b2c, 0x7a4a9a, 0x8a5a34, 0x54b4c4, 0xd9588a];
const DRINKS = [0x2f8a4a, 0xc8322c, 0x3a2a24, 0xe58a2a, 0x3f7fc0, 0xdfe6e4, 0x9ac23c];

/** The same numbers every time. */
function dice(seed: number): () => number {
	let s = seed;
	return () => {
		s = (s * 16807) % 2147483647;
		return s / 2147483647;
	};
}

/** Four legs at the corners of a unit square, up to `top`. */
function legs(top: number, thick: number, color: number, inset = 0.03): Part[] {
	const out: Part[] = [];
	for (const x of [inset, 1 - inset - thick]) {
		for (const z of [inset, 1 - inset - thick]) out.push([x, x + thick, 0, top, z, z + thick, color]);
	}
	return out;
}

/** Boxes given in centimetres, from a fitting's left side, the floor and its back, as shares of its size. */
function cm(kind: FittingKind, boxes: readonly Part[]): Part[] {
	const { w, h, d } = FITTINGS[kind];
	return boxes.map(([x0, x1, y0, y1, z0, z1, color, sheets, drop, turn]) => {
		const [x, y, z] = [0.01 / w, 0.01 / h, 0.01 / d];
		return [x0 * x, x1 * x, y0 * y, y1 * y, z0 * z, z1 * z, color, sheets, drop && drop * y, turn] as const;
	});
}

/** Something round, as near as boxes get to it: eight-sided, `wide` across, about the middle of its fitting (centimetres). */
function drum(middle: number, wide: number, y0: number, y1: number, color: number): Part[] {
	const [half, side] = [wide / 2, wide * 0.2071];
	return [0, 1, 2, 3].map((k): Part => {
		// (Each a hair lower than the last, so that no two of their tops are in one plane.)
		const top = y1 - 0.3 * k;
		const [a, b, c, d] = [middle - half, middle + half, middle - side, middle + side];
		return [a, b, y0, top, c, d, color, undefined, undefined, (k * Math.PI) / 4];
	});
}

/** Posts at the four corners of something `w` by `d`, `inset` from its edges (all in centimetres). */
function posts(w: number, d: number, y0: number, y1: number, thick: number, color: number, inset = 0): Part[] {
	return [inset, w - inset - thick].flatMap((x) =>
		[inset, d - inset - thick].map((z): Part => [x, x + thick, y0, y1, z, z + thick, color]),
	);
}

/** One of these, by chance. */
const one = <T>(of: readonly T[], rand: () => number): T => of[Math.floor(rand() * of.length)] as T;

/** Cartons side by side at `y`, from `x0` to `x1`, no taller than `high`, with tape on some (centimetres). */
function cartons(rand: () => number, x0: number, x1: number, y: number, z0: number, z1: number, high: number): Part[] {
	const out: Part[] = [];
	let x = x0;
	while (x1 - x > 24) {
		const w = Math.min(x1 - x, 34 + 22 * rand());
		const top = y + high * (0.62 + 0.38 * rand());
		const [a, b] = [z0 + 4 * rand(), z1 - 4 * rand()];
		out.push([x, x + w - 1.5, y, top, a, b, rand() < 0.35 ? CARD_DARK : CARD]);
		// (Over the top and down its front.)
		const m = x + w / 2;
		if (rand() < 0.7) out.push([m - 3, m + 3, top - 9, top + 0.4, a + 3, b + 0.4, TAPE]);
		x += w;
	}
	return out;
}

/**
 * What's on a shop's shelf, side by side from `x0` to `x1` at `y`, its back at `z0`: a few of one thing and then a
 * few of the next, each so wide and so tall, some of them sold. With `labels`, some have a band round the front
 * (centimetres).
 */
function stock(
	rand: () => number,
	[x0, x1, y, z0, z1]: readonly [number, number, number, number, number],
	wide: readonly [number, number],
	tall: readonly [number, number],
	colours: readonly number[],
	labels: boolean,
): Part[] {
	const out: Part[] = [];
	const some = ([least, most]: readonly [number, number]) => least + (most - least) * rand();
	let x = x0;
	while (x1 - x > wide[0]) {
		const w = some(wide);
		const n = Math.min(2 + Math.floor(3 * rand()), Math.floor((x1 - x) / w));
		if (n < 1) break;
		const top = y + some(tall);
		const front = z1 - 4 * rand();
		const colour = one(colours, rand);
		const from = x;
		for (let k = 0; k < n; k++, x += w) {
			if (rand() > 0.06) out.push([x, x + w - 0.9, y, top, z0, front, colour]);
		}
		const band = one([0xf0ede2, BLACK, YELLOW], rand);
		const mid = (y + top) / 2;
		if (labels && rand() < 0.65 && band !== colour) {
			out.push([from, x - 0.9, mid - 2, mid + 3, front - 2, front + 0.4, band]);
		}
	}
	return out;
}

function parts(kind: Boxed, variant: number): Part[] {
	const rand = dice(31 + 17 * variant);
	switch (kind) {
		case "sofa":
			return [
				...legs(0.12, 0.06, WOOD_DARK),
				[0, 1, 0.12, 0.5, 0, 1, CLOTH_DARK],
				[0, 1, 0.5, 1, 0, 0.26, CLOTH_DARK],
				[0, 0.1, 0.12, 0.76, 0, 1, CLOTH],
				[0.9, 1, 0.12, 0.76, 0, 1, CLOTH],
				[0.11, 0.495, 0.5, 0.64, 0.27, 0.97, CLOTH],
				[0.505, 0.89, 0.5, 0.64, 0.27, 0.97, CLOTH],
				[0.12, 0.49, 0.64, 0.95, 0.26, 0.38, CLOTH],
				[0.51, 0.88, 0.64, 0.95, 0.26, 0.38, CLOTH],
			];
		case "bed":
			return [
				[0, 1, 0, 1.5, 0, 0.04, WOOD_DARK],
				[0, 1, 0.12, 0.45, 0.04, 1, WOOD],
				...legs(0.12, 0.05, WOOD_DARK, 0.01),
				[0.03, 0.97, 0.45, 0.78, 0.05, 0.99, WHITE],
				[0.01, 0.99, 0.5, 0.84, 0.36, 1, CLOTH],
				[0.1, 0.48, 0.78, 0.96, 0.07, 0.25, WHITE],
				[0.52, 0.9, 0.78, 0.96, 0.07, 0.25, WHITE],
			];
		case "table":
			return [[0, 1, 0.92, 1, 0, 1, WOOD_PALE], [0.04, 0.96, 0.82, 0.92, 0.06, 0.94, WOOD], ...legs(0.92, 0.07, WOOD)];
		case "shelf": {
			const out: Part[] = [
				[0, 0.05, 0, 1, 0, 1, WOOD],
				[0.95, 1, 0, 1, 0, 1, WOOD],
				[0.05, 0.95, 0, 1, 0, 0.08, WOOD_DARK],
				[0, 1, 0.975, 1, 0, 1, WOOD],
			];
			for (let row = 0; row < 5; row++) {
				const y = row * 0.195;
				out.push([0.05, 0.95, y, y + 0.025, 0.08, 1, WOOD]);
				// A row of books, in blocks of a few of one colour, with a gap somewhere along it.
				let x = 0.07;
				while (x < 0.9) {
					const w = 0.06 + rand() * 0.14;
					const h = 0.1 + rand() * 0.05;
					const gap = rand() < 0.18;
					if (!gap && x + w <= 0.93) {
						out.push([x, x + w, y + 0.025, y + 0.025 + h, 0.2, 0.86, one(BOOKS, rand)]);
					}
					x += w + 0.008;
				}
			}
			return out;
		}
		case "fridge":
			return [
				[0, 1, 0.02, 1, 0, 0.94, WHITE],
				[0.01, 0.99, 0.03, 0.6, 0.94, 1, WHITE],
				[0.01, 0.99, 0.62, 0.99, 0.94, 1, WHITE],
				[0.84, 0.89, 0.66, 0.9, 1, 1.07, STEEL],
				[0.84, 0.89, 0.34, 0.57, 1, 1.07, STEEL],
				[0.05, 0.95, 0, 0.02, 0.05, 0.9, STEEL],
			];
		case "counter":
			return [
				[0, 1, 0.08, 0.94, 0, 0.94, 0xd9d2c2],
				[0.02, 0.98, 0, 0.08, 0.02, 0.86, STEEL],
				[0, 1, 0.94, 1, 0, 1, 0x3a3c40],
				[0.02, 0.325, 0.12, 0.9, 0.94, 0.97, 0xc4bcaa],
				[0.345, 0.655, 0.12, 0.9, 0.94, 0.97, 0xc4bcaa],
				[0.675, 0.98, 0.12, 0.9, 0.94, 0.97, 0xc4bcaa],
				[0.27, 0.3, 0.6, 0.78, 0.97, 1.03, STEEL],
				[0.6, 0.63, 0.6, 0.78, 0.97, 1.03, STEEL],
				[0.93, 0.96, 0.6, 0.78, 0.97, 1.03, STEEL],
			];
		case "chair":
			return [
				...legs(0.48, 0.09, WOOD, 0.02),
				[0, 1, 0.48, 0.55, 0, 1, CLOTH],
				[0.02, 0.11, 0.55, 1, 0.02, 0.11, WOOD],
				[0.89, 0.98, 0.55, 1, 0.02, 0.11, WOOD],
				[0.02, 0.98, 0.88, 1, 0.02, 0.1, WOOD],
				[0.11, 0.89, 0.64, 0.8, 0.03, 0.09, CLOTH],
			];
		case "door": {
			if (variant === STREET_DOOR.tint) {
				return [
					[0, 1, 0, 1, 0, 1, CLOTH],
					[0.12, 0.88, 0.56, 0.93, -0.12, 1.12, CLOTH_DARK],
					[0.12, 0.88, 0.07, 0.48, -0.12, 1.12, CLOTH_DARK],
					[0.86, 0.93, 0.49, 0.53, -0.7, 1.7, BRASS],
				];
			}
			// (Between two rooms: with a frame round it that fills the doorway to a hair, as deep as the wall and a hair more.)
			const { doorWidth, doorHeight, partition } = INTERIOR;
			const [side, over] = [50 * doorWidth - 0.3, 100 * doorHeight - 0.3];
			const [back, front] = [4 - 50 * partition - 0.4, 4 + 50 * partition + 0.4];
			return cm(kind, [
				[0, 110, 0, 210, 0, 8, CLOTH],
				[13, 97, 118, 193, -1, 9, CLOTH_DARK],
				[13, 97, 14, 100, -1, 9, CLOTH_DARK],
				[95, 102, 100, 108, -6, 14, BRASS],
				[55 - side, 0, 0, over, back, front, WHITE, 0],
				[110, 55 + side, 0, over, back, front, WHITE, 0],
				[0, 110, 210, over, back, front, WHITE, 0],
			]);
		}
		case "transom":
			// (A frame, a bar down the middle over where the two leaves meet, and the glass set back in it.)
			return [
				[0, 1, 0, 0.12, 0, 1, CLOTH],
				[0, 1, 0.9, 1, 0, 1, CLOTH],
				[0, 0.045, 0.12, 0.9, 0, 1, CLOTH],
				[0.955, 1, 0.12, 0.9, 0, 1, CLOTH],
				[0.48, 0.52, 0.12, 0.9, 0.05, 0.95, CLOTH],
				[0.045, 0.955, 0.12, 0.9, 0.35, 0.65, PANE],
			];
		case "bench": {
			// (Slats on three steel feet.)
			const slats: Part[] = [0.04, 0.36, 0.68].map((z) => [0, 1, 0.9, 1, z, z + 0.28, WOOD]);
			const feet: Part[] = [0.06, 0.485, 0.91].map((x) => [x, x + 0.03, 0, 0.78, 0.2, 0.8, STEEL]);
			return [...slats, ...feet, [0.04, 0.96, 0.78, 0.9, 0.4, 0.6, STEEL]];
		}
		case "rack": {
			// Tiers of magazines, stepped back as they go up, each cover its own.
			const out: Part[] = [
				[0, 0.03, 0, 1, 0, 1, WHITE],
				[0.97, 1, 0, 1, 0, 1, WHITE],
				[0.03, 0.97, 0.03, 1, 0, 0.07, CLOTH_DARK],
			];
			const tiers = 5;
			for (let tier = 0; tier < tiers; tier++) {
				const y = 0.04 + tier * 0.19;
				const z = 0.98 - tier * 0.17;
				out.push([0.03, 0.97, y, y + 0.03, 0.07, z, CLOTH_DARK]);
				const across = 4;
				for (let k = 0; k < across; k++) {
					// (Some of them sold.)
					if (rand() < 0.08) continue;
					const x = 0.045 + (k + 0.02 + 0.03 * rand()) * (0.91 / across);
					const cover = one(COVERS, rand);
					const top = y + 0.03 + 0.135 + 0.02 * rand();
					out.push([x, x + 0.205, y + 0.03, top, z - 0.1, z - 0.05, cover, 1]);
					const band = one(BANDS, rand);
					out.push([x, x + 0.205, top - 0.036, top - 0.006, z - 0.06, z - 0.043, band === cover ? PRINT : band, 0]);
				}
			}
			// (Those across the back of a stand have a bill stuck on theirs, for whoever comes up behind it.)
			if (variant >= 4) {
				const [bill, word] = variant === 4 ? [0xffe14a, PRINT] : [0xf4f1e8, 0xd8372f];
				out.push([0.14, 0.86, 0.3, 0.86, -0.02, 0, bill, 1], [0.19, 0.81, 0.7, 0.81, -0.03, -0.02, word, 0]);
				out.push([0.19, 0.81, 0.36, 0.65, -0.03, -0.02, PICTURES[variant - 4] as number, 0]);
			}
			return out;
		}
		case "stall": {
			// A low cabinet with the day's papers piled on it, their bills on its front, and the cash box at one end.
			const out: Part[] = [
				[0.01, 0.99, 0, 0.62, 0.08, 0.94, WHITE],
				[0, 1, 0.62, 0.68, 0, 1, STEEL],
				[0.05, 0.47, 0.08, 0.56, 0.94, 0.955, 0xf4f1e8, 1],
				[0.08, 0.44, 0.39, 0.5, 0.955, 0.965, 0xd8372f, 0],
				[0.08, 0.36, 0.17, 0.25, 0.955, 0.965, PRINT, 0],
				[0.53, 0.95, 0.08, 0.56, 0.94, 0.955, 0xffe14a, 1],
				[0.56, 0.92, 0.36, 0.48, 0.955, 0.965, PRINT, 0],
				[0.56, 0.8, 0.17, 0.27, 0.955, 0.965, PRINT, 0],
				[0.84, 0.97, 0.68, 0.88, 0.12, 0.6, STEEL],
			];
			const rand = dice(53 + 17 * variant);
			for (const [row, z] of [0.06, 0.53].entries()) {
				for (let k = 0; k < 5; k++) {
					if (row === 0 && k === 4) continue;
					const x = 0.015 + k * 0.197 + 0.008 * rand();
					const top = 0.71 + 0.15 * rand();
					out.push([x, x + 0.178, 0.68, top, z, z + 0.41, NEWSPRINT, 5]);
					// (Its headline, and the picture under it.)
					out.push([x + 0.012, x + 0.166, top, top + 0.006, z + 0.05, z + 0.13, PRINT, 0]);
					out.push([x + 0.012, x + 0.1, top, top + 0.006, z + 0.17, z + 0.36, one(PICTURES, rand), 0]);
				}
			}
			return out;
		}
		case "coffee":
			return cm(kind, [
				...posts(100, 50, 0, 36, 5, WOOD, 2),
				[0, 100, 36, 40, 0, 50, WOOD_PALE],
				[5, 95, 11, 13, 5, 45, WOOD],
				[16, 38, 40, 41, 12, 34, one(COVERS, rand), 1],
				[30, 50, 41, 42, 20, 40, one(COVERS, rand), 1],
			]);
		case "rug":
			// (Its border, and what's inside it, side by side: nothing lies on anything.)
			return cm(kind, [
				[0, 190, 0, 0.4, 0, 16, CLOTH_DARK],
				[0, 190, 0, 0.4, 114, 130, CLOTH_DARK],
				[0, 16, 0, 0.4, 16, 114, CLOTH_DARK],
				[174, 190, 0, 0.4, 16, 114, CLOTH_DARK],
				[16, 174, 0, 0.4, 16, 114, CLOTH],
			]);
		case "telly":
			return cm(kind, [
				[0, 140, 5, 46, 0, 40, WOOD],
				[4, 136, 0, 5, 4, 34, BLACK],
				[3, 69, 8, 43, 40, 42, WOOD_DARK],
				[71, 137, 8, 43, 40, 42, WOOD_DARK],
				[52, 88, 46, 48, 10, 32, BLACK],
				[12, 128, 50, 112, 17, 22, BLACK],
				[14, 126, 53, 110, 22, 22.6, PANE],
			]);
		case "lamp":
			return cm(kind, [
				[6, 32, 0, 3, 6, 32, BRASS],
				[18, 20, 3, 128, 18, 20, BRASS],
				[0, 38, 126, 158, 0, 38, CREAM],
			]);
		case "plant": {
			// (One with stiff leaves that stand straight up out of the pot, the tallest in the middle.)
			const out: Part[] = [
				[5, 35, 0, 28, 5, 35, POT],
				[3, 37, 28, 34, 3, 37, POT],
				[6, 34, 34, 34.6, 6, 34, WOOD_DARK],
			];
			for (let k = 0; k < 11; k++) {
				const [across, deep] = [rand() - 0.5, rand() - 0.5];
				const top = 34.6 + 84 * (1 - 0.75 * Math.hypot(across, deep)) * (0.75 + 0.25 * rand());
				const [x, z] = [20 + 26 * across, 20 + 26 * deep];
				const [w, d] = rand() < 0.5 ? [2.6, 0.7] : [0.7, 2.6];
				out.push([x - w, x + w, 34.6, top, z - d, z + d, k % 2 === 0 ? LEAF : LEAF_DARK]);
			}
			return cm(kind, out);
		}
		case "bedside":
			return cm(kind, [
				[0, 44, 0, 48, 0, 36, WOOD],
				[3, 41, 27, 44, 36, 37.5, WOOD_DARK],
				[19, 25, 34, 37, 37.5, 39, BRASS],
				[17, 27, 48, 64, 13, 23, BRASS],
				[9, 35, 64, 88, 5, 31, CREAM],
			]);
		case "wardrobe":
			return cm(kind, [
				[3, 97, 0, 8, 3, 48, WOOD_DARK],
				[0, 100, 8, 181, 0, 50, WOOD],
				[-1, 101, 181, 186, 0, 54, WOOD_DARK],
				[3, 49, 13, 176, 50, 52, WOOD_PALE],
				[51, 97, 13, 176, 50, 52, WOOD_PALE],
				[43, 46, 86, 106, 52, 54, BRASS],
				[54, 57, 86, 106, 52, 54, BRASS],
			]);
		case "sink":
			return cm(kind, [
				[2, 118, 0, 8, 2, 50, STEEL],
				[0, 120, 8, 88, 0, 56, 0xd9d2c2],
				[2, 59, 12, 84, 56, 57.5, 0xc4bcaa],
				[61, 118, 12, 84, 56, 57.5, 0xc4bcaa],
				[0, 120, 88, 92, 0, 60, 0x3a3c40],
				// (The basin and what drains into it, its tap, and the washing-up.)
				[44, 112, 92, 93, 10, 52, CHROME],
				[68, 108, 93, 93.4, 14, 48, STEEL],
				[86, 90, 92, 112, 6, 10, CHROME],
				[86, 90, 109, 112, 10, 26, CHROME],
				[8, 32, 92, 104, 16, 40, WHITE],
			]);
		case "cooker":
			return cm(kind, [
				[0, 60, 0, 88, 0, 56, WHITE],
				[3, 57, 14, 66, 56, 58, WHITE],
				[10, 50, 24, 54, 58, 58.8, PANE],
				[8, 52, 61, 64, 58, 61, CHROME],
				[0, 60, 72, 86, 56, 58.5, BLACK],
				[0, 60, 88, 91, 0, 58, BLACK],
				[0, 60, 91, 116, 0, 3, WHITE],
				[33, 55, 91, 104, 8, 28, one([RED, CHROME, BLUE], rand)],
			]);
		case "bath":
			return cm(kind, [
				[0, 165, 0, 58, 0, 6, WHITE],
				[0, 165, 0, 58, 68, 74, WHITE],
				[0, 7, 0, 58, 6, 68, WHITE],
				[158, 165, 0, 58, 6, 68, WHITE],
				[7, 158, 0, 16, 6, 68, WHITE],
				[3, 6, 58, 70, 28, 31, CHROME],
				[3, 6, 58, 70, 43, 46, CHROME],
				[3, 16, 64, 67, 35, 39, CHROME],
			]);
		case "basin":
			return cm(kind, [
				[19, 37, 0, 70, 6, 26, WHITE],
				[0, 56, 70, 86, 2, 44, WHITE],
				[7, 49, 86, 86.5, 12, 38, GREY],
				[26, 30, 86, 98, 5, 17, CHROME],
				[4, 52, 116, 178, 0, 2.5, WHITE],
				[7, 49, 119, 175, 2.5, 3, PANE],
			]);
		case "toilet":
			return cm(kind, [
				[2, 38, 40, 82, 0, 18, WHITE],
				[11, 29, 0, 28, 14, 48, WHITE],
				[4, 36, 26, 40, 12, 64, WHITE],
				[3, 37, 40, 43, 18, 66, CREAM],
				[16, 24, 82, 83, 5, 13, CHROME],
			]);
		case "reception":
			// (A bell to ring, the book to sign, and a lamp to do it by.)
			return cm(kind, [
				[2, 148, 0, 10, 2, 46, BLACK],
				[0, 150, 10, 98, 0, 50, WOOD_DARK],
				[6, 48, 18, 90, 50, 52, WOOD],
				[54, 96, 18, 90, 50, 52, WOOD],
				[102, 144, 18, 90, 50, 52, WOOD],
				[0, 150, 98, 102, 0, 56, CREAM],
				[94, 102, 102, 107, 36, 44, BRASS],
				[54, 84, 102, 104, 22, 44, WHITE, 2],
				[20, 24, 102, 115, 18, 22, BRASS],
				[11, 33, 112, 122, 13, 27, LEAF_DARK],
			]);
		case "till": {
			const out: Part[] = [
				[2, 148, 0, 8, 2, 48, STEEL],
				[0, 150, 8, 90, 0, 54, CREAM],
				[0, 150, 58, 74, 54, 55.5, one([RED, BLUE, 0x3f8a58], rand)],
				[0, 150, 90, 94, 0, 60, 0x3a3c40],
				// (The till: its drawer, its keys and its screen; and what's by it to be picked up on the way out.)
				[14, 58, 94, 105, 12, 50, BLACK],
				[18, 54, 105, 110, 26, 46, GREY],
				[20, 52, 108, 128, 16, 22, BLACK],
				[22, 50, 112, 125, 22, 22.8, LIT],
				[84, 144, 94, 97, 22, 58, WHITE],
			];
			for (let k = 0; k < 5; k++) {
				const x = 86 + k * 11.5;
				out.push([x, x + 9.5, 97, 101 + 5 * rand(), 26, 54, one(PACKS, rand)]);
			}
			return cm(kind, out);
		}
		case "goods": {
			const strip = one([RED, BLUE, 0x3f8a58, YELLOW], rand);
			const out: Part[] = [[0, 110, 0, 122, 0, 3, WHITE]];
			for (const [k, y] of [10, 46, 82].entries()) {
				const deep = 40 - 4 * k;
				out.push([0, 110, k === 0 ? 0 : y, y + 3, 3, deep, strip]);
				out.push(...stock(rand, [2, 108, y + 3, 5, deep - 3], [10, 18], [14, 28], PACKS, true));
			}
			return cm(kind, out);
		}
		case "chiller": {
			const out: Part[] = [
				[0, 90, 0, 200, 0, 4, WHITE],
				[0, 4, 0, 200, 4, 54, STEEL],
				[86, 90, 0, 200, 4, 54, STEEL],
				[4, 86, 0, 14, 4, 52, STEEL],
				[4, 86, 182, 200, 4, 54, one([BLUE, RED, 0x2f8a4a], rand)],
				[10, 80, 187, 195, 54, 54.6, WHITE],
				[43.5, 46.5, 14, 182, 51, 54, BLACK],
				[47, 49, 84, 124, 54, 57, CHROME],
			];
			for (const y of [14, 48, 82, 116, 149]) {
				if (y > 14) out.push([4, 86, y - 1.5, y, 4, 48, GREY]);
				out.push(...stock(rand, [6, 85, y, 8, 46], [7, 10], [17, 28], DRINKS, false));
			}
			return cm(kind, out);
		}
		case "cartons":
			return cm(kind, [...cartons(rand, 0, 105, 0, 2, 68, 50), ...cartons(rand, 12, 88, 50.4, 10, 60, 39)]);
		case "display": {
			// Books in piles, a card stood up behind them.
			const out: Part[] = [
				...posts(120, 80, 0, 68, 6, WOOD, 2),
				[0, 120, 68, 73, 0, 80, WOOD_PALE],
				[42, 78, 73, 106, 6, 8, CREAM, 1],
			];
			for (const z of [14, 46]) {
				for (let k = 0; k < 4; k++) {
					const x = 5 + k * 29 + 3 * rand();
					const low = 73 + 4 + 12 * rand();
					out.push([x, x + 22, 73, low, z, z + 27, one(BOOKS, rand)]);
					out.push([x + 1, x + 21, low, low + 3, z + 1.5, z + 28, one(BOOKS, rand)]);
				}
			}
			return cm(kind, out);
		}
		case "booth":
			// (By the wall: the sauces, the napkins and what there is to eat.)
			return cm(kind, [
				[20, 48, 0, 3, 38, 80, STEEL],
				[31, 37, 3, 70, 54, 64, CHROME],
				[0, 68, 70, 74, 0, 110, CHROME],
				[1.5, 66.5, 74, 76, 0, 108.5, CREAM],
				[14, 20, 76, 94, 6, 12, RED],
				[22, 28, 76, 93, 6, 12, YELLOW],
				[34, 46, 76, 89, 5, 14, CHROME],
				[50, 52, 76, 100, 4, 20, WHITE, 1],
				[8, 30, 76, 78, 40, 62, WHITE],
				[46, 54, 76, 85, 72, 80, WHITE],
			]);
		case "settle":
			return cm(kind, [
				[4, 106, 0, 14, 6, 48, BLACK],
				[0, 110, 14, 47, 0, 56, RED],
				[0, 110, 47, 100, 0, 13, RED],
				[-1, 111, 100, 108, -1, 15, CREAM],
				[-0.5, 110.5, 24, 28, 54, 56.6, CHROME],
			]);
		case "bar":
			// (Along it: the coffee, a cake under its cover, the till.)
			return cm(kind, [
				[4, 196, 0, 14, 4, 44, BLACK],
				[0, 200, 14, 98, 0, 48, RED],
				[0, 200, 30, 34, 48, 49.5, CHROME],
				[0, 200, 80, 84, 48, 49.5, CHROME],
				[0, 200, 98, 102, 0, 58, CHROME],
				[1.5, 198.5, 102, 104, 0, 56.5, CREAM],
				[12, 50, 104, 136, 6, 32, CHROME],
				[18, 32, 106, 119, 32, 43, PANE],
				[36, 46, 123, 131, 32, 33, BLACK],
				[86, 118, 104, 108, 12, 44, WHITE],
				[90, 114, 108, 119, 16, 40, 0xd98a9a],
				[152, 186, 104, 117, 8, 40, BLACK],
				[156, 182, 117, 128, 12, 18, GREY],
			]);
		case "stool":
			return cm(kind, [
				[5, 31, 0, 3, 5, 31, CHROME],
				[15.5, 20.5, 3, 66, 15.5, 20.5, CHROME],
				[1.5, 34.5, 66, 70, 1.5, 34.5, CHROME],
				[0, 36, 70, 76, 0, 36, RED],
			]);
		case "grill":
			// (Two ovens under it, a hotplate and a ring on it, and a shelf over them for what's done.)
			return cm(kind, [
				[4, 126, 0, 12, 6, 56, BLACK],
				[0, 130, 12, 88, 0, 62, CHROME],
				[5, 62, 20, 70, 62, 64, GREY],
				[68, 125, 20, 70, 62, 64, GREY],
				[12, 55, 63, 66, 64, 67, STEEL],
				[75, 118, 63, 66, 64, 67, STEEL],
				[4, 82, 88, 91, 6, 60, BLACK],
				[86, 126, 88, 92, 6, 60, STEEL],
				[92, 120, 92, 99, 14, 42, BLACK],
				[16, 28, 91, 94, 20, 32, WOOD_DARK],
				[34, 46, 91, 94, 26, 38, WOOD_DARK],
				[56, 72, 91, 92.5, 18, 34, WHITE],
				[0, 130, 88, 150, 0, 3, CHROME],
				[0, 130, 134, 137, 3, 30, CHROME],
				[14, 36, 137, 144, 6, 28, WHITE],
				[92, 112, 137, 148, 6, 26, RED],
			]);
		case "desk":
			return cm(kind, [
				[0, 140, 72, 76, 0, 70, WOOD_PALE],
				[4, 44, 0, 72, 4, 64, GREY],
				[6, 42, 49, 69, 64, 65.5, WHITE],
				[6, 42, 27, 47, 64, 65.5, WHITE],
				[6, 42, 5, 25, 64, 65.5, WHITE],
				[132, 136, 0, 72, 4, 64, GREY],
				[44, 132, 34, 72, 6, 8, GREY],
				// (The screen, on, what's typed on, and what's to be done.)
				[72, 98, 76, 78, 18, 38, BLACK],
				[82, 88, 78, 92, 26, 30, BLACK],
				[56, 114, 86, 122, 22, 26, BLACK],
				[58, 112, 89, 120, 26, 26.6, LIT],
				[64, 106, 76, 78, 46, 60, BLACK],
				[8, 30, 76, 79 + 8 * rand(), 28, 58, WHITE, 4],
				[36, 44, 76, 86, 20, 28, one([RED, BLUE, YELLOW], rand)],
			]);
		case "swivel":
			return cm(kind, [
				[3, 55, 3, 7, 26, 32, BLACK],
				[26, 32, 3, 7, 3, 55, BLACK],
				[26, 32, 7, 44, 26, 32, STEEL],
				[5, 53, 44, 52, 6, 56, CLOTH],
				[8, 50, 58, 104, 3, 10, CLOTH],
				[26, 32, 48, 66, 0, 3, BLACK],
				[1, 5, 62, 66, 12, 42, BLACK],
				[53, 57, 62, 66, 12, 42, BLACK],
			]);
		case "cabinet": {
			const out: Part[] = [[0, 92, 0, 132, 0, 53, GREY]];
			for (const x of [2, 47]) {
				for (const y of [3, 46, 89]) {
					out.push([x, x + 43, y, y + 41, 53, 54.6, WHITE], [x + 14, x + 29, y + 28, y + 31, 54.6, 56, STEEL]);
				}
			}
			return cm(kind, out);
		}
		case "teller": {
			// Panelled wood, and over it brass bars to do business through: under them there's room for a hand.
			const out: Part[] = [
				[0, 160, 0, 12, 0, 46, WOOD_DARK],
				[0, 160, 12, 98, 2, 43, WOOD],
				[7, 50, 22, 88, 43, 45, WOOD_DARK],
				[58.5, 101.5, 22, 88, 43, 45, WOOD_DARK],
				[110, 153, 22, 88, 43, 45, WOOD_DARK],
				[-1, 161, 98, 103, 0, 52, CREAM],
				[0, 160, 176, 190, 16, 34, WOOD],
				[7, 153, 119, 121.5, 23.5, 26.5, BRASS],
			];
			for (const x of [0, 76.5, 153]) out.push([x, x + 7, 103, 176, 21, 29, WOOD]);
			for (const from of [7, 83.5]) {
				for (let k = 1; k < 7; k++) {
					const x = from + (69.5 * k) / 7;
					out.push([x - 0.9, x + 0.9, 121.5, 176, 24.1, 25.9, BRASS]);
				}
			}
			return cm(kind, out);
		}
		case "safe":
			return cm(kind, [
				[6, 78, 0, 5, 6, 56, BLACK],
				[0, 84, 5, 124, 0, 62, SAFE],
				[5, 79, 11, 118, 62, 66, SAFE],
				[8, 76, 14, 115, 66, 66.8, BLACK],
				[11, 73, 17, 112, 66.8, 67.6, SAFE],
				// (The wheel, the dial, and its hinges.)
				[26, 54, 54, 57.5, 67.6, 71, CHROME],
				[38, 42, 42, 70, 67.6, 71, CHROME],
				[36, 44, 51.5, 60, 71, 72, BRASS],
				[34, 46, 84, 96, 67.6, 70, CHROME],
				[-1, 6, 24, 38, 60, 68, STEEL],
				[-1, 6, 92, 106, 60, 68, STEEL],
			]);
		case "racking": {
			const out: Part[] = [...posts(120, 52, 0, 200, 5, BLUE)];
			for (const y of [70, 136]) {
				out.push(
					[5, 115, y, y + 9, 0, 4, ORANGE],
					[5, 115, y, y + 9, 48, 52, ORANGE],
					[3, 117, y + 9, y + 11, 1, 51, WOOD_PALE],
				);
			}
			for (const [y, high] of [
				[0, 60],
				[81, 48],
				[147, 46],
			] as const) {
				out.push(...cartons(rand, 7, 113, y, 3, 48, high));
			}
			return cm(kind, out);
		}
		case "pallet":
			return cm(kind, [
				...[0, 40, 80].map((z): Part => [0, 110, 0, 8, z, z + 10, WOOD]),
				[0, 110, 8, 11, 0, 90, WOOD_PALE],
				...cartons(rand, 1, 109, 11, 1, 44, 40),
				...cartons(rand, 1, 109, 11, 46, 89, 40),
				...cartons(rand, 14, 98, 51.4, 14, 58, 34),
			]);
		case "jack":
			// (A pallet truck: its forks out in front, and what it's pulled along by.)
			return cm(kind, [
				[4, 20, 5, 11, 20, 130, YELLOW],
				[36, 52, 5, 11, 20, 130, YELLOW],
				[4, 52, 5, 42, 8, 22, YELLOW],
				[22, 34, 0, 16, 0, 16, BLACK],
				[26, 30, 40, 112, 4, 8, STEEL],
				[12, 44, 112, 122, 3, 9, BLACK],
			]);
		case "pane": {
			// What the glass stands in, top and bottom, from post to post; and in one of them, the timetable.
			const rails: Part[] = [
				[-0.018, 1.018, 0.035, 0.06, 0.36, 0.64, WHITE],
				[-0.018, 1.018, 0.965, 0.99, 0.36, 0.64, WHITE],
			];
			if (variant === 0) return rails;
			const lines: Part[] = [0.535, 0.56, 0.585, 0.61, 0.66].map((y, k) => {
				return [0.33, k === 4 ? 0.5 : 0.63, y, y + 0.01, 0.395, 0.605, 0x6d7276, 0];
			});
			return [
				...rails,
				[0.3, 0.66, 0.505, 0.755, 0.42, 0.58, WHITE],
				[0.312, 0.648, 0.512, 0.748, 0.405, 0.595, 0xf4f1e8, 0],
				[0.312, 0.648, 0.695, 0.748, 0.4, 0.6, 0x2f6fb0, 0],
				...lines,
			];
		}
		case "awning": {
			// Canvas from under its rail down to the bar in front, and a valance hanging from that; its stripes sewn on, a
			// little longer than the rest of it.
			const { cloth, other, stripes } = CANVAS[variant % CANVAS.length] as (typeof CANVAS)[number];
			const out: Part[] = [
				[0, 150, 66, 72, 0, 5, STEEL],
				[0, 150, 16, 19, 88, 91, STEEL],
				[1, 4, 16, 18.5, 0, 90, STEEL],
				[146, 149, 16, 18.5, 0, 90, STEEL],
				[0, 150, 70, 71.2, 1, 93, cloth, undefined, 51],
				[0, 150, 3, 20, 92, 93.2, cloth],
			];
			if (stripes === 0) out.push([0, 150, 2, 5.5, 91.4, 93.8, other]);
			const band = 150 / (2 * stripes + 1);
			for (let k = 0; k < stripes; k++) {
				const x = band * (2 * k + 1);
				out.push([x, x + band, 69.4, 71.8, 1.2, 93.2, other, undefined, 51], [x, x + band, 0, 20, 91.4, 93.8, other]);
			}
			return cm(kind, out);
		}
		case "aircon": {
			const casing = CASINGS[variant % CASINGS.length] as number;
			const louvres = [13, 21, 29, 37].map((y): Part => [5, 47, y, y + 4, 38.6, 40.4, casing]);
			return cm(kind, [
				[0, 78, 5, 50, 0, 39, casing],
				[4, 48, 9, 46, 38, 39.6, BLACK],
				...louvres,
				[52, 74, 9, 46, 38, 39.8, ZINC_DARK],
				[55, 71, 33, 42, 39, 40.6, BLACK],
				[9, 13, 0, 5, 0, 36, STEEL],
				[65, 69, 0, 5, 0, 36, STEEL],
			]);
		}
		case "pipe": {
			// (Its foot turns out over the pavement; at its head is the box the gutter runs into.)
			const out: Part[] = [
				[2.5, 10.5, 0, 300, 3, 11, IRON],
				[1, 12, 287, 299, 1.5, 12.5, IRON],
				[0, 13, 146, 152, 0, 5, IRON],
			];
			if (variant === 0) out.push([2.5, 10.5, 0, 12, 7, 17, IRON, undefined, 7]);
			if (variant === 2) out.push([-6, 19, 278, 300, 0, 17, IRON], [-3, 16, 268, 278, 1, 14, IRON]);
			return cm(kind, out);
		}
		case "fan": {
			// Plant: louvres back and front, and a fan in the top of it.
			const louvres = [20, 32, 44, 56].flatMap((y): Part[] => [
				[7, 123, y, y + 6, 88, 90.8, ZINC],
				[7, 123, y, y + 6, -0.8, 2, ZINC],
			]);
			return cm(kind, [
				[4, 126, 0, 9, 8, 18, STEEL],
				[4, 126, 0, 9, 72, 82, STEEL],
				[0, 130, 9, 76, 0, 90, ZINC],
				[5, 125, 14, 70, -0.4, 90.4, BLACK],
				...louvres,
				[22, 108, 76, 85, 6, 84, ZINC_DARK],
				[28, 102, 84, 85.6, 12, 78, BLACK],
				[28, 102, 85, 86, 43, 47, ZINC],
				[63, 67, 85, 86.4, 12, 78, ZINC],
			]);
		}
		case "vent":
			return cm(kind, [
				[3, 43, 0, 4, 3, 43, ZINC_DARK],
				[13, 33, 4, 54, 13, 33, ZINC],
				[1, 45, 52, 61, 1, 45, ZINC],
				[8, 38, 61, 72, 8, 38, ZINC],
			]);
		case "flue":
			return cm(kind, [
				[4, 46, 0, 9, 4, 46, ZINC_DARK],
				[13, 37, 9, 152, 13, 37, CHROME],
				[11.5, 38.5, 48, 53, 11.5, 38.5, ZINC_DARK],
				[11.5, 38.5, 100, 105, 11.5, 38.5, ZINC_DARK],
				[15, 35, 152, 161, 23, 27, BLACK],
				[6, 44, 161, 165, 6, 44, ZINC],
				[14, 36, 165, 170, 14, 36, ZINC],
			]);
		case "tank": {
			// A water tank of staves and hoops, under a hat, on a frame of steel. (Its wreck's lies folded under it.)
			const wreck = variant === WRECKED;
			const at = wreck ? 16 : 97;
			const out: Part[] = [
				...posts(190, 190, 0, at - 9, 9, STEEL, 16),
				[12, 178, at - 9, at, 22, 32, STEEL],
				[12, 178, at - 9, at, 158, 168, STEEL],
				[14, 176, at * 0.42, at * 0.42 + 5, 18, 23, STEEL],
				[14, 176, at * 0.42, at * 0.42 + 5, 167, 172, STEEL],
				...drum(95, 172, at, at + 158, WOOD),
				...drum(95, 175, at + 26, at + 31, STEEL),
				...drum(95, 175, at + 76, at + 81, STEEL),
				...drum(95, 175, at + 126, at + 131, STEEL),
				...drum(95, 184, at + 158, at + 168, WOOD_DARK),
				...drum(95, 128, at + 168, at + 178, WOOD_DARK),
				...drum(95, 66, at + 178, at + 187, WOOD_DARK),
			];
			return cm(kind, out).map(([x0, x1, y0, y1, ...rest]) => {
				const k = wreck ? 1 / OUTSIDE.tank.wreck[1] : 1;
				return [x0, x1, y0 * k, y1 * k, ...rest] as const;
			});
		}
		case "aerial": {
			const rods = [12, 31, 50, 69, 88, 107].map((x, k): Part => [x, x + 2, 187, 189, 6 - k, 44 + k, CHROME]);
			return cm(kind, [
				[48, 72, 0, 4, 13, 37, STEEL],
				[58.5, 61.5, 4, 220, 23.5, 26.5, ZINC],
				[8, 112, 189, 191.5, 24, 26.5, CHROME],
				...rods,
				[36, 84, 212, 214, 24, 26, CHROME],
			]);
		}
		case "hatch":
			return cm(kind, [
				[0, 94, 0, 195, 0, 4, STEEL],
				[7, 87, 1, 188, 3, 6, IRON],
				[76, 80, 92, 108, 6, 7, CHROME],
			]);
	}
}

/** The way a kind that has one of its own for it is drawn once it's off its building. */
const WRECKED = 99;

/** One box of a fitting: where it goes in the fitting's unit box (about the origin), its colour, and what it's made of. */
export interface FittingPart {
	place: THREE.Matrix4;
	color: THREE.Color;
	made: Stuff;
	/**
	 * What doesn't go with it when it's knocked: paper, so many sheets of it flying off, or with none, what's printed on
	 * them (or a door's frame). Null: it's part of it.
	 */
	sheets: number | null;
}

/**
 * What a box of a fitting is made of, by its colour: wood, cloth (a door's panels are painted wood), steel, brass and
 * chrome, glass, card (cloth will do for it, and leaves); and the rest of anything enamelled, laminated or plastic,
 * paint.
 */
function madeOf(kind: Boxed, hex: number): Stuff {
	const always = MADE.get(hex);
	if (always) return always;
	if (kind === "door" || kind === "transom") return "wood";
	return SOFT.has(kind) ? "cloth" : "paint";
}
const MADE: ReadonlyMap<number, Stuff> = new Map<number, Stuff>([
	...[WOOD, WOOD_DARK, WOOD_PALE].map((c) => [c, "wood"] as const),
	...[STEEL, BRASS, CHROME].map((c) => [c, "metal"] as const),
	[PANE, "glass"],
	...[BLACK, POT].map((c) => [c, "paint"] as const),
	...[CARD, CARD_DARK, TAPE, LEAF, LEAF_DARK].map((c) => [c, "cloth"] as const),
]);
/** What's cloth where nothing says otherwise (books are bound in it). */
const SOFT: ReadonlySet<Boxed> = new Set([
	"sofa",
	"rug",
	"lamp",
	"bed",
	"bedside",
	"chair",
	"shelf",
	"display",
	"swivel",
	"awning",
]);

const UP = new THREE.Vector3(0, 1, 0);
const made = new Map<string, readonly FittingPart[]>();

/**
 * The boxes a fitting is made of. They are drawn as so many plain boxes,
 * each in its own colour (`CityView`), and not as a model of the fitting's
 * own: plain boxes are what rubble is drawn with, so furniture needs no
 * shader program of its own. (`variant`: which of the ways it comes, if it
 * does: see `fittingParts`.)
 */
export function furnitureParts(kind: Boxed, variant = 0): readonly FittingPart[] {
	const key = `${kind}:${variant}`;
	let list = made.get(key);
	if (!list) {
		list = parts(kind, variant).map(([x0, x1, y0, y1, z0, z1, hex, sheets, drop = 0, turn = 0]) => {
			const place = new THREE.Matrix4().compose(
				new THREE.Vector3((x0 + x1) / 2 - 0.5, (y0 + y1 - drop) / 2 - 0.5, (z0 + z1) / 2 - 0.5),
				new THREE.Quaternion().setFromAxisAngle(UP, turn),
				new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0),
			);
			// (Sloping: sheared, so its ends stay upright.)
			place.elements[9] = -drop;
			return {
				place,
				// (Print is bright, or it doesn't read as print.)
				color: new THREE.Color(sheets === undefined ? tone(hex) : look().shading === "pbr" ? muted(hex, 0.8) : hex),
				made: madeOf(kind, hex),
				sheets: sheets ?? null,
			};
		});
		made.set(key, list);
	}
	return list;
}

/** The boxes a fitting of the city's is made of, or what holds a sheet of glass (a shelter's has the timetable). */
export function fittingParts(def: Readonly<ChunkDef>): readonly FittingPart[] {
	if (def.pane) return furnitureParts("pane", def.tint);
	if (!def.fitting) return [];
	// (A door is one on the street, or one between two rooms, in its frame.)
	const street = def.tint === STREET_DOOR.tint;
	const own = STOCKED.has(def.fitting) || street || def.outside !== undefined;
	return furnitureParts(def.fitting, own ? def.tint : 0);
}

/**
 * The same boxes, one for one, as they lie in it once it's off its building, filling the wreck of it (`OUTSIDE.wreck`):
 * squashed as it is, or with a way of its own.
 */
export function wreckParts(def: Readonly<ChunkDef>): readonly FittingPart[] {
	return def.fitting === "tank" ? furnitureParts("tank", WRECKED) : fittingParts(def);
}

/** The colours what's in a room comes in (`ChunkDef.tint`: `FITTING_WAYS` of them). */
const FITTING_TINTS = [0xcbb89c, 0x8ea3b6, 0xb5665a, 0x7f9a7a, 0x9a8a78, 0x6f7f96, 0xa88a4e, 0x8a6a72] as const;
/** The paint on each building's street door (and on the frame of the window over it), by its name: no two alike. */
export const STREET_DOORS: Readonly<Record<string, number>> = {
	"Corner shop": 0x35455c,
	Apartments: 0x33503f,
	Offices: 0x4a5157,
	Warehouse: 0x8a6a2f,
	Kiosk: 0x2f6a5a,
	Bank: 0x5a3f2a,
	"Bank wing": 0x3f4a3a,
	Diner: 0x9a3434,
	"Petrol station": 0x37597f,
	Hotel: 0x5c2436,
	Bookshop: 0xa89a78,
};
/** The colour of a fitting's tint (`ChunkDef.tint`), as the look in use has it: a street door's is its building's own. */
export function fittingTint(i: number, building: string): number {
	if (i === STREET_DOOR.tint) return tone(STREET_DOORS[building] ?? 0x33503f);
	return tone(FITTING_TINTS[i % FITTING_WAYS] as number);
}

/** The colour a part is drawn in (into `out`), on a fitting of this tint: metal, glass and paper are as they are. */
export function partColour(part: FittingPart, tint: number, out: THREE.Color): THREE.Color {
	if (part.made === "metal" || part.made === "glass" || part.sheets !== null) return out.copy(part.color);
	return out.setHex(tint).multiply(part.color);
}

/** Which fittings take a tint: the rest are as they're made. (A stand's take its paint: see `CityView`.) */
export const TINTED: ReadonlySet<FittingKind> = new Set(["door", "transom", "sofa", "rug", "bed", "chair", "swivel"]);
