import { it } from "vitest";
import type { Difficulty } from "../src/content/ai";
import { run } from "./report";

/**
 * Combat repetitions: `npm run spar` plays AI-vs-AI fights headless and
 * prints how the combat feels. Settings come from the environment:
 * SPAR_SEEDS (how many fights), SPAR_FROM (the first one's seed: 1 if not given), SPAR_LEVELS (e.g. "hard,normal"),
 * SPAR_PLACE (open|city),
 * SPAR_FEEL (1 to measure poses), SPAR_TICKS, SPAR_ENDLESS, SPAR_SWAP, SPAR_BRICKS (1: brickwork on),
 * SPAR_HEROES (the two heroes by name, e.g. "kestrel,basalt": the first two if not given),
 * SPAR_TWEAK (numbers to try in place of a hero's own, as JSON: '{"Vesper":{"runSpeed":8.5}}').
 */
it("spar", async () => {
	const env = process.env;
	const levels = (env.SPAR_LEVELS ?? "normal,normal").split(",") as [Difficulty, Difficulty];
	const { text } = await run({
		seeds: Number(env.SPAR_SEEDS ?? 10),
		from: Number(env.SPAR_FROM ?? 1),
		levels,
		place: (env.SPAR_PLACE as "open" | "city") ?? "city",
		feel: env.SPAR_FEEL === "1",
		maxTicks: Number(env.SPAR_TICKS ?? 60 * 120),
		endless: env.SPAR_ENDLESS === "1",
		swap: env.SPAR_SWAP !== "0",
		bricks: env.SPAR_BRICKS === "1",
		...(env.SPAR_HEROES ? { heroes: env.SPAR_HEROES.split(",") as [string, string] } : {}),
		...(env.SPAR_TWEAK ? { tweak: JSON.parse(env.SPAR_TWEAK) } : {}),
	});
	console.log(`\n${text}\n`);
}, 3_600_000);
