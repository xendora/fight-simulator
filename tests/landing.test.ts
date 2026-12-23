import { afterEach, describe, expect, it } from "vitest";
import { heroes } from "../src/content/fighters";
import { plainArena } from "../src/content/plain";
import { LANDS, PROP_SPECS, type PropKind, THROW } from "../src/content/props";
import { type GroundImpact, groundImpacts } from "../src/render/groundImpacts";
import type { SimEvent } from "../src/sim/events";
import { Button, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** A bare place with only these things in it: the first lies beside player 1, who picks it up and throws it. */
async function thrown(
	kind: PropKind,
	others: { kind: PropKind; x: number; z: number }[],
	opts: { from?: number; to?: number; away?: boolean; ticks?: number } = {},
): Promise<{ sim: Sim; events: SimEvent[]; at: number }> {
	const arena = plainArena();
	const { from = 0, to = 12 } = opts;
	const half = PROP_SPECS[kind].half;
	arena.props = [
		{ kind, at: { x: 0, z: from - (0.45 + half.z + 0.3) }, yaw: 0 },
		...others.map((o) => ({ kind: o.kind, at: { x: o.x, z: o.z }, yaw: 0 })),
	];
	arena.spawns = [
		{ x: 0, y: 0, z: from },
		{ x: 0, y: 0, z: to },
	];
	const [, basalt] = heroes();
	const sim = await Sim.create({ arena, fighters: [basalt, basalt] });
	sims.push(sim);
	for (let t = 0; t < 8; t++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	const events: SimEvent[] = [];
	let at = -1;
	for (let t = 0; t < (opts.ticks ?? 160); t++) {
		const p1 =
			t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift[1] + 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL;
		// (Out of its way as it comes, if it's to miss.)
		const p2 = opts.away && at >= 0 ? makeInput(1, 0, t === at + 6 ? Button.Dodge : 0) : NEUTRAL;
		sim.step([p1, p2]);
		const news = sim.drainEvents();
		if (at < 0 && news.some((e) => e.type === "propThrow")) at = t;
		events.push(...news);
	}
	expect(at, "thrown").toBeGreaterThan(0);
	return { sim, events, at };
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

describe("what's thrown meets what's there", () => {
	it("a car thrown at a petrol pump sets it off, and whoever threw it did it", async () => {
		const { events } = await thrown("car", [{ kind: "pump", x: 0, z: 10 }]);
		const hit = of(events, "propHit").find((e) => e.prop === 1);
		expect(hit?.broke).toBe(true);
		expect(hit?.by).toBe(0);
		expect(of(events, "explosion").find((e) => e.prop === 1)?.by).toBe(0);
	});

	it("a post snaps, and another car is dented and shoved", async () => {
		const post = await thrown("car", [{ kind: "lamp", x: 0, z: 6 }]);
		expect(of(post.events, "propHit").some((e) => e.prop === 1 && e.broke)).toBe(true);
		const car = await thrown("car", [{ kind: "car", x: 0, z: 7 }]);
		const dent = of(car.events, "propHit").find((e) => e.prop === 1);
		expect(dent?.damage).toBeGreaterThan(80);
		expect(dent?.broke).toBe(false);
		// (Once, however many ways they touch after.)
		expect(of(car.events, "propHit").filter((e) => e.prop === 1)).toHaveLength(1);
	});

	it("a crate does next to nothing to a van, and a pump stands up to one", async () => {
		// (A van: thrown at their head, a crate goes over a car.)
		const van = await thrown("crate", [{ kind: "van", x: 0, z: 9 }]);
		expect(of(van.events, "propHit").find((e) => e.prop === 1)?.damage).toBeLessThan(60);
		const pump = await thrown("crate", [{ kind: "pump", x: 0, z: 10.8 }]);
		expect(of(pump.events, "propHit").some((e) => e.prop === 1)).toBe(true);
		expect(of(pump.events, "explosion")).toHaveLength(0);
		const post = await thrown("crate", [{ kind: "lamp", x: 0, z: 6 }]);
		expect(of(post.events, "propHit").find((e) => e.prop === 1)?.broke).toBe(false);
	});

	it("two that come up against the same thing in the same tick: the first breaks it, and it's gone for the other", async () => {
		const arena = plainArena();
		arena.props = [
			{ kind: "crate", at: { x: -0.42, z: 0 }, yaw: 0 },
			{ kind: "crate", at: { x: 0.42, z: 0 }, yaw: 0 },
			{ kind: "bin", at: { x: 0, z: 0.9 }, yaw: 0 },
		];
		arena.spawns = [
			{ x: -9, y: 0, z: -9 },
			{ x: 9, y: 0, z: -9 },
		];
		const sim = await Sim.create({ arena });
		sims.push(sim);
		for (let t = 0; t < 10; t++) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		for (const i of [0, 1]) sim.props?.release(i, { x: 0, y: 1, z: 14 }, 0, sim.tick, true);
		const still = { x: 0, y: 0, z: 0 };
		sim.props?.hit(2, still, still, PROP_SPECS.bin.health - 1);
		const events: SimEvent[] = [];
		for (let t = 0; t < 10; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "propHit").filter((e) => e.prop === 2 && e.broke)).toHaveLength(1);
		expect(sim.props?.present(2)).toBe(false);
	});

	it("a drum of fuel goes off on the first thing it meets, whether or not that's anyone", async () => {
		const { events, sim } = await thrown("barrel", [], { away: true });
		expect(of(events, "hit").filter((e) => e.move === "thrownProp")).toHaveLength(0);
		const boom = of(events, "explosion");
		expect(boom).toHaveLength(1);
		expect(boom[0]?.by).toBe(0);
		// (Where it came down: about where they'd been.)
		expect(boom[0]?.point.z).toBeGreaterThan(8);
		expect(sim.props?.present(0)).toBe(false);
	});

	it("a drum that's put down, or knocked out of someone's hands, doesn't", async () => {
		const arena = plainArena();
		arena.props = [{ kind: "barrel", at: { x: 0, z: -1.1 }, yaw: 0 }];
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: 12 },
		];
		const sim = await Sim.create({ arena });
		sims.push(sim);
		const events: SimEvent[] = [];
		for (let t = 0; t < 200; t++) {
			sim.step([t === 4 || t === 40 ? makeInput(0, 0, Button.Grab) : NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "propLift")).toHaveLength(1);
		expect(sim.fighters[0].holding).toBe(-1);
		expect(of(events, "propLand").length).toBeGreaterThan(0);
		expect(of(events, "explosion")).toHaveLength(0);
	});
});

describe("whatever comes down is heard, and the ground takes it", () => {
	const street = (events: SimEvent[], sim: Sim) => {
		const out: GroundImpact[] = [];
		groundImpacts(of(events, "propLand"), sim.fighters, [0, 0], 0, out);
		return out;
	};

	it("a crate that misses lands, and cracks the stone it lands on; a car digs a hole", async () => {
		const crate = await thrown("crate", [], { away: true });
		const landed = of(crate.events, "propLand");
		expect(landed.length).toBeGreaterThan(0);
		expect(landed[0]?.by).toBe(0);
		expect(street(crate.events, crate.sim)[0]?.kind).toBe("crack");
		const car = await thrown("car", [], { away: true });
		expect(street(car.events, car.sim).some((g) => g.kind === "dig")).toBe(true);
		const most = (events: SimEvent[]) => Math.max(...of(events, "propLand").map((e) => e.strength));
		expect(most(car.events)).toBeGreaterThan(1.5 * most(crate.events));
	});

	it("each at most once in a moment, and a thing lying still never", async () => {
		const { events, sim } = await thrown("bench", [{ kind: "crate", x: 6, z: 2 }], { away: true, ticks: 400 });
		const at = of(events, "propLand").map((e) => e.tick);
		for (let k = 1; k < at.length; k++)
			expect((at[k] as number) - (at[k - 1] as number)).toBeGreaterThanOrEqual(LANDS.rest);
		// (Settled by now.)
		for (let t = 0; t < 120; t++) sim.step([NEUTRAL, NEUTRAL]);
		expect(of(sim.drainEvents(), "propLand")).toHaveLength(0);
	});

	it("something heavy thrown at the wall round the place cracks it", async () => {
		const arena = plainArena();
		const far = arena.halfSize;
		const { events } = await thrown("car", [], { from: far - 12, to: far - 3, away: true });
		const crack = of(events, "wallCrack");
		expect(crack.length).toBeGreaterThan(0);
		expect(crack[0]?.normal.z).toBeLessThan(-0.9);
		expect(crack[0]?.point.z).toBeGreaterThan(far - 1);
	});
});
