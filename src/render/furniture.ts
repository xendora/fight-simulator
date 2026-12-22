import * as THREE from "three/webgpu";
import { type FittingKind, STREET_DOOR } from "../content/city";
import { look, muted } from "./look";
import type { Stuff } from "./rubble";

/**
 * What is in a building's rooms, to look at: a sofa, a bed, a table, shelves
 * of books, a fridge, a counter, a chair, a door (and the window over a tall
 * street door). Each is a handful of boxes, each box a colour, and fills a
 * unit box (so the same shape is drawn at whatever size its fitting is): its
 * width along x, its back at −z (against the wall) and its front at +z.
 *
 * Parts in a pale colour take the tint of the one drawn (the cloth of a
 * sofa, the paint on a door); wood is dark enough that it hardly shows on it,
 * and metal and glass take none (`partColour`).
 *
 * In the gritty look every colour is muted (`muted`), a little more than
 * most: worn rooms, not a catalogue.
 */

/** A colour of the furniture's, as the look in use has it. */
function tone(hex: number): number {
	return look().shading === "pbr" ? muted(hex, 1.2) : hex;
}

type Part = readonly [x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, color: number];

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
const BOOKS = [0xa8433a, 0x3f6a8f, 0xd9b44a, 0x4f7d55, 0x7a4f8a, 0xd8d2c2, 0x2f3a4a, 0xb8703a];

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

function parts(kind: FittingKind): Part[] {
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
			const rand = dice(7);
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
						out.push([
							x,
							x + w,
							y + 0.025,
							y + 0.025 + h,
							0.2,
							0.86,
							BOOKS[Math.floor(rand() * BOOKS.length)] as number,
						]);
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
		case "door":
			return [
				[0, 1, 0, 1, 0, 1, CLOTH],
				[0.12, 0.88, 0.56, 0.93, -0.12, 1.12, CLOTH_DARK],
				[0.12, 0.88, 0.07, 0.48, -0.12, 1.12, CLOTH_DARK],
				[0.86, 0.93, 0.49, 0.53, -0.7, 1.7, BRASS],
			];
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
	}
}

/** One box of a fitting: where it goes in the fitting's unit box (about the origin), its colour, and what it's made of. */
export interface FittingPart {
	place: THREE.Matrix4;
	color: THREE.Color;
	made: Stuff;
}

/** What a box of a fitting is made of, by its colour: wood, cloth (a door's panels are painted wood), steel and brass, glass, enamel. */
function madeOf(kind: FittingKind, hex: number): Stuff {
	if (hex === WOOD || hex === WOOD_DARK || hex === WOOD_PALE) return "wood";
	if (hex === STEEL || hex === BRASS) return "metal";
	if (hex === PANE) return "glass";
	if (kind === "door" || kind === "transom") return "wood";
	if (kind === "fridge" || kind === "counter") return "paint";
	return "cloth";
}

const made = new Map<FittingKind, readonly FittingPart[]>();

/**
 * The boxes a fitting is made of. They are drawn as so many plain boxes,
 * each in its own colour (`CityView`), and not as a model of the fitting's
 * own: plain boxes are what rubble is drawn with, so furniture needs no
 * shader program of its own.
 */
export function furnitureParts(kind: FittingKind): readonly FittingPart[] {
	let list = made.get(kind);
	if (!list) {
		list = parts(kind).map(([x0, x1, y0, y1, z0, z1, hex]) => ({
			place: new THREE.Matrix4().compose(
				new THREE.Vector3((x0 + x1) / 2 - 0.5, (y0 + y1) / 2 - 0.5, (z0 + z1) / 2 - 0.5),
				new THREE.Quaternion(),
				new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0),
			),
			color: new THREE.Color(tone(hex)),
			made: madeOf(kind, hex),
		}));
		made.set(kind, list);
	}
	return list;
}

/** The colours what's in a room comes in (`ChunkDef.tint`). */
const FITTING_TINTS = [0xcbb89c, 0x8ea3b6, 0xb5665a, 0x7f9a7a] as const;
/** The paint on each building's street door (and on the frame of the window over it), by its name: no two alike. */
export const STREET_DOORS: Readonly<Record<string, number>> = {
	"Corner shop": 0x35455c,
	Apartments: 0x33503f,
	Offices: 0x4a5157,
	Warehouse: 0x8a6a2f,
	Kiosk: 0x2f6a5a,
	Bank: 0x5a3f2a,
	Diner: 0x9a3434,
	"Petrol station": 0x37597f,
	Hotel: 0x5c2436,
	Bookshop: 0xa89a78,
};
/** The colour of a fitting's tint (`ChunkDef.tint`), as the look in use has it: a street door's is its building's own. */
export function fittingTint(i: number, building: string): number {
	if (i === STREET_DOOR.tint) return tone(STREET_DOORS[building] ?? 0x33503f);
	return tone(FITTING_TINTS[i] ?? (FITTING_TINTS[0] as number));
}

/** The colour a part is drawn in (into `out`), on a fitting of this tint: metal and glass are as they are. */
export function partColour(part: FittingPart, tint: number, out: THREE.Color): THREE.Color {
	if (part.made === "metal" || part.made === "glass") return out.copy(part.color);
	return out.setHex(tint).multiply(part.color);
}

/** Which fittings take a tint: the rest are as they're made. */
export const TINTED: Record<FittingKind, boolean> = {
	sofa: true,
	bed: true,
	chair: true,
	door: true,
	transom: true,
	table: false,
	shelf: false,
	fridge: false,
	counter: false,
};
