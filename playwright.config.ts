import { defineConfig, devices } from "@playwright/test";

/** `E2E_PORT` moves the tests' server, so two checkouts can run them at once. */
const port = Number(process.env.E2E_PORT) || 5182;
/** With E2E_BUILD set, the tests run against the built game (as it's published), not the dev server. */
const built = Boolean(process.env.E2E_BUILD);

export default defineConfig({
	testDir: "e2e",
	timeout: 30_000,
	fullyParallel: false,
	// One at a time: the software renderer can't run two fights at test speed at once.
	workers: 1,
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
