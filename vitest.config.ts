import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["tests/**/*.test.ts"],
		environment: "node",
		// To stop a test that hangs, not to judge how fast the computer is: at five seconds, good tests failed for
		// being run beside others. The ones that play whole rounds have longer (tests/support/limits.ts).
		testTimeout: 60_000,
	},
});
