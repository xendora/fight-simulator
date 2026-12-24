import * as THREE from "three/webgpu";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { alarmed } from "../src/alarms";
import { cityArena } from "../src/content/city";
import { ALARM } from "../src/content/props";
import { CanopyLights } from "../src/render/canopyLights";
import { CAR_LAMPS, type CarModel } from "../src/render/carModel";
import { PropView } from "../src/render/propView";
import { LAMP, LAMPS_AT, type LampHead, lampGlass, SIGNAL_ROUND, StreetLamps, signalAt } from "../src/render/weather";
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
