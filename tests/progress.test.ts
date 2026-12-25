import { afterEach, describe, expect, it } from "vitest";
import type { App } from "../src/app";
import { AI_LEVELS } from "../src/content/ai";
import { testArena } from "../src/content/arena";
import { CHALLENGES, goalText, medalFor } from "../src/content/challenges";
import { cityArena, STARTS, startFor } from "../src/content/city";
import { type FighterDef, heroes } from "../src/content/fighters";
import { GOALS } from "../src/content/goals";
import { OWN_FINISH } from "../src/content/grabs";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { FEATS, featTier, masteryLevel, masteryPoints, masteryTitle } from "../src/content/mastery";
import { type ComboPath, MOVES, type MoveId } from "../src/content/moves";
import { RANKS, rankOf, STYLE } from "../src/content/score";
import { SUITS, suitsFor, wearing } from "../src/content/suits";
import { waveOf } from "../src/content/survival";
import { PLAIN_TERMS, type Terms } from "../src/content/terms";
import { MATCH } from "../src/match";
import { dailyFor, recentDays, shareLine } from "../src/progress/daily";
import { Keeper } from "../src/progress/keeper";
import {
	blankProfile,
	dayNumber,
	earnedSuits,
	exportCode,
	type FightRecord,
	importCode,
	keyOfDay,
	loadProfile,
	newFeats,
	PROFILE_KEY,
	type Profile,
	readProfile,
	recordDay,
	recordFight,
	type Store,
	saveProfile,
	streak,
	UNREAD_KEY,
	visitSeed,
} from "../src/progress/profile";
import {
	blowKind,
	FightTally,
	FULL_STRINGS,
	fullStringsFor,
	isKept,
	type RoundStats,
	stringById,
	stringId,
} from "../src/progress/tally";
import { TRIALS, TrialRun, trialAfter, trialsFor } from "../src/progress/trial";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { WHOLE_ROUNDS } from "./support/limits";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

const P = { x: 0, y: 1, z: 0 };
let tick = 100;
const hit = (move: string, o: Partial<Extract<SimEvent, { type: "hit" }>> = {}): SimEvent => ({
	type: "hit",
	tick: tick++,
	attacker: 0,
	victim: 1,
	move: move as MoveId,
	damage: 40,
	counter: false,
	launch: false,
	combo: 1,
	comboDamage: 40,
	point: P,
	strength: 0.3,
	...o,
});

/** A round as the tally would give it, with only what a test cares about filled in. */
function round(over: Partial<RoundStats> = {}): RoundStats {
	const t = new FightTally();
	t.reset(0);
	return { ...t.finish({ winner: 0, how: "ko", perfect: false }, 3000), ...over };
}

describe("the tally", () => {
	it("scores damage, and pays more for variety than for the same move again", () => {
		const same = new FightTally();
		same.reset(0);
		const mixed = new FightTally();
		mixed.reset(0);
		const moves: MoveId[] = ["jab", "cross", "hook", "uppercut", "frontKick", "roundhouse", "sweep", "sideKick"];
		for (let i = 0; i < 16; i++) {
			same.watch([hit("jab", { combo: 1 + (i % 3) })], tick);
			mixed.watch([hit(moves[i % moves.length] as string, { combo: 1 + (i % 3) })], tick);
		}
		expect(same.stats.hits).toBe(16);
		expect(same.stats.damage).toBe(16 * 40);
		expect(mixed.style).toBeGreaterThan(same.style);
		expect(mixed.rank).toBeGreaterThan(same.rank);
		expect(mixed.score).toBeGreaterThan(same.score);
		expect(mixed.stats.moves.length).toBe(moves.length);
	});

	it("the same string over and over stays in the low ranks, however well it lands; a mixed fight goes to the top", () => {
		const best = (strings: readonly (readonly MoveId[])[]) => {
			const t = new FightTally();
			t.reset(0);
			let at = 100;
			for (const moves of strings) {
				// (Caught them swinging every time, and every blow of it landed.)
				for (const [i, m] of moves.entries()) {
					at += 12;
					t.watch([{ ...hit(m, { combo: i + 1, counter: i === 0 }), tick: at }], at);
				}
				at += 30;
				t.watch(
					[{ type: "comboEnd", tick: at, attacker: 0, victim: 1, hits: moves.length, damage: 200, bonus: 100 }],
					at,
				);
			}
			return t.finish({ winner: 0, how: "ko", perfect: false }, at).bestRank;
		};
		const string = ["jab", "cross", "hook", "uppercut"] as const;
		expect(best(Array(12).fill(string))).toBeLessThanOrEqual(2);
		const mixed = [
			string,
			["frontKick", "roundhouse", "risingDragon"],
			["rushElbow", "mantisFlurry", "ramsHead", "scissorKnee"],
			["spinBackfist", "risingKnee"],
			["sweep", "dragonTail"],
			["airPunch", "meteorFist"],
		] as const;
		expect(best([...mixed, ...mixed])).toBe(RANKS.length);
	});

	it("loses style when hit, and when it stands about", () => {
		const t = new FightTally();
		t.reset(0);
		for (const m of ["jab", "cross", "hook", "frontKick", "roundhouse"]) t.watch([hit(m)], tick);
		const before = t.style;
		t.watch([hit("jab", { attacker: 1, victim: 0, strength: 0.9 })], tick);
		expect(t.style).toBeLessThan(before);
		const hurt = t.style;
		t.watch([], tick + STYLE.idle + 60);
		expect(t.style).toBeLessThan(hurt);
	});

	it("a fire counts as damage, by whoever's doing it was, and is worth no style", () => {
		const burn = (victim: 0 | 1, by: 0 | 1 | null): SimEvent => ({
			type: "burn",
			tick,
			victim,
			point: P,
			damage: 8,
			by,
		});
		const t = new FightTally();
		t.reset(0);
		t.watch([hit("jab")], tick);
		const { score, style } = t;
		const { damage } = t.stats;
		t.watch([burn(1, 0)], tick);
		expect(t.stats.damage).toBe(damage + 8);
		expect(t.score).toBeGreaterThan(score);
		expect(t.stats.taken).toBe(0);
		// Nobody's fire, or their own, is none of the player's doing.
		const after = t.score;
		t.watch([burn(1, null), burn(1, 1)], tick);
		expect(t.stats.damage).toBe(damage + 8);
		expect(t.score).toBe(after);
		// And the player's burns are what they've taken, whoever lit it: the wreck of a car they threw, as much as any.
		t.watch([burn(0, 1), burn(0, 0), burn(0, null)], tick);
		expect(t.stats.taken).toBe(24);
		expect(t.score).toBe(after);
		expect(t.style).toBe(style);
	});

	it("names the building the opponent was put through, once a trip", () => {
		const city = cityArena();
		const bank = city.structures.find((s) => s.name === "Bank");
		if (!bank) throw new Error("no bank");
		const at = { x: bank.center.x + bank.size.x / 2, y: 2, z: bank.center.z };
		const t = new FightTally(0, city.structures);
		t.reset(0);
		const smash = (k: number, by: 0 | 1 | null, through?: 0 | 1) =>
			t.watch(
				[{ type: "smash", tick: k, point: at, strength: 1, chunks: 4, made: "brick", glass: false, by, through }],
				k,
			);
		smash(200, 0, 1);
		smash(205, 0, 1);
		expect(t.stats.buildings).toEqual(["Bank"]);
		expect(t.stats.chunks).toBe(8);
		expect(t.takeNews()).toContainEqual({ kind: "building", name: "Bank" });
		// (Broken by the player, but nobody went through it: it counts as broken, and that's all.)
		smash(400, 0);
		smash(500, 0, 0);
		expect(t.stats.buildings).toEqual(["Bank"]);
		expect(t.stats.chunks).toBe(16);
		// (The opponent's own way through, the player thrown through it, or nobody's doing: none of it is the player's.)
		const before = t.score;
		smash(600, 1, 1);
		smash(700, 1, 0);
		smash(800, null, 1);
		expect(t.stats.buildings).toEqual(["Bank"]);
		expect(t.stats.chunks).toBe(16);
		expect(t.score).toBe(before);
	});

	it("counts a way through the bank's lower wing as through the bank, the once", () => {
		const city = cityArena();
		const wing = city.structures.find((s) => s.partOf === "Bank");
		if (!wing) throw new Error("no wing");
		const t = new FightTally(0, city.structures);
		t.reset(0);
		// (In at the street wall of the wing, and out at the back of the bank itself.)
		for (const [k, z] of [wing.center.z - wing.size.z / 2, wing.center.z, 5].entries()) {
			const point = { x: wing.center.x, y: 1.5, z };
			t.watch(
				[
					{
						type: "smash",
						tick: 10 + k,
						point,
						strength: 1,
						chunks: 4,
						made: "concrete",
						glass: false,
						by: 0,
						through: 1,
					},
				],
				10 + k,
			);
		}
		expect(t.stats.buildings).toEqual(["Bank"]);
	});

	it("knows a string landed whole, and what kind of blow each was", () => {
		const path = FULL_STRINGS.find((p) => p.inputs === "P P P P");
		if (!path) throw new Error("no P P P P");
		const t = new FightTally();
		t.reset(0);
		for (const [i, m] of path.moves.entries()) t.watch([hit(m, { combo: i + 1 })], tick);
		expect(t.stats.strings).toEqual(["P P P P"]);
		expect(blowKind("jab")).toBe("punch");
		expect(blowKind("roundhouse")).toBe("kick");
		expect(blowKind("throw")).toBe("grab");
		expect(blowKind("thrownProp")).toBe("thrown");
		// The clinch's finishes and the Wall Drive are a grab's; the strikes on someone down are strikes.
		for (const finish of ["headbutt", "drive", ...Object.values(OWN_FINISH)]) expect(blowKind(finish)).toBe("grab");
		expect(blowKind("gavel")).toBe("punch");
		expect(blowKind("pestle")).toBe("kick");
		expect(blowKind("hailfall")).toBe("punch");
		// Every strike in the move list is a punch or a kick.
		for (const id of Object.keys(MOVES)) expect(["punch", "kick"]).toContain(blowKind(id));
	});

	it("counts the clinch's finishes and the Wall Drive as ways of finishing a grab (the Grappler)", () => {
		const t = new FightTally();
		t.reset(0);
		for (const finish of ["throw", "headbutt", "knees", "drive", "headbutt"] as const)
			t.watch([{ type: "finish", tick, who: 0, finish }], tick);
		t.watch([{ type: "finish", tick, who: 1, finish: "takedown" }], tick);
		expect(t.stats.finishes).toEqual(["throw", "headbutt", "knees", "drive"]);
		const grappler = CHALLENGES.find((c) => c.id === "grabs");
		if (!grappler) throw new Error("no Grappler");
		expect(grappler.measure(t.stats, "normal")).toBe(4);
	});

	it("adds what the round's end is worth", () => {
		const t = new FightTally();
		t.reset(60);
		t.watch([hit("jab")], 200);
		const before = t.score;
		t.timeBonus(30);
		const s = t.finish({ winner: 0, how: "ko", perfect: true }, 60 + 45 * 60);
		expect(s.won && s.ko && s.perfect).toBe(true);
		expect(s.seconds).toBeCloseTo(45);
		expect(s.finisher).toBe("jab");
		expect(s.score).toBeGreaterThan(before + 3000);
	});

	it("ranks run from none to the fifth", () => {
		expect(rankOf(0)).toBe(0);
		expect(rankOf(STYLE.perRank)).toBe(1);
		expect(rankOf(STYLE.max)).toBe(RANKS.length);
	});

	it("counts a real fight between two AIs", async () => {
		const [a, b] = heroes();
		const arena = testArena();
		const sim = await Sim.create({ seed: 4, fighters: [a, b], arena });
		sims.push(sim);
		const one = new FighterAI(4, "hard");
		const two = new FighterAI(5, "normal");
		const t = new FightTally();
		t.reset(0);
		for (let i = 0; i < 1800; i++) {
			const [p, q] = sim.fighters;
			sim.step([one.think(p, q), two.think(q, p)]);
			t.watch(sim.drainEvents(), sim.tick);
			// (Kept going: a quick knockout would leave too little to count.)
			for (const f of sim.fighters) {
				f.hp = f.def.maxHp;
				f.koed = false;
			}
			sim.winner = null;
		}
		expect(t.stats.hits).toBeGreaterThan(0);
		expect(t.score).toBeGreaterThan(0);
		expect(t.stats.moves.length).toBeGreaterThan(1);
	});
});

describe("what the player did, and what they didn't", () => {
	const street = () => {
		const arena = cityArena();
		return { arena, tally: new FightTally(0, arena.structures) };
	};

	it("somebody who never touches a button scores nothing and earns no medal", { timeout: WHOLE_ROUNDS }, async () => {
		// (What the AI broke by itself once paid them: up to 2,120 points a round, and a gold medal. So: rounds until it
		// has broken plenty, however it plays.)
		let broken = 0;
		for (let seed = 15000; broken < 300 && seed < 15020; seed++) {
			const [me, foe] = [heroes()[seed % 3], heroes()[(seed + 1) % 3]] as [FighterDef, FighterDef];
			const arena = cityArena({ start: startFor(seed) });
			const rules = { timeLimit: MATCH.roundSeconds * 60, damageScale: MATCH.damage };
			const sim = await Sim.create({ seed, fighters: [me, foe], arena, rules });
			sims.push(sim);
			const ai = new FighterAI(seed * 13 + 5, "easy", sim);
			const t = new FightTally(0, arena.structures);
			t.moveset = me.moveset;
			while (sim.winner === null && !sim.timeUp) {
				const [p, q] = sim.fighters;
				sim.step([NEUTRAL, ai.think(q, p, sim.props ?? undefined)]);
				const events = sim.drainEvents();
				for (const e of events) if (e.type === "smash") broken += e.chunks;
				t.watch(events, sim.tick);
			}
			const done = t.finish({ winner: sim.winner, how: "ko", perfect: false }, sim.tick);
			expect(done.score).toBe(0);
			expect(CHALLENGES.filter((c) => medalFor(c, c.measure(done, "easy")) > 0).map((c) => c.id)).toEqual([]);
		}
		expect(broken).toBeGreaterThanOrEqual(300);
	});

	/** Player 2 flung at the bank's wall, by player 1's blow or by nobody's: what the tally makes of it. */
	async function flung(by: 0 | null) {
		const { arena, tally } = street();
		const bank = arena.structures.find((b) => b.name === "Bank");
		if (!bank) throw new Error("no bank");
		const x = bank.center.x;
		// (From the street side of it: on the other is its wing.)
		const z = bank.center.z + bank.size.z / 2 + 2.5;
		arena.spawns = [
			{ x, y: 0, z: z + 6 },
			{ x, y: 0, z },
		];
		arena.props = [];
		const sim = await Sim.create({ arena });
		sims.push(sim);
		for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		const them = sim.fighters[1];
		them.lastHit = { tick: sim.tick, dirX: 0, dirZ: -1, strength: 1, height: 1, blocked: false, by };
		setAction(them, "launched");
		them.vel.z = -22;
		them.vel.y = 3;
		them.grounded = false;
		for (let i = 0; i < 40; i++) {
			sim.step([NEUTRAL, NEUTRAL]);
			tally.watch(sim.drainEvents(), sim.tick);
		}
		return tally.stats;
	}

	it("putting them through a wall pays, and only for whoever put them through it", async () => {
		const mine = await flung(0);
		expect(mine.buildings).toEqual(["Bank"]);
		expect(mine.chunks).toBeGreaterThan(0);
		const nobodys = await flung(null);
		expect(nobodys.buildings).toEqual([]);
		expect(nobodys.chunks).toBe(0);
	});
});

describe("the profile", () => {
	const fight = (rounds: RoundStats[], o: Partial<FightRecord> = {}): FightRecord => ({
		kind: "match",
		hero: "Kestrel",
		level: "normal",
		rounds,
		won: rounds.filter((r) => r.won).length > rounds.length / 2,
		score: rounds.reduce((s, r) => s + r.score, 0),
		...o,
	});

	it("keeps records, quietly the first time and loudly when they're beaten", () => {
		const p = blankProfile();
		const first = recordFight(p, fight([round({ score: 5000, bestCombo: 4 })]), "2026-12-14");
		expect(first.records).toEqual([]);
		expect(p.records.bestRound).toBe(5000);
		const second = recordFight(p, fight([round({ score: 7000, bestCombo: 3 })]), "2026-12-14");
		expect(second.records.some((r) => r.startsWith("Best round score"))).toBe(true);
		expect(second.records.some((r) => r.startsWith("Longest combo"))).toBe(false);
		expect(p.records.bestRound).toBe(7000);
		expect(p.fights).toBe(2);
		expect(p.byHero["Kestrel:normal"]).toEqual({ played: 2, won: 2 });
		expect(p.played).toEqual(["2026-12-14"]);
	});

	it("awards challenge medals, and suits for them", () => {
		const p = blankProfile();
		const news = recordFight(
			p,
			fight([round({ buildings: ["Bank", "Diner", "Hotel"], counters: 8, parries: 3, bestCombo: 13, bestRank: 4 })], {
				level: "hard",
			}),
			"2026-12-14",
		);
		const by = Object.fromEntries(news.medals.map((m) => [m.id, m.medal]));
		expect(by.throughWalls).toBe(2);
		expect(by.counters).toBe(2);
		expect(by.longCombo).toBe(3);
		expect(by.style).toBe(2);
		// A win on hard earns a suit; and five medals of any colour another.
		const earned = news.suits.map((s) => s.id);
		expect(earned).toContain("kestrel-dusk");
		expect(earnedSuits(p).map((s) => s.id)).toContain("kestrel-ash");
	});

	it("reads back what it saved, and shrugs off junk", () => {
		const mem = new Map<string, string>();
		const store: Store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => void mem.set(k, v) };
		const p = blankProfile();
		recordFight(p, fight([round({ score: 1234 })]), "2026-12-14");
		saveProfile(store, p);
		expect(loadProfile(store)).toEqual(p);
		expect(readProfile("not json")).toEqual(blankProfile());
		const odd = readProfile(JSON.stringify({ fights: "many", records: { bestRound: 9, moves: [1, "jab"] }, extra: 1 }));
		expect(odd.fights).toBe(0);
		expect(odd.records.bestRound).toBe(9);
		expect(odd.records.moves).toEqual(["jab"]);
		expect("extra" in odd).toBe(false);
		// A store that throws (a blocked one) is no store.
		const broken: Store = {
			getItem: () => {
				throw new Error("blocked");
			},
			setItem: () => {
				throw new Error("full");
			},
		};
		expect(loadProfile(broken)).toEqual(blankProfile());
		expect(saveProfile(broken, p)).toBe(false);
	});

	it("has a match with its rules bent count for what's their own, and for nothing it could be compared by", () => {
		const good = [1, 2].map(() =>
			round({ score: 9000, bestCombo: 12, counters: 9, techniques: ["avalanche"], perfect: true, hits: 30 }),
		);
		const straight = blankProfile();
		const bent = blankProfile();
		const first = round({ score: 500 });
		for (const p of [straight, bent]) recordFight(p, fight([first]), "2026-12-14");
		const was = structuredClone(bent);
		const news = recordFight(bent, fight(good, { level: "hard", bent: true }), "2026-12-14");
		const usual = recordFight(straight, fight(good, { level: "hard" }), "2026-12-14");
		for (const what of ["records", "medals", "goals"] as const) {
			expect(usual[what], what).not.toEqual([]);
			expect(news[what], what).toEqual([]);
		}
		expect(bent.records).toEqual({
			...was.records,
			perfects: was.records.perfects + 2,
			techniques: [...was.records.techniques, "avalanche"],
		});
		expect([bent.medals, bent.byHero, bent.goals.done]).toEqual([was.medals, was.byHero, 0]);
		// (So no suit for having won on hard, either.)
		expect(usual.suits.map((s) => s.id)).toContain("kestrel-ash");
		expect(news.suits.map((s) => s.id)).not.toContain("kestrel-ash");
		// A fight all the same: its score is mastery, and it's in the career's counts.
		expect([bent.fights, bent.wins, bent.totals.hits]).toEqual([2, 2, straight.totals.hits]);
		expect(bent.mastery.Kestrel).toBe(500 + 18000);
		expect(news.mastery?.hero).toBe("Kestrel");
	});

	it("has a best of five be worth its best three rounds as a fight, so that it beats nothing by being longer", () => {
		const p = blankProfile();
		recordFight(p, fight([round({ score: 1000 }), round({ score: 5000 }), round({ score: 3000 })]), "2026-12-14");
		expect(p.records.bestFight).toBe(9000);
		const five = [4000, 100, 200, 4000, 900].map((score) => round({ score }));
		const news = recordFight(p, fight(five), "2026-12-14");
		expect(p.records.bestFight).toBe(9000);
		expect(news.records.some((r) => r.startsWith("Best fight"))).toBe(false);
		// (All of it is theirs for mastery.)
		expect(p.mastery.Kestrel).toBe(9000 + 9200);
	});

	it("keeps which named opponents they've beaten, each once, in whatever fight it was", () => {
		const p = blankProfile();
		const meet = (foe: string, o: Partial<FightRecord> = {}) =>
			recordFight(p, fight([round()], { foe, won: true, ...o }), "2026-12-14").beaten;
		expect(meet("clamp", { kind: "daily", won: false })).toEqual([]);
		expect(meet("clamp", { kind: "daily" })).toEqual(["clamp"]);
		expect(meet("tinder", { kind: "ladder" })).toEqual(["tinder"]);
		expect(meet("clamp", { kind: "survival" })).toEqual([]);
		expect(meet("clamp", { kind: "match", bent: true })).toEqual([]);
		expect(p.beaten).toEqual(["clamp", "tinder"]);
		expect(recordFight(p, fight([round()]), "2026-12-14").beaten).toEqual([]);
	});

	it("reads who'd been beaten from a profile that hadn't kept it: by the rungs climbed, the waves won and the rival", () => {
		const kept = (o: (p: Profile) => void) => {
			const p = blankProfile();
			o(p);
			const { beaten: _, ...old } = p;
			const read = [readProfile(JSON.stringify(old)), importCode(exportCode(old as Profile))].map((r) => r?.beaten);
			expect(read[1]).toEqual(read[0]);
			return read[0];
		};
		const seven = ["tinder", "magpie", "bulwark", "clamp", "comet", "rampart", "nightjar"];
		expect(kept(() => {})).toEqual([]);
		expect(
			kept((p) => {
				p.ladder.best = 3;
				p.survival.best = 2;
			}),
		).toEqual(seven.slice(0, 3));
		expect(
			kept((p) => {
				p.survival.best = 11;
			}),
		).toEqual(seven);
		// (Met in today's fight, she can have been beaten before anybody else.)
		expect(
			kept((p) => {
				p.ladder.best = 1;
				p.rival.beaten = 1;
			}),
		).toEqual(["tinder", "nightjar"]);
		// Once it's kept, it's what's kept.
		const p = blankProfile();
		p.ladder.best = 3;
		p.beaten = ["comet"];
		expect(readProfile(JSON.stringify(p)).beaten).toEqual(["comet"]);
	});

	it("copies out as a code and back in", () => {
		const p = blankProfile();
		recordFight(p, fight([round({ score: 4321 })]), "2026-12-14");
		p.trials.push("P P P P");
		const back = importCode(exportCode(p));
		expect(back).toEqual(p);
		expect(importCode("hello")).toBeNull();
		expect(importCode("FS1.!!!")).toBeNull();
	});

	it("keeps today's first try, and its best", () => {
		const p = blankProfile();
		expect(recordDay(p, "2026-12-14", 5000, false)).toEqual({ first: true, best: true });
		expect(recordDay(p, "2026-12-14", 4000, true)).toEqual({ first: false, best: false });
		expect(recordDay(p, "2026-12-14", 9000, true)).toEqual({ first: false, best: true });
		expect(p.days["2026-12-14"]).toEqual({ first: 5000, best: 9000, won: true, tries: 3 });
	});

	it("counts days in a row, forgiving one missed day but not two", () => {
		const days = (...offsets: number[]) => offsets.map((o) => keyOfDay(dayNumber("2026-12-14") - o));
		expect(streak(days(0, 1, 2), "2026-12-14")).toMatchObject({ days: 3, today: true });
		// Not yet today: the run still stands.
		expect(streak(days(1, 2), "2026-12-14")).toMatchObject({ days: 2, today: false, alive: true });
		// One day missed in the middle: forgiven.
		expect(streak(days(0, 2, 3), "2026-12-14").days).toBe(3);
		// Two missed in the middle: the run is the days since.
		expect(streak(days(0, 3, 4), "2026-12-14").days).toBe(1);
		// Three days since the last: it's over.
		expect(streak(days(3, 4), "2026-12-14").days).toBe(0);
	});
});

describe("the keeper", () => {
	/** A browser's storage, which can be full (nothing more goes in). Every tab open shares what's in it. */
	class Shelf implements Store {
		full = false;
		constructor(readonly kept = new Map<string, string>()) {}
		getItem(key: string) {
			return this.kept.get(key) ?? null;
		}
		setItem(key: string, value: string) {
			if (this.full) throw new Error("QuotaExceededError");
			this.kept.set(key, value);
		}
		get profile() {
			return readProfile(this.getItem(PROFILE_KEY));
		}
	}

	/** A tab with the game open on this storage: a keeper, and matches for it to hear the end of. */
	function tab(store: Store) {
		const app = {
			mode: "match",
			kind: "match",
			match: null as unknown,
			foe: null,
			foeNamed: null as { id: string } | null,
			forPlace: null as string | null,
			terms: PLAIN_TERMS,
			daily: null,
			ladder: null,
			survival: null,
			settings: { difficulty: "normal" },
			nextLevel: null as string | null,
			sim: { fighters: [{ def: { name: "Kestrel" } }] },
			fighterDefs: heroes(),
			heroDef: (i: number) => heroes()[i],
			playerHero: 0,
			foeHero: null as number | null,
			lightTurn: 0,
			suits: new Map(),
			rivalFile: null,
			beginListeners: [] as (() => void)[],
			matchOverListeners: [] as (() => void)[],
		};
		const keeper = new Keeper(app as unknown as App, store, () => new Date("2026-12-14T12:00:00Z"));
		return {
			app,
			keeper,
			begin: (
				o: Partial<Pick<typeof app, "mode" | "kind" | "playerHero" | "foeHero" | "lightTurn">>,
				level = "normal",
			) => {
				Object.assign(app, o);
				app.settings.difficulty = level;
				for (const l of app.beginListeners) l();
			},
			fight: (over: Partial<RoundStats>, won = true) => {
				app.match = { winner: won ? 0 : 1, results: [{ stats: round(over) }] };
				for (const l of app.matchOverListeners) l();
			},
		};
	}

	it("keeps a run as far as it's got at the end of each of its fights, so that leaving it loses nothing", () => {
		const shelf = new Shelf();
		const { app, fight } = tab(shelf);
		const wave = (n: number, score: number, felledNow: number, won: boolean) => {
			Object.assign(app, {
				kind: "survival",
				survival: { hero: 0, wave: waveOf(n), score, felled: 99, felledNow, cleared: won ? n : n - 1, over: !won },
			});
			fight({ score: 10 }, won);
		};
		wave(1, 1000, 4, true);
		expect(shelf.profile.survival).toEqual({ runs: 1, best: 1, bestScore: 1000, waves: 1, felled: 4 });
		wave(2, 1900, 5, true);
		expect(shelf.profile.survival).toEqual({ runs: 1, best: 2, bestScore: 1900, waves: 2, felled: 9 });
		// (Left there. The next run is beaten in its first wave.)
		wave(1, 300, 2, false);
		expect(shelf.profile.survival).toEqual({ runs: 2, best: 2, bestScore: 1900, waves: 2, felled: 11 });

		const rung = (n: number, score: number, won: boolean) => {
			const results = Array.from({ length: n + 1 }, (_, i) => ({ opponent: "", won: i < n || won, score: 0 }));
			Object.assign(app, { kind: "ladder", survival: null, ladder: { hero: 0, rung: n, score, results, over: !won } });
			fight({ score: 10 }, won);
		};
		rung(0, 700, true);
		rung(1, 1500, true);
		expect(shelf.profile.ladder).toEqual({ runs: 1, best: 2, bestScore: 1500, cleared: 0 });
	});

	it("what a fight earned whose result was never seen is told with the next one's", () => {
		const { keeper, fight } = tab(new Shelf());
		fight({ score: 100 });
		keeper.told();
		// Given up, and started again: this one's news goes by unseen.
		fight({ score: 400, bestCombo: 6, techniques: ["avalanche"] }, false);
		expect(keeper.last?.news.records).toContain("Longest combo: 6 hits");
		fight({ score: 500, bestCombo: 8 });
		const news = keeper.last?.news;
		expect(news?.records.filter((r) => r.startsWith("Longest combo"))).toEqual(["Longest combo: 8 hits"]);
		expect(news?.firsts).toContain("technique:avalanche");
		// Seen, it isn't told again.
		keeper.told();
		fight({ score: 50 });
		expect(keeper.last?.news.firsts).toEqual([]);
	});

	it("says when a fight couldn't be kept, and keeps it once there's room", () => {
		const shelf = new Shelf();
		const { keeper, fight } = tab(shelf);
		fight({ score: 100 });
		expect(keeper.saved).toBe(true);
		shelf.full = true;
		fight({ score: 900 });
		expect(keeper.saved).toBe(false);
		expect(shelf.profile.fights).toBe(1);
		// (It's still counted here meanwhile, and in the save code.)
		expect(keeper.profile.fights).toBe(2);
		shelf.full = false;
		fight({ score: 200 });
		expect(keeper.saved).toBe(true);
		expect(shelf.profile.fights).toBe(3);
		expect(shelf.profile.records.bestFight).toBe(900);
	});

	it("puts by a profile it can't read before writing over it, and won't write over it if it can't", () => {
		const shelf = new Shelf();
		tab(shelf).fight({ score: 100 });
		const whole = shelf.getItem(PROFILE_KEY) as string;
		const cut = whole.slice(0, -5);
		shelf.kept.set(PROFILE_KEY, cut);

		const { keeper, fight } = tab(shelf);
		expect(keeper.unread).toBe(true);
		expect(keeper.unreadText).toBe(cut);
		// No room for a copy of it: it stays as it is, and the player is told the fight wasn't kept.
		shelf.full = true;
		fight({ score: 50 });
		expect(keeper.saved).toBe(false);
		expect(shelf.getItem(PROFILE_KEY)).toBe(cut);
		shelf.full = false;
		fight({ score: 60 });
		expect(keeper.saved).toBe(true);
		expect(shelf.getItem(UNREAD_KEY)).toBe(cut);
		expect(keeper.unreadText).toBe(cut);
		expect(shelf.profile.fights).toBe(2);

		// Another one gone wrong later, with less in it, doesn't push out the first.
		shelf.kept.set(PROFILE_KEY, "{");
		tab(shelf).fight({ score: 70 });
		expect(shelf.getItem(UNREAD_KEY)).toBe(cut);
	});

	it("two tabs open: what's done in each is kept, and nothing is counted twice", () => {
		const shelf = new Shelf();
		const one = tab(shelf);
		const two = tab(shelf);
		one.fight({ score: 500, bestCombo: 9, hits: 10 });
		one.keeper.passTrial(stringById("P P P P") as ComboPath);
		two.fight({ score: 800, bestCombo: 4, hits: 7 }, false);
		two.keeper.passTrial(stringById("K K K") as ComboPath);
		one.fight({ score: 100, hits: 1 });
		const p = shelf.profile;
		expect([p.fights, p.wins]).toEqual([3, 2]);
		expect(p.totals.hits).toBe(18);
		// (With what the combo was worth: it was one of their goals, and is paid for once.)
		expect(p.mastery.Kestrel).toBe(1400 + GOALS.pays);
		expect(p.goals.done).toBe(1);
		expect(p.records.bestFight).toBe(800);
		expect(p.records.bestCombo).toBe(9);
		expect(p.trials).toEqual(["P P P P", "K K K"]);
		expect(p.played).toEqual(["2026-12-14"]);
	});

	it("the goals read before a fight are the ones up in it, whoever it's fought as", () => {
		const shelf = new Shelf();
		const { app, keeper, begin, fight } = tab(shelf);
		const read = keeper.goals;
		expect(read.least).toMatchObject({ what: "demolition", n: 20, hero: "Basalt" });
		// (Chosen as Basalt, he isn't the one they've been least any more; but it was his goal they read.)
		app.sim.fighters[0] = { def: { name: "Basalt" } };
		begin({ playerHero: 1 });
		expect(keeper.goals).toEqual(read);
		fight({ chunks: 20, score: 100 });
		expect(keeper.last?.news.goals).toEqual([{ kind: "least", goal: read.least }]);
		expect(shelf.profile.mastery).toEqual({ Basalt: 100 + GOALS.pays });
		expect(keeper.goals.least.hero).toBe("Kestrel");
	});

	it("the situations done are kept, each once, apart from the combo trials; a profile from before them has none", () => {
		const old = blankProfile() as Partial<Profile>;
		delete old.situations;
		old.trials = ["P P P P"];
		expect(readProfile(JSON.stringify(old))).toMatchObject({ situations: [], trials: ["P P P P"] });
		const shelf = new Shelf();
		const { keeper } = tab(shelf);
		for (const id of ["grab", "second", "grab"]) keeper.passSituation(id);
		expect(shelf.profile.situations).toEqual(["grab", "second"]);
		expect(shelf.profile.trials).toEqual([]);
	});

	it("two tabs, and a save that failed in one of them: its fight goes in on top of the other's", () => {
		const kept = new Map<string, string>();
		const mine = new Shelf(kept);
		const one = tab(mine);
		const two = tab(new Shelf(kept));
		mine.full = true;
		one.fight({ score: 500, hits: 10 });
		expect(one.keeper.saved).toBe(false);
		two.fight({ score: 800, hits: 7 });
		mine.full = false;
		one.fight({ score: 100, hits: 1 });
		expect(one.keeper.saved).toBe(true);
		expect(mine.profile.fights).toBe(3);
		expect(mine.profile.totals.hits).toBe(18);
		expect(mine.profile.records.bestFight).toBe(800);
	});

	it("each visit goes on from the last: somewhere else, the next light, and as whoever they were", () => {
		const shelf = new Shelf();
		const first = tab(shelf);
		expect(visitSeed(shelf.profile.last)).toBe(1);
		expect([first.app.playerHero, first.app.foeHero, first.app.lightTurn, first.keeper.level]).toEqual([
			0,
			null,
			0,
			"normal",
		]);
		// As Vesper, against Basalt, on hard.
		first.begin({ playerHero: 2, foeHero: 1, lightTurn: 1 }, "hard");
		const second = tab(shelf);
		expect([second.app.playerHero, second.app.foeHero, second.app.lightTurn, second.keeper.level]).toEqual([
			2,
			1,
			1,
			"hard",
		]);
		// (A fight whose hero and opponent the day, the ladder or survival gives is counted, but isn't their choice.)
		second.begin({ kind: "daily", playerHero: 0, foeHero: null }, "easy");
		second.begin({ mode: "cinematic", kind: "match", playerHero: 1, lightTurn: 2 }, "easy");
		const third = tab(shelf);
		expect([third.app.playerHero, third.app.foeHero, third.app.lightTurn, third.keeper.level]).toEqual([
			2,
			1,
			2,
			"hard",
		]);
		expect(shelf.profile.last.begun).toBe(3);
		// (The next in the list, chosen as whoever that is.)
		third.begin({ mode: "match", kind: "match", playerHero: 1, foeHero: null });
		expect(tab(shelf).app.foeHero).toBe(null);
		// One match a visit, the first round of it is fought in every place there is before any again.
		const places = STARTS.map((_, begun) => startFor(visitSeed({ ...shelf.profile.last, begun }) + 1));
		expect(new Set(places).size).toBe(STARTS.length);
	});

	it("a hero, a level or an opponent that isn't there any more is let go of", () => {
		const shelf = new Shelf();
		const p = blankProfile();
		p.last = {
			...{ begun: 2, lights: 9, hero: "Nobody", foe: "Kestrel", named: "comet", level: "brutal", follows: true },
			...{ place: "Zoo", light: "dusk", twist: "none", wins: 4 },
		};
		shelf.setItem(PROFILE_KEY, JSON.stringify(p));
		const { app, keeper } = tab(shelf);
		expect([app.playerHero, app.foeHero, keeper.level]).toEqual([0, null, "normal"]);
		// (Nor is a named opponent who hasn't been beaten there to be met.)
		expect([app.foeNamed, app.terms]).toEqual([null, PLAIN_TERMS]);
		// (And a profile from before any of this was kept.)
		const { last: _, ...old } = p;
		expect(readProfile(JSON.stringify(old)).last).toEqual(blankProfile().last);
	});

	it("the level follows the player: a step up after a match won, a step down after one lost, and none for a draw", () => {
		const shelf = new Shelf();
		const { app, keeper, begin, fight } = tab(shelf);
		const match = (level: string, won: boolean | null) => {
			begin({ mode: "match", kind: "match" }, level);
			// (Whatever happens in it, the match is at the level it began at.)
			expect(keeper.level).toBe(level);
			if (won === null) {
				app.match = { winner: null, results: [{ stats: round() }] };
				for (const l of app.matchOverListeners) l();
			} else fight({}, won);
			expect(app.settings.difficulty).toBe(level);
			expect(app.nextLevel).toBe(keeper.level);
			return [keeper.last?.level?.was, keeper.level];
		};
		expect(match("normal", true)).toEqual(["normal", "tough"]);
		expect(match("tough", true)).toEqual(["tough", "hard"]);
		expect(match("hard", false)).toEqual(["hard", "tough"]);
		expect(match("tough", null)).toEqual(["tough", "tough"]);
		// (At either end there's nowhere further to go.)
		expect(match("savage", true)).toEqual(["savage", "savage"]);
		expect(match("gentle", false)).toEqual(["gentle", "gentle"]);
		expect(match("gentle", true)).toEqual(["gentle", "easy"]);
		// The next visit goes on from there.
		expect(tab(shelf).keeper.level).toBe("easy");
	});

	it("turned off, it stays where it's put; and a named opponent's own level never moves it", () => {
		const shelf = new Shelf();
		const { app, keeper, begin, fight } = tab(shelf);
		keeper.follow(false);
		begin({ kind: "match" }, "fair");
		fight({}, true);
		expect([keeper.level, keeper.last?.level?.now, app.nextLevel]).toEqual(["fair", "fair", "fair"]);
		expect(tab(shelf).keeper.follows).toBe(false);
		keeper.follow(true);
		// The ladder, survival and today's fight: whoever it is fights at the level they're named with.
		const foe = ROSTER.find((o) => o.rating === "hard" && !o.rival);
		const run = { hero: 0, rung: 0, score: 0, results: [], over: false };
		const lasting = { hero: 0, wave: waveOf(1), score: 0, felled: 0, felledNow: 0, cleared: 0, over: false };
		for (const kind of ["ladder", "survival", "daily"]) {
			Object.assign(app, {
				kind,
				foe,
				ladder: run,
				survival: lasting,
				daily: dailyFor("2026-12-14"),
			});
			begin({}, "hard");
			fight({}, true);
			expect([keeper.level, keeper.last?.level], kind).toEqual(["fair", undefined]);
		}
	});

	it("a match with a named opponent is at their level, moves nobody's, and is there to be had again the next visit", () => {
		const shelf = new Shelf();
		const { app, keeper, begin, fight } = tab(shelf);
		const rampart = ROSTER.find((o) => o.id === "rampart");
		const terms: Terms = { place: "Diner", light: "night", twist: "straight", wins: 3 };
		begin({ kind: "match" }, "fair");
		fight({}, false);
		expect(keeper.level).toBe("mild");
		// (Beaten first on the ladder: only then can they be chosen.)
		Object.assign(app, {
			kind: "ladder",
			foe: rampart,
			ladder: { hero: 0, rung: 5, score: 0, results: [], over: false },
		});
		begin({}, "hard");
		fight({}, true);
		expect(keeper.last?.news.beaten).toEqual(["rampart"]);
		Object.assign(app, { kind: "match", ladder: null, terms, nextLevel: null });
		begin({}, "hard");
		fight({}, true);
		expect(keeper.last?.record).toMatchObject({ kind: "match", foe: "rampart", level: "hard" });
		expect(keeper.last?.record.bent).toBeUndefined();
		expect([keeper.level, keeper.last?.level, app.nextLevel]).toEqual(["mild", undefined, null]);
		const next = tab(shelf);
		expect([next.app.foeNamed?.id, next.app.terms, next.keeper.level]).toEqual(["rampart", terms, "mild"]);
		// Against a hero again, by bent rules: that's what's there after it, and it's kept as what it was.
		next.app.terms = { ...PLAIN_TERMS, twist: "glassJaw" };
		next.begin({ kind: "match", foeHero: 1 }, "mild");
		next.fight({ bestCombo: 30 }, true);
		expect(next.keeper.last?.record).toMatchObject({ bent: true, level: "mild" });
		expect(next.keeper.last?.record.foe).toBeUndefined();
		const last = tab(shelf);
		expect([last.app.foeNamed, last.app.foeHero, last.app.terms.twist]).toEqual([null, 1, "glassJaw"]);
	});

	it("a fight for a place on the block keeps each round where it was fought, and of what they chose, only the hero", () => {
		const shelf = new Shelf();
		const { app, keeper, begin } = tab(shelf);
		const terms: Terms = { place: "Diner", light: "night", twist: "straight", wins: 1 };
		Object.assign(app, { terms, foeHero: 2 });
		begin({ kind: "match" }, "fair");
		const clamp = ROSTER.find((o) => o.id === "clamp");
		Object.assign(app, { foe: clamp, foeNamed: clamp, terms: PLAIN_TERMS, forPlace: "Corner shop" });
		begin({ playerHero: 1 }, "fair");
		const at = (by: string) => STARTS.findIndex((s) => s.by === by);
		app.match = {
			winner: 0,
			results: [
				{ stats: round({ score: 700 }), start: at("Corner shop") },
				{ stats: round({ score: 900 }), start: at("Bank") },
			],
		};
		for (const l of app.matchOverListeners) l();
		expect(keeper.last?.news.beaten).toEqual(["clamp"]);
		const { places } = shelf.profile;
		expect([places["Corner shop"]?.best, places["Corner shop"]?.levels, places.Bank?.best]).toEqual([
			700,
			["normal"],
			900,
		]);
		// (Whom they'd last chosen to meet in a match, and how, is there the next time; only not as whom.)
		const next = tab(shelf);
		expect([next.app.playerHero, next.app.foeHero, next.app.foeNamed, next.app.terms]).toEqual([1, 2, null, terms]);
	});

	it("a night of survival is kept with the place it was spent at, too", () => {
		const shelf = new Shelf();
		const { app, fight } = tab(shelf);
		for (const [place, n] of [
			["Kiosk", 3],
			["Diner", 2],
			["Kiosk", 1],
		] as const) {
			const survival = { hero: 0, place, wave: waveOf(n), score: 9, felled: 0, felledNow: 0, cleared: n, over: false };
			Object.assign(app, { kind: "survival", survival });
			fight({ score: 10 }, true);
		}
		expect([shelf.profile.places.Kiosk?.waves, shelf.profile.places.Diner?.waves]).toEqual([3, 2]);
		expect(shelf.profile.survival.best).toBe(3);
	});

	it("a profile or a save code from before the level moved has it follow them from the last one they chose", () => {
		const p = blankProfile();
		p.last.level = "hard";
		const { follows: _, ...last } = p.last;
		const old = { ...p, last };
		const read = readProfile(JSON.stringify(old));
		expect([read.last.level, read.last.follows]).toEqual(["hard", true]);
		const code = importCode(exportCode(old as Profile));
		expect([code?.last.level, code?.last.follows]).toEqual(["hard", true]);
	});

	it("a save code loaded takes the place of what was there, and is what the next fight is added to", () => {
		const shelf = new Shelf();
		const { app, keeper, fight } = tab(shelf);
		fight({ score: 500 });
		const other = blankProfile();
		other.fights = 40;
		other.beaten = ["comet"];
		other.last = { ...other.last, hero: "Basalt", named: "comet", level: "hard", place: "Diner" };
		keeper.replace(other);
		// (And they go on from where that one left off: nobody it hasn't beaten is there to be met.)
		expect([app.playerHero, app.foeNamed?.id, app.terms.place, keeper.level]).toEqual([1, "comet", "Diner", "hard"]);
		fight({ score: 10 });
		expect(shelf.profile.fights).toBe(41);
		expect(shelf.profile.records.bestFight).toBe(10);
	});
});

describe("challenges", () => {
	it("give medals by tier, and read with their numbers", () => {
		const walls = CHALLENGES.find((c) => c.id === "throughWalls");
		const quick = CHALLENGES.find((c) => c.id === "quickKo");
		if (!walls || !quick) throw new Error("missing");
		expect([0, 1, 2, 3, 4, 9].map((v) => medalFor(walls, v))).toEqual([0, 0, 1, 2, 3, 3]);
		expect([0, 70, 24, 21, 10].map((v) => medalFor(quick, v))).toEqual([0, 0, 1, 2, 3]);
		expect(goalText(walls, 3)).toBe("Put them through 4 buildings in one round");
		for (const c of CHALLENGES) {
			expect(c.goal.length).toBeGreaterThan(0);
			expect(Number.isFinite(c.measure(round(), "normal"))).toBe(true);
		}
		expect(new Set(CHALLENGES.map((c) => c.id)).size).toBe(CHALLENGES.length);
	});
});

describe("today's fight", () => {
	it("is the same all day for everyone, and changes from day to day", () => {
		const a = dailyFor("2026-12-14");
		expect(dailyFor("2026-12-14")).toEqual(a);
		expect(a.opponent.rival).toBeFalsy();
		const week = recentDays("2026-12-20", 7).map(dailyFor);
		expect(new Set(week.map((d) => `${d.hero}:${d.opponent.id}:${d.twist.id}`)).size).toBeGreaterThan(3);
		expect(new Set(week.map((d) => d.seed)).size).toBe(7);
		const line = shareLine(a, "Kestrel", { score: 12345, won: true, seconds: 65, rank: "Menace" });
		expect(line).toContain("12,345");
		expect(line).toContain("1:05");
	});

	it("deals everyone out each week, and nobody twice running", () => {
		const FIELD = 7;
		// (Dealt from Monday 4 January 2027. A year from there.)
		const year = recentDays("2028-01-09", 371).map(dailyFor);
		expect(year[0]?.day).toBe("2027-01-04");
		for (const [i, d] of year.entries()) {
			expect(d.opponent.rival).toBeFalsy();
			const before = year[i - 1];
			if (!before) continue;
			expect(d.opponent.id, `${d.day}, the opponent`).not.toBe(before.opponent.id);
			expect(d.hero, `${d.day}, the hero`).not.toBe(before.hero);
			expect(d.twist.id, `${d.day}, the twist`).not.toBe(before.twist.id);
			expect(d.number).toBe(before.number + 1);
		}
		for (let w = 0; w + 7 <= year.length; w += 7)
			expect(new Set(year.slice(w, w + 7).map((d) => d.opponent.id)).size).toBe(FIELD);
		// (And not the same week over and over.)
		const weeks = new Set<string>();
		for (let w = 0; w + 7 <= year.length; w += 7)
			weeks.add(
				year
					.slice(w, w + 7)
					.map((d) => d.opponent.id)
					.join(),
			);
		expect(weeks.size).toBeGreaterThan(45);
	});

	it("leaves the days already played as they were", () => {
		const was = (day: string) => {
			const d = dailyFor(day);
			return `${d.hero} ${d.opponent.id} ${d.twist.id}`;
		};
		expect(["2026-12-01", "2026-12-14", "2026-12-22", "2027-01-03"].map(was)).toEqual([
			"2 rampart shortFuse",
			"0 magpie glassJaw",
			"0 tinder glassJaw",
			"1 clamp fullMeter",
		]);
	});
});

describe("combo trials", () => {
	it("are the move list's ground strings", () => {
		expect(TRIALS.length).toBeGreaterThan(8);
		for (const t of TRIALS) expect(t.moves.length).toBeGreaterThan(1);
		// (None started off the ground, beside someone down or on top of them.)
		for (const t of TRIALS) expect(t.context).toBe("ground");
	});

	it("pass when the string lands in order in one combo, and start over when it doesn't", () => {
		const path = TRIALS.find((t) => t.moves.includes("mantisFlurry" as MoveId)) ?? (TRIALS[0] as (typeof TRIALS)[0]);
		const run = new TrialRun(path);
		const [first, second] = path.moves as string[];
		expect(run.watch([hit(first as string, { combo: 1 })])).toBe("landed");
		expect(run.landed).toBe(1);
		// A combo dropped: start again.
		expect(run.watch([hit("sweep", { combo: 1 })])).toBe("dropped");
		expect(run.landed).toBe(0);
		let combo = 1;
		let said = null;
		for (const m of path.moves) {
			// (A move that hits several times lands several hits; they're one blow.)
			const times = MOVES[m].hits ?? 1;
			for (let k = 0; k < times; k++) said = run.watch([hit(m, { combo: combo++ })]);
		}
		expect(said).toBe("done");
		expect(run.done).toBe(true);
		expect(second).toBeDefined();
	});

	it("are kept each by a name of its own; one kept from before each hero had their own counts for whoever has it", () => {
		const ids = TRIALS.map(stringId);
		expect(new Set(ids).size).toBe(ids.length);
		for (const t of TRIALS) expect(stringById(stringId(t))).toBe(t);
		// (The same presses are another string for another hero: one landed isn't the other.)
		const split = TRIALS.filter((t) => TRIALS.some((u) => u !== t && u.inputs === t.inputs));
		expect(split.length).toBeGreaterThan(4);
		for (const t of split.filter((x) => x.only)) {
			for (const u of split.filter((x) => x !== t && x.inputs === t.inputs)) {
				expect(isKept([stringId(t)], u), t.inputs).toBe(false);
			}
		}
		// (Presses alone, as they were kept once: for whoever has a string of their own on them now.)
		const old = "→P P P K";
		for (const { moveset } of heroes()) {
			const mine = fullStringsFor(moveset).find((p) => p.inputs === old);
			if (mine) expect(isKept([old], mine), moveset).toBe(true);
		}
		expect(isKept(["P P P P"], stringById("P P P P") as ComboPath)).toBe(true);
	});

	it("one done, it's the next of that hero's by itself a moment later, up to the last", () => {
		for (const { moveset } of heroes()) {
			const theirs = trialsFor(moveset);
			const through = [theirs[0] as (typeof theirs)[0]];
			for (let next = trialAfter(through[0] as ComboPath, moveset); next; next = trialAfter(next, moveset)) {
				through.push(next);
			}
			expect(through.map(stringId)).toEqual(theirs.map(stringId));
		}
		const run = new TrialRun(TRIALS[0] as ComboPath);
		for (let t = 0; t < 600; t++) expect(run.update(1 / 60)).toBe(false);
		for (const [i, m] of run.path.moves.entries()) run.watch([hit(m, { combo: i + 1 })]);
		expect(run.done).toBe(true);
		let shown = 0;
		while (!run.update(1 / 60) && shown < 600) shown++;
		// (Long enough to see that it was done; not long enough to wonder what to do.)
		expect(shown / 60).toBeGreaterThan(0.8);
		expect(shown / 60).toBeLessThan(2.5);
	});
});

describe("the ladder", () => {
	it("has eight opponents, each with a style the AI knows and a hero's body, every hero's among them", async () => {
		expect(ROSTER.length).toBe(8);
		expect(ROSTER.filter((o) => o.rival).length).toBe(1);
		expect(ROSTER.at(-1)?.rival).toBe(true);
		expect(new Set(ROSTER.map((o) => o.body))).toEqual(new Set(heroes().map((_, i) => i)));
		for (const o of ROSTER) {
			const def = opponentDef(o);
			const body = heroes()[o.body] as FighterDef;
			expect(def.name).toBe(o.name);
			expect(def.maxHp).toBe(body.maxHp);
			expect(def.radius).toBe(body.radius);
			// (Their cape's cut to go with what they wear, not as that hero's is: see gear.ts.)
			expect(def.look.gear?.body).toBe(body.look.emblem);
			expect(def.look.cape?.length).toBe(def.look.gear?.cape?.length);
			expect(Object.keys(o.level.style ?? {}).length).toBeGreaterThan(0);
		}
	});

	it("named opponents fight their own way, and the same fight replays the same", async () => {
		const play = async (seed: number) => {
			const tinder = ROSTER.find((o) => o.id === "tinder");
			const bulwark = ROSTER.find((o) => o.id === "bulwark");
			if (!tinder || !bulwark) throw new Error("missing");
			const sim = await Sim.create({ seed, fighters: [opponentDef(tinder), opponentDef(bulwark)], arena: testArena() });
			sims.push(sim);
			const one = new FighterAI(seed, tinder.level);
			const two = new FighterAI(seed + 1, bulwark.level);
			let guarding = 0;
			for (let i = 0; i < 1200; i++) {
				const [p, q] = sim.fighters;
				sim.step([one.think(p, q), two.think(q, p)]);
				if (q.action.kind === "guard") guarding++;
				sim.drainEvents();
			}
			return { hash: sim.hash(), guarding };
		};
		const a = await play(9);
		const b = await play(9);
		expect(a.hash).toBe(b.hash);
		expect(a.guarding).toBeGreaterThan(0);
	});

	it("an AI's habits can be kept and given back", () => {
		const ai = new FighterAI(1, AI_LEVELS.hard);
		ai.habits.guard = 0.6;
		ai.habits.heavy = 0.4;
		const kept = ai.habits.snapshot();
		const next = new FighterAI(2, "hard");
		next.habits.restore({ ...kept, grab: 7 });
		expect(next.habits.guard).toBe(0.6);
		expect(next.habits.heavy).toBe(0.4);
		// (Not a share: left alone.)
		expect(next.habits.grab).toBe(0.1);
	});
});

describe("what lasts: mastery and feats", () => {
	const fight = (rounds: RoundStats[]): FightRecord => ({
		kind: "match",
		hero: "Kestrel",
		level: "normal",
		rounds,
		won: true,
		score: rounds.reduce((s, r) => s + r.score, 0),
	});

	it("mastery climbs by what's scored, each level needing more than the last, with titles along the way", () => {
		for (let k = 1; k < 40; k++)
			expect(masteryPoints(k + 1) - masteryPoints(k)).toBeGreaterThan(masteryPoints(k) - masteryPoints(k - 1));
		expect(masteryLevel(0)).toBe(0);
		expect(masteryLevel(masteryPoints(7))).toBe(7);
		expect(masteryLevel(masteryPoints(7) - 1)).toBe(6);
		expect(masteryTitle(0)).toBe("");
		expect(masteryTitle(1)).not.toBe("");
		expect(masteryTitle(30)).not.toBe(masteryTitle(1));
		const p = blankProfile();
		const first = recordFight(p, fight([round({ score: masteryPoints(2) })]), "2026-12-14");
		expect(first.mastery?.level).toBe(2);
		expect(first.mastery?.hero).toBe("Kestrel");
		// (Each hero's own.)
		expect(p.mastery.Basalt ?? 0).toBe(0);
		const again = recordFight(p, fight([round({ score: 1 })]), "2026-12-14");
		expect(again.mastery).toBeUndefined();
	});

	it("feats come in four tiers, each told once, and the last a long way off", () => {
		for (const f of FEATS) {
			expect(f.tiers.length).toBe(4);
			for (let i = 1; i < 4; i++) expect(f.tiers[i]).toBeGreaterThan(f.tiers[i - 1] ?? 0);
			expect(featTier(f, 0)).toBe(0);
			expect(featTier(f, f.tiers[3])).toBe(4);
		}
		const p = blankProfile();
		p.totals.knockouts = 12;
		const news = newFeats(p);
		expect(news).toContainEqual({ id: "knockouts", tier: 1 });
		expect(newFeats(p)).toEqual([]);
		p.totals.knockouts = 400;
		expect(newFeats(p)).toContainEqual({ id: "knockouts", tier: 4 });
	});

	it("a profile kept before any of this reads back with none of it, and earns it from there", () => {
		const old = JSON.parse(JSON.stringify(blankProfile()));
		delete old.mastery;
		delete old.feats;
		delete old.survival;
		delete old.totals.parries;
		const p = readProfile(JSON.stringify(old));
		expect(p.mastery).toEqual({});
		expect(p.feats).toEqual({});
		expect(p.survival.best).toBe(0);
		expect(p.totals.parries).toBe(0);
	});
});

describe("suits", () => {
	it("the ladder's is for the very top of it; and whoever cleared it when it was shorter keeps theirs", () => {
		const suit = SUITS.find((s) => s.unlock.kind === "ladder");
		if (suit?.unlock.kind !== "ladder") throw new Error("missing");
		expect(suit.unlock.rung).toBe(ROSTER.length);
		const p = blankProfile();
		const earned = () => earnedSuits(p).includes(suit);
		p.ladder.best = ROSTER.length - 1;
		expect(earned()).toBe(false);
		p.ladder.cleared = 1;
		expect(earned()).toBe(true);
		Object.assign(p.ladder, { best: ROSTER.length, cleared: 0 });
		expect(earned()).toBe(true);
	});

	it("change colours only, and every hero has its own as standard", () => {
		for (const def of heroes()) {
			const mine = suitsFor(def.name);
			expect(mine[0]?.unlock.kind).toBe("start");
			for (const s of mine) {
				const worn = wearing(def, s);
				expect({ ...worn, look: undefined }).toEqual({ ...def, look: undefined });
				expect(worn.look.cape?.length).toBe(def.look.cape?.length);
				expect(worn.look.bulk).toBe(def.look.bulk);
			}
		}
		expect(new Set(SUITS.map((s) => s.id)).size).toBe(SUITS.length);
	});
});
