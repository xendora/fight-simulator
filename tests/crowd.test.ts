import { describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { CROWD, HARM, harmOf } from "../src/content/crowd";
import { heroes } from "../src/content/fighters";
import { DASH, SPRINT } from "../src/content/flow";
import { Crowd, type Footprint, type KeepOut, type Threat } from "../src/sim/crowd";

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

	it("is bowled over by a fighter running into them, lies there, then gets up and runs", () => {
		const c = crowd();
		const p = c.people[0];
		if (!p) throw new Error("nobody");
		p.x = 0;
		p.z = 0;
		// (A run, not a sprint: that's survivable.)
		c.step(1 / 60, [{ x: 0.6, y: 0, z: 0, speed: 8 }], walls);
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

	it("a blast throws down whoever is close, and sends whoever was near it running", () => {
		const c = crowd();
		const [close, near, far, away] = c.people;
		if (!close || !near || !far || !away) throw new Error("nobody");
		for (const p of c.people) Object.assign(p, { x: 25, z: 25, nature: "busy" });
		Object.assign(close, { x: 1, z: 0 });
		Object.assign(near, { x: 7, z: 0 });
		Object.assign(far, { x: 0, z: 11 });
		c.scare("blast", { x: 0, y: 0, z: 0 }, 13, 5);
		expect(close.mood).toBe("fly");
		expect(close.vx).toBeGreaterThan(0);
		expect([near.why, near.act, far.why, far.act]).toEqual(["blast", "crouch", "blast", "crouch"]);
		expect(away.mood).toBe("walk");
		const moods = [new Set<string>(), new Set<string>()] as const;
		for (let i = 0; i < 60 * 3; i++) {
			c.step(1 / 60, nobody, walls);
			moods[0].add(near.mood);
			moods[1].add(far.mood);
		}
		expect([...moods[0]]).toEqual(["fright", "flee"]);
		expect([...moods[1]]).toEqual(["fright", "walk"]);
		expect(near.x).toBeGreaterThan(13);
	});

	/** One of them on their own in the middle of the street, everybody else in a far corner; and so many seconds of it. */
	const alone = (seed = 3) => {
		const c = crowd(seed);
		for (const p of c.people) {
			p.x = 25;
			p.z = 25;
		}
		const p = c.people[0];
		if (!p) throw new Error("nobody");
		Object.assign(p, { x: 0, z: 0, mood: "walk" });
		const run = (seconds: number, threats: readonly Threat[] = nobody, each: () => void = () => {}) => {
			for (let i = 0; i < seconds * 60; i++) {
				c.step(1 / 60, threats, walls);
				each();
			}
		};
		return { c, p, run };
	};

	it("is knocked over by a run, hurt by a sprint and killed by a dash: it goes by how hard they're hit", () => {
		// What's behind it counts as much as how fast it's going.
		expect(harmOf(10, 1300)).toBeGreaterThan(HARM.kills);
		expect(harmOf(10, 35)).toBeLessThan(HARM.kills);
		const [kestrel] = heroes();
		const { runSpeed } = kestrel;
		for (const [speed, comes] of [
			[runSpeed, "flee"],
			[runSpeed * SPRINT.speed, "hobble"],
			[runSpeed * DASH.speed, "dead"],
		] as const) {
			const { p, run } = alone();
			run(1 / 60, [{ x: 0.6, y: 0, z: 0, speed }]);
			expect(p.mood).toBe("fly");
			const moods = new Set<string>();
			run(HARM.lies[1] + 2, nobody, () => moods.add(p.mood));
			expect([...moods]).toContain(comes);
			expect(p.hurt).toBe(comes === "hobble");
			expect(p.doomed).toBe(comes === "dead");
		}
	});

	it("killed, they lie where they land for good, and it's told the once", () => {
		const { c, p, run } = alone();
		c.strike({ x: -0.4, y: 1.1, z: 0 }, 0.4, 1, 0, HARM.kills, 1);
		run(3);
		expect(p.mood).toBe("dead");
		expect(c.dead).toBe(1);
		expect(p.doomedBy).toBe(1);
		expect(c.takeHurt([])).toEqual([]);
		expect(c.takeFallen([])).toEqual([0]);
		expect(c.takeFallen([])).toEqual([]);
		// And there they stay: flat on the ground, whatever happens round them.
		const lay = { x: p.x, z: p.z };
		c.scare("blast", { x: p.x + 0.5, y: 0, z: p.z }, 12, 6);
		c.strike({ x: p.x, y: 0.2, z: p.z }, 1, 1, 0, 8);
		run(20, [{ x: p.x + 0.4, y: 0, z: p.z, speed: 14 }]);
		expect(p.mood).toBe("dead");
		expect({ x: p.x, z: p.z }).toEqual(lay);
		expect(p.y).toBe(0);
		expect(p.tumble).toBeCloseTo(Math.PI / 2, 5);
		expect(c.grabbable(0)).toBe(false);
		expect(c.dead).toBe(1);
	});

	it("hurt, they lie there a while, get up slowly, and limp away from the fight, for good", () => {
		const { c, p, run } = alone();
		// (One of those who'd come back to cheer, if they were any the better for it. The fight's right there.)
		Object.assign(p, { nature: "curious", fan: 0, notice: 0 });
		const fight: Threat[] = [
			{ x: -4, y: 0, z: 0, speed: 0 },
			{ x: -5.5, y: 0, z: 0, speed: 0 },
		];
		c.strike({ x: -0.4, y: 1.1, z: 0 }, 0.4, 1, 0, 6, 0);
		const lay = { from: -1, till: -1 };
		let up = -1;
		let t = 0;
		const from = () => Math.hypot(p.x + 4.7, p.z);
		const moods = new Set<string>();
		let fastest = 0;
		run(60, fight, () => {
			t += 1 / 60;
			if (p.mood === "down" && lay.from < 0) lay.from = t;
			if (p.mood === "hobble" && lay.till < 0) lay.till = t;
			if (p.mood === "hobble" && up < 0 && p.tumble === 0) up = t;
			if (up > 0) moods.add(p.mood);
			if (p.mood === "hobble") fastest = Math.max(fastest, Math.hypot(p.vx, p.vz));
			expect(p.banner).toBe(0);
			c.cheerFor(0);
			expect(p.cheer).toBeLessThanOrEqual(0);
		});
		expect(lay.till - lay.from).toBeGreaterThan(HARM.lies[0] - 0.1);
		expect(lay.till - lay.from).toBeLessThan(HARM.lies[1] + 0.1);
		expect(up - lay.till).toBeCloseTo(HARM.rise, 1);
		// They never go faster than a limp, and nothing else ever comes of them: they've got well away from it.
		expect([...moods]).toEqual(["hobble"]);
		expect(fastest).toBeCloseTo(HARM.limp, 3);
		expect(from()).toBeGreaterThan(CROWD.ring[1] + 2);
		// And it was told the once, that they were hurt, not that they were dead.
		expect(c.takeHurt([])).toEqual([0]);
		expect(c.takeHurt([])).toEqual([]);
		expect(c.takeFallen([])).toEqual([]);
		expect(p.hurtBy).toBe(0);
		// Nobody can pick them up.
		expect(c.grabbable(0)).toBe(false);
	});

	it("hurt, and hit again as they lie there or limp off, they die of it, by whoever's doing that was", () => {
		for (const when of ["down", "hobble"]) {
			const { c, p, run } = alone();
			c.strike({ x: -0.4, y: 1.1, z: 0 }, 0.4, 1, 0, 6, 0);
			for (let i = 0; i < 600 && p.mood !== when; i++) run(1 / 60);
			expect(p.mood).toBe(when);
			run(HARM.moment);
			// (Someone breaking out only shoves them.)
			c.throwBack({ x: p.x + 0.5, y: 0, z: p.z }, 2, 1);
			run(1);
			expect([p.mood, p.doomed]).toEqual(["down", false]);
			// The least there is of a blow.
			c.strike({ x: p.x, y: 0.3, z: p.z }, 0.4, 1, 0, 1, 1);
			run(2);
			expect([p.mood, p.doomedBy, p.hurtBy]).toEqual(["dead", 1, 0]);
			expect(c.takeHurt([])).toEqual([0]);
			expect(c.takeFallen([])).toEqual([0]);
		}
	});

	it("hurt twice in the one moment, it's one blow: the pieces of a wall don't finish off whoever it threw down", () => {
		for (const [harm, comes] of [
			[HARM.hurts, "hobble"],
			[HARM.kills, "dead"],
		] as const) {
			const { c, p, run } = alone();
			c.strike({ x: -0.4, y: 1.1, z: 0 }, 0.4, 1, 0, 6, 0);
			for (let i = 0; i < 80 && p.mood !== "down"; i++) run(1 / 60);
			expect(p.sore).toBeGreaterThan(0);
			c.strike({ x: p.x, y: 0.3, z: p.z }, 0.4, 1, 0, 3, 1, 1, true, harm);
			const moods = new Set<string>();
			run(HARM.lies[1] + 3, nobody, () => moods.add(p.mood));
			expect([...moods]).toContain(comes);
			// (Hurt, it's told the once.)
			expect(c.takeHurt([])).toEqual([0]);
			expect([p.hurtBy, p.doomedBy]).toEqual([0, comes === "dead" ? 1 : null]);
		}
	});

	it("is killed at the heart of a blast and hurt further out; and those who see it run", () => {
		const c = crowd();
		const [close, edge, witness, away] = c.people;
		if (!close || !edge || !witness || !away) throw new Error("nobody");
		for (const p of c.people) {
			p.x = 25;
			p.z = 25;
		}
		Object.assign(close, { x: 1, z: 0 });
		Object.assign(edge, { x: -4.8, z: 0 });
		Object.assign(witness, { x: -4.8, z: 9, mood: "watch" });
		c.scare("blast", { x: 0, y: 0, z: 0 }, 7, 5, 1);
		expect([close.mood, edge.mood]).toEqual(["fly", "fly"]);
		expect(c.falling(1)).toEqual({ lost: 1, hurt: 1 });
		expect(c.falling(0)).toEqual({ lost: 0, hurt: 0 });
		for (let i = 0; i < 60 * 2; i++) c.step(1 / 60, nobody, walls);
		expect([close.mood, edge.mood]).toEqual(["dead", "down"]);
		expect(c.falling(1)).toEqual({ lost: 0, hurt: 0 });
		expect([c.takeFallen([]), c.takeHurt([])]).toEqual([[0], [1]]);
		// A weak one, a small thing as it's thrown, a clap from a long way off: it hurts, and that's all.
		const low = alone();
		low.p.x = 1;
		low.c.scare("loud", { x: 0, y: 0, z: 0 }, 7, 5, 1, HARM.stomp[0]);
		expect(low.c.falling(1)).toEqual({ lost: 0, hurt: 1 });
		// The one stood watching nearby took fright; the far-off ones didn't.
		const moodNow: string = witness.mood;
		expect(moodNow === "flee" || witness.ring > CROWD.ring[1] || !witness.settled).toBe(true);
		expect(away.mood).not.toBe("dead");
	});

	it("a blow knocks them the way it was going, and misses whoever it's over or beside", () => {
		const { c, p } = alone();
		// (Too high, or too far, it misses.)
		expect(c.strike({ x: 25, y: 4, z: 25 }, 0.4, 1, 0, 7)).toBe(0);
		expect(c.strike({ x: 20, y: 1, z: 20 }, 0.4, 1, 0, 7)).toBe(0);
		// At chest height, half a metre from them.
		expect(c.strike({ x: -0.4, y: 1.1, z: 0 }, 0.4, 1, 0, 7)).toBe(1);
		expect(p.mood).toBe("fly");
		expect(p.vx).toBeGreaterThan(3);
	});

	it("thrown, they're hurt at the least, and killed by what they're thrown into; set down, they get up and run", () => {
		for (const [threw, met, comes] of [
			[1, HARM.kills + 4, "dead"],
			[1, 3, "hobble"],
			[-1, 0, "flee"],
		] as const) {
			const { c, p, run } = alone();
			c.take(0);
			c.carried(0, { x: 0, y: 2.2, z: 0 }, 0);
			c.release(0, { x: threw < 0 ? 0 : 9, y: 1, z: 0 }, threw, met);
			const moods = new Set<string>();
			run(HARM.lies[1] + 2, nobody, () => moods.add(p.mood));
			expect([...moods]).toContain(comes);
			expect([p.hurtBy, p.doomedBy]).toEqual([comes === "hobble" ? 1 : null, comes === "dead" ? 1 : null]);
		}
	});

	it("is the same crowd every time for the same seed, and what becomes of the hurt changes nobody else's way", () => {
		const a = crowd(5);
		const b = crowd(5);
		for (let i = 0; i < 600; i++) {
			a.step(1 / 60, nobody, walls);
			b.step(1 / 60, nobody, walls);
		}
		expect(a.people.map((p) => [p.x, p.z])).toEqual(b.people.map((p) => [p.x, p.z]));
		// (One of them hurt in the one, killed in the other: out in the corner, where nobody sees it.)
		const play = (harm: number) => {
			const c = crowd(5);
			for (const p of c.people.slice(1)) if (Math.hypot(p.x + 27, p.z + 27) < 9) p.z += 12;
			Object.assign(c.people[0] as object, { x: -27, z: -27 });
			c.strike({ x: -27, y: 1, z: -27 }, 0.4, 0, 0, harm);
			for (let i = 0; i < 1200; i++) c.step(1 / 60, nobody, walls);
			return c.people.map((p) => [p.x, p.z]);
		};
		const [hurt, dead] = [play(HARM.hurts), play(HARM.kills)];
		expect(hurt[0]).not.toEqual(dead[0]);
		expect(hurt.slice(1)).toEqual(dead.slice(1));
		expect(crowd(6).people.map((p) => p.x)).not.toEqual(crowd(5).people.map((p) => p.x));
	});
});
