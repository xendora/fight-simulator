import { describe, expect, it } from "vitest";
import { better, CHALLENGES, goalOf, medalFor } from "../src/content/challenges";
import { heroes } from "../src/content/fighters";
import { ASKS, GOALS } from "../src/content/goals";
import { doesGoal, GOAL_KINDS, type Goal, goalsNow, goalWords, neverLanded } from "../src/progress/goals";
import {
	blankProfile,
	bothNews,
	exportCode,
	type FightRecord,
	importCode,
	type Profile,
	readProfile,
	recordFight,
} from "../src/progress/profile";
import { FightTally, FULL_STRINGS, fullStringsFor, type RoundStats, stringId } from "../src/progress/tally";

/** A round as the tally would give it, with only what a test cares about filled in. */
function round(over: Partial<RoundStats> = {}): RoundStats {
	const t = new FightTally();
	t.reset(0);
	return { ...t.finish({ winner: 0, how: "ko", perfect: false }, 3000), score: 0, ...over };
}

/** A fight of these rounds, begun and folded in as the game does (as Kestrel, unless it's said who). */
function play(p: Profile, rounds: Partial<RoundStats>[], hero = "Kestrel") {
	p.goals.now = goalsNow(p);
	p.last.hero = hero;
	const f: FightRecord = { kind: "match", hero, level: "normal", rounds: rounds.map(round), won: true, score: 0 };
	return recordFight(p, f, "2026-12-14");
}

const ask = (id: string) => CHALLENGES.find((c) => c.id === id) as (typeof CHALLENGES)[number];
const up = (o: Partial<Goal>): Goal => ({ what: "longCombo", n: 5, hero: "", fights: 0, ...o });

describe("three goals of their own", () => {
	it("somebody new has three: something easy, something as another hero, and a string", () => {
		const p = blankProfile();
		const g = goalsNow(p);
		expect(Object.keys(g)).toEqual(["past", "least", "string"]);
		expect(g.past).toEqual(up({ what: "longCombo", n: 4 }));
		// (They start as the first hero, so the one they've been least is one of the others.)
		expect(g.least).toEqual(up({ what: "demolition", n: 20, hero: "Basalt" }));
		expect(g.string).toEqual(up({ what: "P P P P", n: 1 }));
		// They're worked out, not drawn: asked for again, they're the same.
		expect(goalsNow(readProfile(JSON.stringify(p)))).toEqual(g);
		const words = GOAL_KINDS.map((k) => goalWords(g[k], (s) => s.toLowerCase()));
		expect(words).toEqual([
			"Land a combo of 4 hits",
			"As Basalt: break 20 pieces of the city in one round",
			"Land the whole of p p p p",
		]);
	});

	it("done in any round of a fight, one pays into the mastery of whoever did it, and another takes its place", () => {
		const p = blankProfile();
		const news = play(p, [{ bestCombo: 2, score: 1500 }, { bestCombo: 4, strings: ["P P P P"], score: 500 }, {}]);
		expect(news.goals.map((g) => [g.kind, g.goal.what, g.goal.n])).toEqual([
			["past", "longCombo", 4],
			["string", "P P P P", 1],
		]);
		expect(p.mastery).toEqual({ Kestrel: 2 * GOALS.pays });
		expect(p.goals.done).toBe(2);
		const next = goalsNow(p);
		expect(next.past.what).not.toBe("longCombo");
		expect(next.string.what).not.toBe("P P P P");
		// The one for Basalt wasn't his to do: it's still up, a fight older.
		expect(next.least).toEqual(up({ what: "demolition", n: 20, hero: "Basalt", fights: 1 }));
	});

	it("what's asked is a little more than they've been doing lately, whatever their record", () => {
		// (What they do goes up, and then down again: the goal goes with it.)
		const at = (...combos: number[]) => {
			const p = blankProfile();
			for (const bestCombo of combos) play(p, [{ bestCombo }]);
			// (The next to come round to a combo.)
			Object.assign(p.goals, { now: {}, past: {} });
			return goalsNow(p).past;
		};
		expect(at(5, 5, 6, 7, 7, 8)).toEqual(up({ n: 8 }));
		expect(at(5, 5, 6, 7, 7, 8, 9, 9, 10)).toEqual(up({ n: 10 }));
		expect(at(15, 14, 16, 5, 5, 5, 6, 6, 6)).toEqual(up({ n: 7 }));
		// One great round doesn't put it out of reach, and somebody who can hardly do it is asked for the least.
		expect(at(5, 5, 5, 5, 5, 20)).toEqual(up({ n: 6 }));
		expect(at(1, 1, 1)).toEqual(up({ n: 4 }));
		// A big number comes out round.
		const p = blankProfile();
		for (const score of [5210, 4875, 6123]) play(p, [{ score }]);
		p.goals.now = {};
		p.goals.past = { past: ASKS.findIndex((a) => a.id === "score") };
		expect(goalsNow(p).past).toMatchObject({ what: "score", n: 5250 });
		expect(goalWords(goalsNow(p).past, String)).toBe("Score 5,250 in one round");
	});

	it("one that isn't done makes way after a few fights, and pays nothing", () => {
		const p = blankProfile();
		const seen: Goal[] = [];
		for (let i = 0; i < GOALS.stands * 3; i++) {
			seen.push(goalsNow(p).past);
			expect(play(p, [{}]).goals).toEqual([]);
		}
		expect(seen.map((g) => g.fights)).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]);
		expect(new Set(seen.map((g) => g.what)).size).toBe(3);
		expect(p.goals.done).toBe(0);
		expect(p.mastery).toEqual({ Kestrel: 0 });
	});

	it("one is for the hero they've been least, and done only as them", () => {
		const p = blankProfile();
		Object.assign(p.mastery, { Kestrel: 90000, Basalt: 40000, Vesper: 12000 });
		p.last.hero = "Kestrel";
		expect(goalsNow(p).least.hero).toBe("Vesper");
		const { n } = goalsNow(p).least;
		expect(play(p, [{ chunks: n }]).goals).toEqual([]);
		expect(play(p, [{ chunks: n }], "Vesper").goals.map((g) => g.goal.hero)).toEqual(["Vesper"]);
		// (Playing as the one they've been least, it's for the next.)
		p.goals.now = {};
		expect(goalsNow(p).least.hero).toBe("Basalt");
		// As somebody they hardly play, what they usually do is enough.
		for (const chunks of [80, 41, 7, 44, 90, 47]) play(p, [{ chunks }]);
		Object.assign(p.goals, { now: {}, past: {} });
		expect(goalsNow(p).least).toMatchObject({ what: "demolition", n: 40 });
	});

	it("strings they've never landed: the ones they can do as who they are first, then the others' own", () => {
		const p = blankProfile();
		const all = new Set(FULL_STRINGS.map(stringId));
		for (const h of heroes()) {
			const left = neverLanded(p, h.name);
			expect(new Set(left.map((s) => s.what))).toEqual(all);
			const can = new Set(fullStringsFor(h.moveset).map(stringId));
			expect(left.slice(0, can.size).every((s) => can.has(s.what) && (s.hero === "" || s.hero === h.name))).toBe(true);
			// Whoever it's said to be for can do it, and anybody can if it's for nobody in particular.
			for (const s of left) {
				for (const x of s.hero === "" ? heroes() : heroes().filter((y) => y.name === s.hero)) {
					expect(fullStringsFor(x.moveset).map(stringId)).toContain(s.what);
				}
			}
		}
		// Landed, a string is never asked for again; and with none left it's something else that's asked.
		const landed: string[] = [];
		while (landed.length < all.size) {
			const { what, hero } = goalsNow(p).string;
			expect(landed).not.toContain(what);
			landed.push(what);
			expect(play(p, [{ strings: [what] }], hero || "Kestrel").goals.map((g) => g.goal.what)).toContain(what);
		}
		expect(ASKS.map((a) => a.id)).toContain(goalsNow(p).string.what);
	});

	it("no two ask for the same, nor one for what the one before it did, and everything comes round", () => {
		const p = blankProfile();
		const asked = new Set<string>();
		const some = (n: number) => Array<string>(n).fill("x");
		let done = 0;
		for (let i = 0; i < 200; i++) {
			const g = goalsNow(p);
			const what = GOAL_KINDS.map((k) => g[k].what);
			expect(new Set(what).size, what.join(", ")).toBe(3);
			for (const w of what) asked.add(w);
			// (Every other fight goes better than any before it, and does whatever's asked of whoever they are.)
			const n = 40 + i;
			const lots = { bestCombo: n, moves: some(n), score: n * 1000, counters: n, techniques: some(n), chunks: n * 100 };
			const more = { buildings: some(n), finishes: some(n), parries: n, airHits: n, strings: [g.string.what] };
			const well = i % 2 === 0;
			play(p, [well ? { ...lots, ...more } : {}], g.least.hero);
			if (well) done += GOAL_KINDS.filter((k) => g[k].hero === "" || g[k].hero === g.least.hero).length;
			expect(p.goals.done).toBe(done);
			const then = goalsNow(p);
			for (const k of GOAL_KINDS) if (then[k].fights === 0) expect(then[k].what).not.toBe(g[k].what);
		}
		expect(done).toBeGreaterThan(200);
		for (const a of ASKS) expect(asked, a.id).toContain(a.id);
		for (const s of FULL_STRINGS) expect(asked, stringId(s)).toContain(stringId(s));
	});

	it("everything a goal can ask more of is counted up, and reads right for any number", () => {
		for (const a of ASKS) {
			const c = ask(a.id);
			expect(better(c, a.from + a.more, a.from), a.id).toBe(true);
			expect([c.byLevel ?? false, c.lower ?? false]).toEqual([false, false]);
			expect(a.from).toBeGreaterThanOrEqual(1);
			// (No harder to begin with than the challenge's own bronze.)
			expect(a.from, a.id).toBeLessThan(c.tiers[0]);
			expect(goalOf(c, a.from)).not.toMatch(/[{}]/);
		}
		expect(goalOf(ask("throughWalls"), 1)).toBe("Put them through 1 building in one round");
		expect(goalOf(ask("throughWalls"), 2)).toBe("Put them through 2 buildings in one round");
		expect(doesGoal(up({ n: 5 }), round({ bestCombo: 5 }), "Vesper", "gentle")).toBe(true);
		expect(doesGoal(up({ n: 5 }), round({ bestCombo: 4 }), "Vesper", "gentle")).toBe(false);
		expect(doesGoal(up({ n: 5, hero: "Basalt" }), round({ bestCombo: 9 }), "Vesper", "gentle")).toBe(false);
	});

	it("kept between visits and in a save code; a profile from before them has three all the same, and an odd one is mended", () => {
		const p = blankProfile();
		play(p, [{ bestCombo: 4 }]);
		expect(readProfile(JSON.stringify(p)).goals).toEqual(p.goals);
		expect(importCode(exportCode(p))?.goals).toEqual(p.goals);
		const old = JSON.parse(JSON.stringify(blankProfile())) as Partial<Profile>;
		delete old.goals;
		old.fights = 40;
		expect(goalsNow(readProfile(JSON.stringify(old)))).toEqual(goalsNow(blankProfile()));
		// Asking for what isn't in the game, for somebody who isn't, or not a goal at all: another is set.
		const odd = {
			past: { what: "flying", n: 3, hero: "", fights: 0 },
			least: { what: "longCombo", n: 3, hero: "Nobody", fights: 0 },
			string: 7,
		};
		const mended = readProfile(
			JSON.stringify({ goals: { now: odd, past: "x", done: "many", lately: { longCombo: 4 } } }),
		);
		expect(goalsNow(mended)).toEqual(goalsNow(blankProfile()));
		expect(play(mended, [{ bestCombo: 9 }]).goals.map((g) => g.kind)).toEqual(["past"]);
		expect(mended.goals.lately.longCombo).toEqual([9]);
	});

	it("begun before there were any goals to keep, a fight does the ones there'd have been", () => {
		// (The string is one they'd never landed till this very fight, whose records say now that they have.)
		const rounds = [round({ strings: ["P P P P"] })];
		const p = blankProfile();
		const f: FightRecord = { kind: "match", hero: "Kestrel", level: "normal", rounds, won: true, score: 0 };
		expect(recordFight(p, f, "2026-12-14").goals.map((g) => g.goal.what)).toEqual(["P P P P"]);
		expect(p.records.strings).toEqual(["P P P P"]);
	});

	it("news of one from a fight whose result was never seen is told with the next one's", () => {
		const p = blankProfile();
		const first = play(p, [{ bestCombo: 4 }]);
		const then = play(p, [{ strings: ["P P P P"] }]);
		expect(bothNews(first, then).goals.map((g) => g.goal.what)).toEqual(["longCombo", "P P P P"]);
	});
});

describe("the challenges' medals, now their marks are higher", () => {
	it("one already won stays won, whatever it takes now", () => {
		const p = blankProfile();
		// (What six hits, thirty pieces of the city and forty seconds once earned.)
		p.medals = {
			longCombo: { medal: 1, best: 6 },
			demolition: { medal: 1, best: 31 },
			quickKo: { medal: 1, best: 39 },
		};
		for (const [id, m] of Object.entries(p.medals)) expect(medalFor(ask(id), m.best), id).toBe(0);
		const kept = readProfile(JSON.stringify(p));
		play(kept, [{ bestCombo: 7, chunks: 12, seconds: 36 }]);
		expect(kept.medals.longCombo).toEqual({ medal: 1, best: 7 });
		expect(kept.medals.demolition).toEqual({ medal: 1, best: 31 });
		expect(kept.medals.quickKo).toEqual({ medal: 1, best: 36 });
	});

	it("clean hands takes something broken as well: winning a round where nothing much happened isn't it", () => {
		const c = ask("cleanHands");
		const won = { won: true, bystanders: 0, injured: 0 };
		expect(c.measure(round({ ...won, chunks: 0 }), "normal")).toBe(0);
		expect(c.measure(round({ ...won, chunks: 10 }), "normal")).toBe(2);
		expect(c.measure(round({ ...won, chunks: 10, bystanders: 1 }), "normal")).toBe(0);
		expect(c.measure(round({ ...won, chunks: 10, injured: 1 }), "normal")).toBe(0);
		expect(c.measure(round({ won: false, bystanders: 0, chunks: 40 }), "normal")).toBe(0);
	});
});
