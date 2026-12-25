import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

/**
 * The few tests that are run in every browser players have (e2e/browsers.spec.ts): `npm run test:browsers`, and
 * `-- --project=webgpu`, `firefox` or `webkit` (Safari's engine) for one of them. They have to have been installed:
 * `npx playwright install chromium firefox webkit`.
 */
const linux = process.platform === "linux";

/**
 * With no graphics card (GitHub's machines) Chrome has a WebGPU in software, but it's only shown on the page if all the
 * rest is drawn the same way, by Vulkan: without every one of these it loses the device at the first frame, or hangs.
 */
const IN_SOFTWARE = [
	"--use-webgpu-adapter=swiftshader",
	"--enable-features=Vulkan",
	"--use-vulkan=swiftshader",
	"--use-angle=vulkan",
	"--disable-vulkan-surface",
];

/** (A small window: what's asked is whether it draws, and with no graphics card it's four times as quick about it.) */
const viewport = { width: 640, height: 360 };

export default defineConfig({
	...base,
	testMatch: "browsers.spec.ts",
	testIgnore: [],
	// (Generous, as the others' is: without a graphics card the game can be a minute in starting.)
	timeout: 300_000,
	projects: [
		{
			name: "webgpu",
			use: {
				...devices["Desktop Chrome"],
				viewport,
				// (The whole browser, with no window: the cut-down one the other tests run in hangs on it.)
				channel: "chromium",
				launchOptions: { args: ["--enable-unsafe-webgpu", ...(linux ? IN_SOFTWARE : [])] },
			},
		},
		// (On Linux neither of these has any WebGL without a screen. One that's made up will do: `xvfb-run -a npm run …`.)
		{ name: "firefox", use: { ...devices["Desktop Firefox"], viewport, headless: !linux } },
		{ name: "webkit", use: { ...devices["Desktop Safari"], viewport, headless: !linux } },
	],
});
