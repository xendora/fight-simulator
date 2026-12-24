import { BRICK, type ChunkDef, type StructureDef } from "../content/city";
import type { Rect } from "../sim/masonry";
import type { Vec3 } from "../sim/vec";

/**
 * What's left of a block of a building with a gap beside it. A hole is cut in
 * whole blocks, a metre across: left at that, its sides are dead straight, as
 * a hole in a cardboard box is. So a block whose neighbour has gone ends on
 * that side as what it's made of breaks. Brick comes away by the brick, and
 * leaves teeth, a course at a time; concrete, render and a glass front break
 * in jags.
 *
 * It's carved into the block and never sticks out of it: in the simulation the
 * whole block still stands there, and nothing may be drawn where nothing is
 * solid. (So it isn't carved far, either: see `BITE`.)
 *
 * The shapes are boxes, which `CityView` draws in the building's own material
 * by spare instances of its mesh, so nothing is made for them, and a wall's
 * pattern runs on over them (it's painted by where it is). A jag is a box
 * turned in the plane of the wall with a corner of it showing: where two run
 * into each other they're in the one plane and painted the same, and all
 * that's seen is the outline of both. There are two layers of them through the
 * thickness, each broken its own way, as a wall's skin and what's behind it
 * are.
 */

/** A box of what's left, turned in the plane of its wall (or slab) by so much: from along it toward up it. */
export interface Piece extends Rect {
	turn?: number;
}

/** A block's sides (bits): back and on along it, below and above it. (A slab lies flat: back and on across it.) */
export const SIDE = { back: 1, on: 2, below: 4, above: 8 } as const;
const SIDES = [SIDE.back, SIDE.on, SIDE.below, SIDE.above] as const;

type Axis = "x" | "y" | "z";

/** Which way a block lies: along it, up it (a slab: across it), and through it, the thinnest way. */
export interface Lie {
	u: Axis;
	v: Axis;
	n: Axis;
}

const FLAT: Lie = { u: "x", v: "z", n: "y" };
const ALONG_X: Lie = { u: "x", v: "y", n: "z" };
const ALONG_Z: Lie = { u: "z", v: "y", n: "x" };

export function lieOf(half: Readonly<Vec3>): Lie {
	if (half.y < half.x && half.y < half.z) return FLAT;
	return half.x > half.z ? ALONG_X : ALONG_Z;
}

/** How far a window is set back in its wall (metres). */
export const SET_BACK = 0.135;
/**
 * How thick the outer of the two layers is (a wall's skin, the finish on a floor), at most half of it: as deep as a
 * window's set back, so in a wall's skin there's a window's opening, and in what's behind it the window.
 */
export const SKIN = SET_BACK;

/**
 * How far in a break goes, at its deepest between two jags, in the skin and in what's behind it (metres); and on a
 * floor or a roof, where what's on top is what's stood on, so it hardly goes in at all.
 */
export const BITE = { skin: 0.15, behind: 0.19, top: 0.05, under: 0.16 } as const;

/** A steady pseudo-random number in 0..1. */
function steady(n: number): number {
	let h = Math.imul(n | 0, 374761393);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967295;
}

/** Numbers one after another from a seed: the same ones each time. */
function dice(seed: number): () => number {
	let n = Math.imul(seed + 1, 2654435761);
	return () => steady(n++);
}

/**
 * How much of a block may be carved away on each side (metres). All a break
 * asks for, but beside a window: there it stops short of the frame (see
 * `BRICK.pane`), and the side a window runs on over into the block above or
 * below isn't carved at all.
 */
function room(def: ChunkDef, lie: Lie, structure: StructureDef): Record<number, number> {
	const free = 0.45 * 2 * Math.min(def.half[lie.u], def.half[lie.v]);
	const all = { [SIDE.back]: free, [SIDE.on]: free, [SIDE.below]: free, [SIDE.above]: free };
	// (A glass front is panes from edge to edge: they break like the rest of it.)
	if (def.kind !== "window" || structure.palette === "glass") return all;
	const P = BRICK.pane;
	const wide = 2 * def.half[lie.u];
	const tall = 2 * def.half[lie.v] * structure.grid.band;
	const bottom = def.sill === true;
	const top = structure.grid.band === 1 || !bottom;
	return {
		[SIDE.back]: P.x0 * wide - 0.01,
		[SIDE.on]: (1 - P.x1) * wide - 0.01,
		[SIDE.below]: bottom ? P.y0 * tall - 0.01 : 0,
		[SIDE.above]: top ? (1 - P.y1) * tall - 0.01 : 0,
	};
}

/** A box in the plane of a block, in metres from its back bottom corner: its middle, half its size, how it's turned. */
interface Flat {
	u: number;
	v: number;
	hu: number;
	hv: number;
	turn: number;
}

/**
 * Whether a building's windows are set back in its walls: all but a glass front's, which are panes from edge to edge,
 * and any a single row tall, too small to have an opening. (A shelter's have no wall.)
 */
export function setsBack(structure: StructureDef): boolean {
	return structure.palette !== "glass" && structure.grid.band === 2;
}

/** The opening a window's set back in: as much of it as is in one block, in metres from the block's back bottom corner. */
export interface Opening {
	u0: number;
	u1: number;
	v0: number;
	v1: number;
}

/** The opening in a block, or null. (A window runs over two blocks, one over the other: `ChunkDef.sill` is the lower.) */
export function openingOf(def: ChunkDef, structure: StructureDef): Opening | null {
	if (def.kind !== "window" || !setsBack(structure)) return null;
	const P = BRICK.pane;
	const wide = 2 * def.half[lieOf(def.half).u];
	const tall = 2 * def.half.y;
	const under = def.sill ? 0 : tall;
	return {
		u0: P.x0 * wide,
		u1: P.x1 * wide,
		v0: Math.max(0, P.y0 * 2 * tall - under),
		v1: Math.min(tall, P.y1 * 2 * tall - under),
	};
}

/** What there is of a box round an opening: beside it, under it and over it. */
function around(b: Flat, o: Opening | null): Flat[] {
	if (!o) return [b];
	const [u0, u1, v0, v1] = [b.u - b.hu, b.u + b.hu, b.v - b.hv, b.v + b.hv];
	const [a, c] = [Math.max(u0, Math.min(u1, o.u0)), Math.max(u0, Math.min(u1, o.u1))];
	const [d, e] = [Math.max(v0, Math.min(v1, o.v0)), Math.max(v0, Math.min(v1, o.v1))];
	return (
		[
			[u0, a, v0, v1],
			[c, u1, v0, v1],
			[a, c, v0, d],
			[a, c, e, v1],
		] as const
	)
		.filter(([p, q, r, s]) => q - p > 1e-4 && s - r > 1e-4)
		.map(([p, q, r, s]) => ({ u: (p + q) / 2, v: (r + s) / 2, hu: (q - p) / 2, hv: (s - r) / 2, turn: 0 }));
}

/**
 * What's left of a block laid in brick (`Masonry.partsOf`: boxes right through it), with its window set back: cut in
 * two through its thickness, and the opening out of the outer part.
 */
export function setBack(parts: readonly Rect[], def: ChunkDef, structure: StructureDef, out: 1 | -1): readonly Piece[] {
	const opening = openingOf(def, structure);
	if (!opening) return parts;
	const lie = lieOf(def.half);
	const pieces: Piece[] = [];
	for (const r of parts) {
		const flat = {
			u: r.center[lie.u] - def.center[lie.u] + def.half[lie.u],
			v: r.center[lie.v] - def.center[lie.v] + def.half[lie.v],
			hu: r.half[lie.u],
			hv: r.half[lie.v],
			turn: 0,
		};
		for (const b of around(flat, opening)) pieces.push(inBlock(def, lie, b, out, 0, SKIN));
		pieces.push(inBlock(def, lie, flat, out, SKIN, 2 * def.half[lie.n]));
	}
	return pieces;
}

/** A box in the plane of a block where it is in the world, from so deep into the block to so deep. */
function inBlock(def: ChunkDef, lie: Lie, b: Flat, out: 1 | -1, from: number, to: number): Piece {
	const center = { x: 0, y: 0, z: 0 };
	const half = { x: 0, y: 0, z: 0 };
	center[lie.u] = def.center[lie.u] - def.half[lie.u] + b.u;
	center[lie.v] = def.center[lie.v] - def.half[lie.v] + b.v;
	center[lie.n] = def.center[lie.n] + out * (def.half[lie.n] - (from + to) / 2);
	half[lie.u] = b.hu;
	half[lie.v] = b.hv;
	half[lie.n] = (to - from) / 2;
	return b.turn === 0 ? { center, half } : { center, half, turn: b.turn };
}

/**
 * What's left of a block with nothing beside it on these sides (`open`, bits
 * of `SIDE`), as boxes. `out` is which way its outer layer is, through it. The
 * same block and sides are always the same boxes; and when another side opens
 * later, one that's open stays as it broke, but for the corner between them.
 */
export function ragged(def: ChunkDef, structure: StructureDef, open: number, out: 1 | -1, seed: number): Piece[] {
	const lie = lieOf(def.half);
	const wide = 2 * def.half[lie.u];
	const tall = 2 * def.half[lie.v];
	const thick = 2 * def.half[lie.n];
	const skin = Math.min(SKIN, thick / 2);
	const most = room(def, lie, structure);
	const brick = structure.palette === "brick" && (def.kind === "wall" || def.kind === "window");
	const pieces: Piece[] = [];
	for (const layer of [0, 1]) {
		const [from, to] = layer === 0 ? [0, skin] : [skin, thick];
		// (A window's set back behind the first of them.)
		const opening = layer === 0 ? openingOf(def, structure) : null;
		const bite = lie.n === "y" ? (layer === 0 ? BITE.top : BITE.under) : layer === 0 ? BITE.skin : BITE.behind;
		const boxes = brick
			? toothed(open, most, wide, tall, opening, seed * 2 + layer)
			: jagged(open, most, wide, tall, bite, opening, seed * 2 + layer);
		for (const b of boxes) pieces.push(inBlock(def, lie, b, out, from, to));
	}
	return pieces;
}

/** How far a jag may lean from square with the edge it's on (radians, least and most). */
const LEAN = [0.12, 0.75] as const;
/** How far along an edge a jag runs, more or less (metres), and the least and most of that one may be. */
const JAG = { each: 0.25, least: 0.4, most: 1.8 } as const;

/**
 * One layer of a block that breaks in jags: the middle of it, short of every
 * open side, and along each of those a row of boxes, big and small, leaning
 * this way and that, each with one corner out near where the edge was.
 */
function jagged(
	open: number,
	most: Record<number, number>,
	wide: number,
	tall: number,
	bite: number,
	opening: Opening | null,
	seed: number,
): Flat[] {
	const inset = (side: number) => (open & side ? Math.min(bite, 0.5 * (most[side] as number)) : 0);
	const [u0, u1] = [inset(SIDE.back), wide - inset(SIDE.on)];
	const [v0, v1] = [inset(SIDE.below), tall - inset(SIDE.above)];
	const middle = { u: (u0 + u1) / 2, v: (v0 + v1) / 2, hu: (u1 - u0) / 2, hv: (v1 - v0) / 2, turn: 0 };
	const boxes = around(middle, opening);
	for (const [n, side] of SIDES.entries()) {
		const back = inset(side);
		if (back < 0.02) continue;
		const roll = dice(seed * 4 + n);
		const upright = side === SIDE.back || side === SIDE.on;
		const length = upright ? tall : wide;
		// (Where the next side round is open too, the corner between them is bitten off.)
		const [before, after] = upright ? [SIDE.below, SIDE.above] : [SIDE.back, SIDE.on];
		const from = open & before ? 0.6 * inset(before) : 0;
		const to = length - (open & after ? 0.6 * inset(after) : 0);
		const count = Math.max(3, Math.round(length / JAG.each));
		const shares = Array.from({ length: count }, () => JAG.least + (JAG.most - JAG.least) * roll());
		const all = shares.reduce((a, b) => a + b);
		let done = 0;
		for (const share of shares) {
			// (Its own stretch of the edge, the same whether the next side round is open or not.)
			const own = (length * share) / all;
			const middle = (length * done) / all + own / 2;
			done += share;
			const lean = LEAN[0] + (LEAN[1] - LEAN[0]) * roll();
			const sin = Math.sin(lean);
			const cos = Math.cos(lean);
			// How far in its corner is; how deep it is, so there's no gap behind it; and how long, by what there's room for.
			const tip = back * 0.75 * roll() ** 1.5;
			const deep = (back - tip) / (2 * cos) + 0.008;
			const wants = own * (0.55 + 0.35 * roll());
			const long = Math.min(wants, ((most[side] as number) - tip - 2 * deep * cos) / (2 * sin));
			const reach = long * cos + deep * sin;
			const s = Math.max(from + reach, Math.min(to - reach, middle));
			const d = tip + long * sin + deep * cos;
			const way = roll() < 0.5 ? 1 : -1;
			if (long <= 0.01 || to - from < 2 * reach) continue;
			if (side === SIDE.back) boxes.push({ u: d, v: s, hu: deep, hv: long, turn: -way * lean });
			else if (side === SIDE.on) boxes.push({ u: wide - d, v: s, hu: deep, hv: long, turn: way * lean });
			else if (side === SIDE.below) boxes.push({ u: s, v: d, hu: long, hv: deep, turn: way * lean });
			else boxes.push({ u: s, v: tall - d, hu: long, hv: deep, turn: -way * lean });
		}
	}
	return boxes;
}

const HALVES = BRICK.halves;
const COURSES = BRICK.courses;

/**
 * One layer of a block of brickwork: bricks gone from its open sides, on the
 * bond it's laid in (`BRICK`: every other course is moved along half a brick,
 * and a brick there goes on into the next block). So an upright side is left
 * in teeth, and a level one with bricks out of its last course or two.
 */
function toothed(
	open: number,
	most: Record<number, number>,
	wide: number,
	tall: number,
	opening: Opening | null,
	seed: number,
): Flat[] {
	const half = wide / HALVES;
	const course = tall / COURSES;
	// How many half bricks are gone from each end of each course.
	const ends = [SIDE.back, SIDE.on].map((side, n) => {
		if (!(open & side)) return new Array<number>(COURSES).fill(0);
		const roll = dice(seed * 4 + n);
		const least = Math.floor((most[side] as number) / half);
		const deepest = COURSES * roll();
		return Array.from({ length: COURSES }, (_, c) => {
			// (Deepest about one place, less away from it. A brick that ran on into the block that's gone went with it,
			// and one that didn't stays or goes whole; the odd one of either snapped.)
			const bite = 1.1 - Math.abs(c - deepest) / 5 + 0.9 * roll();
			const snapped = roll() < 0.14;
			const gone = c & 1 ? (bite > 1.35 ? 3 : 1) : bite > 1.1 ? 2 : 0;
			return Math.min(least, Math.max(0, snapped ? gone - 1 : gone));
		});
	}) as [number[], number[]];
	const [from, till] = ends;
	const there = Array.from({ length: COURSES }, (_, c) =>
		Array.from({ length: HALVES }, (_, h) => h >= (from[c] as number) && h < HALVES - (till[c] as number)),
	);
	// Bricks gone from the last courses: from the edge in, and only where the one between it and the edge has.
	let [low, high] = [0, COURSES];
	for (const [n, side] of [SIDE.below, SIDE.above].entries()) {
		const deep = Math.min(2, Math.floor((most[side] as number) / course));
		if (!(open & side) || deep === 0) continue;
		const roll = dice(seed * 4 + 2 + n);
		for (let k = 0; k < deep; k++) {
			const c = side === SIDE.below ? k : COURSES - 1 - k;
			const edge = side === SIDE.below ? c - 1 : c + 1;
			for (let lo = -(c & 1); lo < HALVES; lo += 2) {
				const goes = roll() < (k === 0 ? 0.6 : 0.45);
				const clear = k === 0 || [lo, lo + 1].every((h) => h < 0 || h >= HALVES || !there[edge]?.[h]);
				if (!goes || !clear) continue;
				for (const h of [lo, lo + 1]) if (h >= 0 && h < HALVES) (there[c] as boolean[])[h] = false;
			}
		}
		if (side === SIDE.below) low = deep;
		else high = COURSES - deep;
	}
	const boxes: Flat[] = [];
	const lay = (h0: number, h1: number, c0: number, c1: number) =>
		boxes.push({
			u: ((h0 + h1) / 2) * half,
			v: ((c0 + c1) / 2) * course,
			hu: ((h1 - h0) / 2) * half,
			hv: ((c1 - c0) / 2) * course,
			turn: 0,
		});
	// The courses with bricks out of the middle of them: a box for each stretch of what's there (a little of it in the
	// course behind it, so no light comes through between them).
	for (let c = 0; c < COURSES; c++) {
		if (c >= low && c < high) continue;
		const row = there[c] as boolean[];
		for (let h = 0; h < HALVES; h++) {
			if (!row[h]) continue;
			const h0 = h;
			while (h < HALVES && row[h]) h++;
			lay(h0, h, c < low ? c : c - 0.2, c < low ? c + 1.2 : c + 1);
		}
	}
	// The rest: one box as long as the shortest course, and at each end what the others have over that.
	const a = Math.max(...from.slice(low, high));
	const b = HALVES - Math.max(...till.slice(low, high));
	lay(a, b, low, high);
	boxes.push(...around(boxes.pop() as Flat, opening));
	teeth(from, a, low, high, (h, c0, c1) => lay(h, a + 0.5, c0, c1));
	teeth(till, HALVES - b, low, high, (h, c0, c1) => lay(b - 0.5, HALVES - h, c0, c1));
	return boxes;
}

/** Stretches of courses with fewer half bricks gone from their end than `level`: a box for each, then what some have over that. */
function teeth(
	gone: readonly number[],
	level: number,
	c0: number,
	c1: number,
	lay: (h: number, c0: number, c1: number) => void,
): void {
	for (let c = c0; c < c1; c++) {
		if ((gone[c] as number) >= level) continue;
		const from = c;
		let most = 0;
		while (c < c1 && (gone[c] as number) < level) most = Math.max(most, gone[c++] as number);
		lay(most, from, c);
		teeth(gone, most, from, c, lay);
	}
}

/**
 * Which blocks of a building end at which: for each of its chunks, those with
 * a side against it, and which side (so, once it goes, theirs is open there). A
 * side against nothing as it was built (a doorway, a corner, the ground) isn't
 * a break, and never becomes one. (A sheet of glass has no such sides: it only
 * stands between two posts.)
 */
export function neighbours(structure: StructureDef): { chunk: number; side: number }[][] {
	const chunks = structure.chunks;
	const near = new Map<string, number[]>();
	const cells = (c: number, h: number) => [Math.floor(c - h), Math.floor(c + h)] as const;
	for (const [i, c] of chunks.entries()) {
		if (c.kind === "fitting") continue;
		const [x0, x1] = cells(c.center.x, c.half.x);
		const [y0, y1] = cells(c.center.y, c.half.y);
		const [z0, z1] = cells(c.center.z, c.half.z);
		for (let x = x0; x <= x1; x++) {
			for (let y = y0; y <= y1; y++) {
				for (let z = z0; z <= z1; z++) {
					const key = `${x},${y},${z}`;
					const at = near.get(key);
					if (at) at.push(i);
					else near.set(key, [i]);
				}
			}
		}
	}
	const beside: { chunk: number; side: number }[][] = chunks.map(() => []);
	const p = { x: 0, y: 0, z: 0 };
	for (const [i, c] of chunks.entries()) {
		if (c.kind === "fitting" || c.kind === "column" || c.kind === "stair" || c.pane) continue;
		const lie = lieOf(c.half);
		for (const side of SIDES) {
			const across = side === SIDE.back || side === SIDE.on ? lie.u : lie.v;
			const along = across === lie.u ? lie.v : lie.u;
			const way = side === SIDE.back || side === SIDE.below ? -1 : 1;
			// (Just past it, at three places along it: a floor's panels aren't as long as a wall's blocks.)
			for (const share of [-0.7, 0, 0.7]) {
				p[lie.n] = c.center[lie.n];
				p[across] = c.center[across] + way * (c.half[across] + 0.05);
				p[along] = c.center[along] + share * c.half[along];
				const other = near.get(`${Math.floor(p.x)},${Math.floor(p.y)},${Math.floor(p.z)}`)?.find((k) => {
					const o = chunks[k] as ChunkDef;
					return (
						k !== i &&
						Math.abs(p.x - o.center.x) < o.half.x &&
						Math.abs(p.y - o.center.y) < o.half.y &&
						Math.abs(p.z - o.center.z) < o.half.z
					);
				});
				if (other === undefined) continue;
				const list = beside[other] as { chunk: number; side: number }[];
				if (!list.some((b) => b.chunk === i && b.side === side)) list.push({ chunk: i, side });
			}
		}
	}
	return beside;
}
