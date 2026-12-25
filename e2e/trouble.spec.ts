import type { Page } from "@playwright/test";
import { expect, test } from "./support";

/**
 * When something goes wrong the player is told, and given a way back: a script that never arrives, a fight that won't
 * start, and a fault that stops the game. (Each test breaks the game on purpose, and that's heard in the console; an
 * error of any other kind fails it, as it would any test.)
 */

const TITLE = "/?look=comic&quality=low";
test.use({ meant: /broken on purpose|net::ERR_FAILED/ });

async function load(page: Page, address = TITLE) {
	await page.goto(address);
	await page.waitForFunction(() => window.__fight?.ready === true);
}

const panel = (page: Page) => page.locator("#error");

test("a fault that comes back every frame stops the game, says so, and offers to reload", async ({ page }) => {
	await load(page, `${TITLE}&training`);
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		app.sim.step = () => {
			throw new Error("broken on purpose");
		};
	});
	await expect(panel(page)).toContainText("The game has stopped");
	expect(await page.evaluate(() => window.__fight?.app.settings.paused)).toBe(true);
	await page.getByRole("button", { name: "Reload" }).click();
	await page.waitForFunction(() => window.__fight?.ready === true && !window.__fight.app.settings.paused);
	await expect(panel(page)).toBeHidden();
});

test("a fault now and then is let go, and the fight goes on", async ({ page }) => {
	await load(page, `${TITLE}&training`);
	const tick = await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		let left = 2;
		app.eventListeners.push(() => {
			if (left-- > 0) throw new Error("broken on purpose, twice");
		});
		return app.sim.tick;
	});
	await page.waitForFunction((t) => (window.__fight?.app.sim.tick ?? 0) > t + 30, tick);
	await expect(panel(page)).toBeHidden();
});

test("an error in the middle of a fight fails a test that was looking at something else", async ({ page }) => {
	// (Every browser test is held to it: see `faults` in support.ts. So this one has to fail, which Playwright marks with a
	// cross and counts as passed; if it doesn't, that's what's wrong.)
	test.fail();
	await load(page, `${TITLE}&training`);
	const tick = await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		let left = 1;
		app.eventListeners.push(() => {
			if (left-- > 0) throw new Error("nobody meant this");
		});
		return app.sim.tick;
	});
	await page.waitForFunction((t) => (window.__fight?.app.sim.tick ?? 0) > t + 30, tick);
	await expect(panel(page)).toBeHidden();
});

test("a fight that can't be started goes back to the title, which says so, and the next one can be", async ({
	page,
}) => {
	await load(page);
	const breaks = () =>
		page.evaluate(() => {
			const view = window.__fight?.app.view;
			if (!view) throw new Error("game not ready");
			const setSim = view.setSim.bind(view);
			view.setSim = () => {
				view.setSim = setSim;
				throw new Error("broken on purpose, once");
			};
		});
	const told = async () => {
		await expect(page.getByRole("alert")).toContainText("That fight couldn't be started");
		expect(await page.evaluate(() => window.__fight?.app.mode)).toBe("attract");
		await expect(panel(page)).toBeHidden();
	};
	const choose = async () => {
		await page.getByRole("button", { name: "Fight", exact: true }).click();
		await page.waitForFunction(() => window.__fight?.app.mode === "choosing" && !window.__fight.app.busy);
	};
	// (Whoever's being chosen stands in the street already, so that's the first there is of it to go wrong.)
	await breaks();
	await page.getByRole("button", { name: "Fight", exact: true }).click();
	await told();
	await choose();
	await breaks();
	await page.getByRole("button", { name: "Fight!" }).click();
	await told();
	await choose();
	await page.getByRole("button", { name: "Fight!" }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "match" && window.__fight.app.sim.tick > 5);
});

test("if not even the title's fight will start, the game says it has stopped", async ({ page }) => {
	await load(page);
	await page.evaluate(() => {
		const view = window.__fight?.app.view;
		if (!view) throw new Error("game not ready");
		view.setSim = () => {
			throw new Error("broken on purpose");
		};
	});
	await page.getByRole("button", { name: "Training" }).click();
	await expect(panel(page)).toContainText("The game has stopped");
});

test("the game's script doesn't arrive: the loading screen says so, and offers to reload", async ({ page }) => {
	const scripts = /\/(assets\/index-[^/]*\.js|src\/main\.ts)/;
	await page.route(scripts, (route) => route.abort());
	await page.goto(TITLE);
	await expect(page.locator("#loading")).toContainText("The game couldn't be fetched");
	await page.unroute(scripts);
	await page.getByRole("button", { name: "Reload" }).click();
	await page.waitForFunction(() => window.__fight?.ready === true);
});
