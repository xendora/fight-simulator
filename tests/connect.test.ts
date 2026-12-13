import { describe, expect, it } from "vitest";
import { type ComboPath, comboPaths, MOVES, type MoveId } from "../src/content/moves";
import { type Attacker, duel, play } from "./support/strings";

/**
 * Every string in the move list, done by either hero against the other
 * standing still, must land every hit: from close, mid and long range on
 * the ground, and from a jump toward them in the air.
 */

const expected = (path: ComboPath) => path.moves.flatMap((m) => Array<MoveId>(MOVES[m].hits ?? 1).fill(m));
const label = (p: ComboPath) => p.inputs.replace(/P/g, "J");

const ground = comboPaths().filter((p) => !p.inputs.startsWith("air"));
const air = comboPaths().filter((p) => p.inputs.startsWith("air"));
const attackers: Attacker[] = ["Kestrel", "Basalt"];

describe.each(attackers)("%s: every ground string lands every hit", (attacker) => {
	it.each(ground.map((p) => [label(p), p] as const))("%s", async (_name, path) => {
		for (const gap of [1.0, 1.3, 1.6]) {
			for (const late of [0, 6]) {
				const hits = play(await duel(gap, attacker), path, late);
				expect(hits, `from ${gap} m, pressing ${late} ticks late`).toEqual(expected(path));
			}
		}
	});
});

describe.each(attackers)("%s: every air string lands every hit from a jump toward them", (attacker) => {
	it.each(air.map((p) => [label(p), p] as const))("%s", async (_name, path) => {
		for (const gap of [1.2, 1.8, 2.4]) {
			for (const pressAt of [10, 13]) {
				const hits = play(await duel(gap, attacker), path, 0, pressAt);
				expect(hits, `from ${gap} m, pressed ${pressAt} ticks into the jump`).toEqual(expected(path));
			}
		}
	});
});
