import { afterEach, describe, expect, it } from "vitest";
import { AI_LEVELS, type Difficulty, METER } from "../src/content/ai";
import { testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { DAMAGE } from "../src/content/damage";
import { BURST } from "../src/content/flow";
import { SUPER, SUPER_HURL } from "../src/content/grabs";
import { MOVES, type MoveId, totalFrames } from "../src/content/moves";
import { CLAP, TEAR } from "../src/content/power";
import { MATCH } from "../src/match";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { canBurst } from "../src/sim/burst";
import { isInvulnerable } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { ACTION_BUFFER_TICKS, setAction, spendSuper, superParts } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { type Rules, Sim } from "../src/sim/sim";
import { WHOLE_ROUNDS } from "./support/limits";

/** The super meter, in parts, and what there is to spend them on (see SUPER, BURST). */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

type At = readonly [number, number];

/** Two fighters where they're put, settled on the ground, the second with a full meter unless it's said otherwise. */
async function fight(a: At, b: At, rules: Partial<Rules> = {}, { city = false, meter = 1 } = {}): Promise<Sim> {
	const arena = city ? cityArena() : testArena();
	arena.spawns = [
		{ x: a[0], y: 0, z: a[1] },
		{ x: b[0], y: 0, z: b[1] },
	];
	const sim = await Sim.create({ arena, rules });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	sim.fighters[1].super = meter;
	return sim;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

/** On for so many ticks, each with what it says; everything that happened. */
function run(sim: Sim, ticks: number, input: (t: number) => readonly [InputFrame, InputFrame]): SimEvent[] {
	const all: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		const [x, y] = input(t);
		sim.step([x, y]);
		all.push(...sim.drainEvents());
	}
	return all;
}

/** The first throws a strike, and it's left to land: up to the tick after it has. */
function hitWith(sim: Sim, move: MoveId): SimEvent[] {
	const [me] = sim.fighters;
	setAction(me, "attack", totalFrames(MOVES[move]), move);
	const all: SimEvent[] = [];
	for (let t = 0; t < 60 && of(all, "hit").length === 0; t++) {
		sim.step([NEUTRAL, NEUTRAL]);
		all.push(...sim.drainEvents());
	}
	expect(of(all, "hit"), `${move} landed`).toHaveLength(1);
	return all;
}

const OUT = makeInput(0, 0, Button.Block | Button.Grab);
const apart = (sim: Sim) => {
	const [a, b] = sim.fighters;
	return Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z);
};
/** Tapped on the first tick. */
const once = (input: InputFrame) => (t: number) => [NEUTRAL, t === 0 ? input : NEUTRAL] as const;

describe("the super meter", () => {
	it("comes in three parts, spent by the part", async () => {
		const [, f] = (await fight([-1, 0], [1, 0])).fighters;
		const left: number[] = [];
		for (let i = 0; i < SUPER.parts; i++) {
			left.push(superParts(f));
			spendSuper(f, "burst");
		}
		expect(left).toEqual([3, 2, 1]);
		expect(superParts(f)).toBe(0);
		expect(f.super).toBeCloseTo(0, 9);
		// Not quite a part is none.
		f.super = 1 / 3 - 0.001;
		expect(superParts(f)).toBe(0);
		f.super = 0.999;
		expect(superParts(f)).toBe(2);
		expect(superParts(f, true)).toBe(3);
	});

	it("isn't full till both of them are more than half done, and is by the time they nearly are", () => {
		// (By what the blows are worth, which is more than they take off: see MATCH.damage. More for taking them than
		// for dealing them, so whoever is behind has the more to spend.)
		const filled = (gone: number) => (gone / MATCH.damage) * (SUPER.dealt + SUPER.taken);
		expect(filled(0.5)).toBeLessThan(1);
		expect(filled(0.9)).toBeGreaterThan(1);
		expect(SUPER.taken).toBeGreaterThan(SUPER.dealt);
	});
});

describe("breaking out of being hit", () => {
	it("throws the two of them apart, for a part of the meter, and leaves neither of them open", async () => {
		const sim = await fight([-0.55, 0], [0.55, 0]);
		const [me, v] = sim.fighters;
		hitWith(sim, "jab");
		expect(v.action.kind).toBe("hitstun");
		expect(canBurst(v, { tick: sim.tick })).toBe(true);
		const [hpMe, hpV] = [me.hp, v.hp];
		const before = apart(sim);
		let freeMe = -1;
		let freeV = -1;
		let safe = true;
		let reeled = false;
		const events: SimEvent[] = [];
		for (let t = 0; t < 70; t++) {
			sim.step(once(OUT)(t) as [InputFrame, InputFrame]);
			events.push(...sim.drainEvents());
			if (v.action.kind === "burst" && v.action.frame < BURST.safe && !isInvulnerable(v)) safe = false;
			if (me.action.thrownOff) reeled = true;
			const [burst] = of(events, "burst");
			if (!burst) continue;
			if (freeMe < 0 && me.action.kind === "free") freeMe = t;
			if (freeV < 0 && v.action.kind === "free") freeV = t;
		}
		expect(of(events, "burst")).toEqual([expect.objectContaining({ who: 1, air: false, shoved: true })]);
		expect(reeled, "drawn being thrown off, not guarding").toBe(true);
		expect(superParts(v)).toBe(2);
		// Nobody is hurt by it...
		expect([me.hp, v.hp]).toEqual([hpMe, hpV]);
		expect(safe).toBe(true);
		// ...they're well apart...
		expect(before).toBeLessThan(1.6);
		expect(apart(sim)).toBeGreaterThan(3);
		expect(apart(sim)).toBeLessThan(3.6);
		// ...and free at the same moment.
		expect(freeV).toBeGreaterThan(0);
		expect(Math.abs(freeMe - freeV)).toBeLessThanOrEqual(1);
	});

	it("stops a string in the middle, and the combo pays no bonus", async () => {
		const mash = (t: number) => (t % 4 === 0 ? makeInput(1, 0, Button.Punch) : NEUTRAL);
		const play = async (out: boolean) => {
			const sim = await fight([-0.55, 0], [0.55, 0]);
			let hits = 0;
			const events: SimEvent[] = [];
			for (let t = 0; t < 150; t++) {
				sim.step([t < 70 ? mash(t) : NEUTRAL, out && hits === 2 ? OUT : NEUTRAL]);
				const now = sim.drainEvents();
				events.push(...now);
				hits += of(now, "hit").length;
				if (of(events, "comboEnd").length > 0) break;
			}
			return events;
		};
		const left = await play(false);
		const broken = await play(true);
		expect(of(left, "hit").length).toBeGreaterThan(2);
		expect(of(broken, "hit").length).toBe(2);
		expect(of(broken, "burst")).toHaveLength(1);
		expect(of(left, "comboEnd")[0]?.bonus).toBeGreaterThan(0);
		expect(of(broken, "comboEnd")[0]).toMatchObject({ hits: 2, bonus: 0 });
	});

	it("out of the air too: they come down on their feet", async () => {
		const sim = await fight([-0.55, 0], [0.55, 0]);
		const [, v] = sim.fighters;
		hitWith(sim, "uppercut");
		expect(v.action.kind).toBe("launched");
		const kinds = new Set<string>();
		const events: SimEvent[] = [];
		for (let t = 0; t < 110; t++) {
			sim.step([NEUTRAL, t === 14 ? OUT : NEUTRAL]);
			events.push(...sim.drainEvents());
			if (of(events, "burst").length) kinds.add(v.action.kind);
		}
		expect(of(events, "burst")).toEqual([expect.objectContaining({ who: 1, air: true })]);
		expect(kinds.has("knockdown")).toBe(false);
		expect(v.grounded).toBe(true);
		expect(v.action.kind).toBe("free");
	});

	it("with a wall behind the one hitting them, it's the one breaking out who goes", async () => {
		const half = testArena().halfSize;
		const sim = await fight([half - 0.5, 0], [half - 1.6, 0]);
		const [me, v] = sim.fighters;
		hitWith(sim, "jab");
		const was = { me: me.pos.x, v: v.pos.x };
		run(sim, 60, once(OUT));
		expect(Math.abs(me.pos.x - was.me)).toBeLessThan(0.4);
		expect(was.v - v.pos.x).toBeGreaterThan(1.5);
		expect(apart(sim)).toBeGreaterThan(3);
	});

	it("both at once, each goes half of the way, whichever of them is asked first", async () => {
		const sim = await fight([-0.55, 0], [0.55, 0]);
		const [me, v] = sim.fighters;
		me.super = 1;
		for (const f of [me, v]) setAction(f, "hitstun", 30);
		const events = run(sim, 60, (t) => (t === 0 ? [OUT, OUT] : [NEUTRAL, NEUTRAL]));
		expect(of(events, "burst").map((e) => e.who)).toEqual([0, 1]);
		expect(me.pos.x).toBeCloseTo(-v.pos.x, 1);
		expect(apart(sim)).toBeGreaterThan(3);
	});

	it("either button may come first, and a press in the freeze of the blow counts", async () => {
		for (const [first, second] of [
			[Button.Block, Button.Block | Button.Grab],
			[Button.Grab, Button.Block | Button.Grab],
		] as const) {
			const sim = await fight([-0.55, 0], [0.55, 0]);
			const [, v] = sim.fighters;
			hitWith(sim, "cross");
			expect(v.hitStop).toBeGreaterThan(0);
			const events = run(sim, 40, (t) => [NEUTRAL, t > 4 ? NEUTRAL : makeInput(0, 0, t < 2 ? first : second)]);
			expect(of(events, "burst")).toHaveLength(1);
		}
	});

	it("held from before the blow they're no request, nor is one without the other", async () => {
		const held = await fight([-0.55, 0], [0.55, 0]);
		const [me, v] = held.fighters;
		// (From behind, so that a guard is no use, and the buttons stay down all through it.)
		v.facing = Math.PI / 2;
		v.action.kind = "stunned";
		v.action.duration = 200;
		setAction(me, "attack", totalFrames(MOVES.jab), "jab");
		const events = run(held, 40, () => [NEUTRAL, OUT]);
		expect(of(events, "hit").length).toBeGreaterThan(0);
		expect(of(events, "burst")).toHaveLength(0);
		for (const button of [Button.Block, Button.Grab]) {
			const sim = await fight([-0.55, 0], [0.55, 0]);
			hitWith(sim, "jab");
			expect(of(run(sim, 40, once(makeInput(0, 0, button))), "burst")).toHaveLength(0);
		}
	});

	it("not without a part to pay for it, nor again at once: and says so", async () => {
		const poor = await fight([-0.55, 0], [0.55, 0], {}, { meter: 0.2 });
		hitWith(poor, "jab");
		expect(canBurst(poor.fighters[1], { tick: poor.tick })).toBe(false);
		const none = run(poor, 40, once(OUT));
		expect(of(none, "burst")).toHaveLength(0);
		expect(of(none, "refused")).toEqual([expect.objectContaining({ who: 1, what: "burst", why: "meter" })]);

		const again = await fight([-0.55, 0], [0.55, 0]);
		const [, v] = again.fighters;
		hitWith(again, "jab");
		run(again, 45, once(OUT));
		expect(superParts(v)).toBe(2);
		setAction(v, "hitstun", 30);
		const second = run(again, 10, once(OUT));
		expect(of(second, "burst")).toHaveLength(0);
		expect(of(second, "refused")).toEqual([expect.objectContaining({ what: "burst", why: "resting" })]);
		expect(superParts(v)).toBe(2);
		// Rested, it's there again.
		run(again, BURST.rest, () => [NEUTRAL, NEUTRAL]);
		setAction(v, "hitstun", 30);
		expect(of(run(again, 10, once(OUT)), "burst")).toHaveLength(1);
	});

	it("nor out of someone's hands, a throw, a super hurl or a wall's daze", async () => {
		const sim = await fight([-0.55, 0], [0.55, 0]);
		const [, v] = sim.fighters;
		const tried = (): SimEvent[] => run(sim, 4, once(OUT));
		setAction(v, "launched");
		v.action.landDamage = 100;
		v.grounded = false;
		v.pos.y = 3;
		expect(canBurst(v, { tick: sim.tick })).toBe(false);
		expect(of(tried(), "refused")).toEqual([expect.objectContaining({ what: "burst", why: "caught" })]);
		setAction(v, "launched");
		v.action.rocketProps = 0;
		v.pos.y = 3;
		expect(of(tried(), "refused")).toHaveLength(1);
		setAction(v, "launched");
		v.dazed = 60;
		v.pos.y = 3;
		expect(of(tried(), "refused")).toHaveLength(1);
		v.dazed = 0;
		expect(superParts(v)).toBe(3);
		// (Held, Grab has a use of its own: see GRAB.breakWindow.)
		setAction(v, "held");
		expect(canBurst(v, { tick: sim.tick })).toBe(false);
	});

	it("costs nothing where the meter's always full, but still rests", async () => {
		const sim = await fight([-0.55, 0], [0.55, 0], { freeSuper: true }, { meter: 0 });
		const [, v] = sim.fighters;
		hitWith(sim, "jab");
		expect(of(run(sim, 45, once(OUT)), "burst")).toHaveLength(1);
		expect(v.super).toBeLessThan(0.1);
		setAction(v, "hitstun", 30);
		expect(of(run(sim, 10, once(OUT)), "burst")).toHaveLength(0);
	});
});

describe("a power that's still resting", () => {
	const POWERS = [
		{ name: "tear", button: Button.Tear, rest: "tearRest", most: TEAR.rest },
		{ name: "clapStart", button: Button.Clap, rest: "clapRest", most: CLAP.rest },
	] as const;

	it("can be had again at once, for a part of the meter", async () => {
		for (const { name, button, rest, most } of POWERS) {
			const sim = await fight([-14, 0], [14, 0]);
			const [, v] = sim.fighters;
			v[rest] = sim.tick + most;
			const events = run(sim, 8, once(makeInput(0, 1, button)));
			expect(of(events, name), name).toEqual([expect.objectContaining({ who: 1, bought: true })]);
			expect(superParts(v), name).toBe(2);
			// (And rests again from then.)
			expect(v[rest]).toBeGreaterThan(sim.tick);
		}
	});

	it("rested, costs nothing, and isn't said to have been bought", async () => {
		for (const { name, button } of POWERS) {
			const sim = await fight([-14, 0], [14, 0]);
			const [e] = of(run(sim, 8, once(makeInput(0, 1, button))), name);
			expect(e).toMatchObject({ who: 1 });
			expect(e && "bought" in e).toBe(false);
			expect(superParts(sim.fighters[1])).toBe(3);
		}
	});

	it("with only a moment to go is worth waiting for: nothing's spent", async () => {
		for (const { name, button, rest } of POWERS) {
			const sim = await fight([-14, 0], [14, 0]);
			const [, v] = sim.fighters;
			v[rest] = sim.tick + ACTION_BUFFER_TICKS - 2;
			const events = run(sim, 14, once(makeInput(0, 1, button)));
			expect(of(events, name)).toHaveLength(1);
			expect(superParts(v)).toBe(3);
		}
	});

	it("without a part to pay with is refused, as ever; and a clap in the air is never paid for", async () => {
		for (const { name, button, rest, most } of POWERS) {
			const sim = await fight([-14, 0], [14, 0], {}, { meter: 0.3 });
			const [, v] = sim.fighters;
			v[rest] = sim.tick + most;
			const events = run(sim, 8, once(makeInput(0, 1, button)));
			expect(of(events, name)).toHaveLength(0);
			expect(of(events, "refused")).toEqual([expect.objectContaining({ why: "resting" })]);
			expect(v.super).toBeCloseTo(0.3, 9);
		}
		const sim = await fight([-14, 0], [14, 0]);
		const [, v] = sim.fighters;
		v.clapRest = sim.tick + CLAP.rest;
		const press = (t: number) => (t < 14 ? Button.Jump : t === 20 ? Button.Clap : 0);
		const events = run(sim, 40, (t) => [NEUTRAL, makeInput(0, 0, press(t))]);
		expect(of(events, "clapStart")).toHaveLength(0);
		expect(of(events, "refused")).toEqual([expect.objectContaining({ what: "clap", why: "air" })]);
		expect(superParts(v)).toBe(3);
	});
});

describe("the whole of it", () => {
	it("still pays for a super hurl, and anything less doesn't", async () => {
		for (const [meter, thrown] of [
			[1, 1],
			[0.9, 0],
		] as const) {
			const sim = await fight([-0.55, 0], [0.55, 0], {}, { city: false, meter });
			const [, g] = sim.fighters;
			const events: SimEvent[] = [];
			let caught = -1;
			for (let t = 0; t < 30 + SUPER_HURL.release; t++) {
				const press = t === 0 ? Button.Grab : caught >= 0 && t === caught + 4 ? Button.Jump : 0;
				sim.step([NEUTRAL, makeInput(0, 0, press)]);
				events.push(...sim.drainEvents());
				if (caught < 0 && of(events, "grabbed").length > 0) caught = t;
			}
			expect(of(events, "superHurl")).toHaveLength(thrown);
			if (thrown) expect(superParts(g)).toBe(0);
			else expect(of(events, "refused")).toEqual([expect.objectContaining({ what: "hurl", why: "meter" })]);
		}
	});
});

describe("the AI and its meter", () => {
	/** So many fights in which somebody does nothing but throw one string at the AI, which has this much meter. */
	const beaten = async (level: Difficulty, fights: number, meter: number) => {
		const outs: { after: number; blows: number }[] = [];
		let refused = 0;
		let combos = 0;
		for (let seed = 1; seed <= fights; seed++) {
			const sim = await fight([-0.55, 0], [0.55, 0], {}, { meter });
			const ai = new FighterAI(seed, level, sim);
			const [me, v] = sim.fighters;
			/** When each blow of the combo it's in landed on it. */
			let blows: number[] = [];
			for (let t = 0; t < 400; t++) {
				const near = apart(sim) < 1.8;
				const toward = makeInput(Math.sign(v.pos.x - me.pos.x), 0, 0);
				sim.step([near ? makeInput(0, 0, t % 9 < 3 ? Button.Punch : 0) : toward, ai.think(v, me)]);
				// (Kept at that: it fills as it's hit.)
				v.super = meter;
				for (const e of sim.drainEvents()) {
					if (e.type === "hit" && e.victim === 1) {
						if (e.combo === 1) blows = [];
						blows.push(e.tick);
						if (e.combo === 3) combos++;
					} else if (e.type === "burst" && e.who === 1)
						outs.push({ after: e.tick - (blows.at(-1) ?? 0), blows: blows.length });
					else if (e.type === "refused" && e.who === 1 && e.what === "burst") refused++;
				}
			}
		}
		return { outs, refused, combos };
	};

	it(
		"breaks out of a string it has felt a few blows of: the better it is, the more often",
		async () => {
			const [easy, hard] = [await beaten("easy", 24, 1), await beaten("hard", 24, 1)];
			for (const { outs, combos } of [easy, hard]) {
				expect(combos).toBeGreaterThan(10);
				for (const o of outs) expect(o.blows).toBeGreaterThanOrEqual(METER.after[0]);
			}
			expect(hard.outs.length).toBeGreaterThan(4);
			expect(easy.outs.length / easy.combos).toBeLessThan(hard.outs.length / hard.combos);
		},
		WHOLE_ROUNDS,
	);

	it(
		"never sooner than it can react to anything",
		async () => {
			// (One it was about to break out of anyway can have been hit again meanwhile: so from the blow that was enough.)
			for (const level of ["normal", "hard"] as const) {
				const { outs } = await beaten(level, 16, 1);
				const soonest = AI_LEVELS[level].reaction[0];
				for (const o of outs) if (o.blows === METER.after[0]) expect(o.after).toBeGreaterThanOrEqual(soonest);
			}
		},
		WHOLE_ROUNDS,
	);

	it(
		"never asks for what it can't pay for",
		async () => {
			const { outs, refused } = await beaten("hard", 16, 0.2);
			expect(outs).toHaveLength(0);
			expect(refused).toBe(0);
		},
		WHOLE_ROUNDS,
	);
});

it("someone breaking out in the street knocks people down, and kills nobody", async () => {
	const arena = cityArena();
	arena.spawns = [
		{ x: -0.55, y: 0, z: 10 },
		{ x: 0.55, y: 0, z: 10 },
	];
	const sim = await Sim.create({ arena, seed: 5 });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.fighters[1].super = 1;
	const p = sim.crowd?.people[0];
	if (!p) throw new Error("nobody about");
	hitWith(sim, "jab");
	p.x = sim.fighters[1].pos.x + 1.6;
	p.z = sim.fighters[1].pos.z + 0.4;
	p.mood = "walk";
	const events = run(sim, 200, once(OUT));
	expect(of(events, "burst")).toHaveLength(1);
	expect(of(events, "bystanderDown")).toHaveLength(0);
	expect(["down", "flee", "walk", "watch"]).toContain(p.mood);
	expect(Math.min(...Object.values(DAMAGE.comboBonus))).toBeGreaterThan(1);
});
