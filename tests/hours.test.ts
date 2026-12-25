import * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { alarmed } from "../src/alarms";
import { cityArena } from "../src/content/city";
import { POLICE } from "../src/content/police";
import { ALARM } from "../src/content/props";
import { CanopyLights } from "../src/render/canopyLights";
import { CAR_LAMPS, type CarModel } from "../src/render/carModel";
import { PropView } from "../src/render/propView";
import {
	BEACON,
	BEACONS_AT,
	beaconNear,
	LAMP,
	LAMPS_AT,
	type LampHead,
	lampGlass,
	SIGNAL_ROUND,
	StreetLamps,
	signalAt,
	WEATHER,
} from "../src/render/weather";
import { type Destruction, INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { NEUTRAL } from "../src/sim/input";
import type { Props } from "../src/sim/props";
import { Sim } from "../src/sim/sim";
import { DT } from "../src/sim/time";
import { standInCanvas } from "./support/canvas";

/** What's lit in the street goes by the hour: cars, signals, street lamps and the petrol station's canopy. */

beforeAll(standInCanvas);

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
	WEATHER.lamps.value = 0;
});

async function street(): Promise<Sim> {
	const sim = await Sim.create({ arena: cityArena(), seed: 1 });
	sims.push(sim);
	return sim;
}

describe("the signals", () => {
	const shown = (t: number, other: boolean) => {
		const s = { x: 0, y: 0, z: 0 };
		signalAt(t, other, s);
		return s;
	};

	it("never let both ways go at once: the one's red for as long as the other isn't", () => {
		for (let t = 0; t < SIGNAL_ROUND.all * 2; t += 0.05) {
			const [a, b] = [shown(t, false), shown(t, true)];
			for (const s of [a, b]) expect(s.x + s.y + s.z, `${t}: one lit at least`).toBeGreaterThan(0);
			// (Green or amber by itself is a way that's going.)
			const goes = (s: typeof a) => s.x === 0;
			expect(goes(a) && goes(b), `at ${t.toFixed(2)} s`).toBe(false);
		}
	});

	it("go green, amber, red, red and amber, and round again, and nothing of it is quick enough to flash", () => {
		const said: string[] = [];
		const changed: number[] = [];
		for (let t = 0; t < SIGNAL_ROUND.all; t += 0.02) {
			const { x, y, z } = shown(t, false);
			const now = `${x ? "red " : ""}${y ? "amber " : ""}${z ? "green " : ""}`.trim();
			if (now !== said.at(-1)) {
				said.push(now);
				changed.push(t);
			}
		}
		expect(said).toEqual(["green", "amber", "red", "red amber"]);
		for (let k = 1; k < changed.length; k++)
			expect((changed[k] as number) - (changed[k - 1] as number)).toBeGreaterThan(0.9);
	});
});

describe("a parked car's lights", () => {
	/** A view of the street's props, and how bright the lamps of car `i` are after a frame of `dt`. */
	async function parked(): Promise<{ sim: Sim; props: Props; view: PropView; lamps(i: number, dt?: number): number }> {
		const sim = await street();
		const props = sim.props as Props;
		const view = new PropView(props);
		const { meshes } = view as unknown as { meshes: { car?: CarModel }[] };
		const lamps = (i: number, dt = DT) => {
			view.update(1, dt);
			return meshes[i]?.car?.lamps ?? Number.NaN;
		};
		return { sim, props, view, lamps };
	}

	it("are off by day and on at night, as the street lamps are", async () => {
		const { props, view, lamps } = await parked();
		for (let i = 0; i < props.count; i++) {
			if (!props.present(i) || (props.kind(i) !== "car" && props.kind(i) !== "van")) continue;
			view.lamps(0);
			expect([lamps(i), lampGlass().emissiveIntensity]).toEqual([0, 0]);
			view.lamps(1);
			expect([lamps(i), lampGlass().emissiveIntensity]).toEqual([CAR_LAMPS.side, LAMP.glass]);
		}
	});

	it("go on and off as its alarm goes, about once a second, and then are as they were", async () => {
		const { view, lamps } = await parked();
		for (const hour of [0, 1]) {
			view.lamps(hour);
			view.alarm(0);
			const lit: boolean[] = [];
			for (let t = 0; t < ALARM.seconds + 1; t += DT) lit.push(lamps(0) > 0);
			const turns = lit.filter((on, k) => k > 0 && on !== lit[k - 1]).length;
			// (On and off again is two of them: never as many as three flashes in a second, by a long way.)
			expect(turns / 2 / ALARM.seconds).toBeGreaterThan(0.6);
			expect(turns / 2 / ALARM.seconds).toBeLessThan(1.2);
			expect(lit.at(-1)).toBe(hour === 1);
			// Nobody else's do.
			view.alarm(0);
			for (let t = 0; t < 2; t += DT) expect(lamps(1) > 0).toBe(hour === 1);
			for (let t = 0; t < ALARM.seconds; t += DT) lamps(0);
		}
	});

	it("only stay on with it for whoever wants nothing that flashes, and stop for the next fight", async () => {
		const { props, view, lamps } = await parked();
		view.lamps(0);
		view.flashes = false;
		view.alarm(0);
		for (let t = 0; t < ALARM.seconds - 0.1; t += DT) expect(lamps(0)).toBeGreaterThan(0);
		view.flashes = true;
		view.alarm(0);
		lamps(0);
		view.rebind(props);
		expect(lamps(0)).toBe(0);
	});

	it("is set off by a hard blow that doesn't wreck it, and by nothing else", async () => {
		const { sim, props } = await parked();
		const point = { x: 0, y: 0, z: 0 };
		const hit = (prop: number, strength: number, broke = false) =>
			alarmed(
				{ type: "propHit", tick: 0, prop, point, strength, broke } as Extract<SimEvent, { type: "propHit" }>,
				sim,
			);
		expect(hit(0, 0.6)).toBe(true);
		expect(hit(0, 0.3)).toBe(false);
		expect(hit(0, 1, true)).toBe(false);
		const crate = Array.from({ length: props.count }, (_, i) => i).find((i) => props.kind(i) === "crate") as number;
		expect(hit(crate, 0.6)).toBe(false);
		// (Nor with somebody sat in it.)
		const { getaway } = sim;
		expect(getaway?.phase).toBe("parked");
		expect(hit(getaway?.car as number, 0.6)).toBe(false);
	});
});

describe("the lamps on the police's cars", () => {
	/** A street they've come to, its view, and how much of their light falls on the ground a little way off a car of theirs. */
	async function called(answer: 0 | 2 = 2) {
		const arena = cityArena({ start: 1 });
		if (answer) arena.answer = answer;
		const sim = await Sim.create({ arena, seed: 1 });
		sims.push(sim);
		const props = sim.props as Props;
		const view = new PropView(props);
		const cars = Array.from({ length: props.count }, (_, i) => i).filter(
			(i) => props.def(i).color === POLICE.paint && props.cutFrom(i) < 0,
		);
		const near = (i: number, angle: number) => {
			const { x, z } = props.position(i);
			return beaconNear(x + Math.sin(angle) * 3, 0, z + Math.cos(angle) * 3);
		};
		const frames = (seconds: number, seen: () => void) => {
			for (let t = 0; t < seconds; t += DT) {
				view.update(1, DT);
				seen();
			}
		};
		return { sim, props, view, cars, near, frames };
	}

	it("go round slowly and evenly: something near is lit well under once a second, and it comes up and goes down", async () => {
		const { cars, near, frames } = await called();
		expect(cars).toHaveLength(BEACON.most);
		WEATHER.lamps.value = 1;
		frames(1, () => {});
		for (const angle of [0, 1, 2.5]) {
			const seen: number[] = [];
			const seconds = POLICE.turn * 4;
			frames(seconds, () => seen.push(near(cars[0] as number, angle)));
			const [low, high] = [Math.min(...seen), Math.max(...seen)];
			let peaks = 0;
			for (let k = 1; k + 1 < seen.length; k++) {
				const [was, now, next] = [seen[k - 1], seen[k], seen[k + 1]] as [number, number, number];
				if (now > was && now >= next && now > (low + high) / 2) peaks++;
				// (From its least to its most takes a fifth of a second and more, however it's asked.)
				expect(Math.abs(now - was)).toBeLessThan((high - low) / 12);
			}
			expect(peaks / seconds).toBeLessThan(0.8);
			expect(peaks).toBeGreaterThan(4);
			// And between one and the next there's still some.
			expect(low).toBeGreaterThan(high * 0.1);
		}
	});

	it("are steady for whoever wants nothing that flashes: only lit, all round, and as much as they are on the whole", async () => {
		const { view, cars, near, frames } = await called();
		frames(1, () => {});
		const mean: number[] = [];
		frames(POLICE.turn * 2, () => mean.push(near(cars[0] as number, 1)));
		view.flashes = false;
		const seen: number[] = [];
		frames(POLICE.turn * 2, () => seen.push(near(cars[0] as number, 1), near(cars[0] as number, 2.4)));
		expect(Math.max(...seen) - Math.min(...seen)).toBeLessThan(1e-3 * Math.max(...seen));
		expect(seen[0]).toBeCloseTo(mean.reduce((n, v) => n + v, 0) / mean.length, 1);
	});

	it("come up as the round starts, go out with a wreck, and aren't there at all till the police are", async () => {
		const { sim, props, cars, near, frames } = await called();
		const seen: number[] = [];
		frames(POLICE.lit, () => seen.push(near(cars[0] as number, 1)));
		expect(seen[0] as number).toBeLessThan(0.02);
		frames(POLICE.turn, () => seen.push(near(cars[0] as number, 1)));
		expect(Math.max(...seen)).toBeGreaterThan(0.2);
		const car = cars[0] as number;
		props.hit(car, props.position(car), { x: 0, y: 0, z: 0 }, 9999);
		sim.step([NEUTRAL, NEUTRAL]);
		expect(props.broken(car)).toBe(true);
		frames(POLICE.lit + DT * 2, () => {});
		expect(near(car, 1)).toBe(0);
		// (The other one's are its own.)
		const other: number[] = [];
		frames(POLICE.turn, () => other.push(near(cars[1] as number, 1)));
		expect(Math.max(...other)).toBeGreaterThan(0.2);
		const none = await called(0);
		none.frames(1, () => {});
		expect(BEACONS_AT.map(({ value }) => value.toArray())).toEqual([
			[0, 0, 0, 0],
			[0, 0, 0, 0],
		]);
	});

	it("cost nothing till then, nor do their barriers: nothing's drawn of them but once, in the warm-up", async () => {
		for (const answer of [0, 2] as const) {
			const { view, cars, frames } = await called(answer);
			const { meshes, batches } = view as unknown as {
				meshes: { kind: string; car?: CarModel; batch?: object }[];
				batches: { meshes: THREE.Mesh[] }[];
			};
			const barriers = batches.filter((b) => meshes.some((m) => m.batch === b && m.kind === "trestle"));
			expect(barriers).toHaveLength(1);
			const shown = () => [
				...cars.map((i) => meshes[i]?.car?.root.visible),
				...barriers.flatMap((b) => b.meshes.map((m) => m.visible)),
			];
			frames(DT, () => {});
			expect(new Set(shown())).toEqual(new Set([answer > 0]));
			view.showExtras(true);
			expect(new Set(shown())).toEqual(new Set([true]));
			view.showExtras(false);
			frames(DT, () => {});
			expect(new Set(shown())).toEqual(new Set([answer > 0]));
		}
	});

	it("are drawn by the numbers the car has: the way its beam points now, in its own frame", async () => {
		const { view, cars, frames } = await called();
		const { meshes } = view as unknown as { meshes: { car?: CarModel }[] };
		frames(1, () => {});
		for (const [k, i] of cars.entries()) {
			const car = meshes[i]?.car as CarModel;
			const { value: at } = BEACONS_AT[k] as (typeof BEACONS_AT)[number];
			const way = new THREE.Vector3(car.beacon.x, 0, car.beacon.y).applyQuaternion(car.root.quaternion);
			expect(Math.abs(way.x * at.z + way.z * at.w)).toBeCloseTo(1, 2);
			expect([car.beacon.z, car.beacon.w]).toEqual([1, 1]);
			expect([at.x, at.y]).toEqual([car.root.position.x, car.root.position.z]);
		}
	});
});

describe("the petrol station's canopy", () => {
	const roofs = () => {
		const lit = cityArena().structures.filter((s) => s.lights);
		expect(lit.map((s) => s.name)).toEqual(["Forecourt"]);
		return lit;
	};
	/** How many of the panels are drawn. */
	const drawn = (lights: CanopyLights) => {
		const m = new THREE.Matrix4();
		let n = 0;
		for (let i = 0; i < lights.mesh.count; i++) {
			lights.mesh.getMatrixAt(i, m);
			if (m.determinant() > 0.5) n++;
		}
		return n;
	};

	it("has its lights in the underside of its roof, clear of the posts and of anybody's head", async () => {
		const [canopy] = roofs();
		const sim = await street();
		const lights = new CanopyLights(cityArena());
		lights.update(sim.destruction as Destruction);
		expect(lights.mesh.count).toBe(canopy?.lights?.length);
		expect(drawn(lights)).toBe(lights.mesh.count);
		const { geometry } = lights.mesh;
		geometry.computeBoundingBox();
		const under = Math.min(
			...(canopy?.chunks ?? []).filter((c) => c.kind === "roof").map((c) => c.center.y - c.half.y),
		);
		const m = new THREE.Matrix4();
		for (let i = 0; i < lights.mesh.count; i++) {
			lights.mesh.getMatrixAt(i, m);
			const box = (geometry.boundingBox as THREE.Box3).clone().applyMatrix4(m);
			expect(box.min.y).toBeGreaterThan(under - 0.02);
			expect(box.max.y).toBeGreaterThan(under);
			for (const c of canopy?.chunks ?? []) {
				if (c.kind === "roof" || c.kind === "trim") continue;
				const apart = Math.max(
					Math.abs((box.min.x + box.max.x) / 2 - c.center.x) - c.half.x - (box.max.x - box.min.x) / 2,
					Math.abs((box.min.z + box.max.z) / 2 - c.center.z) - c.half.z - (box.max.z - box.min.z) / 2,
				);
				expect(apart, "from a post").toBeGreaterThan(0);
			}
		}
	});

	it("lights the ground and whoever's near with the street lamps, by as many of them as are still up", async () => {
		const sim = await street();
		const d = sim.destruction as Destruction;
		const props = new PropView(sim.props as Props);
		const lights = new CanopyLights(cityArena());
		const heads = new StreetLamps().heads;
		const lit = () => {
			props.update(1, DT);
			lights.update(d);
			const { lamps, lit: up } = props.lampsAt(heads);
			// (There's room for all of them.)
			expect(lamps + roofs().length).toBeLessThanOrEqual(LAMPS_AT.length);
			const all = lights.lampsAt(heads, lamps, up);
			return { pool: LAMPS_AT[lamps]?.value as THREE.Vector3, more: all - up, head: heads[up] as LampHead };
		};
		const before = lit();
		expect(before.pool.toArray()).toEqual([0, 1, 18.5]);
		expect(before.more).toBe(1);
		// (From in the middle of it, over anybody's head and under the roof, and no brighter close to.)
		expect(before.head.at.y).toBeGreaterThan(2);
		expect(before.head.at.y).toBeLessThan(4);
		expect(before.head.near).toBeGreaterThan(LAMP.near);
		// Its posts at one end gone, that end of the roof comes down, and its lights with it.
		for (const z of [17, 20])
			for (let k = 0; k < 2; k++)
				d.smash({ x: 3, y: 1.2, z }, { x: 1, y: 0, z: 0 }, 30, sim.rng, 1.4, { outright: true });
		for (let t = 0; t < 200; t++) sim.step([NEUTRAL, NEUTRAL]);
		const after = lit();
		const share = drawn(lights) / lights.mesh.count;
		expect(share).toBeLessThan(1);
		expect(after.pool.y).toBeCloseTo(share, 5);
		// All of it gone, there's no light there at all; and a new street has the lot.
		for (let i = 0; i < d.count; i++)
			if (d.def(i).kind === "column" && d.state(i) === INTACT && Math.abs(d.def(i).center.z - 18.5) < 2)
				d.smash(d.def(i).center, { x: 1, y: 0, z: 0 }, 60, sim.rng, 0.6, { outright: true });
		for (let t = 0; t < 200; t++) sim.step([NEUTRAL, NEUTRAL]);
		const none = lit();
		expect([none.more, none.pool.y, drawn(lights)]).toEqual([0, 0, 0]);
		const again = await street();
		lights.update(again.destruction as Destruction);
		expect(drawn(lights)).toBe(lights.mesh.count);
	});
});
