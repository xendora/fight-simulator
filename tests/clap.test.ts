import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { DAMAGE } from "../src/content/damage";
import { SUPER_HURL } from "../src/content/grabs";
import { CLAP, range, TEAR } from "../src/content/power";
import { INTACT, LOOSE } from "../src/sim/destruction";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { type Rules, Sim } from "../src/sim/sim";
import { inFront, waveLeft } from "../src/sim/wave";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function fight(
	city: boolean,
	a: [number, number],
	b: [number, number],
	rules: Partial<Rules> = {},
): Promise<Sim> {
	const arena = city ? cityArena() : testArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, rules });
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

/** Clap, holding the button `held` ticks (1: a tap). */
const clap =
	(held: number) =>
	(t: number): InputFrame =>
		t < held ? makeInput(0, 0, Button.Clap) : NEUTRAL;

/** Ticks from the press to the hands meeting, for a clap held to this much power. */
const lands = (power: number) => CLAP.startup + Math.round(power * CLAP.max) + CLAP.swing;
/** Long enough to hold it to full power (it goes off by itself). */
const FULL = CLAP.startup + CLAP.max + 10;
const intact = (sim: Sim) => {
	const d = sim.destruction;
	let n = 0;
	for (let i = 0; i < (d?.count ?? 0); i++) if (d?.state(i) === INTACT) n++;
	return n;
};

describe("the wave's front", () => {
	it("crosses each point once, in the band it is in, spreading as it goes", () => {
		const way = { dirX: 1, dirY: 0, dirZ: 0 };
		const w = { x: 0, y: 1, z: 0, ...way, from: 4, to: 4.5, mouth: 0.7, spread: 0.84, up: 2, down: 1.5 };
		expect(inFront(w, 4.2, 1, 0)).toBeCloseTo(4.2, 6);
		// Not yet, and not any more.
		expect(inFront(w, 4.6, 1, 0)).toBe(-1);
		expect(inFront(w, 3.9, 1, 0)).toBe(-1);
		// Off to the side: within its spread, and beyond it.
		expect(inFront(w, 3.2, 1, 2.8)).toBeGreaterThan(0);
		expect(inFront(w, 1.5, 1, 4)).toBe(-1);
		// Behind where it began, above it, below it.
		expect(inFront({ ...w, from: 0, to: 0.5 }, -0.3, 1, 0)).toBe(-1);
		expect(inFront(w, 4.2, 3.2, 0)).toBe(-1);
		expect(inFront(w, 4.2, -0.6, 0)).toBe(-1);
		// (Something big is caught by its edge.)
		expect(inFront(w, 4.2, 3.2, 0, 0.5)).toBeGreaterThan(0);
		expect(waveLeft(0, 10, 0.35)).toBe(1);
		expect(waveLeft(10, 10, 0.35)).toBeCloseTo(0.35, 6);
	});
});

describe("the thunderclap", () => {
	it("is a tap or a hold: the longer it is held, the stronger, and at full power it goes off by itself", async () => {
		for (const [held, power] of [
			[1, 0],
			[CLAP.startup + CLAP.max / 2, 0.5],
			[FULL + 40, 1],
		] as const) {
			const sim = await fight(false, [-20, 0], [20, 12]);
			const [me] = sim.fighters;
			const kinds = new Set<string>();
			const events: SimEvent[] = [];
			let landed = -1;
			for (let t = 0; t < FULL + 60; t++) {
				sim.step([clap(held)(t), NEUTRAL]);
				const now = sim.drainEvents();
				if (landed < 0 && now.some((e) => e.type === "clap")) landed = t;
				events.push(...now);
				kinds.add(me.action.kind);
			}
			expect(of(events, "clapStart")).toHaveLength(1);
			const claps = of(events, "clap");
			expect(claps).toHaveLength(1);
			expect(claps[0]?.power).toBeCloseTo(power, 1);
			expect(claps[0]?.reach).toBeCloseTo(range(CLAP.reach, claps[0]?.power ?? 0), 6);
			// (The press is read a tick before it starts, as any press is.)
			expect(Math.abs(landed - lands(claps[0]?.power ?? 0))).toBeLessThanOrEqual(2);
			expect(kinds.has("clap")).toBe(true);
			expect(me.action.kind).toBe("free");
			// They don't move for it.
			expect(Math.hypot(me.pos.x + 20, me.pos.z)).toBeLessThan(0.05);
		}
	});

	it("can't be done again until it has rested; and off the ground, only once a jump", async () => {
		const sim = await fight(false, [-20, 0], [20, 12]);
		const [me] = sim.fighters;
		expect(of(run(sim, 60, clap(1)), "clap")).toHaveLength(1);
		expect(me.clapRest - sim.tick).toBeGreaterThan(CLAP.rest - 60);
		// Pressed again: nothing.
		const again = run(sim, 60, clap(1));
		expect(of(again, "clapStart")).toHaveLength(0);
		expect(of(again, "clap")).toHaveLength(0);
		run(sim, CLAP.rest, () => NEUTRAL);
		expect(sim.tick).toBeGreaterThanOrEqual(me.clapRest);
		// In the air: a jump, and one up there. Pressed for again in the same jump, with the whole of the meter there to
		// buy it back with, it isn't to be had (and isn't paid for).
		me.super = 1;
		const events: SimEvent[] = [];
		const begun: boolean[] = [];
		let press = 0;
		// (From as high as he jumps, there's time to be free again on the way down.)
		for (let t = 0; t < 300; t++) {
			const high = !me.grounded && me.vel.y < 8 && me.action.kind === "free" && ++press % 14 === 1;
			sim.step([high ? makeInput(0, 0, Button.Clap) : t < 120 ? makeInput(0, 0, Button.Jump) : NEUTRAL, NEUTRAL]);
			const now = sim.drainEvents();
			if (now.some((e) => e.type === "clapStart")) begun.push(me.grounded);
			events.push(...now);
			if (t > 125 && me.grounded) break;
		}
		expect(press).toBeGreaterThan(14);
		expect(begun).toEqual([false]);
		expect(of(events, "clap")).toHaveLength(1);
		expect(of(events, "refused")).toContainEqual(expect.objectContaining({ who: 0, what: "clap", why: "once" }));
		expect(me.super).toBe(1);
	});
});

describe("the shockwave and the opponent", () => {
	/** What a clap of this power is worth to someone `d` metres from the hands, in health. */
	const worth = (sim: Sim, power: number, d: number) =>
		Math.round(
			range(CLAP.damage, power) *
				waveLeft(d, range(CLAP.reach, power), CLAP.edge) *
				DAMAGE.unit *
				(sim.fighters[0]?.def.power ?? 1),
		);

	it("hurts and hurls them, more from nearer and from a longer hold", async () => {
		const flown: number[] = [];
		for (const [held, power, gap] of [
			[1, 0, 3],
			[1, 0, 5],
			[FULL, 1, 5],
			[FULL, 1, 12],
		] as const) {
			const sim = await fight(false, [-20, 0], [-20 + gap, 0]);
			const [me, them] = sim.fighters;
			const hp = them.hp;
			const events = run(sim, FULL + 120, clap(held));
			const hits = of(events, "hit").filter((e) => e.move === "clap");
			expect(hits).toHaveLength(1);
			expect(hits[0]?.attacker).toBe(0);
			// From the hands (a little in front of them) to where the opponent stands.
			const d = gap - CLAP.hands[0];
			expect(hits[0]?.damage).toBe(worth(sim, power, d));
			expect(hp - them.hp).toBeGreaterThanOrEqual(hits[0]?.damage ?? 0);
			// Thrown away from the one who clapped, off their feet.
			expect(them.pos.x - (-20 + gap)).toBeGreaterThan(1);
			expect(Math.abs(them.pos.z)).toBeLessThan(0.5);
			flown.push(them.pos.x - (-20 + gap));
			expect(me.pos.x).toBeCloseTo(-20, 1);
			// The wave takes a moment to get there: it isn't instant.
			const went = of(events, "clap")[0]?.tick ?? 0;
			expect((hits[0]?.tick ?? 0) - went).toBe(Math.max(0, Math.ceil((d - them.def.radius) / (CLAP.speed / 60)) - 1));
		}
		// A tap from close to, a tap from further, a full one from there, a full one from far off.
		expect(flown[0]).toBeGreaterThan(flown[1] as number);
		expect(flown[2]).toBeGreaterThan((flown[0] as number) * 1.5);
		expect(flown[2]).toBeGreaterThan(flown[3] as number);
	});

	it("reaches only so far, and only so high", async () => {
		// Beyond a tap's reach (but within a full one's).
		const far = await fight(false, [-20, 0], [-12, 0]);
		expect(of(run(far, 120, clap(1)), "hit")).toHaveLength(0);
		// Over it: the opponent high in the air as it passes under.
		const over = await fight(false, [-20, 0], [-15, 0]);
		const them = over.fighters[1];
		const events: SimEvent[] = [];
		for (let t = 0; t < 200; t++) {
			// (They crouch for a full jump, and the clap is timed to pass as they're at the top of it.)
			over.step([t === 95 ? makeInput(0, 0, Button.Clap) : NEUTRAL, t < 85 ? makeInput(0, 0, Button.Jump) : NEUTRAL]);
			events.push(...over.drainEvents());
		}
		expect(of(events, "clap")).toHaveLength(1);
		expect(of(events, "hit").filter((e) => e.move === "clap")).toHaveLength(0);
		expect(them.hp).toBe(them.def.maxHp);
	});

	it("a guard facing it holds, for a share; held to full power it goes through; a dodge takes nothing", async () => {
		const guarded = await fight(false, [-20, 0], [-16, 0]);
		const hp = guarded.fighters[1].hp;
		const blocked = run(guarded, 120, clap(1), () => makeInput(0, 0, Button.Block));
		expect(of(blocked, "block").filter((e) => e.move === "clap")).toHaveLength(1);
		expect(of(blocked, "hit")).toHaveLength(0);
		const chip = hp - guarded.fighters[1].hp;
		expect(chip).toBeGreaterThan(0);
		expect(chip).toBeLessThan(worth(guarded, 0, 3.5) * 0.2);
		// (Shoved back, but on their feet.)
		expect(guarded.fighters[1].pos.x).toBeGreaterThan(-16);
		expect(guarded.fighters[1].pos.y).toBeLessThan(0.1);

		const broken = await fight(false, [-20, 0], [-16, 0]);
		const through = run(broken, FULL + 60, clap(FULL), () => makeInput(0, 0, Button.Block));
		expect(of(through, "guardBreak")).toHaveLength(1);
		expect(of(through, "hit").filter((e) => e.move === "clap")).toHaveLength(1);

		// A dodge through it, timed to the wave.
		const dodged = await fight(false, [-20, 0], [-16, 0]);
		const at = lands(0) + 1;
		const none = run(dodged, 120, clap(1), (t) => (t === at ? makeInput(0, 1, Button.Dodge) : NEUTRAL));
		expect(of(none, "dodge")).toHaveLength(1);
		expect(of(none, "hit")).toHaveLength(0);
		expect(dodged.fighters[1].hp).toBe(hp);
	});

	it("is lost if they're hit out of it, and that still costs a wait", async () => {
		const sim = await fight(false, [-20, 0], [-19, 0]);
		const [me] = sim.fighters;
		// The opponent jabs while it's being held.
		const events = run(sim, FULL + 30, clap(FULL), (t) => (t === 14 ? makeInput(0, 0, Button.Punch) : NEUTRAL));
		expect(of(events, "clapStart")).toHaveLength(1);
		expect(of(events, "clap")).toHaveLength(0);
		expect(of(events, "hit").some((e) => e.victim === 0)).toBe(true);
		expect(me.clapRest).toBeGreaterThan(CLAP.spoiled - 5);
		expect(me.clapRest).toBeLessThan(CLAP.rest);
	});
});

describe("the shockwave and the street", () => {
	/** The prop of a kind standing nearest a spot. */
	const propAt = (sim: Sim, kind: string, x: number, z: number) => {
		const props = sim.props;
		if (!props) throw new Error("no props");
		let best = -1;
		let near = 1;
		for (let i = 0; i < props.count; i++) {
			const p = props.position(i);
			const d = Math.hypot(p.x - x, p.z - z);
			if (props.kind(i) === kind && props.present(i) && d < near) {
				best = i;
				near = d;
			}
		}
		expect(best).toBeGreaterThanOrEqual(0);
		return best;
	};

	it("throws loose things ahead of it, as dangerous as if they'd been thrown; and shoves a car", async () => {
		// A crate stands at (8.5, −8.5); the opponent is far off along the same line, so that is the way they face.
		const sim = await fight(true, [5.5, -8.5], [28, -8.5]);
		const props = sim.props;
		if (!props) throw new Error("no props");
		const crate = propAt(sim, "crate", 8.5, -8.5);
		const from = { ...props.position(crate) };
		let thrown = false;
		for (let t = 0; t < FULL + 30; t++) {
			sim.step([clap(FULL)(t), NEUTRAL]);
			if (props.thrownBy(crate) === 0) thrown = true;
		}
		expect(thrown).toBe(true);
		run(sim, 90, () => NEUTRAL);
		const to = props.present(crate) ? props.position(crate) : null;
		// Well away from where it stood, the way the wave went (or smashed against something on the way).
		if (to) expect(to.x - from.x).toBeGreaterThan(4);

		// The first car is parked at (12.5, −5.5): from the street beside it, a full clap shoves and dents it.
		const street = await fight(true, [9, -5.5], [28, -5.5]);
		const cars = street.props;
		if (!cars) throw new Error("no props");
		expect(cars.kind(0)).toBe("car");
		const was = { ...cars.position(0) };
		const health = cars.health(0);
		const events = run(street, FULL + 90, clap(FULL));
		expect(of(events, "propHit").some((e) => e.prop === 0)).toBe(true);
		expect(cars.health(0)).toBeLessThan(health);
		const moved = cars.position(0).x - was.x;
		expect(moved).toBeGreaterThan(0.5);
		// (Shoved, not thrown like the crate.)
		expect(moved).toBeLessThan(to ? to.x - from.x : 99);
		expect(cars.thrownBy(0)).toBe(-1);
	});

	it("blows in the wall of a building in its way: a dent from a tap, a great hole held to full power", async () => {
		// In the street beside the corner shop (its east wall is at x = −14), facing it; the opponent is
		// beyond the shop, out of the wave's reach.
		const broke: number[] = [];
		for (const held of [1, FULL]) {
			const sim = await fight(true, [-11.5, -17.2], [-29, -17.2]);
			const before = intact(sim);
			const events = run(sim, FULL + 60, clap(held));
			expect(of(events, "clap")).toHaveLength(1);
			broke.push(before - intact(sim));
			if (held > 1) expect(of(events, "smash").length).toBeGreaterThan(0);
			expect(of(events, "hit").filter((e) => e.move === "clap")).toHaveLength(0);
		}
		// (What the wave itself breaks is capped; what that leaves unsupported comes down after, and counts here too.)
		expect(broke[0]).toBeGreaterThan(0);
		expect(broke[0]).toBeLessThanOrEqual(CLAP.walls.most[0] + 8);
		expect(broke[1]).toBeGreaterThan(CLAP.walls.most[1] * 0.5);
		expect(broke[1]).toBeGreaterThan((broke[0] as number) * 3);
	});

	it("stops at a wall it can't break: whoever is behind it is safe, until the clap is strong enough to open it", async () => {
		// The opponent inside the corner shop, behind its east wall (x = −14); a tap from too far off to break it.
		const sim = await fight(true, [-10.6, -17.2], [-16, -17.2]);
		const before = intact(sim);
		const events = run(sim, 120, clap(1));
		expect(of(events, "clap")).toHaveLength(1);
		expect(before - intact(sim)).toBe(0);
		// (Within its reach, were the wall not there.)
		expect(5.4 - CLAP.hands[0]).toBeLessThan(CLAP.reach[0]);
		expect(of(events, "hit")).toHaveLength(0);
		expect(sim.fighters[1].hp).toBe(sim.fighters[1].def.maxHp);
		// Held to full power from the same spot: through the wall, and through to them.
		const strong = await fight(true, [-10.6, -17.2], [-16, -17.2]);
		const through = run(strong, FULL + 60, clap(FULL));
		expect(of(through, "hit").filter((e) => e.move === "clap" && e.victim === 1)).toHaveLength(1);
	});

	it("sweeps away the rubble lying in its path", async () => {
		// Inside the corner shop, facing its east wall (x = −14) and the street beyond; the opponent far down that street.
		const sim = await fight(true, [-16.2, -17.2], [22, -17.2]);
		const d = sim.destruction;
		if (!d) throw new Error("no buildings");
		const [me] = sim.fighters;
		// A hole knocked in the wall from inside, so its pieces lie in the street in front of them.
		d.smash({ x: -14, y: 1.2, z: -17.2 }, { x: 1, y: 0, z: 0 }, 9, sim.rng, 1.1);
		run(sim, 150, () => NEUTRAL);
		const hands = { x: me.pos.x + CLAP.hands[0], z: me.pos.z };
		const reach = range(CLAP.reach, 1);
		const path = {
			x: hands.x,
			y: 1.25,
			z: hands.z,
			dirX: 1,
			dirY: 0,
			dirZ: 0,
			from: 0,
			to: reach,
			mouth: 0.4,
			spread: 0.6,
			up: 2,
			down: 2,
		};
		const lying: { i: number; x: number }[] = [];
		for (let i = 0; i < d.count; i++) {
			if (d.state(i) !== LOOSE) continue;
			const x = d.now[i * 7] as number;
			// (In the street in front of the hole. Some of it rolls on a long way, to where the wave is weak and a crate stands in it.)
			if (x > -8) continue;
			if (inFront(path, x, d.now[i * 7 + 1] as number, d.now[i * 7 + 2] as number) > 0.5) lying.push({ i, x });
		}
		expect(lying.length).toBeGreaterThanOrEqual(3);
		run(sim, FULL + 60, clap(FULL));
		for (const r of lying) {
			if (d.state(r.i) !== LOOSE) continue;
			// Every piece of it: metres on down the street.
			expect((d.now[r.i * 7] as number) - r.x).toBeGreaterThan(2);
		}
	});

	it("kills a bystander in its way near to, hurts one further along, and leaves the one behind it", async () => {
		const sim = await fight(true, [-8, 1], [10, 1]);
		const crowd = sim.crowd;
		if (!crowd) throw new Error("nobody");
		const ahead = crowd.people[0];
		const further = crowd.people[1];
		const behind = crowd.people[2];
		if (!ahead || !further || !behind) throw new Error("nobody");
		const put = (p: typeof ahead, x: number, z: number) => {
			if (p.mood === "fly" || p.mood === "dead" || p.hurt) return;
			p.x = x;
			p.z = z;
			p.mood = "watch";
		};
		const events: SimEvent[] = [];
		for (let t = 0; t < FULL + 200; t++) {
			put(ahead, -4, 1.5);
			put(further, 1, -3);
			put(behind, -11, 1);
			sim.step([clap(FULL)(t), NEUTRAL]);
			events.push(...sim.drainEvents());
		}
		expect([ahead.mood, ahead.doomedBy]).toEqual(["dead", 0]);
		expect([further.hurt, further.doomed, further.hurtBy]).toEqual([true, false, 0]);
		expect([behind.hurt, behind.doomed]).toEqual([false, false]);
		expect(of(events, "bystanderDown").map((e) => e.who)).toEqual([0]);
		expect(of(events, "bystanderHurt").map((e) => e.who)).toEqual([1]);
		// (Thrown the way the wave was going.)
		expect(ahead.x).toBeGreaterThan(-3);
	});

	it("cracks the wall round the block when it reaches it with enough left", async () => {
		const sim = await fight(true, [24, 6], [29, 6]);
		// (The opponent is in its way too, and takes it; the wall behind them holds, and cracks.)
		const events = run(sim, FULL + 60, clap(FULL));
		const cracks = of(events, "wallCrack");
		expect(cracks.length).toBeGreaterThan(0);
		expect(cracks[0]?.point.x).toBeCloseTo(sim.arena.halfSize, 1);
		expect(cracks[0]?.normal.x).toBe(-1);
	});

	it("replays exactly", async () => {
		const play = async () => {
			const sim = await fight(true, [-11.5, -17.2], [-16.2, -17.4]);
			run(sim, 500, (t) => (t % 400 < 40 ? makeInput(0, 0, Button.Clap) : NEUTRAL));
			return sim.hash();
		};
		expect(await play()).toBe(await play());
	});
});

describe("the big moves rest between uses", () => {
	/** Grab, and press Jump once they're caught: was it a super hurl, and when were they let go? */
	const grabAndJump = (sim: Sim) => {
		let caught = -1;
		const events = run(sim, 420, (t) => {
			if (t === 0) return makeInput(0, 0, Button.Grab);
			if (sim.fighters[1].action.kind === "held" && caught < 0) caught = t;
			return caught >= 0 && t === caught + 14 ? makeInput(0, 0, Button.Jump) : NEUTRAL;
		});
		return { hurled: of(events, "superHurl").length, finish: of(events, "finish").map((e) => e.finish) };
	};
	const together = (sim: Sim) => {
		const [g, v] = sim.fighters;
		v.pos.x = g.pos.x + 1.2;
		v.pos.z = g.pos.z;
		run(sim, 20, () => NEUTRAL);
	};

	it("a super hurl isn't there again for a while, however full the meter", async () => {
		const sim = await fight(true, [-10.6, 0], [-9.4, 0], { freeSuper: true });
		const [g, v] = sim.fighters;
		expect(grabAndJump(sim)).toEqual({ hurled: 1, finish: ["superHurl"] });
		// It rests from the moment they were let go.
		const left = g.superRest - sim.tick;
		expect(left).toBeGreaterThan(SUPER_HURL.rest - 420);
		expect(left).toBeLessThanOrEqual(SUPER_HURL.rest);
		expect(left).toBeGreaterThan(60);
		// Too soon: Jump while holding does nothing, and the hold ends in an ordinary throw.
		v.hp = v.def.maxHp;
		g.pos.x = -10.6;
		g.pos.z = 0;
		together(sim);
		expect(sim.tick).toBeLessThan(g.superRest - 60);
		expect(grabAndJump(sim)).toEqual({ hurled: 0, finish: ["throw"] });
		// Rested: there again.
		run(sim, Math.max(0, g.superRest - sim.tick), () => NEUTRAL);
		v.hp = v.def.maxHp;
		g.pos.x = -10.6;
		g.pos.z = 0;
		together(sim);
		expect(grabAndJump(sim)).toEqual({ hurled: 1, finish: ["superHurl"] });
	});

	it("each has a rest of its own: one doesn't hold up another", async () => {
		const sim = await fight(false, [-6, 0], [6, 0]);
		const [me] = sim.fighters;
		const tear = (t: number) => (t === 0 ? makeInput(0, 0, Button.Tear) : NEUTRAL);
		expect(of(run(sim, 80, tear), "tear").length).toBe(1);
		// Still resting from the tear: no second one, but a clap goes off.
		expect(sim.tick).toBeLessThan(me.tearRest);
		expect(of(run(sim, 20, tear), "tear").length).toBe(0);
		expect(of(run(sim, 60, clap(1)), "clap").length).toBe(1);
		// And while the clap rests, the tear comes back first.
		run(sim, Math.max(0, me.tearRest - sim.tick), () => NEUTRAL);
		expect(sim.tick).toBeLessThan(me.clapRest);
		expect(of(run(sim, 80, tear), "tear").length).toBe(1);
		// The rests are long enough to matter, and none is longer than a round's worth of waiting.
		for (const rest of [TEAR.rest, CLAP.rest, SUPER_HURL.rest]) {
			expect(rest).toBeGreaterThanOrEqual(120);
			expect(rest).toBeLessThanOrEqual(900);
		}
	});
});
