import { App } from "./app";
import { createDevPanel } from "./dev/devPanel";
import { StatsOverlay } from "./dev/statsOverlay";
import { GameView } from "./render/gameView";
import "./style.css";

declare global {
	interface Window {
		/** Debug handle for the console and the browser tests. */
		__fight?: { app: App; ready: true };
	}
}

function element(id: string): HTMLElement {
	const el = document.getElementById(id);
	if (!el) throw new Error(`#${id} is missing from index.html`);
	return el;
}

async function main(): Promise<void> {
	const container = element("game");
	const params = new URLSearchParams(location.search);
	const view = await GameView.create(container, {
		forceWebGL: params.has("webgl"),
	});
	const app = await App.create(view, Number(params.get("seed") ?? 1) || 1);
	new StatsOverlay(element("stats"), app);
	const gui = createDevPanel(app);
	gui.hide();

	new ResizeObserver(() =>
		view.resize(container.clientWidth, container.clientHeight),
	).observe(container);

	window.addEventListener("keydown", (e) => {
		if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
		if (e.code === "Backquote") gui.show(gui._hidden);
		else if (e.code === "KeyP") app.settings.paused = !app.settings.paused;
		else if (e.code === "KeyN" && app.settings.paused) app.stepOnce();
	});

	app.start();
	window.__fight = { app, ready: true };
}

main().catch((err: unknown) => {
	console.error(err);
	const box = document.getElementById("error");
	if (box) {
		box.hidden = false;
		box.textContent = `Could not start the game: ${err instanceof Error ? err.message : String(err)}`;
	}
});
