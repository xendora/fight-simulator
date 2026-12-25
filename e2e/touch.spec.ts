import type { CDPSession, Page } from "@playwright/test";
import { heroes } from "../src/content/fighters";
import { MOVES, type MoveId } from "../src/content/moves";
import { type TRIALS, trialsFor } from "../src/progress/trial";
import { writeTape } from "../src/replay/tape";
import { unfought } from "../tests/support/fights";
import { byHand, expect, type Frames, test } from "./support";

/**
 * A phone, and nothing else to play with: real fingers on its screen (the browser's own, two at a time), from a link to
 * a round won, through every one of the lessons, and back to the title; and what else is on the screen while they're at
 * it. The frames are run one by one here with nothing drawn, so a thumb is as quick as it's meant to be however slow the
 * computer is. (It's a phone's Chrome that's made up here: an iPhone's Safari isn't to be had. How strings are done with
 * two thumbs, and what else takes two at once, is in tests/thumbs.test.ts.)
 */
test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });

type Handle = NonNullable<Window["__fight"]>;

/** What whoever's playing goes by: they've the picture for it. */
interface Seen {
	/** How far off the other one is, what each of them is doing, and for how many ticks they have been. */
	gap: number;
	me: string;
	them: string;
	since: number;
	/** The way to push the stick (right and up, −1 to 1) to get to what there is to pick up; and is it in reach? */
	thing: [right: number, up: number] | null;
	liftable: boolean;
	/** Which lesson it is, how much of it is done, and has that one been? */
	lesson: number;
	done: boolean;
	/** How the match stands, and who has won the rounds of it so far. */
	phase: string | null;
	won: (0 | 1 | null)[];
	/** Every blow of theirs that has landed; and before one that was held back, that it was. */
	landed: string[];
	tick: number;
}

interface Lab extends Frames {
	see: () => Seen;
	/** The middle of a button on the screen, by what's written on it; or of the stick's ring. */
	at: (button: string) => [x: number, y: number];
}

/** All of a push of the stick (px): see `TOUCH.stick`. */
const FULL = 48;
/** How long a thumb's on a button for a tap of it, and off the glass before the next (ticks). */
const TAP = { on: 4, off: 5 } as const;

/** A phone, in two hands. */
class Phone {
	private readonly fingers = new Map<number, [x: number, y: number]>();
	/** Where the stick's thumb was put down. */
	private middle: [x: number, y: number] | null = null;

	private constructor(
		readonly page: Page,
		private readonly glass: CDPSession,
	) {}

	/** The game's page, opened on one. (`posed`: with the camera going along, as the stick goes by it.) */
	static async open(page: Page, query = "", posed = true): Promise<Phone> {
		await page.goto(`/?quality=low&seed=3${query}`);
		await byHand(page, posed);
		await page.evaluate(() => {
			const { app } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			const landed: string[] = [];
			app.eventListeners.push((events) => {
				for (const e of events)
					if (e.type === "hit" && e.attacker === 0) landed.push(e.move);
					else if (e.type === "chargeRelease" && e.who === 0) landed.push("held back");
			});
			lab.at = (button) => {
				const on = button === "stick" ? ".touch-stick" : ".touch-button, .hud-power";
				const all = [...document.querySelectorAll(`#touch :is(${on})`)].filter((b) => b.checkVisibility());
				const b = all.find(
					(b) => button === "stick" || b.querySelector("small, .hud-power-name")?.textContent === button,
				);
				if (!b) throw new Error(`no ${button} on the screen`);
				const r = b.getBoundingClientRect();
				return [r.x + r.width / 2, r.y + r.height / 2];
			};
			lab.see = () => {
				const { sim, match, lesson } = app;
				const [me, them] = sim.fighters;
				const near = sim.liftable(me, 14);
				const at = near < 0 ? null : sim.props?.position(near);
				const { yaw } = app.view.fightCamera;
				const [x, z] = at ? [at.x - me.pos.x, at.z - me.pos.z] : [0, 0];
				const d = Math.hypot(x, z) || 1;
				return {
					gap: Math.hypot(them.pos.x - me.pos.x, them.pos.z - me.pos.z),
					me: me.action.kind,
					them: them.action.kind,
					since: them.action.frame,
					thing: at
						? [(x * Math.cos(yaw) - z * Math.sin(yaw)) / d, (-x * Math.sin(yaw) - z * Math.cos(yaw)) / d]
						: null,
					liftable: sim.liftable(me) >= 0,
					lesson: lesson?.step ?? -1,
					done: (lesson?.doneFor ?? -1) >= 0,
					phase: match?.phase ?? null,
					won: match?.results.map((r) => r.winner) ?? [],
					landed: [...landed],
					tick: sim.tick,
				};
			};
		});
		return new Phone(page, await page.context().newCDPSession(page));
	}

	/** So many frames go by. */
	frames(n: number): Promise<void> {
		return this.page.evaluate((n) => (window as unknown as { lab: Lab }).lab.frames(n), n);
	}

	see(): Promise<Seen> {
		return this.page.evaluate(() => (window as unknown as { lab: Lab }).lab.see());
	}

	at(button: string): Promise<[x: number, y: number]> {
		return this.page.evaluate((b) => (window as unknown as { lab: Lab }).lab.at(b), button);
	}

	/** (Put down or moved, all of them that are on it are told of; lifted, only the one that is.) */
	private send(type: "touchStart" | "touchMove" | "touchEnd", fingers = [...this.fingers]): Promise<unknown> {
		const touchPoints = fingers.map(([id, [x, y]]) => ({ id, x, y }));
		return this.glass.send("Input.dispatchTouchEvent", { type, touchPoints });
	}

	/** A finger put down here, or slid to here. */
	async put(id: number, to: [x: number, y: number]): Promise<void> {
		const type = this.fingers.has(id) ? "touchMove" : "touchStart";
		this.fingers.set(id, to);
		await this.send(type);
	}

	async lift(id: number): Promise<void> {
		const at = this.fingers.get(id);
		if (!at) return;
		await this.send("touchEnd", [[id, at]]);
		this.fingers.delete(id);
	}

	/** One thumb on the stick, pushed this far over; let go of with nothing said. */
	async steer(right = 0, up = 0): Promise<void> {
		if (right === 0 && up === 0) {
			this.middle = null;
			return this.lift(0);
		}
		if (!this.middle) {
			this.middle = await this.at("stick");
			await this.put(0, this.middle);
		}
		await this.put(0, [this.middle[0] + right * FULL, this.middle[1] - up * FULL]);
	}

	/** The other one on a button, and off it again. */
	async press(button: string, ticks: number = TAP.on): Promise<void> {
		await this.put(1, await this.at(button));
		await this.frames(ticks);
		await this.lift(1);
		await this.frames(TAP.off);
	}

	/** Up to them, till they're in reach of a fist; and through whatever's between, if that gets no nearer for a while. */
	async closeIn(): Promise<void> {
		let nearest = Number.POSITIVE_INFINITY;
		let since = 0;
		for (let n = 0; n < 200; n++) {
			const { gap } = await this.see();
			if (gap <= 1.3) break;
			if (gap < nearest - 0.1) [nearest, since] = [gap, n];
			await this.steer(0, 1);
			if (n - since > 12) {
				await this.press("Tear");
				since = n;
			}
			await this.frames(3);
		}
		await this.steer();
	}

	/** Play on, a move at a time, till something's so. */
	async till(what: string, so: (s: Seen) => boolean, does: (s: Seen) => Promise<unknown>, most = 400): Promise<void> {
		for (let n = 0; n < most; n++) {
			const s = await this.see();
			if (so(s)) return this.steer();
			await does(s);
		}
		throw new Error(`never came to ${what}: ${JSON.stringify(await this.see())}`);
	}

	/** Tap one of the menu's buttons, by what it does; and wait for what comes of it. */
	async tap(what: string, arg?: string): Promise<void> {
		await this.page.locator(`#menu button[data-do="${what}"]${arg ? `[data-arg="${arg}"]` : ""}`).tap();
		await this.frames(2);
	}

	/** Tap the picture, or anything that's no button of the menu's. */
	async tapAt(x: number, y: number): Promise<void> {
		await this.page.touchscreen.tap(x, y);
		await this.frames(2);
	}

	/** Which of the menu's screens is up (none: null). */
	screen(): Promise<string | null> {
		return this.page.evaluate(() => {
			const menu = document.getElementById("menu");
			return menu && !menu.hidden ? (menu.dataset.screen ?? null) : null;
		});
	}
}

/**
 * What a phone has and this hasn't: a screen to give the whole of, and that to be held sideways. What's asked for is only
 * written down (`lab.asked`): with the whole of this one, the page couldn't be made another size.
 */
const madeUpScreen = (page: Page) =>
	page.addInitScript(() => {
		const asked: string[] = [];
		let whole: Element | null = null;
		Object.defineProperty(Document.prototype, "fullscreenElement", { get: () => whole });
		Element.prototype.requestFullscreen = async function (this: Element) {
			asked.push("the whole screen");
			whole = this;
		};
		Object.assign(screen.orientation, { lock: async (way: string) => asked.push(way) });
		Object.assign(window, { lab: { asked } });
	});

/** A round, as anyone would who's only just come: up to them with the one thumb; punch, punch, punch, kick with the other. */
async function fightOn(phone: Phone): Promise<0 | 1 | null | undefined> {
	await phone.till(
		"the end of the round",
		(s) => s.phase === "roundOver" || s.phase === "matchOver",
		async (s) => {
			if (s.phase !== "fight") return phone.frames(5);
			if (s.gap > 1.4) {
				await phone.steer(0, 1);
				return phone.frames(4);
			}
			await phone.steer();
			for (const b of ["Punch", "Punch", "Punch", "Kick"]) await phone.press(b);
		},
		2000,
	);
	return (await phone.see()).won.at(-1);
}

test("from a link somebody has sent to a round won, by two thumbs; and back", async ({ page }) => {
	test.setTimeout(240_000);
	const phone = await Phone.open(page, `&look=comic#fight=${writeTape(unfought(0))}`);
	expect(await phone.screen()).toBe("sent");
	await phone.tap("title");
	await phone.tap("select");
	await phone.tap("level", "gentle");
	await phone.tap("fight");
	expect(await phone.screen()).toBe(null);
	// The card of a round says to tap for the next, and anywhere will do.
	const card = page.locator(".hud-card");
	const next = async () => {
		await phone.frames(200);
		await expect(card).toContainText("Tap for the next round");
		await phone.tapAt(400, 200);
		await phone.till(
			"the next round",
			(s) => s.phase === "fight",
			() => phone.frames(5),
		);
	};
	// (It's the very same fight at every run, and one that anybody who has only just come can lose, one in five or so. Then
	// there's the next round of the match, as there is for them.)
	for (let lost = 0; (await fightOn(phone)) !== 0; lost++) {
		expect(lost, "rounds lost before one was won").toBeLessThan(1);
		await next();
	}
	await next();
	// The pause button, its menu, and on with it; and from there to the title.
	const pause = page.locator("#touch-pause");
	await pause.tap();
	await phone.frames(2);
	expect(await phone.screen()).toBe("pause");
	const { tick } = await phone.see();
	await phone.frames(20);
	expect((await phone.see()).tick).toBe(tick);
	await phone.tap("moves");
	await phone.tap("closeMoves");
	await phone.tap("resume");
	expect(await phone.screen()).toBe(null);
	await phone.frames(20);
	expect((await phone.see()).tick).toBeGreaterThan(tick);
	await pause.tap();
	await phone.frames(2);
	await phone.tap("title");
	expect(await phone.screen()).toBe("title");
	await expect(page.locator("#touch")).toBeHidden();
});

test("every lesson, by two thumbs: the stick, each of the buttons, breaking out and the super hurl", async ({
	page,
}) => {
	test.setTimeout(240_000);
	const phone = await Phone.open(page, "&look=comic");
	await phone.tap("lesson");
	/** One of them, done by doing this over and over; what's said of the last is gone before the next. */
	const lesson = async (n: number, name: string, does: (s: Seen) => Promise<unknown>) => {
		await phone.till(
			`lesson ${n}`,
			(s) => s.lesson === n && !s.done,
			() => phone.frames(5),
		);
		await expect(page.locator(".hud-lesson")).toContainText(name);
		await phone.till(`the end of "${name}"`, (s) => s.done || s.lesson !== n, does);
	};
	/** Up to the dummy, and then this. */
	const near = (does: (s: Seen) => Promise<unknown>) => async (s: Seen) => {
		if (s.gap > 1.3) await phone.closeIn();
		else await does(s);
	};
	const when = (kind: string, button: string, rest: () => Promise<unknown>) => (s: Seen) =>
		s.me === kind ? phone.press(button) : rest();
	await lesson(0, "Move", async () => {
		await phone.steer(0, 1);
		await phone.frames(4);
	});
	await lesson(
		1,
		"Punch",
		near(() => phone.press("Punch")),
	);
	await lesson(
		2,
		"Kick",
		near(() => phone.press("Kick")),
	);
	await lesson(
		3,
		"A string",
		near(() => phone.press("Punch")),
	);
	// (Held for as long as it takes. And for a parry, let go of: tapped as the fist comes.)
	await phone.till(
		"the blocking",
		(s) => s.lesson === 4 && !s.done,
		() => phone.frames(5),
	);
	await phone.closeIn();
	await phone.put(1, await phone.at("Block"));
	await phone.till(
		"two blocks",
		(s) => s.done,
		() => phone.frames(4),
	);
	await phone.lift(1);
	await lesson(5, "Parry", async (s) => {
		if (s.gap > 1.3) await phone.closeIn();
		else if (s.them === "attack" && s.since >= 2 && s.since < 5) await phone.press("Block", 8);
		else await phone.frames(1);
	});
	await lesson(6, "Dodge", async () => {
		await phone.press("Dodge");
		await phone.frames(30);
	});
	await lesson(7, "Jump", async () => {
		await phone.press("Jump", 12);
		await phone.frames(60);
	});
	await lesson(8, "Grab and throw", near(when("hold", "Punch", () => phone.press("Grab"))));
	await lesson(9, "Pick up and throw", async (s) => {
		if (s.me === "carry") {
			await phone.steer();
			await phone.press("Kick");
		} else if (s.liftable) {
			await phone.steer();
			await phone.press("Grab");
			await phone.frames(20);
		} else if (s.thing && s.me === "free") {
			await phone.steer(...s.thing);
			await phone.frames(3);
		} else await phone.frames(5);
	});
	await lesson(10, "Tear through", async () => {
		await phone.press("Tear");
		await phone.frames(60);
	});
	await lesson(11, "Thunderclap", async (s) => {
		if (s.gap > 5) await phone.closeIn();
		await phone.press("Clap", 40);
		await phone.frames(60);
	});
	await lesson(12, "Break out", async (s) => {
		if (s.me === "hitstun") await phone.press("Break");
		else if (s.gap > 1.8 && s.me === "free") await phone.closeIn();
		else await phone.frames(2);
	});
	await lesson(
		13,
		"Super hurl",
		near(() => phone.press("Hurl")),
	);
	await phone.till(
		"the end of them",
		(s) => s.lesson < 0 || s.lesson > 13,
		() => phone.frames(10),
	);
	for (let n = 0; n < 60 && (await phone.screen()) === null; n++) await phone.frames(10);
	expect(await phone.screen()).toBe("learned");
});

test("what takes both thumbs at once, or a slide: a string with the stick over, a kick held back, a blow off a run", async ({
	page,
}) => {
	test.setTimeout(240_000);
	const phone = await Phone.open(page, "&look=comic");
	await phone.tap("training");
	/** Do this, and wait for so many blows of it to have landed. What were they? */
	const lands = async (many: number, does: () => Promise<unknown>) => {
		const { landed } = await phone.see();
		await does();
		const what = `${many} blows after ${landed}`;
		await phone.till(
			what,
			(s) => s.landed.length >= landed.length + many,
			() => phone.frames(1),
			90,
		);
		return (await phone.see()).landed.slice(landed.length);
	};
	/** Up to the dummy again, once they've both got over the last. */
	const ready = async () => {
		await phone.frames(120);
		await phone.closeIn();
	};
	// With the stick over toward them for the first, or away; and the other thumb from button to button as each blow lands.
	for (const inputs of ["→P P K K", "←P P"]) {
		const { moves } = trialsFor("kestrel").find((t) => t.inputs === inputs) as (typeof TRIALS)[number];
		await ready();
		for (const [n, press] of inputs.split(" ").entries()) {
			const move = moves[n] as MoveId;
			await phone.steer(0, press.startsWith("→") ? 1 : press.startsWith("←") ? -1 : 0);
			const hits = await lands(MOVES[move].hits ?? 1, () => phone.press(press.endsWith("P") ? "Punch" : "Kick"));
			expect(new Set(hits), inputs).toEqual(new Set([move]));
		}
	}
	// A kick, held back for as long as the thumb's on it.
	await ready();
	expect(await lands(2, () => phone.press("Kick", 45))).toEqual(["held back", "frontKick"]);
	// Off with a push of the stick and Dodge held down; and slid from there onto Punch, a blow off the run.
	await ready();
	await phone.till(
		"some way off",
		(s) => s.gap > 9,
		async () => {
			await phone.steer(0, -1);
			await phone.frames(3);
		},
	);
	await phone.steer(0, 1);
	await phone.put(1, await phone.at("Dodge"));
	for (let n = 0; n < 200 && (await phone.see()).gap > 2.6; n++) await phone.frames(1);
	expect(
		await lands(1, async () => {
			await phone.put(1, await phone.at("Punch"));
			await phone.frames(3);
			await phone.lift(1);
			await phone.steer();
		}),
	).toEqual(["batteringRam"]);
});

/** The sizes a phone's page comes in, held sideways: from the smallest there are. */
const SIZES = [
	[640, 360],
	[667, 375],
	[844, 390],
	[932, 430],
] as const;

/** All there is to be read over a fight, or to be seen at a glance. */
const READ =
	`name track super guard.shown who pips combo call.show callout.show banner.show timer score turn foe prompt break lift
	toast.show card trial lesson`
		.split(/\s+/)
		.map((c) => `#hud .hud-${c}`)
		.join(", ");

/**
 * What's in the way of what over the fight, as the page is now: words or bars with a button over them, or the ring of the
 * stick, or another of them, or the edge of the page; and words too small to be read. (Nothing at all: it fits.)
 */
const clashes = (page: Page): Promise<string[]> =>
	page.evaluate((READ) => {
		// (As it comes to rest: what has just come up is still growing into its place.)
		for (const a of document.getAnimations())
			if (a.effect?.getComputedTiming().endTime !== Number.POSITIVE_INFINITY) a.finish();
		const there = (el: Element) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
		/** Every word there is in this. */
		const wordsIn = (el: Element) => {
			const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
			const all: Text[] = [];
			while (walk.nextNode()) if (walk.currentNode.textContent?.trim()) all.push(walk.currentNode as Text);
			return all;
		};
		/** Where its words are, and not all the room it has for them; or the whole of it, for a bar or a panel. */
		const box = (el: Element) => {
			if (el.id || /-(track|super|guard|foe|card|trial|lesson)/.test(el.className)) return el.getBoundingClientRect();
			const each = wordsIn(el).map((text) => {
				const words = document.createRange();
				words.selectNodeContents(text);
				return words.getBoundingClientRect();
			});
			const [left, top] = [Math.min(...each.map((r) => r.left)), Math.min(...each.map((r) => r.top))];
			const [right, bottom] = [Math.max(...each.map((r) => r.right)), Math.max(...each.map((r) => r.bottom))];
			return new DOMRect(left, top, each.length ? right - left : 0, each.length ? bottom - top : 0);
		};
		const called = (el: Element) => `${el.id || el.classList[0]?.slice(4)}${el.closest(".p2") ? " (theirs)" : ""}`;
		const all = [...document.querySelectorAll(`${READ}, #touch-pause`)]
			.filter((el) => there(el) && box(el).width > 0)
			.map((el) => ({ el, name: called(el), at: box(el) }));
		const thumbs = [...document.querySelectorAll("#touch :is(.touch-button, .hud-power, .touch-stick)")].filter(there);
		const wrong: string[] = [];
		for (const [i, { el, name, at }] of all.entries()) {
			if (at.left < 0 || at.top < 0 || at.right > innerWidth + 0.5 || at.bottom > innerHeight + 0.5)
				wrong.push(`${name} is off the page`);
			for (const b of thumbs) {
				const r = b.getBoundingClientRect();
				const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
				const off = Math.hypot(Math.max(at.left - x, 0, x - at.right), Math.max(at.top - y, 0, y - at.bottom));
				if (off < r.width / 2 - 0.5)
					wrong.push(`${name} is under ${b.querySelector("small, .hud-power-name")?.textContent ?? "the stick"}`);
			}
			for (const other of all.slice(i + 1)) {
				if (el.contains(other.el)) continue;
				const across = Math.min(at.right, other.at.right) - Math.max(at.left, other.at.left);
				const down = Math.min(at.bottom, other.at.bottom) - Math.max(at.top, other.at.top);
				if (across > 1 && down > 1) wrong.push(`${name} and ${other.name} are one over the other`);
			}
		}
		const size = Number(getComputedStyle(document.documentElement).getPropertyValue("--size") || 1);
		for (const text of [...document.querySelectorAll("#hud, #touch")].flatMap(wordsIn)) {
			const el = text.parentElement;
			if (!el || !there(el)) continue;
			const px = Number.parseFloat(getComputedStyle(el).fontSize) * size;
			if (px < 11.95) wrong.push(`"${text.textContent?.trim()}" is ${px.toFixed(1)} px`);
		}
		return [...new Set(wrong)];
	}, READ);

for (const look of ["gritty", "comic"] as const)
	test(`at every size a phone comes in, nothing there is to read is under a thumb or in the way (${look} look)`, async ({
		page,
	}) => {
		test.setTimeout(240_000);
		await madeUpScreen(page);
		const phone = await Phone.open(page, `&look=${look}`, false);
		const still = (paused: boolean) =>
			page.evaluate((paused) => {
				(window.__fight as Handle).app.settings.paused = paused;
			}, paused);
		/** Look at it as it is now at each of them, with the fight held where it is; `again`: what's to be done over each time. */
		const everySize = async (what: string, again: () => Promise<unknown> = () => phone.frames(2)) => {
			await still(true);
			for (const [width, height] of SIZES) {
				await page.setViewportSize({ width, height });
				await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
				for (const touchLeft of [false, true])
					for (const touchBig of [false, true]) {
						const set = { touchLeft, touchBig };
						await page.evaluate((s) => Object.assign((window.__fight as Handle).app.settings, s), set);
						await phone.frames(2);
						await again();
						const as = `${what}, ${width} × ${height}${touchBig ? ", bigger" : ""}${touchLeft ? ", under the left" : ""}`;
						expect.soft(await clashes(page), as).toEqual([]);
					}
			}
			await still(false);
		};
		await phone.tap("select");
		await phone.tap("fight");
		// (The longest there is to call.)
		await page.evaluate(() => (window.__fight as Handle).app.match?.wins.fill(1));
		await phone.frames(40);
		await expect(page.locator(".hud-banner")).toHaveText("Final round", { ignoreCase: true });
		await everySize("as the round's called");
		await phone.till(
			"the fight",
			(s) => s.phase === "fight",
			() => phone.frames(1),
		);
		/** As much as there's ever to be said of a blow, by each of these; the last lot have gone (the HUD's clock goes on). */
		const say = (by: (0 | 1)[]) =>
			page.evaluate(async (by) => {
				const { app } = window.__fight as Handle;
				const { lab } = window as unknown as { lab: Lab };
				for (let n = 0; n < 8; n++) for (const goOn of app.onFrameListeners) goOn(3);
				const { tick, fighters } = app.sim;
				const hit = { type: "hit", damage: 44, counter: true, launch: false, comboDamage: 330 };
				const events = by.flatMap((attacker) => {
					const point = { ...fighters[1].pos, y: 1.2 };
					const blow = { tick, attacker, victim: 1 - attacker, move: "hook", point, strength: 0.4 };
					return [
						{ ...hit, ...blow, combo: 14 },
						{ type: "parry", ...blow },
					];
				});
				for (const hear of app.eventListeners) hear(events as never, app);
				await lab.frames(2);
			}, by);
		// In the thick of it: on both sides at once, with everything there to see.
		await page.evaluate(() => {
			for (const f of (window.__fight as Handle).app.sim.fighters) Object.assign(f, { super: 1, guardWorn: 60 });
		});
		await everySize("in the thick of it", () => say([0, 1]));
		// Hold of them, with the whole of the meter there.
		await page.evaluate(() => {
			const { fighters } = (window.__fight as Handle).app.sim;
			fighters[0].super = 1;
			fighters[0].pos = { ...fighters[1].pos, z: fighters[1].pos.z + 0.9 };
		});
		await phone.till(
			"having hold of them",
			(s) => s.me === "hold",
			() => phone.press("Hurl"),
		);
		await expect(page.locator(".hud-prompt.p1")).toBeVisible();
		await everySize("holding them", () => say([]));
		// Between rounds, with all there is on the card, and the last of the fight still being said.
		await page.evaluate(async () => {
			const { app } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			const end = { winner: 1, how: "time", perfect: false } as const;
			const beaten = [{ cause: "grabbed", damage: 90, times: 1, punches: 0, kicks: 0, by: {} } as const];
			app.match?.endRound({ ...end, stats: app.tally.finish(end, app.sim.tick), beaten });
			await lab.till("the card", () => document.querySelector(".hud-card:not([hidden])") !== null);
		});
		await everySize("between rounds", () => say([1]));
		// The lesson that has the most to say, with either of them at the other.
		await page.evaluate(async () => {
			const { app } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			await app.startLesson();
			while ((app.lesson?.step ?? 99) < 12) {
				app.skipLesson();
				await lab.frames(90);
			}
		});
		await everySize("a lesson, hitting them", () => say([0]));
		await everySize("a lesson, being hit", () => say([1]));
		// And the trial with the most to do.
		const longest = trialsFor(heroes()[0].moveset).reduce((a, b) => (b.moves.length > a.moves.length ? b : a));
		await page.evaluate((path) => (window.__fight as Handle).app.startTrial(path), longest);
		await everySize("a trial", () => say([0]));
	});

test("held upright a fight waits, and says so; Back is the pause button; and nothing on the page moves but the menus", async ({
	page,
}) => {
	test.setTimeout(240_000);
	await madeUpScreen(page);
	const phone = await Phone.open(page, "&look=comic", false);
	const asked = () => page.evaluate(() => (window as unknown as { lab: { asked: string[] } }).lab.asked);
	const goesOn = async (frames = 20) => {
		const { tick } = await phone.see();
		await phone.frames(frames);
		return (await phone.see()).tick > tick;
	};
	await phone.tap("select");
	expect(await asked()).toEqual([]);
	await phone.tap("fight");
	expect(await asked()).toEqual(["the whole screen", "landscape"]);
	expect(await goesOn()).toBe(true);
	// Upright: one line, and nothing goes on behind it; and it goes on once it's been turned.
	const line = page.locator("#upright");
	await expect(line).toBeHidden();
	await page.setViewportSize({ width: 390, height: 844 });
	await phone.frames(2);
	await expect(line).toBeVisible();
	await expect(line).toHaveText("Turn your phone sideways to play");
	expect(await goesOn(60)).toBe(false);
	await page.setViewportSize({ width: 844, height: 390 });
	await phone.frames(2);
	await expect(line).toBeHidden();
	expect(await goesOn(60)).toBe(true);
	// Back (which on a phone is a swipe from the edge, where the thumbs are) stops it, and doesn't leave the page.
	await page.goBack();
	await phone.frames(2);
	expect(await phone.screen()).toBe("pause");
	// The menus go by under a finger; the page they're on doesn't.
	await phone.tap("moves");
	const body = page.locator("#menu .menu-body");
	await phone.put(1, [300, 300]);
	for (let y = 280; y >= 100; y -= 20) await phone.put(1, [300, y]);
	await phone.lift(1);
	// (It goes on by itself for a while, and a finger put down before it has stopped only stops it.)
	let [last, top] = [-1, 0];
	for (; top !== last; [last, top] = [top, await body.evaluate((el) => el.scrollTop)]) await page.waitForTimeout(150);
	expect(top).toBeGreaterThan(80);
	const still = () => page.evaluate(() => [scrollX, scrollY, visualViewport?.scale, visualViewport?.pageTop]);
	expect(await still()).toEqual([0, 0, 1, 0]);
	// And in a fight nothing does, whatever's done on it; nobody at it, it waits, with nothing held.
	await phone.tap("closeMoves");
	await phone.tap("resume");
	await phone.steer(0, 1);
	await phone.put(1, [500, 200]);
	for (let y = 180; y >= 40; y -= 20) await phone.put(1, [500, y]);
	await phone.lift(1);
	for (let n = 0; n < 2; n++) await page.touchscreen.tap(500, 200);
	expect(await still()).toEqual([0, 0, 1, 0]);
	await phone.till(
		"the fight",
		(s) => s.phase === "fight",
		() => phone.frames(5),
	);
	await phone.put(1, await phone.at("Block"));
	await phone.frames(3);
	expect((await phone.see()).me).toBe("guard");
	await page.evaluate(() => window.dispatchEvent(new Event("blur")));
	await phone.frames(2);
	expect(await phone.screen()).toBe("pause");
	await phone.lift(1);
	await phone.steer();
	await phone.tap("resume");
	await phone.frames(20);
	expect((await phone.see()).me).toBe("free");
});

test("the buttons are there for whoever's playing with the screen, and for nobody else", async ({ page }) => {
	test.setTimeout(240_000);
	const phone = await Phone.open(page, "&look=comic", false);
	const layer = page.locator("#touch");
	const punch = page.locator("#touch .touch-button").first();
	/** Where the powers' icons are: among the buttons, or under the player's bar. */
	const icons = () => page.locator("#touch .hud-power:not(.slow)").count();
	await expect(layer).toBeHidden();
	await phone.tap("training");
	await expect(punch).toBeVisible();
	expect(await icons()).toBe(4);
	for (const b of await page.locator("#touch :is(.touch-button, .hud-power:not(.slow))").all()) {
		const at = await b.boundingBox();
		expect(Math.min(at?.width ?? 0, at?.height ?? 0)).toBeGreaterThanOrEqual(48);
	}
	// A key, and they're gone; a finger on the picture, and they're back (and so for a gamepad: see gamepad.test.ts).
	await page.keyboard.press("KeyJ");
	await phone.frames(2);
	await expect(punch).toBeHidden();
	expect(await icons()).toBe(0);
	await expect(page.locator(".hud-side.p1 .hud-power:not(.slow)")).toHaveCount(4);
	await expect(page.locator("#touch-pause")).toBeHidden();
	await phone.tapAt(500, 150);
	await expect(punch).toBeVisible();
	expect(await icons()).toBe(4);
	// Nor are they over anything that's only being watched.
	const watching: [string, (app: Handle["app"], tape: unknown) => unknown][] = [
		["cinematic mode", (app) => app.startCinematic()],
		["a movie", (app) => app.startMovie()],
		["a fight watched again", (app, tape) => app.watch(tape as never)],
	];
	for (const [what, start] of watching) {
		await page.evaluate(
			async ([start, tape]) => {
				const { app } = window.__fight as Handle;
				await new Function("app", "tape", `return (${start})(app, tape)`)(app, tape);
			},
			[String(start), unfought(0)] as const,
		);
		await phone.frames(5);
		await phone.tapAt(500, 150);
		await expect(layer, what).toBeHidden();
		expect(await icons(), what).toBe(0);
		await expect(page.locator("#touch-pause"), what).toBeVisible();
	}
});
