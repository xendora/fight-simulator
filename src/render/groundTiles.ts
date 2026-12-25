import { DEEPEST, type InPicture } from "./inPicture";

/**
 * Which triangles the ground is drawn in. There's a point of it every quarter of a metre, so that it can be dug, and
 * drawn square by square that's 115,000 triangles, nearly all of them of paving nothing has touched. So it's drawn in
 * tiles, 4 m across as it's laid. One with any point in it that isn't as it was laid is split in four, those of them
 * that have one in four again, and so on down to half a metre, which goes square by square. All the rest go a flat
 * stretch at a time (of the road, of the pavement, or of what slopes from the one to the other under a kerb). And only
 * those of the 4 m ones that can be in the picture are drawn at all, whatever they've been split into.
 *
 * Only which points the triangles join ever changes: the points, and all they carry, are the ground's own. And wherever
 * two triangles meet, they meet from point to point. One whose edge ran on past a point that others ended at would be
 * a hair off it once each was rounded to the picture, on the flattest ground there is, and what's behind would show
 * through between them in specks. So the triangles of a stretch take in every point along its sides that anything beside
 * it has a corner at.
 */

/** How many squares of the grid a tile is each way: the biggest, as it's laid, and the smallest they're split into. */
export const TILE = { most: 16, least: 2 } as const;

/** Part of the grid: its first and last columns of points, and rows. */
interface Stretch {
	readonly x0: number;
	readonly z0: number;
	readonly x1: number;
	readonly z1: number;
	/** It's one of the smallest tiles, and goes square by square. */
	readonly full?: boolean;
}

/** All the tiles of one size. */
interface Size {
	/** Squares of the grid to one each way, and how many of them go along a side of the ground. */
	readonly long: number;
	readonly across: number;
	/** Which of them have a point in them that isn't as it was laid. */
	readonly changed: Uint8Array;
	/** The flat stretches each was laid in (worked out the first time they're asked for). */
	readonly laid: (Stretch[] | undefined)[];
}

/** How a square of the ground was laid: all on one level, sloping along x or along z, or bent. */
const LAID = { flat: 0, alongX: 1, alongZ: 2, bent: 3 } as const;

export class GroundTiles {
	/** Points to a row of the grid. */
	private readonly row: number;
	/** The tiles, the smallest of them first. */
	private readonly sizes: Size[] = [];
	private stale = true;
	/** What each of the biggest is drawn in now, one after another; and the smallest tiles, square by square. */
	private readonly parts: Stretch[] = [];
	private readonly whole: Stretch[] = [];
	/** Where the parts of each of the biggest begin, and its triangles; and the end of the last's. */
	private readonly starts: Int32Array;
	private readonly from: Int32Array;
	/** The points that are a corner of any of them (1), and those round one of them. */
	private readonly corner: Uint8Array;
	private readonly ring: number[] = [];
	/** The triangles of all of it, three points to each. */
	private readonly all: Uint16Array;
	private count = 0;
	/** Which of the biggest have been given out to be drawn. */
	private readonly out: Uint8Array;

	/**
	 * @param n squares of the grid along a side (its points go row by row along z, then x)
	 * @param base how high each of its points was laid (null: all alike)
	 * @param asLaid whether a point, with all that's drawn of it, is as it was laid
	 * @param cell how big a square is (metres; the middle of the ground is where x and z are 0)
	 */
	constructor(
		private readonly n: number,
		private readonly base: Float32Array | null,
		private readonly asLaid: (k: number) => boolean,
		private readonly cell: number,
	) {
		this.row = n + 1;
		for (let long: number = TILE.least; long <= TILE.most; long *= 2) {
			const across = Math.ceil(n / long);
			this.sizes.push({ long, across, changed: new Uint8Array(across * across), laid: [] });
		}
		this.corner = new Uint8Array(this.row * this.row);
		this.all = new Uint16Array(n * n * 6);
		this.out = new Uint8Array(Math.ceil(n / TILE.most) ** 2);
		this.starts = new Int32Array(this.out.length + 1);
		this.from = new Int32Array(this.out.length + 1);
	}

	/**
	 * The points from one column to another and from one row to another may have changed: every tile with any there that
	 * isn't as it was laid is to be split, or drawn square by square. (One on an edge is in the tiles on both sides of it.)
	 */
	lookOver([i0, i1, j0, j1]: readonly [number, number, number, number]): void {
		const { n, row, sizes } = this;
		// (Only with all of them looked at can it be told that a tile's as it was laid again: a new fight, or the ground's
		// been put back.)
		if (i0 <= 0 && j0 <= 0 && i1 >= n && j1 >= n) {
			for (const s of sizes) s.changed.fill(0);
			this.stale = true;
		}
		for (let j = Math.max(0, j0); j <= Math.min(n, j1); j++)
			for (let i = Math.max(0, i0); i <= Math.min(n, i1); i++) if (!this.asLaid(j * row + i)) this.touch(i, j);
	}

	/** Something has happened to a point: to every tile it's in, then, of every size. */
	private touch(i: number, j: number): void {
		for (const { long, across, changed } of this.sizes) {
			const [a1, b1] = [Math.min(across - 1, Math.floor(i / long)), Math.min(across - 1, Math.floor(j / long))];
			for (let b = Math.max(0, Math.ceil(j / long) - 1); b <= b1; b++) {
				for (let a = Math.max(0, Math.ceil(i / long) - 1); a <= a1; a++) {
					if (changed[b * across + a] === 1) continue;
					changed[b * across + a] = 1;
					this.stale = true;
				}
			}
		}
	}

	/**
	 * Into `index`: every triangle of the tiles that can be in the picture, as they're to be now. Says how much of it
	 * that is (three points to a triangle), or -1 if it has them already.
	 *
	 * @param index with room for every square's two
	 */
	draw(index: Uint16Array | Uint32Array, picture: InPicture): number {
		const { out, from, n, cell } = this;
		const { stale } = this;
		if (stale) this.stitch();
		const across = Math.ceil(n / TILE.most);
		const others = picture.ground(out, across, TILE.most * cell, (-n * cell) / 2, DEEPEST);
		if (!stale && !others) return -1;
		let count = 0;
		for (let t = 0; t < out.length; t++) {
			if (out[t] === 0) continue;
			// (Those one after another go together.)
			let end = t + 1;
			while (out[end] === 1) end++;
			index.set(this.all.subarray(from[t], from[end]), count);
			count += (from[end] as number) - (from[t] as number);
			t = end;
		}
		return count;
	}

	/** Lay out the triangles of all of it, as they're to be now. */
	private stitch(): void {
		this.stale = false;
		const { parts, starts, corner, from, sizes, row } = this;
		const { length } = this.out;
		const across = Math.ceil(this.n / TILE.most);
		parts.length = 0;
		for (let t = 0; t < length; t++) {
			starts[t] = parts.length;
			this.split(sizes.length - 1, t % across, Math.floor(t / across));
		}
		starts[length] = parts.length;
		// (Every corner of every one of them has to be known before any is drawn.)
		corner.fill(0);
		for (const { x0, z0, x1, z1, full } of parts) {
			for (let j = z0; j <= z1; j += full ? 1 : z1 - z0)
				for (let i = x0; i <= x1; i += full ? 1 : x1 - x0) corner[j * row + i] = 1;
		}
		this.count = 0;
		for (let t = 0; t < length; t++) {
			from[t] = this.count;
			for (let k = starts[t] as number; k < (starts[t + 1] as number); k++) {
				const part = parts[k] as Stretch;
				if (part.full) this.inFull(part);
				else this.simply(part);
			}
		}
		from[length] = this.count;
	}

	/** Into `parts`: the stretches a tile was laid in, if it's as it was laid, or those of the four it's split into. */
	private split(size: number, a: number, b: number): void {
		const { long, across, changed, laid } = this.sizes[size] as Size;
		if (a >= across || b >= across) return;
		const t = b * across + a;
		if (changed[t] === 0) {
			laid[t] ??= this.stretchesOf(a * long, b * long, long);
			for (const s of laid[t] as Stretch[]) this.parts.push(s);
		} else if (size > 0) {
			this.split(size - 1, a * 2, b * 2);
			this.split(size - 1, a * 2 + 1, b * 2);
			this.split(size - 1, a * 2, b * 2 + 1);
			this.split(size - 1, a * 2 + 1, b * 2 + 1);
		} else {
			const [x0, z0] = [a * long, b * long];
			this.whole[t] ??= { x0, z0, x1: Math.min(this.n, x0 + long), z1: Math.min(this.n, z0 + long), full: true };
			this.parts.push(this.whole[t] as Stretch);
		}
	}

	private triangle(a: number, b: number, c: number): void {
		this.all[this.count++] = a;
		this.all[this.count++] = b;
		this.all[this.count++] = c;
	}

	/** One of the smallest tiles, square by square. */
	private inFull({ x0, z0, x1, z1 }: Stretch): void {
		const { row } = this;
		for (let j = z0; j < z1; j++) {
			for (let i = x0; i < x1; i++) {
				const k = j * row + i;
				this.triangle(k, k + row, k + 1);
				this.triangle(k + row, k + row + 1, k + 1);
			}
		}
	}

	/** A flat stretch, in as few as meet everything beside it. */
	private simply(s: Stretch): void {
		const { ring, row } = this;
		const [wide, deep] = [s.x1 - s.x0, s.z1 - s.z0];
		ring.length = 0;
		// (Round it the way its triangles are wound: along x0, z1, x1 and z0, each side up to the next one's first point.)
		this.side(s.z0 * row + s.x0, row, deep);
		const second = ring.length;
		this.side(s.z1 * row + s.x0, 1, wide);
		const third = ring.length;
		this.side(s.z1 * row + s.x1, -row, deep);
		this.side(s.z0 * row + s.x1, -1, wide);
		if (ring.length > 4 && wide > 1 && deep > 1) this.fan(s);
		else if (deep > 1) this.zip(0, second, row);
		else this.zip(second, third, 1);
	}

	/** Into `ring`: the points of one side of a stretch that anything has a corner at (but for the last of them). */
	private side(first: number, step: number, long: number): void {
		this.ring.push(first);
		for (let n = 1; n < long; n++) if (this.corner[first + n * step] === 1) this.ring.push(first + n * step);
	}

	/** A stretch with points along its sides: from each two of them to one in the middle. */
	private fan(s: Stretch): void {
		const { ring } = this;
		const middle = Math.floor((s.z0 + s.z1) / 2) * this.row + Math.floor((s.x0 + s.x1) / 2);
		for (let n = 0; n < ring.length; n++)
			this.triangle(middle, ring[n] as number, ring[(n + 1) % ring.length] as number);
	}

	/**
	 * One with no point in the middle: across it, from one long side (`ring` from `first` to `last`, whose points are
	 * `step` apart) to the other (the rest of `ring`, from its far end back). A square by itself comes out cut the same
	 * way as in full: a bent one would be another shape cut the other way.
	 */
	private zip(first: number, last: number, step: number): void {
		const { ring } = this;
		const at = (n: number) => ring[n % ring.length] as number;
		// (How far along it a point is.)
		const along = (n: number) => (step === 1 ? at(n) % this.row : at(n));
		let [a, b] = [first, first - 1 + ring.length];
		while (a < last || b > last + 1) {
			if (b === last + 1 || (a < last && along(a + 1) < along(b - 1))) {
				this.triangle(at(a), at(a + 1), at(b));
				a++;
			} else {
				this.triangle(at(a), at(b - 1), at(b));
				b--;
			}
		}
	}

	/** A tile as it was laid, in as few flat stretches as it takes, one after another. */
	private stretchesOf(x0: number, z0: number, long: number): Stretch[] {
		const { base, row } = this;
		const [x1, z1] = [Math.min(this.n, x0 + long), Math.min(this.n, z0 + long)];
		const high = (i: number, j: number) => (base ? (base[j * row + i] as number) : 0);
		const laid = (i: number, j: number) => {
			const [a, b, c, d] = [high(i, j), high(i, j + 1), high(i + 1, j + 1), high(i + 1, j)];
			if (a === b && c === d) return a === c ? LAID.flat : LAID.alongX;
			return a === d && b === c ? LAID.alongZ : LAID.bent;
		};
		// Whether the square at (i, j) goes straight on from the one before it (in x, or in z).
		const goesOn = (i: number, j: number, inX: boolean) => {
			const [p, q] = inX ? [i - 1, j] : [i, j - 1];
			const how = laid(i, j);
			if (how !== laid(p, q) || (how !== LAID.flat && how !== (inX ? LAID.alongZ : LAID.alongX))) return false;
			return high(i, j) === high(p, q) && high(i + 1, j + 1) === high(p + 1, q + 1);
		};
		const out: Stretch[] = [];
		const wide = x1 - x0;
		const taken = new Uint8Array(wide * (z1 - z0));
		const free = (i: number, j: number) => taken[(j - z0) * wide + i - x0] === 0;
		for (let j = z0; j < z1; j++) {
			for (let i = x0; i < x1; i++) {
				if (!free(i, j)) continue;
				let right = i + 1;
				while (right < x1 && free(right, j) && goesOn(right, j, true)) right++;
				const goesDown = (z: number) => {
					for (let x = i; x < right; x++) if (!free(x, z) || !goesOn(x, z, false)) return false;
					return true;
				};
				let down = j + 1;
				while (down < z1 && goesDown(down)) down++;
				for (let z = j; z < down; z++) taken.fill(1, (z - z0) * wide + i - x0, (z - z0) * wide + right - x0);
				out.push({ x0: i, z0: j, x1: right, z1: down });
			}
		}
		return out;
	}
}
