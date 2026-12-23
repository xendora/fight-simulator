import { describe, expect, it } from "vitest";
import { STARTS } from "../src/content/city";
import { LIGHT_CHOICES } from "../src/content/lights";
import { isBent, LENGTHS, lightOf, PLAIN_TERMS, placeOf, readTerms, type Terms, termsSaid } from "../src/content/terms";
import { TWISTS } from "../src/content/twists";
import { Match } from "../src/match";

/** A match's terms: where, in what light, by which rules and how many rounds (see src/content/terms.ts). */

const every: Terms[] = ["", ...STARTS.map((s) => s.by)].flatMap((place) =>
	LIGHT_CHOICES.flatMap((light) =>
		TWISTS.flatMap(({ id }) => LENGTHS.map(({ wins }) => ({ place, light, twist: id, wins }))),
	),
);

describe("a match's terms", () => {
	it("are read back as they were kept, and whatever isn't there any more is left as it comes", () => {
		for (const t of every) expect(readTerms(t)).toEqual(t);
		expect(readTerms({ place: "The moon", light: "eclipse", twist: "onFire", wins: 9 })).toEqual(PLAIN_TERMS);
		expect(readTerms({ place: "Bank", light: "", twist: "", wins: 0 })).toEqual({ ...PLAIN_TERMS, place: "Bank" });
	});

	it("say where every round of it is, and in what light, or leave it to come as it does", () => {
		expect(placeOf(PLAIN_TERMS)).toBeNull();
		expect(STARTS.map(({ by }) => placeOf({ ...PLAIN_TERMS, place: by }))).toEqual(STARTS.map((_, i) => i));
		const lights = LIGHT_CHOICES.map((light) => lightOf({ ...PLAIN_TERMS, light }));
		// (As it comes is nothing said of it, which isn't the same as the look's own afternoon.)
		expect(lights).toEqual([undefined, null, "day", "evening", "night", "rain", "nightRain"]);
	});

	it("read as a line with all four in it, whoever it's against", () => {
		expect(termsSaid(PLAIN_TERMS, false)).toBe(
			"Somewhere new each round · the light as it comes · the usual rules · best of three, 90 seconds each",
		);
		expect(termsSaid(PLAIN_TERMS, true)).toBe(
			"Their own corner first · in their own light · the usual rules · best of three, 90 seconds each",
		);
		expect(termsSaid({ place: "Corner shop", light: "nightRain", twist: "shortFuse", wins: 1 }, true)).toBe(
			"By the corner shop · on a wet night · short fuse · one round, 25 seconds",
		);
		const lines = every.map((t) => termsSaid(t, false));
		expect(new Set(lines).size).toBe(every.length);
		for (const line of lines) {
			expect(line.split(" · ")).toHaveLength(4);
			expect(line).not.toMatch(/undefined|null|NaN/);
		}
	});

	it("bend a rule with any twist, and with nothing else", () => {
		expect(TWISTS.filter((t) => isBent({ ...PLAIN_TERMS, twist: t.id })).map((t) => t.id)).toEqual([
			"fullMeter",
			"shortFuse",
			"glassJaw",
			"longHaul",
		]);
		expect(isBent({ place: "Bank", light: "night", twist: "straight", wins: 3 })).toBe(false);
	});

	it("make a match as long as they say: the best of one, three or five", () => {
		for (const { wins, name } of LENGTHS) {
			const m = new Match(wins);
			let rounds = 0;
			const won = [0, 0];
			while (!m.decided) {
				m.phase = "fight";
				// (As close as it can be: turn and turn about.)
				const winner = (rounds++ % 2) as 0 | 1;
				won[winner] = (won[winner] ?? 0) + 1;
				m.endRound({ winner, how: "ko", perfect: false });
			}
			expect([m.winner, Math.max(...won)], name).toEqual([0, wins]);
			expect(rounds, name).toBe({ "One round": 1, "Best of three": 3, "Best of five": 5 }[name]);
		}
	});
});
