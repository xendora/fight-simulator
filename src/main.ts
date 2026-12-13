import "./style.css";
import { showFatal } from "./ui/fatal";

/**
 * The first thing to run, and small: it puts the loading screen to work,
 * checks the browser can run the game at all, and only then fetches the game
 * itself (which is big: a physics engine and a renderer).
 */

const loading = document.getElementById("loading");
const bar = document.getElementById("loading-bar");
const doing = document.getElementById("loading-doing");

function progress(done: number, what: string): void {
	if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, done))})`;
	if (doing) doing.textContent = what;
	if (done >= 1 && loading) {
		loading.classList.add("done");
		// (Fading out: it's no longer part of the page for a screen reader.)
		loading.setAttribute("aria-hidden", "true");
		// (Gone once it has faded, so it can't be in the way of a click.)
		setTimeout(() => loading.remove(), 500);
	}
}

/** The smallest WebAssembly module that uses SIMD (the physics engine needs it). */
const SIMD_PROBE = new Uint8Array([
	0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11,
]);

/** What's missing for the game to run here, if anything. */
function missing(): string | null {
	if (typeof WebAssembly !== "object" || !WebAssembly.validate(SIMD_PROBE)) {
		return "This browser is too old for the game's physics engine. A current version of Chrome, Edge, Firefox or Safari will run it.";
	}
	const hasWebGPU = "gpu" in navigator;
	let hasWebGL2 = false;
	try {
		hasWebGL2 = document.createElement("canvas").getContext("webgl2") !== null;
	} catch {
		hasWebGL2 = false;
	}
	if (!hasWebGPU && !hasWebGL2) {
		return "This browser can't draw 3D graphics (it has neither WebGPU nor WebGL 2). Hardware acceleration may be turned off in its settings, or the graphics driver may need updating.";
	}
	return null;
}

async function boot(): Promise<void> {
	const problem = missing();
	if (problem) {
		showFatal("The game can't run here", problem, false);
		return;
	}
	progress(0.15, "Loading the game");
	const { startGame } = await import("./game");
	await startGame(progress);
}

boot().catch((err: unknown) => {
	console.error(err);
	const why = err instanceof Error ? err.message : String(err);
	showFatal("The game couldn't start", `${why}. Reloading sometimes helps; if it doesn't, try another browser.`);
});
