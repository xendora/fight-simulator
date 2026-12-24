import type { BuildingUse, ChunkDef, StructureDef } from "../content/city";
import type { PutBack } from "./kept";
import { hash, stoneHash } from "./paving";
import { DAMAGE_GRID, STAGE, type Stage } from "./pavingDamage";
import type { Keep } from "./terrain";

/**
 * The floors indoors broken cell by cell, as the street is stone by stone
 * (see pavingDamage.ts): a home's boards, an office's carpet tiles, a shop's
 * tiles and a store's bare concrete slab, on the ground storey and on every
 * floor slab above it. Only to look at, and headless.
 *
 * Each cell of a floor (a board, a tile, a carpet tile, a bay of the slab)
 * goes on one way only, a hit at a time, as a paving stone does: cracked
 * (split along a board, torn across carpet) → rocked (a tile tipped, a board
 * lifting at one end, carpet rucked and scuffed) → shattered (in pieces,
 * some broken out) → gone (the screed, the joists or the hardcore under it
 * showing). The cells are laid as the floors are painted: the ground
 * storey's by `streetPaint.ts`, the slabs' by `facade.ts`, both by these
 * sums (`floorCellOf`), so the shaders find the same cell a point is on.
 *
 * What has happened to each cell is written into the street's damage sheet
 * (`DAMAGE_GRID`), into the texels indoors that the paving never uses:
 *
 * - On the ground storey, exactly as a paving stone's (R how cracked, G its
 *   stage, B the way to the hole in 256ths of a turn, A how far into its
 *   stage), so the street's shader reads it with `stoneDamage` as it does a
 *   stone's, at no extra cost.
 * - On a floor slab upstairs, packed so that `stoneDamage` sees nothing
 *   there (R 0, G under an eighth): G how cracked (in 32nds), B the way to
 *   the hole (in 32nds of a turn) and the storey (the low three bits), A
 *   128 + its stage (×16) + how far into it (in 15ths). The walls' shader
 *   (`upperFloorMarks` in src/render/floorDamageNodes.ts) reads that, and
 *   shows it only on the storey it says.
 *
 * Where two storeys have been broken over the same spot, the texel shows
 * the one further gone. Everything comes from where each hit was and the
 * cells' own numbers, never from `Math.random`, so a fight played again (a
 * knockout's clip) breaks the same cells the same way.
 */

/** What each kind of building's floor is laid with. */
export type FloorKind = "boards" | "carpet" | "tiles" | "slab";

/** Each use's number, as the shaders have it. */
export const USE_INDEX: Record<BuildingUse, number> = { home: 0, office: 1, shop: 2, store: 3 };

/**
 * How each kind of building's floor is laid: its cells' size (x, z) and
 * whether each column of them is moved along (boards, end joints staggered).
 * The same as `FLOORS` in src/render/facade.ts (a test holds them to it).
 */
export const FLOOR_LAYOUT: Record<BuildingUse, { kind: FloorKind; cell: readonly [number, number]; stagger: boolean }> =
	{
		home: { kind: "boards", cell: [0.16, 1.3], stagger: true },
		office: { kind: "carpet", cell: [0.5, 0.5], stagger: false },
		shop: { kind: "tiles", cell: [0.45, 0.45], stagger: false },
		store: { kind: "slab", cell: [2.4, 2.4], stagger: false },
	};

/** A floor's cells' ids: `stoneHash` salted past the paving's own salts. */
export const FLOOR_SALT = 8;

export const FLOOR_DAMAGE = {
	/** As the paving's (see `PAVING_DAMAGE`): how far a hit reaches, how much it does, and how that falls off. */
	reach: 1.9,
	farthest: 4,
	scale: 3.2,
	curve: 1.7,
	falloff: 1.6,
	least: 0.03,
	carry: 0.15,
	/** A cell that has taken less than this (a share of the way to rocking) isn't cracked. */
	crackFrom: 0.25,
	/** How much it takes (a cell's `level`) to rock, shatter and break out each kind. A slab is never gone: it's the building's own. */
	stages: {
		tiles: [0.9, 1.9, 2.8],
		boards: [1, 2.1, 3.2],
		carpet: [1.1, 2.3, 3.5],
		slab: [1.5, 3.2, Number.POSITIVE_INFINITY],
	} as Record<FloorKind, readonly [number, number, number]>,
	/**
	 * A small impact (`mark`: the dust under a blow, a foot pushing off, a
	 * roll, a light landing, a scrape), by its size (0..1): how wide and how
	 * hard, as the street's (`PAVING_DAMAGE.mark`). None shatters a cell at
	 * once: it takes a few, one on another.
	 */
	mark: { radius: [0.28, 0.55], power: [0.3, 0.5] } as {
		radius: readonly [number, number];
		power: readonly [number, number];
	},
	/** The least the cell right under an impact takes (a share of the way to rocking it), by the impact's size, as the street's (`PAVING_DAMAGE.under`). */
	under: {
		tiles: [0.45, 0.75],
		boards: [0.45, 0.75],
		carpet: [0.35, 0.6],
		slab: [0.3, 0.5],
	} as Record<FloorKind, readonly [number, number]>,
	/** How far off a floor (metres, below and above its top) an impact is still on it. */
	below: 0.5,
	above: 0.7,
} as const;

/**
 * How much of a crater the ground storey's floor takes (a share of its depth
 * and of how scorched): under the floor is a screed on hardcore, not earth.
 */
export const INDOOR_GIVE = 0.25;

/** A steady number in 0..1 for a whole number: `steady` in src/render/streetPaint.ts, bit for bit. */
export function boardShift(n: number): number {
	let h = Math.imul(n | 0, 374761393);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967295;
}

/** A cell of a floor: which (column i, row j), its middle, half its size each way, and its own number (0..1). */
export interface FloorCell {
	i: number;
	j: number;
	cx: number;
	cz: number;
	hx: number;
	hz: number;
	id: number;
}

/** The cell of a floor of a kind of building that a point is on (as the shaders work it out). */
export function floorCellOf(use: BuildingUse, x: number, z: number): FloorCell {
	const L = FLOOR_LAYOUT[use];
	const [w, d] = L.cell;
	const i = Math.floor(x / w);
	const shift = L.stagger ? boardShift(i * 17 + 5) : 0;
	const j = Math.floor(z / d + shift);
	return {
		i,
		j,
		cx: (i + 0.5) * w,
		cz: (j + 0.5 - shift) * d,
		hx: w / 2,
		hz: d / 2,
		id: stoneHash(i, j, FLOOR_SALT + USE_INDEX[use]),
	};
}

/** What has happened to one cell of a floor. */
export interface CellState {
	readonly key: string;
	readonly building: number;
	/** 0: the ground storey; 1 and up, the floor slabs. */
	readonly storey: number;
	readonly kind: FloorKind;
	readonly cell: FloorCell;
	level: number;
	stage: Stage;
	crack: number;
	/** The way to the hole that broke it (radians, as its storey's sheet keeps it). */
	dir: number;
	amount: number;
	strongest: number;
	readonly texels: number[];
}

/** A cell that changed stage in a hit. */
export interface FloorChange {
	state: CellState;
	from: Stage;
	to: Stage;
}

/** Where a point is: on which building's floor, which storey of it. */
export interface OnFloor {
	building: number;
	storey: number;
	/** The top of that floor. */
	top: number;
}

/** Is the floor slab of a building's storey still there at a point? (The ground storey's always is.) */
export type Standing = (building: number, storey: number, x: number, z: number) => boolean;

/** The sheet the street's shader reads, and its count of changes (the paving's: see `PavingDamage`). */
export interface Sheet {
	readonly data: Uint8Array;
	version: number;
}

const TAU = Math.PI * 2;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const range = (r: readonly [number, number], k: number) => r[0] + (r[1] - r[0]) * clamp01(k);

/** A steady number in 0..1 for an impact (where it was, how big). */
function impactSeed(x: number, z: number, radius: number): number {
	let h = Math.imul(Math.round(x * 997) | 0, 374761393) ^ Math.imul(Math.round(z * 991) | 0, 668265263);
	h = Math.imul(h ^ Math.round(radius * 1013), 1274126177);
	h ^= h >>> 15;
	h = Math.imul(h, 2246822519);
	h ^= h >>> 13;
	return (h >>> 0) / 4294967296;
}

const mixed = (id: number, seed: number) => hash(id * 977.3 + seed * 613.7);

/** The bytes of a texel for a cell on the ground storey (as `PavingDamage` writes a stone's). */
export function groundBytes(
	s: Pick<CellState, "crack" | "stage" | "dir" | "amount">,
): [number, number, number, number] {
	return [
		Math.round(clamp01(s.crack) * 255),
		Math.round((s.stage / 4) * 255),
		Math.round((s.dir / TAU) * 256) % 256,
		s.stage === STAGE.place ? 0 : Math.round((0.25 + 0.75 * clamp01(s.amount)) * 255),
	];
}

/** The bytes of a texel for a cell of a floor slab upstairs (see the note at the top). */
export function upperBytes(
	s: Pick<CellState, "crack" | "stage" | "dir" | "amount" | "storey">,
): [number, number, number, number] {
	const amount = s.stage === STAGE.place ? 0 : 0.25 + 0.75 * clamp01(s.amount);
	return [
		0,
		Math.round(clamp01(s.crack) * 31),
		((Math.round((s.dir / TAU) * 32) % 32) << 3) | (s.storey & 7),
		128 + (s.stage << 4) + Math.round(amount * 15),
	];
}

/** A texel's bytes read back as a floor slab's (null: it isn't one). */
export function readUpper(
	r: number,
	g: number,
	b: number,
	a: number,
): { storey: number; crack: number; stage: number; dir: number; amount: number } | null {
	if (r !== 0 || g >= 32 || a < 128) return null;
	return {
		storey: b & 7,
		crack: g / 31,
		stage: (a - 128) >> 4,
		dir: ((b >> 3) / 32) * TAU,
		amount: (a & 15) / 15,
	};
}

/** The rectangle a chunk covers on the ground. */
const rectOf = (c: ChunkDef): Keep => ({ x: c.center.x, z: c.center.z, hx: c.half.x, hz: c.half.z });

/**
 * Where the ground can't be dug (see `Terrain`): under the outer walls of
 * everything that can be gone into, and under its walls between rooms, its
 * columns and its doorways (a door's threshold); under the posts of what's
 * open to the street, which would hang over the hole; all of anything else.
 * (The ground storey's floor between them can be: `indoorGround`.)
 */
export function groundKeeps(structures: readonly StructureDef[]): Keep[] {
	const out: Keep[] = [];
	for (const s of structures) {
		if (s.open) {
			// (Right at each post, and no wider: the terrain keeps a little way round it as it is.)
			for (const c of s.chunks) {
				if (c.kind === "column" && c.center.y - c.half.y < 0.3) out.push({ ...rectOf(c), hx: 0, hz: 0 });
			}
			continue;
		}
		const x0 = s.center.x - s.size.x / 2;
		const x1 = s.center.x + s.size.x / 2;
		const z0 = s.center.z - s.size.z / 2;
		const z1 = s.center.z + s.size.z / 2;
		const space = s.inside?.space;
		if (!space) {
			out.push({ x: s.center.x, z: s.center.z, hx: s.size.x / 2, hz: s.size.z / 2 });
			continue;
		}
		// The outer walls: the footprint round the space within.
		const strip = (a0: number, a1: number, b0: number, b1: number) => {
			if (a1 > a0 && b1 > b0) out.push({ x: (a0 + a1) / 2, z: (b0 + b1) / 2, hx: (a1 - a0) / 2, hz: (b1 - b0) / 2 });
		};
		strip(x0, space.min.x, z0, z1);
		strip(space.max.x, x1, z0, z1);
		strip(space.min.x, space.max.x, z0, space.min.z);
		strip(space.min.x, space.max.x, space.max.z, z1);
		// What stands on the ground storey's floor: the walls between rooms, columns, the foot of the stairs, and the doors
		// in the doorways.
		for (const c of s.chunks) {
			if (c.center.y - c.half.y > 0.3) continue;
			const { kind } = c;
			const wall = kind === "partition" || kind === "wall" || kind === "window";
			const standing = wall || kind === "column" || kind === "stair";
			if (standing || (c.kind === "fitting" && c.fitting === "door")) out.push(rectOf(c));
		}
	}
	return out;
}

/** The ground storeys' floors, which a crater digs into only shallowly (`INDOOR_GIVE` of it). */
export function indoorGround(structures: readonly StructureDef[]): (Keep & { give: number })[] {
	const out: (Keep & { give: number })[] = [];
	for (const s of structures) {
		const space = s.inside?.space;
		if (!space || s.open) continue;
		out.push({
			x: (space.min.x + space.max.x) / 2,
			z: (space.min.z + space.max.z) / 2,
			hx: (space.max.x - space.min.x) / 2,
			hz: (space.max.z - space.min.z) / 2,
			give: INDOOR_GIVE,
		});
	}
	return out;
}

export class FloorDamage {
	/** Every cell that has taken anything this fight. */
	readonly cells = new Map<string, CellState>();
	/** Counts every change. */
	version = 0;
	/** Which cell each texel written shows. */
	private readonly owners = new Map<number, CellState>();

	constructor(
		readonly structures: readonly StructureDef[],
		/** The sheet it writes into (the street's: see `PavingDamage`). */
		private readonly sheet: Sheet,
		/** Whether a floor slab is still there (the ground storey's always is). */
		private readonly standing: Standing = () => true,
	) {}

	/** A new fight: every floor whole again. */
	reset(): void {
		for (const k of this.owners.keys()) this.zero(k);
		this.owners.clear();
		this.cells.clear();
		this.version++;
		this.sheet.version++;
	}

	/** Every floor as it is now, to be put back so. (What's on the sheet is put back with the street: `PavingDamage.asItIs`.) */
	asItIs(): PutBack {
		const copy = (cells: Iterable<CellState>, owners: Iterable<[number, CellState]>) => {
			const of = new Map([...cells].map((s) => [s, { ...s }]));
			return {
				cells: [...of.values()],
				owners: [...owners].map(([k, s]): [number, CellState] => [k, of.get(s) ?? s]),
			};
		};
		const were = copy(this.cells.values(), this.owners);
		return () => {
			const now = copy(were.cells, were.owners);
			this.cells.clear();
			for (const s of now.cells) this.cells.set(s.key, s);
			this.owners.clear();
			for (const [k, s] of now.owners) this.owners.set(k, s);
			this.version++;
			this.sheet.version++;
		};
	}

	/** Which building's floor a point is on, and which storey (null: it isn't on one). */
	where(x: number, y: number, z: number): OnFloor | null {
		const D = FLOOR_DAMAGE;
		for (const [b, s] of this.structures.entries()) {
			const inside = s.inside;
			if (!inside || s.open) continue;
			const sp = inside.space;
			if (x <= sp.min.x || x >= sp.max.x || z <= sp.min.z || z >= sp.max.z) continue;
			for (let k = inside.floors.length - 1; k >= 0; k--) {
				const top = inside.floors[k] as number;
				if (y < top - D.below || y > top + D.above) continue;
				if (k > 0 && !this.onSlab(b, k, x, z)) continue;
				return { building: b, storey: k, top };
			}
			return null;
		}
		return null;
	}

	/** Is there floor slab at a point of a storey (not the opening for the stairs, and not broken out)? */
	onSlab(building: number, storey: number, x: number, z: number): boolean {
		const hole = (this.structures[building] as StructureDef).inside?.openings[storey - 1];
		if (hole && x > hole.min.x && x < hole.max.x && z > hole.min.z && z < hole.max.z) return false;
		return this.standing(building, storey, x, z);
	}

	/** What has happened to the cell of a floor at a point (undefined: nothing). */
	stateAt(x: number, y: number, z: number): CellState | undefined {
		const on = this.where(x, y, z);
		if (!on) return undefined;
		const s = this.structures[on.building] as StructureDef;
		const c = floorCellOf(s.use, x, z);
		return this.cells.get(keyOf(on, c));
	}

	/**
	 * An impact on a floor: at (x, y, z) (y: about the top of the floor it
	 * landed on), `radius` across its middle, as hard as `power` (0 to 1), by
	 * something going (vx, vz). Every cell of that floor it reaches is taken
	 * on from where it was. Null if it wasn't on a floor; otherwise the cells
	 * that changed stage.
	 */
	hit(
		x: number,
		y: number,
		z: number,
		radius: number,
		power: number,
		vx = 0,
		vz = 0,
		under?: number,
	): FloorChange[] | null {
		const on = this.where(x, y, z);
		if (!on) return null;
		const changes: FloorChange[] = [];
		if (!(radius > 0) || !(power > 0)) return changes;
		const D = FLOOR_DAMAGE;
		const s = this.structures[on.building] as StructureDef;
		const space = (s.inside as NonNullable<StructureDef["inside"]>).space;
		const layout = FLOOR_LAYOUT[s.use];
		const p = Math.min(1, power);
		const speed = Math.hypot(vx, vz);
		const carry = speed > 0 ? (radius * D.carry * Math.min(1, speed / 8)) / speed : 0;
		const cx = x + vx * carry;
		const cz = z + vz * carry;
		const reach = Math.min(radius * D.reach, D.farthest);
		const seed = impactSeed(cx, cz, radius);
		const least = under === undefined ? -1 : clamp01(under);
		const most = D.scale * p ** D.curve;
		let wrote = false;
		for (const cell of this.near(s.use, space, cx, cz, reach)) {
			if (on.storey > 0 && !this.onSlab(on.building, on.storey, cell.cx, cell.cz)) continue;
			const ex = Math.max(0, Math.abs(cx - cell.cx) - cell.hx);
			const ez = Math.max(0, Math.abs(cz - cell.cz) - cell.hz);
			const t = (Math.hypot(ex, ez) + 0.35 * Math.min(cell.hx, cell.hz)) / radius;
			if (t * radius > reach) continue;
			const f = Math.max(0, 1 - t / D.reach) ** D.falloff;
			let add = most * f * (0.75 + 0.5 * mixed(cell.id, seed));
			// (The cell it lands on takes at least so much, unless it's already in pieces.)
			if (least >= 0 && ex === 0 && ez === 0) {
				const had = this.cells.get(keyOf(on, cell))?.stage ?? STAGE.place;
				if (had <= STAGE.rocked) add = Math.max(add, range(D.under[layout.kind], least) * D.stages[layout.kind][0]);
			}
			if (add < D.least) continue;
			const key = keyOf(on, cell);
			let state = this.cells.get(key);
			if (!state) {
				state = {
					key,
					building: on.building,
					storey: on.storey,
					kind: layout.kind,
					cell,
					level: 0,
					stage: STAGE.place,
					crack: 0,
					dir: 0,
					amount: 0,
					strongest: 0,
					texels: texelsOf(cell, space),
				};
				this.cells.set(key, state);
			}
			const from = state.stage;
			if (from === STAGE.gone) continue;
			if (add > state.strongest && from <= STAGE.rocked) {
				state.strongest = add;
				state.dir = facing(state, cx, cz, seed);
			}
			state.level += add;
			const to = this.stageFor(state, from);
			this.settle(state, to);
			if (to !== from) changes.push({ state, from, to });
			this.write(state);
			wrote = true;
		}
		if (wrote) {
			this.version++;
			this.sheet.version++;
		}
		return changes;
	}

	/**
	 * A small impact on a floor at (x, y, z), `size` 0..1 (see
	 * `FLOOR_DAMAGE.mark`): the cell it lands on cracked at least, none
	 * shattered at once. Null if it wasn't on a floor.
	 */
	mark(x: number, y: number, z: number, size: number, vx = 0, vz = 0): FloorChange[] | null {
		const s = clamp01(size);
		const M = FLOOR_DAMAGE.mark;
		return this.hit(x, y, z, range(M.radius, s), range(M.power, s), vx, vz, s);
	}

	/** Every floor slab cell whose slab has gone (broken out, fallen) is taken off the sheet. */
	prune(): void {
		let any = false;
		for (const [key, s] of this.cells) {
			if (s.storey === 0 || this.onSlab(s.building, s.storey, s.cell.cx, s.cell.cz)) continue;
			for (const k of s.texels) {
				if (this.owners.get(k) !== s) continue;
				this.owners.delete(k);
				this.zero(k);
			}
			this.cells.delete(key);
			any = true;
		}
		if (any) {
			this.version++;
			this.sheet.version++;
		}
	}

	/** The stage a cell comes to, at its level now. */
	private stageFor(s: CellState, from: Stage): Stage {
		const [rock, shatter, gone] = FLOOR_DAMAGE.stages[s.kind];
		const to: Stage =
			s.level >= gone
				? STAGE.gone
				: s.level >= shatter
					? STAGE.shattered
					: s.level >= rock
						? STAGE.rocked
						: STAGE.place;
		return to < from ? from : to;
	}

	/** Its cracks and how far into its stage it is, from its level. */
	private settle(s: CellState, stage: Stage): void {
		const [rock, shatter, gone] = FLOOR_DAMAGE.stages[s.kind];
		s.stage = stage;
		const from = rock * FLOOR_DAMAGE.crackFrom;
		s.crack = stage === STAGE.shattered ? 1 : clamp01((s.level - from) / (rock * 1.4 - from));
		if (stage === STAGE.rocked) s.amount = clamp01((s.level - rock) / (shatter - rock));
		else if (stage === STAGE.shattered)
			s.amount = Number.isFinite(gone)
				? clamp01((s.level - shatter) / (gone - shatter))
				: clamp01((s.level - shatter) / 2);
		else s.amount = 0;
	}

	/** Write a cell's state into every texel that is it (but one showing a cell of another storey further gone). */
	private write(s: CellState): void {
		const bytes = s.storey === 0 ? groundBytes(s) : upperBytes(s);
		const d = this.sheet.data;
		for (const k of s.texels) {
			const o = this.owners.get(k);
			if (o && o !== s && o.stage > s.stage) continue;
			this.owners.set(k, s);
			d[k * 4] = bytes[0];
			d[k * 4 + 1] = bytes[1];
			d[k * 4 + 2] = bytes[2];
			d[k * 4 + 3] = bytes[3];
		}
	}

	private zero(k: number): void {
		const d = this.sheet.data;
		d[k * 4] = 0;
		d[k * 4 + 1] = 0;
		d[k * 4 + 2] = 0;
		d[k * 4 + 3] = 0;
	}

	/** The cells of a floor round a point, each once, in a steady order (texel by texel, row by row), inside its building. */
	private near(
		use: BuildingUse,
		space: { min: { x: number; z: number }; max: { x: number; z: number } },
		x: number,
		z: number,
		r: number,
	): FloorCell[] {
		const G = DAMAGE_GRID;
		const out: FloorCell[] = [];
		const seen = new Set<string>();
		const i0 = Math.max(0, Math.floor((Math.max(x - r, space.min.x) + G.half) / G.texel));
		const i1 = Math.min(G.size - 1, Math.floor((Math.min(x + r, space.max.x) + G.half) / G.texel));
		const j0 = Math.max(0, Math.floor((Math.max(z - r, space.min.z) + G.half) / G.texel));
		const j1 = Math.min(G.size - 1, Math.floor((Math.min(z + r, space.max.z) + G.half) / G.texel));
		for (let j = j0; j <= j1; j++) {
			const pz = -G.half + (j + 0.5) * G.texel;
			for (let i = i0; i <= i1; i++) {
				const px = -G.half + (i + 0.5) * G.texel;
				if ((px - x) ** 2 + (pz - z) ** 2 > r * r) continue;
				const c = floorCellOf(use, px, pz);
				// (Only cells whose middle is in the room: what's under a wall stays as it was.)
				if (c.cx <= space.min.x || c.cx >= space.max.x || c.cz <= space.min.z || c.cz >= space.max.z) continue;
				const key = `${c.i},${c.j}`;
				if (seen.has(key)) continue;
				seen.add(key);
				out.push(c);
			}
		}
		return out;
	}
}

const keyOf = (on: Pick<OnFloor, "building" | "storey">, c: FloorCell) => `${on.building}:${on.storey}:${c.i},${c.j}`;

/**
 * The way to the hole from a cell's middle, as its storey's sheet keeps it.
 * A board splits along its length, so it faces along it (the way of the
 * hole), whichever way the hole is.
 */
function facing(s: CellState, x: number, z: number, seed: number): number {
	const c = s.cell;
	const dx = x - c.cx;
	const dz = z - c.cz;
	let a = Math.hypot(dx, dz) > 0.05 ? Math.atan2(dz, dx) : mixed(c.id, seed + 0.5) * TAU;
	if (s.kind === "boards") a = c.hz >= c.hx ? (dz >= 0 ? Math.PI / 2 : -Math.PI / 2) : dx >= 0 ? 0 : Math.PI;
	const steps = s.storey === 0 ? 256 : 32;
	return (Math.round(((a / TAU + 1) % 1) * steps) % steps) * (TAU / steps);
}

/** The sheet's texels whose middles lie on a cell (and in its room). */
function texelsOf(c: FloorCell, space: { min: { x: number; z: number }; max: { x: number; z: number } }): number[] {
	const G = DAMAGE_GRID;
	const out: number[] = [];
	const x0 = Math.max(c.cx - c.hx, space.min.x);
	const x1 = Math.min(c.cx + c.hx, space.max.x);
	const z0 = Math.max(c.cz - c.hz, space.min.z);
	const z1 = Math.min(c.cz + c.hz, space.max.z);
	const i0 = Math.max(0, Math.ceil((x0 + G.half) / G.texel - 0.5));
	const i1 = Math.min(G.size - 1, Math.floor((x1 + G.half) / G.texel - 0.5));
	const j0 = Math.max(0, Math.ceil((z0 + G.half) / G.texel - 0.5));
	const j1 = Math.min(G.size - 1, Math.floor((z1 + G.half) / G.texel - 0.5));
	for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) out.push(j * G.size + i);
	return out;
}
