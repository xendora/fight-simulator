import { afterEach, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { units } from "../src/content/damage";
import { bodyScale } from "../src/content/fighters";
import { PROP_SPECS, releaseFrame, THROW } from "../src/content/props";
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
	t === 0 ? makeInput(0, 0, Button.Grab) : t === THROW.lift[1] + 12 ? makeInput(0, 0, Button.Punch) : NEUTRAL;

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

	it("one can be seized off the street and held up by the neck, at arm's length", async () => {
		const { sim, who } = await withBystander();
		const events = run(sim, THROW.lift[1] + 6, (t) => (t === 0 ? makeInput(0, 0, Button.Grab) : NEUTRAL));
		const lifted = of(events, "propLift");
		expect(lifted).toHaveLength(1);
		const prop = lifted[0]?.prop ?? -1;
		expect(sim.props?.kind(prop)).toBe("person");
		expect(sim.props?.personOf(prop)).toBe(who);
		expect(sim.fighters[0].holding).toBe(prop);
		expect(sim.fighters[0].action.kind).toBe("carry");
		// They're in hand: not overhead like a crate, but out in front, feet off the ground, facing whoever has them.
		const p = sim.crowd?.people[who];
		const me = sim.fighters[0];
		if (!p) throw new Error("nobody");
		expect(p.mood).toBe("held");
		expect(p.gripped).toBe(true);
		expect(p.y).toBeGreaterThan(0.1);
		expect(p.y).toBeLessThan(0.9);
		const ahead = (p.x - me.pos.x) * Math.sin(me.facing) + (p.z - me.pos.z) * Math.cos(me.facing);
		const across = (p.x - me.pos.x) * Math.cos(me.facing) - (p.z - me.pos.z) * Math.sin(me.facing);
		expect(ahead).toBeCloseTo(THROW.neck.reach * bodyScale(me.def), 1);
		expect(Math.abs(across)).toBeLessThan(0.1);
		// Their neck is at the height of the fist that has it.
		expect(p.y + THROW.neck.at * p.scale).toBeCloseTo(me.pos.y + THROW.neck.height * bodyScale(me.def), 1);
		expect(Math.cos(p.heading - (me.facing + Math.PI))).toBeGreaterThan(0.95);
		// They go where the fighter goes, and turn as the fighter turns.
		run(sim, 40, () => makeInput(1, 0, 0));
		const after = (p.x - me.pos.x) * Math.sin(me.facing) + (p.z - me.pos.z) * Math.cos(me.facing);
		expect(after).toBeCloseTo(THROW.neck.reach * bodyScale(me.def), 1);
		// Thrown, they're let go of: in the air, not in the fist.
		run(sim, releaseFrame("person") + 4, (t) => (t === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		expect(p.gripped).toBe(false);
	});

	it("thrown at the opponent, they daze them and hurt by how fast they arrive; and it kills them", async () => {
		const { sim, who } = await withBystander();
		const [, them] = sim.fighters;
		const hp = them.hp;
		const events = run(sim, THROW.lift[1] + 70, liftAndThrow);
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

		// The bystander is back in the street, and stays where they came down. Nobody is in anyone's hands.
		const p = sim.crowd?.people[who];
		const moods = new Set<string>();
		const after: SimEvent[] = [];
		for (let i = 0; i < 400; i++) {
			sim.step([NEUTRAL, NEUTRAL]);
			after.push(...sim.drainEvents());
			moods.add(p?.mood ?? "");
		}
		expect(moods.has("held")).toBe(false);
		expect(moods.has("down")).toBe(false);
		expect(p?.mood).toBe("dead");
		expect(p?.y).toBe(0);
		expect(sim.fighters[0].holding).toBe(-1);
		// The fight is told, once, where they lie.
		const down = of([...events, ...after], "bystanderDown").filter((e) => e.who === who);
		expect(down).toHaveLength(1);
		// (The middle of them, a pace from their feet.)
		expect(Math.hypot((down[0]?.point.x ?? 99) - (p?.x ?? 0), (down[0]?.point.z ?? 99) - (p?.z ?? 0))).toBeLessThan(1);
		expect(sim.crowd?.dead).toBeGreaterThanOrEqual(1);
	});

	it("a guard blocks a thrown bystander, and a dodge lets them sail past", async () => {
		const guarded = await withBystander();
		const blocked = run(guarded.sim, THROW.lift[1] + 70, liftAndThrow, () => makeInput(0, 0, Button.Block));
		expect(of(blocked, "block").some((e) => e.move === "thrownProp")).toBe(true);
		expect(guarded.sim.fighters[1].action.kind).not.toBe("stunned");

		const dodged = await withBystander();
		const hp = dodged.sim.fighters[1].hp;
		const throwAt = THROW.lift[1] + 12 + releaseFrame("person");
		const events = run(dodged.sim, THROW.lift[1] + 70, liftAndThrow, (t) =>
			t === throwAt + 20 ? makeInput(0, 1, Button.Dodge) : NEUTRAL,
		);
		expect(of(events, "propThrow")).toHaveLength(1);
		expect(dodged.sim.fighters[1].hp).toBe(hp);
	});

	it("a guard just in time catches one out of the air, alive; and put down, they run off", async () => {
		const first = await withBystander();
		const lands = of(run(first.sim, THROW.lift[1] + 70, liftAndThrow), "hit").find(
			(e) => e.move === "thrownProp",
		)?.tick;
		expect(lands).toBeGreaterThan(0);
		const { sim, who } = await withBystander();
		const [, them] = sim.fighters;
		const started = sim.tick;
		const until = (lands ?? 0) - started;
		const events = run(sim, until + 40, liftAndThrow, (t) =>
			t >= until - 4 && t < until + 4 ? makeInput(0, 0, Button.Block) : NEUTRAL,
		);
		expect(of(events, "catch").map((e) => e.who)).toEqual([1]);
		expect(them.hp).toBe(them.def.maxHp);
		expect(them.holdingPerson).toBe(true);
		const p = sim.crowd?.people[who];
		expect(p?.mood).toBe("held");
		run(
			sim,
			160,
			() => NEUTRAL,
			(t) => (t === 5 ? makeInput(0, 0, Button.Grab) : NEUTRAL),
		);
		expect(them.holding).toBe(-1);
		expect(["flee", "walk", "down", "watch"]).toContain(p?.mood);
		expect(sim.crowd?.dead).toBe(0);
	});

	it("put down again, they run off unharmed; and it all replays the same", async () => {
		const play = async () => {
			const { sim, who } = await withBystander();
			run(sim, 200, (t) => (t === 0 || t === THROW.lift[1] + 20 ? makeInput(0, 0, Button.Grab) : NEUTRAL));
			return { hash: sim.hash(), mood: sim.crowd?.people[who]?.mood, holding: sim.fighters[0].holding };
		};
		const a = await play();
		expect(a.holding).toBe(-1);
		expect(["flee", "walk", "down"]).toContain(a.mood);
		expect((await play()).hash).toBe(a.hash);
	});
});

describe("the fight hurts whoever is in its way, and its hardest blows kill them", () => {
	/** A fight in the city with one bystander put where the test wants them, standing still. */
	async function withSomeoneAt(
		x: number,
		z: number,
		spawns: [[number, number], [number, number]],
		rules = {},
	): Promise<{ sim: Sim; who: number }> {
		const arena = cityArena();
		arena.spawns = [
			{ x: spawns[0][0], y: 0, z: spawns[0][1] },
			{ x: spawns[1][0], y: 0, z: spawns[1][1] },
		];
		const sim = await Sim.create({ arena, seed: 2, rules });
		sims.push(sim);
		const crowd = sim.crowd;
		if (!crowd) throw new Error("no crowd");
		// Everyone else out of the way, in a far corner.
		for (const p of crowd.people.slice(0, crowd.street)) {
			p.x = -27 + (p.look % 5) * 0.2;
			p.z = 27;
			p.nature = "busy";
		}
		const one = crowd.people[0];
		if (!one) throw new Error("nobody");
		one.x = x;
		one.z = z;
		one.goalX = x;
		one.goalZ = z;
		return { sim, who: 0 };
	}

	const downs = (events: SimEvent[], who: number) => of(events, "bystanderDown").filter((e) => e.who === who);
	const hurts = (events: SimEvent[], who: number) => of(events, "bystanderHurt").filter((e) => e.who === who);

	it("a strike that lands on a bystander hurts them", async () => {
		// Stood right in front of player 1, between the two fighters (who are too far apart to hit each other).
		const { sim, who } = await withSomeoneAt(0.9, 6, [
			[0, 6],
			[6, 6],
		]);
		const p = sim.crowd?.people[who];
		if (!p) throw new Error("nobody");
		// (Held where they are until the blow comes: they'd run from a fighter this close.)
		const events = run(sim, 240, (t) => {
			if (t < 12) {
				p.x = 0.9;
				p.z = 6;
				p.mood = "walk";
			}
			return t === 2 ? makeInput(0, 0, Button.Kick) : NEUTRAL;
		});
		expect(p.mood).toBe("down");
		expect(p.hurt).toBe(true);
		expect(hurts(events, who)).toHaveLength(1);
		expect(downs(events, who)).toHaveLength(0);
		// Knocked away from the one who hit them.
		expect(p.x).toBeGreaterThan(1.5);
		// They're up again in a while, and limping away from the two of them.
		const from = p.x;
		run(sim, 420, () => NEUTRAL);
		expect(p.mood).toBe("hobble");
		expect(Math.hypot(p.x, p.z - 6)).toBeGreaterThan(from);
	});

	it("a stomp's blast kills whoever is right by it", async () => {
		const { sim, who } = await withSomeoneAt(1.6, 6, [
			[0, 6],
			[12, 6],
		]);
		const p = sim.crowd?.people[who];
		if (!p) throw new Error("nobody");
		// A full jump, and a stomp from the top of it, held to full power.
		const events = run(sim, 420, (t) => {
			if (p.mood !== "fly" && p.mood !== "dead") {
				p.x = 1.6;
				p.z = 6;
				p.mood = "walk";
			}
			if (t < 120) return makeInput(0, 0, Button.Jump);
			if (t >= 150 && t < 215) return makeInput(0, 0, Button.Dodge);
			return NEUTRAL;
		});
		expect(of(events, "stompImpact").length).toBe(1);
		expect(p.mood).toBe("dead");
		expect(downs(events, who)).toHaveLength(1);
	});

	it("being in the line of a super hurl kills, and being close beside it hurts", async () => {
		// The fighters at x = −10 (so the far wall is the one at +x); the bystander on that line, 8 m along, or by it.
		for (const [aside, dies] of [
			[0, true],
			[1.4, false],
		] as const) {
			const { sim, who } = await withSomeoneAt(
				-2,
				aside,
				[
					[-10.6, 0],
					[-9.4, 0],
				],
				{ freeSuper: true },
			);
			const p = sim.crowd?.people[who];
			if (!p) throw new Error("nobody");
			let caught = -1;
			const events: SimEvent[] = [];
			for (let t = 0; t < 420; t++) {
				if (p.mood !== "fly" && p.mood !== "dead" && !p.hurt) {
					p.x = -2;
					p.z = aside;
					p.mood = "walk";
				}
				const press = t === 0 ? Button.Grab : caught >= 0 && t === caught + 14 ? Button.Jump : 0;
				sim.step([makeInput(0, 0, press), NEUTRAL]);
				for (const e of sim.drainEvents()) {
					events.push(e);
					if (e.type === "grabbed") caught = t;
				}
			}
			expect(of(events, "superHurl")).toHaveLength(1);
			expect(p.mood === "dead").toBe(dies);
			expect(p.hurt).toBe(!dies);
			expect(downs(events, who)).toHaveLength(dies ? 1 : 0);
			expect(hurts(events, who)).toHaveLength(dies ? 0 : 1);
		}
	});

	it("a fighter sprinting into them hurts them (but not one who only runs into them)", async () => {
		for (const sprint of [true, false]) {
			// Across the open plaza, the other fighter well out of it.
			const { sim, who } = await withSomeoneAt(0, 1, [
				[-10, 1],
				[0, -14],
			]);
			const p = sim.crowd?.people[who];
			if (!p) throw new Error("nobody");
			const events = run(sim, 300, () => {
				if (p.mood === "walk" || p.mood === "flee" || p.mood === "watch") {
					p.x = 0;
					p.z = 1;
					p.mood = "walk";
				}
				const me = sim.fighters[0];
				return me.pos.x < 4 ? makeInput(1, 0, sprint ? Button.Dodge : 0) : NEUTRAL;
			});
			expect(p.hurt).toBe(sprint);
			expect(hurts(events, who)).toHaveLength(sprint ? 1 : 0);
			expect(downs(events, who)).toHaveLength(0);
		}
	});
});
