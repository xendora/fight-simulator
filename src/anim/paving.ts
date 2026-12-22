import type { CityDef } from "../content/city";

/**
 * How the street is laid, stone by stone: what each spot of the ground is
 * made of, and which stone of it a point lies on. Only to look at (the
 * simulation's floor is flat), and headless, so the ground's shader and
 * whatever breaks the stones (`pavingDamage.ts`) agree on where each is.
 *
 * - `sett`: the roads, cobbled with small granite setts in courses laid
 *   across the traffic (on a road that runs along x the courses run along z,
 *   and the other way about: `Paving.settAlongX`, decided a block at a time),
 *   each course its own length of sett and its own offset (a random bond, as
 *   setts are laid).
 * - `flag`: the pavements round the buildings, concrete flags laid in a
 *   stretcher bond, each pavement's from its own kerbs (`flagLay`), so none
 *   is cut to a sliver beside one.
 * - `plaza`: the square in the middle, big square stone slabs.
 * - `kerb`: the band of long kerb stones round the edge of a pavement.
 * - `none`: indoors (the floor of a building's ground storey).
 *
 * The shader mirrors these sums exactly. A stone's numbers (its id, a
 * course's length and offset) come from whole numbers by integer arithmetic
 * (`stoneHash`), so the graphics card gets the very same bits.
 */

export type StoneKind = "sett" | "flag" | "plaza" | "kerb" | "none";

export const PAVING = {
	/** How far a pavement reaches out round a building (metres). */
	pad: 2.5,
	/** The plaza: half this either way of the middle. */
	plazaHalf: 11,
	/** Where the plaza's grid starts (its edge). */
	origin: -11,
	/** Setts: each course this deep (along z); its setts one of `lengths` long (along x), chosen by the course. */
	sett: { course: 0.12, lengths: [0.16, 0.18, 0.2, 0.22, 0.24], joint: 0.011 },
	/**
	 * Flags: at least so wide (along x) by so deep (along z), every other row moved along half a flag. Each
	 * pavement's are as much bigger as it takes for whole ones to fill it from kerb to kerb (`flagLay`).
	 */
	flag: { w: 0.9, d: 0.6, joint: 0.004 },
	/** Plaza slabs: square. */
	plaza: { size: 1.5, joint: 0.005 },
	/** Kerb stones: the band's width, and each stone's length along it (from 0, every `length`). */
	kerb: { width: 0.25, length: 1, joint: 0.004 },
	/**
	 * Which way the setts are laid is decided in square blocks, this many across the block (so a block is 16 of
	 * the street mask's texels, and where two blocks are laid differently the seam is straight).
	 */
	blocks: 64,
} as const;

/** The salts `stoneHash` is given for each kind of stone and each thing about it. */
export const SALT = {
	sett: 0,
	settTurned: 1,
	flag: 2,
	plaza: 3,
	kerb: 4,
	kerbAlongZ: 5,
	course: 6,
	courseTurned: 7,
} as const;

/** A rectangle of ground (metres). */
export interface GroundRect {
	x0: number;
	z0: number;
	x1: number;
	z1: number;
}

/** How a pavement's flags are laid: from the first corner inside its kerbs, each so wide (along x) by so deep (along z). */
export interface FlagLay {
	x0: number;
	z0: number;
	w: number;
	d: number;
	/** Added to the number of a flag along its row, so that no two pavements' flags are the same stones. */
	first: number;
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

/**
 * A steady number in 0..1 for two whole numbers (each within ±4000) and a
 * salt, by integer arithmetic only (a PCG hash), so the shader's copy
 * (`stoneHashNode` in src/render/street.ts) gives the very same number:
 * floating-point sums can be rounded differently on a graphics card.
 */
export function stoneHash(a: number, b: number, salt: number): number {
	const n = (a + 4096 + Math.imul(b + 4096, 8192) + Math.imul(salt, 67108864)) >>> 0;
	const state = (Math.imul(n, 747796405) + 2891336453) >>> 0;
	const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
	return (((word >>> 22) ^ word) >>> 8) / 16777216;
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

/** How the flags of a pavement are laid (`at`: its place among the pavements): whole ones from kerb to kerb, each way. */
export function flagLay(r: GroundRect, at = 0): FlagLay {
	const K = PAVING.kerb.width;
	const F = PAVING.flag;
	// (The nearest size up, never down: with its half-flag shift, a row of smaller ones leaves a sliver at the wall.)
	const size = (across: number, least: number) => across / Math.max(1, Math.floor(across / least + 1e-6));
	return {
		x0: r.x0 + K,
		z0: r.z0 + K,
		w: size(r.x1 - r.x0 - 2 * K, F.w),
		d: size(r.z1 - r.z0 - 2 * K, F.d),
		first: at * 64,
	};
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
	/** The pavements, in the order they're laid: where two meet, the later one's flags lie over the earlier's. */
	readonly pavements: GroundRect[];
	/** How each pavement's flags are laid. */
	readonly flags: FlagLay[];
	readonly indoors: GroundRect[];
	readonly half: number;

	/** Each block of the layout (`PAVING.blocks` square, rows along z from −half): 1 where the setts are laid along x. */
	readonly settLay: Uint8Array;
	/** The pavements that reach each of those blocks, the last laid first: two to a block, by number from 1 (0: none). */
	readonly reach: Uint8Array;

	constructor(city: CityDef) {
		this.pavements = pavements(city);
		this.flags = this.pavements.map(flagLay);
		this.indoors = indoors(city);
		this.half = city.halfSize;
		this.settLay = this.laySetts();
		this.reach = this.reachOf();
	}

	/** The side of a block of the setts' layout (metres). */
	get block(): number {
		return (2 * this.half) / PAVING.blocks;
	}

	/**
	 * Which way the setts at a point are laid: along x (their long side, and
	 * the courses, along x: across a road that runs along z) or along z.
	 */
	settAlongX(x: number, z: number): boolean {
		const n = PAVING.blocks;
		const i = Math.max(0, Math.min(n - 1, Math.floor((x + this.half) / this.block)));
		const j = Math.max(0, Math.min(n - 1, Math.floor((z + this.half) / this.block)));
		return this.settLay[j * n + i] === 1;
	}

	/**
	 * Lay the setts across the traffic: each block of road is looked along
	 * both ways, and the setts are laid across the way it runs further (at a
	 * junction, the longer road's way); then each block goes the way most of
	 * those round it go, twice, so a stray block doesn't stand out.
	 */
	private laySetts(): Uint8Array {
		const n = PAVING.blocks;
		const b = this.block;
		const road = new Uint8Array(n * n);
		for (let j = 0; j < n; j++) {
			for (let i = 0; i < n; i++) {
				road[j * n + i] = this.kindAt(-this.half + (i + 0.5) * b, -this.half + (j + 0.5) * b) === "sett" ? 1 : 0;
			}
		}
		const on = (i: number, j: number) => i >= 0 && j >= 0 && i < n && j < n && road[j * n + i] === 1;
		let lay = new Uint8Array(n * n).fill(1);
		for (let j = 0; j < n; j++) {
			for (let i = 0; i < n; i++) {
				if (!on(i, j)) continue;
				let a = i;
				while (on(a - 1, j)) a--;
				let c = i;
				while (on(c + 1, j)) c++;
				let d = j;
				while (on(i, d - 1)) d--;
				let e = j;
				while (on(i, e + 1)) e++;
				// (A road running along x has its setts laid along z.)
				lay[j * n + i] = c - a >= e - d ? 0 : 1;
			}
		}
		for (let pass = 0; pass < 2; pass++) {
			const next = lay.slice();
			for (let j = 0; j < n; j++) {
				for (let i = 0; i < n; i++) {
					if (!on(i, j)) continue;
					let votes = 0;
					let count = 0;
					for (let dj = -1; dj <= 1; dj++) {
						for (let di = -1; di <= 1; di++) {
							if (!on(i + di, j + dj)) continue;
							count++;
							votes += lay[(j + dj) * n + i + di] as number;
						}
					}
					if (votes * 2 > count) next[j * n + i] = 1;
					else if (votes * 2 < count) next[j * n + i] = 0;
				}
			}
			lay = next;
		}
		return lay;
	}

	/** Which pavements reach each block of the layout (`reach`). */
	private reachOf(): Uint8Array {
		const n = PAVING.blocks;
		const out = new Uint8Array(n * n * 2);
		for (let j = 0; j < n; j++) {
			for (let i = 0; i < n; i++) {
				const x = -this.half + i * this.block;
				const z = -this.half + j * this.block;
				let k = 0;
				for (let p = this.pavements.length - 1; p >= 0 && k < 2; p--) {
					const r = this.pavements[p] as GroundRect;
					if (r.x0 >= x + this.block || r.x1 <= x || r.z0 >= z + this.block || r.z1 <= z) continue;
					out[(j * n + i) * 2 + k++] = p + 1;
				}
			}
		}
		return out;
	}

	/** Whose flags a point is on: the last pavement laid that has it within its kerbs (-1: none). */
	private flagsAt(x: number, z: number): number {
		for (let p = this.pavements.length - 1; p >= 0; p--) {
			if (inside(this.pavements[p] as GroundRect, x, z, PAVING.kerb.width)) return p;
		}
		return -1;
	}

	/** What the ground is made of at a point. */
	kindAt(x: number, z: number): StoneKind {
		for (const r of this.indoors) if (inside(r, x, z)) return "none";
		const p = PAVING.plazaHalf;
		if (Math.abs(x) < p && Math.abs(z) < p) return "plaza";
		if (this.flagsAt(x, z) >= 0) return "flag";
		return this.pavements.some((r) => inside(r, x, z)) ? "kerb" : "sett";
	}

	/** Which way the kerb at a point runs: along x (true) or along z. A corner is the one's that runs along x. */
	kerbAlongX(x: number, z: number): boolean {
		return this.kerbAt(x, z).alongX;
	}

	/** The stone a point lies on (`none` indoors). */
	stoneAt(x: number, z: number): Stone {
		const kind = this.kindAt(x, z);
		if (kind === "kerb") {
			const { alongX, mid } = this.kerbAt(x, z);
			return stoneOf(kind, x, z, alongX, mid);
		}
		if (kind === "flag") return stoneOf(kind, x, z, true, 0, this.flags[this.flagsAt(x, z)]);
		return stoneOf(kind, x, z, kind === "sett" ? this.settAlongX(x, z) : true);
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

	/**
	 * The kerb a point is on: which way it runs, and the middle of its band (across it). The kerbs that run along x
	 * go right to the corners, and those along z stop at them: split between the two, a corner stone was cut along
	 * a diagonal.
	 */
	private kerbAt(x: number, z: number): { alongX: boolean; mid: number } {
		const w = PAVING.kerb.width;
		let toZ = Number.POSITIVE_INFINITY;
		let toX = Number.POSITIVE_INFINITY;
		let midZ = 0;
		let midX = 0;
		for (const r of this.pavements) {
			if (!inside(r, x, z)) continue;
			const dz = Math.min(z - r.z0, r.z1 - z);
			const dx = Math.min(x - r.x0, r.x1 - x);
			if (dz < toZ) {
				toZ = dz;
				midZ = z - r.z0 < r.z1 - z ? r.z0 + w / 2 : r.z1 - w / 2;
			}
			if (dx < toX) {
				toX = dx;
				midX = x - r.x0 < r.x1 - x ? r.x0 + w / 2 : r.x1 - w / 2;
			}
		}
		return toZ < w ? { alongX: true, mid: midZ } : { alongX: false, mid: midX };
	}
}

/** Flags on no pavement in particular: from the plaza's edge, at their least size. */
const PLAIN: FlagLay = { x0: PAVING.origin, z0: PAVING.origin, w: PAVING.flag.w, d: PAVING.flag.d, first: 0 };

/**
 * The stone of a kind a point lies on, by the sums the shader does too.
 * `alongX`: for a sett, which way it's laid (its long side, and its course,
 * along x, or along z); for a kerb, which way it runs. For a kerb, the middle
 * of its band across; for a flag, how its pavement's are laid.
 */
export function stoneOf(
	kind: StoneKind,
	x: number,
	z: number,
	alongX = true,
	kerbMid = 0,
	lay: FlagLay = PLAIN,
): Stone {
	switch (kind) {
		case "sett": {
			const S = PAVING.sett;
			// (Along the course, and across it.)
			const a = alongX ? x : z;
			const b = alongX ? z : x;
			const fb = b / S.course;
			const j = Math.floor(fb);
			const salt = alongX ? SALT.course : SALT.courseTurned;
			const pick = Math.min(S.lengths.length - 1, Math.floor(stoneHash(j, 0, salt) * S.lengths.length));
			const len = S.lengths[pick] as number;
			// (Each course moved along by a quarter of a sett or more, so no joint runs on into the next course's.)
			const off = len * (0.25 + 0.5 * stoneHash(j, 1, salt));
			const fa = (a + off) / len;
			const i = Math.floor(fa);
			const ca = (i + 0.5) * len - off;
			const cb = (j + 0.5) * S.course;
			return {
				kind,
				cx: alongX ? ca : cb,
				cz: alongX ? cb : ca,
				hx: (alongX ? len : S.course) / 2,
				hz: (alongX ? S.course : len) / 2,
				u: alongX ? fa - i : fb - j,
				v: alongX ? fb - j : fa - i,
				id: stoneHash(i, j, alongX ? SALT.sett : SALT.settTurned),
			};
		}
		case "flag": {
			const fz = (z - lay.z0) / lay.d;
			const j = Math.floor(fz);
			const off = (((j % 2) + 2) % 2) * 0.5 * lay.w;
			const fx = (x - lay.x0 + off) / lay.w;
			const i = Math.floor(fx);
			return {
				kind,
				cx: lay.x0 + (i + 0.5) * lay.w - off,
				cz: lay.z0 + (j + 0.5) * lay.d,
				hx: lay.w / 2,
				hz: lay.d / 2,
				u: fx - i,
				v: fz - j,
				id: stoneHash(i + lay.first, j, SALT.flag),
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
				id: stoneHash(i, j, SALT.plaza),
			};
		}
		case "kerb": {
			const K = PAVING.kerb;
			const kerbAlongX = alongX;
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
				// (The band by its middle, in fortieths of a metre: kerbs' edges are on a 5 cm grid.)
				id: stoneHash(i, Math.round(kerbMid * 40), kerbAlongX ? SALT.kerb : SALT.kerbAlongZ),
			};
		}
		default:
			return { kind: "none", cx: x, cz: z, hx: 0, hz: 0, u: 0, v: 0, id: 0 };
	}
}
