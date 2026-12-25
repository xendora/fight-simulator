import type { Page } from "@playwright/test";
import { heroes } from "../src/content/fighters";
import { masteryPoints } from "../src/content/mastery";
import { suitById, suitsFor, wearing } from "../src/content/suits";
import { PLAIN_TERMS } from "../src/content/terms";
import { blankProfile } from "../src/progress/profile";
import { centreOffset } from "../src/sim/fighter";
import { byHand, expect, type Frames, test } from "./support";

/**
 * Choosing a fighter: whoever's chosen, or come to, stands in the street beside the select screen, in what they'd wear and
 * as big as they'll go; the move list shows what's pressed on it, and a suit just won can be tried on from the result.
 */

type Handle = NonNullable<Window["__fight"]>;

/** The main colours of a hero in a suit (their own first one, if not given): what tells it from the others. */
function colours(hero: number, suit?: string) {
	const plain = heroes()[hero];
	if (!plain) throw new Error(`no hero ${hero}`);
	const { primary, accent } = wearing(plain, suit ? suitById(suit) : suitsFor(plain.name)[0]).look;
	return { name: plain.name, primary, accent };
}

/** From their soles up to the top of their head (m). */
const HEIGHTS = heroes().map((h) => 2 * centreOffset(h));

/** Whoever's there: who, in what colours, who's behind them, and where the first of them is in the picture. */
async function standing(page: Page) {
	return page.evaluate((heights) => {
		const { app } = window.__fight as Handle;
		const [me, them] = app.sim.fighters;
		const height = heights[app.fighterDefs.findIndex((d) => d.name === me.def.name)] ?? 0;
		const at = (y: number) => app.view.toScreen({ x: me.pos.x, y: me.pos.y + y, z: me.pos.z });
		const [feet, head] = [at(0), at(height)];
		const panel = document.querySelector("#menu .menu-panel")?.getBoundingClientRect();
		return {
			mode: app.mode,
			who: { name: me.def.name, primary: me.def.look.primary, accent: me.def.look.accent },
			drawn: app.view.fighters.map((f) => f.root.name),
			behind: them.def.name,
			tall: feet.y - head.y,
			across: feet.x,
			beside: (panel?.right ?? 0) / innerWidth,
		};
	}, HEIGHTS);
}

/**
 * Frames till this hero's standing there, in these colours (and this one's behind them): however long what they wear takes
 * to be painted, which goes by the clock and not by the frame.
 */
async function comes(page: Page, who: ReturnType<typeof colours>, behind?: string) {
	const there = () =>
		page.evaluate(
			async ([who, behind]) => {
				const { app } = window.__fight as Handle;
				// (And a couple more, for the camera to be where it goes for them.)
				await (window as unknown as { lab: Frames }).lab.frames(2);
				if (app.mode !== "choosing" || app.busy) return false;
				const [me, them] = app.sim.fighters;
				const { primary, accent } = me.def.look;
				const right = me.def.name === who.name && primary === who.primary && accent === who.accent;
				return right && app.sim.tick > 2 && (behind === undefined || them.def.name === behind);
			},
			[who, behind] as const,
		);
	await expect.poll(there, { message: `${who.name} standing there`, timeout: 60_000, intervals: [50] }).toBe(true);
}

const pick = (page: Page, what: string, arg?: string) =>
	page.evaluate(([what, arg]) => (window as unknown as { lab: Frames }).lab.pick(what, arg), [what, arg] as const);

/** Come to a button, by the keys or a mouse, and pressed nothing. */
const comeTo = (page: Page, what: string, arg?: string) =>
	page.locator(`#menu button[data-do="${what}"]${arg === undefined ? "" : `[data-arg="${arg}"]`}`).focus();

const screen = (page: Page) => page.evaluate(() => document.getElementById("menu")?.dataset.screen);

test("whoever's chosen stands beside the screen, as they'd be, and big enough to be seen", async ({ page }) => {
	test.setTimeout(240_000);
	await page.goto("/?quality=low&look=comic");
	await byHand(page, true);
	for (const [width, height] of [
		[1920, 1080],
		[1280, 720],
	] as const) {
		await page.setViewportSize({ width, height });
		await pick(page, "select");
		await comes(page, colours(0), "Basalt");
		const got = await standing(page);
		expect(got.drawn).toEqual(["Kestrel", "Basalt"]);
		expect(got.tall, `${width} × ${height}`).toBeGreaterThan(0.5);
		// (And in the middle of what the screen has left of the window, not behind it.)
		expect(Math.abs(got.across - (1 + got.beside) / 2)).toBeLessThan(0.06);
		await pick(page, "title");
		await page.evaluate(async () => {
			const { app } = window.__fight as Handle;
			await (window as unknown as { lab: Frames }).lab.till(
				"the title's fight",
				() => app.mode === "attract" && !app.busy,
			);
		});
	}

	// Another hero, picked: they throw the hardest blow they have.
	await page.evaluate(() => {
		const { app } = window.__fight as Handle;
		const thrown: string[] = [];
		Object.assign(window, { thrown });
		app.eventListeners.push((events) => {
			for (const e of events) if (e.type === "attack" && e.who === 0 && app.mode === "choosing") thrown.push(e.move);
		});
	});
	await pick(page, "select");
	await pick(page, "hero", "1");
	await comes(page, colours(1));
	await page.evaluate(async () => {
		const { thrown } = window as unknown as { thrown: string[] };
		await (window as unknown as { lab: Frames }).lab.till("a blow thrown", () => thrown.includes("avalanche"), 240);
	});

	// A suit that's a long way off, only come to, is on them all the same; and off again as somebody else is.
	await comeTo(page, "suit", "basalt-revenant");
	await comes(page, colours(1, "basalt-revenant"));
	await expect(page.locator("#menu .suit-said")).toContainText("survival");
	// (Pressed, it's still not theirs.)
	await pick(page, "suit", "basalt-revenant");
	expect(await page.evaluate(() => window.__fight?.keeper.profile.suits.Basalt)).toBeUndefined();
	await comeTo(page, "hero", "2");
	await comes(page, colours(2));
	await expect(page.locator("#menu .card")).toContainText("Nightfall");
	await comeTo(page, "fight");
	await comes(page, colours(1));

	// Whoever they're to meet is behind them.
	await pick(page, "against", "2");
	await comes(page, colours(1), "Vesper");
	expect((await standing(page)).drawn).toEqual(["Basalt", "Vesper"]);

	// And the fight they go to has the two of them, in the city, with nothing left of any of that.
	await pick(page, "fight");
	await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		await (window as unknown as { lab: Frames }).lab.till("the match", () => app.mode === "match" && !app.busy);
	});
	const on = await page.evaluate(() => {
		const { app } = window.__fight as Handle;
		return [
			app.sim.fighters.map((f) => f.def.name),
			app.standing,
			app.roundStart.scene,
			app.view.camera.view?.enabled ?? false,
		];
	});
	expect(on).toEqual([["Basalt", "Vesper"], null, null, false]);
});

test("the move list shows whatever's pressed on it, from the menus, and leads back", async ({ page }) => {
	test.setTimeout(240_000);
	await page.goto("/?quality=low&look=comic");
	await byHand(page, true);
	await pick(page, "select");
	await pick(page, "hero", "2");
	await comes(page, colours(2));
	await pick(page, "moves");
	expect(await screen(page)).toBe("moves");
	await expect(page.locator("#menu h2").first()).toHaveText("Move list · Vesper");
	const landed = (what: string, blows: number) =>
		page.evaluate(
			async ([what, blows]) => {
				const { app } = window.__fight as Handle;
				const { lab } = window as unknown as { lab: Frames };
				let hits = 0;
				const hear = (events: readonly { type: string }[]) => {
					if (app.standing?.shows === what) for (const e of events) if (e.type === "hit") hits++;
				};
				app.eventListeners.push(hear);
				await lab.till(`${what} shown`, () => hits >= blows, 900);
				app.eventListeners.splice(app.eventListeners.indexOf(hear), 1);
				return app.sim.fighters.map((f) => f.def.name);
			},
			[what, blows] as const,
		);
	await pick(page, "showMove", "P P P P");
	await expect(page.locator('#menu button[data-arg="P P P P"]')).toHaveAttribute("aria-pressed", "true");
	expect(await landed("P P P P", 4)).toEqual(["Vesper", "Kestrel"]);
	// Another in the middle of it, and then that one over again.
	await pick(page, "showMove", "throw");
	expect(await landed("throw", 1)).toEqual(["Vesper", "Kestrel"]);
	await pick(page, "showMove", "throw");
	await landed("throw", 1);
	await expect(page.locator('#menu button[aria-pressed="true"][data-do="showMove"]')).toHaveCount(1);
	// Another hero's list, and it's them, waiting to be asked.
	await pick(page, "movesHero", "1");
	await comes(page, colours(1));
	expect(await page.evaluate(() => window.__fight?.app.standing?.shows)).toBeUndefined();
	// Back to the hero they were choosing, and from there to the title, whose fight is behind it again.
	await pick(page, "closeMoves");
	expect(await screen(page)).toBe("select");
	await comes(page, colours(2));
	await pick(page, "title");
	await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		await (window as unknown as { lab: Frames }).lab.till(
			"the title's fight",
			() => app.mode === "attract" && !app.busy,
		);
	});

	// In a fight it's only a list: there's nobody to show it, and the fight waits.
	await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Frames };
		await lab.pick("training");
		await app.startMatch(0, "easy", 1);
		await lab.frames(10);
	});
	await page.evaluate(() => (window as unknown as { lab: Frames }).lab.key("KeyM"));
	expect(await screen(page)).toBe("moves");
	await expect(page.locator('#menu button[data-do="showMove"]')).toHaveCount(0);
	expect(await page.evaluate(() => window.__fight?.app.mode)).toBe("match");
});

test("a suit just won can be tried on from the result", async ({ page }) => {
	test.setTimeout(240_000);
	// (A point short of what it takes: any fight will do it.)
	const profile = { ...blankProfile(), mastery: { Kestrel: masteryPoints(15) - 1 } };
	await page.addInitScript((p) => localStorage.setItem("fight.profile", p), JSON.stringify(profile));
	await page.goto("/?quality=low&look=comic");
	await byHand(page);
	await page.evaluate(
		async (terms) => {
			const { app } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Frames };
			const menu = document.getElementById("menu") as HTMLElement;
			await lab.pick("training");
			await app.startMatch(0, "easy", 1, terms);
			await lab.till("the fight", () => app.match?.phase === "fight");
			await lab.till(
				"the knockout",
				() => {
					const [me, them] = app.sim.fighters;
					them.hp = Math.min(them.hp, 1);
					me.hp = me.def.maxHp;
					if (them.action.kind === "free" || them.action.kind === "guard") {
						them.pos.x = me.pos.x + 1.1;
						them.pos.z = me.pos.z;
					}
					if (app.sim.tick % 30 === 0)
						for (const type of ["keydown", "keyup"]) dispatchEvent(new KeyboardEvent(type, { code: "KeyJ" }));
					return app.match?.phase !== "fight";
				},
				1800,
			);
			await lab.till("the result", () => menu.dataset.screen === "result");
			// (It takes no press for a moment.)
			await new Promise((r) => setTimeout(r, 600));
		},
		{ ...PLAIN_TERMS, wins: 1 },
	);
	await expect(page.locator("#menu .news")).toContainText("New suit · Halo for Kestrel");
	await pick(page, "tryOn", "kestrel-halo");
	expect(await screen(page)).toBe("select");
	await expect(page.locator('#menu button[data-do="suit"][data-arg="kestrel-halo"]')).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await comes(page, colours(0, "kestrel-halo"));
	expect(await page.evaluate(() => window.__fight?.keeper.profile.suits.Kestrel)).toBe("kestrel-halo");
});
