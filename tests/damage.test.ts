import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { DAMAGE, units } from "../src/content/damage";
import { CLINCH, DRIVE, FINISHES } from "../src/content/grabs";
import { MOVES } from "../src/content/moves";
import type { SimEvent } from "../src/sim/events";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** Damage in units of X: one knob, a combo bonus, a cap, and a 1×–2× charge. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function duel(gap = 1.2): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

function run(sim: Sim, ticks: number, p1: (t: number) => number): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([makeInput(0, 0, p1(t)), NEUTRAL]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

describe("damage in units of X", () => {
	it("every move's damage is a multiple of X; a jab is one X", () => {
		expect(MOVES.jab.damage).toBe(1);
		expect(units(1)).toBe(DAMAGE.unit);
		for (const m of Object.values(MOVES)) {
			expect(m.damage).toBeGreaterThan(0);
			expect(m.damage).toBeLessThanOrEqual(DAMAGE.heaviest);
		}
		expect(FINISHES.throw.damage).toBe(2);
		expect(FINISHES.takedown.damage).toBe(2.5);
	});

	it("the floor strikes, the clinch and Wall Drive are worth what they say", () => {
		expect([MOVES.gavel.damage, MOVES.pestle.damage, MOVES.hailfall.damage]).toEqual([2, 1.5, 0.5]);
		expect([FINISHES.headbutt.damage, FINISHES.knees.damage, DRIVE.damage, DRIVE.tackle]).toEqual([1.25, 0.6, 1, 1.5]);
		for (const n of [FINISHES.headbutt.damage, FINISHES.knees.damage, DRIVE.damage, DRIVE.tackle]) {
			expect(n).toBeGreaterThan(0);
			expect(n).toBeLessThanOrEqual(DAMAGE.heaviest);
		}
		expect([CLINCH.knees.length, MOVES.hailfall.hits]).toEqual([3, 3]);
	});

	it("a single hit is just its damage: no combo, no bonus", async () => {
		const sim = await duel();
		const [, b] = sim.fighters;
		const events = run(sim, 60, (t) => (t === 0 ? Button.Punch : 0));
		expect(of(events, "comboEnd")).toHaveLength(0);
		expect(b.def.maxHp - b.hp).toBe(units(MOVES.jab.damage));
	});

	it("a two-hit combo pays its bonus when it ends", async () => {
		const sim = await duel();
		const [, b] = sim.fighters;
		const events = run(sim, 90, (t) => (t === 0 || t === 10 ? Button.Punch : 0));
		const hits = of(events, "hit");
		expect(hits.map((h) => h.move)).toEqual(["jab", "cross"]);
		const total = units(MOVES.jab.damage + MOVES.cross.damage);
		const end = of(events, "comboEnd")[0];
		expect(end?.damage).toBe(total);
		expect(end?.bonus).toBe(total * (DAMAGE.comboBonus - 1));
		expect(b.def.maxHp - b.hp).toBe(total * DAMAGE.comboBonus);
		// The bonus arrives once they've recovered, after the last hit.
		const lastHit = events.indexOf(hits[1] as SimEvent);
		expect(events.indexOf(end as SimEvent)).toBeGreaterThan(lastHit);
	});

	it("a blocked string is not a combo and pays no bonus", async () => {
		const sim = await duel();
		const events: SimEvent[] = [];
		// Already holding block well before the jab (pressing it as the jab comes in would parry it).
		for (let t = 0; t < 110; t++) {
			sim.step([makeInput(0, 0, t === 20 || t === 30 ? Button.Punch : 0), makeInput(0, 0, Button.Block)]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "block").length).toBeGreaterThan(0);
		expect(of(events, "comboEnd")).toHaveLength(0);
	});

	it("the bonus can finish them", async () => {
		const sim = await duel();
		const [, b] = sim.fighters;
		// Two hits of a jab-cross would leave them alive; the bonus takes them out.
		b.hp = units(MOVES.jab.damage + MOVES.cross.damage) + 10;
		const events = run(sim, 120, (t) => (t === 0 || t === 10 ? Button.Punch : 0));
		expect(of(events, "comboEnd")).toHaveLength(1);
		expect(of(events, "ko")).toHaveLength(1);
		expect(b.koed).toBe(true);
		expect(sim.winner).toBe(0);
	});
});
