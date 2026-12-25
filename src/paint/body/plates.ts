import { OTHER } from "../../anim/bones";
import { add, clamp, cross, dot, len, mul, type P, sub, unit } from "../../anim/points";
import type { Field } from "./clay";
import { type Carry, carriers, type Dressed, type Paint, skyOver } from "./dress";

/**
 * Stiff things worn on top of a suit (a fin, a shield, a block on a shoulder, a collar): each a sheet laid out by hand, a
 * few rows and columns of it, with a thickness, its edges rolled over, and closed all round. (Sculpted as clay, anything as
 * thin as these takes thousands of points; laid out, a few hundred.)
 */
export interface Plate {
	name: string;
	/** What it's made of (see `STUFFS`), and its other side, if that's something else. */
	mat: string;
	back?: string;
	/** Where the middle of its thickness is, in the pose a body's made in: `u` across it and `v` along it, 0 to 1 each. Its front is where u to the right and v up are seen from. */
	at: (u: number, v: number) => P;
	/** How thick it is (metres). */
	thick: number | ((u: number, v: number) => number);
	/** How many pieces across and along (besides its edges). */
	cols: number;
	rows: number;
	/** It goes all the way round: at the end of `u` it's where it began. */
	round?: boolean;
	/** And it closes over: its far end (`v` 1) is one point, the top of a dome, and no edge. */
	dome?: boolean;
	/** How far in from its edges it's rolled over (metres). */
	edge?: number;
	carry: Carry;
	/** It's across the middle of the body: there isn't another of it on the other side. */
	one?: boolean;
	/** It lies so near them that the shadow of what's under it will do. */
	close?: boolean;
	/**
	 * How it gives way to what it comes up against (see `Gives`): together with every other one that's `with` the same
	 * (or by itself), and on each side of the body by itself, unless it's to be `both`. `much`: how much of a push each place
	 * on it takes (0 to 1), if that's not as far along it as it is, from nothing at its root to all of it at its end.
	 */
	gives?: { with?: string; both?: boolean; much?: (v: number) => number };
	/** Its colour, how rubbed it is and the rest (see `Paint`), by where on it. */
	paint?: (o: Paint, u: number, v: number, front: boolean) => void;
}

/** From one edge of it to the other (or to where it's `closed`): where its points are, and how far in from the nearest edge each is, as a share of how far it's rolled over. */
function steps(
	pieces: number,
	edge: number,
	round: boolean,
	square: boolean,
	closed = false,
): [at: number, rolled: number][] {
	if (round) return Array.from({ length: pieces + 1 }, (_, i) => [i / pieces, 1]);
	const near: [number, number][] = [[0, 0]];
	if (!square) near.push([edge * 0.3, 0.3]);
	const list = [...near];
	const last = closed ? 1 : 1 - edge;
	for (let i = 0; i <= pieces; i++) list.push([edge + ((last - edge) * i) / pieces, 1]);
	if (!closed) for (const [at, rolled] of near.reverse()) list.push([1 - at, rolled]);
	return list;
}

/** One of them laid out: from which of the points on, how many of each there are (its like is the one after it), and how much of a push each takes. */
export interface Laid {
	plate: Plate;
	first: number;
	each: 1 | 2;
	much: number[];
}

/** Lay one out, and its like on the other side of the body, and add it to `to`. `around`: the whole body's field (for what shades what). */
export function lay(p: Plate, around: Field, to: Dressed): Laid {
	const long = (of: (t: number) => P) => {
		let sum = 0;
		for (let i = 0; i < 12; i++) sum += len(sub(of((i + 1) / 12), of(i / 12)));
		return sum;
	};
	const wide = long((t) => p.at(t, 0.5));
	const high = long((t) => p.at(0.5, t));
	const roll = p.edge ?? 0.004;
	const thickAt = (u: number, v: number) => (typeof p.thick === "number" ? p.thick : p.thick(u, v));
	// (A thin one's edge is a half round; a thick one has sides, its corners taken off.)
	const square = thickAt(0.5, 0.5) > 5 * roll;
	/** How much of its thickness it still has that near an edge. */
	const left = (rolled: number, half: number) =>
		square ? 1 - ((1 - rolled) * roll) / half : Math.sqrt(Math.max(0, 1 - (1 - rolled) ** 2));
	const across = steps(p.cols, Math.min(0.24, roll / wide), p.round === true, square);
	const along = steps(p.rows, Math.min(0.24, roll / high), false, square, p.dome);
	/** The way it runs across and along there, and the way it faces. */
	const lies = (u: number, v: number): { x: P; y: P; n: P } => {
		const h = 0.01;
		const go = (at: (t: number) => P, t: number): P => {
			const [a, b] = p.round ? [t - h, t + h] : [Math.max(0, t - h), Math.min(1, t + h)];
			return sub(at(b), at(a));
		};
		// (Where it comes to a point there's no way across it: a little back from there.)
		let x = go((t) => p.at(t, v), u);
		for (let back = 0.03; len(x) < 1e-5 && back < 0.3; back += 0.05) {
			const inward = v < 0.5 ? v + back : v - back;
			x = go((t) => p.at(t, inward), u);
		}
		const y = go((t) => p.at(u, clamp(t, 0, 1)), v);
		const n = unit(cross(x, y));
		return { x: unit(x), y: unit(y), n };
	};
	const first = to.position.length / 3;
	const pos: number[] = [];
	const put: { n: P; o: Paint; sky: number }[] = [];
	const much: number[] = [];
	const takes = p.gives?.much ?? ((v: number) => v);
	const cols = across.length;
	for (const front of [true, false])
		for (const [v, rv] of along)
			for (const [u, ru] of across) {
				const at = p.at(u, v);
				const { x, y, n } = lies(u, v);
				const s = front ? 1 : -1;
				const half = thickAt(u, v) / 2;
				const h = left(ru, half) * left(rv, half);
				const here = add(at, mul(n, half * h * s));
				if (p.one && Math.abs(here[0]) < 1e-6) here[0] = 0;
				// (Rolled over, it faces out past its own edge.)
				let way = mul(n, s * Math.max(h, 0.05));
				way = add(way, mul(x, (1 - ru) * (u < 0.5 ? -1 : 1)));
				way = unit(add(way, mul(y, (1 - rv) * (v < 0.5 ? -1 : 1))));
				const o: Paint = {
					u: u * wide,
					v: v * high,
					side: 1,
					front: 1,
					wear: 0.25 + 0.6 * (1 - Math.min(ru, rv)),
					alt: -1,
					tint: [1, 1, 1],
				};
				p.paint?.(o, u, v, front);
				pos.push(...here);
				// (Its edge, a hair across, is out of the light that's round a fighter's own: it came and went there, dot by dot.)
				put.push({ n: way, o, sky: skyOver(around, here, way) * (0.55 + 0.45 * Math.min(ru, rv)) });
				much.push(takes(v));
			}
	// The sides of a thick one: a strip of its own round it, from its front to its back.
	const walls: number[] = [];
	if (square) {
		const rows = along.length;
		const ring: [r: number, c: number, way: (l: ReturnType<typeof lies>) => P][][] = [
			across.map((_, c) => [0, c, ({ y }) => mul(y, -1)]),
			across.map((_, c) => [rows - 1, cols - 1 - c, ({ y }) => y]),
		];
		if (!p.round) {
			ring.push(along.map((_, r) => [r, cols - 1, ({ x }) => x]));
			ring.push(along.map((_, r) => [rows - 1 - r, 0, ({ x }) => mul(x, -1)]));
		}
		for (const side of ring) {
			const from = put.length;
			for (const [r, c, way] of side)
				for (const back of [0, 1]) {
					const i = back * rows * cols + r * cols + c;
					const n = way(lies((across[c] as [number, number])[0], (along[r] as [number, number])[0]));
					const { o } = put[i] as (typeof put)[number];
					const here = pos.slice(i * 3, i * 3 + 3) as P;
					pos.push(...here);
					put.push({ n, o, sky: skyOver(around, here, n) });
					much.push(much[i] as number);
				}
			for (let k = 0; k < side.length - 1; k++) {
				const a = from + k * 2;
				walls.push(a, a + 1, a + 3, a, a + 3, a + 2);
			}
		}
	}
	const alone = { start: new Int32Array(put.length + 1), to: new Int32Array() };
	const held = carriers(pos, alone, p.carry, 0);
	const sides = p.one ? ([1] as const) : ([1, -1] as const);
	for (const [i, { n, o, sky }] of put.entries())
		for (const s of sides) {
			to.position.push((pos[i * 3] as number) * s, pos[i * 3 + 1] as number, pos[i * 3 + 2] as number);
			to.normal.push(n[0] * s, n[1], n[2]);
			to.uv.push(o.u * s, o.v);
			to.suit.push(o.side, o.front, o.wear, o.alt);
			to.tint.push(...o.tint, sky);
			for (let q = i * 4; q < i * 4 + 4; q++) {
				const b = held.bone[q] as number;
				to.bone.push(s === 1 ? b : (OTHER[b] as number));
				to.weight.push(held.weight[q] as number);
			}
		}
	const each = sides.length as 1 | 2;
	const at = (k: number): P => [pos[k * 3] as number, pos[k * 3 + 1] as number, pos[k * 3 + 2] as number];
	const face = (mat: string, a: number, b: number, c: number) => {
		// (None where it comes to a point.)
		const flat = cross(sub(at(b), at(a)), sub(at(c), at(a)));
		if (dot(flat, flat) < 1e-16) return;
		let list = to.groups.get(mat);
		if (!list) {
			list = [];
			to.groups.set(mat, list);
		}
		list.push(first + a * each, first + b * each, first + c * each);
		if (each === 2) list.push(first + a * 2 + 1, first + c * 2 + 1, first + b * 2 + 1);
	};
	const rows = along.length;
	for (let r = 0; r < rows - 1; r++)
		for (let c = 0; c < cols - 1; c++) {
			const a = r * cols + c;
			const [b, d, e] = [a + 1, a + cols, a + cols + 1];
			const behind = rows * cols;
			face(p.mat, a, b, e);
			face(p.mat, a, e, d);
			face(p.back ?? p.mat, behind + a, behind + e, behind + b);
			face(p.back ?? p.mat, behind + a, behind + d, behind + e);
		}
	for (let i = 0; i < walls.length; i += 3)
		face(p.mat, walls[i] as number, walls[i + 1] as number, walls[i + 2] as number);
	to.parts.push({ name: p.name, start: first, count: put.length * each });
	return { plate: p, first, each: p.one ? 1 : 2, much };
}
