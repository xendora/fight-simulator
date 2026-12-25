import { PerspectiveCamera, Vector3 } from "three";
import { afterEach, describe, expect, it } from "vitest";
import { cityArena, isCity } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { FightCamera, type Obstacle } from "../src/render/fightCamera";
import { SIDE } from "../src/render/sideView";
import { buildRound } from "../src/round";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { centreOffset } from "../src/sim/fighter";
import { Sim } from "../src/sim/sim";
import { angleDelta, type Vec3 } from "../src/sim/vec";
import { boxSight, deepIn, SideShot, type Solid } from "./support/camera";
import { WHOLE_ROUNDS } from "./support/limits";

const DT = 1 / 60;
const at = (x: number, z: number, y = 0): Vec3 => ({ x, y, z });
const bodies = (a: Vec3, b: Vec3) => [a, b].flatMap((p) => [p, { x: p.x, y: p.y + 1.8, z: p.z }]);

/** The side-on view of two of them, with a few walls about and things in the street. */
class Shot {
	readonly cam = new FightCamera();
	readonly camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
	private readonly sight: ReturnType<typeof boxSight>;
	/** How deep in a wall it has ever been (metres). */
	deepest = Number.NEGATIVE_INFINITY;

	constructor(
		private readonly walls: readonly Solid[] = [],
		private readonly street: readonly Obstacle[] = [],
	) {
		this.sight = boxSight(walls);
		if (walls.length > 0) this.cam.sight = this.sight;
	}

	frame(a: Vec3, b: Vec3, dt = DT): this {
		this.cam.update(this.camera, a, b, bodies(a, b), dt, this.street);
		this.camera.updateMatrixWorld();
		this.deepest = Math.max(this.deepest, deepIn(this.eye, this.walls));
		return this;
	}

	hold(a: Vec3, b: Vec3, seconds: number): this {
		for (let t = 0; t < seconds / DT; t++) this.frame(a, b);
		return this;
	}

	get eye(): Vec3 {
		const { x, y, z } = this.camera.position;
		return { x, y, z };
	}

	/** Which way it is from them to it (a yaw). */
	from(a: Vec3, b: Vec3): number {
		return Math.atan2(this.eye.x - (a.x + b.x) / 2, this.eye.z - (a.z + b.z) / 2);
	}

	/** How far off the very side of them it is (radians, 0 to a quarter turn). */
	off(a: Vec3, b: Vec3): number {
		const round = Math.abs(angleDelta(Math.atan2(-(b.z - a.z), b.x - a.x), this.from(a, b)));
		return Math.min(round, Math.PI - round);
	}

	/** The nearest to the picture's edge anything of either is (1: at it). */
	edge(a: Vec3, b: Vec3): number {
		let worst = 0;
		for (const p of bodies(a, b)) {
			const v = new Vector3(p.x, p.y, p.z).project(this.camera);
			if (v.z >= 1) return Number.POSITIVE_INFINITY;
			worst = Math.max(worst, Math.abs(v.x), Math.abs(v.y));
		}
		return worst;
	}

	/** Is this one's chest and head in plain sight of it? */
	sees(p: Vec3): boolean {
		return [1.2, 1.6].every((up) => this.sight({ x: p.x, y: p.y + up, z: p.z }, this.eye) === 1);
	}
}

/** A long wall along the x axis, from `z` on and `deep` metres through. */
const along = (z: number, deep = 4, tall = 30): Solid => ({
	min: { x: -40, y: 0, z: Math.min(z, z + deep) },
	max: { x: 40, y: tall, z: Math.max(z, z + deep) },
});

describe("the view from the side", () => {
	it("has the first of them on the left as a fight starts, from right at the side of them, a good size", () => {
		for (const turn of [0, 1, 2.5, 4]) {
			const a = at(-3 * Math.cos(turn), 3 * Math.sin(turn));
			const b = at(3 * Math.cos(turn), -3 * Math.sin(turn));
			const shot = new Shot().frame(a, b);
			expect(shot.off(a, b)).toBeLessThan(0.05);
			const [left, right] = [a, b].map((p) => new Vector3(p.x, 1, p.z).project(shot.camera).x) as [number, number];
			expect(left).toBeLessThan(-0.2);
			expect(right).toBeGreaterThan(0.2);
			expect(shot.edge(a, b)).toBeLessThan(0.7);
			const [feet, head] = [0, 1.8].map((y) => new Vector3(a.x, y, a.z).project(shot.camera).y) as [number, number];
			expect((head - feet) / 2).toBeGreaterThan(0.25);
		}
	});

	it("isn't for ever turning as they step round each other in close, but goes round with them", () => {
		const shot = new Shot();
		const [a, b] = [at(-0.6, 0), at(0.6, 0)];
		shot.hold(a, b, 1);
		const was = shot.from(a, b);
		// (A step to the side of them each, and back.)
		shot.hold(at(-0.55, 0.25), at(0.55, -0.25), 0.5);
		expect(Math.abs(angleDelta(was, shot.from(a, b)))).toBeLessThan(0.1);
		// Right round them, in four seconds: they stay side by side in it, on the sides they were on.
		for (let t = 0; t <= 240; t++) {
			const turn = (t / 240) * 2 * Math.PI;
			const [p, q] = [at(-1.2 * Math.cos(turn), 1.2 * Math.sin(turn)), at(1.2 * Math.cos(turn), -1.2 * Math.sin(turn))];
			shot.frame(p, q);
			expect(new Vector3(p.x, 1, p.z).project(shot.camera).x).toBeLessThan(-0.05);
		}
	});

	it("with a wall on that side of them, has the picture from the other, from the start", () => {
		// (The first of them on the left is from +z.)
		const [a, b] = [at(-3, 0), at(3, 0)];
		expect(new Shot().frame(a, b).eye.z).toBeGreaterThan(5);
		const shot = new Shot([along(1.5)]).frame(a, b);
		expect(shot.eye.z).toBeLessThan(0);
		shot.hold(a, b, 2);
		expect(shot.sees(a) && shot.sees(b)).toBe(true);
		expect(shot.edge(a, b)).toBeLessThan(SIDE.keep + 0.01);
		expect(shot.deepest).toBeLessThan(0);
	});

	it("cuts to where there's room for them both, when one is flung away down a lane it stood across", () => {
		// (A lane nearly five metres wide, and the two of them over by the one wall of it.)
		const shot = new Shot([along(3.4), along(-1.4, -4)]);
		const a = at(-0.6, 0);
		shot.hold(a, at(0.6, 0), 2);
		expect(shot.eye.z).toBeGreaterThan(1.5);
		let [out, longest, swapped] = [0, 0, 0];
		for (let t = 0; t < 120; t++) {
			// (Eleven metres, slowing down as it goes.)
			const b = at(0.6 + 11 * (1 - Math.exp(-t / 14)), 0);
			shot.frame(a, b);
			const [p, q] = [a, b].map((f) => new Vector3(f.x, 0.9, f.z).project(shot.camera)) as [Vector3, Vector3];
			out = [p, q].every((v) => v.z < 1 && Math.abs(v.x) < 1 && Math.abs(v.y) < 1) ? 0 : out + 1;
			longest = Math.max(longest, out);
			if (out === 0 && p.x >= q.x) swapped++;
		}
		// (No longer than a tenth of a second and a frame or two; and from the same side of them, with left still left.)
		expect(longest).toBeLessThanOrEqual(8);
		expect(swapped).toBe(0);
		expect(shot.deepest).toBeLessThan(0);
	});

	it("goes round to where they're both seen as they go in behind something, and never through it", () => {
		// (A building 8 m long. They walk along it, a metre and a half off the far side of it from the camera.)
		const house: Solid = { min: { x: -4, y: 0, z: 2 }, max: { x: 4, y: 12, z: 8 } };
		const shot = new Shot([house]);
		const pair = (x: number) => [at(x - 1, 0.5), at(x + 1, 0.5)] as const;
		shot.hold(...pair(-14), 1);
		expect(shot.eye.z).toBeGreaterThan(5);
		let hidden = 0;
		for (let t = 0; t < 180; t++) {
			const [a, b] = pair(-14 + (14 * t) / 180);
			shot.frame(a, b);
			if (!shot.sees(a) || !shot.sees(b)) hidden++;
		}
		shot.hold(...pair(0), 1.5);
		const [a, b] = pair(0);
		expect(shot.sees(a) && shot.sees(b)).toBe(true);
		expect(shot.edge(a, b)).toBeLessThan(SIDE.keep + 0.01);
		expect(shot.deepest).toBeLessThan(0);
		expect(hidden / 60).toBeLessThan(0.75);
	});

	it("in a corner, and in a gap between two walls, still has the two of them, from this side of every wall", () => {
		const corner = [along(2), { min: { x: 2, y: 0, z: -40 }, max: { x: 6, y: 30, z: 40 } }];
		const gap = [along(1.6), along(-1.6, -4)];
		for (const [walls, a, b] of [
			[corner, at(-1, 1), at(1, 1)],
			[corner, at(1, -1), at(1, 1)],
			[gap, at(-4, 0), at(4, 0)],
			[gap, at(-0.6, 0), at(0.6, 0)],
		] as const) {
			const shot = new Shot(walls).frame(a, b);
			shot.hold(a, b, 2);
			expect(shot.sees(a) && shot.sees(b)).toBe(true);
			expect(shot.edge(a, b)).toBeLessThan(SIDE.keep + 0.01);
			expect(shot.deepest).toBeLessThan(0);
		}
	});

	it("rises to look down over a low wall that's close by them, rather than lose them behind it", () => {
		// (One each side of them, 2.4 m high; and beyond the ends of those, too far off to go round to.)
		const walls = [along(2.2, 0.3, 2.4), along(-2.2, -0.3, 2.4)];
		const [a, b] = [at(-0.8, 0), at(0.8, 0)];
		const shot = new Shot(walls).hold(a, b, 1.5);
		expect(shot.sees(a) && shot.sees(b)).toBe(true);
		expect(shot.deepest).toBeLessThan(0);
		expect(shot.off(a, b)).toBeLessThan(0.7);
		expect(shot.cam.pitch).toBeGreaterThan(0.5);
	});

	it("in a room, stays in it, under the ceiling, and opens its view out to have them both", () => {
		const wall = (x0: number, x1: number, z0: number, z1: number, y0 = 0, y1 = 3): Solid => ({
			min: { x: x0, y: y0, z: z0 },
			max: { x: x1, y: y1, z: z1 },
		});
		const room = [
			wall(-3.3, -3, -3, 3),
			wall(3, 3.3, -3, 3),
			wall(-3, 3, -3.3, -3),
			wall(-3, 3, 3, 3.3),
			wall(-3.3, 3.3, -3.3, 3.3, 3, 3.3),
		];
		for (const [a, b] of [
			[at(-0.8, 0), at(0.8, 0)],
			[at(-2.4, 1.5), at(1.5, -2.2)],
			[at(-2.5, 2.4), at(-1.2, 2.5)],
		] as const) {
			const shot = new Shot(room).frame(a, b);
			shot.hold(a, b, 2);
			for (const k of ["x", "z"] as const) expect(Math.abs(shot.eye[k])).toBeLessThan(3);
			expect(shot.eye.y).toBeLessThan(3);
			expect(shot.sees(a) && shot.sees(b)).toBe(true);
			expect(shot.edge(a, b)).toBeLessThan(SIDE.keep + 0.01);
			expect(shot.camera.fov).toBeLessThanOrEqual(SIDE.wide + 0.01);
		}
	});

	it("says who's behind a wall, once they've been there a moment, when nowhere shows them both", () => {
		// (One in a closed room, the other in the street.)
		const shed: Solid[] = [
			{ min: { x: 2, y: 0, z: -3 }, max: { x: 2.3, y: 3, z: 3 } },
			{ min: { x: 7.7, y: 0, z: -3 }, max: { x: 8, y: 3, z: 3 } },
			{ min: { x: 2.3, y: 0, z: -3 }, max: { x: 7.7, y: 3, z: -2.7 } },
			{ min: { x: 2.3, y: 0, z: 2.7 }, max: { x: 7.7, y: 3, z: 3 } },
			{ min: { x: 2, y: 3, z: -3 }, max: { x: 8, y: 3.3, z: 3 } },
		];
		const [a, b] = [at(-1.5, 0), at(5, 0)];
		const shot = new Shot(shed).frame(a, b);
		expect(shot.cam.hides(1)).toBe(false);
		shot.hold(a, b, 0.5);
		expect([shot.cam.hides(0), shot.cam.hides(1)]).toEqual([false, true]);
		// (Out again, and nobody is.)
		shot.hold(a, at(1, 0), 1);
		expect([shot.cam.hides(0), shot.cam.hides(1)]).toEqual([false, false]);
		// Behind the player there's a marker for it, not this.
		shot.cam.chase = true;
		shot.hold(a, b, 0.5);
		expect(shot.cam.hides(1)).toBe(false);
	});

	it("hardly turns for a pillar they run past behind, and doesn't come in past it", () => {
		const pillars: Solid[] = [-2, 3].map((x) => ({ min: { x, y: 0, z: 2 }, max: { x: x + 0.7, y: 8, z: 2.7 } }));
		const shot = new Shot(pillars);
		shot.hold(at(-9, 0), at(-7, 0), 1);
		const was = shot.from(at(-9, 0), at(-7, 0));
		for (let t = 0; t < 240; t++) {
			const x = -9 + (16 * t) / 240;
			const [a, b] = [at(x, 0), at(x + 2, 0)];
			shot.frame(a, b);
			expect(Math.abs(angleDelta(was, shot.from(a, b)))).toBeLessThan(0.6);
			expect(Math.hypot(shot.eye.x - x - 1, shot.eye.z)).toBeGreaterThan(5);
		}
	});

	it("looks down over a car that's in front of either of them", () => {
		const car: Obstacle = { x: 1.2, z: 2, yaw: Math.PI / 2, halfX: 0.95, halfZ: 2.15, top: 1.45 };
		const [a, b] = [at(-1.2, 0), at(1.2, 0)];
		const open = new Shot().hold(a, b, 1);
		const shot = new Shot([], [car]).hold(a, b, 1.5);
		// (Over it, or from where it isn't in the way.)
		const chest = { x: b.x, y: 0.95, z: b.z };
		const sight = boxSight([{ min: { x: -0.95, y: 0, z: 1.05 }, max: { x: 3.35, y: 1.45, z: 2.95 } }]);
		expect(sight(chest, open.eye)).toBeLessThan(1);
		expect(sight(chest, shot.eye)).toBe(1);
		expect(shot.edge(a, b)).toBeLessThan(0.9);
	});

	it("turns no faster than it needs to, whatever's in the way, and the controls keep to the side of them", () => {
		const house: Solid = { min: { x: -4, y: 0, z: 1.5 }, max: { x: 4, y: 12, z: 8 } };
		const shot = new Shot([house]);
		const [a, b] = [at(-9, 0.4), at(-7, 0.4)];
		shot.hold(a, b, 1);
		let was = shot.cam.yaw;
		let straight = shot.cam.yaw - shot.cam.round;
		for (let t = 0; t < 240; t++) {
			const x = Math.min(0, -8 + (8 * t) / 120);
			shot.frame(at(x - 1, 0.4), at(x + 1, 0.4));
			const { yaw, round } = shot.cam;
			expect(Math.abs(angleDelta(was, yaw))).toBeLessThanOrEqual(SIDE.hurry * DT + 1e-6);
			// (What the picture would be from had it stayed right at the side of them never leaps to the other side.)
			expect(Math.abs(angleDelta(straight, yaw - round))).toBeLessThanOrEqual(SIDE.hurry * DT + 1e-6);
			was = yaw;
			straight = yaw - round;
		}
		// It has gone round to the other side of them for the house; the way it would be with none is still this one.
		expect(shot.eye.z).toBeLessThan(0);
		expect(Math.abs(shot.cam.round)).toBeGreaterThan(1);
	});

	it("goes straight to where it should be when the view's changed over in a fight", () => {
		const shot = new Shot();
		const [a, b] = [at(-3, 0), at(3, 0)];
		shot.cam.chase = true;
		shot.hold(a, b, 1);
		expect(shot.off(a, b)).toBeGreaterThan(0.7);
		shot.cam.chase = false;
		expect(shot.frame(a, b).off(a, b)).toBeLessThan(0.05);
	});

	it("sweeps in as a round starts, both of them seen all the way, and none of it through a wall", () => {
		const [a, b] = [at(-3, 0), at(3, 0)];
		// (Nothing about; a wall at the far end of where it would sweep in from; and walls all round.)
		const end: Solid = { min: { x: 5, y: 0, z: 1 }, max: { x: 9, y: 30, z: 20 } };
		for (const [walls, swept] of [
			[[], true],
			[[end], true],
			[[along(9), along(-9, -4)], true],
		] as const) {
			const shot = new Shot(walls);
			shot.cam.sweepIn(1);
			shot.frame(a, b);
			const first = shot.eye;
			for (let t = 0; t < 150; t++) {
				shot.frame(a, b);
				expect(shot.sees(a) && shot.sees(b)).toBe(true);
				expect(shot.edge(a, b)).toBeLessThan(1);
			}
			const moved = Math.hypot(first.x - shot.eye.x, first.z - shot.eye.z);
			if (swept) expect(moved).toBeGreaterThan(1);
			expect(shot.deepest).toBeLessThan(0);
		}
	});
});

describe("the view from the side, in the city", () => {
	const sims: Sim[] = [];
	afterEach(() => {
		for (const sim of sims.splice(0)) sim.dispose();
	});

	/** How far over the ground the walls round the block are (metres, either way of its middle). */
	const block = () => {
		const city = cityArena();
		if (!isCity(city)) throw new Error("the city isn't one");
		return city.halfSize;
	};

	it("stays inside the block with the two of them at either end of it, and buildings between", async () => {
		const edge = block();
		const city = cityArena();
		const sim = await Sim.create({ arena: city, seed: 4 });
		sims.push(sim);
		const shot = new SideShot(sim, city);
		const [a, b] = sim.fighters;
		const { camera } = shot;
		// (As a super hurl leaves them, one side of the block to the other: along each way of it, behind this and that.)
		for (const across of [0, 1])
			for (let at = -24; at <= 24; at += 8) {
				const put = (f: typeof a, along: number) => {
					f.pos = across ? { x: at, y: 0, z: along } : { x: along, y: 0, z: at };
				};
				put(a, -6);
				put(b, 0);
				shot.cam.snap();
				for (let t = 0; t < 120; t++) {
					put(b, Math.min(28, t * 0.9));
					put(a, Math.max(-28, -6 - Math.max(0, t - 40) * 0.5));
					shot.frame();
					const { x, z } = camera.position;
					expect(Math.max(Math.abs(x), Math.abs(z)), `${across ? "x" : "z"} ${at}, frame ${t}`).toBeLessThan(edge);
				}
			}
	});

	it("has them both through whole fights, from inside the block", { timeout: WHOLE_ROUNDS }, async () => {
		const edge = block();
		let frames = 0;
		const lost = [0, 0];
		for (const n of [0, 1, 2, 3]) {
			const seed = 40 + n;
			const all = heroes();
			const pair = [all[n % all.length], all[(n + 1) % all.length]] as [(typeof all)[number], (typeof all)[number]];
			const sim = await buildRound({
				seed,
				fighters: pair,
				rules: { damageScale: 0.6 },
				start: (n * 2 + 1) % 8,
				brickwork: false,
				scene: null,
				health: null,
				wreck: null,
				round: 1,
				answer: 0,
			});
			sims.push(sim);
			const minds = [new FighterAI(seed, "normal", sim), new FighterAI(seed + 77, "normal", sim)] as const;
			const shot = new SideShot(sim, sim.arena);
			let out = 0;
			const from = frames;
			for (let t = 0; t < 60 * 25 && sim.winner === null; t++) {
				const [a, b] = sim.fighters;
				sim.step([minds[0].think(a, b, sim.props ?? undefined), minds[1].think(b, a, sim.props ?? undefined)]);
				sim.drainEvents();
				shot.frame();
				shot.camera.updateMatrixWorld();
				frames++;
				const { x, z } = shot.camera.position;
				expect(Math.max(Math.abs(x), Math.abs(z))).toBeLessThan(edge);
				let inside = true;
				for (const f of sim.fighters) {
					for (const y of [0, 2 * centreOffset(f.def)]) {
						const p = new Vector3(f.pos.x, f.pos.y + y, f.pos.z).project(shot.camera);
						inside &&= p.z < 1 && Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1;
					}
					const eye = { x: shot.camera.position.x, y: shot.camera.position.y, z: shot.camera.position.z };
					const chest = { x: f.pos.x, y: f.pos.y + 1.2, z: f.pos.z };
					if ((shot.cam.sight?.(chest, eye) ?? 1) < 1) lost[f.index] = (lost[f.index] as number) + 1;
				}
				if (!inside) out++;
			}
			expect(out / (frames - from), `fight ${n}`).toBeLessThan(0.03);
		}
		// (Under a tenth of the time with their chest behind a wall, each of them, where it was a third: and then it's cut
		// open for them. Over the four fights together: in one spent round a corner it can be a quarter of it.)
		for (const n of lost) expect(n / frames).toBeLessThan(0.1);
	});
});
