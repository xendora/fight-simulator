import { describe, expect, it } from "vitest";
import { heroes } from "../src/content/fighters";
import { type ComboPath, comboPaths, MOVES, type MoveId } from "../src/content/moves";
import { type Attacker, duel, play, RUNWAY } from "./support/strings";

/**
 * Every string a hero has in their move list, done against the other
 * standing still, must land every hit: from close, mid and long range on
 * the ground, from a jump toward them in the air, and off a sprint at them
 * pressed from close, mid and long range.
 */

const expected = (path: ComboPath) => path.moves.flatMap((m) => Array<MoveId>(MOVES[m].hits ?? 1).fill(m));
const label = (p: ComboPath) => p.inputs.replace(/P/g, "J");

const attackers: Attacker[] = ["Kestrel", "Basalt"];
/** The strings this hero can play, started standing, in the air or running. */
const strings = (attacker: Attacker, context: ComboPath["context"]) => {
	const def = heroes().find((h) => h.name === attacker);
	return comboPaths(def?.moveset)
		.filter((p) => p.context === context)
		.map((p) => [label(p), p] as const);
};

describe.each(attackers)("%s: every ground string lands every hit", (attacker) => {
	it.each(strings(attacker, "ground"))("%s", async (_name, path) => {
		for (const gap of [1.0, 1.3, 1.6]) {
			for (const late of [0, 6]) {
				const hits = play(await duel(gap, attacker), path, late);
				expect(hits, `from ${gap} m, pressing ${late} ticks late`).toEqual(expected(path));
			}
		}
	});
});

describe.each(attackers)("%s: every air string lands every hit from a jump toward them", (attacker) => {
	it.each(strings(attacker, "air"))("%s", async (_name, path) => {
		for (const gap of [1.2, 1.8, 2.4]) {
			for (const pressAt of [10, 13]) {
				const hits = play(await duel(gap, attacker), path, 0, pressAt);
				expect(hits, `from ${gap} m, pressed ${pressAt} ticks into the jump`).toEqual(expected(path));
			}
		}
	});
});

describe.each(attackers)("%s: every running string lands every hit off a sprint at them", (attacker) => {
	it.each(strings(attacker, "run"))("%s", async (_name, path) => {
		for (const gap of [1.4, 2.0, 2.6]) {
			for (const late of [0, 6]) {
				const hits = play(await duel(gap + RUNWAY, attacker), path, late, gap);
				expect(hits, `pressed ${gap} m from them, the rest ${late} ticks late`).toEqual(expected(path));
			}
		}
	});
});
