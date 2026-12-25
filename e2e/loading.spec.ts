import { expect, type Page, test } from "@playwright/test";

/** With E2E_BUILD set, these run against the built game, whose paintings are kept (see src/paint/studio.ts). */
const BUILT = Boolean(process.env.E2E_BUILD);

/** Open the game, and say where each of the pictures it's painted with came from. */
async function opened(page: Page, url: string) {
	await page.goto(url);
	await page.waitForFunction(() => window.__fight?.ready === true);
	return page.evaluate(() => {
		const by = window.__fight?.paintedBy;
		if (!by) throw new Error("game not ready");
		return { ahead: by.ahead.length, kept: by.kept.length, here: by.here };
	});
}

// (And how many of the shaders three.js writes, at the most, come out as one it had: with every shadow written its own
// way, material by material, and every building's walls theirs, it was some 290. See `shortShadows` and `Alike`.)
for (const [look, pictures, again] of [
	["comic", 4, 40],
	["gritty", 34, 55],
] as const) {
	test(`the ${look} look is painted away from the page, and not again on the next visit`, async ({ page, context }) => {
		// (The gritty one is slow to draw here, and it's opened twice.)
		test.setTimeout(240_000);
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		const url = `/?look=${look}&seed=1`;
		expect(await opened(page, url)).toEqual({ ahead: pictures, kept: 0, here: [] });
		const written = await page.evaluate(() => window.__fight?.app.view.shadersWritten);
		expect(written?.again).toBeLessThan(again);
		if (!BUILT) return;
		// (They're written down once they've all been handed over. Looked for in the browser's own database.)
		await page.waitForFunction(
			async (n) => {
				const db = await new Promise<IDBDatabase>((ok, no) => {
					const asked = indexedDB.open("fight.paintings");
					asked.onsuccess = () => ok(asked.result);
					asked.onerror = () => no(asked.error);
				});
				const count = await new Promise<number>((ok, no) => {
					const asked = db.transaction("paintings").objectStore("paintings").count();
					asked.onsuccess = () => ok(asked.result);
					asked.onerror = () => no(asked.error);
				});
				db.close();
				return count === n;
			},
			pictures,
			{ polling: 500 },
		);
		await page.close();
		const next = await context.newPage();
		next.on("pageerror", (e) => errors.push(e.message));
		expect(await opened(next, url)).toEqual({ ahead: 0, kept: pictures, here: [] });
		expect(errors).toEqual([]);
	});
}

for (const look of ["comic", "gritty"]) {
	test(`so is what an opponent wears, once they're to be fought, and it builds no shader (${look} look)`, async ({
		page,
	}) => {
		test.setTimeout(240_000);
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await opened(page, `/?training&quality=high&look=${look}&seed=1`);
		const programs = () => page.evaluate(() => window.__fight?.app.view.shaderPrograms ?? -1);
		const before = await programs();
		expect(before).toBeGreaterThan(10);
		// (One on each hero's body.)
		const three = ["magpie", "clamp", "heron"];
		for (const id of three) {
			await page.evaluate((id) => window.__fight?.app.startMatch(0, "normal", id), id);
			await page.waitForFunction(() => (window.__fight?.app.sim.tick ?? 0) > 20);
			expect(await page.evaluate(() => window.__fight?.app.view.fighters[1]?.look.gear?.name)).toBe(id);
			expect(await programs(), id).toBe(before);
		}
		const { soon, here } = await page.evaluate(() => window.__fight?.paintedBy ?? { soon: [], here: ["nothing"] });
		expect(soon).toEqual(three.map((id) => `gear ${id}`));
		expect(here).toEqual([]);
		expect(errors).toEqual([]);
	});
}

test("with no workers, or with ones that never start, the game paints for itself", async ({ page }) => {
	await page.addInitScript(() => {
		// (A worker whose script can't be had: it says so, once.)
		window.Worker = class extends EventTarget {
			onerror: (() => void) | null = null;
			constructor() {
				super();
				setTimeout(() => this.onerror?.(), 50);
			}
			postMessage() {}
			terminate() {}
		} as unknown as typeof Worker;
	});
	const { ahead, here } = await opened(page, "/?look=comic&seed=1");
	expect(ahead).toBe(0);
	expect(here.sort()).toEqual(["walls brick", "walls concrete", "walls glass", "walls stucco"]);
});
