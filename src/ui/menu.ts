import type { App } from "../app";
import { DIFFICULTIES, type Difficulty } from "../content/ai";
import type { FighterDef } from "../content/fighters";
import { ROSTER } from "../content/ladder";
import { CHOICE_NAMES, LIGHT_CHOICES } from "../content/lights";
import { SCENES, type Scene, sceneById } from "../content/scenes";
import { wearing } from "../content/suits";
import {
	ACTIONS,
	type Action,
	boundTo,
	keyFor,
	keyName,
	keysToSave,
	moveKeys,
	rebind,
	resetKeys,
} from "../input/keyboard";
import { MATCH } from "../match";
import type { Keeper } from "../progress/keeper";
import { browserStore, exportCode, importCode, readSetting, writeSetting } from "../progress/profile";
import { TRIALS } from "../progress/trial";
import { LOOK_NAMES, look } from "../render/look";
import { QUALITY_CHOICES } from "../render/quality";
import { moveListHtml } from "./hud";
import {
	type Btn,
	challengesScreen,
	dailyScreen,
	ladderScreen,
	offeredTrials,
	recordsScreen,
	resultExtras,
	suitPicker,
	survivalScreen,
	titleGreeting,
} from "./progressScreens";

type Screen =
	| "none"
	| "title"
	| "select"
	| "controls"
	| "moves"
	| "keys"
	| "options"
	| "pause"
	| "result"
	| "learned"
	| "daily"
	| "ladder"
	| "survival"
	| "challenges"
	| "records"
	| "movie"
	| "filming"
	| "clip";

/** Remember a setting, if this browser keeps anything. */
const remember = (key: string, value: string) => writeSetting(browserStore(), key, value);

/** Seconds a held direction on a gamepad waits before it repeats, and between repeats. */
const PAD_REPEAT = { first: 0.4, next: 0.14 };

const hex = (c: number) => `#${c.toString(16).padStart(6, "0")}`;

/** A level to set (the sound's, the music's): quieter, how loud now, louder. */
function volume(label: string, which: string, level: number): string {
	const pct = Math.round(level * 100);
	const step = (way: number, sign: string, word: string) =>
		`<button data-do="vol" data-arg="${which}:${way}" data-row="${which}" aria-label="${label} ${word}">${sign}</button>`;
	return `<div class="volume"><span>${label}</span>${step(-1, "−", "quieter")}<i class="meter" role="meter" aria-label="${label}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><b style="width:${pct}%"></b></i>${step(1, "+", "louder")}<span class="num">${pct === 0 ? "off" : `${pct}%`}</span></div>`;
}

/** A touch screen and nothing else to play with: no keyboard (no fine pointer to go with one) and no gamepad. */
function touchOnly(): boolean {
	const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
	return (
		matchMedia("(pointer: coarse)").matches &&
		!matchMedia("(any-pointer: fine)").matches &&
		!pads.some((p) => p?.connected)
	);
}

/** What to tell a player choosing between the heroes: one line, and three bars out of 5. */
const BLURB: Record<string, { line: string; speed: number; power: number; health: number }> = {
	Kestrel: { line: "Fast and light. Gets in first, and gets out again.", speed: 5, power: 3, health: 3 },
	Basalt: { line: "Hits harder, takes more, and can pick up a van.", speed: 3, power: 4, health: 4 },
	Vesper: { line: "The longest reach: hits you from where you can't hit back.", speed: 4, power: 3, health: 3 },
};

const LEVEL_NOTE: Record<Difficulty, string> = {
	easy: "Slow to react, drops its combos. A good place to learn.",
	normal: "Blocks, punishes mistakes and uses the city.",
	hard: "Quick reactions, parries slow strikes, learns your habits fast.",
};

/** The keyboard's controls, with the keys as they're set now (see `KEYS`). */
function controls(): [string, string][] {
	const [P, K, G, L, J, D, T, C, MV] = [
		keyFor("Punch"),
		keyFor("Kick"),
		keyFor("Grab"),
		keyFor("Block"),
		keyFor("Jump"),
		keyFor("Dodge"),
		keyFor("Tear"),
		keyFor("Clap"),
		moveKeys(),
	];
	return [
		[MV, "Move"],
		[J, "Jump (hold to leap higher, up to 8 m)"],
		[`${P} / ${K}`, "Punch / kick (hold to charge; → or ← with it for other starters)"],
		[G, `Grab, then ${P} throw, ${K} takedown or ${G} again to hurl them into a building · → ${G} pounce`],
		[
			`${G}, then ${T} / ${C} / ${D}`,
			`In the clinch: headbutt (dazes) / three knees / drive them into a wall (aim with ${MV})`,
		],
		[`${G}, then ${J}`, "Super hurl, with the SUPER bar full: through everything, to the far wall"],
		[`${G}, then ${P}`, "By a crate, a bench, a car or a bystander: pick it up, and throw it (a van takes Basalt)"],
		[
			"In the air",
			`Hold ${J} to glide · push into a wall to run up it (${J} kicks off) · ${G}: catch them, drive them down`,
		],
		[
			`${P} / ${K} in the air`,
			`${P} gliding: swoop · ${K} up a wall: kick off at them · ${K} over them down: drop a knee · ${J} after a hit: spring off`,
		],
		[L, "Block · tap just before a hit lands to parry, even in the middle of being hit (once a combo)"],
		[D, "Dodge · no direction: duck · held with a direction: sprint · in the air: stomp (hold for more power)"],
		[`${D} tapped at them`, `From out of reach: dash in. ${P}, ${K} or ${G} on the way lands as you get there`],
		[`${D}, knocked flying`, "Flip out of it, or roll as you land · knocked down: any button springs you up"],
		[
			`${P} / ${K} by them down`,
			`Beside a fallen opponent: elbow / stamp · ${P} on top of them after a pounce: elbows`,
		],
		[`${P} / ${K}, sprinting`, "Running strike: Battering Ram / Comet Knee (the longer the run, the harder it lands)"],
		[T, "Tear through: a dash through whatever is in the way (walls, cars), on the ground or in the air"],
		[C, "Thunderclap: a shockwave that hurls everything in front of you (hold to charge it)"],
		["M", "Full move list"],
		["Esc", "Pause"],
	];
}

/** The same on a gamepad (standard layout). */
const PAD_CONTROLS: [string, string][] = [
	["Stick / D-pad", "Move"],
	["A", "Jump"],
	["X / Y", "Punch / kick"],
	["B", "Grab, then X throw, Y takedown, B hurl, LT headbutt, R3 knees, LB drive (A, SUPER full: super hurl)"],
	["RB / RT", "Block · tapped as a hit lands: parry"],
	["LB", "Dodge / duck / sprint / stomp · tapped at them from out of reach: dash in · knocked flying: flip or roll"],
	["X / Y by them down", "Beside a fallen opponent: elbow / stamp · X on top after a pounce: elbows"],
	["X / Y, sprinting", "Running strike: Battering Ram / Comet Knee"],
	[
		"In the air",
		"Hold A to glide · X gliding: swoop · Y up a wall or over them down · A after a hit: spring off · B: catch them",
	],
	["LT", "Tear through"],
	["R3", "Thunderclap (hold to charge)"],
	["Start", "Pause"],
];

/**
 * The game's menus, in plain HTML over the fight: title, choosing a fighter
 * and the AI's level, the pause menu, the controls, and the result of a
 * match. Buttons work with the mouse, with W/S or the arrow keys and Enter
 * (or J), or with a gamepad (stick or D-pad, A to pick, B to go back).
 */
export class Menu {
	screen: Screen = "none";
	private readonly el: HTMLElement;
	private hero = 0;
	/** The hero to meet in a plain match (null: the one after the player's in the list). */
	private against: number | null = null;
	private level: Difficulty = "normal";
	/** Where "back" from the controls or the options goes. */
	private backTo: Screen = "title";
	/** The gamepad as last read: which way it was pushed, what was held, and when a held direction next repeats. */
	private pad = { dir: "", buttons: 0, repeatAt: 0 };
	private shownResult = false;
	/** Called when a button is pressed or the choice moves (for sounds). */
	onSound: ((what: "move" | "pick" | "back") => void) | null = null;
	/** Called when the graphics setting is changed. */
	onQuality: (() => void) | null = null;
	/** Whose move list the move list screen shows. */
	private movesHero = 0;
	/** Changing a key: what for (waiting for the key), and a word on the last change. */
	private waiting: Action | null = null;
	private keysNote = "";
	/** The player's progress (records, suits, today's fight, the ladder), once it's loaded. */
	keeper: Keeper | null = null;
	/** Whether figures of how the game is played are sent, and the switch for it (null: this build sends none). */
	usage: { on: boolean; set(on: boolean): void } | null = null;
	/** The hero chosen for a climb up the ladder. */
	private ladderHero = 0;
	/** A word for the records screen (the save code copied, or not). */
	private note = "";
	/** Called to make a film of a scene (null: this browser can't), and to stop one being made. */
	onFilm: ((scene: Scene) => void) | null = null;
	onStopFilm: (() => void) | null = null;
	/** A word for the movie screen (a film saved, or what went wrong), and the scene being filmed. */
	movieNote = "";
	private filmingScene: Scene | null = null;
	private shownMovieEnd = false;
	/**
	 * Called to make a clip of the knockout that ended a match (null: this browser can't), and to share or save one
	 * that's been made (a share has to come straight from a press of a button, and making one takes longer than that).
	 */
	onClip: ((how: "make" | "share" | "save") => void) | null = null;
	/** A word on the clip for the result screen (saved, shared, or what went wrong), and whether one waits to be shared. */
	clipNote = "";
	clipWaiting = false;

	/** A hero's place in the list, from a button's argument (the first, for anything else). */
	private heroAt(arg: string | undefined): number {
		const n = Number(arg);
		return Number.isInteger(n) && n >= 0 && n < this.app.fighterDefs.length ? n : 0;
	}

	constructor(
		el: HTMLElement,
		private readonly app: App,
	) {
		this.el = el;
		this.level = app.settings.difficulty;
		el.addEventListener("click", (e) => {
			const b = (e.target as HTMLElement).closest("button");
			if (b?.dataset.do) this.act(b.dataset.do, b.dataset.arg);
		});
		window.addEventListener("keydown", (e) => this.key(e));
	}

	/** Is a menu up (so game keys should be left alone)? */
	get open(): boolean {
		return this.screen !== "none";
	}

	show(screen: Screen): void {
		// (Gone from the keys, a key pressed isn't one being set.)
		if (screen !== "keys") this.waiting = null;
		this.screen = screen;
		this.el.hidden = screen === "none";
		this.el.dataset.screen = screen;
		this.el.innerHTML = this.html(screen);
		const first = this.el.querySelector<HTMLButtonElement>("button[data-first]") ?? this.el.querySelector("button");
		// (Opened at the top, whichever button has the focus: Back, at the foot of a long screen, had it scrolled
		// to the bottom.)
		first?.focus({ preventScroll: true });
		for (const panel of this.el.querySelectorAll<HTMLElement>(".menu-panel")) panel.scrollTop = 0;
	}

	/** Called every frame: brings up the result when a match ends. */
	update(): void {
		this.readPad();
		const m = this.app.match;
		if (m?.phase === "matchOver" && !this.shownResult) {
			this.shownResult = true;
			// (A new result: nothing said yet of a clip of it.)
			this.clipNote = "";
			this.clipWaiting = false;
			this.show("result");
		}
		if (m?.phase !== "matchOver") this.shownResult = false;
		// Every lesson done (or skipped): said so, and remembered, so the title stops putting the lessons first.
		if (this.app.mode === "lesson" && this.app.lesson?.over && this.screen === "none") {
			remember("fight.learned", "1");
			this.show("learned");
		}
		// A movie over: back to the list of them (over the end card's black).
		const over = this.app.mode === "movie" && this.app.movie?.over === true;
		if (over && !this.shownMovieEnd && this.screen === "none") this.show("movie");
		this.shownMovieEnd = over;
	}

	/** A film is being made of this scene (null: it's done, or stopped). */
	filming(scene: Scene | null): void {
		this.filmingScene = scene;
		this.show(scene ? "filming" : "movie");
	}

	/** A clip of the knockout is being made (or it's done, or stopped: back to the result, with the clip's button chosen). */
	clipping(on: boolean): void {
		this.show(on ? "clip" : "result");
		if (!on) this.el.querySelector<HTMLButtonElement>('button[data-do="clip"]')?.focus();
	}

	/** How far along the film (or the clip) is, 0 to 1 (just the bar, so the Stop button keeps its focus). */
	filmProgress(done: number): void {
		const bar = this.el.querySelector<HTMLElement>(".menu-progress i");
		if (bar) bar.style.width = `${Math.round(done * 100)}%`;
		const n = this.el.querySelector<HTMLElement>(".menu-progress-n");
		if (n) n.textContent = `${Math.round(done * 100)}%`;
	}

	/** Esc: pause a fight, or go back a screen. */
	escape(): void {
		const mode = this.app.mode;
		if (this.screen === "none" && mode !== "attract") {
			if (this.app.match?.phase === "matchOver") return;
			this.app.settings.paused = true;
			this.show("pause");
		} else if (this.screen === "pause") this.act("resume");
		else if (this.screen === "moves") this.act("controls");
		else if (this.screen === "keys") {
			// (Waiting for a key: that's off, and nothing changes.)
			if (this.waiting) this.act("rebind");
			else this.act("controls");
		} else if (this.screen === "controls" || this.screen === "options") this.act("back");
		else if (
			["select", "daily", "ladder", "survival", "challenges", "records", "movie", "learned"].includes(this.screen)
		)
			this.act("title");
	}

	private buttons(): HTMLButtonElement[] {
		return [...this.el.querySelectorAll<HTMLButtonElement>("button:not([disabled])")];
	}

	/**
	 * Move the choice: to the next row of buttons (up and down), or along this row (left and right). Buttons
	 * side by side share a `data-row`; one with none is a row of its own. (Treating every such button as one
	 * row, up and down went nowhere in a plain list: the title's own.)
	 */
	private step(by: number, sameRow: boolean): void {
		const buttons = this.buttons();
		if (buttons.length === 0) return;
		const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
		if (at < 0) {
			buttons[by > 0 ? 0 : buttons.length - 1]?.focus();
			this.onSound?.("move");
			return;
		}
		const here = buttons[at]?.dataset.row ?? "";
		const inRow = (b: HTMLButtonElement | undefined) => here !== "" && b?.dataset.row === here;
		let i = at;
		for (let n = 0; n < buttons.length; n++) {
			i = (i + by + buttons.length) % buttons.length;
			if (inRow(buttons[i]) === sameRow) break;
		}
		// (Along a row that has nothing else in it: nowhere to go.)
		if (i === at || inRow(buttons[i]) !== sameRow) return;
		buttons[i]?.focus();
		this.onSound?.("move");
	}

	/** Press the chosen button. */
	private press(): void {
		const b = document.activeElement as HTMLElement | null;
		if (b instanceof HTMLButtonElement && this.el.contains(b)) b.click();
	}

	private key(e: KeyboardEvent): void {
		if (!this.open || e.ctrlKey || e.metaKey || e.altKey) return;
		if (this.waiting && e.code !== "Escape") {
			e.preventDefault();
			this.takeKey(this.waiting, e.code);
			return;
		}
		if (e.code === "ArrowDown" || e.code === "KeyS") this.step(1, false);
		else if (e.code === "ArrowUp" || e.code === "KeyW") this.step(-1, false);
		else if (e.code === "ArrowRight" || e.code === "KeyD") this.step(1, true);
		else if (e.code === "ArrowLeft" || e.code === "KeyA") this.step(-1, true);
		else if (e.code === "KeyJ") this.press();
		else return;
		e.preventDefault();
	}

	/** The key pressed while changing one: it's this action's now (swapped with whatever had it), unless it's kept. */
	private takeKey(action: Action, code: string): void {
		const name = (a: Action) => ACTIONS.find((x) => x.action === a)?.name ?? a;
		const had = boundTo(code);
		if (!rebind(action, code)) this.keysNote = `${keyName(code)} is kept: Esc pauses, and M shows the move list.`;
		else {
			remember("fight.keys", keysToSave());
			this.keysNote =
				had && had !== action
					? `${name(action)} is ${keyName(code)}, and ${name(had)} has ${keyFor(had)} instead.`
					: `${name(action)} is ${keyName(code)}.`;
		}
		this.waiting = null;
		this.onSound?.("pick");
		this.show("keys");
		this.el.querySelector<HTMLButtonElement>(`button[data-do="rebind"][data-arg="${action}"]`)?.focus();
	}

	/**
	 * The gamepad, read once a frame: the stick or D-pad moves the choice
	 * (repeating while held), A picks, B goes back, Start pauses and resumes.
	 */
	private readPad(): void {
		const pads = typeof navigator.getGamepads === "function" ? navigator.getGamepads() : [];
		const pad = pads.find((p) => p?.connected);
		if (!pad) return;
		const held = (i: number) => (pad.buttons[i]?.pressed ? 1 : 0);
		const buttons = held(0) | (held(1) << 1) | (held(9) << 2);
		const fresh = buttons & ~this.pad.buttons;
		this.pad.buttons = buttons;
		const x = (pad.axes[0] ?? 0) + held(15) - held(14);
		const y = (pad.axes[1] ?? 0) + held(13) - held(12);
		const dir = Math.abs(y) > 0.55 ? (y > 0 ? "down" : "up") : Math.abs(x) > 0.55 ? (x > 0 ? "right" : "left") : "";
		const now = performance.now() / 1000;
		let move = false;
		if (dir !== this.pad.dir) {
			this.pad.dir = dir;
			this.pad.repeatAt = now + PAD_REPEAT.first;
			move = dir !== "";
		} else if (dir !== "" && now >= this.pad.repeatAt) {
			this.pad.repeatAt = now + PAD_REPEAT.next;
			move = true;
		}
		if (fresh & 4) {
			this.escape();
			return;
		}
		if (!this.open) return;
		if (move) this.step(dir === "down" || dir === "right" ? 1 : -1, dir === "left" || dir === "right");
		if (fresh & 1) this.press();
		else if (fresh & 2) this.escape();
	}

	private act(what: string, arg?: string): void {
		const app = this.app;
		this.onSound?.(what === "back" || what === "title" ? "back" : "pick");
		switch (what) {
			case "select":
				this.show("select");
				break;
			case "hero":
				this.hero = this.heroAt(arg);
				if (this.against === this.hero) this.against = null;
				this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="hero"][data-arg="${this.hero}"]`)?.focus();
				break;
			case "level":
				this.level = (arg as Difficulty) ?? "normal";
				this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="level"][data-arg="${this.level}"]`)?.focus();
				break;
			case "against":
				this.against = this.heroAt(arg);
				this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="against"][data-arg="${this.against}"]`)?.focus();
				break;
			case "fight":
				this.show("none");
				void app.startMatch(this.hero, this.level, this.against);
				break;
			case "rematch": {
				const from = this.screen;
				this.show("none");
				// (From the pause menu on the ladder: this rung again, not the whole climb.)
				if (from === "pause" && app.kind === "ladder") void app.retryRung();
				else void app.rematch();
				break;
			}
			case "daily":
			case "ladder":
			case "survival":
			case "challenges":
			case "records":
				this.note = "";
				this.show(what);
				break;
			case "playDaily":
				if (!this.keeper) break;
				this.show("none");
				void app.startDaily(this.keeper.daily);
				break;
			case "ladderHero":
				this.ladderHero = this.heroAt(arg);
				this.show("ladder");
				this.el
					.querySelector<HTMLButtonElement>(`button[data-do="ladderHero"][data-arg="${this.ladderHero}"]`)
					?.focus();
				break;
			case "trialHero":
				// (Whose trials: they're played as that hero.)
				app.playerHero = this.heroAt(arg);
				this.show("challenges");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="trialHero"][data-arg="${app.playerHero}"]`)?.focus();
				break;
			case "startLadder":
				this.show("none");
				void app.startLadder(this.ladderHero);
				break;
			case "nextRung":
				this.show("none");
				void app.nextRung();
				break;
			case "survivalHero":
				this.ladderHero = this.heroAt(arg);
				this.show("survival");
				this.el
					.querySelector<HTMLButtonElement>(`button[data-do="survivalHero"][data-arg="${this.ladderHero}"]`)
					?.focus();
				break;
			case "startSurvival":
				this.show("none");
				void app.startSurvival(this.ladderHero);
				break;
			case "nextWave":
				this.show("none");
				void app.nextWave();
				break;
			case "trial": {
				const path = TRIALS[Number(arg)];
				if (!path) break;
				this.show("none");
				void app.startTrial(path);
				break;
			}
			case "nextTrial": {
				// (The next of the hero's own.)
				const offered = offeredTrials(app);
				const at = app.trial ? offered.indexOf(app.trial.path) : -1;
				const path = offered[(at + 1) % offered.length];
				if (!path) break;
				this.show("none");
				app.settings.paused = false;
				void app.startTrial(path);
				break;
			}
			case "suit":
				if (arg && this.keeper?.wear(arg)) {
					this.show("select");
					this.el.querySelector<HTMLButtonElement>(`button[data-do="suit"][data-arg="${arg}"]`)?.focus();
				}
				break;
			case "share": {
				const line = this.keeper?.last?.day?.share;
				if (line) void navigator.clipboard?.writeText(line).catch(() => undefined);
				break;
			}
			case "copyCode": {
				if (!this.keeper) break;
				const code = exportCode(this.keeper.profile);
				const copied = navigator.clipboard?.writeText(code);
				this.note = "Copied.";
				if (!copied) this.note = "Couldn't copy it here.";
				void copied?.catch(() => undefined);
				this.show("records");
				break;
			}
			case "loadCode": {
				if (!this.keeper) break;
				const code = window.prompt("Paste a save code:");
				if (code === null) break;
				const p = importCode(code);
				if (p) this.keeper.replace(p);
				this.note = p ? "Loaded." : "That isn't a save code.";
				this.show("records");
				break;
			}
			case "cinematic":
				this.show("none");
				void app.startCinematic();
				break;
			case "movie":
				this.movieNote = "";
				this.show("movie");
				break;
			case "watch": {
				const scene = sceneById(arg);
				if (!scene) break;
				this.show("none");
				void app.startMovie(scene);
				break;
			}
			case "film": {
				const scene = sceneById(arg);
				if (scene) this.onFilm?.(scene);
				break;
			}
			case "stopFilm":
				this.onStopFilm?.();
				break;
			case "clip":
				this.onClip?.(arg === "share" || arg === "save" ? arg : "make");
				break;
			case "training":
				this.show("none");
				void app.startTraining();
				break;
			case "controls":
			case "options":
				// (Back from the move list is to the controls, which keep where they came from.)
				if (this.screen !== "moves") this.backTo = this.screen;
				this.show(what);
				break;
			case "quality": {
				const at = QUALITY_CHOICES.indexOf(app.settings.quality);
				app.settings.quality = QUALITY_CHOICES[(at + 1) % QUALITY_CHOICES.length] ?? "auto";
				remember("fight.quality", app.settings.quality);
				this.onQuality?.();
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>('button[data-do="quality"]')?.focus();
				break;
			}
			case "look": {
				// The look is fixed for the page: a new one is a reload (and it's remembered).
				const at = LOOK_NAMES.indexOf(app.settings.look);
				const next = LOOK_NAMES[(at + 1) % LOOK_NAMES.length] ?? "gritty";
				remember("fight.look", next);
				const url = new URL(location.href);
				url.searchParams.delete("look");
				location.replace(url.toString());
				break;
			}
			case "light": {
				// (For plain matches and cinematic mode, from the next one on: a named opponent keeps their own.)
				const at = LIGHT_CHOICES.indexOf(app.settings.light);
				app.settings.light = LIGHT_CHOICES[(at + 1) % LIGHT_CHOICES.length] ?? "changes";
				remember("fight.light", app.settings.light);
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>('button[data-do="light"]')?.focus();
				break;
			}
			case "bricks": {
				// Brickwork is part of every fight's city: a change is a reload (and it's remembered).
				remember("fight.bricks", app.settings.brickwork ? "off" : "on");
				const url = new URL(location.href);
				url.searchParams.delete("bricks");
				location.replace(url.toString());
				break;
			}
			case "keys":
				this.waiting = null;
				this.keysNote = "";
				this.show("keys");
				break;
			case "rebind": {
				// (Pressed again while it waits, or Esc: not now.)
				const was = this.waiting;
				this.waiting = arg && arg !== was ? (arg as Action) : null;
				this.keysNote = "";
				this.show("keys");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="rebind"][data-arg="${arg ?? was}"]`)?.focus();
				break;
			}
			case "resetKeys":
				resetKeys();
				remember("fight.keys", keysToSave());
				this.waiting = null;
				this.keysNote = "The usual keys again.";
				this.show("keys");
				this.el.querySelector<HTMLButtonElement>('button[data-do="resetKeys"]')?.focus();
				break;
			case "moves":
				this.movesHero = app.playerHero;
				this.show("moves");
				break;
			case "movesHero":
				this.movesHero = this.heroAt(arg);
				this.show("moves");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="movesHero"][data-arg="${this.movesHero}"]`)?.focus();
				break;
			case "back":
				this.show(this.backTo);
				break;
			case "resume":
				app.settings.paused = false;
				this.show("none");
				break;
			case "camera":
				app.settings.camera = app.settings.camera === "chase" ? "side" : "chase";
				remember("fight.camera", app.settings.camera);
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>('button[data-do="camera"]')?.focus();
				break;
			case "vol": {
				// A step of a tenth up or down, of the sound or the music.
				const [which, way] = (arg ?? "").split(":");
				const key = which === "music" ? "musicVolume" : "soundVolume";
				const next = Math.round(Math.min(1, Math.max(0, app.settings[key] + Number(way) * 0.1)) * 10) / 10;
				app.settings[key] = next;
				remember(`fight.${key}`, String(next));
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="vol"][data-arg="${arg}"]`)?.focus();
				break;
			}
			case "flashes": {
				app.settings.flashes = !app.settings.flashes;
				remember("fight.flashes", app.settings.flashes ? "on" : "off");
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="${what}"]`)?.focus();
				break;
			}
			case "usage": {
				this.usage?.set(!this.usage.on);
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="${what}"]`)?.focus();
				break;
			}
			case "lesson":
				this.show("none");
				void app.startLesson();
				break;
			case "skipLesson":
				app.skipLesson();
				app.settings.paused = false;
				this.show("none");
				break;
			case "learnedFight":
				// (The lessons over: a first real fight, against an opponent who goes easy.)
				this.level = "easy";
				this.show("none");
				void app.startMatch(app.playerHero, "easy");
				break;
			case "title":
				this.show("title");
				void app.toTitle();
				break;
		}
	}

	/** The movies there are: watch one, or make a film of it. */
	private movieScreen(btn: Btn): string {
		const rows = SCENES.map((scene, i) => {
			const film = this.onFilm ? btn("Make a film", "film", { arg: scene.id, row: scene.id }) : "";
			return `<tr><td class="keys">${scene.title}</td><td>${scene.tagline} · ${scene.beats.length} beats</td><td>${btn("Watch", "watch", { arg: scene.id, row: scene.id, first: i === 0 })}${film}</td></tr>`;
		}).join("");
		const note = this.movieNote ? `<p class="menu-note">${this.movieNote}</p>` : "";
		return `<div class="menu-panel"><h2>Movies</h2>
			<table>${rows}</table>
			${note}
			<p class="menu-note">A fight played to a script, shot by a director: the script's own shots where it gives them, the director's where it doesn't. Making a film plays it again frame by frame and saves it as an MP4 (1920 × 800, 30 frames a second, with its sound); it takes a few minutes.</p>
			<nav class="row">${btn("Back", "title", { row: "go" })}</nav></div>`;
	}

	private html(screen: Screen): string {
		const app = this.app;
		const btn: Btn = (label, action, opts = {}) =>
			`<button data-do="${action}"${opts.arg !== undefined ? ` data-arg="${opts.arg}"` : ""}${opts.first ? " data-first" : ""}${opts.row ? ` data-row="${opts.row}"` : ""}${opts.on ? ' class="on"' : ""}${opts.disabled ? " disabled" : ""}>${label}</button>`;
		const keeper = this.keeper;
		switch (screen) {
			case "title": {
				// (The lessons first for someone who hasn't been through them; after Training once they have.)
				const learned = readSetting(browserStore(), "fight.learned") === "1";
				const learn = btn("Learn to fight", "lesson", { first: !learned });
				return `<div class="menu-title"><h1>FIGHT<br><span>SIMULATOR</span></h1>
					${keeper ? titleGreeting(keeper) : ""}
					<nav>${learned ? "" : learn}${keeper ? btn("Today's fight", "daily", { first: learned }) : ""}${btn("Fight", "select", { first: learned && !keeper })}${
						keeper ? `${btn("Ladder", "ladder")}${btn("Survival", "survival")}${btn("Challenges", "challenges")}` : ""
					}${btn("Training", "training")}${learned ? learn : ""}${btn("Cinematic mode", "cinematic")}${btn("Movies", "movie")}${keeper ? btn("Records", "records") : ""}${btn("Controls", "controls")}${btn("Options", "options")}</nav>
					${touchOnly() ? '<p class="menu-hint warn">This game is played with a keyboard or a gamepad. With only a touch screen you can watch it: cinematic mode and the movies.</p>' : '<p class="menu-hint">W S or ↑ ↓ to choose · Enter or J to pick · or use a gamepad</p>'}</div>`;
			}
			case "select": {
				const bar = (label: string, n: number) =>
					`<div class="stat"><span>${label}</span><i>${"<b></b>".repeat(n)}${"<s></s>".repeat(5 - n)}</i></div>`;
				const card = (plain: FighterDef, i: number) => {
					const info = BLURB[plain.name] ?? { line: "", speed: 3, power: 3, health: 3 };
					// (In the suit they'll wear.)
					const def = wearing(plain, keeper?.suitOf(plain.name));
					return `<button class="hero${this.hero === i ? " on" : ""}" data-do="hero" data-arg="${i}" data-row="hero" style="--c:${hex(def.look.primary)};--a:${hex(def.look.accent)}"${this.hero === i ? " data-first" : ""}>
						<strong>${def.name}</strong><em>${info.line}</em>
						${bar("Speed", info.speed)}${bar("Power", info.power)}${bar("Health", info.health)}</button>`;
				};
				// Whom they meet: with more than two heroes, any of the others (the next in the list unless they choose).
				const against = () => {
					const n = app.fighterDefs.length;
					if (n <= 2) return "";
					const foe = this.against ?? (this.hero + 1) % n;
					const others = app.fighterDefs
						.map((def, i) => ({ def, i }))
						.filter(({ i }) => i !== this.hero)
						.map(({ def, i }) => btn(def.name, "against", { arg: String(i), on: i === foe, row: "against" }));
					return `<h2>Against</h2><div class="levels against">${others.join("")}</div>`;
				};
				return `<div class="menu-panel"><h2>Choose your fighter</h2>
					<div class="heroes">${app.fighterDefs.map(card).join("")}</div>
					${keeper ? suitPicker(keeper, app.heroDef(this.hero), btn) : ""}
					${against()}
					<h2>Opponent</h2>
					<div class="levels">${DIFFICULTIES.map((d) => btn(d, "level", { arg: d, on: d === this.level, row: "level" })).join("")}</div>
					<p class="menu-note">${LEVEL_NOTE[this.level]} Best of ${MATCH.roundsToWin * 2 - 1} rounds, ${MATCH.roundSeconds} seconds each.</p>
					<nav class="row">${btn("Fight!", "fight", { row: "go" })}${btn("Back", "title", { row: "go" })}</nav></div>`;
			}
			case "controls":
				return `<div class="menu-panel"><h2>Controls</h2>
					<table>${controls()
						.map(([k, v]) => `<tr><td class="keys">${k}</td><td>${v}</td></tr>`)
						.join("")}</table>
					<h2>Gamepad</h2>
					<table>${PAD_CONTROLS.map(([k, v]) => `<tr><td class="keys">${k}</td><td>${v}</td></tr>`).join("")}</table>
					<p class="menu-note">A strike beats a grab, a block beats a strike, a grab beats a block. Two or more hits in a row pay a combo bonus.</p>
					<nav class="row">${btn("Back", "back", { first: true, row: "go" })}${btn("Full move list", "moves", { row: "go" })}${btn("Change keys", "keys", { row: "go" })}</nav></div>`;
			case "keys": {
				const rows = ACTIONS.map((a) => {
					const waiting = this.waiting === a.action;
					return `<tr${waiting ? ' class="waiting"' : ""}><td>${a.name}</td><td class="keys">${waiting ? "press a key…" : keyFor(a.action)}</td><td>${btn(waiting ? "Not now" : "Change", "rebind", { arg: a.action, row: a.action })}</td></tr>`;
				}).join("");
				const note = this.keysNote ? `<p class="menu-note keys-note">${this.keysNote}</p>` : "";
				return `<div class="menu-panel narrow"><h2>Keys</h2>
					<table class="keys-table">${rows}</table>${note}
					<p class="menu-note">Choose one, then press the key you want for it. A key that something else had swaps with it. Esc pauses and M shows the move list, whatever else changes; the menus answer to the arrow keys and Enter as well. A gamepad's buttons stay as they are.</p>
					<nav class="row">${btn("Back", "controls", { first: true, row: "go" })}${btn("Usual keys", "resetKeys", { row: "go" })}</nav></div>`;
			}
			case "moves":
				return `<div class="menu-panel"><div class="levels">${app.fighterDefs
					.map((d, i) =>
						btn(d.name, "movesHero", {
							arg: String(i),
							on: i === this.movesHero,
							row: "hero",
							first: i === this.movesHero,
						}),
					)
					.join("")}</div>
					<div class="menu-moves">${moveListHtml(app.heroDef(this.movesHero), false)}</div>
					<nav class="row">${btn("Back", "controls", { row: "go" })}</nav></div>`;
			case "options": {
				const q = app.settings.quality;
				const graphics = q === "auto" ? `auto (${app.view.quality.name})` : q;
				return `<div class="menu-panel narrow"><h2>Options</h2>
					<nav>${btn(`Graphics: ${graphics}`, "quality", { first: true })}${btn(
						`Look: ${app.settings.look === "gritty" ? "gritty" : "comic book"}`,
						"look",
					)}${btn(`City light: ${CHOICE_NAMES[app.settings.light]}`, "light")}${btn(`Brickwork: ${app.settings.brickwork ? "on" : "off"}`, "bricks")}${btn(
						`Camera: ${app.settings.camera === "chase" ? "behind you" : "side on"}`,
						"camera",
					)}${btn(`Impact flashes: ${app.settings.flashes ? "on" : "off"}`, "flashes")}${
						this.usage ? btn(`Usage statistics: ${this.usage.on ? "on" : "off"}`, "usage") : ""
					}</nav>
					${volume("Sound", "sound", app.settings.soundVolume)}${volume("Music", "music", app.settings.musicVolume)}
					<nav>${btn("Back", "back")}</nav>
					<p class="menu-note">Graphics on auto starts high and steps down if this machine can't keep up. Lower settings draw fewer pixels, then drop shadows and outlines; the fight itself is the same. Changing the look restarts the game. The city light is the light your matches are fought in, by day, at sundown, at night or in the rain, from the next match on (each opponent on the ladder, in survival and in today's fight has their own). Brickwork lays brick walls brick by brick, to break a brick at a time and leave loose bricks about: it asks more of the machine, and changing it restarts the game too. The camera behind you keeps your fighter in view and forward is toward your opponent; side on frames both fighters. Impact flashes are the picture turning black and white (or the speed lines) on the heaviest blows, and its negative in a movie's duel, and the light blows throw on the ground late in a fight: turn them off if flashing pictures trouble you.${
						this.usage
							? " Usage statistics counts, with Google Analytics, which modes are played, for how long and how the fights end, to see what's worth building next: never who you are or what you press, and nothing for advertising."
							: ""
					}</p></div>`;
			}
			case "pause": {
				const restart =
					app.mode === "lesson"
						? `${btn("Skip this lesson", "skipLesson")}${btn("Start the lessons again", "lesson")}`
						: app.mode === "trial"
							? btn("Next trial", "nextTrial")
							: app.mode === "movie"
								? btn("Watch from the start", "rematch")
								: app.mode === "cinematic" || (app.mode === "match" && app.kind === "match")
									? btn("Restart match", "rematch")
									: app.mode === "match"
										? btn("Restart fight", "rematch")
										: "";
				return `<div class="menu-panel narrow"><h2>Paused</h2>
					<nav>${btn("Resume", "resume", { first: true })}${restart}${btn("Controls", "controls")}${btn("Options", "options")}${btn("Quit to title", "title")}</nav></div>`;
			}
			case "movie":
				return this.movieScreen(btn);
			case "learned":
				return `<div class="menu-panel narrow result won"><h1>${look().hud === "plain" ? "Ready" : "READY!"}</h1>
					<p class="menu-note">That's every button. There's far more to find in the move list (M in a fight, or Controls here): strings of each hero's own, strikes in the air, off a run, off a wall, and against someone down.</p>
					<nav>${btn("Fight the AI, easy", "learnedFight", { first: true })}${btn("Training", "training")}${btn("Title", "title")}</nav></div>`;
			case "filming":
				return `<div class="menu-panel narrow"><h2>Making a film</h2>
					<p class="menu-note">${this.filmingScene?.title ?? ""}: every frame drawn in turn and encoded. <span class="menu-progress-n">0%</span></p>
					<div class="menu-progress"><i style="width:0%"></i></div>
					<nav>${btn("Stop", "stopFilm", { first: true })}</nav></div>`;
			case "clip": {
				const [one, other] = app.sim.fighters.map((f) => f.def.name);
				return `<div class="menu-panel narrow"><h2>Saving the knockout</h2>
					<p class="menu-note">${one} v ${other}: the round played again, and its end filmed. <span class="menu-progress-n">0%</span></p>
					<div class="menu-progress"><i style="width:0%"></i></div>
					<nav>${btn("Stop", "stopFilm", { first: true })}</nav></div>`;
			}
			case "daily":
				return keeper ? dailyScreen(keeper, btn) : "";
			case "ladder":
				return keeper ? ladderScreen(app, keeper, this.ladderHero, btn) : "";
			case "survival":
				return keeper ? survivalScreen(app, keeper, this.ladderHero, btn) : "";
			case "challenges":
				return keeper ? challengesScreen(app, keeper, btn) : "";
			case "records":
				return keeper ? recordsScreen(app, keeper, btn, this.note) : "";
			case "result": {
				const m = app.match;
				if (!m) return "";
				const names = app.sim.fighters.map((f) => f.def.name);
				// (In cinematic mode nobody is playing: it's whoever won.)
				const watching = app.mode === "cinematic";
				const head =
					m.winner === null
						? "DRAW"
						: watching
							? `${(names[m.winner] ?? "").toUpperCase()} WINS`
							: m.winner === 0
								? "YOU WIN"
								: "YOU LOSE";
				const rounds = m.results
					.map((r, i) => {
						const who = r.winner === null ? "Draw" : names[r.winner];
						const how = r.how === "ko" ? "knockout" : r.how === "time" ? "on time" : "time ran out";
						const score = !watching && r.stats ? `<td class="num">${r.stats.score.toLocaleString("en")}</td>` : "";
						return `<tr><td class="keys">Round ${i + 1}</td><td>${who}${r.winner === null ? "" : ` · ${how}`}${r.perfect ? " · <b>perfect</b>" : ""}</td>${score}</tr>`;
					})
					.join("");
				const extras = keeper && !watching ? resultExtras(app, keeper, btn) : { body: "", nav: "" };
				const against =
					app.kind === "daily"
						? `today's fight · ${app.twist.name}`
						: app.kind === "ladder" && app.ladder
							? `ladder, rung ${app.ladder.rung + 1}`
							: app.kind === "survival" && app.survival
								? `survival, wave ${app.survival.wave.n}`
								: `AI on ${app.settings.difficulty}`;
				const run = app.ladder;
				const lasting = app.survival;
				const go = watching
					? btn("Watch again", "rematch", { first: true })
					: app.kind === "daily"
						? btn("Try again", "rematch", { first: true })
						: app.kind === "ladder" && run
							? !run.over
								? btn(`Next: ${ROSTER[run.rung + 1]?.name ?? ""}`, "nextRung", { first: true })
								: btn("New run", "rematch", { first: true })
							: app.kind === "survival" && lasting
								? !lasting.over
									? btn(`Wave ${lasting.wave.n + 1}`, "nextWave", { first: true })
									: btn("New run", "rematch", { first: true })
								: btn("Rematch", "rematch", { first: true });
				const change = watching || app.kind !== "match" ? "" : btn("Change fighter", "select");
				// (Ended by a knockout, in a fight of the player's own: a clip of it, to keep or to share.)
				const clip =
					this.onClip && app.finalKnockout
						? this.clipWaiting
							? `${btn("Share the clip", "clip", { arg: "share" })}${btn("Download it", "clip", { arg: "save" })}`
							: btn("Save the knockout", "clip", { arg: "make" })
						: "";
				const said = this.clipNote ? `<p class="menu-note">${this.clipNote}</p>` : "";
				return `<div class="menu-panel narrow result ${watching || m.winner === 0 ? "won" : m.winner === 1 ? "lost" : ""}"><h1>${head}</h1>
					<p class="menu-note">${names[0]} ${m.wins[0]} – ${m.wins[1]} ${names[1]} · ${watching ? "cinematic mode" : against}</p>
					${extras.body}
					<table>${rounds}</table>${said}
					<nav>${go}${clip}${extras.nav}${change}${btn("Title", "title")}</nav></div>`;
			}
			default:
				return "";
		}
	}
}
