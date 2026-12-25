import type { Page } from "@playwright/test";
import { type Tape, type TapedRound, writeTape } from "../src/replay/tape";
import type { InputPair } from "../src/sim/sim";
import { everyKind } from "../tests/support/fights";
import { byHand, expect, type Frames, test } from "./support";

/**
 * Fights that have been: each match is put by, to be watched again from wherever one likes, and goes in a link that plays
 * it in somebody else's browser, press for press. Most of it is run frame by frame with nothing drawn; and two of the
 * fights are made here, outside any browser, as if by another version of the game.
 */

type Handle = NonNullable<Window["__fight"]>;

interface Lab extends Frames {
	/** Which screen is up. */
	at: () => string | undefined;
	/** The words on it. */
	says: () => string;
}

test.use({ permissions: ["clipboard-read", "clipboard-write"] });

/** The page up, its frames run by the test from here on. */
async function open(page: Page, query = "", hash = "", posed = false): Promise<void> {
	await page.goto(`/?quality=low&look=comic&seed=6${query}${hash}`);
	await byHand(page, posed);
	await page.evaluate(() => {
		const { lab } = window as unknown as { lab: Lab };
		const menu = document.getElementById("menu") as HTMLElement;
		lab.at = () => menu.dataset.screen;
		lab.says = () => lab.words(menu);
	});
}

/** Watched to its end: how it was that it came out, and as it had been? */
const seen = (page: Page) =>
	page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const { watching, match } = app;
		if (!watching || !match) throw new Error(`nothing's being watched: ${lab.at()} is up`);
		await lab.till("the end of it", () => lab.at() === "watched", 60 * 60 * 8);
		return {
			same: watching.same,
			rounds: match.results.map((r) => ({ winner: r.winner, how: r.how })),
			says: lab.says(),
			hash: location.hash,
		};
	});

test("a match is put by as it ends, and comes out the same watched again, and by its link in another browser", async ({
	page,
	browser,
	baseURL,
	faults,
}) => {
	test.setTimeout(240_000);
	await open(page);
	// A match, played for the player (by the AI: whoever it is, it's what was pressed that's kept).
	const played = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		await lab.pick("select");
		await lab.pick("fight");
		await lab.till("the match", () => app.mode === "match");
		app.settings.watch = true;
		await lab.till("its result", () => lab.at() === "result", 60 * 60 * 8);
		app.settings.watch = false;
		// (A screen that comes up by itself takes a moment before it can be picked from.)
		await new Promise((r) => setTimeout(r, 600));
		const rounds = app.match?.results.map((r) => ({ winner: r.winner, how: r.how })) ?? [];
		await lab.pick("sendFight", "fought");
		const [first, said] = [await navigator.clipboard.readText(), lab.says()];
		await lab.pick("sendFight", "fought");
		const second = await navigator.clipboard.readText();
		await lab.pick("keepFight", "fought");
		const kept = lab.says();
		await lab.pick("title");
		await lab.frames(2);
		await lab.pick("records");
		await lab.pick("fights");
		return { rounds, first, second, said, kept, list: lab.says() };
	});
	expect(played.rounds.length).toBeGreaterThan(1);
	expect(played.kept).toContain("Kept.");
	expect(played.list).toContain("Kestrel v Basalt");
	for (const link of [played.first, played.second]) expect(link).toMatch(/^http:\/\/localhost:\d+\/#fight=[\w-]+$/);
	// (All of it, where that's short enough for any chat, or else the round that decided it alone, whatever that comes to:
	// in a street that's been fought in, it's more than that one time in six. And then all of it, if that's asked for.)
	if (played.first === played.second) expect(played.first.length).toBeLessThanOrEqual(1900);
	else {
		expect(played.second.length).toBeGreaterThan(1900);
		// (And they're told which it is.)
		expect(played.said.includes("short enough for any chat")).toBe(played.first.length <= 1900);
	}
	expect(played.said).toContain(
		played.first === played.second ? "Whoever opens the link can watch it" : "its last round",
	);
	// From the list: all of it.
	await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		await lab.pick("watchFight", "0");
		await lab.till("it's on", () => app.mode === "watch");
	});
	const again = await seen(page);
	expect(again).toMatchObject({ same: true, rounds: played.rounds });
	expect(again.says).toContain(played.rounds.at(-1)?.winner === 0 ? "KESTREL WINS" : "BASALT WINS");
	// By the links, where nobody has played before.
	for (const link of new Set([played.first, played.second])) {
		const theirs = await browser.newContext({ baseURL });
		faults.hear(theirs);
		const other = await theirs.newPage();
		await open(other, "", link.slice(link.indexOf("#")));
		const told = await other.evaluate(async () => {
			const { app, keeper } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			const told = lab.says();
			const before = JSON.stringify(keeper.profile);
			await lab.pick("watchFight", "sent");
			await lab.till("it's on", () => app.mode === "watch");
			return { told, before };
		});
		expect(told.told).toContain("A fight for you");
		expect(told.told).toContain("Kestrel");
		const { rounds, ...rest } = await seen(other);
		expect(rest).toMatchObject({ same: true, hash: "" });
		expect(rounds).toEqual(played.rounds.slice(-rounds.length));
		expect(rounds.length).toBe(link === played.second ? played.rounds.length : 1);
		// (It's somebody else's fight: nothing of it is theirs, till they say to keep it.)
		const after = await other.evaluate(async () => {
			const { keeper } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			const profile = JSON.stringify(keeper.profile);
			await new Promise((r) => setTimeout(r, 600));
			await lab.pick("keepFight", "watched");
			await lab.pick("leaveFight");
			await lab.frames(2);
			return { profile, list: lab.says() };
		});
		expect(after.profile).toBe(told.before);
		expect(after.list).toContain("Sent to you");
		await theirs.close();
	}
});

test("a match goes on in the street as its last round left it, and the next has it as it was built", async ({
	page,
}) => {
	test.setTimeout(240_000);
	await open(page, "", "", true);
	const seen = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		/** What's broken and lying about, as the simulation has it and as it's drawn. */
		const street = () => {
			const d = app.sim.destruction;
			const { craters, stains, debris } = app.view.mess;
			let down = 0;
			for (let i = 0; i < (d?.brickFirst ?? 0); i++) if (d?.state(i) === 1 || d?.state(i) === 2) down++;
			return { down, craters, stains, debris, drawn: app.view.displacedChunks };
		};
		/** Round by round: each as it was left, and as the next began. */
		const match = async (on: () => Promise<void> = async () => {}) => {
			const rounds: { left: ReturnType<typeof street>; next: ReturnType<typeof street> }[] = [];
			const goes = () => app.match?.phase !== "matchOver" && !app.watching?.over;
			while (goes()) {
				const round = app.match?.round;
				await on();
				let left = street();
				await lab.till(
					"the next round",
					() => {
						if (app.match?.round === round && !app.busy) left = street();
						return !goes() || (app.match?.round !== round && !app.busy);
					},
					60 * 60 * 3,
				);
				if (goes()) rounds.push({ left, next: street() });
			}
			return rounds;
		};
		await lab.pick("select");
		await lab.pick("fight");
		await lab.till("the match", () => app.mode === "match");
		app.settings.watch = true;
		const fought = await match(async () => {
			// (A hole in the corner shop, and whoever's playing has all but won it.)
			await lab.till("the fight", () => app.match?.phase === "fight");
			app.sim.destruction?.smash({ x: -19, y: 1.6, z: -15 }, { x: 0, y: 0, z: -1 }, 20, app.sim.rng);
			app.sim.fighters[1].hp = 1;
		});
		app.settings.watch = false;
		await app.rematch();
		await lab.frames(3);
		const fresh = street();
		return { fought, fresh };
	});
	expect(seen.fought.length).toBeGreaterThan(0);
	for (const { left, next } of seen.fought) {
		expect(left.down).toBeGreaterThan(5);
		expect(left.craters).toBeGreaterThan(0);
		// All that was down is, in the simulation and in the picture, with the ground as it was dug and the blood on it;
		// and nothing new has flown off any of it.
		expect(next.down).toBe(left.down);
		expect(next.drawn).toBe(left.drawn);
		expect(next.craters).toBe(left.craters);
		expect(next.stains).toBeGreaterThanOrEqual(left.stains);
		expect(next.debris).toBe(left.debris);
	}
	expect(seen.fresh).toEqual({ down: 0, craters: 0, stains: 0, debris: 0, drawn: 0 });
});

test("one from a game with other rules is played through first, and watched only if it still comes out as it did", async ({
	page,
}) => {
	test.setTimeout(240_000);
	// (Made outside the browser, where the rules have no name of their own: so it's from another game, to this one. It's
	// one of survival's, with shades, among brick walls.)
	const tape = await everyKind(3);
	const [round] = tape.rounds as [TapedRound];
	expect(round.start.brickwork).toBe(true);
	await open(page, "", `#fight=${writeTape(tape)}`);
	const watch = () =>
		page.evaluate(async () => {
			const { app } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			const up = new Set([lab.at()]);
			await lab.pick("watchFight", "sent");
			while (app.mode !== "watch" && (lab.at() !== "sent" || up.size < 2)) {
				up.add(lab.at());
				await new Promise((r) => setTimeout(r, 5));
			}
			return { up: [...up], mode: app.mode, says: lab.says(), bricks: app.settings.brickwork };
		});
	const good = await watch();
	expect(good).toMatchObject({ up: expect.arrayContaining(["sent", "checking"]), mode: "watch", bricks: true });
	const { same, rounds } = await seen(page);
	expect(same).toBe(true);
	expect(rounds).toEqual([{ winner: round.end.winner, how: round.end.how }]);
	// One where the presses don't come to what they did: a second of theirs has gone, half way through. (One press by
	// itself may have come to nothing as it was.)
	const at = round.log.findIndex((p, t) => t > round.log.length / 2 && p[1].buttons !== 0);
	const none = { moveX: 0, moveZ: 0, buttons: 0 };
	const log = round.log.map((p, t): InputPair => (t >= at && t < at + 60 ? [p[0], none] : p));
	const changed: Tape = { ...tape, rounds: [{ ...round, log }] };
	await page.evaluate(async (text) => {
		const { lab } = window as unknown as { lab: Lab };
		await new Promise((r) => setTimeout(r, 600));
		await lab.pick("title");
		await lab.frames(2);
		location.hash = `fight=${text}`;
	}, writeTape(changed));
	await page.waitForFunction(() => document.getElementById("menu")?.dataset.screen === "sent");
	const bad = await watch();
	expect(bad.mode).toBe("attract");
	expect(bad.says).toContain("it can't be watched any more");
});

test("a link that isn't all there is said to be, and one that comes in the middle of a fight waits for the title", async ({
	page,
}) => {
	test.setTimeout(240_000);
	const text = writeTape(await everyKind(0));
	await open(page, "", `#fight=${text.slice(0, -9)}`);
	const first = await page.evaluate(async () => {
		const { lab } = window as unknown as { lab: Lab };
		const first = { at: lab.at(), says: lab.says() };
		await lab.pick("title");
		return { ...first, next: lab.at(), hash: location.hash };
	});
	expect(first).toMatchObject({ at: "sent", next: "title", hash: "" });
	expect(first.says).toContain("isn't all there");
	const later = await page.evaluate(async (text) => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		await lab.pick("training");
		await lab.frames(3);
		location.hash = `fight=${text}`;
		await new Promise((r) => setTimeout(r, 50));
		await lab.frames(3);
		const during = { at: lab.at(), mode: app.mode };
		await lab.key("Escape");
		await lab.pick("title");
		await lab.frames(2);
		const after = lab.at();
		await lab.pick("title");
		return { during, after, next: lab.at(), hash: location.hash };
	}, text);
	expect(later).toEqual({
		during: { at: "none", mode: "training" },
		after: "sent",
		next: "title",
		hash: "",
	});
});

test("it's watched from behind either of them, from the side or as a film, at any pace, and nothing's built for it", async ({
	page,
}) => {
	test.setTimeout(240_000);
	await page.goto("/?quality=low&look=comic&seed=6");
	await page.waitForFunction(() => window.__fight?.ready === true);
	const tape = await everyKind(0);
	await page.evaluate(async (tape) => {
		const { app } = window.__fight as Handle;
		// (The menu put away, by starting something else; and then as the menu does.)
		(document.querySelector('#menu [data-do="cinematic"]') as HTMLElement).click();
		while (app.mode !== "cinematic" || app.busy) await new Promise((r) => setTimeout(r, 20));
		await app.watch(tape as never);
	}, tape);
	await page.waitForFunction(() => (window.__fight as Handle).app.sim.tick > 150);
	const programs = () => page.evaluate(() => (window.__fight as Handle).app.view.shaderPrograms);
	const before = await programs();
	const from = () =>
		page.evaluate(() => {
			const { app } = window.__fight as Handle;
			const { position } = app.view.camera;
			const [a, b] = app.sim.fighters;
			const line = Math.atan2(b.pos.x - a.pos.x, b.pos.z - a.pos.z);
			const to = (f: typeof a) => Math.hypot(position.x - f.pos.x, position.z - f.pos.z);
			const look = Math.atan2((a.pos.x + b.pos.x) / 2 - position.x, (a.pos.z + b.pos.z) / 2 - position.z);
			return {
				from: app.watching?.from,
				tag: document.querySelector(".hud-watch")?.textContent ?? "",
				nearer: to(a) < to(b) ? 0 : 1,
				/** 0 looking along the line between them, 1 square across it. */
				across: Math.abs(Math.sin(look - line)),
				tick: app.sim.tick,
			};
		});
	const views = [await from()];
	for (let i = 0; i < 3; i++) {
		await page.keyboard.press("KeyJ");
		await page.waitForTimeout(2500);
		views.push(await from());
	}
	expect(views.map((v) => v.from)).toEqual(["one", "two", "side", "film"]);
	expect(views[0]?.nearer).toBe(0);
	expect(views[1]?.nearer).toBe(1);
	for (const v of views) expect(v.tag).toContain("Replay");
	expect(await programs()).toBe(before);
	// Paused, and at a quarter of the pace from there on; and on the title it's life's own again.
	await page.keyboard.press("Escape");
	await expect(page.locator("#menu")).toHaveAttribute("data-screen", "pause");
	await page.locator('#menu [data-do="pace"][data-arg="0.25"]').click();
	await expect(page.locator('#menu [data-do="pace"][data-arg="0.25"]')).toHaveAttribute("aria-pressed", "true");
	await page.locator('#menu [data-do="watchFrom"][data-arg="side"]').click();
	await page.locator('#menu [data-do="resume"]').click();
	expect(await page.evaluate(() => (window.__fight as Handle).app.settings.timeScale)).toBe(0.25);
	const slow = await from();
	expect(slow.from).toBe("side");
	await page.waitForFunction((t) => (window.__fight as Handle).app.sim.tick > t + 5, slow.tick);
	await page.keyboard.press("Escape");
	await page.locator('#menu [data-do="title"]').click();
	await page.waitForFunction(() => (window.__fight as Handle).app.mode === "attract");
	expect(await page.evaluate(() => (window.__fight as Handle).app.settings.timeScale)).toBe(1);
	expect(await programs()).toBe(before);
});
