import { expect, type Page, test } from "@playwright/test";

/**
 * The player's progress: today's fight from the title screen through to a
 * result that's kept, the ladder moving on to its next opponent, and a
 * combo trial passed. The day is fixed (?day=), so today's fight is known.
 */

const DAY = "2026-12-14";

test.beforeEach(async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	await page.goto(`/?look=comic&day=${DAY}`);
	await page.waitForFunction(() => window.__fight?.ready === true);
	test.info().attach("errors", { body: JSON.stringify(errors) });
	expect(errors).toEqual([]);
});

/** Stand in for a won round: the opponent all but out, in front of us, and we jab until it lands. */
async function winRound(page: Page) {
	await page.waitForFunction(() => window.__fight?.app.match?.phase === "fight", undefined, { timeout: 60_000 });
	for (let i = 0; i < 300; i++) {
		const fighting = await page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			if (app.match?.phase !== "fight") return false;
			const [me, them] = app.sim.fighters;
			me.hp = me.def.maxHp;
			them.hp = 1;
			if (them.action.kind === "free" || them.action.kind === "guard") {
				them.pos.x = me.pos.x + 1.1;
				them.pos.z = me.pos.z;
			}
			return true;
		});
		if (!fighting) break;
		await page.keyboard.press("KeyJ", { delay: 40 });
		await page.waitForTimeout(200);
	}
}

test("today's fight: one round, scored, kept, and ready to share", async ({ page }) => {
	test.setTimeout(120_000);
	await expect(page.locator(".menu-greet")).toContainText("Today's fight");
	await page.getByRole("button", { name: "Today's fight" }).click();
	await expect(page.getByRole("heading", { name: /Today's fight · day/ })).toBeVisible();
	await page.getByRole("button", { name: "Fight it" }).click();
	await page.waitForFunction(() => window.__fight?.app.kind === "daily" && window.__fight.app.match !== null);
	const setup = await page.evaluate(() => {
		const app = window.__fight?.app;
		const keeper = window.__fight?.keeper;
		if (!app || !keeper) throw new Error("game not ready");
		return {
			day: keeper.daily.day,
			foe: app.sim.fighters[1].def.name,
			expected: keeper.daily.opponent.name,
			rounds: app.match?.roundsToWin,
		};
	});
	expect(setup.day).toBe(DAY);
	expect(setup.foe).toBe(setup.expected);
	expect(setup.rounds).toBe(1);
	// The score and style rank are up while they fight, and the score climbs as blows land.
	await expect(page.locator(".hud-score")).toBeVisible();
	await winRound(page);
	await expect(page.getByRole("heading", { name: "YOU WIN" })).toBeVisible({ timeout: 20_000 });
	await expect(page.locator(".menu .share")).toContainText(`vs ${setup.expected}`);
	await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
	const kept = await page.evaluate(() => {
		const raw = localStorage.getItem("fight.profile");
		return raw ? JSON.parse(raw) : null;
	});
	expect(kept.fights).toBe(1);
	expect(kept.days[DAY].tries).toBe(1);
	expect(kept.days[DAY].first).toBeGreaterThan(0);
	expect(kept.played).toEqual([DAY]);
	expect(kept.records.fastestKo).toBeGreaterThan(0);

	// Back at the title, the records remember it, after a reload too.
	await page.reload();
	await page.waitForFunction(() => window.__fight?.ready === true);
	await expect(page.locator(".menu-greet")).toContainText("your best today");
	await page.getByRole("button", { name: "Records" }).click();
	await expect(page.locator("#menu")).toContainText("Fights");
	expect(await page.evaluate(() => window.__fight?.keeper.profile.fights)).toBe(1);
});

test("the ladder: beat the first opponent and the next one is offered", async ({ page }) => {
	test.setTimeout(120_000);
	await page.getByRole("button", { name: "Ladder" }).click();
	await expect(page.getByRole("heading", { name: "The ladder" })).toBeVisible();
	await page.getByRole("button", { name: "Start the climb" }).click();
	await page.waitForFunction(() => window.__fight?.app.kind === "ladder" && window.__fight.app.match !== null);
	expect(await page.evaluate(() => window.__fight?.app.sim.fighters[1].def.name)).toBe("Tinder");
	await winRound(page);
	await page.getByRole("button", { name: "Next: Magpie" }).click();
	await page.waitForFunction(() => window.__fight?.app.ladder?.rung === 1 && window.__fight.app.match !== null);
	const run = await page.evaluate(() => {
		const app = window.__fight?.app;
		return {
			foe: app?.sim.fighters[1].def.name,
			score: app?.ladder?.score,
			best: window.__fight?.keeper.profile.ladder.best,
		};
	});
	expect(run.foe).toBe("Magpie");
	expect(run.score).toBeGreaterThan(0);
	expect(run.best).toBe(1);
});

test("a combo trial is passed by landing its string on the dummy", async ({ page }) => {
	test.setTimeout(60_000);
	await page.getByRole("button", { name: "Challenges" }).click();
	await page.getByRole("button", { name: "J J J J", exact: true }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "trial" && window.__fight.app.trial !== null);
	await expect(page.locator(".hud-trial")).toContainText("Combo trial 1");
	// Press each J as the last blow lands, however fast the page runs: wait on the trial's own count.
	const landed = () => page.evaluate(() => window.__fight?.app.trial?.landed ?? 0);
	for (let attempt = 0; attempt < 8; attempt++) {
		if (await page.evaluate(() => window.__fight?.app.trial?.done)) break;
		await page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) return;
			const [me, them] = app.sim.fighters;
			them.pos.x = me.pos.x + 1.1;
			them.pos.z = me.pos.z;
		});
		await page.waitForTimeout(600);
		for (let k = 0; k < 4; k++) {
			const before = await landed();
			await page.keyboard.press("KeyJ", { delay: 40 });
			const start = Date.now();
			while (Date.now() - start < 2500 && (await landed()) === before) await page.waitForTimeout(30);
			if ((await landed()) <= before) break;
		}
		await page.waitForTimeout(900);
	}
	expect(await page.evaluate(() => window.__fight?.app.trial?.done)).toBe(true);
	expect(await page.evaluate(() => window.__fight?.keeper.profile.trials)).toEqual(["P P P P"]);
	await expect(page.locator(".hud-trial")).toContainText("passed");
});
