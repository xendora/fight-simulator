import { describe, expect, it } from "vitest";
import { Calls } from "../src/audio/calls";
import { Match, type RoundResult } from "../src/match";

/** What's called out of a match as it goes on, and of a movie (`Calls`): each thing once, and only as it comes. */

function listening() {
	const said: string[] = [];
	const calls = new Calls({
		sting: (what) => said.push(what),
		ended: (how, match) => said.push(`${match ? "match" : "round"} ${how}`),
	});
	/** A match goes on for so long, watched every frame; and what was said in that time. */
	const go = (m: Match, seconds: number, show = false) => {
		for (let t = 0; t < seconds * 60; t++) {
			m.update(1 / 60);
			calls.frame(m, false, show);
		}
		return said.splice(0);
	};
	return { calls, said, go };
}

const ko = (winner: 0 | 1 | null): RoundResult => ({ winner, how: winner === null ? "draw" : "ko", perfect: false });

describe("what's called out", () => {
	it("is each round and its 'Fight!', then nothing till it's over, and how it went", () => {
		const { go } = listening();
		const m = new Match();
		expect(go(m, 5)).toEqual(["round", "fight"]);
		// (However long they're at it: nobody has won anything.)
		expect(go(m, 60)).toEqual([]);
		m.endRound(ko(1));
		expect(go(m, 9)).toEqual(["round lose", "round", "fight"]);
		m.endRound(ko(null));
		expect(go(m, 9)).toEqual(["round draw", "round", "fight"]);
		m.endRound(ko(0));
		expect(go(m, 9)).toEqual(["round win", "round", "fight"]);
		// The one that decides it is told of the match, and the result comes up after.
		m.endRound(ko(0));
		expect(go(m, 20)).toEqual(["match win", "win"]);
		// And the next match starts again from the top.
		expect(go(new Match(), 30)).toEqual(["round", "fight"]);
	});

	it("is won, whoever won it, with nobody playing", () => {
		const { go } = listening();
		const m = new Match(1);
		expect(go(m, 20, true)).toEqual(["round", "fight"]);
		m.endRound(ko(1));
		expect(go(m, 20, true)).toEqual(["match win", "win"]);
	});

	it("is of a movie only that its fight is won, once", () => {
		const { calls, said } = listening();
		const watch = (won: boolean) => {
			for (let i = 0; i < 100; i++) calls.frame(null, won, false);
			return said.splice(0);
		};
		expect(watch(false)).toEqual([]);
		expect(watch(true)).toEqual(["round win"]);
		expect(watch(false)).toEqual([]);
		expect(watch(true)).toEqual(["round win"]);
	});
});
