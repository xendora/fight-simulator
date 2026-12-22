import { afterEach, describe, expect, it } from "vitest";
import { Animator } from "../src/anim/animator";
import { Clearance } from "../src/anim/clearance";
import { posePair, SKIN } from "../src/anim/pair";
import { newJoints } from "../src/anim/skeleton";
import { TERRAIN, Terrain } from "../src/anim/terrain";
import { testArena } from "../src/content/arena";
import { bodyScale } from "../src/content/fighters";
import { TrainingDummy } from "../src/sim/ai/trainingDummy";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

describe("the ground", () => {
	it("starts flat, and a crater is a bowl with a lip round it", () => {
		const t = new Terrain(30);
		expect(t.heightAt(3, 4)).toBe(0);
		t.crater(3, 4, 2, 0.4);
		const middle = t.heightAt(3, 4);
		expect(middle).toBeLessThan(-0.3);
		expect(middle).toBeGreaterThan(-0.55);
		// Shallower toward the edge of the bowl, raised just outside it, untouched beyond.
		expect(t.heightAt(4, 4)).toBeGreaterThan(middle);
		expect(t.heightAt(4, 4)).toBeLessThan(0);
		expect(t.heightAt(3 + 2.4, 4)).toBeGreaterThan(0.02);
		expect(t.heightAt(3 + 2.4, 4)).toBeLessThanOrEqual(TERRAIN.maxRim);
		expect(t.heightAt(3 + 3.2, 4)).toBe(0);
		expect(t.heightAt(-10, -10)).toBe(0);
		expect(t.craters).toEqual([{ x: 3, z: 4, radius: 2, depth: 0.4 }]);
	});

	it("digs deeper each time it's hit in the same place, down to a limit", () => {
		const t = new Terrain(30);
		t.crater(0, 0, 1.5, 0.3);
		const once = t.heightAt(0, 0);
		t.crater(0, 0, 1.5, 0.3);
		expect(t.heightAt(0, 0)).toBeLessThan(once - 0.15);
		for (let i = 0; i < 20; i++) t.crater(0, 0, 1.5, 0.3);
		expect(t.heightAt(0, 0)).toBeCloseTo(-TERRAIN.maxDepth, 5);
		expect(Math.min(...t.heights)).toBeGreaterThanOrEqual(-TERRAIN.maxDepth);
		expect(Math.max(...t.heights)).toBeLessThanOrEqual(TERRAIN.maxRim);
	});

	it("is burnt by a blast: black in the middle, in streaks out from it, the same every time, and clean again after", () => {
		const t = new Terrain(30);
		const at = (from: Terrain, x: number, z: number) =>
			from.soot[
				Math.round((z + from.half) / from.cell) * (from.n + 1) + Math.round((x + from.half) / from.cell)
			] as number;
		const [x, z, reach] = [4, -3, 5];
		t.burn(x, z, reach);
		expect(at(t, x, z)).toBe(1);
		// How far out it goes each way: never past its reach, never short of the middle, and not a round blot.
		const ends = Array.from({ length: 48 }, (_, k) => {
			const a = (k / 48) * Math.PI * 2;
			let far = 0;
			for (let d = 0; d < reach + 1; d += 0.1) if (at(t, x + Math.cos(a) * d, z + Math.sin(a) * d) > 0.05) far = d;
			return far;
		});
		expect(Math.max(...ends)).toBeLessThanOrEqual(reach + t.cell);
		expect(Math.max(...ends)).toBeGreaterThan(reach * 0.75);
		expect(Math.min(...ends)).toBeGreaterThan(reach * 0.2);
		expect(Math.min(...ends)).toBeLessThan(reach * 0.55);
		expect(at(t, x + 9, z)).toBe(0);
		// (Nothing is dug by it, and whoever draws the ground is told.)
		expect(t.heightAt(x, z)).toBe(0);
		expect(t.dirty).not.toBeNull();
		// The same blast burns the same ground; one somewhere else, its own way.
		const again = new Terrain(30);
		again.burn(x, z, reach);
		expect(again.soot).toEqual(t.soot);
		const other = new Terrain(30);
		other.burn(x + 10, z, reach);
		let same = true;
		for (let j = -4; j <= 4; j++)
			for (let i = -4; i <= 4; i++)
				if (Math.abs(at(other, x + 10 + i, z + j) - at(t, x + i, z + j)) > 0.05) same = false;
		expect(same).toBe(false);
		t.reset();
		expect(Math.max(...t.soot)).toBe(0);
	});

	it("isn't burnt through a building's walls: a blast in the street leaves the floor indoors clean, and the other way", () => {
		const room = { x: 10, z: 0, hx: 4, hz: 4 };
		const soots = (x: number) => {
			const t = new Terrain(30, [], undefined, [{ ...room, give: 0.4 }]);
			t.burn(x, 0, 5);
			const out = { inside: 0, outside: 0 };
			for (let j = 0; j <= t.n; j++) {
				for (let i = 0; i <= t.n; i++) {
					const px = -t.half + i * t.cell;
					const pz = -t.half + j * t.cell;
					const within = Math.abs(px - room.x) < room.hx && Math.abs(pz - room.z) < room.hz;
					out[within ? "inside" : "outside"] += t.soot[j * (t.n + 1) + i] as number;
				}
			}
			return out;
		};
		const street = soots(5);
		expect(street.outside).toBeGreaterThan(20);
		expect(street.inside).toBe(0);
		const indoors = soots(7);
		expect(indoors.inside).toBeGreaterThan(20);
		expect(indoors.outside).toBe(0);
	});

	it("can't be dug under a building or at the edge of the block", () => {
		const t = new Terrain(30, [{ x: 10, z: 10, hx: 4, hz: 3 }]);
		t.crater(10, 10, 2, 0.5);
		expect(t.heightAt(10, 10)).toBe(0);
		expect(t.craters).toHaveLength(0);
		// Beside the building: the street is dug, the ground under the wall isn't.
		t.crater(10, 14.5, 2, 0.5);
		expect(t.heightAt(10, 14.5)).toBeLessThan(-0.3);
		expect(t.heightAt(10, 12.9)).toBe(0);
		t.crater(29.9, 0, 1.5, 0.5);
		expect(t.heightAt(29.7, 0)).toBe(0);
	});

	it("sets things down onto it: fully on the floor, less as they rise, not at all up on a roof", () => {
		const t = new Terrain(30);
		t.crater(0, 0, 2, 0.5);
		const h = t.heightAt(0, 0);
		expect(t.settle(0, 0, 0)).toBe(h);
		expect(t.settle(0, 0, TERRAIN.settleBelow / 2)).toBeCloseTo(h / 2, 5);
		expect(t.settle(0, 0, 4)).toBe(0);
		// Rising out of a crater never takes anything downward.
		let last = Number.NEGATIVE_INFINITY;
		for (let y = 0; y <= 2; y += 0.05) {
			const drawn = y + t.settle(0, 0, y);
			expect(drawn).toBeGreaterThan(last);
			last = drawn;
		}
		// Something wide rests on the lip, not down in the hole.
		expect(t.highestUnder(0, 0, 2.6, 2.6, 0.3)).toBeGreaterThan(h + 0.3);
	});

	it("is flat again after a reset, and says what changed", () => {
		const t = new Terrain(30);
		expect(t.dirty).toBeNull();
		t.crater(5, 5, 1, 0.2);
		expect(t.dirty).not.toBeNull();
		const v = t.version;
		t.clean();
		t.reset();
		expect(t.version).toBeGreaterThan(v);
		expect(t.heightAt(5, 5)).toBe(0);
		expect(t.craters).toHaveLength(0);
		expect(t.dirty).toEqual([0, t.n, 0, t.n]);
	});

	it("is the floor as far as clearance goes: things sink to it in a crater, and no further", () => {
		const t = new Terrain(30);
		t.crater(0, 0, 2, 0.5);
		const clearance = new Clearance(testArena());
		clearance.ground = (x, z) => t.heightAt(x, z);
		const out = { x: 0, y: 0, z: 0 };
		const h = t.heightAt(0, 0);
		// A ball resting at the bottom of the bowl is left alone; one below it is pushed up to it.
		expect(clearance.pushOut({ x: 0, y: h + 0.101, z: 0 }, 0.1, out)).toBe(false);
		expect(clearance.pushOut({ x: 0, y: h - 0.2, z: 0 }, 0.1, out)).toBe(true);
		expect(out.y).toBeCloseTo(0.3, 5);
		// On the lip, the floor is higher than flat.
		const lip = t.heightAt(2.4, 0);
		expect(clearance.pushOut({ x: 2.4, y: 0.1, z: 0 }, 0.1, out)).toBe(true);
		expect(out.y).toBeCloseTo(lip, 5);
		// Without the ground set, the floor is flat as ever.
		clearance.ground = null;
		expect(clearance.pushOut({ x: 0, y: 0.101, z: 0 }, 0.1, out)).toBe(false);
		expect(clearance.pushOut({ x: 0, y: 0, z: 0 }, 0.1, out)).toBe(true);
	});

	it("a long fight on ground that keeps being dug never draws anyone inside it", async () => {
		const arena = testArena();
		arena.spawns = [
			{ x: -1, y: 0, z: 0 },
			{ x: 1, y: 0, z: 0 },
		];
		const problems: string[] = [];
		for (const seed of [1, 2]) {
			const sim = await Sim.create({ arena, seed });
			sims.push(sim);
			const terrain = new Terrain(arena.halfSize);
			const clearance = new Clearance(arena);
			clearance.ground = (x, z) => terrain.heightAt(x, z);
			const dummies = [new TrainingDummy(seed * 7), new TrainingDummy(seed * 13)];
			for (const d of dummies) d.mode = "attack";
			const animators = [new Animator(), new Animator()] as const;
			const bothJoints = [newJoints(), newJoints()];
			const shifts = [
				{ x: 0, y: 0, z: 0 },
				{ x: 0, y: 0, z: 0 },
			] as const;
			const rng = new Rng(seed);
			for (let t = 0; t < 60 * 40; t++) {
				const [f0, f1] = sim.fighters;
				sim.step([(dummies[0] as TrainingDummy).think(f0, f1), (dummies[1] as TrainingDummy).think(f1, f0)]);
				sim.drainEvents();
				for (const f of sim.fighters) {
					f.hp = f.def.maxHp;
					f.koed = false;
				}
				sim.winner = null;
				// A crater under or beside one of them every third of a second, of every size.
				if (t % 20 === 0) {
					const who = sim.fighters[rng.int(0, 1)] as (typeof sim.fighters)[number];
					terrain.crater(
						who.pos.x + rng.range(-1.5, 1.5),
						who.pos.z + rng.range(-1.5, 1.5),
						rng.range(0.5, 2.5),
						rng.range(0.05, 0.6),
					);
				}
				const poses = posePair(sim.fighters, animators, 1 / 60, shifts);
				for (const f of sim.fighters) {
					const pose = poses[f.index];
					const y = f.pos.y - SKIN;
					const at = {
						x: f.pos.x,
						y: y + terrain.settle(f.pos.x, f.pos.z, f.pos.y),
						z: f.pos.z,
						yaw: f.facing,
						scale: bodyScale(f.def),
					};
					const depth = clearance.fit(
						pose,
						f.def.look.bulk,
						at,
						bothJoints[f.index] as ReturnType<typeof newJoints>,
						shifts[f.index],
					);
					if (depth > 0.01) {
						problems.push(
							`seed ${seed} tick ${t}: ${f.def.name} ${f.action.kind}: ${clearance.deepestPart} ${(depth * 100).toFixed(1)} cm inside`,
						);
					}
				}
			}
		}
		expect(problems.slice(0, 10)).toEqual([]);
	});
});
