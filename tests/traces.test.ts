import { afterEach, describe, expect, it } from "vitest";
import { type Lying, Stains } from "../src/anim/stains";
import { Terrain } from "../src/anim/terrain";
import { type Mark, Traces } from "../src/anim/traces";
import { heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import type { PropKind } from "../src/content/props";
import { STAINS } from "../src/content/stains";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import { TICK_RATE } from "../src/sim/time";

/** What a fight leaves about the street (src/anim/traces.ts), from what really happens in one. */

type Quat = Parameters<Props["put"]>[2];

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

interface Thing {
	kind: PropKind;
	x: number;
	z: number;
	yaw?: number;
}

/** Bare ground with only these things on it, and player 1 at a place, facing east. (`way`: the first is somebody's, who's in it.) */
async function place(things: Thing[], from = { x: -20, z: -20 }, way: [x: number, z: number][] = []) {
	const arena = plainArena();
	if (way.length > 0) Object.assign(arena, { crowd: 1, getaway: { car: 0, way } });
	arena.props = things.map(({ kind, x, z, yaw = 0 }) => ({ kind, at: { x, z }, yaw }));
	arena.spawns = [
		{ x: from.x, y: 0, z: from.z },
		{ x: 20, y: 0, z: from.z },
	];
	const [kestrel, basalt] = heroes();
	const sim = await Sim.create({ arena, fighters: [kestrel, basalt] });
	sims.push(sim);
	const props = sim.props as Props;
	const ground = new Terrain(30);
	const stains = new Stains(ground);
	const marks: Mark[] = [];
	const puddles = { at: (_x: number, _z: number) => 0 };
	const traces = new Traces(
		stains,
		{ heightAt: (x, z) => ground.heightAt(x, z), puddleAt: (x, z) => puddles.at(x, z) },
		{ lay: (m) => void marks.push(m), cover: () => {} },
	);
	const events: SimEvent[] = [];
	/** So many ticks, and what's left by them. */
	const run = (ticks: number, press: (t: number) => InputFrame = () => NEUTRAL) => {
		for (let t = 0; t < ticks; t++) {
			sim.step([press(t), NEUTRAL]);
			const news = sim.drainEvents();
			events.push(...news);
			traces.handle(news, props);
			traces.update(1 / TICK_RATE, props);
		}
	};
	/** Broken where it stands, as a blow would. */
	const wreck = (i: number) => {
		const { broke } = props.hit(i, props.position(i), { x: 0, y: 0, z: 0 }, 1e6);
		const point = props.position(i);
		traces.handle([{ type: "propHit", tick: sim.tick, prop: i, point, strength: 1, damage: 0, broke, by: 0 }], props);
	};
	/** Set down some way up or over, and sent. */
	const send = (i: number, at: { x: number; y: number; z: number }, lying: Quat, vel: { x: number; z: number }) => {
		props.release(i, { x: vel.x, y: 0, z: vel.z }, 0, sim.tick, false);
		props.put(i, at, lying);
	};
	run(5);
	return { sim, props, ground, stains, marks, puddles, traces, run, wreck, send, events };
}

const lying: Lying = { dust: 0, oil: 0, water: 0 };
/** The middle of all there is of something, and how much ground it's on (m²). */
function pool(s: Stains, of: "oil" | "water") {
	let [n, x, z] = [0, 0, 0];
	for (let i = -100; i <= 100; i++)
		for (let j = -100; j <= 100; j++) {
			if (s.at(i / 10, j / 10, lying)[of] <= 0.5) continue;
			n++;
			x += i / 10;
			z += j / 10;
		}
	return { x: x / n, z: z / n, area: n / 100 };
}
const ON_ITS_SIDE: Quat = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
const UPRIGHT: Quat = { x: 0, y: 0, z: 0, w: 1 };

describe("a wrecked car", () => {
	it("leaks oil from under its engine, that goes on spreading", async () => {
		const { stains, run, wreck, events } = await place([{ kind: "car", x: 0, z: 0 }]);
		run(20);
		expect(pool(stains, "oil").area).toBe(0);
		wreck(0);
		run(40);
		const first = pool(stains, "oil");
		// (Its nose is toward +z.)
		expect(first.z).toBeGreaterThan(1);
		expect(first.area).toBeGreaterThan(0.2);
		expect(events.some((e) => e.type === "explosion")).toBe(false);
		run(120);
		expect(pool(stains, "oil").area).toBeGreaterThan(first.area * 1.8);
	});

	it("leaks again where it's knocked to, once it's come to rest, till there's none left in it", async () => {
		const { props, stains, run, wreck, send } = await place([{ kind: "van", x: 0, z: 0 }]);
		wreck(0);
		run(600);
		const one = pool(stains, "oil").area;
		let was = one;
		for (const x of [-7, 7, 0]) {
			const { y } = props.position(0);
			send(0, { x, y, z: -4 }, UPRIGHT, { x: 0, z: 0 });
			run(700);
			const { area } = pool(stains, "oil");
			// (Three pools of it, as it's never run dry by then.)
			if (x === 0) expect(area).toBeCloseTo(was, 6);
			else expect(area).toBeGreaterThan(was + one / 2);
			was = area;
		}
		expect(STAINS.pools.oil.most).toBe(3);
	});

	it("that has only caught fire from another leaks once it has gone up", async () => {
		const { props, stains, run, events } = await place([{ kind: "car", x: 0, z: 0 }]);
		expect(props.catchFire(0, 30)).toBe(true);
		run(20);
		expect(pool(stains, "oil").area).toBe(0);
		run(500);
		expect(events.some((e) => e.type === "explosion")).toBe(true);
		expect(events.some((e) => e.type === "propHit" && e.broke)).toBe(false);
		expect(pool(stains, "oil").area).toBeGreaterThan(3);
	});

	it("cut in two, leaks from the half its engine's in, whichever that is, and not from the other", async () => {
		for (const way of [1, -1]) {
			const set = await place([{ kind: "car", x: 0, z: 0 }], { x: -3.4 * way, z: 0.2 });
			const { props, stains, run, send, events } = set;
			run(90, (t) => (t === 0 ? makeInput(way, 0, Button.Tear) : NEUTRAL));
			expect(events.some((e) => e.type === "propSliced")).toBe(true);
			const spare = props.count - 1;
			expect(props.cutFrom(spare)).toBe(0);
			run(500);
			// (Where its engine was as it was cut: its nose is toward +z.)
			const under = pool(stains, "oil");
			expect(under.z).toBeGreaterThan(1);
			expect(under.area).toBeGreaterThan(3);
			const [front, back] = props.position(0).z > props.position(spare).z ? [0, spare] : [spare, 0];
			const { y } = props.position(0);
			send(back, { x: 6, y, z: -6 }, UPRIGHT, { x: 0, z: 0 });
			run(600);
			expect(pool(stains, "oil").area).toBeCloseTo(under.area, 6);
			send(front, { x: -6, y, z: -6 }, UPRIGHT, { x: 0, z: 0 });
			run(600);
			expect(pool(stains, "oil").area).toBeGreaterThan(under.area * 1.5);
			expect(stains.at(-6, -6 + 1.7, lying).oil).toBeGreaterThan(0.5);
		}
	});
});

describe("a broken hydrant", () => {
	it("leaves its main open: water spreads from where it stood, wherever it has gone", async () => {
		const { stains, run, wreck, send } = await place([{ kind: "hydrant", x: 2, z: 1 }]);
		wreck(0);
		send(0, { x: 8, y: 0.5, z: 8 }, UPRIGHT, { x: 0, z: 0 });
		run(200);
		const some = pool(stains, "water");
		expect(some.x).toBeCloseTo(2, 0);
		expect(some.z).toBeCloseTo(1, 0);
		run(900);
		const all = pool(stains, "water");
		expect(all.area).toBeGreaterThan(some.area * 1.3);
		expect(all.area).toBeGreaterThan(Math.PI * 2 ** 2);
		expect(pool(stains, "oil").area).toBe(0);
	});
});

describe("something heavy sliding", () => {
	it("scores the ground where it touches it, in one line from end to end", async () => {
		const { marks, run, send, props } = await place([{ kind: "van", x: 0, z: 0 }]);
		send(0, { x: 6, y: 1.06, z: 0 }, ON_ITS_SIDE, { x: 0, z: -9 });
		run(140);
		expect(props.position(0).z).toBeLessThan(-2);
		expect(new Set(marks.map((m) => m.shape))).toEqual(new Set(["scores"]));
		// Each corner's its own line; every length of it begins where the one before ended.
		const lines = [...new Set(marks.map((m) => m.seed))].map((seed) => marks.filter((m) => m.seed === seed));
		expect(lines.length).toBeGreaterThanOrEqual(2);
		let followed = 0;
		for (const line of lines)
			for (const [i, m] of line.entries()) {
				const last = line[i - 1];
				if (!last || m.run < last.run) continue;
				followed++;
				expect(m.run - m.long).toBeCloseTo(last.run + last.long, 5);
				expect(m.x - Math.sin(m.yaw) * m.long).toBeCloseTo(last.x + Math.sin(last.yaw) * last.long, 5);
				expect(m.z - Math.cos(m.yaw) * m.long).toBeCloseTo(last.z + Math.cos(last.yaw) * last.long, 5);
			}
		expect(followed).toBeGreaterThan(8);
	});

	it("on its wheels leaves its tyres' rubber going sideways, and nothing rolling", async () => {
		const skid = await place([{ kind: "car", x: 0, z: 0 }]);
		skid.send(0, { x: 0, y: 0.73, z: 0 }, UPRIGHT, { x: 8, z: 0 });
		skid.run(100);
		expect(skid.marks.length).toBeGreaterThan(8);
		expect(new Set(skid.marks.map((m) => m.shape))).toEqual(new Set(["rubber"]));
		// (In two lines: one wheel follows the other. As it was sent, before it slewed round.)
		const lines = new Set(skid.marks.slice(0, 8).map((m) => Math.sign(m.z)));
		expect(lines).toEqual(new Set([1, -1]));
		const roll = await place([{ kind: "car", x: 0, z: 0 }]);
		roll.send(0, { x: 0, y: 0.73, z: 0 }, UPRIGHT, { x: 0, z: 8 });
		roll.run(100);
		expect(roll.props.position(0).z).toBeGreaterThan(1);
		expect(roll.marks).toEqual([]);
	});

	it("on its wheels, and driven off: rubber from the back two as it goes, from all four as it's stopped", async () => {
		const { marks, run, events, sim, props } = await place([{ kind: "car", x: 0, z: 0 }], undefined, [[0, 40]]);
		for (let t = 0; t < 40 && sim.getaway?.phase !== "going"; t++) {
			if (sim.tick >= 120) sim.crowd?.scare("loud", { x: 0, y: 0.7, z: 0 }, 1);
			run(sim.tick < 120 ? 120 : 10);
		}
		expect(events.some((e) => e.type === "getaway" && e.how === "goes")).toBe(true);
		run(90);
		const { goes, stops } = STAINS.slides.skids;
		const axle = props.half(0).z * 0.63;
		expect(new Set(marks.map((m) => m.shape))).toEqual(new Set(["rubber"]));
		expect(new Set(marks.map((m) => Math.sign(m.x)))).toEqual(new Set([1, -1]));
		// (Where its back wheels were, and for no further than that.)
		for (const m of marks) expect(m.z + axle).toBeLessThan(goes + 0.4);
		expect(marks.length).toBeGreaterThan(3);
		const pulled = marks.length;
		props.hit(0, props.position(0), { x: 0, y: 0, z: 0 }, 60);
		const from = props.position(0).z;
		run(90);
		const braked = marks.slice(pulled).map((m) => m.z);
		expect(braked.length).toBeGreaterThan(3);
		expect(Math.max(...braked)).toBeGreaterThan(from + axle * 0.8);
		expect(Math.min(...braked)).toBeLessThan(from);
		expect(Math.max(...braked)).toBeLessThan(from + axle + stops + 0.4);
	});

	it("that's light, or standing still, leaves nothing", async () => {
		const { marks, run, send } = await place([
			{ kind: "crate", x: 0, z: 0 },
			{ kind: "van", x: 6, z: 0 },
			{ kind: "barrier", x: -6, z: 0 },
		]);
		send(0, { x: 0, y: 0.52, z: 0 }, UPRIGHT, { x: 0, z: -7 });
		run(120);
		expect(marks).toEqual([]);
	});
});

describe("prints", () => {
	/** Walks east from a point along z = 0, a foot at a time, so many steps. */
	function walk(t: Traces, x: number, steps: number, raining = false, stride = 0.7): void {
		const step = (left: boolean, at: number, y: number) =>
			t.step(0, left, { x: at, y, z: left ? -0.1 : 0.1 }, Math.PI / 2, true, raining);
		for (let k = 0; k < steps; k++) {
			const left = k % 2 === 0;
			step(left, x + (k - 0.5) * stride, 0.3);
			// (Down, and still down the frame after: that's one step.)
			for (let n = 0; n < 3; n++) step(left, x + k * stride, 0.09);
		}
	}

	it("of someone who's been in water: so many of each foot, each fainter, and none from dry ones", async () => {
		const { traces, marks, puddles } = await place([]);
		walk(traces, -6, 6);
		expect(marks).toEqual([]);
		puddles.at = (x) => (x < 1 ? 1 : 0);
		walk(traces, -2, 40);
		const { water } = STAINS.prints.steps;
		expect(marks).toHaveLength(2 * water);
		for (const shape of ["left", "right"]) {
			const of = marks.filter((m) => m.shape === shape);
			expect(of).toHaveLength(water);
			for (const [i, m] of of.entries()) {
				expect(m.of).toBe("water");
				expect(m.lasts).toBeLessThan(60);
				expect(m.x).toBeGreaterThanOrEqual(1);
				expect(m.yaw).toBeCloseTo(Math.PI / 2, 9);
				if (i > 0) expect(m.much).toBeLessThan((of[i - 1] as Mark).much);
			}
		}
	});

	it("of water aren't seen in the rain; of oil they are", async () => {
		const { traces, marks, puddles, stains } = await place([]);
		puddles.at = (x) => (x < 1 ? 1 : 0);
		walk(traces, -2, 40, true);
		expect(marks).toEqual([]);
		puddles.at = () => 0;
		stains.spread("oil", -2, 0, 1.2);
		walk(traces, -2, 40, true);
		expect(marks.length).toBe(2 * STAINS.prints.steps.oil);
		expect(new Set(marks.map((m) => m.of))).toEqual(new Set(["oil"]));
	});

	it("are pressed into dust, and carried a little way out of it", async () => {
		const { traces, marks, stains } = await place([]);
		for (let i = 0; i < 6; i++) stains.settle(0, 0, 2.5, 0.4, 0);
		walk(traces, -4, 30);
		const pressed = marks.filter((m) => m.of === "inDust");
		const carried = marks.filter((m) => m.of === "dust");
		expect(pressed.length).toBeGreaterThan(3);
		for (const m of pressed) expect(Math.abs(m.x)).toBeLessThan(2.6);
		expect(carried).toHaveLength(2 * STAINS.prints.steps.dust);
		for (const m of carried) expect(m.x).toBeGreaterThan(1);
	});

	it("are only of someone on their feet", async () => {
		const { traces, marks, puddles } = await place([]);
		puddles.at = (x) => (x < 0 ? 1 : 0);
		walk(traces, -2, 3);
		// Knocked down at the edge of it, their feet come to the ground, and are no steps.
		for (let i = 0; i < 20; i++) traces.step(0, i % 2 === 0, { x: 1 + i / 20, y: 0.08, z: 0 }, 0, false, false);
		expect(marks).toEqual([]);
	});
});

describe("dust", () => {
	it("lies where a wall has come down, as much as there was of it, and not under what's still up", async () => {
		const { traces, stains } = await place([]);
		const at = (x: number) => stains.at(x, 0, lying).dust;
		const bit = (x: number, y: number, made: "brick" | "metal" = "brick") => ({ x, y, z: 0, made });
		traces.fallen("landed", [bit(-8, 0.4)]);
		traces.fallen("landed", [bit(8, 3.2)]);
		traces.fallen("landed", [bit(8, 0.4, "metal")]);
		expect(at(-8)).toBeGreaterThan(0.15);
		expect(at(8)).toBeLessThan(0.05);
		const one = at(-8);
		for (let i = 0; i < 6; i++) traces.fallen("landed", [bit(-8.4 + i * 0.2, 0.4)]);
		expect(at(-8)).toBeGreaterThan(one * 2);
		// A whole wall's worth: nothing but dust.
		for (let i = 0; i < 20; i++) traces.fallen("landed", [bit(-8.4 + (i % 5) * 0.2, 0.4)]);
		expect(at(-8)).toBeGreaterThan(0.9);
	});

	it("lies at the foot of a boundary wall a body has cracked, out from it", async () => {
		const { traces, stains } = await place([]);
		const crack = (strength: number, z: number): SimEvent => ({
			type: "wallCrack",
			tick: 1,
			point: { x: -9, y: 1.2, z },
			normal: { x: 1, y: 0, z: 0 },
			strength,
		});
		traces.handle([crack(1, 0), crack(0.3, 6)], null);
		const { out } = STAINS.dust.wall;
		const hard = stains.at(-9 + out, 0, lying).dust;
		expect(hard).toBeGreaterThan(0.35);
		expect(stains.at(-9 + out, 6, lying).dust).toBeLessThan(hard / 2);
	});
});

describe("a new fight", () => {
	it("has nothing of the last one's going on", async () => {
		const { props, traces, stains, marks, run, wreck, puddles } = await place([
			{ kind: "car", x: 0, z: 0 },
			{ kind: "hydrant", x: 5, z: 5 },
		]);
		wreck(0);
		wreck(1);
		puddles.at = () => 1;
		traces.step(0, true, { x: 0, y: 0.3, z: 0 }, 0, true, false);
		traces.step(0, true, { x: 0, y: 0.08, z: 0 }, 0, true, false);
		run(30);
		traces.reset();
		stains.reset();
		marks.length = 0;
		puddles.at = () => 0;
		for (let t = 0; t < 200; t++) traces.update(1 / TICK_RATE, props);
		traces.step(0, true, { x: 0, y: 0.3, z: 0 }, 0, true, false);
		traces.step(0, true, { x: 0, y: 0.08, z: 0 }, 0, true, false);
		expect(stains.bytes.every((b) => b === 0)).toBe(true);
		expect(marks).toEqual([]);
	});
});
