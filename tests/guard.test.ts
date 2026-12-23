import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { heroes } from "../src/content/fighters";
import { GUARD } from "../src/content/flow";
import { comboPaths, MOVES, type MoveId, totalFrames } from "../src/content/moves";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, setAction } from "../src/sim/fighter";
import { guardGone, throughGuard, wearGuard } from "../src/sim/guard";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** A guard wears (see GUARD): what it stops counts against it, till a blow comes through it; left alone, it mends. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function duel(gap = 1.1, seed = 1): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena, seed });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);
const GUARDED = makeInput(0, 0, Button.Block);

/** What it takes out of a guard, all of it stopped (units of X). */
const cost = (moves: readonly MoveId[]) =>
	moves.reduce((sum, m) => {
		const { damage, hits, pins } = MOVES[m];
		return sum + damage * (hits ?? 1) * (pins ? GUARD.over : 1);
	}, 0);

/** Player 1 throws these, one after another, standing where they are; player 2 holds a guard up under them. */
async function under(moves: readonly MoveId[], every = 30, before: (them: FighterState) => void = () => {}) {
	const sim = await duel();
	const [me, them] = sim.fighters;
	for (let t = 0; t < 6; t++) sim.step([NEUTRAL, GUARDED]);
	before(them);
	const events: SimEvent[] = [];
	for (let t = 0; t < moves.length * every; t++) {
		if (t % every === 0) {
			me.pos.x = them.pos.x - 1.1;
			const move = moves[t / every] as MoveId;
			setAction(me, "attack", totalFrames(MOVES[move]), move);
		}
		sim.step([NEUTRAL, GUARDED]);
		events.push(...sim.drainEvents());
	}
	return { sim, them, events };
}
const punches = (n: number): MoveId[] => Array.from({ length: n }, () => "jab");

describe("a guard wears", () => {
	it("by how hard each blow was, and the one that takes it past what it holds comes through", async () => {
		const jabs = Math.ceil(GUARD.holds / MOVES.jab.damage);
		const { events } = await under(punches(jabs + 2));
		const all = of(events, "block");
		const blocked = all.slice(0, jabs - 1);
		expect(all.at(jabs - 1)?.gone, "whole again after it").toBeCloseTo(
			MOVES.jab.damage / (GUARD.holds - GUARD.thread),
			5,
		);
		for (const [i, b] of blocked.entries())
			expect(b.gone).toBeCloseTo(((i + 1) * MOVES.jab.damage) / (GUARD.holds - GUARD.thread), 5);
		const [broke, ...more] = of(events, "guardBreak");
		expect(broke?.worn).toBe(true);
		expect(more).toHaveLength(0);
		expect(broke?.tick).toBeGreaterThan(blocked.at(-1)?.tick as number);
		// The blow that broke it landed; nothing had before.
		expect(of(events, "hit")[0]?.tick).toBe(broke?.tick);
	});

	it("a whole one holds any one string there is, and never three of the long ones", () => {
		for (const hero of heroes()) {
			for (const p of comboPaths(hero.moveset)) {
				if (p.context !== "ground") continue;
				expect(cost(p.moves), `${hero.name} ${p.inputs}`).toBeLessThan(GUARD.holds);
				if (p.moves.length >= 4) expect(3 * cost(p.moves), `${hero.name} ${p.inputs}`).toBeGreaterThan(GUARD.holds);
			}
		}
	});

	it("twice as fast by what comes down on it from overhead", async () => {
		for (const move of ["hammerFist", "axeKick"] as const) {
			expect(MOVES[move].pins, move).toBe(true);
			const [b] = of((await under([move])).events, "block");
			expect(b?.gone, move).toBeCloseTo((2 * MOVES[move].damage) / (GUARD.holds - GUARD.thread), 5);
		}
	});

	it("left alone, it starts to come back after a second and is whole after two", async () => {
		const { sim, them, events } = await under(punches(6), 24);
		const last = of(events, "block").at(-1) as { tick: number };
		const at: number[] = [];
		while (sim.tick < last.tick + GUARD.mends[1] + 2) {
			sim.step([NEUTRAL, GUARDED]);
			at[sim.tick - 1 - last.tick] = guardGone(them);
		}
		const worn = (6 * MOVES.jab.damage) / (GUARD.holds - GUARD.thread);
		expect(at[GUARD.mends[0] - 1]).toBeCloseTo(worn, 5);
		// (Halfway back, halfway through.)
		expect(at[(GUARD.mends[0] + GUARD.mends[1]) / 2]).toBeCloseTo(worn / 2, 1);
		expect(at[GUARD.mends[1]]).toBe(0);
		for (let i = GUARD.mends[0]; i < GUARD.mends[1]; i++) expect(at[i + 1]).toBeLessThanOrEqual(at[i] as number);
	});

	it("broken, the next one is whole; and a strike charged all the way breaks one with nothing gone", async () => {
		const { them, events } = await under(["jab"], 40, (f) => wearGuard(f, GUARD.holds, 0));
		expect(of(events, "guardBreak")[0]?.worn).toBe(true);
		expect(guardGone(them)).toBe(0);
		const sim = await duel();
		const full: SimEvent[] = [];
		for (let t = 0; t < 120; t++) {
			sim.step([makeInput(0, 0, t < 90 ? Button.Punch : 0), GUARDED]);
			full.push(...sim.drainEvents());
		}
		expect(of(full, "guardBreak")[0]?.worn).toBe(false);
	});

	it("nothing but a blow of the other's own ever breaks one", async () => {
		const sim = await duel();
		const [, them] = sim.fighters;
		for (let i = 0; i < 40; i++) wearGuard(them, 5, sim.tick);
		// (By a thread: the lightest blow there is is through it.)
		expect(guardGone(them)).toBe(1);
		expect(throughGuard(them, 0)).toBe(false);
		expect(throughGuard(them, MOVES.jab.damage)).toBe(true);
	});
});

describe("the AI, and a guard that wears", () => {
	/** Someone running up and punching away, at the AI on normal: what it does about it, its guard kept at this much gone. */
	async function pressed(gone: number, seeds: number) {
		let [stopped, turned, out] = [0, 0, 0];
		for (let seed = 1; seed <= seeds; seed++) {
			const sim = await duel(3, seed);
			const ai = new FighterAI(seed, "normal", sim);
			const [me, it] = sim.fighters;
			let since = 99;
			for (let t = 0; t < 900 && sim.winner === null; t++) {
				it.guardWorn = gone * (GUARD.holds - GUARD.thread);
				it.guardHit = sim.tick;
				const dx = it.pos.x - me.pos.x;
				const dz = it.pos.z - me.pos.z;
				const d = Math.hypot(dx, dz);
				const mine: InputFrame = makeInput(dx / d, dz / d, d < 1.9 && t % 8 < 3 ? Button.Punch : 0);
				sim.step([mine, ai.think(it, me)]);
				since++;
				for (const e of sim.drainEvents()) {
					if (e.type === "block" && e.victim === 1) [stopped, since] = [stopped + 1, 0];
					if (e.type === "parry" && e.victim === 1) turned++;
					if (e.type === "dodge" && e.who === 1 && since < 40) out++;
				}
			}
		}
		return { stopped, turned, out };
	}

	it("with little of its own left, it gets out from behind it, where otherwise it sits a string out", async () => {
		const whole = await pressed(0, 30);
		const worn = await pressed(0.75, 30);
		// (Out from behind it, for every blow it has stopped.)
		expect(whole.out / whole.stopped, JSON.stringify({ whole, worn })).toBeLessThan(0.05);
		expect(worn.out / worn.stopped, JSON.stringify({ whole, worn })).toBeGreaterThan(0.1);
	});

	it("goes on at somebody whose guard is nearly gone, from overhead more than otherwise", async () => {
		/** Somebody who only guards, with this much of it gone: the blows it lands on that guard, and how many of them from overhead. */
		const at = async (gone: number) => {
			let [blows, over] = [0, 0];
			for (let seed = 1; seed <= 24; seed++) {
				const sim = await duel(2, seed);
				const ai = new FighterAI(seed, "normal", sim);
				const [me, it] = sim.fighters;
				for (let t = 0; t < 900 && sim.winner === null; t++) {
					me.guardWorn = gone * (GUARD.holds - GUARD.thread);
					me.guardHit = sim.tick;
					me.hp = me.def.maxHp;
					sim.step([GUARDED, ai.think(it, me)]);
					for (const e of sim.drainEvents()) {
						if ((e.type !== "block" && e.type !== "guardBreak") || e.victim !== 0) continue;
						blows++;
						if (e.type === "block" && MOVES[e.move as MoveId]?.pins) over++;
					}
				}
			}
			return { blows, over };
		};
		const [whole, worn] = [await at(0), await at(0.5)];
		expect(worn.blows, JSON.stringify({ whole, worn })).toBeGreaterThan(1.1 * whole.blows);
		expect(worn.over / worn.blows, JSON.stringify({ whole, worn })).toBeGreaterThan(whole.over / whole.blows);
	});
});
