import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { POLICE } from "../src/content/police";
import { PROP_SPECS } from "../src/content/props";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function city(a: [number, number], b: [number, number], seed = 1): Promise<Sim> {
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

function fling(f: FighterState, vx: number, vy: number, vz: number): void {
	setAction(f, "launched");
	f.vel.x = vx;
	f.vel.y = vy;
	f.vel.z = vz;
	f.grounded = false;
}

function propIndex(sim: Sim, kind: string, n = 0): number {
	const props = sim.props;
	if (!props) throw new Error("no props");
	let seen = 0;
	for (let i = 0; i < props.count; i++) if (props.kind(i) === kind && seen++ === n) return i;
	throw new Error(`no ${kind}`);
}

// The first car is parked at (12.5, -5.5), along z, 1.9 m wide.
const CAR = { x: 12.5, z: -5.5, halfWidth: PROP_SPECS.car.half.x };

describe("street props", () => {
	it("the city has cars, lamp posts, barriers and crates, all standing", async () => {
		const sim = await city([-4, 0], [4, 0]);
		const props = sim.props;
		expect(props).not.toBeNull();
		const kinds = new Set(Array.from({ length: props?.count ?? 0 }, (_, i) => props?.kind(i)));
		expect([...kinds].sort()).toEqual(Object.keys(PROP_SPECS).sort());
		for (let i = 0; i < (props?.count ?? 0); i++) {
			// (A bystander is only a prop once someone has picked them up; the other half of a car, once it's cut in two; and
			// a manhole cover's part of the road till it's pulled out of it. And the police haven't come yet.)
			const kind = props?.kind(i);
			const police = kind === "trestle" || props?.def(i).color === POLICE.paint;
			const there = kind !== "person" && kind !== "cover" && (props?.cutFrom(i) ?? -1) < 0 && !police;
			expect(props?.isSet(i)).toBe(kind === "cover");
			expect(props?.present(i)).toBe(there);
			if (there) expect(props?.broken(i)).toBe(false);
			expect(props?.sliced(i)).toBe(false);
		}
	});

	it("a car blocks a fighter walking into it", async () => {
		const sim = await city([CAR.x - 4, CAR.z], [-6, 6]);
		const [me] = sim.fighters;
		run(sim, 120, () => makeInput(1, 0, 0));
		expect(me.pos.x).toBeLessThan(CAR.x - CAR.halfWidth);
	});

	it("a fighter flung into a car dents and shoves it, and is hurt", async () => {
		const sim = await city([CAR.x - 6, CAR.z], [CAR.x - 2.5, CAR.z]);
		const props = sim.props;
		const car = propIndex(sim, "car");
		const [, victim] = sim.fighters;
		const before = props?.position(car);
		fling(victim, 16, 3, 0);
		const events = run(sim, 60);
		expect(of(events, "propHit").some((e) => e.prop === car && e.damage > 0)).toBe(true);
		expect(props?.health(car)).toBeLessThan(PROP_SPECS.car.health);
		expect((props?.position(car).x ?? 0) - (before?.x ?? 0)).toBeGreaterThan(0.05);
		expect(of(events, "hit").some((h) => h.move === "wallSlam")).toBe(true);
		expect(victim.hp).toBeLessThan(victim.def.maxHp);
	});

	it("strikes knock a crate about, and enough of them smash it", async () => {
		// The crate at (8.5, -8.5): stand just west of it, the opponent beyond it to the east (fighters face each other).
		const sim = await city([7.4, -8.5], [11.5, -8.5]);
		const props = sim.props;
		const crate = propIndex(sim, "crate");
		const [me] = sim.fighters;
		me.facing = Math.PI / 2;
		const events = run(sim, 30, (t) => (t === 0 ? makeInput(0, 0, Button.Kick) : NEUTRAL));
		expect(of(events, "propHit").some((e) => e.prop === crate)).toBe(true);
		const moved = (props?.position(crate).x ?? 0) - 8.5;
		expect(moved).toBeGreaterThan(0.3);
		// Keep kicking it till it breaks.
		for (let round = 0; round < 12 && props?.present(crate); round++) {
			const p = props.position(crate);
			me.pos.x = p.x - 1.1;
			me.pos.z = p.z;
			me.facing = Math.PI / 2;
			// Keep the opponent lined up beyond it (fighters turn to face each other).
			const them = sim.fighters[1];
			them.pos.x = p.x + 3;
			them.pos.z = p.z;
			run(sim, 40, (t) => (t === 0 ? makeInput(0, 0, Button.Kick) : NEUTRAL));
		}
		expect(props?.present(crate)).toBe(false);
	});

	it("a punch dents a car but barely moves it", async () => {
		const sim = await city([CAR.x - CAR.halfWidth - 0.75, CAR.z], [CAR.x + 4, CAR.z]);
		const props = sim.props;
		const car = propIndex(sim, "car");
		const [me] = sim.fighters;
		me.facing = Math.PI / 2;
		const before = props?.position(car);
		const events = run(sim, 40, (t) => (t === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		expect(of(events, "propHit").some((e) => e.prop === car)).toBe(true);
		expect(props?.health(car)).toBeLessThan(PROP_SPECS.car.health);
		expect(Math.abs((props?.position(car).x ?? 0) - (before?.x ?? 0))).toBeLessThan(0.3);
	});

	it("a fighter flung into a lamp post snaps it, and it no longer blocks", async () => {
		// The lamp at (11.2, 11.2).
		const sim = await city([7, 11.2], [9.6, 11.2]);
		const props = sim.props;
		const lamp = propIndex(sim, "lamp");
		const [, victim] = sim.fighters;
		fling(victim, 18, 2, 0);
		const events = run(sim, 90);
		expect(of(events, "propHit").some((e) => e.prop === lamp && e.broke)).toBe(true);
		expect(props?.broken(lamp)).toBe(true);
		// It fell over.
		expect(props?.position(lamp).y ?? 9).toBeLessThan(PROP_SPECS.lamp.half.y);
	});

	it("enough damage wrecks a car, which stays where it is", async () => {
		const sim = await city([CAR.x - 6, CAR.z], [CAR.x - 2.5, CAR.z]);
		const props = sim.props;
		const car = propIndex(sim, "car");
		const [, victim] = sim.fighters;
		for (let round = 0; round < 8 && !props?.broken(car); round++) {
			const p = props?.position(car) ?? { x: 0, z: 0 };
			victim.pos.x = p.x - 2.4;
			victim.pos.z = p.z;
			victim.hp = victim.def.maxHp;
			fling(victim, 20, 2, 0);
			run(sim, 50);
		}
		expect(props?.broken(car)).toBe(true);
		expect(props?.present(car)).toBe(true);
	});

	it("a stomp's blast makes a nearby car hop and dents it, and smashes a crate outright", async () => {
		// Stomp between the second car, at (-12.5, 6.5), and the crate at (-8.8, 8.4).
		const sim = await city([-10.4, 7], [6, -6]);
		const props = sim.props;
		const car = propIndex(sim, "car", 1);
		const crate = propIndex(sim, "crate", 1);
		const [me] = sim.fighters;
		me.pos.y = 6;
		me.grounded = false;
		const restY = props?.position(car).y ?? 0;
		let highest = 0;
		const events: SimEvent[] = [];
		for (let t = 0; t < 120; t++) {
			sim.step([t >= 2 && t < 40 ? makeInput(0, 0, Button.Dodge) : NEUTRAL, NEUTRAL]);
			events.push(...sim.drainEvents());
			highest = Math.max(highest, props?.position(car).y ?? 0);
		}
		expect(of(events, "propHit").some((e) => e.prop === car && e.damage > 0)).toBe(true);
		expect(highest).toBeGreaterThan(restY + 0.3);
		expect(props?.present(crate)).toBe(false);
	});

	it("replays exactly, props and all", async () => {
		const play = async () => {
			const sim = await city([CAR.x - 6, CAR.z], [CAR.x - 2.5, CAR.z], 4);
			fling(sim.fighters[1], 17, 3, 0.5);
			run(sim, 200);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});
