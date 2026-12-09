import { afterEach, describe, expect, it } from "vitest";
import { type MatchResult, spar } from "../spar/sparring";
import { AI_LEVELS, DIFFICULTIES } from "../src/content/ai";
import { testArena } from "../src/content/arena";
import { heroes } from "../src/content/fighters";
import { FighterAI } from "../src/sim/ai/fighterAI";
import { TrainingDummy } from "../src/sim/ai/trainingDummy";
import { createFighter, setAction } from "../src/sim/fighter";
import { Button } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

describe("the AI opponent", () => {
	it("can't react faster than its reaction time", () => {
		const [kestrel, basalt] = heroes();
		for (const level of DIFFICULTIES) {
			let reacted = 0;
			for (let seed = 1; seed <= 30; seed++) {
				// Talked to directly, without a simulation: it stands 2 m from someone who stands
				// still a while, then starts a slow axe kick. A twin AI sees them stay still.
				// Until it can have seen the kick, it must press exactly what its twin presses.
				const me = createFighter(1, basalt, { x: 0, y: 0, z: 2 }, Math.PI);
				const them = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
				const still = createFighter(0, kestrel, { x: 0, y: 0, z: 0 }, 0);
				const ai = new FighterAI(seed, level);
				const twin = new FighterAI(seed, level);
				for (let t = 0; t < 90; t++) {
					ai.think(me, them);
					twin.think(me, still);
				}
				setAction(them, "attack", 40, "axeKick");
				for (let k = 0; k < 30; k++) {
					them.action.frame = k;
					const input = ai.think(me, them);
					const control = twin.think(me, still);
					if (k < AI_LEVELS[level].reaction[0]) {
						expect(input, `${level} seed ${seed}, ${k} ticks after the kick started`).toEqual(control);
					} else if (
						input.buttons & (Button.Block | Button.Dodge) &&
						!(control.buttons & (Button.Block | Button.Dodge))
					) {
						reacted++;
						break;
					}
				}
			}
			// The quickest sees the slow kick coming in time and acts on it most of the time.
			if (level === "hard") expect(reacted).toBeGreaterThan(15);
		}
	});

	it("learns that you block and grabs you more", async () => {
		const arena = testArena();
		arena.spawns = [
			{ x: -2, y: 0, z: 6 },
			{ x: 2, y: 0, z: 6 },
		];
		const sim = await Sim.create({ arena, seed: 4 });
		sims.push(sim);
		const ai = new FighterAI(4, "hard", sim);
		const wall = new TrainingDummy(4);
		wall.mode = "block";
		let grabs = 0;
		let strikes = 0;
		for (let t = 0; t < 60 * 40; t++) {
			const [a, b] = sim.fighters;
			sim.step([wall.think(a, b), ai.think(b, a)]);
			for (const e of sim.drainEvents()) {
				if (e.type === "grab" && e.who === 1) grabs++;
				if (e.type === "attack" && e.who === 1) strikes++;
			}
			for (const f of sim.fighters) {
				f.hp = f.def.maxHp;
				f.koed = false;
			}
			sim.winner = null;
		}
		expect(ai.habits.guard).toBeGreaterThan(0.5);
		expect(grabs).toBeGreaterThan(4);
		// Against a wall of blocks, grabbing (which beats a block) is a big part of what it does.
		expect(grabs / (grabs + strikes)).toBeGreaterThan(0.15);
	});

	it("gets better with difficulty", async () => {
		let hardWins = 0;
		for (let seed = 1; seed <= 8; seed++) {
			const r = await spar({ seed, levels: ["hard", "easy"], maxTicks: 60 * 90 });
			if (r.winner === 0) hardWins++;
		}
		expect(hardWins).toBeGreaterThanOrEqual(7);
	}, 60_000);

	it("fights the same way every time from the same start (replays hold)", async () => {
		const a = await spar({ seed: 3, maxTicks: 60 * 40 });
		const b = await spar({ seed: 3, maxTicks: 60 * 40 });
		expect(b.ticks).toBe(a.ticks);
		expect(b.hpLeft).toEqual(a.hpLeft);
		expect(b.counts).toEqual(a.counts);
	});

	it("uses the city: throws things, knocks you into them and through buildings", async () => {
		const results: MatchResult[] = [];
		for (let seed = 1; seed <= 6; seed++) results.push(await spar({ seed, maxTicks: 60 * 90 }));
		const count = (k: string) => results.reduce((s, r) => s + (r.counts[k] ?? 0), 0);
		expect(count("propThrow")).toBeGreaterThan(0);
		expect(count("slam")).toBeGreaterThan(0);
		// Bodies sent through building walls, most fights.
		expect(count("smashThrough")).toBeGreaterThanOrEqual(3);
		// And all the rest: strings, grabs, stomps, blocks and parries.
		for (const k of ["attack", "grabbed", "stomp", "block", "parry"]) expect(count(k), k).toBeGreaterThan(0);
	}, 60_000);
});

describe("combat repetitions: how fights feel", () => {
	it("nothing teleports, every hit lands visibly, and bodies stay out of each other", async () => {
		const results: MatchResult[] = [];
		for (const seed of [1, 2]) {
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
		// Rarely, and only briefly, are two bodies drawn inside each other.
		expect(all("overlaps").length / minutes).toBeLessThan(15);
		// The striking hand or foot touches what it hits, nearly always. (The misses left are mostly
		// on someone flying and tilted, whose drawn body is away from where an upright one would be.)
		expect(all("gaps").length / hits).toBeLessThan(0.15);
		// Body parts move smoothly; the few jumps left are fast swings (being swung by a leg).
		expect(all("pops").filter((m) => !m.what.includes("legSmash")).length / minutes).toBeLessThan(40);
	}, 60_000);
});
