import { afterEach, describe, expect, it } from "vitest";
import { cityArena, STARTS, underAwnings } from "../src/content/city";
import { CROWD, GATHERED } from "../src/content/crowd";
import { heroes } from "../src/content/fighters";
import { ABOUT, SLOGANS, slogansFor } from "../src/content/slogans";
import { Crowd, type Footprint, type Threat, type WindowSpot } from "../src/sim/crowd";
import { INTACT } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const city = cityArena();
const standing = (arena: typeof city): Footprint[] =>
	arena.structures
		.filter((b) => !b.open)
		.map((b) => ({ x: b.center.x, z: b.center.z, hx: b.size.x / 2, hz: b.size.z / 2, top: b.height }));
const buildings = standing(city);

/** The angle between two ways round (radians). */
const between = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** A fight going on in the middle of the plaza: two fighters toe to toe, not going anywhere. */
const fightAt = (x: number, z: number): Threat[] => [
	{ x: x - 0.7, y: 0, z, speed: 0 },
	{ x: x + 0.7, y: 0, z, speed: 0 },
];

/** A street before anything has happened in it: nobody's there to watch yet. */
const crowd = (seed = 3, windows: WindowSpot[] = []) =>
	new Crowd(city.halfSize, buildings, CROWD.count, seed, [], windows);

const run = (c: Crowd, threats: Threat[], seconds: number) => {
	for (let i = 0; i < seconds * 60; i++) c.step(1 / 60, threats);
};

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

describe("the crowd a round starts with", () => {
	/** The street as a round starts in it, at one of its places, with the camera behind one of the two. */
	const starting = (start: number, seed: number, from: 0 | 1 = 0) => {
		const arena = cityArena({ start });
		const awnings = underAwnings(arena.structures);
		const c = new Crowd(arena.halfSize, standing(arena), CROWD.count, seed, arena.spawns, [], 0, from, awnings);
		const [a, b] = arena.spawns;
		const [me, them] = from === 0 ? [a, b] : [b, a];
		const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
		const ahead = Math.atan2(them.x - me.x, them.z - me.z);
		/** How far round from straight ahead of the camera's fighter somebody is, from the middle of it (radians). */
		const off = (p: { x: number; z: number }) => between(Math.atan2(p.x - mid.x, p.z - mid.z), ahead);
		return { c, off, there: c.people.filter((p) => p.mood === "watch"), spawns: [a, b], mid, awnings };
	};
	const places = STARTS.map((_, i) => i);

	it("is there already, wherever that is: sixteen to twenty of them, looking on, clear of the two of them", () => {
		for (const start of places) {
			for (const seed of [1, 2, 3, 4]) {
				const { there, spawns, mid, awnings } = starting(start, seed);
				expect(there.length).toBeGreaterThanOrEqual(GATHERED.many[0]);
				expect(there.length).toBeLessThanOrEqual(GATHERED.many[1]);
				for (const p of there) {
					expect(p.nature).toBe("curious");
					for (const f of spawns) expect(Math.hypot(p.x - f.x, p.z - f.z)).toBeGreaterThan(CROWD.clearOfFight);
					expect(between(p.heading, Math.atan2(mid.x - p.x, mid.z - p.z))).toBeLessThan(0.01);
					// Those on a side have their banners up, wherever there's no awning to go up through.
					const under = awnings.some((a) => Math.abs(p.x - a.x) < a.hx + 0.8 && Math.abs(p.z - a.z) < a.hz + 0.8);
					expect(p.banner).toBe(p.fan >= 0 && !under ? 1 : 0);
				}
				expect(there.filter((p) => p.banner === 1).length).toBeGreaterThanOrEqual(8);
			}
		}
	});

	it("is mostly where the camera looks, where there's the room, and never behind whoever it's behind", () => {
		for (const from of [0, 1] as const) {
			for (const start of places) {
				for (const seed of [1, 2]) {
					const { there, off } = starting(start, seed, from);
					for (const p of there) expect(off(p)).toBeLessThanOrEqual(Math.PI - GATHERED.behind + 0.01);
				}
			}
		}
		// (In the middle of the plaza there's room all round.)
		for (const from of [0, 1] as const) {
			for (const seed of [1, 2, 3, 4, 5]) {
				const { there, off } = starting(1, seed, from);
				expect(there.filter((p) => off(p) <= GATHERED.ahead + 0.01).length / there.length).toBeGreaterThan(0.6);
			}
		}
	});

	it("watches a fight up on a roof from the street round it, a few steps out from its wall, and goes round with it", () => {
		const place = STARTS.findIndex((s) => s.roof);
		const { c, spawns } = starting(place, 3);
		const [first = { x: 0, y: 0, z: 0 }] = spawns;
		const under = buildings.find((b) => Math.abs(first.x - b.x) < b.hx && Math.abs(first.z - b.z) < b.hz);
		if (!under) throw new Error("nobody's up on anything");
		const off = (p: { x: number; z: number }) =>
			Math.hypot(Math.max(0, Math.abs(p.x - under.x) - under.hx), Math.max(0, Math.abs(p.z - under.z) - under.hz));
		const threats = spawns.map((s) => ({ x: s.x, y: s.y, z: s.z, speed: 0 }));
		run(c, threats, 12);
		const there = c.people.filter((p) => p.mood === "watch" && p.settled);
		expect(there.length).toBeGreaterThan(12);
		for (const p of there) {
			expect(off(p)).toBeGreaterThan(1);
			expect(off(p)).toBeLessThan(CROWD.ring[1] + 1);
		}
		// (On more than one side of it: there's one with next to no street, along the block's wall.)
		const sides = new Set(
			there.map((p) =>
				Math.abs(p.x - under.x) - under.hx > Math.abs(p.z - under.z) - under.hz
					? Math.sign(p.x - under.x)
					: 2 * Math.sign(p.z - under.z),
			),
		);
		expect(sides.size).toBeGreaterThan(1);
	});

	it("is the same every time, and goes on watching once the fight's on", () => {
		const { c, there, spawns } = starting(0, 6);
		const again = starting(0, 6);
		expect(again.c.people).toEqual(c.people);
		run(
			c,
			spawns.map((s) => ({ x: s.x, y: 0, z: s.z, speed: 0 })),
			5,
		);
		expect(there.filter((p) => p.mood === "watch").length).toBeGreaterThan(there.length * 0.8);
	});

	it("goes by whoever the rules say the camera's behind", async () => {
		for (const seenFrom of [0, 1] as const) {
			const sim = await Sim.create({ arena: cityArena({ start: 1 }), seed: 4, rules: { seenFrom } });
			sims.push(sim);
			const [a, b] = [sim.fighters[0].pos, sim.fighters[1].pos];
			const way = seenFrom === 0 ? 1 : -1;
			const ahead = (p: { x: number; z: number }) =>
				((p.x - (a.x + b.x) / 2) * (b.x - a.x) + (p.z - (a.z + b.z) / 2) * (b.z - a.z)) * way > 0;
			const there = (sim.crowd as Crowd).people.filter((p) => p.mood === "watch");
			expect(there.length).toBeGreaterThanOrEqual(GATHERED.many[0]);
			expect(there.filter(ahead).length / there.length).toBeGreaterThan(0.6);
		}
	});

	it("and from the side of the two of them, with the first on the left, it's mostly beyond them", async () => {
		let [beyond, all] = [0, 0];
		for (let start = 0; start < STARTS.length; start++) {
			const arena = cityArena({ start, side: true });
			const sim = await Sim.create({ arena, seed: 4, rules: { seenFrom: "side" } });
			sims.push(sim);
			const [a, b] = [sim.fighters[0].pos, sim.fighters[1].pos];
			// (Looking at them from there, the way to the right is from the first to the second.)
			const [rx, rz] = [b.x - a.x, b.z - a.z];
			const past = (p: { x: number; z: number }) => (p.x - (a.x + b.x) / 2) * rz - (p.z - (a.z + b.z) / 2) * rx > 0;
			const there = (sim.crowd as Crowd).people.filter((p) => p.mood === "watch");
			all += there.length;
			beyond += there.filter(past).length;
		}
		expect(beyond / all).toBeGreaterThan(0.6);
	});
});

describe("people watching a fight", () => {
	it("hold no banner up through an awning: it comes down as they go in under one, and up again as they come out", () => {
		const over = { x: 0, z: 12, hx: 0.75, hz: 0.5 };
		const c = new Crowd(60, [], 1, 5, [], [], 0, 0, [over]);
		const p = c.people[0] as Crowd["people"][number];
		const stand = (x: number) => {
			Object.assign(p, {
				x,
				z: over.z,
				nature: "curious",
				fan: 0,
				mood: "watch",
				settled: true,
				way: 0,
				looks: 99,
				ring: 12,
			});
			p.patience = 99;
			let most = 0;
			for (let i = 0; i < 120; i++) {
				p.x = x;
				p.z = over.z;
				c.step(1 / 60, fightAt(0, 0));
				if (i > 40) most = Math.max(most, p.banner);
			}
			return { now: p.banner, most };
		};
		expect(stand(6).now).toBe(1);
		expect(stand(0.4).most).toBe(0);
		// (The cloth is as wide as that to each side of them.)
		expect(stand(over.hx + 0.7).most).toBe(0);
		expect(stand(over.hx + 1).now).toBe(1);
	});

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
			expect(d).toBeLessThan(CROWD.ring[1] + CROWD.ringSlack + 0.5);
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

	it("have it in sight, and leave no side of it empty that there's room on", () => {
		// (Beside a building, and out in the open.)
		const b = buildings[0] as Footprint;
		for (const [x, z] of [
			[b.x + b.hx + 5, b.z],
			[0, 0],
		] as const) {
			for (const seed of [3, 4]) {
				const c = crowd(seed);
				run(c, fightAt(x, z), 40);
				const stood = c.people.filter((p) => p.mood === "watch" && p.settled);
				expect(stood.length).toBeGreaterThan(8);
				// Nobody stands where a building's in the way of it.
				const clear = (p: { x: number; z: number }) => {
					for (let k = 0; k <= 1; k += 0.05) {
						const at = { x: p.x + (x - p.x) * k, z: p.z + (z - p.z) * k };
						if (buildings.some((o) => Math.abs(at.x - o.x) < o.hx && Math.abs(at.z - o.z) < o.hz)) return false;
					}
					return true;
				};
				expect(stood.filter(clear).length / stood.length).toBeGreaterThan(0.85);
				// Of each eighth of the way round it that they can all see it from, most have somebody.
				const eighths = Array.from({ length: 8 }, (_, n) => (n * Math.PI) / 4).filter((way) =>
					[-0.3, 0, 0.3].every((o) => {
						const at = { x: x + Math.sin(way + o) * 11, z: z + Math.cos(way + o) * 11 };
						return Math.max(Math.abs(at.x), Math.abs(at.z)) < city.halfSize - 1 && clear(at);
					}),
				);
				const taken = eighths.filter((way) =>
					stood.some((p) => between(Math.atan2(p.x - x, p.z - z), way) < Math.PI / 8),
				);
				expect(taken.length / eighths.length).toBeGreaterThanOrEqual(0.7);
			}
		}
	});

	it("run no further from a fighter than they need, then turn and look", () => {
		const c = crowd();
		run(c, fightAt(0, 0), 40);
		const [one] = c.people.filter((p) => p.mood === "watch" && p.settled).sort((p, q) => p.ring - q.ring);
		if (!one) throw new Error("nobody watching");
		// The two of them come right up to somebody, and stop there.
		const d = Math.hypot(one.x, one.z);
		const at = fightAt(one.x - (one.x / d) * 2, one.z - (one.z / d) * 2);
		c.step(1 / 60, at);
		expect(one.mood).toBe("flee");
		let ran = 0;
		while (one.mood === "flee" && ran < 10) {
			run(c, at, 1 / 60);
			ran += 1 / 60;
		}
		expect(one.mood).toBe("watch");
		expect(ran).toBeLessThan(CROWD.fleeFor - 0.4);
		const mid = { x: ((at[0] as Threat).x + (at[1] as Threat).x) / 2, z: (at[0] as Threat).z };
		expect(Math.hypot(one.x - mid.x, one.z - mid.z)).toBeLessThan(one.ring + CROWD.enough + 1);
		run(c, at, 1);
		expect(between(one.heading, Math.atan2(mid.x - one.x, mid.z - one.z))).toBeLessThan(0.6);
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
			expect(near).toBeLessThan(CROWD.ring[1] + CROWD.ringSlack + 0.5);
		}
	});

	it("still run from a blast, and from a fighter coming right at them", () => {
		const c = crowd();
		run(c, fightAt(0, 0), 40);
		const stood = c.people.filter((p) => p.mood === "watch");
		expect(stood.length).toBeGreaterThan(8);
		c.scare("blast", { x: 0, y: 0, z: 0 }, 30, 0);
		run(c, fightAt(0, 0), 1);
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
	/** Two lines, broken where they'd be said, and neither so long that its letters end up small. */
	const readable = (s: string) => {
		const lines = s.split("\n");
		expect(lines, s).toHaveLength(2);
		for (const line of lines) {
			expect(line, s).toBe(line.trim());
			expect(line.length, s).toBeGreaterThan(1);
			expect(line.length, s).toBeLessThanOrEqual(11);
		}
		expect(s).toBe(s.toUpperCase());
	};

	it("each fighter has twenty slogans, all different, in two short lines each", () => {
		const names = Object.keys(SLOGANS);
		expect(names).toEqual(heroes().map((h) => h.name));
		const all: string[] = [];
		for (const name of names) {
			const list = slogansFor(name);
			expect(list.length).toBe(CROWD.slogans);
			for (const s of list) readable(s);
			all.push(...list);
		}
		expect(new Set(all).size).toBe(CROWD.slogans * names.length);
		// (Someone without their own still gets something to wave.)
		expect(slogansFor("Nobody").length).toBeGreaterThan(0);
		for (const s of slogansFor("Nobody")) readable(s);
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
			readable(otherwise);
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

	it("have their banners up for as long as they're watching, and take them down to run", () => {
		const c = crowd();
		run(c, fightAt(0, 0), 45);
		const up = c.people.filter((p) => p.banner > 0.9);
		expect(up.length).toBeGreaterThan(10);
		for (const p of up) {
			expect(p.fan).toBeGreaterThanOrEqual(0);
			expect(p.mood).toBe("watch");
		}
		// The fight moves along the street at a walk: they go with it, and most of the banners stay up.
		const with0 = up.length;
		let least = with0;
		for (let i = 0; i < 60 * 6; i++) {
			c.step(1 / 60, fightAt(i / 60, 0));
			least = Math.min(least, c.people.filter((p) => p.banner > 0.9).length);
		}
		expect(c.people.filter((p) => p.mood === "watch" && Math.hypot(p.vx, p.vz) > 0.5).length).toBeGreaterThan(3);
		expect(least).toBeGreaterThan(with0 * 0.6);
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
		crowd.scare("blast", { x: one.x, y: one.y, z: one.z }, 6);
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
