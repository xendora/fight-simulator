import { readFileSync, writeFileSync } from "node:fs";
import { holds } from "../src/replay/play";
import { readTape, writeTape } from "../src/replay/tape";
import { everyKind, roundsOf } from "../tests/support/fights";

/**
 * What the other engine does (see engines.test.ts), run as a program of its own: `play <file>` plays the fights in a file
 * and says which of them came out as they did; `fight <file> <from> <to>` fights some of its own, and writes them down.
 */
const [what, file = "", from = "0", to = "0"] = process.argv.slice(2);
if (what === "play") {
	const fights = JSON.parse(readFileSync(file, "utf8")) as string[];
	const same: boolean[] = [];
	for (const text of fights) {
		const tape = readTape(text);
		same.push(typeof tape !== "string" && (await holds(tape)));
	}
	console.log(JSON.stringify(same));
} else {
	const fights: string[] = [];
	for (let i = Number(from); i < Number(to); i++) fights.push(writeTape(await everyKind(i, roundsOf(i))));
	writeFileSync(file, JSON.stringify(fights));
}
