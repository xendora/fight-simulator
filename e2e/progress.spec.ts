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
	await page.waitForFunction(
		() => window.__fight?.app.kind === "daily" && window.__fight.app.match !== null && !window.__fight.app.busy,
	);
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
	await page.getByRole("button", { name: "The block" }).click();
	await page.getByRole("button", { name: "Ladder" }).click();
	await expect(page.getByRole("heading", { name: "The ladder" })).toBeVisible();
	await page.getByRole("button", { name: "Start the climb" }).click();
	await page.waitForFunction(
		() => window.__fight?.app.kind === "ladder" && window.__fight.app.match !== null && !window.__fight.app.busy,
	);
	expect(await page.evaluate(() => window.__fight?.app.sim.fighters[1].def.name)).toBe("Tinder");
	await winRound(page);
	await page.getByRole("button", { name: "Next: Magpie" }).click();
	await page.waitForFunction(
		() => window.__fight?.app.ladder?.rung === 1 && window.__fight.app.match !== null && !window.__fight.app.busy,
	);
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
	await page.waitForFunction(
		() => window.__fight?.app.kind === "daily" && window.__fight.app.match !== null && !window.__fight.app.busy,
	);
	await loseRound(page);
	// It's counted already, before its result is up; and Esc brings that, not the pause menu.
	expect((await kept(page)).days[DAY]).toMatchObject({ tries: 1, won: false });
	const first = (await kept(page)).days[DAY].first;
	expect(await menuAt(page)).toBe("none");
	await page.keyboard.press("Escape");
	await expect(page.getByRole("heading", { name: "YOU LOSE" })).toBeVisible({ timeout: 2000 });
	await expect(page.locator("#menu")).toContainText("Your first try today: it's the one that's kept.");
	// (What it did to the street's people is in the morning's paper, beside it.)
	const paper = page.getByRole("region", { name: "The Morning Block" });
	await expect(paper).toContainText(/Saved.*Hurt.*Lost.*in all/s);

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

test("the level follows the player, a step a match, as the result says; and it can be turned off", async ({ page }) => {
	const level = (name: string) => page.getByRole("button", { name, exact: true });
	await level("Fight").click();
	await expect(level("5 normal")).toHaveClass(/\bon\b/);
	await level("Fight!").click();
	// Best of three, and both rounds lost. (The level is the same for all of the match.)
	for (const round of [1, 2]) {
		await page.waitForFunction(
			(n) => window.__fight?.app.match?.phase === "fight" && window.__fight.app.match.round === n,
			round,
			{ timeout: 60_000 },
		);
		const at = await page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			app.sim.fighters[0].hp = 1;
			app.sim.rules.timeLimit = app.sim.tick + 1;
			return app.settings.difficulty;
		});
		expect(at).toBe("normal");
	}
	await expect(page.getByRole("heading", { name: "YOU LOSE" })).toBeVisible({ timeout: 30_000 });
	await expect(page.locator("#menu")).toContainText("Level 5, down to 4");
	// The next is at that level, whether it's a rematch or chosen; and turned off, it's kept so.
	await level("Change fighter").click();
	await expect(level("4 fair")).toHaveClass(/\bon\b/);
	await level("Follows you: on").click();
	await expect(level("Follows you: off")).toBeFocused();
	const last = (await kept(page)).last;
	expect([last.level, last.follows]).toEqual(["fair", false]);
});

test("three goals of the player's own: read before a fight, done in it, paid for on its result, and another set", async ({
	page,
}) => {
	await page.getByRole("button", { name: "Fight", exact: true }).click();
	const others = ["As Basalt: break 20 pieces of the city in one round", "Land the whole of J J J J"];
	await expect(page.locator("#menu .goals li")).toHaveText(["Land a combo of 4 hits", ...others]);
	await page.getByRole("button", { name: "Fight!", exact: true }).click();
	// Both rounds lost, the first of them with a combo of four in it (as the round's tally has it).
	for (const round of [1, 2]) {
		await page.waitForFunction(
			(n) => window.__fight?.app.match?.phase === "fight" && window.__fight.app.match.round === n,
			round,
			{ timeout: 60_000 },
		);
		await page.evaluate((n) => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			if (n === 1) Object.assign(app.tally.stats, { bestCombo: 4 });
			app.sim.fighters[0].hp = 1;
			app.sim.rules.timeLimit = app.sim.tick + 1;
		}, round);
		if (round > 1) break;
		await expect(page.locator(".hud-card .goals li")).toHaveText(["Land a combo of 4 hits · done", ...others]);
	}
	await expect(page.getByRole("heading", { name: "YOU LOSE" })).toBeVisible({ timeout: 30_000 });
	const news = page.locator("#menu .news");
	await expect(news).toContainText("Goal done · Land a combo of 4 hits · 3,000 points of mastery");
	await expect(page.locator("#menu .goals li")).toHaveText(["Land 6 different moves in one round", ...others]);
	const p = await kept(page);
	expect(p.goals.done).toBe(1);
	expect(p.mastery.Kestrel).toBeGreaterThanOrEqual(3000);
});

test("a named opponent, once beaten, is met again in three presses, where and in the light they've chosen", async ({
	page,
}) => {
	// (Four fights begun, one of them won, and the game loaded twice.)
	test.setTimeout(240_000);
	const press = (name: string) => page.getByRole("button", { name, exact: true }).click();
	// (Every light the city is put in, as it's put in it.)
	await page.evaluate(() => {
		const { view } = window.__fight?.app ?? {};
		if (!view) throw new Error("game not ready");
		const lit: (string | null)[] = [];
		Object.assign(window, { lit });
		const setLight = view.setLight.bind(view);
		view.setLight = (name) => {
			lit.push(name);
			setLight(name);
		};
	});
	/** The round that's on, once it is: against whom, beside what, in what light, and how many win it. */
	const on = async (foe: string, round = 1) => {
		await page.waitForFunction(
			([name, n]) => {
				const app = window.__fight?.app;
				return app?.mode === "match" && !app.busy && app.sim.fighters[1].def.name === name && app.match?.round === n;
			},
			[foe, round] as const,
			{ timeout: 60_000 },
		);
		return page.evaluate(() => {
			const app = window.__fight?.app;
			const { lit } = window as unknown as { lit: (string | null)[] };
			return [app?.roundStart.start, lit.at(-1), app?.match?.roundsToWin];
		});
	};
	const quit = async () => {
		await page.keyboard.press("Escape");
		await press("Quit to title");
	};
	const menu = page.locator("#menu");
	// Nobody beaten yet: there's how to come by them. And where the matches are to be, and how, from now on.
	await press("Fight");
	await expect(menu).toContainText("Beat any of the ladder's opponents");
	await expect(page.getByRole("button", { name: "Tinder" })).toHaveCount(0);
	await press("Where and how");
	for (const name of ["Bank", "night", "Best of five"]) await press(name);
	await expect(page.getByRole("button", { name: "Best of five" })).toBeFocused();
	await press("Back");
	await expect(menu).toContainText("By the bank · at night · the usual rules · best of five, 90 seconds each");
	await press("Fight!");
	expect(await on("Basalt")).toEqual([4, "night", 3]);
	await quit();

	// The first of them beaten, on the ladder, where nothing the player has set counts.
	await press("The block");
	await press("Ladder");
	await press("Start the climb");
	expect(await on("Tinder")).toEqual([1, "day", 1]);
	await winRound(page);
	await expect(menu).toContainText("Beaten · Tinder: the Newsstand is yours");
	await press("Title");
	await press("Quit to title");

	await press("Fight");
	await press("Tinder");
	await press("Fight!");
	expect(await on("Tinder")).toEqual([4, "night", 3]);
	// (Every round of it is there.)
	await page.waitForFunction(() => window.__fight?.app.match?.phase === "fight", undefined, { timeout: 60_000 });
	await page.evaluate(() => {
		const { sim } = window.__fight?.app ?? {};
		if (sim) sim.rules.timeLimit = sim.tick + 1;
	});
	expect(await on("Tinder", 2)).toEqual([4, "night", 3]);
	await quit();
	// It's all as they left it the next time they come, and the rest of them are still to beat.
	await page.reload();
	await page.waitForFunction(() => window.__fight?.ready === true);
	await press("Fight");
	await expect(page.getByRole("button", { name: "Tinder", exact: true })).toHaveClass(/\bon\b/);
	await expect(page.getByRole("button", { name: "Magpie", exact: true })).toBeDisabled();
	await expect(menu).toContainText("By the bank · at night");
});

test("a lost ladder fight can't be undone, and giving one up ends the climb", async ({ page }) => {
	const climb = async () => {
		await page.waitForFunction(
			() => window.__fight?.app.kind === "ladder" && window.__fight.app.match !== null && !window.__fight.app.busy,
		);
	};
	await page.getByRole("button", { name: "The block" }).click();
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
	await expect(page.locator("#menu")).toContainText("a loss ends the climb: 1 of 8 beaten");
	await page.getByRole("button", { name: "Quit to title" }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "attract");
	const after = await kept(page);
	expect(after).toMatchObject({ fights: 3, wins: 1, ladder: { runs: 2, best: 1 } });
	expect(after.ladder.bestScore).toBeGreaterThanOrEqual(score);
});

test("a survival run given up is asked about first, and kept; and one left between waves is too", async ({ page }) => {
	await page.getByRole("button", { name: "The block" }).click();
	await page.getByRole("button", { name: "Survival" }).click();
	await page.getByRole("button", { name: "Start", exact: true }).click();
	await page.waitForFunction(
		() => window.__fight?.app.kind === "survival" && window.__fight.app.match !== null && !window.__fight.app.busy,
	);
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

test("a combo trial is passed by landing its string on the dummy, and the next begins by itself", async ({ page }) => {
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
	await page.waitForFunction(() => window.__fight?.keeper.profile.trials.length === 1);
	expect(await page.evaluate(() => window.__fight?.keeper.profile.trials)).toEqual(["P P P P"]);
	await expect(page.locator(".hud-trial")).toContainText("Combo trial 2");
	expect(await page.evaluate(() => window.__fight?.app.trial?.landed)).toBe(0);
});
