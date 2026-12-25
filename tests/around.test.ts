import { afterAll, describe, expect, it } from "vitest";
import { AROUND, type LoopName, Loops, silence } from "../src/audio/around";
import { Sfx } from "../src/audio/sfx";
import { cityArena } from "../src/content/city";
import { defaultPair } from "../src/content/fighters";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { fakeAudio, type Made, type Param } from "./support/audio";

/** What runs on round a fight: the city, the crowd's murmur, rain, a wreck on fire, a broken main (`Loops`). */

const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

async function street(crowd = 0) {
	const arena = cityArena({ start: 0 });
	arena.crowd = crowd;
	const sim = await Sim.create({ seed: 4, fighters: defaultPair(), arena });
	sims.push(sim);
	const props = sim.props;
	if (!props) throw new Error("the street has no props");
	const sfx = new Sfx(new EventTarget() as unknown as Window);
	const locate = (p: { x: number; z: number }) => ({ pan: Math.sign(p.x), level: 1 / (1 + Math.hypot(p.x, p.z) / 40) });
	const step = () => {
		sim.step([NEUTRAL, NEUTRAL]);
		const events = sim.drainEvents();
		sfx.update(sim, 1 / 60, locate);
		return events;
	};
	/** Break the first of a kind there is (skipping some). */
	const wreck = (kind: string, skip = 0) => {
		let left = skip;
		for (let i = 0; i < props.count; i++)
			if (props.kind(i) === kind && left-- === 0) {
				props.hit(i, props.position(i), { x: 0, y: 0, z: 0 }, 1e6);
				return i;
			}
		throw new Error(`no ${kind}`);
	};
	return { sim, props, sfx, step, wreck, locate };
}

describe("a wreck on fire", () => {
	it("is heard louder and louder till it goes up, then burning on lower, till it's out", async () => {
		const { sim, sfx, step, wreck, props } = await street();
		step();
		expect(sfx.around.fire.level).toBe(0);
		const car = wreck("car");
		const heard: number[] = [];
		let went = -1;
		for (let t = 0; t < 120 && went < 0; t++) {
			if (step().some((e) => e.type === "explosion")) went = t;
			else heard.push(sfx.around.fire.level);
		}
		expect(went).toBeGreaterThan(30);
		expect(props.exploded(car)).toBe(true);
		for (const [i, level] of heard.entries()) if (i > 0) expect(level).toBeGreaterThan(heard[i - 1] as number);
		// (Three or four times what it was as it caught: it's a warning, and it has to be heard coming.)
		expect((heard.at(-1) as number) / (heard[0] as number)).toBeGreaterThan(3);
		expect(sfx.around.fire.pan).toBe(Math.sign(props.position(car).x));
		// What it leaves burning is well under the warning there was (whatever else it set off has had its own by now).
		for (let t = 0; t < 180; t++) step();
		expect(sim.fires.list.length).toBeGreaterThan(0);
		expect(sfx.around.fire.level).toBeGreaterThan(0);
		expect(sfx.around.fire.level).toBeLessThan((heard.at(-1) as number) / 2);
		for (let t = 0; t < 60 * 60 && sim.fires.list.length > 0; t++) step();
		expect(sim.fires.list).toEqual([]);
		step();
		expect(sfx.around.fire.level).toBe(0);
	});

	it("isn't held at a roar all through a pause", async () => {
		const { sim, sfx, step, wreck, locate } = await street();
		wreck("car");
		wreck("hydrant");
		for (let t = 0; t < 40; t++) step();
		const { fire, water } = sfx.around;
		const was = [fire.level, water.level];
		expect(Math.min(...was)).toBeGreaterThan(0);
		sfx.update(sim, 0, locate, { rain: 1, wet: 1, under: 0 });
		expect([fire.level, water.level]).toEqual([0, 0]);
		// (The city and the weather go on.)
		expect(sfx.around.city.level).toBe(1);
		expect(sfx.around.rain.level).toBe(1);
		sfx.update(sim, 1 / 60, locate);
		expect([fire.level, water.level]).toEqual(was);
	});
});

describe("a broken main", () => {
	it("is heard till the fight ends, from the nearest there is", async () => {
		const { sfx, step, wreck, props, locate } = await street();
		step();
		expect(sfx.around.water.level).toBe(0);
		const first = wreck("hydrant");
		step();
		const one = sfx.around.water.level;
		expect(one).toBeGreaterThan(0);
		for (let t = 0; t < 600; t++) step();
		expect(sfx.around.water.level).toBeCloseTo(one, 9);
		// (From where the main is, wherever the hydrant's gone.)
		const { x, z } = props.def(first).at;
		expect(one).toBeCloseTo(locate({ x, z }).level ** 2, 9);
		const places = [first, wreck("hydrant", 1), wreck("hydrant", 2), wreck("hydrant", 3)].map((i) => props.def(i).at);
		step();
		expect(sfx.around.water.level).toBeCloseTo(Math.max(...places.map((p) => locate(p).level ** 2)), 9);
	});
});

describe("metal along the street", () => {
	it("scrapes for as long as it's sliding, the faster the louder, and not on its wheels nor in the air", async () => {
		const { sfx, step, props } = await street();
		step();
		expect(sfx.around.drag.level).toBe(0);
		let bike = 0;
		while (props.kind(bike) !== "bike") bike++;
		// (Slung on its side across the plaza.)
		const turned = { x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 };
		const { body } = (props as unknown as { list: { body: import("@dimforge/rapier3d-simd-compat").RigidBody }[] })
			.list[bike] as { body: import("@dimforge/rapier3d-simd-compat").RigidBody };
		body.setTranslation({ x: -8, y: 1.6, z: 0 }, true);
		body.setRotation(turned, true);
		body.setLinvel({ x: 14, y: 0, z: 0 }, true);
		step();
		expect(sfx.around.drag.level, "up in the air").toBe(0);
		const heard: number[] = [];
		for (let t = 0; t < 240; t++) {
			step();
			heard.push(sfx.around.drag.level);
		}
		const most = Math.max(...heard);
		expect(most).toBeGreaterThan(0.1);
		expect(heard.at(-1), "come to rest").toBe(0);
		const at = heard.indexOf(most);
		const later = heard.slice(at).find((v) => v > 0 && v < most / 2);
		expect(later).toBeDefined();
	});
});

describe("a junction box broken open", () => {
	it("is heard rising till it goes off, and then no more", async () => {
		const { sfx, step, wreck } = await street();
		step();
		expect(sfx.around.live.level).toBe(0);
		wreck("junction");
		const heard: number[] = [];
		let off = -1;
		for (let t = 0; t < 90 && off < 0; t++) {
			if (step().some((e) => e.type === "shock")) off = t;
			else heard.push(sfx.around.live.level);
		}
		expect(off).toBeGreaterThan(20);
		expect(heard[1]).toBeGreaterThan(0);
		expect(heard.at(-1) as number).toBeGreaterThan(1.5 * (heard[1] as number));
		step();
		expect(sfx.around.live.level).toBe(0);
	});
});

describe("a car somebody drives off in", () => {
	it("is heard from when it pulls away till it's stopped, its engine turning faster the faster it goes", async () => {
		const { sim, props, sfx, step } = await street(1);
		const g = sim.getaway;
		if (!g) throw new Error("nobody's in a car");
		const { engine } = sfx.around;
		while (g.phase === "parked" || g.phase === "starting") {
			expect(engine.level).toBe(0);
			if (sim.tick >= 120) sim.crowd?.scare("loud", props.position(g.car), 1);
			step();
		}
		expect(g.phase).toBe("going");
		const idle = { ...engine };
		expect(idle.level).toBeGreaterThan(0);
		for (let t = 0; t < 50; t++) step();
		expect(engine.turns).toBeGreaterThan((idle.turns ?? 1) * 1.3);
		// (It changes up: slower for a moment, though the car's going faster.)
		let last = engine.turns ?? 1;
		let changed = false;
		for (let t = 0; t < 40; t++) {
			step();
			changed ||= (engine.turns ?? 1) < last - 0.2;
			last = engine.turns ?? 1;
		}
		expect(changed).toBe(true);
		props.hit(g.car, props.position(g.car), { x: 0, y: 0, z: 0 }, 60);
		for (let t = 0; t < 4; t++) step();
		expect(engine.level).toBe(0);
	});
});

describe("the weather", () => {
	it("is heard as the picture has it: rain where the light has rain, dulled under a roof", async () => {
		const { sim, sfx, locate } = await street();
		const at = (rain: number, under: number) => {
			sfx.update(sim, 1 / 60, locate, { rain, wet: rain, under });
			return { ...sfx.around.rain };
		};
		expect(at(0, 0).level).toBe(0);
		expect(at(1, 0)).toEqual({ level: 1, pan: 0, dull: 0 });
		expect(at(1, 1)).toEqual({ level: 1, pan: 0, dull: 1 });
		// (A movie with a sound of its own has its own wind, and none of this.)
		sfx.record(() => 0);
		sfx.setMovie("duel");
		at(1, 0);
		for (const name in sfx.around) expect(sfx.around[name as LoopName].level, name).toBe(0);
	});
});

describe("the loops", () => {
	/** What a loop's own way out is told: its level in the clear and dulled, and its side. */
	const told = (made: Made[]) => made.flatMap((n) => Object.values(n.params)).flatMap((p: Param) => p.moves);

	it("are made once, running and silent; after that only how loud each is and where it is ever change", () => {
		const { ctx, made } = fakeAudio();
		const loops = new Loops(ctx, ctx.destination);
		const sources = made.filter((n) => n.kind === "BufferSource");
		expect(sources.length).toBeGreaterThanOrEqual(Object.keys(AROUND).length);
		for (const s of sources) {
			expect(s.loop).toBe(true);
			expect(s.started).toBe(0);
			expect(s.stopped).toBe(null);
		}
		const count = made.length;
		const now = silence();
		loops.set(now, 1);
		expect(told(made), "nothing to hear yet").toEqual([]);
		for (const name in now) Object.assign(now[name as LoopName], { level: 1, pan: 0.5 });
		loops.set(now, 2);
		// (Each brought up in the clear, and over to its side: two settings each.)
		expect(told(made).length).toBe(2 * Object.keys(now).length);
		expect(told(made).every((m) => m.at === 2)).toBe(true);
		loops.set(now, 3);
		expect(told(made).length, "nothing has changed").toBe(2 * Object.keys(now).length);
		now.rain.dull = 1;
		loops.set(now, 4);
		expect(
			told(made)
				.filter((m) => m.at === 4)
				.map((m) => m.to)
				.sort(),
		).toEqual([0, AROUND.rain.dulled]);
		expect(made.length, "nothing was made for it").toBe(count);
	});

	it("have no seam: a loop's end runs on into its start", () => {
		const { ctx, made } = fakeAudio(8000);
		new Loops(ctx, ctx.destination);
		const buffers = made.filter((n) => n.kind === "BufferSource").map((n) => n.buffer as AudioBuffer);
		for (const b of buffers) {
			const d = b.getChannelData(0);
			// (The step from the last sample to the first is no bigger than the steps there are inside it.)
			let most = 0;
			for (let i = 1; i < d.length; i++) most = Math.max(most, Math.abs((d[i] as number) - (d[i - 1] as number)));
			expect(Math.abs((d[0] as number) - (d[d.length - 1] as number))).toBeLessThanOrEqual(most);
			expect(d.every(Number.isFinite)).toBe(true);
			expect(most).toBeGreaterThan(0);
		}
	});
});
