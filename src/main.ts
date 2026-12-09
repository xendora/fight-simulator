import { App } from "./app";
import { Sfx } from "./audio/sfx";
import { DIFFICULTIES } from "./content/ai";
import { createDevPanel } from "./dev/devPanel";
import { StatsOverlay } from "./dev/statsOverlay";
import { GameView } from "./render/gameView";
import { DUMMY_MODES } from "./sim/ai/trainingDummy";
import { Hud } from "./ui/hud";
import { ImpactFrame } from "./ui/impactFrame";
import { Menu } from "./ui/menu";
import "./style.css";

declare global {
	interface Window {
		/** Debug handle for the console and the browser tests. */
		__fight?: { app: App; ready: true; sfx: Sfx };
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
	const locate = (p: { x: number; y: number; z: number }) => view.locate(p);
	const impact = new ImpactFrame(element("impact"));
	view.effects.onImpact = (at, strength) => {
		const p = view.toScreen(at);
		impact.show(p.x, p.y, strength);
	};
	app.eventListeners.push((events, a) => {
		view.effects.handle(events, a.sim);
		view.handleWorld(events);
		sfx.handle(events, a.sim, locate);
	});
	app.restartListeners.push(() => sfx.reset());
	const menu = new Menu(element("menu"), app);
	menu.onMoveList = () => hud.toggleMoveList();
	menu.onSound = (what) => sfx.ui(what);
	// Sound choices are remembered between visits.
	app.settings.sound = localStorage.getItem("fight.sound") !== "off";
	app.settings.music = localStorage.getItem("fight.music") !== "off";
	/** What the match was last heard doing, so each call sounds once. */
	let heard = "";
	const help = element("help");
	const stats = element("stats");
	app.onFrameListeners.push((gameDt) => {
		hud.update(app.sim, gameDt);
		menu.update();
		// The match's calls, and its music: playing while they fight, tenser in a deciding round or near the end.
		const m = app.match;
		const now = m ? `${m.round}:${m.phase}:${m.call ?? ""}` : "";
		if (now !== heard) {
			heard = now;
			if (m?.call === "round") sfx.sting("round");
			else if (m?.call === "fight") sfx.sting("fight");
			else if (m?.phase === "matchOver") sfx.sting(m.winner === 1 ? "lose" : "win");
		}
		const tense =
			m !== null &&
			(m.wins[0] + m.wins[1] >= 2 ||
				app.sim.fighters.some((f) => f.hp < f.def.maxHp * 0.3) ||
				(app.timeLeft ?? 99) <= 15);
		sfx.soundOn = app.settings.sound;
		sfx.musicOn = app.settings.music;
		sfx.setMusic(m !== null && m.phase === "fight" && !app.settings.paused, tense ? 1 : 0);
		sfx.update(app.sim, gameDt, locate);
		// The key reminders and the debug readout belong to training.
		const training = app.mode === "training";
		if (help.hidden === training) help.hidden = !training;
		const showStats = training && app.settings.showStats;
		if (stats.hidden === showStats) stats.hidden = !showStats;
	});
	const gui = createDevPanel(app);
	gui.hide();

	new ResizeObserver(() => view.resize(container.clientWidth, container.clientHeight)).observe(container);

	window.addEventListener("keydown", (e) => {
		if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
		const s = app.settings;
		if (e.code === "Escape") {
			menu.escape();
			return;
		}
		if (menu.open) return;
		if (e.code === "KeyM") hud.toggleMoveList();
		// Everything else here is a debug key, for training only.
		if (app.mode !== "training") return;
		if (e.code === "Backquote") gui.show(gui._hidden);
		else if (e.code === "KeyP") s.paused = !s.paused;
		else if (e.code === "KeyN" && s.paused) app.stepOnce();
		else if (e.code === "KeyH") s.showHitboxes = !s.showHitboxes;
		else if (e.code === "KeyR") void app.restart();
		else if (/^Digit[1-5]$/.test(e.code)) s.opponent = DUMMY_MODES[Number(e.code.slice(5)) - 1] ?? s.opponent;
		else if (e.code === "Digit6") s.opponent = "ai";
		else if (/^Digit[7-9]$/.test(e.code)) {
			s.opponent = "ai";
			s.difficulty = DIFFICULTIES[Number(e.code.slice(5)) - 7] ?? s.difficulty;
		} else if (e.code === "Digit0") s.watch = !s.watch;
	});

	await view.warmUp();
	// Straight into training with ?training (the browser tests use it); otherwise the title screen.
	if (params.has("training")) await app.startTraining();
	else menu.show("title");
	app.start();
	window.__fight = { app, ready: true, sfx };
}

main().catch((err: unknown) => {
	console.error(err);
	const box = document.getElementById("error");
	if (box) {
		box.hidden = false;
		box.textContent = `Could not start the game: ${err instanceof Error ? err.message : String(err)}`;
	}
});
