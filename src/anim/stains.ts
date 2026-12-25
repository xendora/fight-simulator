import { keptArrays, type PutBack } from "./kept";
import { stoneHash } from "./paving";
import type { Terrain } from "./terrain";

/**
 * What lies on the ground: the dust of what has come down, and pools of oil and water (what leaves them, and how much,
 * is `STAINS` in src/content/stains.ts). Kept at each point of the terrain's grid, as bytes just as they're drawn, so
 * the ground's own mesh carries them: only the rows that have changed are sent to the graphics card, nothing is made
 * for them, and whatever the ground does, they go with it. Only to look at, and headless.
 *
 * The grid is coarse (a point every quarter of a metre), and what's drawn mustn't look it. Dust is soft, and broken up
 * by the grain of the stones it lies on. A pool is kept as how far in from its edge each point is, the edge half way:
 * between the points that runs on smoothly, so its outline is drawn crisp wherever it falls among them.
 */

/** What each point's four bytes are: how thick dust lies, how much of that is of brick, and how far into a pool it is. */
export const LAIN = { dust: 0, brick: 1, oil: 2, water: 3 } as const;
export type Pool = "oil" | "water";

/** From nothing of a pool to the thick of it, across its edge (metres). */
const EDGE = 1;
/** How far a pool's edge is out of round (a share of its radius), and a patch of dust's. */
const RAGGED = { pool: 0.2, dust: 0.3 };

/** What there is at a point: how thick the dust (0..1), and whether it's in a pool of oil, and of water (over a half: it is). */
export interface Lying {
	dust: number;
	oil: number;
	water: number;
}

export class Stains {
	/** `LAIN` for each point of the ground's grid (row by row along z, then x). */
	readonly bytes: Uint8Array;
	/** The grid points changed since `clean()`: [first column, last column, first row, last row], or null. */
	dirty: [number, number, number, number] | null = null;
	/** Goes up whenever dust settles or is swept away (or it's all clean again), for whatever lies on the ground. */
	falls = 0;

	constructor(private readonly ground: Pick<Terrain, "half" | "n" | "cell" | "indoors">) {
		this.bytes = new Uint8Array((ground.n + 1) ** 2 * 4);
	}

	/** Clean ground (a new fight). */
	reset(): void {
		this.bytes.fill(0);
		this.dirty = [0, this.ground.n, 0, this.ground.n];
		this.falls++;
	}

	/** As they are now, to be put back so. */
	asItIs(): PutBack {
		const bytes = keptArrays([this.bytes]);
		return () => {
			bytes();
			this.dirty = [0, this.ground.n, 0, this.ground.n];
			this.falls++;
		};
	}

	/** Whoever draws it has caught up. */
	clean(): void {
		this.dirty = null;
	}

	/**
	 * Dust settles round a point as far out as `reach`, `much` of it at the middle (0..1) on top of what's there
	 * already, `brick` of it red with brick (0..1: the rest is pale, of plaster and concrete).
	 */
	settle(x: number, z: number, reach: number, much: number, brick: number): void {
		const b = this.bytes;
		this.round(x, z, reach, RAGGED.dust, reach, (k, d, edge) => {
			const t = d / edge;
			if (t >= 1) return false;
			const was = (b[k + LAIN.dust] as number) / 255;
			const more = (1 - was) * much * (1 - t * t) ** 2;
			if (more < 1 / 255) return false;
			b[k + LAIN.dust] = Math.round(255 * (was + more));
			const red = (b[k + LAIN.brick] as number) / 255;
			b[k + LAIN.brick] = Math.round(255 * (red + (brick - red) * (more / (was + more))));
			return true;
		});
		this.falls++;
	}

	/** The dust round a point is gone, out as far as `reach`: the ground's been dug, or a body has slid through it. */
	sweep(x: number, z: number, reach: number): void {
		const b = this.bytes;
		this.round(x, z, reach, RAGGED.dust, reach, (k, d, edge) => {
			const was = b[k + LAIN.dust] as number;
			if (was === 0 || d >= edge) return false;
			b[k + LAIN.dust] = Math.round(was * Math.min(1, (d / edge) ** 2));
			return true;
		});
		this.falls++;
	}

	/** A pool about a point has got this far. (It never goes back, nor through a building's walls.) */
	spread(of: Pool, x: number, z: number, radius: number): void {
		const b = this.bytes;
		const inside = this.ground.indoors(x, z);
		const { half, cell } = this.ground;
		this.round(x, z, radius, RAGGED.pool, radius * (1 + RAGGED.pool) + EDGE / 2, (k, d, edge, i, j) => {
			const v = Math.round(255 * Math.min(1, 0.5 + (edge - d) / EDGE));
			if (v <= (b[k + LAIN[of]] as number)) return false;
			if (this.ground.indoors(-half + i * cell, -half + j * cell) !== inside) return false;
			b[k + LAIN[of]] = v;
			return true;
		});
	}

	/** What lies at a point, as it's drawn there (between the grid's points). */
	at(x: number, z: number, out: Lying): Lying {
		out.dust = this.sample(LAIN.dust, x, z);
		out.oil = this.sample(LAIN.oil, x, z);
		out.water = this.sample(LAIN.water, x, z);
		return out;
	}

	private sample(of: number, x: number, z: number): number {
		const { half, cell, n } = this.ground;
		const fx = (x + half) / cell;
		const fz = (z + half) / cell;
		if (fx < 0 || fz < 0 || fx >= n || fz >= n) return 0;
		const i = Math.floor(fx);
		const j = Math.floor(fz);
		const row = (n + 1) * 4;
		const k = j * row + i * 4 + of;
		const b = this.bytes;
		const [tx, tz] = [fx - i, fz - j];
		const near = (b[k] as number) * (1 - tx) + (b[k + 4] as number) * tx;
		const far = (b[k + row] as number) * (1 - tx) + (b[k + row + 4] as number) * tx;
		return (near * (1 - tz) + far * tz) / 255;
	}

	/**
	 * Every point of the grid within `reach` of a spot: `put` is told where its bytes start, how far off it is and how
	 * far the ragged outline of something of this `radius` goes that way (the same way from the same spot every time),
	 * and says whether it changed any.
	 */
	private round(
		x: number,
		z: number,
		radius: number,
		ragged: number,
		reach: number,
		put: (k: number, d: number, edge: number, i: number, j: number) => boolean,
	): void {
		const { half, cell, n } = this.ground;
		const at = (v: number) => (v + half) / cell;
		const from = (salt: number) => 2 * Math.PI * stoneHash(Math.round(x * 50), Math.round(z * 50), salt);
		const [a, b, c] = [from(1), from(2), from(3)];
		const [j0, j1] = [Math.max(0, Math.ceil(at(z - reach))), Math.min(n, Math.floor(at(z + reach)))];
		const [i0, i1] = [Math.max(0, Math.ceil(at(x - reach))), Math.min(n, Math.floor(at(x + reach)))];
		const d = this.dirty ?? [n + 1, -1, n + 1, -1];
		let any = false;
		for (let j = j0; j <= j1; j++) {
			for (let i = i0; i <= i1; i++) {
				const dx = -half + i * cell - x;
				const dz = -half + j * cell - z;
				const off = Math.hypot(dx, dz);
				if (off > reach) continue;
				const way = Math.atan2(dz, dx);
				const wave = 0.5 * Math.sin(2 * way + a) + 0.3 * Math.sin(3 * way + b) + 0.2 * Math.sin(7 * way + c);
				if (!put((j * (n + 1) + i) * 4, off, radius * (1 + ragged * wave), i, j)) continue;
				any = true;
				d[0] = Math.min(d[0], i);
				d[1] = Math.max(d[1], i);
				d[2] = Math.min(d[2], j);
				d[3] = Math.max(d[3], j);
			}
		}
		if (any) this.dirty = d;
	}
}
