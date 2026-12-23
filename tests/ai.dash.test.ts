import { describe, expect, it } from "vitest";
import { spar } from "../spar/sparring";
import { MOVES } from "../src/content/moves";
import { WHOLE_ROUNDS } from "./support/limits";

describe("the AI opponent", () => {
	it(
		"dashes in at every level, with something that lands as it gets there, and still does everything else",
		async () => {
			let everywhere = 0;
			// (The three the levels are made from, and the two that go beyond them: the rest are in between.)
			for (const level of ["gentle", "easy", "normal", "hard", "savage"] as const) {
				const counts: Record<string, number> = {};
				let ticks = 0;
				let landed = 0;
				for (let seed = 1; seed <= 8; seed++) {
					const r = await spar({
						seed,
						levels: [level, level],
						maxTicks: 60 * 60,
						watch: (sim, events) => {
							for (const e of events) {
								if (e.type === "hit" && e.move in MOVES && sim.fighters[e.attacker].action.dashed) landed++;
							}
						},
					});
					ticks += r.ticks;
					for (const [k, n] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + n;
				}
				// (Two and a half to ten a minute: often, but it isn't the only way it comes in. The gentlest is the one
				// at two and a half, over sixty fights, and eight of those can easily have under two.)
				const aMinute = (counts.dash ?? 0) / (ticks / 3600);
				expect(aMinute, level).toBeGreaterThan(level === "gentle" ? 1 : 2);
				expect(aMinute, level).toBeLessThan(13);
				expect(landed, level).toBeGreaterThan(0);
				everywhere += landed;
				// (It once crowded out everything else it does from out of reach: nobody threw a thing in ten fights.)
				expect(counts.propThrow ?? 0, level).toBeGreaterThan(0);
			}
			// (About one a fight, at any level; but eight fights at one of them can have as few as a couple.)
			expect(everywhere).toBeGreaterThan(8);
		},
		WHOLE_ROUNDS,
	);
});
