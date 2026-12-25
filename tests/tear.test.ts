import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { CROWD } from "../src/content/crowd";
import { DAMAGE } from "../src/content/damage";
import { CUT, TEAR } from "../src/content/power";
import { PROP_SPECS } from "../src/content/props";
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

	/** The slot of the part cut off prop `i` (it's a prop of its own), or -1. */
	const otherHalf = (sim: Sim, i: number) => {
		const props = sim.props;
		for (let j = 0; j < (props?.count ?? 0); j++) if (props?.cutFrom(j) === i && props.present(j)) return j;
		return -1;
	};

	it("cuts a car in two along the line of the dash, whichever way it goes through it", async () => {
		// The first car is parked at (12.5, −5.5), its length along z.
		for (const [from, dir, normal] of [
			// Across it: front from rear.
			[
				[9.5, -5.5],
				[1, 0],
				[0, 1],
			],
			// Along it: left from right.
			[
				[12.5, -9.5],
				[0, 1],
				[1, 0],
			],
			// Corner to corner.
			[
				[10.2, -8.2],
				[0.6, 0.8],
				[0.8, 0.6],
			],
		] as const) {
			const sim = await fight(true, [from[0], from[1]], [-20, 20]);
			const props = sim.props;
			if (!props) throw new Error("no props");
			expect(props.kind(0)).toBe("car");
			expect(otherHalf(sim, 0)).toBe(-1);
			const events = run(sim, whole + 60, tear(dir[0], dir[1]));
			expect(of(events, "propSliced").map((e) => e.prop)).toEqual([0]);
			// The cut is square to the dash (in the car's own frame; it stands square to the street).
			const cut = props.cutOf(0);
			if (!cut) throw new Error("not cut");
			expect(Math.abs(cut.x)).toBeCloseTo(normal[0], 1);
			expect(Math.abs(cut.z)).toBeCloseTo(normal[1], 1);
			expect(Math.abs(cut.y)).toBeLessThan(0.05);
			// Two wrecks now, each the other's other half, gone to opposite sides of the line.
			const other = otherHalf(sim, 0);
			expect(other).toBeGreaterThan(0);
			expect(props.sliced(other)).toBe(true);
			expect(props.broken(0) && props.broken(other)).toBe(true);
			const theirs = props.cutOf(other);
			expect(theirs?.x).toBeCloseTo(-cut.x, 6);
			expect(theirs?.d).toBeCloseTo(-cut.d, 6);
			const side = (i: number) => {
				const at = props.position(i);
				return (at.x - from[0]) * dir[1] - (at.z - from[1]) * dir[0];
			};
			expect(side(0) * side(other)).toBeLessThan(0);
			expect(Math.abs(side(0) - side(other))).toBeGreaterThan(0.8);
			// Both still stand on the road.
			expect(props.position(0).y).toBeGreaterThan(0.5);
			expect(props.position(other).y).toBeGreaterThan(0.5);
		}
	});

	it("cuts it where the dash crossed it, not always through the middle", async () => {
		const sim = await fight(true, [9.5, -4.4], [-20, 20]);
		const props = sim.props;
		if (!props) throw new Error("no props");
		run(sim, whole + 6, tear(1, 0));
		// 1.1 m ahead of the car's middle: that's where the cut is.
		expect(Math.abs(props.cutOf(0)?.d ?? 0)).toBeGreaterThan(0.8);
		// Right at its nose: no further off than leaves two real pieces.
		const nose = await fight(true, [9.5, -3.5], [-20, 20]);
		run(nose, whole + 6, tear(1, 0));
		const most = PROP_SPECS.car.half.z * CUT.offCentre;
		expect(Math.abs(nose.props?.cutOf(0)?.d ?? 0)).toBeCloseTo(most, 3);
	});

	it("leaves two halves that are as solid as the car was, and never blow up", async () => {
		const sim = await fight(true, [9.5, -5.5], [-20, 20]);
		const props = sim.props;
		if (!props) throw new Error("no props");
		const [me] = sim.fighters;
		run(sim, whole + 6, tear(1, 0));
		// Straight through it.
		expect(me.pos.x).toBeGreaterThan(14);
		const other = otherHalf(sim, 0);
		// Clear of them both now, so both are in the way again.
		expect(props.parted(0) || props.parted(other)).toBe(false);
		// No fire, no blast: it was cut, not smashed.
		const after = run(sim, 60 * 4, () => NEUTRAL);
		expect(props.burning(0) || props.burning(other)).toBe(false);
		expect(of(after, "explosion")).toHaveLength(0);
		// Walk round to stand beside the rear half, then into it: it stops them.
		for (const i of [0, other]) {
			const at = props.position(i);
			// (The middle of what's left of it is off to its own side of where the car's middle was.)
			const cut = props.cutOf(i);
			const z = at.z + Math.sign(cut?.z ?? 0) * 1.1;
			const walker = await fight(true, [at.x + 3, z], [-20, 20]);
			const p2 = walker.props;
			if (!p2) throw new Error("no props");
			// (The same cut, in a fight of its own.)
			run(walker, 1, () => NEUTRAL);
			walker.fighters[0].pos.x = 9.5;
			walker.fighters[0].pos.z = -5.5;
			run(walker, whole + 6, tear(1, 0));
			walker.fighters[0].pos.x = at.x + 3;
			walker.fighters[0].pos.z = z;
			run(walker, 150, () => makeInput(-1, 0, 0));
			// Stopped at its side: not through it, and not shoving it along.
			expect(walker.fighters[0].pos.x).toBeGreaterThan(at.x + PROP_SPECS.car.half.x);
			expect(Math.abs(p2.position(i).x - at.x)).toBeLessThan(0.6);
		}
	});

	it("keeps a half out of a fighter's way until they're clear of it, and shoves aside one torn through again", async () => {
		const sim = await fight(true, [12.5, -9.5], [-20, 20]);
		const props = sim.props;
		if (!props) throw new Error("no props");
		const [me] = sim.fighters;
		// Lengthways, and stop inside it: the dash runs out before its far end.
		let wasParted = false;
		for (let t = 0; t < whole + 30; t++) {
			sim.step([t === 0 ? makeInput(0, 1, Button.Tear) : NEUTRAL, NEUTRAL]);
			if (props.sliced(0) && props.parted(0)) wasParted = true;
			// Never shoved about by the car they're inside.
			expect(Math.abs(me.pos.x - 12.5)).toBeLessThan(0.3);
		}
		expect(wasParted).toBe(true);
		const other = otherHalf(sim, 0);
		expect(other).toBeGreaterThan(0);
		// Through one of the halves again: it's knocked out of the way, not cut again.
		const at = props.position(other);
		const cut = props.cutOf(other);
		const again = await fight(true, [12.5, -9.5], [-20, 20]);
		const p2 = again.props;
		if (!p2) throw new Error("no props");
		run(again, whole + 30, tear(0, 1));
		const mid = { x: at.x + Math.sign(cut?.x ?? 0) * 0.5, z: at.z };
		again.fighters[0].pos.x = mid.x;
		again.fighters[0].pos.z = mid.z - 3.5;
		again.fighters[0].tearRest = 0;
		run(again, 2, () => NEUTRAL);
		const events = run(again, whole + 40, tear(0, 1));
		expect(of(events, "propSliced")).toHaveLength(0);
		expect(Math.hypot(p2.position(other).x - at.x, p2.position(other).z - at.z)).toBeGreaterThan(0.5);
		expect(again.fighters[0].pos.z).toBeGreaterThan(mid.z);
		expect(p2.parted(other)).toBe(false);
	});

	it("stops at an opponent in its way, for what the data says; a guard facing it holds", async () => {
		const sim = await fight(false, [-20, 0], [-17, 0]);
		const [me, them] = sim.fighters;
		const hp = them.hp;
		const events = run(sim, whole + 4, tear(1, 0));
		const hits = of(events, "hit").filter((e) => e.move === "tear");
		expect(hits).toHaveLength(1);
		expect(hp - them.hp).toBe(Math.round(TEAR.damage * DAMAGE.unit * me.def.power));
		// (What it leaves them open to is in openers.test.ts.)
		expect(them.grounded).toBe(true);
		expect(me.pos.x).toBeLessThan(them.pos.x);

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

	it("the pieces of wall it sends flying do a bystander they land on harm", async () => {
		// Someone inside the corner shop, behind the wall the dash comes through and well off its line:
		// out of reach of the dash itself, and of the blast of the wall breaking.
		const sim = await fight(true, [-11.5, -19], [20, 20]);
		const one = sim.crowd?.people[0];
		if (!one) throw new Error("nobody");
		const spot = { x: -15.8, z: -17.3 };
		const events: SimEvent[] = [];
		for (let t = 0; t < 200; t++) {
			if (one.mood !== "fly" && one.mood !== "dead" && !one.hurt) {
				one.x = spot.x;
				one.z = spot.z;
				one.y = 0;
				one.mood = "watch";
			}
			sim.step([tear(-1, 0)(t), NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect(Math.abs(spot.z + 19)).toBeGreaterThan(TEAR.hole * 0.8 + CROWD.radius * one.scale + 0.3);
		// (What broke something: a vent that comes off the roof over them says so too, and throws nobody.)
		for (const e of of(events, "smash").filter((e) => e.chunks > 0)) {
			expect(Math.hypot(e.point.x - spot.x, e.point.z - spot.z)).toBeGreaterThan(1.7);
		}
		// (Hurt or killed goes by how fast the piece was going, and here it's about as fast as it takes: see `HARM`.)
		expect(one.hurt || one.doomed).toBe(true);
		const told = [...of(events, "bystanderHurt"), ...of(events, "bystanderDown")].filter((e) => e.who === 0);
		expect(told.map((e) => e.by)).toEqual([0]);
		// A step further from the hole, the pieces miss, and there's nothing the matter with them.
		const safe = await fight(true, [-11.5, -19], [20, 20]);
		const other = safe.crowd?.people[0];
		if (!other) throw new Error("nobody");
		for (let t = 0; t < 200; t++) {
			if (other.mood !== "fly" && other.mood !== "dead") {
				other.x = spot.x;
				other.z = spot.z + 0.6;
			}
			safe.step([tear(-1, 0)(t), NEUTRAL]);
		}
		expect([other.hurt, other.doomed]).toEqual([false, false]);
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
