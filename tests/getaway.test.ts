import { afterEach, describe, expect, it } from "vitest";
import { cityArena, STARTS } from "../src/content/city";
import { units } from "../src/content/damage";
import { type FighterDef, heroes } from "../src/content/fighters";
import { GETAWAY, type GetawayWay } from "../src/content/getaway";
import { plainArena } from "../src/content/plain";
import { FightTally } from "../src/progress/tally";
import type { Person } from "../src/sim/crowd";
import type { SimEvent } from "../src/sim/events";
import type { Getaway } from "../src/sim/getaway";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { type Rules, Sim } from "../src/sim/sim";
import { wreckOf } from "../src/sim/wreck";

/** The parked car whose driver has had enough of the fight, and drives off (src/content/getaway.ts). */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const [KESTREL, BASALT] = heroes() as [FighterDef, FighterDef, FighterDef];
const press = (button: number, x = 0, z = 0) => makeInput(x, z, button);
const news = (events: readonly SimEvent[]) => events.flatMap((e) => (e.type === "getaway" ? [e.how] : []));
const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

type Place = readonly [x: number, z: number];
interface Staged {
	kind?: "car" | "van";
	way?: GetawayWay["way"];
	spawns?: readonly [Place, Place];
	/** Of the street's people: whose car it is, and so many more. */
	others?: number;
	rules?: Partial<Rules>;
	seed?: number;
	fighters?: [FighterDef, FighterDef];
}

/** Bare ground with one car on it, pointing north, and somebody in that; the two of them well away from it. */
async function road({ kind = "car", way = [[0, 40]], spawns, others = 0, rules, seed = 1, fighters }: Staged = {}) {
	const arena = plainArena();
	arena.props = [{ kind, at: { x: 0, z: 0 }, yaw: 0 }];
	arena.getaway = { car: 0, way };
	arena.crowd = 1 + others;
	const at = ([x, z]: Place) => ({ x, y: 0, z });
	arena.spawns = [at(spawns?.[0] ?? [-24, -20]), at(spawns?.[1] ?? [-24, -16])];
	const sim = await Sim.create({ arena, fighters: fighters ?? [KESTREL, BASALT], seed, rules });
	sims.push(sim);
	const props = sim.props as Props;
	const people = sim.crowd?.people as Person[];
	const events: SimEvent[] = [];
	const step = (a: InputFrame = NEUTRAL, b: InputFrame = NEUTRAL) => {
		sim.step([a, b]);
		const now = sim.drainEvents();
		events.push(...now);
		return now;
	};
	const getaway = sim.getaway as Getaway;
	/** Everybody but whoever's in the car is put here. */
	const stand = (at: (k: number) => Partial<Person>) => {
		let k = 0;
		for (const [i, p] of people.entries()) if (i !== getaway.driver) Object.assign(p, at(k++));
	};
	/** Frightened till they've had enough of it, and out into the road. */
	const pullOut = () => {
		for (let t = 0; t < 400 && getaway.phase !== "going"; t++) {
			if (getaway.phase === "parked" && sim.tick >= GETAWAY.waits)
				sim.crowd?.scare("loud", props.position(0), 0.5, 0, null);
			step();
		}
		expect(getaway.phase).toBe("going");
	};
	return { sim, props, events, step, getaway, driver: people[getaway?.driver] as Person, stand, pullOut };
}

/** Up to its speed on a straight road, with one of them stood in that, so far on; and what they do about it, each tick. */
async function inTheRoad(
	does: (on: { sim: Sim; far: number; t: number }) => InputFrame = () => NEUTRAL,
	{ who = 1 as 0 | 1, ticks = 260 } = {},
) {
	const on = await road();
	on.pullOut();
	const f = on.sim.fighters[who];
	const other = on.sim.fighters[1 - who];
	if (!f || !other) throw new Error("there are two of them");
	f.pos.x = 0;
	f.pos.z = 22;
	// (Facing it: whoever they're fighting is over beyond it.)
	other.pos.x = 0;
	other.pos.z = -14;
	let t = 0;
	const from = f.hp;
	for (; t < ticks; t++) {
		const far = f.pos.z - on.props.position(0).z - on.props.half(0).z;
		const input = does({ sim: on.sim, far, t });
		on.step(...((who === 0 ? [input, NEUTRAL] : [NEUTRAL, input]) as [InputFrame, InputFrame]));
	}
	return { ...on, f, other, lost: from - f.hp };
}

/** Both of them right by the car. */
const NEAR = [
	[2.6, 0],
	[2.6, 4],
] as const;

describe("the car somebody's sitting in", () => {
	it("is one of those parked there, wherever a fight starts, with one of the street's people in it", async () => {
		for (const [start, at] of STARTS.entries()) {
			const arena = cityArena({ start });
			const { getaway } = arena;
			if (!getaway) throw new Error(`nobody's in a car, by the ${at.by}`);
			const sim = await Sim.create({ arena, fighters: [KESTREL, BASALT], seed: start + 1 });
			sims.push(sim);
			const g = sim.getaway as Getaway;
			expect(["car", "van"], at.by).toContain(sim.props?.kind(g.car));
			const p = sim.crowd?.people[g.driver] as Person;
			const car = sim.props?.position(g.car) as { x: number; z: number };
			sim.step([NEUTRAL, NEUTRAL]);
			expect(p.mood, at.by).toBe("drive");
			expect(Math.hypot(p.x - car.x, p.z - car.z), at.by).toBeLessThan(0.01);
			// (Near enough for whoever's fighting there to see it go.)
			expect(Math.min(...at.at.map((s) => Math.hypot(s.x - car.x, s.z - car.z))), at.by).toBeLessThan(16);
		}
	});

	it("stays put with nobody near it and nothing to be afraid of", async () => {
		const { step, events, getaway } = await road();
		for (let t = 0; t < 1500; t++) step();
		expect(news(events)).toEqual([]);
		expect(getaway.phase).toBe("parked");
	});

	it("goes once they've had so much of a fight right by it, no two of them alike, and never at once", async () => {
		const took: number[] = [];
		for (let seed = 1; seed <= 8; seed++) {
			const { step, events, sim } = await road({ spawns: NEAR, seed });
			while (news(events).length === 0 && sim.tick < 900) step();
			took.push(sim.tick);
		}
		const [least, most] = GETAWAY.nerve;
		for (const t of took) {
			expect(t).toBeGreaterThanOrEqual(GETAWAY.waits + least);
			expect(t).toBeLessThanOrEqual(GETAWAY.waits + most + 2);
		}
		expect(Math.max(...took) - Math.min(...took)).toBeGreaterThan(60);
	});

	it("goes sooner for a fright", async () => {
		const goes = async (frights: number) => {
			const { step, events, sim, props } = await road();
			while (news(events).length === 0 && sim.tick < 1000) {
				if (sim.tick >= GETAWAY.waits && (sim.tick - GETAWAY.waits) % 30 === 0 && frights-- > 0)
					sim.crowd?.scare("blast", props.position(0), 1);
				step();
			}
			return news(events).length > 0;
		};
		expect(await goes(Math.ceil(GETAWAY.nerve[1] / GETAWAY.fright))).toBe(true);
		expect(await goes(Math.floor((GETAWAY.nerve[0] - 1) / GETAWAY.fright))).toBe(false);
	});

	it("isn't there where what happens is what's been asked for: a film, a trial, a lesson", async () => {
		const { sim } = await road({ rules: { harmlessFire: true } });
		expect(sim.getaway).toBeNull();
	});
});

/** Each of the ways there is, by a place it goes from. */
const WAYS = new Map(
	STARTS.map((s, i) => [cityArena({ start: i }).getaway?.car ?? -1, { by: s.by, start: i }] as const),
);

describe("on its way", () => {
	it.each([...WAYS.values()])("from the $by, it gets to the end of it and touches nothing", async ({ start }) => {
		const arena = cityArena({ start });
		const sim = await Sim.create({ arena, fighters: [KESTREL, BASALT], seed: 3 });
		sims.push(sim);
		const props = sim.props as Props;
		const g = sim.getaway as Getaway;
		// (The two of them out of its road, in the middle of the plaza: some of the ways go right through a fight.)
		for (const [i, f] of sim.fighters.entries()) Object.assign(f.pos, STARTS[1]?.at[i]);
		const were = arena.props.map((_, i) => ({ ...props.position(i) }));
		const events: SimEvent[] = [];
		let tilt = 0;
		while (g.phase !== "there" && sim.tick < 1500) {
			if (g.phase === "parked" && sim.tick >= 200) sim.crowd?.scare("loud", props.position(g.car), 0.5);
			sim.step([NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
			const { x, z } = props.lay(g.car);
			tilt = Math.max(tilt, 2 * (x * x + z * z));
		}
		expect(news(events).filter((how) => how !== "waits")).toEqual(["starts", "goes", "there"]);
		const [x, z] = (arena.getaway as GetawayWay).way.at(-1) as Place;
		const at = props.position(g.car);
		expect(Math.hypot(at.x - x, at.z - z)).toBeLessThan(0.1);
		expect(tilt).toBeLessThan(0.02);
		for (const [i, was] of were.entries()) {
			if (i === g.car) continue;
			const now = props.position(i);
			expect(Math.hypot(now.x - was.x, now.z - was.z), `${props.kind(i)} ${i}`).toBeLessThan(0.05);
		}
		// (Nor anybody: those in its road have got out of that.)
		expect(events.filter((e) => e.type === "bystanderHurt" || e.type === "bystanderDown" || e.type === "hit")).toEqual(
			[],
		);
		// It stays there, with them in it, and doesn't go again.
		const crowd = sim.crowd?.people[g.driver];
		for (let t = 0; t < 120; t++) {
			sim.crowd?.scare("blast", props.position(g.car), 2);
			sim.step([NEUTRAL, NEUTRAL]);
		}
		expect(g.phase).toBe("there");
		expect(crowd?.mood).toBe("drive");
		const still = props.position(g.car);
		expect(Math.hypot(still.x - x, still.z - z)).toBeLessThan(0.12);
	});

	it("picks up as it pulls away, and slows for a corner", async () => {
		const { getaway, props, pullOut, step } = await road({
			way: [
				[0, 26],
				[26, 26],
			],
		});
		pullOut();
		let top = 0;
		let round = 99;
		for (let t = 0; t < 900 && getaway.phase === "going"; t++) {
			step();
			const v = props.velocity(0);
			const speed = Math.hypot(v.x, v.z);
			top = Math.max(top, speed);
			if (Math.abs(getaway.bend) > 0.1) round = Math.min(round, speed);
			// (It never slides: it goes the way it's facing.)
			const yaw = props.yaw(0);
			if (speed > 1) expect(Math.abs(v.x * Math.cos(yaw) - v.z * Math.sin(yaw)) / speed).toBeLessThan(0.12);
		}
		expect(getaway.phase).toBe("there");
		expect(top).toBeGreaterThan(GETAWAY.speed * 0.9);
		expect(round).toBeLessThan(GETAWAY.corner.speed * 1.1);
		expect(round).toBeGreaterThan(2);
	});

	it("waits for somebody who's lying in the road, its horn going, and is given up if they stay there", async () => {
		const { events, step, stand, pullOut, props, getaway, driver } = await road({ others: 1 });
		pullOut();
		stand(() => ({ x: 0.3, z: 18, y: 0, vx: 0, vz: 0, mood: "dead", doomed: true }));
		for (let t = 0; t < 420; t++) step();
		expect(news(events).filter((how) => how !== "waits")).toEqual(["starts", "goes", "stops", "out"]);
		const horn = of(events, "getaway").filter((e) => e.how === "waits");
		expect(horn.length).toBeGreaterThan(1);
		for (const [i, e] of horn.entries())
			if (i > 0) expect(e.tick - (horn[i - 1]?.tick ?? 0)).toBeGreaterThanOrEqual(GETAWAY.horn);
		// It stopped short of them, and there they've left it.
		expect(props.position(0).z + props.half(0).z).toBeLessThan(18);
		expect(getaway.phase).toBe("empty");
		expect(driver.mood).not.toBe("drive");
		expect(Math.hypot(driver.x, driver.z - props.position(0).z)).toBeGreaterThan(1.5);
	});

	it("has whoever's in its road get out of that, and goes on", async () => {
		const { events, step, stand, pullOut, getaway } = await road({ others: 5 });
		pullOut();
		stand((k) => ({ x: (k - 2) * 0.55, z: 16 + 3 * k, y: 0, vx: 0, vz: 0, mood: "walk" }));
		for (let t = 0; t < 700 && getaway.phase === "going"; t++) step();
		expect(getaway.phase).toBe("there");
		expect(of(events, "bystanderHurt").length + of(events, "bystanderDown").length).toBe(0);
	});
});

describe("either of the two of them in its road", () => {
	it.each([0, 1] as const)("is knocked down by it, which is nobody's doing (%i)", async (who) => {
		const { events, f, lost, driver } = await inTheRoad(undefined, { who });
		const [hit, ...more] = of(events, "hit");
		expect(more).toEqual([]);
		expect(hit).toMatchObject({ move: "thrownProp", victim: who, by: null, launch: true, counter: false });
		expect(hit?.punish).toBeUndefined();
		// About a third of what it does thrown.
		expect(lost).toBeCloseTo(hit?.damage ?? 0, 5);
		expect(lost).toBeGreaterThan(units(1.2));
		expect(lost).toBeLessThan(units(3));
		// (The other way to the car: on ahead of it.)
		expect(f.pos.z).toBeGreaterThan(23);
		expect(f.lastHit?.by).toBeNull();
		// That's the end of it: they're out, and gone.
		expect(news(events).filter((how) => how !== "waits")).toEqual(["starts", "goes", "stops", "out"]);
		expect(driver.mood).toBe("flee");
	});

	it("is nobody's success: no opening taken, no finish of the other's, no score", async () => {
		// (Run down just as they're getting over a blow of their own that missed.)
		const { events, sim } = await inTheRoad(({ far }) => (far < 5 && far > 4.4 ? press(Button.Kick) : NEUTRAL));
		const [hit] = of(events, "hit");
		expect(hit).toMatchObject({ move: "thrownProp", by: null, victim: 1 });
		expect(hit?.punish).toBeUndefined();
		const tally = new FightTally();
		tally.reset(0);
		tally.watch([...events], sim.tick);
		expect(tally.stats).toMatchObject({ finisher: "", hits: 0 });
		expect(tally.score).toBe(0);
	});

	it("can guard it, for a share of that and some of the guard", async () => {
		const { events, f, lost } = await inTheRoad(() => press(Button.Block));
		expect(of(events, "hit")).toEqual([]);
		const [block] = of(events, "block");
		expect(block).toMatchObject({ move: "thrownProp", victim: 1 });
		expect(block?.gone).toBeGreaterThan(0);
		expect(lost).toBeGreaterThan(0);
		expect(lost).toBeLessThan(units(0.5));
		expect(f.grounded).toBe(true);
		expect(news(events)).toContain("stops");
	});

	it("turns it aside with a guard that's timed right", async () => {
		const { events, lost } = await inTheRoad(({ far }) => (far < 0.75 ? press(Button.Block) : NEUTRAL));
		expect(of(events, "hit").length + of(events, "block").length).toBe(0);
		expect(of(events, "parry")[0]).toMatchObject({ move: "thrownProp", victim: 1 });
		expect(lost).toBe(0);
		expect(news(events)).toContain("stops");
	});

	it("is out of its way with a dodge, and it goes on by", async () => {
		let done = false;
		const { events, lost, getaway } = await inTheRoad(({ far }) => {
			if (done || far > 2.2) return NEUTRAL;
			done = true;
			return press(Button.Dodge, 1, 0);
		});
		expect(lost).toBe(0);
		expect(of(events, "hit").length + of(events, "block").length).toBe(0);
		expect(["going", "there"]).toContain(getaway.phase);
	});

	it("can jump it, from a crouch", async () => {
		const { events, lost, getaway } = await inTheRoad(({ far }) =>
			far < 11 && far > 2.4 ? press(Button.Jump) : NEUTRAL,
		);
		expect(lost).toBe(0);
		expect(of(events, "hit").length + of(events, "block").length).toBe(0);
		expect(["going", "there"]).toContain(getaway.phase);
	});

	it("up on the roof of it, goes along with it", async () => {
		const { sim, props, pullOut, step } = await road();
		pullOut();
		const f = sim.fighters[0];
		const at = props.position(0);
		f.pos.x = at.x;
		f.pos.z = at.z - 0.4;
		f.pos.y = at.y + props.half(0).y + 0.05;
		let off = 0;
		let far = 0;
		for (let t = 0; t < 150; t++) {
			step();
			const now = props.position(0);
			if (t > 20) off = Math.max(off, Math.abs(f.pos.z - now.z + 0.4));
			far = now.z;
		}
		expect(far).toBeGreaterThan(6);
		expect(off).toBeLessThan(0.35);
		expect(f.pos.y).toBeGreaterThan(1.2);
	});
});

describe("stopped", () => {
	/** It's somebody's to stop: they're out of it, and running, and it's a car like any other. */
	const given = (events: readonly SimEvent[], driver: Person, g: Getaway) => {
		expect(news(events).at(-1)).toBe("out");
		expect(g.phase).toBe("empty");
		expect(["flee", "walk", "watch", "hobble"]).toContain(driver.mood);
		expect(driver.y).toBeLessThan(0.05);
	};

	it("by a blow that's hard enough, and not by a light one", async () => {
		for (const [health, stops] of [
			[GETAWAY.enough / 2, false],
			[GETAWAY.enough * 1.5, true],
		] as const) {
			const { props, events, step, pullOut, getaway, driver } = await road();
			pullOut();
			for (let t = 0; t < 60; t++) step();
			props.hit(0, props.position(0), { x: 0, y: 0, z: 0 }, health);
			for (let t = 0; t < 90; t++) step();
			expect(news(events).includes("stops"), `${health}`).toBe(stops);
			if (stops) given(events, driver, getaway);
			else expect(getaway.phase).toBe("going");
		}
	});

	it("by being picked up, parked as it was", async () => {
		const side = 0.95 + 0.7;
		const { props, events, step, getaway, driver, sim } = await road({
			spawns: [
				[side, 0],
				[20, 0],
			],
			fighters: [BASALT, KESTREL],
		});
		for (let t = 0; t < 30; t++) step();
		step(press(Button.Grab));
		for (let t = 0; t < 60 && props.heldBy(0) < 0; t++) step();
		expect(props.heldBy(0)).toBe(0);
		for (let t = 0; t < 200; t++) step();
		given(events, driver, getaway);
		// (Beside it, not up in the air with it.)
		expect(sim.fighters[0].action.kind).toBe("carry");
	});

	it("by being torn through", async () => {
		const { events, step, getaway, driver, props } = await road({
			spawns: [
				[4, 0],
				[-9, 0],
			],
		});
		for (let t = 0; t < 30; t++) step();
		step(press(Button.Tear, -1, 0));
		for (let t = 0; t < 160; t++) step();
		expect(props.sliced(0)).toBe(true);
		given(events, driver, getaway);
	});

	it("isn't driven again: the next round in the same street has nobody in it, wherever it had got to", async () => {
		const { sim, pullOut, step, getaway } = await road();
		const again = async () => {
			const wreck = wreckOf(sim, sim.arena.spawns) ?? undefined;
			const next = await Sim.create({ arena: sim.arena as never, fighters: [KESTREL, BASALT], wreck });
			sims.push(next);
			return next.getaway;
		};
		// (Not gone yet, there's somebody in it as before.)
		expect(await again()).not.toBeNull();
		pullOut();
		while (getaway.phase === "going") step();
		expect(await again()).toBeNull();
	});
});

it("comes out the same to the last bit from the same presses", async () => {
	const play = async () => {
		const { sim, step, events } = await road({ spawns: NEAR, seed: 5, others: 6 });
		// (To and fro beside it, with a kick now and then.)
		for (let t = 0; t < 1100; t++) step(press(0, 0, t % 60 < 30 ? 1 : -1), t % 70 === 0 ? press(Button.Kick) : NEUTRAL);
		return { hash: sim.hash(), news: news(events) };
	};
	const [one, two] = [await play(), await play()];
	expect(one.news).toContain("goes");
	expect(two).toEqual(one);
});
