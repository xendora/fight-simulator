import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { DAMAGE } from "../src/content/damage";
import { TEAR } from "../src/content/power";
import { INTACT } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function fight(city: boolean, a: [number, number], b: [number, number]): Promise<Sim> {
	const arena = city ? cityArena() : testArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	// (Nobody in the street to get in the way, unless a test puts someone there.)
	for (const p of sim.crowd?.people.slice(0, sim.crowd.street) ?? []) {
		p.x = 27;
		p.z = 27 - (p.look % 7) * 0.3;
		p.nature = "busy";
	}
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

function run(sim: Sim, ticks: number, p1: (t: number) => InputFrame, p2: (t: number) => InputFrame = () => NEUTRAL) {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p1(t), p2(t)]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** Tear on the first tick, along (x, z). */
const tear =
	(x: number, z: number) =>
	(t: number): InputFrame =>
		t === 0 ? makeInput(x, z, Button.Tear) : NEUTRAL;

const whole = TEAR.startup + TEAR.frames + TEAR.recovery;
const intact = (sim: Sim) => {
	const d = sim.destruction;
	let n = 0;
	for (let i = 0; i < (d?.count ?? 0); i++) if (d?.state(i) === INTACT) n++;
	return n;
};

describe("tearing through", () => {
	it("is a dash along the stick: several metres in a moment, then out of it", async () => {
		const sim = await fight(false, [-20, 0], [20, 12]);
		const [me] = sim.fighters;
		let fastest = 0;
		let farthestStep = 0;
		const kinds = new Set<string>();
		const events: SimEvent[] = [];
		for (let t = 0; t < whole + 4; t++) {
			sim.step([tear(1, 0)(t), NEUTRAL]);
			events.push(...sim.drainEvents());
			kinds.add(me.action.kind);
			fastest = Math.max(fastest, Math.hypot(me.vel.x, me.vel.z));
			farthestStep = Math.max(farthestStep, Math.hypot(me.pos.x - me.prevPos.x, me.pos.z - me.prevPos.z));
		}
		expect(of(events, "tear")).toHaveLength(1);
		expect(of(events, "tear")[0]?.air).toBe(false);
		expect(kinds.has("tear")).toBe(true);
		expect(me.action.kind).toBe("free");
		expect(fastest).toBeCloseTo(TEAR.speed, 3);
		expect(me.pos.x + 20).toBeGreaterThan(5);
		expect(me.pos.x + 20).toBeLessThan(9);
		expect(Math.abs(me.pos.z)).toBeLessThan(0.01);
		// (Fast, but never a leap: no further in a tick than its speed takes it.)
		expect(farthestStep).toBeLessThanOrEqual(TEAR.speed / 60 + 1e-6);
	});

	it("with the stick let go, goes the way they face; and can't be done again at once", async () => {
		const sim = await fight(false, [-20, 0], [-10, 0]);
		const [me] = sim.fighters;
		const first = run(sim, whole + 2, (t) => (t === 0 ? makeInput(0, 0, Button.Tear) : NEUTRAL));
		expect(of(first, "tear")[0]?.dirX).toBeCloseTo(1, 5);
		const at = me.pos.x;
		// Pressed again straight away: nothing.
		const again = run(sim, 20, (t) => (t === 0 ? makeInput(0, 0, Button.Tear) : NEUTRAL));
		expect(of(again, "tear")).toHaveLength(0);
		expect(Math.abs(me.pos.x - at)).toBeLessThan(0.5);
		// Once it has rested: again.
		run(sim, TEAR.rest, () => NEUTRAL);
		expect(of(run(sim, 10, tear(0, 1)), "tear")).toHaveLength(1);
	});

	it("goes through a building's wall and leaves a hole the size of them: in, and out again", async () => {
		// In the street beside the corner shop (its east wall is at x = −14), facing it: in line with the
		// middle of one of its rooms (a wall runs along the middle of the shop, at z = −19).
		const sim = await fight(true, [-11.5, -17.2], [20, 20]);
		const [me] = sim.fighters;
		const before = intact(sim);
		const events = run(sim, whole + 6, tear(-1, 0));
		// Inside now, having gone straight through.
		expect(me.pos.x).toBeLessThan(-15);
		expect(me.pos.x).toBeGreaterThan(-23);
		expect(Math.abs(me.pos.z + 17.2)).toBeLessThan(0.3);
		expect(of(events, "smash").length).toBeGreaterThan(0);
		const broke = before - intact(sim);
		expect(broke).toBeGreaterThanOrEqual(4);
		// (A hole to get through, not the whole wall.)
		expect(broke).toBeLessThan(40);
		// And out the far side the same way, once it has rested.
		run(sim, TEAR.rest, () => NEUTRAL);
		run(sim, whole + 6, tear(-1, 0));
		// (Through the far wall, which is at x = −24: a step more and they're in the street beyond.)
		expect(me.pos.x).toBeLessThan(-23);
		run(sim, 40, () => makeInput(-1, 0, 0));
		expect(me.pos.x).toBeLessThan(-25);
	});

	it("in the air: straight through it at the height they were, and through a wall up there", async () => {
		const sim = await fight(true, [-11, -19], [20, 20]);
		const [me] = sim.fighters;
		// A full jump, and at the top of it, into the apartments' wall... no: the corner shop is too low. Over the street instead.
		let pressed = -1;
		let height = 0;
		let lowest = 99;
		let highest = 0;
		const events: SimEvent[] = [];
		for (let t = 0; t < 400; t++) {
			let input: InputFrame = t < 70 ? makeInput(0, 0, Button.Jump) : NEUTRAL;
			if (pressed < 0 && t > 75 && !me.grounded && me.vel.y < 1) {
				input = makeInput(1, 0, Button.Tear);
				pressed = t;
				height = me.pos.y;
			}
			sim.step([input, NEUTRAL]);
			events.push(...sim.drainEvents());
			if (pressed >= 0 && me.action.kind === "tear" && me.action.frame <= TEAR.startup + TEAR.frames) {
				lowest = Math.min(lowest, me.pos.y);
				highest = Math.max(highest, me.pos.y);
			}
			if (pressed >= 0 && t > pressed + whole + 2) break;
		}
		expect(pressed).toBeGreaterThan(0);
		expect(height).toBeGreaterThan(1.5);
		expect(of(events, "tear")[0]?.air).toBe(true);
		// Level, for the length of the dash.
		expect(highest - lowest).toBeLessThan(0.15);
		expect(Math.abs(lowest - height)).toBeLessThan(0.3);
		expect(me.pos.x + 11).toBeGreaterThan(5);
	});

	it("cuts a car in two, which is then in nobody's way and never blows up", async () => {
		const sim = await fight(true, [9.5, -5.5], [-20, 20]);
		const props = sim.props;
		if (!props) throw new Error("no props");
		// The first car is parked at (12.5, −5.5).
		expect(props.kind(0)).toBe("car");
		const [me] = sim.fighters;
		const events = run(sim, whole + 6, tear(1, 0));
		expect(of(events, "propSliced").map((e) => e.prop)).toEqual([0]);
		expect(props.sliced(0)).toBe(true);
		expect(props.broken(0)).toBe(true);
		// Straight through it.
		expect(me.pos.x).toBeGreaterThan(14);
		// No fire, no blast: it was cut, not smashed.
		const after = run(sim, 60 * 4, () => NEUTRAL);
		expect(props.burning(0)).toBe(false);
		expect(of(after, "explosion")).toHaveLength(0);
		// And they can walk back through where it stands.
		run(sim, 90, () => makeInput(-1, 0, 0));
		expect(me.pos.x).toBeLessThan(11);
	});

	it("knocks down an opponent in its way, for what the data says; a guard facing it holds", async () => {
		const sim = await fight(false, [-20, 0], [-17, 0]);
		const [me, them] = sim.fighters;
		const hp = them.hp;
		const events = run(sim, whole + 4, tear(1, 0));
		const hits = of(events, "hit").filter((e) => e.move === "tear");
		expect(hits).toHaveLength(1);
		expect(hp - them.hp).toBe(Math.round(TEAR.damage * DAMAGE.unit * me.def.power));
		expect(["launched", "knockdown"]).toContain(them.action.kind);
		// On through, past where they stood.
		expect(me.pos.x).toBeGreaterThan(-16.5);

		const guarded = await fight(false, [-20, 0], [-17, 0]);
		const blocked = run(guarded, whole + 4, tear(1, 0), () => makeInput(0, 0, Button.Block));
		expect(of(blocked, "block").some((e) => e.move === "tear")).toBe(true);
		expect(of(blocked, "hit").filter((e) => e.move === "tear")).toHaveLength(0);
		expect(guarded.fighters[1].hp).toBeGreaterThan(hp - TEAR.damage * DAMAGE.unit * 0.5);
	});

	it("the pieces of wall it sends flying hurt an opponent stood behind it", async () => {
		// The opponent inside the corner shop, a couple of metres behind the wall the dash comes through
		// (off its line, so it's the wall that hits them and not the dash).
		const sim = await fight(true, [-11.5, -19], [-16.2, -17.4]);
		const [, them] = sim.fighters;
		const hp = them.hp;
		const events = run(sim, whole + 60, tear(-1, 0));
		const debris = of(events, "hit").filter((e) => e.move === "debris");
		expect(of(events, "hit").filter((e) => e.move === "tear")).toHaveLength(0);
		expect(debris.length).toBeGreaterThan(0);
		expect(debris.length).toBeLessThanOrEqual(TEAR.debris.most);
		// What they lost: each piece that hit them (and the bonus two or more in a row pay, as any combo does).
		const cost = debris.reduce((sum, e) => sum + e.damage, 0);
		const bonus = of(events, "comboEnd").reduce((sum, e) => sum + e.bonus, 0);
		expect(cost).toBeGreaterThan(0);
		// (And what the wall between the rooms cost them, if the dash brought it down on them.)
		const fell = of(events, "hit")
			.filter((e) => e.move === "collapse" && e.victim === 1)
			.reduce((sum, e) => sum + e.damage, 0);
		expect(hp - them.hp).toBe(cost + bonus + fell);
		for (const e of debris) expect(e.attacker).toBe(0);
	});

	it("sends loose things flying, as dangerous as if they'd been thrown", async () => {
		const sim = await fight(true, [5.5, -8.5], [-20, 20]);
		const props = sim.props;
		if (!props) throw new Error("no props");
		// A crate stands at (8.5, −8.5).
		let crate = -1;
		for (let i = 0; i < props.count; i++) {
			const p = props.position(i);
			if (props.kind(i) === "crate" && Math.hypot(p.x - 8.5, p.z + 8.5) < 0.5) crate = i;
		}
		expect(crate).toBeGreaterThanOrEqual(0);
		const from = { ...props.position(crate) };
		let thrown = false;
		for (let t = 0; t < whole; t++) {
			sim.step([tear(1, 0)(t), NEUTRAL]);
			if (props.thrownBy(crate) === 0) thrown = true;
		}
		expect(thrown).toBe(true);
		run(sim, 60, () => NEUTRAL);
		const to = props.present(crate) ? props.position(crate) : null;
		// Well away from where it stood (or smashed against something on the way).
		if (to) expect(Math.hypot(to.x - from.x, to.z - from.z)).toBeGreaterThan(3);
	});

	it("is stopped by the wall round the block, which nothing gets through", async () => {
		const sim = await fight(true, [27, 6], [-20, 20]);
		const [me] = sim.fighters;
		run(sim, whole + 6, tear(1, 0));
		expect(me.pos.x).toBeLessThan(30);
		expect(me.pos.x).toBeGreaterThan(28.5);
	});

	it("kills a bystander in its path", async () => {
		const sim = await fight(false, [-20, 0], [20, 12]);
		expect(sim.crowd).toBeNull();
		const city = await fight(true, [-8, 1], [0, -14]);
		const one = city.crowd?.people[0];
		if (!one) throw new Error("nobody");
		const events: SimEvent[] = [];
		for (let t = 0; t < 200; t++) {
			if (one.mood !== "fly" && one.mood !== "dead") {
				one.x = -5;
				one.z = 1;
				one.mood = "walk";
			}
			city.step([tear(1, 0)(t), NEUTRAL]);
			events.push(...city.drainEvents());
		}
		expect(one.mood).toBe("dead");
		expect(of(events, "bystanderDown").filter((e) => e.who === 0)).toHaveLength(1);
	});

	it("replays exactly", async () => {
		const play = async () => {
			const sim = await fight(true, [-11.5, -19], [-16.2, -17.4]);
			run(sim, 200, (t) => (t % 90 === 0 ? makeInput(-1, 0.1, Button.Tear) : NEUTRAL));
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});
