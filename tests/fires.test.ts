import { describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { units } from "../src/content/damage";
import { FIRE, type PropDef } from "../src/content/props";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import type { Rules } from "../src/sim/sim";
import { Sim } from "../src/sim/sim";

const of = <T extends SimEvent["type"]>(events: readonly SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** A fight in the middle of the plaza, with these things in the street and nothing else, the fighters out of the way. */
async function street(props: PropDef[], rules: Partial<Rules> = {}) {
	const arena = cityArena();
	arena.props = props;
	arena.crowd = 0;
	const sim = await Sim.create({ arena, seed: 3, rules });
	const events: SimEvent[] = [];
	const run = (ticks: number, a: InputFrame = NEUTRAL, b: InputFrame = NEUTRAL) => {
		for (let i = 0; i < ticks; i++) {
			sim.step([a, b]);
			events.push(...sim.drainEvents());
		}
	};
	const put = (who: 0 | 1, x: number, z: number, y = 0.02) => {
		const f = sim.fighters[who];
		f.pos.x = x;
		f.pos.y = y;
		f.pos.z = z;
		f.vel.x = 0;
		f.vel.y = 0;
		f.vel.z = 0;
	};
	put(0, -9, -9);
	put(1, 9, 9);
	run(30);
	/** Blow one up where it stands, by someone's doing. */
	const blow = (prop: number, by: 0 | 1 = 0) => {
		const p = sim.props as NonNullable<typeof sim.props>;
		p.catchFire(prop, 0);
		p.blame(prop, by);
		run(1);
	};
	return { sim, events, run, put, blow };
}

const drum = (x: number, z: number): PropDef => ({ kind: "barrel", at: { x, z }, yaw: 0 });
const car = (x: number, z: number): PropDef => ({ kind: "car", at: { x, z }, yaw: 0, color: 0x888888 });

describe("what a blast leaves burning", () => {
	it("is a drum's fuel where it stood, for three or four seconds", async () => {
		const { sim, run, blow } = await street([drum(0, 0)]);
		blow(0);
		expect(sim.fires.list).toHaveLength(1);
		const fire = sim.fires.list[0] as (typeof sim.fires.list)[number];
		expect(fire.prop).toBe(-1);
		expect(Math.hypot(fire.at.x, fire.at.z)).toBeLessThan(0.1);
		run(3 * 60);
		expect(sim.fires.list).toHaveLength(1);
		run(60);
		expect(sim.fires.list).toHaveLength(0);
	});

	it("and a car's wreck, which burns for about twelve and goes on burning wherever it's knocked", async () => {
		const { sim, run, blow } = await street([car(0, 0)]);
		blow(0);
		expect(sim.fires.list.map((f) => f.prop)).toEqual([-1, 0]);
		run(5 * 60);
		expect(sim.fires.list.map((f) => f.prop)).toEqual([0]);
		const props = sim.props as NonNullable<typeof sim.props>;
		props.hit(0, props.position(0), { x: 1300 * 6, y: 0, z: 0 }, 0);
		run(60);
		const at = props.position(0);
		expect(sim.fires.list[0]?.at.x).toBeCloseTo(at.x, 1);
		run(5 * 60);
		expect(sim.fires.list).toHaveLength(1);
		run(90);
		expect(sim.fires.list).toHaveLength(0);
	});

	it("and never more than so many at once: the oldest goes out for another", async () => {
		const { sim } = await street([]);
		for (let i = 0; i < FIRE.most + 3; i++) sim.fires.light({ x: i * 2 - 10, y: 0, z: 0 }, -1, null);
		expect(sim.fires.list).toHaveLength(FIRE.most);
		expect(sim.fires.list[0]?.at.x).toBe(-4);
	});
});

describe("standing in a fire", () => {
	it("burns whoever does, the one whose doing it was as much as the other, for as long as they're in it", async () => {
		const { sim, events, run, put, blow } = await street([drum(0, 0)]);
		blow(0, 0);
		const before = sim.fighters.map((f) => f.hp);
		put(0, 0.3, 0);
		put(1, -0.4, 0);
		run(60);
		const burnt = of(events, "burn");
		const [mine, theirs] = [0, 1].map((who) => burnt.filter((e) => e.victim === who));
		expect(mine?.length).toBe(60 / FIRE.burn.every);
		expect(theirs?.length).toBe(mine?.length);
		expect(burnt.every((e) => e.by === 0)).toBe(true);
		const each = Math.round(units(FIRE.burn.damage));
		for (const who of [0, 1] as const)
			expect((before[who] as number) - sim.fighters[who].hp).toBe(each * (60 / FIRE.burn.every));
		// Out of it, there's no more of it; and it isn't a blow: nobody's held up, nor in a combo.
		put(0, 3, 0);
		put(1, -3, 0);
		const n = of(events, "burn").length;
		run(30);
		expect(of(events, "burn")).toHaveLength(n);
		expect(sim.fighters.map((f) => f.comboHits)).toEqual([0, 0]);
		expect(sim.fighters.map((f) => f.action.kind)).toEqual(["free", "free"]);
	});

	it("and someone lying in it, or getting up", async () => {
		const { sim, events, run, put, blow } = await street([drum(0, 0)]);
		blow(0, 0);
		put(0, 0.2, 0);
		setAction(sim.fighters[0], "knockdown", 60);
		run(60);
		expect(of(events, "burn").length).toBeGreaterThanOrEqual(60 / FIRE.burn.every - 1);
	});

	it("never takes the last of them", async () => {
		const { sim, run, put, blow } = await street([drum(0, 0)]);
		blow(0, 1);
		sim.fighters[0].hp = 5;
		put(0, 0, 0);
		run(120);
		expect(sim.fighters[0].hp).toBe(1);
		expect(sim.fighters[0].koed).toBe(false);
	});

	it("does nothing to someone over it, or dodging through it, or in a fight where it's only to look at", async () => {
		{
			const { events, put, run, blow } = await street([drum(0, 0)]);
			blow(0);
			put(0, 0, 0, 1);
			run(6);
			expect(of(events, "burn")).toEqual([]);
		}
		{
			const { sim, events, put, run, blow } = await street([drum(0, 0)]);
			blow(0);
			put(0, -1.1, 0);
			sim.fighters[0].facing = Math.PI / 2;
			run(1, makeInput(1, 0, Button.Dodge));
			run(14, makeInput(1, 0, 0));
			expect(sim.fighters[0].pos.x).toBeGreaterThan(1);
			expect(of(events, "burn")).toEqual([]);
		}
		{
			const { sim, events, put, run, blow } = await street([drum(0, 0), car(3, 0)], { harmlessFire: true });
			blow(0);
			put(0, 0, 0);
			run(230);
			expect(of(events, "burn")).toEqual([]);
			expect(of(events, "ignite")).toEqual([]);
			expect(sim.fighters[0].hp).toBe(sim.fighters[0].def.maxHp);
		}
	});

	it("and beside a burning wreck, but not a step away from it", async () => {
		const { sim, events, run, put, blow } = await street([car(0, 0)]);
		blow(0);
		run(240);
		const props = sim.props as NonNullable<typeof sim.props>;
		const p = props.position(0);
		// (Pushed up against its side, whichever way it has come to lie.)
		put(0, p.x + 3.5, p.z);
		run(90, makeInput(-1, 0, 0));
		const near = of(events, "burn").length;
		expect(near).toBeGreaterThan(1);
		put(0, sim.fighters[0].pos.x + 0.7, sim.fighters[0].pos.z);
		run(5);
		const n = of(events, "burn").length;
		run(60);
		expect(of(events, "burn").length).toBe(n);
	});
});

describe("a fire spreads", () => {
	it("to a car parked two metres off, after three seconds, and that blows up a moment later by the same doing", async () => {
		const { sim, events, run, blow } = await street([car(0, 0), car(0, 6.3)]);
		blow(0, 1);
		const from = sim.tick;
		run(FIRE.spread.after - 10);
		expect(of(events, "ignite")).toEqual([]);
		run(60);
		const [lit] = of(events, "ignite");
		expect(lit?.prop).toBe(1);
		expect((lit?.tick ?? 0) - from).toBeGreaterThanOrEqual(FIRE.spread.after - 5);
		run(FIRE.spread.fuse + 5);
		const booms = of(events, "explosion");
		expect(booms.map((e) => e.prop)).toEqual([0, 1]);
		expect(booms.every((e) => e.by === 1)).toBe(true);
	});

	it("not to one further off, nor to what doesn't blow up, nor to one in someone's hands", async () => {
		const { sim, events, run, blow } = await street([
			car(0, 0),
			car(0, 9.5),
			{ kind: "crate", at: { x: 2.4, z: 0 }, yaw: 0 },
		]);
		blow(0);
		run(FIRE.wreck.lasts);
		expect(of(events, "ignite")).toEqual([]);
		expect(sim.fires.list).toHaveLength(0);
	});
});

describe("fires in a replay", () => {
	it("burn the same, to the last bit", async () => {
		const play = async () => {
			const { sim, run, put, blow } = await street([drum(-4.5, 0), car(0, 0), car(0, 6.3)]);
			blow(0);
			blow(1);
			put(0, -4.3, 0.2);
			run(40, makeInput(0.1, 0.1, 0));
			run(400, makeInput(0, 1, Button.Punch), makeInput(-1, -1, 0));
			return { hash: sim.hash(), fires: sim.fires.list.map((f) => ({ ...f, at: { ...f.at } })) };
		};
		const [a, b] = [await play(), await play()];
		expect(a.fires.length).toBeGreaterThan(0);
		expect(a).toEqual(b);
	});
});
