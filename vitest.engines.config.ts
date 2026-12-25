import { defineConfig } from "vitest/config";

/** The same fight in Chrome's engine and in Safari's (see engines/engines.test.ts): a check of its own, `npm run engines`. */
export default defineConfig({
	test: {
		include: ["engines/**/*.test.ts"],
		environment: "node",
	},
});
