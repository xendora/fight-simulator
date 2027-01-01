import {
	BRICK,
	type ChunkDef,
	type ChunkKind,
	type Made,
	madeFrom,
	SMASH,
	STRUCTURE,
	type StructureDef,
	tallest,
	WALL_MADE,
} from "../content/city";
import { COMES_OFF, isOutside, OUTSIDE, outOf, weightOf } from "../content/outside";
import { alongFlight, type Flight, feetOn, runOf, STAIRS, upWay } from "../content/stairs";
import * as maths from "../maths";
import { type Brick, Masonry, type Rect } from "./masonry";
import { RAPIER } from "./physics";
import type { Rng } from "./rng";
import type { Vec3 } from "./vec";
import { type Front, inFront } from "./wave";
import { LAIN, type Lain, layOf, lieOf, type Wreck } from "./wreck";

/** A chunk is part of its building, breaking loose as debris, or cleared away. */
export const INTACT = 0;
export const LOOSE = 1;
export const GONE = 2;
/**
 * A fitting (furniture, a door; an awning, a drainpipe) standing where it was put: there, but solid to nothing. Whoever
 * walks into it sends it flying.
 */
export const FITTED = 3;

type Body = InstanceType<typeof RAPIER.RigidBody>;
type Collider = InstanceType<typeof RAPIER.Collider>;
type World = InstanceType<typeof RAPIER.World>;

interface Chunk {
	def: ChunkDef;
	/** Broken loose: the lump of rubble it left, half its size each way (see `lumpOf`). Null while it stands, and for furniture. */
	lump: Vec3 | null;
	structure: number;
	body: Body | null;
	collider: Collider | null;
	/** A wall with bricks out of it: what's left of it, a collider a box (and `collider` is null). */
	parts: Collider[] | null;
	state: number;
	/** The tick it comes down at, once what held it up has gone (-1 while it's held). */
	due: number;
	/** The section it is falling as part of (an index into `sections`), or -1. */
	section: number;
}

/**
 * How a building holds together, worked out once from its chunks (the same
 * for every fight): for each chunk, what it rests on, what rests on it, and
 * what beside it could carry it.
 */
export interface Frame {
	/** For each chunk, the chunks that rest or bear on it: it holds them up as well as it is held itself. */
	over: number[][];
	/** For each chunk, those beside it that it can hang off (and they off it), a chunk further from support. */
	beside: number[][];
	/**
	 * What's on the outside of the building, and what each of those is fixed to: what's behind the corners of something
	 * hung on a wall, or under the corners of something stood on a roof. It goes with the first of them to go.
	 */
	outside: { chunk: number; on: number[] }[];
	/** Standing on the ground. */
	footing: Uint8Array;
	/** How far from support each chunk may be before it falls (STRUCTURE.span, or how far it was as built if that's more). */
	limit: Uint8Array;
	/** How far from support each chunk is with the building whole. */
	built: Uint8Array;
	/** Chunks with the same number here come down as one section, if they go together and touch. */
	bucket: Int32Array;
	/**
	 * What each chunk weighs (its volume, m³: nothing for a fitting), what of
	 * the ground it stands on (m², only for one with `footing`, never a
	 * fitting), and where it is on the ground (its middle and half-size).
	 */
	weight: Float32Array;
	base: Float32Array;
	at: Float32Array;
	/** As built: its weight for each square metre it stands on. What's left of it may bear STRUCTURE.load.over times this. */
	load: number;
}

/** How much smaller than drawn each chunk of a falling section is, for collisions (metres a side). */
/**
 * Rapier collision groups (as in `props.ts`: which groups a collider is in,
 * in the high half, and which it is solid to, in the low). Rubble and
 * furniture are in a group of their own, and a section on its way down is
 * solid to neither them nor fighters' bodies: nothing in a room holds a floor
 * up, and whoever it comes down on is hurt by it (`collapses` in rules/falling.ts), not
 * stood on. It lands on what is still part of a building, on the ground, on
 * props, and on other sections.
 */
const RUBBLE = 0x0004ffff;
const FALLING = 0x0001fff9;
const SECTION_INSET = 0.08;
/** A section that has lain still this many ticks breaks up where it is. */
const STILL = 12;

/**
 * Does this chunk leave a lump of rubble when it breaks loose, or only dust (see SMASH.rubble)? The same
 * every fight, and spread evenly: of any few chunks side by side, about `kept` of them leave one. (A sheet of glass
 * never does: it's shards.)
 */
function leavesLump(def: ChunkDef, i: number): boolean {
	return !def.pane && ((i + 1) * 0.6180339887498949) % 1 < SMASH.rubble.kept;
}

/**
 * The lump of rubble a chunk leaves, half its size each way (see SMASH.rubble): most of them small, the odd
 * one big, and the same every fight. Furniture stays as it was: none. And what comes off the outside of a building is
 * the wreck of it (`OutsideDef.wreck`): an awning folds up.
 */
function lumpOf(def: ChunkDef, i: number): Vec3 | null {
	if (isOutside(def.fitting)) {
		const [along, up, out] = OUTSIDE[def.fitting].wreck;
		const sideways = (def.turn ?? 0) % 2 === 1;
		return {
			x: def.half.x * (sideways ? out : along),
			y: def.half.y * up,
			z: def.half.z * (sideways ? along : out),
		};
	}
	if (def.kind === "fitting") return null;
	const [least, most] = SMASH.rubble.size;
	const u = ((i + 1) * 0.7548776662466927) % 1;
	const k = least + (most - least) * u * u;
	return { x: def.half.x * k, y: def.half.y * k, z: def.half.z * k };
}

/** Further from support than anything can be: not held up at all. */
const ADRIFT = 255;

const upright = (k: ChunkKind) => k === "wall" || k === "window" || k === "partition" || k === "column";
const flat = (k: ChunkKind) => k === "floor" || k === "roof" || k === "trim";
/** What's walked on. */
const underfoot = (k: ChunkKind) => flat(k) || k === "stair";
/** A floor slab ties in the outside wall it meets: the wall holds the floor up, and the floor holds the wall in. */
const ties = (flatKind: ChunkKind, uprightKind: ChunkKind) =>
	flatKind === "floor" && (uprightKind === "wall" || uprightKind === "window");

/**
 * Work out a building's frame. A chunk rests on whatever is directly under
 * it. A floor or a roof also bears on any wall or column its edge meets.
 * Beside each other, two pieces of the same floor (or roof) can carry one
 * another, and so can two chunks of the same wall, in line: not round a
 * corner. And a floor slab ties in the outside wall at its edge, so the wall
 * over a hole stands for as long as the floors behind it do: an outside wall
 * comes down once what is behind it has gone, or where there are no floors
 * (a hall held up by columns). A sheet of glass (`ChunkDef.pane`) is held by
 * the posts it stands between, either of them, and holds nothing. What's on
 * the outside (`ChunkDef.outside`) is held by all it's fixed to, or not at
 * all. A step of a flight of stairs is built into the wall beside it, rests on
 * the one below it (the lowest, on the floor), and can hang off the one above.
 */
export function frameOf(structure: StructureDef): Frame {
	const chunks = structure.chunks;
	const n = chunks.length;
	const over: number[][] = Array.from({ length: n }, () => []);
	const beside: number[][] = Array.from({ length: n }, () => []);
	const footing = new Uint8Array(n);
	const gap = 0.06;
	const lap = 0.04;
	// Only chunks near each other can touch: look them up by where they are, in cells.
	const cell = 2;
	const cells = new Map<number, number[]>();
	const key = (x: number, z: number) => (Math.floor(x / cell) + 512) * 4096 + Math.floor(z / cell) + 512;
	for (const [i, c] of chunks.entries()) {
		if (!c.pane && c.center.y - c.half.y < 0.05) footing[i] = 1;
		for (
			let x = Math.floor((c.center.x - c.half.x - gap) / cell);
			x <= Math.floor((c.center.x + c.half.x + gap) / cell);
			x++
		) {
			for (
				let z = Math.floor((c.center.z - c.half.z - gap) / cell);
				z <= Math.floor((c.center.z + c.half.z + gap) / cell);
				z++
			) {
				const k = key(x * cell, z * cell);
				const list = cells.get(k);
				if (list) list.push(i);
				else cells.set(k, [i]);
			}
		}
	}
	const seen = new Set<number>();
	const thinX = (c: ChunkDef) => c.half.x < c.half.z;
	for (const list of cells.values()) {
		for (let p = 0; p < list.length; p++) {
			for (let q = p + 1; q < list.length; q++) {
				const i = list[p] as number;
				const j = list[q] as number;
				const pair = i * n + j;
				if (seen.has(pair)) continue;
				seen.add(pair);
				const a = chunks[i] as ChunkDef;
				const b = chunks[j] as ChunkDef;
				if (a.outside || b.outside) continue;
				const ox = a.half.x + b.half.x - Math.abs(a.center.x - b.center.x);
				const oy = a.half.y + b.half.y - Math.abs(a.center.y - b.center.y);
				const oz = a.half.z + b.half.z - Math.abs(a.center.z - b.center.z);
				if (ox < -gap || oy < -gap || oz < -gap) continue;
				if (a.pane || b.pane) {
					const [glass, post] = a.pane ? [i, j] : [j, i];
					if ((chunks[post] as ChunkDef).kind === "column" && oy > lap) (over[post] as number[]).push(glass);
					continue;
				}
				if (a.stair && b.stair) {
					const lower = a.stair.step < b.stair.step ? i : j;
					const upper = lower === i ? j : i;
					if (oy > lap && Math.max(ox, oz) > lap) {
						(over[lower] as number[]).push(upper);
						(beside[upper] as number[]).push(lower);
					}
					continue;
				}
				// (A door's leaf is hardly thicker than that, and can stand on the join between two of a floor's panels.)
				const least = a.kind === "fitting" || b.kind === "fitting" ? lap / 4 : lap;
				if (Math.abs(oy) <= gap && ox > least && oz > least) {
					// One on top of the other: the lower holds the upper up. (Nothing rests on furniture. The window
					// over a street door hangs from what's over it.)
					const lower = a.center.y < b.center.y ? i : j;
					const upper = lower === i ? j : i;
					const low = chunks[lower] as ChunkDef;
					if (low.kind !== "fitting") (over[lower] as number[]).push(upper);
					else if (low.fitting === "transom") (over[upper] as number[]).push(lower);
					continue;
				}
				const alongX = Math.abs(ox) <= gap && oz > lap;
				const alongZ = Math.abs(oz) <= gap && ox > lap;
				if (oy <= lap || (!alongX && !alongZ)) continue;
				if (a.stair || b.stair) {
					// (The last of them, against the landing it goes up to.)
					const [step, by] = a.stair ? [i, j] : [j, i];
					const { kind } = chunks[by] as ChunkDef;
					if (upright(kind)) (over[by] as number[]).push(step);
					else if (flat(kind)) (beside[by] as number[]).push(step);
				} else if (flat(a.kind) && flat(b.kind)) {
					if (Math.abs(a.center.y - b.center.y) > 0.05) continue;
					(beside[i] as number[]).push(j);
					(beside[j] as number[]).push(i);
				} else if (flat(a.kind) && upright(b.kind)) {
					(over[j] as number[]).push(i);
					if (ties(a.kind, b.kind)) (beside[i] as number[]).push(j);
				} else if (upright(a.kind) && flat(b.kind)) {
					(over[i] as number[]).push(j);
					if (ties(b.kind, a.kind)) (beside[j] as number[]).push(i);
				} else if (upright(a.kind) && upright(b.kind)) {
					// The same wall, in line: both thin the same way, at the same place across.
					if (a.kind === "column" || b.kind === "column") continue;
					if ((a.kind === "partition") !== (b.kind === "partition")) continue;
					if (thinX(a) !== thinX(b) || thinX(a) === alongX) continue;
					const across = thinX(a) ? a.center.x - b.center.x : a.center.z - b.center.z;
					if (Math.abs(across) > 0.05) continue;
					(beside[i] as number[]).push(j);
					(beside[j] as number[]).push(i);
				}
			}
		}
	}
	const outside: Frame["outside"] = [];
	for (const [chunk, c] of chunks.entries()) {
		if (!c.outside) continue;
		const on = new Set<number>();
		for (const p of fixings(c)) {
			for (const j of cells.get(key(p.x, p.z)) ?? []) {
				const b = chunks[j] as ChunkDef;
				if (b.kind !== "fitting" && boxDistance(b, p) === 0) on.add(j);
			}
		}
		for (const j of on) (over[j] as number[]).push(chunk);
		outside.push({ chunk, on: [...on] });
	}
	const built = new Uint8Array(n);
	const weight = new Float32Array(n);
	const base = new Float32Array(n);
	const at = new Float32Array(n * 4);
	let total = 0;
	let ground = 0;
	for (const [i, c] of chunks.entries()) {
		at.set([c.center.x, c.center.z, c.half.x, c.half.z], i * 4);
		if (c.kind === "fitting" || c.pane) continue;
		weight[i] = 8 * c.half.x * c.half.y * c.half.z;
		if (footing[i]) base[i] = 4 * c.half.x * c.half.z;
		total += weight[i] as number;
		ground += base[i] as number;
	}
	const frame: Frame = {
		over,
		beside,
		outside,
		footing,
		limit: new Uint8Array(n).fill(ADRIFT - 1),
		built,
		bucket: new Int32Array(n),
		weight,
		base,
		at,
		load: ground > 0 ? total / ground : 0,
	};
	strain(frame, () => true, built);
	for (let i = 0; i < n; i++) {
		const span = STRUCTURE.span[(chunks[i] as ChunkDef).kind];
		frame.limit[i] = Math.max(span, built[i] === ADRIFT ? 0 : (built[i] as number));
	}
	// What comes down together: the same wall (or floor), cut into squares a section across.
	const ids = new Map<string, number>();
	const size = STRUCTURE.section;
	for (const [i, c] of chunks.entries()) {
		let name: string;
		if (c.kind === "fitting" || c.pane) name = `${c.kind} ${i}`;
		else if (c.kind === "column") name = `column ${Math.round(c.center.x * 10)} ${Math.round(c.center.z * 10)}`;
		else if (c.stair) name = `stair ${c.stair.flight} ${Math.floor((c.stair.step * c.stair.rise * Math.SQRT2) / size)}`;
		else if (flat(c.kind)) {
			const u = Math.floor((c.center.x - structure.center.x + structure.size.x / 2) / size);
			const v = Math.floor((c.center.z - structure.center.z + structure.size.z / 2) / size);
			name = `flat ${Math.round(c.center.y * 10)} ${u} ${v}`;
		} else {
			const x = thinX(c);
			const across = Math.round((x ? c.center.x : c.center.z) * 10);
			const along = x
				? c.center.z - structure.center.z + structure.size.z / 2
				: c.center.x - structure.center.x + structure.size.x / 2;
			name = `${x ? "x" : "z"} ${across} ${Math.floor(along / size)} ${Math.floor(c.center.y / size)}`;
		}
		let id = ids.get(name);
		if (id === undefined) {
			id = ids.size;
			ids.set(name, id);
		}
		frame.bucket[i] = id;
	}
	return frame;
}

/** Where something on the outside of a building is fixed to it: a hair into it, by each of the corners it has there. */
function fixings(c: ChunkDef): Vec3[] {
	const [into, in0] = [0.05, 0.03];
	const { center: at, half: h } = c;
	const out: Vec3[] = [];
	for (const u of [-1, 1]) {
		for (const v of [-1, 1]) {
			if (c.outside === "stood") {
				out.push({ x: at.x + u * (h.x - in0), y: at.y - h.y - into, z: at.z + v * (h.z - in0) });
				continue;
			}
			const [nx, nz] = outOf(c.turn ?? 0);
			out.push({
				x: at.x - nx * (h.x + into) + (nx === 0 ? u * (h.x - in0) : 0),
				y: at.y + v * (h.y - in0),
				z: at.z - nz * (h.z + into) + (nz === 0 ? u * (h.z - in0) : 0),
			});
		}
	}
	return out;
}

/**
 * What a step of a flight of stairs is to whoever goes up it (its collider, while it stands): the block, and over it the
 * slope from its own edge to the edge of the next, so that all of a flight is one slope (see `STAIRS`). The first has the
 * way onto it as well, up from the floor in front.
 */
function slopeOf(def: Readonly<ChunkDef>): InstanceType<typeof RAPIER.ColliderDesc> | null {
	const { half, turn = 0, stair } = def;
	if (!stair) return null;
	const [ux, uz] = upWay(turn);
	const { inset } = SMASH;
	const along = ux === 0 ? half.z : half.x;
	const across = (ux === 0 ? half.x : half.z) - inset;
	const [low, high] = [-half.y + inset, half.y - inset];
	const side = [
		[-along, low],
		[-along, high],
		[along, high + stair.rise],
		[along, low],
	];
	if (stair.step === 1) side.push([-3 * along, low]);
	const points: number[] = [];
	for (const [u, y] of side as [number, number][]) {
		for (const v of [-across, across]) points.push(ux * u - uz * v, y, uz * u + ux * v);
	}
	return RAPIER.ColliderDesc.convexHull(new Float32Array(points))?.setFriction(0.8).setRestitution(0.05) ?? null;
}

/**
 * How far each chunk is from support (into `out`: 0 for one held all the way
 * down to the ground, one more for each chunk it has to be carried sideways,
 * ADRIFT for one nothing holds), counting only the chunks `standing` says
 * are still there.
 */
export function strain(frame: Frame, standing: (i: number) => boolean, out: Uint8Array): void {
	const n = out.length;
	out.fill(ADRIFT);
	let level: number[] = [];
	for (let i = 0; i < n; i++) {
		if (frame.footing[i] && standing(i)) {
			out[i] = 0;
			level.push(i);
		}
	}
	for (let d = 0; level.length > 0 && d < ADRIFT - 1; d++) {
		const next: number[] = [];
		while (level.length > 0) {
			const u = level.pop() as number;
			if (out[u] !== d) continue;
			for (const v of frame.over[u] as number[]) {
				if ((out[v] as number) <= d || d > (frame.limit[v] as number) || !standing(v)) continue;
				out[v] = d;
				level.push(v);
			}
			for (const v of frame.beside[u] as number[]) {
				if ((out[v] as number) <= d + 1 || d + 1 > (frame.limit[v] as number) || !standing(v)) continue;
				out[v] = d + 1;
				next.push(v);
			}
		}
		level = next;
	}
	// (What's on the outside holds nothing up, so it can be looked at last.)
	for (const { chunk, on } of frame.outside) if (on.some((j) => out[j] === ADRIFT)) out[chunk] = ADRIFT;
}

/**
 * What still stands of a building (into `out`, as `strain` gives it: ADRIFT
 * for what comes down). First, what is close enough to support (`strain`).
 * Then, what that leaves is looked at piece by piece: each stretch of it
 * that still holds together, and what of it reaches the ground. A piece
 * comes down if it is more than that can bear (it weighs more for each square
 * metre of it on the ground than STRUCTURE.load.over times as much as the
 * building did as built: a building on one wall or one post of the many it
 * had), or if its weight isn't over what it stands on (its middle is more
 * than STRUCTURE.load.lean outside it: a canopy left on a post at one end),
 * or if all it stands on is one point (within STRUCTURE.load.point across:
 * one post, one stub of wall) and it reaches out past that: nothing is
 * balanced on a post. All of it comes down but what stands on the ground:
 * the stumps stay.
 * And then whatever those held up goes too.
 */
export function settle(frame: Frame, standing: (i: number) => boolean, out: Uint8Array): void {
	const n = out.length;
	let crushed: Uint8Array | null = null;
	const up = (i: number) => standing(i) && !crushed?.[i];
	const root = new Int32Array(n);
	const find = (i: number): number => {
		let r = i;
		while (root[r] !== r) r = root[r] as number;
		while (root[i] !== r) {
			const next = root[i] as number;
			root[i] = r;
			i = next;
		}
		return r;
	};
	// (Each time some of it is crushed, what's left is looked at again: a few times at most.)
	for (let round = 0; round < 4; round++) {
		strain(frame, up, out);
		const counts = (i: number) => (out[i] as number) < ADRIFT && up(i) && (frame.weight[i] as number) > 0;
		for (let i = 0; i < n; i++) root[i] = i;
		for (let i = 0; i < n; i++) {
			if (!counts(i)) continue;
			for (const list of [frame.over[i] as number[], frame.beside[i] as number[]]) {
				for (const j of list) {
					if (!counts(j)) continue;
					const a = find(i);
					const b = find(j);
					if (a !== b) root[a] = b;
				}
			}
		}
		// Each piece: its weight, where its weight is, and what of it is on the ground.
		const pieces = new Map<number, { w: number; x: number; z: number; base: number; box: number[]; all: number[] }>();
		for (let i = 0; i < n; i++) {
			if (!counts(i)) continue;
			const r = find(i);
			let p = pieces.get(r);
			if (!p) {
				p = {
					w: 0,
					x: 0,
					z: 0,
					base: 0,
					box: [Infinity, Infinity, -Infinity, -Infinity],
					all: [Infinity, Infinity, -Infinity, -Infinity],
				};
				pieces.set(r, p);
			}
			const w = frame.weight[i] as number;
			const o = i * 4;
			const x = frame.at[o] as number;
			const z = frame.at[o + 1] as number;
			const hx = frame.at[o + 2] as number;
			const hz = frame.at[o + 3] as number;
			p.w += w;
			p.x += x * w;
			p.z += z * w;
			grow(p.all, x, z, hx, hz);
			const b = frame.base[i] as number;
			if (b > 0) {
				p.base += b;
				grow(p.box, x, z, hx, hz);
			}
		}
		const L = STRUCTURE.load;
		const failed = new Set<number>();
		for (const [r, p] of pieces) {
			if (p.base <= 0) continue;
			const x = p.x / p.w;
			const z = p.z / p.w;
			const [x0, z0, x1, z1] = p.box as [number, number, number, number];
			const [a0, b0, a1, b1] = p.all as [number, number, number, number];
			const over = p.w / p.base > frame.load * L.over;
			const leans = x < x0 - L.lean || x > x1 + L.lean || z < z0 - L.lean || z > z1 + L.lean;
			// (On one point: it keeps only what is over it.)
			const point = x1 - x0 < L.point && z1 - z0 < L.point;
			const perched = point && (a0 < x0 - L.lean || b0 < z0 - L.lean || a1 > x1 + L.lean || b1 > z1 + L.lean);
			if (over || leans || perched) failed.add(r);
		}
		if (failed.size === 0) return;
		crushed ??= new Uint8Array(n);
		for (let i = 0; i < n; i++) if (counts(i) && !frame.footing[i] && failed.has(find(i))) crushed[i] = 1;
	}
	strain(frame, up, out);
}

/** Widen a box on the ground (x0, z0, x1, z1) to take in a chunk's. */
function grow(box: number[], x: number, z: number, hx: number, hz: number): void {
	box[0] = Math.min(box[0] as number, x - hx);
	box[1] = Math.min(box[1] as number, z - hz);
	box[2] = Math.max(box[2] as number, x + hx);
	box[3] = Math.max(box[3] as number, z + hz);
}

const frames = new Map<string, Frame>();

/** A building's frame, worked out the first time a building like it is asked for. */
function frameFor(s: StructureDef): Frame {
	let sum = 0;
	for (const c of s.chunks) sum += c.center.x + 2 * c.center.y + 3 * c.center.z + 5 * c.half.x + 7 * c.half.z;
	const key = `${s.name}|${s.center.x},${s.center.z}|${s.size.x},${s.size.z}|${s.height}|${s.chunks.length}|${sum.toFixed(3)}`;
	let frame = frames.get(key);
	if (!frame) {
		frame = frameOf(s);
		frames.set(key, frame);
	}
	return frame;
}

/**
 * How a blow goes for a post (see `Destruction.smash`): it breaks at once; and which it is, if it's more of the same one.
 * (`level`: how near its height a floor has to be to go too, metres, if that's not to go by the hole.)
 */
export interface Smashing {
	outright?: boolean;
	same?: number;
	level?: number;
}

/** Chunks that have lost their support and are about to come down together, at tick `due`. */
interface Pending {
	due: number;
	chunks: number[];
}

/** Part of a building coming down in one piece: a section of wall, a slab of floor. */
export interface Section {
	body: Body;
	/** The building it's from. */
	structure: number;
	/** The chunks in it (-1 where one has since been cleared away), and where each is in it. */
	members: number[];
	offsets: number[];
	/** How many chunks it started as. */
	count: number;
	/** How fast it was going down a tick ago (m/s, negative down), and the fastest it has gone. */
	vy: number;
	peak: number;
	/** Which fighters it has already come down on (a bit each). */
	hit: number;
	/** It hit something hard this tick (at this speed, m/s): it breaks up next. */
	landed: number;
	/** How many ticks it has lain still. */
	still: number;
}

/** Where a section came down, for whatever it landed on. */
export interface Landing {
	/** The building it's from. */
	structure: number;
	x: number;
	/** Its underside. */
	y: number;
	z: number;
	/** How far it reaches from its middle, along the ground. */
	radius: number;
	speed: number;
	chunks: number;
	/** How many chunks of the floor (or roof) under it it took with it. */
	broke: number;
}

/**
 * Destructible buildings. Every chunk starts as a fixed body (part of the
 * building: it blocks fighters like any wall, and a floor holds them up). A
 * hard enough impact breaks the chunks round it loose: they become dynamic
 * debris that tumbles and piles up but no longer blocks fighters.
 *
 * What is left stands only while something holds it up (see `frameOf`): a
 * wall over a hole too wide to carry, a floor whose walls have gone, whatever
 * stood on a column that's been knocked out. What has lost its support
 * hangs for a moment, then comes down in sections (each one body, until it
 * lands and breaks up), and a section heavy enough takes the floor it lands
 * on with it.
 *
 * Lives in the simulation's physics world, so it's deterministic and replays.
 */
export class Destruction {
	private readonly chunks: Chunk[] = [];
	private readonly byCollider = new Map<number, number>();
	/** Loose chunks, oldest first (the oldest are cleared when there are too many). */
	private readonly loose: number[] = [];
	/** Each building's first chunk, its frame, the box round it, and the box round it with all that stands out from it. */
	private readonly first: number[] = [];
	private readonly frames: Frame[] = [];
	private readonly bounds: Box[] = [];
	private readonly reach: Box[] = [];
	/** Scratch for `strain`, one per building. */
	private readonly held: Uint8Array[] = [];
	/** Sections waiting to come down: when, and which chunks; and which of them each waiting chunk is in. */
	private pending: Pending[] = [];
	private readonly waiting = new Map<number, Pending>();
	/** Sections in the air or lying where they fell in one piece (null once broken up). */
	readonly sections: (Section | null)[] = [];
	/** Ticks counted by `step`. */
	private clock = 0;
	/** Counts every change to which chunks are intact (for anything caching the solid shape). */
	version = 0;
	/** The chunks the last smash or blast broke loose. */
	readonly loosened: number[] = [];
	/** The rubble the last shockwave sent on its way (see `wave`). */
	readonly swept: number[] = [];
	/** How many of them were part of an outside wall. */
	outer = 0;
	/** Posts that have been cracked, chunk by chunk, and by which blow (see SMASH.postHolds); and which blow this is. */
	private readonly crackedBy = new Map<number, number>();
	private blow = 0;
	private blows = 0;
	/** Did the last smash or blast leave a post cracked that was sound? */
	cracks = false;
	/** How much of each thing the last smash, blast, wave or knock broke (see `went`). */
	private readonly broken = new Map<Made, number>();
	/** How many pieces of furniture have been flattened under falling sections, all told; and what went to pieces as it landed. */
	crushed = 0;
	private readonly pieces = new Set<number>();
	/**
	 * What `step` did this tick: how much came away from its building (and about where), what landed, and what came off
	 * the outside of one with what it was fixed to gone.
	 */
	readonly fell = { x: 0, y: 0, z: 0, chunks: 0 };
	readonly landings: Landing[] = [];
	readonly cameOff: number[] = [];
	/** Transforms for drawing: position and rotation (x, y, z, qx, qy, qz, qw) per chunk, now and a tick ago. */
	readonly now: Float32Array;
	readonly before: Float32Array;

	/** Walls laid brick by brick (null: none are). */
	readonly masonry: Masonry | null = null;
	/** The flights of stairs, and which chunk each step of one is (the lowest first). */
	private readonly flights: { flight: Flight; steps: number[] }[] = [];
	/** Where the loose bricks are among the chunks (they come after every building's), and how many there can be. */
	readonly brickFirst: number;
	readonly brickCount: number;
	/** Brick slots free to be thrown, and how many bricks are loose now. */
	private readonly freeBricks: number[] = [];
	private looseBricks = 0;
	/** Bricks that came out of walls this blow (flung) or since (fallen, with nothing left under them), and the chunks they came out of. */
	private readonly flung = new Map<number, Brick>();
	private readonly fallen = new Map<number, Brick>();
	/** How many bricks have been thrown this tick (`thrownAt`). */
	private thrown = 0;
	private thrownAt = -1;
	/** The buildings a wall went out of altogether in the last `crumble`. */
	private readonly emptied = new Set<number>();
	private readonly standingFn = (i: number) => (this.chunks[i] as Chunk).state === INTACT;

	constructor(
		private readonly world: World,
		readonly structures: readonly StructureDef[],
		brickwork = false,
	) {
		for (const [s, structure] of structures.entries()) {
			this.first.push(this.chunks.length);
			const frame = frameFor(structure);
			this.frames.push(frame);
			this.held.push(new Uint8Array(structure.chunks.length));
			const { center: c, size } = structure;
			const box: Box = {
				min: { x: c.x - size.x / 2, y: 0, z: c.z - size.z / 2 },
				max: { x: c.x + size.x / 2, y: tallest(structure), z: c.z + size.z / 2 },
			};
			this.bounds.push(box);
			const all: Box = { min: { ...box.min }, max: { ...box.max } };
			for (const { chunk } of frame.outside) {
				const { center: at, half } = structure.chunks[chunk] as ChunkDef;
				for (const k of ["x", "y", "z"] as const) {
					all.min[k] = Math.min(all.min[k], at[k] - half[k]);
					all.max[k] = Math.max(all.max[k], at[k] + half[k]);
				}
			}
			this.reach.push(all);
			const flights = (structure.inside?.flights ?? []).map((flight) => ({ flight, steps: [] as number[] }));
			this.flights.push(...flights);
			for (const def of structure.chunks) {
				if (def.stair) flights[def.stair.flight]?.steps.push(this.chunks.length);
				// (A chunk in its place is a collider with no body of its own: a body each, even one that never
				// moves, costs the physics step more than twice as much with nothing happening.)
				const shape = (def.stair && slopeOf(def)) || this.shape(def);
				const collider = world.createCollider(shape.setTranslation(def.center.x, def.center.y, def.center.z));
				this.byCollider.set(collider.handle, this.chunks.length);
				this.chunks.push({
					def,
					lump: null,
					structure: s,
					body: null,
					collider,
					parts: null,
					state: def.kind === "fitting" ? FITTED : INTACT,
					due: -1,
					section: -1,
				});
			}
		}
		const built = this.chunks.length;
		const masonry = brickwork ? new Masonry(structures, this.first, (i) => (this.chunks[i] as Chunk).def) : null;
		this.masonry = masonry && masonry.laidCount > 0 ? masonry : null;
		// The loose bricks: chunks of their own after the buildings', none of them out yet.
		this.brickFirst = built;
		this.brickCount = this.masonry ? BRICK.live : 0;
		for (let k = 0; k < this.brickCount; k++) {
			this.chunks.push({
				def: { center: { x: 0, y: -50, z: 0 }, half: { x: 0.1, y: 0.04, z: 0.05 }, kind: "brick" },
				lump: null,
				structure: -1,
				body: null,
				collider: null,
				parts: null,
				state: GONE,
				due: -1,
				section: -1,
			});
			this.freeBricks.push(built + this.brickCount - 1 - k);
		}
		this.now = new Float32Array(this.chunks.length * 7);
		this.before = new Float32Array(this.chunks.length * 7);
		for (let i = 0; i < this.chunks.length; i++) {
			const c = (this.chunks[i] as Chunk).def.center;
			this.now.set([c.x, c.y, c.z, 0, 0, 0, 1], i * 7);
		}
		this.before.set(this.now);
	}

	/** The flight of stairs that's there, if there is one (its lane, from the floor it stands on up to over the landing). */
	flightAt(x: number, y: number, z: number): Flight | null {
		for (const { flight: f } of this.flights) {
			const { min, max } = f.lane;
			if (x < min.x || x > max.x || z < min.z || z > max.z) continue;
			if (y > f.foot.y - 0.1 && y < f.head.y - 0.1) return f;
		}
		return null;
	}

	/** The steps of a flight, the lowest first, as chunks. */
	private stepsIn(flight: Readonly<Flight>): readonly number[] {
		return this.flights.find((f) => f.flight === flight)?.steps ?? [];
	}

	/** Has a flight all its steps yet, to be gone up and down? */
	canClimb(flight: Readonly<Flight>): boolean {
		const steps = this.stepsIn(flight);
		return steps.length > 0 && steps.every(this.standingFn);
	}

	/** Is a chunk a step of that flight? */
	isStep(i: number, flight: Readonly<Flight>): boolean {
		return this.stepsIn(flight).includes(i);
	}

	/**
	 * The flight of stairs somebody with their feet there goes up or down: one within reach of them, and by them that's no
	 * more than so much over their feet or under them. (There's another over it, and one under, and what they're by the
	 * foot or the head of is on the same floor.)
	 */
	flightBy(x: number, y: number, z: number, reach: number): Flight | null {
		let best: Flight | null = null;
		let least: number = STAIRS.by;
		for (const { flight: f } of this.flights) {
			if (y < f.foot.y - 0.1 || y > f.head.y - 0.02) continue;
			const { along, out } = alongFlight(f, x, z);
			const run = runOf(f);
			if (along < -f.tread - reach || along > run + reach || Math.abs(out) > f.wide / 2 + reach) continue;
			const high = f.foot.y + (Math.max(-f.tread, Math.min(run, along)) / f.tread + 1) * f.rise;
			if (Math.abs(high - y) >= least) continue;
			least = Math.abs(high - y);
			best = f;
		}
		return best;
	}

	/** The flight of stairs that somebody standing there on the floor it goes up to is at the side of, close by the head of it. */
	flightDown(x: number, y: number, z: number, radius: number): Flight | null {
		for (const { flight: f } of this.flights) {
			if (Math.abs(y - f.head.y) > 0.1 || !this.canClimb(f)) continue;
			const { along, out } = alongFlight(f, x, z);
			const [off, run] = [out - f.wide / 2, runOf(f)];
			if (along < run && along > run - STAIRS.top && off > -radius && off < radius + 0.1) return f;
		}
		return null;
	}

	/** How high somebody's feet are, stood on that flight there (see `feetOn`): null if there's none under them, or that step of it has gone. */
	stairsUnder(f: Readonly<Flight>, x: number, z: number, radius: number, gap: number): number | null {
		const { along, out } = alongFlight(f, x, z);
		const on = feetOn(f, along, out, radius, gap, SMASH.inset);
		if (!on) return null;
		const steps = this.stepsIn(f);
		const step = steps[Math.max(0, Math.min(steps.length, Math.ceil(on.at / f.tread)) - 1)] as number;
		return (this.chunks[step] as Chunk).state === INTACT ? on.up : null;
	}

	/** A chunk's collision shape (a little smaller again as part of a section, so the section comes out of its hole without wedging). */
	private shape(def: ChunkDef, inset: number = SMASH.inset): InstanceType<typeof RAPIER.ColliderDesc> {
		const [x, y, z] = [def.half.x, def.half.y, def.half.z].map((h) => Math.max(0.01, h - inset)) as [
			number,
			number,
			number,
		];
		// (What's on the outside of a building weighs what it says, however big it's drawn: see OUTSIDE.)
		const weighs = weightOf(def.fitting);
		const dense = def.kind === "fitting" ? SMASH.density * 0.3 : SMASH.density;
		return RAPIER.ColliderDesc.cuboid(x, y, z)
			.setDensity(weighs === undefined ? dense : weighs / (8 * x * y * z))
			.setCollisionGroups(def.kind === "fitting" ? RUBBLE : 0xffffffff)
			.setFriction(0.8)
			.setRestitution(0.05);
	}

	get count(): number {
		return this.chunks.length;
	}

	/**
	 * How big a chunk is now, half each way: as built while it stands (furniture always), and once it has
	 * broken loose, the lump of rubble it left (see SMASH.rubble). `def` is always the chunk as built.
	 */
	size(i: number): Readonly<Vec3> {
		const c = this.chunks[i] as Chunk;
		return c.lump ?? c.def.half;
	}

	/** A chunk as it is now, for its collider: the lump it left, once it has broken loose. */
	private asIs(c: Chunk): ChunkDef {
		return c.lump ? { center: c.def.center, half: c.lump, kind: c.def.kind, fitting: c.def.fitting } : c.def;
	}

	/** How many chunks are loose debris right now, and which, the oldest first. */
	get looseCount(): number {
		return this.loose.length;
	}

	get strays(): readonly number[] {
		return this.loose;
	}

	/** Is there anything lying loose within so far of there, along the ground? */
	litter(x: number, z: number, r: number): boolean {
		return this.loose.some((i) => {
			const { x: hx, z: hz } = this.size(i);
			const [dx, dz] = [(this.now[i * 7] as number) - x, (this.now[i * 7 + 2] as number) - z];
			return maths.hypot(dx, dz) < r + Math.max(hx, hz);
		});
	}

	/** Did the last blow or touch take anything off the outside of a building? */
	get tookOff(): boolean {
		return this.loosened.some((i) => this.def(i).outside);
	}

	state(i: number): number {
		return (this.chunks[i] as Chunk).state;
	}

	def(i: number): ChunkDef {
		return (this.chunks[i] as Chunk).def;
	}

	/** Which chunks are a building's: the first of them, and how many there are. */
	chunksOf(structure: number): readonly [first: number, count: number] {
		return [this.first[structure] ?? 0, this.structures[structure]?.chunks.length ?? 0];
	}

	structureOf(i: number): number {
		return (this.chunks[i] as Chunk).structure;
	}

	/** The chunk a collider belongs to, if it's one. */
	chunkOf(colliderHandle: number): number | undefined {
		return this.byCollider.get(colliderHandle);
	}

	/** Still in its place, but with nothing left to hold it up: about to come down. */
	failing(i: number): boolean {
		const c = this.chunks[i] as Chunk;
		return c.due >= 0 && (c.state === INTACT || c.state === FITTED);
	}

	/** Part of a post that's cracked, and still standing: the next blow breaks it. */
	cracked(i: number): boolean {
		return this.crackedBy.has(i) && (this.chunks[i] as Chunk).state === INTACT;
	}

	/** Loose, and still joined to the rest of the section it fell as. */
	joined(i: number): boolean {
		return this.sectionOf(i) >= 0;
	}

	/** Which section it's falling as part of (an index into `sections`), or -1. */
	sectionOf(i: number): number {
		return (this.chunks[i] as Chunk).section;
	}

	/** How far a chunk is from support right now (see `strain`), as of the last time its building was looked at. */
	strainOf(i: number): number {
		const c = this.chunks[i] as Chunk;
		return (this.held[c.structure] as Uint8Array)[i - (this.first[c.structure] as number)] as number;
	}

	/** Is a point within so far of a building? (Or, with all that stands out from it counted, `boxes`: `reach`.) */
	private near(s: number, point: Vec3, radius: number, boxes: readonly Box[] = this.bounds): boolean {
		const b = boxes[s] as Box;
		return (
			point.x >= b.min.x - radius &&
			point.x <= b.max.x + radius &&
			point.z >= b.min.z - radius &&
			point.z <= b.max.z + radius &&
			point.y <= b.max.y + radius
		);
	}

	/**
	 * Break the building chunks round a point, flinging them along `dir` at
	 * a share of `speed`. The hole's size grows with the speed (or is `hole`
	 * metres across its radius, if that's given); a floor is harder to break
	 * from the side than a wall, so a body that goes in through a wall has a
	 * floor to land on. Whatever that leaves unsupported comes down after
	 * (see `step`). Returns how many chunks broke (none if it was too slow).
	 * A post only cracks, unless it's `outright` (see SMASH.postHolds); and
	 * what keeps coming at it (a thing in flight) is all one blow: `same`.
	 */
	smash(point: Vec3, dir: Vec3, speed: number, rng: Rng, hole?: number, how: Smashing = {}): number {
		this.loosened.length = 0;
		this.outer = 0;
		this.broken.clear();
		this.cracks = false;
		const { same, outright } = how;
		this.blow = same === undefined ? ++this.blows : -1 - same;
		const holds = !outright && hole === undefined && speed < SMASH.postHolds.speed;
		if (speed < SMASH.breakSpeed) return 0;
		const k = Math.min(1, (speed - SMASH.breakSpeed) / (SMASH.fullSpeed - SMASH.breakSpeed));
		const radius = hole ?? SMASH.radius[0] + (SMASH.radius[1] - SMASH.radius[0]) * k;
		const len = maths.hypot(dir.x, dir.y, dir.z) || 1;
		const level = radius * (0.35 + 0.65 * Math.abs(dir.y / len));
		const inTheWay = ({ center, half }: Readonly<ChunkDef>, d: number): boolean =>
			how.level === undefined ? d <= level : d <= radius && Math.abs(center.y - point.y) - half.y <= how.level;
		const fly = speed * SMASH.carry;
		let broke = 0;
		this.flung.clear();
		for (let s = 0; s < this.first.length; s++) {
			if (!this.near(s, point, radius, this.reach)) continue;
			const end = (this.first[s] as number) + (this.frames[s] as Frame).footing.length;
			let any = false;
			for (let i = this.first[s] as number; i < end; i++) {
				const c = this.chunks[i] as Chunk;
				if (c.state !== INTACT && c.state !== FITTED) continue;
				if (c.state === INTACT && this.masonry?.laid(i)) {
					// Laid in brick: the bricks it reaches, not the chunk.
					if (boxDistance(c.def, point) > radius + LAID_REACH) continue;
					if (this.knockBricks(i, point, radius)) {
						broke++;
						any = true;
						this.note(c.def, s);
					}
					continue;
				}
				const d = boxDistance(c.def, point);
				if (underfoot(c.def.kind) ? !inTheWay(c.def, d) : d > radius) continue;
				this.note(c.def, s);
				if (holds && this.holds(i, s)) continue;
				if (c.state === INTACT) broke++;
				const sent = {
					x: (dir.x / len) * fly + rng.range(-1, 1) * SMASH.scatter,
					y: (dir.y / len) * fly + rng.range(0, 1) * SMASH.scatter,
					z: (dir.z / len) * fly + rng.range(-1, 1) * SMASH.scatter,
				};
				this.loosen(i, sent, undefined, point);
				any = true;
			}
			if (any) {
				this.crumble(rng, () => ({
					x: (dir.x / len) * fly + rng.range(-1, 1) * SMASH.scatter,
					y: (dir.y / len) * fly + rng.range(0, 1) * SMASH.scatter,
					z: (dir.z / len) * fly + rng.range(-1, 1) * SMASH.scatter,
				}));
				this.assess(s, point, rng);
			}
		}
		return broke;
	}

	/**
	 * A blast: every intact chunk within `radius` of a point is blown away
	 * from it at `speed` (the nearer, the faster), and whatever that leaves
	 * unsupported comes down after. Returns how many chunks broke. (A strike
	 * is one too, but for it posts only crack: `holds`. See SMASH.postHolds.)
	 */
	blast(point: Vec3, radius: number, speed: number, rng: Rng, holds = false): number {
		this.loosened.length = 0;
		this.outer = 0;
		this.broken.clear();
		this.cracks = false;
		this.blow = ++this.blows;
		this.flung.clear();
		let broke = 0;
		for (let s = 0; s < this.first.length; s++) {
			if (!this.near(s, point, radius, this.reach)) continue;
			const end = (this.first[s] as number) + (this.frames[s] as Frame).footing.length;
			let any = false;
			for (let i = this.first[s] as number; i < end; i++) {
				const c = this.chunks[i] as Chunk;
				if (c.state !== INTACT && c.state !== FITTED) continue;
				if (c.state === INTACT && this.masonry?.laid(i)) {
					if (boxDistance(c.def, point) > radius + LAID_REACH) continue;
					if (this.knockBricks(i, point, radius)) {
						broke++;
						any = true;
						this.note(c.def, s);
					}
					continue;
				}
				const d = boxDistance(c.def, point);
				// (A floor takes more breaking than a wall, unless the blast is right on it.)
				if (d > (underfoot(c.def.kind) ? radius * 0.6 : radius)) continue;
				const dx = c.def.center.x - point.x;
				const dy = c.def.center.y - point.y;
				const dz = c.def.center.z - point.z;
				const len = maths.hypot(dx, dy, dz) || 1;
				const fly = speed * (1 - 0.5 * (d / radius));
				this.note(c.def, s);
				if (holds && this.holds(i, s)) continue;
				if (c.state === INTACT) broke++;
				const sent = {
					x: (dx / len) * fly + rng.range(-1, 1) * SMASH.scatter,
					y: (dy / len) * fly + rng.range(0.5, 1.5) * SMASH.scatter,
					z: (dz / len) * fly + rng.range(-1, 1) * SMASH.scatter,
				};
				this.loosen(i, sent, undefined, point);
				any = true;
			}
			if (any) {
				// (Bricks fly from where they were, away from the blast.)
				this.crumble(rng, (b) => {
					const dx = b.x - point.x;
					const dy = b.y - point.y;
					const dz = b.z - point.z;
					const len = maths.hypot(dx, dy, dz) || 1;
					const fly = speed * (1 - 0.5 * Math.min(1, len / radius));
					return {
						x: (dx / len) * fly + rng.range(-1, 1) * SMASH.scatter,
						y: (dy / len) * fly + rng.range(0.5, 1.5) * SMASH.scatter,
						z: (dz / len) * fly + rng.range(-1, 1) * SMASH.scatter,
					};
				});
				this.assess(s, point, rng);
			}
		}
		return broke;
	}

	/**
	 * A shockwave's front going by (see `Front`: the band it crossed this
	 * tick). Rubble lying in it is swept off the way the wave is going, at
	 * `speed` and `up` (m/s); furniture is sent flying; and standing walls,
	 * partitions and columns in it break, as long as they're within
	 * `breakWithin` metres of where the wave began and it has `budget` chunks
	 * left to break (floors and roofs it passes along, and leaves). Whatever
	 * that leaves unsupported comes down after. Returns how many standing
	 * chunks broke; `loosened` has everything that came loose, `swept` the
	 * rubble sent on.
	 */
	wave(w: Readonly<Front>, breakWithin: number, budget: number, speed: number, up: number, rng: Rng): number {
		this.loosened.length = 0;
		this.swept.length = 0;
		this.outer = 0;
		this.broken.clear();
		this.flung.clear();
		const fly = (x: number, z: number): Vec3 => {
			const rx = x - w.x;
			const rz = z - w.z;
			const d = maths.hypot(rx, rz) || 1;
			return {
				x: (rx / d) * speed + rng.range(-1, 1) * SMASH.scatter,
				y: up + rng.range(0, 1) * SMASH.scatter,
				z: (rz / d) * speed + rng.range(-1, 1) * SMASH.scatter,
			};
		};
		// What's already lying about: on its way.
		for (const i of this.loose) {
			const c = this.chunks[i] as Chunk;
			if (!c.body || c.section >= 0) continue;
			const at = c.body.translation();
			if (inFront(w, at.x, at.y, at.z, 0.5) < 0) continue;
			const v = fly(at.x, at.z);
			c.body.setLinvel(v, true);
			c.body.setAngvel({ x: v.z * 0.6, y: 0, z: -v.x * 0.6 }, true);
			this.swept.push(i);
		}
		let broke = 0;
		const origin = { x: w.x, y: w.y, z: w.z };
		for (let s = 0; s < this.first.length; s++) {
			if (!this.near(s, origin, w.to, this.reach)) continue;
			const end = (this.first[s] as number) + (this.frames[s] as Frame).footing.length;
			let any = false;
			for (let i = this.first[s] as number; i < end; i++) {
				const c = this.chunks[i] as Chunk;
				if (c.state !== INTACT && c.state !== FITTED) continue;
				if (c.state === INTACT && underfoot(c.def.kind)) continue;
				const at = c.def.center;
				const d = inFront(w, at.x, at.y, at.z, Math.max(c.def.half.x, c.def.half.z));
				if (d < 0) continue;
				if (c.state === INTACT) {
					if (d > breakWithin || broke >= budget) continue;
					broke++;
				}
				this.note(c.def, s);
				if (c.state === INTACT && this.masonry?.laid(i)) {
					// A wall of bricks the wave reaches comes out brick by brick, all of it.
					this.clearBricks(i);
					any = true;
					continue;
				}
				this.loosen(i, fly(at.x, at.z));
				any = true;
			}
			if (any) {
				this.crumble(rng, (b) => fly(b.x, b.z));
				this.assess(s, origin, rng);
			}
		}
		return broke;
	}

	/** Does a chunk hold, this blow? A post does the first time, and all of it's cracked by it (see SMASH.postHolds). */
	private holds(i: number, structure: number): boolean {
		if ((this.chunks[i] as Chunk).def.kind !== "column") return false;
		const by = this.crackedBy.get(i);
		if (by !== undefined) return by === this.blow;
		const first = this.first[structure] as number;
		const { bucket } = this.frames[structure] as Frame;
		const post = bucket[i - first];
		for (const [k, b] of bucket.entries()) if (b === post) this.crackedBy.set(first + k, this.blow);
		this.cracks = true;
		this.version++;
		return true;
	}

	/** One more of what the blow has broken, for `went`. */
	private note(def: Readonly<ChunkDef>, structure: number): void {
		const made = madeFrom(def, (this.structures[structure] as StructureDef).palette);
		this.broken.set(made, (this.broken.get(made) ?? 0) + 1);
	}

	/** What the last smash, blast, wave or knock broke: what most of it was made of, and whether any glass went with it. */
	went(): { made: Made; glass: boolean } {
		let made: Made = "concrete";
		let most = 0;
		for (const [what, n] of this.broken) {
			if (n <= most) continue;
			most = n;
			made = what;
		}
		return { made, glass: this.broken.has("glass") };
	}

	/** What the walls of the building at (or right by) a point are made of. */
	madeAt(point: Readonly<Vec3>): Made {
		const s = this.first.findIndex((_, k) => this.near(k, point, 0.6));
		return s < 0 ? "concrete" : WALL_MADE[(this.structures[s] as StructureDef).palette];
	}

	/** Does any standing chunk lie across the straight line between two points? */
	between(a: Readonly<Vec3>, b: Readonly<Vec3>): boolean {
		const dx = b.x - a.x;
		const dy = b.y - a.y;
		const dz = b.z - a.z;
		const reach = maths.hypot(dx, dz);
		for (let s = 0; s < this.first.length; s++) {
			if (!this.near(s, a, reach)) continue;
			const end = (this.first[s] as number) + (this.frames[s] as Frame).footing.length;
			for (let i = this.first[s] as number; i < end; i++) {
				const c = this.chunks[i] as Chunk;
				if (c.state !== INTACT) continue;
				const parts = this.masonry?.partsOf(i);
				for (const box of parts ?? [c.def]) {
					// (The line against the box, a side at a time: the part of it inside all three is inside the box.)
					let t0 = 0;
					let t1 = 1;
					const lo = [box.center.x - box.half.x, box.center.y - box.half.y, box.center.z - box.half.z];
					const hi = [box.center.x + box.half.x, box.center.y + box.half.y, box.center.z + box.half.z];
					const from = [a.x, a.y, a.z];
					const along = [dx, dy, dz];
					for (let k = 0; k < 3 && t0 <= t1; k++) {
						const o = from[k] as number;
						const v = along[k] as number;
						if (Math.abs(v) < 1e-9) {
							if (o < (lo[k] as number) || o > (hi[k] as number)) t1 = -1;
							continue;
						}
						const p = ((lo[k] as number) - o) / v;
						const q = ((hi[k] as number) - o) / v;
						t0 = Math.max(t0, Math.min(p, q));
						t1 = Math.min(t1, Math.max(p, q));
					}
					if (t0 <= t1) return true;
				}
			}
		}
		return false;
	}

	/** Is any intact chunk within `radius` of a point? (`but`: one that isn't a step of that flight of stairs.) */
	touching(point: Vec3, radius: number, but: Readonly<Flight> | null = null): boolean {
		for (let s = 0; s < this.first.length; s++) {
			if (!this.near(s, point, radius)) continue;
			const end = (this.first[s] as number) + (this.frames[s] as Frame).footing.length;
			for (let i = this.first[s] as number; i < end; i++) {
				const c = this.chunks[i] as Chunk;
				if (c.state !== INTACT || boxDistance(c.def, point) > radius) continue;
				if (but && this.isStep(i, but)) continue;
				const parts = this.masonry?.partsOf(i);
				if (!parts || parts.some((b) => boxDistance(b, point) <= radius)) return true;
			}
		}
		return false;
	}

	/**
	 * A body (an upright capsule: its feet at `feet`, so tall, so thick, moving
	 * at `vel`) knocks flying whatever furniture it is standing in. Returns
	 * how many things it sent.
	 */
	knock(feet: Vec3, height: number, radius: number, vel: Vec3, rng: Rng): number {
		let sent = 0;
		this.broken.clear();
		const K = STRUCTURE.knock;
		for (let s = 0; s < this.first.length; s++) {
			if (!this.near(s, feet, radius)) continue;
			const end = (this.first[s] as number) + (this.frames[s] as Frame).footing.length;
			for (let i = this.first[s] as number; i < end; i++) {
				const c = this.chunks[i] as Chunk;
				if (c.state !== FITTED || c.def.outside) continue;
				const d = c.def;
				// (A rug is walked over.)
				if (2 * d.half.y < K.flat) continue;
				if (feet.y + height < d.center.y - d.half.y || feet.y > d.center.y + d.half.y) continue;
				const dx = Math.max(0, Math.abs(feet.x - d.center.x) - d.half.x);
				const dz = Math.max(0, Math.abs(feet.z - d.center.z) - d.half.z);
				if (maths.hypot(dx, dz) > radius) continue;
				// The way they're going, or straight away from them if they're hardly moving.
				let vx = vel.x * K.carry;
				let vz = vel.z * K.carry;
				if (maths.hypot(vx, vz) < K.least) {
					const ax = d.center.x - feet.x;
					const az = d.center.z - feet.z;
					const far = maths.hypot(ax, az);
					const [ux, uz] = far > 1e-3 ? [ax / far, az / far] : [1, 0];
					vx = ux * K.least;
					vz = uz * K.least;
				}
				// (Not into a wall it stands against, though: along it, further to the side of them that it's on already.)
				if (this.backed(d, vx, 0)) [vx, vz] = [0, this.aside(d, vx, vz, d.center.z - feet.z, false)];
				if (this.backed(d, 0, vz)) [vx, vz] = [this.aside(d, vz, vx, d.center.x - feet.x, true), 0];
				this.loosen(i, { x: vx + rng.range(-0.6, 0.6), y: K.up + rng.range(0, 1), z: vz + rng.range(-0.6, 0.6) });
				this.note(d, s);
				sent++;
			}
		}
		return sent;
	}

	/**
	 * Something going by the outside of a building takes with it whatever it touches there (`ChunkDef.outside`): a body
	 * (standing `tall` from `at` up), a strike, a thing in flight. It has touched what's within `radius` of it, now or
	 * anywhere on its way in the next few ticks (COMES_OFF.ahead) at `vel`, so nothing's ever drawn inside one. Whatever
	 * comes off is in `loosened`. Returns how many did.
	 */
	brush(at: Readonly<Vec3>, tall: number, radius: number, vel: Readonly<Vec3>, rng: Rng): number {
		this.loosened.length = 0;
		this.broken.clear();
		const C = COMES_OFF;
		const on = C.ahead / 60;
		const far = maths.hypot(vel.x, vel.y, vel.z) * on;
		const steps = Math.ceil(far / 0.25);
		for (let s = 0; s < this.first.length; s++) {
			const { outside } = this.frames[s] as Frame;
			if (outside.length === 0 || !this.near(s, at, radius + far, this.reach)) continue;
			for (const { chunk } of outside) {
				const i = (this.first[s] as number) + chunk;
				const c = this.chunks[i] as Chunk;
				if (c.state !== FITTED) continue;
				const { center, half } = c.def;
				let touched = false;
				for (let k = 0; k <= steps && !touched; k++) {
					const t = steps === 0 ? 0 : (on * k) / steps;
					const dx = Math.max(0, Math.abs(at.x + vel.x * t - center.x) - half.x);
					const y = at.y + vel.y * t;
					const dy = Math.max(0, center.y - half.y - (y + tall), y - (center.y + half.y));
					const dz = Math.max(0, Math.abs(at.z + vel.z * t - center.z) - half.z);
					touched = dx * dx + dy * dy + dz * dz <= radius * radius;
				}
				if (!touched) continue;
				const light = Math.min(1, C.light / (weightOf(c.def.fitting) ?? 1));
				const share = C.carry * light;
				const rise = Math.max(0, vel.y);
				this.note(c.def, s);
				const to = {
					x: vel.x * share + rng.range(-0.4, 0.4),
					y: Math.min(C.rises, rise * share + C.up * light),
					z: vel.z * share + rng.range(-0.4, 0.4),
				};
				this.loosen(i, to, C.off + C.aside * light * rise);
			}
		}
		return this.loosened.length;
	}

	/** Something loose goes up no faster than this (m/s) from here on, whatever has got under it. */
	keepDown(i: number, most: number): void {
		const { state, body } = this.chunks[i] as Chunk;
		if (state !== LOOSE || !body) return;
		const v = body.linvel();
		if (v.y > most) body.setLinvel({ x: v.x, y: most, z: v.z }, true);
	}

	/** Something loose goes to pieces where it is: only splinters of it are left (`inPieces`, for whoever draws them). */
	shatter(i: number): void {
		const k = this.loose.indexOf(i);
		const c = this.chunks[i] as Chunk;
		if (k < 0 || c.section >= 0) return;
		this.loose.splice(k, 1);
		this.unhook(c);
		c.state = GONE;
		this.pieces.add(i);
	}

	/** Did it go to pieces where it landed (and wasn't only cleared away)? */
	inPieces(i: number): boolean {
		return this.pieces.has(i);
	}

	/** Is a wall hard up against a piece of furniture, that way along x or z? */
	private backed(d: ChunkDef, x: number, z: number): boolean {
		if (Math.abs(x) + Math.abs(z) < 0.5) return false;
		const past = STRUCTURE.knock.wall;
		const at = {
			x: d.center.x + Math.sign(x) * (d.half.x + past),
			y: d.center.y,
			z: d.center.z + Math.sign(z) * (d.half.z + past),
		};
		return this.touching(at, past);
	}

	/**
	 * How fast it goes along x (or z) in place of `into` a wall: on the way it was `going`, or `off` to one side; or back
	 * the other way, if there's a wall there too.
	 */
	private aside(d: ChunkDef, into: number, going: number, off: number, alongX: boolean): number {
		const side = (Math.abs(going) > 0.5 ? going : off) < 0 ? -1 : 1;
		const speed = side * Math.max(Math.abs(into), Math.abs(going));
		return this.backed(d, alongX ? speed : 0, alongX ? 0 : speed) ? -speed : speed;
	}

	/**
	 * A tick on (call before the physics step): sections that landed last tick
	 * break up, and take the floor under them along if they're heavy enough;
	 * whatever has hung as long as it can comes down. Fills `fell` and
	 * `landings` for whoever wants to know.
	 */
	step(rng: Rng): void {
		this.clock++;
		this.fell.x = 0;
		this.fell.y = 0;
		this.fell.z = 0;
		this.fell.chunks = 0;
		this.landings.length = 0;
		this.cameOff.length = 0;
		for (let n = 0; n < this.sections.length; n++) {
			const sec = this.sections[n];
			if (!sec) continue;
			// (One that has come to rest without ever landing hard, wedged or set down on something, breaks up where it is too.)
			if (sec.landed > 0 || sec.still >= STILL) this.land(n, sec, rng);
			else this.sweep(sec);
		}
		if (this.pending.length === 0) return;
		const waiting: Pending[] = [];
		for (const p of this.pending) {
			if (p.due > this.clock) waiting.push(p);
			else {
				for (const i of p.chunks) this.waiting.delete(i);
				this.drop(p.chunks, rng);
			}
		}
		this.pending = waiting;
		// (Bricks left with nothing under them by what came down, come down after it.)
		if (this.masonry?.dirty) {
			this.flung.clear();
			this.crumble(rng, () => ({ x: 0, y: 0, z: 0 }));
			for (const s of this.emptied) {
				const st = this.structures[s] as StructureDef;
				this.assess(s, { x: st.center.x, y: st.height / 2, z: st.center.z }, rng);
			}
		}
		if (this.fell.chunks > 0) {
			this.fell.x /= this.fell.chunks;
			this.fell.y /= this.fell.chunks;
			this.fell.z /= this.fell.chunks;
		}
	}

	/**
	 * A section on its way down flattens the furniture it comes down on:
	 * nothing in a room holds a floor up. (What it flattens is gone: `crushed`
	 * counts it, for whoever draws the splinters.)
	 */
	private sweep(sec: Section): void {
		for (const m of sec.members) {
			if (m < 0) continue;
			const d = (this.chunks[m] as Chunk).def;
			const o = m * 7;
			const x = this.now[o] as number;
			const y = this.now[o + 1] as number;
			const z = this.now[o + 2] as number;
			const tall = Math.max(d.half.y, 0.3) + 0.25;
			const under = (i: number, fx: number, fy: number, fz: number) => {
				const f = (this.chunks[i] as Chunk).def;
				const reach = Math.max(f.half.x, f.half.y, f.half.z);
				return (
					Math.abs(fx - x) <= d.half.x + Math.min(f.half.x, reach) &&
					Math.abs(fz - z) <= d.half.z + Math.min(f.half.z, reach) &&
					fy < y &&
					y - fy <= tall + reach
				);
			};
			for (let s = 0; s < this.first.length; s++) {
				const b = this.reach[s] as Box;
				if (x < b.min.x - 1 || x > b.max.x + 1 || z < b.min.z - 1 || z > b.max.z + 1) continue;
				const end = (this.first[s] as number) + (this.frames[s] as Frame).footing.length;
				for (let i = this.first[s] as number; i < end; i++) {
					const c = this.chunks[i] as Chunk;
					if (c.state !== FITTED || !under(i, c.def.center.x, c.def.center.y, c.def.center.z)) continue;
					this.unhook(c);
					c.state = GONE;
					this.crushed++;
					this.version++;
				}
			}
			for (let k = this.loose.length - 1; k >= 0; k--) {
				const i = this.loose[k] as number;
				const c = this.chunks[i] as Chunk;
				if (c.def.kind !== "fitting" || c.section >= 0) continue;
				if (!under(i, this.now[i * 7] as number, this.now[i * 7 + 1] as number, this.now[i * 7 + 2] as number))
					continue;
				this.loose.splice(k, 1);
				this.unhook(c);
				c.state = GONE;
				this.crushed++;
			}
		}
	}

	/** Record where every loose chunk is (call once per tick, after the physics step). */
	afterStep(): void {
		this.before.set(this.now);
		const now = this.now;
		for (const i of this.loose) {
			const c = this.chunks[i] as Chunk;
			if (!c.body || c.section >= 0) continue;
			const t = c.body.translation();
			const r = c.body.rotation();
			const o = i * 7;
			now[o] = t.x;
			now[o + 1] = t.y;
			now[o + 2] = t.z;
			now[o + 3] = r.x;
			now[o + 4] = r.y;
			now[o + 5] = r.z;
			now[o + 6] = r.w;
		}
		for (const sec of this.sections) {
			if (!sec) continue;
			const t = sec.body.translation();
			const r = sec.body.rotation();
			for (const [m, i] of sec.members.entries()) {
				if (i < 0) continue;
				const lx = sec.offsets[m * 3] as number;
				const ly = sec.offsets[m * 3 + 1] as number;
				const lz = sec.offsets[m * 3 + 2] as number;
				// (The offset, turned by the section's rotation.)
				const tx = 2 * (r.y * lz - r.z * ly);
				const ty = 2 * (r.z * lx - r.x * lz);
				const tz = 2 * (r.x * ly - r.y * lx);
				const o = i * 7;
				now[o] = t.x + lx + r.w * tx + (r.y * tz - r.z * ty);
				now[o + 1] = t.y + ly + r.w * ty + (r.z * tx - r.x * tz);
				now[o + 2] = t.z + lz + r.w * tz + (r.x * ty - r.y * tx);
				now[o + 3] = r.x;
				now[o + 4] = r.y;
				now[o + 5] = r.z;
				now[o + 6] = r.w;
			}
			// Falling, and then suddenly not: it has landed.
			// (All at once on something hard, or over a few ticks onto rubble.)
			const vy = sec.body.linvel().y;
			sec.peak = Math.min(sec.peak, vy);
			if (sec.landed === 0) {
				if (vy - sec.vy >= STRUCTURE.landSpeed) sec.landed = -sec.vy;
				else if (-sec.peak >= STRUCTURE.landSpeed && vy > sec.peak * 0.35) sec.landed = -sec.peak;
			}
			sec.vy = vy;
			const v = sec.body.linvel();
			sec.still = maths.hypot(v.x, v.y, v.z) < 0.4 ? sec.still + 1 : 0;
		}
	}

	/**
	 * Is a falling section coming down on a body (an upright capsule)? One of
	 * its chunks over them and at their height, or just above.
	 */
	over(sec: Section, feet: Vec3, height: number, radius: number): boolean {
		for (const i of sec.members) {
			if (i < 0) continue;
			const d = (this.chunks[i] as Chunk).def;
			const o = i * 7;
			const reach = Math.max(d.half.x, d.half.z) * 0.8 + radius;
			if (maths.hypot((this.now[o] as number) - feet.x, (this.now[o + 2] as number) - feet.z) > reach) continue;
			const y = this.now[o + 1] as number;
			const tall = Math.max(d.half.y, Math.min(d.half.x, d.half.z));
			if (y - tall <= feet.y + height + 0.25 && y + tall >= feet.y + 0.3) return true;
		}
		return false;
	}

	/** Where a section is (the middle of its chunks), its underside, and how far it reaches from its middle. */
	whereabouts(sec: Section, out: { x: number; y: number; z: number; radius: number }): void {
		let n = 0;
		out.x = 0;
		out.z = 0;
		out.y = Number.POSITIVE_INFINITY;
		for (const i of sec.members) {
			if (i < 0) continue;
			const d = (this.chunks[i] as Chunk).def;
			out.x += this.now[i * 7] as number;
			out.z += this.now[i * 7 + 2] as number;
			out.y = Math.min(out.y, (this.now[i * 7 + 1] as number) - Math.min(d.half.x, d.half.y, d.half.z));
			n++;
		}
		out.x /= Math.max(1, n);
		out.z /= Math.max(1, n);
		out.radius = 0;
		for (const i of sec.members) {
			if (i < 0) continue;
			const d = (this.chunks[i] as Chunk).def;
			const far = maths.hypot((this.now[i * 7] as number) - out.x, (this.now[i * 7 + 2] as number) - out.z);
			out.radius = Math.max(out.radius, far + Math.max(d.half.x, d.half.z));
		}
	}

	/**
	 * Look at a building after something has broken in it: whatever no longer
	 * has anything to hold it up (see `settle`) is given a moment, then comes
	 * down, in sections, the nearest to the break first.
	 */
	private assess(s: number, point: Vec3, rng: Rng): void {
		const frame = this.frames[s] as Frame;
		const first = this.first[s] as number;
		const held = this.held[s] as Uint8Array;
		const chunks = this.chunks;
		const standing = (i: number) => {
			const c = chunks[first + i] as Chunk;
			return (c.state === INTACT || c.state === FITTED) && c.due < 0;
		};
		settle(frame, standing, held);
		const going: number[] = [];
		for (let i = 0; i < held.length; i++) if (held[i] === ADRIFT && standing(i)) going.push(i);
		if (going.length === 0) return;
		const taken = new Set<number>();
		const lost = new Set(going);
		for (const start of going) {
			if (taken.has(start)) continue;
			// Everything going that touches this one and is part of the same stretch of wall or floor.
			const bucket = frame.bucket[start];
			const section = [start];
			taken.add(start);
			// (If it touches a part of that stretch already on its way, it goes with that.)
			let joins: Pending | undefined;
			for (let k = 0; k < section.length; k++) {
				const u = section[k] as number;
				for (const list of [frame.over[u] as number[], frame.beside[u] as number[]]) {
					for (const v of list) {
						if (frame.bucket[v] !== bucket) continue;
						joins ??= this.waiting.get(first + v);
						if (taken.has(v) || !lost.has(v)) continue;
						taken.add(v);
						section.push(v);
					}
				}
			}
			if (joins) {
				for (const i of section) {
					(chunks[first + i] as Chunk).due = joins.due;
					joins.chunks.push(first + i);
					this.waiting.set(first + i, joins);
				}
				continue;
			}
			let x = 0;
			let y = 0;
			let z = 0;
			for (const i of section) {
				const c = (chunks[first + i] as Chunk).def.center;
				x += c.x;
				y += c.y;
				z += c.z;
			}
			const n = section.length;
			const far = maths.hypot(x / n - point.x, y / n - point.y, z / n - point.z);
			const { kind, outside } = (chunks[first + start] as Chunk).def;
			const wait = flat(kind) || (kind === "fitting" && !outside) ? STRUCTURE.floorWait : STRUCTURE.wait;
			const due = this.clock + wait + Math.round(far * STRUCTURE.spread + rng.range(0, STRUCTURE.jitter));
			const members = section.map((i) => first + i);
			const entry = { due, chunks: members };
			for (const i of members) {
				(chunks[i] as Chunk).due = due;
				this.waiting.set(i, entry);
			}
			this.pending.push(entry);
		}
	}

	/** Chunks that have hung as long as they can come away: one alone as a loose chunk, several as one section. */
	private drop(chunks: number[], rng: Rng): void {
		const members = chunks.filter((i) => {
			const state = (this.chunks[i] as Chunk).state;
			return state === INTACT || state === FITTED;
		});
		if (members.length === 0) return;
		const [only] = members;
		if (only !== undefined && this.def(only).outside) {
			// (Never more than the one: each is a section of its own.)
			this.cameOff.push(only);
			this.loosen(only, { x: rng.range(-0.3, 0.3), y: 0, z: rng.range(-0.3, 0.3) });
			return;
		}
		let x = 0;
		let y = 0;
		let z = 0;
		for (const i of members) {
			const c = (this.chunks[i] as Chunk).def.center;
			x += c.x;
			y += c.y;
			z += c.z;
		}
		const n = members.length;
		x /= n;
		y /= n;
		z /= n;
		this.fell.x += x * n;
		this.fell.y += y * n;
		this.fell.z += z * n;
		this.fell.chunks += n;
		// A wall goes over outward, away from the middle of its building (one between rooms, either way);
		// a floor comes straight down, all but flat. (Nothing turns in the plane of the wall or floor it was
		// part of: that would wedge it in the hole it has to come out of.)
		const lead = this.chunks[members[0] as number] as Chunk;
		const def = lead.def;
		const home = this.structures[lead.structure] as StructureDef;
		const push = { x: 0, y: 0, z: 0 };
		const spin = { x: 0, y: 0, z: 0 };
		if (def.kind === "wall" || def.kind === "window" || def.kind === "partition") {
			const out =
				def.kind === "partition" ? rng.range(0.2, 0.5) * (rng.next() < 0.5 ? -1 : 1) : 0.9 + rng.range(0, 0.6);
			// (Of the building, or of what stands on its roof.)
			const middle = home.top && def.center.y > home.top.base ? home.top.center : home.center;
			if (def.half.x < def.half.z) {
				const side = def.kind === "partition" ? 1 : Math.sign(def.center.x - middle.x) || 1;
				push.x = side * out;
				spin.z = -side * out * 0.5;
			} else {
				const side = def.kind === "partition" ? 1 : Math.sign(def.center.z - middle.z) || 1;
				push.z = side * out;
				spin.x = side * out * 0.5;
			}
		} else if (def.kind !== "column") {
			spin.x = rng.range(-0.12, 0.12);
			spin.z = rng.range(-0.12, 0.12);
		}
		if (n === 1) {
			const one = members[0] as number;
			const vel = { x: push.x + rng.range(-0.3, 0.3), y: 0, z: push.z + rng.range(-0.3, 0.3) };
			// (A wall with bricks out of it comes away as the bricks it has left.)
			if (this.masonry?.partsOf(one)) this.shatterLaid(one, 0, 0, 0, () => vel, rng);
			else this.loosen(one, vel);
			return;
		}
		const body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic().setTranslation(x, y, z).setLinvel(push.x, push.y, push.z).setAngvel(spin),
		);
		const sec: Section = {
			body,
			structure: lead.structure,
			members,
			offsets: [],
			count: n,
			vy: 0,
			peak: 0,
			hit: 0,
			landed: 0,
			still: 0,
		};
		let index = this.sections.indexOf(null);
		if (index < 0) index = this.sections.length;
		this.sections[index] = sec;
		for (const i of members) {
			const c = this.chunks[i] as Chunk;
			const at = c.def.center;
			sec.offsets.push(at.x - x, at.y - y, at.z - z);
			// (A wall with bricks out of it falls as what's left of it.)
			const parts = this.masonry?.partsOf(i);
			this.unhook(c);
			if (parts) {
				c.parts = parts.map((box) => {
					const part = this.world.createCollider(
						this.shape({ center: box.center, half: box.half, kind: c.def.kind }, SECTION_INSET)
							.setTranslation(box.center.x - x, box.center.y - y, box.center.z - z)
							.setCollisionGroups(FALLING),
						body,
					);
					this.byCollider.set(part.handle, i);
					return part;
				});
			} else {
				c.collider = this.world.createCollider(
					this.shape(c.def, SECTION_INSET)
						.setTranslation(at.x - x, at.y - y, at.z - z)
						.setCollisionGroups(FALLING),
					body,
				);
				this.byCollider.set(c.collider.handle, i);
			}
			c.state = LOOSE;
			c.section = index;
			this.loose.push(i);
		}
		this.version++;
		this.trim();
	}

	/**
	 * A section has landed: it breaks up into its chunks, each a body of its
	 * own. If it was heavy and fast enough and what it landed on is a floor
	 * (or a roof), that breaks under it, and whatever that held is next.
	 */
	private land(index: number, sec: Section, rng: Rng): void {
		const at = { x: 0, y: 0, z: 0, radius: 0 };
		this.whereabouts(sec, at);
		const speed = sec.landed;
		const P = STRUCTURE.pancake;
		let broke = 0;
		const live = sec.members.filter((i) => i >= 0);
		if (live.length >= P.chunks && speed >= P.speed) {
			// Its footprint: the box round where its chunks are now.
			let x0 = Number.POSITIVE_INFINITY;
			let x1 = Number.NEGATIVE_INFINITY;
			let z0 = Number.POSITIVE_INFINITY;
			let z1 = Number.NEGATIVE_INFINITY;
			for (const i of live) {
				const d = (this.chunks[i] as Chunk).def;
				const r = Math.max(d.half.x, d.half.z) * 0.7;
				x0 = Math.min(x0, (this.now[i * 7] as number) - r);
				x1 = Math.max(x1, (this.now[i * 7] as number) + r);
				z0 = Math.min(z0, (this.now[i * 7 + 2] as number) - r);
				z1 = Math.max(z1, (this.now[i * 7 + 2] as number) + r);
			}
			for (let s = 0; s < this.first.length; s++) {
				if (!this.near(s, at, at.radius)) continue;
				const end = (this.first[s] as number) + (this.frames[s] as Frame).footing.length;
				let any = false;
				for (let i = this.first[s] as number; i < end; i++) {
					const c = this.chunks[i] as Chunk;
					if (c.state !== INTACT || !underfoot(c.def.kind)) continue;
					const d = c.def;
					const top = d.center.y + d.half.y;
					if (top > at.y + 0.25 || top < at.y - P.under) continue;
					if (d.center.x < x0 - P.reach || d.center.x > x1 + P.reach) continue;
					if (d.center.z < z0 - P.reach || d.center.z > z1 + P.reach) continue;
					this.loosen(i, { x: rng.range(-0.5, 0.5), y: -speed * 0.5, z: rng.range(-0.5, 0.5) });
					broke++;
					any = true;
				}
				if (any) this.assess(s, at, rng);
			}
		}
		this.landings.push({
			structure: sec.structure,
			x: at.x,
			y: at.y,
			z: at.z,
			radius: at.radius,
			speed,
			chunks: live.length,
			broke,
		});
		// Into its chunks: each goes on from where it is, the way that part of the section was going.
		const v = sec.body.linvel();
		const w = sec.body.angvel();
		const t = sec.body.translation();
		const r = sec.body.rotation();
		this.world.removeRigidBody(sec.body);
		this.sections[index] = null;
		this.flung.clear();
		this.fallen.clear();
		for (const i of live) {
			const c = this.chunks[i] as Chunk;
			const o = i * 7;
			if (c.parts) {
				// A wall with bricks out of it breaks up into the bricks it has left, where it landed.
				for (const part of c.parts) this.byCollider.delete(part.handle);
				c.parts = null;
				c.section = -1;
				const k = this.loose.indexOf(i);
				if (k >= 0) this.loose.splice(k, 1);
				const at = c.def.center;
				this.shatterLaid(
					i,
					(this.now[o] as number) - at.x,
					(this.now[o + 1] as number) - at.y,
					(this.now[o + 2] as number) - at.z,
					() => ({ x: v.x * 0.5 + rng.range(-1.2, 1.2), y: rng.range(0.5, 2), z: v.z * 0.5 + rng.range(-1.2, 1.2) }),
					rng,
				);
				continue;
			}
			const px = (this.now[o] as number) - t.x;
			const py = (this.now[o + 1] as number) - t.y;
			const pz = (this.now[o + 2] as number) - t.z;
			if (c.collider) this.byCollider.delete(c.collider.handle);
			// Each a lump of rubble, or only dust, as a chunk broken loose on its own is (see `loosen`).
			if (c.def.kind !== "fitting" && !leavesLump(c.def, i)) {
				c.collider = null;
				c.section = -1;
				c.state = GONE;
				const k = this.loose.indexOf(i);
				if (k >= 0) this.loose.splice(k, 1);
				continue;
			}
			c.lump = lumpOf(c.def, i);
			c.body = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.dynamic()
					.setLinearDamping(c.lump ? SMASH.rubble.damping : 0)
					.setAngularDamping(c.lump ? SMASH.rubble.spinDamping : 0)
					.setTranslation(this.now[o] as number, this.now[o + 1] as number, this.now[o + 2] as number)
					.setRotation(r)
					.setLinvel(
						(v.x + w.y * pz - w.z * py) * 0.6 + rng.range(-1, 1),
						(v.y + w.z * px - w.x * pz) * 0.6 + rng.range(0, 1.2),
						(v.z + w.x * py - w.y * px) * 0.6 + rng.range(-1, 1),
					)
					.setAngvel({ x: w.x + rng.range(-1.5, 1.5), y: w.y, z: w.z + rng.range(-1.5, 1.5) }),
			);
			c.collider = this.world.createCollider(this.shape(this.asIs(c)).setCollisionGroups(RUBBLE), c.body);
			this.byCollider.set(c.collider.handle, i);
			c.section = -1;
		}
	}

	/** Take a chunk's body out of the world (its own, or its place in a section). */
	private unhook(c: Chunk): void {
		if (c.parts) {
			for (const part of c.parts) {
				this.byCollider.delete(part.handle);
				this.world.removeCollider(part, false);
			}
			c.parts = null;
		}
		if (c.collider) this.byCollider.delete(c.collider.handle);
		if (c.section >= 0) {
			const sec = this.sections[c.section];
			if (sec) {
				if (c.collider) this.world.removeCollider(c.collider, true);
				const m = sec.members.indexOf(this.chunks.indexOf(c));
				if (m >= 0) sec.members[m] = -1;
				if (sec.members.every((i) => i < 0)) {
					this.world.removeRigidBody(sec.body);
					this.sections[c.section] = null;
				}
			}
			c.section = -1;
		} else if (c.body) this.world.removeRigidBody(c.body);
		else if (c.collider) this.world.removeCollider(c.collider, false);
		c.body = null;
		c.collider = null;
	}

	/**
	 * It breaks loose, at this velocity (and what was hung on a wall, off that at `off` at least), turning as a blow there
	 * (`from`) has it turn (with none, rolling the way it goes).
	 */
	private loosen(i: number, to: Readonly<Vec3>, off: number = COMES_OFF.off, from: Readonly<Vec3> | null = null): void {
		const c = this.chunks[i] as Chunk;
		if (c.state !== INTACT && c.state !== FITTED) return;
		const vel = { ...to };
		if (c.def.outside === "hung") {
			// (Off the wall it was on, whatever struck it: never into it.)
			const [nx, nz] = outOf(c.def.turn ?? 0);
			const short = Math.max(0, off - (vel.x * nx + vel.z * nz));
			vel.x += nx * short;
			vel.z += nz * short;
		}
		if (c.state === INTACT && (c.def.kind === "wall" || c.def.kind === "window")) this.outer++;
		// (What it held up of the brickwork beside it is looked at again.)
		this.masonry?.touch(i);
		// Out of the building, and a body of its own from here on: a lump of what it was, or only dust.
		this.unhook(c);
		if (c.def.kind !== "fitting" && !leavesLump(c.def, i)) {
			c.state = GONE;
			this.version++;
			return;
		}
		c.lump = lumpOf(c.def, i);
		c.state = LOOSE;
		const at = c.def.center;
		c.body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setLinearDamping(c.lump ? SMASH.rubble.damping : 0)
				.setAngularDamping(c.lump ? SMASH.rubble.spinDamping : 0)
				.setTranslation(at.x, at.y, at.z)
				.setLinvel(vel.x, vel.y, vel.z)
				.setAngvel(from ? spunBy(c.def, from, vel) : { x: vel.z * 0.6, y: 0, z: -vel.x * 0.6 }),
		);
		c.collider = this.world.createCollider(this.shape(this.asIs(c)).setCollisionGroups(RUBBLE), c.body);
		this.byCollider.set(c.collider.handle, i);
		this.loose.push(i);
		this.loosened.push(i);
		this.version++;
		this.trim();
	}

	/** Too much debris: clear the oldest. */
	private trim(): void {
		// (Loose bricks have a limit of their own: see `throwBrick`.)
		while (this.loose.length - this.looseBricks > SMASH.maxLoose) {
			const k = this.loose.findIndex((i) => i < this.brickFirst);
			const old = this.loose[k] as number;
			this.loose.splice(k, 1);
			const o = this.chunks[old] as Chunk;
			this.unhook(o);
			o.state = GONE;
		}
	}

	/**
	 * What a round leaves of the buildings, for the next to be built from (see `Wreck`): every chunk that's out of its
	 * place, or won't be in it for long; and of those that lie about, or will, the ones that `stay`. (Loose bricks are
	 * swept up.)
	 */
	remains(stays: (chunk: number, x: number, z: number) => boolean): Omit<Wreck, "things"> {
		const down: number[] = [];
		const lying: Lain[] = [];
		const cracked: number[] = [];
		const laid: { chunk: number; left: string }[] = [];
		for (let i = 0; i < this.brickFirst; i++) {
			const c = this.chunks[i] as Chunk;
			if ((c.state === INTACT || c.state === FITTED) && c.due < 0) {
				if (this.cracked(i)) cracked.push(i);
				const left = this.masonry?.remaining(i);
				if (left) laid.push({ chunk: i, left });
				continue;
			}
			down.push(i);
			if (c.state === GONE || this.masonry?.laid(i)) continue;
			if (c.def.kind !== "fitting" && !leavesLump(c.def, i)) continue;
			const [x, y, z, qx, qy, qz, qw] = this.now.subarray(i * 7, i * 7 + 7) as unknown as Seven;
			if (!stays(i, x, z)) continue;
			const { center, half } = c.def;
			const lie = lieOf({ x: qx, y: qy, z: qz, w: qw });
			const tall = upward(c.lump ?? lumpOf(c.def, i) ?? half, lie.up);
			const told = (metres: number) => Math.round(metres * LAIN) + 0;
			lying.push({ chunk: i, x: told(x - center.x), z: told(z - center.z), y: Math.max(0, told(y - tall)), ...lie });
		}
		return { down, lying, cracked, laid };
	}

	/**
	 * Take the buildings down to what a round left of them (see `Wreck`), before there's anybody about: what was down is
	 * down, with whatever only that held up, and what lay about is put back there, to come to rest (but for what's
	 * `cleared` away since).
	 */
	leaveAs(
		{ down, lying, cracked, laid }: Omit<Wreck, "things">,
		cleared: (x: number, z: number) => boolean = () => false,
	): void {
		const m = this.masonry;
		const hurt = new Set<number>();
		const known = (i: number) => i >= 0 && i < this.brickFirst;
		for (const { chunk, left } of laid) {
			if (!known(chunk)) continue;
			m?.put(chunk, left);
			hurt.add(this.structureOf(chunk));
		}
		for (const i of down) {
			if (!known(i)) continue;
			this.takeDown(i);
			hurt.add(this.structureOf(i));
		}
		for (let again = true; again; ) {
			again = false;
			this.comeApart();
			for (const s of hurt) {
				const first = this.first[s] as number;
				const held = this.held[s] as Uint8Array;
				const standing = (k: number) => {
					const { state } = this.chunks[first + k] as Chunk;
					return state === INTACT || state === FITTED;
				};
				settle(this.frames[s] as Frame, standing, held);
				for (let k = 0; k < held.length; k++) {
					if (held[k] !== ADRIFT || !standing(k)) continue;
					this.takeDown(first + k);
					again = true;
				}
			}
			if (this.emptied.size > 0) again = true;
		}
		this.fallen.clear();
		this.flung.clear();
		// (No blow is the one that cracked them.)
		for (const i of cracked) if (known(i)) this.crackedBy.set(i, 0);
		for (const l of lying) {
			const c = this.chunks[l.chunk];
			if (!known(l.chunk) || c?.state !== GONE) continue;
			const { center, half } = c.def;
			if (cleared(center.x + l.x / LAIN, center.z + l.z / LAIN)) continue;
			c.lump = lumpOf(c.def, l.chunk);
			this.setLoose(
				l.chunk,
				{ x: center.x + l.x / LAIN, y: l.y / LAIN + upward(c.lump ?? half, l.up) + 0.01, z: center.z + l.z / LAIN },
				layOf(l),
			);
		}
		this.version++;
	}

	/** Out of its building without a trace: no lump, and nobody told. */
	private takeDown(i: number): void {
		const c = this.chunks[i] as Chunk;
		if (c.state !== INTACT && c.state !== FITTED) return;
		this.masonry?.clear(i, this.fallen);
		this.masonry?.touch(i);
		this.unhook(c);
		c.state = GONE;
	}

	/** A chunk that has gone lies loose here, like this, going nowhere yet. */
	private setLoose(i: number, at: Readonly<Vec3>, q: Readonly<{ x: number; y: number; z: number; w: number }>): void {
		const c = this.chunks[i] as Chunk;
		c.state = LOOSE;
		c.body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setLinearDamping(c.lump ? SMASH.rubble.damping : 0)
				.setAngularDamping(c.lump ? SMASH.rubble.spinDamping : 0)
				.setTranslation(at.x, at.y, at.z)
				.setRotation(q),
		);
		c.collider = this.world.createCollider(this.shape(this.asIs(c)).setCollisionGroups(RUBBLE), c.body);
		this.byCollider.set(c.collider.handle, i);
		this.loose.push(i);
		this.trim();
	}

	/** Is everything loose as good as still (no faster than this, m/s)? */
	atRest(slow: number): boolean {
		return this.loose.every((i) => {
			const v = (this.chunks[i] as Chunk).body?.linvel();
			return !v || maths.hypot(v.x, v.y, v.z) <= slow;
		});
	}

	/** Everything loose stops where it is, and is asleep there till something touches it. */
	rest(): void {
		for (const i of this.loose) {
			const { body } = this.chunks[i] as Chunk;
			body?.setLinvel({ x: 0, y: 0, z: 0 }, false);
			body?.setAngvel({ x: 0, y: 0, z: 0 }, false);
			body?.sleep();
		}
		this.afterStep();
		this.before.set(this.now);
	}

	/** Is this chunk a loose brick's (out of a wall, or waiting to be)? */
	isBrick(i: number): boolean {
		return i >= this.brickFirst && i < this.brickFirst + this.brickCount;
	}

	/** What's left of a wall with bricks out of it, as boxes; null for any other chunk, or one that's all there. */
	parts(i: number): readonly Rect[] | null {
		return this.masonry?.partsOf(i) ?? null;
	}

	/** Ticks counted by `step` (loose bricks move every one). */
	get ticks(): number {
		return this.clock;
	}

	/** How many loose bricks there are. */
	get brickCountLoose(): number {
		return this.looseBricks;
	}

	/** Take the bricks a blow reaches out of a laid wall. Returns whether any came out. */
	private knockBricks(i: number, point: Vec3, radius: number): boolean {
		const m = this.masonry as Masonry;
		if (m.take(i, point, radius, this.flung) === 0) return false;
		this.outer++;
		return true;
	}

	/** Take every brick still in a laid wall out of it. */
	private clearBricks(i: number): void {
		const m = this.masonry as Masonry;
		m.clear(i, this.flung);
		this.outer++;
	}

	/**
	 * After bricks have come out: whatever bricks that left with nothing
	 * under them come out too, a wall left with too little of itself
	 * (`BRICK.keep`) goes altogether, what's left of each wall that lost any
	 * is reshaped, and the bricks that came out are thrown, `fling` saying how
	 * fast (the ones that only fell, straight down), as many as there's room
	 * for. Determined by the walls alone, so it replays.
	 */
	private crumble(rng: Rng, fling: (b: Brick) => Vec3): void {
		if (!this.masonry) return;
		this.comeApart();
		this.throwOut(rng, fling);
	}

	/** The first part of that: all that comes out does (into `fallen`), and what's left of each wall is reshaped. */
	private comeApart(): void {
		this.emptied.clear();
		const m = this.masonry;
		if (!m) return;
		this.fallen.clear();
		const touched = m.touched;
		const gone: number[] = [];
		for (let round = 0; round < 16; round++) {
			m.settle(this.fallen, this.standingFn);
			let changed = false;
			for (const i of touched) {
				const c = this.chunks[i] as Chunk;
				if (c.state !== INTACT) continue;
				const share = m.share(i);
				if (share >= BRICK.keep) continue;
				// Too little of it left: the rest comes out; and with nothing left (a window's frame with no brick
				// round it), it's gone, and what rested on it is looked at again.
				m.clear(i, this.fallen);
				this.unhook(c);
				c.state = GONE;
				m.touch(i);
				this.emptied.add(c.structure);
				gone.push(i);
				changed = true;
			}
			if (!changed && !m.dirty) break;
		}
		for (const i of touched) {
			if ((this.chunks[i] as Chunk).state === INTACT) this.reshape(i);
		}
		if (touched.size > 0 || gone.length > 0) this.version++;
		touched.clear();
	}

	/**
	 * The bricks that have come out (`flung` by a blow, `fallen` with nothing
	 * under them) are thrown: as many as one blow sends (and this tick has
	 * room for), spread over all that came out, those knocked out first.
	 * `fling` says how fast; the fallen ones only drop.
	 */
	private throwOut(rng: Rng, fling: (b: Brick) => Vec3): void {
		const all = this.flung.size + this.fallen.size;
		if (all === 0) return;
		if (this.thrownAt !== this.clock) {
			this.thrownAt = this.clock;
			this.thrown = 0;
		}
		const room = Math.min(BRICK.perBlow, BRICK.perTick - this.thrown);
		if (room <= 0) {
			this.flung.clear();
			this.fallen.clear();
			return;
		}
		this.thrown += Math.min(room, all);
		const every = all / Math.min(room, all);
		let next = 0;
		let n = 0;
		for (const [from, falls] of [
			[this.flung, false],
			[this.fallen, true],
		] as const) {
			for (const b of from.values()) {
				if (n++ < next) continue;
				next += every;
				this.throwBrick(b, falls ? { x: rng.range(-0.4, 0.4), y: 0, z: rng.range(-0.4, 0.4) } : fling(b), rng);
			}
		}
		this.flung.clear();
		this.fallen.clear();
	}

	/**
	 * A wall with bricks out of it, out of its building now (coming away on
	 * its own, or landing as part of a section), breaks up into the bricks it
	 * has left: moved by (dx, dy, dz) from where they were in the wall, thrown
	 * as `fling` says. It's gone after.
	 */
	private shatterLaid(i: number, dx: number, dy: number, dz: number, fling: (b: Brick) => Vec3, rng: Rng): void {
		const m = this.masonry as Masonry;
		const c = this.chunks[i] as Chunk;
		if (c.state === INTACT && (c.def.kind === "wall" || c.def.kind === "window")) this.outer++;
		this.flung.clear();
		this.fallen.clear();
		m.clear(i, this.flung);
		m.touched.delete(i);
		for (const b of this.flung.values()) {
			b.x += dx;
			b.y += dy;
			b.z += dz;
		}
		this.unhook(c);
		c.state = GONE;
		this.version++;
		this.throwOut(rng, fling);
	}

	/** A wall with bricks out of it gets colliders the shape of what's left (each a box, none with a body). */
	private reshape(i: number): void {
		const c = this.chunks[i] as Chunk;
		const parts = this.masonry?.partsOf(i);
		if (!parts) return;
		if (c.collider) {
			this.byCollider.delete(c.collider.handle);
			this.world.removeCollider(c.collider, false);
			c.collider = null;
		}
		if (c.parts) {
			for (const part of c.parts) {
				this.byCollider.delete(part.handle);
				this.world.removeCollider(part, false);
			}
		}
		c.parts = parts.map((box) => {
			const collider = this.world.createCollider(
				this.shape({ center: box.center, half: box.half, kind: c.def.kind }).setTranslation(
					box.center.x,
					box.center.y,
					box.center.z,
				),
			);
			this.byCollider.set(collider.handle, i);
			return collider;
		});
	}

	/**
	 * A brick out of a wall, thrown at `vel`: a body of its own from a free
	 * slot (or the oldest brick's, cleared away for it). Somewhere through
	 * the wall's thickness, a brick's size less its mortar.
	 */
	private throwBrick(b: Brick, vel: Vec3, rng: Rng): void {
		let i = this.freeBricks.pop();
		if (i === undefined) {
			const k = this.loose.findIndex((j) => j >= this.brickFirst);
			if (k < 0) return;
			i = this.loose[k] as number;
			this.loose.splice(k, 1);
			const old = this.chunks[i] as Chunk;
			this.unhook(old);
			old.state = GONE;
			this.looseBricks--;
		}
		const c = this.chunks[i] as Chunk;
		const depth = Math.min(BRICK.depth, b.thick);
		const across = rng.range(-1, 1) * Math.max(0, b.thick / 2 - depth / 2);
		const long = Math.max(0.02, b.length / 2 - BRICK.joint / 2);
		const tall = Math.max(0.02, b.height / 2 - BRICK.joint / 2);
		c.def.center.x = b.x + (b.alongX ? 0 : across);
		c.def.center.y = b.y;
		c.def.center.z = b.z + (b.alongX ? across : 0);
		c.def.half.x = b.alongX ? long : depth / 2;
		c.def.half.y = tall;
		c.def.half.z = b.alongX ? depth / 2 : long;
		const at = c.def.center;
		c.body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.dynamic()
				.setTranslation(at.x, at.y, at.z)
				.setLinvel(vel.x, vel.y, vel.z)
				.setAngvel({ x: vel.z * 0.9 + rng.range(-2, 2), y: rng.range(-2, 2), z: -vel.x * 0.9 + rng.range(-2, 2) })
				.setLinearDamping(BRICK.damping)
				.setAngularDamping(BRICK.spinDamping),
		);
		c.collider = this.world.createCollider(
			RAPIER.ColliderDesc.cuboid(c.def.half.x, c.def.half.y, c.def.half.z)
				.setDensity(BRICK.density)
				.setCollisionGroups(RUBBLE)
				.setFriction(0.9)
				.setRestitution(0.05),
			c.body,
		);
		this.byCollider.set(c.collider.handle, i);
		c.state = LOOSE;
		const o = i * 7;
		this.now.set([at.x, at.y, at.z, 0, 0, 0, 1], o);
		this.before.set([at.x, at.y, at.z, 0, 0, 0, 1], o);
		this.loose.push(i);
		this.loosened.push(i);
		this.looseBricks++;
	}
}

type Seven = [number, number, number, number, number, number, number];

/** Half how tall something this size is with that side of it up (see `Lie.up`). */
const upward = (half: Readonly<Vec3>, up: number): number => (up < 2 ? half.x : up < 4 ? half.y : half.z);

/** The box round a building. */
interface Box {
	min: Vec3;
	max: Vec3;
}

/**
 * How something knocked loose turns (radians a second), sent off at `v` by a blow at `from`: by which part of it the blow
 * caught, the nearest to where it landed. Beside a hole it swings open, over one it tips back, and square in the way it
 * hardly turns at all.
 */
function spunBy({ center, half }: Readonly<Rect>, from: Readonly<Vec3>, v: Readonly<Vec3>): Vec3 {
	const near = (k: "x" | "y" | "z") => Math.max(-half[k], Math.min(half[k], from[k] - center[k]));
	const [x, y, z] = [near("x"), near("y"), near("z")];
	// (As a box that size takes a push there. Only some of the push is there, and the rest all over the face of it.)
	const { share, most } = SMASH.spin;
	const [xx, yy, zz] = [half.x * half.x, half.y * half.y, half.z * half.z];
	const w = {
		x: (3 * share * (y * v.z - z * v.y)) / (yy + zz),
		y: (3 * share * (z * v.x - x * v.z)) / (xx + zz),
		z: (3 * share * (x * v.y - y * v.x)) / (xx + yy),
	};
	const less = Math.min(1, most / (maths.hypot(w.x, w.y, w.z) || 1));
	return { x: w.x * less, y: w.y * less, z: w.z * less };
}

/** How much further than a blow's reach to look at a wall laid in brick (a brick's length: one of its bricks may straddle the next). */
const LAID_REACH = 0.3;

/** Distance from a point to a chunk's box (0 inside). */
function boxDistance(def: Rect, p: Vec3): number {
	const dx = Math.max(0, Math.abs(p.x - def.center.x) - def.half.x);
	const dy = Math.max(0, Math.abs(p.y - def.center.y) - def.half.y);
	const dz = Math.max(0, Math.abs(p.z - def.center.z) - def.half.z);
	return maths.hypot(dx, dy, dz);
}
