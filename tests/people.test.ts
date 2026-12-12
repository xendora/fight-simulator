import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { units } from "../src/content/damage";
import { PROP_SPECS, THROW } from "../src/content/props";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** A fight in the plaza, with one bystander lying at the first fighter's feet (so they stay put to be picked up). */
async function withBystander(gap = 7, seed = 1): Promise<{ sim: Sim; who: number }> {
	const arena = cityArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 2 },
		{ x: gap / 2, y: 0, z: 2 },
	];
	const sim = await Sim.create({ arena, seed });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	const crowd = sim.crowd;
	if (!crowd) throw new Error("no crowd");
	const who = 0;
	const p = crowd.people[who];
	if (!p) throw new Error("nobody");
	p.x = -gap / 2 - 0.7;
	p.z = 2;
	p.y = 0;
	p.mood = "down";
	p.left = 60;
	sim.drainEvents();
	return { sim, who };
}

function run(
	sim: Sim,
	ticks: number,
	p1: (t: number) => InputFrame,
	p2: (t: number) => InputFrame = () => NEUTRAL,
): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), p2(t)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** Grab (picking the bystander up), then throw once they're overhead. */
const liftAndThrow = (t: number): InputFrame =>
	t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift + 12 ? makeInput(0, 0, Button.Punch) : NEUTRAL;

describe("bystanders", () => {
	it("the city has people in the street, and they're the same ones every time", async () => {
		const a = await withBystander();
		const b = await withBystander();
		expect(a.sim.crowd?.people.length).toBeGreaterThan(20);
		run(a.sim, 200, () => NEUTRAL);
		run(b.sim, 200, () => NEUTRAL);
		expect(a.sim.crowd?.people.map((p) => [p.x, p.z, p.mood])).toEqual(
			b.sim.crowd?.people.map((p) => [p.x, p.z, p.mood]),
		);
		expect(a.sim.hash()).toBe(b.sim.hash());
	});

	it("one can be picked up off the street and carried overhead", async () => {
		const { sim, who } = await withBystander();
		const events = run(sim, THROW.lift + 6, (t) => (t === 0 ? makeInput(0, 0, Button.Grab) : NEUTRAL));
		const lifted = of(events, "propLift");
		expect(lifted).toHaveLength(1);
		const prop = lifted[0]?.prop ?? -1;
		expect(sim.props?.kind(prop)).toBe("person");
		expect(sim.props?.personOf(prop)).toBe(who);
		expect(sim.fighters[0].holding).toBe(prop);
		expect(sim.fighters[0].action.kind).toBe("carry");
		// They're in hand: above the fighter's head, and not walking anywhere.
		const p = sim.crowd?.people[who];
		expect(p?.mood).toBe("held");
		expect(p?.y ?? 0).toBeGreaterThan(1.4);
		expect(Math.hypot((p?.x ?? 9) - sim.fighters[0].pos.x, (p?.z ?? 9) - sim.fighters[0].pos.z)).toBeLessThan(1.5);
	});

	it("thrown at the opponent, they daze them and hurt by how fast they arrive; then pick themselves up and run", async () => {
		const { sim, who } = await withBystander();
		const [, them] = sim.fighters;
		const hp = them.hp;
		const events = run(sim, THROW.lift + 70, liftAndThrow);
		expect(of(events, "propThrow")).toHaveLength(1);
		const hit = of(events, "hit").find((e) => e.move === "thrownProp");
		expect(hit).toBeDefined();
		// Dazed where they stand (not knocked down), for as long as the data says.
		expect(them.action.kind).toBe("stunned");
		expect(them.action.duration).toBe(PROP_SPECS.person.stuns);
		expect(them.grounded).toBe(true);
		const lost = hp - them.hp;
		const worth = units(PROP_SPECS.person.weight);
		expect(lost).toBeGreaterThanOrEqual(Math.floor(worth * THROW.speedFactor[0]));
		expect(lost).toBeLessThanOrEqual(Math.ceil(worth * THROW.speedFactor[1]));
		expect(hit?.damage).toBe(lost);

		// The bystander is back in the street: down, then up and running. Nobody is in anyone's hands.
		const p = sim.crowd?.people[who];
		const moods = new Set<string>();
		for (let i = 0; i < 400; i++) {
			sim.step([NEUTRAL, NEUTRAL]);
			moods.add(p?.mood ?? "");
		}
		expect(moods.has("held")).toBe(false);
		expect([...moods]).toEqual(expect.arrayContaining(["down", "flee"]));
		expect(p?.y).toBe(0);
		expect(sim.fighters[0].holding).toBe(-1);
	});

	it("a guard blocks a thrown bystander, and a dodge lets them sail past", async () => {
		const guarded = await withBystander();
		const blocked = run(guarded.sim, THROW.lift + 70, liftAndThrow, () => makeInput(0, 0, Button.Block));
		expect(of(blocked, "block").some((e) => e.move === "thrownProp")).toBe(true);
		expect(guarded.sim.fighters[1].action.kind).not.toBe("stunned");

		const dodged = await withBystander();
		const hp = dodged.sim.fighters[1].hp;
		const throwAt = THROW.lift + 12 + THROW.release;
		const events = run(dodged.sim, THROW.lift + 70, liftAndThrow, (t) =>
			t === throwAt + 20 ? makeInput(0, 1, Button.Dodge) : NEUTRAL,
		);
		expect(of(events, "propThrow")).toHaveLength(1);
		expect(dodged.sim.fighters[1].hp).toBe(hp);
	});

	it("put down again, they run off unharmed; and it all replays the same", async () => {
		const play = async () => {
			const { sim, who } = await withBystander();
			run(sim, 200, (t) => (t === 0 || t === THROW.lift + 20 ? makeInput(0, 0, Button.Grab) : NEUTRAL));
			return { hash: sim.hash(), mood: sim.crowd?.people[who]?.mood, holding: sim.fighters[0].holding };
		};
		const a = await play();
		expect(a.holding).toBe(-1);
		expect(["flee", "walk", "down"]).toContain(a.mood);
		expect((await play()).hash).toBe(a.hash);
	});
});
