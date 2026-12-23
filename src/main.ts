import "./style.css";
import { chosenLook } from "./lookChoice";
import { paintAhead } from "./paint/easel";
import { hideFatal, showFatal } from "./ui/fatal";

/**
 * The first thing to run, and small: it puts the loading screen to work,
 * checks the browser can run the game at all, and only then fetches the game
 * itself (which is big: a physics engine and a renderer). Meanwhile the
 * textures are painted (see src/paint/easel.ts).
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

/** The game is up, or has said why it can't be. (Once it's up, an error is the game's own to deal with: see game.ts.) */
let settled = false;
/** Seconds the loading screen is given to get over an error before it's taken to be stuck. */
const STUCK_AFTER = 12;

/**
 * Something failed while the game was loading, outside of what `boot` waits for. It may be nothing. But if the game
 * still isn't up a while later it isn't going to be, and the loading screen would just stand there.
 */
function failedLoading(): void {
	if (settled) return;
	setTimeout(() => {
		if (!settled)
			showFatal("The game couldn't start", "Something went wrong while it was loading. Reloading may help.");
	}, STUCK_AFTER * 1000);
}
window.addEventListener("error", failedLoading);
window.addEventListener("unhandledrejection", failedLoading);

/**
 * The game being fetched: how much there is of it is said (known only once it's built: see vite.config.ts), and the
 * bar goes on, up to `to`, as its files arrive. Gives back what to do once they all have.
 */
function fetching(from: number, to: number): () => void {
	const size = Number(document.querySelector<HTMLMetaElement>('meta[name="game-size"]')?.content);
	const what = size > 0 ? `Fetching the game: ${(size / 1e6).toFixed(1)} MB` : "Loading the game";
	progress(from, what);
	if (!(size > 0) || !("PerformanceObserver" in window)) return () => {};
	const arrived = () => {
		let bytes = 0;
		for (const e of performance.getEntriesByType("resource") as PerformanceResourceTiming[]) {
			if (/\.(js|wasm)$/.test(e.name)) bytes += e.encodedBodySize;
		}
		progress(from + (to - from) * Math.min(1, bytes / size), what);
	};
	const watch = new PerformanceObserver(arrived);
	watch.observe({ type: "resource", buffered: true });
	return () => watch.disconnect();
}

async function boot(): Promise<void> {
	const problem = missing();
	if (problem) {
		settled = true;
		showFatal("The game can't run here", problem, false);
		return;
	}
	paintAhead(chosenLook());
	const fetched = fetching(0.05, 0.5);
	const { startGame } = await import("./game");
	fetched();
	await startGame(progress);
	settled = true;
	// (Up after all, only slower than was allowed for.)
	hideFatal();
}

boot().catch((err: unknown) => {
	settled = true;
	console.error(err);
	const why = err instanceof Error ? err.message : String(err);
	showFatal("The game couldn't start", `${why}. Reloading sometimes helps; if it doesn't, try another browser.`);
});
