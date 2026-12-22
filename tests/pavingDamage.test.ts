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
		const cracked = all.filter((s) => s.crack > 0);
		expect(cracked.length).toBeLessThan(all.length * 0.25);
		// Too small to heave up whole.
		expect(all.some((s) => s.stage === STAGE.lifted)).toBe(false);
	});

	it("writes each stone's state into the texels that are it, and nothing else", () => {
		const at = spotOf("flag", 3);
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
			// The shader reads a stone at the texel its middle is in: that's one of its own.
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
