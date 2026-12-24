import { PerspectiveCamera } from "three";
import { afterEach, describe, expect, it } from "vitest";
import { type CityDef, cityArena, type StructureDef } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import { type Flight, runOf, upWay } from "../src/content/stairs";
import { CHASE, FightCamera } from "../src/render/fightCamera";
import type { Sight } from "../src/render/framing";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { boxSight, ChaseShot, deepIn, type Solid } from "./support/camera";
import { WHOLE_CITY } from "./support/limits";

/**
 * The player's own view inside a building: in its rooms (`CHASE.walls`, `CHASE.shut`) and on its stairs (src/render/stairView.ts).
 * Whatever room there is, it's never in a wall; and it's no use from right up against their own back, where it once spent a
 * third of its time in either.
 */

const all = heroes();
const city = cityArena();
const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** The street with nothing in it but the buildings, and the two of them put there. */
async function put(me: Vec3, them: Vec3, who = 0, seed = 1) {
	const arena: CityDef = { ...city, props: [], crowd: 0, spawns: [me, them] };
	const sim = await Sim.create({
		seed,
		arena,
		fighters: [all[who] as (typeof all)[0], all[(who + 1) % all.length] as (typeof all)[0]],
		rules: { noKoBefore: 1e9 },
	});
	sims.push(sim);
	return { sim, arena, shot: new ChaseShot(sim, arena) };
}

/** What's to be seen of a fight frame by frame, added up. */
class Watched {
	frames = 0;
	/** ...of them with the picture taken from inside a wall; from right up against its own fighter; and with less than half of them to be seen. */
	walled = 0;
	near = 0;
	lost = 0;
	/** The longest run of frames right up against them. */
	longest = 0;
	private run = 0;

	constructor(
		private readonly sim: Sim,
		private readonly arena: CityDef,
		private readonly shot: ChaseShot,
	) {}

	look(): void {
		const { sim, shot } = this;
		const { x, y, z } = shot.camera.position;
		const p = sim.fighters[0].pos;
		this.frames++;
		if (this.inWall({ x, y, z })) this.walled++;
		const off = Math.hypot(x - p.x, y - p.y - 1.25, z - p.z);
		this.run = off < 0.7 ? this.run + 1 : 0;
		this.longest = Math.max(this.longest, this.run);
		if (off < 1.2) this.near++;
		const body = [0.3, 0.6, 0.9, 1.2, 1.5].map((up) => ({ x: p.x, y: p.y + up, z: p.z }));
		const seen = body.filter((q) => (shot.cam.sight?.({ x, y, z }, q) ?? 1) >= 1 && shot.where(q));
		if (seen.length < 3) this.lost++;
	}

	share(of: "walled" | "near" | "lost"): number {
		return this[of] / this.frames;
	}

	private inWall(p: Vec3): boolean {
		let i = 0;
		for (const s of this.arena.structures)
			for (const c of s.chunks) {
				const { center: at, half } =
					this.sim.destruction?.state(i++) === 0 ? c : { center: p, half: { x: -1, y: -1, z: -1 } };
				if (Math.abs(p.x - at.x) < half.x && Math.abs(p.y - at.y) < half.y && Math.abs(p.z - at.z) < half.z)
					return true;
			}
		return false;
	}
}

describe("on the stairs", () => {
	const flights = city.structures.flatMap((s: StructureDef) => (s.inside?.flights ?? []).map((f) => ({ s, f })));

	/** Up a flight at a run, or down it, with the opponent at the end of it; from there, how the picture was of it. */
	async function go(f: Flight, way: "up" | "down", who: number): Promise<Watched> {
		const [ux, uz] = upWay(f.up);
		const [ox, oz] = upWay(f.off);
		const run = runOf(f);
		const up = way === "up";
		const at = (along: number, out: number, y: number): Vec3 => ({
			x: f.foot.x + ux * along + ox * out,
			y: y + 0.02,
			z: f.foot.z + uz * along + oz * out,
		});
		const from = up ? at(-0.55, 0, f.foot.y) : at(run - 0.1, 0, f.head.y);
		const them = up ? at(run + 0.6, 1.7, f.head.y) : at(-0.6, 1.7, f.foot.y);
		const { sim, arena, shot } = await put(from, them, who);
		const [me, foe] = sim.fighters;
		const seen = new Watched(sim, arena, shot);
		const step = (press: InputFrame) => {
			sim.step([press, NEUTRAL]);
			// (They're only there to be looked towards.)
			Object.assign(foe.pos, them);
			Object.assign(foe.prevPos, them);
			foe.vel.y = 0;
			shot.frame();
		};
		// (Settled there first.)
		for (let t = 0; t < 60; t++) step(NEUTRAL);
		const onward = up ? 1 : -1;
		for (let t = 0; t < 200; t++) {
			const [x, z] = [me.pos.x - f.foot.x, me.pos.z - f.foot.z];
			const along = x * ux + z * uz;
			if (up ? along > run - 0.3 : along < -0.25) break;
			const back = Math.max(-1, Math.min(1, (x * ox + z * oz) * 2));
			const [gx, gz] = [ux * onward - ox * back, uz * onward - oz * back];
			const long = Math.hypot(gx, gz);
			step(makeInput(gx / long, gz / long, 0));
			seen.look();
		}
		expect(me.pos.y, `${way} it`).toBeCloseTo(up ? f.head.y : f.foot.y, 0);
		return seen;
	}

	it("has them in the picture all the way up every flight, and down it, from out in the room", {
		timeout: WHOLE_CITY,
	}, async () => {
		let frames = 0;
		let near = 0;
		let lost = 0;
		for (const [i, { s, f }] of flights.entries())
			for (const way of ["up", "down"] as const) {
				const seen = await go(f, way, i % all.length);
				const where = `${way} the ${s.name}'s stairs from storey ${f.storey}`;
				expect(seen.frames, where).toBeGreaterThan(20);
				expect(seen.walled, `${where}, in a wall`).toBe(0);
				expect(seen.longest, `${where}, in their back`).toBeLessThanOrEqual(2);
				frames += seen.frames;
				near += seen.near;
				lost += seen.lost;
			}
		// (It was 34% and 10%, and in a wall for 7% of the way.)
		expect(near / frames).toBeLessThan(0.04);
		expect(lost / frames).toBeLessThan(0.04);
	});

	it("goes on from there as they come off them: no swing round, and never through them", async () => {
		const f = (flights.find(({ s }) => s.name === "Bank") as { f: Flight }).f;
		const [ux, uz] = upWay(f.up);
		const [ox, oz] = upWay(f.off);
		const { sim, shot } = await put(
			{ x: f.foot.x - ux * 0.55, y: f.foot.y + 0.02, z: f.foot.z - uz * 0.55 },
			{ x: f.foot.x + ox * 2, y: f.head.y + 0.02, z: f.foot.z + oz * 2 },
		);
		const [me, foe] = sim.fighters;
		const there = { ...foe.pos };
		let was: Vec3 | null = null;
		let yaw = 0;
		let on = false;
		let since = Number.POSITIVE_INFINITY;
		for (let t = 0; t < 140; t++) {
			const along = (me.pos.x - f.foot.x) * ux + (me.pos.z - f.foot.z) * uz;
			sim.step([t > 40 && along < runOf(f) ? makeInput(ux, uz, 0) : NEUTRAL, NEUTRAL]);
			Object.assign(foe.pos, there);
			Object.assign(foe.prevPos, there);
			shot.frame();
			const { x, y, z } = shot.camera.position;
			since = on && !shot.cam.onStairs ? 0 : since + 1;
			on = shot.cam.onStairs;
			// (For half a second from then on, it goes no faster than they do, and a little more.)
			if (was && since < 30) expect(Math.hypot(x - was.x, y - was.y, z - was.z), `frame ${t}`).toBeLessThan(0.35);
			// (Nor do the controls turn with it all at once.)
			const turned = shot.cam.yaw - yaw;
			if (was && since < 30)
				expect(Math.abs(Math.atan2(Math.sin(turned), Math.cos(turned)))).toBeLessThanOrEqual(CHASE.maxTurn / 60 + 1e-9);
			was = { x, y, z };
			yaw = shot.cam.yaw;
		}
		expect(me.pos.y).toBeCloseTo(f.head.y, 0);
		expect(since).toBeLessThan(Number.POSITIVE_INFINITY);
	});
});

describe("in a room", () => {
	/** Two of the AI at it, from there; watched for as long as the player's under a roof. */
	async function fight(me: Vec3, them: Vec3, seed: number, ticks: number): Promise<Watched> {
		const { sim, arena, shot } = await put(me, them, seed % all.length, seed);
		const ais = [new FighterAI(seed + 101, "normal", sim), new FighterAI(seed, "normal", sim)] as const;
		const seen = new Watched(sim, arena, shot);
		for (let t = 0; t < ticks; t++) {
			const [a, b] = sim.fighters;
			sim.step([ais[0].think(a, b), ais[1].think(b, a)]);
			shot.frame();
			if (t > 20 && shot.cam.under > 0.9) seen.look();
		}
		return seen;
	}

	it("is hardly ever up against their back, never in a wall, and they're there to be seen", {
		timeout: WHOLE_CITY,
	}, async () => {
		const places: [Vec3, Vec3][] = [
			[
				{ x: 21.5, y: 0.02, z: -16 },
				{ x: 20.6, y: 0.02, z: -17.6 },
			],
			[
				{ x: -20, y: 0.02, z: 1.5 },
				{ x: -18.4, y: 0.02, z: 3 },
			],
			[
				{ x: 22, y: 0.02, z: 1.6 },
				{ x: 22.4, y: 0.02, z: -0.4 },
			],
			[
				{ x: -16, y: 0.02, z: 17.5 },
				{ x: -17.6, y: 0.02, z: 18.4 },
			],
		];
		let frames = 0;
		let near = 0;
		let lost = 0;
		for (const [i, [me, them]] of places.entries())
			for (const seed of [1, 2, 3]) {
				const seen = await fight(me, them, seed + i * 3, 420);
				if (seen.frames === 0) continue;
				expect(seen.walled, `place ${i}, seed ${seed}`).toBe(0);
				frames += seen.frames;
				near += seen.near;
				lost += seen.lost;
			}
		expect(frames).toBeGreaterThan(1500);
		// (It was 38% and 4%.)
		expect(near / frames).toBeLessThan(0.14);
		expect(lost / frames).toBeLessThan(0.02);
	});

	/** A room 7 m deep and 3 m high, its one door behind the player; and shut. */
	const box = (min: Vec3, max: Vec3): Solid => ({ min, max });
	const room = [
		box({ x: -20, y: 3, z: -20 }, { x: 20, y: 3.3, z: 20 }),
		box({ x: -4, y: 0, z: -20 }, { x: -3, y: 3, z: 20 }),
		box({ x: 3, y: 0, z: -20 }, { x: 4, y: 3, z: 20 }),
		box({ x: -20, y: 0, z: -7 }, { x: 20, y: 3, z: -6 }),
	];
	const open = [
		box({ x: -20, y: 0, z: 1 }, { x: -1, y: 3, z: 1.5 }),
		box({ x: 1, y: 0, z: 1 }, { x: 20, y: 3, z: 1.5 }),
	];
	const shut = [box({ x: -20, y: 0, z: 1 }, { x: 20, y: 3, z: 1.5 })];

	/** What the camera sees by: it can be told of something else in the way from one frame to the next. */
	function stage() {
		const camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
		const cam = new FightCamera();
		cam.chase = true;
		let solids: Solid[] = [];
		let sight: Sight = () => 1;
		cam.sight = (from, to, built) => sight(from, to, built);
		const frame = (a: Vec3, b: Vec3) => {
			const head = (p: Vec3) => ({ x: p.x, y: p.y + 1.8, z: p.z });
			cam.update(camera, a, b, [a, head(a), b, head(b)], 1 / 60);
			const { x, y, z } = camera.position;
			expect(deepIn({ x, y, z }, solids)).toBeLessThanOrEqual(0);
			return Math.hypot(x - a.x, y - a.y - 1.3, z - a.z);
		};
		const lay = (...walls: Solid[][]) => {
			solids = walls.flat();
			sight = boxSight(solids);
		};
		return { cam, camera, frame, lay };
	}

	it("shut out by a wall, is there in the room with them the very next frame, not in their back on its way round", () => {
		const s = stage();
		s.lay(room, open);
		// Right inside the door, with it looking in at them.
		const a = { x: 0, y: 0, z: 0.2 };
		const b = { x: 0, y: 0, z: -4 };
		for (let t = 0; t < 120; t++) s.frame(a, b);
		expect(s.camera.position.z).toBeGreaterThan(2);
		// It's shut behind them.
		s.lay(room, shut);
		expect(s.frame(a, b)).toBeGreaterThan(CHASE.shut.least);
		expect(s.camera.position.z).toBeLessThan(1);
		for (let t = 0; t < 120; t++) expect(s.frame(a, b)).toBeGreaterThan(CHASE.shut.room);
	});

	it("in a cupboard, with nowhere better to go, doesn't cut from the one place to the other", () => {
		const s = stage();
		s.lay(room, shut, [
			box({ x: -1.1, y: 0, z: -1 }, { x: -1, y: 3, z: 1 }),
			box({ x: 1, y: 0, z: -1 }, { x: 1.1, y: 3, z: 1 }),
			box({ x: -1.1, y: 0, z: -1.1 }, { x: 1.1, y: 3, z: -1 }),
		]);
		const a = { x: 0, y: 0, z: 0 };
		const b = { x: 0, y: 0, z: -4 };
		for (let t = 0; t < 60; t++) s.frame(a, b);
		let was = s.camera.position.clone();
		for (let t = 0; t < 240; t++) {
			s.frame(a, b);
			expect(s.camera.position.distanceTo(was)).toBeLessThan(0.1);
			was = s.camera.position.clone();
		}
	});
});
