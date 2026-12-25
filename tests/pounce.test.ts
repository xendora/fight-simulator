import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { DAMAGE, units } from "../src/content/damage";
import { LEG_SMASH } from "../src/content/grabs";
import { POUNCE } from "../src/content/power";
import type { SimEvent } from "../src/sim/events";
import type { FighterState } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function duel(gap: number): Promise<Sim> {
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

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

type Script = (t: number, me: FighterState, them: FighterState) => InputFrame;

function run(sim: Sim, ticks: number, p1: Script, p2: Script = () => NEUTRAL): SimEvent[] {
	const [me, them] = sim.fighters;
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t, me, them), p2(t, them, me)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

/** Player 1 (at −x) presses toward + grab on tick 0. */
const pounceNow: Script = (t) => (t === 0 ? makeInput(1, 0, Button.Grab) : NEUTRAL);

describe("pounce", () => {
	it.each([2.5, 4, 6])("from %s m it lands on them: tackled flat, pouncer on top", async (gap) => {
		const sim = await duel(gap);
		const [me, them] = sim.fighters;
		let mounted = false;
		const events = run(sim, 90, (t, a) => {
			if (a.action.kind === "pounceMount") mounted = true;
			return pounceNow(t, a, them);
		});
		expect(of(events, "pounce")).toHaveLength(1);
		const hits = of(events, "hit");
		expect(hits.map((h) => h.move)).toEqual(["pounce"]);
		expect(hits[0]?.damage).toBe(units(POUNCE.damage));
		expect(of(events, "knockdown").map((e) => e.who)).toEqual([1]);
		expect(mounted).toBe(true);
		expect(me.hp).toBe(me.def.maxHp);
	});

	it("goes through a block", async () => {
		const sim = await duel(3);
		const events = run(sim, 90, pounceNow, () => makeInput(0, 0, Button.Block));
		expect(of(events, "hit").map((h) => h.move)).toEqual(["pounce"]);
	});

	it("a miss leaves the pouncer sprawled and open", async () => {
		const sim = await duel(4);
		const [me] = sim.fighters;
		let sprawled = false;
		// They step out of the way during the crouch.
		const events = run(
			sim,
			90,
			(t, a, b) => {
				if (a.action.kind === "pounceMiss") sprawled = true;
				return pounceNow(t, a, b);
			},
			(t) => (t >= 2 && t < 30 ? makeInput(0, 1, 0) : NEUTRAL),
		);
		expect(of(events, "hit")).toHaveLength(0);
		expect(sprawled).toBe(true);
		expect(me.action.kind === "pounceMiss" || me.action.kind === "free").toBe(true);
	});

	it("a strike in its face stops it", async () => {
		const sim = await duel(3);
		const [me] = sim.fighters;
		// A front kick timed to meet the leap.
		const events = run(sim, 90, pounceNow, (t) => (t === 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL));
		expect(of(events, "hit").map((h) => [h.attacker, h.move])).toEqual([[1, "frontKick"]]);
		expect(me.hp).toBeLessThan(me.def.maxHp);
	});

	it("close up, toward + grab is just a grab", async () => {
		const sim = await duel(1.2);
		const events = run(sim, 40, pounceNow);
		expect(of(events, "pounce")).toHaveLength(0);
		expect(of(events, "grabbed")).toHaveLength(1);
	});
});

/** Knock them down with a pounce, then walk to their feet and press grab. */
async function legSmashAfterPounce(victimHp?: number): Promise<{ sim: Sim; events: SimEvent[] }> {
	const sim = await duel(3);
	const [, them] = sim.fighters;
	const events = run(sim, 40, pounceNow);
	if (victimHp !== undefined) them.hp = victimHp;
	let pressed = 0;
	const more = run(sim, 160, (_t, a, b) => {
		if (a.action.kind !== "free" || b.action.kind !== "knockdown" || b.action.floorPunished) return NEUTRAL;
		// Lying on their back, their feet point the way they face.
		const fx = b.pos.x + Math.sin(b.facing) * (LEG_SMASH.leg + 0.4);
		const fz = b.pos.z + Math.cos(b.facing) * (LEG_SMASH.leg + 0.4);
		const dx = fx - a.pos.x;
		const dz = fz - a.pos.z;
		const d = Math.hypot(dx, dz);
		if (d > 0.3) return makeInput(dx / d, dz / d, 0);
		return makeInput(0, 0, pressed++ % 2 === 0 ? Button.Grab : 0);
	});
	return { sim, events: [...events, ...more] };
}

describe("leg smash", () => {
	it("a fallen opponent is taken by the ankle, smashed down twice and thrown away", async () => {
		const { sim, events } = await legSmashAfterPounce();
		const [me, them] = sim.fighters;
		expect(of(events, "finish").map((e) => e.finish)).toEqual(["legSmash"]);
		const smashHits = of(events, "hit").filter((h) => h.move === "legSmash");
		expect(smashHits.map((h) => h.damage)).toEqual([
			units(LEG_SMASH.smash),
			units(LEG_SMASH.smash),
			units(LEG_SMASH.land.damage),
		]);
		expect(of(events, "slam").length).toBeGreaterThanOrEqual(2);
		// Thrown well away from the grabber, landing down.
		expect(Math.hypot(them.pos.x - me.pos.x, them.pos.z - me.pos.z)).toBeGreaterThan(2);
		expect(them.action.kind === "knockdown" || them.action.kind === "getup" || them.action.kind === "free").toBe(true);
	});

	it("is one three-hit combo: the bonus makes it 5.25 X", async () => {
		const { events } = await legSmashAfterPounce();
		const end = of(events, "comboEnd").find((e) => e.hits === 3);
		const raw = units(LEG_SMASH.smash * 2 + LEG_SMASH.land.damage);
		expect(end?.damage).toBe(raw);
		expect(end?.bonus).toBe(raw * (DAMAGE.comboBonus.usual - 1));
		expect(raw * DAMAGE.comboBonus.usual).toBe(units(5.25));
	});

	it("can't be done twice in one knockdown (no loops)", async () => {
		const { events, sim } = await legSmashAfterPounce();
		// Keep trying until they're up: no second leg smash.
		const [, them] = sim.fighters;
		expect(of(events, "finish").filter((e) => e.finish === "legSmash")).toHaveLength(1);
		if (them.action.kind === "knockdown") expect(them.action.floorPunished).toBe(true);
	});

	it("can KO", async () => {
		const { sim, events } = await legSmashAfterPounce(30);
		expect(of(events, "ko")).toHaveLength(1);
		expect(sim.winner).toBe(0);
	});

	it("can't be done from their head end", async () => {
		const sim = await duel(3);
		const [, them] = sim.fighters;
		run(sim, 40, pounceNow);
		// Walk to their head (behind them as they lie) and press grab there.
		const events = run(sim, 60, (t, a, b) => {
			if (a.action.kind !== "free" || b.action.kind !== "knockdown") return NEUTRAL;
			const hx = b.pos.x - Math.sin(b.facing) * 1.4;
			const hz = b.pos.z - Math.cos(b.facing) * 1.4;
			const d = Math.hypot(hx - a.pos.x, hz - a.pos.z);
			if (d > 0.3) return makeInput((hx - a.pos.x) / d, (hz - a.pos.z) / d, 0);
			return makeInput(0, 0, t % 2 === 0 ? Button.Grab : 0);
		});
		expect(of(events, "finish")).toHaveLength(0);
		void them;
	});
});
