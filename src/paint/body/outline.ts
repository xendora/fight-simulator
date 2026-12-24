import { clamp, type P } from "../../anim/points";

/** A point on a flat drawing; a third number less than 1 makes the corner there sharp (0: square cut). */
export type Dot = readonly [x: number, y: number, soft?: number];
/** How far inside a flat drawing a place is (less than 0: outside). */
export type Flat = (x: number, y: number) => number;

/** This far outside the box a drawing's in, how far that box is will do (metres). */
const FAR = 0.03;

/**
 * How far inside a closed outline a place is, the outline running smoothly through its points except where one is sharp
 * (`steps` straight pieces from each to the next).
 */
export function shape(dots: readonly Dot[], steps = 6): Flat {
	const n = dots.length;
	const pts: [number, number][] = [];
	// (Hermite, its slopes as Catmull-Rom's, but along the edge itself out of or into a sharp corner.)
	const slope = (a: Dot, b: Dot, c: Dot, into: boolean): [number, number] => {
		const s = b[2] ?? 1;
		const own = into ? [b[0] - a[0], b[1] - a[1]] : [c[0] - b[0], c[1] - b[1]];
		return [
			((c[0] - a[0]) / 2) * s + (own[0] as number) * (1 - s),
			((c[1] - a[1]) / 2) * s + (own[1] as number) * (1 - s),
		];
	};
	for (let i = 0; i < n; i++) {
		const p1 = dots[i] as Dot;
		const p2 = dots[(i + 1) % n] as Dot;
		const m1 = slope(dots[(i + n - 1) % n] as Dot, p1, p2, false);
		const m2 = slope(p1, p2, dots[(i + 2) % n] as Dot, true);
		for (let j = 0; j < steps; j++) {
			const t = j / steps;
			const t2 = t * t;
			const t3 = t2 * t;
			const at = (k: 0 | 1) =>
				(2 * t3 - 3 * t2 + 1) * p1[k] + (t3 - 2 * t2 + t) * m1[k] + (3 * t2 - 2 * t3) * p2[k] + (t3 - t2) * m2[k];
			pts.push([at(0), at(1)]);
		}
	}
	// (Every piece of it: where it starts, the way it goes, and one over its length squared.)
	const lines = new Float64Array(pts.length * 5);
	for (const [i, [bx, by]] of pts.entries()) {
		const [ax, ay] = pts.at(i - 1) as [number, number];
		const [ex, ey] = [bx - ax, by - ay];
		lines.set([ax, ay, ex, ey, 1 / (ex * ex + ey * ey + 1e-14)], i * 5);
	}
	const [xs, ys] = [pts.map((p) => p[0]), pts.map((p) => p[1])];
	const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
	return (x, y) => {
		const off = Math.max(x0 - x, x - x1, y0 - y, y - y1);
		if (off > FAR) return -off;
		let best = 1e9;
		let inside = false;
		for (let i = 0; i < lines.length; i += 5) {
			const px = x - (lines[i] as number);
			const py = y - (lines[i + 1] as number);
			const ex = lines[i + 2] as number;
			const ey = lines[i + 3] as number;
			const t = clamp((px * ex + py * ey) * (lines[i + 4] as number), 0, 1);
			const dx = px - ex * t;
			const dy = py - ey * t;
			const d = dx * dx + dy * dy;
			if (d < best) best = d;
			if (py < 0 !== py < ey && px < (ex * py) / ey) inside = !inside;
		}
		const d = Math.sqrt(best);
		return inside ? d : -d;
	};
}

/** The left half of an outline that's the same on both sides, its points from the middle's top round to its bottom. */
export function both(half: readonly Dot[]): Dot[] {
	const right = half
		.filter((d) => d[0] !== 0)
		.map((d): Dot => [-d[0], d[1], d[2]])
		.reverse();
	return [...half, ...right];
}

/** Round the head: how far round from the front (metres, on a head `r` across the middle), and how high. */
export function wrap(p: P, r = 0.08): [number, number] {
	return [Math.atan2(p[0], p[2]) * r, p[1]];
}
