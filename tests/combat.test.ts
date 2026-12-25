import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { DAMAGE, units } from "../src/content/damage";
import { type FighterDef, heroes } from "../src/content/fighters";
import { comboPays, MOVES, type MoveId } from "../src/content/moves";
import { PARRY_WHIFF } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const [KESTREL, , VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];

/** Two fighters (the first two heroes, unless said) facing each other along x, `gap` metres apart, settled on the ground. */
async function duel(gap = 1.2, fighters?: [FighterDef, FighterDef]): Promise<{ sim: Sim; events: SimEvent[] }> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena, fighters });
	sims.push(sim);
	const events: SimEvent[] = [];
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return { sim, events };
}

type Plan = Record<number, number>;

/**
 * Run `ticks` ticks. Each plan maps a tick to the buttons held on it;
 * `hold` maps tick ranges to buttons held throughout.
 */
function run(
	sim: Sim,
	events: SimEvent[],
	ticks: number,
	p0: Plan = {},
	p1: Plan = {},
	opts: { p0Move?: [number, number]; p1Hold?: number; p1Move?: [number, number] } = {},
): void {
	for (let t = 0; t < ticks; t++) {
		const a: InputFrame = makeInput(opts.p0Move?.[0] ?? 0, opts.p0Move?.[1] ?? 0, p0[t] ?? 0);
		const b: InputFrame = makeInput(opts.p1Move?.[0] ?? 0, opts.p1Move?.[1] ?? 0, (p1[t] ?? 0) | (opts.p1Hold ?? 0));
		sim.step([a, b]);
		events.push(...sim.drainEvents());
	}
}

/** Tap a button every `every` ticks, `count` times, starting at `from`. */
function taps(button: number, count: number, every: number, from = 0): Plan {
	const plan: Plan = {};
	for (let i = 0; i < count; i++) plan[from + i * every] = button;
	return plan;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

describe("strikes", () => {
	it("a jab in range hits, deals damage and freezes both fighters", async () => {
		const { sim, events } = await duel();
		const [, b] = sim.fighters;
		const start = b.hp;
		let froze = false;
		for (let t = 0; t < 20; t++) {
			sim.step([makeInput(0, 0, t === 0 ? Button.Punch : 0), NEUTRAL]);
			const evs = sim.drainEvents();
			events.push(...evs);
			if (evs.some((e) => e.type === "hit")) froze = sim.fighters.every((f) => f.hitStop > 0);
		}
		const hits = of(events, "hit");
		expect(hits).toHaveLength(1);
		expect(hits[0]?.move).toBe("jab");
		expect(b.hp).toBe(start - units(MOVES.jab.damage));
		expect(froze).toBe(true);
	});

	it("a jab out of range misses", async () => {
		const { sim, events } = await duel(4);
		run(sim, events, 30, { 0: Button.Punch });
		expect(of(events, "attack")).toHaveLength(1);
		expect(of(events, "hit")).toHaveLength(0);
	});

	it("punch, punch, punch, punch chains jab → cross → hook → uppercut and launches", async () => {
		const { sim, events } = await duel();
		run(sim, events, 140, taps(Button.Punch, 8, 6));
		expect(of(events, "attack").map((e) => e.move)).toEqual(["jab", "cross", "hook", "uppercut"]);
		const hits = of(events, "hit");
		expect(hits.map((h) => h.move)).toEqual(["jab", "cross", "hook", "uppercut"]);
		expect(hits.at(-1)?.launch).toBe(true);
		expect(of(events, "knockdown")).toHaveLength(1);
		// Each hit says whether it ends the string (for slow motion): only the uppercut, which nothing follows.
		expect(MOVES.uppercut.cancels ?? []).toEqual([]);
		expect(hits.map((h) => h.ender)).toEqual([false, false, false, true]);
	});

	it("every hit in a combo does its full damage, and the combo then pays its bonus", async () => {
		const { sim, events } = await duel();
		const [, b] = sim.fighters;
		run(sim, events, 140, taps(Button.Punch, 8, 6));
		const hits = of(events, "hit");
		expect(hits.map((h) => h.damage)).toEqual(
			["jab", "cross", "hook", "uppercut"].map((m) => units(MOVES[m as MoveId].damage)),
		);
		expect(hits[3]?.combo).toBe(4);
		const total = hits.reduce((sum, h) => sum + h.damage, 0);
		const end = of(events, "comboEnd");
		expect(end).toHaveLength(1);
		expect(end[0]?.hits).toBe(4);
		expect(end[0]?.bonus).toBe(Math.round(total * (comboPays("jab") - 1)));
		expect(b.def.maxHp - b.hp).toBe(Math.round(total * comboPays("jab")));
	});

	it("kung fu: punch, punch, kick, kick becomes Tiger Palm into Whirlwind Kick", async () => {
		const { sim, events } = await duel();
		run(sim, events, 160, { 0: Button.Punch, 8: Button.Punch, 20: Button.Kick, 36: Button.Kick });
		const attacks = of(events, "attack");
		expect(attacks.map((e) => e.move)).toEqual(["jab", "cross", "tigerPalm", "whirlwindKick"]);
		expect(attacks.filter((e) => e.technique).map((e) => e.technique)).toEqual(["Tiger Palm", "Whirlwind Kick"]);
	});

	it("kick, kick, punch becomes Rising Dragon", async () => {
		const { sim, events } = await duel();
		run(sim, events, 160, { 0: Button.Kick, 12: Button.Kick, 28: Button.Punch });
		expect(of(events, "attack").map((e) => e.move)).toEqual(["frontKick", "roundhouse", "risingDragon"]);
	});

	it("Vesper's back + kick sweeps them off their feet; down there, only one strike for the floor reaches them", async () => {
		const { sim, events } = await duel(1.2, [VESPER, KESTREL]);
		const [me, them] = sim.fighters;
		// Fighter 0 stands at −x, so "back" is −x.
		run(sim, events, 2, { 0: Button.Kick }, {}, { p0Move: [-1, 0] });
		for (let t = 0; t < 60 && (them.action.kind !== "knockdown" || me.action.kind !== "free"); t++) run(sim, events, 1);
		expect(of(events, "attack")[0]?.move).toBe("sweep");
		expect(of(events, "knockdown")).toHaveLength(1);
		expect(them.action.kind).toBe("knockdown");
		// Punch beside them lying there is the Gavel (see clinch.test.ts), and it lands, once.
		let hp = them.hp;
		run(sim, events, 40, { 0: Button.Punch });
		expect(of(events, "attack").map((e) => e.move)).toEqual(["sweep", "gavel"]);
		expect(them.hp).toBeLessThan(hp);
		expect(them.action.kind).toBe("knockdown");
		// After it, Punch is the jab again, which can't touch them while they're down.
		hp = them.hp;
		run(sim, events, 30, { 0: Button.Punch });
		expect(of(events, "attack").map((e) => e.move)).toEqual(["sweep", "gavel", "jab"]);
		expect(them.hp).toBe(hp);
	});

	it("kick in the air is a flying kick", async () => {
		const { sim, events } = await duel(4);
		run(sim, events, 10, { 0: Button.Jump, 1: Button.Jump, 2: Button.Jump });
		run(sim, events, 40, { 0: Button.Kick });
		expect(of(events, "attack")[0]?.move).toBe("flyingKick");
	});
});

describe("defence", () => {
	it("holding block takes only chip damage", async () => {
		const { sim, events } = await duel();
		const [, b] = sim.fighters;
		const start = b.hp;
		run(sim, events, 30, { 20: Button.Punch }, {}, { p1Hold: Button.Block });
		expect(of(events, "block")).toHaveLength(1);
		expect(of(events, "hit")).toHaveLength(0);
		expect(b.hp).toBe(start - Math.round(units(MOVES.jab.damage) * DAMAGE.chip));
	});

	it("pressing block just before a strike lands parries it, and leaves whoever threw it open", async () => {
		const { sim, events } = await duel();
		const [a, b] = sim.fighters;
		const start = b.hp;
		const p1: Plan = {};
		for (let t = 2; t < 30; t++) p1[t] = Button.Block;
		run(sim, events, 12, { 0: Button.Punch }, p1);
		expect(of(events, "parry")).toHaveLength(1);
		expect(b.hp).toBe(start);
		expect(a.action.kind).toBe("deflected");
	});

	it("a missed parry leaves the defender open to a counter hit", async () => {
		const { sim, events } = await duel();
		run(sim, events, 20, { 6: Button.Punch }, { 0: Button.Block, 1: Button.Block });
		expect(of(events, "parryWhiff")).toHaveLength(1);
		const hit = of(events, "hit")[0];
		expect(hit?.counter).toBe(true);
		expect(hit?.damage).toBe(Math.round(units(MOVES.jab.damage) * DAMAGE.counter));
		expect(PARRY_WHIFF).toBeGreaterThan(MOVES.jab.startup);
	});

	it("a dodge passes through a strike untouched", async () => {
		const { sim, events } = await duel(1);
		// Dodge straight into the attacker the tick after they start a jab.
		run(sim, events, 30, { 0: Button.Punch }, { 1: Button.Dodge }, { p1Move: [-1, 0] });
		expect(of(events, "dodge")).toHaveLength(1);
		expect(of(events, "hit")).toHaveLength(0);
	});
});

describe("health and KO", () => {
	it("a blow that empties health knocks out the victim and ends the fight", async () => {
		const { sim, events } = await duel();
		sim.fighters[1].hp = 20;
		run(sim, events, 90, { 0: Button.Punch });
		expect(of(events, "ko")).toEqual([expect.objectContaining({ victim: 1, winner: 0 })]);
		expect(sim.winner).toBe(0);
		expect(sim.fighters[1].hp).toBe(0);
		expect(sim.fighters[1].action.kind).toBe("ko");
	});

	it("training mode refills health after a pause", async () => {
		const arena = testArena();
		arena.spawns = [
			{ x: -0.6, y: 0, z: 0 },
			{ x: 0.6, y: 0, z: 0 },
		];
		const sim = await Sim.create({ arena, rules: { refillHealth: true } });
		sims.push(sim);
		const events: SimEvent[] = [];
		run(sim, events, 10);
		run(sim, events, 20, { 0: Button.Punch });
		expect(sim.fighters[1].hp).toBeLessThan(sim.fighters[1].def.maxHp);
		run(sim, events, 120);
		expect(sim.fighters[1].hp).toBe(sim.fighters[1].def.maxHp);
	});
});
