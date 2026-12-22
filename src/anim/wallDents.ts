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

	clean(): void {
		this.dirty = null;
	}
}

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
			f.dirty = [0, f.nu, 0, f.nv];
		}
		this.scars.length = 0;
		this.made = 0;
		this.fights++;
		this.version++;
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
		const d = f.dirty;
		f.dirty = d ? [Math.min(d[0], i0), Math.max(d[1], i1), Math.min(d[2], j0), Math.max(d[3], j1)] : [i0, i1, j0, j1];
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
