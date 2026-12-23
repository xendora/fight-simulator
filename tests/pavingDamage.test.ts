import { describe, expect, it } from "vitest";
import { Paving, type StoneKind } from "../src/anim/paving";
import {
	crackLines,
	DAMAGE_GRID,
	PAVING_DAMAGE,
	PavingDamage,
	pieceGone,
	pieceTopAt,
	regionAt,
	STAGE,
	type StoneState,
} from "../src/anim/pavingDamage";
import { TERRAIN, Terrain } from "../src/anim/terrain";
import { cityArena, footprints } from "../src/content/city";

const city = cityArena();
const paving = new Paving(city);

/** A spot well inside ground of a kind (every stone within `room` of it the same kind). */
function spotOf(kind: StoneKind, room = 2): { x: number; z: number } {
	for (let z = -26; z < 26; z += 0.5) {
		for (let x = -26; x < 26; x += 0.5) {
			let all = true;
			for (let a = 0; a < 16 && all; a++) {
				const ang = (a / 16) * Math.PI * 2;
				for (const r of [0, room / 2, room]) {
					if (paving.kindAt(x + Math.cos(ang) * r, z + Math.sin(ang) * r) !== kind) all = false;
				}
			}
			if (all) return { x, z };
		}
	}
	throw new Error(`no ${kind} ground`);
}

const fresh = () => {
	const terrain = new Terrain(city.halfSize, footprints(city.structures));
	return { terrain, damage: new PavingDamage(paving, terrain, undefined, footprints(city.structures)) };
};
const stages = (d: PavingDamage) => {
	const n: number[] = [0, 0, 0, 0, 0];
	for (const s of d.stones.values()) n[s.stage] = (n[s.stage] ?? 0) + 1;
	return { at: (stage: number) => n[stage] ?? 0 };
};
const dist = (s: StoneState, x: number, z: number) => Math.hypot(s.stone.cx - x, s.stone.cz - z);

describe("paving damage", () => {
	it("breaks the middle of a big hit, heaves the ring round it and cracks the ring outside that", () => {
		const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
		for (const kind of ["flag", "plaza"] as const) {
			const at = spotOf(kind, 4);
			const { terrain, damage } = fresh();
			terrain.crater(at.x, at.z, 1.4, 0.5);
			damage.hit(at.x, at.z, 1.4, 1);
			const middle = damage.stateAt(at.x, at.z) as StoneState;
			expect(middle.stage).toBeGreaterThanOrEqual(STAGE.shattered);
			const all = [...damage.stones.values()];
			const lifted = all.filter((s) => s.stage === STAGE.lifted).map((s) => dist(s, at.x, at.z));
			const broken = all
				.filter((s) => s.stage === STAGE.shattered || s.stage === STAGE.gone)
				.map((s) => dist(s, at.x, at.z));
			const cracked = all.filter((s) => s.stage === STAGE.place && s.crack > 0).map((s) => dist(s, at.x, at.z));
			expect(lifted.length).toBeGreaterThan(0);
			expect(cracked.length).toBeGreaterThan(0);
			// Broken in the middle, heaved round that, cracked further out.
			expect(mean(lifted)).toBeGreaterThan(mean(broken));
			// (On a plaza's big slabs, as far out as the furthest heaved, or further.)
			expect(mean(cracked)).toBeGreaterThanOrEqual(mean(lifted) - 1e-6);
			// Nothing beyond its reach.
			for (const s of all) {
				const ex = Math.max(0, Math.abs(at.x - s.stone.cx) - s.stone.hx);
				const ez = Math.max(0, Math.abs(at.z - s.stone.cz) - s.stone.hz);
				expect(Math.hypot(ex, ez)).toBeLessThan(1.4 * PAVING_DAMAGE.reach);
			}
		}
	});

	it("only cracks a stone or two under a small hit", () => {
		const at = spotOf("flag", 2);
		const { damage } = fresh();
		damage.hit(at.x, at.z, 0.75, 0.3);
		const n = stages(damage);
		expect(n.at(STAGE.rocked) + n.at(STAGE.shattered) + n.at(STAGE.lifted) + n.at(STAGE.gone)).toBe(0);
		const cracked = [...damage.stones.values()].filter((s) => s.crack > 0);
		expect(cracked.length).toBeGreaterThanOrEqual(1);
		expect(cracked.length).toBeLessThanOrEqual(6);
	});

	it("carries on from where a stone was, one way only: cracked, rocked, shattered, gone", () => {
		const at = spotOf("flag", 2);
		const { damage } = fresh();
		const seen: number[] = [];
		let crack = 0;
		for (let i = 0; i < 30; i++) {
			damage.hit(at.x, at.z, 0.6, 0.4);
			const s = damage.stateAt(at.x, at.z) as StoneState;
			expect(s.stage).toBeGreaterThanOrEqual(seen.at(-1) ?? 0);
			if (s.stage === STAGE.place) {
				expect(s.crack).toBeGreaterThanOrEqual(crack);
				crack = s.crack;
			}
			if (seen.at(-1) !== s.stage) seen.push(s.stage);
		}
		expect(seen).toEqual([STAGE.place, STAGE.rocked, STAGE.shattered, STAGE.gone]);
	});

	it("knocks setts loose rather than cracking them", () => {
		const at = spotOf("sett", 2);
		const { damage } = fresh();
		damage.hit(at.x, at.z, 1, 0.75);
		const all = [...damage.stones.values()];
		const moved = all.filter((s) => s.stage >= STAGE.rocked);
		expect(moved.length).toBeGreaterThan(5);
		// (One with a crack to every few setts was a road covered in little ticks.)
		const cracked = all.filter((s) => s.crack > 0);
		expect(cracked.length).toBeLessThan(all.length * 0.06);
		// Too small to heave up whole.
		expect(all.some((s) => s.stage === STAGE.lifted)).toBe(false);
	});

	it("takes a kerb stone down whole with the ground under it, straight and resting on it", () => {
		const { terrain, damage } = fresh();
		// A hard landing on the road, just off the warehouse's kerb: a dent that reaches under it.
		const at = { x: 10, z: 18.4 };
		terrain.crater(at.x, at.z, 0.9, 0.16);
		damage.hit(at.x, at.z, 0.9, 0.35);
		const kerbs = paving.stonesNear(at.x, at.z, 2.5).filter((s) => s.kind === "kerb");
		let down = 0;
		for (const s of kerbs) {
			let moved = 0;
			for (let z = s.cz - s.hz + 0.02; z < s.cz + s.hz; z += 0.04) {
				moved = Math.max(moved, Math.abs(terrain.groundAt(s.cx, z)));
			}
			const piece = damage.pieces.find((p) => p.state.stone.id === s.id);
			// One whose ground hasn't gone stays as it was. (One that moves less than anyone would see may do either.)
			if (moved < PAVING_DAMAGE.stiff.from * 0.5) expect(piece).toBeUndefined();
			if (moved < PAVING_DAMAGE.stiff.from * 1.5) continue;
			down++;
			expect(piece?.whole).toBe(true);
			const p = piece as NonNullable<typeof piece>;
			// The whole of it, in its place across the ground.
			expect(p.hz).toBeGreaterThan(0.45);
			expect(Math.abs(p.z - s.cz)).toBeLessThan(0.01);
			let gap = 9;
			for (let z = p.z - p.hz; z <= p.z + p.hz + 1e-9; z += p.hz / 12) {
				for (const x of [p.x - p.hx, p.x, p.x + p.hx]) {
					const top = pieceTopAt(p, x, z) ?? Number.NaN;
					expect(top).toBeGreaterThan(terrain.groundAt(x, z) - 1e-6);
					gap = Math.min(gap, top - terrain.groundAt(x, z));
				}
			}
			expect(gap).toBeLessThan(0.02);
			expect(Math.hypot(p.gx, p.gz)).toBeLessThan(0.45);
		}
		expect(down).toBeGreaterThan(0);
		// And one lying sunk is still there for the next: knocked right out by a heavy one, not by a light one.
		const one = damage.pieces.find((p) => p.state.sunk)?.state as StoneState;
		damage.hit(one.stone.cx, one.stone.cz, 0.5, 0.3);
		expect(one.stage).toBe(STAGE.lifted);
		for (let k = 0; k < 3; k++) damage.hit(one.stone.cx, one.stone.cz, 1.4, 1);
		expect(one.stage).toBe(STAGE.gone);
	});

	it("tips an iron cover, lifts it or throws it out, and never cracks or bends it", () => {
		const covers = paving.insets.filter((i) => i.of !== "blisters");
		const seen = new Set<number>();
		for (const { at, lay } of covers) {
			const [x, z] = [at.x0 + lay.w / 2, at.z0 + lay.d / 2];
			expect(paving.kindAt(x, z)).toBe("cover");
			for (const [off, power] of [
				[0, 0.3],
				[0.5, 0.6],
				[0.7, 1],
				[0, 1],
			] as const) {
				const { terrain, damage } = fresh();
				terrain.crater(x + off, z, 1.2, 0.3 * power);
				damage.hit(x + off, z, 1.2, power);
				const s = damage.stateAt(x, z) as StoneState;
				expect(s.stone.kind).toBe("cover");
				expect(s.crack).toBe(0);
				expect(s.stage).not.toBe(STAGE.shattered);
				seen.add(s.stage);
				// The ground has gone from under it: it's lying there whole, or it's been thrown out.
				if (s.stage === STAGE.gone) continue;
				expect(s.stage).toBe(STAGE.lifted);
				const p = damage.pieces.find((q) => q.state === s);
				expect(p?.whole).toBe(true);
				expect(Math.min(p?.hx ?? 0, p?.hz ?? 0)).toBeGreaterThan(Math.min(lay.w, lay.d) / 2 - 0.02);
			}
			// Hit again and again it comes right out, and there's nothing left of it there.
			const { damage } = fresh();
			for (let k = 0; k < 8; k++) damage.hit(x, z, 1, 0.8);
			expect(damage.stateAt(x, z)?.stage).toBe(STAGE.gone);
			expect(damage.pieces.some((p) => p.state === damage.stateAt(x, z))).toBe(false);
		}
		expect(seen).toEqual(new Set([STAGE.lifted, STAGE.gone]));
	});

	it("heaves up no more of a slab than there is, cracked across once at the most", () => {
		const { terrain, damage } = fresh();
		// By the plaza's corner, where its last slabs are cut short, and by the kerb of a pavement.
		for (const [x, z] of [
			[9.6, 9.6],
			[-9.6, 9.4],
			[14.2, -4.4],
			[-15.5, 5],
		] as const) {
			terrain.crater(x, z, 1.3, 0.3);
			damage.hit(x, z, 1.3, 0.8);
		}
		const whole = damage.pieces.filter((p) => p.whole);
		expect(whole.length).toBeGreaterThan(8);
		for (const p of whole) {
			expect(p.state.crack).toBeLessThan(0.35);
			// (Its corners are its own stone's ground, or in the joint beside it.)
			for (const sx of [-1, 1]) {
				for (const sz of [-1, 1]) {
					const s = paving.stoneAt(p.x + sx * (p.hx - 0.06), p.z + sz * (p.hz - 0.06));
					expect([s.kind, s.id]).toEqual([p.state.stone.kind, p.state.stone.id]);
				}
			}
		}
	});

	it.each([
		["flags", spotOf("flag", 3)],
		["a kerb, and what's either side of it", { x: 14.6, z: -1.6 }],
	])("writes each stone's state into the texels that are it, and nothing else: %s", (_, at) => {
		const { damage } = fresh();
		damage.hit(at.x, at.z, 1, 0.8);
		const G = DAMAGE_GRID;
		const touched = new Set<number>();
		for (const s of damage.stones.values()) {
			expect(s.texels.length).toBeGreaterThan(0);
			for (const k of s.texels) {
				touched.add(k);
				const i = k % G.size;
				const j = Math.floor(k / G.size);
				const on = paving.stoneAt(-G.half + (i + 0.5) * G.texel, -G.half + (j + 0.5) * G.texel);
				expect(on.cx).toBeCloseTo(s.stone.cx, 4);
				expect(on.cz).toBeCloseTo(s.stone.cz, 4);
				expect(damage.data[k * 4 + 1]).toBe(Math.round((s.stage / 4) * 255));
				expect(damage.data[k * 4]).toBe(Math.round(s.crack * 255));
			}
			// The shader reads a stone at the texel its middle is in: that's one of its own. (Not for a sett the kerb
			// is laid over the middle of: what's left of it goes with the kerb.)
			if (paving.stoneAt(s.stone.cx, s.stone.cz).id !== s.stone.id) {
				expect(s.stone.kind).toBe("sett");
				continue;
			}
			const ci = Math.floor((s.stone.cx + G.half) / G.texel);
			const cj = Math.floor((s.stone.cz + G.half) / G.texel);
			expect(s.texels).toContain(cj * G.size + ci);
		}
		for (let k = 0; k < G.size * G.size; k++) {
			if (touched.has(k)) continue;
			if (damage.data[k * 4] || damage.data[k * 4 + 1] || damage.data[k * 4 + 3]) throw new Error(`texel ${k} written`);
		}
	});

	it("breaks the same stones the same way every time", () => {
		const hits = [
			[spotOf("plaza", 3), 1.4, 0.9],
			[spotOf("flag", 2), 0.9, 0.6],
			[spotOf("sett", 2), 1.2, 1],
			[spotOf("plaza", 3), 0.75, 0.35],
			[{ x: 14.5, z: -4.4 }, 1.1, 0.7],
		] as const;
		const run = () => {
			const { terrain, damage } = fresh();
			for (const [p, r, power] of hits) {
				terrain.crater(p.x, p.z, r, 0.3);
				damage.hit(p.x, p.z, r, power, 2, -1);
			}
			return { data: damage.data.slice(), pieces: damage.pieces.map((p) => [p.x, p.z, p.top, p.gx, p.gz, p.whole]) };
		};
		const a = run();
		const b = run();
		expect(b.pieces).toEqual(a.pieces);
		expect(Buffer.from(b.data).equals(Buffer.from(a.data))).toBe(true);
		expect(a.pieces.length).toBeGreaterThan(0);
	});

	it("sets what rests on the ground down onto a heaved slab, and is flat again for a new fight", () => {
		const at = spotOf("plaza", 4);
		const { terrain, damage } = fresh();
		terrain.crater(at.x, at.z, 1.5, 0.4);
		damage.hit(at.x, at.z, 1.5, 1);
		const whole = damage.pieces.filter((p) => p.whole);
		expect(whole.length).toBeGreaterThan(0);
		for (const p of whole) {
			let highest = Number.NEGATIVE_INFINITY;
			let lowest = Number.POSITIVE_INFINITY;
			for (let b = 0; b <= 8; b++) {
				for (let a = 0; a <= 8; a++) {
					const x = p.x + (a / 8 - 0.5) * 2 * p.hx;
					const z = p.z + (b / 8 - 0.5) * 2 * p.hz;
					const top = pieceTopAt(p, x, z) as number;
					// Nothing resting on the ground is drawn inside it, and its top is clear of the ground it lies on.
					expect(terrain.heightAt(x, z)).toBeGreaterThanOrEqual(top - 1e-4);
					expect(top).toBeGreaterThan(terrain.groundAt(x, z));
					expect(terrain.heightAt(x, z)).toBeLessThanOrEqual(terrain.groundAt(x, z) + TERRAIN.maxRim + 1e-4);
					highest = Math.max(highest, top - terrain.groundAt(x, z));
					lowest = Math.min(lowest, top - terrain.groundAt(x, z));
				}
			}
			// One edge lifted clear of its bed by some centimetres, the other down on it.
			expect(highest).toBeGreaterThan(0.03);
			expect(lowest).toBeLessThan(0.02);
		}
		damage.reset();
		expect(damage.pieces).toHaveLength(0);
		expect(damage.stones.size).toBe(0);
		expect(damage.data.every((v) => v === 0)).toBe(true);
		const p = whole[0];
		if (p) expect(terrain.heightAt(p.x, p.z)).toBe(terrain.groundAt(p.x, p.z));
	});

	it("lays a shattered slab's broken-out piece where the shader breaks it out", () => {
		const { terrain, damage } = fresh();
		let found = 0;
		for (let k = 0; k < 6 && found === 0; k++) {
			const at = spotOf("plaza", 4);
			const x = at.x + k * 3;
			terrain.crater(x, at.z, 1.6, 0.6);
			damage.hit(x, at.z, 1.6, 1);
			damage.hit(x, at.z, 1.6, 0.8);
			for (const p of damage.pieces.filter((q) => !q.whole)) {
				const s = p.state;
				const amount = PavingDamage.amountOf(s);
				const lines = crackLines(s.stone.id, s.dir, s.stone.hx, s.stone.hz);
				const r = regionAt(lines, 3, p.x - s.stone.cx, p.z - s.stone.cz);
				expect(pieceGone(r, s.stone.id, amount)).toBe(true);
				found++;
			}
		}
		expect(found).toBeGreaterThan(0);
	});

	it("breaks nothing under a building, and heaves nothing up into one", () => {
		const { terrain, damage } = fresh();
		for (const b of footprints(city.structures)) {
			// Hard against the middle of each wall.
			for (const [x, z] of [
				[b.x + b.hx, b.z],
				[b.x - b.hx, b.z],
				[b.x, b.z + b.hz],
				[b.x, b.z - b.hz],
			] as const) {
				terrain.crater(x, z, 1.2, 0.3);
				damage.hit(x, z, 1.2, 1);
			}
		}
		for (const s of damage.stones.values()) {
			const under = footprints(city.structures).some(
				(b) => Math.abs(s.stone.cx - b.x) < b.hx && Math.abs(s.stone.cz - b.z) < b.hz,
			);
			expect(under).toBe(false);
		}
		for (const p of damage.pieces) {
			for (const b of footprints(city.structures)) {
				const inside = Math.abs(p.x - b.x) < b.hx + p.hx && Math.abs(p.z - b.z) < b.hz + p.hz;
				expect(inside).toBe(false);
			}
		}
	});

	it("keeps no more pieces than its pool, the oldest heaved slab broken out for the next", () => {
		const { terrain, damage } = fresh();
		for (let k = 0; k < 40; k++) {
			const x = -9 + (k % 8) * 2.5;
			const z = -9 + Math.floor(k / 8) * 4;
			terrain.crater(x, z, 1.4, 0.3);
			damage.hit(x, z, 1.4, 0.9);
		}
		const whole = damage.pieces.filter((p) => p.whole).length;
		expect(whole).toBeLessThanOrEqual(PAVING_DAMAGE.pieces.lifted);
		expect(damage.pieces.filter((p) => !p.whole).length).toBeLessThanOrEqual(PAVING_DAMAGE.pieces.shards);
		const lifted = [...damage.stones.values()].filter((s) => s.stage === STAGE.lifted).length;
		expect(lifted).toBe(whole);
	});
});
