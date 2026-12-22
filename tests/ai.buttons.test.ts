import { describe, expect, it } from "vitest";
import { cityArena, startFor } from "../src/content/city";
import { type FighterDef, heroes } from "../src/content/fighters";
import { MATCH } from "../src/match";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { FighterState } from "../src/sim/fighter";
import { Button, type InputFrame, makeInput } from "../src/sim/input";
import { Sim } from "../src/sim/sim";
import { WHOLE_ROUNDS } from "./support/limits";

describe("the AI opponent", () => {
	it(
		"can't be beaten on normal by someone who only ever presses Punch; on easy it can",
		async () => {
			// Not one of them looks at what it's doing, only where it is. (About as fast as people press: seven a second.)
			const tap = (t: number) => t % 9 < 3;
			const way = (me: Readonly<FighterState>, them: Readonly<FighterState>) => {
				const x = them.pos.x - me.pos.x;
				const z = them.pos.z - me.pos.z;
				const d = Math.hypot(x, z) || 1;
				return { x: x / d, z: z / d, d };
			};
			type Player = (me: Readonly<FighterState>, them: Readonly<FighterState>, t: number) => InputFrame;
			const players: Record<string, Player> = {
				"walks up and punches": (me, them, t) => {
					const { x, z, d } = way(me, them);
					return makeInput(d > 1.6 ? x : 0, d > 1.6 ? z : 0, d < 2.4 && tap(t) ? Button.Punch : 0);
				},
				"never lets go of forward": (me, them, t) => {
					const { x, z, d } = way(me, them);
					return makeInput(x, z, d < 3.2 && tap(t) ? Button.Punch : 0);
				},
				"dashes in and punches": (me, them, t) => {
					const { x, z, d } = way(me, them);
					if (d > 3.2) return makeInput(x, z, t % 24 < 4 ? Button.Dodge : tap(t) ? Button.Punch : 0);
					return makeInput(0, 0, tap(t) ? Button.Punch : 0);
				},
			};
			const wins = async (level: "easy" | "normal", rounds: number) => {
				let won = 0;
				let played = 0;
				for (const play of Object.values(players)) {
					for (let seed = 1; seed <= rounds; seed++) {
						// (The AI as each hero in turn, and whoever presses Punch as the next.)
						const all = heroes();
						const playing = all[seed % all.length] as FighterDef;
						const presser = all[(seed + 1) % all.length] as FighterDef;
						const sim = await Sim.create({
							seed,
							arena: cityArena({ start: startFor(seed) }),
							fighters: [presser, playing],
							rules: { timeLimit: MATCH.roundSeconds * 60, damageScale: MATCH.damage },
						});
						const ai = new FighterAI(seed * 13 + 5, level, sim);
						const [me, them] = sim.fighters;
						while (sim.winner === null && !sim.timeUp) {
							sim.step([play(me, them, sim.tick), ai.think(them, me, sim.props ?? undefined)]);
							sim.drainEvents();
						}
						if (sim.winner === 0) won++;
						played++;
						sim.dispose();
					}
				}
				return won / played;
			};
			// (Over hundreds of rounds each, between them it's 29% on normal, where it was once 80% and more, and 85% on easy.)
			expect(await wins("normal", 16)).toBeLessThan(0.45);
			expect(await wins("easy", 6)).toBeGreaterThan(0.6);
		},
		WHOLE_ROUNDS,
	);
});
