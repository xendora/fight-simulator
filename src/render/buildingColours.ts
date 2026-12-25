/**
 * What each building is painted, in the look in use: which of its palette's sheets it has, its colours, and what its rooms
 * and their floors are done in.
 */

import * as THREE from "three/webgpu";
import type { BuildingUse, StructureDef } from "../content/city";
import { painted } from "../paint/easel";
import type { Picture } from "../paint/picture";
import { type Colors, GRITTY_PALETTES, PALETTES, type Palette, paintWalls, SHEETS, type Sheeted } from "../paint/walls";
import { look, muted } from "./look";
import { textureOf } from "./pictures";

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
	/** Steel: what it's painted, as the comic look has it (the gritty one mutes it). */
	paint: number;
}

const DRESS: Record<string, Partial<Dress>> = {
	"Corner shop": { sheet: 0, roof: "felt", soot: 1.1 },
	Apartments: { sheet: 1, roof: "gravel", soot: 1.2, coping: 0x8f897d },
	Warehouse: { sheet: 2, roof: "felt", soot: 1.35 },
	Diner: { sheet: 0, roof: "gravel", soot: 0.85, tint: [1.06, 1, 0.97] },
	Bookshop: { sheet: 1, roof: "felt", soot: 1 },
	Kiosk: { sheet: 0, roof: "felt", tint: [1.08, 1, 0.84], soot: 1.05 },
	"Petrol station": { sheet: 1, roof: "felt", tint: [1.12, 1.11, 1.07], soot: 0.8 },
	Newsstand: { roof: "felt", paint: 0x2c6b4c, soot: 0.8 },
	Forecourt: { sheet: 1, roof: "felt", tint: [1.12, 1.11, 1.07], soot: 0.7 },
	Bank: { sheet: 0, roof: "gravel", tint: [1.04, 1.01, 0.96], soot: 1.1, rustic: true, coping: 0xa39e93 },
	"Bank wing": { sheet: 0, roof: "felt", tint: [1.04, 1.01, 0.96], soot: 1.1, rustic: true, coping: 0xa39e93 },
	Offices: { sheet: 0, roof: "pavers", soot: 0.8 },
	Hotel: { sheet: 1, roof: "pavers", soot: 0.9 },
	"Bus shelter": { roof: "felt", paint: 0x46514f, soot: 0.6 },
};

/** A steady number in 0..1 from a name. */
export function nameRoll(name: string, salt = 0): number {
	let h = 2166136261 ^ salt;
	for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
	return ((h >>> 0) % 10007) / 10007;
}

export function dressOf(structure: StructureDef): Dress {
	const set = DRESS[structure.name] ?? {};
	const sheets = SHEETS[sheeted(structure.palette)].length;
	const roll = nameRoll(structure.name);
	return {
		sheet: Math.min(sheets - 1, set.sheet ?? Math.floor(roll * sheets)),
		tint: set.tint ?? [1, 1, 1],
		soot: set.soot ?? 0.8 + 0.5 * nameRoll(structure.name, 1),
		roof: set.roof ?? (roll < 0.5 ? "felt" : "gravel"),
		coping: set.coping ?? 0x9e998f,
		rustic: set.rustic ?? false,
		paint: set.paint ?? 0x55606a,
	};
}

/** The sheet a building is drawn with: steel has none of its own, and nothing of the one it's lent (render's) shows. */
export function sheeted(palette: Palette): Sheeted {
	return palette === "steel" ? "stucco" : palette;
}

/** Is the look in use physically based (and so worn, with relief)? */
export function pbr(): boolean {
	return look().shading === "pbr";
}

/** A palette's colours, in the look in use. */
export function paletteOf(palette: Sheeted): Colors {
	return (pbr() ? GRITTY_PALETTES : PALETTES)[palette];
}

/** A building's own colours, in the look in use: its palette's, or, if it's steel, what it's painted. */
export function coloursOf(structure: StructureDef): Colors {
	if (structure.palette !== "steel") return paletteOf(structure.palette);
	const paint = muted(dressOf(structure).paint);
	return { wall: paint, trim: paint, roof: paint };
}

/** A colour of a room (plaster, floor, skirting), in the look in use: muted in the gritty one. */
export function indoor(hex: number): number {
	return pbr() ? new THREE.Color(muted(hex, 1.2)).multiplyScalar(0.82).getHex() : hex;
}

interface Sheets {
	wall: THREE.Texture;
	windows: THREE.Texture;
	/** Their relief (in a physically based look). */
	wallRelief: THREE.Texture | null;
	windowsRelief: THREE.Texture | null;
}

const sheets = new Map<string, Sheets>();

/** A palette's wall and its windows (worn: as one of its sheets is painted), made the first time they're asked for. */
export function sheetsFor(palette: Sheeted, variant = 0): Sheets {
	const worn = pbr();
	const key = worn ? `${palette}:${variant}` : palette;
	const made = sheets.get(key);
	if (made) return made;
	const [wall, windows, wallRelief, windowsRelief] = painted(`walls ${key}`, () =>
		paintWalls(palette, worn ? variant : null),
	) as [Picture, Picture, Picture?, Picture?];
	const both: Sheets = {
		wall: textureOf(wall, { colours: true, repeats: true, anisotropy: 8 }),
		windows: textureOf(windows, { colours: true, anisotropy: 8 }),
		wallRelief: wallRelief ? textureOf(wallRelief, { repeats: true, anisotropy: 8 }) : null,
		windowsRelief: windowsRelief ? textureOf(windowsRelief, { anisotropy: 8 }) : null,
	};
	sheets.set(key, both);
	return both;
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

/** The middle of a floor's two colours: what the street's sheet has a ground storey painted, under its scuffs. */
export const floorTone = (use: BuildingUse): number =>
	new THREE.Color(FLOORS[use].a).lerp(new THREE.Color(FLOORS[use].b), 0.5).getHex();

/** What the walls of a building's rooms are painted, a storey at a time; its skirting boards, ceilings, and the concrete of its slabs. (Pass through `indoor` for the look's.) */
export const PLASTER = [0xe6dcc6, 0xc9d6cf, 0xe3cdb8, 0xd3d0dc] as const;
export const SKIRTING = 0x5b4a3c;
export const CEILING = 0xecebe4;
export const SLAB = 0x8c8a85;
