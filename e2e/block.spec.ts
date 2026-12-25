import { expect, type Page, test } from "@playwright/test";
import { PLACES } from "../src/content/block";
import { ROSTER } from "../src/content/ladder";
import { byHand, type Frames } from "./support";

/**
 * The block: the map every kind of fight is joined up by. From it, on its own, a player gets from nothing to all of it;
 * and it can be read, got about and touched in whatever window it's in. (Whose each place is and what's next are worked
 * out in tests/block.test.ts; that every button can be come to by the keys, and back from, is menus.spec.ts's.)
 */

type Handle = NonNullable<Window["__fight"]>;

/** The page open on a day that's known, with its frames run by the test. */
async function open(page: Page, query = "&look=comic") {
	await page.goto(`/?quality=low&day=2026-12-14${query}`);
	await byHand(page);
	await page.evaluate(() => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Frames };
		// (Every light the city is put in, as it's put in it.)
		const lit: (string | null)[] = [];
		const setLight = app.view.setLight.bind(app.view);
		app.view.setLight = (name) => {
			lit.push(name);
			setLight(name);
		};
		const menu = document.getElementById("menu") as HTMLElement;
		const match = () => {
			if (!app.match) throw new Error("no match");
			return app.match;
		};
		const block = {
			at: () => menu.dataset.screen,
			words: (css: string) => [...menu.querySelectorAll(css)].map((e) => e.textContent?.trim() ?? ""),
			/** The fight that's on: against whom, beside what, in what light, and how many rounds win it. */
			on: () => [app.sim.fighters[1].def.name, app.roundStart.start, lit.at(-1), match().roundsToWin],
			/** Play it to its result: every round of it to one of them, on the clock. */
			play: async (won: boolean) => {
				const starts: number[] = [];
				while (!match().decided) {
					await lab.till("a round", () => match().phase === "fight");
					starts.push(app.roundStart.start as number);
					const [me, them] = app.sim.fighters;
					(won ? them : me).hp = 1;
					app.sim.rules.timeLimit = app.sim.tick + 1;
					await lab.till("the end of it", () => match().phase !== "fight");
					await lab.till(
						"what's next",
						() => match().decided || match().phase === "fight" || match().phase === "intro",
					);
				}
				await lab.till("the result", () => menu.dataset.screen === "result");
				// (A screen that has come up by itself takes no press for a moment.)
				await new Promise((r) => setTimeout(r, 600));
				return starts;
			},
		};
		Object.assign(window, { block });
	});
}

interface Block {
	at: () => string | undefined;
	words: (css: string) => string[];
	on: () => unknown[];
	play: (won: boolean) => Promise<number[]>;
}

test("from nothing to all of it: what's next is a press away, and it's its owner, in their own place and light", async ({
	page,
}) => {
	test.setTimeout(300_000);
	await open(page);
	const steps = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab, block } = window as unknown as { lab: Frames; block: Block };
		const steps = [];
		await lab.pick("block");
		for (let i = 0; i < 9; i++) {
			const next = block.words(".block-next")[0];
			const picked = block.words(".spot.on .spot-name")[0];
			const first = document.activeElement?.textContent;
			const shut = block.words(".spot.shut .spot-name");
			const mine = block.words(".spot.mine .spot-name").length;
			await lab.key("KeyJ");
			await lab.till("the fight", () => app.mode === "match" && !app.busy);
			const on = block.on();
			const starts = await block.play(true);
			const news = block.words(".news li");
			steps.push({ next, picked, first, shut, mine, on, starts, news, level: app.foe?.rating });
			// (Where it leads first of all is back to the map.)
			if (document.activeElement?.textContent !== "The block")
				throw new Error(`it leads to ${document.activeElement?.textContent}`);
			await lab.key("KeyJ");
			if (block.at() !== "block") throw new Error(`that's ${block.at()}`);
		}
		return steps;
	});
	const all = PLACES.map((x) => x.by);
	const order = ROSTER.map((o) => PLACES.find((x) => x.owner?.id === o.id) as (typeof PLACES)[number]);
	for (const [i, at] of order.entries()) {
		const step = steps[i];
		const who = at.owner as (typeof ROSTER)[number];
		expect(step?.next).toContain(at.by);
		expect(step?.next).toContain(who.name);
		expect([step?.picked, step?.first, step?.mine]).toEqual([at.by, `Fight ${who.name}`, i + 1]);
		expect(step?.shut).toEqual(i < 4 ? ["Bank"] : []);
		expect(step?.on).toEqual([who.name, at.start, who.light, 2]);
		expect([step?.starts, step?.level]).toEqual([[at.start, at.start], who.rating]);
		const said = step?.news.join("\n") ?? "";
		expect(said).toMatch(new RegExp(`Beaten · ${who.name}: the ${at.by} (is|are) yours`));
		expect(said.includes("The Bank is open")).toBe(i === 3);
		expect(said.includes("The whole block is yours")).toBe(i === order.length - 1);
	}
	expect(all).toHaveLength(order.length + 1);
	// All of it theirs, there's somebody who wants theirs back, a level up from where they lost it.
	const again = steps.at(-1);
	expect(again?.next).toBe("The whole block is yours. Tinder wants the Newsstand back, on level 3.");
	expect([again?.on, again?.level, again?.mine]).toEqual([["Tinder", 1, "day", 2], "mild", 9]);
	expect(again?.news.join("\n")).toContain("The Newsstand · held on level 3");
	expect(again?.news.join("\n")).not.toContain("Beaten");
	// And it's kept.
	await page.reload();
	await byHand(page);
	const kept = await page.evaluate(() => (window.__fight as Handle).keeper.profile);
	expect(kept.beaten).toHaveLength(8);
	expect(kept.places.Newsstand?.levels).toEqual(["easy", "mild"]);
	for (const x of order) expect(kept.places[x.by]?.best, x.by).toBeGreaterThan(0);
});

test("lost, it can be tried again for nothing; and somebody beaten anywhere else has their place taken too", async ({
	page,
}) => {
	test.setTimeout(240_000);
	await open(page);
	const got = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab, block } = window as unknown as { lab: Frames; block: Block };
		const buttons = () => block.words("nav:not(.fought) button");
		await lab.pick("block");
		// As somebody else, whom it goes on being from there.
		await lab.pick("blockHero", "1");
		await lab.pick("spot", "Diner");
		await lab.pick("takePlace");
		await lab.till("the fight", () => app.mode === "match" && !app.busy);
		const [hero, on] = [app.sim.fighters[0].def.name, block.on()];
		await block.play(false);
		const lost = { said: block.words(".menu-note").join(" "), buttons: buttons() };
		await lab.pick("rematch");
		await lab.till("the rematch", () => app.mode === "match" && !app.busy && !app.match?.decided);
		const again = [app.sim.fighters[0].def.name, ...block.on()];
		// Given up: it's a plain match, and nobody asks twice.
		await lab.till("the round", () => app.match?.phase === "fight");
		await lab.key("Escape");
		await lab.pick("title");
		await lab.till("the title", () => app.mode === "attract");
		const title = block.words(".menu-greet .block")[0];
		// The first of them beaten, on the ladder.
		await lab.pick("block");
		await lab.pick("ladder");
		await lab.pick("startLadder");
		await lab.till("the climb", () => app.kind === "ladder" && !app.busy);
		await block.play(true);
		const climbing = { news: block.words(".news li"), buttons: buttons() };
		await lab.pick("nextRung");
		await lab.till("the next rung", () => app.ladder?.rung === 1 && !app.busy);
		await block.play(false);
		const over = buttons();
		await lab.pick("block");
		const map = { next: block.words(".block-next")[0], mine: block.words(".spot.mine .spot-name") };
		return { hero, on, lost, again, title, climbing, over, map };
	});
	expect([got.hero, got.on]).toEqual(["Basalt", ["Rampart", 5, "nightRain", 2]]);
	expect(got.lost.said).toContain("Rampart keeps the Diner.");
	expect(got.lost.buttons[0]).toBe("Rematch");
	expect(got.lost.buttons).toContain("The block");
	expect(got.again).toEqual(["Basalt", "Rampart", 5, "nightRain", 2]);
	expect(got.title).toBe("The block Tinder, at the Newsstand · none of 8 places taken");
	expect(got.climbing.news.join("\n")).toContain("Beaten · Tinder: the Newsstand is yours");
	// (With a climb still to be lost, it only goes on up.)
	expect([got.climbing.buttons[0], got.climbing.buttons.includes("The block")]).toEqual(["Next: Magpie", false]);
	expect(got.over).toContain("The block");
	expect(got.map).toEqual({
		next: "Next, take the Warehouse from Magpie. Three more and the Bank opens.",
		mine: ["Kiosk", "Newsstand"],
	});
});

test("a night of survival is spent at whichever of their places was picked, every wave of it, and kept with it", async ({
	page,
}) => {
	test.setTimeout(240_000);
	await open(page);
	const got = await page.evaluate(async () => {
		const { app, keeper } = window.__fight as Handle;
		const { lab, block } = window as unknown as { lab: Frames; block: Block };
		const where = () => block.words(".nights button.on");
		const start = async () => {
			await lab.pick("startSurvival");
			await lab.till("the night", () => app.kind === "survival" && !app.busy && !app.match?.decided);
			return [app.survival?.place, app.roundStart.start];
		};
		await lab.pick("block");
		// With nothing taken there's only home, wherever they were looking.
		await lab.pick("survival");
		const alone = [where(), block.words(".nights").join(" ")];
		await lab.key("Escape");
		const back = block.at();
		await lab.pick("title");
		keeper.profile.beaten = ["rampart", "heron"];
		await lab.pick("block");
		await lab.pick("spot", "Diner");
		await lab.pick("survival");
		const there = where();
		const first = await start();
		await block.play(true);
		const kept = keeper.profile.places.Diner?.waves;
		await lab.pick("nextWave");
		await lab.till("the next wave", () => app.survival?.wave.n === 2 && !app.busy);
		const second = [app.survival?.place, app.roundStart.start];
		await block.play(false);
		await lab.pick("rematch");
		await lab.till("another", () => app.survival?.wave.n === 1 && !app.busy);
		const another = [app.survival?.place, app.roundStart.start];
		await block.play(false);
		// Up on a roof it's spent in the yard at the foot of it: chosen there, or on survival's own screen.
		await lab.pick("block");
		await lab.pick("survival");
		const home = where();
		await lab.pick("night", "Rooftop");
		const roof = [where(), document.activeElement?.textContent, await start()];
		return { alone, back, there, first, kept, second, another, home, roof };
	});
	expect(got.alone[0]).toEqual([]);
	expect(got.alone[1]).toContain("It's spent at the Kiosk, which is home.");
	expect(got.back).toBe("block");
	expect(got.there).toEqual(["Diner"]);
	for (const one of [got.first, got.second, got.another]) expect(one).toEqual(["Diner", 5]);
	expect(got.kept).toBe(1);
	expect(got.home).toEqual(["Kiosk"]);
	expect(got.roof).toEqual([["Rooftop"], "Rooftop", ["Rooftop", 6]]);
});

/** The page sizes it's looked at in, and how much bigger the words are: two of a desk's, a laptop's, and phones'. */
const SIZES = [
	[1280, 720, 0],
	[1280, 720, 1],
	[1366, 657, 0],
	[1024, 768, 0],
	[960, 440, 0],
	[844, 390, 0],
	[640, 360, 0],
	[390, 844, 0],
] as const;

test("every place on it can be read and touched, clear of the rest, in whatever window, in either look", async ({
	page,
}) => {
	for (const look of ["comic", "gritty"]) {
		await open(page, `&look=${look}`);
		for (const [width, height, size] of SIZES) {
			await page.setViewportSize({ width, height });
			const wrong = await page.evaluate(
				async ({ size, all }) => {
					const { app, keeper } = window.__fight as Handle;
					const { lab, block } = window as unknown as { lab: Frames; block: Block };
					app.settings.size = size;
					const wrong: string[] = [];
					// (Nothing taken; and so far that all it says of one is as long as it gets, on a day they've come back for.)
					for (const beaten of [[], all.slice(0, 5)]) {
						keeper.profile.beaten = beaten;
						keeper.profile.played = beaten.length > 0 ? ["2026-12-13"] : [];
						await lab.frames(1);
						await lab.pick("block");
						const zoom = 1 + 0.5 * size;
						const where = document.querySelector("#menu .block-where")?.getBoundingClientRect();
						const spots = [...document.querySelectorAll<HTMLElement>("#menu .spot")];
						if (!where || spots.length !== 9) return [`${spots.length} places`];
						const boxes = spots.map((s) => ({ by: s.dataset.arg, r: s.getBoundingClientRect() }));
						for (const [i, a] of boxes.entries()) {
							if (Math.min(a.r.width, a.r.height) < 43.9) wrong.push(`${a.by} is ${a.r.width} by ${a.r.height}`);
							if (a.r.left < where.left || a.r.right > where.right || a.r.top < where.top || a.r.bottom > where.bottom)
								wrong.push(`${a.by} goes out of the picture`);
							for (const b of boxes.slice(i + 1)) {
								const across = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
								const down = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
								if (across > 1 && down > 1)
									wrong.push(`${a.by} is over ${b.by} by ${across.toFixed(1)} × ${down.toFixed(1)}`);
							}
						}
						// (What's next and today's say so on a tag, which stands up off its plate, by another.)
						for (const tag of document.querySelectorAll("#menu .spot-tags > i")) {
							const r = tag.getBoundingClientRect();
							for (const x of [r.left + 3, r.right - 3])
								for (const y of [r.top + 3, r.bottom - 3])
									if (document.elementFromPoint(x, y) !== tag) wrong.push(`"${tag.textContent}" is covered`);
						}
						const least = innerWidth >= 1280 && innerHeight >= 720 && size === 0 ? 14 : 12;
						for (const e of document.querySelectorAll<HTMLElement>("#menu .menu-panel *")) {
							const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim());
							if (!own || !e.checkVisibility()) continue;
							const px = Number.parseFloat(getComputedStyle(e).fontSize) * (size > 0 ? zoom : 1);
							if (px < least) wrong.push(`${e.textContent?.trim().slice(0, 20)} is ${px} px`);
							if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).overflow !== "visible")
								wrong.push(`${e.textContent?.trim().slice(0, 20)} is cut short`);
						}
						// What's next is in view as it opens, and so is the place it's about.
						const body = document.querySelector("#menu .menu-body")?.getBoundingClientRect();
						for (const css of [".block-next", ".spot.on"]) {
							const r = document.querySelector(`#menu ${css}`)?.getBoundingClientRect();
							if (!r || !body || r.top < body.top - 1 || r.bottom > body.bottom + 1)
								wrong.push(`${css} is out of view`);
						}
						if (!block.words(".block-next")[0]) wrong.push("nothing's next");
						await lab.pick("title");
					}
					return wrong;
				},
				{ size, all: ROSTER.map((o) => o.id) },
			);
			expect(wrong, `${look}, ${width} × ${height}, words at ${100 + 50 * size}%`).toEqual([]);
		}
	}
});

test("the keys go about it as it's laid out; a place picked says whose it is, and picked again it's on to its fight", async ({
	page,
}) => {
	await open(page);
	const got = await page.evaluate(async () => {
		const { keeper } = window.__fight as Handle;
		const { lab, block } = window as unknown as { lab: Frames; block: Block };
		keeper.profile.beaten = ["magpie"];
		const on = () => (document.activeElement as HTMLElement).dataset.arg ?? document.activeElement?.textContent;
		// (Said a moment after the button that has the focus is.)
		const said = async () => {
			await new Promise((r) => setTimeout(r, 200));
			return document.getElementById("menu-said")?.textContent;
		};
		await lab.pick("block");
		const opens = [on(), await said()];
		const way: (string | null | undefined)[] = [];
		const go = async (...keys: string[]) => {
			for (const key of keys) await lab.key(`Arrow${key}`);
			way.push(on());
		};
		// (Up from the foot, past whom to fight as.)
		await go("Up", "Up");
		(document.querySelector('#menu .spot[data-arg="Corner shop"]') as HTMLElement).focus();
		await go("Down");
		await go("Down");
		await go("Right");
		await go("Right");
		await go("Up");
		await go("Up");
		await go("Left");
		await go("Down");
		const labels = [...document.querySelectorAll("#menu .spot")].map((s) => s.getAttribute("aria-label"));
		(document.querySelector('#menu .spot[data-arg="Bank"]') as HTMLElement).focus();
		await lab.key("KeyJ");
		const pressed = [...document.querySelectorAll('#menu .spot[aria-pressed="true"]')].map(
			(s) => (s as HTMLElement).dataset.arg,
		);
		const shut = {
			on: on(),
			pressed,
			card: block.words(".block-card h3")[0],
			said: await said(),
			fight: document.querySelector<HTMLButtonElement>('#menu button[data-do="takePlace"]')?.disabled,
		};
		(document.querySelector('#menu .spot[data-arg="Warehouse"]') as HTMLElement).focus();
		await lab.key("KeyJ");
		const mine = await said();
		await lab.key("KeyJ");
		return { opens, way, labels, shut, mine, again: document.activeElement?.textContent };
	});
	await expect(page.getByRole("dialog", { name: "The block" })).toBeVisible();
	expect(got.opens).toEqual([
		"Newsstand",
		"Next, take the Newsstand from Tinder. Three more and the Bank opens. Tinder has it. Beat them, here or in any other fight, and it's yours.",
	]);
	expect(got.way[0]).toMatch(/Offices|Warehouse|Rooftop/);
	expect(got.way.slice(1)).toEqual([
		"Bank",
		"Offices",
		"Warehouse",
		"Rooftop",
		"Diner",
		"Apartments",
		"Kiosk",
		"Newsstand",
	]);
	expect(got.labels).toEqual([
		"Corner shop: Clamp's",
		"Kiosk: yours",
		"Apartments: Bulwark's",
		"Bank: Nightjar's, shut",
		"Newsstand: Tinder's, next",
		"Diner: Rampart's",
		"Offices: Comet's",
		"Warehouse: yours, today's fight",
		"Rooftop: Heron's",
	]);
	expect(got.shut).toEqual({
		on: "Bank",
		pressed: ["Bank"],
		card: "The Bank",
		said: "Nightjar has it. It's shut till you've taken four of the others: three to go.",
		fight: true,
	});
	expect(got.mine).toBe("Yours. Magpie wants it back, on level 3.");
	// (Today's fight is there as well, but it isn't what's been said to be next.)
	expect(got.again).toBe("Fight Magpie");
});
