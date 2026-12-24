import { keptArrays, type PutBack } from "./kept";

/**
 * The boundary walls as something that takes damage: each wall's inner face
 * is a grid of depths that impacts dent. A wall never breaks (it is what
 * keeps the fight in), but a body flung into it, a heavy strike or a blast
 * leaves a hollow that stays for the fight.
 *
 * Concrete that's hit spalls: the hollow is broken out in pieces, each a flat
 * fracture plane at its own slant, stepping down in layers to the deepest
 * part, with a sharp, angular cliff at its rim. Round it, the face is left dusty (and a blast
 * blackens it).
 *
 * Purely visual and headless, like the ground's craters (terrain.ts): the
 * simulation's wall stays flat. Dents only ever go into the wall, away from
 * the fighters, so nothing drawn in front of a wall ends up inside it.
 */

export const WALL_DENTS = {
	/** Size of a grid square (metres): fine enough for a broken edge to be sharp. */
	cell: 0.0625,
	/** The deepest a wall can be dented, however many times it's hit (metres). The walls are a metre thick. */
	maxDepth: 0.42,
	/** The most scars remembered (for whoever draws cracks over them). */
	maxScars: 64,
	/** How thick each layer broken out of the face is (metres): a deeper dent steps down in more of them. */
	layer: 0.09,
	/** The most layers a dent steps down in. */
	layers: 3,
	/** The most pieces a dent breaks out in. */
	pieces: 48,
	/** How wide the step from one broken piece down to the next is drawn (metres): over a few grid squares, so the grid draws it as one slope, not a staircase. */
	cliff: 0.08,
	/** How far round a dent the face is left dusty, as a share of its radius. */
	dust: 1.6,
} as const;

/** A wall, as an arena block: where its middle is and half its size each way. */
export interface WallBlock {
	center: { x: number; y: number; z: number };
	half: { x: number; y: number; z: number };
}

/** A dent: on which wall, where on its face (along it, and up it), how wide and how deep. */
export interface Scar {
	face: number;
	u: number;
	v: number;
	radius: number;
	depth: number;
}

/** A piece broken out of a dent: where its middle is (from the dent's), whether it came out, how deep, and its slant. */
interface Piece {
	u: number;
	v: number;
	broken: boolean;
	level: number;
	gu: number;
	gv: number;
}

/** One wall's inner face. */
export class WallFace {
	/** The middle of the face at floor level. */
	readonly x: number;
	readonly z: number;
	/** The way the face looks: into the arena. */
	readonly nx: number;
	readonly nz: number;
	/** Along the face, to the right of someone looking the way it does... seen from above: (nz, −nx). */
	readonly tx: number;
	readonly tz: number;
	readonly length: number;
	readonly height: number;
	/** The floor the wall stands on. */
	readonly base: number;
	/** Squares along it and up it. */
	readonly nu: number;
	readonly nv: number;
	/** How far in each grid point has been pushed (row by row up the wall): 0 is untouched. */
	readonly depths: Float32Array;
	/** How blackened each point is, 0 (clean) to 1. */
	readonly scorch: Float32Array;
	/** How much dust of broken concrete lies on each point, 0 (none) to 1. */
	readonly dust: Float32Array;
	/**
	 * How much of the sky each point sees, 1 (all of it: the face) to 0: a
	 * hollow's floor sees less of it the deeper it is, and less again just under
	 * its rim (`shade`).
	 */
	readonly occlusion: Float32Array;
	/** Which wall it is, numbered as the walls' material numbers them (for where its reinforcement runs). */
	readonly id: number;
	/** The grid points changed since `clean()`: [first column, last column, first row, last row], or null. */
	dirty: [number, number, number, number] | null = null;

	constructor(block: WallBlock, arenaHalf: number, cell: number) {
		const c = block.center;
		const h = block.half;
		// Its thin side tells which way it runs; its inner face is the one toward the middle of the arena.
		const alongX = h.x > h.z;
		if (alongX) {
			this.nx = 0;
			this.nz = c.z > 0 ? -1 : 1;
			this.x = c.x;
			this.z = c.z + this.nz * h.z;
			this.length = Math.min(h.x * 2, arenaHalf * 2);
		} else {
			this.nx = c.x > 0 ? -1 : 1;
			this.nz = 0;
			this.x = c.x + this.nx * h.x;
			this.z = c.z;
			this.length = Math.min(h.z * 2, arenaHalf * 2);
		}
		this.tx = this.nz;
		this.tz = -this.nx;
		this.base = c.y - h.y;
		this.height = h.y * 2;
		this.nu = Math.max(1, Math.round(this.length / cell));
		this.nv = Math.max(1, Math.round(this.height / cell));
		this.depths = new Float32Array((this.nu + 1) * (this.nv + 1));
		this.scorch = new Float32Array(this.depths.length);
		this.dust = new Float32Array(this.depths.length);
		this.occlusion = new Float32Array(this.depths.length).fill(1);
		this.id = (this.nx !== 0 ? 2 : 0) + ((this.nx !== 0 ? this.x : this.z) >= 0 ? 1 : 0);
	}

	/** Where a point in the world is on this face: along it (from its middle), up it, and how far in front of it. */
	locate(p: Readonly<{ x: number; y: number; z: number }>): { u: number; v: number; off: number } {
		const dx = p.x - this.x;
		const dz = p.z - this.z;
		return { u: dx * this.tx + dz * this.tz, v: p.y - this.base, off: dx * this.nx + dz * this.nz };
	}

	/** How far in the face is at a point on it (0 where it's untouched, or off the face). */
	depthAt(u: number, v: number): number {
		const fu = (u + this.length / 2) / (this.length / this.nu);
		const fv = v / (this.height / this.nv);
		if (fu < 0 || fv < 0 || fu >= this.nu || fv >= this.nv) return 0;
		const i = Math.floor(fu);
		const j = Math.floor(fv);
		const tu = fu - i;
		const tv = fv - j;
		const row = this.nu + 1;
		const a = this.depths[j * row + i] as number;
		const b = this.depths[j * row + i + 1] as number;
		const c = this.depths[(j + 1) * row + i] as number;
		const d = this.depths[(j + 1) * row + i + 1] as number;
		return a + (b - a) * tu + (c - a) * tv + (a - b - c + d) * tu * tv;
	}

	/** How much of the sky a point on the face sees (1 off the face). */
	skyAt(u: number, v: number): number {
		const fu = (u + this.length / 2) / (this.length / this.nu);
		const fv = v / (this.height / this.nv);
		if (fu < 0 || fv < 0 || fu >= this.nu || fv >= this.nv) return 1;
		const i = Math.floor(fu);
		const j = Math.floor(fv);
		const tu = fu - i;
		const tv = fv - j;
		const row = this.nu + 1;
		const o = this.occlusion;
		const a = o[j * row + i] as number;
		const b = o[j * row + i + 1] as number;
		const c = o[(j + 1) * row + i] as number;
		const d = o[(j + 1) * row + i + 1] as number;
		return a + (b - a) * tu + (c - a) * tv + (a - b - c + d) * tu * tv;
	}

	clean(): void {
		this.dirty = null;
	}

	/**
	 * Work out how much of the sky the points in a box see (`occlusion`). Each
	 * looks out eight ways along the face, a little way and further, for the
	 * highest the face rises over it (the horizon a hollow's sides make), and
	 * is shaded by the sine of how high that is (more than the sky it hides,
	 * to read in a picture), the sky above counting for more than below. So a hollow's floor is darker the deeper
	 * and narrower it is, and darkest under its upper lip.
	 */
	shade(i0: number, i1: number, j0: number, j1: number): void {
		const row = this.nu + 1;
		const cell = this.length / this.nu;
		const d = this.depths;
		for (let j = Math.max(0, j0); j <= Math.min(this.nv, j1); j++) {
			for (let i = Math.max(0, i0); i <= Math.min(this.nu, i1); i++) {
				const k = j * row + i;
				const here = d[k] as number;
				if (here <= 0) {
					this.occlusion[k] = 1;
					continue;
				}
				let hidden = 0;
				let weight = 0;
				for (const [cu, cv, w] of LOOKS) {
					let rise = 0;
					for (const s of REACH) {
						const ii = Math.round(i + cu * s);
						// (Below the foot of the wall is the street, which hides nothing of the hollow: the bottom row stands for it.)
						const jj = Math.max(0, Math.round(j + cv * s));
						const there = ii < 0 || ii > this.nu || jj > this.nv ? 0 : (d[jj * row + ii] as number);
						rise = Math.max(rise, (here - there) / (s * cell));
					}
					hidden += (w * rise) / Math.sqrt(1 + rise * rise);
					weight += w;
				}
				this.occlusion[k] = 1 - (SHADE * hidden) / weight;
			}
		}
	}
}

/** The ways a point looks out for its horizon (along, up, and how much of the sky lies that way), and how far (grid squares). */
const LOOKS: readonly (readonly [number, number, number])[] = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => {
	const a = (n / 8) * Math.PI * 2;
	return [Math.cos(a), Math.sin(a), 1 + 0.5 * Math.sin(a)] as const;
});
/** How dark the deepest shade is. */
const SHADE = 0.7;
const REACH = [1, 2, 4, 7, 12, 18] as const;

export class WallDents {
	readonly faces: WallFace[];
	/** Every dent so far, in order (the oldest are forgotten past `maxScars`). */
	readonly scars: Scar[] = [];
	/** Counts every change, for whoever draws it. */
	version = 0;
	/** Counts every dent ever made this fight. */
	made = 0;
	/** Counts the fights (each `reset`). */
	fights = 0;

	/**
	 * @param walls the arena's boundary walls
	 * @param arenaHalf half the width of the arena (it's square, centred on the origin)
	 */
	constructor(walls: readonly WallBlock[], arenaHalf: number, cell: number = WALL_DENTS.cell) {
		this.faces = walls.map((w) => new WallFace(w, arenaHalf, cell));
	}

	/** Whole again (a new fight). */
	reset(): void {
		for (const f of this.faces) {
			f.depths.fill(0);
			f.scorch.fill(0);
			f.dust.fill(0);
			f.occlusion.fill(1);
			f.dirty = [0, f.nu, 0, f.nv];
		}
		this.scars.length = 0;
		this.made = 0;
		this.fights++;
		this.version++;
	}

	/** As they are now, to be put back so. */
	asItIs(): PutBack {
		const faces = keptArrays(this.faces.flatMap((f) => [f.depths, f.scorch, f.dust, f.occlusion]));
		const scars = [...this.scars];
		const { made } = this;
		return () => {
			faces();
			for (const f of this.faces) f.dirty = [0, f.nu, 0, f.nv];
			this.scars.splice(0, this.scars.length, ...scars);
			this.made = made;
			this.fights++;
			this.version++;
		};
	}

	/** Which wall's face a point is within `reach` of (and in front of, give or take `margin` up and down), or −1. */
	nearest(point: Readonly<{ x: number; y: number; z: number }>, reach = 1, margin = 0): number {
		let best = -1;
		let nearest = reach;
		for (const [k, f] of this.faces.entries()) {
			const at = f.locate(point);
			if (Math.abs(at.u) > f.length / 2 || at.v < -margin || at.v > f.height + margin) continue;
			if (Math.abs(at.off) <= nearest) {
				nearest = Math.abs(at.off);
				best = k;
			}
		}
		return best;
	}

	/**
	 * Something hit a wall at (or near) a point in the world: dent the wall
	 * it's nearest, if it's within `reach` of one. The hollow is broken out
	 * to about `radius` (its outline ragged, never past it) and `depth` deep
	 * at the middle, in layers; hitting the same place again goes deeper, to
	 * the limit. `scorch` is how blackened it's left (a blast). Returns
	 * whether a wall was dented.
	 */
	dent(
		point: Readonly<{ x: number; y: number; z: number }>,
		radius: number,
		depth: number,
		scorch = 0.5,
		reach = 1,
	): boolean {
		if (radius <= 0 || depth <= 0) return false;
		const best = this.nearest(point, reach, radius);
		const f = this.faces[best];
		if (!f) return false;
		const { u, v } = f.locate(point);
		const du = f.length / f.nu;
		const dv = f.height / f.nv;
		// (The dust reaches further than the hollow.)
		const out = radius * WALL_DENTS.dust;
		const i0 = Math.max(0, Math.floor((u - out + f.length / 2) / du));
		const i1 = Math.min(f.nu, Math.ceil((u + out + f.length / 2) / du));
		const j0 = Math.max(0, Math.floor((v - out) / dv));
		const j1 = Math.min(f.nv, Math.ceil((v + out) / dv));
		// Each dent's own pieces (the same for the same dent: nothing here is random). Concrete breaks out in pieces
		// along fracture planes: points scattered over the hollow are each the middle of a piece (a point is in the
		// piece whose middle is nearest), and each piece broke out flat, at a slant of its own, to a depth that steps
		// down toward the middle. So the hollow's outline is angular, and inside it the face is flat planes.
		const seed = (Math.round(u * 8) * 31 + Math.round(v * 8) * 17 + best * 97 + this.made * 13) | 0;
		const rand = (k: number) => (jitter(seed, k) + 1) / 2;
		const phase = [0, 1, 2].map((k) => Math.PI * 2 * rand(k + 7));
		// A ragged outline: broad lobes, never past the radius.
		const edgeAt = (a: number) =>
			radius *
			Math.min(
				1,
				0.78 +
					0.1 * Math.sin(2 * a + (phase[0] as number)) +
					0.07 * Math.sin(3 * a + (phase[1] as number)) +
					0.05 * Math.sin(5 * a + (phase[2] as number)),
			);
		const layers = Math.max(1, Math.min(WALL_DENTS.layers, Math.round(depth / WALL_DENTS.layer)));
		const count = Math.min(WALL_DENTS.pieces, Math.max(8, Math.round(5 + radius * radius * 10)));
		const pieces: Piece[] = [];
		for (let n = 0; n < count; n++) {
			const a = n === 0 ? 0 : Math.PI * 2 * rand(n * 5 + 11);
			const d = n === 0 ? 0 : radius * 1.05 * Math.sqrt(rand(n * 5 + 12));
			const su = Math.cos(a) * d;
			const sv = Math.sin(a) * d;
			const ts = d / edgeAt(a);
			// How many layers down it broke: the further in, the more, give or take.
			const lv = Math.max(1, Math.min(layers, Math.ceil((1 - ts) * layers * 1.3 + 0.6 * (rand(n * 5 + 13) - 0.5))));
			const level = (depth * lv) / layers;
			// Slanted up toward the rim mostly, a little across.
			const slope = ((level * (0.35 + 0.5 * rand(n * 5 + 14))) / Math.max(0.2, radius * 0.45)) * (n === 0 ? 0.3 : 1);
			const across = slope * (rand(n * 5 + 15) - 0.5) * 1.2;
			const ca = n === 0 ? Math.cos(phase[0] as number) : Math.cos(a);
			const sa = n === 0 ? Math.sin(phase[0] as number) : Math.sin(a);
			pieces.push({
				u: su,
				v: sv,
				broken: ts < 1,
				level,
				gu: -ca * slope - sa * across,
				gv: -sa * slope + ca * across,
			});
		}
		const dusty = 0.45 + 0.55 * Math.min(1, depth / 0.3);
		let changed = false;
		for (let j = j0; j <= j1; j++) {
			for (let i = i0; i <= i1; i++) {
				const pu = -f.length / 2 + i * du - u;
				const pv = j * dv - v;
				const r = Math.hypot(pu, pv);
				if (r >= out) continue;
				const k = j * (f.nu + 1) + i;
				const t = r / edgeAt(Math.atan2(pv, pu));
				const dust = dusty * (1 - smooth(0.45, WALL_DENTS.dust, r / radius)) * (0.75 + 0.25 * jitter(i, j + seed));
				if (dust > (f.dust[k] as number)) f.dust[k] = Math.min(1, dust);
				changed = true;
				// The top edge and the two ends stay put: that's where the wall meets its cap and its neighbours.
				if (r >= radius || j === f.nv || i === 0 || i === f.nu) continue;
				// (Coming to the radius, it slopes up to the face as it does to a piece that held.)
				const inside = Math.min(1, (radius - r) / WALL_DENTS.cliff);
				// The piece it's in, and the next nearest: between the two, the face steps from one's plane to the
				// other's across a narrow slope (a cliff, but one the grid can draw without a staircase).
				let near: Piece | null = null;
				let next: Piece | null = null;
				let held: Piece | null = null;
				let e1 = Number.POSITIVE_INFINITY;
				let e2 = Number.POSITIVE_INFINITY;
				let eh = Number.POSITIVE_INFINITY;
				for (const p of pieces) {
					const e = (pu - p.u) ** 2 + (pv - p.v) ** 2;
					if (!p.broken && e < eh) {
						eh = e;
						held = p;
					}
					if (e < e1) {
						e2 = e1;
						next = near;
						e1 = e;
						near = p;
					} else if (e < e2) {
						e2 = e;
						next = p;
					}
				}
				if (near && next) {
					// How far in it is from the line halfway between its piece's middle and another's.
					const gapTo = (o: Piece, e: number) => (e - e1) / (2 * Math.hypot(near.u - o.u, near.v - o.v) || 1);
					const own = planeAt(near, pu, pv);
					const other = planeAt(next, pu, pv);
					let d = other + (own - other) * Math.min(1, 0.5 + gapTo(next, e2) / WALL_DENTS.cliff);
					// (And up to the face toward the nearest piece that held, wherever that is.)
					if (near.broken && held) d *= Math.min(1, 0.5 + gapTo(held, eh) / WALL_DENTS.cliff);
					d *= inside;
					if (d > 0) f.depths[k] = Math.min(WALL_DENTS.maxDepth, (f.depths[k] as number) + d);
				}
				const dark = scorch * Math.max(0, 1 - t * t * 0.7);
				if (dark > (f.scorch[k] as number)) f.scorch[k] = Math.min(1, dark);
			}
		}
		if (!changed) return false;
		// (A point's sky is changed by a hollow as far off as it looks.)
		const m = REACH[5];
		const [a0, a1, b0, b1] = [Math.max(0, i0 - m), Math.min(f.nu, i1 + m), Math.max(0, j0 - m), Math.min(f.nv, j1 + m)];
		f.shade(a0, a1, b0, b1);
		const d = f.dirty;
		f.dirty = d ? [Math.min(d[0], a0), Math.max(d[1], a1), Math.min(d[2], b0), Math.max(d[3], b1)] : [a0, a1, b0, b1];
		this.scars.push({ face: best, u, v: Math.max(0, Math.min(f.height, v)), radius, depth });
		if (this.scars.length > WALL_DENTS.maxScars) this.scars.shift();
		this.made++;
		this.version++;
		return true;
	}

	/** The deepest any wall has been dented (metres). */
	get deepest(): number {
		let most = 0;
		for (const f of this.faces) for (const d of f.depths) if (d > most) most = d;
		return most;
	}
}

/** How deep a piece is broken out at a point (from the dent's middle), or 0 for one that held (or past the rim). */
function planeAt(p: Piece, u: number, v: number): number {
	if (!p.broken) return 0;
	const flat = p.level + p.gu * (u - p.u) + p.gv * (v - p.v);
	return Math.max(p.level * 0.4, Math.min(p.level * 1.35, flat));
}

/** Hermite step from 0 at `a` to 1 at `b`. */
function smooth(a: number, b: number, x: number): number {
	const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
}

/** A steady pseudo-random number in −1..1 for a grid point. */
function jitter(i: number, j: number): number {
	let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return ((h >>> 0) / 4294967295) * 2 - 1;
}

/**
 * The reinforcement cast into the walls (metres): two mats, horizontal bars
 * in front and upright ones behind them, each laid a little off where the
 * plans have it, as bars are. Where each bar is comes from smooth sums of
 * its number and where along it you are (`rowAt`, `colAt`...), which the
 * walls' material does too, the same, to stain the concrete round a bar
 * (no hashing, which would come out differently on the graphics card).
 */
export const REBAR = {
	/** The horizontal bars: the lowest this far up, then this far apart up the wall, this thick (a radius), their middles this far in. */
	rowFrom: 0.1,
	rowStep: 0.2,
	rows: 14,
	rowRadius: 0.008,
	rowDepth: 0.25,
	/** The upright bars, behind them: the first this far along, then this far apart. */
	colFrom: 0.12,
	colStep: 0.25,
	colRadius: 0.01,
	colDepth: 0.278,
	/** How high the uprights go (under the coping). */
	top: 2.8,
	/** A bar is drawn where the face is broken back this near its front, or further. */
	bare: 0.4,
	/** How far a bar may come out toward the face, bent: it stays this far behind it. */
	keepIn: 0.05,
	/** Tie wire, and how many crossings bared have a knot of it. */
	wire: 0.0016,
	tied: 0.5,
} as const;

/** How high a horizontal bar is, `along` metres along the wall from its left end (as seen from the arena). */
export function rowAt(k: number, wall: number, along: number): number {
	return (
		REBAR.rowFrom +
		k * REBAR.rowStep +
		0.012 * Math.sin(k * 2.41 + wall * 1.7) +
		0.006 * Math.sin(along * 1.1 + k * 0.7) +
		0.002 * Math.sin(along * 4.3 + k)
	);
}

/** How far into the wall a horizontal bar's middle is. */
export function rowDepthAt(k: number, wall: number, along: number): number {
	return REBAR.rowDepth + 0.006 * Math.sin(k * 1.93 + wall * 0.9) + 0.002 * Math.sin(along * 0.9 + k);
}

/** How far along the wall an upright bar is, `up` metres up it. */
export function colAt(m: number, wall: number, up: number): number {
	return (
		REBAR.colFrom +
		m * REBAR.colStep +
		0.015 * Math.sin(m * 1.37 + wall * 2.3) +
		0.006 * Math.sin(up * 1.6 + m * 0.9) +
		0.002 * Math.sin(up * 5.1 + m)
	);
}

/** How far into the wall an upright bar's middle is. */
export function colDepthAt(m: number, wall: number, up: number): number {
	return REBAR.colDepth + 0.004 * Math.sin(m * 2.9 + wall * 1.1) + 0.002 * Math.sin(up * 1.3 + m);
}

/**
 * A length of steel bared by a dent, to be drawn as a tube: a bar (or what's
 * left of one), a twist of tie wire, or a lump of concrete still on a bar.
 * Its points are in the face's frame: along it from its middle (`u`), up it
 * (`v`) and into it (`d`), each with the tube's radius there.
 */
export interface BarRun {
	kind: "bar" | "wire" | "lump";
	u: number[];
	v: number[];
	d: number[];
	r: number[];
	/** Where along the bar each point is (metres), for the pattern of its rust. */
	s: number[];
	/** How much grey of the concrete is left on it at each point, 0 to 1. */
	paste: number[];
	/** Whether the tube is torn ragged there (a snapped end, a lump). */
	torn: boolean[];
}

/** What one stretch of a face broken back past its reinforcement has bared, and how far along the face it runs (metres from its left end). */
export interface RebarPatch {
	from: number;
	to: number;
	runs: BarRun[];
}

/** Space between the points of a bar drawn (metres): finer at a torn end. */
const STEP = 0.03;
/** How finely a bar is looked along for where it's bared. */
const LOOK = 0.02;

/**
 * Every length of reinforcement a face's dents have bared. Along each bar
 * where the hollow has gone back past its front, it shows: half buried at
 * either end of that and free of the concrete in the middle, where a long
 * enough free length is bowed out toward the face (most of them), and now
 * and then snapped, the two ends bent out and necked to a point. Concrete
 * clings to it here and there, and some of the crossings bared still have
 * their tie wire. Worked out only from the face's depths (nothing random),
 * so it's the same however often it's asked. In patches, one to each stretch
 * of the face broken back that far (and only those reaching into `within`,
 * metres along from its left end, if that's given), so whoever draws them
 * need only work out again the stretch a dent has changed.
 */
export function rebarRuns(face: WallFace, within?: readonly [number, number]): RebarPatch[] {
	const patches: RebarPatch[] = [];
	let runs: BarRun[] = [];
	const row = face.nu + 1;
	const cell = face.length / face.nu;
	const dv = face.height / face.nv;
	const half = face.length / 2;
	const w = face.id;
	// Where the face is broken back far enough for any bar to show: runs of columns along the wall, and how far
	// up and down the wall that is in each (only the bars there are looked along).
	const front = (REBAR.rowDepth - 0.008 - REBAR.rowRadius) * 0.9;
	const spans: [number, number, number, number][] = [];
	for (let i = 0; i <= face.nu; i++) {
		let low = -1;
		let high = -1;
		for (let j = 0; j <= face.nv; j++) {
			if ((face.depths[j * row + i] as number) < front) continue;
			if (low < 0) low = j;
			high = j;
		}
		if (low < 0) continue;
		const a = i * cell;
		const last = spans[spans.length - 1];
		if (last && a - last[1] < 0.3) {
			last[1] = a;
			last[2] = Math.min(last[2], low * dv);
			last[3] = Math.max(last[3], high * dv);
		} else spans.push([a, a, low * dv, high * dv]);
	}
	if (spans.length === 0) return patches;
	const depth = (along: number, up: number) => face.depthAt(along - half, up);
	/** Where a horizontal or upright bar is, `s` along it. */
	type Line = { at: (s: number) => [number, number, number]; radius: number; id: number; upright: boolean };
	let bars: { line: Line; from: number; to: number; out: (s: number) => [number, number] }[] = [];
	const lay = (line: Line, from: number, to: number) => {
		// Where along it the face is broken back past its front (bared), and past its back (free).
		const bared: [number, number][] = [];
		let start = Number.NaN;
		let gap = 0;
		for (let s = from; s <= to + 1e-9; s += LOOK) {
			const [a, b, z] = line.at(s);
			const open = b > 0 && b < face.height && depth(a, b) > z - line.radius * REBAR.bare;
			if (open) {
				if (Number.isNaN(start)) start = s;
				gap = s;
			} else if (!Number.isNaN(start) && s - gap > 0.05) {
				bared.push([start, gap]);
				start = Number.NaN;
			}
		}
		if (!Number.isNaN(start)) bared.push([start, gap]);
		for (const [b0, b1] of bared) {
			if (b1 - b0 < 0.03) continue;
			let f0 = Number.NaN;
			let f1 = Number.NaN;
			let most = 0;
			for (let s = b0; s <= b1 + 1e-9; s += LOOK) {
				const [a, b, z] = line.at(s);
				const past = depth(a, b) - z;
				most = Math.max(most, past);
				if (past > line.radius + 0.004) {
					if (Number.isNaN(f0)) f0 = s;
					f1 = s;
				}
			}
			const free = Number.isNaN(f0) ? 0 : f1 - f0;
			const seed = line.id * 7919 + Math.round((b0 + b1) * 4) * 131 + w * 17;
			const rand = (n: number) => (jitter(seed, n) + 1) / 2;
			const side = rand(3) < 0.5 ? -1 : 1;
			// (Out toward the face no further than it may come.)
			const room = (s: number) => line.at(s)[2] - REBAR.keepIn;
			const s0 = b0 - 0.05;
			const s1 = b1 + 0.05;
			if (free > 0.25 && most > 0.04 && rand(4) < 0.4) {
				// Snapped: the two ends bent out from where they're held, each necked to a ragged point.
				const at = f0 + free * (0.35 + 0.3 * rand(5));
				const gapHalf = 0.006 + 0.012 * rand(6);
				for (const [from, to, held, bend] of [
					[s0, at - gapHalf, f0, rand(7)],
					[at + gapHalf, s1, f1, rand(8)],
				] as const) {
					const reach = Math.abs((from === s0 ? to : from) - held);
					const lift = Math.min(0.12, reach * (0.3 + 0.5 * bend));
					const out = (s: number): [number, number] => {
						const t = Math.max(0, Math.min(1, (from === s0 ? s - held : held - s) / Math.max(reach, 1e-3)));
						const o = Math.min(lift * t * t, room(s));
						return [o, o * 0.5 * side * (bend - 0.3)];
					};
					runs.push(tube(face, line, from, to, out, from === s0 ? "end" : "start"));
					bars.push({ line, from, to, out });
				}
				continue;
			}
			// Bowed out between where it's held (most of them), or near enough straight.
			// (Most furthest out off their middle, toward one end or the other, and some pushed aside as much as out.)
			const bow = free > 0.12 ? Math.min(0.11, free * (rand(1) < 0.8 ? 0.04 + 0.28 * rand(2) : 0.015)) : 0;
			const lean = 0.6 + rand(10);
			const aside = side * (0.2 + 0.8 * rand(9) ** 2);
			const out = (s: number): [number, number] => {
				if (bow === 0 || s <= f0 || s >= f1) return [0, 0];
				const k = Math.sin(Math.PI * ((s - f0) / free) ** lean);
				const o = Math.min(bow * k, room(s));
				return [o, o * aside];
			};
			runs.push(tube(face, line, s0, s1, out, null));
			bars.push({ line, from: s0, to: s1, out });
			// Concrete still clinging to it here and there.
			if (free > 0.06) {
				for (let s = f0 + 0.03; s < f1 - 0.03; s += 0.1) {
					const n = Math.round(s * 10);
					if ((jitter(seed + n, 21) + 1) / 2 > 0.1) continue;
					runs.push(lump(face, line, s, out, (jitter(seed + n, 22) + 1) / 2));
				}
			}
		}
	};
	for (const [a0, a1, v0, v1] of spans) {
		const from = Math.max(0, a0 - 0.15);
		const to = Math.min(face.length, a1 + 0.15);
		if (within && (to < within[0] || from > within[1])) continue;
		runs = [];
		bars = [];
		const low = Math.max(0.04, v0 - 0.15);
		const high = Math.min(REBAR.top, v1 + 0.15);
		for (let k = 0; k < REBAR.rows; k++) {
			const at = rowAt(k, w, (from + to) / 2);
			if (at < low - 0.05 || at > high + 0.05) continue;
			lay(
				{
					at: (s) => [s, rowAt(k, w, s), rowDepthAt(k, w, s)],
					radius: REBAR.rowRadius,
					id: k,
					upright: false,
				},
				from,
				to,
			);
		}
		const m0 = Math.max(0, Math.floor((from - REBAR.colFrom) / REBAR.colStep) - 1);
		const m1 = Math.ceil((to - REBAR.colFrom) / REBAR.colStep) + 1;
		for (let m = m0; m <= m1; m++) {
			if (colAt(m, w, 1) < from || colAt(m, w, 1) > to || colAt(m, w, 1) > face.length - 0.05) continue;
			lay(
				{
					at: (s) => [colAt(m, w, s), s, colDepthAt(m, w, s)],
					radius: REBAR.colRadius,
					id: 1000 + m,
					upright: true,
				},
				low,
				high,
			);
		}
		tieUp();
		patches.push({ from, to, runs });
	}
	return patches;

	/** Tie wire where a horizontal bar crosses an upright, both bared there and neither bent away. */
	function tieUp(): void {
		for (const h of bars) {
			if (h.line.upright) continue;
			for (const c of bars) {
				if (!c.line.upright) continue;
				// (Nowhere near each other: the upright isn't within the horizontal's length, or the other way round.)
				const near = c.line.at(1)[0];
				if (near < h.from || near > h.to) continue;
				const high = h.line.at(near)[1];
				if (high < c.from || high > c.to) continue;
				// Where they cross (two goes at it: each is nearly straight).
				let a = c.line.at(high)[0];
				let b = h.line.at(a)[1];
				a = c.line.at(b)[0];
				b = h.line.at(a)[1];
				if (a < h.from + 0.06 || a > h.to - 0.06 || b < c.from + 0.06 || b > c.to - 0.06) continue;
				if (h.out(a)[0] > 0.004 || c.out(b)[0] > 0.004) continue;
				const zh = h.line.at(a)[2];
				if (depth(a, b) < zh + 0.01) continue;
				if ((jitter(h.line.id * 31 + c.line.id, w + 5) + 1) / 2 > REBAR.tied) continue;
				runs.push(...tie(face, a, b, zh - h.line.radius - REBAR.wire, c.line.at(b)[2], h.line.id + c.line.id));
			}
		}
	}
}

/** A bar's tube from `from` to `to` along it, moved out (toward the face) and aside by `out`, closed at either end; `torn` is the end that snapped, if one did. */
function tube(
	face: WallFace,
	line: { at: (s: number) => [number, number, number]; radius: number; upright: boolean },
	from: number,
	to: number,
	out: (s: number) => [number, number],
	torn: "start" | "end" | null,
): BarRun {
	const run: BarRun = { kind: "bar", u: [], v: [], d: [], r: [], s: [], paste: [], torn: [] };
	const half = face.length / 2;
	const neck = 0.014;
	const put = (s: number, r: number, rag: boolean) => {
		const [a, b, z] = line.at(s);
		const [o, aside] = out(s);
		run.u.push(a - half + (line.upright ? aside : 0));
		run.v.push(b + (line.upright ? 0 : aside));
		run.d.push(z - o);
		run.r.push(r);
		run.s.push(s);
		// (Grey with the paste just where it comes out of the concrete.)
		const past = face.depthAt(a - half, b) - z;
		run.paste.push(Math.max(0, Math.min(1, 1 - past / (line.radius * 2.5))) * 0.5);
		run.torn.push(rag);
	};
	const r = line.radius;
	// (A closed end: the tube comes to a point a few millimetres on. Buried, it's never seen; snapped, it's necked and torn.)
	if (torn === "start") {
		put(from - 0.003, 0, true);
		put(from, r * 0.45, true);
		put(from + neck * 0.5, r * 0.75, true);
		put(from + neck, r, false);
	} else put(from, 0, false);
	const a = torn === "start" ? from + neck : from;
	const b = torn === "end" ? to - neck : to;
	const n = Math.max(1, Math.round((b - a) / STEP));
	for (let i = torn === "start" ? 1 : 0; i <= n; i++) put(a + ((b - a) * i) / n, r, false);
	if (torn === "end") {
		put(to - neck * 0.5, r * 0.75, true);
		put(to, r * 0.45, true);
		put(to + 0.003, 0, true);
	} else put(to + 0.002, 0, false);
	return run;
}

/** A lump of concrete still stuck round a bar at `s` along it (`size` 0 to 1). */
function lump(
	face: WallFace,
	line: { at: (s: number) => [number, number, number]; radius: number; upright: boolean },
	s: number,
	out: (s: number) => [number, number],
	size: number,
): BarRun {
	const run: BarRun = { kind: "lump", u: [], v: [], d: [], r: [], s: [], paste: [], torn: [] };
	// (Most a knob, the odd one a sleeve of it some way along the bar.)
	const long = 0.02 + 0.12 * size ** 3;
	const big = line.radius * (1.4 + 0.8 * size);
	for (const [t, k] of [
		[-0.5, 0],
		[-0.42, 0.85],
		[-0.1, 1],
		[0.25, 0.95],
		[0.44, 0.7],
		[0.5, 0],
	] as const) {
		const at = s + t * long;
		const [a, b, z] = line.at(at);
		const [o, aside] = out(at);
		run.u.push(a - face.length / 2 + (line.upright ? aside : 0));
		run.v.push(b + (line.upright ? 0 : aside));
		// (Mostly behind the bar: what was cast round it, broken off in front.)
		run.d.push(z - o + big * 0.35);
		run.r.push(big * k);
		run.s.push(at);
		run.paste.push(1);
		run.torn.push(true);
	}
	return run;
}

/** A knot of tie wire where two bars cross: two turns over the front bar's face and round the one behind, and a twisted tail. */
function tie(face: WallFace, a: number, b: number, front: number, back: number, seed: number): BarRun[] {
	const out: BarRun[] = [];
	const u = a - face.length / 2;
	const tail = (jitter(seed, 3) + 1) / 2;
	for (const turn of [1, -1]) {
		const run: BarRun = { kind: "wire", u: [], v: [], d: [], r: [], s: [], paste: [], torn: [] };
		for (const t of [-1, -0.6, -0.25, 0.25, 0.6, 1]) {
			run.u.push(u + t * 0.018);
			run.v.push(b + t * 0.018 * turn);
			// (Over the front of the horizontal, and round behind the upright at the ends.)
			const over = 1 - t * t;
			run.d.push(back + (front - back) * Math.min(1, over * 1.6));
			run.r.push(Math.abs(t) === 1 ? 0 : REBAR.wire);
			run.s.push(t);
			run.paste.push(0);
			run.torn.push(false);
		}
		out.push(run);
	}
	const run: BarRun = { kind: "wire", u: [], v: [], d: [], r: [], s: [], paste: [], torn: [] };
	const way = tail < 0.5 ? -1 : 1;
	for (const t of [0, 0.35, 0.7, 1]) {
		run.u.push(u + way * (0.006 + 0.012 * t));
		run.v.push(b - 0.006 - 0.02 * t);
		run.d.push(front - 0.012 * t * (0.5 + tail));
		run.r.push(t === 1 ? 0 : REBAR.wire);
		run.s.push(t);
		run.paste.push(0);
		run.torn.push(false);
	}
	out.push(run);
	return out;
}
