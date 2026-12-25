import { BRICK, type StructureDef } from "../content/city";
import { paletteOf } from "./buildingColours";
import { look } from "./look";
import { SET_BACK } from "./ragged";

/**
 * The windows people lean out of, open: over the shut one painted on the wall (see `facade`), the way in, dark, and its
 * sash pushed up over the pane above. All of it is flat pieces a centimetre or two off the glass, which in most walls is
 * set back in its opening (`SET_BACK`), so nothing stands out from the wall for a fighter running up it to go through.
 */
export interface OpenWindow {
	/** The chunk they lean out over, and the one its sash is pushed up over (the same one, in a window one chunk tall). */
	chunk: number;
	above: number;
	/** The middle of its sill, on the wall's outer face, and the way that faces (radians about up). */
	x: number;
	y: number;
	z: number;
	facing: number;
	/** The way in: how wide, how high, and how far back in the wall. */
	width: number;
	height: number;
	back: number;
	/** The sash's paint. */
	frame: number;
}

/** A flat piece of one: across from its middle and up from its sill (metres), its size, how far out from the wall's face (or in it: under 0), and its colour. */
export interface Piece {
	x: number;
	y: number;
	w: number;
	h: number;
	off: number;
	color: number;
}

/** The way in, and the sash's four sides. */
export const PIECES = 5;
/** How thick the sash is, seen from in front. */
const RAIL = 0.055;
/** A room, from out in the daylight. */
const INSIDE = 0x07080a;
/** Where a window is on its column of the wall, as shares of it: a wall's (`BRICK.pane`), and a glass front's, all of it but its bars. */
const PUNCHED = BRICK.pane;
const GLASS = { x0: 0.02, x1: 0.98, y0: 0.01 } as const;
/** What the frames are painted in the gritty look, by building: pale where `facade` has them pale. */
const PALE = 0xb9b5a9;
const DARK = 0x272c2e;
const PALE_FRAMES: readonly string[] = ["Apartments", "Bookshop"];

/** The window over chunk `perch` (a place in all the buildings' chunks, one after another), as it is open; null if there's none. */
export function openWindow(structures: readonly StructureDef[], perch: number): OpenWindow | null {
	let first = 0;
	for (const b of structures) {
		const c = b.chunks[perch - first];
		if (perch < first || !c) {
			first += b.chunks.length;
			continue;
		}
		if (c.kind !== "window") return null;
		const { rowHeight, band } = b.grid;
		const alongX = c.half.x < c.half.z;
		const nx = alongX ? Math.sign(c.center.x - b.center.x) : 0;
		const nz = alongX ? 0 : Math.sign(c.center.z - b.center.z);
		const across = 2 * (alongX ? c.half.z : c.half.x);
		const tall = band * rowHeight;
		const glass = b.palette === "glass";
		// (Up to the bar across it: the middle of a wall's window, a pane of a glass front.)
		const panes = Math.max(2, Math.round(tall / 1));
		const foot = (glass ? GLASS.y0 : PUNCHED.y0) * tall;
		const meets = glass ? tall / panes : tall / 2;
		const { x0, x1 } = glass ? GLASS : PUNCHED;
		const y = c.center.y - c.half.y + foot;
		const height = meets - foot;
		// Whatever's behind the middle of the sash, pushed up.
		const up = y + height * 1.5;
		const above = b.chunks.findIndex(
			(o) =>
				Math.abs(o.center.x - c.center.x) < 0.01 &&
				Math.abs(o.center.z - c.center.z) < 0.01 &&
				Math.abs(o.center.y - up) <= o.half.y + 1e-6,
		);
		return {
			chunk: perch,
			above: above < 0 ? perch : first + above,
			x: c.center.x + nx * c.half.x,
			y,
			z: c.center.z + nz * c.half.z,
			facing: Math.atan2(nx, nz),
			width: across * (x1 - x0),
			height,
			back: glass ? 0 : SET_BACK,
			frame: glass
				? paletteOf("glass").trim
				: look().shading !== "pbr"
					? 0x232d39
					: PALE_FRAMES.includes(b.name)
						? PALE
						: DARK,
		};
	}
	return null;
}

/** What one's drawn as: its way in, and over it the sash (its foot rail, its head, and a side each way). */
export function windowPieces(w: Readonly<OpenWindow>): Piece[] {
	const { width, height, back, frame } = w;
	const mid = height * 1.5;
	const bar = (x: number, y: number, wide: number, high: number): Piece => ({
		x,
		y,
		w: wide,
		h: high,
		off: 0.02 - back,
		color: frame,
	});
	return [
		{ x: 0, y: height / 2, w: width, h: height, off: 0.01 - back, color: INSIDE },
		bar(0, height + RAIL * 0.4, width, RAIL * 1.2),
		bar(0, height * 2 - RAIL / 2, width, RAIL),
		bar(-width / 2 + RAIL / 2, mid, RAIL, height),
		bar(width / 2 - RAIL / 2, mid, RAIL, height),
	];
}
