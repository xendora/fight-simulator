import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { type FighterDef, heroes } from "../src/content/fighters";
import { DASH, FLOW } from "../src/content/flow";
import { MOVES, totalFrames } from "../src/content/moves";
import { KNOCKDOWN } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const [KESTREL, BASALT, VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];

/** Two fighters (the first two heroes, unless said) facing each other, `gap` metres apart, settled on the ground. */
async function duel(gap = 1.2, fighters?: [FighterDef, FighterDef]): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena, fighters });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

type Script = (t: number, sim: Sim) => InputFrame;

function run(sim: Sim, ticks: number, p1: Script, each?: (t: number) => void): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t, sim), NEUTRAL]);
		events.push(...sim.drainEvents());
		each?.(t);
	}
	return events;
}

const press =
	(at: Record<number, number>): Script =>
	(t) =>
		at[t] ? makeInput(0, 0, at[t] as number) : NEUTRAL;
const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** The tick (counted from the press) on which player 1 is first free again after starting a strike. */
function freeAfter(sim: Sim, events: SimEvent[], script: Script, ticks = 80): number {
	let started = false;
	let free = -1;
	events.push(
		...run(sim, ticks, script, (t) => {
			const k = sim.fighters[0].action.kind;
			if (k === "attack") started = true;
			else if (started && free < 0 && k === "free") free = t;
		}),
	);
	return free;
}

describe("combat flow", () => {
	it("a strike that hits frees its fighter well before one that misses", async () => {
		const kick = MOVES.frontKick;
		const hit: SimEvent[] = [];
		const onHit = freeAfter(await duel(1.2), hit, press({ 0: Button.Kick }));
		expect(of(hit, "hit")).toHaveLength(1);
		const miss: SimEvent[] = [];
		const onMiss = freeAfter(await duel(8), miss, press({ 0: Button.Kick }));
		expect(of(miss, "hit")).toHaveLength(0);
		// A miss plays out in full; a hit skips most of the recovery (but still freezes for the hit-stop).
		expect(onMiss).toBeGreaterThanOrEqual(totalFrames(kick));
		const saved = Math.floor(kick.recovery * (1 - FLOW.recoverOnHit));
		expect(onHit).toBeLessThanOrEqual(totalFrames(kick) + kick.hitStop - saved + 2);
		expect(onHit).toBeLessThan(onMiss + kick.hitStop - 4);
	});

	it("after a hit, a different strike can follow at once, but not the same one again", async () => {
		// Vesper's side kick (toward + kick), then another strike asked for as it recovers.
		const kick = MOVES.sideKick;
		const whole = totalFrames(kick) + kick.hitStop;
		const sideKick = makeInput(1, 0, Button.Kick);
		const starts = (events: SimEvent[]) => of(events, "attack").filter((e) => e.who === 0);
		const gap = (events: SimEvent[]) => (starts(events)[1]?.tick ?? 999) - (starts(events)[0]?.tick ?? 0);

		// A jab: it starts before the kick would have ended.
		const a = await duel(1.4, [VESPER, KESTREL]);
		const mixed = run(a, 70, (t) => (t === 0 ? sideKick : t === 28 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		expect(of(mixed, "hit")).toHaveLength(1);
		expect(starts(mixed).map((e) => e.move)).toEqual(["sideKick", "jab"]);
		expect(gap(mixed)).toBeLessThan(whole - 3);

		// The side kick again: held back until the first would have run its course.
		const b = await duel(1.4, [VESPER, KESTREL]);
		const same = run(b, 70, (t) => (t === 0 || t === 36 ? sideKick : NEUTRAL));
		expect(starts(same).map((e) => e.move)).toEqual(["sideKick", "sideKick"]);
		expect(gap(same)).toBeGreaterThanOrEqual(whole);
	});

	it("a dodge cuts recovery short: at once after a hit, only late after a miss", async () => {
		const kick = MOVES.frontKick;
		const dodgeAt = (events: SimEvent[]) =>
			(of(events, "dodge")[0]?.tick ?? 999) - (of(events, "attack")[0]?.tick ?? 0);
		// Dodge pressed as the kick lands.
		const hit = run(await duel(1.2), 60, press({ 0: Button.Kick, 14: Button.Dodge }));
		expect(of(hit, "hit")).toHaveLength(1);
		expect(dodgeAt(hit)).toBeLessThanOrEqual(kick.startup + kick.active + kick.hitStop + 2);
		// The same press on a miss: the dodge waits until most of the recovery has run.
		const miss = run(await duel(8), 60, press({ 0: Button.Kick, 14: Button.Dodge }));
		const earliest = kick.startup + kick.active + Math.ceil(kick.recovery * FLOW.dodgeOutOnMiss);
		expect(dodgeAt(miss)).toBeGreaterThanOrEqual(earliest);
		expect(dodgeAt(miss)).toBeLessThan(totalFrames(kick));
	});

	it("a strike comes straight out of the end of a dodge", async () => {
		// (From near enough for a dodge to get there by itself: from further off, let go of, it's a dash. See dash.test.ts.)
		const sim = await duel(DASH.from - 0.2);
		const toward = (t: number) =>
			t === 0 ? makeInput(1, 0, Button.Dodge) : t === 8 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
		const events = run(sim, 40, toward);
		const dodge = of(events, "dodge")[0]?.tick ?? 0;
		const strike = of(events, "attack")[0]?.tick ?? 999;
		expect(strike - dodge).toBeGreaterThanOrEqual(FLOW.dashAttackFrom);
		expect(strike - dodge).toBeLessThan(20);
	});

	it("a strike started a little out of reach steps in and lands; from too far it doesn't lunge after them", async () => {
		// A jab's own step covers a quarter of a metre: from 1.9 m it would fall short.
		const near = await duel(1.9);
		const events = run(near, 30, press({ 0: Button.Punch }));
		expect(of(events, "hit")).toHaveLength(1);

		const far = await duel(4.5);
		const before = far.fighters[0].pos.x;
		const missed = run(far, 30, press({ 0: Button.Punch }));
		expect(of(missed, "hit")).toHaveLength(0);
		// Just the jab's usual small step.
		expect(far.fighters[0].pos.x - before).toBeLessThan(0.5);
	});

	it("stepping in never makes a strike slower than its own lunge", async () => {
		// Basalt's rushing elbow already covers this gap: it goes at its full speed, not just fast enough to arrive.
		const sim = await duel(1.6, [BASALT, KESTREL]);
		const before = sim.fighters[0].pos.x;
		let fastest = 0;
		run(
			sim,
			12,
			(t) => (t === 0 ? makeInput(1, 0, Button.Punch) : NEUTRAL),
			() => {
				fastest = Math.max(fastest, sim.fighters[0].vel.x);
			},
		);
		expect(sim.fighters[0].action.move).toBe("rushElbow");
		expect(fastest).toBeGreaterThanOrEqual((MOVES.rushElbow.lunge?.speed ?? 0) - 0.01);
		expect(sim.fighters[0].pos.x).toBeGreaterThan(before);
	});

	it("hits later in a combo stun for less, down to a floor", async () => {
		// Jab, cross, hook: each hit's stun as it lands.
		const sim = await duel(1.2);
		const stuns: number[] = [];
		let seen = 0;
		const events = run(
			sim,
			70,
			(t) => (t % 6 === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL),
			() => {
				const hits = sim.fighters[1].comboHits;
				if (hits > seen && sim.fighters[1].action.kind === "hitstun") stuns.push(sim.fighters[1].action.duration);
				seen = hits;
			},
		);
		expect(
			of(events, "hit")
				.slice(0, 3)
				.map((e) => e.move),
		).toEqual(["jab", "cross", "hook"]);
		const worn = (frames: number, hitsBefore: number) =>
			Math.round(frames * Math.max(FLOW.comboFloor, 1 - FLOW.comboDecay * hitsBefore));
		expect(stuns.slice(0, 3)).toEqual([
			worn(MOVES.jab.hitstun, 0),
			worn(MOVES.cross.hitstun, 1),
			worn(MOVES.hook.hitstun, 2),
		]);
		expect(worn(MOVES.jab.hitstun, 40)).toBe(Math.round(MOVES.jab.hitstun * FLOW.comboFloor));
	});

	it("and so do hits just after a combo, until they've had a breath", async () => {
		// A jab, time to recover from it, and another: how long each stuns them.
		const jabs = async (apart: number) => {
			const sim = await duel(1.2);
			const [me, them] = sim.fighters;
			const stuns: number[] = [];
			let free = false;
			let action = them.action;
			run(
				sim,
				apart + 30,
				(t) => (t === 0 || t === apart ? makeInput(0, 0, Button.Punch) : NEUTRAL),
				() => {
					if (them.action !== action && them.action.kind === "hitstun") stuns.push(them.action.duration);
					action = them.action;
					// (Kept in reach: each jab knocks them back a little.)
					if (them.action.kind === "free") them.pos.x = me.pos.x + 1.2;
					if (stuns.length === 1 && them.action.kind === "free") free = true;
				},
			);
			expect(free, "they got out of the first before the second landed").toBe(true);
			return stuns;
		};
		const full = MOVES.jab.hitstun;
		const soon = Math.round(full * (1 - FLOW.comboDecay));
		// Out of it, and hit again straight away: it's no new combo to them.
		expect(await jabs(FLOW.breath - 6)).toEqual([full, soon]);
		// With a breath between, it starts again.
		expect(await jabs(FLOW.breath + 6)).toEqual([full, full]);
		expect(soon).toBeLessThan(full);
	});

	it("a knocked-down fighter gets up at once on a press, and lies the full time without one", async () => {
		const upAfter = async (script: (t: number) => InputFrame) => {
			const sim = await duel(6);
			setAction(sim.fighters[0], "knockdown", KNOCKDOWN);
			let up = -1;
			for (let t = 0; t < 80 && up < 0; t++) {
				sim.step([script(t), NEUTRAL]);
				if (sim.fighters[0].action.kind === "getup") up = t;
			}
			return up;
		};
		const waited = await upAfter(() => NEUTRAL);
		const early = await upAfter((t) => (t === 1 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		const asked = await upAfter((t) => (t === 20 ? makeInput(0, 0, Button.Dodge) : NEUTRAL));
		expect(waited).toBeGreaterThanOrEqual(KNOCKDOWN - 1);
		// Pressed early, the press is remembered until the moment comes.
		expect(early).toBeLessThanOrEqual(FLOW.quickRise + 1);
		expect(asked).toBeLessThanOrEqual(21);
	});

	it("getting up at once can't slip out between Hailfall's elbows: each lands before a quick rise could", () => {
		// (Each elbow lays them in a fresh knockdown; see clinch.test.ts for it played against someone pressing to rise.)
		expect(MOVES.hailfall.hitEvery ?? 0).toBeLessThan(FLOW.quickRise);
	});
});
