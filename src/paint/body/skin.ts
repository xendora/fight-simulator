import { clamp, type P } from "../../anim/points";
import type { Field } from "./clay";

/**
 * Turning clay into a skin: a mesh of its surface (the left half of it), even to begin with, finer where the shape needs
 * it, and cut cleanly along any line wanted (a glove's edge, a mask's).
 */
export interface Skin {
	/** Points, three numbers each. */
	pos: number[];
	/** Triangles, three points each (anticlockwise from outside). */
	tri: number[];
}

/** Lines a half-body's space is cut into, along x, y and z: the first two in x are either side of the middle. */
export interface Lattice {
	x: number[];
	y: number[];
	z: number[];
}

/** Lines from `a` to `b` no further apart than `step` says at each place. */
export function lines(a: number, b: number, step: number | ((v: number) => number)): number[] {
	const list = [a];
	let v = a;
	while (v < b) {
		v += typeof step === "number" ? step : step(v);
		list.push(v);
	}
	return list;
}

/** The lines along x: so that the body's middle is the middle of the first cell. */
export const halfLines = (b: number, step: number): number[] => lines(-step / 2, b, step);

/** What's felt at a place: the way the surface faces there, how fast the field changes, and how far off it is. */
const felt = { x: 0, y: 0, z: 0, steep: 1, d: 0 };

/** All of that by asking four times round the place, `h` off it. */
function feel(f: Field, x: number, y: number, z: number, h: number): typeof felt {
	const a = f(x + h, y - h, z - h);
	const b = f(x - h, y - h, z + h);
	const c = f(x - h, y + h, z - h);
	const d = f(x + h, y + h, z + h);
	const gx = a - b - c + d;
	const gy = -a - b + c + d;
	const gz = -a + b - c + d;
	const l = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
	felt.x = gx / l;
	felt.y = gy / l;
	felt.z = gz / l;
	felt.steep = l / (4 * h);
	felt.d = (a + b + c + d) / 4;
	return felt;
}

/** The furthest a point is moved at a time (metres). */
const STEP = 0.012;

/** A point this far off the surface once it's been brought onto it (metres) hasn't been: it was in a crack, and went past. */
const LOST = 0.001;

/**
 * A place brought onto the surface, straight along the way given: as far as the field says, and then by how that changed it.
 * Whether it's there.
 */
function drop(f: Field, p: P, nx: number, ny: number, nz: number, steep = 1): boolean {
	const a = f(p[0], p[1], p[2]);
	if (Math.abs(a) < 2e-5) return true;
	const s = clamp(a / steep, -STEP, STEP);
	p[0] -= nx * s;
	p[1] -= ny * s;
	p[2] -= nz * s;
	const b = f(p[0], p[1], p[2]);
	if (Math.abs(b) < 5e-5) return true;
	const t = clamp(b / clamp((a - b) / s, 0.4, 1.6), -STEP, STEP);
	p[0] -= nx * t;
	p[1] -= ny * t;
	p[2] -= nz * t;
	return Math.abs(b) < LOST || Math.abs(f(p[0], p[1], p[2])) < LOST;
}

/** The edges between points, each once, in the order they're come to. */
class Edges {
	private readonly head: Int32Array;
	private readonly next: Int32Array;
	/** Its two points, the lower first. */
	readonly a: Int32Array;
	readonly b: Int32Array;
	count = 0;

	constructor(points: number, most: number) {
		this.head = new Int32Array(points).fill(-1);
		this.next = new Int32Array(most);
		this.a = new Int32Array(most);
		this.b = new Int32Array(most);
	}

	/** The one between two points: its number (a new one, if it hasn't been asked for). */
	of(p: number, q: number): number {
		const lo = Math.min(p, q);
		const hi = Math.max(p, q);
		for (let e = this.head[lo] as number; e >= 0; e = this.next[e] as number) if (this.b[e] === hi) return e;
		const e = this.count++;
		this.a[e] = lo;
		this.b[e] = hi;
		this.next[e] = this.head[lo] as number;
		this.head[lo] = e;
		return e;
	}
}

/** For every point, those it's joined to (`to`, from `start` of it up to the next one's); and which points are on the edge of the mesh. */
export interface Joined {
	start: Int32Array;
	to: Int32Array;
	rim: Uint8Array;
}

export function joined(s: Skin): Joined {
	const n = s.pos.length / 3;
	const edges = new Edges(n, s.tri.length);
	const sides = new Uint8Array(s.tri.length);
	for (let t = 0; t < s.tri.length; t += 3)
		for (let e = 0; e < 3; e++) {
			const k = edges.of(s.tri[t + e] as number, s.tri[t + ((e + 1) % 3)] as number);
			sides[k] = (sides[k] as number) + 1;
		}
	const start = new Int32Array(n + 1);
	const rim = new Uint8Array(n);
	for (let e = 0; e < edges.count; e++) {
		const a = edges.a[e] as number;
		const b = edges.b[e] as number;
		start[a + 1] = (start[a + 1] as number) + 1;
		start[b + 1] = (start[b + 1] as number) + 1;
		// (The body's middle is no edge of it.)
		if (sides[e] === 1 && (s.pos[a * 3] !== 0 || s.pos[b * 3] !== 0)) {
			rim[a] = 1;
			rim[b] = 1;
		}
	}
	for (let i = 0; i < n; i++) start[i + 1] = (start[i + 1] as number) + (start[i] as number);
	const to = new Int32Array(edges.count * 2);
	const at = start.slice();
	for (let e = 0; e < edges.count; e++) {
		const a = edges.a[e] as number;
		const b = edges.b[e] as number;
		to[at[a] as number] = b;
		to[at[b] as number] = a;
		at[a] = (at[a] as number) + 1;
		at[b] = (at[b] as number) + 1;
	}
	return { start, to, rim };
}

/** The way every point faces, by the triangles it's in (on the body's middle: straight up, down, forward or back). */
export function faced(s: Skin): Float64Array {
	const { pos, tri } = s;
	const nor = new Float64Array(pos.length);
	for (let t = 0; t < tri.length; t += 3) {
		const a = (tri[t] as number) * 3;
		const b = (tri[t + 1] as number) * 3;
		const c = (tri[t + 2] as number) * 3;
		const ux = (pos[b] as number) - (pos[a] as number);
		const uy = (pos[b + 1] as number) - (pos[a + 1] as number);
		const uz = (pos[b + 2] as number) - (pos[a + 2] as number);
		const vx = (pos[c] as number) - (pos[a] as number);
		const vy = (pos[c + 1] as number) - (pos[a + 1] as number);
		const vz = (pos[c + 2] as number) - (pos[a + 2] as number);
		const x = uy * vz - uz * vy;
		const y = uz * vx - ux * vz;
		const z = ux * vy - uy * vx;
		for (const i of [a, b, c]) {
			nor[i] = (nor[i] as number) + x;
			nor[i + 1] = (nor[i + 1] as number) + y;
			nor[i + 2] = (nor[i + 2] as number) + z;
		}
	}
	for (let i = 0; i < nor.length; i += 3) {
		if (pos[i] === 0) nor[i] = 0;
		const l = Math.sqrt((nor[i] as number) ** 2 + (nor[i + 1] as number) ** 2 + (nor[i + 2] as number) ** 2) || 1;
		nor[i] = (nor[i] as number) / l;
		nor[i + 1] = (nor[i + 1] as number) / l;
		nor[i + 2] = (nor[i + 2] as number) / l;
	}
	return nor;
}

/**
 * The surface of a field, as a mesh (surface nets: a point in every cell it goes through, joined across every line it
 * crosses). `want` says how far outside the part wanted a place is: nothing is looked for well outside it.
 */
export function nets(f: Field, lat: Lattice, want: Field): Skin {
	const { x: xs, y: ys, z: zs } = lat;
	const [nx, ny, nz] = [xs.length, ys.length, zs.length];
	const vals = new Float32Array(nx * ny * nz).fill(1);
	const at = (i: number, j: number, k: number) => (i * ny + j) * nz + k;
	// A block of it at a time, then a smaller one: where the surface can't be in it, all of it is as its middle is.
	const ask = (i0: number, j0: number, k0: number, size: number): void => {
		if (i0 >= nx || j0 >= ny || k0 >= nz) return;
		const i1 = Math.min(nx - 1, i0 + size);
		const j1 = Math.min(ny - 1, j0 + size);
		const k1 = Math.min(nz - 1, k0 + size);
		const [ax, ay, az] = [xs[i0] as number, ys[j0] as number, zs[k0] as number];
		if (size === 1) {
			vals[at(i0, j0, k0)] = f(Math.abs(ax), ay, az);
			return;
		}
		const [bx, by, bz] = [xs[i1] as number, ys[j1] as number, zs[k1] as number];
		const x = Math.abs(ax + bx) / 2;
		const y = (ay + by) / 2;
		const z = (az + bz) / 2;
		const r = Math.hypot(bx - ax, by - ay, bz - az) / 2;
		if (want(x, y, z) > r * 1.6 + 0.01) return;
		const d = f(x, y, z);
		if (Math.abs(d) > r * 1.35 + 0.006) {
			for (let i = i0; i < Math.min(nx, i0 + size); i++)
				for (let j = j0; j < Math.min(ny, j0 + size); j++)
					for (let k = k0; k < Math.min(nz, k0 + size); k++) vals[at(i, j, k)] = d;
			return;
		}
		const h = size / 2;
		for (let c = 0; c < 8; c++) ask(i0 + (c & 1) * h, j0 + ((c >> 1) & 1) * h, k0 + (c >> 2) * h, h);
	};
	for (let i = 0; i < nx; i += 4) for (let j = 0; j < ny; j += 4) for (let k = 0; k < nz; k += 4) ask(i, j, k, 4);

	const pos: number[] = [];
	const cell = new Int32Array(nx * ny * nz).fill(-1);
	const v8 = new Float64Array(8);
	for (let i = 0; i < nx - 1; i++)
		for (let j = 0; j < ny - 1; j++)
			for (let k = 0; k < nz - 1; k++) {
				let inside = 0;
				for (let c = 0; c < 8; c++) {
					const v = vals[at(i + (c & 1), j + ((c >> 1) & 1), k + (c >> 2))] as number;
					v8[c] = v;
					if (v < 0) inside++;
				}
				if (inside === 0 || inside === 8) continue;
				// The middle of where it crosses the cell's edges.
				let sx = 0;
				let sy = 0;
				let sz = 0;
				let m = 0;
				for (let a = 0; a < 8; a++)
					for (let bit = 1; bit < 8; bit <<= 1) {
						if (a & bit) continue;
						const va = v8[a] as number;
						const vb = v8[a | bit] as number;
						if (va < 0 === vb < 0) continue;
						const t = va / (va - vb);
						sx += (a & 1) + (bit === 1 ? t : 0);
						sy += ((a >> 1) & 1) + (bit === 2 ? t : 0);
						sz += (a >> 2) + (bit === 4 ? t : 0);
						m++;
					}
				const on = (list: number[], n: number, s: number) =>
					(list[n] as number) + ((list[n + 1] as number) - (list[n] as number)) * (s / m);
				cell[at(i, j, k)] = pos.length / 3;
				pos.push(i === 0 ? 0 : on(xs, i, sx), on(ys, j, sy), on(zs, k, sz));
			}

	const tri: number[] = [];
	const far = (a: number, b: number) =>
		((pos[a * 3] as number) - (pos[b * 3] as number)) ** 2 +
		((pos[a * 3 + 1] as number) - (pos[b * 3 + 1] as number)) ** 2 +
		((pos[a * 3 + 2] as number) - (pos[b * 3 + 2] as number)) ** 2;
	const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
		if (a < 0 || b < 0 || c < 0 || d < 0) return;
		const [p, q, r, s] = flip ? [a, d, c, b] : [a, b, c, d];
		if (far(p, r) <= far(q, s)) tri.push(p, q, r, p, r, s);
		else tri.push(p, q, s, q, r, s);
	};
	const c = (i: number, j: number, k: number) => cell[at(i, j, k)] as number;
	for (let i = 0; i < nx - 1; i++)
		for (let j = 1; j < ny - 1; j++)
			for (let k = 1; k < nz - 1; k++) {
				const v = vals[at(i, j, k)] as number;
				const w = vals[at(i + 1, j, k)] as number;
				if (v < 0 !== w < 0) quad(c(i, j - 1, k - 1), c(i, j, k - 1), c(i, j, k), c(i, j - 1, k), w < 0);
				if (i === 0) continue;
				const wy = vals[at(i, j + 1, k)] as number;
				if (v < 0 !== wy < 0) quad(c(i - 1, j, k - 1), c(i - 1, j, k), c(i, j, k), c(i, j, k - 1), wy < 0);
				const wz = vals[at(i, j, k + 1)] as number;
				if (v < 0 !== wz < 0) quad(c(i - 1, j - 1, k), c(i, j - 1, k), c(i, j, k), c(i - 1, j, k), wz < 0);
			}
	const skin = tidy({ pos, tri });
	// Every point brought onto the surface (one on the body's middle stays on it).
	const nor = faced(skin);
	const p: P = [0, 0, 0];
	for (let i = 0; i < skin.pos.length; i += 3) move(f, skin, i, nor, p, 0, 0, 0);
	return skin;
}

/** Move a point (`i`: its place in `pos`) by so much along the surface, and back onto it; or leave it, if that loses it. */
function move(f: Field, s: Skin, i: number, nor: Float64Array, p: P, dx: number, dy: number, dz: number): void {
	const mid = s.pos[i] === 0;
	const [nx, ny, nz] = [nor[i] as number, nor[i + 1] as number, nor[i + 2] as number];
	const off = dx * nx + dy * ny + dz * nz;
	p[0] = mid ? 0 : Math.max(0, (s.pos[i] as number) + dx - nx * off);
	p[1] = (s.pos[i + 1] as number) + dy - ny * off;
	p[2] = (s.pos[i + 2] as number) + dz - nz * off;
	if (!drop(f, p, nx, ny, nz)) return;
	s.pos[i] = mid ? 0 : Math.max(0, p[0]);
	s.pos[i + 1] = p[1];
	s.pos[i + 2] = p[2];
}

/** Only the points that are used, and no triangle with a point twice. */
export function tidy(s: Skin): Skin {
	const map = new Int32Array(s.pos.length / 3).fill(-1);
	const pos: number[] = [];
	const tri: number[] = [];
	for (let t = 0; t < s.tri.length; t += 3) {
		const [a, b, c] = [s.tri[t] as number, s.tri[t + 1] as number, s.tri[t + 2] as number];
		if (a === b || b === c || a === c) continue;
		for (const v of [a, b, c]) {
			if ((map[v] as number) < 0) {
				map[v] = pos.length / 3;
				pos.push(s.pos[v * 3] as number, s.pos[v * 3 + 1] as number, s.pos[v * 3 + 2] as number);
			}
			tri.push(map[v] as number);
		}
	}
	return { pos, tri };
}

/** Even the mesh out: each point eased toward the middle of its neighbours, along the surface. `held` ones stay. */
export function relax(f: Field, s: Skin, rounds: number, much = 0.5, held?: ArrayLike<number>): void {
	const { start, to, rim } = joined(s);
	const p: P = [0, 0, 0];
	for (let r = 0; r < rounds; r++) {
		const nor = faced(s);
		const was = Float64Array.from(s.pos);
		for (let n = 0; n < rim.length; n++) {
			if (rim[n] || held?.[n]) continue;
			const from = start[n] as number;
			const end = start[n + 1] as number;
			if (end === from) continue;
			let x = 0;
			let y = 0;
			let z = 0;
			for (let e = from; e < end; e++) {
				const j = (to[e] as number) * 3;
				x += was[j] as number;
				y += was[j + 1] as number;
				z += was[j + 2] as number;
			}
			const i = n * 3;
			const k = 1 / (end - from);
			const mid = was[i] === 0;
			const go = (v: number, a: number) => (v * k - (was[i + a] as number)) * much;
			move(f, s, i, nor, p, mid ? 0 : go(x, 0), go(y, 1), go(z, 2));
		}
	}
}

/** How finely a shape is followed. */
export interface Fine {
	/** The most an edge's middle may face another way than its ends make out (radians). */
	turn: number;
	/** The least an edge is halved to for that (metres). */
	least: number;
	/** The longest an edge may be at a place, where that's shorter than its shape needs (where a layer's edge turns a sharp corner). */
	want?: Field;
}

/** How far off the surface the middle of an edge may be (metres). */
const OFF = 0.0011;

/**
 * Finer where the shape turns: every edge whose middle faces another way than its ends make out, or is off the surface,
 * is halved. Those that needn't be are only asked about once; and a last round is only for what's wanted finer still.
 */
export function refine(f: Field, s: Skin, { turn, least, want }: Fine): Skin {
	const pos = s.pos.slice();
	const nor: number[] = [];
	const face = (i: number) => {
		const g = feel(f, pos[i * 3] as number, pos[i * 3 + 1] as number, pos[i * 3 + 2] as number, 0.002);
		nor.push(g.x, g.y, g.z);
	};
	for (let i = 0; i < pos.length / 3; i++) face(i);
	const straight = Math.cos(turn);
	const p: P = [0, 0, 0];
	let tri = s.tri;
	/** Points there were when every edge between them had been asked about. */
	let known = 0;
	for (let round = 0; round < (want ? 3 : 2); round++) {
		const edges = new Edges(pos.length / 3, tri.length);
		/** For each edge, the point in its middle; −1: none. */
		const mids: number[] = [];
		const half = (a: number, b: number): number => {
			const e = edges.of(a, b);
			if (e < mids.length) return mids[e] as number;
			let m = -1;
			const [i, j] = [a * 3, b * 3];
			const [ax, ay, az] = [pos[i] as number, pos[i + 1] as number, pos[i + 2] as number];
			const [bx, by, bz] = [pos[j] as number, pos[j + 1] as number, pos[j + 2] as number];
			const long = Math.sqrt((ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2);
			const [x, y, z] = [(ax + bx) / 2, (ay + by) / 2, (az + bz) / 2];
			const wanted = want !== undefined && long > want(x, y, z);
			if (wanted || (round < 2 && long > least && (a >= known || b >= known))) {
				const g = feel(f, x, y, z, 0.002);
				const nx = (nor[i] as number) + (nor[j] as number);
				const ny = (nor[i + 1] as number) + (nor[j + 1] as number);
				const nz = (nor[i + 2] as number) + (nor[j + 2] as number);
				const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
				if (wanted || Math.abs(g.d) > OFF || (nx * g.x + ny * g.y + nz * g.z) / l < straight) {
					m = pos.length / 3;
					const mid = ax === 0 && bx === 0;
					const [gx, gy, gz, steep] = [mid ? 0 : g.x, g.y, g.z, clamp(g.steep, 0.4, 1.6)];
					p[0] = x;
					p[1] = y;
					p[2] = z;
					drop(f, p, gx, gy, gz, steep);
					pos.push(mid ? 0 : Math.max(0, p[0]), p[1], p[2]);
					nor.push(gx, gy, gz);
				}
			}
			mids[e] = m;
			return m;
		};
		const before = pos.length / 3;
		const next: number[] = [];
		for (let t = 0; t < tri.length; t += 3) {
			const [a, b, c] = [tri[t] as number, tri[t + 1] as number, tri[t + 2] as number];
			split(next, a, b, c, half(a, b), half(b, c), half(c, a), pos);
		}
		tri = next;
		known = before;
	}
	return { pos, tri };
}

/** A triangle with some of its edges halved (−1: not), as triangles. */
function split(
	tri: number[],
	a: number,
	b: number,
	c: number,
	ab: number,
	bc: number,
	ca: number,
	pos: readonly number[],
): void {
	const k = (ab >= 0 ? 1 : 0) + (bc >= 0 ? 1 : 0) + (ca >= 0 ? 1 : 0);
	if (k === 0) tri.push(a, b, c);
	else if (k === 3) tri.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
	else if (k === 1) {
		if (ab >= 0) tri.push(a, ab, c, ab, b, c);
		else if (bc >= 0) tri.push(b, bc, a, bc, c, a);
		else tri.push(c, ca, b, ca, a, b);
	} else {
		// (Turned so that the edge left whole is c to a.)
		if (ab < 0 || bc < 0) {
			if (ab < 0) split(tri, b, c, a, bc, ca, ab, pos);
			else split(tri, c, a, b, ca, ab, bc, pos);
			return;
		}
		const far = (u: number, v: number) =>
			((pos[u * 3] as number) - (pos[v * 3] as number)) ** 2 +
			((pos[u * 3 + 1] as number) - (pos[v * 3 + 1] as number)) ** 2 +
			((pos[u * 3 + 2] as number) - (pos[v * 3 + 2] as number)) ** 2;
		tri.push(ab, b, bc);
		if (far(a, bc) <= far(ab, c)) tri.push(a, ab, bc, a, bc, c);
		else tri.push(a, ab, c, ab, bc, c);
	}
}

/**
 * Cut the mesh along where `edge` is 0 (metres either side of it, along the surface), so that no triangle is on both
 * sides. Points close to the line are moved onto it first, so no slivers are left. Returns each point's side: 0 for those
 * on the line; and `held` has those too, from then on.
 */
export function cutAlong(f: Field, s: Skin, edge: Field, held: number[], snap = 0.3): number[] {
	const { pos } = s;
	const n = pos.length / 3;
	const vals: number[] = [];
	for (let i = 0; i < n; i++) vals.push(edge(pos[i * 3] as number, pos[i * 3 + 1] as number, pos[i * 3 + 2] as number));
	const across = (a: number, b: number) => (vals[a] as number) * (vals[b] as number) < 0;
	// (Most of the lines there are go nowhere near most of the triangles.)
	const crossed: number[] = [];
	for (let t = 0; t < s.tri.length; t += 3) {
		const [a, b, c] = [s.tri[t] as number, s.tri[t + 1] as number, s.tri[t + 2] as number];
		if (across(a, b) || across(b, c) || across(c, a)) crossed.push(t);
	}
	const settledOn = () => {
		for (let i = 0; i < vals.length; i++) if (vals[i] === 0) held[i] = 1;
		return vals;
	};
	if (crossed.length === 0) return settledOn();

	const p: P = [0, 0, 0];
	const on = (a: number, b: number): void => {
		// Where along the edge from a to b the line is.
		let ta = 0;
		let tb = 1;
		let va = vals[a] as number;
		let vb = vals[b] as number;
		const A = a * 3;
		const B = b * 3;
		for (let i = 0; i < 6; i++) {
			const t = clamp(ta + ((tb - ta) * va) / (va - vb), ta + (tb - ta) * 0.05, tb - (tb - ta) * 0.05);
			for (const k of [0, 1, 2] as const) p[k] = (pos[A + k] as number) * (1 - t) + (pos[B + k] as number) * t;
			const v = edge(p[0], p[1], p[2]);
			// (NaN: the line ends here.)
			if (Number.isNaN(v) || Math.abs(v) < 1e-5) break;
			if (v > 0 === va > 0) {
				ta = t;
				va = v;
			} else {
				tb = t;
				vb = v;
			}
		}
		const mid = pos[A] === 0 && pos[B] === 0;
		const g = feel(f, p[0], p[1], p[2], 0.0015);
		drop(f, p, mid ? 0 : g.x, g.y, g.z, clamp(g.steep, 0.4, 1.6));
		p[0] = mid ? 0 : Math.max(0, p[0]);
	};
	// Snap the nearest ones onto it.
	const best = new Map<number, [near: number, to: number]>();
	for (const t of crossed)
		for (let e = 0; e < 3; e++) {
			const a = s.tri[t + e] as number;
			const b = s.tri[t + ((e + 1) % 3)] as number;
			if (!across(a, b)) continue;
			const k = (vals[a] as number) / ((vals[a] as number) - (vals[b] as number));
			for (const [i, near, to] of [
				[a, k, b],
				[b, 1 - k, a],
			] as const)
				if (near < snap && near < (best.get(i)?.[0] ?? 1)) best.set(i, [near, to]);
		}
	for (const [i, [, j]] of [...best].sort((a, b) => a[1][0] - b[1][0] || a[0] - b[0])) {
		if (held[i] || vals[j] === 0) continue;
		// (One on the body's middle can only move along it.)
		if (pos[i * 3] === 0 && pos[j * 3] !== 0) continue;
		on(i, j);
		pos[i * 3] = p[0];
		pos[i * 3 + 1] = p[1];
		pos[i * 3 + 2] = p[2];
		vals[i] = 0;
	}
	const mids = new Map<number, number>();
	const meet = (a: number, b: number): number => {
		if (!across(a, b)) return -1;
		const key = a < b ? a * 1e6 + b : b * 1e6 + a;
		let m = mids.get(key);
		if (m === undefined) {
			on(a, b);
			m = pos.length / 3;
			pos.push(p[0], p[1], p[2]);
			vals.push(0);
			mids.set(key, m);
		}
		return m;
	};
	const more: number[] = [];
	const gone = new Uint8Array(s.tri.length);
	for (const t of crossed) {
		const [a, b, c] = [s.tri[t] as number, s.tri[t + 1] as number, s.tri[t + 2] as number];
		split(more, a, b, c, meet(a, b), meet(b, c), meet(c, a), pos);
		gone[t] = 1;
	}
	const tri: number[] = [];
	for (let t = 0; t < s.tri.length; t += 3)
		if (!gone[t]) tri.push(s.tri[t] as number, s.tri[t + 1] as number, s.tri[t + 2] as number);
	for (const v of more) tri.push(v);
	s.tri = tri;
	return settledOn();
}
