import { App } from "./app";
import { Sfx } from "./audio/sfx";
import { MUSIC_LEVELS } from "./audio/tracks";
import { DIFFICULTIES } from "./content/ai";
import { lightChoice } from "./content/lights";
import { SCENES, type Scene, sceneById } from "./content/scenes";
import type { BenchOptions } from "./dev/bench";
import { StatsOverlay } from "./dev/statsOverlay";
import { boundTo, loadKeys } from "./input/keyboard";
import { Keeper } from "./progress/keeper";
import { browserStore, readSetting } from "./progress/profile";
import { GameView } from "./render/gameView";
import { lightName, look, lookNamed, useLook } from "./render/look";
import { AutoQuality, QUALITIES, QUALITY_CHOICES, type QualityChoice, type QualityName } from "./render/quality";
import { DUMMY_MODES } from "./sim/ai/trainingDummy";
import { showFatal } from "./ui/fatal";
import { Hud } from "./ui/hud";
import { ImpactFrame } from "./ui/impactFrame";
import { Menu } from "./ui/menu";
import { MovieFrame, movieCard } from "./ui/movieFrame";
import { ProgressHud } from "./ui/progressHud";

declare global {
	interface Window {
		/** Debug handle for the console and the browser tests. */
		__fight?: {
			app: App;
			ready: true;
			sfx: Sfx;
			/** The player's progress. */
			keeper: Keeper;
			bench: (options?: BenchOptions) => Promise<string>;
			/** Make a film of a scene (the first, unless named): an MP4, and its size in bytes. */
			film: (scene?: string, options?: import("./movie/film").FilmOptions) => Promise<Blob>;
		};
	}
}

function element(id: string): HTMLElement {
	const el = document.getElementById(id);
	if (!el) throw new Error(`#${id} is missing from index.html`);
	return el;
}

/** A setting to start on when it's left to the game: high, or medium where the machine is clearly a small one. */
function startingQuality(): QualityName {
	const small = (navigator.hardwareConcurrency ?? 8) <= 4 || matchMedia("(pointer: coarse)").matches;
	return small ? "medium" : "high";
}

/**
 * Build the game and start it. `progress` is told how far along it is (0 to
 * 1) and what it's doing, for the loading screen.
 */
export async function startGame(progress: (done: number, doing: string) => void): Promise<void> {
	const container = element("game");
	const params = new URLSearchParams(location.search);
	// (Settings and progress are kept in local storage, where the browser allows it.)
	const store = browserStore();
	// The graphics setting: the player's choice if they made one (or ?quality=low), otherwise found as it plays.
	const asked = params.get("quality") ?? readSetting(store, "fight.quality");
	const choice: QualityChoice = QUALITY_CHOICES.find((q) => q === asked) ?? "auto";
	const auto = new AutoQuality(startingQuality());
	// The look: ?look=comic or gritty, otherwise the player's choice, otherwise gritty. Fixed for the page.
	useLook(lookNamed(params.get("look")) ?? lookNamed(readSetting(store, "fight.look")) ?? "gritty");
	document.body.classList.add(`look-${look().hud}`);
	progress(0.5, "Starting the graphics");
	const view = await GameView.create(container, {
		forceWebGL: params.has("webgl"),
		quality: QUALITIES[choice === "auto" ? auto.level : choice],
	});
	progress(0.65, "Building the city");
	// Brickwork: ?bricks=1 or 0, otherwise the player's choice, otherwise off. Fixed for the page.
	const bricks = params.get("bricks") ?? readSetting(store, "fight.bricks");
	const app = await App.create(view, Number(params.get("seed") ?? 1) || 1, bricks === "1" || bricks === "on");
	app.light = lightName(params.get("light"));
	app.settings.quality = choice;
	new StatsOverlay(element("stats"), app);
	const hud = new Hud(element("hud"), app);
	const sfx = new Sfx(window);
	const locate = (p: { x: number; y: number; z: number }) => view.locate(p);
	const impact = new ImpactFrame(element("impact"));
	view.effects.onImpact = (at, strength) => {
		if (!app.settings.flashes) return;
		const p = view.toScreen(at);
		impact.show(p.x, p.y, strength);
	};
	app.eventListeners.push((events, a) => {
		view.effects.handle(events, a.sim);
		view.handleWorld(events, a.sim);
		sfx.handle(events, a.sim, locate);
	});
	app.restartListeners.push(() => sfx.reset());
	const menu = new Menu(element("menu"), app);
	const movieFrame = new MovieFrame(document.body);
	/** A film being made (the quality isn't stepped down meanwhile, and there's no sound). */
	let filming: AbortController | null = null;
	const makeFilm = async (scene: Scene, options: import("./movie/film").FilmOptions = {}): Promise<Blob> => {
		if (filming) throw new Error("a film is already being made");
		const { film } = await import("./movie/film");
		filming = new AbortController();
		sfx.hush(true);
		try {
			const sound = { begin: (clock: () => number) => sfx.record(clock), end: (s: number) => sfx.stopRecording(s) };
			return await film(app, scene, { ...options, signal: filming.signal, sound });
		} finally {
			filming = null;
			sfx.hush(document.hidden);
		}
	};
	if (typeof VideoEncoder !== "undefined") {
		menu.onFilm = (scene) => {
			menu.filming(scene);
			makeFilm(scene, { onProgress: (done) => menu.filmProgress(done) })
				.then((blob) => {
					// Saved where the browser saves downloads.
					const a = document.createElement("a");
					a.href = URL.createObjectURL(blob);
					a.download = `${scene.id}.mp4`;
					a.click();
					setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
					menu.movieNote = `Saved ${scene.id}.mp4 (${(blob.size / 1e6).toFixed(1)} MB) to your downloads.`;
				})
				.catch((e: unknown) => {
					const stopped = e instanceof DOMException && e.name === "AbortError";
					menu.movieNote = stopped
						? "Stopped."
						: `The film couldn't be made: ${e instanceof Error ? e.message : String(e)}`;
					if (!stopped) console.error(e);
				})
				.finally(() => menu.filming(null));
		};
		menu.onStopFilm = () => filming?.abort();
	}
	// The player's progress: records, suits, today's fight, the ladder (?day=2026-12-14 pretends it's that day).
	const day = params.get("day");
	const keeper = new Keeper(
		app,
		store,
		day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? () => new Date(`${day}T12:00:00Z`) : undefined,
	);
	menu.keeper = keeper;
	const progressHud = new ProgressHud(element("hud"), app, keeper);
	menu.onSound = (what) => sfx.ui(what);
	menu.onQuality = () => {
		const q = app.settings.quality;
		view.setQuality(QUALITIES[q === "auto" ? auto.level : q]);
	};
	// How loud the sound and the music are, remembered between visits. (They were once only on or off.)
	const level = (key: string, was: string): number => {
		const v = Number(readSetting(store, key) ?? Number.NaN);
		if (Number.isFinite(v)) return Math.min(1, Math.max(0, v));
		return readSetting(store, was) === "off" ? 0 : 1;
	};
	app.settings.soundVolume = level("fight.soundVolume", "fight.sound");
	app.settings.musicVolume = level("fight.musicVolume", "fight.music");
	// The keys, as the player set them on a visit before (if they did).
	loadKeys(readSetting(store, "fight.keys"));
	// The developer's readouts in training, if asked for.
	app.settings.showStats = params.has("debug");
	app.settings.camera = readSetting(store, "fight.camera") === "side" ? "side" : "chase";
	app.settings.light = lightChoice(readSetting(store, "fight.light")) ?? "changes";
	// Impact flashes: the player's choice, otherwise on unless their system asks for less motion.
	const flashes = readSetting(store, "fight.flashes");
	app.settings.flashes = flashes ? flashes === "on" : !matchMedia("(prefers-reduced-motion: reduce)").matches;
	/** What the match was last heard doing, so each call sounds once. */
	let heard = "";
	/** The match (or movie) the music is playing for, and which piece of music that is. */
	let musicFor: unknown = null;
	let piece = -1;
	const help = element("help");
	const devHelp = help.querySelector<HTMLElement>(".help-dev") ?? help;
	const stats = element("stats");
	let lastFrame = 0;
	/** Real seconds the last frame took (a film's own, while one's made). */
	let lastDt = 0;
	app.onFrameListeners.push((gameDt) => {
		// Left on auto, the graphics setting steps down if the frames come slowly.
		const clock = performance.now();
		lastDt = app.frameDt;
		const stepped =
			app.settings.quality === "auto" && !document.hidden && !filming ? auto.frame(clock - lastFrame) : null;
		lastFrame = clock;
		if (stepped) view.setQuality(QUALITIES[stepped]);
		hud.update(app.sim, gameDt);
		progressHud.update(gameDt);
		// (While a film is made, its frames get the titles drawn in: none over the page.)
		movieFrame.update(filming ? null : movieCard(app));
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
		sfx.soundOn = app.settings.soundVolume > 0;
		sfx.musicOn = app.settings.musicVolume > 0;
		sfx.soundLevel = app.settings.soundVolume;
		sfx.musicLevel = app.settings.musicVolume;
		const movie = app.movie;
		const playing = m !== null && m.phase === "fight";
		// The music carries on through a match: quieter between rounds, then building again with the fight. A new
		// match (or movie) is a new piece, on the next of the tracks.
		const owner = m ?? movie;
		if (owner !== musicFor) {
			musicFor = owner;
			if (owner) piece++;
		}
		const between = m !== null && (m.phase === "intro" || m.phase === "roundOver");
		// (A duel's sound is its own: no music with a beat.)
		const style = movie?.scene.style ?? "action";
		const watching = movie !== null && movie.koAt === null && style === "action";
		sfx.heat = app.heat.level;
		// (In a fight it starts out driving and builds with the heat; between rounds, only the chords and a soft kick.)
		const intensity = between
			? MUSIC_LEVELS.between
			: tense || movie?.play.finishing
				? 1
				: MUSIC_LEVELS.floor + (1 - MUSIC_LEVELS.floor) * app.heat.level;
		sfx.setMusic((playing || between || watching) && !app.settings.paused, intensity, piece);
		sfx.setMovie(movie ? style : null);
		if (movie && !app.settings.paused)
			sfx.movieFrame({
				dt: lastDt,
				slow: app.slow.scale,
				finishing: movie.play.finishing || movie.play.current?.hush === true,
				over: movie.koAt !== null,
				score: movie.score,
				blades: [view.blades.armed(0), view.blades.armed(1)],
			});
		sfx.update(app.sim, gameDt, locate);
		// What the dummy can be told belongs to training; so do the developer's readouts, if asked for.
		const training = app.mode === "training";
		if (help.hidden === training) help.hidden = !training;
		const showStats = training && app.settings.showStats;
		if (stats.hidden === showStats) stats.hidden = !showStats;
		if (devHelp.hidden === app.settings.showStats) devHelp.hidden = !app.settings.showStats;
	});
	// The dev panel is only fetched if it's asked for.
	let panel: Promise<{ show(show?: boolean): unknown; _hidden: boolean }> | null = null;
	const togglePanel = async () => {
		const first = panel === null;
		panel ??= import("./dev/devPanel").then((m) => m.createDevPanel(app));
		const gui = await panel;
		gui.show(first ? true : gui._hidden);
	};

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
		// Everything else here is a debug key, for training only, and only if the player hasn't given it to a move.
		if (app.mode !== "training" || boundTo(e.code) !== null) return;
		if (e.code === "Backquote") void togglePanel();
		else if (e.code === "KeyP") s.paused = !s.paused;
		// (Not N, which it was: N is the thunderclap.)
		else if (e.code === "Period" && s.paused) app.stepOnce();
		else if (e.code === "KeyH") s.showHitboxes = !s.showHitboxes;
		else if (e.code === "KeyR") void app.restart();
		else if (/^Digit[1-5]$/.test(e.code)) s.opponent = DUMMY_MODES[Number(e.code.slice(5)) - 1] ?? s.opponent;
		else if (e.code === "Digit6") s.opponent = "ai";
		else if (/^Digit[7-9]$/.test(e.code)) {
			s.opponent = "ai";
			s.difficulty = DIFFICULTIES[Number(e.code.slice(5)) - 7] ?? s.difficulty;
		} else if (e.code === "Digit0") s.watch = !s.watch;
	});

	// A tab nobody is looking at: the fight waits (paused), and so does the sound.
	document.addEventListener("visibilitychange", () => {
		sfx.hush(document.hidden);
		if (document.hidden && !menu.open) menu.escape();
	});

	// The graphics device can be taken away (a driver restart, the laptop switching cards). Nothing
	// can be drawn after that, so stop and say so.
	view.renderer.onDeviceLost = (info) => {
		console.error("Graphics device lost", info);
		view.renderer.setAnimationLoop(null);
		app.settings.paused = true;
		sfx.hush(true);
		showFatal(
			"The graphics stopped",
			"The browser took the graphics device away. Reloading the page brings the game back.",
		);
	};

	progress(0.85, "Warming up");
	await view.warmUp(app.sim);
	// Straight into training with ?training (the browser tests use it); otherwise the title screen.
	if (params.has("training")) await app.startTraining();
	else if (params.has("cinematic")) await app.startCinematic();
	else if (params.has("movie")) await app.startMovie(sceneById(params.get("movie")) ?? SCENES[0]);
	else menu.show("title");
	app.start();
	progress(1, "Ready");
	window.__fight = {
		app,
		ready: true,
		sfx,
		keeper,
		film: (scene, options) => makeFilm(sceneById(scene) ?? (SCENES[0] as Scene), options),
		bench: async (options) => {
			const { benchText, runBench } = await import("./dev/bench");
			return benchText(await runBench(app, options));
		},
	};
}
