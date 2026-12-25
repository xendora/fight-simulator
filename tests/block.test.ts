import { describe, expect, it } from "vitest";
import { AI_LEVELS, type AiLevel, DIFFICULTIES, type Difficulty } from "../src/content/ai";
import { BLOCK, HOME, LAST, nightAt, PLACES, type Place, placeBy, placeOfTheirs, TOLD } from "../src/content/block";
import { STARTS, standingAt } from "../src/content/city";
import { type Opponent, opponentById, RIVAL, ROSTER, raised } from "../src/content/ladder";
import { levelNumber } from "../src/content/levels";
import {
	backOn,
	fightOn,
	isHeld,
	nextUp,
	placeRecord,
	readPlaces,
	recordNight,
	todaysPlace,
	toOpen,
	wonOn,
} from "../src/progress/block";
import { type Daily, dailyFor } from "../src/progress/daily";
import {
	blankProfile,
	bothNews,
	exportCode,
	type FightRecord,
	importCode,
	type Profile,
	readProfile,
	recordDay,
	recordFight,
} from "../src/progress/profile";
import { FightTally, type RoundStats } from "../src/progress/tally";
import { MAP_SHAPE, onMap } from "../src/ui/blockMap";

/**
 * The block (src/content/block.ts, src/progress/block.ts): whose each place
 * is, what's next, and what's kept of each.
 */

const TODAY = "2026-12-14";
const today = dailyFor(TODAY);
const HARDEST = DIFFICULTIES.at(-1) as Difficulty;

/** A round as the tally would give it, with only what a test cares about filled in. */
function round(over: Partial<RoundStats> = {}): RoundStats {
	const t = new FightTally();
	t.reset(0);
	return { ...t.finish({ winner: 0, how: "ko", perfect: false }, 3000), score: 0, ...over };
}

const place = (by: string) => placeBy(by) as Place;
const who = (id: string) => opponentById(id) as Opponent;

/** A fight against one of them, folded in as the game does: won in two rounds, unless it's said how it went. */
function meet(p: Profile, id: string, o: Partial<FightRecord> = {}, day = TODAY) {
	const f: FightRecord = {
		kind: "match",
		hero: "Kestrel",
		foe: id,
		level: who(id).rating,
		rounds: [round(), round()],
		won: true,
		score: 0,
		...o,
	};
	return recordFight(p, f, day);
}

/** A profile with these of them beaten. */
function having(...ids: string[]): Profile {
	const p = blankProfile();
	for (const id of ids) meet(p, id);
	return p;
}

/** The fight the map would start at a place, won. */
const take = (p: Profile, at: Place) => {
	const owner = at.owner as Opponent;
	return meet(p, owner.id, { level: fightOn(p, at) ?? owner.rating, places: [at.by, at.by] });
};

describe("the map", () => {
	it("has every place a round can start in, once each: home, and one for each of the named opponents", () => {
		expect(PLACES.map((x) => x.by).sort()).toEqual(STARTS.map((s) => s.by).sort());
		for (const x of PLACES) {
			expect(STARTS[x.start]?.by).toBe(x.by);
			expect(BLOCK.rows[x.row]?.[x.col]?.by).toBe(x.by);
		}
		expect([HOME.by, HOME.owner]).toEqual(["Kiosk", null]);
		const theirs = PLACES.filter((x) => x !== HOME);
		expect(new Set(theirs.map((x) => x.owner?.id))).toEqual(new Set(ROSTER.map((o) => o.id)));
		// (Whose it is, is whose fights start there; and the last of them is the rival's.)
		for (const x of theirs) expect([x.by, x.owner?.corner]).toEqual([x.by, x.start]);
		expect([LAST.by, LAST.owner?.id]).toEqual(["Bank", RIVAL.id]);
	});

	it("has each one's flag where they'd fight there, and all of them in the picture, in the rows they're in", () => {
		for (const x of PLACES) {
			const [a, b] = standingAt(x.start);
			const [east, south] = x.flag;
			expect(Math.hypot(east - (a.x + b.x) / 2, south - (a.z + b.z) / 2), x.by).toBeLessThan(12);
			const { left, top } = onMap(...x.flag);
			// (With room for its plate, which is over it: that it's enough, and that none is over another, is measured in
			// e2e/block.spec.ts.)
			expect(left, x.by).toBeGreaterThan(12);
			expect(left, x.by).toBeLessThan(88);
			expect(top, x.by).toBeGreaterThan(18);
			expect(top, x.by).toBeLessThan(96);
		}
		for (const line of [0, 1, 2]) {
			const across = PLACES.filter((x) => x.row === line).map((x) => onMap(...x.flag).left);
			expect(across, `row ${line}`).toEqual([...across].sort((a, b) => a - b));
			const down = PLACES.filter((x) => x.col === line).map((x) => onMap(...x.flag).top);
			expect(down, `column ${line}`).toEqual([...down].sort((a, b) => a - b));
		}
		expect(MAP_SHAPE).toBeGreaterThan(1.2);
	});

	it("has a night of survival in the street wherever it's spent: what's up on a roof, no shade can climb to", () => {
		for (const x of PLACES) expect([x.by, STARTS[nightAt(x)]?.roof]).toEqual([x.by, undefined]);
		expect(PLACES.filter((x) => nightAt(x) !== x.start).map((x) => x.by)).toEqual(["Rooftop"]);
		expect(STARTS[nightAt(place("Rooftop"))]?.by).toBe("Warehouse");
	});
});

describe("whose each place is", () => {
	it("whoever beats its owner has it, in any kind of fight there is, and it's never lost again", () => {
		for (const kind of ["match", "ladder", "survival", "daily"] as const) {
			const p = blankProfile();
			expect(isHeld(p, place("Diner"))).toBe(false);
			expect(meet(p, "rampart", { kind, won: false }).beaten).toEqual([]);
			expect(isHeld(p, place("Diner")), kind).toBe(false);
			expect(meet(p, "rampart", { kind }).beaten).toEqual(["rampart"]);
			expect(isHeld(p, place("Diner")), kind).toBe(true);
			// (Said the once; and beaten by them after it, the place is still theirs.)
			expect(meet(p, "rampart", { kind }).beaten).toEqual([]);
			expect(meet(p, "rampart", { kind, won: false }).beaten).toEqual([]);
			expect(PLACES.filter((x) => isHeld(p, x)).map((x) => x.by)).toEqual(["Kiosk", "Diner"]);
		}
	});

	it("the last of them is shut till four of the others are taken, and open from then on", () => {
		const others = ROSTER.filter((o) => !o.rival).map((o) => o.id);
		for (const order of [others, [...others].reverse()]) {
			const p = blankProfile();
			const open = order.map((id) => {
				const { block } = meet(p, id);
				return [toOpen(p, LAST), block.opened, block.whole];
			});
			// (Said as it opens, and not again.)
			expect(open).toEqual([
				[3, false, false],
				[2, false, false],
				[1, false, false],
				[0, true, false],
				[0, false, false],
				[0, false, false],
				[0, false, false],
			]);
			expect(meet(p, RIVAL.id).block).toEqual({ opened: false, whole: true, held: null });
			expect(meet(p, RIVAL.id).block.whole).toBe(false);
		}
		for (const x of PLACES) if (x !== LAST) expect([x.by, toOpen(blankProfile(), x)]).toEqual([x.by, 0]);
	});

	it("whoever has beaten her elsewhere has it already, however few of the others they have", () => {
		const p = having("tinder", RIVAL.id);
		expect([isHeld(p, LAST), toOpen(p, LAST)]).toEqual([true, 0]);
		// (And it doesn't open again as the fourth of them is taken.)
		expect(["magpie", "bulwark", "clamp", "comet"].map((id) => meet(p, id).block.opened)).not.toContain(true);
	});
});

describe("what's next", () => {
	it("is right at each step, from nothing taken to all of it, with the last one opening at four", () => {
		const p = blankProfile();
		const said: string[] = [];
		const brief: string[] = [];
		for (let i = 0; i < ROSTER.length; i++) {
			const next = nextUp(p, today);
			expect([next.what, isHeld(p, next.place), toOpen(p, next.place)]).toEqual(["take", false, 0]);
			said.push(next.said);
			brief.push(next.brief);
			const { beaten, block } = take(p, next.place);
			expect(beaten).toEqual([next.place.owner?.id]);
			expect([block.opened, block.whole], next.place.by).toEqual([i === BLOCK.opens - 1, i === ROSTER.length - 1]);
		}
		expect(said).toEqual([
			"Take the Newsstand from Tinder. They're the gentlest of them.",
			"Next, take the Warehouse from Magpie. Three more and the Bank opens.",
			"Next, take the Apartments from Bulwark. Two more and the Bank opens.",
			"Next, take the Corner shop from Clamp. One more and the Bank opens.",
			"Next, take the Offices from Comet. The Bank is open too, if you'd rather meet Nightjar.",
			"Next, take the Rooftop from Heron. The Bank is open too, if you'd rather meet Nightjar.",
			"Next, take the Diner from Rampart. The Bank is open too, if you'd rather meet Nightjar.",
			"Only the Bank is left. Take it from Nightjar, and the whole block is yours.",
		]);
		expect([brief[0], brief[7]]).toEqual([
			"Tinder, at the Newsstand · none of 8 places taken",
			"Nightjar, at the Bank · 7 of 8 places taken",
		]);
		expect(nextUp(p, today).said).toBe("The whole block is yours. Tinder wants the Newsstand back, on level 3.");
	});

	it("and after that, each of them wants theirs back on a harder level, till there's none harder; then it's a best round", () => {
		const p = having(...ROSTER.map((o) => o.id));
		let asked = 0;
		let steps = 0;
		for (let next = nextUp(p, today); next.what === "again"; next = nextUp(p, today)) {
			const level = fightOn(p, next.place) as Difficulty;
			expect(next.said).toBe(
				`The whole block is yours. ${next.place.owner?.name} wants the ${next.place.by} back, on level ${levelNumber(level)}.`,
			);
			// (Always the lowest there is to ask for, and a step up from what they've won there.)
			expect(levelNumber(level)).toBeGreaterThanOrEqual(asked);
			expect(levelNumber(level)).toBe(levelNumber(wonOn(p, next.place).at(-1) as Difficulty) + 1);
			asked = levelNumber(level);
			const { block } = take(p, next.place);
			expect(block).toEqual({ opened: false, whole: false, held: { place: next.place.by, level } });
			// (Won on that one again, it's not said again.)
			expect(meet(p, next.place.owner?.id as string, { level }).block.held).toBeNull();
			steps++;
		}
		expect(steps).toBe(ROSTER.reduce((sum, o) => sum + DIFFICULTIES.length - levelNumber(o.rating), 0));
		for (const x of PLACES) if (x.owner) expect([x.by, backOn(p, x), fightOn(p, x)]).toEqual([x.by, null, HARDEST]);

		// (They were all beaten where they had their own place, with nothing scored: so there's a best to be set.)
		const none = nextUp(p, today);
		expect([none.what, none.said, none.brief]).toEqual([
			"best",
			"The whole block is yours, on every level there is. You've no best round at the Newsstand yet.",
			"All yours · no best round yet at the Newsstand",
		]);
		// The lowest of their bests, wherever that is.
		for (const [i, x] of PLACES.entries())
			meet(p, "tinder", {
				level: HARDEST,
				places: [x.by],
				rounds: [round({ score: x.by === "Diner" ? 1500 : 9000 + i })],
			});
		const last = nextUp(p, today);
		expect([last.what, last.place.by, last.said]).toEqual([
			"best",
			"Diner",
			"The whole block is yours, on every level there is. Your lowest best round is at the Diner: beat 1,500.",
		]);
		expect(last.brief).toBe("All yours · your lowest best round is at the Diner");
	});

	it("today's fight comes first from the second day on, till it's been fought", () => {
		const at = placeOfTheirs(today.opponent) as Place;
		expect(at.by).toBe("Warehouse");
		const p = having("tinder");
		// (On the day they start, what's next is theirs to take.)
		expect([nextUp(p, today).what, todaysPlace(p, today)]).toEqual(["take", at]);
		p.played.unshift("2026-12-13");
		const next = nextUp(p, today);
		expect([next.what, next.place, next.said]).toEqual([
			"today",
			at,
			"First, today's fight: Magpie, at the Warehouse. Your first try is the one that's kept.",
		]);
		// (For the title, which speaks of today's fight itself, it's what's after that.)
		expect([next.brief, nextUp(p, null).brief]).toEqual([
			"Magpie, at the Warehouse · 1 of 8 places taken",
			"Magpie, at the Warehouse · 1 of 8 places taken",
		]);
		recordDay(p, TODAY, 100, false);
		expect([nextUp(p, today).what, todaysPlace(p, today)]).toEqual(["take", null]);
		// Whoever a day is against has a place on the map.
		for (let day = 1; day <= 60; day++) {
			const d = dailyFor(new Date(Date.UTC(2026, 11, day)).toISOString().slice(0, 10));
			expect(todaysPlace(blankProfile(), d)?.owner?.id).toBe(d.opponent.id);
		}
	});

	it("is never missing, and always something they can do there and then, whatever they've done", () => {
		const days: (Daily | null)[] = [today, null];
		for (let which = 0; which < 2 ** ROSTER.length; which++) {
			const p = blankProfile();
			p.beaten = ROSTER.filter((_, i) => which & (1 << i)).map((o) => o.id);
			p.played = which % 3 ? ["2026-12-13"] : [];
			if (which % 5 === 0) recordDay(p, TODAY, 100, false);
			for (const daily of days) {
				const { what, place: at, said, brief } = nextUp(p, daily);
				expect(said).toMatch(/^[A-Z].*[.]$/);
				expect(said + brief).not.toMatch(/undefined|null|NaN|[!–—]/);
				expect(said).toContain(at.by);
				// (Today's fight can be fought wherever it is.)
				if (what === "today") expect(at).toBe(todaysPlace(p, today));
				else expect([at.owner?.name && said.includes(at.owner.name), toOpen(p, at)]).toEqual([true, 0]);
				expect(what === "take" && isHeld(p, at)).toBe(false);
				expect(what === "again").toBe(what !== "today" && p.beaten.length === ROSTER.length);
			}
		}
	});
});

describe("what's kept of a place", () => {
	it("the best round and the medals of the rounds fought there, in whatever kind of fight, and nothing of a bent one", () => {
		const p = blankProfile();
		meet(p, "clamp", {
			kind: "ladder",
			level: "hard",
			rounds: [round({ score: 3000, bestCombo: 13 }), round({ score: 8000 }), round({ score: 5000, parries: 3 })],
			places: ["Corner shop", "Bank", "Corner shop"],
		});
		const shop = placeRecord(p, place("Corner shop"));
		expect([shop.best, shop.medals.longCombo, (shop.medals.parries ?? 0) > 0]).toEqual([5000, 3, true]);
		expect([placeRecord(p, LAST).best, placeRecord(p, LAST).medals.longCombo]).toEqual([8000, undefined]);
		// (A lower one takes nothing away; one lost counts all the same; and somewhere there's no such place is let go.)
		meet(p, "clamp", {
			won: false,
			rounds: [round({ score: 100 }), round({ score: 6000 })],
			places: ["Bank", "Corner shop"],
		});
		meet(p, "clamp", { rounds: [round({ score: 90000 })], places: ["The moon"] });
		meet(p, "clamp", { rounds: [round({ score: 90000 })] });
		expect([placeRecord(p, LAST).best, placeRecord(p, place("Corner shop")).best]).toEqual([8000, 6000]);
		expect(Object.keys(p.places).sort()).toEqual(["Bank", "Corner shop"]);

		const was = structuredClone(p.places);
		meet(p, "clamp", { bent: true, level: HARDEST, rounds: [round({ score: 99000 })], places: ["Bank"] });
		expect(p.places).toEqual(was);
	});

	it("the levels its owner's been beaten on, wherever that was; and one from before that was kept was on their own", () => {
		const p = blankProfile();
		meet(p, "tinder", { kind: "survival", level: "fair" });
		meet(p, "tinder", { level: "easy" });
		expect(wonOn(p, place("Newsstand"))).toEqual(["easy", "fair"]);
		expect(backOn(p, place("Newsstand"))).toBe(DIFFICULTIES[levelNumber("fair")]);
		const old = blankProfile();
		old.beaten = ["rampart"];
		expect([wonOn(old, place("Diner")), backOn(old, place("Diner"))]).toEqual([["hard"], HARDEST]);
		// (Lasted out early on in survival, on a gentler level than their own: they want it back on their own.)
		const early = blankProfile();
		meet(early, "rampart", { kind: "survival", level: "gentle" });
		expect(backOn(early, place("Diner"))).toBe("hard");
		// Nobody's to begin with, or not theirs: it's not to be had back.
		expect([backOn(p, HOME), fightOn(p, HOME), backOn(p, LAST), fightOn(p, LAST)]).toEqual([null, null, null, null]);
	});

	it("the most waves won in a night there", () => {
		const p = blankProfile();
		recordNight(p, "Kiosk", 3);
		recordNight(p, "Kiosk", 2);
		recordNight(p, "Diner", 1);
		recordNight(p, "The moon", 9);
		expect(PLACES.map((x) => placeRecord(p, x).waves).filter(Boolean)).toEqual([3, 1]);
	});

	it("is read back as it was kept, and shrugs off junk", () => {
		const p = blankProfile();
		take(p, place("Newsstand"));
		meet(p, "clamp", { rounds: [round({ score: 4000, bestCombo: 9 })], places: ["Corner shop"] });
		recordNight(p, "Newsstand", 2);
		expect(readProfile(JSON.stringify(p))).toEqual(p);
		// (A save code carries it.)
		expect(importCode(exportCode(p))).toEqual(p);
		const odd = {
			Kiosk: { best: "lots", medals: { longCombo: 9, style: -1, parries: "x" }, waves: 2.5, levels: "all" },
			Bank: { best: 700, levels: ["hard", "easy", "divine", 4], extra: 1 },
			Diner: 4,
			"The moon": { best: 1 },
		};
		expect(readPlaces(odd)).toEqual({
			Kiosk: { best: 0, medals: { longCombo: 3 }, waves: 2, levels: [] },
			Bank: { best: 700, medals: {}, waves: 0, levels: ["easy", "hard"] },
		});
		for (const junk of [null, 7, "x", [], [{}]]) expect(readPlaces(junk)).toEqual({});
	});

	it("a profile, or a save code, from before the map has theirs as it first opens, and loses nothing", () => {
		const p = blankProfile();
		for (const id of ["tinder", "magpie", "bulwark", "clamp"])
			meet(p, id, { kind: "ladder", rounds: [round({ score: 2500 })] }, "2026-12-10");
		p.ladder = { runs: 3, best: 4, bestScore: 20000, cleared: 0 };
		const { places: _, ...before } = p;
		const read = [readProfile(JSON.stringify(before)), importCode(exportCode(before as Profile)) as Profile];
		for (const old of read) {
			expect(old).toEqual({ ...before, places: {} });
			expect(PLACES.filter((x) => isHeld(old, x)).map((x) => x.by)).toEqual([
				"Corner shop",
				"Kiosk",
				"Apartments",
				"Newsstand",
				"Warehouse",
			]);
			recordDay(old, TODAY, 100, true);
			expect(nextUp(old, today).said).toBe(
				"Next, take the Offices from Comet. The Bank is open too, if you'd rather meet Nightjar.",
			);
		}
		// And one from before it was kept who'd been beaten: by the rungs climbed.
		const { beaten: __, ...older } = before;
		expect(toOpen(readProfile(JSON.stringify(older)), LAST)).toBe(0);
	});

	it("two fights' news of it told together leave nothing out", () => {
		const p = having("tinder", "magpie", "bulwark");
		const both = bothNews(meet(p, "clamp"), meet(p, "tinder", { level: "hard" }));
		expect(both.beaten).toEqual(["clamp"]);
		expect(both.block).toEqual({ opened: true, whole: false, held: { place: "Newsstand", level: "hard" } });
	});
});

describe("what's said", () => {
	it("of the place taken, reads right for each of them", () => {
		expect(PLACES.flatMap((x) => (x.owner ? [TOLD.taken(x, x.owner)] : [])).slice(0, 4)).toEqual([
			"Beaten · Clamp: the Corner shop is yours, and you can meet them in a match, too",
			"Beaten · Bulwark: the Apartments are yours, and you can meet them in a match, too",
			"Beaten · Nightjar: the Bank is yours, and you can meet her in a match, too",
			"Beaten · Tinder: the Newsstand is yours, and you can meet them in a match, too",
		]);
	});
});

describe("an opponent on a harder level", () => {
	it("is themselves, and better or as good at everything they aren't worse at by their own way of fighting", () => {
		// (Of each number, which way is better: as it goes from easy to hard.)
		const first = (l: Readonly<AiLevel>, what: keyof AiLevel) => {
			const n = l[what];
			return Number(Array.isArray(n) ? n[0] : n);
		};
		for (const o of ROSTER) {
			for (const level of DIFFICULTIES.slice(levelNumber(o.rating))) {
				const up = raised(o, level);
				expect([up.id, up.rating, up.corner, up.light, up.colors]).toEqual([o.id, level, o.corner, o.light, o.colors]);
				expect([up.level.style, up.level.signature]).toEqual([o.level.style, o.level.signature]);
				for (const what of Object.keys(AI_LEVELS[level]) as (keyof AiLevel)[]) {
					const way = Math.sign(first(AI_LEVELS.hard, what) - first(AI_LEVELS.easy, what));
					const [own, now, was, asks] = [o.level, up.level, AI_LEVELS[o.rating], AI_LEVELS[level]].map((l) =>
						first(l, what),
					);
					const label = `${o.name} on ${level}: ${what}`;
					expect((Number(now) - Number(own)) * way, label).toBeGreaterThanOrEqual(0);
					// (Where they were as good as their level or better, they're as good as this one.)
					if ((Number(own) - Number(was)) * way >= 0)
						expect((Number(now) - Number(asks)) * way, label).toBeGreaterThanOrEqual(0);
				}
			}
			expect(raised(o, o.rating).level).toEqual(o.level);
		}
	});
});
