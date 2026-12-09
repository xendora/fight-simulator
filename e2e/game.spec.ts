import { expect, type Page, test } from "@playwright/test";

/** Runs in the page: read some state from the debug handle. */
async function state(page: Page) {
	return page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const [p1, p2] = app.sim.fighters;
		return {
			tick: app.sim.tick,
			p1: { ...p1.pos, jumps: p1.jumps, grounded: p1.grounded },
			p2: { ...p2.pos },
			onScreen: app.view.fightersOnScreen(app.sim),
			backend: app.view.backendName,
			replay: app.replayState,
		};
	});
}

async function waitTicks(page: Page, ticks: number) {
	const start = (await state(page)).tick;
	await expect
		.poll(async () => (await state(page)).tick, { timeout: 20_000 })
		.toBeGreaterThanOrEqual(start + ticks);
}

test.beforeEach(async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	await page.goto("/");
	await page.waitForFunction(() => window.__fight?.ready === true);
	test.info().attach("errors", { body: JSON.stringify(errors) });
	expect(errors).toEqual([]);
});

test("starts with both fighters on the ground and in view", async ({
	page,
}) => {
	await waitTicks(page, 10);
	const s = await state(page);
	expect(s.onScreen).toBe(true);
	expect(s.p1.grounded).toBe(true);
	expect(["WebGPU", "WebGL2"]).toContain(s.backend);
});

test("the keyboard moves and jumps player 1", async ({ page }) => {
	await waitTicks(page, 5);
	const before = await state(page);
	await page.keyboard.down("KeyD");
	await waitTicks(page, 40);
	await page.keyboard.up("KeyD");
	const after = await state(page);
	expect(
		Math.hypot(after.p1.x - before.p1.x, after.p1.z - before.p1.z),
	).toBeGreaterThan(2);

	await page.keyboard.down("Space");
	await waitTicks(page, 15);
	const rising = await state(page);
	await page.keyboard.up("Space");
	expect(rising.p1.jumps).toBe(1);
	expect(rising.p1.y).toBeGreaterThan(1);
});

test("the opponent moves and both stay in view while fighting", async ({
	page,
}) => {
	const start = await state(page);
	let alwaysOnScreen = true;
	await page.keyboard.down("KeyW");
	for (let i = 0; i < 6; i++) {
		await waitTicks(page, 30);
		alwaysOnScreen &&= (await state(page)).onScreen;
	}
	await page.keyboard.up("KeyW");
	const end = await state(page);
	expect(
		Math.hypot(end.p2.x - start.p2.x, end.p2.z - start.p2.z),
	).toBeGreaterThan(0.5);
	expect(alwaysOnScreen).toBe(true);
});

test("replaying the match from the start reproduces it exactly", async ({
	page,
}) => {
	await page.keyboard.down("KeyA");
	await waitTicks(page, 60);
	await page.keyboard.press("Space");
	await waitTicks(page, 60);
	await page.keyboard.up("KeyA");
	await page.evaluate(() => window.__fight?.app.replayFromStart());
	await expect
		.poll(async () => (await state(page)).replay, { timeout: 30_000 })
		.toBe("match");
});
