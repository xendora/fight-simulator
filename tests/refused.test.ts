import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { SUPER_HURL } from "../src/content/grabs";
import { CLAP, TEAR } from "../src/content/power";
import type { SimEvent } from "../src/sim/events";
import { ACTION_BUFFER_TICKS } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { type Rules, Sim } from "../src/sim/sim";

/** A press that comes to nothing says so, once, and why (the `refused` event). */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function fight(
	{ city = false, a = [-4, 0], b = [4, 0], heavy = false }: Partial<Where> = {},
	rules: Partial<Rules> = {},
): Promise<Sim> {
	const arena = city ? cityArena() : testArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const [kestrel, basalt] = heroes();
	const sim = await Sim.create({ arena, rules, fighters: heavy ? [basalt, kestrel] : [kestrel, basalt] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}
interface Where {
	city: boolean;
	a: [number, number];
	b: [number, number];
	/** Basalt first, who's the stronger. */
	heavy: boolean;
}

type Refused = Extract<SimEvent, { type: "refused" }>;

function run(sim: Sim, ticks: number, input: (t: number) => InputFrame): { all: SimEvent[]; refused: Refused[] } {
	const all: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([input(t), NEUTRAL]);
		all.push(...sim.drainEvents());
	}
	return { all, refused: all.filter((e): e is Refused => e.type === "refused") };
}

/** Press a button for one tick at each of these, and hold these others all along. */
const at =
	(button: number, ...ticks: number[]) =>
	(t: number): InputFrame =>
		ticks.includes(t) ? makeInput(0, 0, button) : NEUTRAL;

describe("a move that can't be had", () => {
	for (const [what, button, rest] of [
		["tear", Button.Tear, (sim: Sim) => sim.fighters[0].tearRest],
		["clap", Button.Clap, (sim: Sim) => sim.fighters[0].clapRest],
	] as const) {
		it(`a ${what} still resting is refused, once a press, with what's left of the rest`, async () => {
			const sim = await fight();
			run(sim, 90, at(button, 0));
			const { all, refused } = run(sim, 30, (t) => (t < 12 ? makeInput(0, 0, button) : NEUTRAL));
			expect(refused).toHaveLength(1);
			const [e] = refused as [Refused];
			expect(e).toMatchObject({ who: 0, what, why: "resting" });
			// (Held down, it was asked for once: on the tick it was pressed.)
			expect(e.left).toBe(rest(sim) - e.tick);
			expect(e.left).toBeGreaterThan(ACTION_BUFFER_TICKS);
			expect(all.some((x) => x.type === "tear" || x.type === "clapStart")).toBe(false);
			expect(sim.fighters[0].action.kind).toBe("free");
		});

		it(`a ${what} pressed a moment early is kept, and comes on the first tick it can`, async () => {
			const sim = await fight();
			run(sim, 90, at(button, 0));
			const wait = rest(sim) - sim.tick;
			const began = (events: SimEvent[]) => events.filter((e) => e.type === "tear" || e.type === "clapStart");
			const { all, refused } = run(sim, wait + 5, at(button, wait - 5));
			expect(refused).toHaveLength(0);
			expect(began(all).map((e) => e.tick)).toEqual([sim.tick - 5]);
		});

		it(`a ${what} pressed too early to be kept isn't, however near it is after that`, async () => {
			const sim = await fight();
			run(sim, 90, at(button, 0));
			const wait = rest(sim) - sim.tick;
			const { all, refused } = run(sim, wait + 30, at(button, wait - ACTION_BUFFER_TICKS - 1));
			expect(refused).toHaveLength(1);
			expect(all.some((x) => x.type === "tear" || x.type === "clapStart")).toBe(false);
		});
	}

	it("holding a guard up goes on through a refusal", async () => {
		const sim = await fight();
		run(sim, 90, at(Button.Tear, 0));
		const { refused } = run(sim, 40, (t) => makeInput(0, 0, Button.Block | (t === 20 ? Button.Tear : 0)));
		expect(refused).toHaveLength(1);
		expect(sim.fighters[0].action.kind).toBe("guard");
		expect(sim.fighters[0].action.frame).toBeGreaterThan(30);
	});

	// (Basalt's, which needs the ground. Kestrel's doesn't, but it's once a jump: see clap.test.ts.)
	it("a fault line in the air waits for the landing, and is refused if that doesn't come in time", async () => {
		const sim = await fight({ heavy: true });
		const up = run(sim, 40, (t) => makeInput(0, 0, t < 14 ? Button.Jump : t === 20 ? Button.Clap : 0));
		expect(up.refused).toEqual([expect.objectContaining({ who: 0, what: "clap", why: "air" })]);
		expect(up.all.some((e) => e.type === "clapStart")).toBe(false);
	});

	it("a super hurl without the meter for it is refused, and so is one still resting", async () => {
		const hold = async (rules: Partial<Rules>, rested: boolean) => {
			const sim = await fight({ a: [-0.55, 0], b: [0.55, 0] }, rules);
			if (!rested) sim.fighters[0].superRest = sim.tick + SUPER_HURL.rest;
			let caught = -1;
			const seen: Refused[] = [];
			for (let t = 0; t < 60; t++) {
				const press = t === 0 ? Button.Grab : caught >= 0 && t === caught + 12 ? Button.Jump : 0;
				sim.step([makeInput(0, 0, press), NEUTRAL]);
				for (const e of sim.drainEvents()) {
					if (e.type === "grabbed") caught = t;
					if (e.type === "refused") seen.push(e);
				}
			}
			expect(caught).toBeGreaterThanOrEqual(0);
			return seen;
		};
		expect(await hold({}, true)).toEqual([expect.objectContaining({ what: "hurl", why: "meter" })]);
		expect(await hold({ freeSuper: true }, false)).toEqual([expect.objectContaining({ what: "hurl", why: "resting" })]);
		expect(await hold({ freeSuper: true }, true)).toEqual([]);
	});

	it("a van is too heavy for Kestrel, and not for Basalt", async () => {
		// (The van is at (12.6, 7.6), 2.1 m wide; the other one well away.)
		const beside: Partial<Where> = { city: true, a: [11.0, 7.6], b: [-20, 7.6] };
		const light = await fight(beside);
		const { all, refused } = run(light, 20, at(Button.Grab, 0));
		expect(refused).toHaveLength(1);
		const [e] = refused as [Refused];
		expect(e).toMatchObject({ who: 0, what: "lift", why: "heavy" });
		expect(light.props?.kind(e.prop as number)).toBe("van");
		// (They reach out all the same.)
		expect(all.some((x) => x.type === "grab")).toBe(true);
		const strong = await fight({ ...beside, heavy: true });
		expect(run(strong, 20, at(Button.Grab, 0)).refused).toHaveLength(0);
		expect(strong.props?.kind(strong.fighters[0].holding)).toBe("van");
	});

	it("is only said: a fight goes on the same with nobody listening", async () => {
		const script = (t: number) =>
			makeInput(t % 90 < 45 ? 1 : -1, 0, t % 23 === 0 ? Button.Tear : t % 31 === 0 ? Button.Clap : 0);
		const [one, two] = [await fight(), await fight()];
		let said = 0;
		for (let t = 0; t < 600; t++) {
			one.step([script(t), NEUTRAL]);
			two.step([script(t), NEUTRAL]);
			said += one.drainEvents().filter((e) => e.type === "refused").length;
			// (The other's are never looked at.)
		}
		expect(said).toBeGreaterThan(5);
		expect(one.hash()).toBe(two.hash());
	});

	it("the rests are as long as they ever were", async () => {
		for (const [button, rest] of [
			[Button.Tear, TEAR.rest],
			[Button.Clap, CLAP.startup + 1 + CLAP.swing + CLAP.rest],
		] as const) {
			const sim = await fight();
			const { all } = run(sim, rest + 40, (t) => (t % 2 === 0 ? makeInput(0, 0, button) : NEUTRAL));
			const began = all.filter((e) => e.type === "tear" || e.type === "clapStart").map((e) => e.tick);
			expect(began).toHaveLength(2);
			expect((began[1] as number) - (began[0] as number)).toBeGreaterThanOrEqual(rest - 3);
			expect((began[1] as number) - (began[0] as number)).toBeLessThanOrEqual(rest + 3);
		}
	});
});
