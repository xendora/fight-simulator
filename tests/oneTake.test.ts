import { PerspectiveCamera } from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { isCity } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { pitArena } from "../src/content/pit";
import { SCENES, type Scene } from "../src/content/scenes";
import { benchFor, castFor, movieRules, stageFor } from "../src/content/stage";
import { CityView } from "../src/render/cityView";
import { type Blocker, blockedAlong, CUTTING, Director } from "../src/render/director";
import { type Obstacle, streetObstacles } from "../src/render/fightCamera";
import { type Car, carsIn, ONE_TAKE, OneTake, through } from "../src/render/oneTake";
import { Choreography } from "../src/sim/ai/choreographer";
import type { PropBox } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { BULLET, SlowMotion } from "../src/slowmo";
import { standInCanvas } from "./support/canvas";
import { WHOLE_ROUNDS } from "./support/limits";

/** The rumble's camera: one shot from beginning to end, steady, and never in anything solid. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const FRAME = 1 / 30;
const DEG = Math.PI / 180;

/** Where a point is in a car's own frame, along the ground. */
function inFrame(car: Readonly<Car>, p: Readonly<{ x: number; z: number }>) {
	const [c, n] = [Math.cos(car.yaw), Math.sin(car.yaw)];
	const [x, z] = [p.x - car.x, p.z - car.z];
	return { x: x * c - z * n, z: x * n + z * c };
}

/** Is it in the car's body: within its sides, and not over its roof? */
function within(car: Readonly<Car>, p: Readonly<Vec3>): boolean {
	const at = inFrame(car, p);
	return p.y < car.top && Math.abs(at.x) < car.halfX - 0.1 && Math.abs(at.z) < car.halfZ - 0.1;
}

const two = (ax: number, az: number, bx: number, bz: number) => ({
	feet: [
		{ x: ax, y: 0, z: az },
		{ x: bx, y: 0, z: bz },
	] as [Vec3, Vec3],
	height: [1.8, 1.8] as [number, number],
	flying: [null, null] as [null, null],
});

describe("the one take", () => {
	beforeAll(() => standInCanvas());

	// (How often it's drawn changes the way the camera goes. So: as a slow computer has it, and as a good one does.)
	it.each([24, 60])(
		"is one steady shot over the whole film at %i pictures a second: no jump, no whip round, and both of them in it",
		{
			timeout: WHOLE_ROUNDS,
		},
		async (rate) => {
			const FRAME = 1 / rate;
			// (As the app runs it: time slowed for the blows, the camera on its own clock.)
			const scene = SCENES.find((s) => s.cast) as Scene;
			const sim = await Sim.create({
				seed: scene.seed,
				fighters: castFor(scene, heroes()),
				bench: benchFor(scene),
				arena: stageFor(scene),
				rules: movieRules(scene),
			});
			sims.push(sim);
			const script = new Choreography(scene, scene.seed, sim);
			const slow = new SlowMotion();
			slow.bullet = true;
			slow.everyHit = BULLET.hit;
			const director = new Director();
			director.reset();
			director.cutting = CUTTING.rumble;
			director.rig.opens = scene.opens ?? null;
			const city = isCity(sim.arena) && sim.destruction ? new CityView(sim.arena, sim.destruction) : null;
			expect(city).not.toBeNull();
			director.sight = (from, to) => city?.clearTo(from, to) ?? 1;
			const things: Obstacle[] = [];
			const blockers: Blocker[] = [];
			director.blocked = (from, to) => blockedAlong(from, to, blockers, blockers.length);
			const camera = new PerspectiveCamera(50, 1920 / 800, 0.1, 500);
			const boxes: PropBox[] = [];
			const was = { at: camera.position.clone(), way: camera.quaternion.clone(), on: false };
			const seen = {
				frames: 0,
				out: 0,
				fastest: 0,
				sharpest: 0,
				stopped: 0,
				longest: 0,
				swings: 0,
				last: -1,
				alone: 0,
				kills: 0,
				unseen: 0,
				fell: 0,
				lost: 0,
			};
			let [beat, due] = [-1, 0];
			for (let frame = 0; !script.over && frame < 400 / FRAME; frame++) {
				due += FRAME * slow.scale;
				slow.advance(FRAME);
				for (; due >= 1 / 60 && !script.over; due -= 1 / 60) {
					script.setRules(sim.rules, sim.fighters, sim.arena.halfSize);
					sim.step(script.think(sim.tick, sim.fighters[0], sim.fighters[1], sim.props ?? undefined));
				}
				const events = sim.drainEvents();
				if (script.beat !== beat && script.current) {
					beat = script.beat;
					slow.pace = script.current.pace ?? 1;
					if (script.current.shot) director.cue(script.current.shot, script.current.who);
				}
				if (script.coming(sim.fighters)) slow.windUp();
				slow.watch(events);
				director.handle(events);
				director.bullet = slow.moment;
				if (slow.moment && slow.moment.id !== seen.last) {
					seen.last = slow.moment.id;
					seen.swings++;
				}
				director.rig.cars = carsIn(sim.props, boxes);
				const [a, b] = sim.fighters;
				const n = streetObstacles(sim.props, a.pos, boxes, things);
				blockers.length = 0;
				for (const { x, z, yaw, halfX, halfZ, top } of things.slice(0, n))
					blockers.push({ x, z, yaw, halfX, halfZ, bottom: -1, top });
				director.update(
					camera,
					{ feet: [a.pos, b.pos], height: [1.8, 1.8], flying: [null, null], dead: sim.laid.map((l) => l.pos) },
					FRAME,
				);
				camera.updateMatrixWorld();
				expect(Number.isFinite(camera.position.lengthSq() + camera.fov)).toBe(true);
				if (was.on) {
					seen.fastest = Math.max(seen.fastest, camera.position.distanceTo(was.at) / FRAME);
					seen.sharpest = Math.max(seen.sharpest, camera.quaternion.angleTo(was.way) / DEG / FRAME);
				}
				was.at.copy(camera.position);
				was.way.copy(camera.quaternion);
				was.on = true;
				seen.stopped = director.rig.cars.some((car) => within(car, camera.position)) ? seen.stopped + FRAME : 0;
				seen.longest = Math.max(seen.longest, seen.stopped);
				// A knockout, from the blow's being on its way: is there anything in front of either of them?
				const kill = director.rig.swinging;
				if (kill === "ko" || kill === "windUp") {
					seen.kills++;
					const eye = camera.position;
					const hides = (f: (typeof sim.fighters)[number]) =>
						(["ko", "knockdown"].includes(f.action.kind) ? [0.3] : [0.8, 1.6]).some((y) => {
							const p = { x: f.pos.x, y: f.pos.y + y, z: f.pos.z };
							return (city?.clearTo(eye, p) ?? 1) < 0.97 || blockedAlong(p, eye, blockers, blockers.length) < 1;
						});
					if (hides(a) || hides(b)) seen.unseen++;
				}
				// And then whoever it has knocked out: are they in the picture?
				const down = a.koed ? a : b.koed ? b : null;
				seen.fell = down ? seen.fell + FRAME : 0;
				if (down && seen.fell < 1.5) {
					const { x, y, z } = camera.position
						.clone()
						.set(down.pos.x, down.pos.y + 0.5, down.pos.z)
						.project(camera);
					if (Math.abs(x) > 1 || Math.abs(y) > 1 || z > 1) seen.lost++;
				}
				// (Somebody on their way down out of the sky isn't in it yet.)
				if (!director.rig.both || a.koed || b.koed || Math.max(a.pos.y, b.pos.y) > 4) continue;
				seen.frames++;
				const p = camera.position.clone();
				// (Thrown right across the place, there's only whoever went to be seen: see `ONE_TAKE.reach`.)
				const { with: only } = director.rig;
				if (only !== null) seen.alone++;
				const seeing = only === null ? [a, b] : [sim.fighters[only]];
				const inIt = seeing.every((f) => {
					const { x, y, z } = p.set(f.pos.x, f.pos.y + 1.1, f.pos.z).project(camera);
					return Math.abs(x) < 1 && Math.abs(y) < 1 && z < 1;
				});
				if (!inIt) seen.out++;
			}
			expect(script.over).toBe(true);
			// It's the director's own shots that cut: there are none.
			expect(director.cuts).toBe(0);
			expect(seen.swings).toBeGreaterThan(20);
			expect(seen.fastest).toBeLessThan(20);
			expect(seen.sharpest).toBeLessThan(170);
			expect(seen.frames * FRAME).toBeGreaterThan(165);
			expect(seen.out / seen.frames).toBeLessThan(0.05);
			expect(seen.alone / seen.frames).toBeLessThan(0.12);
			// Every knockout's there to be seen.
			expect(seen.kills * FRAME).toBeGreaterThan(4);
			expect(seen.unseen).toBe(0);
			expect(seen.lost).toBe(0);
			// (Through a car, but never stopping in one.)
			expect(seen.longest).toBeLessThan(1.5);
		},
	);

	it("comes in at the start by a car's windows, in at one side and out at the other", async () => {
		const scene = SCENES.find((s) => s.cast) as Scene;
		const sim = await Sim.create({ arena: pitArena() });
		sims.push(sim);
		const cars = carsIn(sim.props, []);
		const { by } = scene.opens as NonNullable<Scene["opens"]>;
		const inside: { car: Car; x: number; y: number; z: number }[] = [];
		for (let t = 0; t <= 1; t += 0.002) {
			const p = through(by, t);
			const car = cars.find((c) => within({ ...c, halfX: c.halfX + 0.1, halfZ: c.halfZ + 0.1 }, p));
			if (car) inside.push({ car, y: p.y, ...inFrame(car, p) });
		}
		expect(new Set(inside.map((i) => i.car)).size).toBe(1);
		const [first, last] = [inside[0], inside.at(-1)] as [(typeof inside)[0], (typeof inside)[0]];
		// Right through it, from side to side.
		expect(Math.sign(first.x)).toBe(-Math.sign(last.x));
		for (const end of [first, last]) {
			const { window, halfX } = end.car;
			expect(Math.abs(end.x)).toBeGreaterThan(halfX - 0.06);
			expect(Math.abs(end.y - (window?.y ?? 0))).toBeLessThan(0.14);
			expect(Math.abs(end.z - (window?.along ?? 9))).toBeLessThan(0.42);
		}
	});

	it("gets past a car by its windows or over its roof, never through the metal, and doesn't stop in it", () => {
		const rests: number[] = [];
		let [throughs, metal] = [0, 0];
		for (const window of [{ y: 1.17, along: 0.28 }, null])
			for (const yaw of [0, 0.5, 1.2, 2.4])
				for (const [x, z] of [
					[0, 4],
					[1.5, 4.5],
					[-2, 3.5],
				] as const) {
					const rig = new OneTake();
					const camera = new PerspectiveCamera(50, 2.4, 0.1, 100);
					// (They run round the far side of the car, and it goes with them.)
					const car: Car = { x, z, yaw, halfX: 0.95, halfZ: 2.15, top: 1.46, window };
					rig.cars = [car];
					let [inIt, longest] = [0, 0];
					for (let i = 0; i < 60 * 9; i++) {
						const turn = Math.min(1, Math.max(0, i / 60 - 2) / 4) * Math.PI;
						const [c, n] = [Math.cos(turn), Math.sin(turn)];
						rig.update(camera, two(-1.2 * c, -1.2 * n, 1.2 * c, 1.2 * n), 1 / 60, null, null, null);
						if (within(car, camera.position)) {
							longest = Math.max(longest, ++inIt);
							const y = camera.position.y;
							if (Math.abs(y - 1.17) > 0.32) metal++;
						} else inIt = 0;
					}
					rests.push(longest / 60);
					throughs += rig.through;
				}
		expect(throughs).toBeGreaterThan(0);
		expect(metal).toBe(0);
		expect(Math.max(...rests)).toBeLessThan(2);
	});

	it("goes round a knockout, one way and smoothly, as time all but stops for it", () => {
		const rig = new OneTake();
		const camera = new PerspectiveCamera(50, 2.4, 0.1, 100);
		const s = two(-0.5, 0, 0.5, 0);
		for (let i = 0; i < 90; i++) rig.update(camera, s, FRAME, null, null, null);
		const angle = () => Math.atan2(camera.position.x, camera.position.z);
		let [last, whole, back] = [angle(), 0, 0];
		const moment = { id: 1, kind: "ko" } as const;
		for (let i = 0; i < (BULLET.ko.at(-1)?.[0] ?? 0) * 30; i++) {
			rig.update(camera, s, FRAME, moment, null, null);
			const now = angle();
			const step = Math.atan2(Math.sin(now - last), Math.cos(now - last));
			if (Math.sign(step) === -Math.sign(whole)) back += Math.abs(step);
			whole += step;
			last = now;
		}
		expect(Math.abs(whole)).toBeGreaterThan(1.5);
		expect(back).toBeLessThan(0.02);
		expect(rig.swinging === null || rig.swinging === "ko").toBe(true);
	});

	it("goes round to where it sees them both, if there is something in front of one of them", () => {
		const director = new Director();
		director.reset();
		director.cutting = CUTTING.rumble;
		const camera = new PerspectiveCamera(50, 2.4, 0.1, 100);
		const s = two(-1.5, 0, 1.5, 0);
		const run = () => {
			for (let i = 0; i < 150; i++) director.update(camera, s, FRAME);
			return camera.position.clone();
		};
		const open = run();
		// A van's end between it and one of them.
		const at = open.clone().lerp(camera.position.clone().set(1.5, 1, 0), 0.5);
		const van: Blocker = { x: at.x, z: at.z, yaw: 0, halfX: 0.7, halfZ: 0.7, bottom: 0, top: 2 };
		director.blocked = (from, to) => blockedAlong(from, to, [van], 1);
		const round = run();
		expect(round.distanceTo(open)).toBeGreaterThan(0.5);
		for (const f of s.feet)
			for (const y of [0.8, 1.6]) expect(blockedAlong({ ...f, y }, round, [van], 1), `${f.x} ${y}`).toBe(1);
	});

	it("never goes through a wall", () => {
		const rig = new OneTake();
		const camera = new PerspectiveCamera(50, 2.4, 0.1, 100);
		// (All of the place beyond z = 3 is behind a wall, too high to go over.)
		const sight = (from: Readonly<Vec3>, to: Readonly<Vec3>) => {
			if (from.z > 3 === to.z > 3) return 1;
			return Math.abs((3 - from.z) / (to.z - from.z));
		};
		for (let i = 0; i < 600; i++) {
			const x = 3 * Math.sin(i / 40);
			rig.update(camera, two(x - 1, 1.5, x + 1, 1), FRAME, null, sight, null);
			expect(camera.position.z, `${i}`).toBeLessThan(3 - ONE_TAKE.margin / 2);
		}
	});
});
