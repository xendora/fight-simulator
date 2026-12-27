import { afterEach, describe, expect, it } from "vitest";
import { DIFFICULTIES } from "../src/content/ai";
import { testArena } from "../src/content/arena";
import { BULLET_TIME, bulletNote, bulletSaid, bulletTicks } from "../src/content/bulletTime";
import { levelAfter } from "../src/content/levels";
import type { SimEvent } from "../src/sim/events";
import { setAction, superParts } from "../src/sim/fighter";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { type Rules, Sim } from "../src/sim/sim";
import { SlowMotion } from "../src/slowmo";

/** Bullet time (see BULLET_TIME): the player's alone, for a part of the meter, and less of it with every level. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const SLOW = makeInput(0, 0, Button.Slow);

/** The two of them, both with a full meter, in a fight where a part of it buys so many ticks. */
async function fight(ticks: number | undefined, rules: Partial<Rules> = {}): Promise<Sim> {
	const sim = await Sim.create({ arena: testArena(), rules: { ...(ticks ? { bulletTime: ticks } : {}), ...rules } });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	for (const f of sim.fighters) f.super = 1;
	return sim;
}

type Slowed = Extract<SimEvent, { type: "bulletTime" }>;
/** On for so many ticks, the first of them pressing it on those that `press` says; what came of it. */
function run(sim: Sim, ticks: number, press: (t: number) => boolean) {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([press(t) ? SLOW : NEUTRAL, NEUTRAL]);
		events.push(...sim.drainEvents());
	}
	return {
		slowed: events.filter((e): e is Slowed => e.type === "bulletTime"),
		refused: events.flatMap((e) => (e.type === "refused" ? [`${e.what} ${e.why}`] : [])),
	};
}

describe("bullet time in a fight", () => {
	it("costs a part of the meter, and lasts as many ticks as that buys", async () => {
		const sim = await fight(48);
		const { slowed } = run(sim, 80, (t) => t === 0);
		expect(slowed.map((e) => [e.who, e.on])).toEqual([
			[0, true],
			[0, false],
		]);
		expect((slowed[1]?.tick ?? 0) - (slowed[0]?.tick ?? 0)).toBe(48);
		expect(superParts(sim.fighters[0])).toBe(2);
	});

	it("held down, it's one press; and pressed again meanwhile it costs nothing more", async () => {
		const sim = await fight(48);
		expect(run(sim, 300, () => true).slowed).toHaveLength(2);
		const other = await fight(48);
		run(other, 40, (t) => t % 4 === 0);
		expect(superParts(other.fighters[0])).toBe(2);
	});

	it("rests before the next, and says so; and with no part of the meter, that", async () => {
		const sim = await fight(24);
		expect(run(sim, 24 + BULLET_TIME.rest - 10, (t) => t === 0 || t === 60).refused).toEqual(["slow resting"]);
		run(sim, 20, () => false);
		sim.fighters[0].super = 0.3;
		const none = run(sim, 5, (t) => t === 0);
		expect(none).toEqual({ slowed: [], refused: ["slow meter"] });
		expect(sim.fighters[0].super).toBeCloseTo(0.3);
	});

	it("is there while they're being hit, which is when it's wanted", async () => {
		const sim = await fight(48);
		setAction(sim.fighters[0], "hitstun", 40);
		expect(run(sim, 3, (t) => t === 0).slowed).toHaveLength(1);
		expect(sim.fighters[0].action.kind).toBe("hitstun");
	});

	it("is only ever the player's: the other one presses for nothing, and so does anybody where there's none", async () => {
		const theirs = await fight(48);
		for (let t = 0; t < 30; t++) theirs.step([NEUTRAL, t % 2 ? SLOW : NEUTRAL]);
		const none = await fight(undefined);
		for (let t = 0; t < 30; t++) none.step([t % 2 ? SLOW : NEUTRAL, NEUTRAL]);
		for (const sim of [theirs, none]) {
			expect(sim.drainEvents().filter((e) => e.type === "bulletTime" || e.type === "refused")).toEqual([]);
			expect(sim.fighters.map((f) => superParts(f))).toEqual([3, 3]);
		}
	});

	it("changes nothing else in the fight: every tick of it is as it would have been", async () => {
		const [plain, slowed] = [await fight(72), await fight(72)];
		const at = (sim: Sim) => sim.fighters.map((f) => [f.pos.x, f.pos.z, f.hp, f.action.kind, f.action.frame]);
		for (let t = 0; t < 150; t++) {
			const held = t % 30 < 3 ? Button.Punch : 0;
			plain.step([makeInput(1, 0, held), makeInput(-1, 0, held)]);
			slowed.step([makeInput(1, 0, held | (t === 5 ? Button.Slow : 0)), makeInput(-1, 0, held)]);
			expect(at(slowed)).toEqual(at(plain));
		}
	});

	it("is over with the round", async () => {
		const sim = await fight(72, { timeLimit: 40 });
		const { slowed } = run(sim, 60, (t) => t === 0);
		expect(slowed.map((e) => e.on)).toEqual([true, false]);
		expect((slowed[1]?.tick ?? 99) - (slowed[0]?.tick ?? 0)).toBeLessThan(45);
		expect(run(sim, 200, (t) => t === 150).slowed).toEqual([]);
	});
});

describe("the clock", () => {
	const TICK = 1 / 60;
	const said = (on: boolean): SimEvent => ({ type: "bulletTime", tick: 0, who: 0, on });

	it("slows by it, comes on and goes over a moment, and is as it was", () => {
		const slow = new SlowMotion();
		slow.watch([said(true)]);
		expect(slow.scale).toBe(1);
		slow.advance(TICK);
		expect(slow.scale).toBeLessThan(1);
		expect(slow.scale).toBeGreaterThan(BULLET_TIME.scale);
		for (let t = 0; t < 20; t++) slow.advance(TICK);
		expect(slow.scale).toBeCloseTo(BULLET_TIME.scale);
		slow.watch([said(false)]);
		for (let t = 0; t < 20; t++) slow.advance(TICK);
		expect(slow.scale).toBe(1);
	});

	it("a knockout still slows it as far as ever, and a new round starts at full speed", () => {
		const slow = new SlowMotion();
		slow.watch([said(true)]);
		for (let t = 0; t < 20; t++) slow.advance(TICK);
		slow.knockout(false);
		expect(slow.scale).toBeLessThan(BULLET_TIME.scale);
		slow.reset();
		expect(slow.scale).toBe(1);
	});
});

describe("how much there is", () => {
	const ticks = DIFFICULTIES.map(bulletTicks);

	it("is less with every level up to normal, and none past it", () => {
		const last = DIFFICULTIES.indexOf("normal");
		for (let i = 1; i <= last; i++) expect(ticks[i], DIFFICULTIES[i]).toBeLessThan(ticks[i - 1] as number);
		expect(ticks[last]).toBeGreaterThan(0);
		expect(ticks.slice(last + 1).every((n) => n === 0)).toBe(true);
	});

	it("the result says so as they win their way up, and that there's no more the once they go past normal", () => {
		const ends = DIFFICULTIES.map((d) => bulletSaid(d, levelAfter(d, true))?.ends ?? null);
		expect(ends).toEqual([false, false, false, false, true, null, null, null]);
		expect(bulletSaid("normal", "tough")?.head).toBe("No more bullet time");
		// (And back down, it's there again; staying where they are, there's nothing to say.)
		expect(bulletSaid("tough", "normal")?.head).toBe("Bullet time is back");
		expect(bulletSaid("fair", "mild")?.head).toBe("A little more bullet time");
		expect(bulletSaid("easy", "easy")).toBeNull();
	});

	it("and choosing a level says which it is", () => {
		expect(DIFFICULTIES.map((d) => bulletNote(d).ends)).toEqual(ticks.map((n) => n === 0));
		expect(bulletNote("normal").text).toContain("1 second ");
		expect(bulletNote("easy").text).toContain("2.5 seconds ");
	});
});
