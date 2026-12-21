/**
 * The boundary walls as something that takes damage: each wall's inner face
 * is a grid of depths that impacts dent. A wall never breaks (it is what
 * keeps the fight in), but a body flung into it, a heavy strike or a blast
 * leaves a hollow that stays for the fight.
 *
 * Concrete that's hit spalls: the hollow is broken out in layers, a ragged
 * cliff at its rim and shelves stepping down to the deepest part, each
 * dent's outline its own. Round it, the face is left dusty (and a blast
 * blackens it).
 *
 * Purely visual and headless, like the ground's craters (terrain.ts): the
 * simulation's wall stays flat. Dents only ever go into the wall, away from
 * the fighters, so nothing drawn in front of a wall ends up inside it.
 */

export const WALL_DENTS = {
	/** Size of a grid square (metres). */
	cell: 0.125,
	/** The deepest a wall can be dented, however many times it's hit (metres). The walls are a metre thick. */
	maxDepth: 0.42,
	/** The most scars remembered (for whoever draws cracks over them). */
	maxScars: 64,
	/** How thick each layer broken out of the face is (metres): a deeper dent steps down in more of them. */
	layer: 0.09,
	/** The most layers a dent steps down in. */
	layers: 3,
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
		// Each dent's own outline and shelves (the same for the same dent: nothing here is random).
		const seed = (Math.round(u * 8) * 31 + Math.round(v * 8) * 17 + best * 97 + this.made * 13) | 0;
		const phase = [0, 1, 2, 3].map((k) => Math.PI * (1 + jitter(seed, k + 7)));
		const layers = Math.max(1, Math.min(WALL_DENTS.layers, Math.round(depth / WALL_DENTS.layer)));
		const dusty = 0.45 + 0.55 * Math.min(1, depth / 0.3);
		let changed = false;
		for (let j = j0; j <= j1; j++) {
			for (let i = i0; i <= i1; i++) {
				const pu = -f.length / 2 + i * du - u;
				const pv = j * dv - v;
				const r = Math.hypot(pu, pv);
				if (r >= out) continue;
				const k = j * (f.nu + 1) + i;
				const a = Math.atan2(pv, pu);
				// A ragged outline: broad lobes, and finer teeth from point to point.
				const edge =
					radius *
					Math.min(
						1,
						0.8 +
							0.1 * Math.sin(2 * a + (phase[0] as number)) +
							0.07 * Math.sin(3 * a + (phase[1] as number)) +
							0.04 * Math.sin(5 * a + (phase[2] as number)),
					);
				const t = r / edge + 0.07 * jitter(i + seed, j);
				const dust = dusty * (1 - smooth(0.45, WALL_DENTS.dust, r / radius)) * (0.75 + 0.25 * jitter(i, j + seed));
				if (dust > (f.dust[k] as number)) f.dust[k] = Math.min(1, dust);
				changed = true;
				// The top edge and the two ends stay put: that's where the wall meets its cap and its neighbours.
				if (t >= 1 || j === f.nv || i === 0 || i === f.nu) continue;
				// Broken out in layers: a cliff at the rim, then shelves, each stepping down at its own ragged line.
				const shape = smooth(0, 0.8, 1 - t);
				const q = Math.min(layers, shape * layers + 0.25 * blob(pu, pv, seed));
				if (q >= 1) {
					const shelf = Math.floor(q);
					const step = (shelf + 0.3 * (q - shelf)) / layers;
					const d = (f.depths[k] as number) + depth * Math.min(1, step) * (1 + 0.12 * jitter(i, j + seed * 3));
					f.depths[k] = Math.min(WALL_DENTS.maxDepth, d);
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

/** Hermite step from 0 at `a` to 1 at `b`. */
function smooth(a: number, b: number, x: number): number {
	const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
}

/** Smooth noise in −1..1 over the face, in blobs about a third of a metre across (for where the shelves step down). */
function blob(u: number, v: number, seed: number): number {
	const x = u / 0.3;
	const y = v / 0.3;
	const i = Math.floor(x);
	const j = Math.floor(y);
	const s = smooth(0, 1, x - i);
	const t = smooth(0, 1, y - j);
	const at = (a: number, b: number) => jitter(a + seed * 5, b - seed);
	const top = at(i, j) + (at(i + 1, j) - at(i, j)) * s;
	const bottom = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * s;
	return top + (bottom - top) * t;
}

/** A steady pseudo-random number in −1..1 for a grid point. */
function jitter(i: number, j: number): number {
	let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return ((h >>> 0) / 4294967295) * 2 - 1;
}
