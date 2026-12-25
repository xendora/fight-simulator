import type { StructureDef } from "../content/city";
import { SIGNS } from "../content/signs";

/**
 * Where each building's signs go on its front (what they say and their
 * colours are in src/content/signs.ts; they're painted by src/render/facade.ts).
 * The board goes over the door, at the first height where it's clear of the
 * doorway and of every window it would cross: on most shops just over the
 * door, or over the windows of the ground floor; on one with no wall left
 * there, along the edge of its roof. A sign down the front goes on a pier
 * between two windows, or on a corner.
 *
 * Along a front, 0 is its middle, and further along is to the right as it's
 * seen from outside.
 */
export interface SignPlan {
	/** Which of the painted signs it is: the building's name, and `:down` after it for the one down the front. */
	key: string;
	/** Its bottom left corner (seen from outside), the way along it, out of it, and its size. */
	corner: [number, number, number];
	right: [number, number];
	out: [number, number];
	size: [number, number];
}

/** A stretch of a front: from `a` to `b` along it, `y0` to `y1` up it. */
export interface FrontRect {
	a: number;
	b: number;
	y0: number;
	y1: number;
}

/** A building's front: the wall its door is in, which looks toward the middle of the block (see `building`). */
export interface Front {
	wide: number;
	right: [number, number];
	out: [number, number];
	/** Where a point so far along it, and so high, is in the world. */
	at(along: number, y: number): [number, number, number];
	/** What a sign mustn't cover: the doorway (null: it has none), and its windows. */
	door: FrontRect | null;
	windows: FrontRect[];
}

export const SIGN_PLAN = {
	/** How far a board keeps from the ends of its wall, and over the top of a doorway or a window. */
	margin: 0.4,
	over: 0.07,
	/** The lowest a board hangs, and how low the foot of a sign down the front may come. */
	lowest: 2.25,
	foot: 1.5,
	/** How far under the top of the wall a sign down the front stops, and how far over the board one above it starts. */
	underTop: 0.6,
	overBoard: 0.5,
	/** The least height of a sign down the front that can still be read. */
	least: 1.2,
} as const;

const touching = (r: FrontRect, a: number, b: number, y0: number, y1: number) =>
	r.b > a && r.a < b && r.y1 > y0 && r.y0 < y1;

export function frontOf(structure: StructureDef): Front {
	const { center: c, size } = structure;
	const onSide = Math.abs(c.x) > Math.abs(c.z);
	const toward = onSide ? (c.x > 0 ? -1 : 1) : c.z > 0 ? -1 : 1;
	const out: [number, number] = onSide ? [toward, 0] : [0, toward];
	// (Seen from outside, along the wall to the right.)
	const right: [number, number] = [out[1], -out[0]];
	const face = onSide ? c.x + toward * (size.x / 2) : c.z + toward * (size.z / 2);
	const along = (x: number, z: number) => (x - c.x) * right[0] + (z - c.z) * right[1];
	const door = structure.inside?.door ?? null;
	const middle = door ? along(door.x, door.z) : 0;
	const windows: FrontRect[] = [];
	for (const w of structure.chunks) {
		if (w.kind !== "window") continue;
		// (On this wall: its outer face is the wall's.)
		const from = onSide ? toward * (face - w.center.x) - w.half.x : toward * (face - w.center.z) - w.half.z;
		if (Math.abs(from) > 0.01) continue;
		const s = along(w.center.x, w.center.z);
		const half = onSide ? w.half.z : w.half.x;
		windows.push({ a: s - half, b: s + half, y0: w.center.y - w.half.y, y1: w.center.y + w.half.y });
	}
	return {
		wide: onSide ? size.z : size.x,
		right,
		out,
		at: (s, y) => (onSide ? [face, y, c.z + s * right[1]] : [c.x + s * right[0], y, face]),
		door: door && { a: middle - door.width / 2, b: middle + door.width / 2, y0: 0, y1: door.height },
		windows,
	};
}

export function signPlans(structure: StructureDef): SignPlan[] {
	const sign = SIGNS[structure.name];
	if (!sign) return [];
	const P = SIGN_PLAN;
	const front = frontOf(structure);
	const { height } = structure;
	const half = front.wide / 2;
	const inWay = front.door ? [front.door, ...front.windows] : front.windows;

	// The board: over the door, as near over it as it can be without running off the end of the wall.
	const width = Math.min(front.wide - 2 * P.margin, Math.max(2.2, 0.36 * sign.text.length + 1));
	const middle = front.door ? (front.door.a + front.door.b) / 2 : 0;
	const most = half - P.margin - width / 2;
	const from = Math.max(-most, Math.min(most, middle)) - width / 2;
	const to = from + width;
	let high = Math.min(0.62, Math.max(0.45, height * 0.12));
	const under = inWay.filter((r) => r.b > from && r.a < to);
	const heights = [P.lowest, ...under.map((r) => r.y1 + P.over).filter((y) => y > P.lowest)].sort((a, b) => a - b);
	let bottom = heights.find(
		(y) => y + high <= structure.grid.wallTop && !under.some((r) => touching(r, from, to, y, y + high)),
	);
	if (bottom === undefined) {
		// (No wall left over what's there, or no wall at all: along the edge of the roof.)
		const top = Math.max(structure.open ? structure.grid.wallTop : P.lowest, ...under.map((r) => r.y1));
		bottom = top + 0.01;
		high = Math.min(high, height - 0.01 - bottom);
	}
	const board = { a: from, b: to, y0: bottom, y1: bottom + high };
	const plans: SignPlan[] = [
		{ key: structure.name, corner: front.at(from, bottom), right: front.right, out: front.out, size: [width, high] },
	];
	if (!sign.down) return plans;

	// The sign down the front: of the stretches of wall with no window anywhere up them, the one with the most room
	// for it, over the board or beside it (of two as good, the one further to the right).
	const full = 0.55 * sign.down.length + 0.3;
	const edges = [...front.windows].sort((a, b) => a.a - b.a);
	const piers: { a: number; b: number }[] = [];
	let clear = -half;
	for (const w of edges) {
		if (w.a > clear + 0.01) piers.push({ a: clear, b: w.a });
		clear = Math.max(clear, w.b);
	}
	if (half > clear + 0.01) piers.push({ a: clear, b: half });
	const top = height - P.underTop;
	let best: { middle: number; tall: number; bottom: number } | null = null;
	for (const pier of piers.reverse()) {
		// (Its width goes with its height: a quarter of it.)
		const w = full / 4;
		if (pier.b - pier.a < w + 0.1) continue;
		// At a corner, in the corner; between two windows, in the middle.
		const corner = Math.min(0.5, (pier.b - pier.a) / 2);
		const at = pier.b >= half - 0.01 ? half - corner : pier.a <= 0.01 - half ? corner - half : (pier.a + pier.b) / 2;
		const meets = (r: FrontRect) => r.b > at - w / 2 - 0.1 && r.a < at + w / 2 + 0.1;
		const over = meets(board) || (front.door !== null && meets(front.door));
		const foot = over ? board.y1 + P.overBoard : P.foot;
		const tall = Math.min(full, top - foot);
		if (tall < P.least || (best && tall <= best.tall + 0.01)) continue;
		best = { middle: at, tall, bottom: over ? foot : top - tall };
	}
	if (best) {
		const w = best.tall / 4;
		plans.push({
			key: `${structure.name}:down`,
			corner: front.at(best.middle - w / 2, best.bottom),
			right: front.right,
			out: front.out,
			size: [w, best.tall],
		});
	}
	return plans;
}
