import { afterEach, describe, expect, it } from "vitest";
import type { App } from "../src/app";
import { AI_LEVELS } from "../src/content/ai";
import { testArena } from "../src/content/arena";
import { CHALLENGES, goalText, medalFor } from "../src/content/challenges";
import { cityArena, startFor } from "../src/content/city";
import { type FighterDef, heroes } from "../src/content/fighters";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { FEATS, featTier, masteryLevel, masteryPoints, masteryTitle } from "../src/content/mastery";
import { MOVES, type MoveId } from "../src/content/moves";
import { RANKS, rankOf, STYLE } from "../src/content/score";
import { SUITS, suitsFor, wearing } from "../src/content/suits";
import { waveOf } from "../src/content/survival";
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
	readProfile,
	recordDay,
	recordFight,
	type Store,
	saveProfile,
	streak,
	UNREAD_KEY,
	visitSeed,
} from "../src/progress/profile";
import { blowKind, FightTally, FULL_STRINGS, type RoundStats } from "../src/progress/tally";
import { TRIALS, TrialRun } from "../src/progress/trial";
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
		const z = bank.center.z - bank.size.z / 2 - 2.5;
		arena.spawns = [
			{ x, y: 0, z: z - 6 },
			{ x, y: 0, z },
		];
		arena.props = [];
		const sim = await Sim.create({ arena });
		sims.push(sim);
		for (let i = 0; i < 10; i++) sim.step([NEUTRAL, NEUTRAL]);
		sim.drainEvents();
		const them = sim.fighters[1];
		them.lastHit = { tick: sim.tick, dirX: 0, dirZ: 1, strength: 1, height: 1, blocked: false, by };
		setAction(them, "launched");
		them.vel.z = 22;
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
			fight([round({ buildings: ["Bank", "Diner"], counters: 7, parries: 3, bestCombo: 10, bestRank: 4 })], {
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
			daily: null,
			ladder: null,
			survival: null,
			settings: { difficulty: "normal" },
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
		one.keeper.passTrial("P P P P");
		two.fight({ score: 800, bestCombo: 4, hits: 7 }, false);
		two.keeper.passTrial("K K");
		one.fight({ score: 100, hits: 1 });
		const p = shelf.profile;
		expect([p.fights, p.wins]).toEqual([3, 2]);
		expect(p.totals.hits).toBe(18);
		expect(p.mastery.Kestrel).toBe(1400);
		expect(p.records.bestFight).toBe(800);
		expect(p.records.bestCombo).toBe(9);
		expect(p.trials).toEqual(["P P P P", "K K"]);
		expect(p.played).toEqual(["2026-12-14"]);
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
		// One match a visit, the first round of it is fought in all eight places before any again.
		const places = Array.from({ length: 8 }, (_, begun) => startFor(visitSeed({ ...shelf.profile.last, begun }) + 1));
		expect(new Set(places).size).toBe(8);
	});

	it("a hero, a level or an opponent that isn't there any more is let go of", () => {
		const shelf = new Shelf();
		const p = blankProfile();
		p.last = { begun: 2, lights: 9, hero: "Nobody", foe: "Kestrel", level: "brutal" };
		shelf.setItem(PROFILE_KEY, JSON.stringify(p));
		const { app, keeper } = tab(shelf);
		expect([app.playerHero, app.foeHero, keeper.level]).toEqual([0, null, "normal"]);
		// (And a profile from before any of this was kept.)
		const { last: _, ...old } = p;
		expect(readProfile(JSON.stringify(old)).last).toEqual(blankProfile().last);
	});

	it("a save code loaded takes the place of what was there, and is what the next fight is added to", () => {
		const shelf = new Shelf();
		const { keeper, fight } = tab(shelf);
		fight({ score: 500 });
		const other = blankProfile();
		other.fights = 40;
		keeper.replace(other);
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
		expect([0, 1, 2, 3, 4, 9].map((v) => medalFor(walls, v))).toEqual([0, 1, 2, 2, 3, 3]);
		expect([0, 70, 40, 25, 10].map((v) => medalFor(quick, v))).toEqual([0, 0, 1, 2, 3]);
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
		const FIELD = 6;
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
