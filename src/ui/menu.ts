import type { App } from "../app";
import type { Standing } from "../choosing";
import type { Difficulty } from "../content/ai";
import { HOME, type Place, placeBy } from "../content/block";
import { bulletSaid, LAST_BULLET } from "../content/bulletTime";
import { CHOOSING } from "../content/choosing";
import { STARTS } from "../content/city";
import { CAUSES, type CauseId } from "../content/coach";
import { heroes } from "../content/fighters";
import { GEAR_NAMES, gearPainting } from "../content/gear";
import { opponentById, ROSTER } from "../content/ladder";
import { levelNumber, levelSaid } from "../content/levels";
import { CHOICE_NAMES, LIGHT_CHOICES } from "../content/lights";
import { LOOK_NAMES, type LookName } from "../content/looks";
import { OUTLINES } from "../content/outlines";
import { tollOf } from "../content/paper";
import { OWN_POWER, POWER_NAMES } from "../content/power";
import { REPLAYS, type WatchedFrom } from "../content/replays";
import { SCENES, type Scene, sceneById } from "../content/scenes";
import { suitById, suitsFor, wearing } from "../content/suits";
import { isBent, PLAIN_TERMS, readTerms, type Terms } from "../content/terms";
import { connected, heldOn, PAD, padBoundTo, padToSave, rebindPad, resetPad } from "../input/gamepad";
import { inHand, type PlaysOn } from "../input/inHand";
import {
	ACTIONS,
	type Action,
	boundTo,
	breakKeys,
	hurlKeys,
	keyFor,
	keyName,
	keysToSave,
	keysVersion,
	moveKeys,
	oneKeyFor,
	rebind,
	resetKeys,
} from "../input/keyboard";
import { BACK, CROSS, DPAD, PAD_BACK, PAD_PICK, padPicture, START, STICK } from "../input/padPictures";
import { canBuzz } from "../input/rumble";
import { touchOnly } from "../input/touchScreen";
import { paintSoon } from "../paint/easel";
import { patternPainting } from "../paint/patterns";
import { fightOn, isHeld, nextUp, toOpen } from "../progress/block";
import type { Keeper } from "../progress/keeper";
import { browserStore, exportCode, importCode, readSetting, writeSetting } from "../progress/profile";
import { TRIALS } from "../progress/trial";
import type { Room } from "../render/gameView";
import { look } from "../render/look";
import { QUALITY_CHOICES } from "../render/quality";
import { linkSaid, linkTo } from "../replay/link";
import { holds } from "../replay/play";
import type { Shelf } from "../replay/shelf";
import { glanceAt, readTape, sameRules, type TapedRound, writeTape } from "../replay/tape";
import { DUMMY_MODES, type DummyMode } from "../sim/ai/trainingDummy";
import type { ButtonName } from "../sim/input";
import { blockScreen } from "./blockScreen";
import { CANT, checkingScreen, fightsScreen, sentScreen, watchedScreen, watchPause } from "./fightsScreen";
import { frontPage } from "./frontPage";
import { moveListHtml } from "./hud";
import { fingersOff, intoFight } from "./phone";
import {
	type Btn,
	challengesScreen,
	dailyScreen,
	drilledScreen,
	goalsBox,
	type Leaving,
	ladderScreen,
	offeredTrials,
	outOfDrill,
	panel,
	recordsScreen,
	resultExtras,
	said,
	sureScreen,
	survivalScreen,
	titleGreeting,
	whatBeatThem,
} from "./progressScreens";
import { PLAYERS, type SeatKey, Seats } from "./seats";
import {
	type Chosen,
	heroCard,
	type Looked,
	levelButtons,
	lookedAt,
	selectScreen,
	suitSaid,
	whoStands,
} from "./selectScreen";
import { fitPage, pageSize, SIZE } from "./size";
import { termsScreen } from "./termsScreen";
import { touchDrawing } from "./touchDrawing";
import { padGone, twoScreen, versusSaid } from "./twoScreen";

type Screen =
	| "none"
	| "title"
	| "select"
	| "terms"
	| "two"
	| "controls"
	| "moves"
	| "keys"
	| "options"
	| "access"
	| "pause"
	| "sure"
	| "result"
	| "learned"
	| "drilled"
	| "daily"
	| "block"
	| "ladder"
	| "survival"
	| "challenges"
	| "records"
	| "movie"
	| "filming"
	| "clip"
	| "fights"
	| "sent"
	| "checking"
	| "watched";

/** Remember a setting, if this browser keeps anything. */
const remember = (key: string, value: string) => writeSetting(browserStore(), key, value);

/** Seconds a held direction on a gamepad waits before it repeats, and between repeats. */
const PAD_REPEAT = { first: 0.4, next: 0.14 };

/** A gamepad as last read: which way it was pushed, what was held (a bit a button), and when a held direction next repeats. */
interface PadRead {
	dir: "" | "up" | "down" | "left" | "right";
	buttons: number;
	repeatAt: number;
}

/** The keyboard's keys for two people sitting down to a fight (see `Seats`): the menus' own, whatever is set for one. */
const SEAT_KEYS: Readonly<Record<string, SeatKey>> = {
	ArrowLeft: "left",
	KeyA: "left",
	ArrowRight: "right",
	KeyD: "right",
	KeyJ: "pick",
	Enter: "pick",
	NumpadEnter: "pick",
};

/** How long a screen that comes up by itself, over a fight, answers to nothing but the mouse (ms). */
const SETTLE = 500;

/** Reading a long screen with up and down: how much of what's in view goes by at a press, and how little (px) is no more. */
const READ = { step: 1 / 3, end: 12 };

/** What the keys (or a gamepad's buttons) that can't be changed do. */
const keptKeys = () =>
	`${inHand() === "keyboard" ? "" : `${STICK} and ${CROSS} move you, `}${keyFor("pause")} pauses and ${keyFor("moves")} shows the move list`;

/**
 * The settings that are a level (0 to 1), each with a slider in Options or Accessibility: what less and more of it are
 * called, how much one press is, and what it's said to be, down and up all the way (off, unless there's no such thing).
 */
const LEVELS = {
	sound: { label: "Sound", key: "soundVolume", less: "quieter", more: "louder", step: 0.1, from: 0, to: 100 },
	music: { label: "Music", key: "musicVolume", less: "quieter", more: "louder", step: 0.1, from: 0, to: 100 },
	shake: { label: "Camera shake", key: "shake", less: "less", more: "more", step: 0.1, from: 0, to: 100 },
	size: {
		label: "Text size",
		key: "size",
		less: "smaller",
		more: "bigger",
		step: 0.2,
		from: 100,
		to: 100 * SIZE.most,
	},
} as const;

/** One of them: less, how much there is now, more. */
function slider(which: keyof typeof LEVELS, level: number): string {
	const { label, less, more, from, to } = LEVELS[which];
	const now = Math.round(from + level * (to - from));
	const step = (way: number, sign: string, word: string) =>
		`<button data-do="slide" data-arg="${which}:${way}" data-row="${which}"${which === "size" && way > 0 ? " data-first" : ""} aria-label="${label} ${word}">${sign}</button>`;
	return `<div class="volume"><span>${label}</span>${step(-1, "−", less)}<i class="meter" role="meter" aria-label="${label}" aria-valuemin="${from}" aria-valuemax="${to}" aria-valuenow="${now}"><b style="width:${Math.round(level * 100)}%"></b></i>${step(1, "+", more)}<span class="num">${now === 0 ? "off" : `${now}%`}</span></div>`;
}

/** What the practice dummy can be told to do, in training. */
const DUMMY_DOES: Partial<Record<DummyMode, string>> = {
	stand: "Stands still",
	block: "Blocks",
	parry: "Parries",
	attack: "Attacks",
	wander: "Wanders",
};

/** The controls of the device in hand, with its keys or buttons as they're set now (see `KEYS`, `PAD`). */
export function controls(): [string, string][] {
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
	const powers = heroes().map((h) => `${h.name}'s ${POWER_NAMES[OWN_POWER[h.moveset]].name.toLowerCase()}`);
	const touch = inHand() === "touch";
	const [hold, hurl] = hurlKeys();
	return [
		[
			MV,
			touch
				? "Move: put a thumb down anywhere on that side, and slide it the way you want to go"
				: inHand() === "keyboard"
					? "Move"
					: `Move (or ${CROSS})`,
		],
		[J, "Jump (hold to leap higher, up to 8 m)"],
		[`${P} / ${K}`, "Punch / kick (hold to charge; → or ← with it for other starters)"],
		[G, `Grab, then ${P} throw, ${K} takedown or ${G} again to hurl them into a building · → ${G} pounce`],
		[
			// (One button for each of the three, where two do the same.)
			`${G}, then ${(["Tear", "Clap", "Dodge"] as const).map((a) => oneKeyFor(a)).join(" / ")}`,
			`In the clinch: headbutt (dazes) / your hero's own / drive them into a wall (aim with ${MV})`,
		],
		[
			`${hold}, then ${touch ? "again" : hurl}`,
			"Super hurl, for the whole SUPER bar: through everything, to the far wall",
		],
		[
			`${breakKeys().join(" + ")}, being hit`,
			`Break out of a combo, for a third of the SUPER bar${touch ? " (or straight away, out of a grab)" : ""}`,
		],
		[
			`${G}, then ${P} / ${K}`,
			"By a crate, a bench, a car or a bystander: pick it up, then swing it / throw it (a van takes Basalt)",
		],
		[
			`${G}, then ${K}`,
			`By a motorbike: sling it along the ground at their legs · by a manhole cover: pull it up, and ${L} holds it out as a shield`,
		],
		[`${K} by a crate`, "With them out of reach: kick it at them (a bin, a bench or a fuel drum too)"],
		[
			"In the air",
			`Hold ${J} to glide · push into a wall to run up it (${J} kicks off) · ${G}: catch them, drive them down`,
		],
		[
			`${P} / ${K} in the air`,
			`${P} gliding: swoop · ${K} up a wall: kick off at them · ${K} over them down: drop a knee · ${J} after a hit: spring off`,
		],
		[L, "Block · tap just before a hit lands to parry, even in the middle of being hit (once a combo)"],
		[
			`${L} at what's thrown`,
			"Just before it gets there: catch it, and throw it back (a car or a van is turned aside)",
		],
		[D, "Dodge · no direction: duck · held with a direction: sprint · in the air: stomp (hold for more power)"],
		[`${D} tapped at them`, `From out of reach: dash in. ${P}, ${K} or ${G} on the way lands as you get there`],
		[`${D}, knocked flying`, "Flip out of it, or roll as you land · knocked down: any button springs you up"],
		[
			`${P} / ${K} by them down`,
			`Beside a fallen opponent: elbow / stamp · ${P} on top of them after a pounce: elbows`,
		],
		[`${P} / ${K}, sprinting`, "Running strike: Battering Ram / Comet Knee (the longer the run, the harder it lands)"],
		[T, "Tear through: a dash through whatever is in the way (walls, cars), on the ground or in the air"],
		[
			keyFor("Slow"),
			`Bullet time: slow the whole fight down for a moment, for a third of the SUPER bar (up to level ${levelNumber(LAST_BULLET)})`,
		],
		[C, `Your hero's own power (hold to gather it): ${powers.join(", ")}`],
		// (On a touch screen it's in the pause menu.)
		...(touch ? [] : [[keyFor("moves"), "Full move list"] satisfies [string, string]]),
		[keyFor("pause"), touch ? "Pause, and the full move list" : "Pause"],
	];
}

/**
 * The game's menus, in plain HTML over the fight: title, choosing a fighter
 * and the AI's level, the pause menu, the controls, and the result of a
 * match. Buttons work with the mouse, with W/S or the arrow keys and Enter
 * (or J), or with a gamepad (stick or D-pad, A to pick, B to go back). What's
 * written names the keys of whichever is in hand, and changes over with it.
 */
export class Menu {
	screen: Screen = "none";
	private readonly el: HTMLElement;
	private hero = 0;
	/** Whom to meet in a plain match: a hero, by place, or a named opponent, by id (null: the hero after the player's in the list). */
	private against: number | string | null = null;
	/** And on what terms. */
	private terms: Readonly<Terms> = PLAIN_TERMS;
	private level: Difficulty = "normal";
	/** What of those they've come to, or are pointing at, and since when (`performance.now()`): it's shown before it's picked. */
	private looked: Looked | null = null;
	/** What's being shown off the move list, as its button has it (null: nothing yet). */
	private shown: string | null = null;
	private lookedSince = 0;
	/** Where "back" from the controls or the options goes: the title, or a fight's pause menu. */
	private backTo: Screen = "title";
	/** Where the move list was opened from, to go back there ("none": over a fight, which waits for it, or was waiting). */
	private movesFrom: Screen = "controls";
	private wasPaused = false;
	/** Until when a screen that came up by itself takes no key or gamepad button (`performance.now()`): see `SETTLE`. */
	private deafUntil = 0;
	/** The key last pressed, while it's down; and one still down from before such a screen came up, which is nothing to it. */
	private down = "";
	private heldOver = "";
	/** Was it a finger that was last put down on the page (and not a mouse)? */
	private byFinger = false;
	/** On a touch screen, the way out of a fight: up whenever no menu is. */
	private readonly pauseButton: HTMLElement | null;
	/** What a button did, for a screen reader (see `tell`): what it was last told, and when it's to be told what's new. */
	private readonly teller: HTMLElement | null;
	private told = "";
	private telling = 0;
	/** Each gamepad as last read, by its index. */
	private readonly pads = new Map<number, PadRead>();
	/** Two people sitting down to play each other (null: nobody has, yet), and whose gamepad the pause menu says has gone. */
	private seats: Seats | null = null;
	private goneShown: 0 | 1 | null = null;
	/** This screen as it was written, and what the keys were called then (see `keysVersion`). */
	private written = "";
	private namedAt = -1;
	private shownResult = false;
	/** Leaving a fight that counts, or a run: how, and the screen it was asked from (the pause menu, or a result). */
	private leaving: { how: Leaving; from: Screen } = { how: "title", from: "pause" };
	/**
	 * The look and brickwork as last chosen, which are the game's as it's running unless they were chosen in the middle
	 * of one of those: then the page is loaded again for them once the player's back at the title.
	 */
	private readonly chosen: { look: LookName; bricks: boolean };
	private reloadDue = false;
	/** Called when a button is pressed or the choice moves (for sounds). */
	onSound: ((what: "move" | "pick" | "back") => void) | null = null;
	/** Called when the graphics setting is changed, and when the gamepad's rumble is turned on or off. */
	onQuality: (() => void) | null = null;
	onRumble: (() => void) | null = null;
	/** Whose move list the move list screen shows. */
	private movesHero = 0;
	/** Changing a key or a gamepad's button: what for (waiting for it), and a word on the last change. */
	private waiting: Action | null = null;
	private keysNote = "";
	/** The player's progress (records, suits, today's fight, the ladder), once it's loaded. */
	keeper: Keeper | null = null;
	/** The hero chosen on the map, and so for a climb up the ladder and for survival. */
	private ladderHero = 0;
	/** The place picked there (null: the one that's next), and where a night of survival is to be spent (a place's name). */
	private spot: string | null = null;
	private nightAt: string = HOME.by;
	/** A word on what a button on the records or the result did (copied, or not), and what's to be copied by hand. */
	private note = "";
	private byHand = "";
	/** A word for the title screen: that the fight asked for couldn't be started. */
	private titleNote = "";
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
	/** The fights there have been, to watch again (null: there's nowhere for them). */
	shelf: Shelf | null = null;
	/** As text (see replay/tape.ts): the one whose result is up, the one being watched, and one somebody has sent. */
	private fought: string | null = null;
	private watched: string | null = null;
	private sent: string | null = null;
	/** The one whose last round a link has just been copied to, as all of it's a long one. */
	private cutShort: string | null = null;
	/** One from another version of the game, being played through unseen: to stop it. */
	private checking: AbortController | null = null;
	/** Where the list of them was opened from. */
	private fightsFrom: "records" | "movie" = "records";
	/** A word on the clip for the result screen (saved, shared, or what went wrong), and whether one waits to be shared. */
	clipNote = "";
	clipWaiting = false;

	/** A hero's place in the list, from a button's argument (the first, for anything else). */
	private heroAt(arg: string | undefined): number {
		const n = Number(arg);
		return Number.isInteger(n) && n >= 0 && n < this.app.fighterDefs.length ? n : 0;
	}

	/** Where a hero of this name is in the list. */
	private placeOf(name: string): number {
		return Math.max(
			0,
			this.app.fighterDefs.findIndex((d) => d.name === name),
		);
	}

	constructor(
		el: HTMLElement,
		private readonly app: App,
	) {
		this.el = el;
		this.level = app.settings.difficulty;
		this.chosen = { look: app.settings.look, bricks: app.settings.brickwork };
		window.addEventListener("pointerdown", (e) => (this.byFinger = e.pointerType !== "mouse"), true);
		el.addEventListener("click", (e) => {
			// (A button pressed by a key or the gamepad is a click with no count to it; a mouse's or a finger's has one, but
			// only the mouse is never still in the fight that a screen came up over.)
			if ((e.detail === 0 || this.byFinger) && this.settling) return;
			const what = (e.target as HTMLElement).closest("button")?.dataset;
			if (!what?.do) return;
			const by = e.detail > 0 && this.byFinger;
			this.act(what.do, what.arg);
			if (!by) return;
			// (Into a fight: a phone has the whole of its screen for it, held sideways.)
			if (!this.open) intoFight();
			// (Said once it's done: what's written here goes by it, and may be written again.)
			app.human.byTouch();
		});
		// (Heard before anything else hears it, `key` included: a key still held from the fight repeats, and picks
		// nothing by it.)
		window.addEventListener(
			"keydown",
			(e) => {
				if (!e.repeat) {
					this.down = e.code;
					this.heldOver = "";
				} else if (e.code === this.heldOver) {
					e.preventDefault();
					e.stopImmediatePropagation();
				}
			},
			true,
		);
		window.addEventListener("keyup", (e) => {
			if (e.code === this.down) this.down = "";
			if (e.code === this.heldOver) this.heldOver = "";
		});
		window.addEventListener("keydown", (e) => this.key(e));
		// (Whichever of the two they did last: a mouse left lying on something isn't pointing at it once they use the keys.)
		el.addEventListener("focusin", (e) => this.comeTo(lookedAt(e.target as Element)));
		el.addEventListener("pointerover", (e) => {
			if (e.pointerType === "mouse") this.comeTo(lookedAt((e.target as Element).closest("button")));
		});
		this.teller = document.getElementById("menu-said");
		this.pauseButton = document.getElementById("touch-pause");
		this.pauseButton?.addEventListener("click", () => this.escape());
		// (To the browser, a tap with another finger down, on the stick, is no click: so a finger's is told by its coming up.)
		if (this.pauseButton) fingersOff(this.pauseButton);
		this.pauseButton?.addEventListener("pointerup", (e) => {
			if (e.pointerType !== "mouse") this.escape();
		});
	}

	/** The player's progress, now it's loaded: a match is chosen starting from the last one's hero, opponent and level. */
	meet(keeper: Keeper): void {
		this.keeper = keeper;
		this.hero = this.app.playerHero;
		this.ladderHero = this.hero;
		this.against = this.app.foeNamed?.id ?? this.app.foeHero;
		this.terms = this.app.terms;
		this.level = keeper.level;
	}

	/** The place that's picked on the map: the one that's next, till they pick another. */
	private pickedPlace(keeper: Keeper): Place {
		return placeBy(this.spot ?? "") ?? nextUp(keeper.profile, keeper.daily).place;
	}

	/** Is a menu up (so game keys should be left alone)? */
	get open(): boolean {
		return this.screen !== "none";
	}

	/** The hero, opponent, level and terms of a plain match, as they've been chosen. */
	private get picks(): Chosen {
		return { hero: this.hero, against: this.against, level: this.level, terms: this.terms };
	}

	/**
	 * Something on the select screen's been come to with the keys, or pointed at (null: nothing that can be shown): it's
	 * said what it is at once, and it's seen beside the screen in a moment (see `stands`).
	 */
	private comeTo(at: Looked | null): void {
		const was = this.looked;
		if (at?.what === was?.what && at?.arg === was?.arg) return;
		this.looked = at;
		this.lookedSince = performance.now();
		const { app, keeper } = this;
		const { hero, suit } = whoStands(app, keeper, this.picks, at);
		const card = this.el.querySelector(".choosing .card");
		if (card) card.innerHTML = heroCard(wearing(app.heroDef(hero), suit ?? undefined));
		const said = this.el.querySelector(".suit-said");
		// (The suits there are to pick from are the chosen hero's, whoever else is looked at.)
		if (said && keeper && suit?.hero === app.heroDef(this.hero).name) said.innerHTML = suitSaid(keeper, suit);
	}

	/**
	 * Whoever's being chosen stands in what the select screen leaves of the window (and while its terms are being set, in
	 * the light that has it in): whoever's been come to, once that's been for a moment. And beside the move list, opened
	 * from the menus, whoever's it is. (Every frame.)
	 */
	private stands(): void {
		const { app } = this;
		app.view.room = this.room();
		if (performance.now() - this.lookedSince < CHOOSING.pause * 1000) return;
		void app.choose(this.standing);
	}

	/** Who that is, by what's chosen; and doing whatever they've been asked to show off their list. */
	private get standing(): Standing {
		if (this.screen !== "moves") return whoStands(this.app, this.keeper, this.picks, this.looked);
		const theirs: Chosen = { ...this.picks, hero: this.movesHero, against: null };
		const who = { ...whoStands(this.app, this.keeper, theirs, null), light: null };
		return this.shown === null ? who : { ...who, shows: this.shown };
	}

	/** What the panel that's up leaves of the window: the side of it, or what's over it (null: not enough of either). */
	private room(): Room | null {
		const panel = this.el.querySelector(".menu-panel")?.getBoundingClientRect();
		if (!panel) return null;
		const [side, over] = [1 - panel.right / innerWidth, panel.top / innerHeight];
		if (side >= CHOOSING.room) return { x: 1 - side, y: 0, w: side, h: 1 };
		return over >= CHOOSING.room ? { x: 0, y: 0, w: 1, h: over } : null;
	}

	show(screen: Screen): void {
		// (The same screen again, with something on it changed: as far down it as it was. The move list has a new hero's.)
		const kept = screen === this.screen && screen !== "moves" ? (this.body?.scrollTop ?? 0) : 0;
		// (Off to a screen with nobody beside it: the title's fight is behind it again.)
		if (this.app.mode === "choosing" && !["none", "title", "select", "terms", "moves"].includes(screen))
			void this.app.toTitle();
		// (Gone from the keys, a key pressed isn't one being set.)
		if (screen !== "keys") this.waiting = null;
		if (screen !== "title") this.titleNote = "";
		if (this.keeper) paintSoon(this.wantedSoon(screen, this.keeper));
		this.screen = screen;
		this.namedAt = keysVersion;
		this.deafUntil = 0;
		// (What's pressed from here on is the menu's, or the fight's again.)
		this.app.inMenu = screen !== "none";
		this.showPause();
		this.el.hidden = screen === "none";
		this.el.dataset.screen = screen;
		this.written = this.html(screen);
		this.el.innerHTML = this.written;
		this.el.setAttribute("role", screen === "title" ? "main" : "dialog");
		this.el.setAttribute("aria-label", this.el.querySelector("h1, h2")?.textContent ?? "Menu");
		this.tell();
		const first = this.el.querySelector<HTMLButtonElement>("button[data-first]") ?? this.el.querySelector("button");
		// (Opened at the top, whichever button has the focus: Back, at the foot of a long screen, had it scrolled
		// to the bottom.)
		first?.focus({ preventScroll: true });
		this.el.scrollTop = 0;
		// (Its end fades out while there's more of it: how else would anyone know?)
		const body = this.body;
		if (!body) return;
		body.scrollTop = kept;
		// (What it would open on is further down than there's room for: it's the foot of it, then, which is always in view.)
		if (first && body.contains(first) && first.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom + 1)
			(
				this.el.querySelector<HTMLButtonElement>(".menu-foot button.on") ??
				this.el.querySelector<HTMLButtonElement>(".menu-foot button")
			)?.focus({ preventScroll: true });
		const more = () => body.classList.toggle("more", this.unread(body, 1) > READ.end);
		body.addEventListener("scroll", more, { passive: true });
		more();
	}

	/**
	 * What's to be painted while they look round, so that no fight has to wait for it: whatever whoever they're about to
	 * meet wears (whoever's next, and with the map up then all the rest), and what's drawn on the suits they have on.
	 */
	private wantedSoon(screen: Screen, keeper: Keeper): string[] {
		const map = screen === "block";
		const next = map ? this.pickedPlace(keeper).owner?.id : screen === "daily" ? keeper.daily.opponent.id : null;
		const met = [...GEAR_NAMES.filter((name) => name === next), ...GEAR_NAMES.filter((name) => map && name !== next)];
		// (Being chosen, a hero's to be seen in any suit of theirs; and one just won is there to be tried on.)
		const suits =
			screen === "select"
				? suitsFor(this.app.heroDef(this.hero).name)
				: screen === "result"
					? (keeper.last?.news.suits ?? [])
					: [];
		const drawn = [...this.app.suits.values(), ...suits].flatMap(({ make }) => (make ? [make.pattern] : []));
		return [...met.map(gearPainting), ...drawn.map(patternPainting)];
	}

	/** The pause button's there with no menu up and the screen in hand. */
	private showPause(): void {
		const on = !this.open && inHand() === "touch";
		if (this.pauseButton && this.pauseButton.hidden === on) this.pauseButton.hidden = !on;
	}

	/**
	 * What a button did ("Copied."), for whoever has the page read out to them. It goes in a line of its own that's always
	 * there: one that comes with the rest of a screen, already written, is passed over.
	 */
	private tell(): void {
		const text = [...this.el.querySelectorAll("[data-said]")].map((e) => e.textContent?.trim()).join(" ");
		if (!this.teller || text === this.told) return;
		this.told = text;
		this.teller.textContent = "";
		window.clearTimeout(this.telling);
		// (A moment after the button that has the focus is said again, not over it.)
		if (text)
			this.telling = window.setTimeout(() => {
				if (this.teller) this.teller.textContent = text;
			}, 100);
	}

	/**
	 * They've picked up the other device: the same screen written again, naming its buttons, with the same one chosen,
	 * as far down it as it was. (A key being changed isn't any more.) One that names none is left as it is: somebody
	 * may be in the middle of copying a code off it.
	 */
	private changeOver(): void {
		this.namedAt = keysVersion;
		this.waiting = null;
		this.keysNote = "";
		if (this.html(this.screen) === this.written) return;
		const at = document.activeElement;
		const { do: what, arg } = at instanceof HTMLButtonElement && this.el.contains(at) ? at.dataset : {};
		const [deaf, down] = [this.deafUntil, this.body?.scrollTop ?? 0];
		this.show(this.screen);
		this.deafUntil = deaf;
		if (this.body) this.body.scrollTop = down;
		this.buttons()
			.find((b) => b.dataset.do === what && b.dataset.arg === arg)
			?.focus({ preventScroll: true });
	}

	/** What the screen says, over the buttons at its foot: the part that scrolls (null: the title, which has no panel). */
	private get body(): HTMLElement | null {
		return this.el.querySelector(".menu-body");
	}

	/** How much more of it there is, up (-1) or down (1) from what's in view (px). */
	private unread(body: HTMLElement, way: 1 | -1): number {
		return way > 0 ? body.scrollHeight - body.clientHeight - body.scrollTop : body.scrollTop;
	}

	/**
	 * A screen nobody asked for, over a fight they may still be pressing buttons in: for a moment it answers only to
	 * the mouse, so a punch thrown as it comes up doesn't pick whatever is on it.
	 */
	private bringUp(screen: Screen): void {
		this.show(screen);
		this.deafUntil = performance.now() + SETTLE;
		this.heldOver = this.down;
	}

	private get settling(): boolean {
		return performance.now() < this.deafUntil;
	}

	/** The fight asked for couldn't be started: the title again, saying so. */
	noStart(): void {
		this.titleNote =
			"That fight couldn't be started, so here's the title again. If it won't start next time, reload the page.";
		this.show("title");
	}

	/** Called every frame: brings up the result when a match ends. */
	update(): void {
		// (One of two people's gamepads has gone, or is back; or they've taken up another, which is all that press does.
		// Asked before the screen is written again for what's in hand, which would have it as nothing new.)
		const gone = this.screen === "pause" && (this.app.pair?.missing ?? null) !== this.goneShown;
		// (Where it's the keys that are being changed, picking up the gamepad is all that press does: what was chosen was a key.)
		const other = this.open && this.namedAt !== keysVersion;
		if (other) this.changeOver();
		this.showPause();
		this.readPads(gone || (other && this.screen === "keys"));
		if (gone) this.show("pause");
		else if (this.screen === "two") this.seated();
		else if (this.screen === "select" || this.screen === "terms") this.stands();
		else if (this.screen === "moves" && this.app.backdrop) this.stands();
		// (Or all there is of one being watched has been.)
		const over = this.app.match?.phase === "matchOver" || this.app.watching?.over === true;
		if (over && !this.shownResult) this.bringResult();
		if (!over) this.shownResult = false;
		// Every lesson done (or skipped): said so, and remembered, so the title stops putting the lessons first. (A drill
		// is only the one: that isn't remembered.)
		// (And the situations' last: back to the list they're on, where the ones done are ticked.)
		if (this.app.situations && this.app.lesson?.over && this.screen === "none") this.bringUp("challenges");
		else if (this.app.mode === "lesson" && this.app.lesson?.over && this.screen === "none") {
			if (!this.app.drill) remember("fight.learned", "1");
			this.bringUp(this.app.drill ? "drilled" : "learned");
		}
		// A movie over: back to the list of them (over the end card's black).
		const ended = this.app.mode === "movie" && this.app.movie?.over === true;
		if (ended && !this.shownMovieEnd && this.screen === "none") this.show("movie");
		this.shownMovieEnd = ended;
	}

	/** The match is over: its result (a new one, with nothing said yet of a clip of it, or copied). */
	private bringResult(): void {
		this.shownResult = true;
		this.note = "";
		this.byHand = "";
		this.clipNote = "";
		this.clipWaiting = false;
		// (Written down now, with nothing going on, not as its last blow landed.)
		const tape = this.app.tapeOf(this.keeper?.today ?? new Date().toISOString().slice(0, 10));
		this.fought = tape && writeTape(tape);
		if (this.fought) this.shelf?.put(this.fought);
		this.bringUp(this.app.mode === "watch" ? "watched" : "result");
		if (this.app.mode !== "match") return;
		this.keeper?.told();
		// (The next match is at the level this one has moved to, unless they choose another.)
		if (this.app.kind === "match") this.level = this.app.nextLevel ?? this.level;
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
		const m = this.app.match;
		if (this.screen === "none" && !this.app.backdrop) {
			// (Once it's decided there's nothing left to wait for, or to take back: on to the result.)
			if (m?.decided) {
				m.hurry();
				return;
			}
			this.app.settings.paused = true;
			this.note = "";
			this.byHand = "";
			this.show("pause");
		} else if (this.settling) return;
		// (Sitting down to a fight, whoever has the keyboard takes back that they're ready, and then gets up.)
		else if (this.screen === "two" && this.seatPress("keyboard", "back")) return;
		else if (this.screen === "pause") this.act("resume");
		else if (this.screen === "sure") this.act("notSure");
		else if (this.screen === "moves") this.act("closeMoves");
		else if (this.screen === "keys") {
			// (Waiting for a key: that's off, and nothing changes.)
			if (this.waiting) this.act("rebind");
			else this.act("controls");
		} else if (this.screen === "access") this.act("options");
		else if (this.screen === "terms") this.act("select");
		else if (this.screen === "controls" || this.screen === "options") this.act("back");
		else if (
			[
				"select",
				"two",
				"daily",
				"block",
				"challenges",
				"records",
				"movie",
				"learned",
				"drilled",
				"sent",
				"watched",
			].includes(this.screen)
		)
			this.act("title");
		else if (this.screen === "ladder" || this.screen === "survival") this.act("block");
		else if (this.screen === "fights") this.act("fightsBack");
		else if (this.screen === "checking") this.act("stopFilm");
	}

	/** Whoever was playing isn't there (another window has the keyboard, or the gamepad has gone): the fight waits. */
	away(): void {
		if (!this.open && this.app.played) this.escape();
	}

	/**
	 * M (or View): the move list, from a fight (which waits meanwhile: it's a long read, and the opponent didn't stop for it),
	 * the pause menu or the controls. Again, and it's away. Not in a movie, which has nobody playing.
	 */
	moveList(): void {
		if (this.screen === "moves") this.act("closeMoves");
		else if (this.screen === "pause" || this.screen === "controls") this.act("moves");
		else if (!this.open && !this.app.backdrop && this.app.mode !== "movie" && this.app.match?.phase !== "matchOver")
			this.act("moves");
	}

	/** (Without the few that are only there for the mouse, where the keys do the same another way.) */
	private buttons(): HTMLButtonElement[] {
		return [...this.el.querySelectorAll<HTMLButtonElement>('button:not([disabled]):not([tabindex="-1"])')];
	}

	/**
	 * Move the choice: to the next row of buttons (up and down), or along this row (left and right). Buttons
	 * side by side share a `data-row`; ones with none are a row where they've been laid out side by side (on a
	 * short screen), and otherwise each a row of its own. Up and down also read a long screen: see `onward`.
	 */
	private step(by: 1 | -1, sameRow: boolean): void {
		const buttons = this.buttons();
		const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
		if (at >= 0 && !sameRow && this.body) {
			this.onward(buttons, at, by, this.body);
			return;
		}
		this.choose(at < 0 ? buttons[by > 0 ? 0 : buttons.length - 1] : this.nextTo(buttons, at, by, sameRow, true));
	}

	/** Choose this one (if there is one): it's brought into view. */
	private choose(b: HTMLButtonElement | undefined): void {
		if (!b) return;
		b.focus();
		// (Again, now it's been come to: what's said of whoever's chosen, further up, may have grown a line by it, and put
		// it out of view.)
		b.scrollIntoView({ block: "nearest" });
		this.onSound?.("move");
	}

	/**
	 * The next button that way in the same row as the one at `at`, or else in another; `round`: past the end, from the
	 * start. (Of rows with columns to them, the one in its own column; of a row that's one choice, the one that's chosen.)
	 */
	private nextTo(
		buttons: readonly HTMLButtonElement[],
		at: number,
		by: 1 | -1,
		sameRow: boolean,
		round: boolean,
	): HTMLButtonElement | undefined {
		const here = buttons[at] as HTMLButtonElement;
		const inRow = (b: HTMLButtonElement) => {
			if (here.dataset.row || b.dataset.row) return here.dataset.row === b.dataset.row;
			const [p, q] = [here.getBoundingClientRect(), b.getBoundingClientRect()];
			return Math.abs(p.top - q.top) < p.height / 2;
		};
		for (let n = 1; n < buttons.length; n++) {
			const i = at + by * n;
			if (!round && (i < 0 || i >= buttons.length)) return undefined;
			const b = buttons[(i + buttons.length) % buttons.length];
			if (!b || inRow(b) !== sameRow) continue;
			if (sameRow) return b;
			const { row, col, do: what } = b.dataset;
			const under = (x: HTMLButtonElement) => x.dataset.row === row && x.dataset.col === here.dataset.col;
			if (col && here.dataset.col) return buttons.find(under) ?? b;
			const alike = buttons.filter((x) => row && x.dataset.row === row && x.dataset.do === what);
			const chosen = alike.filter((x) => x.getAttribute("aria-pressed") === "true");
			return chosen.length === 1 ? chosen[0] : b;
		}
		return undefined;
	}

	/**
	 * Up or down on a screen with a panel. To the next row of buttons, if that's in view or nearly; but where it's
	 * further on, or there's only the rest of the text that way, a step of reading instead, till there's no more to
	 * read. So all of a long screen can be read and every button got to with keys or a gamepad, and whatever is chosen
	 * is always in view: read away from it, and the choice goes to the foot, which never moves. (Controls once opened
	 * with Back chosen, out of sight below, and nothing could bring it or the middle of the list into view.)
	 */
	private onward(buttons: readonly HTMLButtonElement[], at: number, by: 1 | -1, body: HTMLElement): void {
		const here = buttons[at] as HTMLButtonElement;
		const view = body.getBoundingClientRect();
		const page = view.height * READ.step;
		// (A button that a step would bring just into view is come to instead: going by the last pixel, one that was exactly
		// so far down was read past, and never come to.)
		const near = page + 2;
		const foot = buttons.find((b) => !body.contains(b));
		const more = this.unread(body, by) > READ.end;
		/** How far out of view a button is, that way (px; not at all if it's 0 or less). */
		const beyond = (b: HTMLButtonElement) => {
			const r = b.getBoundingClientRect();
			return by > 0 ? r.bottom - view.bottom : view.top - r.top;
		};
		const read = (then = here) => {
			// (By the page's own pixels, which are bigger than the window's with the words made bigger: half as far again, it
			// went past buttons that hadn't been in view yet.)
			body.scrollTop += (by * page) / pageSize();
			const r = then.getBoundingClientRect();
			const seen = !body.contains(then) || (r.top >= view.top && r.bottom <= view.bottom);
			if (seen && then === here) this.onSound?.("move");
			else this.choose(seen ? then : foot);
		};
		const next = this.nextTo(buttons, at, by, false, false);
		if (next && body.contains(next)) {
			if (beyond(next) <= near) this.choose(next);
			else read();
			return;
		}
		if (next && !body.contains(here)) this.choose(next);
		else if (next) {
			// (Off the last of the screen's own buttons, to the foot: with what's written under them.)
			if (more) read(next);
			else this.choose(next);
		} else {
			// Nothing further that way but what's left to read, or, down from the foot, buttons not yet come to. (By more
			// than the fraction of a pixel a row at the very end can stick out by: it was come to over and over.)
			const coming = by > 0 && buttons.find((b) => body.contains(b) && beyond(b) > 1);
			if (coming && beyond(coming) <= near) this.choose(coming);
			else if (more) read();
			else this.choose(this.nextTo(buttons, at, by, false, true));
		}
	}

	/** Press the chosen button. */
	private press(): void {
		const b = document.activeElement as HTMLElement | null;
		if (b instanceof HTMLButtonElement && this.el.contains(b)) b.click();
	}

	private key(e: KeyboardEvent): void {
		if (!this.open || this.settling || e.ctrlKey || e.metaKey || e.altKey) return;
		// (Where it's a gamepad's buttons that are being changed, a key says they've gone back to the keyboard, and no more.)
		if (this.screen === "keys" && inHand() !== "keyboard" && this.app.human.keyed) {
			e.preventDefault();
			return;
		}
		if (this.waiting && e.code !== "Escape") {
			e.preventDefault();
			this.takeKey(this.waiting, e.code);
			return;
		}
		const seat = this.screen === "two" ? SEAT_KEYS[e.code] : undefined;
		// (What picks, held down, picks once: the press that sat them down would say they were ready as well.)
		if (seat && ((seat === "pick" && e.repeat) || this.seatPress("keyboard", seat))) {
			e.preventDefault();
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
		const had = boundTo(code);
		const given = rebind(action, code);
		if (given) remember("fight.keys", keysToSave());
		this.taken(action, keyName(code), given, had);
	}

	/** The same, for a gamepad's button. */
	private takeButton(action: Action, button: number): void {
		const had = padBoundTo(button);
		const given = rebindPad(action as ButtonName, button);
		if (given) remember("fight.pad", padToSave());
		this.taken(action, this.padName(button), given, had);
	}

	/** Say what came of it, with the same action still chosen. */
	private taken(action: Action, pressed: string, given: boolean, had: Action | null): void {
		const name = (a: Action) => ACTIONS.find((x) => x.action === a)?.name ?? a;
		if (!given) this.keysNote = `${pressed} is kept: ${keptKeys()}.`;
		else
			this.keysNote =
				had && had !== action
					? `${name(action)} is ${pressed}, and ${name(had)} has ${keyFor(had)} instead.`
					: `${name(action)} is ${pressed}.`;
		this.waiting = null;
		this.onSound?.("pick");
		this.show("keys");
		this.el.querySelector<HTMLButtonElement>(`button[data-do="rebind"][data-arg="${action}"]`)?.focus();
	}

	/** A button of the gamepad in hand, as it's drawn. */
	private padName(button: number): string {
		const make = inHand();
		return make === "keyboard" || make === "touch" ? "" : padPicture(button, make);
	}

	/**
	 * The gamepads, once a frame: the one being played with, or with two people playing, each one's own (and as they sit
	 * down to it, whatever there is).
	 */
	private readPads(deaf = false): void {
		const { human, pair } = this.app;
		if (this.screen === "two") for (const pad of connected()) this.readSeat(pad);
		else if (pair) for (const pad of connected().filter((p) => pair.has(p.index))) this.readPad(pad, deaf);
		else if (human.gamepad.pad) this.readPad(human.gamepad.pad, deaf);
	}

	/** What has gone down on this one since it was last read (a bit a button), which way it's pushed, and whether that's a step that way. */
	private look(pad: Gamepad): { fresh: number; dir: PadRead["dir"]; move: boolean } {
		const was = this.pads.get(pad.index) ?? { dir: "", buttons: 0, repeatAt: 0 };
		this.pads.set(pad.index, was);
		const buttons = heldOn(pad);
		const fresh = buttons & ~was.buttons;
		was.buttons = buttons;
		const held = (i: number) => (buttons >> i) & 1;
		const [up, down, left, right] = DPAD.map(held) as [number, number, number, number];
		const x = (pad.axes[0] ?? 0) + right - left;
		const y = (pad.axes[1] ?? 0) + down - up;
		const dir = Math.abs(y) > 0.55 ? (y > 0 ? "down" : "up") : Math.abs(x) > 0.55 ? (x > 0 ? "right" : "left") : "";
		const now = performance.now() / 1000;
		let move = false;
		if (dir !== was.dir) {
			was.dir = dir;
			was.repeatAt = now + PAD_REPEAT.first;
			move = dir !== "";
		} else if (dir !== "" && now >= was.repeatAt) {
			was.repeatAt = now + PAD_REPEAT.next;
			move = true;
		}
		return { fresh, dir, move };
	}

	/**
	 * Two people sitting down: any button on a gamepad that's nobody's takes the first side there is (but the one that goes
	 * back, which is out of here), and from then on it's theirs.
	 */
	private readSeat(pad: Gamepad): void {
		const { seats } = this;
		// (Whoever presses first, if they both do at once: the other's is for the screen as it is then.)
		const { fresh, dir, move } = this.look(pad);
		if (!seats || (!fresh && !move)) return;
		const back = ((fresh >> PAD_BACK) & 1) === 1;
		if (seats.side(pad.index) !== null) {
			// (The D-pad chooses, as the stick does.)
			if (DPAD.reduce((left, i) => left & ~(1 << i), fresh)) this.seatPress(pad.index, back ? "back" : "pick");
			else if (move && (dir === "left" || dir === "right")) this.seatPress(pad.index, dir);
		} else if (back) this.act("title");
		else if (fresh && seats.free !== null) this.sit(pad.index, seats.free);
	}

	/** Somebody takes this side, with what they've got. */
	private sit(on: PlaysOn, side: 0 | 1): void {
		if (!this.seats?.sit(on, side)) return;
		this.onSound?.("pick");
		this.show("two");
	}

	/** Something pressed on this by whoever has sat down with it: true if somebody has. */
	private seatPress(on: PlaysOn, key: SeatKey): boolean {
		const did = this.seats?.press(on, key) ?? null;
		if (!did) return false;
		this.onSound?.(did);
		this.seatsStand();
		return true;
	}

	/** How it stands with the two of them: the fight, if they're both ready, or else on the screen. */
	private seatsStand(): void {
		const set = this.seats?.set;
		if (!set) {
			this.show("two");
			return;
		}
		this.show("none");
		void this.app.startVersus(set.heroes, set.on);
	}

	/** Anybody whose gamepad has gone isn't sat down any more. */
	private seated(): void {
		const { seats } = this;
		if (!seats) return;
		const there = connected();
		for (const i of [0, 1] as const) {
			const { on } = seats.seats[i];
			if (typeof on !== "number" || there.some((p) => p.index === on)) continue;
			seats.leave(i);
			this.show("two");
		}
	}

	/**
	 * A gamepad: the stick or D-pad moves the choice (repeating while held), A picks, B goes back, Start pauses and
	 * resumes, and View shows the move list. Changing its buttons, the next to go down is the one that's wanted (Start:
	 * not now). `deaf`: what's pressed this frame is nothing to it.
	 */
	private readPad(pad: Gamepad, deaf: boolean): void {
		const seen = this.look(pad);
		const { dir, move } = seen;
		const fresh = deaf ? 0 : seen.fresh;
		const pressed = (i: number) => ((fresh >> i) & 1) === 1;
		if (pressed(START)) {
			this.escape();
			return;
		}
		if (this.waiting) {
			if (fresh) this.takeButton(this.waiting, 31 - Math.clz32(fresh & -fresh));
			return;
		}
		if (pressed(BACK)) {
			this.moveList();
			return;
		}
		if (!this.open || this.settling || deaf) return;
		if (move) this.step(dir === "down" || dir === "right" ? 1 : -1, dir === "left" || dir === "right");
		if (pressed(PAD_PICK)) this.press();
		else if (pressed(PAD_BACK)) this.escape();
	}

	/**
	 * Copy something, and say so once the browser has (it can refuse, and takes a moment to say). If it won't, the
	 * thing itself is shown, to be copied by hand. `button` is the one that was pressed (what it does, and after a colon
	 * what with), which keeps the focus.
	 */
	private copy(text: string | null | undefined, button: string, done = "Copied."): void {
		if (!text) return;
		const screen = this.screen;
		const say = (note: string, byHand = "") => {
			if (this.screen !== screen) return;
			this.note = note;
			this.byHand = byHand;
			this.show(screen);
			const at = byHand ? "textarea" : `button[data-do="${button.replace(":", '"][data-arg="')}"]`;
			this.el.querySelector<HTMLElement>(at)?.focus();
			this.el.querySelector("textarea")?.select();
		};
		const copied = navigator.clipboard?.writeText(text);
		const wont = () => say("This browser won't copy it for you. Here it is, to copy by hand:", text);
		if (copied) copied.then(() => say(done), wont);
		else wont();
	}

	/**
	 * A fight, by what a button of its has with it: its place on the shelf, or the one just fought, being watched, or sent.
	 */
	private fightAt(arg: string | undefined): string | null {
		if (arg === "fought") return this.fought;
		if (arg === "watched") return this.watched;
		if (arg === "sent") return this.sent;
		return this.shelf?.fights[Number(arg)]?.text ?? null;
	}

	/**
	 * Somebody has sent a fight: the address they gave has it (see `linkTo`). It's told of on a screen of its own, from the
	 * title: in the middle of something else, once they're back there.
	 */
	openLink(text: string): void {
		this.sent = text;
		if (this.app.backdrop) {
			this.note = "";
			this.byHand = "";
			this.show("sent");
		}
	}

	/** What was sent has been seen to: the address is the game's own again. */
	private linkDone(): void {
		this.sent = null;
		if (location.hash) history.replaceState(null, "", location.pathname + location.search);
	}

	/** Watch a fight again: at once, if it was fought by this very game's rules; otherwise once it's found to come out right. */
	private async watchFight(text: string): Promise<void> {
		const { app } = this;
		const from = this.screen;
		const cant = (why: keyof typeof CANT) => {
			this.note = CANT[why];
			this.show(from);
		};
		const tape = readTape(text);
		if (typeof tape === "string") {
			cant(tape);
			return;
		}
		// (Brick walls are laid as the page is made, or not: it's made again, on this fight, if that's not as it had them.)
		const { brickwork } = (tape.rounds[0] as TapedRound).start;
		if (brickwork !== app.settings.brickwork) {
			const url = new URL(linkTo(tape, location.href).link);
			url.search = location.search;
			url.searchParams.set("bricks", brickwork ? "1" : "0");
			url.hash = `fight=${text}`;
			location.assign(url);
			return;
		}
		if (!sameRules(text)) {
			this.show("checking");
			this.checking = new AbortController();
			const { signal } = this.checking;
			const same = await holds(tape, {
				signal,
				onProgress: (done) => this.filmProgress(done),
				breathe: () => new Promise((r) => setTimeout(r, 0)),
			}).catch(() => false);
			this.checking = null;
			if (!same) {
				if (signal.aborted) this.show(from);
				else cant("changed");
				return;
			}
		}
		this.linkDone();
		this.watched = text;
		this.show("none");
		await app.watch(tape);
	}

	private act(what: string, arg?: string): void {
		const app = this.app;
		this.onSound?.(what === "back" || what === "title" || what === "closeMoves" ? "back" : "pick");
		switch (what) {
			case "select":
				this.show("select");
				break;
			case "hero":
				this.hero = this.heroAt(arg);
				if (this.against === this.hero) this.against = null;
				this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="hero"][data-arg="${this.hero}"]`)?.focus();
				// (And they throw the hardest blow they have.)
				void app.choose(whoStands(app, this.keeper, this.picks, null), true);
				break;
			case "level":
				this.level = (arg as Difficulty) ?? "normal";
				this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="level"][data-arg="${this.level}"]`)?.focus();
				break;
			case "follow":
				this.keeper?.follow(!this.keeper.follows);
				this.show("select");
				this.el.querySelector<HTMLButtonElement>('button[data-do="follow"]')?.focus();
				break;
			case "against":
				this.against = opponentById(arg ?? "")?.id ?? this.heroAt(arg);
				this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="against"][data-arg="${this.against}"]`)?.focus();
				break;
			case "two":
				// (From a fight of theirs they're both still there, to choose again; from the title it may be anybody, with
				// anything, so nobody is yet, as the heroes chosen last. What's held on a gamepad now, to get here, takes no side.)
				if (this.screen === "title" || !this.seats) {
					const [one, two] = this.seats?.seats.map((s) => s.hero) ?? [];
					this.seats = new Seats(app.fighterDefs.length, one ?? this.hero, two ?? this.hero + 1);
				}
				this.seats.again();
				for (const pad of connected()) this.look(pad);
				this.seated();
				this.show("two");
				break;
			case "sit":
				// (A button on the screen: whoever has the keyboard, or the mouse that goes with it.)
				this.sit("keyboard", arg === "1" ? 1 : 0);
				break;
			case "ready": {
				const seat = this.seats?.seats[arg === "1" ? 1 : 0];
				if (seat) seat.ready = !seat.ready;
				this.seatsStand();
				break;
			}
			case "seatHero": {
				const [side, hero] = (arg ?? "").split(":");
				this.seats?.choose(side === "1" ? 1 : 0, this.heroAt(hero));
				this.show("two");
				break;
			}
			case "terms":
				this.show("terms");
				break;
			case "term": {
				const [which = "", value = ""] = (arg ?? "").split(":");
				this.terms = readTerms({ ...this.terms, [which]: which === "wins" ? Number(value) : value });
				this.show("terms");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="term"][data-arg="${arg}"]`)?.focus();
				break;
			}
			case "fight":
				this.show("none");
				void app.startMatch(this.hero, this.level, this.against, this.terms);
				break;
			case "rematch":
				this.show("none");
				void app.rematch();
				break;
			case "leave":
				// (Today's fight again, or a climb or a run given up: asked first, since it counts.)
				this.leaving = { how: arg === "again" ? "again" : "giveUp", from: this.screen };
				this.show("sure");
				break;
			case "notSure":
				this.show(this.leaving.from);
				break;
			case "sure":
				app.giveUp();
				if (this.leaving.how === "again") {
					this.show("none");
					void app.rematch();
				} else if (this.leaving.how === "title") this.toTitle();
				else this.bringResult();
				break;
			case "daily":
			case "block":
			case "ladder":
			case "survival":
			case "challenges":
			case "records":
				this.note = "";
				this.byHand = "";
				// (The map opens with what's next picked; come back to, as it was. Survival is spent where the player was
				// looking, if that's theirs.)
				if (what === "block" && this.screen !== "ladder" && this.screen !== "survival") this.spot = null;
				if (what === "survival" && this.keeper) {
					const at = this.pickedPlace(this.keeper);
					this.nightAt = (this.screen === "block" && isHeld(this.keeper.profile, at) ? at : HOME).by;
				}
				this.show(what);
				break;
			case "spot":
				// (Pressed again, it's on to what there is to do there.)
				if (this.keeper && this.pickedPlace(this.keeper).by === arg)
					this.el.querySelector<HTMLButtonElement>("button[data-first]")?.focus();
				else {
					this.spot = arg ?? null;
					this.show("block");
					this.el.querySelector<HTMLButtonElement>(`button[data-do="spot"][data-arg="${arg}"]`)?.focus();
				}
				break;
			case "blockHero":
				this.ladderHero = this.heroAt(arg);
				this.show("block");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="blockHero"][data-arg="${this.ladderHero}"]`)?.focus();
				break;
			case "takePlace": {
				const place = placeBy(arg ?? "");
				if (!place || !this.keeper || toOpen(this.keeper.profile, place) > 0) break;
				this.show("none");
				void app.startPlace(this.ladderHero, place, fightOn(this.keeper.profile, place));
				break;
			}
			case "night":
				this.nightAt = placeBy(arg ?? "")?.by ?? HOME.by;
				this.show("survival");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="night"][data-arg="${this.nightAt}"]`)?.focus();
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
				void app.startSurvival(this.ladderHero, this.nightAt);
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
			case "showTrial":
				this.show("none");
				app.settings.paused = false;
				void app.showTrial();
				break;
			case "situation":
				this.show("none");
				void app.startSituation(Number(arg));
				break;
			case "dummy":
			case "dummyAI":
			case "place":
				// (Training's, from its pause menu: it stays up, with the same one chosen.)
				if (what === "place") void app.trainAt(Number(arg));
				else if (what === "dummy") app.settings.opponent = (arg as DummyMode | undefined) ?? "stand";
				else {
					app.settings.opponent = "ai";
					app.settings.difficulty = (arg as Difficulty | undefined) ?? "normal";
				}
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="${what}"][data-arg="${arg}"]`)?.focus();
				break;
			case "suit":
				// (One that's locked is only shown: to a finger, too, which hasn't come to it first.)
				if (arg && this.keeper?.wear(arg)) this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="suit"][data-arg="${arg}"]`)?.focus();
				break;
			case "tryOn": {
				// (Off a result: the suit it won, on whoever it's for, and theirs to fight in from here.)
				const suit = suitById(arg);
				if (!suit || !this.keeper?.wear(suit.id)) break;
				this.hero = this.heroAt(String(this.placeOf(suit.hero)));
				if (this.against === this.hero) this.against = null;
				this.show("select");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="suit"][data-arg="${suit.id}"]`)?.focus();
				break;
			}
			case "share":
				this.copy(this.keeper?.last?.day?.share, what);
				break;
			case "copyCode":
				if (this.keeper) this.copy(exportCode(this.keeper.profile), what);
				break;
			case "copyUnread":
				this.copy(this.keeper?.unreadText, what);
				break;
			case "loadCode": {
				if (!this.keeper) break;
				const code = window.prompt("Paste a save code:");
				if (code === null) break;
				const p = importCode(code);
				if (p) {
					this.keeper.replace(p);
					this.meet(this.keeper);
				}
				this.note = p ? "Loaded." : "That isn't a save code.";
				this.byHand = "";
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
			case "fights":
				this.fightsFrom = this.screen === "movie" ? "movie" : "records";
				this.note = "";
				this.byHand = "";
				this.show("fights");
				break;
			case "fightsBack":
				this.show(this.fightsFrom);
				break;
			case "leaveFight":
				// (Done with watching this one: back to the list, over the title's own fight.)
				this.note = "";
				this.byHand = "";
				this.fightsFrom = "records";
				this.show("fights");
				void app.toTitle();
				break;
			case "watchFight": {
				const text = this.fightAt(arg);
				if (text) void this.watchFight(text);
				break;
			}
			case "sendFight": {
				const text = this.fightAt(arg);
				const tape = text && readTape(text);
				if (!tape || typeof tape === "string") break;
				// (Too long for a chat message, it's the last round of it first, and all of it if that's asked for.)
				const again = this.cutShort === text;
				const to = linkTo(tape, location.href, again);
				this.cutShort = to.whole ? null : text;
				this.copy(to.link, `${what}:${arg}`, linkSaid(to, again));
				break;
			}
			case "keepFight": {
				const text = this.fightAt(arg);
				if (!text || !this.shelf) break;
				const keep = !this.shelf.find(text)?.kept;
				// (One of the player's own is there already. What isn't is somebody else's.)
				if (keep && !this.shelf.find(text)) this.shelf.put(text, arg !== "fought");
				const done = this.shelf.keep(text, keep);
				this.byHand = "";
				this.note = !done
					? `There's room to keep ${REPLAYS.kept}: let one of them go first.`
					: keep
						? "Kept. It's with your fights, in Records."
						: "";
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="${what}"][data-arg="${arg}"]`)?.focus();
				break;
			}
			case "dropFight": {
				const text = this.fightAt(arg);
				if (text) this.shelf?.drop(text);
				this.show(this.screen);
				break;
			}
			case "watchFrom":
				app.watchFrom((arg as WatchedFrom | undefined) ?? "one");
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="${what}"][data-arg="${arg}"]`)?.focus();
				break;
			case "pace":
				app.settings.timeScale = Number(arg) || 1;
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="${what}"][data-arg="${arg}"]`)?.focus();
				break;
			case "film": {
				const scene = sceneById(arg);
				if (scene) this.onFilm?.(scene);
				break;
			}
			case "stopFilm":
				this.checking?.abort();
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
				// (Only the title and the pause menu lead here. Back to these from a screen further on, the keys or the
				// move list, they keep where they came from: it once became that screen, and there was no way out.)
				if (this.screen === "title" || this.screen === "pause") this.backTo = this.screen;
				this.show(what);
				break;
			case "access":
				this.show("access");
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
				const at = LOOK_NAMES.indexOf(this.chosen.look);
				this.chosen.look = LOOK_NAMES[(at + 1) % LOOK_NAMES.length] ?? "gritty";
				remember("fight.look", this.chosen.look);
				this.reload(what);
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
			case "bricks":
				// Brickwork is part of every fight's city: a change is a reload (and it's remembered).
				this.chosen.bricks = !this.chosen.bricks;
				remember("fight.bricks", this.chosen.bricks ? "on" : "off");
				this.reload(what);
				break;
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
				if (inHand() === "keyboard") {
					resetKeys();
					remember("fight.keys", keysToSave());
				} else {
					resetPad();
					remember("fight.pad", padToSave());
				}
				this.waiting = null;
				this.keysNote = `The usual ${inHand() === "keyboard" ? "keys" : "buttons"} again.`;
				this.show("keys");
				this.el.querySelector<HTMLButtonElement>('button[data-do="resetKeys"]')?.focus();
				break;
			case "moves":
				// (Over a fight or its pause menu, the list of whoever player 1 is there; of whoever's being chosen; or, from the
				// title's, of the hero last chosen.)
				this.movesHero = !app.backdrop
					? this.placeOf(app.sim.fighters[0].def.name)
					: this.screen === "select"
						? this.hero
						: app.playerHero;
				this.movesFrom = this.screen;
				this.shown = null;
				if (this.screen === "none") this.wasPaused = app.settings.paused;
				app.settings.paused ||= this.screen === "none";
				this.show("moves");
				break;
			case "closeMoves":
				this.show(this.movesFrom);
				if (this.movesFrom === "none") app.settings.paused = this.wasPaused;
				break;
			case "movesHero":
				this.movesHero = this.heroAt(arg);
				this.shown = null;
				this.show("moves");
				this.el.querySelector<HTMLButtonElement>(`button[data-do="movesHero"][data-arg="${this.movesHero}"]`)?.focus();
				break;
			case "showMove":
				// (Pressed again, it's shown again.)
				this.shown = arg ?? null;
				for (const b of this.el.querySelectorAll<HTMLElement>('button[data-do="showMove"]')) {
					b.classList.toggle("on", b.dataset.arg === arg);
					b.setAttribute("aria-pressed", String(b.dataset.arg === arg));
				}
				void app.choose(this.standing, true);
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
			case "slide": {
				// A step up or down.
				const [which, way] = (arg ?? "").split(":");
				const { key, step } = LEVELS[which as keyof typeof LEVELS];
				const next = Math.round(Math.min(1, Math.max(0, app.settings[key] + Number(way) * step)) * 10) / 10;
				app.settings[key] = next;
				remember(`fight.${key}`, String(next));
				fitPage(app.settings.size);
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="slide"][data-arg="${arg}"]`)?.focus();
				break;
			}
			case "optimise":
			case "flashes":
			case "tapBlock":
			case "tapRun":
			case "outlines":
			case "rumble":
			case "touchBig":
			case "touchLeft":
				app.settings[what] = !app.settings[what];
				remember(`fight.${what}`, app.settings[what] ? "on" : "off");
				if (what === "rumble") this.onRumble?.();
				if (what === "optimise") this.onQuality?.();
				this.show(this.screen);
				this.el.querySelector<HTMLButtonElement>(`button[data-do="${what}"]`)?.focus();
				break;
			case "lesson":
				this.show("none");
				void app.startLesson();
				break;
			case "drill":
				if (!arg || !(arg in CAUSES)) break;
				this.show("none");
				void app.startDrill(arg as CauseId);
				break;
			case "skipLesson":
				app.skipLesson();
				app.settings.paused = false;
				this.show("none");
				break;
			case "learnedFight":
				// (The lessons over: a first real fight, against an opponent who goes easy.)
				this.level = "easy";
				this.against = null;
				this.terms = PLAIN_TERMS;
				this.show("none");
				void app.startMatch(app.playerHero, "easy");
				break;
			case "title":
				if (app.atStake) {
					this.leaving = { how: "title", from: this.screen };
					this.show("sure");
				} else this.toTitle();
				break;
		}
	}

	/** Back to the title (the page loaded again, if a look or brickwork chosen in the middle of a fight is waiting for it). */
	private toTitle(): void {
		// (A fight sent in the middle of something else has waited for this. One that has been seen to is done with.)
		if (this.screen === "sent") this.linkDone();
		if (this.reloadDue) {
			location.reload();
			return;
		}
		this.show(this.sent ? "sent" : "title");
		void this.app.toTitle();
	}

	/**
	 * A look or brickwork has been chosen: the page is loaded again to have it (without the one in the address, if there
	 * is one). In a fight that counts, or a run, that waits for the title: it would be the end of it.
	 */
	private reload(what: "look" | "bricks"): void {
		const url = new URL(location.href);
		url.searchParams.delete(what);
		if (!this.app.atStake) {
			location.replace(url.toString());
			return;
		}
		history.replaceState(null, "", url);
		const { look, brickwork } = this.app.settings;
		this.reloadDue = this.chosen.look !== look || this.chosen.bricks !== brickwork;
		this.show(this.screen);
		this.el.querySelector<HTMLButtonElement>(`button[data-do="${what}"]`)?.focus();
	}

	/** Training, paused: what the dummy does, or the AI in its place, and where. (The number keys do the first two as well.) */
	private practiceScreen(btn: Btn): string {
		const { settings, trainingAt } = this.app;
		const dummy = DUMMY_MODES.map((mode) =>
			btn(DUMMY_DOES[mode] ?? mode, "dummy", { arg: mode, on: settings.opponent === mode, row: "dummy" }),
		).join("");
		const ai = levelButtons(btn, "dummyAI", "ai", (d) => settings.opponent === "ai" && settings.difficulty === d);
		const places = STARTS.map(({ by }, i) =>
			btn(by, "place", { arg: String(i), on: i === trainingAt, row: "place" }),
		).join("");
		return panel(
			`<h2>Paused</h2>
			<h2>The practice dummy</h2>
			<div class="levels">${dummy}</div>
			<h2>Or the AI</h2>
			<div class="levels eight">${ai}</div>
			<h2>Where</h2>
			<div class="levels places">${places}</div>`,
			`<nav class="row">${btn("Resume", "resume", { first: true, row: "go" })}${btn("Move list", "moves", { row: "go" })}${btn("Controls", "controls", { row: "go" })}${btn("Options", "options", { row: "go" })}${btn("Quit to title", "title", { row: "go" })}</nav>`,
			"practice",
		);
	}

	/** The movies there are: watch one, or make a film of it. */
	private movieScreen(btn: Btn): string {
		const rows = SCENES.map((scene, i) => {
			const film = this.onFilm ? btn("Make a film", "film", { arg: scene.id, row: scene.id }) : "";
			return `<tr><td class="keys">${scene.title}</td><td>${scene.tagline} · ${scene.beats.length} beats</td><td>${btn("Watch", "watch", { arg: scene.id, row: scene.id, first: i === 0 })}${film}</td></tr>`;
		}).join("");
		const note = this.movieNote ? `<p class="menu-note" data-said>${this.movieNote}</p>` : "";
		return panel(
			`<h2>Movies</h2>
			<table>${rows}</table>
			<p class="menu-note">A fight played to a script, shot by a director: the script's own shots where it gives them, the director's where it doesn't. Making a film plays it again frame by frame and saves it as an MP4 (1920 × 800, 30 frames a second, with its sound); it takes a few minutes.</p>`,
			`${note}<nav class="row">${btn("Back", "title", { row: "go" })}${this.shelf ? btn("Your fights", "fights", { row: "go" }) : ""}</nav>`,
		);
	}

	/** How to get about the menus, on the device in hand (nothing: on a touch screen they're pressed). */
	private waysRound(): string {
		if (inHand() === "touch") return "";
		if (inHand() === "keyboard") return "W S or ↑ ↓ to choose · Enter or J to pick · or use a gamepad";
		return `${STICK} or ${CROSS} to choose · ${this.padName(PAD_PICK)} to pick · ${this.padName(PAD_BACK)} to go back`;
	}

	private html(screen: Screen): string {
		const app = this.app;
		const btn: Btn = (label, action, opts = {}) =>
			`<button data-do="${action}"${opts.arg !== undefined ? ` data-arg="${opts.arg}"` : ""}${opts.first ? " data-first" : ""}${opts.row ? ` data-row="${opts.row}"` : ""}${opts.on === undefined ? "" : ` aria-pressed="${opts.on}"`}${opts.on ? ' class="on"' : ""}${opts.disabled ? " disabled" : ""}${opts.locked ? ' aria-disabled="true"' : ""}>${label}</button>`;
		const keeper = this.keeper;
		switch (screen) {
			case "title": {
				// (The lessons first for someone who hasn't been through them; after Training once they have.)
				const learned = readSetting(browserStore(), "fight.learned") === "1";
				const learn = btn("Learn to fight", "lesson", { first: !learned });
				const ways = this.waysRound();
				return `<div class="menu-title"><h1>FIGHT<br><span>SIMULATOR</span></h1>
					${this.titleNote ? `<p class="menu-hint warn" role="alert">${this.titleNote}</p>` : ""}
					${keeper ? titleGreeting(keeper) : ""}
					<nav>${learned ? "" : learn}${
						// (The map has the ladder and survival on it, as well as the fights for its places.)
						keeper ? `${btn("Today's fight", "daily", { first: learned })}${btn("The block", "block")}` : ""
					}${btn("Fight", "select", { first: learned && !keeper })}${
						// (Two people need two things to play with: a phone alone has one.)
						touchOnly() ? "" : btn("Two players", "two")
					}${keeper ? btn("Challenges", "challenges") : ""}${btn("Training", "training")}${learned ? learn : ""}${btn("Cinematic mode", "cinematic")}${btn("Movies", "movie")}${keeper ? btn("Records", "records") : ""}${btn("Controls", "controls")}${btn("Options", "options")}</nav>
					${ways ? `<p class="menu-hint">${ways}</p>` : ""}</div>`;
			}
			case "select":
				return selectScreen(app, keeper, this.picks, btn);
			case "two":
				return this.seats ? twoScreen(this.seats, (def) => wearing(def, keeper?.suitOf(def.name)), btn) : "";
			case "terms":
				return termsScreen(this.terms, btn);
			case "controls": {
				const touch = inHand() === "touch";
				const keys = inHand() === "keyboard";
				const other = touch
					? "A gamepad will do as well, or a keyboard"
					: `For ${keys ? "a gamepad's" : "the keyboard's"}, press something on it`;
				return panel(
					`<h2>Controls</h2>
					<div class="drawn">${touch ? touchDrawing(app.settings.touchLeft) : ""}
					<table>${controls()
						.map(([k, v]) => `<tr><td class="keys">${k}</td><td>${v}</td></tr>`)
						.join("")}</table></div>
					<p class="menu-note">${other}: what's written here, and everywhere else, goes by whichever you last touched.</p>
					<p class="menu-note">A block beats a strike, until it's worn through. A grab beats a block, and a slower strike close up. A quick punch beats a grab. Two or more hits in a row pay a combo bonus, and the riskier the blow that opens them, the more.</p>`,
					`<nav class="row">${btn("Back", "back", { first: true, row: "go" })}${btn("Full move list", "moves", { row: "go" })}${btn(touch ? "Buttons" : `Change ${keys ? "keys" : "buttons"}`, "keys", { row: "go" })}</nav>`,
				);
			}
			case "keys": {
				// (There's nothing to set on a screen but how big its buttons are, and which thumb they're under.)
				if (inHand() === "touch") {
					const { touchBig, touchLeft } = app.settings;
					return panel(
						`<h2>Buttons</h2>
						<nav class="row">${btn(`Size: ${touchBig ? "bigger" : "usual"}`, "touchBig", { row: "buttons" })}${btn(
							`Under your ${touchLeft ? "left" : "right"} thumb`,
							"touchLeft",
							{ row: "buttons" },
						)}</nav>
						${touchDrawing(touchLeft)}
						<p class="menu-note">Bigger is as much bigger as your screen has room for. The stick's wherever you put your other thumb down.</p>`,
						`<nav class="row">${btn("Back", "controls", { first: true, row: "go" })}</nav>`,
						"narrow",
					);
				}
				const pad = inHand() !== "keyboard";
				const one = pad ? "button" : "key";
				const rows = (pad ? ACTIONS.filter((a) => a.action in PAD) : ACTIONS)
					.map((a) => {
						const waiting = this.waiting === a.action;
						return `<tr${waiting ? ' class="waiting"' : ""}><td>${a.name}</td><td class="keys">${waiting ? `press a ${one}…` : keyFor(a.action)}</td><td>${btn(waiting ? `Not now (${keyFor("pause")})` : "Change", "rebind", { arg: a.action, row: a.action })}</td></tr>`;
					})
					.join("");
				const note = this.keysNote ? `<p class="menu-note keys-note" data-said>${this.keysNote}</p>` : "";
				const rest = pad
					? `in the menus ${this.padName(PAD_PICK)} picks and ${this.padName(PAD_BACK)} goes back. The keyboard's keys are changed here too: press one.`
					: "the menus answer to the arrow keys and Enter as well. A gamepad's buttons are changed here too: press one.";
				return panel(
					`<h2>${pad ? "Buttons" : "Keys"}</h2>
					<table class="keys-table">${rows}</table>
					<p class="menu-note">Choose one, then press the ${one} you want for it. A ${one} that something else had swaps with it. Whatever else changes, ${keptKeys()}; ${rest}</p>`,
					`${note}<nav class="row">${btn("Back", "controls", { first: true, row: "go" })}${btn(`Usual ${one}s`, "resetKeys", { row: "go" })}</nav>`,
					"narrow",
				);
			}
			case "moves": {
				// (In a fight, all its buttons are in the one row, so up and down are for reading. From the menus, there's room
				// for somebody beside it to show whatever's pressed.)
				const shows = app.backdrop;
				return panel(
					`<div class="menu-moves">${moveListHtml(app.heroDef(this.movesHero), shows)}</div>`,
					`<nav class="row">${app.fighterDefs
						.map((d, i) =>
							btn(d.name, "movesHero", {
								arg: String(i),
								on: i === this.movesHero,
								row: "go",
								first: !shows && i === this.movesHero,
							}),
						)
						.join(
							"",
						)}${btn(this.movesFrom === "none" ? "Back to the fight" : "Back", "closeMoves", { row: "go" })}</nav>`,
					shows ? "choosing listed" : "",
				);
			}
			case "options": {
				const q = app.settings.quality;
				const graphics = q === "auto" ? `auto (${app.view.quality.name})` : q;
				// (What shakes as blows land: the gamepad, once there's been one, or a phone, where the browser can.)
				const shakes = app.human.usedPad ? "Gamepad rumble" : inHand() === "touch" && canBuzz() ? "Vibration" : "";
				return panel(
					`<h2>Options</h2>
					<nav>${btn(`Graphics: ${graphics}`, "quality", { first: true })}${btn(
						`Auto-optimise: ${app.settings.optimise ? "on" : "off"}`,
						"optimise",
					)}${btn(
						`Look: ${this.chosen.look === "gritty" ? "gritty" : "comic book"}`,
						"look",
					)}${btn(`City light: ${CHOICE_NAMES[app.settings.light]}`, "light")}${btn(`Brickwork: ${this.chosen.bricks ? "on" : "off"}`, "bricks")}${btn(
						`Camera: ${app.settings.camera === "chase" ? "behind you" : "side on"}`,
						"camera",
					)}${
						shakes ? btn(`${shakes}: ${app.settings.rumble ? "on" : "off"}`, "rumble") : ""
					}${btn("Accessibility", "access")}</nav>
					${this.reloadDue ? `<p class="menu-note" data-said><b>That changes once you're back at the title:</b> it restarts the game, and this fight counts.</p>` : ""}
					${slider("sound", app.settings.soundVolume)}${slider("music", app.settings.musicVolume)}
					<p class="menu-note">Graphics on auto finds, in the first few seconds, what this machine can keep up with, and remembers it. Lower settings draw fewer pixels, then plainer shadows and no outlines; the fight itself is the same. Auto-optimise keeps the picture smooth on any of them: when it's slow to come, the cars' shadows get plainer, then the picture a little less sharp, and it all comes back between fights once there's room for it. Turned off, you get the setting exactly as it is. Changing the look restarts the game. The city light is the light your matches are fought in, by day, at sundown, at night or in the rain, from the next match on (each opponent on the ladder, in survival and in today's fight has their own). Brickwork lays brick walls brick by brick, to break a brick at a time and leave loose bricks about: it asks more of the machine, and changing it restarts the game too. The camera behind you keeps your fighter in view and forward is toward your opponent; side on frames both fighters. Accessibility has how big the words are, camera shake, impact flashes, blocking and running without holding a button, and a line round each fighter.</p>`,
					`<nav class="row">${btn("Back", "back", { row: "go" })}</nav>`,
					"narrow",
				);
			}
			case "access": {
				const s = app.settings;
				const [mine, theirs] = OUTLINES.names;
				const told = (name: string, what: string) => `<li><b>${name}.</b> ${what}</li>`;
				return panel(
					`<h2>Accessibility</h2>
					${slider("size", s.size)}${slider("shake", s.shake)}
					<nav>${btn(`Impact flashes: ${s.flashes ? "on" : "off"}`, "flashes")}${btn(
						`Block: ${s.tapBlock ? "a tap keeps it up" : "hold it"}`,
						"tapBlock",
					)}${btn(`Run: ${s.tapRun ? "tap Dodge twice" : "hold Dodge"}`, "tapRun")}${btn(
						`Outlines: ${s.outlines ? `${mine} you, ${theirs} them` : "off"}`,
						"outlines",
					)}</nav>
					<ul class="menu-note told">
						${told("Text size", "How big everything written is, here and over the fight, and the bars with it: up to half as big again, as far as your window has room for it.")}
						${told("Camera shake", "How much blows shake the camera and push it in: none at all, turned right down.")}
						${told("Impact flashes", "The picture turning black and white (or the speed lines) on the heaviest blows, and its negative in a movie's duel, the light blows throw on the ground late in a fight, and the colours parting at the edges for the hardest. Turn them off if flashing pictures trouble you.")}
						${told("Block", `Tapped, ${keyFor("Block")} keeps your guard up till you tap it again or do anything else. While you're being hit, or hit on your guard, another tap is a fresh press, so you can still parry and break out.`)}
						${told("Run", `With a direction held, two taps of ${keyFor("Dodge")} set you running, for as long as you hold the direction.`)}
						${told("Outlines", `A line round each fighter, always the same two colours whoever they are and whatever they wear: ${mine} round you, ${theirs} round your opponent. They're told apart however you see colour.`)}
					</ul>`,
					`<nav class="row">${btn("Back", "options", { row: "go" })}</nav>`,
					"narrow",
				);
			}
			case "pause": {
				if (app.mode === "training") return this.practiceScreen(btn);
				if (app.watching) return watchPause(app, btn, said(this.note, this.byHand));
				const restart =
					app.mode === "lesson"
						? app.drill
							? outOfDrill(app, btn, false)
							: app.situations
								? btn("Skip this one", "skipLesson")
								: `${btn("Skip this lesson", "skipLesson")}${btn("Start the lessons again", "lesson")}`
						: app.mode === "trial"
							? `${btn("Show me", "showTrial")}${btn("Next trial", "nextTrial")}`
							: app.mode === "movie"
								? btn("Watch from the start", "rematch")
								: app.mode === "cinematic" || app.versus || (app.mode === "match" && app.kind === "match")
									? btn("Restart match", "rematch")
									: app.atStake
										? {
												daily: btn("Restart fight", "leave", { arg: "again" }),
												ladder: btn("Give up this climb", "leave"),
												survival: btn("Give up this run", "leave"),
											}[app.atStake]
										: "";
				this.goneShown = app.pair?.missing ?? null;
				return panel(
					`<h2>Paused</h2>${padGone(this.goneShown)}
					<nav>${btn("Resume", "resume", { first: true })}${restart}${app.mode === "movie" ? "" : btn("Move list", "moves")}${btn("Controls", "controls")}${btn("Options", "options")}${btn("Quit to title", "title")}</nav>`,
					"",
					"narrow",
				);
			}
			case "sure":
				return sureScreen(app, keeper, this.leaving.how, btn);
			case "movie":
				return this.movieScreen(btn);
			case "fights":
				return this.shelf ? fightsScreen(this.shelf, btn, said(this.note, this.byHand)) : "";
			case "sent":
				return sentScreen(
					this.sent ? glanceAt(this.sent) : "broken",
					Boolean(this.sent && this.shelf?.find(this.sent)?.kept),
					btn,
					said(this.note, this.byHand),
				);
			case "checking":
				return checkingScreen(btn);
			case "watched":
				return watchedScreen(
					app,
					Boolean(this.watched && this.shelf?.find(this.watched)?.kept),
					btn,
					said(this.note, this.byHand),
				);
			case "learned":
				return panel(
					`<h1>${look().hud === "plain" ? "Ready" : "READY!"}</h1>
					<p class="menu-note">That's every button. There's far more to find in the move list (${keyFor("moves")} in a fight, or Controls here): strings of each hero's own, strikes in the air, off a run, off a wall, and against someone down.</p>`,
					`<nav>${btn("Fight the AI, easy", "learnedFight", { first: true })}${keeper ? btn("The block", "block") : ""}${btn("Training", "training")}${btn("Title", "title")}</nav>`,
					"narrow result won",
				);
			case "drilled":
				return drilledScreen(app, btn);
			case "filming":
				return panel(
					`<h2>Making a film</h2>
					<p class="menu-note">${this.filmingScene?.title ?? ""}: every frame drawn in turn and encoded. <span class="menu-progress-n">0%</span></p>
					<div class="menu-progress"><i style="width:0%"></i></div>`,
					`<nav>${btn("Stop", "stopFilm", { first: true })}</nav>`,
					"narrow",
				);
			case "clip": {
				const [one, other] = app.sim.fighters.map((f) => f.def.name);
				return panel(
					`<h2>Saving the knockout</h2>
					<p class="menu-note">${one} v ${other}: the round played again, and its end filmed. <span class="menu-progress-n">0%</span></p>
					<div class="menu-progress"><i style="width:0%"></i></div>`,
					`<nav>${btn("Stop", "stopFilm", { first: true })}</nav>`,
					"narrow",
				);
			}
			case "daily":
				return keeper ? dailyScreen(keeper, btn) : "";
			case "block":
				return keeper ? blockScreen(app, keeper, { hero: this.ladderHero, place: this.pickedPlace(keeper) }, btn) : "";
			case "ladder":
				return keeper ? ladderScreen(app, keeper, this.ladderHero, btn) : "";
			case "survival":
				return keeper ? survivalScreen(app, keeper, this.ladderHero, this.nightAt, btn) : "";
			case "challenges":
				return keeper ? challengesScreen(app, keeper, btn) : "";
			case "records":
				return keeper ? recordsScreen(app, keeper, btn, said(this.note, this.byHand)) : "";
			case "result": {
				const m = app.match;
				if (!m) return "";
				const [one, two] = app.sim.fighters;
				// (Two people playing: it's between the two of them, and nothing of it is the player's own to be told.)
				const { versus } = app;
				const same = one.def.name === two.def.name;
				const names: [string, string] = versus && same ? [...PLAYERS] : [one.def.name, two.def.name];
				// (In cinematic mode nobody is playing: it's whoever won.)
				const watching = app.mode === "cinematic" || versus !== null;
				const between = versus && versusSaid(versus, m.winner);
				const head =
					between?.head ??
					(m.winner === null
						? "DRAW"
						: watching
							? `${(names[m.winner] ?? "").toUpperCase()} WINS`
							: m.winner === 0
								? "YOU WIN"
								: "YOU LOSE");
				const rounds = m.results
					.map((r, i) => {
						const who = r.winner === null ? "Draw" : names[r.winner];
						const how = { ko: "knockout", time: "on time", draw: "time ran out", given: "given up" }[r.how];
						const score = !watching && r.stats ? `<td class="num">${r.stats.score.toLocaleString("en")}</td>` : "";
						return `<tr><td class="keys">Round ${i + 1}</td><td>${who}${r.winner === null ? "" : ` · ${how}`}${r.perfect ? " · <b>perfect</b>" : ""}</td>${score}</tr>`;
					})
					.join("");
				const noted = said(this.note, this.byHand);
				const extras = keeper && !watching ? resultExtras(app, keeper, btn) : { body: "", nav: "" };
				const beaten = watching ? { body: "", nav: "" } : whatBeatThem(app, btn);
				// (A plain match's level, and where it's gone from there.)
				const { was, now } = keeper?.last?.level ?? { was: app.settings.difficulty, now: app.settings.difficulty };
				const won = m.winner === null ? null : m.winner === 0;
				const against =
					app.kind === "daily"
						? `today's fight · ${app.twist.name}`
						: app.kind === "ladder" && app.ladder
							? `ladder, rung ${app.ladder.rung + 1}`
							: app.kind === "survival" && app.survival
								? `survival, wave ${app.survival.wave.n}`
								: `${
										app.foe
											? // (One who's come back for their place is on a harder level than their own.)
												`level ${levelNumber(app.foe.rating)}${app.foe.rating === opponentById(app.foe.id)?.rating ? ", their own" : ""}`
											: `<b>${levelSaid(was, now, won, keeper?.follows ?? false)}</b>`
									}${isBent(app.terms) ? ` · ${app.twist.name}` : ""}`;
				// (And bullet time, which goes by the level: less of it each time, and past Normal none, which has to be seen.)
				const slower = watching ? null : bulletSaid(was, now);
				const bullet = slower
					? `<p class="bullet-said${slower.ends ? " ends" : ""}"><b>${slower.head}</b> ${slower.text}</p>`
					: "";
				const run = app.ladder;
				const lasting = app.survival;
				// (To the map, from whatever's started there or changed it, once there's nothing more to be lost. A place taken,
				// or held, it comes first: what's next is there.)
				const forPlace = app.kind === "match" && app.forPlace !== null;
				const taken = forPlace && won === true;
				const changed = (keeper?.last?.news.beaten.length ?? 0) > 0;
				const map =
					keeper && !watching && !versus && !app.atStake && (forPlace || changed || app.kind !== "match")
						? btn("The block", "block", { first: taken })
						: "";
				const go = watching
					? btn(versus ? "Rematch" : "Watch again", "rematch", { first: true })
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
								: btn("Rematch", "rematch", { first: !taken });
				const change = versus
					? btn("Change fighters", "two")
					: watching || app.kind !== "match" || app.forPlace
						? ""
						: btn("Change fighter", "select");
				// (Ended by a knockout, in a fight of the player's own: a clip of it, to keep or to share.)
				const clip =
					this.onClip && app.finalKnockout
						? this.clipWaiting
							? `${btn("Share the clip", "clip", { arg: "share" })}${btn("Download it", "clip", { arg: "save" })}`
							: btn("Save the knockout", "clip", { arg: "make" })
						: "";
				const clipped = this.clipNote ? `<p class="menu-note" data-said>${this.clipNote}</p>` : "";
				// (All of it, to watch again or to send: it's on the shelf by itself till others have come.)
				const replay = this.fought
					? `<nav class="row fought">${app.atStake || versus ? "" : btn("Watch it", "watchFight", { arg: "fought", row: "fought" })}${btn(this.shelf?.find(this.fought)?.kept ? "Kept" : "Keep it", "keepFight", { arg: "fought", row: "fought", on: this.shelf?.find(this.fought)?.kept === true })}${btn("Copy a link", "sendFight", { arg: "fought", row: "fought" })}</nav>`
					: "";
				// (What it did to the street's people. The same page however often this is written out.)
				const toll = tollOf(m.results.flatMap((r) => (r.stats ? [r.stats.toll] : [])));
				return panel(
					`<div class="spread"><div>
					<h1>${head}</h1>
					<p class="menu-note">${names[0]} ${m.wins[0]} – ${m.wins[1]} ${names[1]}${between ? between.tally : ` · ${watching ? "cinematic mode" : against}`}</p>
					${bullet}${beaten.body}${extras.body}
					<table>${rounds}</table>${replay}
					${keeper && !watching ? goalsBox(keeper, false) : ""}
					</div>${frontPage(toll, names, app.roundStart.seed)}</div>`,
					`${noted}${clipped}<nav>${taken ? map : ""}${go}${beaten.nav}${clip}${extras.nav}${taken ? "" : map}${change}${btn("Title", "title")}</nav>`,
					`narrow result paged ${watching || m.winner === 0 ? "won" : m.winner === 1 ? "lost" : ""}`,
				);
			}
			default:
				return "";
		}
	}
}
