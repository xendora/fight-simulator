import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { holds } from "../src/replay/play";
import { readTape, type Tape, writeTape } from "../src/replay/tape";
import { everyKind, roundsOf } from "../tests/support/fights";

/**
 * A fight is what was pressed, and played again it has to come out as it did, to the last bit, wherever that is: a link
 * made in Chrome is opened on an iPhone. The two have engines of their own, which don't agree on what the sine of a
 * number is; so the simulation works those out for itself (`src/maths.ts`). Here fights of every kind are fought by
 * this engine (Chrome's, in Node) and played by Safari's (in Bun), and the other way round. `npm run engines`.
 *
 * FIGHTS=<file>: some fought on another computer, to be played on this one, by both. (On GitHub, a PC's by a Mac.)
 */

/** Safari's engine, to be had without installing anything for good. */
const BUN = process.env.BUN ?? "npx --yes bun@1.4.5";
const MANY = 20;
const DIR = "engines-out";
const LONG = { timeout: 600_000 };

const there = (...args: (string | number)[]) =>
	execSync([BUN, "engines/play.ts", ...args].join(" "), { encoding: "utf8", maxBuffer: 1 << 26 });
const playedThere = (file: string) => JSON.parse(there("play", file).trim().split("\n").at(-1) ?? "") as boolean[];
const read = (file: string) => JSON.parse(readFileSync(file, "utf8")) as string[];
const playedHere = async (file: string) => {
	const same: boolean[] = [];
	for (const text of read(file)) same.push(await holds(readTape(text) as Tape));
	return same;
};
const all = (n: number) => Array(n).fill(true);

describe("a fight comes out the same", () => {
	const elsewhere = process.env.FIGHTS;

	it.skipIf(elsewhere)("fought by Chrome's engine and played by Safari's", LONG, async () => {
		mkdirSync(DIR, { recursive: true });
		const fights: string[] = [];
		for (let i = 0; i < MANY; i++) fights.push(writeTape(await everyKind(i, roundsOf(i))));
		writeFileSync(`${DIR}/fights.json`, JSON.stringify(fights));
		expect(playedThere(`${DIR}/fights.json`)).toEqual(all(MANY));
	});

	it.skipIf(elsewhere)("fought by Safari's and played by Chrome's", LONG, async () => {
		mkdirSync(DIR, { recursive: true });
		there("fight", `${DIR}/theirs.json`, MANY, MANY + 5);
		expect(await playedHere(`${DIR}/theirs.json`)).toEqual(all(5));
	});

	it.skipIf(!elsewhere)("fought on another computer, and played on this one by both", LONG, async () => {
		const file = elsewhere as string;
		expect(existsSync(file)).toBe(true);
		const n = read(file).length;
		expect(n).toBeGreaterThan(0);
		expect(await playedHere(file)).toEqual(all(n));
		expect(playedThere(file)).toEqual(all(n));
	});
});
