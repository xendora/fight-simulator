import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { MATCH, Match } from "../src/match";
import type { SimEvent } from "../src/sim/events";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Run a match's clock on until something happens (or five seconds pass). */
function wait(m: Match, seconds = 5): string | null {
	for (let t = 0; t < seconds * 60; t++) {
		const step = m.update(1 / 60);
		if (step) return step;
	}
	return null;
}

describe("a match", () => {
	it("announces the round, then lets them fight", () => {
		const m = new Match();
		expect(m.phase).toBe("intro");
		expect(m.fighting).toBe(false);
		expect(m.call).toBe("round");
		for (let t = 0; t < MATCH.announce * 60 + 2; t++) m.update(1 / 60);
		expect(m.call).toBe("fight");
		expect(m.fighting).toBe(false);
		for (let t = 0; t < MATCH.ready * 60 + 2; t++) m.update(1 / 60);
		expect(m.phase).toBe("fight");
		expect(m.fighting).toBe(true);
	});

	it("is won by the first to two rounds", () => {
		const m = new Match();
		wait(m, 3);
		m.endRound({ winner: 0, how: "ko", perfect: true });
		expect(m.fighting).toBe(false);
		expect(m.wins).toEqual([1, 0]);
		expect(m.decided).toBe(false);
		expect(wait(m)).toBe("startRound");
		expect(m.round).toBe(2);
		expect(m.phase).toBe("intro");
		wait(m, 3);
		m.endRound({ winner: 1, how: "time", perfect: false });
		expect(wait(m)).toBe("startRound");
		wait(m, 3);
		m.endRound({ winner: 0, how: "ko", perfect: false });
		expect(m.decided).toBe(true);
		expect(wait(m)).toBe("showResult");
		expect(m.phase).toBe("matchOver");
		expect(m.winner).toBe(0);
		expect(m.results.map((r) => r.how)).toEqual(["ko", "time", "ko"]);
	});

	it("doesn't score a drawn round, and stops after five", () => {
		const m = new Match();
		for (let round = 0; round < MATCH.maxRounds; round++) {
			wait(m, 3);
			expect(m.fighting).toBe(true);
			m.endRound({ winner: round === 0 ? 1 : null, how: round === 0 ? "ko" : "draw", perfect: false });
			if (round < MATCH.maxRounds - 1) expect(wait(m)).toBe("startRound");
		}
		expect(m.wins).toEqual([0, 1]);
		expect(wait(m, 6)).toBe("showResult");
		// Whoever's ahead after the last round takes it.
		expect(m.winner).toBe(1);
	});

	it("a round can only end once", () => {
		const m = new Match();
		wait(m, 3);
		m.endRound({ winner: 0, how: "ko", perfect: false });
		m.endRound({ winner: 1, how: "ko", perfect: false });
		expect(m.wins).toEqual([1, 0]);
	});
});

describe("a round's clock", () => {
	async function timed(limit: number): Promise<Sim> {
		const arena = testArena();
		arena.spawns = [
			{ x: -3, y: 0, z: 0 },
			{ x: 3, y: 0, z: 0 },
		];
		const sim = await Sim.create({ arena, rules: { timeLimit: limit } });
		sims.push(sim);
		return sim;
	}
	const run = (sim: Sim, ticks: number) => {
		const events: SimEvent[] = [];
		for (let t = 0; t < ticks; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		return events;
	};

	it("gives the round to whoever has more of their health left", async () => {
		const sim = await timed(120);
		// (Share of health, not points: the heroes don't have the same amount.)
		sim.fighters[0].hp = sim.fighters[0].def.maxHp * 0.5;
		sim.fighters[1].hp = sim.fighters[1].def.maxHp * 0.4;
		expect(run(sim, 119).filter((e) => e.type === "timeUp")).toEqual([]);
		expect(sim.winner).toBe(null);
		const events = run(sim, 2);
		expect(events.filter((e) => e.type === "timeUp")).toEqual([expect.objectContaining({ winner: 0 })]);
		expect(sim.winner).toBe(0);
		expect(sim.timeUp).toBe(true);
		// Only called once.
		expect(run(sim, 60).filter((e) => e.type === "timeUp")).toEqual([]);
	});

	it("is a draw when they're level", async () => {
		const sim = await timed(60);
		const events = run(sim, 70);
		expect(events.filter((e) => e.type === "timeUp")).toEqual([expect.objectContaining({ winner: null })]);
		expect(sim.winner).toBe(null);
		expect(sim.timeUp).toBe(true);
	});

	it("never runs out without a limit", async () => {
		const sim = await timed(0);
		expect(run(sim, 600).filter((e) => e.type === "timeUp")).toEqual([]);
	});
});
