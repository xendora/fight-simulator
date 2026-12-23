import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { CROWD } from "../src/content/crowd";
import { heroes } from "../src/content/fighters";
import { ABOUT, SLOGANS, slogansFor } from "../src/content/slogans";
import { Crowd, type Footprint, type Threat, type WindowSpot } from "../src/sim/crowd";
import { INTACT } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const city = cityArena();
const buildings: Footprint[] = city.structures.map((b) => ({
	x: b.center.x,
	z: b.center.z,
	hx: b.size.x / 2,
	hz: b.size.z / 2,
}));

/** A fight going on in the middle of the plaza: two fighters toe to toe, not going anywhere. */
const fightAt = (x: number, z: number): Threat[] => [
	{ x: x - 0.7, y: 0, z, speed: 0 },
	{ x: x + 0.7, y: 0, z, speed: 0 },
];

const crowd = (seed = 3, windows: WindowSpot[] = []) =>
	new Crowd(city.halfSize, buildings, CROWD.count, seed, city.spawns, windows);

const run = (c: Crowd, threats: Threat[], seconds: number) => {
	for (let i = 0; i < seconds * 60; i++) c.step(1 / 60, threats);
};

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

describe("people watching a fight", () => {
	it("go about their business while there's nothing to see", () => {
		const c = crowd();
		run(c, [], 30);
		expect(c.people.every((p) => p.mood === "walk")).toBe(true);
		expect(c.people.every((p) => p.banner === 0)).toBe(true);
	});

	it("stop to watch when one breaks out: not all at once, and not all of them", () => {
		const c = crowd();
		const fight = fightAt(0, 0);
		const watching = () => c.people.filter((p) => p.mood === "watch").length;
		run(c, fight, 0.3);
		expect(watching()).toBe(0);
		run(c, fight, 3);
		const early = watching();
		run(c, fight, 30);
		const later = watching();
		// They notice one by one...
		expect(early).toBeGreaterThan(0);
		expect(later).toBeGreaterThan(early);
		// ...most of the street ends up watching, but never the nervous or those with somewhere to be.
		expect(later).toBeGreaterThan(CROWD.count * 0.35);
		expect(later).toBeLessThan(CROWD.count);
		for (const p of c.people) if (p.mood === "watch") expect(p.nature).toBe("curious");
		expect(c.people.some((p) => p.nature === "nervous")).toBe(true);
		expect(c.people.some((p) => p.nature === "busy")).toBe(true);
	});

	it("stand in a loose ring round it, each at their own distance, facing it, with room to themselves", () => {
		const c = crowd();
		const fight = fightAt(0, 0);
		run(c, fight, 45);
		const stood = c.people.filter((p) => p.mood === "watch" && p.settled);
		expect(stood.length).toBeGreaterThan(10);
		const rings = new Set<number>();
		for (const p of stood) {
			const d = Math.hypot(p.x, p.z);
			// About where they like to stand (unless a building or the wall is in the way of that)...
			expect(d).toBeGreaterThan(CROWD.tooClose);
			expect(d).toBeLessThan(CROWD.ring[1] + 3 + CROWD.ringSlack);
			rings.add(Math.round(p.ring));
			// ...looking at the fight...
			const toward = Math.atan2(-p.x, -p.z);
			const off = Math.abs(Math.atan2(Math.sin(toward - p.heading), Math.cos(toward - p.heading)));
			expect(off).toBeLessThan(0.5);
			// ...and standing still.
			expect(Math.hypot(p.vx, p.vz)).toBeLessThan(2.1);
		}
		// Not a parade ground: they stand at different distances, all round.
		expect(rings.size).toBeGreaterThanOrEqual(3);
		const quadrants = new Set(stood.map((p) => `${p.x > 0}${p.z > 0}`));
		expect(quadrants.size).toBeGreaterThanOrEqual(3);
		// Nobody is in anybody's pocket.
		for (const a of stood) {
			for (const b of stood) {
				if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(CROWD.elbowRoom * 0.6);
			}
		}
	});

	it("move with the fight, and get out of its way when it comes at them", () => {
		const c = crowd();
		run(c, fightAt(0, 0), 40);
		const before = c.people.filter((p) => p.mood === "watch" && p.settled);
		expect(before.length).toBeGreaterThan(8);
		// The fight moves ten metres along the street: straight at some of them.
		const moved = fightAt(10, 0);
		run(c, moved, 20);
		for (const p of c.people) {
			if (p.mood === "fly" || p.mood === "down") continue;
			// Nobody is left standing in the middle of it.
			expect(Math.hypot(p.x - 10, p.z)).toBeGreaterThan(CROWD.tooClose * 0.8);
		}
		const after = c.people.filter((p) => p.mood === "watch" && p.settled);
		expect(after.length).toBeGreaterThan(8);
		const mean = (people: typeof after, at: number) =>
			people.reduce((s, p) => s + Math.hypot(p.x - at, p.z), 0) / people.length;
		// They're gathered round where it is now.
		expect(mean(after, 10)).toBeLessThan(CROWD.ring[1] + 3);
	});

	it("leave when the fight does, and come back when it does", () => {
		const c = crowd();
		run(c, fightAt(0, 0), 30);
		expect(c.people.filter((p) => p.mood === "watch").length).toBeGreaterThan(8);
		run(c, [], 1);
		expect(c.people.filter((p) => p.mood === "watch").length).toBe(0);
		run(c, fightAt(0, 0), 40);
		expect(c.people.filter((p) => p.mood === "watch").length).toBeGreaterThan(5);
	});

	it("watch whichever fighter is nearer when the two are far apart", () => {
		const c = crowd();
		const apart: Threat[] = [
			{ x: -14, y: 0, z: 8, speed: 0 },
			{ x: 14, y: 0, z: 8, speed: 0 },
		];
		run(c, apart, 45);
		const stood = c.people.filter((p) => p.mood === "watch" && p.settled);
		expect(stood.length).toBeGreaterThan(6);
		for (const p of stood) {
			const near = Math.min(Math.hypot(p.x + 14, p.z - 8), Math.hypot(p.x - 14, p.z - 8));
			expect(near).toBeLessThan(CROWD.ring[1] + 3 + CROWD.ringSlack);
		}
	});

	it("still run from a blast, and from a fighter coming right at them", () => {
		const c = crowd();
		run(c, fightAt(0, 0), 40);
		const stood = c.people.filter((p) => p.mood === "watch");
		expect(stood.length).toBeGreaterThan(8);
		c.scare({ x: 0, y: 0, z: 0 }, 30, 0);
		// Those near enough run; those well back just give it more room.
		expect(c.people.some((p) => p.mood === "flee")).toBe(true);
		// A fighter flung through the crowd bowls over whoever's in the way.
		const one = c.people.find((p) => p.mood === "watch" || p.mood === "walk");
		if (!one) throw new Error("nobody about");
		c.step(1 / 60, [{ x: one.x + 0.3, y: 0, z: one.z, speed: 20 }]);
		expect(one.mood).toBe("fly");
	});
});

describe("supporters", () => {
	it("each fighter has twenty slogans, all different, none too long for a banner", () => {
		const names = Object.keys(SLOGANS);
		expect(names).toEqual(heroes().map((h) => h.name));
		const all: string[] = [];
		for (const name of names) {
			const list = slogansFor(name);
			expect(list.length).toBe(CROWD.slogans);
			for (const s of list) {
				expect(s.length).toBeGreaterThan(3);
				expect(s.length).toBeLessThanOrEqual(24);
				expect(s).toBe(s.toUpperCase());
			}
			all.push(...list);
		}
		expect(new Set(all).size).toBe(CROWD.slogans * names.length);
		// (Someone without their own still gets something to wave.)
		expect(slogansFor("Nobody").length).toBeGreaterThan(0);
	});

	it("only wave a line about one opponent at that opponent", () => {
		for (const [line, { rival, otherwise }] of Object.entries(ABOUT)) {
			const hero = Object.keys(SLOGANS).find((name) => SLOGANS[name]?.includes(line)) as string;
			expect(hero).toBeDefined();
			expect(Object.keys(SLOGANS)).toContain(rival);
			for (const other of [...Object.keys(SLOGANS), "Rampart", undefined]) {
				const list = slogansFor(hero, other);
				expect(list.includes(line)).toBe(other === rival);
				expect(list.includes(otherwise)).toBe(other !== rival);
				expect(new Set(list).size).toBe(CROWD.slogans);
			}
			expect(otherwise.length).toBeLessThanOrEqual(24);
			expect(otherwise).toBe(otherwise.toUpperCase());
		}
	});

	it("are on one side or the other, with a slogan of their own picked at random", () => {
		const c = crowd();
		const fans = c.people.filter((p) => p.fan >= 0);
		expect(fans.length).toBeGreaterThan(10);
		for (const side of [0, 1]) expect(fans.filter((p) => p.fan === side).length).toBeGreaterThan(3);
		for (const p of fans) {
			expect(p.nature).toBe("curious");
			expect(p.slogan).toBeGreaterThanOrEqual(0);
			expect(p.slogan).toBeLessThan(CROWD.slogans);
		}
		// Not all the same one, and not the same from one street to the next.
		expect(new Set(fans.map((p) => p.slogan)).size).toBeGreaterThan(5);
		expect(crowd(4).people.map((p) => p.slogan)).not.toEqual(c.people.map((p) => p.slogan));
		// (But the same street has the same banners every time.)
		expect(crowd(3).people.map((p) => `${p.fan}:${p.slogan}`)).toEqual(c.people.map((p) => `${p.fan}:${p.slogan}`));
	});

	it("put their banners up once they've found a place to stand, and take them down to move", () => {
		const c = crowd();
		run(c, fightAt(0, 0), 45);
		const up = c.people.filter((p) => p.banner > 0.9);
		expect(up.length).toBeGreaterThan(4);
		for (const p of up) {
			expect(p.fan).toBeGreaterThanOrEqual(0);
			expect(p.mood).toBe("watch");
			expect(p.settled).toBe(true);
		}
		// Both fighters have someone holding one up.
		expect(new Set(up.map((p) => p.fan)).size).toBe(2);
		// Nobody without a side has a banner, and nobody on the move has one up.
		for (const p of c.people) {
			if (p.fan < 0) expect(p.banner).toBe(0);
			if (p.mood === "walk" || p.mood === "flee") expect(p.banner).toBeLessThan(0.5);
		}
		// The fight goes away: down they come.
		run(c, [], 2);
		expect(c.people.every((p) => p.banner === 0)).toBe(true);
	});

	it("cheer when their fighter lands one", () => {
		const c = crowd();
		run(c, fightAt(0, 0), 45);
		c.cheerFor(0);
		const cheering = c.people.filter((p) => p.cheer > 0);
		expect(cheering.length).toBeGreaterThan(2);
		// The other side doesn't.
		expect(cheering.every((p) => p.fan !== 1)).toBe(true);
		run(c, fightAt(0, 0), 3);
		expect(c.people.every((p) => p.cheer <= 0)).toBe(true);
	});
});

describe("people at windows", () => {
	async function fight(): Promise<Sim> {
		const sim = await Sim.create({ arena: cityArena(), seed: 2 });
		sims.push(sim);
		return sim;
	}

	it("are at a window each, a storey or more up, looking in at the street", async () => {
		const sim = await fight();
		const crowd = sim.crowd;
		const d = sim.destruction;
		if (!crowd || !d) throw new Error("no city");
		const at = crowd.people.slice(crowd.street);
		expect(crowd.street).toBe(CROWD.count);
		expect(at.length).toBe(CROWD.peepers);
		expect(new Set(at.map((p) => p.perch)).size).toBe(CROWD.peepers);
		for (const p of at) {
			expect(p.mood).toBe("peep");
			const chunk = d.def(p.perch);
			expect(chunk.kind).toBe("window");
			// Stood just inside the wall, at the window's height...
			expect(Math.hypot(p.x - chunk.center.x, p.z - chunk.center.z)).toBeLessThan(0.25);
			expect(p.y).toBeGreaterThan(0.5);
			// ...facing out of it, toward the middle of the block.
			const out = { x: Math.sin(p.heading), z: Math.cos(p.heading) };
			expect(out.x * -p.x + out.z * -p.z).toBeGreaterThan(0);
			// Out of sight until they've come to the window.
			expect(p.lean).toBe(0);
		}
	});

	it("lean out to watch, and duck back in when something goes off", async () => {
		const sim = await fight();
		const crowd = sim.crowd;
		if (!crowd) throw new Error("no city");
		for (let i = 0; i < 60 * 14; i++) sim.step([NEUTRAL, NEUTRAL]);
		const at = crowd.people.slice(crowd.street).filter((p) => p.mood === "peep");
		expect(at.length).toBe(CROWD.peepers);
		expect(at.every((p) => p.lean === 1)).toBe(true);
		const one = at[0];
		if (!one) throw new Error("nobody at a window");
		crowd.scare({ x: one.x, y: one.y, z: one.z }, 6);
		for (let i = 0; i < 40; i++) sim.step([NEUTRAL, NEUTRAL]);
		expect(one.lean).toBe(0);
		expect(one.mood).toBe("peep");
		for (let i = 0; i < 60 * 8; i++) sim.step([NEUTRAL, NEUTRAL]);
		expect(one.lean).toBe(1);
	});

	it("fall into the street when the wall they're leaning out of is smashed, and it kills them", async () => {
		const sim = await fight();
		const crowd = sim.crowd;
		const d = sim.destruction;
		if (!crowd || !d) throw new Error("no city");
		for (let i = 0; i < 60 * 14; i++) sim.step([NEUTRAL, NEUTRAL]);
		const k = crowd.street;
		const one = crowd.people[k];
		if (!one) throw new Error("nobody at a window");
		const from = { x: one.x, y: one.y, z: one.z };
		const chunk = d.def(one.perch).center;
		// The wall round their window is blown out.
		expect(d.blast({ x: chunk.x, y: chunk.y, z: chunk.z }, 1.2, 8, sim.rng)).toBeGreaterThan(0);
		expect(d.state(one.perch)).not.toBe(INTACT);
		sim.step([NEUTRAL, NEUTRAL]);
		expect(one.mood).toBe("fly");
		expect(one.perch).toBe(-1);
		const moods = new Set<string>();
		for (let i = 0; i < 60 * 12; i++) {
			sim.step([NEUTRAL, NEUTRAL]);
			moods.add(one.mood);
		}
		// Down to the street they went, and there they lie: nobody gets up from that.
		expect(moods.has("down")).toBe(false);
		expect(one.y).toBe(0);
		expect(one.mood).toBe("dead");
		expect(Math.hypot(one.x - from.x, one.z - from.z)).toBeGreaterThan(0.5);
		// The others are still at their windows.
		expect(crowd.people.slice(k + 1).every((p) => p.mood === "peep")).toBe(true);
		// (Nobody picks the dead up, nor anyone still at a window.)
		expect(crowd.grabbable(k)).toBe(false);
		expect(crowd.grabbable(k + 1)).toBe(false);
	});
});
