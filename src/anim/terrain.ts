/**
 * The ground as something that breaks: a grid of heights that impacts dig
 * craters into. It starts flat (every height 0) and only ever changes where
 * something hits it; the dents stay for the rest of the fight.
 *
 * Purely visual and headless: the simulation's floor stays flat, and what's
 * drawn (fighters, props, rubble, people, blood) is set down onto this
 * surface. Clearance is told about it too, so nothing is drawn inside it.
 */

/** A patch of ground that mustn't be dug (a building stands on it): centre and half-size. */
export interface Keep {
	x: number;
	z: number;
	hx: number;
	hz: number;
}

export const TERRAIN = {
	/** Size of a grid square (metres). */
	cell: 0.25,
	/** The deepest the ground can be dug, however many times it's hit (metres). */
	maxDepth: 0.9,
	/** The lip thrown up round a crater: how high (a share of its depth) and how wide (a share of its radius). */
	rim: 0.2,
	rimWidth: 0.4,
	/** The highest a lip can pile up (metres). */
	maxRim: 0.22,
	/** Things this far above the ground are no longer set down onto it (metres): a jump leaves the crater behind. */
	settleBelow: 1.2,
	/**
	 * A blast's burn (see `burn`), as shares of how far out it goes: solid soot out to `solid`, then thrown out in
	 * streaks, the shortest ending at `shortest`.
	 */
	burn: { solid: 0.2, shortest: 0.34 },
} as const;

/**
 * Something lying on the ground that is part of it now (a paving slab heaved
 * up out of its bed): its top is a tipped plane over a rectangle. The middle
 * of its top, half its size each way (its own x and z), turned `yaw` about
 * the vertical (as three.js turns things), how high its top is at its middle
 * and how that slopes (rise per metre, world x and z).
 */
export interface Lift {
	x: number;
	z: number;
	hx: number;
	hz: number;
	yaw: number;
	top: number;
	gx: number;
	gz: number;
}

/** A crater: where, how wide, how deep (all metres), for whoever draws them. */
export interface Crater {
	x: number;
	z: number;
	radius: number;
	depth: number;
}

export class Terrain {
	/** Squares along a side. */
	readonly n: number;
	readonly cell: number;
	/** Height at each grid point (row by row along z, then x): 0 is untouched ground. */
	readonly heights: Float32Array;
	/** How broken up and scorched each point is, 0 (clean) to 1. */
	readonly scorch: Float32Array;
	/** How burnt each point is: the soot of a blast lying on it, 0 (none) to 1 (black). */
	readonly soot: Float32Array;
	/** Goes up whenever the ground's burnt (or clean again), for whatever lies on it. */
	burns = 0;
	/**
	 * How high whatever lies on the ground at each point stands (a slab heaved
	 * up: see `raise`), or −∞ where nothing does. The ground is the higher of
	 * this and `heights` (`heightAt`); the ground itself (`groundAt`) is only
	 * `heights`.
	 */
	readonly raised: Float32Array;
	private anyRaised = false;
	/** Points that can't be dug (under buildings, at the edge). */
	private readonly fixed: Uint8Array;
	/** How much of a crater each point takes (1 out in the street; less on a building's ground floor: `soft`). */
	private readonly give: Float32Array;
	/** Counts every change, for whoever draws it. */
	version = 0;
	/** The grid points changed since `clean()`: [first column, last column, first row, last row], or null. */
	dirty: [number, number, number, number] | null = null;
	/** Every crater dug so far, in order. */
	readonly craters: Crater[] = [];

	/**
	 * @param half half the width of the ground (it's square, centred on the origin)
	 * @param keep where buildings stand
	 * @param soft ground that takes only a share (`give`) of a crater's depth: a building's ground floor
	 */
	constructor(
		readonly half: number,
		keep: readonly Keep[] = [],
		cell: number = TERRAIN.cell,
		soft: readonly (Keep & { give: number })[] = [],
	) {
		this.cell = cell;
		this.n = Math.round((half * 2) / cell);
		const points = (this.n + 1) * (this.n + 1);
		this.heights = new Float32Array(points);
		this.scorch = new Float32Array(points);
		this.soot = new Float32Array(points);
		this.raised = new Float32Array(points).fill(Number.NEGATIVE_INFINITY);
		this.fixed = new Uint8Array(points);
		this.give = new Float32Array(points).fill(1);
		const margin = 0.35;
		for (let j = 0; j <= this.n; j++) {
			for (let i = 0; i <= this.n; i++) {
				const x = -half + i * cell;
				const z = -half + j * cell;
				const edge = Math.abs(x) > half - 0.6 || Math.abs(z) > half - 0.6;
				const built = keep.some((k) => Math.abs(x - k.x) < k.hx + margin && Math.abs(z - k.z) < k.hz + margin);
				if (edge || built) this.fixed[j * (this.n + 1) + i] = 1;
				for (const k of soft)
					if (Math.abs(x - k.x) < k.hx && Math.abs(z - k.z) < k.hz) this.give[j * (this.n + 1) + i] = k.give;
			}
		}
	}

	/** Flat again (a new fight). */
	reset(): void {
		this.heights.fill(0);
		this.scorch.fill(0);
		this.soot.fill(0);
		this.burns++;
		this.raised.fill(Number.NEGATIVE_INFINITY);
		this.anyRaised = false;
		this.craters.length = 0;
		this.dirty = [0, this.n, 0, this.n];
		this.version++;
	}

	/** Whoever draws it should look again at the ground within `r` of a point (what's on it has changed, if not its shape). */
	touch(x: number, z: number, r: number): void {
		const cell = this.cell;
		const i0 = Math.max(0, Math.floor((x - r + this.half) / cell));
		const i1 = Math.min(this.n, Math.ceil((x + r + this.half) / cell));
		const j0 = Math.max(0, Math.floor((z - r + this.half) / cell));
		const j1 = Math.min(this.n, Math.ceil((z + r + this.half) / cell));
		if (i0 > i1 || j0 > j1) return;
		const d = this.dirty;
		this.dirty = d
			? [Math.min(d[0], i0), Math.max(d[1], i1), Math.min(d[2], j0), Math.max(d[3], j1)]
			: [i0, i1, j0, j1];
		this.version++;
	}

	/** Whoever draws it has caught up. */
	clean(): void {
		this.dirty = null;
	}

	/**
	 * Dig a crater: a bowl `radius` across its half-width and `depth` deep at
	 * the middle, with a lip thrown up round it. Hitting the same place again
	 * digs deeper, down to the limit. `scorch` (0..1) is how broken and
	 * blackened it leaves the surface.
	 */
	crater(x: number, z: number, radius: number, depth: number, scorch = 0.5): void {
		if (radius <= 0 || depth <= 0 || Math.abs(x) > this.half || Math.abs(z) > this.half) return;
		const reach = radius * (1 + TERRAIN.rimWidth);
		const cell = this.cell;
		const i0 = Math.max(0, Math.floor((x - reach + this.half) / cell));
		const i1 = Math.min(this.n, Math.ceil((x + reach + this.half) / cell));
		const j0 = Math.max(0, Math.floor((z - reach + this.half) / cell));
		const j1 = Math.min(this.n, Math.ceil((z + reach + this.half) / cell));
		let changed = false;
		for (let j = j0; j <= j1; j++) {
			for (let i = i0; i <= i1; i++) {
				const k = j * (this.n + 1) + i;
				if (this.fixed[k]) continue;
				const dx = -this.half + i * cell - x;
				const dz = -this.half + j * cell - z;
				const t = Math.hypot(dx, dz) / radius;
				if (t >= 1 + TERRAIN.rimWidth) continue;
				// Broken ground isn't smooth: each point is a little off the ideal bowl (the same every time).
				const rough = (1 + 0.3 * jitter(i, j)) * (this.give[k] as number);
				let h = this.heights[k] as number;
				if (t < 1) {
					h -= depth * (0.5 + 0.5 * Math.cos(Math.PI * t)) * rough;
				} else {
					h += depth * TERRAIN.rim * Math.sin((Math.PI * (t - 1)) / TERRAIN.rimWidth) * rough;
				}
				const give = this.give[k] as number;
				this.heights[k] = Math.max(-TERRAIN.maxDepth * give, Math.min(TERRAIN.maxRim * give, h));
				const dark = scorch * give * Math.max(0, 1 - t * t * 0.7);
				if (dark > (this.scorch[k] as number)) this.scorch[k] = Math.min(1, dark);
				changed = true;
			}
		}
		if (!changed) return;
		this.craters.push({ x, z, radius, depth });
		const d = this.dirty;
		this.dirty = d
			? [Math.min(d[0], i0), Math.max(d[1], i1), Math.min(d[2], j0), Math.max(d[3], j1)]
			: [i0, i1, j0, j1];
		this.version++;
	}

	/**
	 * A blast burns the ground: soot, black at the middle and thrown out in
	 * streaks as far as `reach`. Which way the streaks go is worked out from
	 * where it was, so the same blast burns the same ground every time. It
	 * keeps to the side of a building's walls it went off on.
	 */
	burn(x: number, z: number, reach: number): void {
		if (reach <= 0 || Math.abs(x) > this.half || Math.abs(z) > this.half) return;
		const B = TERRAIN.burn;
		const cell = this.cell;
		const row = this.n + 1;
		const column = (v: number) => Math.max(0, Math.min(this.n, Math.round((v + this.half) / cell)));
		const indoors = (k: number) => (this.give[k] as number) < 1;
		const inside = indoors(column(z) * row + column(x));
		// (Where each of the waves that make the streaks starts: a number of the spot's own.)
		const turn = (k: number) => Math.PI * jitter(Math.round(x * 100) + k * 7919, Math.round(z * 100));
		const waves = [
			{ n: 5, much: 0.4, from: turn(1) },
			{ n: 9, much: 0.34, from: turn(2) },
			{ n: 16, much: 0.26, from: turn(3) },
		];
		let changed = false;
		for (let j = column(z - reach); j <= column(z + reach); j++) {
			for (let i = column(x - reach); i <= column(x + reach); i++) {
				const k = j * row + i;
				const dx = -this.half + i * cell - x;
				const dz = -this.half + j * cell - z;
				const d = Math.hypot(dx, dz) / reach;
				if (d >= 1 || indoors(k) !== inside) continue;
				const a = Math.atan2(dz, dx);
				const wave = waves.reduce((sum, w) => sum + w.much * Math.sin(w.n * a + w.from), 0);
				const ends = B.shortest + (1 - B.shortest) * (0.5 + 0.5 * wave) ** 1.5;
				const soot = d <= B.solid ? 1 : Math.max(0, 1 - (d - B.solid) / Math.max(1e-6, ends - B.solid));
				if (soot <= (this.soot[k] as number)) continue;
				this.soot[k] = soot;
				changed = true;
			}
		}
		if (!changed) return;
		this.burns++;
		this.touch(x, z, reach);
	}

	/** Whether a point is on a building's ground floor: there's a wall between it and the street. */
	indoors(x: number, z: number): boolean {
		if (Math.abs(x) > this.half || Math.abs(z) > this.half) return false;
		const i = Math.round((x + this.half) / this.cell);
		const j = Math.round((z + this.half) / this.cell);
		return (this.give[j * (this.n + 1) + i] as number) < 1;
	}

	/** How burnt the ground is at a point (0 off the grid). */
	sootAt(x: number, z: number): number {
		if (Math.abs(x) > this.half || Math.abs(z) > this.half) return 0;
		const i = Math.round((x + this.half) / this.cell);
		const j = Math.round((z + this.half) / this.cell);
		return this.soot[j * (this.n + 1) + i] as number;
	}

	/** How high the ground is at a point, with whatever lies on it (0 where it's untouched, or off the grid). */
	heightAt(x: number, z: number): number {
		return this.sample(x, z, this.anyRaised);
	}

	/** How high the ground itself is at a point (as dug: not what lies on it). */
	groundAt(x: number, z: number): number {
		return this.sample(x, z, false);
	}

	private sample(x: number, z: number, raised: boolean): number {
		const fx = (x + this.half) / this.cell;
		const fz = (z + this.half) / this.cell;
		if (fx < 0 || fz < 0 || fx >= this.n || fz >= this.n) return 0;
		const i = Math.floor(fx);
		const j = Math.floor(fz);
		const tx = fx - i;
		const tz = fz - j;
		const row = this.n + 1;
		const h = this.heights;
		const k = j * row + i;
		let a = h[k] as number;
		let b = h[k + 1] as number;
		let c = h[k + row] as number;
		let d = h[k + row + 1] as number;
		if (raised) {
			const r = this.raised;
			a = Math.max(a, r[k] as number);
			b = Math.max(b, r[k + 1] as number);
			c = Math.max(c, r[k + row] as number);
			d = Math.max(d, r[k + row + 1] as number);
		}
		return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
	}

	/** Nothing lies on the ground any more. */
	clearRaised(): void {
		if (!this.anyRaised) return;
		this.raised.fill(Number.NEGATIVE_INFINITY);
		this.anyRaised = false;
		this.version++;
	}

	/**
	 * Something lies on the ground (see `Lift`): the ground is raised to its
	 * top under it, so whatever is set down onto the ground is set down onto
	 * it, and nothing is drawn inside it. Written a grid square past its
	 * edges, a little over the top (by its slope over a square), so that
	 * between the grid's points the surface never dips under it. No higher
	 * than `TERRAIN.maxRim` over the ground.
	 */
	raise(l: Lift): void {
		const cell = this.cell;
		const c = Math.cos(l.yaw);
		const s = Math.sin(l.yaw);
		const ex = Math.abs(c) * l.hx + Math.abs(s) * l.hz + cell;
		const ez = Math.abs(s) * l.hx + Math.abs(c) * l.hz + cell;
		const i0 = Math.max(0, Math.floor((l.x - ex + this.half) / cell));
		const i1 = Math.min(this.n, Math.ceil((l.x + ex + this.half) / cell));
		const j0 = Math.max(0, Math.floor((l.z - ez + this.half) / cell));
		const j1 = Math.min(this.n, Math.ceil((l.z + ez + this.half) / cell));
		const slack = Math.hypot(l.gx, l.gz) * cell;
		const row = this.n + 1;
		let changed = false;
		for (let j = j0; j <= j1; j++) {
			for (let i = i0; i <= i1; i++) {
				const dx = -this.half + i * cell - l.x;
				const dz = -this.half + j * cell - l.z;
				// Into its own frame, and onto it (the nearest point of it).
				const lx = dx * c - dz * s;
				const lz = dx * s + dz * c;
				if (Math.abs(lx) > l.hx + cell || Math.abs(lz) > l.hz + cell) continue;
				const qx = Math.max(-l.hx, Math.min(l.hx, lx));
				const qz = Math.max(-l.hz, Math.min(l.hz, lz));
				const wx = qx * c + qz * s;
				const wz = -qx * s + qz * c;
				const k = j * row + i;
				const v = Math.min(l.top + l.gx * wx + l.gz * wz + slack, (this.heights[k] as number) + TERRAIN.maxRim);
				if (v > (this.raised[k] as number)) {
					this.raised[k] = v;
					changed = true;
				}
			}
		}
		if (!changed) return;
		this.anyRaised = true;
		this.version++;
	}

	/**
	 * How far to move something drawn at height `y` (above the flat floor) so
	 * it sits on the ground as it now is: all the way when it's on the floor,
	 * less as it rises, nothing once it's well clear (on a roof, mid-jump).
	 */
	settle(x: number, z: number, y: number): number {
		if (y >= TERRAIN.settleBelow) return 0;
		const h = this.heightAt(x, z);
		return y <= 0 ? h : h * (1 - y / TERRAIN.settleBelow);
	}

	/** The highest the ground is under a box lying on it (its middle and its four corners): what it rests on. */
	highestUnder(x: number, z: number, hx: number, hz: number, yaw: number): number {
		const c = Math.cos(yaw);
		const s = Math.sin(yaw);
		let top = this.heightAt(x, z);
		for (const [sx, sz] of CORNERS) {
			const px = x + sx * hx * c + sz * hz * s;
			const pz = z - sx * hx * s + sz * hz * c;
			top = Math.max(top, this.heightAt(px, pz));
		}
		return top;
	}
}

const CORNERS: readonly (readonly [number, number])[] = [
	[1, 1],
	[1, -1],
	[-1, 1],
	[-1, -1],
];

/** A steady pseudo-random number in −1..1 for a grid point. */
function jitter(i: number, j: number): number {
	let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263)) | 0;
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return ((h >>> 0) / 4294967295) * 2 - 1;
}
