import { describe, expect, it } from "vitest";
import { FEEL, type MatchResult, spar } from "../spar/sparring";
import { WHOLE_ROUNDS } from "./support/limits";

describe("the AI opponent", () => {
	it(
		"gets back into it: recovers from being knocked flying, the more often the better it is",
		async () => {
			const share = async (level: "easy" | "hard") => {
				let out = 0;
				let down = 0;
				for (let seed = 1; seed <= 6; seed++) {
					const r = await spar({ seed, levels: [level, level], maxTicks: 60 * 60 });
					out += r.counts.recover ?? 0;
					down += r.counts.knockdown ?? 0;
				}
				return out / (out + down);
			};
			const easy = await share("easy");
			const hard = await share("hard");
			expect(easy).toBeGreaterThan(0.05);
			expect(hard).toBeGreaterThan(easy + 0.2);
		},
		WHOLE_ROUNDS,
	);

	it(
		"trades blows: parries, ducks and strikes that meet all come up, and the lead changes hands",
		async () => {
			const counts: Record<string, number> = {};
			let changes = 0;
			let ticks = 0;
			for (let seed = 1; seed <= 8; seed++) {
				let last = -1;
				const r = await spar({
					seed,
					levels: ["hard", "hard"],
					maxTicks: 60 * 60,
					watch: (_sim, events) => {
						for (const e of events) {
							if (e.type === "dodge" && e.duck) counts.duck = (counts.duck ?? 0) + 1;
							if (e.type === "parry" && e.reeling) counts.turned = (counts.turned ?? 0) + 1;
							if (e.type !== "hit" || e.damage <= 0) continue;
							if (last >= 0 && last !== e.attacker) changes++;
							last = e.attacker;
						}
					},
				});
				ticks += r.ticks;
				for (const [k, n] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + n;
			}
			for (const k of ["parry", "turned", "duck", "clash"]) expect(counts[k] ?? 0, k).toBeGreaterThan(0);
			// (Before any of this, it changed hands every six seconds or so.)
			expect(ticks / 60 / changes).toBeLessThan(4.5);
		},
		WHOLE_ROUNDS,
	);

	it(
		"gets better with difficulty",
		async () => {
			let hardWins = 0;
			// (Hard beats easy about seven fights in eight: a dozen fights, so one unlucky seed doesn't decide it.)
			for (let seed = 1; seed <= 12; seed++) {
				const r = await spar({ seed, levels: ["hard", "easy"], maxTicks: 60 * 90 });
				if (r.winner === 0) hardWins++;
			}
			expect(hardWins).toBeGreaterThanOrEqual(9);
		},
		WHOLE_ROUNDS,
	);

	it(
		"uses the city: throws things, knocks you into them and through buildings",
		async () => {
			const results: MatchResult[] = [];
			// (A boundary wall is cracked in about one fight in five, now and then several times over: thirty fights, as
			// ten can have none by nothing but the luck of their seeds.)
			for (let seed = 1; seed <= 30; seed++) results.push(await spar({ seed, maxTicks: 60 * 90 }));
			const count = (k: string) => results.reduce((s, r) => s + (r.counts[k] ?? 0), 0);
			expect(count("propThrow")).toBeGreaterThanOrEqual(15);
			// Bodies knocked into the boundary walls hard enough to crack them.
			expect(count("wallCrack")).toBeGreaterThan(0);
			// Bodies sent through building walls, most fights.
			expect(count("smashThrough")).toBeGreaterThanOrEqual(60);
			// And all the rest: strings, grabs, stomps, blocks and parries.
			for (const k of ["attack", "grabbed", "stomp", "block", "parry"]) expect(count(k), k).toBeGreaterThan(0);
		},
		WHOLE_ROUNDS,
	);
});

describe("combat repetitions: how fights feel", () => {
	it(
		"nothing teleports, every hit lands visibly, and bodies stay out of each other",
		async () => {
			const results: MatchResult[] = [];
			// (Six fights: fewer, and one scrap up against a wall is too much of the sample. With four, any change
			// to the city that sends a fight somewhere else could swing the rate of pops by a quarter.)
			for (const seed of [1, 2, 3, 4, 5, 6]) {
				results.push(await spar({ seed, maxTicks: 60 * 40, feel: true, endless: true }));
			}
			const minutes = results.reduce((s, r) => s + r.ticks, 0) / 3600;
			const all = (k: "snaps" | "flatHits" | "overlaps" | "gaps" | "drops" | "pops") => results.flatMap((r) => r[k]);
			const hits = results.reduce((s, r) => s + (r.counts.hit ?? 0) + (r.counts.block ?? 0), 0);
			const show = (k: Parameters<typeof all>[0]) =>
				all(k)
					.slice(0, 5)
					.map((m) => `${m.who}: ${m.what} (seed ${m.seed} tick ${m.tick})`);
			// No teleports or instant turns.
			expect(show("snaps")).toEqual([]);
			// Every hit visibly rocks whoever it hits (a flurry's later blows, landing on someone
			// already reeling from the first, can come close to the line).
			expect(all("flatHits").length / hits, show("flatHits").join("\n")).toBeLessThan(0.03);
			// Presses always turn into something (or are buffered until they can).
			expect(show("drops").length, show("drops").join("\n")).toBeLessThan(4);
			// Rarely, and only briefly, are two bodies drawn inside each other: so many moments of it a minute, and so
			// many ticks. (Over a hundred fights it's about three and a half, and twelve. In six it's anything up to
			// half as many again, so these are where only something wrong gets to.)
			const overlaps = results.flatMap((r) =>
				r.overlaps.filter((m, i) => m.tick - ((r.overlaps[i - 1]?.tick ?? -99) as number) > 3),
			);
			expect(overlaps.length / minutes, show("overlaps").join("\n")).toBeLessThan(5.5);
			expect(all("overlaps").length / minutes).toBeLessThan(22);
			// What strikes touches the body it hits, as the two are drawn, nearly always; and hardly ever does a blow
			// land with anyone able to see it didn't. (Over eighteen fights, 95% and one in a hundred. The ones that
			// don't are mostly on someone flying, whose drawn body is away from where an upright one would be.)
			const touches = results.flatMap((r) => r.touches);
			expect(touches.filter((t) => t.air < FEEL.touch).length / touches.length).toBeGreaterThan(0.85);
			expect(all("gaps").length / hits, show("gaps").join("\n")).toBeLessThan(0.05);
			// Body parts move smoothly; the few jumps left are fast swings (being swung by a leg). (A dozen more fights for
			// these: over a hundred it's 37 to 40 a minute, but in six it's anything from 20 to 80, by where the fight
			// goes. In any eighteen running of those hundred, it's no more than 49.)
			for (let seed = 7; seed <= 18; seed++) {
				results.push(await spar({ seed, maxTicks: 60 * 40, feel: true, endless: true }));
			}
			const played = results.reduce((s, r) => s + r.ticks, 0) / 3600;
			expect(all("pops").filter((m) => !m.what.includes("legSmash")).length / played).toBeLessThan(50);
		},
		WHOLE_ROUNDS,
	);
});
