import { afterEach, describe, expect, it, vi } from "vitest";
import { Sfx } from "../src/audio/sfx";
import { heroes } from "../src/content/fighters";
import type { SimEvent } from "../src/sim/events";
import type { Sim } from "../src/sim/sim";

/**
 * The crowd, heard (Sfx.crowdSound): with no audio context nothing plays,
 * but what would have is counted, so it can be checked without a sound.
 */
afterEach(() => {
	vi.restoreAllMocks();
});

type Person = { x: number; y: number; z: number; mood: string; cheer: number; lean: number };

/** A fight at the middle of the street, and a crowd round it: `n` watching, from 8 m off. */
function scene(n: number) {
	const people: Person[] = Array.from({ length: n }, (_, i) => ({
		x: 8 * Math.cos(i),
		y: 0,
		z: 8 * Math.sin(i),
		mood: "watch",
		cheer: 0,
		lean: 0,
	}));
	const [kestrel, basalt] = heroes();
	const fighter = (index: number, x: number, def: unknown) => ({
		index,
		pos: { x, y: 0, z: 0 },
		vel: { x: 0, y: 0, z: 0 },
		grounded: true,
		action: { kind: "free" },
		def,
	});
	const sim = {
		crowd: { people },
		fighters: [fighter(0, -1, kestrel), fighter(1, 1, basalt)],
		props: null,
	} as unknown as Sim;
	const sfx = new Sfx(new EventTarget() as unknown as Window);
	const locate = () => ({ pan: 0, level: 1 });
	const frame = (seconds = 1 / 60) => sfx.update(sim, seconds, locate);
	return { people, sim, sfx, locate, frame };
}

describe("the crowd, heard", () => {
	it("cheers when those on a side start to, no more than once in a while, however many start", () => {
		const { people, sfx, frame } = scene(12);
		frame();
		for (const p of people.slice(0, 6)) p.cheer = 1.2;
		frame();
		expect(sfx.played["crowd:cheer"]).toBe(1);
		// More starting at once, straight after: they're in the next cheer, not one of their own each.
		for (const p of people.slice(6)) p.cheer = 1.2;
		frame();
		frame();
		expect(sfx.played["crowd:cheer"]).toBe(1);
		for (let t = 0; t < 40; t++) frame();
		expect(sfx.played["crowd:cheer"]).toBe(2);
	});

	it("screams when someone calm is scared off, flung or grabbed, a few at a time, not all at once", () => {
		vi.spyOn(Math, "random").mockReturnValue(0.1);
		const { people, sfx, frame } = scene(12);
		frame();
		for (const p of people) p.mood = "flee";
		frame();
		expect(sfx.played["crowd:scream"]).toBe(1);
		// (Running on isn't screaming again.)
		for (let t = 0; t < 60; t++) frame();
		expect(sfx.played["crowd:scream"]).toBe(1);
	});

	it("groans as one of them comes down hurt, not all of them at once; and the dead don't", () => {
		const { sim, sfx, locate, frame } = scene(4);
		frame();
		const down = (type: "bystanderHurt" | "bystanderDown") =>
			sfx.handle([{ type, tick: 0, who: 1, point: { x: 8, y: 0, z: 0 }, by: 0 }], sim, locate);
		down("bystanderDown");
		expect(sfx.played["crowd:groan"]).toBeUndefined();
		down("bystanderHurt");
		down("bystanderHurt");
		expect(sfx.played["crowd:groan"]).toBe(1);
		for (let t = 0; t < 40; t++) frame();
		down("bystanderHurt");
		expect(sfx.played["crowd:groan"]).toBe(2);
	});

	it("draws breath a beat after a heavy blow, and roars at a knockout, if anyone's watching", () => {
		const { sim, sfx, locate, frame } = scene(10);
		frame();
		const heavy = {
			type: "hit",
			attacker: 1,
			victim: 0,
			move: "headbutt",
			strength: 0.95,
			counter: false,
			point: { x: 0, y: 1.4, z: 0 },
		} as unknown as SimEvent;
		sfx.handle([heavy], sim, locate);
		frame();
		expect(sfx.played["crowd:gasp"] ?? 0).toBe(0);
		for (let t = 0; t < 12; t++) frame();
		expect(sfx.played["crowd:gasp"]).toBe(1);
		sfx.handle([{ type: "ko", victim: 0 } as unknown as SimEvent], sim, locate);
		for (let t = 0; t < 30; t++) frame();
		expect(sfx.played["crowd:roar"]).toBe(1);
		// Nobody watching: nothing.
		const empty = scene(0);
		empty.frame();
		empty.sfx.handle([heavy], empty.sim, empty.locate);
		for (let t = 0; t < 20; t++) empty.frame();
		expect(empty.sfx.played["crowd:gasp"] ?? 0).toBe(0);
	});
});
