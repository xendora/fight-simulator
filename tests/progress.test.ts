import { afterEach, describe, expect, it } from "vitest";
import { AI_LEVELS } from "../src/content/ai";
import { testArena } from "../src/content/arena";
import { CHALLENGES, goalText, medalFor } from "../src/content/challenges";
import { cityArena } from "../src/content/city";
import { type FighterDef, heroes } from "../src/content/fighters";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { FEATS, featTier, masteryLevel, masteryPoints, masteryTitle } from "../src/content/mastery";
import { MOVES, type MoveId } from "../src/content/moves";
import { RANKS, rankOf, STYLE } from "../src/content/score";
import { SUITS, suitsFor, wearing } from "../src/content/suits";
import { dailyFor, recentDays, shareLine } from "../src/progress/daily";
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
	readProfile,
	recordDay,
	recordFight,
	type Store,
	saveProfile,
	streak,
} from "../src/progress/profile";
import { blowKind, FightTally, FULL_STRINGS, type RoundStats } from "../src/progress/tally";
import { TRIALS, TrialRun } from "../src/progress/trial";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { SimEvent } from "../src/sim/events";
import { Sim } from "../src/sim/sim";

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

	it("names the building the opponent was put through, once a trip", () => {
		const city = cityArena();
		const bank = city.structures.find((s) => s.name === "Bank");
		if (!bank) throw new Error("no bank");
		const at = { x: bank.center.x + bank.size.x / 2, y: 2, z: bank.center.z };
		const t = new FightTally(0, city.structures);
		t.reset(0);
		const smash = (k: number): SimEvent => ({ type: "smash", tick: k, point: at, strength: 1, chunks: 4 });
		t.watch([smash(200)], 200, at);
		t.watch([smash(205)], 205, at);
		// (Far from the opponent: not theirs.)
		t.watch([smash(400)], 400, { x: at.x + 20, y: 2, z: at.z });
		expect(t.stats.buildings).toEqual(["Bank"]);
		expect(t.stats.chunks).toBe(12);
		expect(t.takeNews()).toContainEqual({ kind: "building", name: "Bank" });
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
		for (const finish of ["headbutt", "knees", "drive"]) expect(blowKind(finish)).toBe("grab");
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
			t.watch(sim.drainEvents(), sim.tick, sim.fighters[1].pos);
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
			fight([round({ buildings: ["Bank", "Diner", "Hotel"], counters: 7, parries: 3, bestCombo: 10, bestRank: 4 })], {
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

describe("challenges", () => {
	it("give medals by tier, and read with their numbers", () => {
		const walls = CHALLENGES.find((c) => c.id === "throughWalls");
		const quick = CHALLENGES.find((c) => c.id === "quickKo");
		if (!walls || !quick) throw new Error("missing");
		expect([0, 1, 2, 3, 5, 9].map((v) => medalFor(walls, v))).toEqual([0, 1, 1, 2, 3, 3]);
		expect([0, 70, 40, 25, 10].map((v) => medalFor(quick, v))).toEqual([0, 0, 1, 2, 3]);
		expect(goalText(walls, 3)).toBe("Put them through 5 buildings in one round");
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
});

describe("the ladder", () => {
	it("has seven opponents, each with a style the AI knows and a hero's body", async () => {
		expect(ROSTER.length).toBe(7);
		expect(ROSTER.filter((o) => o.rival).length).toBe(1);
		for (const o of ROSTER) {
			const def = opponentDef(o);
			const body = heroes()[o.body] as FighterDef;
			expect(def.name).toBe(o.name);
			expect(def.maxHp).toBe(body.maxHp);
			expect(def.radius).toBe(body.radius);
			expect(def.look.cape?.length).toBe(body.look.cape?.length);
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
