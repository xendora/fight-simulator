import * as THREE from "three/webgpu";
import { KERB_STONE, type KerbShape, type KerbStretch, kerbShape, kerbStretches, type Levels } from "../anim/kerbs";
import type { Paving } from "../anim/paving";
import type { Terrain } from "../anim/terrain";
import { unseen } from "./shadows";
import { changed } from "./uploads";

/** How far in from its edge a kerb stone's colour is its own, on a painted sheet of the whole street (m). */
const PAINTED = 0.08;

/**
 * The kerb stones, drawn: the edge of every pavement and of the plaza, down
 * to the road (see src/anim/kerbs.ts). The ground's own mesh goes down there
 * in a slope as wide as a kerb stone; these are laid over it, one mesh of
 * them, made with it and in its material, so it's the street's shader that
 * paints them and nothing's built for it. Each goes down with the ground it's
 * in, and one that's been broken out of it is folded away (what's drawn of it
 * then is a piece lying about, or nothing: `PavingPieces`).
 *
 * Side by side in their beds they're one straight run of the same stone, so
 * that's how they're drawn: from one corner of the pavement to the next, or
 * as far as nothing has touched them (`stitch`), in 600 triangles for the
 * street where each by itself came to 13,000. One that's been dug, burnt or
 * stained at any of its points is drawn as it is, by itself. Only which points
 * the triangles join ever changes, as with the ground (see groundTiles.ts).
 *
 * The line of shadow at their foot is thrown by something plainer that's
 * never in the picture, only their faces: in the street's material the sun's
 * map would need a shader of its own for them.
 */
export class KerbView {
	readonly group = new THREE.Group();
	private readonly levels: Levels;
	private readonly shape: KerbShape;
	private readonly stretches: KerbStretch[];
	private readonly position: THREE.BufferAttribute;
	private readonly color: THREE.BufferAttribute;
	private readonly lain: THREE.BufferAttribute | null = null;
	private readonly faces: THREE.BufferAttribute;
	/** What each of the two is drawn in: the stones, and their faces for the shadow. */
	private readonly drawn: THREE.BufferGeometry;
	private readonly shade: THREE.BufferGeometry;
	/** Where on the ground's grid each has its points: first and last column, first and last row. */
	private readonly on: Int16Array;
	/** Which of them are folded away. */
	private readonly folded: Uint8Array;
	/** Which go straight on from the one before, and which have been touched. */
	private readonly goesOn: Uint8Array;
	private readonly touched: Uint8Array;
	private stale = true;

	/**
	 * @param stones a kerb stone at a time (the paved street, which breaks stone by stone), or bent with the ground
	 * @param stained whether the ground's material reads what lies on it
	 */
	constructor(
		private readonly terrain: Terrain,
		levels: Levels,
		paving: Paving,
		material: THREE.Material,
		stones: boolean,
		stained: boolean,
	) {
		this.group.name = "kerbs";
		this.levels = levels;
		this.stretches = kerbStretches(levels, paving, stones);
		const shape = kerbShape(levels, this.stretches, stones);
		this.shape = shape;
		const count = shape.position.length / 3;
		this.on = new Int16Array(this.stretches.length * 4);
		for (let n = 0; n < this.stretches.length; n++) {
			const start = shape.first[n] as number;
			const [i, j] = [[], []] as [number[], number[]];
			for (const g of shape.grid.subarray(start, start + (shape.count[n] as number))) {
				i.push(g % (terrain.n + 1));
				j.push(Math.floor(g / (terrain.n + 1)));
			}
			this.on.set([Math.min(...i), Math.max(...i), Math.min(...j), Math.max(...j)], n * 4);
		}
		this.folded = new Uint8Array(this.stretches.length);
		this.touched = new Uint8Array(this.stretches.length);
		this.goesOn = Uint8Array.from(this.stretches, (s, n) => {
			const last = this.stretches[n - 1];
			if (!last || last.alongX !== s.alongX || last.out !== s.out || last.edge !== s.edge) return 0;
			return last.to === s.from && last.cut1 === 0 && s.cut0 === 0 ? 1 : 0;
		});
		const geo = new THREE.BufferGeometry();
		// (The same as the ground's own mesh has, so it's the same program.)
		this.position = new THREE.BufferAttribute(shape.position.slice(), 3);
		this.color = new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3);
		geo.setAttribute("position", this.position);
		geo.setAttribute("normal", new THREE.BufferAttribute(shape.normal, 3));
		const uv = new Float32Array(count * 2);
		const size = terrain.half * 2;
		for (const [n, s] of this.stretches.entries()) {
			const start = shape.first[n] as number;
			for (let k = start; k < start + (shape.count[n] as number); k++) {
				// (Its edge and its face take the painted sheet's colour from a little further in: right at the edge that's
				// blended with the road's.)
				const at = [shape.position[k * 3] as number, shape.position[k * 3 + 2] as number] as [number, number];
				const across = s.alongX ? 1 : 0;
				if ((s.edge - at[across]) * s.out < PAINTED) at[across] = s.edge - s.out * PAINTED;
				uv[k * 2] = (at[0] + terrain.half) / size;
				uv[k * 2 + 1] = 1 - (at[1] + terrain.half) / size;
			}
		}
		geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
		geo.setAttribute("color", this.color);
		if (stained) {
			this.lain = new THREE.BufferAttribute(new Uint8Array(count * 4), 4, true);
			geo.setAttribute("stains", this.lain);
		}
		// (With room for every one of them by itself.)
		const many = shape.index.length;
		geo.setIndex(new THREE.BufferAttribute(count > 65535 ? new Uint32Array(many) : new Uint16Array(many), 1));
		this.drawn = geo;
		const mesh = new THREE.Mesh(geo, material);
		mesh.name = "kerbs";
		mesh.receiveShadow = true;
		mesh.frustumCulled = false;
		this.group.add(mesh);

		// Their faces, for the shadow: from the top of the road's edge down.
		const points = new Float32Array(this.stretches.length * 12);
		for (const [n, s] of this.stretches.entries()) {
			for (let c = 0; c < 4; c++) {
				// (0 and 1 its foot, 2 and 3 its top.)
				const along = c % 2 === 0 ? s.from : s.to;
				points.set([s.alongX ? along : s.edge, 0, s.alongX ? s.edge : along], (n * 4 + c) * 3);
			}
		}
		this.faces = new THREE.BufferAttribute(points, 3);
		this.shade = new THREE.BufferGeometry();
		this.shade.setAttribute("position", this.faces);
		this.shade.setIndex(new THREE.BufferAttribute(new Uint16Array(this.stretches.length * 6), 1));
		this.group.add(unseen(this.shade));
		this.take([0, terrain.n, 0, terrain.n], null, null);
	}

	/**
	 * The ground has changed at these points of its grid (first and last
	 * column, first and last row): go with it. `color` and `stains` are its
	 * own mesh's, point by point.
	 */
	take(
		[i0, i1, j0, j1]: readonly [number, number, number, number],
		color: Float32Array | null,
		stains: Uint8Array | null,
	) {
		const { shape, terrain, levels, on } = this;
		const pos = this.position.array as Float32Array;
		const col = this.color.array as Float32Array;
		const face = this.faces.array as Float32Array;
		const lain = this.lain?.array as Uint8Array | undefined;
		// (What's changed is sent a stretch at a time, or as one with whatever is between them.)
		let [from, to] = [Number.POSITIVE_INFINITY, -1];
		let [first, last] = [Number.POSITIVE_INFINITY, -1];
		for (const [n, s] of this.stretches.entries()) {
			const start = shape.first[n] as number;
			const end = start + (shape.count[n] as number);
			const near =
				(on[n * 4] as number) <= i1 &&
				(on[n * 4 + 1] as number) >= i0 &&
				(on[n * 4 + 2] as number) <= j1 &&
				(on[n * 4 + 3] as number) >= j0;
			const out = levels.bankAt(s.x, s.z);
			if (!near && out === (this.folded[n] === 1)) continue;
			this.folded[n] = out ? 1 : 0;
			for (let k = start; k < end; k++) {
				const g = shape.grid[k] as number;
				// (Folded away, it's all in one place: nothing of it is drawn.)
				const at = out ? start : k;
				pos[k * 3] = shape.position[at * 3] as number;
				pos[k * 3 + 1] = (shape.position[at * 3 + 1] as number) + (terrain.heights[g] as number);
				pos[k * 3 + 2] = shape.position[at * 3 + 2] as number;
				if (color) for (let c = 0; c < 3; c++) col[k * 3 + c] = color[g * 3 + c] as number;
				if (lain && stains) for (let c = 0; c < 4; c++) lain[k * 4 + c] = stains[g * 4 + c] as number;
			}
			if (out) for (let k = start; k < end; k++) pos[k * 3 + 1] = pos[start * 3 + 1] as number;
			// (The first two of a stretch's points are the feet of its two ends: what it's dug by there.)
			for (let c = 0; c < 4; c++) {
				const dug = terrain.heights[shape.grid[start + (c % 2)] as number] as number;
				face[(n * 4 + c) * 3 + 1] = out ? -1 : c < 2 ? dug - KERB_STONE.deep : dug;
			}
			const touched = this.isTouched(n) ? 1 : 0;
			if (touched !== this.touched[n]) this.stale = true;
			this.touched[n] = touched;
			from = Math.min(from, start);
			to = Math.max(to, end);
			first = Math.min(first, n);
			last = Math.max(last, n);
		}
		if (to < 0) return;
		changed(this.position, from, to - from);
		if (color) changed(this.color, from, to - from);
		if (this.lain && stains) changed(this.lain, from, to - from);
		changed(this.faces, first * 4, (last - first + 1) * 4);
		if (this.stale) this.stitch();
	}

	/** Whether any point of one isn't as it was laid, or has anything lying on it. */
	private isTouched(n: number): boolean {
		const { shape } = this;
		const start = shape.first[n] as number;
		const pos = this.position.array;
		const col = this.color.array;
		const lain = this.lain?.array;
		for (let k = start; k < start + (shape.count[n] as number); k++) {
			for (let c = 0; c < 3; c++) if (pos[k * 3 + c] !== shape.position[k * 3 + c] || col[k * 3 + c] !== 1) return true;
			if (lain) for (let c = 0; c < 4; c++) if (lain[k * 4 + c] !== 0) return true;
		}
		return false;
	}

	/**
	 * Lay out the triangles as they're to be now: a run of whole ones as one, from the near end of the first of them to the
	 * far end of the last.
	 */
	private stitch(): void {
		this.stale = false;
		const { shape, stretches, touched, goesOn } = this;
		const index = this.drawn.index as THREE.BufferAttribute;
		const shade = this.shade.index as THREE.BufferAttribute;
		const [to, shadeTo] = [index.array, shade.array];
		let [count, faces] = [0, 0];
		const copy = (from: number, until: number) => {
			for (let k = from; k < until; k++) to[count++] = shape.index[k] as number;
		};
		for (let n = 0; n < stretches.length; n++) {
			const near = n;
			if (touched[n] === 0) while (goesOn[n + 1] === 1 && touched[n + 1] === 0) n++;
			const [first, last] = [stretches[near] as KerbStretch, stretches[n] as KerbStretch];
			// Its sides: the first's, but that the points of its far end are the last's.
			const [start, from] = [shape.first[near] as number, shape.from[near] as number];
			const on = (shape.first[n] as number) - start;
			for (let k = from; k < from + shape.sides; k++) {
				const p = shape.index[k] as number;
				to[count++] = (p - start) % 2 === 0 ? p : p + on;
			}
			// (And the end of either that's cut square, for wherever the one beside it has gone down, or gone.)
			if (first.cut0 === 0) copy(from + shape.sides, from + shape.sides + shape.end);
			const done = shape.from[n + 1] as number;
			if (last.cut1 === 0) copy(done - shape.end, done);

			const [a, b, c, d] = [near * 4, n * 4 + 1, n * 4 + 3, near * 4 + 2];
			const turned = first.alongX === first.out > 0;
			for (const p of turned ? [a, b, c, a, c, d] : [a, c, b, a, d, c]) shadeTo[faces++] = p;
		}
		this.drawn.setDrawRange(0, count);
		this.shade.setDrawRange(0, faces);
		changed(index, 0, count);
		changed(shade, 0, faces);
	}
}
