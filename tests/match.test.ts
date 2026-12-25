import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena, STARTS, startFor } from "../src/content/city";
import { DASH } from "../src/content/flow";
import { MATCH, Match, type RoundResult } from "../src/match";
import { canDash } from "../src/sim/combat";
import type { Crowd } from "../src/sim/crowd";
import type { SimEvent } from "../src/sim/events";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { ChaseShot, citySight, SideShot } from "./support/camera";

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

	it("can be taken up at a later round, with what each had won by then", () => {
		const m = new Match(2, { round: 3, wins: [1, 1] });
		expect(m.phase).toBe("intro");
		expect(m.round).toBe(3);
		expect(m.decided).toBe(false);
		wait(m, 3);
		m.endRound({ winner: 1, how: "ko", perfect: false });
		expect(m.decided).toBe(true);
		expect(m.winner).toBe(1);
		expect(m.wins).toEqual([1, 2]);
		expect(wait(m)).toBe("showResult");
	});

	it("a press gets on to the next round once the knockout has been seen, and waiting does as it always did", () => {
		const step = (m: Match, seconds: number) => {
			let got: string | null = null;
			for (let t = 0; t < Math.round(seconds * 60); t++) got = m.update(1 / 60) ?? got;
			return got;
		};
		const over = () => {
			const m = new Match();
			wait(m, 3);
			step(m, 1);
			m.endRound({ winner: 0, how: "ko", perfect: false });
			return m;
		};
		// Too soon: the knockout is still playing.
		let m = over();
		step(m, 1);
		m.press();
		expect(m.clock).toBeCloseTo(1);
		// Then a press is the card and a moment of it, and the next round within a second of the press.
		step(m, 0.6);
		m.press();
		expect(m.phase).toBe("roundOver");
		expect(step(m, 0.95)).toBe("startRound");
		expect(m.round).toBe(2);
		// Pressed again, at once.
		m = over();
		step(m, 1.6);
		m.press();
		step(m, 0.45);
		m.press();
		expect(m.update(1 / 60)).toBe("startRound");
		// Somebody still hitting what's down isn't asking for it.
		m = over();
		for (let t = 0; t < 3.4 * 60; t++) {
			if (t % 12 === 0) m.press();
			expect(m.update(1 / 60)).toBeNull();
		}
		expect(step(m, 0.3)).toBe("startRound");
		// Nor is anyone in a fight, or while the next is announced.
		m = new Match();
		step(m, 1);
		m.press();
		expect(m.clock).toBeCloseTo(1);
		// Once it's decided, the result is what's next.
		m = over();
		step(m, 3.7);
		wait(m, 3);
		m.endRound({ winner: 0, how: "ko", perfect: false });
		step(m, 1.6);
		m.press();
		expect(m.update(1 / 60)).toBe("showResult");
	});

	it("a round lost with something to read on its card about it stays up longer, and a press still gets on with it", () => {
		const lost: RoundResult = { winner: 1, how: "ko", perfect: false };
		const line = { cause: "open", times: 2, damage: 90, punches: 0, kicks: 0, by: { jab: 2 } } as const;
		/** Seconds from the end of a round to the next, with a press so long after it (or none). */
		const rest = (result: RoundResult, pressAt = Number.POSITIVE_INFINITY) => {
			const m = new Match();
			wait(m, 3);
			for (let t = 0; t < 60; t++) m.update(1 / 60);
			m.endRound(result);
			for (let t = 1; ; t++) {
				if (t === Math.round(pressAt * 60)) m.press();
				if (m.update(1 / 60) === "startRound") return t / 60;
			}
		};
		expect(rest(lost)).toBeCloseTo(MATCH.afterRound, 1);
		// (Nothing to say of it, and it's as it was.)
		expect(rest({ ...lost, beaten: [] })).toBeCloseTo(MATCH.afterRound, 1);
		const told = { ...lost, beaten: [line] };
		expect(rest(told)).toBeCloseTo(MATCH.afterRound + MATCH.toRead, 1);
		expect(rest(told, 2)).toBeCloseTo(2 + MATCH.skip.card, 1);
		expect(rest(lost, 2)).toBeCloseTo(2 + MATCH.skip.card, 1);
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

	it("leaves room for two drawn rounds in a best of five, too", () => {
		const m = new Match(3);
		const rounds: (0 | 1 | null)[] = [0, null, 1, 0, null, 1, 0];
		for (const winner of rounds) {
			expect(m.decided).toBe(false);
			m.phase = "fight";
			m.endRound({ winner, how: winner === null ? "draw" : "ko", perfect: false });
		}
		expect([m.decided, m.winner, m.wins]).toEqual([true, 0, [3, 2]]);
		// (And no more than that: whoever's ahead, or nobody.)
		const drawn = new Match(3);
		for (let i = 0; i < 7; i++) {
			expect(drawn.decided).toBe(false);
			drawn.phase = "fight";
			drawn.endRound({ winner: null, how: "draw", perfect: false });
		}
		expect([drawn.decided, drawn.winner]).toEqual([true, null]);
	});

	it("knows who's won the moment it's decided, and can be hurried on to its result", () => {
		const m = new Match(1);
		m.hurry();
		expect(m.winner).toBeNull();
		wait(m, 3);
		m.endRound({ winner: 1, how: "ko", perfect: false });
		expect([m.decided, m.winner, m.phase]).toEqual([true, 1, "roundOver"]);
		m.hurry();
		expect(m.update(1 / 60)).toBe("showResult");
		expect(m.phase).toBe("matchOver");
	});

	it("isn't hurried past a round that doesn't decide it", () => {
		const m = new Match();
		wait(m, 3);
		m.endRound({ winner: 1, how: "ko", perfect: false });
		m.hurry();
		expect(m.update(1 / 60)).toBeNull();
		expect(m.winner).toBeNull();
	});

	it("given up, it's lost at once, however it stood; decided, it can't be", () => {
		for (const rounds of [0, 1]) {
			const m = new Match();
			wait(m, 3);
			if (rounds > 0) m.endRound({ winner: 0, how: "ko", perfect: true });
			const soFar = { beaten: [] };
			m.giveUp(soFar);
			expect([m.decided, m.winner, m.phase]).toEqual([true, 1, "matchOver"]);
			// (What they'd done in it, and what had opened them up, is kept.)
			expect(m.last?.beaten).toBe(soFar.beaten);
			expect(m.results.map((r) => r.how)).toEqual(rounds > 0 ? ["ko", "given"] : ["given"]);
		}
		const won = new Match(1);
		wait(won, 3);
		won.endRound({ winner: 0, how: "ko", perfect: false });
		won.giveUp();
		expect([won.winner, won.phase, won.results.length]).toEqual([0, "roundOver", 1]);
	});

	it("a round can only end once", () => {
		const m = new Match();
		wait(m, 3);
		m.endRound({ winner: 0, how: "ko", perfect: false });
		m.endRound({ winner: 1, how: "ko", perfect: false });
		expect(m.wins).toEqual([1, 0]);
	});
});

describe("where a round starts", () => {
	it.each(STARTS.map((s, i) => [s.by, i] as const))(
		"by the %s: on clear ground, facing each other across open street, with it at the other's back",
		async (by, start) => {
			const arena = cityArena({ start });
			const sim = await Sim.create({ arena, seed: 3 });
			sims.push(sim);
			const [me, them] = sim.fighters;
			for (let t = 0; t < 30; t++) sim.step([NEUTRAL, NEUTRAL]);
			// (Standing in something, they'd be pushed out of it.)
			for (const f of [me, them]) {
				const at = arena.spawns[f.index];
				expect(f.grounded).toBe(true);
				expect(Math.hypot(f.pos.x - at.x, f.pos.z - at.z)).toBeLessThan(0.02);
			}
			const far = Math.hypot(them.pos.x - me.pos.x, them.pos.z - me.pos.z);
			expect(far).toBeGreaterThan(6.5);
			expect(far).toBeLessThan(7.5);
			expect(far).toBeGreaterThan(DASH.from);
			const room = (p: typeof me.pos, x: number, z: number, max: number) => sim.solidAlong(p, x, z, max);
			expect(canDash(me, them.pos, room), "a clear way to them").toBe(true);
			expect(canDash(them, me.pos, room), "and back").toBe(true);
			// Room to move: nothing solid within a metre of either, any way round.
			for (const f of [me, them]) {
				for (let k = 0; k < 16; k++) {
					const a = (k / 16) * Math.PI * 2;
					const at = `${k} sixteenths round from ${f.index === 0 ? "the first" : "the second"}`;
					expect(sim.solidAlong(f.pos, Math.sin(a), Math.cos(a), 3), at).toBeGreaterThan(1);
				}
			}
			// What the place is named for: near, and (but for the kiosk, beside them both) behind the second of them.
			const { roof } = STARTS[start] as (typeof STARTS)[number];
			const b = arena.structures.find((s) => s.name === (roof?.of ?? by));
			if (!b) throw new Error(`no ${by}`);
			if (roof) {
				// (Or they're up on it, a few steps in from the edge that's behind each of them, and nobody's to be dropped onto it.)
				expect(roof.up).toBe(b.height);
				for (const f of [me, them]) {
					expect(f.pos.y).toBeCloseTo(b.height, 1);
					const inside = (out: number) => {
						const way = f === them ? 1 : -1;
						const x = f.pos.x + ((them.pos.x - me.pos.x) / far) * way * out - b.center.x;
						const z = f.pos.z + ((them.pos.z - me.pos.z) / far) * way * out - b.center.z;
						return Math.abs(x) < b.size.x / 2 && Math.abs(z) < b.size.z / 2;
					};
					expect([inside(1.5), inside(5)]).toEqual([true, false]);
				}
				return;
			}
			const off = (x: number, z: number) =>
				Math.hypot(
					Math.max(0, Math.abs(x - b.center.x) - b.size.x / 2),
					Math.max(0, Math.abs(z - b.center.z) - b.size.z / 2),
				);
			expect(off(them.pos.x, them.pos.z)).toBeLessThan(5);
			if (start === 0) return;
			const x = (them.pos.x - me.pos.x) / far;
			const z = (them.pos.z - me.pos.z) / far;
			let behind = sim.buildingAlong(them.pos, x, z, 6);
			// (Open to the street, there's nothing solid of it there but its posts: as far as where it stands.)
			if (b.open)
				for (behind = 0; behind < 6 && off(them.pos.x + x * behind, them.pos.z + z * behind) > 0; ) behind += 0.1;
			expect(behind).toBeLessThan(5);
			expect(off(them.pos.x + x * (behind + 0.3), them.pos.z + z * (behind + 0.3))).toBeLessThan(0.5);
		},
	);

	// (Six of the eight opened looking down on the tops of their heads: the camera's sweep in ran into the wall
	// behind them, or there was a parked car it had to see over.)
	it.each(STARTS.map((s, i) => [s.by, i] as const))(
		"by the %s: opens at eye level, whoever the camera is behind and whichever side it sweeps in from",
		async (_, start) => {
			const arena = cityArena({ start });
			const sim = await Sim.create({ arena, seed: 3 });
			sims.push(sim);
			for (const who of [0, 1] as const) {
				for (const side of [-1, 1]) {
					const shot = new ChaseShot(sim, arena, who);
					shot.cam.sweepIn(side);
					let steepest = 0;
					for (let t = 0; t < (MATCH.announce + MATCH.ready) * 60; t++) {
						shot.frame();
						steepest = Math.max(steepest, shot.tilt);
					}
					const from = `behind the ${who === 0 ? "first" : "second"}, from the ${side < 0 ? "left" : "right"}`;
					expect(steepest, from).toBeLessThan(25);
				}
			}
		},
	);

	// (For two people playing each other: neither may have to look for themselves as it starts, and there's a crowd.)
	it.each(STARTS.map((s, i) => [s.by, i] as const))(
		"by the %s: seen from the side, both of them are in it, the first on the left, with people watching behind them",
		async (_, start) => {
			const arena = cityArena({ start, side: true });
			const sim = await Sim.create({ arena, seed: 3, rules: { seenFrom: "side" } });
			sims.push(sim);
			const sight = citySight(arena, sim);
			const [a, b] = [sim.fighters[0].pos, sim.fighters[1].pos];
			expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(6);
			for (const side of [-1, 1]) {
				const shot = new SideShot(sim, arena);
				shot.cam.sweepIn(side);
				let hidden = 0;
				for (let t = 0; t < (MATCH.announce + MATCH.ready) * 60; t++) {
					shot.frame();
					if (shot.cam.hides(0) || shot.cam.hides(1)) hidden++;
				}
				expect(hidden, `from the ${side < 0 ? "left" : "right"}`).toBe(0);
				expect(shot.tilt).toBeLessThan(20);
				const [left, right] = [shot.where(a), shot.where(b)];
				expect(left?.x).toBeLessThan(0.45);
				expect(right?.x).toBeGreaterThan(0.55);
				// (Behind the two of them up on a roof there's only the city: whoever's watching is down in the street.)
				if (STARTS[start]?.roof) continue;
				const eye = shot.camera.position;
				const seen = (sim.crowd as Crowd).people.filter((p) => {
					const head = { x: p.x, y: p.y + 1.6, z: p.z };
					return p.mood === "watch" && shot.where(head) && sight(head, eye) >= 1;
				});
				expect(seen.length).toBeGreaterThan(5);
			}
		},
	);

	it("is somewhere new each round, until all the places have been had", () => {
		for (const from of [0, 1, 7, 70_000, 1_000_123]) {
			const seen = STARTS.map((_, k) => startFor(from + k));
			expect(new Set(seen).size).toBe(STARTS.length);
		}
		expect(startFor(0)).toBe(0);
		// (Any seed will do, a typed-in one too.)
		for (const odd of [-3, 2.5]) expect(STARTS[startFor(odd)]).toBeDefined();
	});

	it("is by the kiosk for everything that isn't a round", () => {
		const [a, b] = cityArena().spawns;
		expect(STARTS[0]?.at).toEqual([
			{ x: a.x, z: a.z },
			{ x: b.x, z: b.z },
		]);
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
