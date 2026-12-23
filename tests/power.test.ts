import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { units } from "../src/content/damage";
import { type FighterDef, heroes } from "../src/content/fighters";
import { MOVES } from "../src/content/moves";
import { CHARGE, STOMP } from "../src/content/power";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { stompPower } from "../src/sim/stomp";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const [KESTREL, , VESPER] = heroes() as [FighterDef, FighterDef, FighterDef];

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

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

type Script = (t: number) => InputFrame;

function run(sim: Sim, ticks: number, p1: Script, p2: Script = () => NEUTRAL): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), p2(t)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

/** Hold a button for `ticks` ticks from tick 0. */
const holdFor =
	(button: number, ticks: number, x = 0): Script =>
	(t) =>
		t < ticks ? makeInput(x, 0, button) : NEUTRAL;
const blocking: Script = () => makeInput(0, 0, Button.Block);

describe("charge attacks", () => {
	it("a tap is a normal strike", async () => {
		const sim = await duel();
		const events = run(sim, 60, holdFor(Button.Punch, 1));
		expect(of(events, "chargeStart")).toHaveLength(0);
		expect(of(events, "hit")[0]?.damage).toBe(units(MOVES.jab.damage));
	});

	it("a short hold is still a normal strike, a moment later", async () => {
		const sim = await duel();
		const events = run(sim, 60, holdFor(Button.Punch, MOVES.jab.startup + CHARGE.min - 3));
		expect(of(events, "chargeRelease")).toHaveLength(0);
		expect(of(events, "hit")[0]?.damage).toBe(units(MOVES.jab.damage));
	});

	it("holding charges it: more damage the longer it's held", async () => {
		const damageAfter = async (held: number) => {
			const sim = await duel();
			return of(run(sim, 140, holdFor(Button.Punch, held)), "hit")[0]?.damage ?? 0;
		};
		const half = await damageAfter(MOVES.jab.startup + (CHARGE.min + CHARGE.max) / 2);
		const full = await damageAfter(MOVES.jab.startup + CHARGE.max + 10);
		// A straight line from 1× to 2× with the hold.
		// (Charging starts on the last frame of the wind-up, so it counts one frame more than the hold past the startup.)
		const halfPower = ((CHARGE.min + CHARGE.max) / 2 + 1) / CHARGE.max;
		expect(half).toBe(Math.round(units(MOVES.jab.damage) * (1 + halfPower)));
		expect(full).toBe(units(MOVES.jab.damage) * 2);
		expect(full).toBeGreaterThan(half);
	});

	it("fires by itself at full power", async () => {
		const sim = await duel();
		const events = run(sim, 160, holdFor(Button.Punch, 160));
		expect(of(events, "chargeRelease").map((e) => e.power)).toEqual([1]);
		expect(of(events, "hit")).toHaveLength(1);
	});

	it("a full charge breaks a guard and knocks them down", async () => {
		const sim = await duel();
		const events = run(sim, 160, holdFor(Button.Kick, 120), blocking);
		expect(of(events, "guardBreak")).toHaveLength(1);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["frontKick"]);
		expect(of(events, "knockdown").map((e) => e.who)).toEqual([1]);
	});

	it("a partial charge is still blocked", async () => {
		const sim = await duel();
		const events = run(sim, 120, holdFor(Button.Kick, MOVES.frontKick.startup + CHARGE.min + 8), blocking);
		expect(of(events, "guardBreak")).toHaveLength(0);
		expect(of(events, "block")).toHaveLength(1);
		expect(of(events, "hit")).toHaveLength(0);
	});

	it("can be parried on release", async () => {
		const sim = await duel();
		const [me, them] = sim.fighters;
		let pressAt = -1;
		const p2: Script = (t) => {
			// Tap block as the charged strike is let go.
			if (pressAt < 0 && me.action.power !== undefined) pressAt = t;
			return pressAt >= 0 && t - pressAt < 6 ? makeInput(0, 0, Button.Block) : NEUTRAL;
		};
		const events = run(sim, 160, holdFor(Button.Punch, 120), p2);
		expect(of(events, "parry")).toHaveLength(1);
		expect(me.action.kind === "stunned" || of(events, "parry").length === 1).toBe(true);
		expect(them.hp).toBe(them.def.maxHp);
	});

	it("can walk while holding a charge, at half speed, and it keeps charging", async () => {
		const sim = await duel(4);
		const [me] = sim.fighters;
		const x0 = me.pos.x;
		// Hold punch with the stick back (away), so it's a backfist charge walked backward.
		run(sim, 40, (t) => (t === 0 ? makeInput(0, 0, Button.Punch) : makeInput(-1, 0, Button.Punch)));
		expect(me.action.charging).toBe(true);
		const moved = x0 - me.pos.x;
		expect(moved).toBeGreaterThan(1);
		expect(moved).toBeLessThan(me.def.runSpeed * CHARGE.moveSpeed * (40 / 60) + 0.1);
		expect(me.jumps).toBe(0);
	});

	it("getting hit while charging loses the charge", async () => {
		const sim = await duel();
		const [me] = sim.fighters;
		const events = run(sim, 100, holdFor(Button.Punch, 100), (t) =>
			t === 20 ? makeInput(0, 0, Button.Punch) : NEUTRAL,
		);
		expect(of(events, "hit").map((h) => [h.attacker, h.move, h.counter])).toEqual([[1, "jab", true]]);
		expect(of(events, "chargeRelease")).toHaveLength(0);
		expect(me.action.charge ?? 0).toBe(0);
	});

	it("only ground starters charge, not follow-ups", async () => {
		const sim = await duel();
		// Tap jab, then hold for the cross: the cross comes out normally.
		const p1: Script = (t) =>
			t === 0 ? makeInput(0, 0, Button.Punch) : t >= 12 && t < 80 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
		const events = run(sim, 100, p1);
		expect(
			of(events, "attack")
				.map((e) => e.move)
				.slice(0, 2),
		).toEqual(["jab", "cross"]);
		expect(of(events, "chargeStart")).toHaveLength(0);
	});
});

/** Ticks spent crouched charging the jump in these tests: a 3.2 m jump. */
const CROUCH = 48;

/**
 * Charge a jump (CROUCH ticks), leap, then press dodge `at` ticks after take-off
 * and hold it `hold` ticks. Drift with stick x between take-off and the stomp.
 */
const jumpStomp =
	(at: number, x = 0, hold = 1, crouch = CROUCH): Script =>
	(t) => {
		const k = t - crouch;
		let buttons = t < crouch ? Button.Jump : 0;
		if (k >= at && k < at + hold) buttons |= Button.Dodge;
		return makeInput(k >= 0 && k < at ? x : 0, 0, buttons);
	};

describe("stomp", () => {
	it("in the air, dodge stomps: hang, plunge, shockwave", async () => {
		const sim = await duel(2.2);
		const [me, them] = sim.fighters;
		let hungFor = 0;
		const events: SimEvent[] = [];
		const p1 = jumpStomp(20);
		for (let t = 0; t < 170; t++) {
			sim.step([p1(t), NEUTRAL]);
			events.push(...sim.drainEvents());
			if (me.action.kind === "stomp" && me.vel.y === 0) hungFor++;
		}
		expect(of(events, "stomp")).toHaveLength(1);
		expect(hungFor).toBeGreaterThanOrEqual(STOMP.hang - 1);
		const impact = of(events, "stompImpact")[0];
		// A 3.2 m jump: a fair share of the fall's part of the power.
		expect(impact?.power).toBeGreaterThan(0.15);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["stomp"]);
		expect(of(events, "knockdown").map((e) => e.who)).toEqual([1]);
		expect(them.hp).toBeLessThan(them.def.maxHp);
	});

	it("the higher the fall, the bigger the shockwave", async () => {
		const impactOf = async (at: number, crouch: number) => {
			const sim = await duel(2.2);
			const events = run(sim, 320, jumpStomp(at, 0, 1, crouch));
			return { impact: of(events, "stompImpact")[0], damage: of(events, "hit")[0]?.damage ?? 0 };
		};
		// A little hop against the highest jump (two seconds crouched), stomping near the top of each.
		const low = await impactOf(4, 10);
		const high = await impactOf(40, 120);
		expect(high.impact?.radius).toBeGreaterThan((low.impact?.radius ?? 0) + 1);
		expect(high.damage).toBeGreaterThan(low.damage);
	});

	it("doesn't reach someone outside the shockwave", async () => {
		const sim = await duel(8);
		const [, them] = sim.fighters;
		const events = run(sim, 170, jumpStomp(22));
		expect(of(events, "stompImpact")).toHaveLength(1);
		expect(of(events, "hit")).toHaveLength(0);
		expect(them.hp).toBe(them.def.maxHp);
	});

	it("landing on top of someone flattens them", async () => {
		const sim = await duel(2.4);
		const [, them] = sim.fighters;
		const startX = them.pos.x;
		// Drift over to them on the way up, then stomp.
		const events = run(sim, 130, jumpStomp(22, 1));
		expect(of(events, "hit")[0]?.damage).toBeGreaterThan(units(STOMP.damage[0]));
		expect(of(events, "knockdown").map((e) => e.who)).toEqual([1]);
		// Flattened where they stood, not flung.
		expect(Math.abs(them.pos.x - startX)).toBeLessThan(0.5);
	});

	it("a weak stomp is blocked; a strong one breaks the guard", async () => {
		const weak = await duel(2.2);
		const w = run(weak, 170, jumpStomp(3), blocking);
		expect(of(w, "block")).toHaveLength(1);
		expect(of(w, "hit")).toHaveLength(0);

		const strong = await duel(2.2);
		// A big fall: start the stomper well above a normal jump.
		const [me] = strong.fighters;
		me.pos.y += 7;
		me.grounded = false;
		// Hold the stomp for its full time as well.
		const s = run(
			strong,
			200,
			(t) => (t >= 2 && t < 2 + STOMP.holdMax ? makeInput(0, 0, Button.Dodge) : NEUTRAL),
			blocking,
		);
		expect(of(s, "stompImpact")[0]?.power).toBeGreaterThanOrEqual(STOMP.guardBreak);
		expect(of(s, "guardBreak")).toHaveLength(1);
		expect(of(s, "hit")).toHaveLength(1);
	});

	it("leaves the stomper open afterwards", async () => {
		const sim = await duel(2.2);
		const [me] = sim.fighters;
		const events = run(sim, 110, jumpStomp(20));
		expect(of(events, "stompImpact")).toHaveLength(1);
		expect(me.action.kind === "stompLand" || me.action.kind === "free").toBe(true);
		const sim2 = await duel(2.2);
		let landedAt = -1;
		const [me2] = sim2.fighters;
		for (let t = 0; t < 130 && landedAt < 0; t++) {
			sim2.step([jumpStomp(20)(t), NEUTRAL]);
			if (me2.action.kind === "stompLand") landedAt = t;
		}
		expect(me2.action.duration).toBeGreaterThanOrEqual(STOMP.recovery[0]);
	});

	it("holding dodge longer makes a stronger stomp from the same height", async () => {
		const powerAfter = async (hold: number) => {
			const sim = await duel(2.2);
			const events = run(sim, 260, jumpStomp(20, 0, hold));
			return { impact: of(events, "stompImpact")[0], damage: of(events, "hit")[0]?.damage ?? 0 };
		};
		const tap = await powerAfter(1);
		const half = await powerAfter(STOMP.holdMax / 2);
		const full = await powerAfter(STOMP.holdMax + 20);
		expect(half.impact?.power).toBeGreaterThan((tap.impact?.power ?? 0) + 0.1);
		expect(full.impact?.power).toBeCloseTo((tap.impact?.power ?? 0) + STOMP.fromHold, 1);
		expect(full.damage).toBeGreaterThan(tap.damage);
	});

	it("hangs in the air while dodge is held, then plunges", async () => {
		const sim = await duel(4);
		const [me] = sim.fighters;
		let hang = 0;
		const p1 = jumpStomp(20, 0, 40);
		for (let t = 0; t < 200; t++) {
			sim.step([p1(t), NEUTRAL]);
			if (me.action.kind === "stomp" && !me.action.plunging) hang++;
		}
		expect(hang).toBeGreaterThanOrEqual(40);
		expect(hang).toBeLessThan(45);
	});

	it("power: the fall gives most of it, the hold the rest", () => {
		expect(stompPower(STOMP.fullFall, STOMP.holdMax)).toBeCloseTo(1);
		expect(stompPower(STOMP.minFall, 0)).toBe(0);
		expect(stompPower(STOMP.fullFall, 0)).toBeCloseTo(STOMP.fromFall);
		expect(stompPower(STOMP.minFall, STOMP.holdMax)).toBeCloseTo(STOMP.fromHold);
	});

	it("only works in the air: on the ground dodge is still a dodge", async () => {
		const sim = await duel();
		const events = run(sim, 30, holdFor(Button.Dodge, 1));
		expect(of(events, "dodge")).toHaveLength(1);
		expect(of(events, "stomp")).toHaveLength(0);
	});

	it("stays deterministic", async () => {
		const play = async () => {
			const sim = await duel(2.2);
			run(sim, 250, (t) => (t < 110 ? jumpStomp(20, 0, 30)(t) : t < 190 ? makeInput(0, 0, Button.Kick) : NEUTRAL));
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});

describe("training dummy power moves", () => {
	it("attack mode charges, breaks guards and stomps", async () => {
		const { TrainingDummy } = await import("../src/sim/ai/trainingDummy");
		// (Three of them, so it doesn't hang on one lucky seed.)
		const events: SimEvent[] = [];
		for (const seed of [11, 12, 22]) {
			const sim = await duel(3);
			const dummy = new TrainingDummy(seed);
			dummy.mode = "attack";
			const [me, them] = sim.fighters;
			for (let t = 0; t < 60 * 90; t++) {
				// Block half the time; wander back out now and then so it has room to jump in.
				const phase = Math.floor(t / 240) % 3;
				const dx = them.pos.x - me.pos.x;
				const p1 =
					phase === 0 ? makeInput(0, 0, Button.Block) : phase === 1 ? makeInput(-Math.sign(dx), 0, 0) : NEUTRAL;
				sim.step([p1, dummy.think(them, me)]);
				events.push(...sim.drainEvents());
				me.hp = me.def.maxHp;
			}
		}
		expect(of(events, "chargeRelease").filter((e) => e.who === 1).length).toBeGreaterThan(2);
		expect(of(events, "guardBreak").filter((e) => e.attacker === 1).length).toBeGreaterThan(0);
		expect(of(events, "stompImpact").filter((e) => e.who === 1).length).toBeGreaterThan(1);
		expect(of(events, "hit").filter((e) => e.attacker === 1 && e.move === "stomp").length).toBeGreaterThan(0);
	});

	it("parry mode parries a charged strike as it's let go", async () => {
		const { TrainingDummy } = await import("../src/sim/ai/trainingDummy");
		const sim = await duel();
		const dummy = new TrainingDummy(2);
		dummy.mode = "parry";
		const [me, them] = sim.fighters;
		const events: SimEvent[] = [];
		for (let t = 0; t < 140; t++) {
			sim.step([t < 120 ? makeInput(0, 0, Button.Punch) : NEUTRAL, dummy.think(them, me)]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "chargeRelease")).toHaveLength(1);
		expect(of(events, "parry")).toHaveLength(1);
	});
});

describe("stomp damage", () => {
	/** Knock them down with Vesper's sweep, then charge a jump and stomp on them where they lie. */
	async function stompOnDowned(victimHp?: number): Promise<{ sim: Sim; events: SimEvent[] }> {
		const sim = await duel(1.0, [VESPER, KESTREL]);
		const [me, them] = sim.fighters;
		const events: SimEvent[] = [];
		// Sweep (back + kick) knocks them down.
		for (let t = 0; t < 30 && them.action.kind !== "knockdown"; t++) {
			sim.step([t === 0 ? makeInput(-1, 0, Button.Kick) : NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		if (victimHp !== undefined) them.hp = victimHp;
		// Once the sweep has recovered: a small hop straight up (they're right by us), and stomp on the way up.
		let jumpFrom = -1;
		let airborneAt = -1;
		for (let t = 0; t < 120; t++) {
			if (jumpFrom < 0 && me.action.kind === "free") jumpFrom = t;
			if (airborneAt < 0 && !me.grounded) airborneAt = t;
			let b = jumpFrom >= 0 && t < jumpFrom + 6 ? Button.Jump : 0;
			if (airborneAt >= 0 && t === airborneAt + 2) b |= Button.Dodge;
			sim.step([makeInput(0, 0, b), NEUTRAL]);
			events.push(...sim.drainEvents());
			if (me.action.kind === "stompLand") break;
		}
		for (let t = 0; t < 5; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		return { sim, events };
	}

	it("hurts someone lying on the floor (once), and they stay down", async () => {
		const { sim, events } = await stompOnDowned();
		const [, them] = sim.fighters;
		expect(of(events, "knockdown").length).toBeGreaterThanOrEqual(1);
		const stompHits = of(events, "hit").filter((h) => h.move === "stomp");
		expect(stompHits).toHaveLength(1);
		expect(stompHits[0]?.damage).toBeGreaterThan(0);
		expect(them.action.kind).toBe("knockdown");
		expect(them.action.floorPunished).toBe(true);
	});

	it("can KO", async () => {
		const { sim, events } = await stompOnDowned(5);
		const [, them] = sim.fighters;
		expect(of(events, "ko")).toHaveLength(1);
		expect(them.koed).toBe(true);
		expect(sim.winner).toBe(0);
	});

	it("the biggest stomp hits as hard as a fully charged Whirlwind Kick", () => {
		expect(units(STOMP.damage[1])).toBe(units(MOVES.whirlwindKick.damage) * 2);
	});
});
