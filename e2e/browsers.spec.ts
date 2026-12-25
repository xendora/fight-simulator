import type { Page } from "@playwright/test";
import { expect, test } from "./support";

/**
 * The game in the browsers players have. Every other test here runs in Chrome's engine without WebGPU, which there is
 * none of on a computer with no graphics card, so that the game falls back on WebGL 2. These run in Chrome on WebGPU,
 * which the game tries first and most players have, in Firefox and in Safari's engine: that it loads, that it draws a
 * fight, and that it starts another. `npm run test:browsers`, with playwright.browsers.config.ts.
 */

type Handle = NonNullable<Window["__fight"]>;

async function load(page: Page, query: string) {
	await page.goto(`/?quality=low&${query}`);
	await page.waitForFunction(() => window.__fight?.ready === true, undefined, { timeout: 200_000 });
	const backend = await page.evaluate(() => {
		const { renderer } = (window.__fight as Handle).app.view;
		return (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? "WebGPU" : "WebGL 2";
	});
	// (Chrome is given WebGPU here, and has to be playing on it. Anywhere else it's whichever there is.)
	if (test.info().project.name === "webgpu") expect(backend).toBe("WebGPU");
}

/** The fight goes on for this many ticks more, and the game hasn't stopped (as it does with its graphics taken away). */
async function goesOn(page: Page, ticks: number) {
	const tick = await page.evaluate(() => (window.__fight as Handle).app.sim.tick);
	await page.waitForFunction((t) => (window.__fight?.app.sim.tick ?? 0) >= t, tick + ticks, { timeout: 120_000 });
	await expect(page.locator("#error")).toBeHidden();
}

/**
 * What's on the canvas, with everything held still: how many colours there are to it (a shader that has come to nothing
 * leaves few), and how unlike it is without the two of them in it, round each at the chest and over all of it (of 255: a
 * body that isn't drawn makes no difference). It's read off the canvas straight after a frame: with no graphics card, a
 * screenshot of a WebGPU one is blank.
 */
async function drawn(page: Page) {
	return page.evaluate(async () => {
		const { app } = window.__fight as Handle;
		const { view } = app;
		const canvas = document.querySelector("canvas") as HTMLCanvasElement;
		const small = Object.assign(document.createElement("canvas"), { width: 480, height: 270 });
		const g = small.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
		/** What a frame has just put on the canvas. */
		const read = async (): Promise<Uint8ClampedArray> => {
			const gpu = view.renderer.backend as unknown as { isWebGPUBackend?: boolean; device: GPUDevice };
			if (!gpu.isWebGPUBackend) g.drawImage(canvas, 0, 0, small.width, small.height);
			else {
				const { device } = gpu;
				const texture = (canvas.getContext("webgpu") as GPUCanvasContext).getCurrentTexture();
				const { width, height } = texture;
				const bytesPerRow = Math.ceil((width * 4) / 256) * 256;
				const buffer = device.createBuffer({ size: bytesPerRow * height, usage: 1 | 8 }); // (To be read, and written to.)
				const copy = device.createCommandEncoder();
				copy.copyTextureToBuffer({ texture }, { buffer, bytesPerRow }, [width, height]);
				device.queue.submit([copy.finish()]);
				await buffer.mapAsync(1); // (To be read.)
				const bytes = new Uint8Array(buffer.getMappedRange());
				const whole = new ImageData(width, height);
				for (let y = 0; y < height; y++)
					whole.data.set(bytes.subarray(y * bytesPerRow, y * bytesPerRow + width * 4), y * width * 4);
				buffer.destroy();
				g.drawImage(await createImageBitmap(whole), 0, 0, small.width, small.height);
			}
			return g.getImageData(0, 0, small.width, small.height).data;
		};
		const shot = () =>
			new Promise<Uint8ClampedArray>((done, no) => {
				let frames = 0;
				app.onFrameListeners.push(() => ++frames === 2 && read().then(done, no));
			});
		/** How far apart two pictures are, so far to every side of here (each way, 0 to 1), by whichever colour's furthest. */
		const apart = (a: Uint8ClampedArray, b: Uint8ClampedArray, { x, y } = { x: 0.5, y: 0.5 }, half = 0.5) => {
			let [sum, n] = [0, 0];
			for (let row = 0; row < small.height; row++)
				for (let col = 0; col < small.width; col++) {
					if (Math.abs(col / small.width - x) > half || Math.abs(row / small.height - y) > half) continue;
					const i = (row * small.width + col) * 4;
					const by = (k: number) => Math.abs((a[i + k] ?? 0) - (b[i + k] ?? 0));
					sum += Math.max(by(0), by(1), by(2));
					n++;
				}
			return sum / Math.max(1, n);
		};
		// (The fight stops there and then; the camera goes on till it has got to where it was going.)
		app.settings.timeScale = 0;
		let together = await shot();
		let moves = Number.POSITIVE_INFINITY;
		for (let n = 0; n < 40 && moves > 3; n++) {
			const next = await shot();
			moves = apart(together, next);
			together = next;
		}
		const them = view.fighters.map((f) => f.root);
		for (const root of them) root.visible = false;
		const without = await shot();
		for (const root of them) root.visible = true;
		app.settings.timeScale = 1;
		const colours = new Set<number>();
		for (let i = 0; i < together.length; i += 4)
			colours.add(((together[i] ?? 0) >> 4) * 256 + ((together[i + 1] ?? 0) >> 4) * 16 + ((together[i + 2] ?? 0) >> 4));
		return {
			colours: colours.size,
			moves,
			each: app.sim.fighters.map(({ pos }) =>
				apart(together, without, view.toScreen({ x: pos.x, y: pos.y + 1.2, z: pos.z }), 0.02),
			),
			all: apart(together, without),
		};
	});
}

test("it loads, and the title's up, with a fight behind it", async ({ page }) => {
	await load(page, "look=gritty");
	await expect(page.getByRole("button", { name: "Fight", exact: true })).toBeVisible();
	await goesOn(page, 10);
});

for (const look of ["gritty", "comic"])
	test(`it draws the two of them in the street, and they fight (${look} look)`, async ({ page }) => {
		await load(page, `training&look=${look}`);
		// Stood where they start, with the practice dummy doing nothing, for their picture.
		await page.keyboard.press("Digit1");
		await page.evaluate(() => (window.__fight as Handle).app.trainAt(0));
		const seen = await drawn(page);
		expect(seen.moves, "it came to rest").toBeLessThan(3);
		expect(seen.colours).toBeGreaterThan(80);
		for (const one of seen.each) expect(one, "each of them is there").toBeGreaterThan(12);
		expect(seen.all, "and it's them that make the difference").toBeLessThan(8);
		// And then the AI against itself. (An error in any of it fails this, as it does any browser test.)
		await page.keyboard.press("Digit6");
		await page.keyboard.press("Digit0");
		await goesOn(page, 60);
	});

test("a fight's started from the menu, and then another", async ({ page }) => {
	await load(page, "look=comic");
	for (const again of [false, true]) {
		if (again) {
			await page.keyboard.press("Escape");
			await page.getByRole("button", { name: "Title" }).click();
		}
		await page.getByRole("button", { name: "Fight", exact: true }).click();
		await page.getByRole("button", { name: "Fight!" }).click();
		await page.waitForFunction(() => window.__fight?.app.match?.phase === "fight", undefined, { timeout: 120_000 });
		await page.keyboard.press("KeyJ", { delay: 40 });
		await goesOn(page, 20);
	}
});
