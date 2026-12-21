import type { CityDef } from "../content/city";

/**
 * How the street is laid, stone by stone: what each spot of the ground is
 * made of, and which stone of it a point lies on. Only to look at (the
 * simulation's floor is flat), and headless, so the ground's shader and
 * whatever breaks the stones (`pavingDamage.ts`) agree on where each is.
 *
 * - `sett`: the roads, cobbled with small granite setts in courses across
 *   z, each course its own length of sett and its own offset (a random
 *   bond, as setts are laid).
 * - `flag`: the pavements round the buildings, concrete flags laid in a
 *   stretcher bond.
 * - `plaza`: the square in the middle, big square stone slabs.
 * - `kerb`: the band of long kerb stones round the edge of a pavement.
 * - `none`: indoors (the floor of a building's ground storey).
 *
 * The shader mirrors these sums exactly (`hash` is written so it gives the
 * same answers in 32-bit floats on the graphics card as here: see `f32`).
 */

export type StoneKind = "sett" | "flag" | "plaza" | "kerb" | "none";

export const PAVING = {
	/** How far a pavement reaches out round a building (metres). */
	pad: 2.5,
	/** The plaza: half this either way of the middle. */
	plazaHalf: 11,
	/** Where the flags' and the plaza's grid starts (the plaza's edge). */
	origin: -11,
	/** Setts: each course this deep (along z); its setts one of `lengths` long (along x), chosen by the course. */
	sett: { course: 0.12, lengths: [0.16, 0.18, 0.2, 0.22, 0.24], joint: 0.011 },
	/** Flags: so wide (along x) by so deep (along z), every other row moved along half a flag. */
	flag: { w: 0.9, d: 0.6, joint: 0.004 },
	/** Plaza slabs: square. */
	plaza: { size: 1.5, joint: 0.005 },
	/** Kerb stones: the band's width, and each stone's length along it (from 0, every `length`). */
	kerb: { width: 0.25, length: 1, joint: 0.004 },
} as const;

/** A rectangle of ground (metres). */
export interface GroundRect {
	x0: number;
	z0: number;
	x1: number;
	z1: number;
}

/** One stone: what it is, its middle, half its size each way, and where the point asked about lies on it (0..1 each way). */
export interface Stone {
	kind: StoneKind;
	cx: number;
	cz: number;
	hx: number;
	hz: number;
	u: number;
	v: number;
	/** A steady number for the stone (0..1): the same stone always has the same one. */
	id: number;
}

/** A float rounded as the graphics card keeps it. */
const f32 = Math.fround;
const fract = (v: number) => f32(v - Math.floor(v));

/**
 * A steady number in 0..1 for `n` (Dave Hoskins' "hash without sine"),
 * rounded to 32 bits at each step so the shader's copy of it agrees.
 * Shader: `p = fract(n * 0.1031); p = p * (p + 33.33); p = p * (p + p); fract(p)`.
 */
export function hash(n: number): number {
	let p = fract(f32(f32(n) * f32(0.1031)));
	p = f32(p * f32(p + f32(33.33)));
	p = f32(p * f32(p + p));
	return fract(p);
}

/** The pavement round each building (its outer edge is the kerb's). */
export function pavements(city: CityDef): GroundRect[] {
	const pad = PAVING.pad;
	return city.structures.map((s) => ({
		x0: s.center.x - s.size.x / 2 - pad,
		z0: s.center.z - s.size.z / 2 - pad,
		x1: s.center.x + s.size.x / 2 + pad,
		z1: s.center.z + s.size.z / 2 + pad,
	}));
}

/** The ground storeys' floors (indoors). */
export function indoors(city: CityDef): GroundRect[] {
	const out: GroundRect[] = [];
	for (const s of city.structures) {
		const space = s.inside?.space;
		if (space) out.push({ x0: space.min.x, z0: space.min.z, x1: space.max.x, z1: space.max.z });
	}
	return out;
}

const inside = (r: GroundRect, x: number, z: number, inset = 0) =>
	x >= r.x0 + inset && x < r.x1 - inset && z >= r.z0 + inset && z < r.z1 - inset;

/** How a city's ground is laid. */
export class Paving {
	readonly pavements: GroundRect[];
	readonly indoors: GroundRect[];
	readonly half: number;

	constructor(city: CityDef) {
		this.pavements = pavements(city);
		this.indoors = indoors(city);
		this.half = city.halfSize;
	}

	/** What the ground is made of at a point. */
	kindAt(x: number, z: number): StoneKind {
		for (const r of this.indoors) if (inside(r, x, z)) return "none";
		const p = PAVING.plazaHalf;
		if (Math.abs(x) < p && Math.abs(z) < p) return "plaza";
		let edge = false;
		for (const r of this.pavements) {
			if (inside(r, x, z, PAVING.kerb.width)) return "flag";
			if (inside(r, x, z)) edge = true;
		}
		return edge ? "kerb" : "sett";
	}

	/** Which way the kerb at a point runs: along x (true) or along z, by the nearest edge of a pavement it's on. */
	kerbAlongX(x: number, z: number): boolean {
		let best = Number.POSITIVE_INFINITY;
		let alongX = true;
		for (const r of this.pavements) {
			if (!inside(r, x, z)) continue;
			const toZ = Math.min(z - r.z0, r.z1 - z);
			const toX = Math.min(x - r.x0, r.x1 - x);
			if (toZ < best) {
				best = toZ;
				alongX = true;
			}
			if (toX < best) {
				best = toX;
				alongX = false;
			}
		}
		return alongX;
	}

	/** The stone a point lies on (`none` indoors). */
	stoneAt(x: number, z: number): Stone {
		const kind = this.kindAt(x, z);
		return stoneOf(kind, x, z, kind === "kerb" ? this.kerbAlongX(x, z) : true, this.kerbBand(x, z));
	}

	/** Every stone of a kind... of any kind, that a circle touches (by their middles within `r` + their size). */
	stonesNear(x: number, z: number, r: number): Stone[] {
		const seen = new Set<string>();
		const out: Stone[] = [];
		// (Sampled finer than the smallest stone, so none is missed.)
		const step = 0.05;
		const n = Math.ceil(r / step);
		for (let j = -n; j <= n; j++) {
			for (let i = -n; i <= n; i++) {
				const px = x + i * step;
				const pz = z + j * step;
				if (Math.hypot(px - x, pz - z) > r) continue;
				const s = this.stoneAt(px, pz);
				if (s.kind === "none") continue;
				const key = `${s.kind}:${s.cx.toFixed(3)}:${s.cz.toFixed(3)}`;
				if (seen.has(key)) continue;
				seen.add(key);
				out.push(s);
			}
		}
		return out;
	}

	/** The middle (across it) of the kerb band a point is on, if it's on one: for laying its stones. */
	private kerbBand(x: number, z: number): number {
		const w = PAVING.kerb.width;
		let best = Number.POSITIVE_INFINITY;
		let mid = 0;
		for (const r of this.pavements) {
			if (!inside(r, x, z)) continue;
			for (const [d, m] of [
				[z - r.z0, r.z0 + w / 2],
				[r.z1 - z, r.z1 - w / 2],
				[x - r.x0, r.x0 + w / 2],
				[r.x1 - x, r.x1 - w / 2],
			] as const) {
				if (d < best) {
					best = d;
					mid = m;
				}
			}
		}
		return mid;
	}
}

/**
 * The stone of a kind a point lies on, by the sums the shader does too.
 * For a kerb: which way it runs, and the middle of its band across.
 */
export function stoneOf(kind: StoneKind, x: number, z: number, kerbAlongX = true, kerbMid = 0): Stone {
	switch (kind) {
		case "sett": {
			const S = PAVING.sett;
			const fz = z / S.course;
			const j = Math.floor(fz);
			const pick = Math.min(S.lengths.length - 1, Math.floor(hash(j) * S.lengths.length));
			const len = S.lengths[pick] as number;
			// (Each course moved along by a quarter of a sett or more, so no joint runs on into the next course's.)
			const off = len * (0.25 + 0.5 * hash(j + 0.5));
			const fx = (x + off) / len;
			const i = Math.floor(fx);
			return {
				kind,
				cx: (i + 0.5) * len - off,
				cz: (j + 0.5) * S.course,
				hx: len / 2,
				hz: S.course / 2,
				u: fx - i,
				v: fz - j,
				id: hash(i * 7.13 + j * 157.31),
			};
		}
		case "flag": {
			const F = PAVING.flag;
			const fz = (z - PAVING.origin) / F.d;
			const j = Math.floor(fz);
			const off = (((j % 2) + 2) % 2) * 0.5 * F.w;
			const fx = (x - PAVING.origin + off) / F.w;
			const i = Math.floor(fx);
			return {
				kind,
				cx: PAVING.origin + (i + 0.5) * F.w - off,
				cz: PAVING.origin + (j + 0.5) * F.d,
				hx: F.w / 2,
				hz: F.d / 2,
				u: fx - i,
				v: fz - j,
				id: hash(i * 7.13 + j * 157.31 + 0.25),
			};
		}
		case "plaza": {
			const P = PAVING.plaza.size;
			const fx = (x - PAVING.origin) / P;
			const fz = (z - PAVING.origin) / P;
			const i = Math.floor(fx);
			const j = Math.floor(fz);
			return {
				kind,
				cx: PAVING.origin + (i + 0.5) * P,
				cz: PAVING.origin + (j + 0.5) * P,
				hx: P / 2,
				hz: P / 2,
				u: fx - i,
				v: fz - j,
				id: hash(i * 7.13 + j * 157.31 + 0.5),
			};
		}
		case "kerb": {
			const K = PAVING.kerb;
			const along = kerbAlongX ? x : z;
			const f = along / K.length;
			const i = Math.floor(f);
			const mid = (i + 0.5) * K.length;
			const across = (kerbAlongX ? z : x) - kerbMid;
			return {
				kind,
				cx: kerbAlongX ? mid : kerbMid,
				cz: kerbAlongX ? kerbMid : mid,
				hx: kerbAlongX ? K.length / 2 : K.width / 2,
				hz: kerbAlongX ? K.width / 2 : K.length / 2,
				u: kerbAlongX ? f - i : across / K.width + 0.5,
				v: kerbAlongX ? across / K.width + 0.5 : f - i,
				id: hash(i * 7.13 + kerbMid * 3.7 + 0.75),
			};
		}
		default:
			return { kind: "none", cx: x, cz: z, hx: 0, hz: 0, u: 0, v: 0, id: 0 };
	}
}
