import type { CityDef } from "../content/city";
import { CAST, INSETS, type InsetKind, MARKINGS, type MarkStone, RELAID } from "../content/streetMarks";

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
 *   is cut to a sliver beside one. (The petrol station's forecourt is cast in
 *   big slabs instead, which break into stones of their own.)
 * - `plaza`: the square in the middle, big square stone slabs.
 * - `kerb`: the band of long kerb stones round the edge of a pavement, and of
 *   the plaza (their faces go down to the road: see kerbs.ts).
 * - `cover`: an iron cover or a gutter's grate, let into any of them.
 * - `none`: indoors (the floor of a building's ground storey).
 *
 * And what's set into it all to tell one street from the next
 * (src/content/streetMarks.ts): markings, of paler setts among the rest, and
 * what's let in, each laid like a little pavement of its own.
 *
 * The shader mirrors these sums exactly. A stone's numbers (its id, a
 * course's length and offset) come from whole numbers by integer arithmetic
 * (`stoneHash`), so the graphics card gets the very same bits.
 */

export type StoneKind = "sett" | "flag" | "plaza" | "kerb" | "cover" | "none";

export const PAVING = {
	/** How far a pavement reaches out round a building (metres). */
	pad: 2.5,
	/** The plaza: half this either way of the middle, its kerb and all. */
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
	/**
	 * Concrete cast on the spot (`CAST`): slabs of so many stones each way, whole ones from kerb to kerb, each stone
	 * at least so big. The stones are what it breaks into: until it does there's nothing to see of them, only the
	 * joints round each slab.
	 */
	cast: { w: 1.5, d: 1.15, stones: 3, joint: 0.011 },
	/** Plaza slabs: square. */
	plaza: { size: 1.5, joint: 0.005 },
	/**
	 * Kerb stones: the band's width, and each stone's length along it (from 0, every `length`). Pavements' edges are
	 * on a grid as fine as the band is wide, which is the ground's own (`TERRAIN.cell`): so it can go down there.
	 */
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
	/** (8 to 11 are the floors': `FLOOR_SALT`.) */
	cast: 12,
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
	/** Every other row moved along by half a flag, all of them in line, or cast in slabs (`PAVING.cast`). */
	bond: "stretcher" | "stack" | "cast";
}

/** Something let into the ground: what it is, where, and how its stones (one, or a few side by side) are laid. */
export interface LaidInset {
	of: InsetKind;
	at: GroundRect;
	lay: FlagLay;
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
	/** The number its tone and its grain go by, where that isn't its own: the slab's it was cast in. */
	slab?: number;
	/** What it is, where it isn't its kind's ordinary stone: a marking's sett, or one of what's let in. */
	inlay?: MarkStone | InsetKind;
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

/** The pavement round each building (its outer edge is the kerb's, to the nearest quarter of a metre). */
export function pavements(city: CityDef): GroundRect[] {
	const pad = PAVING.pad;
	const w = PAVING.kerb.width;
	const near = (v: number) => Math.round(v / w) * w;
	return city.structures.map((s) => ({
		x0: near(s.center.x - s.size.x / 2 - pad),
		z0: near(s.center.z - s.size.z / 2 - pad),
		x1: near(s.center.x + s.size.x / 2 + pad),
		z1: near(s.center.z + s.size.z / 2 + pad),
	}));
}

/**
 * How the flags of a pavement are laid (`at`: its place among the pavements): whole ones from kerb to kerb, each way
 * (`cast`: whole slabs of concrete).
 */
export function flagLay(r: GroundRect, at = 0, cast = false): FlagLay {
	const K = PAVING.kerb.width;
	const F = cast ? PAVING.cast : PAVING.flag;
	const by = cast ? PAVING.cast.stones : 1;
	// (The nearest size up, never down: with its half-flag shift, a row of smaller ones leaves a sliver at the wall.)
	const size = (across: number, least: number) => across / (by * Math.max(1, Math.floor(across / (least * by) + 1e-6)));
	return {
		x0: r.x0 + K,
		z0: r.z0 + K,
		w: size(r.x1 - r.x0 - 2 * K, F.w),
		d: size(r.z1 - r.z0 - 2 * K, F.d),
		first: at * 64,
		bond: cast ? "cast" : "stretcher",
	};
}

/** What's let into the ground, laid (`after`: how many pavements there are, whose flags' numbers come first). */
function letIn(after: number): LaidInset[] {
	return INSETS.map(({ of, at, grid = [1, 1] }, i) => ({
		of,
		at,
		lay: {
			x0: at.x0,
			z0: at.z0,
			w: (at.x1 - at.x0) / grid[0],
			d: (at.z1 - at.z0) / grid[1],
			first: (after + i) * 64,
			bond: "stack",
		},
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
	/** The pavements, in the order they're laid: where two meet, the later one's flags lie over the earlier's. */
	readonly pavements: GroundRect[];
	/** How each pavement's flags are laid. */
	readonly flags: FlagLay[];
	readonly indoors: GroundRect[];
	/** What's let into the ground. */
	readonly insets: readonly LaidInset[];
	readonly half: number;

	/** Each block of the layout (`PAVING.blocks` square, rows along z from −half): 1 where the setts are laid along x. */
	readonly settLay: Uint8Array;
	/** The pavements that reach each of those blocks, the last laid first: two to a block, by number from 1 (0: none). */
	readonly reach: Uint8Array;
	/** The marking whose setts reach each block, and what's let in there: by number from 1 (0: none), one of each. */
	readonly marked: Uint8Array;
	readonly letIn: Uint8Array;

	constructor(city: CityDef) {
		this.pavements = pavements(city);
		this.flags = this.pavements.map((r, i) => flagLay(r, i, CAST.includes(city.structures[i]?.name ?? "")));
		this.indoors = indoors(city);
		this.insets = letIn(this.pavements.length);
		this.half = city.halfSize;
		this.settLay = this.laySetts();
		this.reach = this.reachOf();
		// (A sett is a marking's by its middle: half of the longest may lie in the next block.)
		this.marked = this.blocksOf(MARKINGS, Math.max(...PAVING.sett.lengths) / 2);
		this.letIn = this.blocksOf(this.insets, 0);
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
		return this.settLay[this.blockAt(x, z)] === 1;
	}

	/** Which block of the layout a point is in. */
	private blockAt(x: number, z: number): number {
		const n = PAVING.blocks;
		const at = (v: number) => Math.max(0, Math.min(n - 1, Math.floor((v + this.half) / this.block)));
		return at(z) * n + at(x);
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
				road[j * n + i] = this.laidAt(-this.half + (i + 0.5) * b, -this.half + (j + 0.5) * b) === "sett" ? 1 : 0;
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

	/** Which of some rectangles comes within `near` of each block of the layout: its number from 1 (0: none). */
	private blocksOf(list: readonly { at: GroundRect }[], near: number): Uint8Array {
		const n = PAVING.blocks;
		const out = new Uint8Array(n * n);
		const from = (v: number) => Math.max(0, Math.floor((v - near + this.half) / this.block + 1e-6));
		const to = (v: number) => Math.min(n - 1, Math.ceil((v + near + this.half) / this.block - 1e-6) - 1);
		for (const [k, { at }] of list.entries()) {
			for (let j = from(at.z0); j <= to(at.z1); j++) out.fill(k + 1, j * n + from(at.x0), j * n + to(at.x1) + 1);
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

	/** What's let into the ground at a point. */
	private insetAt(x: number, z: number): LaidInset | undefined {
		const inset = this.insets[(this.letIn[this.blockAt(x, z)] as number) - 1];
		return inset && inside(inset.at, x, z) ? inset : undefined;
	}

	/**
	 * What a sett is of, if it's one of a marking's: its middle within the rectangle, near enough the edge for an
	 * outline and in one of its stripes, and it hasn't been relaid since. (The shader does these sums too.)
	 */
	private markingOf(s: Stone): MarkStone | undefined {
		const m = MARKINGS[(this.marked[this.blockAt(s.cx, s.cz)] as number) - 1];
		if (!m) return undefined;
		const { at, line = Number.POSITIVE_INFINITY, stripes } = m;
		const toEdge = Math.min(s.cx - at.x0, at.x1 - s.cx, s.cz - at.z0, at.z1 - s.cz);
		if (toEdge < 0 || toEdge > line) return undefined;
		if (stripes) {
			const along = (s.cx - at.x0) / (stripes.x ?? Infinity) + (s.cz - at.z0) / (stripes.z ?? Infinity);
			if (along - Math.floor(along) > stripes.share) return undefined;
		}
		return hash(s.id + 0.57) < RELAID ? undefined : m.of;
	}

	/** What the ground is made of at a point. */
	kindAt(x: number, z: number): StoneKind {
		const inset = this.insetAt(x, z);
		return inset ? kindOf(inset) : this.laidAt(x, z);
	}

	/** And what it was laid with, before anything was let into it. */
	private laidAt(x: number, z: number): StoneKind {
		for (const r of this.indoors) if (inside(r, x, z)) return "none";
		const out = Math.max(Math.abs(x), Math.abs(z));
		// (Right on the line it's the plaza's, as the shader has it: a pavement whose flags start there has none on it.)
		if (out <= PAVING.plazaHalf - PAVING.kerb.width) return "plaza";
		if (this.flagsAt(x, z) >= 0) return "flag";
		return out < PAVING.plazaHalf || this.pavements.some((r) => inside(r, x, z)) ? "kerb" : "sett";
	}

	/** Which way the kerb at a point runs: along x (true) or along z. A corner is the one's that runs along x. */
	kerbAlongX(x: number, z: number): boolean {
		return this.kerbAt(x, z).alongX;
	}

	/** The stone a point lies on (`none` indoors). */
	stoneAt(x: number, z: number): Stone {
		const inset = this.insetAt(x, z);
		if (inset) return { ...stoneOf(kindOf(inset), x, z, true, 0, inset.lay), inlay: inset.of };
		const kind = this.laidAt(x, z);
		if (kind === "kerb") {
			const { alongX, mid } = this.kerbAt(x, z);
			return stoneOf(kind, x, z, alongX, mid);
		}
		if (kind === "flag") return stoneOf(kind, x, z, true, 0, this.flags[this.flagsAt(x, z)]);
		if (kind !== "sett") return stoneOf(kind, x, z);
		const sett = stoneOf(kind, x, z, this.settAlongX(x, z));
		sett.inlay = this.markingOf(sett);
		return sett;
	}

	/** Every sett of the markings (to paint them one by one). */
	markedSetts(): Stone[] {
		const out = new Map<string, Stone>();
		const S = PAVING.sett;
		for (const { at } of MARKINGS) {
			// (Two steps to the shortest sett, either way it's laid.)
			for (let z = at.z0 + S.course / 2; z < at.z1; z += S.course / 2) {
				for (let x = at.x0 + S.course / 2; x < at.x1; x += S.course / 2) {
					const s = this.stoneAt(x, z);
					if (s.kind === "sett" && s.inlay) out.set(`${s.cx.toFixed(4)},${s.cz.toFixed(4)}`, s);
				}
			}
		}
		return [...out.values()];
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

	/** The plaza's own kerb: its edge all the way round, but for where a pavement's flags go over it. */
	plazaKerb(): GroundRect[] {
		const w = PAVING.kerb.width;
		const p = PAVING.plazaHalf;
		const strips: GroundRect[] = [];
		for (const alongX of [true, false]) {
			// (Along x right to the corners, as any kerb.)
			const end = alongX ? p : p - w;
			for (const from of [-p, p - w]) {
				let last: GroundRect | null = null;
				for (let t = -end; t < end - w / 2; t += w) {
					const [x, z] = alongX ? [t, from] : [from, t];
					if (this.flagsAt(x + w / 2, z + w / 2) >= 0) last = null;
					else if (last) [last.x1, last.z1] = [x + w, z + w];
					else {
						last = { x0: x, z0: z, x1: x + w, z1: z + w };
						strips.push(last);
					}
				}
			}
		}
		return strips;
	}

	/**
	 * The kerb a point is on: which way it runs, and the middle of its band (across it). The kerbs that run along x
	 * go right to the corners, and those along z stop at them: split between the two, a corner stone was cut along
	 * a diagonal. (Round the plaza, it's the plaza's, whatever else comes up to it.)
	 */
	private kerbAt(x: number, z: number): { alongX: boolean; mid: number } {
		const w = PAVING.kerb.width;
		const p = PAVING.plazaHalf;
		if (Math.max(Math.abs(x), Math.abs(z)) < p) {
			const alongX = p - Math.abs(z) < w;
			return { alongX, mid: ((alongX ? z : x) < 0 ? -1 : 1) * (p - w / 2) };
		}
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

/** The kind of stone each thing let into the ground is: its slabs are flags, the rest covers. */
const kindOf = (inset: LaidInset): StoneKind => (inset.of === "blisters" ? "flag" : "cover");

/** Flags on no pavement in particular: from the plaza's edge, at their least size. */
const PLAIN: FlagLay = {
	x0: PAVING.origin,
	z0: PAVING.origin,
	w: PAVING.flag.w,
	d: PAVING.flag.d,
	first: 0,
	bond: "stretcher",
};

/**
 * The stone of a kind a point lies on, by the sums the shader does too.
 * `alongX`: for a sett, which way it's laid (its long side, and its course,
 * along x, or along z); for a kerb, which way it runs. For a kerb, the middle
 * of its band across; for a flag or a cover, how its pavement's (or what's let
 * in there) are laid.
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
		case "flag":
		case "cover": {
			const fz = (z - lay.z0) / lay.d;
			const j = Math.floor(fz);
			const off = lay.bond === "stretcher" ? (((j % 2) + 2) % 2) * 0.5 * lay.w : 0;
			const fx = (x - lay.x0 + off) / lay.w;
			const i = Math.floor(fx);
			const n = PAVING.cast.stones;
			return {
				kind,
				cx: lay.x0 + (i + 0.5) * lay.w - off,
				cz: lay.z0 + (j + 0.5) * lay.d,
				hx: lay.w / 2,
				hz: lay.d / 2,
				u: fx - i,
				v: fz - j,
				id: stoneHash(i + lay.first, j, SALT.flag),
				...(lay.bond === "cast" && {
					slab: stoneHash(Math.floor(i / n) + lay.first, Math.floor(j / n), SALT.cast),
				}),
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
