import type { Page } from "@playwright/test";
import { Button } from "../src/sim/input";
import { unfought } from "../tests/support/fights";
import { byHand, expect, type Frames, test } from "./support";

/**
 * Playing with a gamepad (a made-up one, an Xbox one by what it says it is): everything on screen names its buttons,
 * and none of the keyboard's keys (nor either's, on a phone: the buttons there are on that); they're changed with it
 * alone; and it shakes as blows land. The frames are run one by one here with nothing drawn, since what's looked at is
 * all in the page.
 */

type Handle = NonNullable<Window["__fight"]>;

interface Lab extends Frames {
	pad: { id: string; axes: number[]; buttons: { pressed: boolean }[] };
	/** What it's been told to do. */
	shakes: { strongMagnitude: number; weakMagnitude: number; duration: number }[];
	/** Press one of its buttons, for so many frames. */
	press: (button: number, n?: number) => Promise<void>;
	/** Press a button of the menu's by going to it with the D-pad and pressing A. */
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
	await byHand(page);
	await page.evaluate(() => {
		const { lab } = window as unknown as { lab: Lab };
		lab.press = async (button, n = 2) => {
			const b = lab.pad.buttons[button];
			if (!b) throw new Error(`no button ${button}`);
			b.pressed = true;
			await lab.frames(n);
			b.pressed = false;
			await lab.frames(2);
		};
		lab.goTo = async (what, arg) => {
			const there = () => {
				const at = document.activeElement;
				return at instanceof HTMLElement && at.dataset.do === what && (arg === undefined || at.dataset.arg === arg);
			};
			for (let i = 0; i < 60 && !there(); i++) {
				await lab.press(13);
				for (let j = 0; j < 8 && !there(); j++) await lab.press(15);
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
	/** The buttons pictured in it, by what a screen reader calls them. */
	pictures: string[];
}

/** Everything there is to be read that names what to press, place by place, with each of these in hand. */
async function everywhere(page: Page, devices: ("gamepad" | "keyboard" | "phone")[]): Promise<Record<string, Read[]>> {
	return page.evaluate(
		async ({ devices, GRAB, tape }) => {
			const { app, keeper } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			const read: Record<string, Read[]> = Object.fromEntries(devices.map((d) => [d, []]));
			for (const [device, seen] of Object.entries(read)) {
				/** What's to be seen in this part of the page, now. */
				const look = async (where: string, css: string) => {
					await lab.frames(1);
					for (const el of document.querySelectorAll(css)) {
						if (!el.checkVisibility()) continue;
						const pictures = [...el.querySelectorAll(".pad-pic")].map((p) => p.getAttribute("aria-label") ?? "");
						seen.push({ where, words: lab.words(el), pictures });
					}
				};
				/** A finger put down on something, and taken off it. */
				const tap = async (what: string) => {
					const all = [...document.querySelectorAll("#touch-pause, #touch .touch-button")];
					const at = all.find((b) => b.textContent === what)?.getBoundingClientRect();
					if (!at) throw new Error(`nothing says ${what || "pause"}`);
					const [clientX, clientY] = [at.x + at.width / 2, at.y + at.height / 2];
					const on = document.elementFromPoint(clientX, clientY);
					for (const type of ["pointerdown", "pointerup"]) {
						const finger = { pointerId: 3, pointerType: "touch", bubbles: true, clientX, clientY };
						on?.dispatchEvent(new PointerEvent(type, finger));
						await lab.frames(1);
					}
				};
				const phone = device === "phone";
				const [touch, pause, grab] = phone
					? [() => lab.frames(1), () => tap(""), () => tap("Grab")]
					: device === "gamepad"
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
				// (On a screen there's only how big they are, and which thumb they're under.)
				if (!phone) {
					await lab.pick("rebind", "Clap");
					await look("changing one", "#menu");
					await lab.pick("rebind", "Clap");
				}
				await lab.pick("controls");
				await lab.pick("back");
				await lab.pick("options");
				await lab.pick("access");
				await look("blocking and running without holding a button", "#menu .told");
				await lab.pick("options");
				await lab.pick("back");
				await lab.pick("challenges");
				// (The situations under them are only their titles: what each has pressed is said in it, below.)
				await look("the trials", "#menu .trials:not(.situations)");
				await lab.pick("title");
				await lab.pick("select");
				await look("the goals, before a fight", "#menu .goals");
				await lab.pick("title");
				await lab.pick("challenges");
				await lab.pick("trial");
				await lab.frames(2);
				await look("a trial", ".hud-trial .keys");
				await look("a trial's hint", ".hud-trial .hint");
				await home();
				// The situations, one after another: at the end of them it's back to the list they're on.
				await lab.pick("challenges");
				await lab.pick("situation");
				while (app.lesson && !app.lesson.over) {
					await look(`a situation: ${app.situation?.title}`, ".hud-lesson");
					app.skipLesson();
				}
				await lab.till("the list", () => document.getElementById("menu")?.dataset.screen === "challenges");
				// (A screen that came up by itself takes a moment.)
				await new Promise((r) => setTimeout(r, 600));
				await lab.pick("title");
				await lab.frames(2);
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
				await lab.till("holding them", () => me.action.kind === "hold", 40);
				await lab.frames(1);
				await look("holding them", ".hud-prompt");
				await app.startTraining();
				await lab.frames(2);
				const { dummy } = app as unknown as { dummy: { think: () => unknown } };
				dummy.think = () => ({ moveX: 0, moveZ: 0, buttons: app.sim.tick % 40 === 0 ? GRAB : 0 });
				const [you] = app.sim.fighters;
				you.pos = { ...app.sim.fighters[1].pos, z: app.sim.fighters[1].pos.z - 0.9 };
				await lab.till("being held", () => you.action.kind === "held", 90);
				await lab.frames(1);
				await look("being held", ".hud-break");
				// By something they could pick up; and with it in their hands.
				await app.startTraining();
				await lab.frames(2);
				const { props, fighters } = app.sim;
				const crate = props
					? Array.from({ length: props.count }, (_, i) => i).find((i) => props.kind(i) === "crate")
					: -1;
				if (!props || crate === undefined || crate < 0) throw new Error("no crate");
				const at = props.position(crate);
				fighters[1].pos = { x: at.x, y: 0, z: at.z + 9 };
				fighters[0].pos = { x: at.x, y: 0, z: at.z + 0.95 };
				// (With nothing drawn the camera stays where it was, and it's only said of something in the picture.)
				const { camera } = app.view;
				camera.position.set(at.x, 2, at.z + 6);
				camera.lookAt(at.x, 0.5, at.z);
				camera.updateMatrixWorld();
				await lab.till("something to pick up", () => document.querySelector(".hud-lift:not([hidden])") !== null, 40);
				await look("something to pick up", ".hud-lift");
				await grab();
				await lab.till("it's in their hands", () => fighters[0].action.kind === "carry", 40);
				await lab.frames(1);
				await look("with it in hand", ".hud-prompt");
				// (And with what there's more to do with than swing it or throw it.)
				for (const [kind, said] of [
					["cover", "with a manhole cover on their arm"],
					["bike", "with a motorbike in hand"],
				] as const) {
					await app.startTraining();
					await lab.frames(2);
					const { props: things, fighters: two } = app.sim;
					const i = things
						? Array.from({ length: things.count }, (_, k) => k).find((k) => things.kind(k) === kind)
						: -1;
					if (!things || i === undefined || i < 0) throw new Error(`no ${kind}`);
					const by = things.position(i);
					// (Beside it, on the side toward the middle of the block, where there's room.)
					const across = { x: Math.cos(things.yaw(i)), z: -Math.sin(things.yaw(i)) };
					const off = by.x * across.x + by.z * across.z > 0 ? -0.85 : 0.85;
					two[0].pos = { x: by.x + off * across.x, y: 0, z: by.z + off * across.z };
					two[0].facing = Math.atan2(-off * across.x, -off * across.z);
					two[1].pos = { x: 0, y: 0, z: 0 };
					// (And nobody stood nearer than it is, to be picked up in place of it.)
					for (const p of app.sim.crowd?.people ?? []) if (Math.hypot(p.x - by.x, p.z - by.z) < 3) p.mood = "away";
					await grab();
					await lab.till(said, () => two[0].holdingKind === kind && two[0].action.kind === "carry", 60);
					await lab.frames(1);
					await look(said, ".hud-prompt");
				}
				// A match: the super hurl ready, and the card between its rounds.
				await app.startMatch(0, "easy", 1);
				for (let i = 0; i < 400 && app.match?.phase !== "fight"; i++) await lab.frames(1);
				app.sim.fighters[0].super = 1;
				await look("the super hurl ready", ".hud-prompt");
				const m = app.match;
				if (!m) throw new Error("no match");
				const end = { winner: 1, how: "time", perfect: false } as const;
				const once = { times: 1, punches: 0, kicks: 0, by: {} };
				const beaten = [
					{ cause: "grabbed", damage: 90, ...once } as const,
					{ cause: "open", damage: 40, ...once } as const,
				];
				const lose = () => m.endRound({ ...end, stats: app.tally.finish(end, app.sim.tick), beaten });
				lose();
				await lab.till("the card", () => document.querySelector(".hud-card:not([hidden])") !== null);
				await look("the round's card", ".hud-card");
				await look("what beat them, on it", ".hud-card .coach");
				await look("the goals, on it", ".hud-card .goals");
				// Lost: what beat them, the drill for it, and what's said once it's done.
				await lab.till("the next round", () => m.phase === "fight");
				lose();
				const on = (screen: string) => () => document.getElementById("menu")?.dataset.screen === screen;
				await lab.till("the result", on("result"));
				await look("what beat them, on the result", "#menu .beaten");
				await look("the goals, on the result", "#menu .goals");
				await new Promise((r) => setTimeout(r, 600));
				await lab.pick("drill");
				await look("a drill", ".hud-lesson");
				app.skipLesson();
				await lab.till("the drill's end", on("drilled"));
				await look("the drill done", "#menu .menu-note");
				await new Promise((r) => setTimeout(r, 600));
				await lab.pick("title");
				await lab.frames(2);
				// A fight being watched again.
				await lab.pick("training");
				await app.watch(tape as never);
				await lab.frames(2);
				await look("a fight watched again", ".hud-watch");
				await home();
			}
			return read;
		},
		{ devices, GRAB: Button.Grab, tape: unfought(0) },
	);
}

const places = (r: Read[]) => [...new Set(r.map((x) => x.where))];

test("the lessons, the HUD and the menus name the buttons of whichever's in hand, and nothing of the other's", async ({
	page,
}) => {
	await begin(page);
	const read = await everywhere(page, ["gamepad", "keyboard"]);
	expect(places(read.gamepad ?? [])).toHaveLength(47);
	expect(places(read.keyboard ?? [])).toEqual(places(read.gamepad ?? []));
	for (const { where, words, pictures } of read.gamepad ?? []) {
		expect(words.match(KEYS) ?? [], `${where}, with a gamepad: ${words}`).toEqual([]);
		expect(pictures.length, `${where}, with a gamepad: ${words}`).toBeGreaterThan(0);
	}
	for (const { where, words, pictures } of read.keyboard ?? []) {
		expect(pictures, `${where}, with the keyboard`).toEqual([]);
		expect(words.match(KEYS) ?? [], `${where}, with the keyboard: ${words}`).not.toEqual([]);
	}
});

test.describe("on a phone", () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });

	test("they name the buttons there are on the screen, and nothing that isn't there", async ({ page }) => {
		await page.goto("/?quality=low&look=comic");
		await ready(page);
		const read = (await everywhere(page, ["phone"])).phone ?? [];
		// (What there isn't on one: a hint in the menus, keys to change, the strip of the main keys, training's debug keys.)
		expect(places(read)).toHaveLength(40);
		const there = new Set([
			"Punch",
			"Kick",
			"Grab",
			"Block",
			"Jump",
			"Dodge",
			"Tear",
			"Clap",
			"Slow",
			"Break",
			"Hurl",
			"Pause",
		]);
		there.add("the stick");
		// (And with nothing on them to press: what's to be set of the buttons, and a fight that's only being watched.)
		const bare = ["changing keys", "a fight watched again"];
		for (const { where, words, pictures } of read) {
			expect(words.match(KEYS) ?? [], `${where}: ${words}`).toEqual([]);
			for (const p of pictures) expect(there, where).toContain(p);
			expect(pictures.length === 0, `${where}: ${words}`).toBe(bare.includes(where));
		}
		expect(new Set(read.flatMap((r) => r.pictures))).toEqual(there);
		expect(read.find((r) => r.where === "the round's card")?.words).toMatch(/Tap for the next round$/);
	});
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
	expect(await named()).toEqual({ punch: "X Y", block: "RB", first: "X X X X", at: "title" });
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
	expect(said.changed).toBe("Punch is RB, and Block has X instead.");
	expect(JSON.parse(said.saved ?? "")).toMatchObject({ Punch: [5], Block: [2] });
	const now = { punch: "RB Y", block: "X", first: "RB RB RB RB", at: "title" };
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
	expect(await played()).toEqual(["attack", "guard"]);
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
	expect(await named()).toEqual({ punch: "X Y", block: "RB", first: "X X X X", at: "title" });
	expect(await played()).toEqual(["guard", "attack"]);
});

test("everything in training and the trials can be done with the gamepad alone", async ({ page }) => {
	await page.setViewportSize({ width: 844, height: 390 });
	await begin(page);
	const did = await page.evaluate(async () => {
		const { app, keeper } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const START = 9;
		const screen = () => document.getElementById("menu")?.dataset.screen;
		const did: string[] = [];
		// What the dummy does, the AI in its place, and where: the menu stays up, with the same one chosen.
		await lab.goTo("training");
		await lab.frames(5);
		await lab.press(START);
		for (const [what, arg] of [
			["dummy", "block"],
			["dummy", "wander"],
			["dummyAI", "hard"],
			["place", "6"],
			["dummy", "parry"],
		] as const) {
			await lab.goTo(what, arg);
			await lab.frames(2);
			const at = document.activeElement as HTMLElement;
			did.push(`${app.settings.opponent} by ${app.trainingAt}, ${at.dataset.arg} on ${screen()}`);
		}
		await lab.press(START);
		did.push(`${app.settings.paused}, ${Math.round(app.sim.fighters[0].pos.x)}`);
		await lab.press(START);
		await lab.goTo("title");
		await lab.frames(2);
		// A trial: shown by their own fighter, and then theirs, with nothing counted for it.
		await lab.goTo("challenges");
		await lab.goTo("trial", "0");
		await lab.frames(5);
		await lab.press(START);
		await lab.goTo("showTrial");
		await lab.till("it being shown", () => app.trial?.shown === true, 60);
		await lab.till("the whole of it", () => app.trial?.done === true, 60 * 10);
		await lab.till("their turn", () => app.trial?.shown === false, 60 * 10);
		did.push(`${app.trial?.path.inputs}: ${app.trial?.landed} landed, ${keeper.profile.trials.length} passed`);
		await lab.press(START);
		await lab.goTo("nextTrial");
		did.push(`${app.trial?.path.inputs}`);
		return did;
	});
	expect(did).toEqual([
		"block by 0, block on pause",
		"wander by 0, wander on pause",
		"ai by 0, hard on pause",
		"ai by 6, 6 on pause",
		"parry by 6, parry on pause",
		"false, 7",
		"P P P P: 0 landed, 0 passed",
		"P P P K",
	]);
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
