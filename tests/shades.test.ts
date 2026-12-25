import { afterAll, describe, expect, it } from "vitest";
import { cityArena } from "../src/content/city";
import { defaultPair } from "../src/content/fighters";
import { SUPER } from "../src/content/grabs";
import { SCORE } from "../src/content/score";
import { BRUTE, SHADE, SLINGER } from "../src/content/shades";
import { waveOf } from "../src/content/survival";
import { FightTally } from "../src/progress/tally";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { Person } from "../src/sim/crowd";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { type ShadeRule, threatens } from "../src/sim/shades";
import { Sim } from "../src/sim/sim";
import { WHOLE_ROUNDS } from "./support/limits";

const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

type ShadeEvent = Extract<SimEvent, { type: "shade" }>;
type Hit = Extract<SimEvent, { type: "hit" }>;

const RULE: ShadeRule = { caller: 1, count: 6, first: 30, every: 100_000, blow: 0.4, stun: 10 };

/** Two of them in an empty street, the second one's shades coming for the first. */
async function called(rule: Partial<ShadeRule>, seed = 3) {
	const arena = cityArena({ start: 1 });
	arena.crowd = 0;
	arena.shades = 8;
	const sim = await Sim.create({ seed, fighters: defaultPair(), arena, rules: { shades: { ...RULE, ...rule } } });
	sims.push(sim);
	return sim;
}

/** Play it on: what the first of them presses (told the tick, and the one shade there is, if there's one), and what happens. */
function play(sim: Sim, ticks: number, p1: (sim: Sim, shade: Person | undefined) => InputFrame = () => NEUTRAL) {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		const shade = sim.crowd?.people.find((p) => p.haunt && p.mood === "rush");
		sim.step([p1(sim, shade), NEUTRAL]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const shadesOf = (events: readonly SimEvent[], how: ShadeEvent["how"]) =>
	events.filter((e): e is ShadeEvent => e.type === "shade" && e.how === how);
const hitsOf = (events: readonly SimEvent[]) =>
	events.filter((e): e is Hit => e.type === "hit" && e.move === "shade" && e.victim === 0);

describe("survival's shades", () => {
	it("a blow from out of sight is shown for 0.6 s and more before it lands; one from in front comes as fast as ever", async () => {
		const sim = await called({});
		let warned = 0;
		let quick = 0;
		const due: number[] = [];
		for (let t = 0; t < 900 && sim.winner === null; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			const [me, them] = sim.fighters;
			for (const e of sim.drainEvents()) {
				if (e.type === "hit" && e.move === "shade") {
					// (Every one that lands is one that was shown, and lands when that said it would.)
					expect(due.some((at) => Math.abs(at - e.tick) <= 2)).toBe(true);
				}
				if (e.type !== "shade" || e.how !== "swing") continue;
				due.push(e.tick + (e.lands as number));
				const dx = e.point.x - me.pos.x;
				const dz = e.point.z - me.pos.z;
				const d = Math.hypot(dx, dz);
				const before = (dx * Math.sin(me.facing) + dz * Math.cos(me.facing)) / d;
				const ahead = dx * (them.pos.x - me.pos.x) + dz * (them.pos.z - me.pos.z);
				if (before < 0.1 || ahead < 0) {
					warned++;
					expect(e.lands).toBeGreaterThanOrEqual(36);
				} else if (before > 0.25 && ahead > 0.1 * d) {
					quick++;
					expect(e.lands).toBeLessThanOrEqual(17);
				}
			}
		}
		expect(warned).toBeGreaterThan(4);
		expect(quick).toBeGreaterThan(2);
	});

	it("no more than two of them are at it at once, and one of those out of sight, whatever kinds there are", async () => {
		const sim = await called({ count: 8, brutes: 2, slingers: 2 });
		const people = (sim.crowd as NonNullable<Sim["crowd"]>).people;
		let most = 0;
		for (let t = 0; t < 1500 && sim.winner === null; t++) {
			sim.step([NEUTRAL, NEUTRAL]);
			const at = people.filter(threatens);
			most = Math.max(most, at.length);
			expect(at.length).toBeLessThanOrEqual(SHADE.swings);
			const hidden = at.filter((p) => p.haunt?.kind === "claw" && p.haunt.wound > SHADE.swing);
			expect(hidden.length).toBeLessThanOrEqual(SHADE.unseen);
		}
		expect(most).toBe(SHADE.swings);
	});

	it("the big one puts its head down for a second, runs straight, and puts down whoever is still there", async () => {
		const sim = await called({ count: 1, brutes: 1 });
		const events = play(sim, 500);
		const [gather] = shadesOf(events, "gather");
		const [charge] = shadesOf(events, "charge");
		expect(gather?.kind).toBe("brute");
		expect((charge as ShadeEvent).tick - (gather as ShadeEvent).tick).toBeGreaterThanOrEqual(58);
		const [hit] = hitsOf(events);
		expect(hit?.shade).toBe("brute");
		expect(hit?.launch).toBe(true);
		expect(hit?.damage).toBeGreaterThan(0);
	});

	it("...stepped out of the way of, it goes on past, and stands there spent", async () => {
		const sim = await called({ count: 1, brutes: 1 });
		let dodged = false;
		let past = 0;
		const events = play(sim, 420, (s, shade) => {
			const h = shade?.haunt;
			if (!shade || !h) return NEUTRAL;
			const [me] = s.fighters;
			const off = Math.hypot(shade.x - me.pos.x, shade.z - me.pos.z);
			if (h.charge > 0) past = (me.pos.x - shade.x) * shade.goalX + (me.pos.z - shade.z) * shade.goalZ;
			if (h.charge > 0 && off < 3.2 && !dodged) {
				dodged = true;
				return makeInput(-shade.goalZ, shade.goalX, Button.Dodge);
			}
			return NEUTRAL;
		});
		expect(dodged).toBe(true);
		const [charge] = shadesOf(events, "charge");
		expect(hitsOf(events).filter((e) => e.tick < (charge as ShadeEvent).tick + 90)).toEqual([]);
		// (It ended up on the far side of them.)
		expect(past).toBeLessThan(0);
	});

	it("...held off on a guard it stops there; turned aside, it's put back on its heels", async () => {
		const held = await called({ count: 1, brutes: 1 });
		const guard = play(held, 420, (_s, shade) => makeInput(0, 0, shade ? Button.Block : 0));
		const block = guard.find((e) => e.type === "block" && e.move === "shade");
		expect(block).toBeDefined();
		expect(hitsOf(guard)).toEqual([]);
		const turned = await called({ count: 1, brutes: 1 });
		const parry = play(turned, 420, (s, shade) => {
			const h = shade?.haunt;
			if (!shade || !h || h.charge <= 0) return NEUTRAL;
			const [me] = s.fighters;
			const off = Math.hypot(shade.x - me.pos.x, shade.z - me.pos.z);
			return makeInput(0, 0, off < 2.1 && off > 0.8 ? Button.Block : 0);
		});
		const met = parry.find((e) => e.type === "parry" && e.move === "shade");
		expect(met).toBeDefined();
		expect(shadesOf(parry, "reel").length).toBeGreaterThan(0);
		expect(hitsOf(parry).filter((e) => e.tick < (met as SimEvent).tick + 60)).toEqual([]);
	});

	it("...a blow puts it on its heels and the next puts it down, but a heavy one does it at once", async () => {
		const sim = await called({ count: 2, brutes: 2 });
		play(sim, 80);
		const crowd = sim.crowd as NonNullable<Sim["crowd"]>;
		const [one, two] = crowd.people.filter((p) => p.haunt && p.mood === "rush") as [Person, Person];
		expect(one.haunt?.kind).toBe("brute");
		const blow = (p: Person, hard: boolean) => crowd.strike({ x: p.x, y: 1.2, z: p.z }, 0.4, 1, 0, 6, 0, 0, hard);
		blow(one, false);
		expect(one.mood).toBe("rush");
		expect(one.haunt?.reel).toBeGreaterThan(0);
		// (What's still landing of the same flurry isn't the second one.)
		blow(one, false);
		expect(one.mood).toBe("rush");
		play(sim, Math.ceil(BRUTE.spared * 60) + 2);
		blow(one, false);
		expect(one.mood).toBe("fly");
		blow(two, true);
		expect(two.mood).toBe("fly");
	});

	it("the other kind keeps its distance and throws its fire at their head: ducked, it goes over", async () => {
		const sim = await called({ count: 1, slingers: 1 });
		const events = play(sim, 420);
		const [gather] = shadesOf(events, "gather");
		const [thrown] = shadesOf(events, "throw");
		expect(gather?.kind).toBe("slinger");
		expect((thrown as ShadeEvent).tick - (gather as ShadeEvent).tick).toBeGreaterThanOrEqual(52);
		const [hit] = hitsOf(events);
		expect(hit?.shade).toBe("slinger");
		const [me] = sim.fighters;
		const [d] = [(thrown as ShadeEvent).point].map((p) => Math.hypot(p.x - me.pos.x, p.z - me.pos.z));
		expect(d).toBeGreaterThan(SLINGER.from[0] - 1.5);
		const low = await called({ count: 1, slingers: 1 });
		let ducked = 0;
		const under = play(low, 420, (s) => {
			const b = s.crowd?.shades.bolts[0];
			const [f] = s.fighters;
			if (!b || Math.hypot(b.x - f.pos.x, b.z - f.pos.z) > 2.2 || ducked > 0) return NEUTRAL;
			ducked++;
			return makeInput(0, 0, Button.Dodge);
		});
		expect(ducked).toBe(1);
		expect(under.some((e) => e.type === "slip" && e.move === "shade")).toBe(true);
		const [first] = shadesOf(under, "throw");
		expect(hitsOf(under).filter((e) => e.tick < (first as ShadeEvent).tick + 100)).toEqual([]);
	});

	it("...and turned aside, it goes back at whoever threw it, and that's the end of them", async () => {
		const sim = await called({ count: 1, slingers: 1 });
		let sent = false;
		const events = play(sim, 420, (s) => {
			const b = s.crowd?.shades.bolts[0];
			const [f] = s.fighters;
			sent ||= b?.back === true;
			const off = b && !b.back ? Math.hypot(b.x - f.pos.x, b.z - f.pos.z) : 99;
			return makeInput(0, 0, off < 1.6 ? Button.Block : 0);
		});
		expect(events.some((e) => e.type === "parry" && e.move === "shade" && e.shade === "slinger")).toBe(true);
		expect(sent).toBe(true);
		const [down] = shadesOf(events, "hit");
		const them = events.find((e) => e.type === "hit" && e.move === "shade" && e.victim === 1);
		// (Unless whoever called it up was in the way.)
		if (!them) expect(down?.by).toBe(0);
		else expect((them as Hit).damage).toBeGreaterThan(0);
	});

	it("each one put down is worth something: the score, some style and a little of the super meter, twice over for two at a blow", async () => {
		const sim = await called({ count: 3 });
		const tally = new FightTally();
		tally.begin(0);
		play(sim, 80);
		const crowd = sim.crowd as NonNullable<Sim["crowd"]>;
		const up = crowd.people.filter((p) => p.haunt && p.mood === "rush");
		expect(up.length).toBe(3);
		const [me, them] = sim.fighters;
		const meter = me.super;
		const theirs = them.super;
		for (const p of up) if (p.mood === "rush") crowd.strike({ x: p.x, y: 1, z: p.z }, 0.2, 1, 0, 6, 0);
		sim.step([NEUTRAL, NEUTRAL]);
		const events = sim.drainEvents();
		expect(shadesOf(events, "hit").every((e) => e.by === 0)).toBe(true);
		expect(me.super - meter).toBeCloseTo(3 * SUPER.shade, 5);
		expect(them.super).toBeCloseTo(theirs, 5);
		const was = tally.score;
		tally.watch(events, sim.tick);
		expect(tally.score - was).toBeGreaterThanOrEqual(SCORE.shade * 5);
	});

	it("whoever called them up earns nothing by one that was in the way of a blow of their own", async () => {
		const sim = await called({ count: 3 });
		play(sim, 80);
		const crowd = sim.crowd as NonNullable<Sim["crowd"]>;
		const them = sim.fighters[1];
		const was = them.super;
		// (A blast of theirs: it takes whoever is there.)
		for (const p of crowd.people)
			if (p.haunt && p.mood === "rush") crowd.strike({ x: p.x, y: 1, z: p.z }, 0.2, 1, 0, 6);
		for (const p of crowd.people) if (p.haunt) p.doomedBy = 1;
		sim.step([NEUTRAL, NEUTRAL]);
		expect(shadesOf(sim.drainEvents(), "hit")).toHaveLength(3);
		expect(them.super).toBeCloseTo(was, 5);
	});

	it("the waves start with claws alone, and more of the others come as they go on", () => {
		expect(waveOf(1)).toMatchObject({ brutes: 0, slingers: 0 });
		expect(waveOf(2).slingers).toBe(1);
		expect(waveOf(3).brutes).toBe(1);
		for (let n = 1; n < 30; n++) {
			const w = waveOf(n);
			// (There are always claws among them.)
			expect(w.shades - w.brutes - w.slingers).toBeGreaterThanOrEqual(2);
			expect(waveOf(n + 1).brutes + waveOf(n + 1).slingers).toBeGreaterThanOrEqual(w.brutes + w.slingers);
		}
	});

	it("the AI answers them by its level", { timeout: WHOLE_ROUNDS }, async () => {
		// (The gentlest there is against the sharpest: they answer a fifth of them and a third. From easy to hard it's less
		// than what ten rounds of the one level can differ by.)
		const met = { gentle: 0, savage: 0 };
		const landed = { gentle: 0, savage: 0 };
		for (const level of ["gentle", "savage"] as const) {
			for (let seed = 1; seed <= 10; seed++) {
				const sim = await called({ count: 6, brutes: 1, slingers: 1, every: 400 }, seed);
				const ai = new FighterAI(seed, level, sim);
				for (let t = 0; t < 1500 && sim.winner === null; t++) {
					const [me, them] = sim.fighters;
					// (Only the shades are to be dealt with: whoever called them just stands there.)
					them.hp = them.def.maxHp;
					me.hp = me.def.maxHp;
					sim.step([ai.think(me, them, sim.props ?? undefined), NEUTRAL]);
					for (const e of sim.drainEvents()) {
						if (e.type === "hit" && e.move === "shade" && e.victim === 0) landed[level]++;
						if ((e.type === "parry" || e.type === "block" || e.type === "slip") && e.move === "shade") met[level]++;
					}
				}
			}
		}
		const share = (k: "gentle" | "savage") => met[k] / (met[k] + landed[k]);
		expect(share("savage")).toBeGreaterThan(share("gentle"));
		expect(met.savage).toBeGreaterThan(20);
	});

	it("without the rule, as in a movie, they give no warning and hurt nobody", async () => {
		// (Up as fast as ever, and none of it lands.)
		const arena = cityArena({ start: 1 });
		arena.crowd = 0;
		arena.shades = 8;
		const quiet = await Sim.create({ seed: 3, fighters: defaultPair(), arena });
		sims.push(quiet);
		const crowd = quiet.crowd as NonNullable<Sim["crowd"]>;
		const [me, them] = quiet.fighters;
		crowd.shades.summon(6, them.pos, me.pos.x - them.pos.x, me.pos.z - them.pos.z, 0);
		play(quiet, 40);
		crowd.shades.charge();
		const events = play(quiet, 400);
		expect(shadesOf(events, "swing").length).toBeGreaterThan(5);
		for (const e of shadesOf(events, "swing")) expect(e.lands).toBeLessThanOrEqual(17);
		expect(events.some((e) => e.type === "hit")).toBe(false);
	});
});
