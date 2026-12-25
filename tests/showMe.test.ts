import { describe, expect, it } from "vitest";
import { type ArenaDef, testArena } from "../src/content/arena";
import { cityArena } from "../src/content/city";
import { heroes } from "../src/content/fighters";
import type { ComboPath } from "../src/content/moves";
import { TrialRun, trialsFor } from "../src/progress/trial";
import { Demonstration } from "../src/sim/ai/demonstration";
import { NEUTRAL } from "../src/sim/input";
import { Sim } from "../src/sim/sim";

/** "Show me": a combo trial's string, played once by the player's own fighter, who's then theirs again. */

/** This hero shows this trial's string on the next one, standing still. */
async function shown(hero: number, path: ComboPath, arena: ArenaDef) {
	const all = heroes();
	const [me, them] = [all[hero] ?? all[0], all[(hero + 1) % all.length] ?? all[1]];
	// (As the trials are fought.)
	const sim = await Sim.create({ arena, fighters: [me, them], rules: { refillHealth: true, freeSuper: true } });
	const show = new Demonstration(path, sim);
	const run = new TrialRun(path, 0, true);
	const [a, b] = sim.fighters;
	let back = -1;
	for (let t = 0; t < 900 && back < 0; t++) {
		const pressed = show.think(a, b);
		if (!pressed) {
			back = t;
			break;
		}
		sim.step([pressed, NEUTRAL]);
		run.watch(sim.drainEvents());
	}
	const out = { landed: run.landed, done: run.done, back, doing: a.action.kind, over: show.think(a, b) === null };
	sim.dispose();
	return out;
}

describe("Show me", () => {
	for (const [i, hero] of heroes().entries()) {
		it(`plays every one of ${hero.name}'s trials whole, once, and hands the fighter back`, async () => {
			for (const path of trialsFor(hero.moveset)) {
				const { landed, done, back, doing, over } = await shown(i, path, testArena());
				expect([landed, done], path.inputs).toEqual([path.moves.length, true]);
				// (Up to them, a moment, and the string: seconds, and nothing left to get over when it's theirs.)
				expect(back, path.inputs).toBeGreaterThan(30);
				expect(back, path.inputs).toBeLessThan(60 * 6);
				expect([doing, over], path.inputs).toEqual(["free", true]);
			}
		}, 60_000);
	}

	it("does as well where the trials are fought", async () => {
		for (const [i, hero] of heroes().entries()) {
			const theirs = trialsFor(hero.moveset);
			const longest = theirs.reduce((a, b) => (b.moves.length > a.moves.length ? b : a));
			expect(await shown(i, longest, cityArena()), `${hero.name}: ${longest.inputs}`).toMatchObject({ done: true });
		}
	}, 60_000);

	it("gives up, and hands the fighter back, if they can't be got to", async () => {
		const [me, them] = heroes();
		const sim = await Sim.create({ arena: testArena(), fighters: [me, them] });
		const show = new Demonstration(trialsFor(me.moveset)[0] as ComboPath, sim);
		// (Held where they are, as something in the way would.)
		let t = 0;
		while (t < 3000 && show.think(sim.fighters[0], sim.fighters[1])) t++;
		expect(t).toBeGreaterThan(60 * 5);
		expect(t).toBeLessThan(60 * 30);
		sim.dispose();
	});
});
