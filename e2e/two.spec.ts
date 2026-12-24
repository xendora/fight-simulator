import { expect, type Page, test } from "@playwright/test";
import { byHand, type Frames } from "./support";

/**
 * Two people playing each other at the one page, on the keyboard and two made-up gamepads (an Xbox one and a PlayStation
 * one, by what they say they are): each moves only their own fighter, either can win, and either can do all there is to do
 * between fights with what they have in their hands. The frames are run one by one, with nothing drawn but everybody
 * posed, and the camera going along with them, as it's by the picture that they each go one way or the other.
 */

type Handle = NonNullable<Window["__fight"]>;
type On = "keyboard" | number;

interface Pad {
	id: string;
	index: number;
	connected: true;
	axes: number[];
	buttons: { pressed: boolean }[];
}

interface Lab extends Frames {
	/** Those that are plugged in. */
	pads: Pad[];
	xbox: Pad;
	sony: Pad;
	/** A key down (or up), or a gamepad's button. */
	set: (on: On, what: string | number, down: boolean) => void;
	/** Press one of a gamepad's buttons, for so many frames. */
	press: (pad: number, button: number, n?: number) => Promise<void>;
	/** What picks on a menu, pressed on this. */
	pick1: (on: On) => Promise<void>;
	/** Which screen is up. */
	at: () => string | undefined;
	/** The two of them sitting down with these and both saying they're ready: the fight's on. */
	fight: (one: On, two: On) => Promise<void>;
	/** Whoever's on this side pushes toward the other and hits them till the round's over, the other left standing there. */
	win: (side: 0 | 1, on: On) => Promise<void>;
	/** How many frames there have been, and in how many of them one or the other wasn't in the picture. */
	seen: { frames: number; out: number };
}

async function begin(page: Page, seed = 6): Promise<void> {
	await page.addInitScript(() => {
		const pad = (index: number, id: string): Pad => ({
			id,
			index,
			connected: true,
			axes: [0, 0, 0, 0],
			buttons: Array.from({ length: 17 }, () => ({ pressed: false })),
		});
		const xbox = pad(0, "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)");
		const sony = pad(1, "DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)");
		const pads = [xbox, sony];
		navigator.getGamepads = () =>
			[0, 1, 2, 3].map((i) => (pads.find((p) => p.index === i) as unknown as Gamepad) ?? null);
		Object.assign(window, { lab: { pads, xbox, sony } });
	});
	await page.goto(`/?quality=low&look=comic&seed=${seed}`);
	await byHand(page, true);
	await page.evaluate(() => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const pad = (index: number) => {
			const p = [lab.xbox, lab.sony].find((p) => p.index === index);
			if (!p) throw new Error(`no gamepad ${index}`);
			return p;
		};
		lab.set = (on, what, down) => {
			if (on === "keyboard")
				window.dispatchEvent(new KeyboardEvent(down ? "keydown" : "keyup", { code: what as string }));
			else {
				const b = pad(on).buttons[what as number];
				if (b) b.pressed = down;
			}
		};
		lab.press = async (on, button, n = 2) => {
			lab.set(on, button, true);
			await lab.frames(n);
			lab.set(on, button, false);
			await lab.frames(2);
		};
		lab.pick1 = (on) => (on === "keyboard" ? lab.key("KeyJ") : lab.press(on, 0));
		lab.at = () => document.getElementById("menu")?.dataset.screen;
		lab.fight = async (one, two) => {
			if (lab.at() !== "two") await lab.pick("two");
			for (const on of [one, two]) await lab.pick1(on);
			for (const on of [one, two]) await lab.pick1(on);
			await lab.till("the fight", () => app.match?.phase === "fight");
		};
		lab.seen = { frames: 0, out: 0 };
		lab.win = async (side, on) => {
			const push = (x: number, y: number) => {
				if (on !== "keyboard") pad(on).axes.splice(0, 2, x, -y);
				else
					for (const [key, down] of [
						["KeyD", x > 0.38],
						["KeyA", x < -0.38],
						["KeyW", y > 0.38],
						["KeyS", y < -0.38],
					] as const)
						lab.set(on, key, down);
			};
			for (let i = 0; app.match?.phase === "fight"; i++) {
				if (i > 60 * 80) throw new Error(`${side} never won`);
				const [me, them] = [app.sim.fighters[side], app.sim.fighters[side === 0 ? 1 : 0]];
				const [dx, dz] = [them.pos.x - me.pos.x, them.pos.z - me.pos.z];
				const far = Math.hypot(dx, dz) || 1;
				// (Which way that is on the stick goes by where the camera is.)
				const { yaw } = app.view.fightCamera;
				const across = (dx * Math.cos(yaw) - dz * Math.sin(yaw)) / far;
				const up = (-dx * Math.sin(yaw) - dz * Math.cos(yaw)) / far;
				push(far > 1.2 ? across : 0, far > 1.2 ? up : 0);
				const punch = on === "keyboard" ? "KeyJ" : 2;
				if (far < 1.7 && i % 14 === 0) lab.set(on, punch, true);
				if (i % 14 === 2) lab.set(on, punch, false);
				await lab.frames(1);
				lab.seen.frames++;
				if (app.sim.fighters.some((f) => !app.view.inPicture({ ...f.pos, y: f.pos.y + 1 }))) lab.seen.out++;
			}
			push(0, 0);
			lab.set(on, on === "keyboard" ? "KeyJ" : 2, false);
		};
	});
}

test("each moves only their own fighter, whichever of them has what in their hands", async ({ page }) => {
	test.setTimeout(240_000);
	// (Each fight where they both have room to walk off: up on the roof, where one in nine starts, they went over the edge.)
	await begin(page, 2);
	for (const on of [
		["keyboard", 0],
		[1, "keyboard"],
		[1, 0],
	] as [On, On][]) {
		const found = await page.evaluate(async (on) => {
			const { app } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			await lab.fight(on[0], on[1]);
			const found = [];
			for (const side of [0, 1] as const) {
				const device = on[side];
				// (Both let go of, and come to rest.)
				await lab.frames(20);
				const from = app.sim.inputLog.length;
				const at = app.sim.fighters.map((f) => ({ ...f.pos }));
				const moved = () =>
					app.sim.fighters.map((f, i) => Math.hypot(f.pos.x - (at[i]?.x ?? 0), f.pos.z - (at[i]?.z ?? 0)));
				// (Away from the camera, so nobody gets to anybody.)
				const stick = (y: number) => {
					if (device === "keyboard") lab.set(device, "KeyW", y > 0);
					else [lab.xbox, lab.sony].find((p) => p.index === device)?.axes.splice(1, 1, -y);
				};
				stick(1);
				await lab.frames(25);
				const went = moved();
				stick(0);
				await lab.frames(20);
				const presses =
					device === "keyboard" ? "KeyJ KeyK KeyI KeyL Space ShiftLeft KeyU KeyN".split(" ") : [2, 3, 1, 5, 0, 4, 6];
				for (const p of presses) {
					lab.set(device, p, true);
					await lab.frames(3);
					lab.set(device, p, false);
					await lab.frames(3);
				}
				await lab.frames(40);
				const log = app.sim.inputLog.slice(from);
				const quiet = (i: number) =>
					log.every(
						(pair) =>
							pair[i as 0 | 1].buttons === 0 && Math.hypot(pair[i as 0 | 1].moveX, pair[i as 0 | 1].moveZ) === 0,
					);
				const buttons = log.reduce((all, pair) => all | pair[side].buttons, 0);
				found.push({
					mine: went[side],
					theirs: went[1 - side],
					theirsQuiet: quiet(1 - side),
					different: buttons.toString(2).replaceAll("0", "").length,
				});
			}
			await lab.key("Escape");
			await lab.pick("title");
			await lab.frames(2);
			return found;
		}, on);
		for (const [side, f] of found.entries()) {
			const who = `player ${side + 1} of ${on.join(" and ")}`;
			expect(f.mine, who).toBeGreaterThan(1);
			expect(f.theirs, who).toBeLessThan(0.05);
			expect(f.theirsQuiet, who).toBe(true);
			expect(f.different, who).toBe(on[side] === "keyboard" ? 8 : 7);
		}
	}
});

test("either can win, and it's between the two of them: a rematch, others chosen, and nothing kept of it", async ({
	page,
}) => {
	test.setTimeout(240_000);
	await begin(page);
	const got = await page.evaluate(async () => {
		const { app, keeper } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		// (All there is, but where the next visit starts from: how many fights have been begun, and the turn of the lights.)
		const kept = () => JSON.stringify({ ...keeper.profile, last: { ...keeper.profile.last, begun: 0, lights: 0 } });
		const before = kept();
		const said: string[] = [];
		const result = async () => {
			await lab.till("the result", () => lab.at() === "result", 60 * 20);
			said.push(document.querySelector("#menu h1")?.textContent ?? "");
			said.push(document.querySelector("#menu .result")?.textContent?.match(/matches won: \d – \d/)?.[0] ?? "");
			// (A screen that comes up by itself takes a moment before it can be picked from.)
			await new Promise((r) => setTimeout(r, 600));
		};
		const match = async (side: 0 | 1, on: On) => {
			while (app.match && !app.match.decided) {
				await lab.till("the round", () => app.match?.phase === "fight");
				await lab.win(side, on);
				await lab.till("what's next", () => app.match?.phase !== "roundOver", 60 * 20);
			}
		};
		await lab.fight("keyboard", 0);
		await match(0, "keyboard");
		await result();
		// Again: with the gamepad (what's picked is Rematch, to begin with).
		await lab.press(0, 0);
		await lab.till("the rematch", () => app.match?.phase === "intro");
		await match(1, 0);
		await result();
		// Others chosen: they're both still there as they were, and one of them picks somebody else.
		await lab.pick("two");
		const seats = () => [...document.querySelectorAll("#menu .seat strong")].map((s) => s.textContent);
		const sitting = seats();
		await lab.press(0, 15);
		const chosen = seats();
		await lab.pick1(0);
		await lab.pick1("keyboard");
		await lab.till("another", () => app.match?.phase === "intro");
		return {
			said,
			sitting,
			chosen,
			fighters: app.sim.fighters.map((f) => f.def.name),
			same: kept() === before,
			seen: lab.seen,
		};
	});
	expect(got.said).toEqual(["PLAYER 1 WINS", "", "PLAYER 2 WINS", "matches won: 1 – 1"]);
	expect(got.sitting).toEqual(["Kestrel", "Basalt"]);
	expect(got.chosen).toEqual(["Kestrel", "Vesper"]);
	expect(got.fighters).toEqual(["Kestrel", "Vesper"]);
	expect(got.same).toBe(true);
	// (All of a fight, wherever it goes, both of them are in the picture.)
	expect(got.seen.frames).toBeGreaterThan(600);
	expect(got.seen.out / got.seen.frames).toBeLessThan(0.005);
});

test("either pauses it, one whose gamepad goes is waited for, and any other will do", async ({ page }) => {
	test.setTimeout(240_000);
	await begin(page);
	const got = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const START = 9;
		lab.pads.splice(1, 1);
		await lab.fight("keyboard", 0);
		const did: string[] = [];
		const now = (what: string) => did.push(`${what}: ${app.settings.paused ? "paused" : "on"}, ${lab.at()} up`);
		await lab.press(0, START);
		now("the gamepad's Start");
		await lab.key("Escape");
		now("the keyboard's Esc");
		await lab.key("Escape");
		now("Esc again");
		// (Whoever has the gamepad can work the menu, too.)
		await lab.press(0, 0);
		now("A, on Resume");
		lab.pads.splice(0, 1);
		window.dispatchEvent(Object.assign(new Event("gamepaddisconnected"), { gamepad: lab.xbox }));
		await lab.frames(3);
		now("the gamepad gone");
		did.push(document.querySelector("#menu .menu-note")?.textContent ?? "");
		// Another, and a button pressed on it: it's theirs, and that's all the button does.
		lab.pads.push(lab.sony);
		await lab.frames(3);
		did.push(`only plugged in: ${app.pair?.missing}`);
		await lab.press(1, 0);
		did.push(`a button on it: ${app.pair?.missing}, ${app.pair?.on.join(" and ")}`);
		now("and it's still");
		await lab.press(1, START);
		now("its Options button");
		await lab.frames(5);
		lab.set(1, 2, true);
		await lab.frames(3);
		did.push(`its Square: ${app.sim.fighters.map((f) => f.action.kind).join(", ")}`);
		return did;
	});
	expect(got).toEqual([
		"the gamepad's Start: paused, pause up",
		"the keyboard's Esc: on, none up",
		"Esc again: paused, pause up",
		"A, on Resume: on, none up",
		"the gamepad gone: paused, pause up",
		"Player 2's gamepad has gone. Connect it again, or press a button on another.",
		"only plugged in: 1",
		"a button on it: null, keyboard and 1",
		"and it's still: paused, pause up",
		"its Options button: on, none up",
		"its Square: free, attack",
	]);
});

/** A key of the keyboard's, by itself. */
const KEYS = /(?<![\w'’.])(J|K|I|L|U|N|W|S|D|A D|Esc|Enter|Space|Shift)(?![\w'’])/g;

test("each side says what to press on what's in the hands of whoever is on it", async ({ page }) => {
	test.setTimeout(240_000);
	await begin(page);
	const read = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const read: { where: string; words: string; pictures: string[] }[][] = [[], []];
		const look = (where: string, css: (side: 0 | 1) => string) => {
			for (const side of [0, 1] as const) {
				const all = [...document.querySelectorAll(css(side))].filter((el) => el.checkVisibility());
				for (const el of all)
					read[side]?.push({
						where,
						words: lab.words(el),
						pictures: [...el.querySelectorAll(".pad-pic")].map((p) => p.getAttribute("aria-label") ?? ""),
					});
				if (all.length === 0) read[side]?.push({ where: `${where}: not there`, words: "", pictures: [] });
			}
		};
		await lab.pick("two");
		await lab.pick1("keyboard");
		await lab.press(1, 0);
		look("sitting down", (side) => `#menu .seat:nth-child(${side + 1})`);
		await lab.pick1("keyboard");
		await lab.press(1, 0);
		await lab.till("the fight", () => app.match?.phase === "fight");
		look("the powers", (side) => `.hud-side.p${side + 1} .hud-powers`);
		for (const f of app.sim.fighters) f.super = 1;
		await lab.frames(3);
		look("the super hurl there", (side) => `.hud-prompt.p${side + 1}`);
		// Held, each in turn.
		const [a, b] = app.sim.fighters;
		const grab = async (side: 0 | 1, on: On, button: string | number) => {
			const [me, them] = side === 0 ? [a, b] : [b, a];
			me.pos = { ...them.pos, x: them.pos.x - 0.9 };
			await lab.frames(2);
			lab.set(on, button, true);
			await lab.till("a hold", () => them.action.kind === "held", 40);
			lab.set(on, button, false);
			await lab.frames(1);
			const shown = document.querySelector(`.hud-break.p${2 - side}`);
			read[1 - side]?.push({
				where: "being held",
				words: shown?.checkVisibility() ? lab.words(shown) : "not there",
				pictures: [...(shown?.querySelectorAll(".pad-pic") ?? [])].map((p) => p.getAttribute("aria-label") ?? ""),
			});
			await lab.till("both free", () => a.action.kind === "free" && b.action.kind === "free", 600);
		};
		await grab(0, "keyboard", "KeyI");
		await grab(1, 1, 1);
		return read;
	});
	const [keyed, padded] = read;
	expect(keyed?.map((r) => r.where)).toEqual(["sitting down", "the powers", "the super hurl there", "being held"]);
	expect(padded?.map((r) => r.where)).toEqual(["sitting down", "the powers", "the super hurl there", "being held"]);
	for (const { where, words, pictures } of keyed ?? []) {
		expect(words.match(KEYS) ?? [], `${where}: ${words}`).not.toEqual([]);
		expect(pictures, where).toEqual([]);
	}
	for (const { where, words, pictures } of padded ?? []) {
		expect(words.match(KEYS) ?? [], `${where}: ${words}`).toEqual([]);
		// (And they're a PlayStation one's.)
		expect(pictures.length, where).toBeGreaterThan(0);
		expect(
			pictures.filter((p) => /^(A|B|X|Y|LB|RB|LT|RT)$/.test(p)),
			where,
		).toEqual([]);
	}
});
