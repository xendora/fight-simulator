import type { Page } from "@playwright/test";
import { REPLAYS } from "../src/content/replays";
import { writeTape } from "../src/replay/tape";
import { unfought } from "../tests/support/fights";
import { expect, test } from "./support";

/**
 * The menus: every screen leads back to where it was opened from, fits the window it's in with all of its buttons in
 * reach of the keys, and is kept apart from the fight behind it; and with only a touch screen there's a way out of
 * everything. (Most of it needs no fight, so none is built: see `still`. A fight on one is touch.spec.ts's.)
 */

type Handle = NonNullable<Window["__fight"]>;

async function load(page: Page, query = "") {
	await page.goto(`/?quality=low${query}`);
	await page.waitForFunction(() => window.__fight?.ready === true);
}

/** Leave the title's fight as it is behind the menus: no new one is built for any mode, and nothing more is drawn. */
async function still(page: Page) {
	await page.evaluate(() => {
		const { app } = window.__fight as Handle;
		app.view.renderer.setAnimationLoop(null);
		app.restart = async () => true;
	});
}

const menu = (page: Page) => page.locator("#menu");
const tick = (page: Page) => page.evaluate(() => (window.__fight as Handle).app.sim.tick);
const mode = (page: Page) => page.evaluate(() => (window.__fight as Handle).app.mode);

test("every screen leads back to where it was opened from: the title, or a fight's pause menu", async ({ page }) => {
	await load(page);
	await still(page);
	const lost = await page.evaluate(async () => {
		const { app, keeper } = window.__fight as Handle;
		const menu = document.getElementById("menu") as HTMLElement;
		const at = () => menu.dataset.screen;
		const esc = () => window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape" }));
		const settle = () => new Promise((r) => setTimeout(r, 0));
		const press = (what: string) => menu.querySelector<HTMLButtonElement>(`button[data-do="${what}"]`)?.click();
		const starts: Record<string, () => Promise<unknown>> = {
			title: () => app.toTitle(),
			match: () => app.startMatch(0, "normal", 1),
			"today's fight": () => app.startDaily(keeper.daily),
			ladder: () => app.startLadder(0),
			survival: () => app.startSurvival(0),
			"two players": () => app.startVersus([0, 1], ["keyboard", 0]),
			training: () => app.startTraining(),
			lessons: () => app.startLesson(),
			drill: () => app.startDrill("after"),
			situation: () => app.startSituation(0),
			trial: async () => {
				esc();
				for (const what of ["title", "challenges", "trial"]) press(what);
			},
			cinematic: () => app.startCinematic(),
			movie: () => app.startMovie(),
		};
		// Buttons that open another screen (the rest start something, change a setting, or reload the page).
		// ("Leave" asks whether they're sure, as quitting a fight that counts does.)
		const opens = new Set(
			"select two terms daily block ladder survival challenges records movie fights controls options access moves keys leave".split(
				" ",
			),
		);
		const wrong: string[] = [];
		let walked = 0;
		for (const [from, begin] of Object.entries(starts)) {
			const home = from === "title" ? "title" : "pause";
			/** To the title, and from there into the fight and its pause menu. */
			const start = async () => {
				for (let i = 0; i < 12 && at() !== "title"; i++) {
					if (at() === "pause") press("title");
					else if (at() === "sure") press("sure");
					else esc();
					await settle();
				}
				if (home === "pause") {
					press("training");
					await settle();
					await begin();
					esc();
					await settle();
				}
				return at() === home;
			};
			const queue: string[][] = [[]];
			while (queue.length > 0) {
				const path = queue.shift() as string[];
				for (const way of ["Esc", "Back"]) {
					if (!(await start())) return [...wrong, `can't get to ${from}'s ${home}: at ${at()}`];
					for (const p of path) press(p);
					if (way === "Esc" && path.length < 4)
						for (const b of menu.querySelectorAll<HTMLElement>("button")) {
							const what = b.dataset.do ?? "";
							if (opens.has(what) && !path.includes(what)) queue.push([...path, what]);
						}
					for (let left = path.length; left > 0 && at() !== home; left--) {
						if (way === "Esc") esc();
						else [...menu.querySelectorAll("button")].find((b) => b.textContent === "Back")?.click();
					}
					walked++;
					if (at() !== home) wrong.push(`${way} from ${from} > ${path.join(" > ")}: ended at ${at()}`);
				}
			}
		}
		return walked > 100 ? wrong : [`only ${walked} ways walked`];
	});
	expect(lost).toEqual([]);
});

/** The page sizes a menu must fit: two laptops' windows, and two phones' on their sides; and one with its words made bigger. */
const SIZES = [
	[1280, 720, 0],
	[1366, 657, 0],
	[844, 390, 0],
	[640, 360, 0],
	[1280, 720, 1],
] as const;

test("every button can be reached by the keys, with the one chosen in view, whatever the window's size", async ({
	page,
}) => {
	// (As many fights as there's room for, of every kind, the last of them from a game that wrote them another way.)
	const fights = Array.from({ length: REPLAYS.last + REPLAYS.kept }, (_, i) => writeTape(unfought(i, 1 + (i % 3))));
	fights.push(`0${fights.pop()?.slice(1)}`);
	await page.addInitScript(
		({ fights, last }) =>
			localStorage.setItem("fight.fights", JSON.stringify(fights.map((f, i) => [f, i < last ? "" : "k"]))),
		{ fights, last: REPLAYS.last },
	);
	await load(page);
	await still(page);
	for (const [width, height, size] of SIZES) {
		await page.setViewportSize({ width, height });
		const wrong = await page.evaluate(
			async ({ size, sent, tape }) => {
				const { app, keeper } = window.__fight as Handle;
				app.settings.size = size;
				app.frame(performance.now());
				// (Everybody there is to meet beaten, so that they're all there to be chosen from.)
				keeper.profile.beaten = "tinder magpie bulwark clamp comet heron rampart nightjar".split(" ");
				const menu = document.getElementById("menu") as HTMLElement;
				const key = (code: string) => window.dispatchEvent(new KeyboardEvent("keydown", { code }));
				const press = (what: string) => menu.querySelector<HTMLButtonElement>(`button[data-do="${what}"]`)?.click();
				const wrong: string[] = [];
				const check = (name: string) => {
					if (menu.dataset.screen !== name) return wrong.push(`${name} isn't up: ${menu.dataset.screen} is`);
					// (But for what's only there for the mouse, where the keys do the same without going to it.)
					const all = [...menu.querySelectorAll<HTMLButtonElement>('button:not([disabled]):not([tabindex="-1"])')];
					const body = menu.querySelector(".menu-body");
					// (A row that's one choice is come to at whichever's chosen, so it takes as many presses as it's long.)
					const rows = all.map((b) => b.dataset.row).filter(Boolean);
					const along = Math.max(8, ...rows.map((row) => rows.filter((r) => r === row).length));
					const met = new Set<Element | null>();
					/** The most of the text that's been in view, from the top down, with nothing left out. */
					let read = body?.clientHeight ?? 0;
					const look = (after: string) => {
						const b = document.activeElement as HTMLElement;
						met.add(b);
						const r = b.getBoundingClientRect();
						const view = b.closest(".menu-body")?.getBoundingClientRect() ?? { top: 0, bottom: innerHeight };
						const seen =
							r.top >= Math.max(0, view.top) - 1 &&
							r.bottom <= Math.min(innerHeight, view.bottom) + 1 &&
							r.left >= 0 &&
							r.right <= innerWidth + 1;
						if (!all.includes(b as HTMLButtonElement) || !seen)
							wrong.push(`${name}, ${after}: ${b.textContent?.trim().slice(0, 20)} is chosen, and out of view`);
						if (body && body.scrollTop <= read + 1) read = Math.max(read, body.scrollTop + body.clientHeight);
					};
					look("as it opens");
					if (body && body.scrollTop > 0) wrong.push(`${name} doesn't open at its top`);
					// (Down till it's all been come to and read: a press goes on to the next button, or by a third of a page.)
					const done = () => all.every((b) => met.has(b)) && (!body || read >= body.scrollHeight - 13);
					for (let i = 0; i < 20 || (i < 80 + all.length && !done()); i++)
						for (const code of ["ArrowDown", ...Array<string>(along).fill("ArrowRight")]) {
							key(code);
							look(`after ${code}`);
						}
					for (let i = 0; i < 60; i++) {
						key("ArrowUp");
						look("after ArrowUp");
					}
					const missed = all.filter((b) => !met.has(b)).map((b) => b.textContent?.trim().slice(0, 20));
					if (missed.length > 0) wrong.push(`${name}: the keys never come to ${missed.join(", ")}`);
					if (body && read < body.scrollHeight - 13)
						wrong.push(`${name}: read to ${Math.round(read)} of ${body.scrollHeight}`);
				};
				const title = () => {
					for (let i = 0; i < 4 && menu.dataset.screen !== "title"; i++) key("Escape");
				};
				for (const path of [
					"",
					"select",
					"select terms",
					"two",
					"daily",
					"block",
					"block ladder",
					"block survival",
					"challenges",
					"records",
					"records fights",
					"movie",
					"movie fights",
					"controls",
					"controls moves",
					"controls keys",
					"options",
					"options access",
				]) {
					title();
					const ways = path.split(" ").filter(Boolean);
					for (const p of ways) press(p);
					check(ways.at(-1) ?? "title");
				}
				// Two people sitting down, one of them at the keyboard: left and right choose their hero (which writes the
				// screen again), and what says they're ready is still what's chosen, and in view.
				title();
				press("two");
				press("sit");
				for (const code of ["ArrowRight", "ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"]) key(code);
				const [ready, seats] = [document.activeElement as HTMLElement, menu.querySelector(".menu-body")];
				const [r, view] = [ready.getBoundingClientRect(), seats?.getBoundingClientRect()];
				if (ready.dataset.do !== "ready" || !view || r.top < view.top - 1 || r.bottom > view.bottom + 1)
					wrong.push(`two, sat down: ${ready.textContent?.trim().slice(0, 20)} is chosen, or it's out of view`);
				key("Escape");
				// Practice, paused: training (what the dummy does, and where), a trial and a situation.
				title();
				for (const ways of ["training", "challenges trial", "challenges situation"]) {
					for (const p of ways.split(" ")) press(p);
					await new Promise((r) => setTimeout(r, 0));
					key("Escape");
					check("pause");
					press("title");
					app.frame(performance.now());
				}
				// And a fight's own: paused, and over (which answers to no key for a moment).
				title();
				press("training");
				await app.startMatch(0, "normal", 1);
				key("Escape");
				check("pause");
				press("resume");
				press("training");
				await app.startLadder(0);
				key("Escape");
				press("title");
				check("sure");
				press("notSure");
				press("resume");
				/** The match over, and its result up. */
				const over = async (winner: 0 | 1) => {
					await app.startMatch(0, "normal", 1);
					if (!app.match) throw new Error("no match");
					// (Lost, with the longest there is to say of what beat them.)
					const once = { damage: 400, punches: 0, kicks: 0, by: { skywardElbow: 12 } };
					const beaten = [
						{ cause: "through", times: 12, ...once } as const,
						{ cause: "down", times: 12, ...once } as const,
					];
					if (winner === 1) app.match.results.push({ winner, how: "ko", perfect: false, beaten });
					// (And written down, so that it can be watched, kept and sent from there.)
					else app.match.results.push({ winner, how: "ko", perfect: false });
					Object.assign(app, { taped: tape.rounds.slice(0, 1) });
					app.match.phase = "matchOver";
					app.match.winner = winner;
					app.frame(performance.now());
					await new Promise((r) => setTimeout(r, 700));
					check("result");
				};
				await over(0);
				press("title");
				app.frame(performance.now());
				press("training");
				// Two people's: paused, with the gamepad of one of them gone; and over.
				await app.startVersus([0, 2], ["keyboard", 0]);
				key("Escape");
				app.frame(performance.now());
				check("pause");
				press("resume");
				if (!app.match) throw new Error("no match");
				app.match.phase = "matchOver";
				app.match.winner = 1;
				app.frame(performance.now());
				await new Promise((r) => setTimeout(r, 700));
				check("result");
				press("title");
				app.frame(performance.now());
				press("training");
				// A fight somebody has sent; it's from another game, so being played through first; and one being watched, paused
				// and over.
				key("Escape");
				press("title");
				app.frame(performance.now());
				location.hash = `fight=${sent}`;
				for (let i = 0; i < 100 && menu.dataset.screen !== "sent"; i++) await new Promise((r) => setTimeout(r, 10));
				check("sent");
				press("watchFight");
				check("checking");
				press("stopFilm");
				await new Promise((r) => setTimeout(r, 50));
				press("title");
				press("training");
				await app.watch(tape as never);
				key("Escape");
				check("pause");
				press("resume");
				if (!app.match) throw new Error("no match");
				app.match.phase = "matchOver";
				app.match.winner = 1;
				app.frame(performance.now());
				await new Promise((r) => setTimeout(r, 700));
				check("watched");
				press("title");
				app.frame(performance.now());
				press("training");
				// The drill for what beat them: its pause menu, and what it says once it's done.
				await over(1);
				press("drill");
				await new Promise((r) => setTimeout(r, 0));
				key("Escape");
				check("pause");
				press("resume");
				app.lesson?.next();
				app.frame(performance.now());
				await new Promise((r) => setTimeout(r, 700));
				check("drilled");
				press("title");
				app.frame(performance.now());
				return wrong;
			},
			{ size, sent: fights[0] as string, tape: unfought(4, 3) },
		);
		expect(wrong, `${width} × ${height}, words at ${100 + 50 * size}%`).toEqual([]);
	}
});

test("what's pressed in the pause menu, or to leave it, is nothing to the fight", async ({ page }) => {
	await load(page, "&training");
	await page.evaluate(() => {
		const { app } = window.__fight as Handle;
		const did: string[] = [];
		Object.assign(window, { did });
		app.eventListeners.push((events) => {
			for (const e of events) if ("who" in e && e.who === 0) did.push(e.type);
			const kind = app.sim.fighters[0].action.kind;
			if (kind !== "free") did.push(kind);
		});
	});
	const did = () => page.evaluate(() => (window as unknown as { did: string[] }).did);
	/** Paused, these pressed, and then the fight let go on for a while. */
	const through = async (...pressed: string[]) => {
		await page.waitForFunction(() => !(window.__fight as Handle).app.settings.paused);
		await page.keyboard.press("Escape");
		await expect(menu(page)).toHaveAttribute("data-screen", "pause");
		for (const code of pressed) await page.keyboard.press(code);
		await expect(menu(page)).toBeHidden();
		const from = await tick(page);
		await page.waitForFunction((t) => (window.__fight as Handle).app.sim.tick > t + 40, from);
	};
	await through("KeyK", "KeyU", "KeyI", "KeyL", "KeyN", "ShiftLeft", "Escape");
	expect(await did()).toEqual([]);
	// The press that picks Resume isn't a punch.
	await through("Space", "KeyJ");
	expect(await did()).toEqual([]);
	// (And the next one is.)
	await page.keyboard.press("KeyJ");
	await expect.poll(did).toContain("attack");
});

test("the move list, another window or a lost gamepad stop the fight till the player is back", async ({ page }) => {
	await load(page, "&training");
	const stopped = async () => {
		await expect.poll(() => page.evaluate(() => (window.__fight as Handle).app.settings.paused)).toBe(true);
		const at = await tick(page);
		await page.waitForTimeout(700);
		expect(await tick(page)).toBe(at);
	};
	const goesOn = async () => {
		await expect(menu(page)).toBeHidden();
		const at = await tick(page);
		await page.waitForFunction((t) => (window.__fight as Handle).app.sim.tick > t + 5, at);
	};
	await page.keyboard.press("KeyM");
	await expect(menu(page)).toHaveAttribute("data-screen", "moves");
	await stopped();
	await page.keyboard.press("KeyM");
	await goesOn();
	// From the pause menu it's back to the pause menu.
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Move list" }).click();
	await expect(menu(page)).toHaveAttribute("data-screen", "moves");
	await page.keyboard.press("Escape");
	await expect(menu(page)).toHaveAttribute("data-screen", "pause");
	await page.keyboard.press("Escape");
	await goesOn();
	await page.evaluate(() => window.dispatchEvent(new Event("blur")));
	await expect(menu(page)).toHaveAttribute("data-screen", "pause");
	await stopped();
	await page.keyboard.press("Escape");
	await goesOn();
	// A gamepad nobody was playing with can go; the one in their hands can't.
	const gone = () =>
		page.evaluate(() =>
			window.dispatchEvent(Object.assign(new Event("gamepaddisconnected"), { gamepad: { index: 0 } })),
		);
	await gone();
	await goesOn();
	await page.evaluate(() => {
		(window.__fight as Handle).app.human.onPad = 0;
	});
	await gone();
	await expect(menu(page)).toHaveAttribute("data-screen", "pause");
	await stopped();
	// With nobody playing (a fight to watch) there's nobody to wait for.
	await page.getByRole("button", { name: "Quit to title" }).click();
	await page.waitForFunction(() => (window.__fight as Handle).app.mode === "attract");
	await page.evaluate(() => window.dispatchEvent(new Event("blur")));
	await expect(menu(page)).toHaveAttribute("data-screen", "title");
});

test("a result that has just come up takes no key for a moment, so the last punch doesn't pick from it", async ({
	page,
}) => {
	await load(page);
	await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		document.querySelector<HTMLButtonElement>('#menu button[data-do="training"]')?.click();
		app.restart = async () => true;
		await app.startMatch(0, "normal", 1);
		if (!app.match) throw new Error("no match");
		app.match.phase = "matchOver";
		app.match.winner = 0;
		// Someone still punching as it comes up, several times a second.
		const seen = { up: 0, picked: 0 };
		Object.assign(window, { seen });
		const rematch = app.rematch.bind(app);
		app.rematch = async () => {
			seen.picked = performance.now();
			return rematch();
		};
		// (The very moment it comes up, not when somebody next looks: a frame can take a fifth of a second here.)
		const menu = document.getElementById("menu") as HTMLElement;
		const { dataset } = menu;
		const watched = new Proxy(dataset, {
			set(to, name, value) {
				if (name === "screen" && value === "result") seen.up ||= performance.now();
				return Reflect.set(to, name, value);
			},
		});
		Object.defineProperty(menu, "dataset", { get: () => watched, configurable: true });
		const punch = setInterval(() => {
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyJ" }));
			// (Seen to at once: a busy page can be a while coming round to it again, and what's next is a key held.)
			if (seen.picked > 0) clearInterval(punch);
		}, 40);
	});
	await page.waitForFunction(() => (window as unknown as { seen: { picked: number } }).seen.picked > 0);
	const { up, picked } = await page.evaluate(() => (window as unknown as { seen: Record<string, number> }).seen);
	expect(up).toBeGreaterThan(0);
	expect(Number(picked) - Number(up)).toBeGreaterThan(490);

	// And a button held since before it came up repeats for as long as it's held, and picks nothing by it.
	const held = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { seen } = window as unknown as { seen: { up: number; picked: number } };
		const menu = document.getElementById("menu") as HTMLElement;
		const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
		const till = async (screen: string) => {
			while (menu.dataset.screen !== screen) await wait(20);
		};
		// (To the page, as a real key goes: sent to the window itself, whatever listens there hears it in no special order.)
		const press = (type: string, repeat = false) =>
			document.body.dispatchEvent(new KeyboardEvent(type, { code: "KeyJ", repeat, cancelable: true, bubbles: true }));
		await till("none");
		press("keyup");
		press("keydown");
		if (!app.match) throw new Error("no match");
		app.match.phase = "matchOver";
		app.match.winner = 0;
		seen.picked = 0;
		await till("result");
		for (let i = 0; i < 25; i++) {
			await wait(40);
			press("keydown", true);
		}
		const whileHeld = seen.picked;
		press("keyup");
		press("keydown");
		return { whileHeld, after: seen.picked };
	});
	expect(held.whileHeld).toBe(0);
	expect(held.after).toBeGreaterThan(0);
});

test("a gamepad alone starts the sound, or the menu says what will", async ({ page }) => {
	await page.addInitScript(() => {
		const pad = {
			index: 0,
			connected: true,
			axes: [0, 0, 0, 0],
			buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
		};
		Object.assign(window, { pad });
		navigator.getGamepads = () => [pad as unknown as Gamepad, null, null, null];
	});
	await load(page);
	const line = page.getByRole("status").filter({ hasText: "Press any key for sound" });
	await expect(line).toBeHidden();
	/** The sound's own state (private to it): "none" till it's asked to start, then as the browser has it. */
	const heard = () =>
		page.evaluate(() => {
			const { ctx } = (window.__fight as Handle).sfx as unknown as { ctx: AudioContext | null };
			return ctx?.state ?? "none";
		});
	expect(await heard()).toBe("none");
	// (X, which picks nothing on the title.)
	const press = (down: boolean) =>
		page.evaluate((d) => {
			const b = (window as unknown as { pad: { buttons: { pressed: boolean }[] } }).pad.buttons[2];
			if (b) b.pressed = d;
		}, down);
	await press(true);
	await expect.poll(heard).not.toBe("none");
	await press(false);
	if ((await heard()) !== "running") {
		await expect(line).toBeVisible();
		await page.keyboard.press("KeyH");
		await expect.poll(heard).toBe("running");
	}
	await expect(line).toBeHidden();
});

test.describe("with nothing but a touch screen", () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });

	test("the title leads with playing, as anywhere else, and there's a way back to it from everything", async ({
		page,
	}) => {
		await load(page);
		await still(page);
		// (All there is on it, but what takes two things to play with; and nothing about keys.)
		const list = await page.locator("#menu nav button").allTextContents();
		expect(list.slice(0, 4)).toEqual(["Learn to fight", "Today's fight", "The block", "Fight"]);
		expect(list).toHaveLength(11);
		expect(list).not.toContain("Two players");
		await expect(page.locator("#menu .menu-hint")).toHaveCount(0);
		const pause = page.getByRole("button", { name: "Pause", exact: true });
		await expect(pause).toBeHidden();
		const modes: [string, string[]][] = [
			["movie", ["Movies", "Watch"]],
			["cinematic", ["Cinematic mode"]],
			["lesson", ["Learn to fight"]],
			["match", ["Today's fight", "Fight it"]],
			["match", ["Fight", "Fight!"]],
			["match", ["The block", "Fight Tinder"]],
			["match", ["The block", "Ladder", "Start the climb"]],
			["match", ["The block", "Survival", "Start"]],
			["trial", ["Challenges", "Punch Punch Punch Kick"]],
			["lesson", ["Challenges", "Parry the second blow"]],
			["training", ["Training"]],
		];
		for (const [which, taps] of modes) {
			for (const name of taps) await page.getByRole("button", { name, exact: true }).first().tap();
			await expect.poll(() => mode(page)).toBe(which);
			const box = await pause.boundingBox();
			expect(Math.min(box?.width ?? 0, box?.height ?? 0), `the pause button in ${taps[0]}`).toBeGreaterThanOrEqual(44);
			await pause.tap();
			await expect(menu(page)).toHaveAttribute("data-screen", "pause");
			await expect(pause).toBeHidden();
			await page.getByRole("button", { name: "Quit to title" }).tap();
			// (Today's fight, and a run, ask first: it counts.)
			if ((await menu(page).getAttribute("data-screen")) === "sure")
				await page.getByRole("button", { name: "Quit to title" }).tap();
			await expect(menu(page)).toHaveAttribute("data-screen", "title");
			await expect.poll(() => mode(page)).toBe("attract");
		}
	});
});

test("fullscreen, once it's on, is had by every fight; left in the middle of one, the fight waits", async ({
	page,
}) => {
	await load(page);
	const whole = () => page.evaluate(() => document.fullscreenElement !== null);
	const option = (on: boolean) => page.getByRole("button", { name: `Fullscreen: ${on ? "on" : "off"}` });
	/** Out of it by the browser's own way, which the page hears of only once it's done. */
	const leave = () => page.evaluate(() => document.exitFullscreen());
	await page.getByRole("button", { name: "Options" }).click();
	expect(await whole()).toBe(false);
	await option(false).click();
	await expect(option(true)).toBeFocused();
	await expect.poll(whole).toBe(true);
	// On a new visit it has to be asked for again, which the first fight does: and not the title.
	await load(page);
	expect(await whole()).toBe(false);
	await page.getByRole("button", { name: "Training", exact: true }).click();
	await expect.poll(whole).toBe(true);
	await expect.poll(() => mode(page)).toBe("training");
	await expect(menu(page)).toBeHidden();
	// Left, the fight waits for them, and has the whole screen again when they go on with it.
	await leave();
	await expect(menu(page)).toHaveAttribute("data-screen", "pause");
	await page.getByRole("button", { name: "Resume" }).click();
	await expect.poll(whole).toBe(true);
	await expect(menu(page)).toBeHidden();
	// Turned off, it's back in its window, and stays there.
	await page.keyboard.press("Escape");
	await expect(menu(page)).toHaveAttribute("data-screen", "pause");
	await page.getByRole("button", { name: "Options" }).click();
	await option(true).click();
	await expect.poll(whole).toBe(false);
	await expect(menu(page)).toHaveAttribute("data-screen", "options");
	await page.getByRole("button", { name: "Back" }).click();
	await page.getByRole("button", { name: "Resume" }).click();
	await expect(menu(page)).toBeHidden();
	expect(await whole()).toBe(false);
});
