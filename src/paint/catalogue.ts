import { cityArena } from "../content/city";
import type { Emblem } from "../content/fighters";
import { GEAR_NAMES, gearPainting } from "../content/gear";
import { SUITS } from "../content/suits";
import { paintBody, paintGear } from "./body/make";
import { paintWallDetail, paintWallFracture } from "./concrete";
import { paintFabrics } from "./fabrics";
import { paintInsets } from "./insets";
import { paintPattern, patternPainting } from "./patterns";
import type { Picture } from "./picture";
import { paintRubble } from "./rubble";
import { paintMask } from "./street";
import { paintGrime, paintSuitCloth, paintWounds } from "./suits";
import { paintSurface, SURFACE_KINDS } from "./surfaces";
import { paintWalls, SHEETS, type Sheeted } from "./walls";

/** Something to be painted, by name; and does it take a canvas? */
export interface Painting {
	paint: () => Picture[];
	canvas?: true;
}

const PALETTES = Object.keys(SHEETS) as Sheeted[];

/** All that can be painted away from the page, by the name the views ask for it by (see easel.ts). */
export const CATALOGUE: ReadonlyMap<string, Painting> = new Map<string, Painting>([
	...SURFACE_KINDS.map((kind): [string, Painting] => [`surface ${kind}`, { paint: () => paintSurface(kind) }]),
	...SURFACE_KINDS.map((kind): [string, Painting] => [`suit ${kind}`, { paint: () => paintSuitCloth(kind) }]),
	["suit grime", { paint: paintGrime }],
	["suit wounds", { paint: paintWounds }],
	// (The comic look has one sheet for each palette; worn, each has a few.)
	...PALETTES.map((p): [string, Painting] => [`walls ${p}`, { paint: () => paintWalls(p, null), canvas: true }]),
	...PALETTES.flatMap((p) =>
		SHEETS[p].map((_, n): [string, Painting] => [`walls ${p}:${n}`, { paint: () => paintWalls(p, n), canvas: true }]),
	),
	...(["chevron", "diamond", "star"] satisfies Emblem[]).map((e): [string, Painting] => [
		`body ${e}`,
		{ paint: () => paintBody(e) },
	]),
	...GEAR_NAMES.map((name): [string, Painting] => [gearPainting(name), { paint: () => paintGear(name) }]),
	...SUITS.flatMap(({ make }): [string, Painting][] =>
		make ? [[patternPainting(make.pattern), { paint: () => paintPattern(make.pattern) }]] : [],
	),
	["rubble", { paint: paintRubble }],
	["fabrics", { paint: paintFabrics }],
	["wall detail", { paint: paintWallDetail }],
	["wall fracture", { paint: paintWallFracture }],
	["street insets", { paint: paintInsets }],
	["street mask", { paint: () => paintMask(cityArena()), canvas: true }],
]);
