import type * as THREE from "three/webgpu";
import { describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { JET, type PropDef } from "../src/content/props";
import { airIn } from "../src/render/dust";
import { JetView } from "../src/render/jetView";
import { type LightName, lightNamed } from "../src/render/look";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { WHOLE_ROUNDS } from "./support/limits";

/** The main under a hydrant that's been knocked off: it lifts whoever's in it, and puts out what's burning near it (see JET). */

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** The plaza with a hydrant at its middle, knocked off already, and these things about it; the fighters out of the way. */
async function street(others: PropDef[] = [], broken = true) {
	const arena = cityArena();
	arena.props = [{ kind: "hydrant", at: { x: 0, z: 0 }, yaw: 0 }, ...others];
	arena.crowd = 0;
	const sim = await Sim.create({ arena, seed: 3 });
	const props = sim.props as NonNullable<typeof sim.props>;
	const events: SimEvent[] = [];
	const run = (ticks: number, a: InputFrame = NEUTRAL, b: InputFrame = NEUTRAL, each: () => void = () => {}) => {
		for (let i = 0; i < ticks; i++) {
			sim.step([a, b]);
			events.push(...sim.drainEvents());
			each();
		}
	};
	const put = (who: 0 | 1, x: number, z: number, y = 0.02) => {
		const f = sim.fighters[who];
		Object.assign(f.pos, { x, y, z });
		Object.assign(f.vel, { x: 0, y: 0, z: 0 });
		return f;
	};
	put(0, -9, -9);
	put(1, 9, 9);
	run(30);
	if (broken) props.hit(0, { x: 0, y: 0.4, z: 0 }, { x: 0, y: 0, z: 0 }, 9999);
	return { sim, props, events, run, put };
}
const drum = (x: number, z: number): PropDef => ({ kind: "barrel", at: { x, z }, yaw: 0 });
const car = (x: number, z: number): PropDef => ({ kind: "car", at: { x, z }, yaw: 0, color: 0x888888 });
const across = (p: { x: number; z: number }) => Math.hypot(p.x, p.z);

describe("the jet from a broken main", () => {
	it("lifts whoever walks into it as high as it goes, and sets them down beside it, not back in it", async () => {
		for (const [x, z] of [
			[0, 0],
			[0.3, 0],
			[0, -0.5],
			[-0.35, 0.3],
		] as const) {
			const { sim, events, run, put } = await street();
			const f = put(0, x, z);
			let top = 0;
			let up = 0;
			run(150, NEUTRAL, NEUTRAL, () => {
				top = Math.max(top, f.pos.y);
				if (!f.grounded) up++;
			});
			const from = `from ${x}, ${z}`;
			expect(top, from).toBeGreaterThan(JET.lifts * 0.75);
			expect(top, from).toBeLessThan(JET.lifts + 0.3);
			expect(f.grounded, from).toBe(true);
			expect(across(f.pos), from).toBeGreaterThan(JET.radius + 0.1);
			// (Up and down once, not held up there.)
			expect(up, from).toBeLessThan(110);
			expect(of(events, "jet").map((e) => e.who)).toEqual([0]);
			expect(sim.fighters[1].grounded).toBe(true);
		}
	});

	it("does nothing while the hydrant's still on it", async () => {
		const { events, run, put } = await street([], false);
		const f = put(0, 0.75, 0);
		run(60);
		expect(f.pos.y).toBeLessThan(0.1);
		expect(of(events, "jet")).toEqual([]);
	});

	it("leaves them their jump's air moves: up it and straight into an air punch", async () => {
		const { run, put } = await street();
		const f = put(0, 0.2, 0);
		run(20);
		expect(f.grounded).toBe(false);
		run(1, makeInput(0, 0, Button.Punch));
		run(3);
		expect([f.action.kind, f.action.move]).toEqual(["attack", "airPunch"]);
	});

	it("takes a body knocked through it higher, and further, than it would have gone", async () => {
		const flight = async (broken: boolean) => {
			const { run, put, props } = await street([], true);
			// (Nothing there at all, for what it would have done.)
			if (!broken) props.def(0).at.x = 20;
			const f = put(0, -2, 0.1, 0.3);
			setAction(f, "launched");
			Object.assign(f.vel, { x: 11, y: 5, z: 0 });
			f.grounded = false;
			let top = 0;
			let down = 0;
			run(120, NEUTRAL, NEUTRAL, () => {
				top = Math.max(top, f.pos.y);
				if (!down && f.action.kind !== "launched") down = f.pos.x;
			});
			return { top, down };
		};
		const [without, through] = [await flight(false), await flight(true)];
		expect(through.top).toBeGreaterThan(without.top + 0.5);
		expect(through.down).toBeGreaterThan(without.down + 1);
	});

	it("pushes someone lying in it off to one side, and leaves whoever has their weight behind something where they are", async () => {
		const { run, put } = await street();
		const f = put(0, 0.3, 0.1);
		setAction(f, "knockdown", 60);
		f.grounded = true;
		run(50);
		expect(f.action.kind).toBe("knockdown");
		expect(f.pos.y).toBeLessThan(0.1);
		expect(across(f.pos)).toBeGreaterThan(0.8);
		// (On their guard they stand in it, and are lifted as they let go.)
		const g = put(1, 0.1, 0.1);
		run(40, NEUTRAL, makeInput(0, 0, Button.Block));
		expect(g.pos.y).toBeLessThan(0.1);
		run(30);
		expect(g.pos.y).toBeGreaterThan(1.5);
	});

	it("puts out the fuel and the wreck of what has blown up near it, in a second or so; one further off burns on", async () => {
		const { sim, props, events, run } = await street([car(2.6, 0), drum(0, 8)]);
		// (Both blow up. The car's blast throws its wreck about: it's put back.)
		for (const i of [1, 2]) props.catchFire(i, 0);
		run(1);
		expect(sim.fires.list).toHaveLength(3);
		run(90);
		expect(sim.fires.list.map((f) => f.prop)).toEqual([-1]);
		expect(sim.fires.list[0]?.at.z).toBeGreaterThan(7);
		expect(new Set(of(events, "doused").map((e) => e.prop))).toEqual(new Set([-1, 1]));
	});

	it("a car about to go up beside it doesn't; one further off does", async () => {
		const { props, events, run } = await street([car(2.4, 0), car(12, 0)]);
		for (const i of [1, 2]) expect(props.catchFire(i, 50)).toBe(true);
		run(120);
		expect(of(events, "explosion").map((e) => e.prop)).toEqual([2]);
		expect([props.burning(1), props.exploded(1), props.exploded(2)]).toEqual([false, false, true]);
	});

	it("replays to the last bit", async () => {
		const go = async () => {
			const { sim, run, put } = await street([car(2.6, 0)]);
			sim.props?.catchFire(1, 20);
			put(0, -3, 0);
			run(50, makeInput(1, 0, 0));
			put(1, 0.2, 0.1);
			run(100, makeInput(-1, 0.2, Button.Punch), makeInput(0, 1, 0));
			return sim.hash();
		};
		expect(await go()).toBe(await go());
	});

	it("the AI isn't held up by one between the two of them: it's soon out of it, and fights on", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const SECONDS = 20;
		const fights = async (broken: boolean) => {
			let inIt = 0;
			let ticks = 0;
			let landed = 0;
			let longest = 0;
			for (let seed = 1; seed <= 8; seed++) {
				const { sim, props, events, run, put } = await street([], broken);
				if (!broken) props.def(0).at.x = 28;
				put(0, -1.6, 0);
				put(1, 1.6, 0);
				const minds = [0, 1].map((i) => new FighterAI(seed * 10 + i, "normal", sim)) as [FighterAI, FighterAI];
				const over: [number, number] = [0, 0];
				for (let t = 0; t < SECONDS * 60 && sim.winner === null; t++) {
					const [a, b] = sim.fighters;
					run(1, minds[0].think(a, b, props), minds[1].think(b, a, props));
					for (const f of sim.fighters) {
						const here = across(f.pos) < JET.clear;
						over[f.index] = here ? over[f.index] + 1 : 0;
						longest = Math.max(longest, over[f.index]);
						ticks++;
						if (here) inIt++;
					}
				}
				landed += of(events, "hit").length;
			}
			return { share: inIt / ticks, longest, landed };
		};
		const [without, there] = [await fights(false), await fights(true)];
		const both = JSON.stringify({ without, there });
		// (Up it, down and off it again is two seconds. The longest of all these is with both of them at it right there,
		// striking out of it and lifted again: what it mustn't be is somebody who can't get out.)
		expect(there.longest, both).toBeLessThan(4 * 60);
		expect(there.share, both).toBeLessThan(0.1);
		expect(there.share, both).toBeLessThan(without.share * 0.75);
		expect(there.landed, both).toBeGreaterThan(without.landed * 0.75);
	});
});

describe("the water as it's drawn", () => {
	const bright = (c: Readonly<THREE.Color>) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
	/** What each jet has of its own: how long it has been open, and the light it's in. */
	const own = (j: JetView) => j.mesh.userData.jet as { open: number; lit: THREE.Color; foot: THREE.Vector3 };

	it("is as bright as something white standing there, in every light: it never glows", () => {
		for (const name of [null, "day", "evening", "night", "rain", "nightRain"] as (LightName | null)[]) {
			const air = airIn(lightNamed(name));
			const jet = new JetView(3, 4);
			jet.update(true, 0, 1 / 60, air, null);
			// (White paving there: the sun by how high it is, and all of the sky. A white wall, facing the sun: by how low
			// it is, and half of the sky and of the ground. Whichever's the brighter.)
			const paving = bright(air.sun) * Math.max(0, air.toSun.y) + bright(air.sky);
			const wall = bright(air.sun) * Math.hypot(air.toSun.x, air.toSun.z) + (bright(air.sky) + bright(air.ground)) / 2;
			const share = bright(own(jet).lit) / Math.max(paving, wall);
			expect(share, `${name}`).toBeGreaterThan(0.35);
			expect(share, `${name}`).toBeLessThan(0.7);
		}
	});

	it("comes up from the ground as the main opens, wherever that is by then, and there's none of it for the next fight", () => {
		const jet = new JetView(3, 4);
		expect(jet.mesh.visible).toBe(false);
		for (let i = 0; i < 30; i++) jet.update(true, -0.2, 1 / 60, null, null);
		expect(jet.mesh.visible).toBe(true);
		expect(own(jet).open).toBeCloseTo(0.5, 5);
		expect(own(jet).foot.toArray()).toEqual([3, -0.2, 4]);
		jet.update(false, 0, 0, null, null);
		expect(jet.mesh.visible).toBe(false);
		expect(own(jet).open).toBe(0);
	});

	it("is the same pieces of water in every one of them: nothing's made for another", () => {
		const [a, b] = [new JetView(0, 0), new JetView(5, 5)];
		expect(a.mesh.geometry).toBe(b.mesh.geometry);
		expect(a.mesh.material).toBe(b.mesh.material);
	});
});
