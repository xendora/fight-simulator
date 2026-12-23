import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { heroes } from "../src/content/fighters";
import { CLASH, DUCK, FLOW, PARRY } from "../src/content/flow";
import { hasMove, MOVES, type MoveId, totalFrames } from "../src/content/moves";
import { stringsFor } from "../src/sim/ai/hands";
import { PARRY_TAP } from "../src/sim/combat";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** Trading blows: parries that open someone up for a moment, ducking, and strikes that meet (see PARRY, DUCK, CLASH). */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

async function duel(gap = 1.2): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

type Script = (t: number, sim: Sim) => InputFrame;
function play(sim: Sim, ticks: number, p0: Script, p1: Script, each?: (t: number) => void): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([p0(t, sim), p1(t, sim)]);
		events.push(...sim.drainEvents());
		each?.(t);
	}
	return events;
}
const nothing: Script = () => NEUTRAL;
/** Buttons pressed on these ticks (each for a tick), the stick let go. */
const taps =
	(at: Record<number, number>): Script =>
	(t) =>
		at[t] ? makeInput(0, 0, at[t] as number) : NEUTRAL;
/** Block held over these ticks. */
const block =
	(from: number, to: number): Script =>
	(t) =>
		t >= from && t < to ? makeInput(0, 0, Button.Block) : NEUTRAL;

/** Player 1 throws this strike now, player 2 doing what the script says. */
async function thrown(move: MoveId, them: Script, ticks = 60, gap = 1.1) {
	const sim = await duel(gap);
	setAction(sim.fighters[0], "attack", totalFrames(MOVES[move]), move);
	const events = play(sim, ticks, nothing, them);
	return { sim, events };
}

describe("parrying", () => {
	it("the heavier the blow turned aside, the longer it leaves them open", async () => {
		const open: Record<string, number> = {};
		for (const move of ["jab", "hook", "tigerPalm", "whirlwindKick"] as const) {
			const sim = await duel(1.1);
			const [me] = sim.fighters;
			setAction(me, "attack", totalFrames(MOVES[move]), move);
			const at = MOVES[move].startup - 2;
			play(sim, 40, nothing, block(at, at + 12), () => {
				if (me.action.kind === "deflected") open[move] = me.action.duration;
			});
		}
		expect(open.jab).toBeGreaterThanOrEqual(PARRY.open[0]);
		expect(open.hook).toBeGreaterThan(open.jab as number);
		expect(open.tigerPalm).toBeGreaterThan(open.hook as number);
		expect(open.whirlwindKick).toBe(PARRY.open[1]);
		// Never for long: a moment to strike into, not a free run at them.
		expect(open.whirlwindKick).toBeLessThanOrEqual(45);
	});

	it("the one who parried is free at once: a jab straight back catches them, before they can guard", async () => {
		// The jab lands on tick 5 or 6; it's turned, and a quarter of a second later (as someone reacting to it) they jab.
		const { events } = await thrown("jab", (t) =>
			t >= 3 && t < 10 ? makeInput(0, 0, Button.Block) : t === 20 ? makeInput(0, 0, Button.Punch) : NEUTRAL,
		);
		expect(of(events, "parry")).toHaveLength(1);
		const back = of(events, "hit");
		expect(back.map((h) => [h.attacker, h.move])).toEqual([[1, "jab"]]);
		expect(back[0]?.counter).toBe(true);
	});

	it("but left a moment longer, they have a guard up, and can parry what comes back", async () => {
		const sim = await duel(1.1);
		const [me] = sim.fighters;
		let guardFrom = 999;
		const events = play(
			sim,
			70,
			(t) => {
				if (t === 0) return makeInput(0, 0, Button.Punch);
				const a = me.action;
				// A guard as soon as it can be had, and held.
				if (a.kind === "deflected" && a.frame >= Math.round(a.duration * PARRY.guardFrom))
					guardFrom = Math.min(guardFrom, t);
				return t >= guardFrom ? makeInput(0, 0, Button.Block) : NEUTRAL;
			},
			(t) =>
				t >= 3 && t < 10 ? makeInput(0, 0, Button.Block) : t === guardFrom ? makeInput(0, 0, Button.Punch) : NEUTRAL,
		);
		expect(of(events, "parry").map((e) => e.victim)).toEqual([1, 0]);
		expect(of(events, "hit")).toHaveLength(0);
	});

	it("takes a press: Block held on through a blocked blow only blocks the next", async () => {
		const sim = await duel(1.1);
		const events = play(sim, 120, taps({ 20: Button.Punch, 60: Button.Punch, 75: Button.Punch }), block(0, 120));
		expect(of(events, "block").length).toBeGreaterThanOrEqual(3);
		expect(of(events, "parry")).toHaveLength(0);
	});

	it("and letting go of a guard after blocking isn't a missed parry", async () => {
		const sim = await duel(1.1);
		const [, them] = sim.fighters;
		let blocked = -1;
		const events = play(
			sim,
			70,
			taps({ 20: Button.Punch }),
			(t) => {
				// Let go a few ticks after coming out of the blow.
				if (blocked < 0 && them.action.kind === "blockstun") blocked = t;
				return blocked < 0 || t < blocked + MOVES.jab.blockstun + 6 ? makeInput(0, 0, Button.Block) : NEUTRAL;
			},
			undefined,
		);
		expect(of(events, "block")).toHaveLength(1);
		expect(of(events, "parryWhiff")).toHaveLength(0);
		expect(MOVES.jab.blockstun + 6).toBeLessThan(MOVES.jab.blockstun + PARRY_TAP);
	});
});

describe("parrying from behind a guard", () => {
	/** Every string anyone has on the ground, of two blows or more. */
	const strings = heroes().flatMap((h) =>
		stringsFor(h.moveset)
			.ground.filter((p) => p.moves.length >= 2)
			.map((p) => ({ hero: h, inputs: p.inputs.split(" ") })),
	);

	/**
	 * Player 1 plays a string as fast as it goes into someone whose Block is held on ticks `held` says yes to (told
	 * how long since the first blow was blocked: null before that). When each blow came, from the first; and which
	 * was parried (0: none).
	 */
	async function into({ hero, inputs }: (typeof strings)[number], held: (since: number | null) => boolean) {
		const arena = testArena();
		arena.spawns = [
			{ x: -0.65, y: 0, z: 0 },
			{ x: 0.65, y: 0, z: 0 },
		];
		const all = heroes();
		const sim = await Sim.create({ arena, fighters: [hero, hero === all[0] ? all[1] : all[0]] });
		const [me, them] = sim.fighters;
		const guard = makeInput(0, 0, Button.Block);
		for (let t = 0; t < 20; t++) sim.step([NEUTRAL, guard]);
		sim.drainEvents();
		const came: number[] = [];
		let parried = 0;
		let next = 0;
		let press = 0;
		for (let t = 0; t < 160 && parried === 0; t++) {
			const token = inputs[next];
			let mine = NEUTRAL;
			if (token !== undefined && (next === 0 || me.action.kind === "attack")) {
				const way = token.startsWith("→") ? 1 : token.startsWith("←") ? -1 : 0;
				const d = Math.hypot(them.pos.x - me.pos.x, them.pos.z - me.pos.z);
				const [x, z] = [(way * (them.pos.x - me.pos.x)) / d, (way * (them.pos.z - me.pos.z)) / d];
				mine = makeInput(x, z, press++ % 2 === 0 ? (token.endsWith("P") ? Button.Punch : Button.Kick) : 0);
			}
			sim.step([mine, held(came[0] === undefined ? null : t - came[0]) ? guard : NEUTRAL]);
			for (const e of sim.drainEvents()) {
				if (e.type === "attack" && e.who === 0) {
					next++;
					press = 0;
				} else if ((e.type === "hit" || e.type === "block") && e.attacker === 0) came.push(t);
				else if (e.type === "parry") parried = came.length + 1;
			}
		}
		sim.dispose();
		return { after: came.map((t) => t - (came[0] ?? 0)), parried };
	}

	it("one press of Block, in time and held on, parries the second blow of any string", async () => {
		for (const s of strings) {
			const second = (await into(s, () => true)).after[1] as number;
			for (const ahead of [1, 4, 7]) {
				const { parried } = await into(s, (t) => t === null || t >= second - ahead || (t < 2 && second - ahead > 3));
				expect(parried, `${s.hero.name} ${s.inputs.join(" ")}, ${ahead} ticks ahead`).toBe(2);
			}
		}
	});

	it("but tapping away at it seldom does, whatever the rhythm", async () => {
		// (Holding Block for the first blow, then tapping it for two ticks in every so many. It was nearly every string.)
		for (const every of [3, 4, 6, 8, 10, 12]) {
			let parried = 0;
			let tried = 0;
			for (const [n, s] of strings.entries()) {
				const phase = Math.round(((n % 3) * every) / 3);
				if ((await into(s, (t) => t === null || (t + phase) % every < 2)).parried > 0) parried++;
				tried++;
			}
			expect(parried / tried, `a tap every ${every} ticks`).toBeLessThan(0.45);
		}
	});
});

describe("parrying out of the middle of a string", () => {
	/** Player 1 plays jab, cross, hook, uppercut as fast as it goes; player 2 taps Block so many ticks after each of these blows (by number). */
	async function string(tries: Record<number, number>) {
		const sim = await duel(1.1);
		const [me, them] = sim.fighters;
		let blows = 0;
		let since = 0;
		// (The string, and no more: not once it's been turned aside, nor after its last blow.)
		let over = false;
		const events = play(
			sim,
			130,
			(t) => {
				over ||= me.action.kind === "deflected" || me.action.move === "uppercut";
				return t % 4 === 0 && !over ? makeInput(0, 0, Button.Punch) : NEUTRAL;
			},
			() => {
				if (them.comboHits !== blows) {
					blows = them.comboHits;
					since = 0;
				}
				since++;
				return blows > 0 && tries[blows] === since ? makeInput(0, 0, Button.Block) : NEUTRAL;
			},
		);
		return { sim, events };
	}

	it("Block, timed to meet the next blow, turns it aside and ends the string", async () => {
		// (The cross comes some nine ticks after the jab.)
		const { events } = await string({ 1: 6 });
		expect(of(events, "hit").map((h) => h.move)).toEqual(["jab"]);
		const turned = of(events, "parry");
		expect(turned).toHaveLength(1);
		expect(turned[0]).toMatchObject({ victim: 1, move: "cross", reeling: true });
		// (That press is spent: it's no guard put up again, and let go of too soon, once they're free.)
		expect(events.some((e) => e.type === "parryWhiff")).toBe(false);
	});

	it("pressed too soon it runs out before the blow comes, and there's only one try a combo", async () => {
		const early = await string({ 1: 1 });
		expect(of(early.events, "parry")).toHaveLength(0);
		expect(of(early.events, "hit").map((h) => h.move)).toEqual(["jab", "cross", "hook", "uppercut"]);
		// A second try, well timed, at the hook: nothing doing.
		const again = await string({ 1: 1, 2: 7 });
		expect(of(again.events, "parry")).toHaveLength(0);
		expect(of(again.events, "hit")).toHaveLength(4);
		// The same press, as the first try of the combo, turns the hook.
		const second = await string({ 2: 7 });
		expect(of(second.events, "hit").map((h) => h.move)).toEqual(["jab", "cross"]);
		expect(of(second.events, "parry")).toHaveLength(1);
	});

	it("the next combo is a new chance", async () => {
		const sim = await duel(1.1);
		const [, them] = sim.fighters;
		them.turnTried = true;
		play(sim, 2, nothing, nothing);
		expect(them.turnTried).toBe(false);
	});
});

describe("ducking", () => {
	const duckNow = taps({ 0: Button.Dodge });

	it("Dodge with the stick let go ducks where they stand; with a direction it dodges, as ever", async () => {
		const sim = await duel(3);
		const [, them] = sim.fighters;
		const from = them.pos.x;
		const events = play(sim, DUCK.frames + 2, nothing, duckNow);
		expect(of(events, "dodge")).toEqual([expect.objectContaining({ who: 1, duck: true })]);
		expect(Math.abs(them.pos.x - from)).toBeLessThan(0.05);
		expect(them.action.kind).toBe("free");
		const away = play(sim, 10, nothing, (t) => (t === 0 ? makeInput(1, 0, Button.Dodge) : NEUTRAL));
		expect(of(away, "dodge")[0]?.duck).toBeUndefined();
		expect(them.pos.x - from).toBeGreaterThan(1);
	});

	/** Does this strike go over someone who ducks to be down as it comes? */
	const over = async (move: MoveId) => {
		const at = Math.max(0, MOVES[move].startup - 5);
		const { events } = await thrown(move, taps({ [at]: Button.Dodge }));
		return { slips: of(events, "slip").length, hits: of(events, "hit").length, counter: of(events, "hit")[0]?.counter };
	};

	it("goes under punches and high kicks", async () => {
		for (const move of ["jab", "cross", "hook", "roundhouse", "tigerPalm", "spinHookKick", "stoneBrow"] as const) {
			expect(await over(move), move).toMatchObject({ slips: 1, hits: 0 });
		}
	});

	it("but not a strike to the body, a sweep, a knee or an overhead coming down: those catch them, and it's a counter", async () => {
		for (const move of ["frontKick", "lowKick", "sweep", "sideKick", "risingKnee", "axeKick", "hammerFist"] as const) {
			expect(await over(move), move).toMatchObject({ hits: 1, counter: true });
		}
	});

	it("nor a grab", async () => {
		const sim = await duel(1.1);
		const events = play(sim, 30, taps({ 0: Button.Grab }), taps({ 4: Button.Dodge }));
		expect(of(events, "grabbed")).toHaveLength(1);
	});

	it("a strike comes straight up out of it", async () => {
		const sim = await duel(1.1);
		const events = play(sim, 30, nothing, taps({ 0: Button.Dodge, 4: Button.Punch }));
		const duck = of(events, "dodge")[0]?.tick ?? 0;
		const strike = of(events, "attack")[0]?.tick ?? 999;
		expect(strike - duck).toBeGreaterThanOrEqual(DUCK.strikeFrom);
		expect(strike - duck).toBeLessThan(DUCK.strikeFrom + 4);
		expect(of(events, "hit")).toHaveLength(1);
	});
});

describe("strikes that meet", () => {
	/** Both throw a strike, player 2's so many ticks after player 1's. */
	async function both(one: MoveId, two: MoveId, later: number, gap = 1.1) {
		const sim = await duel(gap);
		const [a, b] = sim.fighters;
		setAction(a, "attack", totalFrames(MOVES[one]), one);
		const answer = () => setAction(b, "attack", totalFrames(MOVES[two]), two);
		if (later === 0) answer();
		const events = play(sim, 50, nothing, nothing, (t) => {
			if (t === later - 1) answer();
		});
		return { sim, events };
	}

	it("thrown together, neither lands: both are stopped, knocked back and free to carry on", async () => {
		const sim = await duel(1.1);
		const [a, b] = sim.fighters;
		const apart = b.pos.x - a.pos.x;
		const press = taps({ 0: Button.Punch });
		let met = -1;
		const events = play(sim, 40, press, press, (t) => {
			if (met < 0 && a.action.clashed) {
				met = t;
				expect(a.hitStop).toBe(b.hitStop);
				expect(a.hitStop).toBeGreaterThanOrEqual(CLASH.stop[0]);
			}
		});
		expect(of(events, "clash")).toEqual([expect.objectContaining({ moves: ["jab", "jab"] })]);
		expect(of(events, "hit")).toHaveLength(0);
		expect(a.hp).toBe(a.def.maxHp);
		expect(b.hp).toBe(b.def.maxHp);
		expect(b.pos.x - a.pos.x).toBeGreaterThan(apart - 0.2);
		expect([a.action.kind, b.action.kind]).toEqual(["free", "free"]);
	});

	it("both pressing their strings on, it goes blow for blow", async () => {
		const sim = await duel(1.1);
		const mash: Script = (t) => (t % 4 === 0 && t < 70 ? makeInput(0, 0, Button.Punch) : NEUTRAL);
		const events = play(sim, 110, mash, mash);
		const met = of(events, "clash").map((e) => e.moves[0]);
		expect(met.slice(0, 3)).toEqual(["jab", "cross", "hook"]);
	});

	it("a little apart they still meet; further apart, the first one there lands, on someone mid-swing", async () => {
		const close = await both("jab", "jab", CLASH.window);
		expect(of(close.events, "clash")).toHaveLength(1);
		const late = await both("jab", "jab", CLASH.window + 1);
		expect(of(late.events, "clash")).toHaveLength(0);
		expect(of(late.events, "hit")[0]).toMatchObject({ attacker: 0, counter: true });
	});

	it("much the heavier of two goes through the other", async () => {
		// (The whirlwind is thrown first, to get there as the jab does.)
		const { events } = await both("whirlwindKick", "jab", MOVES.whirlwindKick.startup - MOVES.jab.startup);
		expect(of(events, "clash")).toHaveLength(0);
		expect(of(events, "hit").some((h) => h.attacker === 0 && h.move === "whirlwindKick")).toBe(true);
	});

	it("two heavy ones stop dead on each other, longer than two light", async () => {
		const heavy = await both("whirlwindKick", "spinHookKick", 0);
		const light = await both("jab", "jab", 0);
		const [h] = of(heavy.events, "clash");
		const [l] = of(light.events, "clash");
		expect(h?.strength ?? 0).toBeGreaterThan(0.85);
		expect(l?.strength ?? 1).toBeLessThan(0.5);
	});

	it("a punch and a low kick pass each other, and a flurry can't be met", async () => {
		const high = await both("jab", "lowKick", 0);
		expect(of(high.events, "clash")).toHaveLength(0);
		const flurry = await both("mantisFlurry", "jab", 1);
		expect(of(flurry.events, "clash")).toHaveLength(0);
	});

	it("everyone has something to duck and something to catch a ducker with", () => {
		for (const set of ["kestrel", "basalt", "vesper"] as const) {
			const mine = Object.values(MOVES).filter((m) => hasMove(set, m.id) && !m.air && !m.downed);
			const high = mine.filter((m) => Math.min(m.hitbox.at[1], (m.hitbox.to ?? m.hitbox.at)[1]) >= DUCK.under);
			expect(high.length).toBeGreaterThan(5);
			expect(mine.length - high.length).toBeGreaterThan(5);
		}
		// (And a light string still has to be pressed no faster than before.)
		expect(FLOW.stringFor).toBeGreaterThan(10);
	});
});
