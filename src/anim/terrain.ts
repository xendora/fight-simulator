import type { V } from "./ik";
import { keptArrays, type PutBack } from "./kept";
import { type Levels, offGround, type Underfoot } from "./kerbs";
import type { Flights } from "./treads";

/**
 * The ground as something that breaks: a grid of heights that impacts dig
 * craters into. It starts as it was laid (every height 0; a city's roads lie
 * a kerb lower: `levels`) and only ever changes where something hits it; the
 * dents stay for the rest of the fight.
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
	/** Which of those lie on the road (1), and so have nothing to do with a pavement beside them, or it with them. */
	private readonly raisedLow: Uint8Array;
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
	 * @param levels how low the roads lie under the pavements, square by square of the same grid (null: it's all one)
	 * @param flights the stairs there are to go up from it
	 */
	constructor(
		readonly half: number,
		keep: readonly Keep[] = [],
		cell: number = TERRAIN.cell,
		soft: readonly (Keep & { give: number })[] = [],
		readonly levels: Levels | null = null,
		readonly flights: Flights | null = null,
	) {
		this.cell = cell;
		this.n = Math.round((half * 2) / cell);
		const points = (this.n + 1) * (this.n + 1);
		this.heights = new Float32Array(points);
		this.scorch = new Float32Array(points);
		this.soot = new Float32Array(points);
		this.raised = new Float32Array(points).fill(Number.NEGATIVE_INFINITY);
		this.raisedLow = new Uint8Array(points);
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

	/** As it was laid again (a new fight). */
	reset(): void {
		this.levels?.close();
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

	/** As it is now, to be put back so. */
	asItIs(): PutBack {
		const arrays = keptArrays([this.heights, this.scorch, this.soot, this.raised, this.raisedLow]);
		const kerbs = this.levels?.asItIs();
		const craters = [...this.craters];
		const { anyRaised } = this;
		return () => {
			arrays();
			kerbs?.();
			this.craters.splice(0, this.craters.length, ...craters);
			this.anyRaised = anyRaised;
			this.burns++;
			this.dirty = [0, this.n, 0, this.n];
			this.version++;
		};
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

	/**
	 * How high the ground is at a point, with whatever lies on it: 0 where it's untouched (or off the grid), and on a
	 * road, as low as that was laid.
	 */
	heightAt(x: number, z: number): number {
		const { levels } = this;
		if (!levels) return this.sample(x, z, this.anyRaised);
		if (!this.anyRaised) return levels.at(x, z) + this.sample(x, z, false);
		return this.topAt(x, z, levels);
	}

	/** How far the ground itself has been dug (or thrown up) at a point, from where it was laid (not what lies on it). */
	groundAt(x: number, z: number): number {
		return this.sample(x, z, false);
	}

	/**
	 * How low the underside of a ball (`r` across from its middle) over a point can be: as low as the ground is there,
	 * but beside a kerb, with the kerb's edge under its side.
	 */
	underBall(x: number, z: number, r: number): number {
		const own = this.heightAt(x, z);
		const { levels } = this;
		if (!levels?.nearAt(x, z)) return own;
		// (In a crater, that has gone down with the ground.)
		return Math.max(own, levels.under(x, z, r) + this.sample(x, z, false));
	}

	/** `heightAt`, where there are kerbs and something lies on the ground: what's on the road isn't on the pavement. */
	private topAt(x: number, z: number, levels: Levels): number {
		const fx = (x + this.half) / this.cell;
		const fz = (z + this.half) / this.cell;
		if (fx < 0 || fz < 0 || fx >= this.n || fz >= this.n) return 0;
		const i = Math.floor(fx);
		const j = Math.floor(fz);
		const high = levels.highAt(x, z);
		const bank = high && levels.bankAt(x, z);
		const row = this.n + 1;
		const corner = (k: number) => {
			const laid = high && !bank ? 0 : (levels.base[k] as number);
			const own = laid + (this.heights[k] as number);
			return this.raisedLow[k] === (high ? 0 : 1) ? Math.max(own, this.raised[k] as number) : own;
		};
		const k = j * row + i;
		const [a, b, c, d] = [corner(k), corner(k + 1), corner(k + row), corner(k + row + 1)];
		const [tx, tz] = [fx - i, fz - j];
		return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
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
	 * than `TERRAIN.maxRim` over the ground. (Its top is given from where the
	 * ground was laid, there: on a road, that's lower.)
	 */
	raise(l: Lift): void {
		const laid = this.laidAt(l.x, l.z);
		const low = laid < 0;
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
				const top = Math.min(l.top + l.gx * wx + l.gz * wz + slack, (this.heights[k] as number) + TERRAIN.maxRim);
				const v = laid + top;
				if (v > (this.raised[k] as number)) {
					this.raised[k] = v;
					this.raisedLow[k] = low ? 1 : 0;
					changed = true;
				}
			}
		}
		if (!changed) return;
		this.anyRaised = true;
		this.version++;
	}

	/** The kerb stone at a point isn't in its bed any more: what's left there is the ground, sloping down to the road. */
	openKerb(x: number, z: number): void {
		if (this.levels?.open(x, z)) this.version++;
	}

	/**
	 * How far to move somebody drawn at height `y` (above the flat floor) so
	 * they're on the ground as it now is: into a crater all the way when
	 * they're on the floor, less as they rise, and not at all once they're well
	 * clear of it (on a roof, mid-jump). Over a road they're as much lower as
	 * it is however high up they are (whatever they stand on, there, is too),
	 * and over a kerb, on their way from the one to the other (`Levels.glide`).
	 */
	settle(x: number, z: number, y: number): number {
		return this.levels ? this.levels.glide(x, z) + this.dugFor(x, z, y) : this.dugFor(x, z, y);
	}

	/**
	 * The same for either of the two of them, their feet at `y` as the simulation has them and so big round, with what's
	 * underfoot there: the ground, or a flight of stairs.
	 */
	stand(x: number, y: number, z: number, radius: number, out: Stand): Stand {
		const on = this.flights?.under(x, y, z, radius) ?? null;
		out.levels = on ? on.treads : this.levels;
		out.down = on ? on.down : this.settle(x, z, y);
		out.level = on ? on.level : (this.levels?.glide(x, z) ?? 0);
		return out;
	}

	/** The same for something hard, its underside at `y`: it goes over a kerb on its edge (`Levels.lead`), not by its middle. */
	settleHard(x: number, z: number, y: number): number {
		return this.levels ? this.levels.hard(x, z, y) + this.dugFor(x, z, y) : this.dugFor(x, z, y);
	}

	/** How low the ground was laid for what lies on it there: nothing up on a pavement, a kerb's height on a road. */
	laidAt(x: number, z: number): number {
		return this.levels && !this.levels.highAt(x, z) ? this.levels.at(x, z) : 0;
	}

	/** How far from where the ground was laid it is now, with whatever lies on it: a crater, its lip, a slab's top. */
	dugAt(x: number, z: number): number {
		return this.heightAt(x, z) - (this.levels?.at(x, z) ?? 0);
	}

	/** How much of that there is for something at height `y`: less, the higher it is. */
	private dugFor(x: number, z: number, y: number): number {
		if (y >= TERRAIN.settleBelow) return 0;
		const h = this.dugAt(x, z);
		return y <= 0 ? h : h * (1 - y / TERRAIN.settleBelow);
	}

	/**
	 * Where to move a thing half so big each way, its middle at `at` and lying so (`q`), for it to be on the ground: one
	 * answer (`out`) for whoever draws it and whoever keeps clear of it. It rests on the highest of a hole there is under it
	 * (a car straddles a crater, it doesn't sink into its lip), and across a kerb it leans on that. In somebody's hands it
	 * goes by how low the ground has them (`held`: down on a road, or in a crater), once it's well up in those.
	 */
	lay(at: Readonly<V>, half: Readonly<V>, q: Readonly<Turned>, out: Lie, held?: number): Lie {
		const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
		const up = offGround(at, half, q);
		out.up = this.highestUnder(at.x, at.z, half.x, half.z, yaw, at.y - half.y);
		if (held !== undefined) out.up *= 1 - up;
		const { x, y, z, w } = q;
		const lean = this.levels?.lie(at, half, q, held);
		if (lean) out.up += lean.down;
		else if (held !== undefined) out.up += held * up;
		if (!lean || (lean.x === 0 && lean.z === 0)) {
			out.q.x = x;
			out.q.y = y;
			out.q.z = z;
			out.q.w = w;
			return out;
		}
		// (Leant over by that before it's turned as it lies.)
		const [a, c] = [-lean.z / 2, lean.x / 2];
		const k = 1 / Math.sqrt(1 + a * a + c * c);
		out.q.x = (x + a * w - c * y) * k;
		out.q.y = (y - a * z + c * x) * k;
		out.q.z = (z + a * y + c * w) * k;
		out.q.w = (w - a * x - c * z) * k;
		return out;
	}

	/**
	 * The highest the ground has been dug (or thrown up) under a box lying on it: its middle and its four corners. That's what
	 * it rests on; and the less of it, the higher its underside is (`y`).
	 */
	highestUnder(x: number, z: number, hx: number, hz: number, yaw: number, y = 0): number {
		const c = Math.cos(yaw);
		const s = Math.sin(yaw);
		let top = this.dugFor(x, z, y);
		for (const [sx, sz] of CORNERS) {
			const px = x + sx * hx * c + sz * hz * s;
			const pz = z - sx * hx * s + sz * hz * c;
			top = Math.max(top, this.dugFor(px, pz, y));
		}
		return top;
	}
}

/** How somebody's drawn on what they stand on (see `Terrain.stand`; all m). */
export interface Stand {
	/** How much lower (or, on the lip of a crater, higher) than the simulation has them. */
	down: number;
	/** What's underfoot where that isn't all on one level, and how high it has them, against its own nought. */
	levels: Underfoot | null;
	level: number;
}
export const newStand = (): Stand => ({ down: 0, levels: null, level: 0 });

interface Turned extends V {
	w: number;
}

/** Where a thing's drawn, to be on the ground: moved up by so much, and lying so. */
export interface Lie {
	up: number;
	q: { x: number; y: number; z: number; w: number };
}
export const newLie = (): Lie => ({ up: 0, q: { x: 0, y: 0, z: 0, w: 1 } });

interface Lain extends Lie {
	x: number;
	y: number;
	z: number;
	turned: number;
	size: number;
	held: number | undefined;
	version: number;
	/** Let go of: how much lower it was in their hands than it is by itself, and how far it has gone since (m). */
	over: number;
	gone: number;
}

/** Let go of in a hollow, a thing's level with the street again once it has gone this far (m). */
const OUT_OF_HANDS = 1.6;

/** A lot of things on the ground, each worked out again only when it has moved, or the ground has: most stand where they always have. */
export class Lying {
	private readonly things: Lain[] = [];

	/** How one of them lies (`n`: which), its middle there, half so big each way, and turned so (see `Terrain.lay`). */
	of(n: number, ground: Lays, at: Readonly<V>, half: Readonly<V>, q: Readonly<Turned>, held?: number): Readonly<Lie> {
		const { x, y, z } = at;
		const { version } = ground;
		const turned = q.x * 3 + q.y * 5 + q.z * 7 + q.w * 11;
		const size = half.x * 3 + half.y * 5 + half.z * 7;
		let t = this.things[n];
		if (!t) {
			t = { ...newLie(), x, y, z, turned, size, held, version: Number.NaN, over: 0, gone: 0 };
			this.things[n] = t;
		}
		const same = t.x === x && t.y === y && t.z === z && t.turned === turned && t.size === size;
		if (same && t.held === held && t.version === version) return t;
		const was = t.up;
		ground.lay(at, half, q, t, held);
		const letGo = t.held !== undefined && held === undefined;
		if (letGo) t.over = was - t.up;
		t.gone = letGo ? 0 : t.gone + Math.hypot(x - t.x, y - t.y, z - t.z);
		if (held !== undefined || t.gone >= OUT_OF_HANDS) t.over = 0;
		if (t.over !== 0) t.up += t.over * (1 - t.gone / OUT_OF_HANDS);
		t.x = x;
		t.y = y;
		t.z = z;
		t.turned = turned;
		t.size = size;
		t.held = held;
		t.version = version;
		return t;
	}
}
/** What things lie on. */
export type Lays = Pick<Terrain, "version" | "lay">;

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
