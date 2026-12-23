import type { Picture } from "./picture";
import { bakeSurface, detailBytes, normalsFromHeight, type SurfaceKind } from "./surfaces";

/** The crowd's cloth, skin and hair (see src/render/crowdMaterial.ts), all on one sheet. */

/** The fabrics, in their places on the sheet. */
export const FABRICS = [
	"cloth",
	"denim",
	"knit",
	"wool",
	"leather",
	"skin",
	"hair",
] as const satisfies readonly SurfaceKind[];
export type Fabric = (typeof FABRICS)[number];

/** The sheet: cells `CELL` texels square, each with a border `PAD` wide of itself round it; four across, two down. */
export const CELL = 224;
export const PAD = 16;
export const PITCH = CELL + 2 * PAD;
export const ACROSS = 4;
export const SHEET_W = PITCH * ACROSS;
export const SHEET_H = PITCH * Math.ceil(FABRICS.length / ACROSS);

/** The sheet's bytes: each fabric's normal map and detail map in its cell (pure, for tests). */
export function atlasBytes(
	cell = CELL,
	pad = PAD,
): { normal: Uint8Array; detail: Uint8Array; width: number; height: number } {
	const pitch = cell + 2 * pad;
	const width = pitch * ACROSS;
	const height = pitch * Math.ceil(FABRICS.length / ACROSS);
	const normal = new Uint8Array(width * height * 4);
	const detail = new Uint8Array(width * height * 4);
	for (const [k, kind] of FABRICS.entries()) {
		const f = bakeSurface(kind, cell);
		const n = normalsFromHeight(f.height, cell, f.relief);
		const d = detailBytes(f);
		const ox = (k % ACROSS) * pitch;
		const oy = Math.floor(k / ACROSS) * pitch;
		for (let y = 0; y < pitch; y++) {
			const sy = (((y - pad) % cell) + cell) % cell;
			for (let x = 0; x < pitch; x++) {
				const sx = (((x - pad) % cell) + cell) % cell;
				const from = (sy * cell + sx) * 4;
				const to = ((oy + y) * width + ox + x) * 4;
				for (let c = 0; c < 4; c++) {
					normal[to + c] = n[from + c] as number;
					detail[to + c] = d[from + c] as number;
				}
			}
		}
	}
	return { normal, detail, width, height };
}

/** The sheet: every fabric's relief, and its detail. */
export function paintFabrics(): Picture[] {
	const { normal, detail, width, height } = atlasBytes();
	return [normal, detail].map((texels) => ({ width, height, texels }));
}
