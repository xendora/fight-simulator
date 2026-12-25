import { App } from "./app";
import { Calls } from "./audio/calls";
import { Sfx } from "./audio/sfx";
import type { Tread } from "./audio/steps";
import type { Locate } from "./audio/synth";
import { MUSIC_LEVELS } from "./audio/tracks";
import { lightChoice } from "./content/lights";
import { RUMBLE } from "./content/rumble";
import { SCENES, type Scene, sceneById } from "./content/scenes";
import type { BenchOptions } from "./dev/bench";
import { StatsOverlay } from "./dev/statsOverlay";
import { loadPad } from "./input/gamepad";
import { inHand } from "./input/inHand";
import { boundTo, keyFor, keysVersion, loadKeys } from "./input/keyboard";
import { PadRumble, PhoneBuzz, shakeOf } from "./input/rumble";
import { touchOnly } from "./input/touchScreen";
import { chosenLook } from "./lookChoice";
import { paintedBy, paintingsReady } from "./paint/easel";
import { Keeper } from "./progress/keeper";
import { browserStore, loadProfile, readSetting, visitSeed, writeSetting } from "./progress/profile";
import { GameView } from "./render/gameView";
import { lightName, look, useLook } from "./render/look";
import { NOTHING_SAVED, Optimiser, SAVINGS } from "./render/optimiser";
import {
	AutoQuality,
	QUALITIES,
	QUALITY_CHOICES,
	type QualityChoice,
	type QualityName,
	startAt,
} from "./render/quality";
import { fightIn } from "./replay/link";
import { Shelf } from "./replay/shelf";
import { glanceAt } from "./replay/tape";
import { UNREPLAYED } from "./round";
import { DUMMY_MODES } from "./sim/ai/trainingDummy";
import type { SimEvent } from "./sim/events";
import { initPhysics } from "./sim/physics";
import type { Sim } from "./sim/sim";
import { showFatal } from "./ui/fatal";
import { Hud } from "./ui/hud";
import { ImpactFrame } from "./ui/impactFrame";
import { KeyStrip } from "./ui/keyStrip";
import { Menu } from "./ui/menu";
import { MovieFrame, movieCard } from "./ui/movieFrame";
import { onLeaving } from "./ui/phone";
import { ProgressHud } from "./ui/progressHud";
import { fitPage } from "./ui/size";
import { TouchPad } from "./ui/touchPad";
import { Upright } from "./ui/upright";
import { WatchTag } from "./ui/watchTag";

declare global {
	interface Window {
		/** Debug handle for the console and the browser tests. */
		__fight?: {
			app: App;
			ready: true;
			sfx: Sfx;
			/** The player's progress. */
			keeper: Keeper;
			/** Where each of the pictures painted ahead came from (see src/paint/easel.ts). */
			paintedBy: typeof paintedBy;
			bench: (options?: BenchOptions) => Promise<string>;
			/** Make a film of a scene (the first, unless named): an MP4, and its size in bytes. */
			film: (scene?: string, options?: import("./movie/film").FilmOptions) => Promise<Blob>;
			/** Make a clip of the knockout that ended the match just played: an MP4, named for the two of them. */
			clip: (options?: Partial<import("./movie/clip").ClipOptions>) => Promise<File>;
		};
	}
}

function element(id: string): HTMLElement {
	const el = document.getElementById(id);
	if (!el) throw new Error(`#${id} is missing from index.html`);
	return el;
}

/** The best setting to start on when it's left to the game: high, or medium where the machine is clearly a small one. */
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
	const auto = new AutoQuality(startAt(readSetting(store, "fight.auto"), startingQuality()), (level) => {
		writeSetting(store, "fight.auto", level);
	});
	useLook(chosenLook());
	document.body.classList.add(`look-${look().hud}`);
	// (The physics engine gets itself ready meanwhile. If it can't, that's said when it's asked for.)
	initPhysics().catch(() => {});
	progress(0.5, "Starting the graphics");
	const view = await GameView.create(container, {
		forceWebGL: params.has("webgl"),
		quality: QUALITIES[choice === "auto" ? auto.level : choice],
		// What's painted has been on its way since the page opened, and mostly it's there by now.
		painted: () => paintingsReady((share) => progress(0.52 + 0.13 * share, "Painting the city")),
	});
	progress(0.65, "Building the city");
	// A fight somebody has sent, if that's what the address is of (see src/replay/link.ts).
	const sent = fightIn(location.hash);
	const seen = sent && glanceAt(sent);
	const laid = seen && typeof seen !== "string" ? seen.rounds[0]?.start.brickwork : undefined;
	// Brickwork: ?bricks=1 or 0, otherwise as a fight that was sent had it, otherwise the player's choice, otherwise off.
	// Fixed for the page.
	const bricks = params.get("bricks") ?? (laid === undefined ? readSetting(store, "fight.bricks") : laid ? "1" : "0");
	// Each visit starts somewhere new, by how many fights have been begun on this browser (or from ?seed=7).
	const last = loadProfile(store).last;
	const given = Number(params.get("seed"));
	const app = await App.create(
		view,
		given || visitSeed(last),
		bricks === "1" || bricks === "on",
		given ? 0 : last.begun,
	);
	app.light = lightName(params.get("light"));
	app.settings.quality = choice;
	// (A setting asked for in the address is just that, with nothing given up, unless that's asked for too.)
	const optimise = params.get("optimise") ?? (params.has("quality") ? "off" : readSetting(store, "fight.optimise"));
	app.settings.optimise = optimise !== "off" && optimise !== "0";
	new StatsOverlay(element("stats"), app);
	const hud = new Hud(element("hud"), app);
	const sfx = new Sfx(window);
	const locate: Locate = (p, glance) => view.locate(p, glance);
	const underfoot: Tread = (p) => view.underfoot(p);
	const impact = new ImpactFrame(element("impact"));
	/** A film, or a knockout's clip, being made: one at a time (the quality isn't stepped down meanwhile, and there's no sound). */
	let filming: AbortController | null = null;
	view.effects.onImpact = (at, strength) => {
		// (Over the page, not in the picture: none while a film's made.)
		if (!app.settings.flashes || filming) return;
		const p = view.toScreen(at);
		impact.show(p.x, p.y, strength);
	};
	/** What the fight's events do to the picture and the sound (a clip's replay of it too; the HUD hears only the fight's own). */
	const hear = (events: readonly SimEvent[], sim: Sim) => {
		view.effects.handle(events, sim);
		view.handleWorld(events, sim);
		sfx.handle(events, sim, locate);
	};
	app.eventListeners.push((events, a) => hear(events, a.sim));
	app.restartListeners.push(() => sfx.reset());
	// The gamepad (or the phone) shakes by them too, in the hands of whoever's fighting this one with it (with two playing,
	// each one's own).
	const rumble = new PadRumble();
	const rumbles = [rumble, new PadRumble()] as const;
	const buzz = new PhoneBuzz();
	app.eventListeners.push((events, a) => {
		if (!a.settings.rumble) return;
		if (a.pair) for (const i of [0, 1] as const) rumbles[i].shake(a.pair.pad(i), shakeOf(events, i));
		else if (a.theirs && a.human.onPad >= 0) rumble.shake(a.human.gamepad.pad, shakeOf(events));
		else if (a.theirs && inHand() === "touch") buzz.shake(shakeOf(events));
	});
	// (A phone has nothing but its screen, till something else is touched.)
	if (touchOnly()) app.human.byTouch();
	const menu = new Menu(element("menu"), app);
	const movieFrame = new MovieFrame(document.body);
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
	/** A clip of the knockout that ended the match just played (see movie/clip.ts), as a file to save or share. */
	const makeClip = async (options: Partial<import("./movie/clip").ClipOptions> = {}): Promise<File> => {
		if (filming) throw new Error("a film is already being made");
		const { clip, clipFile } = await import("./movie/clip");
		const made = app.finalKnockout;
		if (!made) throw new Error("There's no knockout to keep.");
		filming = new AbortController();
		sfx.hush(true);
		sfx.reset();
		try {
			const sound = {
				// (With the music the match had: see `Sfx.record`.)
				begin: (clock: () => number) => sfx.record(clock, true),
				end: (s: number) => sfx.stopRecording(s),
				// (What isn't events: footsteps, the crowd, car alarms, what runs on round them.)
				frame: (sim: Sim, m: import("./movie/clip").ClipMoment) => {
					sfx.heat = m.heat;
					sfx.answer = m.answer;
					sfx.update(sim, m.gameDt, locate, view.air, view.steps(sim), underfoot);
					sfx.flourish(view.flourished, sim, locate);
				},
			};
			const blob = await clip(app, { ...options, signal: filming.signal, hear, sound });
			const [one, other] = made.start.fighters.map((f) => f.name) as [string, string];
			return new File([blob], clipFile(one, other), { type: "video/mp4" });
		} finally {
			filming = null;
			sfx.hush(document.hidden);
		}
	};
	/** A file saved where the browser saves downloads: what to say of it. */
	const download = (file: Blob, name: string): string => {
		const a = document.createElement("a");
		a.href = URL.createObjectURL(file);
		a.download = name;
		a.click();
		setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
		return `Saved ${name} (${(file.size / 1e6).toFixed(1)} MB) to your downloads.`;
	};
	/** A clip made and waiting to be shared, and the match it's of (see `Menu.onClip`). */
	let waiting: File | null = null;
	let clipOf: unknown = null;
	app.restartListeners.push(() => {
		waiting = null;
	});
	/** What to say of the clip on the result screen (if it's still the result of the match it's of), and back to it. */
	const clipSaid = (said: string) => {
		if (app.match !== clipOf) return;
		menu.clipNote = said;
		menu.clipWaiting = waiting !== null;
		if (menu.screen === "clip" || menu.screen === "result") menu.clipping(false);
	};
	/**
	 * Share a clip. The menu doesn't wait on it: a share sheet can be left open, and the clip stays there to share or
	 * save until it's been shared.
	 */
	const share = (file: File) => {
		navigator.share({ files: [file] }).then(
			() => {
				if (waiting === file) waiting = null;
				clipSaid("Shared.");
			},
			(e: unknown) => {
				const why = e instanceof DOMException ? e.name : "";
				// (Closed without sharing it, or too long since a button was pressed, or a share already open: still there.)
				if (why === "AbortError") clipSaid("Not shared.");
				else if (why !== "NotAllowedError" && why !== "InvalidStateError") {
					if (waiting === file) waiting = null;
					clipSaid(download(file, file.name));
				}
			},
		);
	};
	/**
	 * A clip made: shared where the browser can share a file, otherwise saved. A share has to come straight from a
	 * press of a button, and making a clip takes longer than that's allowed: so unless it's still that moment, it waits
	 * for a press of "Share the clip".
	 */
	const madeClip = (file: File) => {
		if (!navigator.canShare?.({ files: [file] })) {
			clipSaid(download(file, file.name));
			return;
		}
		waiting = file;
		clipSaid("Your clip is ready.");
		if (navigator.userActivation?.isActive) share(file);
	};
	if (typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined") {
		menu.onFilm = (scene) => {
			menu.filming(scene);
			makeFilm(scene, { onProgress: (done) => menu.filmProgress(done) })
				.then((blob) => {
					menu.movieNote = download(blob, `${scene.id}.mp4`);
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
		menu.onClip = (how) => {
			// One made already, waiting: shared (from this press of a button), or saved.
			const made = waiting;
			if (made && how === "share") share(made);
			else if (made && how === "save") {
				waiting = null;
				clipSaid(download(made, made.name));
			}
			if (how !== "make") return;
			clipOf = app.match;
			menu.clipping(true);
			makeClip({ onProgress: (done) => menu.filmProgress(done) })
				.then(madeClip)
				.catch((e: unknown) => {
					const stopped = e instanceof DOMException && e.name === "AbortError";
					const why = e instanceof Error ? e.message : String(e);
					if (!stopped) console.error(e);
					clipSaid(stopped ? "Stopped." : why === UNREPLAYED ? `${why}.` : `The clip couldn't be made: ${why}`);
				});
		};
	}
	// The player's progress: records, suits, today's fight, the ladder (?day=2026-12-14 pretends it's that day).
	const day = params.get("day");
	const keeper = new Keeper(
		app,
		store,
		day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? () => new Date(`${day}T12:00:00Z`) : undefined,
	);
	menu.meet(keeper);
	menu.shelf = new Shelf(store);
	const progressHud = new ProgressHud(element("hud"), app, keeper, hud);
	const keyStrip = new KeyStrip(element("hud"), app, keeper);
	const watchTag = new WatchTag(element("hud"), app);
	const upright = new Upright(element("upright"), app);
	const touchPad = new TouchPad(element("touch"), app, hud);
	hud.knows = (what) => keeper.profile.tried.includes(what);
	hud.onLearned = (what) => keeper.used(what);
	menu.onSound = (what) => sfx.ui(what);
	const optimiser = new Optimiser();
	menu.onQuality = () => {
		const q = app.settings.quality;
		optimiser.reset();
		view.saving = NOTHING_SAVED;
		view.setQuality(QUALITIES[q === "auto" ? auto.level : q]);
	};
	// (Turned on, it shakes once: that's what it's like, or this one can't.)
	menu.onRumble = () => {
		if (!app.settings.rumble) return;
		if (inHand() === "touch") buzz.shake(RUMBLE.given.heavy);
		else rumble.shake(app.human.gamepad.pad, RUMBLE.given.heavy);
	};
	// How loud the sound and the music are, remembered between visits. (They were once only on or off.)
	const level = (key: string): number | null => {
		const v = Number(readSetting(store, key) ?? Number.NaN);
		return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null;
	};
	const wasOn = (key: string) => (readSetting(store, key) === "off" ? 0 : 1);
	app.settings.soundVolume = level("fight.soundVolume") ?? wasOn("fight.sound");
	app.settings.musicVolume = level("fight.musicVolume") ?? wasOn("fight.music");
	// The keys, and a gamepad's buttons, as the player set them on a visit before (if they did).
	loadKeys(readSetting(store, "fight.keys"));
	loadPad(readSetting(store, "fight.pad"));
	app.settings.rumble = readSetting(store, "fight.rumble") !== "off";
	// The developer's readouts in training, if asked for.
	app.settings.showStats = params.has("debug");
	app.settings.camera = readSetting(store, "fight.camera") === "side" ? "side" : "chase";
	app.settings.light = lightChoice(readSetting(store, "fight.light")) ?? "changes";
	// Impact flashes, and the camera shaken by blows: the player's choice, otherwise on unless their system asks for
	// less motion.
	const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
	const flashes = readSetting(store, "fight.flashes");
	app.settings.flashes = flashes ? flashes === "on" : !calm;
	app.settings.shake = level("fight.shake") ?? (calm ? 0 : 1);
	// And the rest of what's under Accessibility: nothing of it unless it's been asked for.
	const turnedOn = (key: string) => readSetting(store, key) === "on";
	app.settings.size = level("fight.size") ?? 0;
	app.settings.tapBlock = turnedOn("fight.tapBlock");
	// (On a phone, running is two taps of Dodge unless they've said otherwise: held down, it has the thumb that hits.)
	app.settings.tapRun = readSetting(store, "fight.tapRun") === null ? touchOnly() : turnedOn("fight.tapRun");
	app.settings.outlines = turnedOn("fight.outlines");
	app.settings.touchBig = turnedOn("fight.touchBig");
	app.settings.touchLeft = turnedOn("fight.touchLeft");
	fitPage(app.settings.size);
	const calls = new Calls(sfx);
	/** The match (or movie) the music is playing for, and which piece of music that is. */
	let musicFor: unknown = null;
	let piece = (given ? 0 : last.begun) - 1;
	const help = element("help");
	const devHelp = help.querySelector<HTMLElement>(".help-dev") ?? help;
	/** The line along the foot of training, for the device in hand (the dummy is told what to do on a keyboard only). */
	let helpAt = -1;
	const writeHelp = () => {
		helpAt = keysVersion;
		const part = (which: string) => help.querySelector<HTMLElement>(`.help-${which}`) ?? help;
		const onPad = inHand() !== "keyboard";
		part("keys").hidden = onPad;
		part("pad").hidden = !onPad;
		part("ways").innerHTML = `<b>${keyFor("moves")}</b> move list · <b>${keyFor("pause")}</b> pause`;
	};
	const stats = element("stats");
	const quiet = element("quiet");
	let lastFrame = 0;
	/** Real seconds the last frame took (a film's own, while one's made). */
	let lastDt = 0;
	app.onFrameListeners.push((gameDt) => {
		// If the frames come slowly, what's hardly missed is given up, and some sharpness; and when there's no more of that
		// to give up (on Low there's none), the graphics setting steps down, if it's left on auto.
		const clock = performance.now();
		lastDt = app.frameDt;
		// (Nothing's judged by a page nobody sees, nor while a film's made.)
		const took = document.hidden || filming ? 0 : clock - lastFrame;
		lastFrame = clock;
		const saves = app.settings.optimise && view.quality.name !== "low";
		if (saves) {
			const quiet = app.match ? app.match.phase !== "fight" : app.mode === "attract";
			const step = optimiser.frame(took, quiet);
			if (step !== null) view.saving = SAVINGS[step] ?? NOTHING_SAVED;
		}
		const left = app.settings.quality === "auto" && took > 0 && (!saves || optimiser.leavesIt);
		const stepped = left ? auto.frame(took) : null;
		if (stepped) {
			view.setQuality(QUALITIES[stepped]);
			optimiser.settle();
		}
		// (Everything written, to the window as it is now.)
		fitPage(app.settings.size);
		hud.update(app.sim, gameDt);
		progressHud.update(gameDt);
		keyStrip.update();
		watchTag.update();
		// (While a film is made, its frames get the titles drawn in: none over the page.)
		movieFrame.update(filming ? null : movieCard(app));
		menu.update();
		upright.update(app.frameDt);
		touchPad.update(upright.waits);
		// The match's music, and its calls: driving while they fight, flat out in a deciding round or near the end.
		const m = app.match;
		const tense =
			m !== null &&
			(m.wins[0] + m.wins[1] >= 2 ||
				app.sim.fighters.some((f) => f.hp < f.def.maxHp * 0.3) ||
				(app.timeLeft ?? 99) <= 15);
		sfx.soundOn = app.settings.soundVolume > 0;
		sfx.musicOn = app.settings.musicVolume > 0;
		sfx.soundLevel = app.settings.soundVolume;
		sfx.musicLevel = app.settings.musicVolume;
		// (Played with a gamepad alone, the browser may not have let the sound start: the menus say what will.)
		const silent = menu.open && sfx.refused && (sfx.soundOn || sfx.musicOn);
		if (quiet.hidden === silent) quiet.hidden = !silent;
		if (silent) quiet.textContent = inHand() === "touch" ? "Tap for sound" : "Press any key for sound";
		const movie = app.movie;
		const playing = m !== null && m.phase === "fight";
		// The music carries on through a match: quieter between rounds, then building again with the fight. A new
		// match (or movie) is a new piece, on the next of the tracks. With neither on (the title, training, the
		// lessons), it's the next one's track, at rest.
		const owner = m ?? movie;
		if (owner !== musicFor) {
			musicFor = owner;
			if (owner) piece++;
		}
		// (A duel's sound is its own: no music with a beat.)
		const style = movie?.scene.style ?? "action";
		const over = m ? m.phase === "matchOver" : movie !== null && movie.koAt !== null;
		sfx.heat = app.heat.level;
		sfx.answer = app.answer;
		// (From "Fight!" it's driving, and builds with the heat; between rounds, only the chords and a soft kick; and
		// with the match, or the movie's fight, over, nothing but what it has to say of that: see `Sfx.ended`.)
		const intensity = over
			? 0
			: m && !playing && m.call !== "fight"
				? MUSIC_LEVELS.between
				: tense || movie?.play.finishing
					? 1
					: MUSIC_LEVELS.floor + (1 - MUSIC_LEVELS.floor) * app.heat.level;
		const scored = style === "action";
		sfx.setMusic(scored && !app.settings.paused, intensity, owner ? piece : piece + 1, !owner);
		// (Nobody's playing, but watching, or there are two who are: whoever wins, it's won.)
		calls.frame(m, over && scored, app.watched || app.forTwo);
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
		sfx.mine = app.played && (m === null || playing) ? { timeLeft: app.timeLeft, both: app.forTwo } : null;
		sfx.update(app.sim, gameDt, locate, view.air, view.steps(app.sim), underfoot);
		sfx.flourish(view.flourished, app.sim, locate);
		// What the dummy can be told belongs to training; so do the developer's readouts, if asked for.
		const training = app.mode === "training";
		if (help.hidden === training) help.hidden = !training;
		if (training && helpAt !== keysVersion) writeHelp();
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
		if (e.code === "KeyM") menu.moveList();
		if (menu.open) return;
		// Everything else here is a debug key, for training only, and only if the player hasn't given it to a move.
		if (app.mode !== "training" || boundTo(e.code) !== null) return;
		if (e.code === "Backquote") void togglePanel();
		else if (e.code === "KeyP") s.paused = !s.paused;
		// (Not N, which it was: N is the hero's own power.)
		else if (e.code === "Period" && s.paused) app.stepOnce();
		else if (e.code === "KeyH") s.showHitboxes = !s.showHitboxes;
		else if (e.code === "KeyR") void app.restart();
		else if (/^Digit[1-5]$/.test(e.code)) s.opponent = DUMMY_MODES[Number(e.code.slice(5)) - 1] ?? s.opponent;
		else if (e.code === "Digit6") s.opponent = "ai";
		else if (/^Digit[7-9]$/.test(e.code)) {
			// (Three of its eight levels: the pause menu has them all.)
			s.opponent = "ai";
			s.difficulty = (["easy", "normal", "hard"] as const)[Number(e.code.slice(5)) - 7] ?? s.difficulty;
		} else if (e.code === "Digit0") s.watch = !s.watch;
	});

	// A tab nobody is looking at: the fight waits (paused), and so does the sound. (While a film's made, there's none.)
	document.addEventListener("visibilitychange", () => {
		sfx.hush(document.hidden || filming !== null);
		// (One that's decided has nothing to wait for: it plays on to its result when they're back.)
		if (document.hidden && !menu.open && !app.match?.decided) menu.escape();
	});
	// Still to be seen, but nobody's at the controls: another window has the keyboard, or the gamepad they were playing
	// with has gone. The fight waits, if it's one somebody was playing (not one to watch).
	window.addEventListener("blur", () => menu.away());
	onLeaving(() => {
		if (!menu.open) menu.escape();
	});
	window.addEventListener("gamepaddisconnected", (e) => {
		if (app.pair ? app.pair.has(e.gamepad.index) : e.gamepad.index === app.human.onPad) menu.away();
	});
	app.human.onPadPress = sfx.wake;

	// Something in the game itself has gone wrong for good (the app has the details in the console, and has stopped).
	app.onStopped = () => {
		sfx.hush(true);
		showFatal("The game has stopped", "Something went wrong, and it can't go on. Reloading the page brings it back.");
	};
	app.onNoStart = () => menu.noStart();
	// Anything else that fails is most likely nothing to the player (a clipboard or a sound the browser won't allow),
	// and the console has it. What it mustn't do is leave them at the title's fight with no menu over it.
	const adrift = () => {
		if (app.backdrop && !menu.open && !app.busy) menu.noStart();
	};
	window.addEventListener("error", adrift);
	window.addEventListener("unhandledrejection", adrift);
	// The graphics device can be taken away (a driver restart, the laptop switching cards). Nothing
	// can be drawn after that, so stop and say so.
	view.renderer.onDeviceLost = (info) => {
		console.error("Graphics device lost", info);
		app.halt();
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
	// A fight that was sent: opened on, or (an address changed for another in the same page) told of when there's a moment.
	if (sent) menu.openLink(sent);
	window.addEventListener("hashchange", () => {
		const text = fightIn(location.hash);
		if (text) menu.openLink(text);
	});
	app.start();
	progress(1, "Ready");
	window.__fight = {
		app,
		ready: true,
		sfx,
		keeper,
		paintedBy,
		film: (scene, options) => makeFilm(sceneById(scene) ?? (SCENES[0] as Scene), options),
		clip: (options) => makeClip(options),
		bench: async (options) => {
			const { benchText, runBench } = await import("./dev/bench");
			return benchText(await runBench(app, options));
		},
	};
}
