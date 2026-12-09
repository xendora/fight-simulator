import { defineConfig, devices } from "@playwright/test";

const port = 5182;

export default defineConfig({
	testDir: "e2e",
	timeout: 30_000,
	fullyParallel: false,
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
		command: `npx vite --port ${port} --strictPort --bypass-lock`,
		port,
		reuseExistingServer: false,
	},
});
