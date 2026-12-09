import { App } from "./app";
import { Sfx } from "./audio/sfx";
import { DIFFICULTIES } from "./content/ai";
import { createDevPanel } from "./dev/devPanel";
import { StatsOverlay } from "./dev/statsOverlay";
import { GameView } from "./render/gameView";
import { DUMMY_MODES } from "./sim/ai/trainingDummy";
import { Hud } from "./ui/hud";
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
	const view = await GameView.create(container, { forceWebGL: params.has("webgl") });
	const app = await App.create(view, Number(params.get("seed") ?? 1) || 1);
	new StatsOverlay(element("stats"), app);
	const hud = new Hud(element("hud"), app);
	const sfx = new Sfx(window);
	app.eventListeners.push((events, a) => {
		view.effects.handle(events, a.sim);
		view.handleWorld(events);
		sfx.handle(events);
	});
	app.onFrameListeners.push((gameDt) => hud.update(app.sim, gameDt));
	const gui = createDevPanel(app);
	gui.hide();

	new ResizeObserver(() => view.resize(container.clientWidth, container.clientHeight)).observe(container);

	window.addEventListener("keydown", (e) => {
		if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
		const s = app.settings;
		if (e.code === "Backquote") gui.show(gui._hidden);
		else if (e.code === "KeyP") s.paused = !s.paused;
		else if (e.code === "KeyN" && s.paused) app.stepOnce();
		else if (e.code === "KeyH") s.showHitboxes = !s.showHitboxes;
		else if (e.code === "KeyR") void app.restart();
		else if (e.code === "KeyM") hud.toggleMoveList();
		else if (/^Digit[1-5]$/.test(e.code)) s.opponent = DUMMY_MODES[Number(e.code.slice(5)) - 1] ?? s.opponent;
		else if (e.code === "Digit6") s.opponent = "ai";
		else if (/^Digit[7-9]$/.test(e.code)) {
			s.opponent = "ai";
			s.difficulty = DIFFICULTIES[Number(e.code.slice(5)) - 7] ?? s.difficulty;
		} else if (e.code === "Digit0") s.watch = !s.watch;
	});

	await view.warmUp();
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
