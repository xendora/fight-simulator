import type { Page } from "@playwright/test";
import { CAUSES, type CauseId } from "../src/content/coach";
import { heroes } from "../src/content/fighters";
import { LESSONS } from "../src/content/lessons";
import { OUTLINES } from "../src/content/outlines";
import { SITUATIONS } from "../src/content/situations";
import { trialsFor } from "../src/progress/trial";
import { unfought } from "../tests/support/fights";
import { expect, test } from "./support";

/**
 * Accessibility: everything under it works in the middle of a fight, from the pause menu, without the page being
 * loaded again, and is there on the next visit. And what the menus tell somebody who has them read out.
 */

type Handle = NonNullable<Window["__fight"]>;

async function load(page: Page, query: string) {
	await page.goto(`/?quality=low${query}`);
	await page.waitForFunction(() => window.__fight?.ready === true);
}

/** Pause, and on to Accessibility. */
async function open(page: Page) {
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Options" }).click();
	await page.getByRole("button", { name: "Accessibility" }).click();
	await expect(page.getByRole("dialog", { name: "Accessibility" })).toBeVisible();
}

test("every setting under Accessibility works in the middle of a fight, and is kept", async ({ page }) => {
	await load(page, "&look=comic&training");
	await page.evaluate(() => Object.assign(window, { samePage: true }));
	const me = () => page.evaluate(() => (window.__fight as Handle).app.sim.fighters[0].action.kind);
	const tick = () => page.evaluate(() => (window.__fight as Handle).app.sim.tick);
	const icon = page.locator(".hud-side.p1 .hud-power").first();
	const high = () => icon.evaluate((el) => el.getBoundingClientRect().height);
	const was = await high();

	// How big the words and bars are: over the fight, and the menu it's set on (as in a smaller window, with room to spare).
	await open(page);
	const bigger = page.getByRole("button", { name: "Text size bigger" });
	await expect(bigger).toBeFocused();
	for (let i = 0; i < 5; i++) await bigger.click();
	await expect(page.getByRole("meter", { name: "Text size" })).toHaveAttribute("aria-valuenow", "150");
	expect((await high()) / was).toBeCloseTo(1.5, 1);
	const panel = await page.locator(".menu-panel").boundingBox();
	expect(panel?.x).toBeGreaterThanOrEqual(0);
	expect((panel?.x ?? 0) + (panel?.width ?? 0)).toBeLessThanOrEqual(1280);
	expect((panel?.y ?? 0) + (panel?.height ?? 0)).toBeLessThanOrEqual(720);

	// The rest, a press each.
	for (const [from, to] of [
		["Block: hold it", "Block: a tap keeps it up"],
		["Run: hold Dodge", "Run: tap Dodge twice"],
		["Outlines: off", `Outlines: ${OUTLINES.names[0]} you, ${OUTLINES.names[1]} them`],
	] as const) {
		await page.getByRole("button", { name: from }).click();
		await expect(page.getByRole("button", { name: to })).toBeFocused();
	}
	for (const screen of ["Options", "Paused"]) {
		await page.keyboard.press("Escape");
		await expect(page.getByRole("dialog", { name: screen })).toBeVisible();
	}
	await page.keyboard.press("Escape");

	// A tap, and the guard's up till the next one.
	await page.keyboard.press("KeyL");
	await expect.poll(me).toBe("guard");
	const from = await tick();
	await expect.poll(tick).toBeGreaterThan(from + 60);
	expect(await me()).toBe("guard");
	await page.keyboard.press("KeyL");
	await expect.poll(me).toBe("free");

	// And on the next visit.
	expect(await page.evaluate(() => "samePage" in window)).toBe(true);
	await page.reload();
	await page.waitForFunction(() => window.__fight?.ready === true);
	expect(
		await page.evaluate(() => {
			const { size, tapBlock, tapRun, outlines } = (window.__fight as Handle).app.settings;
			return { size, tapBlock, tapRun, outlines };
		}),
	).toEqual({ size: 1, tapBlock: true, tapRun: true, outlines: true });
	expect((await high()) / was).toBeCloseTo(1.5, 1);
});

for (const look of ["gritty", "comic"] as const)
	test(`every lesson's panel is all on the screen, and every trial's, however big the words (${look} look)`, async ({
		page,
	}) => {
		await load(page, `&look=${look}`);
		// What each of them says, as it's written for it (with no fight built for any).
		const panels = await page.evaluate(
			async ({ lessons, drills, cause, trials, tape }) => {
				const { app } = window.__fight as Handle;
				app.view.renderer.setAnimationLoop(null);
				app.restart = async () => true;
				let now = performance.now();
				const written: { panel: string; name: string; html: string }[] = [];
				const write = (panel: string, name: string) => {
					now += 1000 / 60;
					app.frame(now);
					written.push({ panel, name, html: document.querySelector(panel)?.innerHTML ?? "" });
				};
				await app.startLesson();
				app.settings.paused = true;
				const all = [...lessons, ...drills];
				Object.assign(app.lesson ?? {}, { lessons: all });
				for (const [step, lesson] of all.entries()) {
					Object.assign(app.lesson ?? {}, { step });
					app.drill = step < lessons.length ? null : { cause, kind: "match", daily: null };
					write(".hud-lesson", lesson.title);
				}
				for (const path of trials) {
					await app.startTrial(path);
					write(".hud-trial", path.inputs);
				}
				// (And what's along the foot of a fight that's watched again.)
				await app.watch(tape as never);
				write(".hud-watch", "a fight watched again");
				return written;
			},
			{
				lessons: [...LESSONS, ...SITUATIONS],
				drills: Object.values(CAUSES).map((c) => c.drill),
				cause: Object.keys(CAUSES)[0] as CauseId,
				trials: heroes().flatMap((h) => trialsFor(h.moveset)),
				tape: unfought(4),
			},
		);
		expect(new Set(panels.map((p) => p.html)).size).toBeGreaterThan(40);
		for (const size of [0, 1])
			for (const [width, height] of [
				[1280, 720],
				[1366, 657],
				[844, 390],
				[640, 360],
			] as const) {
				await page.setViewportSize({ width, height });
				const cut = await page.evaluate(
					({ panels, size }) => {
						const { app } = window.__fight as Handle;
						app.settings.size = size;
						app.frame(performance.now() + 60_000);
						return panels.flatMap(({ panel, name, html }) => {
							const el = document.querySelector<HTMLElement>(panel);
							if (!el) return [`no ${panel}`];
							el.hidden = false;
							el.innerHTML = html;
							const { left, right, top, bottom } = el.getBoundingClientRect();
							el.hidden = true;
							const fits = left >= 0 && right <= innerWidth && top >= 0 && bottom <= innerHeight;
							return fits ? [] : [`${name}: ${Math.round(bottom - innerHeight)} px too far down`];
						});
					},
					{ panels, size },
				);
				expect(cut, `${width} × ${height}, the words at ${size}`).toEqual([]);
			}
	});

for (const look of ["gritty", "comic"] as const)
	test(`a line round each of them in their side's colour, with nothing built for it (${look} look)`, async ({
		page,
	}) => {
		await load(page, `&look=${look}&training`);
		const seen = await page.evaluate(
			async (colours) => {
				const { app } = window.__fight as Handle;
				const { renderer } = app.view;
				renderer.setAnimationLoop(null);
				let now = performance.now();
				// (As three.js's own loop starts a frame: what's behind the gritty look's grade is only drawn again in a new one.)
				const { nodeFrame } = (renderer as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes;
				const frames = (n: number) => {
					for (let i = 0; i < n; i++) {
						now += 1000 / 60;
						nodeFrame.update();
						app.frame(now);
					}
				};
				const picture = () => {
					frames(2);
					const { width, height } = renderer.domElement;
					const copy = new OffscreenCanvas(width, height).getContext("2d");
					if (!copy) throw new Error("no 2D canvas");
					copy.drawImage(renderer.domElement, 0, 0);
					return copy.getImageData(0, 0, width, height).data;
				};
				/**
				 * How many pixels have changed between two pictures, and how many of those to each of the two colours (whichever
				 * of its channels is the most and the least of them, by a good deal: the look has its own say of the rest).
				 */
				const changed = (from: Uint8ClampedArray, to: Uint8ClampedArray) => {
					const of = colours.map((c) => {
						const parts = [(c >> 16) & 255, (c >> 8) & 255, c & 255];
						return { most: parts.indexOf(Math.max(...parts)), least: parts.indexOf(Math.min(...parts)), n: 0 };
					});
					let all = 0;
					for (let i = 0; i < to.length; i += 4) {
						const at = (d: Uint8ClampedArray, k: number) => d[i + k] ?? 0;
						if (Math.max(...[0, 1, 2].map((k) => Math.abs(at(to, k) - at(from, k)))) < 40) continue;
						all++;
						for (const c of of) if (at(to, c.most) - at(to, c.least) > 80) c.n++;
					}
					return { all, of: of.map((c) => c.n) };
				};
				// The two of them a couple of metres apart, seen past the player's shoulder, and held there.
				frames(30);
				app.settings.timeScale = 0;
				const off = picture();
				const programs = app.view.shaderPrograms;
				app.settings.outlines = true;
				const on = picture();
				const built = app.view.shaderPrograms - programs;
				app.settings.outlines = false;
				return { built, on: changed(off, on), again: changed(off, picture()) };
			},
			[...OUTLINES.colours],
		);
		const what = JSON.stringify(seen);
		for (const i of [0, 1] as const) expect(seen.on.of[i], `${OUTLINES.names[i]}: ${what}`).toBeGreaterThan(200);
		// (Next to nothing else has changed: a dark edge round the line. And with them off again, they're gone: what's left
		// is whatever goes by the clock on the wall.)
		expect(seen.on.all, what).toBeLessThan(3 * ((seen.on.of[0] ?? 0) + (seen.on.of[1] ?? 0)));
		expect(seen.again.all, what).toBeLessThan(seen.on.all / 10);
		for (const n of seen.again.of) expect(n, what).toBeLessThan(20);
		expect(seen.built).toBe(0);
	});

test("the menus say which button is on, what screen it is, and what a button did", async ({ page }) => {
	await load(page, "&look=comic");
	await page.evaluate(() => (window.__fight as Handle).app.view.renderer.setAnimationLoop(null));
	const said = page.locator("#menu-said");
	await page.getByRole("button", { name: "Fight", exact: true }).click();
	await page
		.getByRole("button", { name: /^Basalt/ })
		.first()
		.click();
	await expect(page.getByRole("button", { name: /^Basalt/, pressed: true })).toHaveCount(1);
	await expect(page.getByRole("button", { name: /^Kestrel/, pressed: false }).first()).toBeVisible();
	await page.keyboard.press("Escape");
	await page.getByRole("button", { name: "Controls" }).click();
	await expect(page.getByRole("dialog", { name: "Controls" })).toBeVisible();
	await page.getByRole("button", { name: "Change keys" }).click();
	await expect(said).toHaveText("");
	await page.getByRole("button", { name: "Usual keys" }).click();
	await expect(said).toHaveText("The usual keys again.");
	await page.keyboard.press("Escape");
	await expect(said).toHaveText("");
});
