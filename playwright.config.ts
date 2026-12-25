import { defineConfig, devices } from "@playwright/test";

/** `E2E_PORT` moves the tests' server, so two checkouts can run them at once. */
const port = Number(process.env.E2E_PORT) || 5182;
/** With E2E_BUILD set, the tests run against the built game (as it's published), not the dev server. */
const built = Boolean(process.env.E2E_BUILD);

export default defineConfig({
	testDir: "e2e",
	// (The few that are run in every browser there is have settings of their own: playwright.browsers.config.ts.)
	testIgnore: "browsers.spec.ts",
	// Generous, to stop a test that hangs, not to judge how fast the computer is: without a graphics card a frame can
	// take a quarter of a second, and the fight runs several times slower than life.
	timeout: 120_000,
	expect: { timeout: 30_000 },
	// (On GitHub's machines, shared with who knows what, one more go: a test that needed it is reported as flaky.)
	retries: process.env.CI ? 1 : 0,
	// One at a time: the software renderer can't run two fights at test speed at once. (Each test stands on its own,
	// so that the suite can be split into parts of about the same length: `--shard`, on GitHub.)
	workers: 1,
	fullyParallel: true,
	reporter: "list",
	use: {
		baseURL: `http://localhost:${port}`,
		viewport: { width: 1280, height: 720 },
	},
	projects: [
		{
			name: "chromium",
			use: {
				...devices["Desktop Chrome"],
				// A quarter of the pixels: the page is laid out the same, and is drawn in half the time or less.
				deviceScaleFactor: 0.5,
				launchOptions: {
					args: ["--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
				},
			},
		},
	],
	webServer: {
		// --bypass-lock lets the tests run while a dev server is already open.
		command: built
			? `npx vite build && npx vite preview --port ${port} --strictPort`
			: `npx vite --port ${port} --strictPort --bypass-lock`,
		port,
		reuseExistingServer: false,
	},
});
