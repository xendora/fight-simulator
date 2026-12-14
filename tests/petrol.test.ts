import { afterEach, describe, expect, it } from "vitest";
import { cityArena, footprints, type StructureDef } from "../src/content/city";
import { units } from "../src/content/damage";
import { PROP_SPECS, PUMPS } from "../src/content/props";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/**
 * The petrol station, where the garage stood: a shop at the back, and an
 * open canopy over four pumps. A pump broken open catches and goes up,
 * harder and wider than a car: it hurts and throws whoever is near, sets off
 * the pumps beside it (and the car filling up), and wrecks the canopy over it
 * and the front of the shop.
 */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const city = cityArena();
const named = (name: string) => city.structures.find((s) => s.name === name) as StructureDef;
const pump = PROP_SPECS.pump;
const boom = pump.explodes as NonNullable<typeof pump.explodes>;

async function at(a: [number, number], b: [number, number], seed = 1): Promise<Sim> {
	const arena = cityArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, seed });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

function run(sim: Sim, ticks: number, p1: (t: number) => InputFrame = () => NEUTRAL): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), NEUTRAL]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** The pumps, by their place in the props. */
function pumps(sim: Sim): number[] {
	const props = sim.props;
	if (!props) throw new Error("no props");
	const out: number[] = [];
	for (let i = 0; i < props.count; i++) if (props.kind(i) === "pump") out.push(i);
	return out;
}

/** How many of a structure's chunks still stand. */
function standing(sim: Sim, name: string): number {
	const d = sim.destruction;
	if (!d) throw new Error("no buildings");
	let first = 0;
	for (const s of city.structures) {
		if (s.name === name) {
			let n = 0;
			for (let i = first; i < first + s.chunks.length; i++) if (d.state(i) === INTACT) n++;
			return n;
		}
		first += s.chunks.length;
	}
	throw new Error(`no ${name}`);
}

describe("the petrol station", () => {
	it("stands where the garage did: a shop, and a canopy on posts over four pumps", () => {
		const shop = named("Petrol station");
		expect(shop.inside?.door).not.toBeNull();
		const roof = named("Forecourt");
		expect(roof.open).toBe(true);
		expect(roof.inside).toBeNull();
		expect(roof.chunks.filter((c) => c.kind === "column").length).toBeGreaterThanOrEqual(4);
		// The pumps are under it, clear of its posts, and the shop is behind it.
		expect(PUMPS).toHaveLength(4);
		for (const p of PUMPS) {
			expect(Math.abs(p.x - roof.center.x)).toBeLessThan(roof.size.x / 2 - pump.half.x);
			expect(Math.abs(p.z - roof.center.z)).toBeLessThan(roof.size.z / 2 - pump.half.z);
			for (const c of roof.chunks.filter((c) => c.kind === "column"))
				expect(Math.hypot(c.center.x - p.x, c.center.z - p.z)).toBeGreaterThan(1);
		}
		expect(shop.center.z - shop.size.z / 2).toBeGreaterThan(roof.center.z + roof.size.z / 2);
		// Open at the sides: the ground under it is street (people walk there, blasts dig it); the shop's isn't.
		const closed = footprints(city.structures);
		const under = (x: number, z: number) => closed.some((b) => Math.abs(x - b.x) < b.hx && Math.abs(z - b.z) < b.hz);
		expect(under(roof.center.x, roof.center.z)).toBe(false);
		expect(under(shop.center.x, shop.center.z)).toBe(true);
	});

	it("a pump goes up harder and wider than a car", () => {
		const car = PROP_SPECS.car.explodes as NonNullable<typeof PROP_SPECS.car.explodes>;
		expect(boom.radius).toBeGreaterThan(car.radius);
		expect(boom.damage).toBeGreaterThan(car.damage);
		expect(pump.anchored).toBe(true);
		expect(pump.lift).toBe("no");
	});

	it("a pump broken open catches, then blows up: setting off the others, the car and the station", async () => {
		// One fighter out on the street in front of it, the other well clear.
		const sim = await at([-1.5, 13.8], [20, -8]);
		const props = sim.props;
		if (!props) throw new Error("no props");
		const [me] = sim.fighters;
		const all = pumps(sim);
		expect(all).toHaveLength(4);
		const first = all[0] as number;
		const canopy = standing(sim, "Forecourt");
		const shop = standing(sim, "Petrol station");

		props.hit(first, props.position(first), { x: 0, y: 0, z: 0 }, props.health(first));
		expect(props.burning(first)).toBe(true);
		const lit = run(sim, boom.fuse - 1);
		expect(of(lit, "explosion")).toHaveLength(0);

		const events = run(sim, 240);
		const blasts = of(events, "explosion");
		// The first, then the rest of the pumps it set off, each a fuse after what lit it.
		expect(blasts[0]?.prop).toBe(first);
		expect(blasts[0]?.radius).toBe(boom.radius);
		const pumpsGone = blasts.filter((e) => all.includes(e.prop)).map((e) => e.prop);
		expect([...pumpsGone].sort()).toEqual([...all].sort());
		for (const i of all) expect(props.present(i)).toBe(false);
		// The car filling up between the islands went with them.
		const car = blasts.find((e) => props.kind(e.prop) === "car");
		expect(car).toBeDefined();
		// The fighter in front of it was hurt and thrown.
		const hit = of(events, "hit").find((e) => e.move === "explosion" && e.victim === 0);
		expect(hit).toBeDefined();
		expect(me.hp).toBeLessThan(me.def.maxHp);
		expect(me.def.maxHp - me.hp).toBeGreaterThanOrEqual(Math.floor(units(boom.damage) * 0.4));
		// The canopy is wrecked, and the front of the shop blown in.
		expect(standing(sim, "Forecourt")).toBeLessThan(canopy / 2);
		expect(standing(sim, "Petrol station")).toBeLessThan(shop);
		expect(of(events, "smash").some((e) => e.chunks > 0)).toBe(true);
	});

	it("a fighter can set one off with a heavy enough blow", async () => {
		// Standing just in front of the first pump, facing it (the opponent is behind the station).
		const p = PUMPS[0];
		const sim = await at([p.x, p.z - pump.half.z - 0.75], [p.x, 28]);
		const i = pumps(sim)[0] as number;
		// A fully charged punch.
		const events = run(sim, 220, (t) => (t < 120 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		expect(of(events, "propHit").some((e) => e.prop === i)).toBe(true);
		expect(of(events, "ignite").some((e) => e.prop === i)).toBe(true);
		expect(of(events, "explosion").some((e) => e.prop === i)).toBe(true);
	});

	it("plays out the same every time", async () => {
		const play = async () => {
			const sim = await at([-1.5, 13.8], [3, 13.8], 5);
			const props = sim.props;
			if (!props) throw new Error("no props");
			const i = pumps(sim)[1] as number;
			props.hit(i, props.position(i), { x: 0, y: 0, z: 0 }, props.health(i));
			run(sim, 240);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});
