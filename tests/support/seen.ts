/** Points (x, y, z, one after another) and the triangles between them. */
export interface Solid {
	points: ArrayLike<number>;
	index: ArrayLike<number>;
}

/** Nothing there. */
const FAR = 1e9;

/**
 * What's seen of something from one side: a plain depth buffer, with no perspective. For each pixel it has how far off the
 * nearest triangle is, which one that is, and whether it's the back of it that's seen.
 */
export class Seen {
	/** How many pixels across it is, and up. */
	readonly size: number;
	private readonly depth: Float32Array;
	private readonly nearest: Int32Array;
	private readonly back: Uint8Array;
	private readonly at = [new Float32Array(), new Float32Array(), new Float32Array()] as [
		x: Float32Array,
		y: Float32Array,
		z: Float32Array,
	];

	/**
	 * @param px metres to a pixel
	 * @param across how much of the world it takes in, from one side to the other (metres)
	 */
	constructor(
		private readonly px: number,
		across: number,
	) {
		this.size = Math.ceil(across / px);
		const n = this.size * this.size;
		this.depth = new Float32Array(n);
		this.nearest = new Int32Array(n);
		this.back = new Uint8Array(n);
	}

	/** Look at it: from `yaw` degrees round from its front (+z) to its left (+x), and `up` degrees over level, with `mid` in the middle. */
	look({ points, index }: Solid, mid: readonly [number, number, number], yaw: number, up = 0): void {
		const { size, px, depth, nearest, back } = this;
		depth.fill(FAR);
		nearest.fill(-1);
		back.fill(0);
		const [cy, sy] = [Math.cos((yaw * Math.PI) / 180), Math.sin((yaw * Math.PI) / 180)];
		const [cu, su] = [Math.cos((up * Math.PI) / 180), Math.sin((up * Math.PI) / 180)];
		const n = points.length / 3;
		if (this.at[0].length < n) for (const k of [0, 1, 2] as const) this.at[k] = new Float32Array(n);
		const [X, Y, Z] = this.at;
		for (let i = 0; i < n; i++) {
			const x = (points[i * 3] as number) - mid[0];
			const y = (points[i * 3 + 1] as number) - mid[1];
			const z = (points[i * 3 + 2] as number) - mid[2];
			X[i] = (x * cy - z * sy) / px + size / 2;
			Y[i] = (y * cu - (x * sy + z * cy) * su) / px + size / 2;
			Z[i] = -(y * su + (x * sy + z * cy) * cu);
		}
		for (let t = 0; t < index.length; t += 3) {
			const a = index[t] as number;
			const b = index[t + 1] as number;
			const c = index[t + 2] as number;
			const [ax, bx, cx] = [X[a] as number, X[b] as number, X[c] as number];
			const [ay, by, cy2] = [Y[a] as number, Y[b] as number, Y[c] as number];
			const area = (bx - ax) * (cy2 - ay) - (cx - ax) * (by - ay);
			if (Math.abs(area) < 1e-9) continue;
			const [az, bz, cz] = [Z[a] as number, Z[b] as number, Z[c] as number];
			const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx)));
			const x1 = Math.min(size - 1, Math.floor(Math.max(ax, bx, cx)));
			const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy2)));
			const y1 = Math.min(size - 1, Math.floor(Math.max(ay, by, cy2)));
			for (let y = y0; y <= y1; y++)
				for (let x = x0; x <= x1; x++) {
					const wa = ((bx - x) * (cy2 - y) - (cx - x) * (by - y)) / area;
					const wb = ((cx - x) * (ay - y) - (ax - x) * (cy2 - y)) / area;
					const wc = 1 - wa - wb;
					if (wa < 0 || wb < 0 || wc < 0) continue;
					const z = wa * az + wb * bz + wc * cz;
					const k = y * size + x;
					if (z >= (depth[k] as number)) continue;
					depth[k] = z;
					nearest[k] = t / 3;
					back[k] = area < 0 ? 1 : 0;
				}
		}
	}

	/**
	 * Every pixel there's something in, of what was last looked at: which it is, the three points of the triangle seen there,
	 * and how much of each of those it is.
	 */
	each(
		index: ArrayLike<number>,
		see: (pixel: number, at: readonly [number, number, number], much: readonly [number, number, number]) => void,
	): void {
		const { size, nearest } = this;
		const [X, Y] = this.at;
		for (let k = 0; k < nearest.length; k++) {
			const t = nearest[k] as number;
			if (t < 0) continue;
			const [x, y] = [k % size, Math.floor(k / size)];
			const at = [0, 1, 2].map((c) => index[t * 3 + c] as number) as [number, number, number];
			const [ax, bx, cx] = at.map((i) => X[i] as number) as [number, number, number];
			const [ay, by, cy] = at.map((i) => Y[i] as number) as [number, number, number];
			const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
			const a = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / area;
			const b = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / area;
			see(k, at, [a, b, 1 - a - b]);
		}
	}

	/** How many pixels have something in them. */
	get covered(): number {
		let n = 0;
		for (const t of this.nearest) if (t >= 0) n++;
		return n;
	}

	/** Its outline: 1 where there's something, 0 where there's nothing (a copy). */
	outline(): Uint8Array {
		return Uint8Array.from(this.nearest, (t) => (t >= 0 ? 1 : 0));
	}

	/**
	 * The triangles whose inside is what's seen, a pixel at a time. (Only where all those round it are the same: a pixel by
	 * itself is where an edge's own triangles meet.)
	 */
	inside(): number[] {
		const { size, back, nearest } = this;
		const out: number[] = [];
		for (let k = size; k < size * (size - 1); k++)
			if (back[k] && back[k - 1] && back[k + 1] && back[k - size] && back[k + size]) out.push(nearest[k] as number);
		return out;
	}
}
