import * as THREE from "three/webgpu";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AROUND, overhead, silence } from "../src/audio/around";
import { Sfx } from "../src/audio/sfx";
import { type CityDef, cityArena, STARTS } from "../src/content/city";
import { HELICOPTER, SEARCH } from "../src/content/helicopter";
import { type Below, Flight } from "../src/helicopter";
import { MATCH } from "../src/match";
import { HelicopterView, helicopterShape } from "../src/render/helicopterView";
import { LIGHTS, LOOKS } from "../src/render/look";
import { BIG } from "../src/render/shadows";
import { type Alight, SEARCH_FROM, SEARCH_ON, StreetLamps, searchNear } from "../src/render/weather";
import { INTACT } from "../src/sim/destruction";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import type { Vec3 } from "../src/sim/vec";
import { ChaseShot, skyOpen } from "./support/camera";
import { standInCanvas } from "./support/canvas";

/** The helicopter over a fight that has gone on: how it's flown (`Flight`), what's drawn and lit of it, and what's heard. */

beforeAll(standInCanvas);

const DT = 1 / 60;
const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
	SEARCH_FROM.value.w = 0;
});

async function street(start = 0): Promise<{ sim: Sim; city: CityDef; open: Below["open"] }> {
	const city = cityArena({ start });
	city.crowd = 0;
	city.answer = 3;
	const sim = await Sim.create({ arena: city, seed: start + 1 });
	sims.push(sim);
	return { sim, city, open: skyOpen(city, sim) };
}

/** The way to the sun in a light. */
function sunIn(from: readonly [number, number, number]): Vec3 {
	const n = Math.hypot(...from);
	return { x: from[0] / n, y: from[1] / n, z: from[2] / n };
}
const SUNS = {
	own: sunIn(LOOKS.gritty.sun.from),
	day: sunIn(LIGHTS.day.gritty.sun.from),
	night: sunIn(LIGHTS.night.gritty.sun.from),
};

/** A fight that goes about the block, from where a round starts to another place and on, the picture following behind the one of them. */
function* aFight(start: number, seconds: number, open: Below["open"], lamps: number, sun: Vec3): Generator<Below> {
	const at = (k: number) => (STARTS[(start + k * 4) % 8] as (typeof STARTS)[number]).at[0];
	const each = 6;
	for (let t = 0; t < seconds; t += DT) {
		const k = Math.floor(t / each);
		const [from, to] = [at(k), at(k + 1)];
		// (Stood there for a while, and then off to the next at a run or faster.)
		const s = Math.max(0, Math.min(1, ((t % each) - 2) / (each - 2)));
		const p = { x: from.x + (to.x - from.x) * s, y: 0, z: from.z + (to.z - from.z) * s };
		const ahead = 0.4 * t + 0.6 * Math.sin(t);
		const q = { x: p.x + Math.sin(ahead) * 5, y: 0, z: p.z + Math.cos(ahead) * 5 };
		const eye = { x: p.x - Math.sin(ahead) * 5, y: 3.5, z: p.z - Math.cos(ahead) * 5 };
		yield { who: [p, q], eye, ahead, lamps, sun, open };
	}
}

/** How near anything of a building it is, at the height of its skids or over (m): its rotors go round 5.1 m out. */
function roomIn(city: CityDef, sim: Sim): (at: Readonly<Vec3>) => number {
	const chunks: { center: Vec3; half: Vec3 }[] = [];
	let i = 0;
	for (const s of city.structures) for (const c of s.chunks) if (sim.destruction?.state(i++) === INTACT) chunks.push(c);
	return (at) => {
		let room = Number.POSITIVE_INFINITY;
		for (const { center: c, half: h } of chunks) {
			if (at.y - 2 > c.y + h.y) continue;
			const [dx, dz] = [Math.max(0, Math.abs(at.x - c.x) - h.x), Math.max(0, Math.abs(at.z - c.z) - h.z)];
			room = Math.min(room, Math.hypot(dx, dz));
		}
		return room;
	};
}

describe("how it's flown", () => {
	it("goes about over the roofs, and never through anything nor from one place to another", async () => {
		for (const start of [0, 3, 5, 8]) {
			const { sim, city, open } = await street(start);
			const room = roomIn(city, sim);
			for (const lamps of [0, 1]) {
				const flight = new Flight();
				let air: number = HELICOPTER.already;
				const was = { x: 0, y: 0, z: 0, yaw: 0 };
				let frame = 0;
				for (const below of aFight(start, 24, open, lamps, lamps ? SUNS.night : SUNS.own)) {
					flight.update(DT, air, below);
					air += DT;
					expect(flight.there).toBe(true);
					const { at, yaw } = flight;
					if (frame > 0) {
						// (Never faster than some 45 km/h over a fight.)
						expect(Math.hypot(at.x - was.x, at.y - was.y, at.z - was.z) / DT).toBeLessThan(13);
						expect(Math.abs(Math.sin((yaw - was.yaw) / 2)) * 2).toBeLessThan(HELICOPTER.turns * DT + 1e-6);
					}
					Object.assign(was, at, { yaw });
					expect(Math.abs(flight.nose)).toBeLessThan(0.5);
					expect(Math.abs(flight.lean)).toBeLessThan(0.5);
					if (frame++ % 10 === 0) expect(room(at), `round ${start}, ${lamps}`).toBeGreaterThan(5.2);
				}
			}
		}
	});

	it("is on the far side of the fight from the picture, by night: its light comes over them, toward whoever's looking", async () => {
		const { open } = await street(1);
		const flight = new Flight();
		const [p, q] = [
			{ x: 2.6, y: 0, z: -2.2 },
			{ x: -3, y: 0, z: 2 },
		];
		const ahead = Math.atan2(q.x - p.x, q.z - p.z);
		const eye = { x: p.x - Math.sin(ahead) * 5, y: 3.5, z: p.z - Math.cos(ahead) * 5 };
		flight.update(DT, HELICOPTER.already, { who: [p, q], eye, ahead, lamps: 1, sun: SUNS.night, open });
		const { at, aim } = flight;
		expect((at.x - eye.x) * Math.sin(ahead) + (at.z - eye.z) * Math.cos(ahead)).toBeGreaterThan(15);
		// It's lit from the first frame there is of it, and on the middle of the two of them.
		expect(flight.lit).toBe(1);
		expect(Math.hypot(aim.x - (p.x + q.x) / 2, aim.z - (p.z + q.z) / 2)).toBeLessThan(0.01);
		// (And it's as high as nothing thrown gets.)
		expect(at.y).toBeGreaterThan(25);
	});

	it("comes in from a long way off when it comes in the middle of a round, and slows down before it's there", async () => {
		for (let start = 0; start < STARTS.length; start++) {
			const { sim, city, open } = await street(start);
			const room = roomIn(city, sim);
			for (const lamps of [0, 1]) {
				const flight = new Flight();
				const fight = [...aFight(start, 22, open, lamps, lamps ? SUNS.night : SUNS.own)];
				flight.update(DT, null, fight[0] as Below);
				expect(flight.there).toBe(false);
				let air = 0;
				let here = 0;
				let fastest = 0;
				const was = { x: 0, y: 0, z: 0 };
				for (const [k, below] of fight.entries()) {
					flight.update(DT, air, below);
					air += DT;
					const { at } = flight;
					const far = Math.hypot(at.x, at.z);
					const pace = Math.hypot(at.x - was.x, at.y - was.y, at.z - was.z) / DT;
					if (k === 0) expect(far).toBeGreaterThan(200);
					else fastest = Math.max(fastest, pace);
					Object.assign(was, at);
					if (here === 0 && far < 70) here = air;
					// (Once it's here it's going about as it always does: it doesn't go by, and have to come back.)
					if (here > 0) expect(far, `round ${start}, ${lamps}`).toBeLessThan(75);
					if (far < 45) expect(pace, `round ${start}, ${lamps}`).toBeLessThan(18);
					// (Its light comes up only once it's near enough to be on them.)
					if (far > 90) expect(flight.lit).toBe(0);
					if (k % 10 === 0) expect(room(at), `round ${start}, ${lamps}`).toBeGreaterThan(5.2);
				}
				expect(here).toBeGreaterThan(4);
				expect(here).toBeLessThan(12);
				expect(fastest).toBeLessThan(HELICOPTER.far + 3);
			}
		}
	});

	it("has its light on them a moment behind, never through a wall for long, and it only ever goes slowly up or down", async () => {
		let lit = 0;
		let frames = 0;
		let ups = 0;
		for (const start of [1, 5, 7]) {
			const { open } = await street(start);
			const flight = new Flight();
			let was = 1;
			let blocked = 0;
			for (const below of aFight(start, 40, open, 1, SUNS.night)) {
				flight.update(DT, HELICOPTER.already + frames * DT, below);
				const { at, aim } = flight;
				const by = flight.lit - was;
				expect(by).toBeLessThan(DT / SEARCH.up + 1e-9);
				expect(-by).toBeLessThan(DT / SEARCH.down + 1e-9);
				if (flight.lit > 0 && was <= 0) ups++;
				was = flight.lit;
				const chest = { x: aim.x, y: aim.y + 1.2, z: aim.z };
				const far = Math.hypot(at.x - chest.x, at.y - chest.y, at.z - chest.z);
				const way = { x: (at.x - chest.x) / far, y: (at.y - chest.y) / far, z: (at.z - chest.z) / far };
				if (frames % 6 === 0) blocked = open(chest, way) ? 0 : blocked + 6 * DT;
				if (blocked > SEARCH.lost + SEARCH.down + HELICOPTER.looks * 2 + 0.2) expect(flight.lit).toBe(0);
				lit += flight.lit;
				frames++;
			}
		}
		// It's on them most of the time, and it doesn't come and go: this is a fight that never stays anywhere.
		expect(lit / frames).toBeGreaterThan(0.45);
		expect(ups).toBeLessThan((frames * DT) / 5);
	});

	it("has no light by day; its shadow goes over the street in the player's picture as the fight's called, wherever that starts", async () => {
		for (let start = 0; start < STARTS.length; start++) {
			const { sim, city, open } = await street(start);
			const shot = new ChaseShot(sim, city, 0);
			shot.cam.sweepIn(1);
			const frames = Math.round((MATCH.announce + 0.1) / DT);
			const looks: Below[] = [];
			for (let t = 0; t < frames; t++) {
				sim.step([NEUTRAL, NEUTRAL]);
				sim.drainEvents();
				shot.frame();
				const d = shot.camera.getWorldDirection(new THREE.Vector3());
				const { x, y, z } = shot.camera.position;
				const who = [{ ...sim.fighters[0].pos }, { ...sim.fighters[1].pos }] as const;
				looks.push({ who, eye: { x, y, z }, ahead: Math.atan2(d.x, d.z), lamps: 0, sun: SUNS.own, open });
			}
			for (const light of ["own", "day"] as const) {
				const sun = SUNS[light];
				const flight = new Flight();
				for (const [t, below] of looks.entries()) {
					flight.update(DT, HELICOPTER.already + t * DT, { ...below, sun });
					expect(flight.lit).toBe(0);
				}
				const [p, q] = sim.fighters.map((f) => f.pos) as [Vec3, Vec3];
				const y = start === 8 ? Math.min(p.y, q.y) : 0;
				const lift = (flight.at.y - y) / sun.y;
				const shadow = { x: flight.at.x - sun.x * lift, y, z: flight.at.z - sun.z * lift };
				const where = `${light}, start ${start}`;
				const seen = shot.where(shadow);
				expect(seen, `${where}: in the picture`).not.toBeNull();
				expect(open({ ...shadow, y: y + 0.1 }, sun), `${where}: in the sun`).toBe(true);
				// Near enough to be told for what it is, and neither of them right under the middle of it.
				const far = [p, q].map((f) => Math.hypot(f.x - shadow.x, f.z - shadow.z)) as [number, number];
				expect(far[0], where).toBeLessThan(11);
				expect(Math.min(...far), where).toBeGreaterThan(1.8);
			}
		}
	});

	it("has none with the sun too low for that, and goes on out over the road round the block", async () => {
		const { open } = await street(1);
		const low = { x: 0.95, y: 0.25, z: 0.18 };
		for (const sun of [low, SUNS.own]) {
			const flight = new Flight();
			let t = 0;
			for (const below of aFight(1, 14, open, 0, sun)) {
				flight.update(DT, HELICOPTER.already + t, below);
				if (t === 0 && sun === low) expect(Math.hypot(flight.at.x, flight.at.z)).toBeGreaterThan(35);
				t += DT;
			}
			expect(Math.max(Math.abs(flight.at.x), Math.abs(flight.at.z))).toBeGreaterThan(33);
			expect(flight.at.y).toBeLessThan(HELICOPTER.over + 0.5);
		}
	});
});

describe("what's drawn of it", () => {
	const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
	camera.position.set(0, 4, -12);
	camera.lookAt(0, 1, 0);
	camera.updateMatrixWorld();
	const over = { camera, sun: new THREE.Vector3(24, 17, 6), rain: 0, ground: () => 0 };
	const below = (lamps: number): Below => ({
		who: [
			{ x: 0, y: 0, z: -3.5 },
			{ x: 0, y: 0, z: 3.5 },
		],
		eye: camera.position,
		ahead: 0,
		lamps,
		sun: SUNS.own,
		open: () => true,
	});
	const drawn = (view: HelicopterView) => {
		const meshes: THREE.Mesh[] = [];
		view.group.traverseVisible((o) => {
			if ((o as THREE.Mesh).isMesh) meshes.push(o as THREE.Mesh);
		});
		return meshes;
	};

	it("is nothing at all till there is one, but once in the warm-up; and nothing for the next round", () => {
		const view = new HelicopterView();
		expect(drawn(view)).toHaveLength(0);
		view.showExtras(true);
		const all = drawn(view).length;
		expect(all).toBeGreaterThan(3);
		view.showExtras(false);
		view.update(DT, null, below(1), over);
		expect(drawn(view)).toHaveLength(0);
		expect([SEARCH_FROM.value.w, view.light.level, view.at]).toEqual([0, 0, null]);
		view.update(DT, HELICOPTER.already, below(1), over);
		expect(drawn(view).length).toBeGreaterThan(2);
		expect(drawn(view).length).toBeLessThanOrEqual(all);
		expect(SEARCH_FROM.value.w).toBe(1);
		expect(view.at).not.toBeNull();
		view.reset();
		expect(drawn(view)).toHaveLength(0);
		expect([SEARCH_FROM.value.w, view.light.level, view.at]).toEqual([0, 0, null]);
	});

	it("is a few hundred triangles, facing out", () => {
		const shape = helicopterShape();
		const at = shape.getAttribute("position");
		expect(at.count / 3).toBeLessThan(700);
		// (Its size, all but the rotors: some ten metres long. And it's longest the way it's going.)
		shape.computeBoundingBox();
		const size = (shape.boundingBox as THREE.Box3).getSize(new THREE.Vector3());
		expect(size.z).toBeGreaterThan(9);
		expect(size.z).toBeLessThan(13);
		expect(size.x).toBeLessThan(4);
		// Wound the right way round, all of it holds as much as it looks to: the paint draws its back faces as the inside of it.
		const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
		let holds = 0;
		for (let i = 0; i < at.count; i += 3) {
			a.fromBufferAttribute(at, i);
			b.fromBufferAttribute(at, i + 1);
			c.fromBufferAttribute(at, i + 2);
			holds += a.dot(b.cross(c)) / 6;
		}
		expect(holds).toBeGreaterThan(9);
	});

	it("has no light to draw by day, only itself and its shadow; and that's where the sun would throw it", () => {
		const view = new HelicopterView();
		view.update(DT, HELICOPTER.already, below(0), over);
		const seen = drawn(view);
		expect(SEARCH_FROM.value.w).toBe(0);
		const shade = seen.filter((m) => m.layers.isEnabled(BIG));
		expect(shade).toHaveLength(2);
		// (Itself, the blur of its rotors, and those two, which are never in the picture.)
		expect(seen).toHaveLength(4);
		for (const m of shade) expect(m.layers.test(new THREE.Layers())).toBe(false);
		const { at } = view.flight;
		const by = new THREE.Vector3(at.x, at.y, at.z).sub((shade[0] as THREE.Mesh).position);
		// It's somewhere along the line from it to the sun, and near enough to be in what the sun's shadows are drawn from.
		expect(by.clone().cross(new THREE.Vector3().copy(SUNS.own)).length()).toBeLessThan(1e-6);
		expect((shade[0] as THREE.Mesh).position.dot(new THREE.Vector3().copy(SUNS.own))).toBeLessThan(
			over.sun.length() - 8,
		);
	});

	it("keeps its beam out of a picture it would only go across", () => {
		const view = new HelicopterView();
		const { glows } = view as unknown as { glows: { mesh: THREE.Mesh } };
		const beam = (ahead: number) => {
			camera.lookAt(Math.sin(ahead) * 50, 1, camera.position.z + Math.cos(ahead) * 50);
			camera.updateMatrixWorld();
			view.reset();
			view.update(DT, HELICOPTER.already, below(1), over);
			const piece = glows.mesh.geometry.getAttribute("piece");
			for (let i = 0; i < piece.count; i++) if (piece.getZ(i) === 1) return piece.getW(i);
			return Number.NaN;
		};
		const { at } = view.flight;
		const [facing, away] = [beam(0), beam(Math.PI)];
		expect(at.z).toBeGreaterThan(5);
		expect(facing).toBeGreaterThan(0.5 * SEARCH.beam.covers);
		// (Never so much of it that they're lost behind it.)
		expect(facing).toBeLessThan(0.3);
		expect(away).toBe(0);
		camera.lookAt(0, 1, 0);
		camera.updateMatrixWorld();
	});
});

describe("its light", () => {
	it("is a round of it on the street where they are, soft at the edge, and none anywhere else", () => {
		SEARCH_FROM.value.set(4, 30, 20, 1);
		SEARCH_ON.value.set(4, 0, -1);
		const middle = searchNear(4, 0, -1);
		expect(middle).toBeCloseTo(SEARCH.strength, 6);
		const wide = Math.hypot(30, 21) * SEARCH.wide;
		expect(searchNear(4 + wide * (1 - SEARCH.soft) * 0.98, 0, -1)).toBeCloseTo(middle, 2);
		const edge = searchNear(4 + wide * (1 - SEARCH.soft / 2), 0, -1);
		expect(edge).toBeGreaterThan(0.2 * middle);
		expect(edge).toBeLessThan(0.8 * middle);
		expect(searchNear(4 + wide * 1.02, 0, -1)).toBe(0);
		expect(searchNear(4, 0, -1 - wide * 2)).toBe(0);
		// With them up on a roof it's on that, and not on the street under the edge of it.
		SEARCH_ON.value.set(4, 6, -1);
		expect(searchNear(4, 6, -1)).toBeGreaterThan(0);
		expect(searchNear(3, 0, -3)).toBe(0);
		SEARCH_FROM.value.w = 0.5;
		expect(searchNear(4, 6, -1)).toBeCloseTo(middle / 2, 6);
		SEARCH_FROM.value.w = 0;
		expect(searchNear(4, 6, -1)).toBe(0);
	});

	it("is on the two of them by one of the street's own lights, lent to it, and the other stays on its lamp", () => {
		const lamps = new StreetLamps();
		lamps.heads[0]?.put({ x: 3, y: 5, z: 0 });
		lamps.heads[1]?.put({ x: -5, y: 5, z: 0 });
		lamps.set(1);
		const light = new HelicopterView().light;
		light.level = 1;
		light.at.set(0, 5.5, 1);
		const tick = (asking: Alight[], seconds: number) => {
			for (let t = 0; t < seconds; t += DT) lamps.update(2, 0, 0, asking, DT);
			return lamps.lights.map((l) => l.color.getHex());
		};
		tick([], 0.5);
		const [one, two] = tick([light], 1);
		expect(one).not.toBe(SEARCH.color);
		expect(two).toBe(SEARCH.color);
		expect(lamps.lights[1]?.intensity).toBeGreaterThan(0.6 * SEARCH.lent.bright);
		expect(lamps.lights).toHaveLength(2);
		light.level = 0;
		expect(tick([], 1)).not.toContain(SEARCH.color);
	});
});

describe("what's heard of it", () => {
	it("is as loud as it gets over the fight, a long way off it's only the beat of it, and it stops for a pause", async () => {
		const { sim } = await street();
		const locate = (p: { x: number }) => ({ pan: Math.sign(p.x), level: 1 });
		const at = (d: number, under = 0) => {
			const now = silence();
			overhead({ x: d, y: 0, z: -16 }, sim, locate, under, now);
			return { ...now.rotor };
		};
		const [here, off, far] = [at(30), at(70), at(230)];
		expect(here.level).toBe(1);
		expect(here.dull).toBe(0);
		expect(off.level).toBeLessThan(0.6);
		expect(far.level).toBeGreaterThan(0.03);
		expect(far.level).toBeLessThan(0.2);
		expect(far.dull).toBe(1);
		expect(at(30, 1).dull).toBe(1);
		expect(at(-30).pan).toBe(-1);
		// (Under a roof there's a little less of it, and no more than the rain there is.)
		expect(AROUND.rotor.dulled).toBeLessThan(AROUND.rotor.clear);

		const sfx = new Sfx(new EventTarget() as unknown as Window);
		const air = { rain: 0, wet: 0, under: 0, rotor: { x: 10, y: 30, z: -10 } };
		const heard = (dt: number, round: typeof air | { rain: number; wet: number; under: number }) => {
			sfx.update(sim, dt, locate, round);
			return sfx.around.rotor.level;
		};
		expect(heard(DT, air)).toBe(1);
		expect(heard(0, air)).toBe(0);
		expect(heard(DT, air)).toBe(1);
		expect(heard(DT, { rain: 0, wet: 0, under: 0 })).toBe(0);
	});
});
