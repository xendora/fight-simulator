import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { CINEMATIC } from "../src/match";
import type { SimEvent } from "../src/sim/events";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { type Rules, Sim } from "../src/sim/sim";
import { round, showEverything } from "./support/cinematic";
import { WHOLE_ROUNDS } from "./support/limits";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Two fighters in arm's reach on open ground, under some rules. */
async function duel(rules: Partial<Rules>): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -0.6, y: 0, z: 0 },
		{ x: 0.6, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena, rules });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

/** Player 1 jabs once; returns what happened. */
function jab(sim: Sim): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < 40; t++) {
		sim.step([t === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL, NEUTRAL]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const hits = (events: SimEvent[]) => events.filter((e): e is Extract<SimEvent, { type: "hit" }> => e.type === "hit");

describe("rules for a fight that's meant to last", () => {
	it("every blow does the share of its damage the rules say", async () => {
		const whole = hits(jab(await duel({})))[0];
		const scaled = hits(jab(await duel({ damageScale: 0.3 })))[0];
		if (!whole || !scaled) throw new Error("the jab missed");
		expect(scaled.damage).toBe(Math.round(whole.damage * 0.3));
		expect(scaled.damage).toBeGreaterThan(0);
		// (It's as heavy a blow as ever: it rocks them the same, it just costs them less.)
		expect(scaled.strength).toBe(whole.strength);
	});

	it("the super meter fills as it would in a match, whatever share of the damage gets through", async () => {
		const a = await duel({});
		const b = await duel({ damageScale: 0.3 });
		jab(a);
		jab(b);
		expect(a.fighters[0].super).toBeGreaterThan(0);
		// (To within the rounding of the damage itself.)
		expect(b.fighters[0].super).toBeCloseTo(a.fighters[0].super, 1);
		expect(b.fighters[1].super).toBeCloseTo(a.fighters[1].super, 1);
	});

	it("nobody is knocked out before the time the rules give: a blow leaves them a sliver until then", async () => {
		const sim = await duel({ noKoBefore: 200 });
		const [, them] = sim.fighters;
		them.hp = 3;
		const early = jab(sim);
		expect(hits(early).length).toBe(1);
		expect(them.hp).toBe(1);
		expect(them.koed).toBe(false);
		expect(early.some((e) => e.type === "ko")).toBe(false);
		expect(sim.winner).toBeNull();
		// Once that time is past, the next blow that lands finishes it.
		while (sim.tick < 200) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		const late = jab(sim);
		expect(them.hp).toBe(0);
		expect(late.some((e) => e.type === "ko")).toBe(true);
		expect(sim.winner).toBe(0);
	});
});
describe("cinematic mode: the AIs show what they can do", () => {
	it(
		"a round always lasts at least the time it's promised, and is over within its limit",
		async () => {
			for (const seed of [1, 2, 3]) {
				const r = await round(seed);
				expect(r.ticks, `seed ${seed}`).toBeGreaterThanOrEqual(CINEMATIC.minSeconds * 60);
				if (r.ko >= 0) expect(r.ko).toBeGreaterThanOrEqual(CINEMATIC.minSeconds * 60);
				expect(r.ticks).toBeLessThanOrEqual(CINEMATIC.roundSeconds * 60 + 60);
			}
		},
		WHOLE_ROUNDS,
	);

	// (One with the third hero in it. Of the first sixteen seeds, ten play out inside the time; in two of those there's
	// something neither of the two got to, a leg smash or a strike off a sprint landed, which nobody can promise: see
	// `promised`. Holding every match up for those as well had three in four run out of time.)
	showEverything([[4, [2, 0]]]);
});
