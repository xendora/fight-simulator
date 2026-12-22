import { expect, type Page, test } from "@playwright/test";
import { playString } from "./support";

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
	await page.goto(`/?look=comic&quality=low&day=${DAY}`);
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
	await expect(page.getByRole("heading", { name: "YOU WIN" })).toBeVisible();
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

/** Into the round, and beaten in it: the clock run out on them, all but out against an opponent who's fresh. */
async function loseRound(page: Page) {
	await page.waitForFunction(() => window.__fight?.app.match?.phase === "fight", undefined, { timeout: 60_000 });
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const [me, them] = app.sim.fighters;
		me.hp = 1;
		them.hp = them.def.maxHp;
		app.sim.rules.timeLimit = app.sim.tick + 1;
	});
	await page.waitForFunction(() => window.__fight?.app.match?.decided === true);
}

const menuAt = (page: Page) => page.locator("#menu").getAttribute("data-screen");
const kept = (page: Page) =>
	page.evaluate(() => {
		const raw = localStorage.getItem("fight.profile");
		return raw ? JSON.parse(raw) : null;
	});

test("a lost first try at today's fight can't be undone, and starting one again counts as a loss", async ({ page }) => {
	await page.getByRole("button", { name: "Today's fight" }).click();
	await page.getByRole("button", { name: "Fight it" }).click();
	await page.waitForFunction(() => window.__fight?.app.kind === "daily" && window.__fight.app.match !== null);
	await loseRound(page);
	// It's counted already, before its result is up; and Esc brings that, not the pause menu.
	expect((await kept(page)).days[DAY]).toMatchObject({ tries: 1, won: false });
	const first = (await kept(page)).days[DAY].first;
	expect(await menuAt(page)).toBe("none");
	await page.keyboard.press("Escape");
	await expect(page.getByRole("heading", { name: "YOU LOSE" })).toBeVisible({ timeout: 2000 });
	await expect(page.locator("#menu")).toContainText("Your first try today: it's the one that's kept.");

	// Another go, started again from the pause menu: asked first, and it's a try.
	await page.getByRole("button", { name: "Try again" }).click();
	await page.waitForFunction(() => window.__fight?.app.match?.phase === "fight", undefined, { timeout: 60_000 });
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Restart fight" }).click();
	await expect(page.getByRole("heading", { name: "Restart this fight?" })).toBeVisible();
	await expect(page.locator("#menu")).toContainText("This try counts as a loss");
	// (Thought better of: back where they were, and nothing counted.)
	await page.keyboard.press("Escape");
	await expect(page.getByRole("heading", { name: "Paused" })).toBeVisible();
	expect((await kept(page)).days[DAY].tries).toBe(1);
	await page.getByRole("button", { name: "Restart fight" }).click();
	await page.getByRole("button", { name: "Restart it" }).click();
	await page.waitForFunction(() => window.__fight?.app.match?.phase === "intro");
	expect((await kept(page)).days[DAY]).toMatchObject({ tries: 2, first, won: false });
	expect((await kept(page)).fights).toBe(2);
});

test("a lost ladder fight can't be undone, and giving one up ends the climb", async ({ page }) => {
	const climb = async () => {
		await page.waitForFunction(() => window.__fight?.app.kind === "ladder" && window.__fight.app.match !== null);
	};
	await page.getByRole("button", { name: "Ladder" }).click();
	await page.getByRole("button", { name: "Start the climb" }).click();
	await climb();
	await loseRound(page);
	await page.keyboard.press("Escape");
	await expect(page.getByRole("heading", { name: "YOU LOSE" })).toBeVisible({ timeout: 2000 });
	expect(await page.evaluate(() => window.__fight?.app.ladder?.over)).toBe(true);
	expect((await kept(page)).ladder).toMatchObject({ runs: 1, best: 0 });

	// The next climb, a rung up, left for the title in the middle of its second fight: that's lost too.
	await page.getByRole("button", { name: "New run" }).click();
	await climb();
	await winRound(page);
	await page.getByRole("button", { name: "Next: Magpie" }).click();
	await page.waitForFunction(() => window.__fight?.app.ladder?.rung === 1 && !window.__fight.app.busy);
	const score = await page.evaluate(() => window.__fight?.app.ladder?.score ?? 0);
	await page.keyboard.press("Escape");
	await expect(page.getByRole("button", { name: "Give up this climb" })).toBeVisible();
	await page.getByRole("button", { name: "Quit to title" }).click();
	await expect(page.locator("#menu")).toContainText("a loss ends the climb: 1 of 7 beaten");
	await page.getByRole("button", { name: "Quit to title" }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "attract");
	const after = await kept(page);
	expect(after).toMatchObject({ fights: 3, wins: 1, ladder: { runs: 2, best: 1 } });
	expect(after.ladder.bestScore).toBeGreaterThanOrEqual(score);
});

test("a survival run given up is asked about first, and kept; and one left between waves is too", async ({ page }) => {
	await page.getByRole("button", { name: "Survival" }).click();
	await page.getByRole("button", { name: "Start", exact: true }).click();
	await page.waitForFunction(() => window.__fight?.app.kind === "survival" && window.__fight.app.match !== null);
	await winRound(page);
	await expect(page.getByRole("button", { name: "Wave 2" })).toBeVisible();
	expect((await kept(page)).survival).toMatchObject({ runs: 1, best: 1 });
	// Leaving here is the end of it: asked, and thought better of.
	await page.getByRole("button", { name: "Title", exact: true }).click();
	await expect(page.locator("#menu")).toContainText("It ends after 1 wave");
	await page.getByRole("button", { name: "Back" }).click();
	await page.getByRole("button", { name: "Wave 2" }).click();
	await page.waitForFunction(() => window.__fight?.app.survival?.wave.n === 2 && !window.__fight.app.busy);
	await page.waitForFunction(() => window.__fight?.app.match?.phase === "fight", undefined, { timeout: 60_000 });
	await page.keyboard.press("Escape");
	// A new look would load the page again, and that would be the end of the run: it waits for the title.
	await page.getByRole("button", { name: "Options" }).click();
	await page.getByRole("button", { name: "Look: comic book" }).click();
	await expect(page.getByRole("button", { name: "Look: gritty" })).toBeVisible();
	await expect(page.locator("#menu")).toContainText("That changes once you're back at the title");
	await page.getByRole("button", { name: "Look: gritty" }).click();
	await expect(page.locator("#menu")).not.toContainText("That changes once you're back at the title");
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Give up this run" }).click();
	await expect(page.locator("#menu")).toContainText("It ends in wave 2");
	const score = await page.evaluate(() => window.__fight?.app.scoreSoFar ?? 0);
	expect(score).toBeGreaterThan(0);
	await page.getByRole("button", { name: "Give up", exact: true }).click();
	await expect(page.getByRole("heading", { name: "YOU LOSE" })).toBeVisible();
	await expect(page.locator("#menu")).toContainText("given up");
	await expect(page.getByRole("button", { name: "New run" })).toBeVisible();
	expect((await kept(page)).survival).toMatchObject({ runs: 1, best: 1, bestScore: score, waves: 1 });
});

test("a combo trial is passed by landing its string on the dummy", async ({ page }) => {
	await page.getByRole("button", { name: "Challenges" }).click();
	await page.getByRole("button", { name: "J J J J", exact: true }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "trial" && window.__fight.app.trial !== null);
	await expect(page.locator(".hud-trial")).toContainText("Combo trial 1");
	// Within reach of the dummy.
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const [me, them] = app.sim.fighters;
		them.pos.x = me.pos.x + 1.1;
		them.pos.z = me.pos.z;
	});
	await playString(page, "KeyJ", 4);
	await page.waitForFunction(() => window.__fight?.app.trial?.done === true);
	expect(await page.evaluate(() => window.__fight?.keeper.profile.trials)).toEqual(["P P P P"]);
	await expect(page.locator(".hud-trial")).toContainText("passed");
});
