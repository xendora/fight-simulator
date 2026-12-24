import type * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { type GroundRect, hash, PAVING, Paving, SALT, stoneHash } from "../src/anim/paving";
import { cityArena } from "../src/content/city";
import { RELAID } from "../src/content/streetMarks";
import { INSET_PICTURES } from "../src/paint/insets";
import { layTexture, streetRows } from "../src/render/streetPaint";

/**
 * What the street's shader is told of the layout, and that by the sums it
 * does with it (`streetMaterial` in src/render/street.ts, done here step for
 * step) every point of the pavements, and of what's let into the ground, is
 * on the stone the layout says, and every sett of a marking is one of its.
 */
describe("the street's layout, as the shader has it", () => {
	const city = cityArena();
	const paving = new Paving(city);
	const n = PAVING.blocks;
	const texels = layTexture(city, paving).image.data as Uint8Array;
	const { rows, markings, insets } = streetRows(paving);
	/** The two rows of one of them (`first`: where its lot starts). */
	const told = (number: number, first = 0) =>
		[rows[first + number * 2], rows[first + number * 2 + 1]] as [THREE.Vector4, THREE.Vector4];
	/** How far a spot is inside a rectangle, to its nearest edge. */
	const insideBy = (r: THREE.Vector4, x: number, z: number) => Math.min(x - r.x, z - r.y, r.z - x, r.w - z);

	/** The block a point is in, as the shader reads it. */
	const block = (x: number, z: number) => {
		const at = (v: number) => Math.max(0, Math.min(n - 1, Math.floor((v + city.halfSize) / paving.block)));
		return (at(z) * n + at(x)) * 4;
	};
	/** One of the pavements a point's block is told of. */
	const pavement = (number: number, x: number, z: number) => {
		const [e, f] = told(number);
		const low = [x - e.x, z - e.y] as const;
		const high = [e.z - x, e.w - z] as const;
		const to = [Math.min(low[0], high[0]), Math.min(low[1], high[1])] as const;
		const on = Math.min(...to) >= 0;
		const nearLow = [high[0] >= low[0], high[1] >= low[1]] as const;
		return {
			corner: [e.x, e.y] as const,
			flags: f,
			on,
			within: Math.min(...to) >= PAVING.kerb.width,
			inTo: on ? to : ([9, 9] as const),
			edge: [nearLow[0] ? e.x : e.z, nearLow[1] ? e.y : e.w] as const,
			toward: [nearLow[0] ? -1 : 1, nearLow[1] ? -1 : 1] as const,
		};
	};
	/** The stone of a pavement, or of what's let in, that a point is on, by the shader's sums (null: it's on none). */
	const shaded = (x: number, z: number) => {
		const k = block(x, z);
		const [at, is] = told(Math.floor((texels[k] as number) / 2), insets);
		if (insideBy(at, x, z) >= 0) {
			const [i, j] = [Math.floor((x - at.x) / is.y), Math.floor((z - at.y) / is.z)];
			return {
				kind: INSET_PICTURES[is.x] === "blisters" ? "flag" : "cover",
				inlay: INSET_PICTURES[is.x],
				cx: at.x + (i + 0.5) * is.y,
				cz: at.y + (j + 0.5) * is.z,
				id: stoneHash(i + is.w, j, SALT.flag),
			};
		}
		const last = pavement(texels[k + 2] as number, x, z);
		const other = pavement(texels[k + 3] as number, x, z);
		const ph = PAVING.plazaHalf;
		const ring = Math.max(Math.abs(x), Math.abs(z)) <= ph;
		if (!last.on && !other.on && !ring) return null;
		const K = PAVING.kerb.width;
		if (last.within || other.within) {
			const p = last.within ? last : other;
			const [w, d, first] = [p.flags.x, p.flags.y, p.flags.z];
			const j = Math.floor((z - p.corner[1] - K) / d);
			const cast = p.flags.w === 1;
			const shift = cast ? 0 : (((j % 2) + 2) % 2) * 0.5 * w;
			const i = Math.floor((x - p.corner[0] - K + shift) / w);
			const by = PAVING.cast.stones;
			return {
				kind: "flag",
				cx: p.corner[0] + K + (i + 0.5) * w - shift,
				cz: p.corner[1] + K + (j + 0.5) * d,
				id: stoneHash(i + first, j, SALT.flag),
				slab: cast ? stoneHash(Math.floor(i / by) + first, Math.floor(j / by), SALT.cast) : undefined,
			};
		}
		const axis = (ring ? ph - Math.abs(z) : Math.min(last.inTo[1], other.inTo[1])) >= K ? 0 : 1;
		const p = last.inTo[axis] >= other.inTo[axis] ? other : last;
		// (Round the plaza, its own, whatever pavement comes up to it.)
		const toward = ring ? Math.sign(axis === 1 ? z : x) : p.toward[axis];
		const mid = (ring ? toward * ph : p.edge[axis]) - (toward * K) / 2;
		const i = Math.floor(axis === 1 ? x : z);
		return {
			kind: "kerb",
			cx: axis === 1 ? i + 0.5 : mid,
			cz: axis === 1 ? mid : i + 0.5,
			id: stoneHash(i, Math.round(mid * 40), axis === 1 ? SALT.kerb : SALT.kerbAlongZ),
		};
	};

	/** Whether a sett is one of a marking's, by the shader's sums from what a point of it is told. */
	const marked = (x: number, z: number, s: { cx: number; cz: number; id: number }) => {
		const [at, is] = told(Math.floor((texels[block(x, z) + 1] as number) / 16), markings);
		const toEdge = insideBy(at, s.cx, s.cz);
		const along = (s.cx - at.x) * is.z + (s.cz - at.y) * is.w;
		const share = is.x - Math.floor(is.x);
		if (toEdge < 0 || toEdge > is.y || along - Math.floor(along) > share || hash(s.id + 0.57) < RELAID)
			return undefined;
		return is.x >= 1 ? "ochre" : "white";
	};

	it("finds every stone of the pavements, and of what's let in, where the layout has it", () => {
		const seen = { flag: 0, kerb: 0, cover: 0 };
		let cast = 0;
		for (let k = 0; k < 200_000; k++) {
			// (Never quite on a line between two stones, where it's either's.)
			const x = (hash(k) - 0.5) * 2 * city.halfSize + 1.23e-5;
			const z = (hash(k + 0.5) - 0.5) * 2 * city.halfSize + 1.23e-5;
			const kind = paving.kindAt(x, z);
			// (Indoors and the plaza lie over the pavements, by sums of their own.)
			if (kind === "none" || kind === "plaza") continue;
			const got = shaded(x, z);
			const where = `${x.toFixed(3)}, ${z.toFixed(3)}`;
			expect(got?.kind ?? "sett", where).toBe(kind);
			if (!got || kind === "sett") continue;
			const s = paving.stoneAt(x, z);
			expect(Math.abs(got.cx - s.cx) + Math.abs(got.cz - s.cz), where).toBeLessThan(1e-6);
			expect(got.id, where).toBe(s.id);
			expect(got.slab, where).toBe(s.slab);
			expect(got.inlay, where).toBe(s.inlay);
			seen[kind]++;
			if (s.slab !== undefined) cast++;
		}
		expect(seen.flag).toBeGreaterThan(20_000);
		expect(seen.kerb).toBeGreaterThan(2000);
		expect(cast).toBeGreaterThan(2000);
		expect(seen.cover).toBeGreaterThan(300);
	});

	it("finds every sett of the markings, from anywhere on it, and no other", () => {
		const seen = { white: 0, ochre: 0, none: 0 };
		for (let k = 0; k < 400_000; k++) {
			const x = (hash(k + 0.2) - 0.5) * 2 * city.halfSize + 1.23e-5;
			const z = (hash(k + 0.7) - 0.5) * 2 * city.halfSize + 1.23e-5;
			const s = paving.stoneAt(x, z);
			if (s.kind !== "sett") continue;
			// (On the setts of the other way round, beside a seam, a point's block is another's: that's the layout's.)
			expect(marked(x, z, s), `${x.toFixed(3)}, ${z.toFixed(3)}`).toBe(s.inlay);
			seen[(s.inlay as "white" | "ochre" | undefined) ?? "none"]++;
		}
		expect(seen.white).toBeGreaterThan(1500);
		expect(seen.ochre).toBeGreaterThan(500);
		expect(seen.none).toBeGreaterThan(100_000);
	});

	it("tells which way the setts are laid, apart from what else that byte says", () => {
		for (let j = 0; j < n; j++)
			for (let i = 0; i < n; i++) expect((texels[(j * n + i) * 4] as number) % 2).toBe(paving.settLay[j * n + i]);
	});

	it("is told of every pavement that reaches a block (never more than two)", () => {
		for (let j = 0; j < n; j++) {
			for (let i = 0; i < n; i++) {
				const [x, z] = [-paving.half + i * paving.block, -paving.half + j * paving.block];
				const there = paving.pavements.flatMap((r: GroundRect, p) =>
					r.x0 < x + paving.block && r.x1 > x && r.z0 < z + paving.block && r.z1 > z ? [p + 1] : [],
				);
				const k = (j * n + i) * 4;
				expect(there.length, `block ${i}, ${j}`).toBeLessThanOrEqual(2);
				expect([texels[k + 2], texels[k + 3]].filter((v) => v).reverse()).toEqual(there);
			}
		}
	});
});
