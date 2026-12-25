import { afterAll, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { defaultPair } from "../src/content/fighters";
import { ROSTER } from "../src/content/ladder";
import { SURVIVAL, waveOf } from "../src/content/survival";
import type { SimEvent } from "../src/sim/events";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import type { ShadeRule } from "../src/sim/shades";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

const RULE: ShadeRule = { caller: 1, count: 6, first: 30, every: 480, blow: 0.4, stun: 10 };

/** Two standing a few metres apart in an empty street, one's shades coming for the other (who does `p1`). */
async function shaded(rule: ShadeRule | undefined, p1 = NEUTRAL, ticks = 600) {
	const arena = cityArena({ start: 1 });
	arena.crowd = 0;
	arena.shades = 8;
	const sim = await Sim.create({
		seed: 3,
		fighters: defaultPair(),
		arena,
		rules: rule ? { shades: rule } : {},
	});
	sims.push(sim);
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks && sim.winner === null; t++) {
		sim.step([p1, NEUTRAL]);
		events.push(...sim.drainEvents());
	}
	return { sim, events };
}

describe("survival", () => {
	it("goes round the whole ladder and round again, each harder than the last, with more shades each wave", () => {
		const all = ROSTER.length;
		expect(waveOf(1).opponent.id).toBe(ROSTER[0]?.id);
		expect(waveOf(all).opponent.id).toBe(ROSTER[all - 1]?.id);
		expect(waveOf(all + 1).opponent.id).toBe(ROSTER[0]?.id);
		// (Each their own way, as well as the wave says.)
		for (const n of [1, 6, 12]) {
			const w = waveOf(n);
			const own = ROSTER.find((o) => o.id === w.opponent.id);
			expect(w.opponent.level.signature).toEqual(own?.level.signature);
			expect(w.opponent.level.style).toEqual(own?.level.style);
		}
		const sharp = [1, 5, 11].map((n) => waveOf(n).opponent.level.defend);
		expect(sharp[1]).toBeGreaterThan(sharp[0] ?? 1);
		expect(sharp[2]).toBeGreaterThan(sharp[1] ?? 1);
		expect(waveOf(all + 1).blow).toBeGreaterThan(waveOf(all).blow);
		expect(waveOf(2).shades).toBeGreaterThan(waveOf(1).shades);
		expect(waveOf(40).shades).toBe(SURVIVAL.shades.most);
	});

	it("calls up shades behind the caller, lets them go, and their blows land on the other one", async () => {
		const { sim, events } = await shaded(RULE);
		const rose = events.filter((e) => e.type === "shade" && e.how === "rise");
		expect(rose.length).toBe(RULE.count);
		const hits = events.filter((e) => e.type === "hit" && e.move === "shade");
		expect(hits.length).toBeGreaterThan(3);
		for (const h of hits) if (h.type === "hit") expect(h.victim).toBe(0);
		const [me, them] = sim.fighters;
		expect(me.hp).toBeLessThan(me.def.maxHp);
		// (Nothing of theirs ever touches whoever called them.)
		expect(them.hp).toBe(them.def.maxHp);
	});

	it("a guard takes those that come from in front, and without the rule they hurt nobody", async () => {
		const guarding = await shaded(RULE, makeInput(0, 0, Button.Block));
		// (They come round: a guard is no help with those from behind.)
		const blocked = guarding.events.filter((e) => e.type === "block" && e.move === "shade").length;
		expect(blocked).toBeGreaterThan(3);
		const open = await shaded(RULE);
		const me = open.sim.fighters[0];
		expect(guarding.sim.fighters[0].hp).toBeGreaterThan(me.hp);
		// (A movie's shades: called up by the script, harmless.)
		const harmless = await shaded(undefined);
		expect(harmless.events.some((e) => e.type === "hit")).toBe(false);
	});

	it("replays exactly", async () => {
		const a = await shaded(RULE, NEUTRAL, 420);
		const b = await shaded(RULE, NEUTRAL, 420);
		expect(a.sim.hash()).toBe(b.sim.hash());
	});
});
