import { afterEach, describe, expect, it } from "vitest";
import { AI_LEVELS, FETCH_FIRST } from "../src/content/ai";
import { heroes } from "../src/content/fighters";
import { HIP_THROW, THROW_ONTO } from "../src/content/grabs";
import { plainArena } from "../src/content/plain";
import { FIRE } from "../src/content/props";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { Mind } from "../src/sim/ai/mind";
import { thingBy } from "../src/sim/ai/mind/grabbing";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { type Rules, Sim } from "../src/sim/sim";
import { angleDelta } from "../src/sim/vec";

/** What's burning in the street, to an AI on its way through it, and to a hip throw with one behind it. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const [kestrel, basalt] = heroes();
const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/**
 * Bare ground: player 1 (Kestrel) at the middle, and the AI (Basalt) this far off along +z. (His fault line is resting,
 * unless it's what's looked at: with that he'd stay where he was, and break the street at them through any fire.)
 */
async function facing(seed: number, far: number, rules: Partial<Rules> = {}, resting = true) {
	const arena = plainArena();
	arena.spawns = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: far },
	];
	const sim = await Sim.create({ arena, seed, fighters: [kestrel, basalt], rules });
	sims.push(sim);
	if (resting) sim.fighters[1].clapRest = 10_000;
	const ai = new FighterAI(seed * 7 + 1, "normal", sim);
	(ai as Mind).tick = FETCH_FIRST.ticks + 60;
	const events: SimEvent[] = [];
	const inputs: InputFrame[] = [];
	const run = (ticks: number, them: InputFrame = NEUTRAL, done: () => boolean = () => false) => {
		for (let i = 0; i < ticks && !done(); i++) {
			const [a, b] = sim.fighters;
			const input = ai.think(b, a, sim.props ?? undefined);
			inputs.push(input);
			sim.step([them, input]);
			events.push(...sim.drainEvents());
		}
	};
	/** Fuel alight there, for so long already (so it has been seen, unless that's nought). */
	const burning = (x: number, z: number, age = 60) => {
		sim.fires.light({ x, y: 0, z }, -1, 0);
		const f = sim.fires.list.at(-1);
		if (f) f.age = age;
	};
	return { sim, ai, events, inputs, run, burning };
}

describe("the AI and a fire", () => {
	it("goes round one on its way to them", async () => {
		let there = 0;
		let touched = 0;
		for (let seed = 1; seed <= 16; seed++) {
			const { sim, events, run, burning } = await facing(seed, 6);
			burning(0, 3);
			run(FIRE.fuel.lasts - 65, NEUTRAL, () => events.some((e) => e.type === "hit" || e.type === "grab"));
			touched += of(events, "burn").filter((e) => e.victim === 1).length;
			if (Math.hypot(sim.fighters[1].pos.x, sim.fighters[1].pos.z) < 2.6) there++;
		}
		expect(touched).toBe(0);
		expect(there).toBeGreaterThanOrEqual(12);
	});

	it("gets out of one it's standing in, by one way, and doesn't walk back in", async () => {
		let burnt = 0;
		let started = 0;
		for (let seed = 1; seed <= 12; seed++) {
			const { events, inputs, run, burning } = await facing(seed, 9, {}, false);
			burning(0.1, 9, 0);
			run(20);
			// (It feels the first of it, at once: from then on it's on its way.)
			const ways = inputs.slice(2).filter((i) => i.buttons === 0 && Math.hypot(i.moveX, i.moveZ) > 0.9);
			const turns = ways.filter((i, k) => {
				const was = ways[k - 1];
				return was !== undefined && was.moveX * i.moveX + was.moveZ * i.moveZ < 0;
			});
			expect(turns.length, `seed ${seed}`).toBeLessThanOrEqual(1);
			run(FIRE.fuel.lasts - 25);
			const n = of(events, "burn").filter((e) => e.victim === 1).length;
			// (One that has just started something, his fault line at the longest, has that to get over first: burnt as it's
			// lit, once in the middle of that and once as he's free of it, on his way.)
			const began = of(events, "clapStart").some((e) => e.who === 1 && e.tick < 3);
			expect(n, `seed ${seed}`).toBeLessThanOrEqual(began ? 3 : 1);
			burnt += n;
			if (began) started++;
		}
		expect(started).toBeGreaterThan(3);
		expect(burnt).toBeGreaterThan(6);
	});

	it("knows of one only once it has had time to see it", async () => {
		let [walked, parted] = [0, 0];
		for (let seed = 1; seed <= 20; seed++) {
			const plain = await facing(seed, 9);
			const lit = await facing(seed, 9);
			for (const f of [plain, lit]) f.run(12);
			const at = lit.sim.fighters[1].pos;
			// (Right ahead of it, not yet under it.)
			const spot = at.z - 2.4;
			lit.burning(at.x, spot, 0);
			const from = lit.inputs.length;
			const [soonest] = AI_LEVELS.normal.reaction;
			// Would it have gone over the place on foot, with nothing there? (On a dash or in a blow by then, or off the
			// ground, there's nothing left for it to change its mind about.)
			let onFoot = false;
			const both = () => {
				const it = plain.sim.fighters[1];
				const was = it.pos.z;
				for (const f of [plain, lit]) f.run(1);
				if (was > spot && it.pos.z <= spot) onFoot = it.grounded && it.action.kind === "free";
			};
			// (Walked into meanwhile, it feels it.)
			const burnt = () => lit.events.some((e) => e.type === "burn");
			for (let t = 0; t < soonest - 1 && !burnt(); t++) both();
			expect(lit.inputs.slice(from), `seed ${seed}`).toEqual(plain.inputs.slice(from));
			for (let t = 0; t < 60; t++) both();
			if (!onFoot) continue;
			walked++;
			if (JSON.stringify(lit.inputs) !== JSON.stringify(plain.inputs)) parted++;
		}
		expect(walked).toBeGreaterThan(5);
		expect(parted / walked).toBeGreaterThan(0.8);
	});

	it("doesn't mind one that's only to look at", async () => {
		const plain = await facing(3, 6);
		const lit = await facing(3, 6, { harmlessFire: true });
		lit.burning(0, 3);
		for (const f of [plain, lit]) f.run(150);
		expect(lit.inputs).toEqual(plain.inputs);
	});

	it("finishes a grab with a throw into one, when there's one behind it", async () => {
		const { sim, ai, burning } = await facing(5, 1.1);
		const by = () => thingBy(ai as Mind, sim.fighters[1]);
		expect(by()).toBeNull();
		burning(0.3, 1.1 + HIP_THROW.lands);
		const way = by();
		expect(way?.z).toBeGreaterThan(0.95);
	});
});

describe("a hip throw with fuel burning behind the thrower", () => {
	/** Kestrel takes hold of Basalt, in front of him (+z), and throws him: he goes over behind him (-z). */
	async function toss(fires: readonly (readonly [number, number])[]) {
		const { sim, events, burning } = await facing(1, 1.1);
		const [me, them] = sim.fighters;
		for (const [x, z] of fires) burning(x, z);
		let pressed = false;
		for (let t = 0; t < 110; t++) {
			const press: boolean = me.action.kind === "hold" && me.action.frame > 4 && !pressed;
			pressed ||= press;
			sim.step([t === 0 ? makeInput(0, 0, Button.Grab) : makeInput(0, 0, press ? Button.Punch : 0), NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		const way = Math.atan2(them.pos.x - me.pos.x, them.pos.z - me.pos.z);
		const far = Math.hypot(them.pos.x - me.pos.x, them.pos.z - me.pos.z);
		return { way, far, burns: of(events, "burn"), lost: them.def.maxHp - them.hp };
	}

	it("turns that way, and they lie in it", async () => {
		const open = await toss([]);
		expect(open.burns).toHaveLength(0);
		expect(open.far).toBeCloseTo(HIP_THROW.lands, 0);
		for (const round of [0, 0.7, -0.7]) {
			const at = Math.PI + round;
			// (From where the grabber stands to throw: a step in toward them.)
			const { way, far, burns, lost } = await toss([[2 * Math.sin(at), 0.6 + 2 * Math.cos(at)]]);
			expect(Math.abs(angleDelta(at, way)), `${round}`).toBeLessThan(0.25);
			expect(far).toBeCloseTo(open.far, 0);
			expect(burns.length).toBeGreaterThanOrEqual(2);
			for (const b of burns) expect(b.victim).toBe(1);
			expect(lost).toBeGreaterThan(open.lost);
		}
	});

	it("not at one too far round, nor one a throw doesn't reach", async () => {
		const open = await toss([]);
		const round = THROW_ONTO.off + 0.5;
		for (const spot of [
			[2 * Math.sin(Math.PI + round), 0.6 + 2 * Math.cos(Math.PI + round)],
			[0.6, 0.6 - 3.4],
		] as const) {
			const { way, burns } = await toss([spot]);
			expect(burns).toHaveLength(0);
			expect(Math.abs(angleDelta(open.way, way))).toBeLessThan(0.05);
		}
	});
});
