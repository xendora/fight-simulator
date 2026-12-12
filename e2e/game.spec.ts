import { expect, type Page, test } from "@playwright/test";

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
const CLEAN = { drops: 0, stains: 0, craters: 0, deepest: 0, wallDents: 0, debris: 0, banners: 0, wounds: [0, 0] };

async function waitTicks(page: Page, ticks: number) {
	const start = (await state(page)).tick;
	await expect.poll(async () => (await state(page)).tick, { timeout: 20_000 }).toBeGreaterThanOrEqual(start + ticks);
}

test.beforeEach(async ({ page }) => {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error") errors.push(m.text());
	});
	await page.goto("/?training");
	await page.waitForFunction(() => window.__fight?.ready === true);
	// Most tests drive player 1 against a still opponent: the standing dummy.
	await page.keyboard.press("Digit1");
	test.info().attach("errors", { body: JSON.stringify(errors) });
	expect(errors).toEqual([]);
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

test("the opponent moves and both stay in view while fighting", async ({ page }) => {
	// Dummy mode 5: wander.
	await page.keyboard.press("Digit5");
	const start = await state(page);
	let alwaysOnScreen = true;
	await page.keyboard.down("KeyW");
	for (let i = 0; i < 6; i++) {
		await waitTicks(page, 30);
		alwaysOnScreen &&= (await state(page)).onScreen;
	}
	await page.keyboard.up("KeyW");
	const end = await state(page);
	expect(Math.hypot(end.p2.x - start.p2.x, end.p2.z - start.p2.z)).toBeGreaterThan(0.5);
	expect(alwaysOnScreen).toBe(true);
});

test("replaying the match from the start reproduces it exactly", async ({ page }) => {
	await page.keyboard.down("KeyA");
	await waitTicks(page, 60);
	await page.keyboard.press("Space");
	await waitTicks(page, 60);
	await page.keyboard.up("KeyA");
	await page.evaluate(() => window.__fight?.app.replayFromStart());
	await expect.poll(async () => (await state(page)).replay, { timeout: 30_000 }).toBe("match");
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
	for (let i = 0; i < 4; i++) {
		await page.keyboard.press("KeyJ");
		await waitTicks(page, 8);
	}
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
	await page.keyboard.press("KeyJ");
	await expect(page.locator(".hud-banner")).toHaveText("K.O.");
	await expect.poll(async () => (await state(page)).tick, { timeout: 15_000 }).toBeLessThan(60);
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
	test.setTimeout(120_000);
	await page.goto("/");
	await page.waitForFunction(() => window.__fight?.ready === true);
	// The title, over a fight the AI is having with itself.
	await expect(page.locator("#menu").getByRole("heading", { name: /FIGHT/ })).toBeVisible();
	expect(await page.evaluate(() => window.__fight?.app.mode)).toBe("attract");
	await page.getByRole("button", { name: "Fight", exact: true }).click();
	// Choose Basalt, and an easy opponent.
	await page.getByRole("button", { name: /Basalt/ }).click();
	await page.getByRole("button", { name: "easy" }).click();
	await page.getByRole("button", { name: "Fight!" }).click();
	await page.waitForFunction(() => window.__fight?.app.mode === "match" && window.__fight.app.match?.phase === "intro");
	// (The round's fight is loaded a moment after the match begins.)
	await page.waitForFunction(() => document.querySelector(".hud-timer")?.textContent === "90");
	const start = await page.evaluate(() => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		return {
			player: app.sim.fighters[0].def.name,
			level: app.settings.difficulty,
			timer: document.querySelector(".hud-timer")?.textContent,
			banner: document.querySelector(".hud-banner")?.textContent,
			pips: [...document.querySelectorAll(".hud-pips")].map((e) => e.textContent),
		};
	});
	expect(start.player).toBe("Basalt");
	expect(start.level).toBe("easy");
	expect(start.timer).toBe("90");
	expect(start.banner).toBe("ROUND 1");
	expect(start.pips).toEqual(["○○", "○○"]);
	// Then they're let go, the clock runs, and the round's call was sounded.
	await page.waitForFunction(() => window.__fight?.app.match?.phase === "fight", undefined, { timeout: 15_000 });
	await page.waitForFunction(() => Number(document.querySelector(".hud-timer")?.textContent) < 90, undefined, {
		timeout: 15_000,
	});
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
	await page.goto("/");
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
		// (tapping: holding the button would charge the punch) until one lands.
		for (let i = 0; i < 60; i++) {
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
	await expect.poll(async () => (await state(page)).tick, { timeout: 15_000 }).toBeLessThan(30);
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
	await page.goto("/");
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

	await page.reload();
	await page.waitForFunction(() => window.__fight?.ready === true);
	expect(await page.evaluate(() => window.__fight?.app.settings.quality)).toBe("high");
	expect(await page.evaluate(() => window.__fight?.app.view.quality.name)).toBe("high");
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

test("no shaders are built once the fight is on", async ({ page }) => {
	// (With the graphics setting fixed: left on auto it may step down on a slow machine, which
	// rebuilds the lit materials once, on purpose.)
	await page.goto("/?training&quality=high");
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
		for (let i = 0; i < d.count; i += 40) d.smash(d.def(i).center, { x: 0, y: 1, z: 1 }, 18, app.sim.rng);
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
	});
	await waitTicks(page, 60 * 6);
	expect(await programs()).toBe(before);
});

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
	await expect
		.poll(() => page.evaluate(() => (window as unknown as { booms: number }).booms), { timeout: 15_000 })
		.toBe(1);
	const after = await page.evaluate(() => {
		const f = window.__fight;
		if (!f) throw new Error("game not ready");
		return { moods: f.app.view.crowdMoods, heard: f.sfx.played, exploded: f.app.sim.props?.exploded(0) };
	});
	expect(after.exploded).toBe(true);
	// People near it are down or flying; others are running.
	expect((after.moods.flee ?? 0) + (after.moods.fly ?? 0) + (after.moods.down ?? 0)).toBeGreaterThan(0);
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
	await expect.poll(async () => (await state(page)).tick, { timeout: 15_000 }).toBeLessThan(30);
	await waitTicks(page, 5);
	expect(await mess()).toEqual(CLEAN);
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
	// The side-on view is still there for the asking (and is what the title screen's fight uses).
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (app) app.settings.camera = "side";
	});
	await waitTicks(page, 5);
	expect((await view()).chase).toBe(false);
});

test("a super hurl sends them through the city to the far wall, cracks it, and leaves them dazed", async ({ page }) => {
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
				slowed: app.slowBeats,
				displaced: app.view.displacedChunks,
			};
		});
	// Grab, and once they're held, Space.
	await page.keyboard.press("KeyI", { delay: 40 });
	await expect.poll(async () => (await read()).mine, { timeout: 10_000 }).toBe("hold");
	await page.keyboard.press("Space", { delay: 40 });
	await expect.poll(async () => (await read()).mine, { timeout: 10_000 }).toBe("superHurl");
	await expect(page.locator(".hud-callout")).toContainText("SUPER HURL");
	// They end up against one of the boundary walls, a long way off.
	await expect
		.poll(
			async () => {
				const s = await read();
				return Math.max(Math.abs(s.x), Math.abs(s.z)) > s.half - 1;
			},
			{ timeout: 20_000 },
		)
		.toBe(true);
	await waitTicks(page, 20);
	const hit = await read();
	expect(hit.mess.wallDents).toBeGreaterThan(0);
	expect(hit.mess.debris).toBeGreaterThan(10);
	expect(hit.hp).toBeLessThan(0.9);
	// The blow that mattered slowed time for a beat.
	expect(hit.slowed).toBeGreaterThan(0);
	// Up again, they're dazed.
	await expect.poll(async () => (await read()).theirs, { timeout: 20_000 }).toBe("stunned");
	// And a new fight starts with the wall whole.
	await page.keyboard.press("KeyR");
	await expect.poll(async () => (await state(page)).tick, { timeout: 15_000 }).toBeLessThan(30);
	await waitTicks(page, 5);
	const fresh = await read();
	expect(fresh.mess.wallDents).toBe(0);
	expect(fresh.mess.debris).toBe(0);
	expect(fresh.displaced).toBe(0);
});

test("people gather to watch the fight, hold banners up, and lean out of windows", async ({ page }) => {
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
	// (Speeded up: a crowd takes a while to gather.)
	await page.evaluate(() => {
		const app = window.__fight?.app;
		if (app) app.settings.timeScale = 4;
	});
	await expect.poll(async () => (await crowd()).watching, { timeout: 30_000 }).toBeGreaterThan(8);
	await expect.poll(async () => (await crowd()).banners, { timeout: 30_000 }).toBeGreaterThan(2);
	await expect.poll(async () => (await crowd()).leaning, { timeout: 30_000 }).toBeGreaterThan(6);
	const gathered = await crowd();
	// Round the fight, not on top of it.
	expect(gathered.nearest).toBeGreaterThan(3);
	expect(gathered.nearest).toBeLessThan(13);
});
