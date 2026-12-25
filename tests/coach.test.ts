import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { cityArena, startFor } from "../src/content/city";
import { adviceOn, CAUSES, type CauseId, mostly } from "../src/content/coach";
import { type FighterDef, heroes } from "../src/content/fighters";
import { MOVES, type MoveId, totalFrames } from "../src/content/moves";
import { CHARGE } from "../src/content/power";
import { takeUp } from "../src/input/inHand";
import { keyFor, withKeys } from "../src/input/keyboard";
import { MATCH } from "../src/match";
import { beatenBy, Coach, type Opened } from "../src/progress/coach";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { SimEvent } from "../src/sim/events";
import { type FighterState, setAction } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { WHOLE_ROUNDS } from "./support/limits";

/** What a player who has lost is told beat them (see `Coach`, and CAUSES in src/content/coach.ts). */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
	takeUp("keyboard");
});

/** What one of the two does: `t` ticks in, given themselves and the other. */
type Script = (t: number, self: FighterState, other: FighterState) => InputFrame;

const press = (buttons: number, x = 0) => makeInput(x, 0, buttons);
const nothing: Script = () => NEUTRAL;
/** Buttons pressed on these ticks, each for a tick, with the stick let go. */
const taps =
	(at: Record<number, number>): Script =>
	(t) =>
		press(at[t] ?? 0);
/** Buttons held over these ticks. */
const held =
	(buttons: number, from: number, to = 999): Script =>
	(t) =>
		press(t >= from && t < to ? buttons : 0);
/** These strikes, each thrown on its tick, however it's done in a fight. */
const strikes =
	(at: Record<number, MoveId>): Script =>
	(t, self) => {
		const move = at[t];
		if (move) setAction(self, "attack", totalFrames(MOVES[move]), move);
		return NEUTRAL;
	};
/** Player 1 dashes in: the stick at them, and Dodge tapped. */
const dashIn: Script = (t) => press(t < 4 ? Button.Dodge : 0, t < 4 ? 1 : 0);
/** Player 2 sweeps their feet from under them, and strikes them as they lie there. */
const downAndAgain: Script = (t, self, other) => {
	if (other.action.kind !== "knockdown") return strikes({ 0: "sweep" })(t, self, other);
	const off = other.pos.x - self.pos.x;
	return Math.abs(off) > 1.4 ? makeInput(Math.sign(off), 0, 0) : press(t % 4 === 0 ? Button.Punch : 0);
};

/** What this did to player 1: a blow's damage, or what the combo paid on top. */
const costOf = (e: SimEvent) =>
	e.type === "hit" && e.victim === 0 ? e.damage : e.type === "comboEnd" && e.victim === 0 ? e.bonus : 0;

/**
 * Player 1 (whose round it is) and player 2, each by a script, in the open. The coach is given it as the app gives it:
 * shown the two of them before every tick, and told what happened a frame's worth of ticks at a time.
 */
async function fight(me: Script, them: Script, { gap = 1.1, ticks = 90, frame = 3 } = {}) {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const sim = await Sim.create({ arena });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	const coach = new Coach();
	const hits: Extract<SimEvent, { type: "hit" }>[] = [];
	let taken = 0;
	const [p, q] = sim.fighters;
	for (let t = 0; t < ticks; t++) {
		const inputs: [InputFrame, InputFrame] = [me(t, p, q), them(t, q, p)];
		coach.look(sim.tick, sim.fighters);
		sim.step(inputs);
		if (t % frame < frame - 1 && t < ticks - 1) continue;
		const events = sim.drainEvents();
		coach.watch(events);
		for (const e of events) {
			if (e.type === "hit" && e.victim === 0) hits.push(e);
			taken += costOf(e);
		}
	}
	return { report: coach.report(), hits, taken };
}

/** Everything they can be caught at: how it comes about, and what's said of it. */
const CAUGHT: Record<string, { cause: CauseId; me: Script; them: Script; gap?: number; says: string }> = {
	"stood there with no guard up": {
		cause: "open",
		me: nothing,
		them: taps({ 0: Button.Punch }),
		says: "Hit with no guard up once. Hold L when they come at you.",
	},
	"tapped Block, and it was gone again as the blow came": {
		cause: "dropped",
		me: taps({ 0: Button.Block }),
		them: taps({ 3: Button.Punch }),
		says: "Let go of your guard too soon once. Hold L till they've finished.",
	},
	"had blocked one, and let go before the next": {
		cause: "dropped",
		me: held(Button.Block, 0, 20),
		them: taps({ 5: Button.Punch, 24: Button.Punch }),
		says: "Let go of your guard too soon once. Hold L till they've finished.",
	},
	"ducked under a kick at the shins": {
		cause: "ducking",
		me: taps({ 0: Button.Dodge }),
		them: strikes({ 0: "sweep" }),
		says: "Caught ducking once. Only high blows go over you: hold L instead.",
	},
	"had a punch parried, and one thrown straight back": {
		cause: "parried",
		me: strikes({ 0: "jab" }),
		them: (t) => press(t >= 3 && t < 10 ? Button.Block : t === 20 ? Button.Punch : 0),
		says: "Your punch was parried once. Stop a blow sooner, and hold L.",
	},
	"were winding up a kick as theirs came in": {
		cause: "windup",
		me: held(Button.Kick, 0, 30),
		them: taps({ 4: Button.Punch }),
		says: "Hit while winding up your own kick once. Take theirs on L first, then hit back.",
	},
	"were getting their foot back from a kick that was blocked": {
		cause: "after",
		me: strikes({ 0: "whirlwindKick" }),
		them: (t) => press(t < 40 ? Button.Block : t % 4 === 0 ? Button.Punch : 0),
		says: "Caught after your own kick once. Push away and press Shift as it ends.",
	},
	"went on with a string that had been blocked": {
		cause: "after",
		me: strikes({ 12: "jab", 27: "axeKick" }),
		them: (t) => press(t < 26 ? Button.Block : t === 28 ? Button.Punch : 0),
		says: "Caught after your own kick once. Push away and press Shift as it ends.",
	},
	"reached for a grab as a blow came": {
		cause: "reaching",
		me: taps({ 0: Button.Grab }),
		them: taps({ 0: Button.Punch }),
		says: "Hit while reaching for a grab once. A blow beats a grab: keep I for when they're guarding.",
	},
	"held a guard up under a kick charged all the way": {
		cause: "through",
		me: held(Button.Block, 0),
		them: held(Button.Kick, 0, MOVES.frontKick.startup + CHARGE.max + 4),
		says: "Hit once by what no guard stops. At a stomp, a pounce or a big wind-up, push away and press Shift.",
	},
	"held a guard up under a stomp": {
		cause: "through",
		me: held(Button.Block, 0),
		them: (t) => (t < 24 ? press(Button.Jump) : t === 45 ? press(Button.Dodge) : makeInput(-0.3, 0, 0)),
		gap: 1.6,
		says: "Hit once by what no guard stops. At a stomp, a pounce or a big wind-up, push away and press Shift.",
	},
	"held a guard up as someone pounced": {
		cause: "through",
		me: held(Button.Block, 0),
		them: (t) => (t === 0 ? press(Button.Grab, -1) : NEUTRAL),
		gap: 4,
		says: "Hit once by what no guard stops. At a stomp, a pounce or a big wind-up, push away and press Shift.",
	},
	"held a guard up under one blow after another till it gave": {
		cause: "worn",
		me: held(Button.Block, 0),
		them: (t, self, other) =>
			other.pos.x < self.pos.x - 1.3 && self.action.kind === "free"
				? makeInput(-1, 0, 0)
				: strikes({ 0: "axeKick", 28: "axeKick", 56: "axeKick" })(t, self, other),
		says: "Your guard was worn through once. Once the GUARD bar turns orange, push away and press Shift.",
	},
	"held a guard up, and were grabbed": {
		cause: "grabbed",
		me: held(Button.Block, 0),
		them: taps({ 0: Button.Grab, 40: Button.Punch }),
		says: "Grabbed once. A guard won't stop it: tap I the moment they have you.",
	},
	"dashed in onto a kick": {
		cause: "dashing",
		me: dashIn,
		them: taps({ 4: Button.Kick }),
		gap: 5.5,
		says: "Dashed onto a blow once. Press L on the way in: your guard comes straight up.",
	},
};

/** A line as it's read: its keys as they're set, without their boxes. */
const said = (o: Opened) => {
	const { what, answer } = adviceOn(o);
	return `${what} ${withKeys(answer).replace(/<[^>]+>/g, "")}`;
};

describe("what beat them", () => {
	it.each(Object.entries(CAUGHT))("they %s", async (_how, { cause, me, them, gap, says }) => {
		const { report, hits, taken } = await fight(me, them, { gap });
		expect(hits.length).toBeGreaterThan(0);
		expect(report.map((o) => [o.cause, o.times])).toEqual([[cause, 1]]);
		expect(said(report[0] as Opened)).toBe(says);
		// (All of it is put down to that, whatever came after.)
		expect(report[0]?.damage).toBe(taken);
	});

	it("every reason there is comes up in one of those, or lying there", () => {
		expect(new Set([...Object.values(CAUGHT).map((c) => c.cause), "down"])).toEqual(new Set(Object.keys(CAUSES)));
	});

	it("thrown down with no guard up, and struck again lying there: two reasons, each with its own cost", async () => {
		const { report, hits } = await fight(nothing, downAndAgain, { ticks: 75 });
		expect(hits.map((h) => h.move)).toEqual(["sweep", "gavel"]);
		const [sweep, gavel] = hits.map((h) => h.damage);
		expect(report.map((o) => [o.cause, o.times, o.damage])).toEqual([
			["down", 1, gavel],
			["open", 1, sweep],
		]);
		expect(said(report[0] as Opened)).toBe(
			"Hit again before you were up once. Press Shift as you're sent flying: you flip or roll out of it.",
		);
	});

	it("nothing's said where there's no one answer: hit as a dodge ends, or in the air", async () => {
		const dodged = await fight((t) => (t < 3 ? press(Button.Dodge, 1) : NEUTRAL), taps({ 14: Button.Punch }), {
			gap: 1.4,
		});
		expect(dodged.hits).toHaveLength(1);
		expect(dodged.report).toEqual([]);
		const up = await fight(taps({ 0: Button.Jump }), strikes({ 6: "uppercut" }));
		expect(up.hits.length).toBeGreaterThan(0);
		expect(up.report).toEqual([]);
	});

	it("a grab broken out of cost them nothing, and there was no guard to let go of after it", async () => {
		const grab = taps({ 0: Button.Grab });
		const free = await fight(taps({ 14: Button.Grab }), grab);
		expect(free.report).toEqual([]);
		const then = await fight(taps({ 14: Button.Grab }), taps({ 0: Button.Grab, 40: Button.Punch }));
		expect(then.report.map((o) => o.cause)).toEqual(["open"]);
	});

	it("comes out the same however many ticks go by in a frame", async () => {
		const { me, them } = CAUGHT["were getting their foot back from a kick that was blocked"] as {
			me: Script;
			them: Script;
		};
		const [one, many] = [await fight(me, them, { frame: 1 }), await fight(me, them, { frame: 15 })];
		expect(many.report).toEqual(one.report);
	});

	it("a match's rounds are taken together, the reason that cost the most first", () => {
		const o = (cause: CauseId, times: number, damage: number, more: Partial<Opened> = {}): Opened => ({
			cause,
			times,
			damage,
			punches: 0,
			kicks: 0,
			by: { jab: times },
			...more,
		});
		const all = beatenBy([
			[o("open", 3, 500), o("after", 1, 100, { punches: 1 })],
			[o("after", 3, 450, { kicks: 3, by: { hook: 2, sweep: 1 } })],
			[],
		]);
		expect(all.map((a) => [a.cause, a.times, a.damage])).toEqual([
			["after", 4, 550],
			["open", 3, 500],
		]);
		// (Punches and kicks both: it's a blow. And what did it is named only if it did most of it.)
		expect(adviceOn(all[0] as Opened).what).toBe("Caught after your own blow 4 times.");
		expect(mostly(all[0] as Opened)).toBeNull();
		expect(mostly(all[1] as Opened)).toBe("a Jab");
		expect(mostly(o("grabbed", 3, 90, { by: { grab: 3 } }))).toBeNull();
		expect(beatenBy([])).toEqual([]);
	});

	it("says it in what's in their hands", () => {
		const o: Opened = { cause: "open", times: 2, damage: 100, punches: 0, kicks: 0, by: { jab: 2 } };
		expect(said(o)).toBe("Hit with no guard up twice. Hold L when they come at you.");
		takeUp("xbox");
		expect(withKeys(adviceOn(o).answer)).toBe(`Hold <kbd>${keyFor("Block")}</kbd> when they come at you.`);
		expect(keyFor("Block")).toContain("<svg");
	});

	it(
		"every round lost between two of the AI is put down to something, and most of what it cost them",
		async () => {
			let lost = 0;
			let cost = 0;
			let named = 0;
			for (let seed = 1; lost < 8; seed++) {
				const all = heroes();
				const sim = await Sim.create({
					seed,
					fighters: [all[seed % all.length] as FighterDef, all[(seed + 1) % all.length] as FighterDef],
					arena: cityArena({ start: startFor(seed) }),
					rules: { timeLimit: MATCH.roundSeconds * 60, damageScale: MATCH.damage },
				});
				const [p, q] = sim.fighters;
				const player = new FighterAI(seed * 7 + 1, "normal", sim);
				const foe = new FighterAI(seed * 13 + 5, "hard", sim);
				const coach = new Coach();
				let taken = 0;
				while (sim.winner === null && !sim.timeUp) {
					const props = sim.props ?? undefined;
					coach.look(sim.tick, sim.fighters);
					sim.step([player.think(p, q, props), foe.think(q, p, props)]);
					const events = sim.drainEvents();
					coach.watch(events);
					for (const e of events) taken += costOf(e);
				}
				const beaten = sim.winner === 1;
				sim.dispose();
				if (!beaten) continue;
				lost++;
				cost += taken;
				const report = coach.report();
				expect(report.length, `seed ${seed}`).toBeGreaterThan(0);
				for (const o of report) {
					named += o.damage;
					// (Nothing left to fill in, and it names a key.)
					expect(said(o)).not.toMatch(/[{}]|undefined/);
					expect(withKeys(adviceOn(o).answer)).toContain("<kbd>");
				}
			}
			expect(named / cost).toBeGreaterThan(0.6);
		},
		WHOLE_ROUNDS,
	);
});
