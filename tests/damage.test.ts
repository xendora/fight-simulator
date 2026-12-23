import { afterEach, describe, expect, it } from "vitest";
import { testArena } from "../src/content/arena";
import { DAMAGE, units } from "../src/content/damage";
import { type FighterDef, heroes } from "../src/content/fighters";
import { CLINCH, DRIVE, FINISHES, OWN_FINISH, VICE } from "../src/content/grabs";
import { type ComboPath, comboPaths, comboPays, MOVES, MOVESETS, startersOf } from "../src/content/moves";
import { MATCH } from "../src/match";
import type { SimEvent } from "../src/sim/events";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { play, stage } from "./support/strings";

/** Damage in units of X: one knob, a combo bonus, a cap, and a 1×–2× charge. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/** Player 1 (Kestrel, unless someone else is asked for) and somebody else, `gap` metres apart. */
async function duel(me: FighterDef = heroes()[0], gap = 1.2): Promise<Sim> {
	const arena = testArena();
	arena.spawns = [
		{ x: -gap / 2, y: 0, z: 0 },
		{ x: gap / 2, y: 0, z: 0 },
	];
	const [kestrel, basalt] = heroes();
	const sim = await Sim.create({ arena, fighters: [me, me === kestrel ? basalt : kestrel] });
	sims.push(sim);
	for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
	sim.drainEvents();
	return sim;
}

function run(sim: Sim, ticks: number, p1: (t: number) => number): SimEvent[] {
	const events: SimEvent[] = [];
	for (let t = 0; t < ticks; t++) {
		sim.step([makeInput(0, 0, p1(t)), NEUTRAL]);
		events.push(...sim.drainEvents());
	}
	return events;
}

const of = <T extends SimEvent["type"]>(events: SimEvent[], type: T) =>
	events.filter((e): e is Extract<SimEvent, { type: T }> => e.type === type);

describe("damage in units of X", () => {
	it("every move's damage is a multiple of X; a jab is one X", () => {
		expect(MOVES.jab.damage).toBe(1);
		expect(units(1)).toBe(DAMAGE.unit);
		for (const m of Object.values(MOVES)) {
			expect(m.damage).toBeGreaterThan(0);
			expect(m.damage).toBeLessThanOrEqual(DAMAGE.heaviest);
		}
		expect(FINISHES.throw.damage).toBe(2);
		expect(FINISHES.takedown.damage).toBe(2.5);
	});

	it("the floor strikes, the clinch and Wall Drive are worth what they say", () => {
		expect([MOVES.gavel.damage, MOVES.pestle.damage, MOVES.hailfall.damage]).toEqual([2, 1.5, 0.5]);
		expect([FINISHES.headbutt.damage, FINISHES.knees.damage, DRIVE.damage, DRIVE.tackle]).toEqual([1.25, 0.6, 1, 1.5]);
		expect([FINISHES.vice.damage, FINISHES.farewell.damage]).toEqual([1, 1.25]);
		for (const n of [FINISHES.headbutt.damage, ...Object.values(OWN_FINISH).map((k) => FINISHES[k].damage)]) {
			expect(n).toBeGreaterThan(0);
			expect(n).toBeLessThanOrEqual(DAMAGE.heaviest);
		}
		for (const n of [DRIVE.damage, DRIVE.tackle]) {
			expect(n).toBeGreaterThan(0);
			expect(n).toBeLessThanOrEqual(DAMAGE.heaviest);
		}
		expect([CLINCH.knees.length, VICE.squeezes.length, MOVES.hailfall.hits]).toEqual([3, 2, 3]);
	});

	it("a single hit is just its damage: no combo, no bonus", async () => {
		const sim = await duel();
		const [, b] = sim.fighters;
		const events = run(sim, 60, (t) => (t === 0 ? Button.Punch : 0));
		expect(of(events, "comboEnd")).toHaveLength(0);
		expect(b.def.maxHp - b.hp).toBe(units(MOVES.jab.damage));
	});

	/** Player 1 plays each of these strings (by its buttons) with a breath between; the damage each blow does. */
	async function landed(strings: readonly (readonly number[])[]): Promise<{ move: string; damage: number }[]> {
		const sim = await duel();
		const [me, them] = sim.fighters;
		const out: { move: string; damage: number }[] = [];
		for (const buttons of strings) {
			them.pos.x = me.pos.x + 1.2;
			them.hp = them.def.maxHp;
			const events = run(sim, 100, (t) => (t % 12 === 0 ? (buttons[t / 12] ?? 0) : 0));
			for (const h of of(events, "hit")) out.push({ move: h.move, damage: h.damage });
		}
		return out;
	}

	it("the same strike over and over loses its force, down to a floor; any other does all of its own", async () => {
		const { memory, each, least } = DAMAGE.stale;
		const P = Button.Punch;
		const K = Button.Kick;
		const same = await landed([[P], [P], [P], [P], [P], [P], [K], [P]]);
		expect(same.map((h) => h.move)).toEqual(["jab", "jab", "jab", "jab", "jab", "jab", "frontKick", "jab"]);
		const jab = (before: number) => Math.round(units(MOVES.jab.damage) * Math.max(least, 1 - each * before));
		expect(same.map((h) => h.damage)).toEqual([
			...[0, 1, 2, 3, 4, 5].map(jab),
			units(MOVES.frontKick.damage),
			// (A change of strike in between doesn't make it new.)
			jab(6),
		]);
		expect(jab(5)).toBe(units(MOVES.jab.damage) * least);
		// Once it's out of the last few, it's as good as new.
		const others = Array.from({ length: memory }, () => [K]);
		const forgotten = await landed([[P], ...others, [P]]);
		expect(forgotten.at(-1)).toEqual({ move: "jab", damage: units(MOVES.jab.damage) });
	});

	it("a strike that lands several times is one strike for that", async () => {
		const rush = async () => {
			const sim = await duel();
			const [me, them] = sim.fighters;
			const hits: number[][] = [];
			for (let n = 0; n < 2; n++) {
				them.pos.x = me.pos.x + 1.2;
				them.hp = them.def.maxHp;
				const events: SimEvent[] = [];
				for (let t = 0; t < 110; t++) {
					sim.step([makeInput(1, 0, t === 0 || t === 12 ? Button.Punch : 0), NEUTRAL]);
					events.push(...sim.drainEvents());
				}
				hits.push(
					of(events, "hit")
						.filter((h) => h.move === "mantisFlurry")
						.map((h) => h.damage),
				);
			}
			return hits;
		};
		const [first, second] = await rush();
		const once = units(MOVES.mantisFlurry.damage);
		expect(first).toEqual(Array(MOVES.mantisFlurry.hits).fill(once));
		expect(second).toEqual(Array(MOVES.mantisFlurry.hits).fill(Math.round(once * (1 - DAMAGE.stale.each))));
	});

	it("a two-hit combo pays its bonus when it ends", async () => {
		const sim = await duel();
		const [, b] = sim.fighters;
		const events = run(sim, 90, (t) => (t === 0 || t === 10 ? Button.Punch : 0));
		const hits = of(events, "hit");
		expect(hits.map((h) => h.move)).toEqual(["jab", "cross"]);
		const total = units(MOVES.jab.damage + MOVES.cross.damage);
		const end = of(events, "comboEnd")[0];
		expect(end?.damage).toBe(total);
		expect(end?.bonus).toBe(Math.round(total * (comboPays("jab") - 1)));
		expect(b.def.maxHp - b.hp).toBe(total + (end?.bonus ?? 0));
		// The bonus arrives once they've recovered, after the last hit.
		const lastHit = events.indexOf(hits[1] as SimEvent);
		expect(events.indexOf(end as SimEvent)).toBeGreaterThan(lastHit);
	});

	it("what opened it says what a combo pays: least for a jab, most for a risk", async () => {
		const pays = async (press: (t: number) => InputFrame, who?: FighterDef, ticks = 160) => {
			const sim = await duel(who);
			const events: SimEvent[] = [];
			for (let t = 0; t < ticks; t++) {
				sim.step([press(t), NEUTRAL]);
				events.push(...sim.drainEvents());
			}
			const end = of(events, "comboEnd")[0];
			if (!end) throw new Error("no combo");
			expect(end.bonus).toBeGreaterThan(0);
			// (To the nearest point of health.)
			const kinds = ["light", "usual", "risky"] as const;
			const times = kinds.find((k) => end.bonus === Math.round(end.damage * (DAMAGE.comboBonus[k] - 1)));
			return { opener: of(events, "hit")[0]?.move, times, bold: end.bold === true };
		};
		// (Player 1 is at −x: the stick to the left is away from them.)
		const twice = (x: number, button: number, second: number) => (t: number) =>
			makeInput(t < 4 ? x : 0, 0, t === 0 || t === second ? button : 0);
		const vesper = heroes().find((h) => h.moveset === "vesper") as FighterDef;
		expect(await pays(twice(0, Button.Punch, 10))).toEqual({ opener: "jab", times: "light", bold: false });
		expect(await pays(twice(0, Button.Kick, 14))).toEqual({ opener: "frontKick", times: "usual", bold: false });
		expect(await pays(twice(-1, Button.Kick, 18), vesper)).toEqual({ opener: "sweep", times: "risky", bold: true });
		// A jab that has been held back for is no quick, safe one.
		const held = (t: number) => makeInput(0, 0, t < 30 || t === 48 ? Button.Punch : 0);
		expect(await pays(held)).toEqual({ opener: "jab", times: "risky", bold: true });
		// And it goes by how much of a risk the blow itself is, whoever's it is: every hero's way in with a kick is one.
		for (const set of MOVESETS) {
			const { Punch, Kick } = startersOf(set).ground;
			expect(comboPays(Kick.toward), set).toBe(DAMAGE.comboBonus.risky);
			expect(comboPays(Punch.toward), set).toBe(DAMAGE.comboBonus.usual);
			expect(comboPays(Punch.neutral), set).toBe(DAMAGE.comboBonus.light);
		}
	});

	it.each(["Kestrel", "Basalt", "Vesper"] as const)(
		"%s's best string is one of their own, and the best off a jab is worth a fifth less",
		async (who) => {
			const worth: { path: ComboPath; hp: number }[] = [];
			const all = comboPaths(heroes().find((h) => h.name === who)?.moveset).filter((p) => p.context === "ground");
			for (const path of all) {
				if (all.some((q) => q !== path && q.inputs.startsWith(`${path.inputs} `))) continue;
				const sim = await stage("ground", 1.3, who);
				sim.rules.damageScale = MATCH.damage;
				play(sim, path, 0);
				for (let t = 0; t < 120; t++) sim.step([NEUTRAL, NEUTRAL]);
				const them = sim.fighters[1];
				worth.push({ path, hp: them.def.maxHp - them.hp });
			}
			worth.sort((a, b) => b.hp - a.hp);
			const [best] = worth;
			expect(
				best?.path.moves.some((m) => MOVES[m].only !== undefined),
				best?.path.inputs,
			).toBe(true);
			const jab = worth.find((w) => w.path.moves[0] === "jab");
			expect(jab?.hp).toBeLessThanOrEqual(0.8 * (best?.hp ?? 0));
		},
	);

	it("a blocked string is not a combo and pays no bonus", async () => {
		const sim = await duel();
		const events: SimEvent[] = [];
		// Already holding block well before the jab (pressing it as the jab comes in would parry it).
		for (let t = 0; t < 110; t++) {
			sim.step([makeInput(0, 0, t === 20 || t === 30 ? Button.Punch : 0), makeInput(0, 0, Button.Block)]);
			events.push(...sim.drainEvents());
		}
		expect(of(events, "block").length).toBeGreaterThan(0);
		expect(of(events, "comboEnd")).toHaveLength(0);
	});

	it("the bonus can finish them", async () => {
		const sim = await duel();
		const [, b] = sim.fighters;
		// Two hits of a jab-cross would leave them alive; the bonus takes them out.
		b.hp = units(MOVES.jab.damage + MOVES.cross.damage) + 10;
		const events = run(sim, 120, (t) => (t === 0 || t === 10 ? Button.Punch : 0));
		expect(of(events, "comboEnd")).toHaveLength(1);
		expect(of(events, "ko")).toHaveLength(1);
		expect(b.koed).toBe(true);
		expect(sim.winner).toBe(0);
	});
});
