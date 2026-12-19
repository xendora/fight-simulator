import { describe, expect, it } from "vitest";
import { heroes } from "../src/content/fighters";
import { type ComboPath, comboPaths, MOVES, type MoveId, type StringContext } from "../src/content/moves";
import { type Attacker, cases, play, stage } from "./support/strings";

/**
 * Every string a hero has in their move list, done against the other
 * standing still (or lying down, for one started over someone lying down),
 * must land every hit: from close, mid and long range on the ground, from a
 * jump toward them in the air (a hop, for the Skyward Elbow), off a sprint at
 * them pressed from close, mid and long range, from a glide at them, off a
 * wall with them a few metres back from it, from a leap over them lying
 * down, beside them lying down, and on top of them after a pounce. (How each
 * is played: `cases` in support/strings.ts.)
 */

const expected = (path: ComboPath) => path.moves.flatMap((m) => Array<MoveId>(MOVES[m].hits ?? 1).fill(m));
const label = (p: ComboPath) => p.inputs.replace(/P/g, "J");

const attackers: Attacker[] = ["Kestrel", "Basalt", "Vesper"];
const contexts: StringContext[] = ["ground", "air", "run", "glide", "wall", "downed", "floor", "mount"];
/** The strings this hero can play, started in this context. */
const strings = (attacker: Attacker, context: StringContext) => {
	const def = heroes().find((h) => h.name === attacker);
	return comboPaths(def?.moveset)
		.filter((p) => p.context === context)
		.map((p) => [label(p), p] as const);
};

describe.each(attackers)("%s: every string lands every hit", (attacker) => {
	describe.each(contexts)("%s", (context) => {
		it.each(strings(attacker, context))("%s", async (_name, path) => {
			for (const { gap, pressAt, late } of cases(path)) {
				const hits = play(await stage(context, gap, attacker), path, late, pressAt);
				expect(hits, `from ${gap} m, first pressed at ${pressAt}, the rest ${late} ticks late`).toEqual(expected(path));
			}
		});
	});
});

it("every context has strings, and each is played", () => {
	for (const context of contexts) expect(strings("Kestrel", context).length, context).toBeGreaterThan(0);
	expect(new Set(comboPaths().map((p) => p.context))).toEqual(new Set(contexts));
});
