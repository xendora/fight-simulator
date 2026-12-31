import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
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
		const post = await thrown("car", [{ kind: "lamp", x: 0, z: 7 }]);
		expect(of(post.events, "propHit").some((e) => e.prop === 1 && e.broke)).toBe(true);
		const car = await thrown("car", [{ kind: "car", x: 0, z: 9.5 }]);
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

/** What the project owner asked for: cars felt light once thrown, on people, on other things and on buildings alike. */
describe("a car weighs what it weighs", () => {
	/** How fast it's going along the ground, and where it is, each tick. */
	async function watched(others: { kind: PropKind; x: number; z: number }[], guard = false, far = 12) {
		const arena = plainArena();
		arena.props = [
			{ kind: "car", at: { x: 0, z: -(0.75 + PROP_SPECS.car.half.z) }, yaw: 0 },
			...others.map((o) => ({ kind: o.kind, at: { x: o.x, z: o.z }, yaw: 0 })),
		];
		arena.spawns = [
			{ x: 0, y: 0, z: 0 },
			{ x: 0, y: 0, z: far },
		];
		const [, basalt] = heroes();
		const sim = await Sim.create({ arena, fighters: [basalt, basalt] });
		sims.push(sim);
		const props = sim.props as NonNullable<typeof sim.props>;
		const events: SimEvent[] = [];
		const path: { tick: number; z: number; y: number; speed: number; them: number; theirs: number }[] = [];
		for (let t = 0; t < 200; t++) {
			const p1 =
				t === 8 ? makeInput(0, 0, Button.Grab) : t === THROW.lift[1] + 14 ? makeInput(0, 0, Button.Kick) : NEUTRAL;
			sim.step([p1, guard && t > 20 ? makeInput(0, 0, Button.Block) : NEUTRAL]);
			events.push(...sim.drainEvents());
			const [v, at, them] = [props.velocity(0), props.position(0), sim.fighters[1]];
			path.push({
				tick: sim.tick,
				z: at.z,
				y: at.y,
				speed: Math.hypot(v.x, v.z),
				them: them.pos.z,
				theirs: Math.hypot(them.vel.x, them.vel.z),
			});
		}
		const threw = of(events, "propThrow")[0]?.tick ?? 0;
		return { sim, events, path, threw, since: (tick: number) => path.filter((p) => p.tick > tick) };
	}

	it("comes down like one: not a second in the air for twelve metres, and hard", async () => {
		const { events, threw } = await watched([]);
		const met = of(events, "hit").find((e) => e.move === "thrownProp");
		expect((met?.tick ?? 999) - threw).toBeLessThan(55);
		expect(Math.max(...of(events, "propLand").map((e) => e.strength))).toBeGreaterThan(0.45);
	});

	it("bowls somebody over and goes on, with them ahead of it", async () => {
		const { events, path, threw, since } = await watched([]);
		const met = of(events, "hit").find((e) => e.move === "thrownProp") as Extract<SimEvent, { type: "hit" }>;
		const before = path.find((p) => p.tick === met.tick - 1)?.speed ?? 0;
		const [on] = since(met.tick + 14);
		expect(on?.speed ?? 0).toBeGreaterThan(before * 0.6);
		expect(Math.max(...since(met.tick).map((p) => p.theirs))).toBeGreaterThan(9);
		const end = path.at(-1) as (typeof path)[0];
		expect(end.z - 12).toBeGreaterThan(3);
		expect(end.them - 12).toBeGreaterThan(6);
		// (And never comes up through them.)
		for (const p of since(met.tick)) expect(p.them, `${p.tick - threw}`).toBeGreaterThan(p.z);
		expect(of(events, "propHit").find((e) => e.prop === 0 && e.tick === met.tick)?.ram).toBe(true);
	});

	it("is stopped by a guard, which is driven back for it", async () => {
		const { events, path } = await watched([], true);
		expect(of(events, "block").some((e) => e.move === "thrownProp")).toBe(true);
		const end = path.at(-1) as (typeof path)[0];
		expect(end.them - 12).toBeGreaterThan(0.4);
		expect(end.z).toBeLessThan(end.them);
	});

	it("shunts a parked car along the street, and goes through a post or a barrier", async () => {
		// (Thrown at somebody well beyond it, who isn't standing against the far end of it.)
		const parked = await watched([{ kind: "car", x: 0, z: 14 }], false, 21);
		const at = parked.sim.props?.position(1) as { x: number; z: number };
		expect(Math.hypot(at.x, at.z - 14)).toBeGreaterThan(0.8);
		expect(of(parked.events, "propHit").find((e) => e.prop === 1)?.ram).toBe(true);
		// (A barrier's low: it has to be where the car comes down.)
		for (const [kind, z, far] of [
			["lamp", 7, 12],
			["barrier", 14, 21],
		] as const) {
			const { events, path } = await watched([{ kind, x: 0, z }], false, far);
			const hit = of(events, "propHit").find((e) => e.prop === 1);
			expect(hit?.broke, kind).toBe(true);
			const [was, on] = [-1, 3].map((n) => path.find((p) => p.tick === (hit?.tick ?? 0) + n)?.speed ?? 0);
			expect(on, kind).toBeGreaterThan((was as number) * 0.75);
		}
	});

	it("shunts a parked car through whoever is caught between the two", async () => {
		// (Knocked back against it, and pinned there: it went 0.4 m when all the weight stopped at them.)
		const z = 12 + PROP_SPECS.car.half.z + 1.5;
		const { sim, events } = await watched([{ kind: "car", x: 0, z }]);
		expect(of(events, "hit").some((e) => e.move === "thrownProp")).toBe(true);
		const at = sim.props?.position(1) as { x: number; z: number };
		expect(at.z - z).toBeGreaterThan(1.2);
	});

	it("goes in through the front of a building by its nose, and takes more of it than a crate does", async () => {
		const into = async (kind: PropKind) => {
			const arena = cityArena();
			// (Nothing else in the street for it to meet first.)
			arena.props = [{ kind, at: { x: 0, z: 0 }, yaw: 0 }];
			const sim = await Sim.create({ arena });
			sims.push(sim);
			const props = sim.props as NonNullable<typeof sim.props>;
			const i = 0;
			const body = props.colliderOf(i)?.parent();
			// (Nose first, at the front of the west side: x = -17.)
			body?.setTranslation({ x: -9, y: 1.4, z: 0 }, true);
			body?.setRotation({ x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, true);
			props.release(i, { x: -14, y: 1.5, z: 0 }, 0, sim.tick, true);
			let broke = 0;
			let furthest = 0;
			for (let t = 0; t < 90; t++) {
				sim.step([NEUTRAL, NEUTRAL]);
				for (const e of sim.drainEvents()) if (e.type === "smash") broke += e.chunks;
				if (props.present(i)) furthest = Math.min(furthest, props.position(i).x);
			}
			return { broke, furthest };
		};
		const [car, crate] = [await into("car"), await into("crate")];
		// (Its front is at -16.5: the car's middle is through it, and its nose two metres in.)
		expect(car.broke).toBeGreaterThan(10);
		expect(car.furthest).toBeLessThan(-16.5);
		expect(crate.broke).toBeLessThan(car.broke);
	});
});
