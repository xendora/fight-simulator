import type { Page } from "@playwright/test";
import type { SimEvent } from "../src/sim/events";
import type { PropBox } from "../src/sim/props";
import { expect, test } from "./support";

/**
 * The HUD: every word of the plain one can be read, and none is on top of another, whatever the size of the window; and
 * somebody who has only just come is shown the keys, told why a press of theirs came to nothing, and shown which way
 * the opponent is. The frames are run one by one here with nothing drawn, since what's looked at is all in the page.
 */

type Handle = NonNullable<Window["__fight"]>;

interface Lab {
	/** Run so many frames, each a tick long. */
	frames: (n: number) => Promise<void>;
	/** A match of the player's own, begun, with nobody doing anything in it but the player. */
	fight: () => Promise<void>;
	/** Press a key, or several together. */
	key: (...codes: string[]) => Promise<void>;
	/** As if this had happened. */
	say: (...events: SimEvent[]) => void;
}

async function begin(page: Page): Promise<void> {
	await page.goto("/?quality=low");
	await page.waitForFunction(() => window.__fight?.ready === true);
	await page.evaluate(() => {
		const { app } = window.__fight as Handle;
		const { view } = app;
		view.renderer.setAnimationLoop(null);
		const render = view.render.bind(view);
		view.render = (sim, alpha, dt, realDt, physics, hitboxes) =>
			render(sim, alpha, dt, realDt, physics, hitboxes, false);
		let now = performance.now();
		const lab: Lab = {
			frames: async (n) => {
				for (let i = 0; i < n; i++) {
					while (app.busy) await new Promise((r) => setTimeout(r, 10));
					now += 1000 / 60;
					app.frame(now);
				}
			},
			fight: async () => {
				await app.startMatch(0, "normal", 1);
				const { ai } = app as unknown as { ai: { think: () => unknown } };
				ai.think = () => ({ moveX: 0, moveZ: 0, buttons: 0 });
				const menu = document.getElementById("menu") as HTMLElement;
				menu.hidden = true;
			},
			key: async (...codes) => {
				for (const type of ["keydown", "keyup"])
					for (const code of codes) window.dispatchEvent(new KeyboardEvent(type, { code }));
				await lab.frames(2);
			},
			say: (...events) => {
				for (const l of app.eventListeners) l(events, app);
			},
		};
		Object.assign(window, { lab });
	});
}

interface Word {
	text: string;
	size: number;
	left: number;
	right: number;
	top: number;
	bottom: number;
}

/** Every line of words on the HUD (and training's line) to be seen now, with whatever's popping or fading done. */
const words = (page: Page): Promise<Word[]> =>
	page.evaluate(() => {
		for (const a of document.getAnimations())
			if (a.effect?.getComputedTiming().iterations !== Number.POSITIVE_INFINITY) a.finish();
		const out: Word[] = [];
		for (const root of document.querySelectorAll("#hud, #help")) {
			const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
			while (texts.nextNode()) {
				const el = texts.currentNode.parentElement;
				const text = texts.currentNode.textContent?.trim();
				if (!text || !el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
				const range = document.createRange();
				range.selectNodeContents(texts.currentNode);
				const size = Number.parseFloat(getComputedStyle(el).fontSize);
				for (const r of range.getClientRects()) {
					// (As high as its capitals, not as the line they're on.)
					const spare = Math.max(0, r.height - size * 0.75) / 2;
					const [top, bottom] = [r.top + spare, r.bottom - spare];
					if (r.width > 0) out.push({ text, size, left: r.left, right: r.right, top, bottom });
				}
			}
		}
		return out;
	});

/** What's wrong with how these are laid out in a window of this size, if anything. */
function faults(all: readonly Word[], width: number, height: number): string[] {
	const wrong: string[] = [];
	for (const [i, a] of all.entries()) {
		if (a.left < 0 || a.top < 0 || a.right > width || a.bottom > height) wrong.push(`"${a.text}" is off the edge`);
		for (const b of all.slice(i + 1)) {
			const x = Math.min(a.right, b.right) - Math.max(a.left, b.left);
			const y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
			if (x > 1 && y > 1) wrong.push(`"${a.text}" and "${b.text}" are on top of each other`);
		}
	}
	return wrong;
}

test("every word of the HUD can be read, and none is on top of another, whatever the size of the window", async ({
	page,
}) => {
	await begin(page);
	const sizes = [
		[1280, 720],
		[844, 390],
		[1024, 768],
		[1280, 600],
		[2560, 1080],
	] as const;
	/**
	 * In each size of window: what's to be there, and nothing wrong with how it is. (`keys`: the main keys along the
	 * foot, too, but in a short window: what to press for the super hurl is in their place there, while it's up.)
	 */
	const check = async (where: string, there: readonly string[], keys: readonly string[] = []) => {
		for (const [width, height] of sizes) {
			await page.setViewportSize({ width, height });
			await page.evaluate(() => (window as unknown as { lab: Lab }).lab.frames(1));
			const all = await words(page);
			const at = `${where}, ${width} × ${height}`;
			const said = all.map((w) => w.text).join(" | ");
			expect(said, at).toMatch(new RegExp(there.join(".*"), "s"));
			expect(
				keys.filter((key) => said.includes(key)),
				at,
			).toEqual(height < 500 ? [] : keys);
			expect(faults(all, width, height), at).toEqual([]);
			const least = width >= 1280 && height >= 720 ? 14 : 12;
			expect(
				all.filter((w) => w.size < least).map((w) => `${w.text}: ${w.size} px`),
				at,
			).toEqual([]);
		}
	};
	// A fight with everything going on: both have landed something, and been called out for it twice over.
	await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		await lab.fight();
		for (let i = 0; i < 400 && app.match?.phase !== "fight"; i++) await lab.frames(1);
		await lab.frames(60);
		const [me, them] = app.sim.fighters;
		const { tick } = app.sim;
		me.super = 1;
		me.tearRest = tick + 200;
		them.clapRest = tick + 300;
		const at = (f: typeof me) => ({ ...f.pos, y: f.pos.y + 1.3 });
		const hit = { type: "hit", tick, move: "jab", damage: 45, counter: true, launch: false, strength: 0.5 } as const;
		lab.say(
			{ ...hit, attacker: 0, victim: 1, combo: 12, comboDamage: 1330, point: at(them) },
			{ ...hit, attacker: 1, victim: 0, combo: 7, comboDamage: 420, point: at(me) },
			{ type: "parry", tick, attacker: 1, victim: 0, move: "jab", point: at(me), strength: 0.9, reeling: false },
			{ type: "guardBreak", tick, attacker: 1, victim: 0, point: at(me), worn: false },
		);
		await lab.frames(2);
		app.settings.paused = true;
	});
	await check("a fight", ["Counter", "Parry", "Countered you", "Broke your guard", "Super hurl ready"], ["Punch"]);
	// The card between rounds (with the longest it has to say of what beat them, and of the goals they have up), a lesson,
	// the longest of the drills and training, whose panels and line are laid out with the rest.
	await page.evaluate(async () => {
		const { app, keeper } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		app.settings.paused = false;
		const goal = { n: 3, hero: "Kestrel", fights: 0 };
		Object.assign(keeper.profile.goals.now, {
			past: { ...goal, what: "grabs" },
			least: { ...goal, what: "techniques" },
			string: { ...goal, what: "←P K K" },
		});
		const end = { winner: 1, how: "time", perfect: false } as const;
		const beaten = [{ cause: "through", damage: 300, times: 4, punches: 0, kicks: 4, by: {} } as const];
		const stats = { ...app.tally.finish(end, app.sim.tick), techniques: ["a", "b", "c"], buildings: ["Bank"] };
		app.match?.endRound({ ...end, stats, beaten });
		for (let i = 0; i < 300 && !document.querySelector(".hud-card:not([hidden])"); i++) await lab.frames(1);
		app.settings.paused = true;
	});
	await check("the round's card", [
		"Basalt",
		"takes the round",
		"Round 1",
		"no guard stops",
		"push away",
		"Next round",
	]);
	// (A small window's card has no room for the goals.)
	for (const [height, there] of [
		[720, 3],
		[390, 0],
	] as const) {
		await page.setViewportSize({ width: 1280, height });
		// (What's shown in a window of this size is settled as the next frame is drawn: see fitPage.)
		await page.evaluate(() => (window as unknown as { lab: Lab }).lab.frames(1));
		await expect(page.locator(".hud-card .goals li").filter({ visible: true })).toHaveCount(there);
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await expect(page.locator(".hud-card .goals .done")).toHaveText(
		"As Kestrel: land 3 different named techniques in one round · done",
	);
	for (const [where, there] of [
		["a lesson", "Lesson 1 of"],
		["a drill", "Strike, and get away"],
	] as const) {
		await page.evaluate(async (drill) => {
			const { app } = window.__fight as Handle;
			const { lab } = window as unknown as { lab: Lab };
			app.settings.paused = false;
			await (drill ? app.startDrill("after") : app.startLesson());
			await lab.frames(20);
			// (As it is while they hold the dummy, with what to press then.)
			app.settings.paused = true;
			app.sim.fighters[0].action.kind = "hold";
		}, where === "a drill");
		await check(where, ["super hurl", there]);
	}
	await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		app.settings.paused = false;
		await app.startTraining();
		await lab.frames(20);
		app.settings.paused = true;
		app.sim.fighters[0].action.kind = "hold";
		// (And whose turn it is, after about the longest there is to say of it.)
		app.turns.last = { first: 1, by: 104, blow: { by: 1, move: "whirlwindKick", how: "landed" }, down: 0 };
		app.turns.version++;
	});
	await check("training", ["Dummy", "free first, by 104 ticks", "put you down", "super hurl", "Training"], ["Punch"]);
});

test("a newcomer is shown the main keys till they've used each, told why a press came to nothing, and shown which way the opponent is", async ({
	page,
}) => {
	await begin(page);
	/** The keys along the foot that are to be seen. */
	const keys = () =>
		page.evaluate(() =>
			[...document.querySelectorAll<HTMLElement>(".hud-keys:not([hidden]) .hud-key")]
				.filter((k) => !k.classList.contains("used"))
				.map((k) => k.textContent),
		);
	const run = (what: (lab: Lab, app: Handle["app"]) => Promise<void>) =>
		page.evaluate(`(${what})(window.lab, window.__fight.app)`);
	// From the title: Fight, and Fight! (with the fight's own AI stood still).
	await run(async (lab, app) => {
		const pick = (what: string) =>
			document.querySelector<HTMLButtonElement>(`#menu button[data-do="${what}"]`)?.click();
		pick("select");
		pick("fight");
		await lab.frames(2);
		const { ai } = app as unknown as { ai: { think: () => unknown } };
		ai.think = () => ({ moveX: 0, moveZ: 0, buttons: 0 });
	});
	expect(await page.evaluate(() => (window.__fight as Handle).app.match?.phase)).toBe("intro");
	expect(await keys()).toEqual(["J Punch", "K Kick", "I Grab", "L Block", "Space Jump", "Shift Dodge"]);
	await run(async (lab, app) => {
		for (let i = 0; i < 400 && app.match?.phase !== "fight"; i++) await lab.frames(1);
		await lab.key("KeyJ");
		await lab.frames(40);
	});
	expect(await keys()).toEqual(["K Kick", "I Grab", "L Block", "Space Jump", "Shift Dodge"]);
	// The big moves, pressed while they rest: nothing comes of it, and why is said, with a shake of the icon it's for.
	const told = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const [me] = app.sim.fighters;
		const said: string[] = [];
		/** What's up on their side of the HUD. */
		const called = () =>
			[...document.querySelectorAll(".hud-side.p1 .hud-call.show")].map((c) => c.textContent).join(" and ");
		for (const [code, rest, icon] of [
			["KeyU", "tearRest", "tear"],
			["KeyN", "clapRest", "clap"],
		] as const) {
			for (let i = 0; i < 200 && me.action.kind !== "free"; i++) await lab.frames(1);
			me[rest] = app.sim.tick + 400;
			await lab.key(code);
			const shook = document.querySelector(`.hud-side.p1 .hud-power.${icon}`)?.classList.contains("refused");
			said.push(`${called()}, ${shook}, ${me.action.kind}`);
			await lab.frames(200);
		}
		for (const [what, why] of [
			["hurl", "meter"],
			["clap", "once"],
			["lift", "heavy"],
		] as const) {
			lab.say({ type: "refused", tick: app.sim.tick, who: 0, what, why, left: 0 });
			await lab.frames(1);
			said.push(called());
			await lab.frames(200);
		}
		return said;
	});
	expect(told).toEqual([
		"Tear is resting, true, free",
		"Clap is resting, true, free",
		"Super isn't full",
		"Clap: once a jump",
		"Too heavy for Kestrel",
	]);
	// In a combo with a part of the meter to pay for it, how to break out of it is over their head; done once, it's
	// never said again. (The opponent's strikes are asked for here, one landing on them after another.)
	const out = await page.evaluate(async () => {
		const { app, keeper } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const { ai } = app as unknown as { ai: { think: (self: { action: { kind: string } }) => unknown } };
		const [me, them] = app.sim.fighters;
		const prompt = document.querySelector(".hud-break") as HTMLElement;
		const said: string[] = [];
		const beaten = async (meter: number) => {
			for (let i = 0; i < 200 && (me.action.kind !== "free" || them.action.kind !== "free"); i++) await lab.frames(1);
			me.super = meter;
			me.burstRest = 0;
			me.hp = me.def.maxHp;
			them.pos = { x: me.pos.x + Math.sin(me.facing) * 0.9, y: me.pos.y, z: me.pos.z + Math.cos(me.facing) * 0.9 };
			let n = 0;
			ai.think = () => ({ moveX: 0, moveZ: 0, buttons: n++ % 6 === 0 ? 1 : 0 });
			for (let i = 0; i < 120 && me.comboHits < 2; i++) await lab.frames(1);
			said.push(`${me.comboHits >= 2}, ${prompt.hidden ? "" : prompt.textContent}`);
			ai.think = () => ({ moveX: 0, moveZ: 0, buttons: 0 });
		};
		await beaten(0.2);
		await beaten(0.7);
		await lab.key("KeyL", "KeyI");
		said.push(`${me.action.kind}, ${Math.round(me.super * 3 * 10) / 10}`);
		// (Its icon says so while they do it, and then that it's resting.)
		const icon = document.querySelector(".hud-side.p1 .hud-power.burst");
		await lab.frames(2);
		said.push(icon?.className ?? "");
		for (let i = 0; i < 60 && me.action.kind === "burst"; i++) await lab.frames(1);
		await lab.frames(1);
		said.push(icon?.className ?? "");
		await beaten(0.7);
		said.push(`${keeper.profile.tried.includes("Burst")}`);
		return said;
	});
	expect(out).toEqual([
		"true, ",
		"true, L+I break out",
		expect.stringMatching(/^burst, 1\.[12]$/),
		expect.stringContaining("doing"),
		expect.stringContaining("resting"),
		"true, ",
		"true",
	]);
	// With little left, their bar pulses; and holds still for those who'd have nothing flash.
	const low = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const how = () => {
			const s = getComputedStyle(document.querySelector(".hud-side.p1 .hud-fill") as HTMLElement);
			return `${s.animationName} ${s.animationPlayState}`;
		};
		const [me] = app.sim.fighters;
		const well = how();
		me.hp = me.def.maxHp * 0.2;
		app.settings.flashes = true;
		await lab.frames(1);
		const pulsing = how();
		app.settings.flashes = false;
		await lab.frames(1);
		return [well, pulsing, how()];
	});
	expect(low).toEqual(["none running", "health-low running", "health-low paused"]);
	// The opponent, all at once a long way off to the right: an arrow at that side of the picture, till it has come round.
	const pointed = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const [me, them] = app.sim.fighters;
		const arrow = document.querySelector(".hud-foe") as HTMLElement;
		const before = arrow.hidden;
		const { yaw } = app.view.fightCamera;
		const right = { x: Math.cos(yaw), z: -Math.sin(yaw) };
		let first: number | null = null;
		let shown = 0;
		let frames = 0;
		for (; frames < 600; frames++) {
			them.pos = { x: me.pos.x + right.x * 25, y: them.pos.y, z: me.pos.z + right.z * 25 };
			await lab.frames(1);
			if (!arrow.hidden) {
				shown++;
				first ??= (arrow.getBoundingClientRect().left + arrow.getBoundingClientRect().right) / 2 / innerWidth;
			} else if (shown > 0) break;
		}
		return { before, first, shown, gone: arrow.hidden };
	});
	expect(pointed.before).toBe(true);
	expect(pointed.first).toBeGreaterThan(0.9);
	expect(pointed.gone).toBe(true);
	// Behind a van, head and all: a marker over them, till they come out from behind it.
	const marked = await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		const { props, fighters } = app.sim;
		const { city } = app.view as unknown as {
			city: { clearTo: (from: { x: number; y: number; z: number }, to: { x: number; y: number; z: number }) => number };
		};
		const { marker } = app.view as unknown as { marker: { visible: boolean } };
		if (!props) return null;
		const hold = async (me: { x: number; z: number }, them: { x: number; z: number }) => {
			for (let n = 0; n < 90; n++) {
				fighters[0].pos = { ...fighters[0].pos, ...me };
				fighters[1].pos = { ...fighters[1].pos, ...them };
				await lab.frames(1);
			}
			return marker.visible;
		};
		for (let i = 0; i < props.count; i++) {
			if (props.kind(i) !== "van" || !props.present(i)) continue;
			const boxes: PropBox[] = [];
			props.box(i, boxes, 0);
			const box = boxes[0];
			if (!box) continue;
			const { q, center } = box;
			const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
			for (const side of [1, -1]) {
				// Across it, from the side there's room on for the player and the camera behind them.
				const [x, z] = [Math.cos(yaw) * side, -Math.sin(yaw) * side];
				const off = (d: number, y = 1.2) => ({ x: center.x + x * d, y, z: center.z + z * d });
				if (city.clearTo(off(-2.2), off(14, 4)) < 1) continue;
				const behind = await hold({ x: off(4).x, z: off(4).z }, { x: off(-1.7).x, z: off(-1.7).z });
				const out = await hold({ x: off(4).x, z: off(4).z }, { x: off(2).x, z: off(2).z });
				return { behind, out };
			}
		}
		return null;
	});
	expect(marked).toEqual({ behind: true, out: false });
	// The next fight has what's left of the keys (breaking out was Block and Grab), and one after the first few has none.
	await run(async (lab) => {
		await lab.fight();
		await lab.frames(2);
	});
	expect(await keys()).toEqual(["K Kick", "Space Jump", "Shift Dodge"]);
	await run(async (lab) => {
		for (let i = 0; i < 4; i++) await lab.fight();
		await lab.frames(2);
	});
	expect(await keys()).toEqual([]);
});

test("bullet time is the player's for a part of the meter; past normal it's gone, and that's said", async ({
	page,
}) => {
	await begin(page);
	const icon = page.locator(".hud-side.p1 .hud-power.slow");
	const seen = await page.evaluate(async () => {
		const { app, keeper } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		// (From the title, as anybody would, with the opponent stood still.)
		for (const what of ["select", "fight"])
			(document.querySelector(`#menu button[data-do="${what}"]`) as HTMLElement).click();
		await lab.frames(2);
		(app as unknown as { ai: { think: () => unknown } }).ai.think = () => ({ moveX: 0, moveZ: 0, buttons: 0 });
		for (let i = 0; i < 400 && app.match?.phase !== "fight"; i++) await lab.frames(1);
		const [me] = app.sim.fighters;
		const prompt = document.querySelector(".hud-prompt.p1") as HTMLElement;
		const slow = () => (app as unknown as { slow: { scale: number } }).slow.scale;
		const said: unknown[] = [app.settings.difficulty];
		// (With nothing to pay for it, that's said; with a part of the meter, so is the key, till they've used it.)
		await lab.key("KeyO");
		said.push(document.querySelector(".hud-call.show")?.textContent, slow());
		me.super = 0.5;
		await lab.frames(2);
		said.push(prompt.textContent);
		await lab.key("KeyO");
		await lab.frames(15);
		said.push(Math.round(me.super * 3 * 10) / 10, Math.round(slow() * 10) / 10);
		await lab.frames(120);
		said.push(slow());
		me.super = 0.5;
		await lab.frames(2);
		said.push(prompt.hidden, keeper.profile.tried.includes("Slow"));
		return said;
	});
	expect(seen).toEqual([
		"normal",
		"Not enough super",
		1,
		"O bullet time: slow the fight down",
		0.5,
		0.4,
		1,
		true,
		true,
	]);
	await expect(icon).toBeVisible();
	await expect(page.locator(".hud-side.p2 .hud-power.slow")).toBeHidden();
	// The match won, the next is a level past the last that has it: the result makes something of that.
	await page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { lab } = window as unknown as { lab: Lab };
		for (let i = 0; i < 6000 && !app.match?.decided; i++) {
			const [me, them] = app.sim.fighters;
			them.hp = Math.min(them.hp, 1);
			me.hp = me.def.maxHp;
			if (them.koed || app.match?.phase !== "fight") await lab.frames(1);
			else {
				them.pos = { ...me.pos, x: me.pos.x + Math.sin(me.facing) * 0.9, z: me.pos.z + Math.cos(me.facing) * 0.9 };
				await lab.key("KeyJ");
				await lab.frames(8);
			}
		}
		await lab.frames(600);
	});
	const said = page.locator("#menu .bullet-said.ends");
	await expect(said).toContainText("No more bullet time");
	await expect(page.locator("#menu")).toContainText("Level 5, up to 6");
	await page.evaluate(async () => {
		const { lab } = window as unknown as { lab: Lab };
		(document.querySelector('#menu [data-do="rematch"]') as HTMLElement).click();
		await lab.frames(200);
	});
	expect(await page.evaluate(() => (window.__fight as Handle).app.sim.rules.bulletTime)).toBeUndefined();
	await expect(icon).toBeHidden();
});
