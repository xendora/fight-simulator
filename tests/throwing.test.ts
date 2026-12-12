import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { THROW } from "../src/content/props";
import { LOOSE } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** A city fight; `swap` puts Basalt (the strong one) first. */
async function city(a: [number, number], b: [number, number], swap = false): Promise<Sim> {
	const arena = cityArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const { heroes } = await import("../src/content/fighters");
	const [k, bas] = heroes();
	const sim = await Sim.create({ arena, fighters: swap ? [bas, k] : [k, bas] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

type Script = (t: number) => InputFrame;
function run(sim: Sim, ticks: number, p1: Script = () => NEUTRAL, p2: Script = () => NEUTRAL): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), p2(t)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

const press =
	(button: number, at = 0): Script =>
	(t) =>
		t === at ? makeInput(0, 0, button) : NEUTRAL;

// The first crate is at (8.5, -8.5).
const CRATE: [number, number] = [8.5, -8.5];

describe("picking up and throwing", () => {
	it("grab next to a crate, with the opponent away, lifts it overhead", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [me] = sim.fighters;
		const events = run(sim, THROW.lift + 10, press(Button.Grab));
		expect(of(events, "propLift")).toHaveLength(1);
		expect(me.action.kind).toBe("carry");
		expect(me.holding).toBeGreaterThanOrEqual(0);
		const props = sim.props;
		expect(props?.position(me.holding).y).toBeGreaterThan(2);
	});

	it("throwing it hits the opponent: damage and a stagger", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [, them] = sim.fighters;
		const events = run(sim, 120, (t) =>
			t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Punch) : NEUTRAL,
		);
		expect(of(events, "propThrow")).toHaveLength(1);
		const hits = of(events, "hit").filter((h) => h.move === "thrownProp");
		expect(hits).toHaveLength(1);
		expect(them.hp).toBeLessThan(them.def.maxHp);
	});

	it("close to the opponent, grab is a grab, not a pick-up", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 2.1, CRATE[1]]);
		const events = run(sim, 30, press(Button.Grab));
		expect(of(events, "propLift")).toHaveLength(0);
		expect(of(events, "grabbed")).toHaveLength(1);
	});

	it("a thrown crate can be blocked", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [, them] = sim.fighters;
		const events = run(
			sim,
			120,
			(t) => (t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Kick) : NEUTRAL),
			() => makeInput(0, 0, Button.Block),
		);
		expect(of(events, "block").some((b) => b.move === "thrownProp")).toBe(true);
		expect(of(events, "hit").filter((h) => h.move === "thrownProp")).toHaveLength(0);
		expect(them.hp).toBeGreaterThan(them.def.maxHp - 10);
	});

	it("a thrown crate can be dodged", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [, them] = sim.fighters;
		let throwAt = -1;
		const events: SimEvent[] = [];
		for (let t = 0; t < 120; t++) {
			const p1 =
				t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
			// Dodge (sideways) a few frames after it leaves the hands.
			const p2 = throwAt >= 0 && t === throwAt + 4 ? makeInput(0, 1, Button.Dodge) : NEUTRAL;
			sim.step([p1, p2]);
			const evs = sim.drainEvents();
			events.push(...evs);
			if (throwAt < 0 && evs.some((e) => e.type === "propThrow")) throwAt = t;
		}
		expect(of(events, "hit").filter((h) => h.move === "thrownProp")).toHaveLength(0);
		expect(them.hp).toBe(them.def.maxHp);
	});

	it("getting hit while carrying knocks the prop out of your hands", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 3.4, CRATE[1]]);
		const [me, them] = sim.fighters;
		run(sim, THROW.lift + 4, press(Button.Grab));
		expect(me.action.kind).toBe("carry");
		const prop = me.holding;
		// They rush in and hit.
		them.pos.x = me.pos.x - 1.1;
		run(sim, 30, () => NEUTRAL, press(Button.Punch));
		expect(me.holding).toBe(-1);
		expect(sim.props?.heldBy(prop)).toBe(-1);
	});

	it("grab again sets it down", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [me] = sim.fighters;
		run(sim, THROW.lift + 4, press(Button.Grab));
		const prop = me.holding;
		run(sim, 60, press(Button.Grab, 2));
		expect(me.holding).toBe(-1);
		expect(me.action.kind).toBe("free");
		expect(sim.props?.position(prop).y ?? 9).toBeLessThan(1);
	});

	it("either hero can lift a car; only the strong can lift a van", async () => {
		// The first car is at (12.5, -5.5), 1.9 m wide.
		for (const basalt of [false, true]) {
			const sim = await city([10.6, -5.5], [3, -5.5], basalt);
			const events = run(sim, THROW.lift + 4, press(Button.Grab));
			expect(of(events, "propLift")).toHaveLength(1);
			expect(sim.props?.kind(sim.fighters[0].holding)).toBe("car");
		}
		// The van is at (12.6, 7.6), 2.1 m wide.
		const weak = await city([10.6, 7.6], [3, 7.6]);
		expect(of(run(weak, 30, press(Button.Grab)), "propLift")).toHaveLength(0);
		const strong = await city([10.6, 7.6], [3, 7.6], true);
		expect(of(run(strong, THROW.lift + 4, press(Button.Grab)), "propLift")).toHaveLength(1);
		expect(strong.props?.kind(strong.fighters[0].holding)).toBe("van");
	});

	it("a car thrown at someone knocks them flying", async () => {
		const sim = await city([10.6, -5.5], [3, -5.5], true);
		const [, them] = sim.fighters;
		let flew = false;
		run(sim, 150, (t) => {
			if (them.action.kind === "launched") flew = true;
			return t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Punch) : NEUTRAL;
		});
		expect(flew).toBe(true);
		expect(them.hp).toBeLessThan(them.def.maxHp - 100);
	});

	it("a prop thrown into a building smashes through the wall", async () => {
		const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
		const [me, them] = sim.fighters;
		run(sim, THROW.lift + 4, press(Button.Grab));
		// Carry it round to face the kiosk (front wall at z = -18.5), with them on the far side of it.
		me.pos.x = 0;
		me.pos.z = -12.5;
		them.pos.x = 0;
		them.pos.z = -27;
		run(sim, 20);
		const events = run(sim, 90, press(Button.Punch));
		let loose = 0;
		const d = sim.destruction;
		if (d) for (let i = 0; i < d.count; i++) if (d.state(i) === LOOSE) loose++;
		expect(of(events, "smash").some((e) => e.chunks > 0)).toBe(true);
		expect(loose).toBeGreaterThan(0);
	});

	it("replays exactly", async () => {
		const play = async () => {
			const sim = await city([CRATE[0] - 0.95, CRATE[1]], [CRATE[0] - 7, CRATE[1]]);
			run(sim, 200, (t) =>
				t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 6 ? makeInput(0, 0, Button.Punch) : NEUTRAL,
			);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});

describe("training dummy and props", () => {
	it("attack mode picks things up and throws them at you", async () => {
		const { TrainingDummy } = await import("../src/sim/ai/trainingDummy");
		const sim = await city([0, 0], [6, -6]);
		const dummy = new TrainingDummy(5);
		dummy.mode = "attack";
		const [me, them] = sim.fighters;
		const events: SimEvent[] = [];
		for (let t = 0; t < 60 * 90; t++) {
			// Keep backing off now and then, so it has room to fetch something.
			const dx = them.pos.x - me.pos.x;
			const dz = them.pos.z - me.pos.z;
			const d = Math.hypot(dx, dz) || 1;
			const p1 = Math.floor(t / 200) % 2 === 0 && d < 9 ? makeInput(-dx / d, -dz / d, 0) : NEUTRAL;
			sim.step([p1, dummy.think(them, me, sim.props ?? undefined)]);
			events.push(...sim.drainEvents());
			me.hp = me.def.maxHp;
			them.hp = them.def.maxHp;
		}
		expect(of(events, "propLift").filter((e) => e.who === 1).length).toBeGreaterThan(0);
		expect(of(events, "propThrow").filter((e) => e.who === 1).length).toBeGreaterThan(0);
	}, 60_000);
});
