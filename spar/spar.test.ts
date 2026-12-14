import { it } from "vitest";
import type { Difficulty } from "../src/content/ai";
import { run } from "./report";

/**
 * Combat repetitions: `npm run spar` plays AI-vs-AI fights headless and
 * prints how the combat feels. Settings come from the environment:
 * SPAR_SEEDS, SPAR_LEVELS (e.g. "hard,normal"), SPAR_PLACE (open|city),
 * SPAR_FEEL (1 to measure poses), SPAR_TICKS, SPAR_ENDLESS, SPAR_SWAP, SPAR_BRICKS (1: brickwork on).
 */
it("spar", async () => {
	const env = process.env;
	const levels = (env.SPAR_LEVELS ?? "normal,normal").split(",") as [Difficulty, Difficulty];
	const { text } = await run({
		seeds: Number(env.SPAR_SEEDS ?? 10),
		levels,
		place: (env.SPAR_PLACE as "open" | "city") ?? "city",
		feel: env.SPAR_FEEL === "1",
		maxTicks: Number(env.SPAR_TICKS ?? 60 * 120),
		endless: env.SPAR_ENDLESS === "1",
		swap: env.SPAR_SWAP !== "0",
		bricks: env.SPAR_BRICKS === "1",
	});
	console.log(`\n${text}\n`);
}, 3_600_000);
