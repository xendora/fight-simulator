import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { MOVIE, SCENES, type Scene, SHOT_KINDS } from "../src/content/scenes";
import { muxMp4, readBoxes } from "../src/movie/mp4";
import { type Blocker, blockedAlong, frameShot, placeClear } from "../src/render/director";
import { Choreography, checkScene } from "../src/sim/ai/choreographer";
import type { SimEvent } from "../src/sim/events";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Play a scene as the app does (its rules set each tick by the script); what happened, and how it ended. */
async function play(scene: Scene) {
	const defs = heroes();
	// (As the app sets it up: the scene's crowd and where its fighters start.)
	const arena = cityArena();
	if (scene.crowd !== undefined) arena.crowd = scene.crowd;
	if (scene.spawns)
		arena.spawns = [
			{ x: scene.spawns[0].x, y: 0, z: scene.spawns[0].z },
			{ x: scene.spawns[1].x, y: 0, z: scene.spawns[1].z },
		];
	const sim = await Sim.create({
		seed: scene.seed,
		fighters: defs,
		arena,
		rules: { damageScale: scene.damage, noKoBefore: Number.MAX_SAFE_INTEGER, freeSuper: true },
	});
	sims.push(sim);
	const script = new Choreography(scene, scene.seed, sim);
	const events: SimEvent[] = [];
	let koTick = -1;
	let koBeat = -1;
	while (sim.tick < MOVIE.longest * 60) {
		script.setRules(sim.rules, sim.fighters, sim.arena.halfSize);
		sim.step(script.think(sim.tick, sim.fighters[0], sim.fighters[1], sim.props ?? undefined));
		for (const e of sim.drainEvents()) {
			events.push(e);
			if (e.type === "ko" && koTick < 0) {
				koTick = sim.tick;
				koBeat = script.beat;
			}
		}
		if (koTick >= 0 && sim.tick > koTick + 60) break;
	}
	return { sim, script, events, koTick, koBeat };
}

describe("movies", () => {
	it("every scene asks only for strings its fighters have, and has a finish", () => {
		const [a, b] = heroes();
		for (const scene of SCENES) expect(checkScene(scene, [a.moveset, b.moveset]), scene.id).toEqual([]);
	});

	for (const scene of SCENES) {
		it(`${scene.id} plays every beat through, and ends in a knockout at its finish`, async () => {
			const { script, events, koTick, koBeat } = await play(scene);
			// (Every beat got done: none was given up on for taking too long.)
			expect(script.log.filter((l) => !l.done).map((l) => l.beat)).toEqual([]);
			expect(koTick).toBeGreaterThan(0);
			const finish = scene.beats.findIndex((b) => b.finish);
			expect(koBeat).toBeGreaterThanOrEqual(finish);
			// Nobody went down before it.
			const kos = events.filter((e) => e.type === "ko");
			expect(kos.length).toBe(1);
			// And the strikes it asks for land: most of the beats that attack hit someone.
			const hits = events.filter((e) => e.type === "hit").length;
			expect(hits).toBeGreaterThan(scene.beats.length);
		}, 120_000);
	}

	it("the same scene plays out the same way every time", async () => {
		const scene = SCENES[0] as Scene;
		const one = await play(scene);
		const two = await play(scene);
		expect(two.koTick).toBe(one.koTick);
		expect(two.sim.hash()).toBe(one.sim.hash());
	}, 120_000);

	it("a super hurl knocks out against the wall at the end of its flight, not as it's let go", async () => {
		const scene = SCENES.find((s) =>
			s.beats.some((b) => b.finish && b.act.do === "grab" && b.act.finish === "superHurl"),
		);
		if (!scene) return;
		const { events, koTick } = await play(scene);
		const hurl = events.find((e) => e.type === "superHurl");
		expect(hurl).toBeDefined();
		expect(koTick).toBeGreaterThan((hurl as SimEvent).tick + 10);
	}, 120_000);
});

describe("the director", () => {
	const subjects = {
		feet: [
			{ x: -2, y: 0, z: 0 },
			{ x: 2, y: 0, z: 0 },
		] as [Vec3, Vec3],
		height: [1.8, 1.9] as [number, number],
		flying: [null, { x: 1, z: 0 }] as [null, { x: number; z: number }],
	};

	it("every shot looks toward the fighter it's on, from somewhere else", () => {
		for (const kind of SHOT_KINDS) {
			for (const side of [1, -1] as const) {
				const take = { kind, on: 1 as const, t: 1, hold: 2, side, baseX: 1, baseZ: 0, scripted: false };
				const f = frameShot(take, subjects);
				const away = Math.hypot(f.eye.x - f.look.x, f.eye.y - f.look.y, f.eye.z - f.look.z);
				// (Even the closest, on the eyes, is most of a metre off.)
				expect(away, kind).toBeGreaterThan(0.6);
				// (Looking at them or the two of them, within a few metres of the one it's on.)
				const on = subjects.feet[1];
				expect(Math.hypot(f.look.x - on.x, f.look.z - on.z), kind).toBeLessThan(5);
				expect(f.eye.y, kind).toBeGreaterThan(0);
			}
		}
	});

	it("never goes into a wall: it comes in to this side of it", () => {
		// A wall across x = 3 (the camera wants to be beyond it).
		const sight = (from: Readonly<Vec3>, to: Readonly<Vec3>) => {
			if ((from.x - 3) * (to.x - 3) >= 0) return 1;
			return (3 - from.x) / (to.x - from.x);
		};
		const f = { eye: { x: 10, y: 2, z: 0 }, look: { x: 0, y: 1, z: 0 }, fov: 40, roll: 0 };
		placeClear(f, sight);
		expect(f.eye.x).toBeLessThan(3);
		expect(f.eye.x).toBeGreaterThan(2);
	});

	it("comes in front of a car in the way, or rises to look over it", () => {
		const car: Blocker = { x: 5, z: 0, yaw: 0, halfX: 1, halfZ: 2, bottom: 0, top: 1.5 };
		const blocked = (from: Readonly<Vec3>, to: Readonly<Vec3>) => blockedAlong(from, to, [car], 1);
		expect(blocked({ x: 0, y: 1, z: 0 }, { x: 10, y: 1, z: 0 })).toBeCloseTo(0.4, 5);
		expect(blocked({ x: 0, y: 1, z: 0 }, { x: 10, y: 5, z: 0 })).toBe(1);
		// Near the camera, far from them: it comes in front of it.
		const near2 = (from: Readonly<Vec3>, to: Readonly<Vec3>) => blockedAlong(from, to, [{ ...car, x: 15 }], 1);
		const far = { eye: { x: 20, y: 1, z: 0 }, look: { x: 0, y: 1, z: 0 }, fov: 40, roll: 0 };
		placeClear(far, null, near2);
		expect(far.eye.x).toBeLessThan(14);
		expect(far.eye.y).toBe(1);
		expect(near2(far.look, far.eye)).toBe(1);
		// Right by them, so that in front of it would be on top of them: it looks over it.
		const close = (from: Readonly<Vec3>, to: Readonly<Vec3>) => blockedAlong(from, to, [{ ...car, x: 2 }], 1);
		const near = { eye: { x: 7, y: 1, z: 0 }, look: { x: 0, y: 1, z: 0 }, fov: 40, roll: 0 };
		placeClear(near, null, close);
		expect(close(near.look, near.eye)).toBe(1);
		expect(near.eye.x).toBe(7);
		expect(near.eye.y).toBeGreaterThan(1.5);
	});
});

describe("the film's file", () => {
	it("is an MP4 with one video track, its frames in one chunk and the index after", () => {
		const avcC = new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe1, 0, 0]);
		const samples = Array.from({ length: 5 }, (_, i) => ({
			data: new Uint8Array(100 + i).fill(i),
			duration: 3000,
			key: i === 0,
		}));
		const file = muxMp4({ width: 1920, height: 800, timescale: 90_000, avcC, samples });
		const boxes = readBoxes(file);
		expect(boxes.map((b) => b.type)).toEqual(["ftyp", "mdat", "moov"]);
		const find = (list: typeof boxes, path: string[]): (typeof boxes)[number] | undefined => {
			const [head, ...rest] = path;
			const b = list.find((x) => x.type === head);
			return rest.length === 0 || !b?.children ? b : find(b.children, rest);
		};
		for (const box of ["stsd", "stts", "stss", "stsc", "stsz", "stco"])
			expect(find(boxes, ["moov", "trak", "mdia", "minf", "stbl", box]), box).toBeDefined();
		// The frames are where the index says: just after mdat's header.
		const mdat = boxes[1] as (typeof boxes)[number];
		expect(mdat.size).toBe(8 + samples.reduce((n, s) => n + s.data.length, 0));
		const at = (boxes[0] as (typeof boxes)[number]).size + 8;
		expect(file[at]).toBe(0);
		expect(file[at + 100]).toBe(1);
	});
});
