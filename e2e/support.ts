import type { Page } from "@playwright/test";

/**
 * Play a string on one key: pressed, and pressed again on the very frame each of player 1's blows lands, up to `times`
 * in all. So it's a string however slowly the page runs: a press sent from here, after hearing that a blow has
 * landed, comes a frame or two late, which without a graphics card is long enough to lose it.
 */
export async function playString(page: Page, code: string, times: number): Promise<void> {
	await page.evaluate(
		([key, most]) => {
			const app = window.__fight?.app;
			if (!app) throw new Error("game not ready");
			let left = most - 1;
			app.eventListeners.push((events) => {
				if (left <= 0 || !events.some((e) => e.type === "hit" && e.attacker === 0)) return;
				left--;
				for (const type of ["keydown", "keyup"]) window.dispatchEvent(new KeyboardEvent(type, { code: key }));
			});
		},
		[code, times] as const,
	);
	await page.keyboard.press(code, { delay: 40 });
}

/** What a test has to hand, as `window.lab`, once it runs the page's frames itself (see `byHand`). */
export interface Frames {
	/** Run so many frames, each a tick long; or till something's so (it stops the test if it never is). */
	frames: (n: number) => Promise<void>;
	till: (what: string, so: () => boolean, most?: number) => Promise<void>;
	/** Press a key. */
	key: (code: string) => Promise<void>;
	/** Press a button of the menu's, by what it does. */
	pick: (what: string, arg?: string) => Promise<void>;
	/** What there is to be read in this part of the page: its words, a space between one element's and the next's. */
	words: (el: Element) => string;
}

/**
 * From here on the test runs the page's frames itself, one by one, with nothing drawn: for what's all in the page, not
 * in the picture. A whole round goes by in seconds that way, however slow the computer is. (`posed`: with everybody
 * posed and the camera going along with them all the same, for what goes by where that is.)
 */
export async function byHand(page: Page, posed = false): Promise<void> {
	await page.waitForFunction(() => window.__fight?.ready === true);
	await page.evaluate((posed) => {
		const app = window.__fight?.app;
		if (!app) throw new Error("game not ready");
		app.view.renderer.setAnimationLoop(null);
		const render = app.view.render.bind(app.view);
		app.view.render = (sim, alpha, dt, realDt) => {
			if (posed) render(sim, alpha, dt, realDt, false, false, false);
		};
		// (Always from the same time, and a later one than any page has been up for. How long a frame was goes by it to the
		// last bit, and by the clock on the wall a round's first blow was now and then allowed a tick later: another fight.)
		let now = 1_000_000;
		const lab: Frames = {
			frames: async (n) => {
				for (let i = 0; i < n; i++) {
					while (app.busy) await new Promise((r) => setTimeout(r, 10));
					now += 1000 / 60;
					app.frame(now);
				}
			},
			till: async (what, so, most = 60 * 60) => {
				for (let i = 0; !so(); i++) {
					if (i > most) throw new Error(`never came to ${what}`);
					await lab.frames(1);
				}
			},
			key: async (code) => {
				for (const type of ["keydown", "keyup"]) window.dispatchEvent(new KeyboardEvent(type, { code }));
				await lab.frames(2);
			},
			pick: async (what, arg) => {
				const all = [...document.querySelectorAll<HTMLButtonElement>(`#menu button[data-do="${what}"]`)];
				const b = all.find((x) => arg === undefined || x.dataset.arg === arg);
				if (!b) throw new Error(`no ${what} on ${document.getElementById("menu")?.dataset.screen}`);
				b.click();
				await lab.frames(1);
			},
			words: (el) => {
				const words: string[] = [];
				const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
				while (texts.nextNode())
					if (texts.currentNode.parentElement?.checkVisibility()) words.push(texts.currentNode.textContent ?? "");
				return words.join(" ");
			},
		};
		const w = window as unknown as { lab?: object };
		w.lab = Object.assign(w.lab ?? {}, lab);
	}, posed);
}
