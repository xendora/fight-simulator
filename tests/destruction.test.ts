import { afterEach, describe, expect, it } from "vitest";
import { cityArena, SMASH } from "../src/content/city";
import { FITTED, GONE, INTACT, LOOSE } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, setAction } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** A city fight with the two fighters at the given spots. */
async function city(a: [number, number], b: [number, number], seed = 1): Promise<Sim> {
	const arena = cityArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, seed });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

function count(sim: Sim, state: number): number {
	const d = sim.destruction;
	if (!d) return 0;
	let n = 0;
	for (let i = 0; i < d.count; i++) if (d.state(i) === state) n++;
	return n;
}

/** Send a fighter flying at a velocity, as a heavy blow would. */
function fling(f: FighterState, vx: number, vy: number, vz: number): void {
	setAction(f, "launched");
	f.vel.x = vx;
	f.vel.y = vy;
	f.vel.z = vz;
	f.grounded = false;
}

function run(sim: Sim, ticks: number): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([NEUTRAL, NEUTRAL]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

// The kiosk is 6 × 5 m at (0, -21): its front wall's outside face is at z = -18.5.
const KIOSK_FRONT = -18.5;

describe("the city", () => {
	it("builds its buildings out of intact chunks, and fighters stand in the plaza", async () => {
		const sim = await city([-4, 0], [4, 0]);
		const d = sim.destruction;
		expect(d).not.toBeNull();
		expect(d?.count).toBeGreaterThan(400);
		// (All of it whole: the buildings, and the furniture standing in them.)
		expect(count(sim, INTACT) + count(sim, FITTED)).toBe(d?.count);
		expect(count(sim, FITTED)).toBeGreaterThan(100);
		for (const f of sim.fighters) expect(f.grounded).toBe(true);
	});
});

describe("smashing through buildings", () => {
	it("a fighter knocked hard into a wall breaks through it and is hurt", async () => {
		const sim = await city([0, -14], [0, -17]);
		const [, victim] = sim.fighters;
		fling(victim, 0, 3, -16);
		const events = run(sim, 40);
		const smashes = of(events, "smash").filter((e) => e.chunks > 0);
		expect(smashes.length).toBeGreaterThan(0);
		expect(count(sim, LOOSE)).toBeGreaterThan(1);
		// Through the front wall (an intact one would have stopped them a body-width outside it).
		expect(victim.pos.z).toBeLessThan(KIOSK_FRONT - 0.3);
		expect(of(events, "hit").some((h) => h.move === "wallSlam" && h.victim === 1)).toBe(true);
		expect(victim.hp).toBeLessThan(victim.def.maxHp);
	});

	it("a slower bump into a wall breaks nothing", async () => {
		const sim = await city([0, -14], [0, -17]);
		const [, victim] = sim.fighters;
		fling(victim, 0, 2, -(SMASH.breakSpeed - 2));
		run(sim, 40);
		expect(count(sim, LOOSE)).toBe(0);
		expect(victim.pos.z).toBeGreaterThan(KIOSK_FRONT);
	});

	it("walking into a wall never breaks it", async () => {
		const sim = await city([0, -16], [6, 0]);
		for (let t = 0; t < 120; t++) sim.step([makeInput(0, -1, 0), NEUTRAL]);
		expect(count(sim, LOOSE)).toBe(0);
		expect(sim.fighters[0].pos.z).toBeGreaterThan(KIOSK_FRONT);
	});

	it("a harder impact breaks a bigger hole", async () => {
		const loosened = async (speed: number) => {
			const sim = await city([0, -14], [0, -17]);
			fling(sim.fighters[1], 0, 2, -speed);
			run(sim, 30);
			return count(sim, LOOSE);
		};
		expect(await loosened(SMASH.fullSpeed)).toBeGreaterThan(await loosened(SMASH.breakSpeed + 1));
	});

	it("whatever is left with nothing holding it up falls", async () => {
		const sim = await city([-4, 0], [4, 0]);
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		// Knock out the kiosk's whole bottom row: everything above has nothing under it.
		const kiosk = 4;
		let ground = 0;
		let above = 0;
		for (let i = 0; i < d.count; i++) {
			if (d.structureOf(i) !== kiosk) continue;
			const def = d.def(i);
			if (def.center.y - def.half.y < 0.05) {
				ground++;
				d.smash(def.center, { x: 0, y: 0, z: 1 }, SMASH.breakSpeed + 0.5, sim.rng);
			} else above++;
		}
		expect(ground).toBeGreaterThan(0);
		expect(above).toBeGreaterThan(0);
		// (It hangs for a moment first.)
		run(sim, 60);
		let standing = 0;
		for (let i = 0; i < d.count; i++) if (d.structureOf(i) === kiosk && d.state(i) === INTACT) standing++;
		expect(standing).toBe(0);
		// And it actually falls.
		run(sim, 90);
		let fallen = 0;
		for (let i = 0; i < d.count; i++) {
			if (d.structureOf(i) !== kiosk || d.state(i) !== LOOSE) continue;
			if ((d.now[i * 7 + 1] ?? 0) < d.def(i).center.y - 0.3) fallen++;
		}
		expect(fallen).toBeGreaterThan(above / 2);
	});

	it("a stomp on a low roof breaks through it", async () => {
		// The kiosk roof is 3.1 m up; start well above it and stomp, holding for power.
		const sim = await city([0, -21], [8, 0]);
		const [me] = sim.fighters;
		me.pos.y = 9;
		me.grounded = false;
		const events: SimEvent[] = [];
		for (let t = 0; t < 120; t++) {
			sim.step([t >= 2 && t < 50 ? makeInput(0, 0, Button.Dodge) : NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "smash").some((e) => e.chunks > 0)).toBe(true);
		// Ends up inside, on the floor under where the roof was.
		expect(me.pos.y).toBeLessThan(0.5);
	});

	it("loose debris doesn't block fighters", async () => {
		const sim = await city([0, -14], [0, -17]);
		fling(sim.fighters[1], 0, 3, -18);
		run(sim, 120);
		// Walk back and forth through where the rubble fell.
		const [me] = sim.fighters;
		for (let t = 0; t < 90; t++) sim.step([makeInput(0, -1, 0), NEUTRAL]);
		expect(me.pos.z).toBeLessThan(-17);
	});

	it("replays exactly, debris and all", async () => {
		const play = async () => {
			const sim = await city([0, -14], [0, -17], 3);
			fling(sim.fighters[1], 2, 4, -19);
			run(sim, 180);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});

	it("stays quick with a building coming down", async () => {
		const sim = await city([-4, 0], [4, 0]);
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		// By what the same city costs with everything standing, on this computer and as busy as it is now: in milliseconds
		// it was the computer that was judged. (It's five to eight times as much, and up to twelve on a busy one. It was two to
		// three and a half, when a city standing there cost nearly four times what it does, and one coming down half as much again.)
		const cost = () => {
			const from = process.cpuUsage();
			run(sim, 120);
			const { user, system } = process.cpuUsage(from);
			return user + system;
		};
		run(sim, 60);
		const standing = cost();
		// Bring the warehouse down: break its whole ground row.
		for (let i = 0; i < d.count; i++) {
			const def = d.def(i);
			if (d.structureOf(i) === 3 && def.center.y - def.half.y < 0.05)
				d.smash(def.center, { x: 1, y: 0, z: 0 }, SMASH.breakSpeed + 0.5, sim.rng);
		}
		const falling = cost();
		expect(count(sim, LOOSE)).toBeGreaterThan(100);
		expect(falling / standing).toBeLessThan(16);
	});
});

describe("rubble", () => {
	it("a chunk that breaks loose leaves a lump of rubble smaller than it was, or only dust, and so does each chunk of a section that lands", async () => {
		// (Whole blocks a metre across, half a fighter's height, hid whoever was among them.)
		const sim = await city([-4, 0], [4, 0]);
		const d = sim.destruction;
		if (!d) throw new Error("no city");
		// The kiosk's bottom row knocked out: those chunks break loose at once, and everything above comes down after.
		const kiosk = 4;
		for (let i = 0; i < d.count; i++) {
			const def = d.def(i);
			if (d.structureOf(i) === kiosk && def.center.y - def.half.y < 0.05)
				d.smash(def.center, { x: 0, y: 0, z: 1 }, SMASH.breakSpeed + 0.5, sim.rng);
		}
		run(sim, 60 * 5);
		let lumps = 0;
		let dust = 0;
		let lowest = Number.POSITIVE_INFINITY;
		const [least, most] = SMASH.rubble.size;
		const scales: number[] = [];
		for (let i = 0; i < d.count; i++) {
			if (d.structureOf(i) !== kiosk || d.state(i) === INTACT) continue;
			const def = d.def(i);
			if (def.kind === "fitting") {
				// (Furniture keeps its size. An awning folds up: see outside.test.ts.)
				if (!def.outside) expect(d.size(i)).toEqual(def.half);
				continue;
			}
			if (d.state(i) === GONE) {
				dust++;
				continue;
			}
			expect(d.state(i)).toBe(LOOSE);
			lumps++;
			// (Its own shape, smaller.)
			const size = d.size(i);
			const k = size.x / def.half.x;
			expect(k).toBeGreaterThanOrEqual(least - 1e-9);
			expect(k).toBeLessThanOrEqual(most + 1e-9);
			expect(size.y / def.half.y).toBeCloseTo(k, 6);
			expect(size.z / def.half.z).toBeCloseTo(k, 6);
			scales.push(k);
			if (def.kind === "wall" || def.kind === "window") lowest = Math.min(lowest, d.now[i * 7 + 1] as number);
		}
		expect(lumps + dust).toBeGreaterThan(30);
		expect(lumps / (lumps + dust)).toBeGreaterThan(SMASH.rubble.kept - 0.1);
		expect(lumps / (lumps + dust)).toBeLessThan(SMASH.rubble.kept + 0.1);
		// Most of them small, the odd one big, as broken stone is: not all one size.
		scales.sort((a, b) => a - b);
		expect(scales[Math.floor(scales.length / 2)]).toBeLessThan((least + most) / 2);
		expect(scales.at(-1)).toBeGreaterThan(least + 0.75 * (most - least));
		// And what lies there is the lump, not the chunk: a whole piece of wall is half a metre thick, so lying flat
		// its middle is 23 cm up at the least.
		expect(lowest).toBeLessThan(0.2);
	});
});
