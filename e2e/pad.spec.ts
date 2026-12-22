import { expect, type Page, test } from "@playwright/test";
import { Button } from "../src/sim/input";

/**
 * Playing with a gamepad (a made-up one, an Xbox one by what it says it is): everything on screen names its buttons,
 * and none of the keyboard's keys; they're changed with it alone; and it shakes as blows land. The frames are run one
 * by one here with nothing drawn, since what's looked at is all in the page.
 */

type Handle = NonNullable<Window["__fight"]>;

interface Lab {
	pad: { id: string; axes: number[]; buttons: { pressed: boolean }[] };
	/** What it's been told to do. */
	shakes: { strongMagnitude: number; weakMagnitude: number; duration: number }[];
	/** Run so many frames, each a tick long. */
	frames: (n: number) => Promise<void>;
	/** Press one of its buttons, for so many frames; and a key. */
	press: (button: number, n?: number) => Promise<void>;
	key: (code: string) => Promise<void>;
	/** Press a button of the menu's, by what it does: straight off, or by going to it with the D-pad and pressing A. */
	pick: (what: string, arg?: string) => Promise<void>;
	goTo: (what: string, arg?: string) => Promise<void>;
}

async function begin(page: Page, query = ""): Promise<void> {
	await page.addInitScript(() => {
		const shakes: unknown[] = [];
		const pad = {
			id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)",
			index: 0,
			connected: true,
			axes: [0, 0, 0, 0],
			buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
			vibrationActuator: {
				playEffect: async (_effect: string, how: unknown) => {
					shakes.push(how);
					return "complete";
				},
			},
		};
		navigator.getGamepads = () => [pad as unknown as Gamepad, null, null, null];
		Object.assign(window, { lab: { pad, shakes } });
	});
	await page.goto(`/?quality=low&look=comic${query}`);
	await ready(page);
}

/** The page is up: its frames are run from here on by the test. */
async function ready(page: Page): Promise<void> {
	await page.waitForFunction(() => window.__fight?.ready === true);
	await page.evaluate(() => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		app.view.renderer.setAnimationLoop(null);
		app.view.render = () => {};
		let now = performance.now();
		lab.frames = async (n) => {
			for (let i = 0; i < n; i++) {
				while (app.busy) await new Promise((r) => setTimeout(r, 10));
				now += 1000 / 60;
				app.frame(now);
			}
		};
		lab.press = async (button, n = 2) => {
			const b = lab.pad.buttons[button];
			if (!b) throw new Error(`no button ${button}`);
			b.pressed = true;
			await lab.frames(n);
			b.pressed = false;
			await lab.frames(2);
		};
		lab.key = async (code) => {
			for (const type of ["keydown", "keyup"]) window.dispatchEvent(new KeyboardEvent(type, { code }));
			await lab.frames(2);
		};
		lab.pick = async (what, arg) => {
			const all = [...document.querySelectorAll<HTMLButtonElement>(`#menu button[data-do="${what}"]`)];
			const b = all.find((x) => arg === undefined || x.dataset.arg === arg);
			if (!b) throw new Error(`no ${what} on ${document.getElementById("menu")?.dataset.screen}`);
			b.click();
			await lab.frames(1);
		};
		lab.goTo = async (what, arg) => {
			const there = () => {
				const at = document.activeElement;
				return at instanceof HTMLElement && at.dataset.do === what && (arg === undefined || at.dataset.arg === arg);
			};
			for (let i = 0; i < 60 && !there(); i++) {
				await lab.press(13);
				for (let j = 0; j < 3 && !there(); j++) await lab.press(15);
			}
			const screen = document.getElementById("menu")?.dataset.screen;
			if (!there()) throw new Error(`never came to ${what} on ${screen}`);
			// (What's chosen is always in view, however short the window.)
			const at = document.activeElement as HTMLElement;
			const [r, view] = [at.getBoundingClientRect(), at.closest(".menu-body")?.getBoundingClientRect()];
			if (r.top < (view?.top ?? 0) - 1 || r.bottom > (view?.bottom ?? innerHeight) + 1)
				throw new Error(`${what} is chosen on ${screen}, and out of view`);
			await lab.press(0);
		};
	});
}

/** A key of the keyboard's, by itself (the menus' own among them). */
const KEYS = /(?<![\w'’.])(J|K|I|L|U|N|M|W|S|D|Esc|Enter|Space|Shift)(?![\w'’])/g;

interface Read {
	where: string;
	words: string;
	/** How many of a gamepad's buttons are pictured in it. */
	pictures: number;
}

test("the lessons, the HUD and the menus name the buttons of whichever's in hand, and nothing of the other's", async ({
	page,
}) => {
	await begin(page);
	const read = await page.evaluate(async (GRAB) => {
		const { app, keeper } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const read: Record<string, Read[]> = { gamepad: [], keyboard: [] };
		for (const [device, seen] of Object.entries(read)) {
			/** What's to be seen in this part of the page, now: its words, a space between one element's and the next's. */
			const look = async (where: string, css: string) => {
				await lab.frames(1);
				for (const el of document.querySelectorAll(css)) {
					if (!el.checkVisibility()) continue;
					const words: string[] = [];
					const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
					while (texts.nextNode())
						if (texts.currentNode.parentElement?.checkVisibility()) words.push(texts.currentNode.textContent ?? "");
					seen.push({ where, words: words.join(" "), pictures: el.querySelectorAll(".pad-pic").length });
				}
			};
			const [touch, pause, grab] =
				device === "gamepad"
					? [() => lab.press(13), () => lab.press(9), () => lab.press(1, 1)]
					: [() => lab.key("ArrowDown"), () => lab.key("Escape"), () => lab.key("KeyI")];
			const home = async () => {
				await pause();
				await lab.pick("title");
				await lab.frames(2);
			};
			await touch();
			await look("the title's hint", "#menu .menu-hint");
			await lab.pick("controls");
			await look("Controls", "#menu");
			await lab.pick("moves");
			await look("the move list", "#menu");
			await lab.pick("closeMoves");
			await lab.pick("keys");
			await look("changing keys", "#menu");
			await lab.pick("rebind", "Clap");
			await look("changing one", "#menu");
			await lab.pick("rebind", "Clap");
			await lab.pick("controls");
			await lab.pick("back");
			await lab.pick("challenges");
			await look("the trials", "#menu .trials");
			await lab.pick("trial");
			await lab.frames(2);
			await look("a trial", ".hud-trial .keys");
			await home();
			// The lessons, one after another, and what's said once they're through.
			await lab.pick("lesson");
			while (app.lesson && !app.lesson.over) {
				await look(app.lesson.lesson?.title ?? "", ".hud-lesson");
				app.skipLesson();
			}
			await look("the lessons done", "#menu .menu-note");
			await look("the power icons", ".hud-side.p1 .hud-powers");
			// Holding them, with the super hurl there; and being held. (A screen that came up by itself takes a moment.)
			await new Promise((r) => setTimeout(r, 600));
			keeper.profile.last.begun = 0;
			await lab.pick("training");
			await lab.frames(2);
			await look("training", "#help");
			await look("the main keys", ".hud-keys");
			const [me, them] = app.sim.fighters;
			const close = () => {
				me.pos = { ...them.pos, z: them.pos.z - 0.9 };
			};
			close();
			await lab.frames(2);
			await grab();
			for (let i = 0; i < 40 && me.action.kind !== "hold"; i++) await lab.frames(1);
			// (Or the prompt looked at is one that was up already.)
			if (me.action.kind !== "hold") throw new Error("never took hold of them");
			await lab.frames(1);
			await look("holding them", ".hud-prompt");
			await app.startTraining();
			await lab.frames(2);
			const { dummy } = app as unknown as { dummy: { think: () => unknown } };
			dummy.think = () => ({ moveX: 0, moveZ: 0, buttons: app.sim.tick % 40 === 0 ? GRAB : 0 });
			const [you] = app.sim.fighters;
			you.pos = { ...app.sim.fighters[1].pos, z: app.sim.fighters[1].pos.z - 0.9 };
			for (let i = 0; i < 90 && you.action.kind !== "held"; i++) await lab.frames(1);
			if (you.action.kind !== "held") throw new Error("was never taken hold of");
			await lab.frames(1);
			await look("being held", ".hud-break");
			// A match: the super hurl ready, and the card between its rounds.
			await app.startMatch(0, "easy", 1);
			for (let i = 0; i < 400 && app.match?.phase !== "fight"; i++) await lab.frames(1);
			app.sim.fighters[0].super = 1;
			await look("the super hurl ready", ".hud-prompt");
			const m = app.match;
			if (!m) throw new Error("no match");
			const end = { winner: 1, how: "time", perfect: false } as const;
			m.endRound({ ...end, stats: app.tally.finish(end, app.sim.tick) });
			for (let i = 0; i < 300 && !document.querySelector(".hud-card:not([hidden])"); i++) await lab.frames(1);
			await look("the round's card", ".hud-card");
			await home();
		}
		return read;
	}, Button.Grab);
	const places = (r: Read[]) => [...new Set(r.map((x) => x.where))];
	expect(places(read.gamepad ?? [])).toHaveLength(27);
	expect(places(read.keyboard ?? [])).toEqual(places(read.gamepad ?? []));
	for (const { where, words, pictures } of read.gamepad ?? []) {
		expect(words.match(KEYS) ?? [], `${where}, with a gamepad: ${words}`).toEqual([]);
		expect(pictures, `${where}, with a gamepad: ${words}`).toBeGreaterThan(0);
	}
	for (const { where, words, pictures } of read.keyboard ?? []) {
		expect(pictures, `${where}, with the keyboard`).toBe(0);
		expect(words.match(KEYS) ?? [], `${where}, with the keyboard: ${words}`).not.toEqual([]);
	}
});

test("a button changed with the gamepad alone plays, is named, and is still set on the next visit", async ({
	page,
}) => {
	await page.setViewportSize({ width: 844, height: 390 });
	await begin(page);
	/** What the buttons beside each of these are called in Controls, and in the move list from it. */
	const named = () =>
		page.evaluate(async () => {
			const { lab } = window as unknown as { lab: Lab };
			const labels = (el: Element | null | undefined) =>
				[...(el?.querySelectorAll(".pad-pic") ?? [])].map((p) => p.getAttribute("aria-label")).join(" ");
			await lab.goTo("controls");
			const rows = [...document.querySelectorAll("#menu tr")];
			const row = (of: string) =>
				labels(rows.find((r) => r.lastElementChild?.textContent?.startsWith(of))?.firstElementChild);
			const controls = { punch: row("Punch / kick"), block: row("Block") };
			// (View: the move list, and View again: back to Controls.)
			await lab.press(8);
			const first = labels([...document.querySelectorAll("#menu td.keys")][0]);
			await lab.press(8);
			await lab.press(1);
			return { ...controls, first, at: document.getElementById("menu")?.dataset.screen };
		});
	expect(await named()).toEqual({ punch: "X Y", block: "RB RT", first: "X X X X", at: "title" });
	// Controls, Change buttons, Punch: then RB, which was Block's.
	const said = await page.evaluate(async () => {
		const { lab } = window as unknown as { lab: Lab };
		const note = () => {
			const el = document.querySelector(".keys-note")?.cloneNode(true) as HTMLElement | undefined;
			for (const p of el?.querySelectorAll(".pad-pic") ?? []) p.replaceWith(p.getAttribute("aria-label") ?? "");
			return el?.textContent ?? "";
		};
		await lab.goTo("controls");
		await lab.goTo("keys");
		await lab.goTo("rebind", "Punch");
		// (Kept, so nothing's changed; and Start is "not now".)
		await lab.press(8);
		const kept = note();
		await lab.goTo("rebind", "Punch");
		await lab.press(9);
		const waiting = document.querySelector("#menu .waiting") !== null;
		await lab.goTo("rebind", "Punch");
		await lab.press(5);
		const changed = note();
		await lab.press(1);
		await lab.press(1);
		return { kept, waiting, changed, saved: localStorage.getItem("fight.pad") };
	});
	expect(said.kept).toMatch(/^View is kept/);
	expect(said.waiting).toBe(false);
	expect(said.changed).toBe("Punch is RB, and Block has RT instead.");
	expect(JSON.parse(said.saved ?? "")).toMatchObject({ Punch: [5], Block: [7] });
	const now = { punch: "RB Y", block: "RT", first: "RB RB RB RB", at: "title" };
	expect(await named()).toEqual(now);
	/** Which of these does something in training: the punch, and what it used to be on. */
	const played = () =>
		page.evaluate(async () => {
			const { app } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			await lab.goTo("training");
			await lab.frames(20);
			const did: string[] = [];
			for (const button of [5, 2]) {
				const b = lab.pad.buttons[button];
				if (b) b.pressed = true;
				await lab.frames(3);
				did.push(app.sim.fighters[0].action.kind);
				if (b) b.pressed = false;
				await lab.frames(60);
			}
			await lab.press(9);
			await lab.goTo("title");
			await lab.frames(2);
			return did;
		});
	expect(await played()).toEqual(["attack", "free"]);
	await page.reload();
	await ready(page);
	expect(await named()).toEqual(now);
	// And back to the usual ones.
	await page.evaluate(async () => {
		const { lab } = window as unknown as { lab: Lab };
		await lab.goTo("controls");
		await lab.goTo("keys");
		await lab.goTo("resetKeys");
		await lab.press(1);
		await lab.press(1);
	});
	expect(await named()).toEqual({ punch: "X Y", block: "RB RT", first: "X X X X", at: "title" });
	expect(await played()).toEqual(["guard", "attack"]);
});

test("a heavy blow shakes the gamepad harder than a light one; not on the keyboard, nor turned off, nor watching", async ({
	page,
}) => {
	await begin(page, "&training");
	const shaken = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		/** Both on their feet and an arm's length apart, then this: how it shook. */
		const during = async (what: () => Promise<void>) => {
			const [me, them] = app.sim.fighters;
			for (let i = 0; i < 600 && [me, them].some((f) => f.action.kind !== "free"); i++) await lab.frames(1);
			me.pos = { ...them.pos, z: them.pos.z - 0.9 };
			await lab.frames(2);
			const before = lab.shakes.length;
			const hits: number[] = [];
			const hear = (events: readonly { type: string; strength?: number }[]) => {
				for (const e of events) if (e.type === "hit") hits.push(e.strength ?? 0);
			};
			app.eventListeners.push(hear);
			await what();
			await lab.frames(60);
			app.eventListeners.splice(app.eventListeners.indexOf(hear), 1);
			return { hits, shakes: lab.shakes.slice(before) };
		};
		await lab.frames(10);
		const light = await during(() => lab.press(2, 1));
		// (Held, it's charged: a heavy blow.)
		const heavy = await during(() => lab.press(2, 70));
		const keyboard = await during(() => lab.key("KeyJ"));
		await lab.press(9);
		await lab.goTo("options");
		await lab.goTo("rumble");
		const off = { said: document.activeElement?.textContent, kept: localStorage.getItem("fight.rumble") };
		await lab.press(1);
		await lab.press(1);
		const turnedOff = await during(() => lab.press(2, 1));
		app.settings.rumble = true;
		const on = await during(() => lab.press(2, 1));
		app.settings.watch = true;
		const watching = await during(() => lab.frames(900));
		return { light, heavy, keyboard, off, turnedOff, on, watching };
	});
	const { light, heavy } = shaken;
	expect([light.hits.length, light.shakes.length]).toEqual([1, 1]);
	expect(heavy.hits.length).toBeGreaterThan(0);
	const [soft, hard] = [light.shakes[0], heavy.shakes[0]];
	if (!soft || !hard) throw new Error("it never shook");
	expect(hard.strongMagnitude).toBeGreaterThan(soft.strongMagnitude * 2);
	expect(hard.weakMagnitude).toBeGreaterThan(soft.weakMagnitude);
	expect(hard.duration).toBeGreaterThan(soft.duration);
	expect(shaken.keyboard.hits.length).toBe(1);
	expect(shaken.keyboard.shakes).toEqual([]);
	expect(shaken.off).toEqual({ said: "Gamepad rumble: off", kept: "off" });
	expect(shaken.turnedOff.hits.length).toBe(1);
	expect(shaken.turnedOff.shakes).toEqual([]);
	expect(shaken.on.shakes).toHaveLength(1);
	expect(shaken.watching.hits.length).toBeGreaterThan(0);
	expect(shaken.watching.shakes).toEqual([]);
});
