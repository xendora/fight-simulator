import { describe, expect, it } from "vitest";
import { AI_LEVELS, type AiLevel, DIFFICULTIES, type Difficulty } from "../src/content/ai";
import { CHALLENGES, goalText, medalFor } from "../src/content/challenges";
import { atLeast, LEVEL_NOTE, levelAfter, levelNumber, levelSaid } from "../src/content/levels";
import { SUITS } from "../src/content/suits";
import { waveOf } from "../src/content/survival";
import { blankProfile, earnedSuits } from "../src/progress/profile";
import { FightTally } from "../src/progress/tally";

/** The three the limits on one-button play are set for (`ai.buttons.test.ts`): the steps go between them. */
const NAMED: Partial<Record<Difficulty, AiLevel>> = {
	easy: {
		reaction: [17, 20],
		thinkEvery: [16, 26],
		defend: 0.35,
		parry: 0.15,
		duck: 0.15,
		turn: 0.15,
		recover: 0.35,
		burst: 0.2,
		comboFinish: 0.55,
		hitConfirm: false,
		letGo: 0.5,
		punish: 0.3,
		breakGrab: 0.2,
		aggression: 0.4,
		whim: 0.7,
		learn: 0.04,
	},
	normal: {
		reaction: [12, 15],
		thinkEvery: [10, 16],
		defend: 0.65,
		parry: 0.35,
		duck: 0.3,
		turn: 0.45,
		recover: 0.7,
		burst: 0.5,
		comboFinish: 0.75,
		hitConfirm: false,
		letGo: 0.9,
		punish: 0.65,
		breakGrab: 0.45,
		aggression: 0.6,
		whim: 0.4,
		learn: 0.08,
	},
	hard: {
		reaction: [8, 10],
		thinkEvery: [6, 10],
		defend: 0.88,
		parry: 0.6,
		duck: 0.4,
		turn: 0.7,
		recover: 0.9,
		burst: 0.7,
		comboFinish: 0.95,
		hitConfirm: true,
		letGo: 1,
		punish: 0.9,
		breakGrab: 0.7,
		aggression: 0.7,
		whim: 0.2,
		learn: 0.12,
	},
};

/** A level's numbers, each the way round that more is better. */
const good = (l: AiLevel): number[] => [
	-l.reaction[0],
	-l.reaction[1],
	-l.thinkEvery[0],
	-l.thinkEvery[1],
	l.defend,
	l.parry,
	l.duck,
	l.turn,
	l.recover,
	l.burst,
	l.comboFinish,
	Number(l.hitConfirm),
	l.letGo,
	l.punish,
	l.breakGrab,
	l.aggression,
	-l.whim,
	l.learn,
];

describe("the AI's eight levels", () => {
	it("easy, normal and hard are among them, just as they were", () => {
		expect(DIFFICULTIES).toHaveLength(8);
		for (const [name, level] of Object.entries(NAMED)) expect(AI_LEVELS[name as Difficulty], name).toEqual(level);
	});

	it("each is as good as the one below it at everything, and better at most of it", () => {
		for (const [i, name] of DIFFICULTIES.entries()) {
			const lower = DIFFICULTIES[i - 1];
			if (!lower) continue;
			const by = good(AI_LEVELS[name]).map((x, k) => x - (good(AI_LEVELS[lower])[k] as number));
			expect(Math.min(...by), `${name} against ${lower}`).toBeGreaterThanOrEqual(0);
			expect(by.filter((x) => x > 0).length, `${name} against ${lower}`).toBeGreaterThan(8);
		}
	});

	it("none of them is anything but a player's: seeing late, and with chances that are chances", () => {
		for (const name of DIFFICULTIES) {
			const { reaction, thinkEvery, hitConfirm: _, ...shares } = AI_LEVELS[name];
			// (A tenth of a second at the very best.)
			expect(reaction[0], name).toBeGreaterThanOrEqual(6);
			for (const [a, b] of [reaction, thinkEvery]) {
				expect(Number.isInteger(a) && Number.isInteger(b), name).toBe(true);
				expect(b, name).toBeGreaterThan(a);
			}
			for (const [k, x] of Object.entries(shares)) {
				expect(x, `${name}: ${k}`).toBeGreaterThan(0);
				expect(x, `${name}: ${k}`).toBeLessThanOrEqual(1);
			}
		}
	});

	it("each has a number, and a line of its own on what it's like", () => {
		expect(DIFFICULTIES.map(levelNumber)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
		expect(new Set(DIFFICULTIES.map((d) => LEVEL_NOTE[d])).size).toBe(8);
		expect([atLeast("tough", "normal"), atLeast("normal", "normal"), atLeast("fair", "normal")]).toEqual([
			true,
			true,
			false,
		]);
	});

	it("a match moves it a step at a time, and the result says so", () => {
		expect([levelAfter("fair", true), levelAfter("fair", false), levelAfter("fair", null)]).toEqual([
			"normal",
			"mild",
			"fair",
		]);
		expect([levelAfter("savage", true), levelAfter("gentle", false)]).toEqual(["savage", "gentle"]);
		const said = (level: Difficulty, won: boolean | null, follows = true) =>
			levelSaid(level, follows ? levelAfter(level, won) : level, won, follows);
		expect(said("fair", true)).toBe("Level 4, up to 5");
		expect(said("normal", false)).toBe("Level 5, down to 4");
		expect(said("normal", null)).toBe("Level 5");
		expect(said("savage", true)).toBe("Level 8, and there's none above it");
		expect(said("gentle", false)).toBe("Level 1, and there's none below it");
		// (Fixed by hand, there's nothing to say of it but what it was.)
		for (const won of [true, false, null]) expect(said("savage", won, false)).toBe("Level 8");
	});
});

describe("what goes by the level, for the steps between", () => {
	it("a medal is for its level or any harder", () => {
		const played = new FightTally().finish({ winner: 0, how: "ko", perfect: true }, 720);
		const r = { ...played, seconds: 12 };
		const flawless = CHALLENGES.find((c) => c.id === "perfect");
		if (!flawless?.byLevel) throw new Error("a perfect round doesn't go by the level");
		expect(DIFFICULTIES.map((d) => medalFor(flawless, flawless.measure(r, d)))).toEqual([0, 1, 1, 1, 2, 2, 3, 3]);
		expect([1, 2, 3].map((tier) => /\((.*)\)/.exec(goalText(flawless, tier))?.[1])).toEqual([
			"easy or harder",
			"normal or harder",
			"hard or harder",
		]);
		// (Lights out asks for normal, for any of its tiers.)
		const quick = CHALLENGES.find((c) => c.id === "quickKo");
		expect(DIFFICULTIES.map((d) => (quick?.measure(r, d) ?? 0) > 0)).toEqual(
			DIFFICULTIES.map((d) => atLeast(d, "normal")),
		);
	});

	it("so is a suit", () => {
		for (const suit of SUITS) {
			if (suit.unlock.kind !== "win") continue;
			const { level, hero } = suit.unlock;
			const earned = DIFFICULTIES.map((d) => {
				const p = blankProfile();
				p.byHero[`${hero}:${d}`] = { played: 1, won: 1 };
				return earnedSuits(p).includes(suit);
			});
			expect(earned, suit.id).toEqual(DIFFICULTIES.map((d) => atLeast(d, level)));
		}
	});

	it("survival's opponents get better a step at a time, and never worse", () => {
		const steps = Array.from({ length: 20 }, (_, i) => levelNumber(waveOf(i + 1).opponent.rating));
		for (const [i, n] of steps.entries()) {
			if (i > 0) expect(n - (steps[i - 1] as number), `wave ${i + 1}`).toBeGreaterThanOrEqual(0);
			if (i > 0) expect(n - (steps[i - 1] as number), `wave ${i + 1}`).toBeLessThanOrEqual(1);
		}
		// (From the very bottom to the very top.)
		expect([steps[0], steps.at(-1)]).toEqual([1, 8]);
	});
});
