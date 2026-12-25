import { add, dot, type Frame, len, lerp, mix, mul, type P, smooth, sub, unit } from "../../anim/points";

/**
 * What a body is sculpted from: a distance field (metres, negative inside), blended out of simple shapes, each with how
 * softly it runs into the rest. Everything is the left half (x ≥ 0) of a body that's the same on both sides.
 *
 * Making one body asks its field some hundreds of thousands of times, so what's asked is kept short: `Clay` has space cut
 * into small cells, each with only the shapes that have a say anywhere in it.
 */
export type Field = (x: number, y: number, z: number) => number;

/** A bump: 1 at 0, gone by `w` either side. */
export const bump = (v: number, w: number): number => {
	const t = 1 - (v * v) / (w * w);
	return t > 0 ? t * t : 0;
};

/** How far apart two angles are (radians). */
export const apart = (a: number, b: number): number => {
	const d = Math.abs(a - b) % (Math.PI * 2);
	return d > Math.PI ? Math.PI * 2 - d : d;
};

/** From a frame's own coordinates to the body's. */
export const out = (f: Frame, p: P): P => [
	f.o[0] + f.x[0] * p[0] + f.y[0] * p[1] + f.z[0] * p[2],
	f.o[1] + f.x[1] * p[0] + f.y[1] * p[1] + f.z[1] * p[2],
	f.o[2] + f.x[2] * p[0] + f.y[2] * p[1] + f.z[2] * p[2],
];
export const WORLD: Frame = { o: [0, 0, 0], x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };
/** A frame turned about its own axes: by x, then y, then z (degrees). */
export function turned(f: Frame, at: P, x = 0, y = 0, z = 0): Frame {
	const D = Math.PI / 180;
	const sx = Math.sin(x * D);
	const cx = Math.cos(x * D);
	const sy = Math.sin(y * D);
	const cy = Math.cos(y * D);
	const sz = Math.sin(z * D);
	const cz = Math.cos(z * D);
	// Rz · Ry · Rx, its columns the new axes.
	const X: P = [cz * cy, sz * cy, -sy];
	const Y: P = [cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx];
	const Z: P = [cz * sy * cx + sz * sx, sz * sy * cx - cz * sx, cy * cx];
	const o: Frame = { o: [0, 0, 0], x: f.x, y: f.y, z: f.z };
	return { o: out(f, at), x: out(o, X), y: out(o, Y), z: out(o, Z) };
}

/** Two distances run together over `k` metres. */
export const smin = (a: number, b: number, k: number): number => {
	const h = k - Math.abs(a - b);
	const m = Math.min(a, b);
	return h > 0 ? m - (h * h) / (4 * k) : m;
};
export const smax = (a: number, b: number, k: number): number => -smin(-a, -b, k);

/** One shape: its field, and the ball it's all inside. */
export interface Shape {
	f: Field;
	c: P;
	r: number;
	/** The same field, but only right within `r` of a place, where that's less to work out. */
	near?: (x: number, y: number, z: number, r: number) => Field;
}

/** An egg: its middle and half-sizes in the frame given (turned by x, y, z degrees). */
export function egg(f: Frame, at: P, r: P, turn: P = [0, 0, 0]): Shape {
	const g = turned(f, at, turn[0], turn[1], turn[2]);
	const [ox, oy, oz] = g.o;
	const [xx, xy, xz] = g.x;
	const [yx, yy, yz] = g.y;
	const [zx, zy, zz] = g.z;
	const [ix, iy, iz] = [1 / r[0], 1 / r[1], 1 / r[2]];
	const small = Math.min(r[0], r[1], r[2]);
	return {
		c: g.o,
		r: Math.max(r[0], r[1], r[2]),
		f: (x, y, z) => {
			const dx = x - ox;
			const dy = y - oy;
			const dz = z - oz;
			const a = (dx * xx + dy * xy + dz * xz) * ix;
			const b = (dx * yx + dy * yy + dz * yz) * iy;
			const c = (dx * zx + dy * zy + dz * zz) * iz;
			const k0 = Math.sqrt(a * a + b * b + c * c);
			if (k0 < 1e-4) return -small;
			const k1 = Math.sqrt(a * a * ix * ix + b * b * iy * iy + c * c * iz * iz);
			return (k0 * (k0 - 1)) / k1;
		},
	};
}

/** A rod from `a` to `b` (body coordinates), its radius going from `ra` to `rb`, flattened along `flat` to `by` of itself. */
export function rod(a: P, b: P, ra: number, rb: number, flat?: P, by = 1): Shape {
	const [ax, ay, az] = a;
	const [ex, ey, ez] = sub(b, a);
	const l2 = ex * ex + ey * ey + ez * ez || 1e-9;
	const [wx, wy, wz] = flat ? unit(flat) : [0, 0, 0];
	const kick = flat ? 1 / by - 1 : 0;
	// (Nearer the truth than leaving it: across the flat side a step counts for less.)
	const much = flat ? 0.5 + 0.5 * by : 1;
	return {
		c: lerp(a, b, 0.5),
		r: Math.sqrt(l2) / 2 + Math.max(ra, rb) * Math.max(1, by),
		f: (x, y, z) => {
			const px = x - ax;
			const py = y - ay;
			const pz = z - az;
			let t = (px * ex + py * ey + pz * ez) / l2;
			t = t < 0 ? 0 : Math.min(t, 1);
			let dx = px - ex * t;
			let dy = py - ey * t;
			let dz = pz - ez * t;
			if (kick !== 0) {
				const k = (dx * wx + dy * wy + dz * wz) * kick;
				dx += wx * k;
				dy += wy * k;
				dz += wz * k;
			}
			return (Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * t)) * much;
		},
	};
}

/** A smooth curve through points (Catmull-Rom), as `n` steps between each two. */
function curve(pts: readonly P[], n = 4): P[] {
	const line: P[] = [];
	for (let i = 0; i < pts.length - 1; i++) {
		const p1 = pts[i] as P;
		const p2 = pts[i + 1] as P;
		// (One that starts on the body's middle goes straight across it.)
		const p0: P = i === 0 && p1[0] === 0 && p2[0] > 0 ? [-p2[0], p2[1], p2[2]] : (pts[Math.max(0, i - 1)] as P);
		const p3 = pts[Math.min(pts.length - 1, i + 2)] as P;
		for (let j = 0; j < n; j++) {
			const t = j / n;
			const at = (k: 0 | 1 | 2) =>
				0.5 *
				(2 * p1[k] +
					(p2[k] - p0[k]) * t +
					(2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t +
					(3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
			line.push([at(0), at(1), at(2)]);
		}
	}
	line.push(pts[pts.length - 1] as P);
	return line;
}

/** What's worked out from how far off a curve a place is, and how far along it (0 to 1). */
type ByCurve = (d: number, t: number) => number;

/** A shape that goes by a curve: only those of its pieces that could be the nearest one are gone through (see `Shape.near`). */
function alongCurve(pts: readonly P[], wide: number, of: ByCurve): Shape {
	const line = curve(pts);
	const n = line.length - 1;
	const c = line.reduce((s, p) => add(s, mul(p, 1 / line.length)), [0, 0, 0] as P);
	const r = Math.max(...line.map((p) => len(sub(p, c)))) + wide;
	/** Every piece of it: where it starts, the way it goes, one over its length squared, and how far along it starts. */
	const all = new Float64Array(n * 8);
	for (let i = 0; i < n; i++) {
		const a = line[i] as P;
		const e = sub(line[i + 1] as P, a);
		all.set([...a, ...e, 1 / (dot(e, e) + 1e-12), i / n], i * 8);
	}
	const field =
		(s: Float64Array): Field =>
		(x, y, z) => {
			let best = 1e9;
			let bt = 0;
			for (let i = 0; i < s.length; i += 8) {
				const px = x - (s[i] as number);
				const py = y - (s[i + 1] as number);
				const pz = z - (s[i + 2] as number);
				const ex = s[i + 3] as number;
				const ey = s[i + 4] as number;
				const ez = s[i + 5] as number;
				let t = (px * ex + py * ey + pz * ez) * (s[i + 6] as number);
				t = t < 0 ? 0 : Math.min(t, 1);
				const dx = px - ex * t;
				const dy = py - ey * t;
				const dz = pz - ez * t;
				const d = dx * dx + dy * dy + dz * dz;
				if (d < best) {
					best = d;
					bt = (s[i + 7] as number) + t / n;
				}
			}
			return of(Math.sqrt(best), bt);
		};
	const whole = field(all);
	const far = new Float64Array(n);
	return {
		c,
		r,
		f: whole,
		near: (x, y, z, within) => {
			let least = 1e9;
			for (let i = 0; i < n; i++) {
				const s = i * 8;
				const px = x - (all[s] as number);
				const py = y - (all[s + 1] as number);
				const pz = z - (all[s + 2] as number);
				const ex = all[s + 3] as number;
				const ey = all[s + 4] as number;
				const ez = all[s + 5] as number;
				let t = (px * ex + py * ey + pz * ez) * (all[s + 6] as number);
				t = t < 0 ? 0 : Math.min(t, 1);
				const d = Math.sqrt((px - ex * t) ** 2 + (py - ey * t) ** 2 + (pz - ez * t) ** 2);
				far[i] = d;
				if (d < least) least = d;
			}
			let some = 0;
			for (let i = 0; i < n; i++) if ((far[i] as number) <= least + 2 * within) some++;
			if (some === n) return whole;
			const kept = new Float64Array(some * 8);
			let at = 0;
			for (let i = 0; i < n; i++) {
				if ((far[i] as number) > least + 2 * within) continue;
				for (let k = 0; k < 8; k++) kept[at++] = all[i * 8 + k] as number;
			}
			return field(kept);
		},
	};
}

/** A cord along a curve (body coordinates), its radius by how far along it is. */
export function cord(pts: readonly P[], radii: readonly number[]): Shape {
	const n = radii.length - 1;
	return alongCurve(pts, Math.max(...radii), (d, t) => {
		const s = t * n;
		const i = Math.min(n - 1, Math.floor(s));
		const u = s - i;
		return d - mix(radii[i] as number, radii[i + 1] as number, u * u * (3 - 2 * u));
	});
}

/** A furrow (or, less than 0 deep, a ridge) along a curve: how much the surface is moved in, fading out at its ends. */
export function furrow(pts: readonly P[], width: number, depth: number, ends = 0.2): Shape {
	return alongCurve(pts, width, (d, t) => {
		if (d >= width) return 0;
		return depth * bump(d, width) * (ends > 0 ? smooth(0, ends, t) * smooth(0, ends, 1 - t) : 1);
	});
}

/** A box with its edges rounded, in a frame. */
export function block(f: Frame, at: P, half: P, round: number, turn: P = [0, 0, 0]): Shape {
	const { o, x: X, y: Y, z: Z } = turned(f, at, turn[0], turn[1], turn[2]);
	return {
		c: o,
		r: len(half),
		f: (x, y, z) => {
			const dx = x - o[0];
			const dy = y - o[1];
			const dz = z - o[2];
			const a = Math.abs(dx * X[0] + dy * X[1] + dz * X[2]) - half[0] + round;
			const b = Math.abs(dx * Y[0] + dy * Y[1] + dz * Y[2]) - half[1] + round;
			const c = Math.abs(dx * Z[0] + dy * Z[1] + dz * Z[2]) - half[2] + round;
			const most = Math.max(a, b, c);
			if (most <= 0) return most - round;
			const u = Math.max(a, 0);
			const v = Math.max(b, 0);
			const w = Math.max(c, 0);
			return Math.sqrt(u * u + v * v + w * w) - round;
		},
	};
}

/** Something with flat faces: inside all of them (each the way it faces, and how far out it is), its edges rounded over `round`. */
export function gem(f: Frame, faces: readonly (readonly [P, number])[], round: number): Shape {
	const list = faces.map(([n, d]) => {
		const u = unit(n);
		const w: P = [
			f.x[0] * u[0] + f.y[0] * u[1] + f.z[0] * u[2],
			f.x[1] * u[0] + f.y[1] * u[1] + f.z[1] * u[2],
			f.x[2] * u[0] + f.y[2] * u[1] + f.z[2] * u[2],
		];
		return [w[0], w[1], w[2], d + dot(w, f.o)] as const;
	});
	return {
		c: f.o,
		r: 0.2,
		f: (x, y, z) => {
			let d = -1;
			for (const [a, b, c, e] of list) d = smax(d, a * x + b * y + c * z - e, round);
			return d;
		},
	};
}

/**
 * A run of sections along a frame's y: each [how far along, how far it reaches to +x, −x, +z and −z, how square (2: round),
 * and how far its middle is off the line in x and z]. Between them it's a smooth curve.
 */
export type Section = [
	y: number,
	px: number,
	nx: number,
	pz: number,
	nz: number,
	square?: number,
	x?: number,
	z?: number,
];
export function loft(f: Frame, rows: readonly Section[], cap = 0.03): Shape {
	const n = rows.length;
	const ys = Float64Array.from(rows.map((r) => r[0]));
	const table = rows.map((r) => [r[1], r[2], r[3], r[4], r[5] ?? 2, r[6] ?? 0, r[7] ?? 0]);
	/** Between each two of them, every one of the seven as a cubic in how far it is from the first to the second. */
	const poly = new Float64Array((n - 1) * 28);
	for (let k = 0; k < 7; k++) {
		const v = (i: number) => (table[i] as number[])[k] as number;
		const y = (i: number) => ys[i] as number;
		const d = Array.from({ length: n - 1 }, (_, i) => (v(i + 1) - v(i)) / (y(i + 1) - y(i)));
		// Slopes for a curve that never overshoots its sections (Fritsch and Carlson).
		const slope = Array.from({ length: n }, (_, i) => {
			if (i === 0 || i === n - 1) return 0;
			const a = d[i - 1] as number;
			const b = d[i] as number;
			return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
		});
		for (let i = 0; i < n - 1; i++) {
			const h = y(i + 1) - y(i);
			const ma = (slope[i] as number) * h;
			const mb = (slope[i + 1] as number) * h;
			const rise = v(i + 1) - v(i);
			poly.set([v(i), ma, 3 * rise - 2 * ma - mb, ma + mb - 2 * rise], i * 28 + k * 4);
		}
	}
	const y0 = ys[0] as number;
	const y1 = ys[n - 1] as number;
	const wide = Math.max(...table.map((r) => Math.max(...r.slice(0, 4))));
	const { o, x: X, y: Y, z: Z } = f;
	return {
		c: out(f, [0, (y0 + y1) / 2, 0]),
		r: Math.hypot((y1 - y0) / 2 + cap, wide * 1.3),
		f: (wx, wy, wz) => {
			const dx = wx - o[0];
			const dy = wy - o[1];
			const dz = wz - o[2];
			const y = dx * Y[0] + dy * Y[1] + dz * Y[2];
			const t = y < y0 ? y0 : Math.min(y, y1);
			let i = 0;
			while (i < n - 2 && t > (ys[i + 1] as number)) i++;
			const s = (t - (ys[i] as number)) / ((ys[i + 1] as number) - (ys[i] as number));
			const p = i * 28;
			const at = (q: number) =>
				(poly[q] as number) +
				s * ((poly[q + 1] as number) + s * ((poly[q + 2] as number) + s * (poly[q + 3] as number)));
			const x = dx * X[0] + dy * X[1] + dz * X[2] - at(p + 20);
			const z = dx * Z[0] + dy * Z[1] + dz * Z[2] - at(p + 24);
			const rx = at(x >= 0 ? p : p + 4);
			const rz = at(z >= 0 ? p + 8 : p + 12);
			const e = at(p + 16);
			const ax = Math.abs(x) / rx;
			const az = Math.abs(z) / rz;
			let d: number;
			if (e < 2.02) {
				const k0 = Math.sqrt(ax * ax + az * az);
				d = k0 < 1e-4 ? -Math.min(rx, rz) : (k0 * (k0 - 1)) / Math.sqrt((ax * ax) / (rx * rx) + (az * az) / (rz * rz));
			} else {
				const m = Math.max(ax, az);
				if (m < 1e-4) d = -Math.min(rx, rz);
				else {
					// (One of the two is 1 of it, so there's only the other to raise.)
					const less = Math.min(ax, az) / m;
					const high = less < 1e-6 ? 0 : less ** e;
					const root = (1 + high) ** (1 / e);
					const back = root / (1 + high);
					const more = less < 1e-6 ? 0 : (high / less) * back;
					const gx = (ax === m ? back : more) / rx;
					const gz = (ax === m ? more : back) / rz;
					d = (m * root - 1) / Math.sqrt(gx * gx + gz * gz);
				}
			}
			// Its ends are rounded over.
			const past = y < y0 ? y0 - y : y > y1 ? y - y1 : 0;
			if (past > 0) return d > 0 ? Math.sqrt(d * d + past * past) : smax(d, past, cap);
			return d;
		},
	};
}

/** What a shape does to what's there: runs into it, is cut out of it, or is all of it that's kept. */
const ADD = 0;
const CUT = 1;
const KEEP = 2;
interface Put {
	s: Shape;
	f: Field;
	k: number;
	how: typeof ADD | typeof CUT | typeof KEEP;
}
/** A cell of space: the shapes with a say in it, in order, and what marks the surface there. */
interface Cell {
	puts: Put[];
	marks: Field[];
}

/** How big a cell is (metres). */
const CELL = 0.016;
/** Half its diagonal, and how much more a field can change over that than a true distance would. */
const REACH = (CELL * Math.sqrt(3)) / 2;
const STEEP = 1.35;
/** How far off its shapes a clay has cells. */
const ROUND = 0.04;

/**
 * Clay: shapes added one after another, each running into what's there over `k` metres; cut out of it; or its surface
 * moved (furrows, ridges).
 */
export class Clay implements Shape {
	private readonly puts: Put[] = [];
	private readonly marks: Shape[] = [];
	c: P = [0, 0, 0];
	r = 0;
	/** The box all of it is in, and its cells: which of `cells` each is (0: not asked about yet). */
	private lo: P = [0, 0, 0];
	private hi: P = [0, 0, 0];
	private grid: Int32Array | null = null;
	private cells: Cell[] = [];
	private ny = 0;
	private nz = 0;

	private grow(s: Shape): void {
		this.grid = null;
		const d = len(sub(s.c, this.c));
		if (this.r === 0 || d + this.r <= s.r) {
			this.c = s.c;
			this.r = s.r;
		} else if (d + s.r > this.r) {
			const r = (d + this.r + s.r) / 2;
			this.c = lerp(this.c, s.c, (r - this.r) / d);
			this.r = r;
		}
	}

	add(k: number, ...shapes: Shape[]): this {
		for (const s of shapes) {
			this.puts.push({ s, f: s.f, k, how: ADD });
			this.grow(s);
		}
		return this;
	}

	cut(k: number, ...shapes: Shape[]): this {
		this.grid = null;
		for (const s of shapes) this.puts.push({ s, f: s.f, k, how: CUT });
		return this;
	}

	/** Only what's inside this shape too is kept. */
	keep(k: number, ...shapes: Shape[]): this {
		this.grid = null;
		for (const s of shapes) this.puts.push({ s, f: s.f, k, how: KEEP });
		return this;
	}

	/** Furrows and ridges (see `furrow`), or anything that says how far in the surface goes at a point. */
	mark(...shapes: Shape[]): this {
		this.grid = null;
		this.marks.push(...shapes);
		return this;
	}

	f = (x: number, y: number, z: number): number => {
		const grid = this.grid ?? this.lay();
		const { lo, hi } = this;
		if (x < lo[0] || y < lo[1] || z < lo[2] || x >= hi[0] || y >= hi[1] || z >= hi[2]) return this.all(x, y, z);
		const i = ((x - lo[0]) / CELL) | 0;
		const j = ((y - lo[1]) / CELL) | 0;
		const k = ((z - lo[2]) / CELL) | 0;
		const at = (i * this.ny + j) * this.nz + k;
		const n = grid[at] as number;
		const cell = n > 0 ? (this.cells[n] as Cell) : this.look(at, i, j, k);
		return this.fold(cell.puts, cell.marks, x, y, z);
	};

	/** Asked with nothing left out. */
	private all(x: number, y: number, z: number): number {
		return this.fold(
			this.puts,
			this.marks.map((m) => m.f),
			x,
			y,
			z,
		);
	}

	private fold(puts: readonly Put[], marks: readonly Field[], x: number, y: number, z: number): number {
		let d = 1e3;
		for (let n = 0; n < puts.length; n++) {
			const { f, k, how } = puts[n] as Put;
			const v = f(x, y, z);
			if (how === ADD) {
				const h = k - Math.abs(d - v);
				if (v < d) d = v;
				if (h > 0) d -= (h * h) / (4 * k);
			} else {
				const u = how === CUT ? -v : v;
				const h = k - Math.abs(d - u);
				if (u > d) d = u;
				if (h > 0) d += (h * h) / (4 * k);
			}
		}
		for (let n = 0; n < marks.length; n++) d += (marks[n] as Field)(x, y, z);
		return d;
	}

	/** Its cells laid out, none of them looked at yet. */
	private lay(): Int32Array {
		const there = this.puts.filter((p) => p.how === ADD).map((p) => p.s);
		const edge = (k: 0 | 1 | 2, way: 1 | -1) => way * (Math.max(...there.map((s) => way * s.c[k] + s.r)) + ROUND);
		// (Nobody asks about the right half, but for a hair's breadth of it.)
		const lo: P = [Math.max(-ROUND, edge(0, -1)), edge(1, -1), edge(2, -1)];
		const hi: P = [edge(0, 1), edge(1, 1), edge(2, 1)];
		this.lo = lo;
		this.hi = hi;
		const nx = Math.ceil((hi[0] - lo[0]) / CELL) + 1;
		this.ny = Math.ceil((hi[1] - lo[1]) / CELL) + 1;
		this.nz = Math.ceil((hi[2] - lo[2]) / CELL) + 1;
		// (The first of them is nobody's: nought is a cell not looked at.)
		this.cells = [{ puts: [], marks: [] }];
		this.grid = new Int32Array(nx * this.ny * this.nz);
		return this.grid;
	}

	/** What has a say in a cell: worked out at its middle, with room for all that anything can change by from there to its corners. */
	private look(at: number, i: number, j: number, k: number): Cell {
		const { lo } = this;
		const x = lo[0] + (i + 0.5) * CELL;
		const y = lo[1] + (j + 0.5) * CELL;
		const z = lo[2] + (k + 0.5) * CELL;
		const slack = 2 * REACH * STEEP;
		let puts: Put[] = [];
		let d = 1e3;
		for (const p of this.puts) {
			const v = p.f(x, y, z);
			const u = p.how === CUT ? -v : v;
			if (p.how === ADD) {
				if (u >= d + p.k + slack) continue;
				// (All that came before it is well outside it: it's as if they weren't there.)
				if (u + p.k + slack <= d) puts = [];
				d = smin(d, u, p.k);
			} else {
				if (u <= d - p.k - slack) continue;
				d = smax(d, u, p.k);
			}
			puts.push(p);
		}
		const cell: Cell = {
			puts: puts.map((p) => (p.s.near ? { ...p, f: p.s.near(x, y, z, REACH) } : p)),
			marks: this.marks
				.filter((m) => (x - m.c[0]) ** 2 + (y - m.c[1]) ** 2 + (z - m.c[2]) ** 2 < (m.r + REACH) ** 2)
				.map((m) => m.near?.(x, y, z, REACH) ?? m.f),
		};
		(this.grid as Int32Array)[at] = this.cells.length;
		this.cells.push(cell);
		return cell;
	}
}

/** The way a field's surface faces at a point (and how fast it changes there: 1 for a true distance). */
export function facing(f: Field, x: number, y: number, z: number, n: P, h = 0.0015): number {
	const a = f(x + h, y - h, z - h);
	const b = f(x - h, y - h, z + h);
	const c = f(x - h, y + h, z - h);
	const d = f(x + h, y + h, z + h);
	const gx = a - b - c + d;
	const gy = -a - b + c + d;
	const gz = -a + b - c + d;
	const l = Math.sqrt(gx * gx + gy * gy + gz * gz) || 1;
	n[0] = gx / l;
	n[1] = gy / l;
	n[2] = gz / l;
	return l / (4 * h);
}
