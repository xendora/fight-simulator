import { BRICK, type ChunkDef, type StructureDef } from "../content/city";
import * as maths from "../maths";
import type { Vec3 } from "./vec";

/**
 * Walls laid brick by brick (see `BRICK`). This is the bookkeeping: which
 * bricks of each wall chunk are still in it, and the shapes what's left of a
 * chunk makes. `Destruction` decides when to ask, and turns what comes out
 * into loose bricks.
 *
 * Each face of a brick building is a grid of chunks (rows up, columns
 * along), and each chunk is `BRICK.halves` half-bricks across by
 * `BRICK.courses` courses up. A brick is two halves side by side in a
 * course: on even courses (counting from the ground) the bricks line up
 * with the chunks' edges, and on odd ones they're shifted half a brick, so a
 * brick on an odd course straddles two chunks. Its two halves are then in
 * different chunks, and always come out together. Counted this way, a
 * course of bricks runs on unbroken from one chunk to the next, as the
 * painted wall does.
 *
 * Windows are laid too: the brick round a window comes out a brick at a
 * time like any other, and the window itself (its frame and glass:
 * `BRICK.pane`, where `punchedWindows` paints it) is a piece of its own,
 * across the two chunks it spans. It's never a brick: whatever reaches any
 * of it breaks all of it, and the opening it leaves has a lintel over it,
 * so the bricks above stand.
 */

const HALVES = BRICK.halves;
const COURSES = BRICK.courses;
const UNITS = HALVES * COURSES;

/** A box in the world, square to it. */
export interface Rect {
	center: Vec3;
	half: Vec3;
}

/** A brick that has come out of a wall: where its middle was (halfway through the wall), how long and tall it was, and which way it ran. */
export interface Brick {
	x: number;
	y: number;
	z: number;
	/** Along the wall (x, or z), and up it. */
	length: number;
	height: number;
	alongX: boolean;
	/** The chunk it came out of (one of them, if it straddled two), and the wall's thickness. */
	chunk: number;
	thick: number;
}

/** One face of a building: its chunks in rows and columns. */
interface Side {
	rows: number;
	cols: number;
	/** The chunk in each cell (row × cols + col), as an index into `Destruction`'s chunks, or -1 for an opening (a doorway). */
	cells: Int32Array;
	/** Which laid wall is in each cell, or -1 (an opening, or a window). */
	laid: Int32Array;
	alongX: boolean;
	/** Something on it has changed since bricks with nothing under them were last looked for: in rows `from` to `to`. */
	dirty: boolean;
	from: number;
	to: number;
}

/** Where a chunk is: on which side, in which row and column, and which laid wall it is (-1: not laid in brick). */
interface Place {
	side: number;
	row: number;
	col: number;
	laid: number;
}

export class Masonry {
	private readonly sides: Side[] = [];
	private readonly places = new Map<number, Place>();
	/** For each laid chunk: which of its halves are in it (1) or out (0), course by course; and how many of its bricks' are. */
	private readonly mask: Uint8Array;
	private readonly left: Uint16Array;
	/** Which of each laid chunk's halves are a window's, not a brick's; how many are bricks'; and which window it's part of (-1: none). */
	private readonly glass: Uint8Array;
	private readonly bricks: Uint16Array;
	private readonly paneOf: Int32Array;
	/** Each window: the laid chunks it spans, and whether it's been broken. */
	private readonly panes: { laid: number[]; gone: boolean }[] = [];
	/** The chunks that have changed since `Destruction` last looked (it reshapes them, and clears this). */
	readonly touched = new Set<number>();
	/** The chunk each laid wall is, and the shape what's left of it makes (null: all of it, or none). */
	private readonly chunkOf: number[] = [];
	private readonly parts: (Rect[] | null)[] = [];
	/** Counts every change to any wall's bricks. */
	version = 0;

	/**
	 * @param structures the buildings, in order
	 * @param first the index of each building's first chunk among all the chunks
	 * @param defs every chunk, by that index
	 */
	constructor(structures: readonly StructureDef[], first: readonly number[], defs: (i: number) => ChunkDef) {
		/** Window chunks: which laid chunk, which window, which of its rows (from 0 at the bottom), and how many rows it has. */
		const glassy: { laid: number; pane: number; band: number; of: number }[] = [];
		for (const [s, structure] of structures.entries()) {
			if (structure.palette !== "brick") continue;
			const g = structure.grid;
			const windows = new Map<string, number>();
			// The building's four faces: front and back (along x), then its two sides (along z).
			const faces: { alongX: boolean; sign: number; at: { i: number; row: number; col: number }[] }[] = [
				{ alongX: true, sign: -1, at: [] },
				{ alongX: true, sign: 1, at: [] },
				{ alongX: false, sign: -1, at: [] },
				{ alongX: false, sign: 1, at: [] },
			];
			for (let k = 0; k < structure.chunks.length; k++) {
				const def = structure.chunks[k] as ChunkDef;
				if (def.kind !== "wall" && def.kind !== "window") continue;
				const alongX = def.half.x > def.half.z;
				const sign = alongX
					? Math.sign(def.center.z - structure.center.z)
					: Math.sign(def.center.x - structure.center.x);
				const face = faces.find((f) => f.alongX === alongX && f.sign === sign);
				if (!face) continue;
				const col = alongX
					? Math.round((def.center.x - g.x0) / g.cw - 0.5)
					: Math.round((def.center.z - g.z0) / g.cd - 0.5);
				const row = Math.round(def.center.y / g.rowHeight - 0.5);
				face.at.push({ i: (first[s] as number) + k, row, col });
			}
			for (const face of faces) {
				if (face.at.length === 0) continue;
				const rows = Math.max(...face.at.map((a) => a.row)) + 1;
				const cols = Math.max(...face.at.map((a) => a.col)) + 1;
				const cells = new Int32Array(rows * cols).fill(-1);
				const laidAt = new Int32Array(rows * cols).fill(-1);
				const side = this.sides.length;
				for (const a of face.at) {
					cells[a.row * cols + a.col] = a.i;
					const laid = this.chunkOf.length;
					laidAt[a.row * cols + a.col] = laid;
					this.chunkOf.push(a.i);
					this.parts.push(null);
					this.places.set(a.i, { side, row: a.row, col: a.col, laid });
					if (defs(a.i).kind === "window") {
						// The window it's part of: the one in this column of this storey.
						const storey = Math.floor(a.row / g.perStorey);
						const key = `${side} ${a.col} ${storey}`;
						let pane = windows.get(key);
						if (pane === undefined) {
							pane = this.panes.length;
							this.panes.push({ laid: [], gone: false });
							windows.set(key, pane);
						}
						(this.panes[pane] as { laid: number[] }).laid.push(laid);
						glassy.push({ laid, pane, band: (a.row % g.perStorey) - 1, of: g.band });
					}
				}
				this.sides.push({ rows, cols, cells, laid: laidAt, alongX: face.alongX, dirty: false, from: 0, to: -1 });
			}
		}
		const n = this.chunkOf.length;
		this.mask = new Uint8Array(n * UNITS).fill(1);
		this.glass = new Uint8Array(n * UNITS);
		this.paneOf = new Int32Array(n).fill(-1);
		this.bricks = new Uint16Array(n).fill(UNITS);
		// A window's frame and glass: the halves whose middles are inside it, counted across all its rows.
		const P = BRICK.pane;
		for (const w of glassy) {
			this.paneOf[w.laid] = w.pane;
			for (let c = 0; c < COURSES; c++) {
				const v = (w.band * COURSES + c + 0.5) / (w.of * COURSES);
				if (v < P.y0 || v > P.y1) continue;
				for (let h = 0; h < HALVES; h++) {
					const u = (h + 0.5) / HALVES;
					if (u < P.x0 || u > P.x1) continue;
					this.glass[w.laid * UNITS + c * HALVES + h] = 1;
					this.bricks[w.laid] = (this.bricks[w.laid] as number) - 1;
				}
			}
		}
		this.left = new Uint16Array(this.bricks);
		this.defs = defs;
	}

	private readonly defs: (i: number) => ChunkDef;

	/** Some face has had something change on it since bricks with nothing under them were last looked for. */
	get dirty(): boolean {
		return this.sides.some((s) => s.dirty);
	}

	/** How many chunks are laid in brick. */
	get laidCount(): number {
		return this.chunkOf.length;
	}

	/** Is this chunk laid in brick? */
	laid(i: number): boolean {
		return (this.places.get(i)?.laid ?? -1) >= 0;
	}

	/** The share of its bricks a laid chunk still has (1 for any other). (A window's frame and glass aren't bricks.) */
	share(i: number): number {
		const laid = this.places.get(i)?.laid ?? -1;
		return laid < 0 ? 1 : (this.left[laid] as number) / (this.bricks[laid] as number);
	}

	/** Is this chunk part of a window that has been broken? */
	paneBroken(i: number): boolean {
		const laid = this.places.get(i)?.laid ?? -1;
		const pane = laid < 0 ? -1 : (this.paneOf[laid] as number);
		return pane >= 0 && (this.panes[pane] as { gone: boolean }).gone;
	}

	/**
	 * Which of a laid chunk's halves are left, course by course, in letters (each four of them, the first the most: see
	 * `put`); null for one that's all there, or isn't laid.
	 */
	remaining(i: number): string | null {
		const laid = this.places.get(i)?.laid ?? -1;
		if (laid < 0 || this.whole(laid)) return null;
		let text = "";
		for (let k = laid * UNITS; k < (laid + 1) * UNITS; k += 4) {
			let four = 0;
			for (let n = 0; n < 4; n++) four = four * 2 + (this.mask[k + n] as number);
			text += four.toString(16);
		}
		return text;
	}

	/** Leave only those halves in a laid chunk (as `remaining` told them); the rest are out, and thrown nowhere. */
	put(i: number, remaining: string): void {
		const place = this.places.get(i);
		if (!place || place.laid < 0) return;
		const from = place.laid * UNITS;
		for (let n = 0; n < UNITS; n++) {
			const four = Number.parseInt(remaining[n >> 2] ?? "0", 16) || 0;
			if ((four >> (3 - (n % 4))) & 1 || this.mask[from + n] !== 1) continue;
			if (this.glass[from + n] === 1) this.breakPane(this.paneOf[place.laid] as number);
			else this.remove(place.laid, n % HALVES, Math.floor(n / HALVES));
		}
		this.changed(place);
	}

	/** Is a half-brick of a laid chunk still in it? (`h` across, `c` up, in the chunk.) */
	has(i: number, h: number, c: number): boolean {
		const laid = this.places.get(i)?.laid ?? -1;
		return laid < 0 || this.mask[laid * UNITS + c * HALVES + h] === 1;
	}

	/**
	 * What's left of a chunk with bricks out of it, as boxes (the fewest that
	 * cover it: runs of bricks in a course, stacked where the courses agree),
	 * or null for a chunk that is all there (it's its own box).
	 */
	partsOf(i: number): readonly Rect[] | null {
		const laid = this.places.get(i)?.laid ?? -1;
		if (laid < 0 || this.whole(laid)) return null;
		let parts = this.parts[laid];
		if (!parts) {
			parts = this.shape(laid);
			this.parts[laid] = parts;
		}
		return parts;
	}

	/** Is a laid chunk all there: every brick, and its window unbroken? */
	private whole(laid: number): boolean {
		const pane = this.paneOf[laid] as number;
		return this.left[laid] === this.bricks[laid] && (pane < 0 || !(this.panes[pane] as { gone: boolean }).gone);
	}

	/**
	 * Take out of a chunk every brick within `radius` of a point (by the
	 * nearest point of the brick). A brick that straddles this chunk and the
	 * next comes out of both. What comes out goes into `out` (one entry a
	 * brick, however many chunks it was in). If it reaches the window the
	 * chunk is part of, that breaks, all of it. Returns how many halves came
	 * out of this chunk (bricks or window).
	 */
	take(i: number, point: Readonly<Vec3>, radius: number, out: Map<number, Brick>): number {
		const place = this.places.get(i);
		if (!place || place.laid < 0) return 0;
		const def = this.defs(i);
		const g = geometry(def);
		let taken = 0;
		for (let c = 0; c < COURSES; c++) {
			const course = place.row * COURSES + c;
			const shift = course & 1;
			const y0 = g.bottom + c * g.course;
			const dy = Math.max(0, Math.abs(point.y - (y0 + g.course / 2)) - g.course / 2);
			if (dy > radius) continue;
			for (let h = 0; h < HALVES; h++) {
				const at = place.laid * UNITS + c * HALVES + h;
				if (this.mask[at] !== 1) continue;
				// The whole brick this half belongs to, along the wall (or, the window's, the half itself).
				const global = place.col * HALVES + h;
				const glass = this.glass[at] === 1;
				const lo = glass ? global : global - ((((global + shift) % 2) + 2) % 2);
				// (A brick beside a window is only the half of it that isn't the window's.)
				const partner = global === lo ? h + 1 : h - 1;
				const alone = glass || (partner >= 0 && partner < HALVES && this.glass[at - h + partner] === 1);
				const a0 = g.start + ((alone ? global : lo) - place.col * HALVES) * g.unit;
				const a1 = a0 + (alone ? 1 : 2) * g.unit;
				const p = g.alongX ? point.x : point.z;
				const q = g.alongX ? point.z : point.x;
				const da = Math.max(0, a0 - p, p - a1);
				const dq = Math.max(0, Math.abs(q - g.across) - g.thick / 2);
				if (maths.hypot(da, dy, dq) > radius) continue;
				if (glass) {
					taken += this.breakPane(this.paneOf[place.laid] as number);
					continue;
				}
				this.remove(place.laid, h, c);
				taken++;
				this.collect(out, i, place.side, course, lo, h, c, g);
			}
		}
		if (taken > 0) this.changed(place);
		return taken;
	}

	/** Take every brick still in a chunk out of it (into `out`), and break its window. Returns how many halves. */
	clear(i: number, out: Map<number, Brick>): number {
		const place = this.places.get(i);
		if (!place || place.laid < 0) return 0;
		const g = geometry(this.defs(i));
		let taken = 0;
		for (let c = 0; c < COURSES; c++) {
			const course = place.row * COURSES + c;
			const shift = course & 1;
			for (let h = 0; h < HALVES; h++) {
				const at = place.laid * UNITS + c * HALVES + h;
				if (this.mask[at] !== 1) continue;
				if (this.glass[at] === 1) {
					taken += this.breakPane(this.paneOf[place.laid] as number);
					continue;
				}
				const global = place.col * HALVES + h;
				const lo = global - ((((global + shift) % 2) + 2) % 2);
				this.remove(place.laid, h, c);
				taken++;
				this.collect(out, i, place.side, course, lo, h, c, g);
			}
		}
		if (taken > 0) this.changed(place);
		return taken;
	}

	/** A window breaks: all of its frame and glass goes, out of every chunk it spans. Returns how many halves. */
	private breakPane(pane: number): number {
		const p = this.panes[pane] as { laid: number[]; gone: boolean };
		if (p.gone) return 0;
		p.gone = true;
		let n = 0;
		for (const laid of p.laid) {
			for (let k = laid * UNITS; k < (laid + 1) * UNITS; k++) {
				if (this.glass[k] !== 1 || this.mask[k] !== 1) continue;
				this.mask[k] = 0;
				n++;
			}
			this.changed(this.places.get(this.chunkOf[laid] as number) as Place);
		}
		return n;
	}

	/** Something on this chunk's face has changed (it came away, say): look again for bricks left with nothing under them. */
	touch(i: number): void {
		const place = this.places.get(i);
		if (place) mark(this.sides[place.side] as Side, place.row);
	}

	/**
	 * Bricks with nothing left under them come out: on every face where
	 * something has changed, a course at a time from the ground up, a brick
	 * stays only if some of what is under it is still there (half a brick is
	 * enough: that's the bond). So a hole closes over in steps, half a brick
	 * a course from each side, and what's over the steps stands. Under a
	 * brick, an opening (a doorway) holds it (there's a lintel), and so does
	 * a window's frame, glass or no glass; the ground holds the bottom
	 * course. What comes out goes into `out`; the chunks it came out of into
	 * `touched`.
	 */
	settle(out: Map<number, Brick>, standing: (j: number) => boolean): void {
		const touched = this.touched;
		for (const [n, side] of this.sides.entries()) {
			if (!side.dirty) continue;
			const { from, to } = side;
			side.dirty = false;
			side.to = -1;
			const width = side.cols * HALVES;
			// (Only what's over a change can have lost what was under it: from the lowest row that changed, up
			// to a course over the highest that lost nothing.)
			// (Counting the top course of the highest row that changed as having lost something: the course over
			// it rests on it.)
			let lost = (to + 1) * COURSES - 1;
			scan: for (let row = from; row < side.rows; row++) {
				for (let c = 0; c < COURSES; c++) {
					const course = row * COURSES + c;
					if (course === 0) continue;
					if (course > lost + 1) break scan;
					const shift = course & 1;
					for (let lo = -shift; lo < width; lo += 2) {
						// The brick's halves that are there, and whether anything under either of them is.
						let there = 0;
						let held = false;
						for (let k = 0; k < 2; k++) {
							const hg = lo + k;
							if (hg < 0 || hg >= width) continue;
							if (!this.present(side, row, c, hg, standing)) continue;
							there++;
							if (!held) held = this.holds(side, course - 1, hg, standing);
						}
						if (there === 0 || held) continue;
						for (let k = 0; k < 2; k++) {
							const hg = lo + k;
							if (hg < 0 || hg >= width) continue;
							const cell = row * side.cols + Math.floor(hg / HALVES);
							const i = side.cells[cell] as number;
							const laid = side.laid[cell] as number;
							if (i < 0 || laid < 0 || !standing(i)) continue;
							const h = hg % HALVES;
							const at = laid * UNITS + c * HALVES + h;
							if (this.mask[at] !== 1 || this.glass[at] === 1) continue;
							this.remove(laid, h, c);
							this.collect(out, i, n, course, lo, h, c, geometry(this.defs(i)));
							this.parts[laid] = null;
							touched.add(i);
							lost = Math.max(lost, course);
						}
					}
				}
			}
			if (touched.size > 0) this.version++;
		}
	}

	/** How many bricks are still in a wall with nothing under them (for tests: after `settle`, none). */
	hanging(standing: (j: number) => boolean): number {
		let n = 0;
		for (const side of this.sides) {
			const width = side.cols * HALVES;
			for (let row = 0; row < side.rows; row++) {
				for (let c = 0; c < COURSES; c++) {
					const course = row * COURSES + c;
					if (course === 0) continue;
					for (let lo = -(course & 1); lo < width; lo += 2) {
						let there = false;
						let held = false;
						for (let k = 0; k < 2; k++) {
							const hg = lo + k;
							if (hg < 0 || hg >= width || !this.present(side, row, c, hg, standing)) continue;
							there = true;
							held ||= this.holds(side, course - 1, hg, standing);
						}
						if (there && !held) n++;
					}
				}
			}
		}
		return n;
	}

	/** Is anything left of the face's bricks that the half at `hg` on `course` would rest on? */
	private holds(side: Side, course: number, hg: number, standing: (j: number) => boolean): boolean {
		const row = Math.floor(course / COURSES);
		const c = course - row * COURSES;
		const cell = row * side.cols + Math.floor(hg / HALVES);
		const i = side.cells[cell] as number;
		// An opening has a lintel over it.
		if (i < 0) return true;
		const laid = side.laid[cell] as number;
		if (laid < 0) return standing(i);
		const at = laid * UNITS + c * HALVES + (hg % HALVES);
		// (A window's frame holds what's over it, glass or no glass.)
		return standing(i) && (this.glass[at] === 1 || this.mask[at] === 1);
	}

	/** Is the half-brick at `hg` (along the face) in course `c` of `row` there? */
	private present(side: Side, row: number, c: number, hg: number, standing: (j: number) => boolean): boolean {
		const cell = row * side.cols + Math.floor(hg / HALVES);
		const laid = side.laid[cell] as number;
		const at = laid * UNITS + c * HALVES + (hg % HALVES);
		// (A window's frame and glass aren't a brick.)
		if (laid < 0 || this.mask[at] !== 1 || this.glass[at] === 1) return false;
		return standing(side.cells[cell] as number);
	}

	private remove(laid: number, h: number, c: number): void {
		this.mask[laid * UNITS + c * HALVES + h] = 0;
		this.left[laid] = (this.left[laid] as number) - 1;
	}

	private changed(place: Place): void {
		this.parts[place.laid] = null;
		mark(this.sides[place.side] as Side, place.row);
		this.touched.add(this.chunkOf[place.laid] as number);
		this.version++;
	}

	/** Add a half that came out to the brick it was part of in `out`. */
	private collect(
		out: Map<number, Brick>,
		i: number,
		side: number,
		course: number,
		lo: number,
		h: number,
		c: number,
		g: Geometry,
	): void {
		const key = side * 1_000_000 + course * 1000 + (lo + 1);
		const a = g.start + h * g.unit;
		const y = g.bottom + (c + 0.5) * g.course;
		const brick = out.get(key);
		if (!brick) {
			out.set(key, {
				x: g.alongX ? a + g.unit / 2 : g.across,
				y,
				z: g.alongX ? g.across : a + g.unit / 2,
				length: g.unit,
				height: g.course,
				alongX: g.alongX,
				chunk: i,
				thick: g.thick,
			});
			return;
		}
		// The other half of it: the brick runs over both.
		if (g.alongX) brick.x = (brick.x + a + g.unit / 2) / 2;
		else brick.z = (brick.z + a + g.unit / 2) / 2;
		brick.length += g.unit;
	}

	/** The boxes what's left of a laid wall makes: runs along each course, stacked where the runs of the courses agree. */
	private shape(laid: number): Rect[] {
		const def = this.defs(this.chunkOf[laid] as number);
		const g = geometry(def);
		const rects: Rect[] = [];
		const base = laid * UNITS;
		// Runs open from the course below: [from, to) across, and the course they started on.
		let open: { h0: number; h1: number; c0: number }[] = [];
		const close = (r: { h0: number; h1: number; c0: number }, c1: number) => {
			const a0 = g.start + r.h0 * g.unit;
			const a1 = g.start + r.h1 * g.unit;
			const y0 = g.bottom + r.c0 * g.course;
			const y1 = g.bottom + c1 * g.course;
			const along = (a0 + a1) / 2;
			rects.push({
				center: { x: g.alongX ? along : g.across, y: (y0 + y1) / 2, z: g.alongX ? g.across : along },
				half: {
					x: g.alongX ? (a1 - a0) / 2 : g.thick / 2,
					y: (y1 - y0) / 2,
					z: g.alongX ? g.thick / 2 : (a1 - a0) / 2,
				},
			});
		};
		for (let c = 0; c <= COURSES; c++) {
			const runs: { h0: number; h1: number }[] = [];
			if (c < COURSES) {
				let h = 0;
				while (h < HALVES) {
					if (this.mask[base + c * HALVES + h] !== 1) {
						h++;
						continue;
					}
					const h0 = h;
					while (h < HALVES && this.mask[base + c * HALVES + h] === 1) h++;
					runs.push({ h0, h1: h });
				}
			}
			const next: { h0: number; h1: number; c0: number }[] = [];
			for (const r of open) {
				const k = runs.findIndex((u) => u.h0 === r.h0 && u.h1 === r.h1);
				if (k >= 0) {
					next.push(r);
					runs.splice(k, 1);
				} else close(r, c);
			}
			for (const u of runs) next.push({ h0: u.h0, h1: u.h1, c0: c });
			open = next;
		}
		return rects;
	}
}

/** How a laid chunk divides up: where it starts along the wall, a half-brick's width, its bottom, a course's height, where it is across, and how thick. */
interface Geometry {
	alongX: boolean;
	start: number;
	unit: number;
	bottom: number;
	course: number;
	across: number;
	thick: number;
}

function geometry(def: ChunkDef): Geometry {
	const alongX = def.half.x > def.half.z;
	const half = alongX ? def.half.x : def.half.z;
	return {
		alongX,
		start: (alongX ? def.center.x : def.center.z) - half,
		unit: (2 * half) / HALVES,
		bottom: def.center.y - def.half.y,
		course: (2 * def.half.y) / COURSES,
		across: alongX ? def.center.z : def.center.x,
		thick: 2 * (alongX ? def.half.z : def.half.x),
	};
}

/** A face has had something change on it, in this row. */
function mark(side: Side, row: number): void {
	if (!side.dirty || side.to < 0) {
		side.from = row;
		side.to = row;
	} else {
		side.from = Math.min(side.from, row);
		side.to = Math.max(side.to, row);
	}
	side.dirty = true;
}
