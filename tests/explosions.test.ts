import { afterEach, describe, expect, it } from "vitest";
import { cityArena, SMASH } from "../src/content/city";
import { units } from "../src/content/damage";
import { MOVES } from "../src/content/moves";
import { BLAST, PROP_SPECS } from "../src/content/props";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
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

type Script = (t: number) => InputFrame;
const idle: Script = () => NEUTRAL;

function run(sim: Sim, ticks: number, p1: Script = idle, p2: Script = idle): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), p2(t)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

function propIndex(sim: Sim, kind: string, n = 0): number {
	const props = sim.props;
	if (!props) throw new Error("no props");
	let seen = 0;
	for (let i = 0; i < props.count; i++) if (props.kind(i) === kind && seen++ === n) return i;
	throw new Error(`no ${kind}`);
}

/** Finish a prop off: one blow worth all its health. */
function wreck(sim: Sim, i: number): SimEvent[] {
	const props = sim.props;
	if (!props) throw new Error("no props");
	const at = props.position(i);
	props.hit(i, at, { x: 0, y: 0, z: 0 }, props.health(i));
	return [];
}

const intactChunks = (sim: Sim) => {
	const d = sim.destruction;
	if (!d) return 0;
	let n = 0;
	for (let i = 0; i < d.count; i++) if (d.state(i) === INTACT) n++;
	return n;
};

// The first car is parked at (12.5, -5.5), along z.
const CAR = { x: 12.5, z: -5.5 };
const car = PROP_SPECS.car;
const boom = car.explodes as NonNullable<typeof car.explodes>;

describe("explosions", () => {
	it("a wrecked car burns for a moment, then blows up: once", async () => {
		const sim = await city([-5, 5], [-3, 5]);
		const i = propIndex(sim, "car");
		wreck(sim, i);
		expect(sim.props?.burning(i)).toBe(true);
		const before = run(sim, boom.fuse - 1);
		expect(of(before, "explosion")).toHaveLength(0);
		const after = run(sim, 200);
		const blasts = of(after, "explosion").filter((e) => e.prop === i);
		expect(blasts).toHaveLength(1);
		expect(blasts[0]?.radius).toBe(boom.radius);
		// Still there (a wreck is solid), no longer burning, and thrown into the air by it.
		expect(sim.props?.present(i)).toBe(true);
		expect(sim.props?.burning(i)).toBe(false);
		expect(sim.props?.exploded(i)).toBe(true);
	});

	it("throws a fighter standing by it clear, and hurts them more the nearer they are", async () => {
		const hurtAt = async (gap: number) => {
			const sim = await city([CAR.x - car.half.x - gap, CAR.z], [-5, 5]);
			const [me] = sim.fighters;
			const hp = me.hp;
			wreck(sim, propIndex(sim, "car"));
			const events = run(sim, boom.fuse + 5);
			const hit = of(events, "hit").find((e) => e.move === "explosion" && e.victim === 0);
			return { lost: hp - me.hp, hit, kind: me.action.kind, vx: me.vel.x, grounded: me.grounded };
		};
		const near = await hurtAt(0.6);
		const far = await hurtAt(3.2);
		const out = await hurtAt(boom.radius + 2);
		expect(near.hit).toBeDefined();
		expect(near.kind).toBe("launched");
		// Thrown away from the car (it's to their right, at +x).
		expect(near.vx).toBeLessThan(-3);
		expect(near.lost).toBeGreaterThan(far.lost);
		expect(near.lost).toBeLessThanOrEqual(units(boom.damage));
		expect(far.lost).toBeGreaterThanOrEqual(Math.floor(units(boom.damage) * BLAST.edge));
		expect(out.hit).toBeUndefined();
		expect(out.lost).toBe(0);
	});

	it("a guard facing it takes a share and keeps its feet; a dodge through it takes nothing", async () => {
		// (The opponent is beyond the car, out of the blast: so the guard faces it.)
		const sim = await city([CAR.x - car.half.x - 0.8, CAR.z], [20, -7.5]);
		const [me] = sim.fighters;
		const hp = me.hp;
		wreck(sim, propIndex(sim, "car"));
		const events = run(sim, boom.fuse + 5, () => makeInput(0, 0, Button.Block));
		expect(of(events, "block").some((e) => e.move === "explosion")).toBe(true);
		expect(me.action.kind).toBe("blockstun");
		expect(hp - me.hp).toBeGreaterThan(0);
		expect(hp - me.hp).toBeLessThan(units(boom.damage) * BLAST.guarded + 1);

		const other = await city([CAR.x - car.half.x - 0.8, CAR.z], [-5, 5]);
		const [dodger] = other.fighters;
		wreck(other, propIndex(other, "car"));
		// Dodging (away from it) as it goes off.
		const dodged = run(other, boom.fuse + 5, (t) => (t === boom.fuse - 4 ? makeInput(-1, 0, Button.Dodge) : NEUTRAL));
		expect(of(dodged, "explosion")).toHaveLength(1);
		expect(dodger.hp).toBe(dodger.def.maxHp);
	});

	it("blows out the wall beside it and throws other props about", async () => {
		// The car parked by the corner shop's back street has the bookshop a couple of metres off; use a fuel drum by the kiosk.
		const sim = await city([-5, 5], [-3, 5]);
		const props = sim.props;
		if (!props) throw new Error("no props");
		// The drum behind the kiosk (4.7, -22.2) stands between the kiosk and the hotel, with a crate by it.
		let drum = -1;
		for (let i = 0; i < props.count; i++) {
			const p = props.position(i);
			if (props.kind(i) === "barrel" && Math.hypot(p.x - 4.7, p.z + 22.2) < 0.3) drum = i;
		}
		expect(drum).toBeGreaterThanOrEqual(0);
		const crate = propIndex(sim, "crate", 6);
		const crateAt = props.position(crate);
		const walls = intactChunks(sim);
		wreck(sim, drum);
		const events = run(sim, 60);
		expect(of(events, "explosion").map((e) => e.prop)).toEqual([drum]);
		// The drum itself is gone; walls within reach are down; the crate was hit by it.
		expect(props.present(drum)).toBe(false);
		expect(intactChunks(sim)).toBeLessThan(walls - 3);
		expect(of(events, "smash").some((e) => e.chunks > 0)).toBe(true);
		expect(of(events, "propHit").some((e) => e.prop === crate)).toBe(true);
		const moved = props.present(crate)
			? Math.hypot(props.position(crate).x - crateAt.x, props.position(crate).z - crateAt.z)
			: 9;
		expect(moved).toBeGreaterThan(0.3);
	});

	it("one blast sets off the next: two fuel drums side by side both go up", async () => {
		const sim = await city([-5, 5], [-3, 5]);
		const a = propIndex(sim, "barrel", 0);
		const b = propIndex(sim, "barrel", 1);
		wreck(sim, a);
		const events = run(sim, 60);
		const blasts = of(events, "explosion");
		expect(blasts.map((e) => e.prop)).toEqual([a, b]);
		expect((blasts[1]?.tick ?? 0) - (blasts[0]?.tick ?? 0)).toBeGreaterThanOrEqual(
			PROP_SPECS.barrel.explodes?.fuse ?? 0,
		);
	});

	it("plays out the same every time", async () => {
		const play = async () => {
			const sim = await city([CAR.x - car.half.x - 1, CAR.z], [CAR.x + car.half.x + 1.2, CAR.z + 1], 7);
			wreck(sim, propIndex(sim, "car"));
			run(sim, 200);
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});

describe("breaking walls by hand", () => {
	// Standing just inside reach of the kiosk's front wall (z = -18.5), with the opponent out
	// behind the kiosk: so the fighter faces the wall, and "toward" is toward it.
	const atKiosk = async (gap = 1.05) => city([0, -18.5 + gap], [0, -26.5]);
	const TOWARD = -1;

	it("a heavy strike knocks a hole in a wall; a jab doesn't", async () => {
		const jab = await atKiosk();
		const walls = intactChunks(jab);
		const light = run(jab, 40, (t) => (t === 0 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		expect(of(light, "attack")[0]?.move).toBe("jab");
		expect(MOVES.jab.damage).toBeLessThan(SMASH.strikeBreaks);
		expect(intactChunks(jab)).toBe(walls);
		expect(of(light, "smash")).toHaveLength(0);

		// A side kick (toward + kick) is worth just enough.
		const kick = await atKiosk();
		const heavy = run(kick, 40, (t) => (t === 0 ? makeInput(0, TOWARD, Button.Kick) : NEUTRAL));
		expect(of(heavy, "attack")[0]?.move).toBe("sideKick");
		expect(MOVES.sideKick.damage).toBeGreaterThanOrEqual(SMASH.strikeBreaks);
		expect(of(heavy, "smash").filter((e) => e.chunks > 0)).toHaveLength(1);
		expect(intactChunks(kick)).toBeLessThan(walls);
	});

	it("a charged punch makes a bigger hole, and still only one", async () => {
		const holes = async (hold: number) => {
			const sim = await atKiosk(0.95);
			const walls = intactChunks(sim);
			const events = run(sim, hold + 60, (t) => (t < hold ? makeInput(0, 0, Button.Punch) : NEUTRAL));
			return { broke: walls - intactChunks(sim), smashes: of(events, "smash").filter((e) => e.chunks > 0).length };
		};
		// A full charge: the jab hits like a far bigger strike.
		const charged = await holes(120);
		expect(charged.smashes).toBe(1);
		expect(charged.broke).toBeGreaterThanOrEqual(2);
		expect((await holes(1)).broke).toBe(0);
	});

	it("a strong stomp beside a building brings its wall down", async () => {
		const sim = await city([0, -17.2], [8, 0]);
		const walls = intactChunks(sim);
		// A full jump, then the stomp held all the way down from the top of it.
		const events = run(sim, 330, (t) =>
			t < 125 ? makeInput(0, 0, Button.Jump) : t > 160 && t < 230 ? makeInput(0, 0, Button.Dodge) : NEUTRAL,
		);
		const landed = of(events, "stompImpact");
		expect(landed).toHaveLength(1);
		expect(landed[0]?.power).toBeGreaterThanOrEqual(SMASH.stompBreaks);
		expect(landed[0]?.point.y).toBeLessThan(0.5);
		expect(walls - intactChunks(sim)).toBeGreaterThan(4);
	});
});
