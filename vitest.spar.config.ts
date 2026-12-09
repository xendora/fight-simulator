import { defineConfig } from "vitest/config";

/** Combat repetitions (`npm run spar`): long AI-vs-AI runs, not part of `npm run check`. */
export default defineConfig({
	test: {
		include: ["spar/**/*.test.ts"],
		environment: "node",
		reporters: ["dot"],
	},
});
