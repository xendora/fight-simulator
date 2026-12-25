import { afterEach, describe, expect, it } from "vitest";
import { type CityDef, cityArena, type StructureDef, startFor } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { MATCH } from "../src/match";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { Mind } from "../src/sim/ai/mind";
import { LEVELS } from "../src/sim/ai/upAndDown";
import { setAction } from "../src/sim/fighter";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { WHOLE_ROUNDS } from "./support/limits";

/**
 * The opponent gets at somebody who's upstairs, up on a roof, or down in the street from one, and now and then goes up on
 * one of its own accord (src/sim/ai/upAndDown.ts, ways.ts).
 */

const all = heroes();
const city = cityArena();
const building = (name: string) => {
	const at = city.structures.findIndex((s) => s.name === name);
	return { at, s: city.structures[at] as StructureDef, inside: city.structures[at]?.inside };
};
const far = (a: Readonly<Vec3>, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/**
 * The AI on normal at one place, and somebody who only stands there at another: what it does about them. (`first`: what's
 * become of the place before it begins.)
 */
async function chase(from: Vec3, them: Vec3, seed: number, seconds: number, first?: (sim: Sim) => void) {
	const arena: CityDef = { ...city, props: [], crowd: 0, spawns: [from, them] };
	const fighters = [all[seed % 3], all[(seed + 1) % 3]] as [(typeof all)[0], (typeof all)[0]];
	const sim = await Sim.create({ arena, seed, fighters, rules: { noKoBefore: 1e9 } });
	sims.push(sim);
	first?.(sim);
	const ai = new FighterAI(seed, "normal", sim);
	const [me, foe] = sim.fighters;
	const notes = new Set<string>();
	let hit = Number.POSITIVE_INFINITY;
	/** When it was first as high as they are, or as low. */
	let level = Number.POSITIVE_INFINITY;
	let up = 0;
	for (let t = 0; t < seconds * 60 && hit === Number.POSITIVE_INFINITY; t++) {
		sim.step([ai.think(me, foe, sim.props ?? undefined), NEUTRAL]);
		notes.add((ai as Mind).note);
		if (me.pos.y > 2) up++;
		if (level === Number.POSITIVE_INFINITY && Math.abs(me.pos.y - foe.pos.y) < 1) level = t;
		for (const e of sim.drainEvents()) if (e.type === "hit" && e.attacker === 0) hit = t;
	}
	return { hit, level, up, notes: [...notes] };
}

describe("the opponent and other levels", () => {
	it("goes up after somebody upstairs, by the stairs or up the outside and in, and hits them there", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const ways: string[] = [];
		for (const [name, storey] of [
			["Offices", 1],
			["Apartments", 2],
			["Bank", 1],
			["Hotel", 3],
		] as const) {
			const { inside } = building(name);
			const door = inside?.door;
			const room = inside?.rooms.filter((r) => r.storey === storey).at(-1);
			if (!door || !room) throw new Error(`no ${name}`);
			const them = { x: (room.min.x + room.max.x) / 2, y: room.floor + 0.05, z: (room.min.z + room.max.z) / 2 };
			for (const seed of [1, 2, 3]) {
				const from = { x: door.x + door.nx * 4, y: 0, z: door.z + door.nz * 4 };
				const { hit, notes } = await chase(from, them, seed, 25);
				expect(hit, `${name}, storey ${storey}, seed ${seed}: ${notes.join(", ")}`).toBeLessThan(25 * 60);
				ways.push(notes.includes("by stairs") ? "stairs" : notes.includes("in at them") ? "wall" : "another");
			}
		}
		// (Each of the two is somebody's way: which, it makes up its mind about every time.)
		expect(ways.filter((w) => w === "stairs").length).toBeGreaterThan(2);
		expect(ways.filter((w) => w === "wall").length).toBeGreaterThan(0);
	});

	it("comes down after somebody in the street, from upstairs", { timeout: WHOLE_ROUNDS }, async () => {
		const { inside } = building("Apartments");
		const door = inside?.door;
		const room = inside?.rooms.filter((r) => r.storey === 2).at(-1);
		if (!door || !room) throw new Error("no Apartments");
		const from = { x: (room.min.x + room.max.x) / 2, y: room.floor + 0.05, z: (room.min.z + room.max.z) / 2 };
		for (const seed of [1, 2, 3, 4]) {
			const { hit, notes } = await chase(from, { x: door.x + door.nx * 4, y: 0, z: door.z + door.nz * 4 }, seed, 20);
			expect(hit, `seed ${seed}: ${notes.join(", ")}`).toBeLessThan(20 * 60);
		}
	});

	it("comes down on somebody right through the floor between, as well as by the stairs", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const { inside } = building("Warehouse");
		const floor = inside?.floors[1] as number;
		const ways: string[] = [];
		for (let seed = 1; seed <= 8; seed++) {
			const { hit, notes } = await chase({ x: 20, y: floor + 0.05, z: 21.5 }, { x: 22, y: 0.05, z: 17 }, seed, 12);
			expect(hit, `seed ${seed}: ${notes.join(", ")}`).toBeLessThan(12 * 60);
			ways.push(notes.includes("through the floor") ? "floor" : "stairs");
		}
		expect(ways).toContain("floor");
		expect(ways).toContain("stairs");
	});

	it("goes down through a hole no wider than one panel of a floor, and up through it, whoever it is", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		// (It once stood in one with its shoulder on the edge, for good: a hand's breadth out of the middle, that is.)
		for (const [name, storey, x, z] of [
			["Apartments", 1, 19.67, -16.75],
			["Apartments", 3, 19.67, -22.75],
			["Offices", 1, -18.33, 17],
			["Warehouse", 1, 22.44, 19.67],
			["Bank", 2, -18.2, 1.38],
			["Hotel", 4, 9.83, -23.83],
		] as const) {
			const { s, inside } = building(name);
			const floor = inside?.floors[storey] as number;
			const panel = s.chunks
				.filter((c) => c.kind === "floor" && Math.abs(c.center.y + c.half.y - floor) < 0.05)
				.sort((a, b) => far(a.center, { x, z }) - far(b.center, { x, z }))[0]?.center as Vec3;
			const [dx, dz] = [s.center.x - panel.x, s.center.z - panel.z];
			const k = 1.9 / Math.hypot(dx, dz);
			const above = { x: panel.x + dx * k, y: floor + 0.03, z: panel.z + dz * k };
			const below = { ...above, y: (inside?.floors[storey - 1] as number) + 0.03 };
			const hole = (sim: Sim) => sim.destruction?.smash(panel, { x: 0, y: -1, z: 0 }, 30, sim.rng, 0.3);
			for (const seed of [1, 2, 3]) {
				for (const [from, them] of [
					[above, below],
					[below, above],
				] as const) {
					const { hit, level, notes } = await chase(from, them, seed, 6, hole);
					const what = `${name}'s storey ${storey}, ${from === above ? "down" : "up"}, seed ${seed}: ${notes.join(", ")}`;
					expect(Math.min(hit, level), what).toBeLessThan(6 * 60);
				}
			}
		}
	});

	it("with the stairs to them gone, goes out and up the outside, and doesn't stand there hopping under them", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		for (const [name, storey] of [
			["Offices", 1],
			["Bank", 1],
			["Hotel", 2],
			["Apartments", 1],
		] as const) {
			const { inside } = building(name);
			const rooms = (n: number) => inside?.rooms.filter((r) => r.storey === n) ?? [];
			const [room, under] = [rooms(storey).at(-1), rooms(0).at(-1)];
			if (!room || !under) throw new Error(`no ${name}`);
			const middle = (r: typeof room) => ({
				x: (r.min.x + r.max.x) / 2,
				y: r.floor + 0.05,
				z: (r.min.z + r.max.z) / 2,
			});
			for (const seed of [1, 2, 3]) {
				const { hit, notes } = await chase(middle(under), middle(room), seed, 25, (sim) => {
					const d = sim.destruction;
					for (const f of inside?.flights ?? [])
						for (const up of [0.3, 0.7]) {
							const at = {
								x: f.foot.x + (f.head.x - f.foot.x) * up,
								y: f.foot.y + (f.head.y - f.foot.y) * up,
								z: f.foot.z + (f.head.z - f.foot.z) * up,
							};
							d?.smash(at, { x: 0, y: -1, z: 0 }, 30, sim.rng, 0.5);
						}
					expect(inside?.flights.some((f) => d?.canClimb(f))).toBe(false);
				});
				expect(hit, `${name}, storey ${storey}, seed ${seed}: ${notes.join(", ")}`).toBeLessThan(25 * 60);
			}
		}
	});

	it("gives somebody up on a roof a moment to come down, and then goes up there after them", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const { s } = building("Warehouse");
		for (const seed of [1, 2, 3, 4, 5, 6]) {
			const { hit, level, notes } = await chase(
				{ x: s.center.x - 11, y: 0, z: s.center.z - 2 },
				{ x: s.center.x + (seed % 2 ? 2 : -2), y: s.height + 0.05, z: s.center.z },
				seed,
				15,
			);
			expect(level, `seed ${seed}: ${notes.join(", ")}`).toBeGreaterThan(LEVELS.waits[0]);
			expect(hit, `seed ${seed}: ${notes.join(", ")}`).toBeLessThan(15 * 60);
		}
	});

	it("up on a roof with them in the street, comes down on them, or stands there a while to be come after", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const { s } = building("Corner shop");
		let stood = 0;
		for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
			const { up, level, notes } = await chase(
				{ x: s.center.x + 2, y: s.height + 0.05, z: s.center.z + 1 },
				{ x: s.center.x + s.size.x / 2 + 5, y: 0, z: s.center.z + 2 },
				seed,
				14,
			);
			if (notes.includes("up here")) stood++;
			// (As long as it stands there at the most, and the time it takes to get off.)
			expect(up, `seed ${seed}: ${notes.join(", ")}`).toBeLessThan(LEVELS.stays[1] + 200);
			expect(level, `seed ${seed}`).toBeLessThan(LEVELS.stays[1] + 200);
		}
		// (As often the one as the other.)
		expect(stood).toBeGreaterThan(0);
		expect(stood).toBeLessThan(8);
	});

	it("in a fight, goes up on a roof of its own accord now and then", { timeout: WHOLE_ROUNDS }, async () => {
		let trips = 0;
		for (let seed = 1; seed <= 10; seed++) {
			const fighters = [all[seed % 3], all[(seed + 1) % 3]] as [(typeof all)[0], (typeof all)[0]];
			const sim = await Sim.create({
				seed,
				// (One that starts up on a roof would be no use for this.)
				arena: cityArena({ start: startFor(seed) % 8 }),
				fighters,
				rules: { timeLimit: MATCH.roundSeconds * 60, damageScale: MATCH.damage },
			});
			sims.push(sim);
			const ais = [new FighterAI(seed, "normal", sim), new FighterAI(seed + 101, "normal", sim)] as const;
			const on = [false, false];
			while (sim.winner === null && sim.tick < MATCH.roundSeconds * 60) {
				const [a, b] = sim.fighters;
				const props = sim.props ?? undefined;
				sim.step([ais[0].think(a, b, props), ais[1].think(b, a, props)]);
				sim.drainEvents();
				for (const f of sim.fighters) {
					const roof =
						f.grounded &&
						f.pos.y > 3 &&
						city.structures.some(
							(s) =>
								Math.abs(f.pos.x - s.center.x) < s.size.x / 2 &&
								Math.abs(f.pos.z - s.center.z) < s.size.z / 2 &&
								f.pos.y > s.grid.wallTop - 1.5,
						);
					if (roof && !on[f.index]) trips++;
					if (f.grounded) on[f.index] = roof;
				}
			}
		}
		// (About one a round: over ten rounds, hardly ever as few as this.)
		expect(trips).toBeGreaterThan(2);
	});
});

describe("two grabs that met", () => {
	it("leave neither of them thinking the other's on its guard", async () => {
		// Shoved off by the break, somebody's as open as after any blow; and a grab is the answer to a guard. It once went
		// on grabbing at somebody it had just broken away from, who was doing the same, for the best part of a minute.
		const grabs = { apart: 0, guard: 0 };
		for (const what of ["apart", "guard"] as const) {
			for (let seed = 1; seed <= 40; seed++) {
				const arena: CityDef = {
					...city,
					props: [],
					crowd: 0,
					spawns: [
						{ x: -0.6, y: 0, z: 0 },
						{ x: 0.6, y: 0, z: 0 },
					],
				};
				const sim = await Sim.create({ arena, seed, rules: { noKoBefore: 1e9 } });
				const ai = new FighterAI(seed, "normal", sim);
				const [me, them] = sim.fighters;
				for (let t = 0; t < 60; t++) {
					// (Kept at it for as long as it takes to be seen.)
					if (t % 20 === 0) {
						setAction(them, "blockstun", 30);
						if (what === "apart") them.action.apart = true;
					}
					const was = me.action.kind;
					sim.step([ai.think(me, them, sim.props ?? undefined), NEUTRAL]);
					sim.drainEvents();
					if (me.action.kind === "grab" && was !== "grab") {
						grabs[what]++;
						break;
					}
				}
				sim.dispose();
			}
		}
		expect(grabs.guard).toBeGreaterThan(5);
		expect(grabs.apart).toBeLessThan(grabs.guard * 0.6);
	});
});
