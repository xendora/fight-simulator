import { describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { CROWD, Crowd, type Footprint, type KeepOut, type Threat } from "../src/sim/crowd";

const city = cityArena();
const buildings: Footprint[] = city.structures.map((b) => ({
	x: b.center.x,
	z: b.center.z,
	hx: b.size.x / 2,
	hz: b.size.z / 2,
}));

/** Walls as the crowd meets them: pushed out of a building through its nearest side. */
const walls: KeepOut = (p, r, out) => {
	out.x = 0;
	out.y = 0;
	out.z = 0;
	for (const b of buildings) {
		const dx = b.hx + r - Math.abs(p.x - b.x);
		const dz = b.hz + r - Math.abs(p.z - b.z);
		if (dx <= 0 || dz <= 0) continue;
		if (dx < dz) out.x = Math.sign(p.x - b.x || 1) * dx;
		else out.z = Math.sign(p.z - b.z || 1) * dz;
		return true;
	}
	return false;
};

const inside = (x: number, z: number, margin = 0) =>
	buildings.some((b) => Math.abs(x - b.x) < b.hx - margin && Math.abs(z - b.z) < b.hz - margin);

const crowd = (seed = 3) => new Crowd(city.halfSize, buildings, 40, seed, city.spawns);
const nobody: Threat[] = [];

describe("the crowd", () => {
	it("starts in the street, away from where the fight does", () => {
		const c = crowd();
		expect(c.people).toHaveLength(40);
		for (const p of c.people) {
			expect(inside(p.x, p.z)).toBe(false);
			expect(Math.abs(p.x)).toBeLessThan(city.halfSize);
			expect(Math.abs(p.z)).toBeLessThan(city.halfSize);
			for (const s of city.spawns) expect(Math.hypot(p.x - s.x, p.z - s.z)).toBeGreaterThan(CROWD.clearOfFight - 0.01);
		}
	});

	it("walks about for minutes without anyone ending up in a building or outside the block", () => {
		const c = crowd();
		const start = c.people.map((p) => ({ x: p.x, z: p.z }));
		for (let i = 0; i < 60 * 120; i++) {
			c.step(1 / 60, nobody, walls);
			if (i % 30) continue;
			for (const p of c.people) {
				expect(inside(p.x, p.z, 0.05)).toBe(false);
				expect(Math.abs(p.x)).toBeLessThanOrEqual(city.halfSize);
				expect(Math.abs(p.z)).toBeLessThanOrEqual(city.halfSize);
				expect(p.y).toBe(0);
			}
		}
		// They've gone somewhere: nobody is standing where they started.
		const moved = c.people.filter((p, i) => Math.hypot(p.x - (start[i]?.x ?? 0), p.z - (start[i]?.z ?? 0)) > 2);
		expect(moved.length).toBeGreaterThan(30);
	});

	it("runs from a fighter who comes near, and calms down after", () => {
		const c = crowd();
		const p = c.people[0];
		if (!p) throw new Error("nobody");
		p.x = 0;
		p.z = 0;
		const fighter: Threat = { x: 3, y: 0, z: 0, speed: 0 };
		for (let i = 0; i < 90; i++) c.step(1 / 60, [fighter], walls);
		expect(p.mood).toBe("flee");
		expect(Math.hypot(p.x - 3, p.z)).toBeGreaterThan(6);
		// The fighter gone, they go back to walking.
		for (let i = 0; i < 60 * (CROWD.fleeFor + 1); i++) c.step(1 / 60, nobody, walls);
		expect(p.mood).toBe("walk");
	});

	it("is bowled over by a body going past fast, lies there, then gets up and runs", () => {
		const c = crowd();
		const p = c.people[0];
		if (!p) throw new Error("nobody");
		p.x = 0;
		p.z = 0;
		c.step(1 / 60, [{ x: 0.6, y: 0, z: 0, speed: 12 }], walls);
		expect(p.mood).toBe("fly");
		const moods = new Set<string>();
		let highest = 0;
		for (let i = 0; i < 60 * 5; i++) {
			c.step(1 / 60, nobody, walls);
			moods.add(p.mood);
			highest = Math.max(highest, p.y);
			expect(p.y).toBeGreaterThanOrEqual(0);
		}
		expect(highest).toBeGreaterThan(0.3);
		expect([...moods]).toEqual(expect.arrayContaining(["fly", "down", "flee"]));
		expect(p.y).toBe(0);
		expect(p.tumble).toBeLessThan(0.1);
	});

	it("a blast throws down whoever is close and sends the rest running", () => {
		const c = crowd();
		const [near, far, away] = c.people;
		if (!near || !far || !away) throw new Error("nobody");
		near.x = 1;
		near.z = 0;
		far.x = 9;
		far.z = 0;
		away.x = 25;
		away.z = 25;
		c.scare({ x: 0, y: 0, z: 0 }, 13, 5);
		expect(near.mood).toBe("fly");
		expect(near.vx).toBeGreaterThan(0);
		expect(far.mood).toBe("flee");
		expect(away.mood).toBe("walk");
	});

	it("is the same crowd every time for the same seed", () => {
		const a = crowd(5);
		const b = crowd(5);
		for (let i = 0; i < 600; i++) {
			a.step(1 / 60, nobody, walls);
			b.step(1 / 60, nobody, walls);
		}
		expect(a.people.map((p) => [p.x, p.z])).toEqual(b.people.map((p) => [p.x, p.z]));
		expect(crowd(6).people.map((p) => p.x)).not.toEqual(crowd(5).people.map((p) => p.x));
	});
});
