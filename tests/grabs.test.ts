import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { units } from "../src/content/damage";
import { FINISHES, GRAB } from "../src/content/grabs";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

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

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

type Script = (t: number, sim: Sim) => InputFrame;
const tap =
	(at: number, button: number): Script =>
	(t) =>
		t === at ? makeInput(0, 0, button) : NEUTRAL;
const hold =
	(button: number): Script =>
	() =>
		makeInput(0, 0, button);
const idle: Script = () => NEUTRAL;
const both =
	(...scripts: Script[]): Script =>
	(t, sim) => {
		let buttons = 0;
		for (const s of scripts) buttons |= s(t, sim).buttons;
		return makeInput(0, 0, buttons);
	};

function run(sim: Sim, ticks: number, p1: Script, p2: Script = idle): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t, sim), p2(t, sim)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

describe("grabs", () => {
	it("grab then Punch hip-throws them over to land behind the grabber", async () => {
		const sim = await duel();
		const [me, them] = sim.fighters;
		const meX = me.pos.x;
		const events = run(sim, 120, both(tap(0, Button.Grab), tap(14, Button.Punch)));
		expect(of(events, "grabbed")).toHaveLength(1);
		expect(of(events, "finish").map((e) => e.finish)).toEqual(["throw"]);
		const hits = of(events, "hit");
		expect(hits.map((h) => h.move)).toEqual(["throw"]);
		expect(them.hp).toBe(them.def.maxHp - (hits[0]?.damage ?? 0));
		expect(of(events, "knockdown").map((e) => e.who)).toEqual([1]);
		// They started in front (+x) and end up on the far side, behind where the grabber stood.
		expect(them.pos.x).toBeLessThan(meX - 1);
		expect(me.action.kind).toBe("free");
	});

	it("the throw hurts when they hit the floor, not when let go", async () => {
		const sim = await duel();
		const [, them] = sim.fighters;
		let hitWhile = "";
		const p1 = both(tap(0, Button.Grab), tap(14, Button.Punch));
		for (let t = 0; t < 120 && !hitWhile; t++) {
			const wasAirborne = !them.grounded;
			sim.step([p1(t, sim), NEUTRAL]);
			if (sim.drainEvents().some((e) => e.type === "hit")) hitWhile = wasAirborne ? "landing" : "other";
		}
		expect(hitWhile).toBe("landing");
		expect(them.action.kind).toBe("knockdown");
	});

	it("the thrown fighter's path has no jumps from hold to landing", async () => {
		const sim = await duel();
		const [, them] = sim.fighters;
		const p1 = both(tap(0, Button.Grab), tap(14, Button.Punch));
		let last = { ...them.pos };
		let biggest = 0;
		for (let t = 0; t < 120; t++) {
			sim.step([p1(t, sim), NEUTRAL]);
			sim.drainEvents();
			biggest = Math.max(biggest, Math.hypot(them.pos.x - last.x, them.pos.z - last.z));
			last = { ...them.pos };
		}
		// Never faster than about 9 m/s across the ground.
		expect(biggest).toBeLessThan(0.15);
	});

	it("grab then Kick slams the opponent down where they stand", async () => {
		const sim = await duel();
		const [, them] = sim.fighters;
		const startX = them.pos.x;
		let downAt = -1;
		const events: SimEvent[] = [];
		const p1 = both(tap(0, Button.Grab), tap(14, Button.Kick));
		for (let t = 0; t < 90; t++) {
			sim.step([p1(t, sim), NEUTRAL]);
			events.push(...sim.drainEvents());
			if (downAt < 0 && them.action.kind === "knockdown") downAt = t;
		}
		expect(of(events, "finish").map((e) => e.finish)).toEqual(["takedown"]);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["takedown"]);
		expect(of(events, "hit")[0]?.damage).toBeGreaterThan(units(FINISHES.throw.damage));
		expect(Math.abs(them.pos.x - startX)).toBeLessThan(0.6);
		expect(downAt).toBeGreaterThan(0);
		// Stays down longer than a normal knockdown.
		expect(them.action.duration).toBe(FINISHES.takedown.down);
	});

	it("holding too long throws anyway", async () => {
		const sim = await duel();
		const events = run(sim, 120, tap(0, Button.Grab));
		expect(of(events, "finish").map((e) => e.finish)).toEqual(["throw"]);
		expect(of(events, "hit")).toHaveLength(1);
	});

	it("beats a guard", async () => {
		const sim = await duel();
		const events = run(sim, 120, both(tap(0, Button.Grab), tap(14, Button.Kick)), hold(Button.Block));
		expect(of(events, "grabbed")).toHaveLength(1);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["takedown"]);
	});

	it("loses to a strike", async () => {
		const sim = await duel();
		// They jab first; the grab reaches into it.
		const events = run(sim, 60, tap(4, Button.Grab), tap(0, Button.Punch));
		expect(of(events, "grabbed")).toHaveLength(0);
		expect(of(events, "hit").map((h) => [h.attacker, h.move])).toEqual([[1, "jab"]]);
	});

	it("whiffs out of reach and leaves the grabber open", async () => {
		const sim = await duel(3.5);
		const [me] = sim.fighters;
		const events = run(sim, 12, tap(0, Button.Grab));
		expect(of(events, "grabbed")).toHaveLength(0);
		expect(me.action.kind).toBe("grab");
		expect(me.action.frame).toBeGreaterThan(GRAB.startup + GRAB.active);
	});

	it("can be broken by pressing grab quickly", async () => {
		const sim = await duel();
		const [me, them] = sim.fighters;
		let caughtAt = -1;
		const p2: Script = (t) => {
			if (caughtAt < 0 && them.action.kind === "held") caughtAt = t;
			return caughtAt >= 0 && t === caughtAt + GRAB.catchStop + 4 ? makeInput(0, 0, Button.Grab) : NEUTRAL;
		};
		const events = run(sim, 60, both(tap(0, Button.Grab), tap(14, Button.Punch)), p2);
		expect(of(events, "grabBreak").map((e) => e.who)).toEqual([1]);
		expect(of(events, "hit")).toHaveLength(0);
		expect(them.hp).toBe(them.def.maxHp);
		expect(me.hp).toBe(me.def.maxHp);
		expect(Math.abs(them.pos.x - me.pos.x)).toBeGreaterThan(1.2);
	});

	it("can't be broken late", async () => {
		const sim = await duel();
		const [, them] = sim.fighters;
		let caughtAt = -1;
		const p2: Script = (t) => {
			if (caughtAt < 0 && them.action.kind === "held") caughtAt = t;
			return caughtAt >= 0 && t === caughtAt + GRAB.catchStop + GRAB.breakWindow + 2
				? makeInput(0, 0, Button.Grab)
				: NEUTRAL;
		};
		const events = run(sim, 120, both(tap(0, Button.Grab), tap(30, Button.Punch)), p2);
		expect(of(events, "grabBreak")).toHaveLength(0);
		expect(of(events, "hit").map((h) => h.move)).toEqual(["throw"]);
	});

	it("two grabs at once cancel out", async () => {
		const sim = await duel();
		const events = run(sim, 40, tap(0, Button.Grab), tap(0, Button.Grab));
		expect(of(events, "grabbed")).toHaveLength(0);
		expect(of(events, "grabBreak")).toHaveLength(1);
	});

	it("can't grab someone in hitstun", async () => {
		const sim = await duel();
		let grabbedInStun = false;
		// What they were doing a tick ago: taking hold of someone with hitstun still to run is what mustn't happen.
		let was: { kind: string; frame: number; duration: number } | null = null;
		const p1: Script = (t, s) => {
			const a = s.fighters[1].action;
			if (a.kind === "held" && was?.kind === "hitstun" && was.frame < was.duration - 1) grabbedInStun = true;
			was = { kind: a.kind, frame: a.frame, duration: a.duration };
			// A jab, and a grab buffered to come out the moment the jab lets go.
			return t === 0 ? makeInput(0, 0, Button.Punch) : t === 9 ? makeInput(0, 0, Button.Grab) : NEUTRAL;
		};
		run(sim, 40, p1);
		expect(grabbedInStun).toBe(false);
	});

	it("can steer the throw while holding", async () => {
		const sim = await duel();
		const [me, them] = sim.fighters;
		// Hold the stick toward +z for a while, then throw: they should land toward +z.
		const p1: Script = (t) => {
			if (t === 0) return makeInput(0, 0, Button.Grab);
			if (t > 12 && t < 30) return makeInput(0, 1, 0);
			if (t === 30) return makeInput(0, 0, Button.Punch);
			return NEUTRAL;
		};
		run(sim, 100, p1);
		expect(them.pos.z - me.pos.z).toBeGreaterThan(1.5);
	});

	it("Tear, Clap and Dodge while holding are the clinch's own: Skull Bell, Piston Knees and Wall Drive", async () => {
		// (Each in detail: clinch.test.ts.)
		for (const [button, finish, first] of [
			[Button.Tear, "headbutt", "headbutt"],
			[Button.Clap, "knees", "knees"],
			[Button.Dodge, "drive", "drive"],
		] as const) {
			const sim = await duel();
			const events = run(sim, 120, both(tap(0, Button.Grab), tap(14, button)));
			expect(of(events, "finish").map((e) => e.finish)).toEqual([finish]);
			expect(of(events, "hit")[0]?.move).toBe(first);
		}
	});

	it("stays deterministic", async () => {
		const play = async () => {
			const sim = await duel();
			run(sim, 150, both(tap(0, Button.Grab), tap(14, Button.Kick), tap(100, Button.Grab)), tap(60, Button.Grab));
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});

describe("training dummy grabs", () => {
	it("attack mode grabs, and uses both finishes", async () => {
		const { TrainingDummy } = await import("../src/sim/ai/trainingDummy");
		const sim = await duel(3);
		const dummy = new TrainingDummy(3);
		dummy.mode = "attack";
		const [me, them] = sim.fighters;
		const events: SimEvent[] = [];
		for (let t = 0; t < 60 * 60; t++) {
			// Block half the time, which invites grabs.
			const p1 = Math.floor(t / 300) % 2 === 0 ? makeInput(0, 0, Button.Block) : NEUTRAL;
			sim.step([p1, dummy.think(them, me)]);
			events.push(...sim.drainEvents());
			me.hp = me.def.maxHp;
		}
		const finishes = new Set(
			of(events, "finish")
				.filter((e) => e.who === 1)
				.map((e) => e.finish),
		);
		expect([...finishes]).toEqual(expect.arrayContaining(["takedown", "throw"]));
		// Still throws strikes too.
		expect(of(events, "attack").filter((e) => e.who === 1).length).toBeGreaterThan(20);
	});

	it("parry mode breaks most grabs", async () => {
		const { TrainingDummy } = await import("../src/sim/ai/trainingDummy");
		const sim = await duel();
		const dummy = new TrainingDummy(5);
		dummy.mode = "parry";
		const [me, them] = sim.fighters;
		const events: SimEvent[] = [];
		for (let t = 0; t < 60 * 40; t++) {
			// Grab every two seconds, throwing if it holds.
			const k = t % 120;
			const p1 = k === 0 ? makeInput(0, 0, Button.Grab) : k === 20 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
			sim.step([p1, dummy.think(them, me)]);
			events.push(...sim.drainEvents());
			me.hp = me.def.maxHp;
			them.hp = them.def.maxHp;
		}
		const caught = of(events, "grabbed").filter((e) => e.attacker === 0).length;
		const broken = of(events, "grabBreak").filter((e) => e.who === 1).length;
		expect(caught).toBeGreaterThan(3);
		expect(broken / caught).toBeGreaterThan(0.5);
		expect(broken).toBeLessThan(caught);
	});
});
