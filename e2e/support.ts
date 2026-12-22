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
