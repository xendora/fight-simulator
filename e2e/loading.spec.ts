import { expect, type Page, test } from "@playwright/test";
import { suitById } from "../src/content/suits";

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
	test(`so is what an opponent wears, and what's on an earned suit, once they're to be fought in, and neither builds a shader (${look} look)`, async ({
		page,
	}) => {
		test.setTimeout(240_000);
		const errors: string[] = [];
		page.on("pageerror", (e) => errors.push(e.message));
		await opened(page, `/?training&quality=high&look=${look}&seed=1`);
		const programs = () => page.evaluate(() => window.__fight?.app.view.shaderPrograms ?? -1);
		const before = await programs();
		expect(before).toBeGreaterThan(10);
		// (An opponent on each hero's body, and each hero in one of theirs: what they've to be mastered for.)
		const three = [
			["magpie", 0, "kestrel-halo"],
			["clamp", 1, "basalt-monolith"],
			["heron", 2, "vesper-nocturne"],
		] as const;
		const wanted: string[] = [];
		for (const [id, hero, worn] of three) {
			const suit = suitById(worn);
			await page.evaluate(
				({ id, hero, name, worn }) => {
					const { app, keeper } = window.__fight ?? {};
					if (!app || !keeper) throw new Error("game not ready");
					// (Really theirs: a fight begun has them in what the player's record says they've earned and put on.)
					keeper.profile.mastery[name] = 1e6;
					if (!keeper.wear(worn)) throw new Error(`${worn} isn't theirs`);
					return app.startMatch(hero, "normal", id);
				},
				{ id, hero, name: suit?.hero ?? "", worn },
			);
			await page.waitForFunction(() => (window.__fight?.app.sim.tick ?? 0) > 20);
			const on = await page.evaluate(() => {
				const { fighters } = window.__fight?.app.view ?? { fighters: [] };
				return [fighters[0]?.look.suit?.pattern, fighters[1]?.look.gear?.name];
			});
			expect(on).toEqual([suit?.make?.pattern, id]);
			expect(await programs(), `${worn} and ${id}`).toBe(before);
			wanted.push(`pattern ${suit?.make?.pattern}`, `gear ${id}`);
		}
		const { soon, here } = await page.evaluate(() => window.__fight?.paintedBy ?? { soon: [], here: ["nothing"] });
		expect([...soon].sort()).toEqual(wanted.sort());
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
