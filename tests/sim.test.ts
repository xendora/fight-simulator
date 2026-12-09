import { afterEach, describe, expect, it } from "vitest";
import { type ArenaDef, testArena } from "../src/content/arena";
import { PlaceholderBot } from "../src/sim/ai/placeholderBot";
import { jumpSpeed } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Rng } from "../src/sim/rng";
import { Sim } from "../src/sim/sim";
import { TICK_RATE } from "../src/sim/time";

const sims: Sim[] = [];
async function newSim(arena?: ArenaDef, seed = 1): Promise<Sim> {
	const sim = await Sim.create({ arena, seed });
	sims.push(sim);
	return sim;
}
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

function run(
	sim: Sim,
	ticks: number,
	p0: InputFrame,
	p1: InputFrame = NEUTRAL,
): void {
	for (let i = 0; i < ticks; i++) sim.step([p0, p1]);
}

function arenaWithSpawns(
	a: { x: number; z: number },
	b: { x: number; z: number },
): ArenaDef {
	const arena = testArena();
	arena.spawns = [
		{ x: a.x, y: 0, z: a.z },
		{ x: b.x, y: 0, z: b.z },
	];
	return arena;
}

describe("fighter movement", () => {
	it("stands on the ground at spawn", async () => {
		const sim = await newSim();
		run(sim, 30, NEUTRAL);
		for (const f of sim.fighters) {
			expect(f.grounded).toBe(true);
			expect(Math.abs(f.pos.y)).toBeLessThan(0.05);
		}
	});

	it("runs at top speed", async () => {
		const sim = await newSim(
			arenaWithSpawns({ x: 0, z: -20 }, { x: 0, z: 20 }),
		);
		const f = sim.fighters[0];
		run(sim, 30, makeInput(1, 0, 0));
		const x0 = f.pos.x;
		run(sim, TICK_RATE, makeInput(1, 0, 0));
		expect(f.pos.x - x0).toBeCloseTo(f.def.runSpeed, 1);
	});

	it("a full jump reaches its apex height and lands", async () => {
		const sim = await newSim();
		const f = sim.fighters[0];
		run(sim, 10, NEUTRAL);
		let apex = 0;
		const airTicks =
			Math.ceil((2 * jumpSpeed(f.def)) / f.def.gravity / (1 / TICK_RATE)) + 10;
		for (let i = 0; i < airTicks; i++) {
			sim.step([makeInput(0, 0, Button.Jump), NEUTRAL]);
			apex = Math.max(apex, f.pos.y);
		}
		expect(f.jumps).toBe(1);
		expect(apex).toBeGreaterThan(f.def.jumpHeight * 0.95);
		expect(apex).toBeLessThan(f.def.jumpHeight * 1.05);
		expect(f.grounded).toBe(true);
	});

	it("holding jump does not bounce again; tapping makes a lower hop", async () => {
		const sim = await newSim();
		const f = sim.fighters[0];
		run(sim, 10, NEUTRAL);
		sim.step([makeInput(0, 0, Button.Jump), NEUTRAL]);
		let apex = 0;
		for (let i = 0; i < 90; i++) {
			sim.step([NEUTRAL, NEUTRAL]);
			apex = Math.max(apex, f.pos.y);
		}
		expect(apex).toBeLessThan(f.def.jumpHeight * 0.6);
		run(sim, 120, makeInput(0, 0, Button.Jump));
		expect(f.jumps).toBe(2);
	});

	it("walls stop fighters", async () => {
		const sim = await newSim();
		const f = sim.fighters[1];
		run(sim, 6 * TICK_RATE, NEUTRAL, makeInput(1, 0, 0));
		expect(f.pos.x).toBeLessThan(sim.arena.halfSize);
		expect(f.pos.x).toBeGreaterThan(sim.arena.halfSize - 1);
	});

	it("climbs the ramp onto the block", async () => {
		const sim = await newSim(
			arenaWithSpawns({ x: -16, z: -1 }, { x: 10, z: 0 }),
		);
		const f = sim.fighters[0];
		run(sim, 100, makeInput(0, 1, 0));
		expect(f.pos.y).toBeGreaterThan(2.9);
		expect(f.grounded).toBe(true);
	});

	it("fighters cannot walk through each other", async () => {
		const sim = await newSim(arenaWithSpawns({ x: -3, z: 0 }, { x: 3, z: 0 }));
		const [a, b] = sim.fighters;
		let closest = Number.POSITIVE_INFINITY;
		for (let i = 0; i < 3 * TICK_RATE; i++) {
			sim.step([makeInput(1, 0, 0), makeInput(-1, 0, 0)]);
			closest = Math.min(
				closest,
				Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z),
			);
		}
		expect(closest).toBeGreaterThan(a.def.radius + b.def.radius - 0.01);
	});

	it("fighters face each other", async () => {
		const sim = await newSim(arenaWithSpawns({ x: 0, z: -5 }, { x: 0, z: 5 }));
		run(sim, 30, NEUTRAL);
		expect(sim.fighters[0].facing).toBeCloseTo(0, 2);
		expect(Math.abs(sim.fighters[1].facing)).toBeCloseTo(Math.PI, 2);
	});
});

describe("determinism", () => {
	async function playMatch(
		seed: number,
	): Promise<{ hash: string; log: Sim["inputLog"] }> {
		const sim = await newSim(undefined, seed);
		const human = new Rng(seed * 7 + 3);
		const bot = new PlaceholderBot(seed);
		let held = makeInput(0, 0, 0);
		for (let t = 0; t < 20 * TICK_RATE; t++) {
			if (t % 9 === 0) {
				const buttons = human.chance(0.2) ? Button.Jump : 0;
				held = makeInput(human.range(-1, 1), human.range(-1, 1), buttons);
			}
			sim.step([held, bot.think(sim.fighters[1], sim.fighters[0])]);
		}
		return { hash: sim.hash(), log: sim.inputLog.slice() };
	}

	it("the same inputs give the same result", async () => {
		const a = await playMatch(42);
		const b = await playMatch(42);
		expect(a.hash).toBe(b.hash);
	});

	it("replaying a recorded input log reproduces the match", async () => {
		const original = await playMatch(7);
		const replay = await newSim(undefined, 7);
		for (const pair of original.log) replay.step(pair);
		expect(replay.hash()).toBe(original.hash);
	});

	it("different inputs give a different result", async () => {
		const a = await playMatch(1);
		const b = await playMatch(2);
		expect(a.hash).not.toBe(b.hash);
	});
});

describe("fighter contact", () => {
	it("walking into a fighter pinned against a wall does not pass through them", async () => {
		const half = testArena().halfSize;
		const sim = await newSim(
			arenaWithSpawns({ x: half - 5, z: 0 }, { x: half - 1, z: 0 }),
		);
		const [a, b] = sim.fighters;
		let closest = Number.POSITIVE_INFINITY;
		for (let i = 0; i < 4 * TICK_RATE; i++) {
			sim.step([makeInput(1, 0, 0), makeInput(1, 0, 0)]);
			closest = Math.min(
				closest,
				Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z),
			);
		}
		expect(closest).toBeGreaterThan(a.def.radius + b.def.radius - 0.01);
		expect(Math.max(a.pos.x, b.pos.x)).toBeLessThan(half);
	});

	it("walking into an idle fighter pushes them", async () => {
		const sim = await newSim(arenaWithSpawns({ x: -3, z: 0 }, { x: 0, z: 0 }));
		const [a, b] = sim.fighters;
		run(sim, 2 * TICK_RATE, makeInput(1, 0, 0));
		expect(b.pos.x).toBeGreaterThan(2);
		expect(Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z)).toBeGreaterThan(
			a.def.radius + b.def.radius - 0.01,
		);
	});
});
