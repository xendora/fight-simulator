import type { Page } from "@playwright/test";
import { KO_CLEAR } from "../src/render/impact";
import { expect, playString, test } from "./support";

/** Runs in the page: read some state from the debug handle. */
async function state(page: Page) {
	return page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const [p1, p2] = app.sim.fighters;
		return {
			tick: app.sim.tick,
			p1: { ...p1.pos, jumps: p1.jumps, grounded: p1.grounded },
			p2: { ...p2.pos },
			onScreen: app.view.fightersOnScreen(app.sim),
			backend: app.view.backendName,
			replay: app.replayState,
		};
	});
}

/** What a fight that's left no mark looks like (see GameView.mess). */
const CLEAN = {
	numbers: 0,
	drops: 0,
	stains: 0,
	craters: 0,
	marks: 0,
	deepest: 0,
	wallDents: 0,
	debris: 0,
	banners: 0,
	flares: 0,
	wounds: [0, 0],
};

/**
 * Wait for this many ticks of the fight. (Watched for in the page, frame by frame: asked for from here now and then, a
 * press meant to come eight ticks after the last came thirty after it on a slow machine, and a string was lost.)
 */
async function waitTicks(page: Page, ticks: number) {
	const till = (await state(page)).tick + ticks;
	await page.waitForFunction((n) => (window.__fight?.app.sim.tick ?? 0) >= n, till);
}

/**
 * Where the gameplay tests load the game: training, in the comic look, on the lowest graphics setting. These tests
 * run on a software renderer (no graphics card), which can draw the comic look's toon shading at some speed, but not
 * the gritty look's physically based materials and grade, or everything the higher settings add: there a fight runs
 * too slowly for them. What they test is the fight, which is the same in either look and on every setting. The looks
 * themselves have tests of their own below (each loads, draws a fight, and builds no shader once it's on, on high),
 * and so has the setting.
 */
const PLAY = "/?training&look=comic&quality=low";
const TITLE = "/?look=comic&quality=low";

test.beforeEach(async ({ page }) => {
	await page.goto(PLAY);
	await page.waitForFunction(() => window.__fight?.ready === true);
	// Most tests drive player 1 against a still opponent: the standing dummy.
	await page.keyboard.press("Digit1");
});

test("starts with both fighters on the ground and in view", async ({ page }) => {
	await waitTicks(page, 10);
	const s = await state(page);
	expect(s.onScreen).toBe(true);
	expect(s.p1.grounded).toBe(true);
	expect(["WebGPU", "WebGL2"]).toContain(s.backend);
});

test("the keyboard moves and jumps player 1", async ({ page }) => {
	await waitTicks(page, 5);
	const before = await state(page);
	await page.keyboard.down("KeyD");
	await waitTicks(page, 40);
	await page.keyboard.up("KeyD");
	const after = await state(page);
	expect(Math.hypot(after.p1.x - before.p1.x, after.p1.z - before.p1.z)).toBeGreaterThan(2);

	// Hold to charge the jump (half a second: about 2 m), let go to leap.
	await page.keyboard.down("Space");
	await waitTicks(page, 30);
	const crouched = await state(page);
	await page.keyboard.up("Space");
	await waitTicks(page, 12);
	const rising = await state(page);
	expect(crouched.p1.jumps).toBe(0);
	expect(rising.p1.jumps).toBe(1);
	expect(rising.p1.y).toBeGreaterThan(1);
});

test("the opponent moves; the camera never loses the player, and the opponent only for a moment", async ({ page }) => {
	// Dummy mode 5: wander. Walking at it, the player pushes past it, and it gets behind them: the camera waits a
	// beat before swinging round (CHASE.delay), and swung round against something solid it comes in close and looks
	// down on the player, the opponent out of the picture for a moment. (Asking for both in view at every instant, as
	// this once did, failed one run in six or so on just that.)
	await page.keyboard.press("Digit5");
	const start = await state(page);
	const seen = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			const { x, z } = app.sim.fighters[1].pos;
			return { tick: app.sim.tick, mine: app.view.onScreen(app.sim, 0), theirs: app.view.onScreen(app.sim, 1), x, z };
		});
	let lostMine = 0;
	let away = 0;
	let longestAway = 0;
	let last = start.tick;
	let furthest = 0;
	await page.keyboard.down("KeyW");
	// (Every frame, not now and then: the player is never out of the picture at all.)
	for (let s = await seen(); s.tick < start.tick + 180; s = await seen()) {
		if (!s.mine) lostMine++;
		away = s.theirs ? 0 : away + (s.tick - last);
		longestAway = Math.max(longestAway, away);
		last = s.tick;
		furthest = Math.max(furthest, Math.hypot(s.x - start.p2.x, s.z - start.p2.z));
	}
	await page.keyboard.up("KeyW");
	// (The furthest it got, not where it ended up: wandering, it can be on its way back.)
	expect(furthest).toBeGreaterThan(0.5);
	expect(lostMine).toBe(0);
	// (Half a second at the most: the beat before it swings round, and a little.)
	expect(longestAway).toBeLessThanOrEqual(30);
});

test("replaying the match from the start reproduces it exactly", async ({ page }) => {
	await page.keyboard.down("KeyA");
	await waitTicks(page, 60);
	await page.keyboard.press("Space");
	await waitTicks(page, 60);
	await page.keyboard.up("KeyA");
	await page.evaluate(() => window.__fight?.app.replayFromStart());
	await expect.poll(async () => (await state(page)).replay).toBe("match");
});

async function closeIn(page: Page) {
	// (The camera sits behind player 1, so forward is toward the opponent.)
	await page.keyboard.down("KeyW");
	await expect
		.poll(async () => {
			const s = await state(page);
			return Math.hypot(s.p1.x - s.p2.x, s.p1.z - s.p2.z);
		})
		.toBeLessThan(1.7);
	await page.keyboard.up("KeyW");
	await waitTicks(page, 15);
}

test("a punch string hits the dummy and the HUD counts the combo", async ({ page }) => {
	await closeIn(page);
	await playString(page, "KeyJ", 4);
	await expect(page.locator(".hud-combo.p1")).toContainText("HITS");
	const hp = await page.evaluate(() => {
		const f = window.__fight?.app.sim.fighters[1];
		return f ? f.hp / f.def.maxHp : 1;
	});
	expect(hp).toBeLessThan(1);
});

test("a knockout shows K.O. and starts a new fight", async ({ page }) => {
	await closeIn(page);
	await page.evaluate(() => {
		const f = window.__fight?.app.sim.fighters[1];
		if (f) f.hp = 10;
	});
	// Frame by frame from the blow: what the HUD says, and how many damage numbers are up.
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const w = window as unknown as { after: { at: number; says: string[]; numbers: number }[] };
		w.after = [];
		let at = -1;
		app.eventListeners.push((events) => {
			if (events.some((e) => e.type === "ko")) at = 0;
		});
		app.onFrameListeners.push(() => {
			if (at < 0) return;
			at += app.frameDt;
			const says = [...document.querySelectorAll("#hud .show")].map((e) => e.textContent ?? "");
			w.after.push({ at, says, numbers: app.view.mess.numbers });
		});
	});
	await page.keyboard.press("KeyJ");
	await expect(page.locator(".hud-banner")).toHaveText("K.O.");
	// It has the picture to itself first: nothing is said for most of a second, and no number floats up over it.
	const after = await page.evaluate(
		() => (window as unknown as { after: { at: number; says: string[]; numbers: number }[] }).after,
	);
	const called = after.find((f) => f.says.length > 0);
	expect(called?.says).toEqual(["K.O."]);
	expect(called?.at).toBeGreaterThan(KO_CLEAR);
	expect(after.filter((f) => f.numbers > 0)).toEqual([]);
	// And after it, the next fight.
	await expect.poll(async () => (await state(page)).tick).toBeLessThan(60);
});

test("the AI opponent comes and fights", async ({ page }) => {
	await page.keyboard.press("Digit6");
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const w = window as unknown as { aiAttacks: number };
		w.aiAttacks = 0;
		app.eventListeners.push((events) => {
			// (Striking, grabbing, pouncing, or throwing something from the street: it may well open with a fuel drum.)
			for (const e of events) {
				const fighting = e.type === "attack" || e.type === "grab" || e.type === "pounce" || e.type === "propThrow";
				if (fighting && e.who === 1) w.aiAttacks++;
			}
		});
	});
	await waitTicks(page, 60 * 6);
	const attacks = await page.evaluate(() => (window as unknown as { aiAttacks: number }).aiAttacks);
	expect(attacks).toBeGreaterThan(0);
});

test("the title screen leads into a match of rounds", async ({ page }) => {
	await page.goto(TITLE);
	await page.waitForFunction(() => window.__fight?.ready === true);
	// The title, over a fight the AI is having with itself.
	await expect(page.locator("#menu").getByRole("heading", { name: /FIGHT/ })).toBeVisible();
	expect(await page.evaluate(() => window.__fight?.app.mode)).toBe("attract");
	await page.getByRole("button", { name: "Fight", exact: true }).click();
	// Choose Basalt (his card: with three heroes there's a row of whom to fight too), and an easy opponent.
	await page.locator("#menu button.hero", { hasText: "Basalt" }).click();
	await page.getByRole("button", { name: "easy" }).click();
	// What's called, and what the clock says as it is, frame by frame. (The first call is up for a second and a half:
	// asked for from here, on a slow machine it can have gone by the time it's read.)
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const w = window as unknown as { calls: string[] };
		w.calls = [];
		app.onFrameListeners.push(() => {
			if (app.mode !== "match") return;
			const banner = document.querySelector(".hud-banner.show")?.textContent;
			const call = `${banner} at ${document.querySelector(".hud-timer")?.textContent}`;
			if (banner && w.calls.at(-1) !== call) w.calls.push(call);
		});
	});
	await page.getByRole("button", { name: "Fight!" }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "match" && window.__fight.app.match?.phase === "intro");
	// Then they're let go, the clock runs, and the round's call was sounded.
	await page.waitForFunction(() => window.__fight?.app.match?.phase === "fight");
	const start = await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		return {
			player: app.sim.fighters[0].def.name,
			level: app.settings.difficulty,
			calls: (window as unknown as { calls: string[] }).calls.slice(0, 2),
			pips: [...document.querySelectorAll(".hud-pips")].map((e) => e.textContent),
		};
	});
	expect(start.player).toBe("Basalt");
	expect(start.level).toBe("easy");
	expect(start.calls).toEqual(["ROUND 1 at 90", "FIGHT! at 90"]);
	expect(start.pips).toEqual(["○○", "○○"]);
	await page.waitForFunction(() => Number(document.querySelector(".hud-timer")?.textContent) < 90);
	const heard = await page.evaluate(() => window.__fight?.sfx.played ?? {});
	expect(heard["sting:round"]).toBeGreaterThan(0);
	expect(heard["sting:fight"]).toBeGreaterThan(0);

	// Esc pauses, and the menu can take us back to the title.
	await page.keyboard.press("Escape");
	await expect(page.getByRole("heading", { name: "Paused" })).toBeVisible();
	expect(await page.evaluate(() => window.__fight?.app.settings.paused)).toBe(true);
	await page.getByRole("button", { name: "Quit to title" }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "attract");
	await expect(page.getByRole("button", { name: "Training" })).toBeVisible();
});

test("a knockout wins the round, and two rounds win the match", async ({ page }) => {
	test.setTimeout(180_000);
	await page.goto(TITLE);
	await page.waitForFunction(() => window.__fight?.ready === true);
	await page.getByRole("button", { name: "Fight", exact: true }).click();
	await page.getByRole("button", { name: "Fight!" }).click();
	for (const round of [1, 2]) {
		await page.waitForFunction(
			(n) => window.__fight?.app.match?.round === n && window.__fight.app.match.phase === "fight",
			round,
			{ timeout: 60_000 },
		);
		// Stand in for a won fight: the opponent is all but out and right in front of us, and we jab
		// (tapping: holding the button would charge the punch) until one lands. (However long that
		// takes: it parries, it hits back, it knocks us down the street. Our health is kept topped up.)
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
		await page.waitForFunction(() => window.__fight?.app.match?.phase !== "fight", undefined, { timeout: 60_000 });
	}
	// The result comes up, with both rounds to the player.
	await expect(page.getByRole("heading", { name: "YOU WIN" })).toBeVisible({ timeout: 60_000 });
	expect(await page.evaluate(() => window.__fight?.app.match?.wins)).toEqual([2, 0]);
	await expect(page.getByRole("button", { name: "Rematch" })).toBeVisible();
});

test("a new fight puts the city and both fighters back as new", async ({ page }) => {
	// Wreck a building, and knock the dummy out (so their body has gone limp).
	const wrecked = await page.evaluate(() => {
		const app = window.__fight?.app;
		const d = app?.sim.destruction;
		if (!app || !d) throw new Error("game not ready");
		for (let i = 0; i < d.count; i += 7) d.smash(d.def(i).center, { x: 0, y: 1, z: 1 }, 18, app.sim.rng);
		const them = app.sim.fighters[1];
		them.hp = 0;
		them.koed = true;
		return d.looseCount;
	});
	expect(wrecked).toBeGreaterThan(50);
	await waitTicks(page, 30);
	const during = await page.evaluate(() => {
		const view = window.__fight?.app.view;
		if (!view) throw new Error("game not ready");
		return { displaced: view.displacedChunks, heroes: view.fighters.map((f) => f.root.name) };
	});
	expect(during.displaced).toBeGreaterThan(50);

	await page.keyboard.press("KeyR");
	await expect.poll(async () => (await state(page)).tick).toBeLessThan(30);
	await waitTicks(page, 20);
	const after = await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const view = app.view;
		return {
			displaced: view.displacedChunks,
			loose: app.sim.destruction?.looseCount,
			heroes: view.fighters.map((f) => f.root.name),
			// How high each hero's chest is drawn: standing, not lying where the last fight left them.
			chests: view.fighters.map((f) => f.rig.worldPosition("chest", f.root.position.clone()).y),
			apart: Math.abs((view.fighters[0]?.root.position.x ?? 0) - (view.fighters[1]?.root.position.x ?? 0)),
		};
	});
	expect(after.loose).toBe(0);
	expect(after.displaced).toBe(0);
	expect(after.heroes).toEqual(during.heroes);
	for (const y of after.chests) expect(y).toBeGreaterThan(1);
	expect(after.apart).toBeGreaterThan(5);
});

test("the graphics setting can be changed, and is remembered", async ({ page }) => {
	await page.goto("/?look=comic");
	await page.waitForFunction(() => window.__fight?.ready === true);
	// The loading screen has gone, and the title is up.
	await expect(page.locator("#loading")).toHaveCount(0);
	expect(await page.evaluate(() => window.__fight?.app.settings.quality)).toBe("auto");
	await page.getByRole("button", { name: "Options" }).click();
	await expect(page.getByRole("button", { name: /Graphics: auto/ })).toBeVisible();
	await page.getByRole("button", { name: /Graphics/ }).click();
	await expect(page.getByRole("button", { name: "Graphics: low" })).toBeVisible();
	expect(await page.evaluate(() => window.__fight?.app.view.quality.name)).toBe("low");
	await page.getByRole("button", { name: /Graphics/ }).click();
	await page.getByRole("button", { name: /Graphics/ }).click();
	await expect(page.getByRole("button", { name: "Graphics: high" })).toBeVisible();
	expect(await page.evaluate(() => window.__fight?.app.view.quality.name)).toBe("high");
	// And whether anything's given up to keep the frames coming: turned off, it's the setting just as it is.
	await page.getByRole("button", { name: "Auto-optimise: on" }).click();
	await expect(page.getByRole("button", { name: "Auto-optimise: off" })).toBeFocused();
	expect(await page.evaluate(() => window.__fight?.app.view.saving)).toEqual({ share: 1, spare: false });
	// And the impact flashes, for anyone who wants none.
	await page.getByRole("button", { name: "Accessibility" }).click();
	await page.getByRole("button", { name: "Impact flashes: on" }).click();
	await expect(page.getByRole("button", { name: "Impact flashes: off" })).toBeFocused();
	await expect.poll(() => page.evaluate(() => window.__fight?.app.view.flashes)).toBe(false);
	// And how much blows shake the camera.
	await page.getByRole("button", { name: "Camera shake less" }).click();
	await expect(page.getByRole("button", { name: "Camera shake less" })).toBeFocused();
	await expect(page.getByRole("meter", { name: "Camera shake" })).toHaveAttribute("aria-valuenow", "90");
	await expect.poll(() => page.evaluate(() => window.__fight?.app.view.shake)).toBe(0.9);

	await page.reload();
	await page.waitForFunction(() => window.__fight?.ready === true);
	expect(await page.evaluate(() => window.__fight?.app.settings.quality)).toBe("high");
	expect(await page.evaluate(() => window.__fight?.app.view.quality.name)).toBe("high");
	expect(await page.evaluate(() => window.__fight?.app.settings.optimise)).toBe(false);
	expect(await page.evaluate(() => window.__fight?.app.settings.flashes)).toBe(false);
	expect(await page.evaluate(() => window.__fight?.app.settings.shake)).toBe(0.9);
});

test("the look can be changed, and is remembered", async ({ page }) => {
	// (The game is loaded four times here, twice in the gritty look, which is slow without a graphics card.)
	test.setTimeout(180_000);
	await page.goto("/");
	await page.waitForFunction(() => window.__fight?.ready === true);
	expect(await page.evaluate(() => window.__fight?.app.settings.look)).toBe("gritty");
	expect(await page.evaluate(() => document.body.classList.contains("look-plain"))).toBe(true);
	await page.getByRole("button", { name: "Options" }).click();
	// (A new look is a fresh start: the page loads again.)
	await page.getByRole("button", { name: /Look: gritty/ }).click();
	await page.waitForFunction(() => window.__fight?.ready === true && window.__fight.app.settings.look === "comic");
	expect(await page.evaluate(() => document.body.classList.contains("look-comic"))).toBe(true);
	await page.reload();
	await page.waitForFunction(() => window.__fight?.ready === true);
	expect(await page.evaluate(() => window.__fight?.app.settings.look)).toBe("comic");
	// And ?look= wins over what was chosen.
	await page.goto("/?look=gritty");
	await page.waitForFunction(() => window.__fight?.ready === true);
	expect(await page.evaluate(() => window.__fight?.app.settings.look)).toBe("gritty");
});

test("the gritty look loads cleanly and draws a fight, in the rain too", async ({ page }) => {
	// (Slow without a graphics card: see PLAY.)
	test.setTimeout(240_000);
	await page.goto("/?training&look=gritty&quality=high");
	await page.waitForFunction(() => window.__fight?.ready === true, undefined, { timeout: 90_000 });
	expect(await page.evaluate(() => window.__fight?.app.settings.look)).toBe("gritty");
	// The AI against itself for a moment: hits, blood, sparks, the grade.
	await page.keyboard.press("Digit6");
	await page.keyboard.press("Digit0");
	await waitTicks(page, 30);
	const s = await state(page);
	expect(s.onScreen).toBe(true);

	// On a wet night, held still: the street gives back the lamps and windows over it (see wetMirror.ts). The lower half
	// of the picture with that and without, and how unlike they are beside two of the same (which have only their grain).
	// (Stood in the street by the offices: left to themselves, the two of them may have gone indoors by now.)
	const programs = () => page.evaluate(() => window.__fight?.app.view.shaderPrograms ?? -1);
	const before = await programs();
	await page.evaluate(async () => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		app.settings.timeScale = 0;
		await app.trainAt(7);
	});
	// (And the same for the light in the haze round those lamps: see haze.ts.)
	const picture = async (mirrored: number, hazed = 1) => {
		await page.evaluate(
			([mirrored, hazed]) =>
				new Promise<void>((drawn) => {
					const app = window.__fight?.app;
					if (!app) throw new Error("game not ready");
					app.view.setLight("nightRain");
					const { grade } = app.view as unknown as { grade: Record<"mirrored" | "hazed", { value: number }> };
					grade.mirrored.value = mirrored;
					grade.hazed.value = hazed;
					let frames = 0;
					app.onFrameListeners.push(() => ++frames === 4 && drawn());
				}),
			[mirrored, hazed] as const,
		);
		return (await page.locator("canvas").first().screenshot()).toString("base64");
	};
	const shots = [await picture(1), await picture(1), await picture(0), await picture(1, 0)];
	const [same, without, clear] = await page.evaluate(async (pngs) => {
		const halves: Uint8ClampedArray[] = [];
		for (const png of pngs) {
			const img = new Image();
			img.src = `data:image/png;base64,${png}`;
			await img.decode();
			const g = new OffscreenCanvas(img.width, img.height).getContext("2d");
			if (!g) throw new Error("no canvas");
			g.drawImage(img, 0, 0);
			halves.push(g.getImageData(0, img.height >> 1, img.width, img.height >> 1).data);
		}
		const [a, b, c, d] = halves as [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray];
		const unlike = (p: Uint8ClampedArray, q: Uint8ClampedArray) =>
			p.reduce((sum, v, i) => sum + Math.abs(v - (q[i] as number)), 0) / p.length;
		return [unlike(a, b), unlike(a, c), unlike(a, d)] as [number, number, number];
	}, shots);
	expect(without, `grain alone: ${same}`).toBeGreaterThan(same * 1.5);
	expect(clear, `grain alone: ${same}`).toBeGreaterThan(same * 1.2);
	expect(await programs()).toBe(before);
});

test("a fight pauses when its tab is hidden", async ({ page }) => {
	await waitTicks(page, 10);
	await page.evaluate(() => {
		Object.defineProperty(document, "hidden", { value: true, configurable: true });
		document.dispatchEvent(new Event("visibilitychange"));
	});
	await expect(page.getByRole("heading", { name: "Paused" })).toBeVisible();
	expect(await page.evaluate(() => window.__fight?.app.settings.paused)).toBe(true);
	const tick = (await state(page)).tick;
	await page.waitForTimeout(400);
	expect((await state(page)).tick).toBe(tick);
	await page.evaluate(() => {
		Object.defineProperty(document, "hidden", { value: false, configurable: true });
		document.dispatchEvent(new Event("visibilitychange"));
	});
	await page.getByRole("button", { name: "Resume" }).click();
	await waitTicks(page, 5);
});

for (const look of ["gritty", "comic"]) {
	test(`no shaders are built once the fight is on (${look} look)`, async ({ page }) => {
		// (A city in ruins is slow going without a graphics card, which is how these tests run; the gritty look slowest.)
		if (look === "gritty") test.setTimeout(240_000);
		// Every byte of a mesh handed to the graphics card is counted, too (by WebGL 2: the other way has no such call).
		await page.addInitScript(() => {
			const gl = WebGL2RenderingContext.prototype;
			const send = gl.bufferSubData as (...a: unknown[]) => void;
			const w = window as unknown as { sent: number };
			w.sent = 0;
			gl.bufferSubData = function (this: WebGL2RenderingContext, ...a: unknown[]) {
				const data = a[2] as ArrayBufferView & { BYTES_PER_ELEMENT?: number };
				w.sent += a[4] ? (a[4] as number) * (data.BYTES_PER_ELEMENT ?? 1) : data.byteLength;
				send.apply(this, a);
			} as typeof gl.bufferSubData;
		});
		await page.goto(`/?training&webgl&quality=high&look=${look}`);
		await page.waitForFunction(() => window.__fight?.ready === true);
		await page.keyboard.press("Digit1");
		const programs = () => page.evaluate(() => window.__fight?.app.view.shaderPrograms ?? -1);
		const before = await programs();
		expect(before).toBeGreaterThan(10);
		// The AI against itself, with a wall smashed and a car wrecked: hits, blocks, launches, debris, smoke.
		await page.keyboard.press("Digit6");
		await page.keyboard.press("Digit0");
		await page.evaluate(() => {
			const app = window.__fight?.app;
			const d = app?.sim.destruction;
			if (!app || !d) throw new Error("game not ready");
			// (Thirty-odd holes, spread through every building.)
			const every = Math.ceil(d.count / 31);
			for (let i = 0; i < d.count; i += every) d.smash(d.def(i).center, { x: 0, y: 1, z: 1 }, 18, app.sim.rng);
			// Every kind of prop broken at once: cars burn and blow up, hydrants spray, the rest fly apart.
			const props = app.sim.props;
			if (!props) throw new Error("no props");
			const done = new Set<string>();
			for (let i = 0; i < props.count; i++) {
				const p = props.position(i);
				const far = app.sim.fighters.every((f) => Math.hypot(f.pos.x - p.x, f.pos.z - p.z) > 9);
				if (done.has(props.kind(i)) || !far) continue;
				done.add(props.kind(i));
				props.hit(i, p, { x: 0, y: 0, z: 0 }, 9999);
			}
			// And a knockout: the colour gone out of the whole picture, and coming back.
			app.view.impact.landed({ victim: 1, weight: 1, move: "ko", ko: true });
			// Late in a fight, as hot as it gets (and kept so): a blow lights the ground and has dust and stones off it.
			app.heat.level = 1;
			app.heat.update = () => {};
			app.view.heat = 1;
			const [a, b] = app.sim.fighters;
			app.view.handleWorld(
				[
					{
						type: "hit",
						tick: app.sim.tick,
						attacker: 0,
						victim: 1,
						move: "hook",
						damage: 50,
						counter: false,
						launch: false,
						combo: 1,
						comboDamage: 50,
						point: { x: (a.pos.x + b.pos.x) / 2, y: b.pos.y + 1.2, z: (a.pos.z + b.pos.z) / 2 },
						strength: 0.8,
						ender: false,
					},
				],
				app.sim,
			);
		});
		// (The comic look has no light of its own for it: dust.)
		expect(await page.evaluate(() => window.__fight?.app.view.mess.flares)).toBe(look === "gritty" ? 1 : 0);
		await page.evaluate(() => {
			const w = window as unknown as { sent: number; frames: number };
			w.sent = 0;
			w.frames = 0;
			window.__fight?.app.onFrameListeners.push(() => w.frames++);
		});
		await waitTicks(page, 60 * 6);
		expect(await page.evaluate(() => window.__fight?.app.view.impact.moments ?? 0)).toBeGreaterThan(0);
		expect(await programs()).toBe(before);
		// Only what's changed is sent: the walls, their bars and the ground were once sent whole every frame, 16 MB.
		const sent = await page.evaluate(() => {
			const w = window as unknown as { sent: number; frames: number };
			return { frames: w.frames, each: w.sent / w.frames / 1e6 };
		});
		expect(sent.frames).toBeGreaterThan(5);
		expect(sent.each).toBeGreaterThan(0);
		expect(sent.each).toBeLessThan(4);
	});

	test(`nor is one built when the graphics setting changes as it goes on (${look} look)`, async ({ page }) => {
		// (Left on auto it changes by itself, on the very machines a stall is worst on.)
		if (look === "gritty") test.setTimeout(240_000);
		await page.goto(`/?training&quality=high&look=${look}`);
		await page.waitForFunction(() => window.__fight?.ready === true);
		const programs = () => page.evaluate(() => window.__fight?.app.view.shaderPrograms ?? -1);
		const before = await programs();
		expect(before).toBeGreaterThan(10);
		await page.keyboard.press("Digit6");
		await page.keyboard.press("Digit0");
		for (const setting of ["auto", "low", "medium", "high"]) {
			await waitTicks(page, 10);
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "Options" }).press("Enter");
			await page.getByRole("button", { name: /Graphics/ }).press("Enter");
			await expect(page.getByRole("button", { name: `Graphics: ${setting}` })).toBeVisible();
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "Resume" }).press("Enter");
			await waitTicks(page, 10);
			expect(await programs(), setting).toBe(before);
		}
		// Nor for anything that's given up while the frames are slow to come (Auto-optimise), a step at a time, and back.
		// (On a screen of a pixel a pixel: at the tests' half of that, high draws no more than low, and there's none to give.)
		const across = () => page.evaluate(() => window.__fight?.app.view.renderer.domElement.width ?? 0);
		await page.evaluate(() => {
			Object.defineProperty(window, "devicePixelRatio", { value: 1, configurable: true });
			const view = window.__fight?.app.view;
			view?.setQuality(view.quality);
		});
		const all = await across();
		for (const [share, spare] of [
			[1, true],
			[0.8, true],
			[1, false],
		] as const) {
			await page.evaluate(
				([share, spare]) => {
					const view = window.__fight?.app.view;
					if (!view) throw new Error("game not ready");
					view.saving = { share, spare };
				},
				[share, spare] as const,
			);
			await waitTicks(page, 4);
			expect(await across()).toBe(Math.floor(all * share));
			expect(await programs(), `${share} of its pixels`).toBe(before);
		}
	});
}

test("a wrecked car burns, blows up, and the street runs from it", async ({ page }) => {
	await waitTicks(page, 10);
	expect(await page.evaluate(() => window.__fight?.app.view.crowdMoods.walk ?? 0)).toBeGreaterThan(5);
	await page.evaluate(() => {
		const app = window.__fight?.app;
		const props = app?.sim.props;
		if (!app || !props) throw new Error("game not ready");
		const w = window as unknown as { booms: number };
		w.booms = 0;
		app.eventListeners.push((events) => {
			for (const e of events) if (e.type === "explosion") w.booms++;
		});
		// The first car, parked on the east street: finish it off.
		props.hit(0, props.position(0), { x: 0, y: 0, z: 0 }, 9999);
	});
	expect(await page.evaluate(() => window.__fight?.app.sim.props?.burning(0))).toBe(true);
	await expect.poll(() => page.evaluate(() => (window as unknown as { booms: number }).booms)).toBe(1);
	const after = await page.evaluate(() => {
		const f = window.__fight;
		if (!f) throw new Error("game not ready");
		return { moods: f.app.view.crowdMoods, heard: f.sfx.played, exploded: f.app.sim.props?.exploded(0) };
	});
	expect(after.exploded).toBe(true);
	// People near it are down or flying; others are down on a knee from it, or running.
	const { flee = 0, fright = 0, fly = 0, down = 0, dead = 0 } = after.moods;
	expect(flee + fright + fly + down + dead).toBeGreaterThan(0);
	expect(after.heard.explosion ?? 0).toBeGreaterThan(0);
});

test("hits draw blood and leave wounds, hard landings dig craters, and a new fight is clean", async ({ page }) => {
	await closeIn(page);
	const mess = () =>
		page.evaluate(() => {
			const view = window.__fight?.app.view;
			if (!view) throw new Error("game not ready");
			return view.mess;
		});
	expect({ ...(await mess()), banners: 0 }).toEqual(CLEAN);
	// A few jabs: each one that lands spills blood and marks them.
	for (let i = 0; i < 4; i++) {
		await page.keyboard.press("KeyJ", { delay: 40 });
		await waitTicks(page, 22);
	}
	await waitTicks(page, 60);
	const bloodied = await mess();
	expect(bloodied.stains).toBeGreaterThan(2);
	expect(bloodied.wounds[1]).toBeGreaterThan(0);
	expect(bloodied.wounds[0]).toBe(0);
	// A blast beside them: the ground is dug where it went off.
	await page.evaluate(() => {
		const app = window.__fight?.app;
		const props = app?.sim.props;
		if (!app || !props) throw new Error("game not ready");
		for (let i = 0; i < props.count; i++) {
			if (props.kind(i) !== "barrel") continue;
			props.hit(i, props.position(i), { x: 0, y: 0, z: 0 }, 9999);
			break;
		}
	});
	await waitTicks(page, 40);
	const dug = await mess();
	expect(dug.craters).toBeGreaterThan(0);
	expect(dug.deepest).toBeLessThan(-0.2);
	// The stains are still there (they last the whole fight)...
	expect(dug.stains).toBeGreaterThanOrEqual(bloodied.stains);
	// ...and a new fight starts clean and flat.
	await page.keyboard.press("KeyR");
	await expect.poll(async () => (await state(page)).tick).toBeLessThan(30);
	await waitTicks(page, 5);
	expect({ ...(await mess()), banners: 0 }).toEqual(CLEAN);
});

test("the camera stays behind the player, and pushing forward goes at the opponent", async ({ page }) => {
	const view = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			const [a, b] = app.sim.fighters;
			const cam = app.view.camera.position;
			return {
				chase: app.view.fightCamera.chase,
				toPlayer: Math.hypot(cam.x - a.pos.x, cam.z - a.pos.z),
				toOpponent: Math.hypot(cam.x - b.pos.x, cam.z - b.pos.z),
				apart: Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z),
			};
		});
	await waitTicks(page, 30);
	const before = await view();
	expect(before.chase).toBe(true);
	expect(before.toPlayer).toBeLessThan(before.toOpponent);
	// Forward is toward them, wherever they are.
	await page.keyboard.down("KeyW");
	await waitTicks(page, 40);
	await page.keyboard.up("KeyW");
	const after = await view();
	expect(after.apart).toBeLessThan(before.apart - 2);
	expect(after.toPlayer).toBeLessThan(after.toOpponent);
	expect((await state(page)).onScreen).toBe(true);
	// The side-on view is still there for the asking (and is how two people play each other).
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (app) app.settings.camera = "side";
	});
	await waitTicks(page, 5);
	expect((await view()).chase).toBe(false);
});

test("a super hurl sends them through the city to the far wall, cracks it, and leaves them dazed", async ({ page }) => {
	// (Across the city, up again and a new fight: some 25 seconds on the software renderer with nothing else running,
	// so the default 30 was lost to anything else the machine was doing.)
	// In training the meter is always full.
	await expect(page.locator(".hud-side.p1 .hud-super")).toHaveClass(/full/);
	await closeIn(page);
	const read = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			const [a, b] = app.sim.fighters;
			return {
				mine: a.action.kind,
				theirs: b.action.kind,
				x: b.pos.x,
				z: b.pos.z,
				hp: b.hp / b.def.maxHp,
				half: app.sim.arena.halfSize,
				mess: app.view.mess,
				slowed: app.slow.beats,
				displaced: app.view.displacedChunks,
			};
		});
	// Grab, and once they're held, Space.
	await page.keyboard.press("KeyI", { delay: 40 });
	await expect.poll(async () => (await read()).mine).toBe("hold");
	await page.keyboard.press("Space", { delay: 40 });
	await expect.poll(async () => (await read()).mine).toBe("superHurl");
	await expect(page.locator(".hud-callout")).toContainText("SUPER HURL");
	// They end up against one of the boundary walls, a long way off.
	await expect
		.poll(async () => {
			const s = await read();
			return Math.max(Math.abs(s.x), Math.abs(s.z)) > s.half - 1;
		})
		.toBe(true);
	await waitTicks(page, 20);
	const hit = await read();
	expect(hit.mess.wallDents).toBeGreaterThan(0);
	expect(hit.mess.debris).toBeGreaterThan(10);
	// (It always costs the let-go and the wall at the end, 3 units, at the 60% of damage a fight's blows do: 7% of
	// Basalt's health. What it goes through on the way adds more, but that's where it happens to go: once, it was
	// 9.9% in all, and under the 10% once asked for here.)
	expect(hit.hp).toBeLessThan(0.94);
	// The blow that mattered slowed time for a beat.
	expect(hit.slowed).toBeGreaterThan(0);
	// Up again, they're dazed.
	await expect.poll(async () => (await read()).theirs).toBe("stunned");
	// And a new fight starts with the wall whole.
	await page.keyboard.press("KeyR");
	await expect.poll(async () => (await state(page)).tick).toBeLessThan(30);
	await waitTicks(page, 5);
	const fresh = await read();
	expect(fresh.mess.wallDents).toBe(0);
	expect(fresh.mess.debris).toBe(0);
	expect(fresh.displaced).toBe(0);
});

test("people gather to watch the fight, hold banners up, and lean out of windows", async ({ page }) => {
	test.setTimeout(150_000);
	const crowd = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			const people = app?.sim.crowd?.people;
			if (!app || !people) throw new Error("game not ready");
			const [a, b] = app.sim.fighters;
			const mid = { x: (a.pos.x + b.pos.x) / 2, z: (a.pos.z + b.pos.z) / 2 };
			const watching = people.filter((p) => p.mood === "watch");
			return {
				watching: watching.length,
				nearest: Math.min(...watching.map((p) => Math.hypot(p.x - mid.x, p.z - mid.z)), 99),
				atWindows: people.filter((p) => p.mood === "peep").length,
				leaning: people.filter((p) => p.mood === "peep" && p.lean > 0.9).length,
				banners: app.view.mess.banners,
				sides: new Set(people.filter((p) => p.banner > 0.9).map((p) => p.fan)).size,
			};
		});
	const start = await crowd();
	expect(start.atWindows).toBe(12);
	// A good many are there from the start, with their banners up.
	expect(start.watching).toBeGreaterThan(8);
	expect(start.banners).toBeGreaterThan(4);
	// (Speeded up: those at the windows take a while to notice.)
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (app) app.settings.timeScale = 4;
	});
	await expect.poll(async () => (await crowd()).watching, { timeout: 45_000 }).toBeGreaterThan(8);
	await expect.poll(async () => (await crowd()).banners, { timeout: 45_000 }).toBeGreaterThan(2);
	await expect.poll(async () => (await crowd()).leaning, { timeout: 45_000 }).toBeGreaterThan(6);
	const gathered = await crowd();
	// Round the fight, not on top of it.
	expect(gathered.nearest).toBeGreaterThan(3);
	expect(gathered.nearest).toBeLessThan(13);
});

test("holding Shift with a direction sprints, and the run-up builds", async ({ page }) => {
	const read = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			const f = app.sim.fighters[0];
			return { speed: Math.hypot(f.vel.x, f.vel.z), sprint: f.sprint, own: f.def.runSpeed, action: f.action.kind };
		});
	await waitTicks(page, 10);
	// Sideways across the plaza (toward the opponent would end in a strike's reach too soon).
	await page.keyboard.down("KeyD");
	await page.keyboard.down("ShiftLeft");
	await expect.poll(async () => (await read()).sprint).toBeGreaterThan(25);
	const running = await read();
	expect(running.action).toBe("free");
	// (Well over their own pace, once clear of whatever bench or bin was in the way.)
	await expect.poll(async () => (await read()).speed, { intervals: [50] }).toBeGreaterThan(running.own * 1.3);
	// Letting go of Shift: back to their own pace, and the run-up goes.
	await page.keyboard.up("ShiftLeft");
	await expect.poll(async () => (await read()).sprint).toBe(0);
	expect((await read()).speed).toBeLessThan(running.own * 1.1);
	await page.keyboard.up("KeyD");
});

test("Shift tapped at the opponent dashes in, and a punch lands at the end of it", async ({ page }) => {
	await waitTicks(page, 10);
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const seen: string[] = [];
		(window as unknown as { seen: string[] }).seen = seen;
		app.eventListeners.push((events) => {
			for (const e of events) {
				if (e.type === "dash") seen.push(`dash:${e.who} from ${e.far > 5 ? "far" : "near"}`);
				if (e.type === "hit") seen.push(`hit:${e.attacker}`);
			}
		});
	});
	const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
	// W is toward them (the camera looks past the player at them).
	await page.keyboard.down("KeyW");
	await page.keyboard.press("ShiftLeft", { delay: 30 });
	await expect.poll(seen).toContain("dash:0 from far");
	await page.keyboard.up("KeyW");
	// (At a few frames a second the dash is all but over in one: pressed on the way or at the end of it, it lands.)
	await page.keyboard.press("KeyJ", { delay: 30 });
	await expect.poll(seen).toContain("hit:0");
});

test("knocked flying, Shift gets you out of it and back on your feet", async ({ page }) => {
	await waitTicks(page, 10);
	// The dummy beside the player, with an uppercut on its way; and a note of what comes of it.
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const seen: string[] = [];
		(window as unknown as { seen: string[] }).seen = seen;
		app.eventListeners.push((events) => {
			for (const e of events) seen.push(e.type === "recover" ? `${e.type}:${e.who}` : e.type);
		});
		const [me, them] = app.sim.fighters;
		them.pos.x = me.pos.x + 1.1;
		them.pos.z = me.pos.z;
		them.facing = -Math.PI / 2;
		them.action = {
			kind: "attack",
			frame: 0,
			duration: 33,
			move: "uppercut",
			connected: false,
			hits: 0,
			parryOk: false,
		};
	});
	const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen);
	await expect.poll(seen).toContain("hit");
	// Mashed, as anyone would: no stomp comes of it.
	for (let i = 0; i < 6; i++) await page.keyboard.press("ShiftLeft", { delay: 30 });
	await expect.poll(seen).toContain("recover:0");
	expect(await seen()).not.toContain("knockdown");
	expect(await seen()).not.toContain("stomp");
	await expect.poll(async () => (await state(page)).p1.grounded).toBe(true);
});

test("a building behind the player is never cut open: the camera goes round to where there's room", async ({
	page,
}) => {
	const look = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			const city = (
				app?.view as unknown as {
					city: { buildings: { cut: Float32Array }[]; clearTo(a: object, b: object): number } | null;
				}
			)?.city;
			if (!app || !city) throw new Error("game not ready");
			const [a, b] = app.sim.fighters;
			const cam = app.view.camera.position;
			const chest = { x: a.pos.x, y: a.pos.y + 1.2, z: a.pos.z };
			let cut = 0;
			for (const building of city.buildings) for (const c of building.cut) if (c > 0) cut++;
			return {
				cut,
				displaced: app.view.displacedChunks,
				// Nothing stands between the camera and the player.
				clear: city.clearTo(chest, { x: cam.x, y: cam.y, z: cam.z }),
				toPlayer: Math.hypot(cam.x - a.pos.x, cam.z - a.pos.z),
				// How far round from straight behind the player the camera is (the opponent is at −x of them).
				behind: Math.atan2(cam.z - a.pos.z, cam.x - a.pos.x),
				inApartments: cam.x > 14.5 && cam.x < 23.5 && cam.z > -24 && cam.z < -14,
				onScreen: app.view.fightersOnScreen(app.sim),
				apart: Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z),
			};
		});
	await waitTicks(page, 10);
	// The player with their back a pace from the apartments' wall, the opponent out in the street in front.
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const [a, b] = app.sim.fighters;
		a.pos.x = 13.6;
		a.pos.z = -19;
		b.pos.x = 8;
		b.pos.z = -19;
	});
	await waitTicks(page, 150);
	const s = await look();
	expect(s.cut).toBe(0);
	expect(s.displaced).toBe(0);
	expect(s.inApartments).toBe(false);
	expect(s.clear).toBe(1);
	// It has gone well round to one side of them, and kept its distance.
	expect(Math.abs(s.behind)).toBeGreaterThan(0.7);
	expect(s.toPlayer).toBeGreaterThan(4);
	expect(s.onScreen).toBe(true);
});

test("a bystander thrown dies where they land, in a pool of blood, until the next fight", async ({ page }) => {
	const read = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			const one = app.sim.crowd?.people[0];
			const view = app.view as unknown as { crowdView: { isLimp(i: number): boolean } };
			return {
				mine: app.sim.fighters[0].action.kind,
				moods: app.view.crowdMoods,
				dead: app.sim.crowd?.dead ?? 0,
				stains: app.view.mess.stains,
				// The one who gets picked up: in a fist, how high their feet are, and whether they're drawn limp.
				gripped: one?.mood === "held" && one.gripped,
				feet: (one?.y ?? 0) - app.sim.fighters[0].pos.y,
				limp: view.crowdView.isLimp(0),
			};
		});
	await waitTicks(page, 10);
	// Someone lying at the player's feet, to be picked up.
	await page.evaluate(() => {
		const app = window.__fight?.app;
		const one = app?.sim.crowd?.people[0];
		if (!app || !one) throw new Error("game not ready");
		const f = app.sim.fighters[0];
		one.x = f.pos.x - 0.7;
		one.z = f.pos.z;
		one.y = 0;
		one.mood = "down";
		one.left = 60;
	});
	expect((await read()).dead).toBe(0);
	await page.keyboard.press("KeyI", { delay: 40 });
	await expect.poll(async () => (await read()).mine).toBe("carry");
	// Held up by the neck: feet off the ground, hanging limp from the fist.
	const held = await read();
	expect(held.gripped).toBe(true);
	expect(held.feet).toBeGreaterThan(0.1);
	expect(held.feet).toBeLessThan(0.9);
	expect(held.limp).toBe(true);
	await page.keyboard.press("KeyJ", { delay: 40 });
	await expect.poll(async () => (await read()).dead).toBe(1);
	const after = await read();
	expect(after.moods.dead).toBe(1);
	expect(after.stains).toBeGreaterThan(5);
	expect(after.limp).toBe(true);
	// They stay there...
	await waitTicks(page, 240);
	expect((await read()).dead).toBe(1);
	// ...until a new fight, which starts with everybody alive and the street clean.
	await page.keyboard.press("KeyR");
	await expect.poll(async () => (await state(page)).tick).toBeLessThan(30);
	await waitTicks(page, 5);
	const fresh = await read();
	expect(fresh.dead).toBe(0);
	expect(fresh.stains).toBe(0);
	expect(fresh.limp).toBe(false);
});

test("cinematic mode: the AIs fight a match that's made to last", async ({ page }) => {
	await page.goto(TITLE);
	await page.waitForFunction(() => window.__fight?.ready === true);
	// (The fight behind the title is watched from behind one of its fighters, as every fight is now.)
	expect(await page.evaluate(() => window.__fight?.app.view.fightCamera.chase)).toBe(true);
	await page.getByRole("button", { name: "Cinematic mode" }).click();
	await page.waitForFunction(
		() => window.__fight?.app.mode === "cinematic" && window.__fight.app.match?.phase === "fight",
	);
	const read = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			return {
				rules: app.sim.rules,
				tick: app.sim.tick,
				chase: app.view.fightCamera.chase,
				hp: app.sim.fighters.map((f) => f.hp / f.def.maxHp),
				koed: app.sim.fighters.some((f) => f.koed),
				labels: [...document.querySelectorAll(".hud-side .hud-who")].map((e) => e.textContent),
				timer: Number(document.querySelector(".hud-timer")?.textContent),
			};
		});
	const start = await read();
	// Every blow does a share of its damage, and nobody can be knocked out in the first half minute.
	expect(start.rules.damageScale).toBeLessThan(0.5);
	expect(start.rules.noKoBefore).toBeGreaterThanOrEqual(30 * 60);
	expect(start.chase).toBe(true);
	expect(start.timer).toBeGreaterThan(100);
	expect(start.labels).toEqual(["AI", "AI"]);
	// Nobody is playing: keys do nothing, and the two of them get on with it.
	await page.keyboard.down("KeyW");
	await expect.poll(async () => Math.min(...(await read()).hp), { timeout: 60_000 }).toBeLessThan(0.97);
	await page.keyboard.up("KeyW");
	const later = await read();
	if (later.tick < later.rules.noKoBefore) expect(later.koed).toBe(false);
	// Esc pauses it, and the menu leads back to the title.
	await page.keyboard.press("Escape");
	await expect(page.getByRole("button", { name: "Quit to title" })).toBeVisible();
	await page.getByRole("button", { name: "Quit to title" }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "attract");
});

test("tearing through cuts a car in two and goes through a building's wall", async ({ page }) => {
	const read = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			const props = app?.sim.props;
			if (!app || !props) throw new Error("game not ready");
			const f = app.sim.fighters[0];
			const view = app.view as unknown as {
				props: { meshes: { car?: { isCut: boolean; root: { visible: boolean } } }[] };
			};
			// The part cut off the first car is a prop of its own, drawn by a car model of its own.
			let other = -1;
			for (let i = 0; i < props.count; i++) if (props.cutFrom(i) === 0 && props.present(i)) other = i;
			const a = props.position(0);
			const b = other >= 0 ? props.position(other) : a;
			const drawn = [0, other].map((i) => view.props.meshes[i]?.car);
			return {
				x: f.pos.x,
				z: f.pos.z,
				action: f.action.kind,
				sliced: props.sliced(0),
				burning: props.burning(0),
				// How far apart the two halves of the first car are, whether each is drawn as its own side of the
				// cut, and whether they're solid yet.
				apart: Math.hypot(a.x - b.x, a.z - b.z),
				drawnCut: drawn.filter((car) => car?.isCut && car.root.visible).length,
				cut: props.cutOf(0),
				inTheWay: other >= 0 && !props.parted(0) && !props.parted(other),
				broken: app.view.displacedChunks,
			};
		});
	/**
	 * A tear from (x, z) along x, `way` 1 or −1: put there facing that way with U pressed, all before the page's next
	 * frame. (They turn back to their opponent, so on a slow machine a key pressed after that came too late.)
	 */
	const tear = (x: number, z: number, way: number) =>
		page.evaluate(
			([px, pz, to]) => {
				const app = window.__fight?.app;
				if (!app) throw new Error("game not ready");
				const [a, b] = app.sim.fighters;
				a.pos.x = px;
				a.pos.z = pz;
				a.facing = (to * Math.PI) / 2;
				a.tearRest = 0;
				// (The opponent well out of the way.)
				b.pos.x = 0;
				b.pos.z = 12;
				for (const type of ["keydown", "keyup"]) window.dispatchEvent(new KeyboardEvent(type, { code: "KeyU" }));
			},
			[x, z, way] as const,
		);
	await waitTicks(page, 10);
	// Beside the first car (parked at 12.5, −5.5); and through it.
	expect((await read()).apart).toBe(0);
	expect((await read()).drawnCut).toBe(0);
	await tear(9.5, -5.5, 1);
	await expect.poll(async () => (await read()).sliced).toBe(true);
	await expect(page.locator(".hud-callout")).toContainText(/SLICED|TEAR/);
	await waitTicks(page, 90);
	const cut = await read();
	expect(cut.x).toBeGreaterThan(13.5);
	expect(cut.apart).toBeGreaterThan(0.8);
	expect(cut.drawnCut).toBe(2);
	// Across it, as the dash went: the cut is square to the car's length.
	expect(Math.abs(cut.cut?.z ?? 0)).toBeGreaterThan(0.95);
	// Two wrecks, both in the way again now they're clear of them.
	expect(cut.inTheWay).toBe(true);
	expect(cut.burning).toBe(false);
	// And into the corner shop through its east wall (at x = −14), leaving a hole.
	await tear(-11.5, -19, -1);
	await expect.poll(async () => (await read()).x).toBeLessThan(-15);
	const inside = await read();
	expect(inside.broken).toBeGreaterThan(3);
	expect(Math.abs(inside.z + 19)).toBeLessThan(1);
});

test("N claps: the shockwave hurls the opponent, and the big moves show their rest on the HUD", async ({ page }) => {
	const read = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			const [a, b] = app.sim.fighters;
			return {
				x: b.pos.x,
				z: b.pos.z,
				hp: b.hp,
				clapRest: a.clapRest - app.sim.tick,
				tearRest: a.tearRest - app.sim.tick,
				programs: app.view.shaderPrograms,
			};
		});
	await waitTicks(page, 10);
	// The dummy four metres in front: in reach of a clap barely held, which breaks little.
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		const [a, b] = app.sim.fighters;
		b.pos.x = a.pos.x + 4;
		b.pos.z = a.pos.z;
	});
	await waitTicks(page, 5);
	const mine = (id: string) => page.locator(`.hud-side.p1 .hud-power.${id}`);
	// Four icons a side: the player's with their keys, all ready (in training the super meter is always full).
	for (const id of ["tear", "clap", "burst", "hurl"]) await expect(mine(id)).toHaveClass(/ready/);
	await expect(mine("clap").locator("kbd")).toHaveText("N");
	await expect(mine("clap").locator("kbd")).toBeVisible();
	await expect(page.locator(".hud-side.p2 .hud-power:not(.slow)")).toHaveCount(4);
	await expect(page.locator(".hud-side.p2 .hud-power.clap kbd")).toBeHidden();

	// Held: it gathers. Let go: the wave goes out, and the dummy is hurt and hurled.
	const before = await read();
	await page.keyboard.down("KeyN");
	await expect(mine("clap")).toHaveClass(/doing/);
	await waitTicks(page, 14);
	await page.keyboard.up("KeyN");
	await expect.poll(async () => (await read()).hp).toBeLessThan(before.hp);
	// Now it rests: the icon says so, with the seconds left, and N does nothing.
	await expect(mine("clap")).toHaveClass(/resting/);
	await expect(mine("clap").locator(".hud-power-n")).toHaveText(/^[1-6]$/);
	await waitTicks(page, 60);
	const after = await read();
	expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(1.5);
	expect(after.clapRest).toBeGreaterThan(60);
	const hp = after.hp;
	/** The super meter as it is in a match, with this much in it. */
	const meter = (left: number) =>
		page.evaluate((left) => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			app.sim.rules.freeSuper = false;
			app.sim.fighters[0].super = left;
		}, left);
	await meter(0);
	await page.keyboard.press("KeyN", { delay: 40 });
	await waitTicks(page, 40);
	expect((await read()).hp).toBe(hp);
	expect((await read()).clapRest).toBeLessThan(after.clapRest);
	// With a part of the super meter to pay for it, it can be had again at once: its icon says so, and it is.
	await meter(0.5);
	await expect(mine("clap")).toHaveClass(/pays/);
	const resting = (await read()).clapRest;
	await page.keyboard.press("KeyN", { delay: 40 });
	await expect.poll(async () => (await read()).clapRest).toBeGreaterThan(resting);
	expect(await page.evaluate(() => window.__fight?.app.sim.fighters[0].super)).toBeLessThan(0.3);
	// Nothing was built to draw it.
	expect((await read()).programs).toBe(before.programs);
	// The tear rests on its own, and its icon shows that too.
	await expect(mine("tear")).toHaveClass(/ready/);
	await page.keyboard.press("KeyU", { delay: 40 });
	await expect.poll(async () => (await read()).tearRest).toBeGreaterThan(0);
	await expect(mine("tear")).toHaveClass(/doing|resting/);
});

test("movies: the Movies menu lists the scenes, and one plays to its script with the director's camera", async ({
	page,
}) => {
	await page.goto(TITLE);
	await page.waitForFunction(() => window.__fight?.ready === true);
	await page.getByRole("button", { name: "Movies" }).click();
	await expect(page.locator("#menu")).toContainText("Street Justice");
	await expect(page.locator("#menu")).toContainText("Dust and Thunder");
	await expect(page.locator("#menu")).toContainText("Ash and Gold");
	await expect(page.locator("#menu")).toContainText("Last One Standing");
	await page.getByRole("button", { name: "Watch" }).first().click();
	await page.waitForFunction(() => window.__fight?.app.mode === "movie" && window.__fight.app.movie !== null);
	const read = () =>
		page.evaluate(() => {
			const app = window.__fight?.app;
			if (!app?.movie) throw new Error("no movie");
			return {
				tick: app.sim.tick,
				beat: app.movie.play.beat,
				directing: app.view.directing,
				shot: app.view.director.shot?.kind ?? null,
				noKo: app.sim.rules.noKoBefore,
				frame: !(document.querySelector(".movie-frame") as HTMLElement | null)?.hidden,
				hud: document.getElementById("hud")?.classList.contains("movie"),
			};
		});
	// (Its frame goes up with the first picture drawn of it, a moment after it starts.)
	await expect.poll(async () => (await read()).frame).toBe(true);
	const start = await read();
	expect(start.directing).toBe(true);
	expect(start.hud).toBe(true);
	// The script's first beat is shot as it says, and nobody can be knocked out before its finish.
	expect(start.noKo).toBeGreaterThan(1e9);
	await expect.poll(async () => (await read()).shot).toBe("establishing");
	// It goes on to the next beats.
	await expect.poll(async () => (await read()).beat, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);
	// Esc pauses it, and the menu can start it again from the top.
	await page.keyboard.press("Escape");
	await expect(page.getByRole("button", { name: "Watch from the start" })).toBeVisible();
	await page.getByRole("button", { name: "Quit to title" }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "attract");
	expect(await page.evaluate(() => window.__fight?.app.view.directing)).toBe(false);
});
