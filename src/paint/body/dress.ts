import { BONES, OTHER } from "../../anim/bones";
import type { Soft } from "../../anim/gives";
import { clamp, cross, type P, smooth, unit } from "../../anim/points";
import { type Field, facing } from "./clay";
import { cutAlong, type Fine, joined, type Lattice, nets, refine, relax, tidy } from "./skin";

/**
 * Dressing a body: its clay turned into skin a piece at a time (a trunk, a gauntlet and its fist, a boot, a head), each
 * piece laid out in layers (a suit, a belt over it, a plate) that are cut from the skin along clean lines and stand off it
 * by their thickness, with a rolled edge. Out come the arrays a skinned mesh is made of.
 */

/** What a point is painted with: texture coordinates in metres, and what the suit's material goes by (see `heroSuit.ts`). */
export interface Paint {
	u: number;
	v: number;
	/** How far round it is to a side panel's middle line. */
	side: number;
	/** Which part of a suit's pattern it's on (see `PARTS` in ../patterns.ts: 0 for none, and it's plain there). */
	part: number;
	/** How much it's rubbed (0..1). */
	wear: number;
	/** How far inside the second panel (a plate, a grip): less than 0 is outside it. */
	alt: number;
	/** The colour it's multiplied by. */
	tint: P;
}

/** Paints a point: where it is, and the way it faces. */
export type Brush = (p: P, n: P, o: Paint) => void;

export interface Layer {
	name: string;
	/** The material it's drawn in. */
	mat: string;
	/** More than 0 inside it (metres in from its edge); none: all of what's left. */
	edge?: Field;
	/** How far it stands off the skin. */
	thick: number | ((p: P) => number);
	/** How rolled over its edge is (0: cut square, 1: round). */
	roll?: number;
	paint: Brush;
}

/** Which bones carry a point (a share for each of `BONES`). */
export type Carry = (p: P, w: Float32Array) => void;

export interface Piece extends Fine {
	name: string;
	clay: Field;
	lattice: Lattice;
	/** More than 0 inside what's wanted: the piece ends where it's 0. */
	ends: Field;
	/** Whether its own end is an edge that shows (over another piece), and how far down it goes. */
	hem?: number;
	layers: Layer[];
	/** Lines the mesh must have an edge along (0 on them, NaN where there's none): what's painted folds there. */
	seams?: Field[];
	/** Rounds the bones' shares are evened out over the skin. */
	even: number;
	/** Which bones carry a point, if not as the body's are. */
	carry?: Carry;
	/** What's shared out again after that (two lips go two ways: evened out over the skin they'd stick together). */
	parted?: Carry;
	/** What's round it, for what shades what, if not the whole body. */
	around?: Field;
}

/** A body's skin, both sides of it: a number of each to a point (three, three, two, four, four, four, four), and the triangles in each material. */
export interface Dressed {
	position: number[];
	normal: number[];
	uv: number[];
	/** `side`, `part`, `wear` and `alt` (see `Paint`). */
	suit: number[];
	/** The colour it's multiplied by, and how much of the sky it sees. */
	tint: number[];
	bone: number[];
	weight: number[];
	groups: Map<string, number[]>;
	/** Its pieces, in the order they were made: where each one's points begin, and how many there are. */
	parts: { name: string; start: number; count: number }[];
	/** What of it gives way to things (see `Gives`). */
	soft: Soft[];
}

export const nothing = (): Dressed => ({
	position: [],
	normal: [],
	uv: [],
	suit: [],
	tint: [],
	bone: [],
	weight: [],
	groups: new Map(),
	parts: [],
	soft: [],
});

/** How far out from a point the sky's looked for, and how much of it each of them is. */
const LOOK_OUT = [
	[0.008, 0.34],
	[0.02, 0.32],
	[0.045, 0.26],
	[0.09, 0.2],
] as const;

/** How much of the sky a point sees, near to (creases) and further off (under an arm): 1 all of it. */
export function skyOver(f: Field, p: P, n: P): number {
	let dark = 0;
	for (const [d, w] of LOOK_OUT) {
		const s = f(p[0] + n[0] * d, p[1] + n[1] * d, p[2] + n[2] * d);
		if (s < d) dark += ((d - s) / d) * w;
	}
	return clamp(1 - dark, 0, 1);
}

/** Round a limb, texture coordinates start again after this far (metres: see `ROUND` in kit.ts). */
export const TURN = 0.6;

/**
 * One piece, both sides of the body, added to `to`. `around` is the whole body's field (for what shades what), and `ms`
 * is told how long each part of it took.
 */
export function dress(piece: Piece, carry: Carry, around: Field, to: Dressed, ms?: Record<string, number>): void {
	let t0 = ms ? performance.now() : 0;
	const lap = (name: string) => {
		if (!ms) return;
		const t = performance.now();
		ms[name] = (ms[name] ?? 0) + t - t0;
		t0 = t;
	};
	const { clay, ends, layers } = piece;
	const start = to.position.length / 3;
	const step = ((piece.lattice.x[1] as number) - (piece.lattice.x[0] as number)) * 1.5;
	let skin = nets(clay, piece.lattice, (x, y, z) => -ends(x, y, z) - step);
	lap("nets");
	relax(clay, skin, 2);
	lap("relax");
	skin = refine(clay, skin, piece);
	lap("refine");
	relax(clay, skin, 1);
	lap("relax");
	// Cut along its own end, and every layer's edge.
	let held: number[] = new Array(skin.pos.length / 3).fill(0);
	const kept = cutAlong(clay, skin, ends, held);
	const inside: number[] = [];
	for (let t = 0; t < skin.tri.length; t += 3) {
		const [a, b, c] = [skin.tri[t] as number, skin.tri[t + 1] as number, skin.tri[t + 2] as number];
		if ((kept[a] as number) + (kept[b] as number) + (kept[c] as number) > 0) inside.push(a, b, c);
	}
	// (Only what's left of it from here on, and which of its points must stay where they are.)
	const was = { pos: skin.pos, tri: inside };
	skin = tidy(was);
	const still = new Array(skin.pos.length / 3).fill(0) as number[];
	for (let t = 0, k = 0; t < inside.length; t++) still[skin.tri[k++] as number] = held[inside[t] as number] as number;
	held = still;
	for (const f of piece.seams ?? []) cutAlong(clay, skin, f, held);
	for (const l of layers) if (l.edge) cutAlong(clay, skin, l.edge, held);
	relax(clay, skin, 2, 0.4, held);
	lap("cut");

	// Which layer each triangle is in: the last one it's inside.
	const { pos, tri } = skin;
	const n = pos.length / 3;
	const m = tri.length / 3;
	const at = (i: number): P => [pos[i * 3] as number, pos[i * 3 + 1] as number, pos[i * 3 + 2] as number];
	const layerOf = new Int16Array(m);
	for (let t = 0; t < m; t++) {
		const [a, b, c] = [(tri[t * 3] as number) * 3, (tri[t * 3 + 1] as number) * 3, (tri[t * 3 + 2] as number) * 3];
		const mid = (k: number) => ((pos[a + k] as number) + (pos[b + k] as number) + (pos[c + k] as number)) / 3;
		const [x, y, z] = [mid(0), mid(1), mid(2)];
		for (let i = layers.length - 1; i > 0; i--) {
			const { edge } = layers[i] as Layer;
			if (edge && edge(x, y, z) <= 0) continue;
			layerOf[t] = i;
			break;
		}
	}
	lap("layers");
	const nor: P[] = [];
	const sky: number[] = [];
	for (let i = 0; i < n; i++) {
		const p = at(i);
		const g: P = [0, 0, 0];
		facing(clay, p[0], p[1], p[2], g, 0.002);
		if (p[0] === 0) g[0] = 0;
		nor.push(unit(g));
		// (Between the legs it's worked out with them close together, as they hardly ever are. And down the body's middle,
		// where the two halves of a chest meet, a dark line would look like a crack in it.)
		const legs = 0.5 * smooth(0.6, 0.66, p[1]) * smooth(0.88, 0.85, p[1]) * smooth(0.12, 0.07, p[0]);
		const middle = 0.55 * smooth(0.022, 0.006, p[0]) * smooth(0.93, 0.97, p[1]) * smooth(1.43, 1.39, p[1]);
		const seen = skyOver(piece.around ?? around, p, nor[i] as P);
		sky.push(seen + (1 - seen) * Math.max(legs, middle));
	}
	lap("sky");
	const joins = joined(skin);
	const held4 = carriers(skin.pos, joins, piece.carry ?? carry, piece.even, piece.parted);
	lap("bones");

	// The points of each layer, standing off the skin.
	const thickAt = (l: Layer, p: P) => (typeof l.thick === "number" ? l.thick : l.thick(p));
	const put = (p: P, nn: P, o: Paint, u: number, dark: number, i: number, mat: string): number => {
		const id = to.position.length / 3;
		for (const s of [1, -1]) {
			to.position.push(p[0] * s, p[1], p[2]);
			to.normal.push(nn[0] * s, nn[1], nn[2]);
			to.uv.push(u * s, o.v);
			to.suit.push(o.side, o.part, o.wear, o.alt);
			to.tint.push(o.tint[0], o.tint[1], o.tint[2], dark);
			for (let q = i * 4; q < i * 4 + 4; q++) {
				const b = held4.bone[q] as number;
				to.bone.push(s === 1 ? b : (OTHER[b] as number));
				to.weight.push(held4.weight[q] as number);
			}
		}
		if (!to.groups.has(mat)) to.groups.set(mat, []);
		return id;
	};
	const face = (mat: string, a: number, b: number, c: number) => to.groups.get(mat)?.push(a, b, c, a + 1, c + 1, b + 1);
	const painted = (l: Layer, p: P, i: number): Paint => {
		const o: Paint = { u: 0, v: 0, side: 1, part: 0, wear: 0, alt: -1, tint: [1, 1, 1] };
		l.paint(p, nor[i] as P, o);
		return o;
	};
	/** A point of the skin as it's in a layer: painted, and where it is standing off it. */
	interface Laid {
		o: Paint;
		p: P;
		n: P;
		/** The points it has been given out as, by how many times round its texture has gone. */
		ids: Map<number, number>;
	}
	const laid = new Map<number, Laid>();
	const lay = (i: number, li: number): Laid => {
		const key = i * layers.length + li;
		const there = laid.get(key);
		if (there) return there;
		const l = layers[li] as Layer;
		const p = at(i);
		const nn = nor[i] as P;
		const t = thickAt(l, p);
		let facingNow = nn;
		if (typeof l.thick === "function") {
			// Which way a layer that swells and thins faces: by how its thickness goes, either way across it.
			const a = unit(cross(nn, Math.abs(nn[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
			const b = cross(nn, a);
			const h = 0.002;
			const go = (d: P): number =>
				clamp(
					(thickAt(l, [p[0] + d[0] * h, p[1] + d[1] * h, p[2] + d[2] * h]) -
						thickAt(l, [p[0] - d[0] * h, p[1] - d[1] * h, p[2] - d[2] * h])) /
						(2 * h),
					-2,
					2,
				);
			const ga = go(a);
			const gb = go(b);
			facingNow = [nn[0] - a[0] * ga - b[0] * gb, nn[1] - a[1] * ga - b[1] * gb, nn[2] - a[2] * ga - b[2] * gb];
			if (p[0] === 0) facingNow[0] = 0;
			facingNow = unit(facingNow);
		}
		const one: Laid = {
			o: painted(l, p, i),
			p: [p[0] === 0 ? 0 : p[0] + nn[0] * t, p[1] + nn[1] * t, p[2] + nn[2] * t],
			n: facingNow,
			ids: new Map(),
		};
		laid.set(key, one);
		return one;
	};
	const point = (i: number, li: number, near: number): number => {
		const { o, p, n: nn, ids } = lay(i, li);
		// (Round a limb the texture's coordinates start again at the back: the ones a triangle has must be side by side.)
		const round = Math.round((near - o.u) / TURN);
		let id = ids.get(round);
		if (id === undefined) {
			id = put(p, nn, o, o.u + round * TURN, sky[i] as number, i, (layers[li] as Layer).mat);
			ids.set(round, id);
		}
		return id;
	};
	/** For each edge of the skin with different layers either side of it, or the skin's own: its triangles, and which way they run along it. */
	const edges = new Map<number, number[]>();
	for (let t = 0; t < m; t++) {
		const li = layerOf[t] as number;
		const [a, b, c] = [tri[t * 3] as number, tri[t * 3 + 1] as number, tri[t * 3 + 2] as number];
		const u = lay(a, li).o.u;
		face((layers[li] as Layer).mat, point(a, li, u), point(b, li, u), point(c, li, u));
		for (const [p, q] of [
			[a, b],
			[b, c],
			[c, a],
		] as const) {
			const key = p < q ? p * 1e6 + q : q * 1e6 + p;
			const e = edges.get(key);
			if (!e) edges.set(key, [t, p, q]);
			else if (layerOf[e[0] as number] === li) edges.delete(key);
			else e.push(t, p, q);
		}
	}

	// The edges: where a layer stands higher than the one beside it, a rolled lip down to that.
	const ways = new Map<string, P>();
	const lips: [li: number, low: number, a: number, b: number][] = [];
	for (const [one, a1, b1, two, a2, b2] of edges.values() as Iterable<
		[number, number, number, number?, number?, number?]
	>) {
		const la = layerOf[one] as number;
		let li = la;
		let low = 0;
		let [a, b] = [a1, b1];
		if (two === undefined) {
			// (The body's middle isn't an edge.)
			if (piece.hem === undefined || (pos[a * 3] === 0 && pos[b * 3] === 0)) continue;
			low = -piece.hem;
		} else {
			const lb = layerOf[two] as number;
			const mid = at(a);
			const ta = thickAt(layers[la] as Layer, mid);
			const tb = thickAt(layers[lb] as Layer, mid);
			if (Math.abs(ta - tb) < 0.0003) continue;
			if (tb > ta) {
				li = lb;
				[a, b] = [a2 as number, b2 as number];
			}
			low = -1 - (tb > ta ? la : lb);
		}
		lips.push([li, low, a, b]);
		// Out of the layer, along the skin: square to the edge.
		const pa = at(a);
		const pb = at(b);
		const o = cross([pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]], nor[a] as P);
		for (const i of [a, b]) {
			const key = `${i},${li}`;
			const w = ways.get(key) ?? [0, 0, 0];
			ways.set(key, [w[0] + o[0], w[1] + o[1], w[2] + o[2]]);
		}
	}
	const rim = new Map<string, [number, number]>();
	const lip = (i: number, li: number, low: number): [number, number] => {
		const key = `${i},${li},${low}`;
		const there = rim.get(key);
		if (there) return there;
		const l = layers[li] as Layer;
		const p = at(i);
		const nn = nor[i] as P;
		const w = ways.get(`${i},${li}`) as P;
		const [wx, wy, wz] = unit([p[0] === 0 ? 0 : w[0], w[1], w[2]]);
		const o = painted(l, p, i);
		o.alt = Math.min(o.alt, -0.004);
		o.wear = Math.min(1, o.wear + 0.45);
		const hi = thickAt(l, p);
		const lo = low > -1 ? low : thickAt(layers[-1 - low] as Layer, p) - 0.0006;
		const roll = l.roll ?? 0.6;
		const top = unit([wx * roll + nn[0], wy * roll + nn[1], wz * roll + nn[2]]);
		const foot = unit([wx + nn[0] * 0.15, wy + nn[1] * 0.15, wz + nn[2] * 0.15]);
		const place = (t: number): P => [p[0] === 0 ? 0 : p[0] + nn[0] * t, p[1] + nn[1] * t, p[2] + nn[2] * t];
		const pair: [number, number] = [
			put(place(hi), top, o, o.u, sky[i] as number, i, l.mat),
			put(place(lo), foot, o, o.u, (sky[i] as number) * 0.55, i, l.mat),
		];
		rim.set(key, pair);
		return pair;
	};
	for (const [li, low, a, b] of lips) {
		const [at1, ab1] = lip(a, li, low);
		const [bt, bb] = lip(b, li, low);
		const { mat } = layers[li] as Layer;
		// (The layer's own triangle runs a to b with its inside on the left: outside is to the right of it.)
		face(mat, at1, ab1, bt);
		face(mat, bt, ab1, bb);
	}
	to.parts.push({ name: piece.name, start, count: to.position.length / 3 - start });
	lap("points");
}

/** The four bones that carry each point, and how much of it each does: evened out over the skin, so nothing folds sharply. */
export function carriers(
	pos: readonly number[],
	{ start, to }: { start: Int32Array; to: Int32Array },
	carry: Carry,
	rounds: number,
	parted?: Carry,
): { bone: Uint8Array; weight: Float32Array } {
	const n = pos.length / 3;
	const k = BONES.length;
	let ws = new Float32Array(n * k);
	for (let i = 0; i < n; i++)
		carry([pos[i * 3] as number, pos[i * 3 + 1] as number, pos[i * 3 + 2] as number], ws.subarray(i * k, i * k + k));
	let next = new Float32Array(n * k);
	for (let r = 0; r < rounds; r++) {
		for (let i = 0; i < n; i++) {
			const from = start[i] as number;
			const end = start[i + 1] as number;
			const o = i * k;
			const own = end > from ? 0.5 : 1;
			for (let b = 0; b < k; b++) next[o + b] = (ws[o + b] as number) * own;
			const s = 0.5 / (end - from);
			for (let e = from; e < end; e++) {
				const j = (to[e] as number) * k;
				for (let b = 0; b < k; b++) next[o + b] = (next[o + b] as number) + (ws[j + b] as number) * s;
			}
		}
		[ws, next] = [next, ws];
	}
	if (parted)
		for (let i = 0; i < n; i++)
			parted([pos[i * 3] as number, pos[i * 3 + 1] as number, pos[i * 3 + 2] as number], ws.subarray(i * k, i * k + k));
	const bone = new Uint8Array(n * 4);
	const weight = new Float32Array(n * 4);
	for (let i = 0; i < n; i++) {
		const w = ws.subarray(i * k, i * k + k);
		const best: number[] = [];
		if (pos[i * 3] === 0) {
			// (On the body's middle, each side has as much of it as the other, and the same four bones: or the two halves
			// come apart.)
			const sets: [much: number, bones: number[]][] = [];
			for (let b = 0; b < k; b++) {
				const o = OTHER[b] as number;
				if (o < b) continue;
				const v = ((w[b] as number) + (w[o] as number)) / 2;
				w[b] = v;
				w[o] = v;
				if (v > 0) sets.push([v, o === b ? [b] : [b, o]]);
			}
			sets.sort((a, b) => b[0] - a[0]);
			for (const [, bones] of sets) if (best.length + bones.length <= 4) best.push(...bones);
		} else
			for (let q = 0; q < 4; q++) {
				let most = 0;
				let which = -1;
				for (let b = 0; b < k; b++)
					if ((w[b] as number) > most && !best.includes(b)) {
						most = w[b] as number;
						which = b;
					}
				if (which < 0) break;
				best.push(which);
			}
		let sum = 0;
		for (const b of best) sum += w[b] as number;
		for (const [q, b] of best.entries()) {
			bone[i * 4 + q] = b;
			weight[i * 4 + q] = (w[b] as number) / sum;
		}
	}
	return { bone, weight };
}
