import { keptArrays, type PutBack } from "./kept";
import { hash, type Paving, type Stone, type StoneKind } from "./paving";
import type { Keep, Terrain } from "./terrain";

/**
 * The street broken stone by stone: what each impact on the ground has done
 * to the setts, flags, plaza slabs, kerb stones and covers it reached. Only to look
 * at, and headless: the ground's shader reads it (`stoneDamage` in
 * src/render/tileDamage.ts, from the sheet this writes), and the stones
 * heaved up out of their beds are real pieces (`pieces`, drawn by
 * src/render/pavingPieces.ts) whose tops are written into the terrain, so
 * nothing is drawn inside them.
 *
 * Each stone goes one way only, a hit at a time, further the nearer the
 * middle of the hit it is and the harder the hit: in its place (cracked
 * across, more cracks the more it's taken) → rocked (tipped: its side toward
 * the hole sunk, the other lifted) → shattered (in pieces between its
 * cracks, each leaning its own way, some broken out) → gone (the bedding
 * showing). A big enough hit heaves the ring of slabs round its middle up out
 * of their beds (`lifted`: a real piece, its edge toward the hole raised). A
 * kerb stone is long and stiff: where the ground under one gives way it goes
 * down with it whole (a real piece too, lying as the ground does under it).
 * Setts are laid loose and small, so they hardly crack: they're knocked
 * loose, tipped, sunk and popped out. An iron cover neither cracks nor bends:
 * it's lifted, goes down whole as a kerb stone does, or is thrown out. A small
 * impact (`mark`: the dust under a blow, a foot pushing off) cracks the stone
 * it lands on, or knocks a sett loose, and no more; one on another in a place,
 * they add up.
 *
 * Everything comes from where the hit was and the stones' own numbers, never
 * from `Math.random`, so a fight played again (a knockout's clip) breaks the
 * same stones the same way.
 */

/** Where a stone is in its breaking. */
export const STAGE = { place: 0, rocked: 1, shattered: 2, lifted: 3, gone: 4 } as const;
export type Stage = (typeof STAGE)[keyof typeof STAGE];

/** The sheet the shader reads: a texel every `texel` metres over the block (±`half`), `size` across. */
export const DAMAGE_GRID = { half: 30, texel: 0.1, size: 600 } as const;

export const PAVING_DAMAGE = {
	/** A hit reaches this many times its radius (beyond its radius, it only cracks), and never further than `farthest` (metres). */
	reach: 1.9,
	farthest: 4.5,
	/** How much a hit does at its middle: `scale` × power^`curve`, falling off to nothing at its reach by ^`falloff`. */
	scale: 3.4,
	curve: 1.7,
	falloff: 1.6,
	/** Less than this to a stone is nothing. */
	least: 0.03,
	/** How far the middle of a hit is carried on the way the body was going (a share of its radius, at 8 m/s or more). */
	carry: 0.15,
	/**
	 * From this power a hit heaves the slabs round it up out of their beds:
	 * those further out than `inner` of its radius that it rocks, or nearly
	 * (`least` of the way to rocking: the bigger the slab, the less it takes
	 * to lever it up by an edge).
	 */
	heave: {
		from: 0.55,
		inner: 0.3,
		least: { sett: Number.POSITIVE_INFINITY, flag: 0.8, plaza: 0.5, kerb: 0.65, cover: 0.6 },
	},
	/**
	 * A stone that has taken less than this (a share of the way to rocking) isn't cracked, and one that has taken
	 * `crackAll` has every crack there is.
	 */
	crackFrom: 0.25,
	crackAll: 2.1,
	/** How high a heaved slab's edge is lifted (metres), by how hard it was hit. */
	lift: [0.04, 0.1] as const,
	/** How thick each kind of stone is (metres). */
	thick: { sett: 0.1, flag: 0.05, plaza: 0.07, kerb: 0.12, cover: 0.05 } as Record<Exclude<StoneKind, "none">, number>,
	/** How much it takes (a stone's `level`) to rock, shatter and break out each kind. */
	stages: {
		sett: [0.3, 1.4, 2.2],
		flag: [1, 2, 3],
		plaza: [1, 2.1, 3.1],
		kerb: [1, Number.POSITIVE_INFINITY, 3.2],
		cover: [1, Number.POSITIVE_INFINITY, 2.6],
	} as Record<Exclude<StoneKind, "none">, readonly [number, number, number]>,
	/** As cracked as a stone gets and still be whole: once across. (See `linesOf`.) */
	crackOnce: 0.34,
	/** The share of setts that crack at all. The rest only come loose: any more, and a road that's hit is all ticks. */
	settCracks: 0.03,
	/**
	 * A kerb stone or a cover goes down whole (see `follow`) once the ground anywhere under it has moved this far
	 * (metres), as it lies from end to end, but no steeper than `steepest`.
	 */
	stiff: { from: 0.015, steepest: 0.3 },
	/** The most pieces lying about at once: whole stones heaved up, and pieces of a shattered slab sunk into the hole. The oldest goes first. */
	pieces: { lifted: 64, shards: 48 },
	/**
	 * A small impact (`mark`: the dust under a blow, a foot pushing off, a
	 * roll, a light landing), by its size (0..1): how wide and how hard, from
	 * the smallest to the biggest. Never hard enough to heave anything up
	 * (`heave.from`), and no bigger one shatters a stone in its place at once:
	 * it takes a few, one on another.
	 */
	mark: {
		radius: [0.28, 0.55],
		power: [0.3, 0.5],
		/** On a cobbled road, less: setts are small and come loose easily, and the same blow on slabs cracks one or two. */
		sett: { radius: [0.2, 0.32], power: [0.16, 0.3] },
	},
	/**
	 * The least the stone right under an impact takes (a share of the way to
	 * rocking it), by the impact's size (0..1), from the smallest to the
	 * biggest: so the smallest still cracks the slab it lands on across once
	 * (a second, on the same slab, cracks it again and chips a corner), and
	 * knocks a sett loose. Every impact on the street does this much at least.
	 */
	under: {
		sett: [1, 1.6],
		flag: [0.45, 0.75],
		plaza: [0.45, 0.75],
		kerb: [0.45, 0.75],
		cover: [0.2, 0.45],
	} as Record<Exclude<StoneKind, "none">, readonly [number, number]>,
} as const;

/**
 * The cracks across a stone (up to three), each a line through it: `turn`
 * from the way to the hole, through a point off its middle. The shader draws
 * the same lines (jagged a little), and a shattered stone's pieces are the
 * regions between them.
 */
export const CRACK_LINES = {
	turn: [0, 1.25, -1.1],
	/** How far off the way to the hole each may wander (radians, either way). */
	wander: 0.4,
	/** How far off the middle each crosses (a share of the stone's half-size). */
	off: 0.3,
	/** The stone's number times these, fractional parts, are each line's own numbers (angle, then across, then along). */
	salt: [
		[17.13, 23.71, 29.37],
		[31.79, 41.13, 47.51],
		[53.17, 59.39, 67.73],
	],
} as const;

/** What has happened to one stone. */
export interface StoneState {
	readonly key: string;
	readonly stone: Stone;
	/** How much it has taken, all told. */
	level: number;
	stage: Stage;
	/** How cracked (0..1: a line a third). */
	crack: number;
	/** The way to the hole that broke it (radians, from +x toward +z), as the sheet keeps it. */
	dir: number;
	/** How far into its stage it is (0..1): how far it's tipped, how many of its pieces are gone. */
	amount: number;
	/** A kerb stone or a cover lying where the ground under it has gone down (`lifted`, but nothing heaved it up). */
	sunk: boolean;
	/** The strongest hit it has taken (it faces that one's hole). */
	strongest: number;
	/** The sheet's texels that are this stone (indices into the sheet, a texel each). */
	texels: number[];
}

/** A slab lying out of its bed: where, how big, how it lies. */
export interface Piece {
	readonly state: StoneState;
	/** A whole stone heaved up, or gone down with the ground (false: a broken piece of one, sunk into the hole). */
	readonly whole: boolean;
	/** The middle of its top, across the ground. */
	x: number;
	z: number;
	/** Half its size each way (its own x and z), and how thick it is. */
	hx: number;
	hz: number;
	thick: number;
	/** Turned about the vertical (radians, as three.js turns things). */
	yaw: number;
	/** How high its top is at its middle, and how that top slopes (rise per metre, world x and z). */
	top: number;
	gx: number;
	gz: number;
	/** Its own steady number (for its shade). */
	id: number;
	/** In the order laid. */
	order: number;
}

/** A stone that changed stage in a hit. */
export interface Change {
	state: StoneState;
	from: Stage;
	to: Stage;
}

const TAU = Math.PI * 2;
const fract = (v: number) => v - Math.floor(v);
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const range = (r: readonly [number, number], k: number) => r[0] + (r[1] - r[0]) * k;

/** One of a crack line's own numbers (0..1), as the shader works it out. */
function salt(id: number, k: number, j: number): number {
	const row = CRACK_LINES.salt[k] as readonly number[];
	return fract(Math.fround(id * (row[j] as number)));
}

/** A crack line across a stone: a point on it (metres from the stone's middle) and the way across it (unit). */
export interface Line {
	px: number;
	pz: number;
	nx: number;
	nz: number;
}

/** The crack lines across a stone (as the shader has them, without their jag). */
export function crackLines(id: number, dir: number, hx: number, hz: number): Line[] {
	const out: Line[] = [];
	for (let k = 0; k < 3; k++) {
		const a = dir + (CRACK_LINES.turn[k] as number) + (salt(id, k, 0) - 0.5) * 2 * CRACK_LINES.wander;
		out.push({
			px: (salt(id, k, 1) - 0.5) * 2 * CRACK_LINES.off * hx,
			pz: (salt(id, k, 2) - 0.5) * 2 * CRACK_LINES.off * hz,
			nx: -Math.sin(a),
			nz: Math.cos(a),
		});
	}
	return out;
}

/** How many crack lines a stone cracked this much has. */
export const linesOf = (crack: number) => (crack > 0.67 ? 3 : crack > 0.34 ? 2 : crack > 0.01 ? 1 : 0);

/** Which piece of a stone a point on it (metres from its middle) is on: a bit for which side of each line it's on. */
export function regionAt(lines: readonly Line[], count: number, lx: number, lz: number): number {
	let r = 0;
	for (let k = 0; k < count; k++) {
		const l = lines[k] as Line;
		if ((lx - l.px) * l.nx + (lz - l.pz) * l.nz >= 0) r += 1 << k;
	}
	return r;
}

/** The share of a shattered slab's pieces that are broken out, by how far into shattering it is. */
export const goneShare = (amount: number) => Math.max(0, Math.min(0.55, amount * 0.7 - 0.1));

/** Is this piece of a shattered stone broken out? (The shader asks the same.) */
export function pieceGone(region: number, id: number, amount: number): boolean {
	// (Each step rounded to 32 bits, as the shader takes it.)
	const f = Math.fround;
	return hash(f(f(region * f(0.37)) + f(id * f(41.3)))) < goneShare(amount);
}

/** A steady number in 0..1 for an impact (where it was, how big). */
function impactSeed(x: number, z: number, radius: number): number {
	let h = Math.imul(Math.round(x * 997) | 0, 374761393) ^ Math.imul(Math.round(z * 991) | 0, 668265263);
	h = Math.imul(h ^ Math.round(radius * 1013), 1274126177);
	h ^= h >>> 15;
	h = Math.imul(h, 2246822519);
	h ^= h >>> 13;
	return (h >>> 0) / 4294967296;
}

/** A steady number in 0..1 for a stone in an impact. */
function mixed(id: number, seed: number): number {
	return hash(id * 977.3 + seed * 613.7);
}

/** How far from a building's walls a stone must be to be heaved up or sunk as a piece (metres). */
const BUILT_MARGIN = 0.1;

/** (A texel not looked up yet.) */
const UNKNOWN = -2;

const keyOf = (s: Stone) => `${s.kind}${Math.round(s.cx * 500)},${Math.round(s.cz * 500)}`;

export class PavingDamage {
	/** The sheet: four bytes a texel (see `write`), rows along z from −half, texels along x. */
	readonly data: Uint8Array;
	/** Counts every change to the sheet, for whoever puts it on the graphics card. */
	version = 0;
	/** Counts every change to the pieces lying about. */
	piecesVersion = 0;
	/** Every stone that has taken anything this fight. */
	readonly stones = new Map<string, StoneState>();
	/** Whole stones heaved up, and pieces of shattered ones, oldest first. */
	readonly pieces: Piece[] = [];
	private laid = 0;
	/** The pieces have moved since they were last written into the ground. */
	private moved = false;
	/** The stones the sheet's texels are on, as far as they've been looked up (see `stoneOfTexel`). */
	private readonly texelStone: Int32Array;
	private readonly layout: Stone[] = [];
	private readonly indexOf = new Map<string, number>();
	/** The iron covers whose going the fight has the say of (see `cover`). */
	private readonly theirs = new Set<string>();

	constructor(
		readonly paving: Paving,
		/** The ground the pieces lie on, and are written into (null: they aren't). */
		private readonly terrain: Terrain | null = null,
		data?: Uint8Array,
		/** Where buildings stand: what's under their walls doesn't break, and nothing is heaved up into them. */
		private readonly keep: readonly Keep[] = [],
	) {
		const n = DAMAGE_GRID.size;
		this.data = data ?? new Uint8Array(n * n * 4);
		this.texelStone = new Int32Array(n * n).fill(UNKNOWN);
	}

	/** A new fight: every stone back in its place. */
	reset(): void {
		this.stones.clear();
		this.pieces.length = 0;
		this.laid = 0;
		this.moved = false;
		this.data.fill(0);
		this.terrain?.clearRaised();
		this.version++;
		this.piecesVersion++;
	}

	/** Every stone as it is now, to be put back so. */
	asItIs(): PutBack {
		const data = keptArrays([this.data]);
		const { laid, moved } = this;
		// (The pieces lying about say whose they are: each goes with its own stone's copy.)
		const copy = (stones: Iterable<StoneState>, pieces: readonly Piece[]) => {
			const of = new Map([...stones].map((s) => [s, { ...s }]));
			return { stones: [...of.values()], pieces: pieces.map((p) => ({ ...p, state: of.get(p.state) ?? p.state })) };
		};
		const were = copy(this.stones.values(), this.pieces);
		return () => {
			data();
			const now = copy(were.stones, were.pieces);
			this.stones.clear();
			for (const s of now.stones) this.stones.set(s.key, s);
			this.pieces.splice(0, this.pieces.length, ...now.pieces);
			this.laid = laid;
			this.moved = moved;
			this.version++;
			this.piecesVersion++;
		};
	}

	/**
	 * An iron cover that somebody can pull out of the road, or a blast throw out of it (its middle; `there`: it's in its
	 * place). That's the fight's to say, and told here every frame: so the street itself never knocks one of these out,
	 * whatever comes down on it, and under one that has gone is the mouth of the shaft.
	 */
	cover(x: number, z: number, there: boolean): void {
		const stone = this.paving.stoneAt(x, z);
		if (stone.kind !== "cover") return;
		const key = keyOf(stone);
		this.theirs.add(key);
		const was = this.stones.get(key);
		if (there === (was?.stage !== STAGE.gone)) return;
		if (there) {
			// (Back where it was: the street's been cleared up since.)
			const state = was as StoneState;
			state.stage = STAGE.place;
			state.level = 0;
			state.crack = 0;
			state.sunk = false;
			this.write(state);
			this.stones.delete(key);
		} else {
			// (Found on the sheet first, if nothing has ever landed near it.)
			this.near(x, z, Math.max(stone.hx, stone.hz));
			const state = this.stateOf(stone, key);
			this.drop(state);
			state.stage = STAGE.place;
			state.crack = 0;
			state.amount = 0;
			this.write(state);
			// (Only the middle of it, which is where the street looks a stone up: the setts cut short round its frame
			// have their own middles under it, and they stay, as the frame does.)
			const G = DAMAGE_GRID;
			const from = (k: number, c: number) => (k + 0.5) * G.texel - G.half - c;
			state.texels = state.texels.filter(
				(k) => Math.hypot(from(k % G.size, stone.cx), from(Math.floor(k / G.size), stone.cz)) < G.texel * 1.1,
			);
			state.stage = STAGE.gone;
			this.write(state);
		}
		this.version++;
		if (this.moved) this.raise();
	}

	/** What has happened to the stone at a point (undefined: nothing). */
	stateAt(x: number, z: number): StoneState | undefined {
		const s = this.paving.stoneAt(x, z);
		if (s.kind === "none") return undefined;
		return this.stones.get(keyOf(s));
	}

	/** The stage of the stone a texel's middle is on, read from the sheet (as the shader does). */
	stageAtTexel(i: number, j: number): Stage {
		const n = DAMAGE_GRID.size;
		if (i < 0 || j < 0 || i >= n || j >= n) return STAGE.place;
		return Math.round(((this.data[(j * n + i) * 4 + 1] as number) / 255) * 4) as Stage;
	}

	/**
	 * An impact: at (x, z), `radius` across its middle, as hard as `power`
	 * (0 to 1), by something going (vx, vz) along the ground. Every stone it
	 * reaches is taken on from where it was. Says which stones changed stage.
	 */
	hit(x: number, z: number, radius: number, power: number, vx = 0, vz = 0, under?: number): Change[] {
		const changes: Change[] = [];
		if (!(radius > 0) || !(power > 0)) return changes;
		const least = under === undefined ? -1 : clamp01(under);
		const D = PAVING_DAMAGE;
		const p = Math.min(1, power);
		const speed = Math.hypot(vx, vz);
		const carry = speed > 0 ? (radius * D.carry * Math.min(1, speed / 8)) / speed : 0;
		const cx = x + vx * carry;
		const cz = z + vz * carry;
		const reach = Math.min(radius * D.reach, D.farthest);
		const seed = impactSeed(cx, cz, radius);
		const most = D.scale * p ** D.curve;
		const heaving = p >= D.heave.from;
		const lift = D.lift[0] + (D.lift[1] - D.lift[0]) * clamp01((p - D.heave.from) / (1 - D.heave.from));
		let sheet = false;
		const near = this.near(cx, cz, reach);
		for (const stone of near) {
			if (stone.kind === "none" || this.built(stone, 0)) continue;
			// How far it is from the middle of the hit: to its nearest edge, and a little in.
			const ex = Math.max(0, Math.abs(cx - stone.cx) - stone.hx);
			const ez = Math.max(0, Math.abs(cz - stone.cz) - stone.hz);
			const t = (Math.hypot(ex, ez) + 0.35 * Math.min(stone.hx, stone.hz)) / radius;
			const f = Math.max(0, 1 - t / D.reach) ** D.falloff;
			if (t * radius > reach) continue;
			const key = keyOf(stone);
			let add = most * f * (0.75 + 0.5 * mixed(stone.id, seed));
			// (The stone it lands on takes at least so much, unless it's already out of its bed or in pieces.)
			if (least >= 0 && ex === 0 && ez === 0) {
				const had = this.stones.get(key)?.stage ?? STAGE.place;
				const kind = stone.kind as Exclude<StoneKind, "none">;
				const floor = range(D.under[kind], least) * (D.stages[kind][0] as number);
				if (had <= STAGE.rocked) add = Math.max(add, floor);
			}
			if (add < D.least) continue;
			const state = this.stateOf(stone, key);
			const from = state.stage;
			if (from === STAGE.gone) continue;
			// (Once it's in pieces, or out of its bed, its cracks and its lean stay as they are.)
			if (add > state.strongest && from <= STAGE.rocked) {
				state.strongest = add;
				// Facing the hole: from its middle toward the hit's (or its own way, struck square in the middle).
				const dx = cx - stone.cx;
				const dz = cz - stone.cz;
				const a = Math.hypot(dx, dz) > 0.05 ? Math.atan2(dz, dx) : mixed(stone.id, seed + 0.5) * TAU;
				// (As the sheet keeps it: in 256ths of a turn.)
				state.dir = (Math.round(((a / TAU + 1) % 1) * 256) % 256) * (TAU / 256);
			}
			state.level += add;
			// (Nothing is heaved up into a wall, or sunk under one.)
			const room = !this.built(stone, BUILT_MARGIN);
			const to = this.stageFor(state, from, add, heaving && room && t >= D.heave.inner);
			this.settle(state, to);
			if (to !== from) {
				changes.push({ state, from, to });
				if (from === STAGE.lifted || to === STAGE.gone) this.drop(state);
				if (to === STAGE.lifted) this.heave(state, lift);
				else if (to === STAGE.shattered && heaving && room && stone.kind !== "sett") this.sink(state);
			}
			// (Only what the sheet shows differently has to go to the graphics card again.)
			if (this.write(state)) sheet = true;
		}
		if (this.follow(near, changes)) sheet = true;
		if (sheet) this.version++;
		// The ground under what's lying about may have moved: each settles onto it again.
		if (this.pieces.length > 0) this.refit(cx, cz, reach * 1.2);
		if (this.moved) this.raise();
		return changes;
	}

	/**
	 * A small impact at (x, z), `size` 0..1 (see `PAVING_DAMAGE.mark`), by
	 * something going (vx, vz): the stone it lands on cracked across (a sett
	 * knocked loose), a bigger one cracking it more and those beside it, or
	 * tipping it. Over and over in one place, they add up as any hits do.
	 */
	mark(x: number, z: number, size: number, vx = 0, vz = 0): Change[] {
		const s = clamp01(size);
		const kind = this.paving.kindAt(x, z);
		// (Round a cover it's setts, mostly.)
		const M = kind === "sett" || kind === "cover" ? PAVING_DAMAGE.mark.sett : PAVING_DAMAGE.mark;
		return this.hit(x, z, range(M.radius, s), range(M.power, s), vx, vz, s);
	}

	/** What has happened to a stone, from the first time anything does. */
	private stateOf(stone: Stone, key = keyOf(stone)): StoneState {
		let state = this.stones.get(key);
		if (!state) {
			const texels = this.texelsOf(stone, key);
			state = {
				key,
				stone,
				level: 0,
				stage: STAGE.place,
				crack: 0,
				dir: 0,
				amount: 0,
				sunk: false,
				strongest: 0,
				texels,
			};
			this.stones.set(key, state);
		}
		return state;
	}

	/**
	 * A kerb stone doesn't bend, nor does an iron cover: where the ground under
	 * one of these has been dug (or thrown up), it goes with it whole, a piece
	 * lying as the ground does from one end of it to the other (`changes`: those
	 * that do now). Says whether the sheet shows any differently for it.
	 */
	private follow(near: readonly Stone[], changes: Change[]): boolean {
		const t = this.terrain;
		if (!t) return false;
		let sheet = false;
		for (const stone of near) {
			if ((stone.kind !== "kerb" && stone.kind !== "cover") || this.built(stone, BUILT_MARGIN)) continue;
			const from = this.stones.get(keyOf(stone))?.stage ?? STAGE.place;
			if (from > STAGE.rocked) continue;
			let moved = 0;
			for (let k = 0; k <= 8; k++) {
				// (Along the middle of it, end to end; a cover's no longer than it's wide, or hardly: across it, too.)
				const along = (k / 4 - 1) * 0.96;
				const at = (x: number, z: number) => Math.abs(t.groundAt(stone.cx + x, stone.cz + z));
				if (stone.kind === "cover" || stone.hx > stone.hz) moved = Math.max(moved, at(along * stone.hx, 0));
				if (stone.kind === "cover" || stone.hx <= stone.hz) moved = Math.max(moved, at(0, along * stone.hz));
			}
			if (moved < PAVING_DAMAGE.stiff.from) continue;
			const state = this.stateOf(stone);
			state.sunk = true;
			this.settle(state, STAGE.lifted);
			changes.push({ state, from, to: STAGE.lifted });
			this.heave(state, 0);
			if (this.write(state)) sheet = true;
		}
		return sheet;
	}

	/** The stage a stone comes to, having taken `add` more (to `level`). */
	private stageFor(s: StoneState, from: Stage, add: number, ring: boolean): Stage {
		const kind = s.stone.kind as Exclude<StoneKind, "none">;
		const [rock, shatter, most] = PAVING_DAMAGE.stages[kind];
		// (Some covers go when the fight says so, and not for anything that lands on them here: see `cover`.)
		const gone = this.theirs.has(s.key) ? Number.POSITIVE_INFINITY : most;
		if (from === STAGE.lifted) {
			if (gone > most) return from;
			// A slab already out of its bed, hit again: it breaks (a kerb stone or a cover is knocked out whole; one
			// that's only gone down with the ground is still bedded in it, and takes as much as it would have where it
			// was).
			if (s.sunk ? s.level < gone : add < 0.25) return from;
			if (s.level >= gone || kind === "kerb" || kind === "cover") return STAGE.gone;
			s.level = Math.max(s.level, shatter);
			return STAGE.shattered;
		}
		let to: Stage =
			s.level >= gone
				? STAGE.gone
				: s.level >= shatter
					? STAGE.shattered
					: s.level >= rock
						? STAGE.rocked
						: STAGE.place;
		if (to < from) to = from;
		// The ring round a big hit's middle is heaved up out of its bed (a slab or a kerb stone: setts are too small).
		if (ring && kind !== "sett" && from <= STAGE.rocked && to <= STAGE.rocked) {
			if (s.level >= rock * PAVING_DAMAGE.heave.least[kind]) to = STAGE.lifted;
		}
		return to;
	}

	/** Its cracks and how far into its stage it is, from its level. */
	private settle(s: StoneState, stage: Stage): void {
		const kind = s.stone.kind as Exclude<StoneKind, "none">;
		const [rock, shatter, gone] = PAVING_DAMAGE.stages[kind];
		s.stage = stage;
		if (kind === "sett") {
			// (Most setts never crack; the few that do, once.)
			s.crack = hash(s.stone.id * 91.7) < PAVING_DAMAGE.settCracks && s.level >= rock ? 0.3 : 0;
		} else if (kind !== "cover") {
			// (A line, then two by the time it rocks, and the third only once it's nearly in pieces. A slab that's come
			// up out of its bed whole is whole, and so is a kerb stone: cracked across once at the most, but for what
			// the slab had already.)
			const from = rock * PAVING_DAMAGE.crackFrom;
			const crack = clamp01((s.level - from) / (rock * PAVING_DAMAGE.crackAll - from));
			const whole = kind === "kerb" || stage === STAGE.lifted;
			if (stage === STAGE.shattered) s.crack = 1;
			else s.crack = Math.max(s.crack, whole ? Math.min(crack, PAVING_DAMAGE.crackOnce) : crack);
		}
		if (stage === STAGE.rocked || stage === STAGE.lifted) {
			const span = Number.isFinite(shatter) ? shatter - rock : 1.5;
			s.amount = clamp01((s.level - rock) / span);
		} else if (stage === STAGE.shattered) {
			s.amount = clamp01((s.level - shatter) / (gone - shatter));
		} else {
			s.amount = 0;
		}
	}

	/**
	 * Write a stone's state into every texel that is it: R how cracked, G its
	 * stage (a quarter a stage), B the way to the hole (in 256ths of a turn),
	 * A how far into its stage. Each byte as the shader reads it (0..1).
	 * Says whether that's any different from what the sheet had.
	 */
	private write(s: StoneState): boolean {
		if (s.stage >= STAGE.lifted && s.stone.kind === "kerb") this.uncover(s.stone, s.key);
		const r = Math.round(clamp01(s.crack) * 255);
		const g = Math.round((s.stage / 4) * 255);
		const b = Math.round((s.dir / TAU) * 256) % 256;
		// (What's rocked or shattered at all shows it: an amount from a quarter up.)
		const a = s.stage === STAGE.place ? 0 : Math.round((0.25 + 0.75 * clamp01(s.amount)) * 255);
		const d = this.data;
		const first = s.texels[0];
		if (
			first === undefined ||
			(d[first * 4] === r && d[first * 4 + 1] === g && d[first * 4 + 2] === b && d[first * 4 + 3] === a)
		)
			return false;
		for (const k of s.texels) {
			d[k * 4] = r;
			d[k * 4 + 1] = g;
			d[k * 4 + 2] = b;
			d[k * 4 + 3] = a;
		}
		return true;
	}

	/** How far into its stage the sheet has it (0..1, as the shader reads it). */
	static amountOf(s: StoneState): number {
		return s.stage === STAGE.place ? 0 : Math.round((0.25 + 0.75 * clamp01(s.amount)) * 255) / 255;
	}

	/** Is a stone under a building (its middle within one's footprint, or with `margin`, any of it within that much of one)? */
	private built(s: Stone, margin: number): boolean {
		for (const k of this.keep) {
			const reachX = k.hx + (margin > 0 ? margin + s.hx : 0);
			const reachZ = k.hz + (margin > 0 ? margin + s.hz : 0);
			if (Math.abs(s.cx - k.x) < reachX && Math.abs(s.cz - k.z) < reachZ) return true;
		}
		return false;
	}

	/** The stones round a point, each once, in a steady order (texel by texel, row by row). */
	private near(x: number, z: number, r: number): Stone[] {
		const G = DAMAGE_GRID;
		const out: Stone[] = [];
		const seen = new Set<number>();
		const i0 = Math.max(0, Math.floor((x - r + G.half) / G.texel));
		const i1 = Math.min(G.size - 1, Math.floor((x + r + G.half) / G.texel));
		const j0 = Math.max(0, Math.floor((z - r + G.half) / G.texel));
		const j1 = Math.min(G.size - 1, Math.floor((z + r + G.half) / G.texel));
		for (let j = j0; j <= j1; j++) {
			const pz = -G.half + (j + 0.5) * G.texel;
			for (let i = i0; i <= i1; i++) {
				const px = -G.half + (i + 0.5) * G.texel;
				if ((px - x) ** 2 + (pz - z) ** 2 > r * r) continue;
				const k = this.stoneOfTexel(i, j);
				if (k < 0 || seen.has(k)) continue;
				seen.add(k);
				out.push(this.layout[k] as Stone);
			}
		}
		return out;
	}

	/** The texels whose middles lie on a stone (by the layout: where a kerb cuts across a flag, the kerb's). */
	private texelsOf(s: Stone, key: string): number[] {
		const G = DAMAGE_GRID;
		const out: number[] = [];
		const own = this.indexOf.get(key);
		if (own === undefined) return out;
		const i0 = Math.max(0, Math.floor((s.cx - s.hx + G.half) / G.texel));
		const i1 = Math.min(G.size - 1, Math.floor((s.cx + s.hx + G.half) / G.texel));
		const j0 = Math.max(0, Math.floor((s.cz - s.hz + G.half) / G.texel));
		const j1 = Math.min(G.size - 1, Math.floor((s.cz + s.hz + G.half) / G.texel));
		for (let j = j0; j <= j1; j++) {
			for (let i = i0; i <= i1; i++) if (this.stoneOfTexel(i, j) === own) out.push(j * G.size + i);
		}
		return out;
	}

	/**
	 * Which stone a texel's middle is on (an index into `layout`; −1 none),
	 * looked up from the layout the first time it's asked and kept: the
	 * street is laid the same every fight.
	 */
	private stoneOfTexel(i: number, j: number): number {
		const G = DAMAGE_GRID;
		const t = j * G.size + i;
		const known = this.texelStone[t] as number;
		if (known !== UNKNOWN) return known;
		const s = this.paving.stoneAt(-G.half + (i + 0.5) * G.texel, -G.half + (j + 0.5) * G.texel);
		let k = -1;
		if (s.kind !== "none") {
			const key = keyOf(s);
			const had = this.indexOf.get(key);
			if (had !== undefined) k = had;
			else {
				k = this.layout.length;
				this.layout.push(s);
				this.indexOf.set(key, k);
			}
		}
		this.texelStone[t] = k;
		return k;
	}

	/**
	 * The part of a stone that's there: another may be laid over the rest of it (a kerb over the end of a row of
	 * flags, the next pavement over a kerb), or the ground it's on may end (the plaza's last slabs, a kerb's corner).
	 */
	private partOf(s: StoneState): { x: number; z: number; hx: number; hz: number } {
		const G = DAMAGE_GRID;
		const st = s.stone;
		const across = { i0: Number.POSITIVE_INFINITY, i1: -1, j0: Number.POSITIVE_INFINITY, j1: -1 };
		for (const k of s.texels) {
			const i = k % G.size;
			const j = Math.floor(k / G.size);
			across.i0 = Math.min(across.i0, i);
			across.i1 = Math.max(across.i1, i);
			across.j0 = Math.min(across.j0, j);
			across.j1 = Math.max(across.j1, j);
		}
		// (To its own edge where that's within half a texel: a texel goes to whichever stone its middle is on.)
		const end = (own: number, texel: number) => {
			const at = texel * G.texel - G.half;
			return Math.abs(own - at) < G.texel * 0.51 ? own : at;
		};
		const x0 = end(st.cx - st.hx, across.i0);
		const x1 = end(st.cx + st.hx, across.i1 + 1);
		const z0 = end(st.cz - st.hz, across.j0);
		const z1 = end(st.cz + st.hz, across.j1 + 1);
		return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2 };
	}

	/** A whole stone out of its bed: its edge toward the hole lifted, or (`lift` 0) gone down with the ground. */
	private heave(s: StoneState, lift: number): void {
		const st = s.stone;
		const kind = st.kind as Exclude<StoneKind, "none">;
		const joint = 0.006;
		const part = this.partOf(s);
		// Its edge toward the hole raised by `lift` over its far edge, and leaning a little to one side.
		const ux = Math.cos(s.dir);
		const uz = Math.sin(s.dir);
		const across = Math.abs(ux) * part.hx + Math.abs(uz) * part.hz;
		const rise = lift / (2 * across);
		const roll = (hash(st.id * 13.1 + 0.3) - 0.5) * 0.04;
		this.lay({
			state: s,
			whole: true,
			x: part.x,
			z: part.z,
			hx: part.hx - joint,
			hz: part.hz - joint,
			thick: PAVING_DAMAGE.thick[kind],
			yaw: 0,
			top: 0,
			gx: ux * rise - uz * roll,
			gz: uz * rise + ux * roll,
			id: st.id,
			order: 0,
		});
	}

	/** A slab shattered by a big hit: its biggest piece broken out lies sunk into the hole where it was. */
	private sink(s: StoneState): void {
		const st = s.stone;
		const amount = PavingDamage.amountOf(s);
		const lines = crackLines(st.id, s.dir, st.hx, st.hz);
		// Find the pieces broken out (as the shader has them), and the biggest of them.
		const N = 8;
		const tally = new Map<
			number,
			{ n: number; x: number; z: number; x0: number; x1: number; z0: number; z1: number }
		>();
		for (let b = 0; b < N; b++) {
			for (let a = 0; a < N; a++) {
				const lx = ((a + 0.5) / N - 0.5) * 2 * st.hx;
				const lz = ((b + 0.5) / N - 0.5) * 2 * st.hz;
				const r = regionAt(lines, 3, lx, lz);
				if (!pieceGone(r, st.id, amount)) continue;
				const t = tally.get(r) ?? { n: 0, x: 0, z: 0, x0: lx, x1: lx, z0: lz, z1: lz };
				t.n++;
				t.x += lx;
				t.z += lz;
				t.x0 = Math.min(t.x0, lx);
				t.x1 = Math.max(t.x1, lx);
				t.z0 = Math.min(t.z0, lz);
				t.z1 = Math.max(t.z1, lz);
				tally.set(r, t);
			}
		}
		let best: (typeof tally extends Map<number, infer T> ? T : never) | null = null;
		for (const t of tally.values()) if (!best || t.n > best.n) best = t;
		if (!best || best.n < 4) return;
		const cell = (2 * Math.min(st.hx, st.hz)) / N;
		const hx = Math.max(0.08, ((best.x1 - best.x0) / 2 + cell / 2) * 0.75);
		const hz = Math.max(0.08, ((best.z1 - best.z0) / 2 + cell / 2) * 0.75);
		// Tipped into the hole: down toward it, and its own way a little.
		const h1 = hash(st.id * 7.7 + 0.11);
		const h2 = hash(st.id * 5.3 + 0.71);
		const steep = 0.14 + 0.2 * h1;
		const ux = Math.cos(s.dir);
		const uz = Math.sin(s.dir);
		const side = (h2 - 0.5) * 0.2;
		this.lay({
			state: s,
			whole: false,
			x: st.cx + best.x / best.n,
			z: st.cz + best.z / best.n,
			hx,
			hz,
			thick: PAVING_DAMAGE.thick[st.kind as Exclude<StoneKind, "none">],
			yaw: (h2 - 0.5) * 0.5,
			top: 0,
			gx: -ux * steep - uz * side,
			gz: -uz * steep + ux * side,
			id: hash(st.id * 3.1 + 0.9),
			order: 0,
		});
	}

	/** Put a piece down (the oldest of its kind taken up if there are too many: its stone is gone). */
	private lay(p: Piece): void {
		const whole = p.whole;
		const most = whole ? PAVING_DAMAGE.pieces.lifted : PAVING_DAMAGE.pieces.shards;
		let count = 0;
		for (const q of this.pieces) if (q.whole === whole) count++;
		if (count >= most) {
			const old = this.pieces.findIndex((q) => q.whole === whole);
			const gone = this.pieces[old] as Piece;
			this.pieces.splice(old, 1);
			if (gone.whole && gone.state.stage === STAGE.lifted) {
				gone.state.stage = STAGE.gone;
				this.write(gone.state);
				this.version++;
			}
		}
		p.order = this.laid++;
		this.fit(p);
		this.pieces.push(p);
		this.moved = true;
	}

	/** Take up whatever is lying out of a stone's bed. */
	private drop(s: StoneState): void {
		let k = 0;
		let any = false;
		for (const p of this.pieces) {
			if (p.state === s) any = true;
			else this.pieces[k++] = p;
		}
		this.pieces.length = k;
		if (any) this.moved = true;
	}

	/** A kerb stone is out of its bed: there's the ground it lay on there now, down to the road. */
	private uncover(stone: Stone, key: string): void {
		const t = this.terrain;
		if (!t?.levels) return;
		const c = t.cell;
		const from = (v: number) => (Math.floor(v / c + 1e-6) + 0.5) * c;
		for (let z = from(stone.cz - stone.hz); z < stone.cz + stone.hz; z += c)
			for (let x = from(stone.cx - stone.hx); x < stone.cx + stone.hx; x += c)
				if (keyOf(this.paving.stoneAt(x, z)) === key) t.openKerb(x, z);
	}

	/** Settle a piece onto the ground as it is: a heaved slab rests on its far edge, clear of the ground all over; a sunk piece lies in it. */
	private fit(p: Piece): void {
		const t = this.terrain;
		const ground = (x: number, z: number) => (t ? t.groundAt(x, z) : 0);
		const c = Math.cos(p.yaw);
		const s = Math.sin(p.yaw);
		if (!p.whole) {
			// Its middle at the ground, the rest of it as it's tipped: half in, half out.
			p.top = ground(p.x, p.z) + 0.01;
			return;
		}
		if (p.state.sunk) {
			// As the ground lies from one end of it to the other, and from side to side.
			const most = PAVING_DAMAGE.stiff.steepest;
			const slope = (dx: number, dz: number) => {
				const rise = ground(p.x + dx, p.z + dz) - ground(p.x - dx, p.z - dz);
				return Math.max(-most, Math.min(most, rise / (2 * Math.max(1e-3, Math.hypot(dx, dz)))));
			};
			p.gx = slope(p.hx * 0.9, 0);
			p.gz = slope(0, p.hz * 0.9);
		}
		// The lowest its top can be and still clear the ground everywhere under it, as it slopes.
		let top = Number.NEGATIVE_INFINITY;
		for (let b = 0; b <= 8; b++) {
			for (let a = 0; a <= 8; a++) {
				const lx = (a / 8 - 0.5) * 2 * p.hx;
				const lz = (b / 8 - 0.5) * 2 * p.hz;
				const dx = lx * c + lz * s;
				const dz = -lx * s + lz * c;
				top = Math.max(top, ground(p.x + dx, p.z + dz) + 0.006 - (p.gx * dx + p.gz * dz));
			}
		}
		p.top = top;
	}

	/** Settle everything lying within `r` of a point onto the ground again. */
	private refit(x: number, z: number, r: number): void {
		let any = false;
		for (const p of this.pieces) {
			if (Math.hypot(p.x - x, p.z - z) > r + Math.max(p.hx, p.hz)) continue;
			this.fit(p);
			any = true;
		}
		if (any) this.moved = true;
	}

	/** Write every piece's top into the ground, so whatever rests on the ground rests on them. */
	private raise(): void {
		this.moved = false;
		this.piecesVersion++;
		const t = this.terrain;
		if (!t) return;
		t.clearRaised();
		for (const p of this.pieces) t.raise(p);
	}
}

/** How high a piece's top is at a point (metres), if the point is on it. */
export function pieceTopAt(p: Piece, x: number, z: number): number | null {
	const c = Math.cos(p.yaw);
	const s = Math.sin(p.yaw);
	const dx = x - p.x;
	const dz = z - p.z;
	const lx = dx * c - dz * s;
	const lz = dx * s + dz * c;
	if (Math.abs(lx) > p.hx || Math.abs(lz) > p.hz) return null;
	return p.top + p.gx * dx + p.gz * dz;
}
