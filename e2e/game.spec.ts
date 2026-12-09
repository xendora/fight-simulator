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
	await expect.poll(async () => (await state(page)).tick, { timeout: 20_000 }).toBeGreaterThanOrEqual(start + ticks);
}

test.beforeEach(async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	await page.goto("/");
	await page.waitForFunction(() => window.__fight?.ready === true);
	// Most tests drive player 1 against a still opponent: the standing dummy.
	await page.keyboard.press("Digit1");
	test.info().attach("errors", { body: JSON.stringify(errors) });
	expect(errors).toEqual([]);
});

test("starts with both fighters on the ground and in view", async ({ page }) => {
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
	expect(Math.hypot(after.p1.x - before.p1.x, after.p1.z - before.p1.z)).toBeGreaterThan(2);

	// Hold to charge the jump (half a second: about 2 m), let go to leap.
	await page.keyboard.down("Space");
	await waitTicks(page, 30);
	const crouched = await state(page);
	await page.keyboard.up("Space");
	await waitTicks(page, 12);
	const rising = await state(page);
	expect(crouched.p1.jumps).toBe(0);
	expect(rising.p1.jumps).toBe(1);
	expect(rising.p1.y).toBeGreaterThan(1);
});

test("the opponent moves and both stay in view while fighting", async ({ page }) => {
	// Dummy mode 5: wander.
	await page.keyboard.press("Digit5");
	const start = await state(page);
	let alwaysOnScreen = true;
	await page.keyboard.down("KeyW");
	for (let i = 0; i < 6; i++) {
		await waitTicks(page, 30);
		alwaysOnScreen &&= (await state(page)).onScreen;
	}
	await page.keyboard.up("KeyW");
	const end = await state(page);
	expect(Math.hypot(end.p2.x - start.p2.x, end.p2.z - start.p2.z)).toBeGreaterThan(0.5);
	expect(alwaysOnScreen).toBe(true);
});

test("replaying the match from the start reproduces it exactly", async ({ page }) => {
	await page.keyboard.down("KeyA");
	await waitTicks(page, 60);
	await page.keyboard.press("Space");
	await waitTicks(page, 60);
	await page.keyboard.up("KeyA");
	await page.evaluate(() => window.__fight?.app.replayFromStart());
	await expect.poll(async () => (await state(page)).replay, { timeout: 30_000 }).toBe("match");
});

async function closeIn(page: Page) {
	await page.keyboard.down("KeyD");
	await expect
		.poll(async () => {
			const s = await state(page);
			return Math.hypot(s.p1.x - s.p2.x, s.p1.z - s.p2.z);
		})
		.toBeLessThan(1.7);
	await page.keyboard.up("KeyD");
	await waitTicks(page, 15);
}

test("a punch string hits the dummy and the HUD counts the combo", async ({ page }) => {
	await closeIn(page);
	for (let i = 0; i < 4; i++) {
		await page.keyboard.press("KeyJ");
		await waitTicks(page, 8);
	}
	await expect(page.locator(".hud-combo.p1")).toContainText("HITS");
	const hp = await page.evaluate(() => {
		const f = window.__fight?.app.sim.fighters[1];
		return f ? f.hp / f.def.maxHp : 1;
	});
	expect(hp).toBeLessThan(1);
});

test("a knockout shows K.O. and starts a new fight", async ({ page }) => {
	await closeIn(page);
	await page.evaluate(() => {
		const f = window.__fight?.app.sim.fighters[1];
		if (f) f.hp = 10;
	});
	await page.keyboard.press("KeyJ");
	await expect(page.locator(".hud-banner")).toHaveText("K.O.");
	await expect.poll(async () => (await state(page)).tick, { timeout: 15_000 }).toBeLessThan(60);
});

test("the AI opponent comes and fights", async ({ page }) => {
	await page.keyboard.press("Digit6");
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const w = window as unknown as { aiAttacks: number };
		w.aiAttacks = 0;
		app.eventListeners.push((events) => {
			for (const e of events) if (e.type === "attack" && e.who === 1) w.aiAttacks++;
		});
	});
	await waitTicks(page, 60 * 6);
	const attacks = await page.evaluate(() => (window as unknown as { aiAttacks: number }).aiAttacks);
	expect(attacks).toBeGreaterThan(0);
});
