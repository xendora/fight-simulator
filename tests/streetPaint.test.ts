import { describe, expect, it } from "vitest";
import { type GroundRect, hash, PAVING, Paving, SALT, stoneHash } from "../src/anim/paving";
import { cityArena } from "../src/content/city";
import { layTexture, pavementRows } from "../src/render/streetPaint";

/**
 * What the street's shader is told of the layout, and that by the sums it
 * does with it (`streetMaterial` in src/render/street.ts, done here step for
 * step) every point of the pavements is on the stone the layout says.
 */
describe("the street's layout, as the shader has it", () => {
	const city = cityArena();
	const paving = new Paving(city);
	const n = PAVING.blocks;
	const texels = layTexture(city, paving).image.data as Uint8Array;
	const rows = pavementRows(paving);

	/** The block a point is in, as the shader reads it. */
	const block = (x: number, z: number) => {
		const at = (v: number) => Math.max(0, Math.min(n - 1, Math.floor((v + city.halfSize) / paving.block)));
		return (at(z) * n + at(x)) * 4;
	};
	/** One of the pavements a point's block is told of. */
	const pavement = (number: number, x: number, z: number) => {
		const [e, f] = [rows[number * 2], rows[number * 2 + 1]] as [(typeof rows)[number], (typeof rows)[number]];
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
	/** The stone of a pavement a point is on, by the shader's sums (null: it's on none). */
	const shaded = (x: number, z: number) => {
		const k = block(x, z);
		const last = pavement(texels[k + 2] as number, x, z);
		const other = pavement(texels[k + 3] as number, x, z);
		if (!last.on && !other.on) return null;
		const K = PAVING.kerb.width;
		if (last.within || other.within) {
			const p = last.within ? last : other;
			const [w, d, first] = [p.flags.x, p.flags.y, p.flags.z];
			const j = Math.floor((z - p.corner[1] - K) / d);
			const shift = (((j % 2) + 2) % 2) * 0.5 * w;
			const i = Math.floor((x - p.corner[0] - K + shift) / w);
			return {
				kind: "flag",
				cx: p.corner[0] + K + (i + 0.5) * w - shift,
				cz: p.corner[1] + K + (j + 0.5) * d,
				id: stoneHash(i + first, j, SALT.flag),
			};
		}
		const axis = Math.min(last.inTo[1], other.inTo[1]) >= K ? 0 : 1;
		const p = last.inTo[axis] >= other.inTo[axis] ? other : last;
		const mid = p.edge[axis] - (p.toward[axis] * K) / 2;
		const i = Math.floor(axis === 1 ? x : z);
		return {
			kind: "kerb",
			cx: axis === 1 ? i + 0.5 : mid,
			cz: axis === 1 ? mid : i + 0.5,
			id: stoneHash(i, Math.round(mid * 40), axis === 1 ? SALT.kerb : SALT.kerbAlongZ),
		};
	};

	it("finds every stone of the pavements where the layout has it", () => {
		const seen = { flag: 0, kerb: 0 };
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
			seen[kind]++;
		}
		expect(seen.flag).toBeGreaterThan(20_000);
		expect(seen.kerb).toBeGreaterThan(2000);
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
