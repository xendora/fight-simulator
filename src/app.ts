import { Answer, answerFor } from "./answer";
import { Choosing, Showing, type Standing, sameStanding } from "./choosing";
import type { AiLevel, Difficulty } from "./content/ai";
import { HOME, nightAt, type Place, placeBy } from "./content/block";
import { bulletTicks } from "./content/bulletTime";
import { theStage } from "./content/choosing";
import { cityArena, isCity, STARTS, standingAt, startFor } from "./content/city";
import { CAUSES, type CauseId } from "./content/coach";
import { type FighterDef, heroes, type Roster } from "./content/fighters";
import { type Opponent as Named, opponentById, opponentDef, ROSTER, raised } from "./content/ladder";
import { CITY_LIGHTS, type LightChoice, MATCH_LIGHTS } from "./content/lights";
import type { ComboPath } from "./content/moves";
import { WATCHED_FROM, type WatchedFrom } from "./content/replays";
import { MOVIE, SCENES, type Scene, type Shot, type Show } from "./content/scenes";
import { beatsFor, SHOWN_AT } from "./content/shows";
import { SITUATIONS, type Situation } from "./content/situations";
import { benchFor, castFor, movieRules } from "./content/stage";
import { type Suit, wearing, wornApart } from "./content/suits";
import { SURVIVAL, type Wave, waveOf } from "./content/survival";
import { lightOf, PLAIN_TERMS, placeOf, type Terms } from "./content/terms";
import { type Twist, twistById } from "./content/twists";
import { Heat } from "./heat";
import { HumanController } from "./input/humanController";
import type { PlaysOn } from "./input/inHand";
import { Pair } from "./input/pair";
import { plightOf } from "./input/touch";
import { CINEMATIC, MATCH, Match } from "./match";
import { Coach } from "./progress/coach";
import type { Daily } from "./progress/daily";
import { LessonRun } from "./progress/lesson";
import { FightTally } from "./progress/tally";
import { TrialRun, trialAfter } from "./progress/trial";
import { Turns } from "./progress/turns";
import { CUTTING } from "./render/director";
import type { GameView } from "./render/gameView";
import { type LightName, type LookName, look } from "./render/look";
import type { QualityChoice } from "./render/quality";
import { cameOut, pressedAt } from "./replay/play";
import type { Tape, TapedRound } from "./replay/tape";
import { buildRound, type Ending, endIn, type Knockout, type RoundStart, STILL } from "./round";
import { Choreography } from "./sim/ai/choreographer";
import { Demonstration } from "./sim/ai/demonstration";
import { FighterAI } from "./sim/ai/fighterAI";
import type { HabitsSnapshot } from "./sim/ai/habits";
import { DUMMY_MODES, type DummyMode, TrainingDummy } from "./sim/ai/trainingDummy";
import type { SimEvent } from "./sim/events";
import type { ActionKind, FighterState } from "./sim/fighter";
import { Button, type InputFrame } from "./sim/input";
import { FixedStepLoop } from "./sim/loop";
import type { InputPair, Sim } from "./sim/sim";
import { startIn, wreckOf } from "./sim/wreck";
import { BULLET, SlowMotion } from "./slowmo";

export type ReplayState = "none" | "running" | "match" | "mismatch";

/**
 * What the game is doing: showing a fight behind the title screen (the AI
 * plays both sides), or whoever's being chosen behind the select screen (see
 * `src/choosing.ts`); playing a match of rounds against the AI, training
 * against the practice dummy with the debug keys, or cinematic: a match
 * between the two AIs, made to last, in which they show all they can do
 * (see CINEMATIC); or a movie: a fight played to a script and shot by the
 * director (see `src/content/scenes.ts`); or watching: a fight there has
 * been, played again from what was pressed in it (see `src/replay/tape.ts`).
 */
export type Mode = "attract" | "choosing" | "match" | "training" | "cinematic" | "trial" | "lesson" | "movie" | "watch";

/** A fight being watched again (mode "watch"). */
export interface WatchRun {
	readonly tape: Tape;
	/** Which of its rounds is on (its place among them). */
	at: number;
	/** Where it's watched from. */
	from: WatchedFrom;
	/** Every round of it so far has come out as it did when it was fought. (Mostly it couldn't do otherwise.) */
	same: boolean;
	/** It has run out: all there is of it has been seen. */
	over: boolean;
}

/** A movie being played (mode "movie"). Times are real seconds, not the fight's (slow motion doesn't slow them). */
export interface MovieRun {
	scene: Scene;
	/** Both fighters' parts. */
	play: Choreography;
	/** Seconds since it started (paused time doesn't count). */
	seconds: number;
	/** When the knockout came (null: not yet). */
	koAt: number | null;
	/** Who won it (null: not over, or nobody). */
	winner: 0 | 1 | null;
	/** The last beat whose shot and caption were given. */
	cued: number;
	/** The caption on screen and when it went up. */
	caption: { text: string; at: number } | null;
	/** The go of a trade whose shot was last given (-1: none yet). */
	going: number;
	/** The beat's own run of shots: those still to come, and when the next is cut to (seconds since it started). */
	shots: readonly Shot[];
	nextShot: number;
	/** The picture's cut to black until then (seconds since it started). */
	blackTill: number;
	/** What's seen on each of them just now, and how hard the score drives (see `Show` and `Beat.score`). */
	show: Required<Show>;
	score: number;
	/** How long after the knockout the end card comes (null: the script runs on past it, and isn't done). */
	endAfter: number | null;
	/** It's over: the end card has been shown. */
	over: boolean;
}

/** A movie about to start. */
function unplayed(): Omit<MovieRun, "scene" | "play"> {
	return {
		seconds: 0,
		koAt: null,
		winner: null,
		cued: -1,
		caption: null,
		going: -1,
		shots: [],
		nextShot: 0,
		blackTill: 0,
		show: { aura: [0, 0], eyes: [0, 0], ease: [0, 0], blade: [0, 0] },
		score: 0,
		endAfter: null,
		over: false,
	};
}

/**
 * What a match is for: a plain match against the AI at a level, today's
 * fight (one round, the same for everyone), a rung of the ladder, a wave
 * of survival, or two people against each other.
 */
export type FightKind = OwnKind | "versus";
/** Those of them that are the player's own, against the AI. */
export type OwnKind = "match" | "daily" | "ladder" | "survival";

/** Two people playing each other: the hero each has chosen, and how many matches each has won since they sat down. */
export interface Versus {
	heroes: readonly [number, number];
	won: [number, number];
}

/** A survival run: who's lasting it, the wave they're on, and how it's gone so far. */
export interface SurvivalRun {
	hero: number;
	/** The place on the block it's spent at (by name): every wave of it starts there. */
	place: string;
	/** The wave being fought (from 1), and what it is. */
	wave: Wave;
	score: number;
	/** The player's health going into this wave (a share of the whole). */
	health: number;
	/** Shades put down, all told, and in this wave. */
	felled: number;
	felledNow: number;
	/** Waves won. */
	cleared: number;
	/** Over: they've been beaten, or gave it up. */
	over: boolean;
}

/** Every pair of `n` heroes, each once, the first two first (by their places in the list). */
export function everyPair(n: number): [number, number][] {
	const out: [number, number][] = [];
	for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) out.push([a, b]);
	return out;
}

/** Seeds of survival's waves: the same for every run, so runs compare. */
const SURVIVAL_SEED = 90_000;

/** A run up the ladder: who's climbing it, how far they've got, and the score so far. */
export interface LadderRun {
	hero: number;
	/** The rung being fought (0 is the first opponent). */
	rung: number;
	score: number;
	/** How each rung went. */
	results: { opponent: string; won: boolean; score: number }[];
	/** Over: lost a rung (or gave it up), or beaten the last. */
	over: boolean;
}

/** Seeds of the ladder's fights: the same for every run, so runs compare. */
const LADDER_SEED = 70_000;

/** Who player 2 is: the AI opponent, or the practice dummy in one of its modes. */
export type Opponent = "ai" | DummyMode;
export const OPPONENTS: readonly Opponent[] = ["ai", ...DUMMY_MODES];

export interface DevSettings {
	paused: boolean;
	/** 1 = normal speed; lower for slow motion. */
	timeScale: number;
	showPhysics: boolean;
	showHitboxes: boolean;
	/** The developer's readouts in training: frame times, and a reminder of the debug keys (`?debug`, or the dev panel). */
	showStats: boolean;
	opponent: Opponent;
	/** How good the AI opponent is. */
	difficulty: Difficulty;
	/** Watch: the AI plays player 1 too. */
	watch: boolean;
	/** Training: health refills a moment after a combo. */
	refillHealth: boolean;
	/** How loud the sound effects and the music are, 0 (off) to 1 (Options' sliders). */
	soundVolume: number;
	musicVolume: number;
	/** How much drawing work to spend, or "auto" to let the game find what this machine manages. */
	quality: QualityChoice;
	/** Give up what's hardly missed, then some sharpness, while the frames are slow to come (see render/optimiser.ts). */
	optimise: boolean;
	/** The view of a fight: from behind the player ("chase"), or from the side with both fighters framed. */
	camera: "chase" | "side";
	/**
	 * Impact flashes: a heavy blow knocking the colour out of the picture, and its negative in a duel (see
	 * render/impact.ts), the light blows throw on the ground late in a fight (render/blowLight.ts), and the comic
	 * look's speed lines and inverted frame. Off for anyone they're a danger or a bother to.
	 */
	flashes: boolean;
	/** How much blows shake the camera, 0 (they leave it alone) to 1 (Options' slider). */
	shake: number;
	/** Does a gamepad (or a phone) shake as blows land (see content/rumble.ts)? */
	rumble: boolean;
	/** How big the words and bars are, on the menus and over the fight: 0 (as ever) to 1 (half as big again: `sizeOf`). */
	size: number;
	/** Block, tapped, stays up; and Dodge, tapped twice, is a run (see input/latch.ts). */
	tapBlock: boolean;
	tapRun: boolean;
	/** The buttons on a touch screen: bigger, and under the left thumb with the stick under the right (see input/touch.ts). */
	touchBig: boolean;
	touchLeft: boolean;
	/** A line round each fighter in their side's own colour (see content/outlines.ts). */
	outlines: boolean;
	/** The light plain matches and cinematic mode are fought in: changing from match to match, or one (see content/lights.ts). */
	light: LightChoice;
	/** How the game looks (see render/look.ts): fixed for the page, changed by reloading it. */
	look: LookName;
	/**
	 * Brick walls laid brick by brick (see `BRICK`): off unless the player
	 * chooses it, since it costs more to simulate and draw. Fixed for the page
	 * (it's part of every fight's city), changed by reloading it.
	 */
	brickwork: boolean;
}

export interface FrameTimes {
	frameMs: number;
	ticks: number;
	simMs: number;
	renderMs: number;
}

/** Ticks the fighters are held at the start of a round (while it's announced), before the clock starts. */
const INTRO_TICKS = Math.round((MATCH.announce + MATCH.ready) * 60);
/** Seconds after a knockout before the next fight starts. */
const KO_RESTART = 3.5;
/** What a fighter's in when something's being done to them: a blow on them or on their guard, or hands. */
const FELT: ReadonlySet<ActionKind> = new Set<ActionKind>(["blockstun", "hitstun", "launched", "held", "stunned"]);
/** Frames that can fail, one after another, before the game stops and says so (see `App.live`). */
const FRAMES_FAILED = 3;
/** How well the two in the title's fight play, whatever level the player's at. */
const TITLE_LEVEL: Difficulty = "normal";

/**
 * Glue between the pieces: feeds input to the simulation at a fixed 60 ticks
 * a second, hands its events to whoever listens, and draws every frame.
 */
export class App {
	sim: Sim;
	readonly loop = new FixedStepLoop();
	readonly human: HumanController;
	readonly settings: DevSettings = {
		paused: false,
		timeScale: 1,
		showPhysics: false,
		showHitboxes: false,
		showStats: false,
		opponent: "ai",
		difficulty: "normal",
		watch: false,
		refillHealth: false,
		soundVolume: 1,
		musicVolume: 1,
		quality: "auto",
		optimise: true,
		camera: "chase",
		look: look().name,
		brickwork: false,
		flashes: true,
		rumble: true,
		shake: 1,
		size: 0,
		tapBlock: false,
		tapRun: false,
		touchBig: false,
		touchLeft: false,
		outlines: false,
		light: "changes",
	};
	mode: Mode = "attract";
	/** The light every fight is seen in, outside a movie, whatever it is (from the address, `?light=`; null: as each fight has it). */
	light: LightName | null = null;
	/** This plain match's light (or cinematic mode's), and how many such matches there have been, in this visit and those before it (see `nextLight`). */
	private matchLight: LightName | null = null;
	lightTurn = 0;
	/** The match being played (match mode only). */
	match: Match | null = null;
	/** Which hero the player plays in a match (index into the heroes), the AI taking the other. */
	playerHero = 0;
	/**
	 * The hero the player meets in a plain match (null: the one after theirs in the list). The title's fight and
	 * cinematic mode go round the pairs instead (see `lineup`).
	 */
	foeHero: number | null = null;
	/** The named opponent they've chosen to meet in one instead (null: a hero). */
	foeNamed: Named | null = null;
	/** The place on the block that match was for (by name), if it was fought for one: see `startPlace`. */
	forPlace: string | null = null;
	/** The terms of a plain match: where it is, its light, its rules and how long it is, as they've set them. */
	terms: Readonly<Terms> = PLAIN_TERMS;
	/** The level the next plain match is at, once one's over: it follows the player (see `levelAfter`; null: as it was). */
	nextLevel: Difficulty | null = null;
	/** What the match is for (see FightKind). */
	kind: FightKind = "match";
	/** The named opponent this match is against, or null for the other hero at the chosen level. */
	foe: Named | null = null;
	/** The rule bent for this match (today's fight, or as the player has it: see `Terms`). */
	twist: Twist = twistById("straight");
	/** Today's fight being played (kind "daily"). */
	daily: Daily | null = null;
	/** The ladder run (kind "ladder"). */
	ladder: LadderRun | null = null;
	/** The survival run (kind "survival"). */
	survival: SurvivalRun | null = null;
	/** The two people playing each other (kind "versus"), and what each of them has in their hands. */
	versus: Versus | null = null;
	pair: Pair | null = null;
	/** The fight being watched again (mode "watch"). */
	watching: WatchRun | null = null;
	/** The match's rounds so far, each written down as it ended: all there is to playing them again (see `tapeOf`). */
	private taped: TapedRound[] = [];
	/** The buttons that were down when the last frame was watched (see `watchKeys`). */
	private watchHeld = 0;
	/** Who's to be seen beside the select screen or the move list (mode "choosing"), and the two of them there. */
	standing: Standing | null = null;
	private stage: Choosing | Showing | null = null;
	/** Whoever's on the way there (what they wear may still have to be painted); and how many times it's been somebody else's turn. */
	private asked: Standing | null = null;
	private turn = 0;
	/** Whoever has been picked is to throw their blow as soon as they're there. */
	private picked = false;
	/** The guided first fight being played (mode "lesson"). */
	lesson: LessonRun | null = null;
	/**
	 * A drill, if that's what the lesson is: for what beat them (see CAUSES), and the kind of fight it did it in, to go
	 * back to (see `rematch`; a night of survival's `place`, too).
	 */
	drill: { cause: CauseId; kind: OwnKind; daily: Daily | null; place?: string } | null = null;
	/** The combo trial being played (mode "trial"). */
	trial: TrialRun | null = null;
	/** Its string being shown, by the player's own fighter ("Show me"; null: the fighter's theirs). */
	private showing: Demonstration | null = null;
	/** Where training is: a place in `STARTS`, for as long as they leave it there. */
	trainingAt = 0;
	/** Whose turn it is after each exchange, told in training and in the situations (see `Turns`). */
	readonly turns = new Turns();
	/** The movie being played (mode "movie"). */
	movie: MovieRun | null = null;
	/** The suit each hero wears for the player (by hero name). */
	readonly suits = new Map<string, Suit>();
	/** What the rival remembers of the player, to start her fight with (null: nothing yet). */
	rivalFile: HabitsSnapshot | null = null;
	/** What player 1 is doing this round: score, style and everything counted (see FightTally). */
	readonly tally: FightTally;
	/** What opens player 1 up in it (see Coach). */
	private readonly coach = new Coach();
	/**
	 * Called the moment a match is decided (the progress is kept from here): at the knockout, not when its result comes
	 * up, or there'd be a few seconds in which a loss could still be got out of.
	 */
	readonly matchOverListeners: ((app: App) => void)[] = [];
	replayState: ReplayState = "none";
	/** Called after every rendered frame (the stats overlay listens here). */
	onFrame: ((times: FrameTimes) => void) | null = null;
	/** Called after every rendered frame. */
	readonly onFrameListeners: ((gameDt: number) => void)[] = [];
	/** Called with each frame's simulation events (HUD, effects, audio). */
	readonly eventListeners: ((events: readonly SimEvent[], app: App) => void)[] = [];
	/** Called after a restart with the new simulation. */
	readonly restartListeners: ((sim: Sim) => void)[] = [];
	/** Called as a fight is begun (a match of any kind, or a cinematic one), before its first round is built. */
	readonly beginListeners: ((app: App) => void)[] = [];
	/** Called when a fight couldn't be started, and the title's is up in its place. */
	onNoStart: (() => void) | null = null;
	/** Called when the game can't go on: frame after frame has failed, or not even the title's fight would start. */
	onStopped: (() => void) | null = null;
	/** The round being fought, as it was built: enough to build it again on the side (see `buildRound`). */
	roundStart: RoundStart;
	/**
	 * Where this round's knockout came (null: none yet), in the player's own matches: a clip of it plays the round
	 * again, and checks it comes to the same (see movie/clip.ts).
	 */
	knockout: Knockout | null = null;
	/** And its end, however it came: how, how many ticks there were to the round, and the fight just after it. */
	private ending: (Ending & Knockout) | null = null;

	private dummy: TrainingDummy;
	private ai: FighterAI;
	/** Plays player 1 in watch mode. */
	private stand: FighterAI;
	private replay: { log: InputPair[]; hash: string; endTick: number } | null = null;
	private pendingSteps = 0;
	private lastTime = 0;
	private presses = 0;
	/** Building the next fight: frames wait until it's ready. And which one it is: one begun on after it goes first. */
	busy = false;
	private building = 0;
	/** Real seconds the last frame covered. */
	frameDt = 0;
	/** When time slows: after a knockout, and for a beat when a blow that matters lands (see slowmo.ts). */
	readonly slow = new SlowMotion();
	/** How hot the fight is, which how much its blows do to the street (and how heavy they sound) grows with (see heat.ts). */
	readonly heat = new Heat();
	/** How far the city has got to answering it, with sirens to begin with (see answer.ts). */
	readonly answer = new Answer();
	private restartIn = -1;
	/** How badly frames have been failing just lately (see `live`). */
	private failing = 0;
	/** Which cinematic match this is (each the next pair of heroes: see `lineup`), going on from the visit before. */
	private shows = -1;

	private constructor(
		readonly view: GameView,
		sim: Sim,
		start: RoundStart,
		/** Every hero, in the order offered: the defs the running match uses, shared so tuning sliders change it live. */
		readonly fighterDefs: Roster,
		private seed: number,
	) {
		this.sim = sim;
		this.roundStart = start;
		this.human = new HumanController(window);
		this.dummy = new TrainingDummy(seed, sim);
		this.ai = new FighterAI(seed, this.settings.difficulty, sim);
		this.stand = new FighterAI(seed + 101, this.settings.difficulty, sim);
		this.settings.brickwork = isCity(sim.arena) && sim.arena.brickwork;
		this.tally = new FightTally(0, cityArena().structures);
		view.setSim(sim);
	}

	/**
	 * @param brickwork brick walls laid brick by brick, for every fight on this page
	 * @param begun how many fights the player has begun before this visit: the title's first (and the first cinematic
	 * match) goes on from there, with the next two heroes and somewhere else
	 */
	static async create(view: GameView, seed = 1, brickwork = false, begun = 0): Promise<App> {
		const defs = heroes();
		const pairs = everyPair(defs.length);
		const [i, j] = pairs[begun % pairs.length] as [number, number];
		const start: RoundStart = {
			seed,
			fighters: [defs[i] ?? defs[0], defs[j] ?? defs[1]],
			rules: {},
			start: begun > 0 ? startFor(seed) : 0,
			brickwork,
			scene: null,
			health: null,
			wreck: null,
			round: 1,
			answer: 0,
		};
		const app = new App(view, await buildRound(start), start, defs, seed);
		app.shows = begun - 1;
		return app;
	}

	/** The hero at this place in the list (the first, for one that isn't there: a choice kept from a page with more). */
	heroDef(i: number): FighterDef {
		return this.fighterDefs[i] ?? this.fighterDefs[0];
	}

	/** The two fighters in play order: the player's hero (in their suit) first, then the opponent. */
	private lineup(): [FighterDef, FighterDef] {
		const defs = this.fighterDefs;
		if (this.standing) return this.onStage(this.standing);
		if (this.versus) {
			// (Each in the suit they've been wearing; and told apart, if they've both chosen the same one.)
			const [one, two] = this.versus.heroes;
			const worn = (def: FighterDef) => wearing(def, this.suits.get(def.name));
			const first = worn(this.heroDef(one));
			return [first, one === two ? wornApart(first, this.heroDef(two)) : worn(this.heroDef(two))];
		}
		const playing =
			this.mode === "match" || this.mode === "trial" || this.mode === "training" || this.mode === "lesson";
		// A match is played as the hero chosen, against the one chosen for them or else the next in the list; a trial
		// as the hero whose trials were chosen, and the lessons and training as the hero last chosen (the first, to
		// begin with: so training is the first two until another is chosen). The title's fight goes round every pair,
		// a fight at a time, and cinematic mode a match at a time.
		const chosen = playing;
		const them =
			this.foeHero !== null && this.foeHero !== this.playerHero && this.foeHero < defs.length
				? this.foeHero
				: (this.playerHero + 1) % defs.length;
		const pairs = everyPair(defs.length);
		const turn = this.mode === "attract" ? this.seed : this.mode === "cinematic" ? this.shows : 0;
		const [i, j] = chosen ? [this.playerHero, them] : (pairs[turn % pairs.length] as [number, number]);
		const mine = this.heroDef(i);
		const theirs = this.heroDef(j);
		const me = playing ? wearing(mine, this.suits.get(mine.name)) : mine;
		return [me, this.mode === "match" && this.foe ? opponentDef(this.foe) : theirs];
	}

	/** The two on the stage behind the select screen: whoever's being chosen, as they'd wear it, and whoever they'd meet. */
	private onStage({ hero, suit, against }: Readonly<Standing>): [FighterDef, FighterDef] {
		const named = typeof against === "string" ? opponentById(against) : undefined;
		const next = (hero + 1) % this.fighterDefs.length;
		const foe = named
			? opponentDef(named)
			: this.heroDef(typeof against === "number" && against !== hero ? against : next);
		return [wearing(this.heroDef(hero), suit ?? undefined), foe];
	}

	/** How long a round is in this mode (seconds). */
	get roundSeconds(): number {
		if (this.mode === "cinematic") return CINEMATIC.roundSeconds;
		if (this.taping) return ((this.taping.start.rules.timeLimit ?? 0) - INTRO_TICKS) / 60;
		return (this.mode === "match" ? this.twist.roundSeconds : undefined) ?? MATCH.roundSeconds;
	}

	/**
	 * The light this fight is seen in: a movie's own; a named opponent's own (on the ladder, today's fight, in
	 * survival); a plain match's (as it's set: see `startMatch`) or cinematic mode's (`nextLight`); otherwise (the title
	 * screen's fight, training, the trials and lessons) the look's own. One from the address over all but a movie's.
	 */
	private lightFor(): LightName | null {
		if (this.mode === "movie" && this.movie) return this.movie.scene.light ?? null;
		if (this.light) return this.light;
		if (this.standing) return this.standing.light;
		if (this.mode === "match" && this.kind !== "match" && this.foe) return this.foe.light;
		if (this.mode === "match" || this.mode === "cinematic" || this.mode === "watch") return this.matchLight;
		return null;
	}

	/** A new plain match's light: as the player has chosen it, or, left to change, the next round `MATCH_LIGHTS`. */
	private nextLight(): LightName | null {
		const light = this.lightDue;
		if (this.settings.light === "changes") this.lightTurn++;
		return light;
	}

	/** What the next one's would be. */
	private get lightDue(): LightName | null {
		const s = this.settings.light;
		if (s === "afternoon") return null;
		return s === "changes" ? (MATCH_LIGHTS[this.lightTurn % MATCH_LIGHTS.length] ?? null) : s;
	}

	/** The light a match on these terms is in, against this opponent of the named ones (null: a hero): theirs, or the next one's. */
	lightOn(terms: Readonly<Terms>, named: Readonly<Named> | null): LightName | null {
		const light = lightOf(terms);
		return light !== undefined ? light : named ? named.light : this.lightDue;
	}

	/** How good the AI opponent is: a named opponent's own level, or the chosen one (the title's fight has its own). */
	private get foeLevel(): Difficulty | AiLevel {
		if (this.mode === "cinematic") return CINEMATIC.level;
		if (this.mode === "attract") return TITLE_LEVEL;
		return this.mode === "match" && this.foe ? this.foe.level : this.settings.difficulty;
	}

	/** Seconds left on the round's clock (in a match; otherwise null). */
	get timeLeft(): number | null {
		const limit = this.sim.rules.timeLimit;
		if (!this.match || limit <= 0) return null;
		return Math.min(this.roundSeconds, Math.max(0, Math.ceil((limit - this.sim.tick) / 60)));
	}

	/**
	 * Start a match against the AI: a hero, by their place in the list (null: the next in it), or a named opponent (or
	 * their id), who fights at a level of their own. Best of three rounds and all the rest of it as usual, unless there
	 * are other `terms`. `forPlace`: it's for a place on the block (see `startPlace`).
	 */
	async startMatch(
		hero: number,
		difficulty: Difficulty,
		against: number | string | Named | null = null,
		terms: Readonly<Terms> = PLAIN_TERMS,
		forPlace: string | null = null,
	): Promise<void> {
		this.forMatch("match", hero);
		const named = typeof against === "string" ? opponentById(against) : against;
		this.foeNamed = named && typeof named === "object" ? named : null;
		if (typeof against === "number" || against === null) this.foeHero = against;
		this.forPlace = forPlace;
		this.foe = this.foeNamed;
		this.terms = terms;
		this.twist = twistById(terms.twist);
		this.settings.difficulty = this.foe?.rating ?? difficulty;
		this.nextLevel = null;
		this.matchLight = this.lightOn(terms, this.foe);
		if (lightOf(terms) === undefined && !this.foe) this.nextLight();
		this.match = new Match(terms.wins);
		this.begin();
		await this.restart(this.seed + 1);
	}

	/**
	 * A fight for a place on the block, against whoever has it, or had it and wants it back on a harder `level`: a match
	 * against a named opponent like any other, best of three in their own light, but all of it there.
	 */
	async startPlace(hero: number, { by, owner }: Readonly<Place>, level: Difficulty | null = null): Promise<void> {
		if (!owner) return;
		const foe = level ? raised(owner, level) : owner;
		await this.startMatch(hero, foe.rating, foe, { ...PLAIN_TERMS, place: by }, by);
	}

	/**
	 * Two people against each other: each as the hero of their choice, on what they have in their hands, and seen from the
	 * side, with both of them always in the picture. Best of three, somewhere new each round, in the lights as they come.
	 * It's between the two of them: nothing of it goes down as the player's own.
	 */
	async startVersus(chosen: readonly [number, number], on: readonly [PlaysOn, PlaysOn]): Promise<void> {
		// (Again, or with others chosen: what each has won goes on from there.)
		const won = this.versus?.won ?? [0, 0];
		this.forMatch("versus", this.playerHero);
		this.pair = new Pair(window, on);
		this.human.aside = true;
		this.versus = { heroes: chosen, won };
		this.matchLight = this.nextLight();
		this.match = new Match();
		this.begin();
		await this.restart(this.seed + 1);
	}

	/** Today's fight: one round, the hero, opponent, twist and seed the day gives. */
	async startDaily(daily: Daily): Promise<void> {
		this.forMatch("daily", daily.hero);
		this.daily = daily;
		this.foe = daily.opponent;
		this.twist = daily.twist;
		this.settings.difficulty = daily.opponent.rating;
		this.match = new Match(1);
		this.begin();
		await this.restart(daily.seed);
	}

	/** Start up the ladder from the bottom, as this hero. */
	async startLadder(hero: number): Promise<void> {
		this.forMatch("ladder", hero);
		this.ladder = { hero, rung: 0, score: 0, results: [], over: false };
		await this.ladderRung();
	}

	/** The next rung of the ladder (after winning the last one). */
	async nextRung(): Promise<void> {
		const run = this.ladder;
		if (!run || run.over || run.rung + 1 >= ROSTER.length) return;
		run.rung++;
		this.forMatch("ladder", run.hero);
		this.ladder = run;
		await this.ladderRung();
	}

	private async ladderRung(): Promise<void> {
		const run = this.ladder as LadderRun;
		const foe = ROSTER[run.rung] as Named;
		this.foe = foe;
		this.settings.difficulty = foe.rating;
		this.match = new Match(foe.rounds);
		this.begin();
		await this.restart(LADDER_SEED + run.rung * 97);
	}

	/** Survival, from the first wave, as this hero: a night of it, at one of the places on the block. */
	async startSurvival(hero: number, place: string = HOME.by): Promise<void> {
		this.forMatch("survival", hero);
		const run = { score: 0, health: 1, felled: 0, felledNow: 0, cleared: 0, over: false };
		this.survival = { hero, place, wave: waveOf(1), ...run };
		await this.survivalWave();
	}

	/** The next wave of survival (after winning the last one). */
	async nextWave(): Promise<void> {
		const run = this.survival;
		if (!run || run.over) return;
		run.wave = waveOf(run.wave.n + 1);
		this.forMatch("survival", run.hero);
		this.survival = run;
		await this.survivalWave();
	}

	private async survivalWave(): Promise<void> {
		const run = this.survival as SurvivalRun;
		run.felledNow = 0;
		this.foe = run.wave.opponent;
		this.settings.difficulty = run.wave.opponent.rating;
		this.match = new Match(1);
		this.begin();
		await this.restart(SURVIVAL_SEED + run.wave.n * 131);
	}

	/**
	 * The same match again: a rematch (at the level the last one has moved to), today's fight again, or (on the ladder, in
	 * survival) the run from the bottom. From a drill, the one that led to it.
	 */
	async rematch(): Promise<void> {
		const { kind, daily } = this.drill ?? this;
		const place = this.drill?.place ?? this.survival?.place;
		if (this.versus && this.pair) await this.startVersus(this.versus.heroes, this.pair.on);
		else if (this.watching) await this.watch(this.watching.tape, this.watching.from);
		else if (this.mode === "movie" && this.movie) await this.startMovie(this.movie.scene);
		else if (this.mode === "cinematic") await this.startCinematic();
		else if (kind === "daily" && daily) await this.startDaily(daily);
		else if (kind === "ladder") await this.startLadder(this.playerHero);
		else if (kind === "survival") await this.startSurvival(this.playerHero, place);
		else {
			const level = this.nextLevel ?? this.settings.difficulty;
			await this.startMatch(this.playerHero, level, this.foeNamed ?? this.foeHero, this.terms, this.forPlace);
		}
	}

	/**
	 * What leaving now would put an end to: today's fight, not over yet, or a run up the ladder or in survival, in the
	 * middle of a fight or between two of them (null: nothing that counts).
	 */
	get atStake(): "daily" | "ladder" | "survival" | null {
		const m = this.match;
		if (this.mode !== "match" || !m) return null;
		if (this.kind === "daily") return m.decided ? null : "daily";
		if (this.kind === "ladder") return this.ladder && !this.ladder.over ? "ladder" : null;
		if (this.kind === "survival") return this.survival && !this.survival.over ? "survival" : null;
		return null;
	}

	/** The score of what's being played for, if it ended now: the whole run's on the ladder and in survival. */
	get scoreSoFar(): number {
		const m = this.match;
		const run = this.kind === "ladder" ? this.ladder : this.kind === "survival" ? this.survival : null;
		if (!m || m.decided) return run?.score ?? 0;
		const rounds = m.results.reduce((sum, r) => sum + (r.stats?.score ?? 0), 0);
		return (run?.score ?? 0) + rounds + (m.phase === "roundOver" ? 0 : Math.round(this.tally.score));
	}

	/**
	 * Give up what's at stake. A fight under way is lost, as if they'd been beaten in it, with what they'd scored in it
	 * so far; and a loss ends a run. (Between two of its fights a run just ends: it was kept as each was won.)
	 */
	giveUp(): void {
		const m = this.match;
		if (!m || !this.atStake) return;
		if (!m.decided) {
			const given = { winner: 1, how: "given", perfect: false } as const;
			const falling = this.sim.crowd?.falling(0);
			const soFar = () => ({
				stats: this.tally.finish(given, this.sim.tick, falling),
				beaten: this.coach.report(),
				start: this.roundStart.start,
			});
			m.giveUp(m.phase === "roundOver" ? {} : soFar());
			this.matchOver();
		}
		if (this.ladder) this.ladder.over = true;
		if (this.survival) this.survival.over = true;
	}

	/** The guided first fight: one button at a time, against the practice dummy (see LESSONS). */
	async startLesson(): Promise<void> {
		this.leaveMatch();
		await this.learn(new LessonRun());
	}

	/** One lesson on its own: the drill for what beat them (see CAUSES). */
	async startDrill(cause: CauseId): Promise<void> {
		// (Started again, it still leads back to the fight it came from.)
		const { kind, daily } = this.drill ?? this;
		const place = this.drill?.place ?? this.survival?.place;
		this.leaveMatch();
		this.drill = { cause, kind: kind === "versus" ? "match" : kind, daily, ...(place ? { place } : {}) };
		await this.learn(new LessonRun([CAUSES[cause].drill]));
	}

	private async learn(run: LessonRun): Promise<void> {
		this.mode = "lesson";
		this.lesson = run;
		this.settings.opponent = run.lesson?.dummy ?? "stand";
		this.settings.watch = false;
		this.settings.refillHealth = true;
		this.settings.paused = false;
		await this.restart(this.seed);
	}

	/** The situations (see SITUATIONS), from this one on: each leads to the next. */
	async startSituation(from: number): Promise<void> {
		this.leaveMatch();
		const run = new LessonRun(SITUATIONS);
		run.step = from;
		await this.learn(run);
	}

	/** Are the lessons being played the situations? (Till the next fight, once they're all done.) */
	get situations(): boolean {
		return this.lesson?.lessons === SITUATIONS;
	}

	/** The one being played (null: none). */
	get situation(): Situation | null {
		return this.situations ? (SITUATIONS[this.lesson?.step ?? 0] ?? null) : null;
	}

	/** Is whose turn it is said? (To somebody practising, not somebody watching.) */
	get tellsTurns(): boolean {
		return this.theirs && (this.mode === "training" || this.situations);
	}

	/** Skip the lesson the player is on (from the pause menu). */
	skipLesson(): void {
		const run = this.lesson;
		if (!run) return;
		run.next();
		this.settings.opponent = run.lesson?.dummy ?? "stand";
	}

	/** The guided first fight, or a drill, each frame: what the player did, and on to the next lesson (with the dummy's part in it). */
	private lessonFrame(events: readonly SimEvent[], dt: number): void {
		const run = this.lesson;
		if (!run || this.mode !== "lesson" || this.settings.paused) return;
		run.watch(events, this.sim.fighters[0]);
		if (run.update(dt)) this.settings.opponent = run.lesson?.dummy ?? "stand";
	}

	/** A combo trial: the practice dummy stands still, and the string is to be landed on it. */
	async startTrial(path: ComboPath): Promise<void> {
		this.leaveMatch();
		this.mode = "trial";
		this.trial = new TrialRun(path);
		this.settings.opponent = "stand";
		this.settings.refillHealth = true;
		await this.restart(this.seed);
	}

	/** "Show me": the trial from the top, its string played once by the player's own fighter, and then it's theirs to do. */
	async showTrial(): Promise<void> {
		const path = this.trial?.path;
		if (!path) return;
		await this.startTrial(path);
		if (this.mode !== "trial") return;
		this.trial = new TrialRun(path, 0, true);
		this.showing = new Demonstration(path, this.sim);
	}

	/**
	 * The trials, each frame: the string shown, it's the player's turn; and a moment after one is done it's the next of
	 * their hero's, just where they are (nothing's built again for it). After the last, it stays.
	 */
	private trialFrame(dt: number): void {
		const run = this.trial;
		if (!run || this.mode !== "trial" || this.settings.paused) return;
		if (run.shown) {
			if (!this.showing) this.trial = new TrialRun(run.path);
			return;
		}
		if (!run.update(dt)) return;
		const next = trialAfter(run.path, this.sim.fighters[0].def.moveset);
		if (next) this.trial = new TrialRun(next);
	}

	/** Train somewhere else: the round again, starting there. (What the dummy's doing, it goes on with.) */
	async trainAt(place: number): Promise<void> {
		if (this.mode !== "training") return;
		this.trainingAt = Math.min(STARTS.length - 1, Math.max(0, place));
		await this.restart(this.seed);
	}

	/** Set up for a match of this kind, as this hero, against the other hero unless told otherwise. */
	private forMatch(kind: FightKind, hero: number): void {
		this.leaveMatch();
		this.mode = "match";
		this.kind = kind;
		this.playerHero = hero;
		this.settings.opponent = "ai";
		this.settings.watch = false;
		this.settings.refillHealth = false;
		this.settings.paused = false;
	}

	/** A fight is begun: whoever keeps count is told. */
	private begin(): void {
		for (const l of this.beginListeners) l(this);
	}

	/** Forget whatever the last match was for. */
	private leaveMatch(): void {
		this.movie = null;
		this.view.directing = false;
		this.view.filmed = false;
		this.kind = "match";
		this.foe = null;
		this.twist = twistById("straight");
		this.daily = null;
		this.ladder = null;
		this.survival = null;
		this.versus = null;
		this.pair?.dispose();
		this.pair = null;
		this.human.aside = false;
		this.trial = null;
		this.showing = null;
		this.lesson = null;
		this.drill = null;
		this.match = null;
		// (However slowly it was being watched, what's next is at the usual pace.)
		if (this.watching) this.settings.timeScale = 1;
		this.watching = null;
		this.standing = null;
		this.stage = null;
		this.asked = null;
		this.turn++;
		this.picked = false;
	}

	/**
	 * Somebody's being chosen: they stand in the street beside the select screen, in place of the title's fight, and
	 * whoever they'd meet behind them. (Or they show something off the move list, if that's what's asked of them.) What's
	 * up stays up till whatever they'd wear has been painted. `picked`: they throw the hardest blow they have, too; or
	 * show it again.
	 */
	async choose(who: Readonly<Standing>, picked = false): Promise<void> {
		const last = this.asked ?? this.standing;
		const again = picked && who.shows !== undefined && !this.asked;
		if (last && sameStanding(last, who) && !again) {
			this.picked ||= picked;
			return;
		}
		const turn = ++this.turn;
		this.asked = who;
		this.picked = picked;
		await this.view.dress(this.onStage(who));
		// (Somebody else has been come to since, or a fight begun: see `leaveMatch`.)
		if (turn !== this.turn) return;
		const due = this.picked;
		this.leaveMatch();
		this.mode = "choosing";
		this.standing = who;
		this.picked = due;
		this.settings.opponent = "ai";
		this.settings.watch = false;
		this.settings.refillHealth = false;
		this.settings.paused = false;
		await this.restart(this.seed);
	}

	/** Cinematic mode: the two AIs fight a match and show everything they have. Nobody plays. */
	async startCinematic(): Promise<void> {
		this.leaveMatch();
		this.mode = "cinematic";
		// (The next pair of heroes, for the whole match: each carries on down its list from round to round.)
		this.shows++;
		this.matchLight = this.nextLight();
		this.settings.opponent = "ai";
		this.settings.watch = false;
		this.settings.refillHealth = false;
		this.settings.paused = false;
		this.match = new Match();
		this.begin();
		await this.restart(this.seed + 1);
	}

	/**
	 * A movie: the scene's fight, played to its script (both fighters' parts)
	 * and shot by the director, from the opening title to the end card.
	 */
	async startMovie(scene: Scene = SCENES[0] as Scene): Promise<void> {
		this.leaveMatch();
		this.mode = "movie";
		this.settings.opponent = "ai";
		this.settings.watch = false;
		this.settings.refillHealth = false;
		this.settings.paused = false;
		this.movie = {
			scene,
			play: new Choreography(scene, scene.seed),
			...unplayed(),
		};
		await this.restart(scene.seed);
	}

	/**
	 * Watch a fight again: every round of it built as it was and played from what was pressed, called and scored as a match
	 * is, in the light it was fought in. Nobody plays, and nothing of it is counted.
	 */
	async watch(tape: Tape, from: WatchedFrom = "one"): Promise<void> {
		const first = tape.rounds[0];
		if (!first) return;
		this.leaveMatch();
		this.mode = "watch";
		this.watching = { tape, at: 0, from, same: true, over: false };
		this.watchHeld = ~0;
		this.matchLight = tape.light;
		this.settings.opponent = "ai";
		this.settings.watch = false;
		this.settings.refillHealth = false;
		this.settings.paused = false;
		this.match = new Match(tape.toWin, { round: first.start.round, wins: tape.before });
		await this.restart(first.start.seed);
	}

	/** Watch it from somewhere else, from this moment on. */
	watchFrom(from: WatchedFrom): void {
		if (!this.watching) return;
		this.watching.from = from;
		this.view.watchedFrom(from === "two" ? 1 : 0, from === "film");
	}

	/** The round being watched, as it was written down (null: nothing's being watched). */
	private get taping(): TapedRound | null {
		return this.watching?.tape.rounds[this.watching.at] ?? null;
	}

	/** The next round of what's being watched; or that was all there is of it. */
	private async watchOn(): Promise<void> {
		const run = this.watching;
		const next = run?.tape.rounds[run.at + 1];
		if (!run) return;
		if (next) {
			run.at++;
			await this.restart(next.start.seed);
		} else run.over = true;
	}

	/** Watching, one button does something: Punch goes on to the next place to see it from. */
	private watchKeys(buttons: number): void {
		const pressed = buttons & ~this.watchHeld;
		this.watchHeld = buttons;
		if (pressed & Button.Punch) this.watchNext();
	}

	/** Watch the fight from the next place there is to. */
	watchNext(): void {
		if (!this.watching) return;
		const next = WATCHED_FROM.indexOf(this.watching.from) + 1;
		this.watchFrom(WATCHED_FROM[next % WATCHED_FROM.length] as WatchedFrom);
	}

	/** The rung of the ladder or the wave of survival it is (from 1; 0 in any other fight). */
	private get nth(): number {
		return this.ladder ? this.ladder.rung + 1 : (this.survival?.wave.n ?? 0);
	}

	/**
	 * The match just fought (one of the player's own, or between two people), written down to be watched again: null if
	 * there's nothing whole to it, or it isn't over yet.
	 */
	tapeOf(day: string): Tape | null {
		const m = this.match;
		const all = this.taped.length > 0 && this.taped.length === m?.results.length;
		if (this.mode !== "match" || !m?.decided || m.last?.how === "given" || !all) return null;
		const light = this.lightFor();
		return {
			kind: this.kind,
			n: this.nth,
			day,
			level: this.foe?.rating ?? this.settings.difficulty,
			light: CITY_LIGHTS.find((l) => l === light) ?? null,
			toWin: m.roundsToWin,
			before: [0, 0],
			rounds: [...this.taped],
		};
	}

	/** Train against the practice dummy: no rounds, and the debug keys work. */
	async startTraining(): Promise<void> {
		this.leaveMatch();
		this.mode = "training";
		this.settings.opponent = "stand";
		this.settings.watch = false;
		this.settings.paused = false;
		await this.restart(this.seed);
	}

	/** Back to the title screen, with the AI fighting itself behind it (true once it is). */
	async toTitle(seed = this.seed + 7): Promise<boolean> {
		this.leaveMatch();
		this.mode = "attract";
		this.settings.opponent = "ai";
		this.settings.watch = false;
		this.settings.refillHealth = false;
		this.settings.paused = false;
		return this.restart(seed);
	}

	start(): void {
		this.view.renderer.setAnimationLoop(this.live);
	}

	/** Nothing more is drawn or played: the game can't go on. */
	halt(): void {
		this.view.renderer.setAnimationLoop(null);
		this.settings.paused = true;
	}

	/**
	 * A frame as the browser runs it. One that fails is let go, since the next may well be fine; three running and
	 * it isn't coming back, so everything stops and the player is told. (Three with hardly a good one among them, to
	 * be exact: a fault in the fight itself shows only on frames with a tick in them, which on a fast screen is every
	 * second or third.)
	 */
	private readonly live = (now: number) => {
		try {
			this.frame(now);
			this.failing = Math.max(0, this.failing - 0.25);
		} catch (e) {
			console.error(e);
			if (++this.failing < FRAMES_FAILED) return;
			this.halt();
			this.onStopped?.();
		}
	};

	/**
	 * Is this a fight of the player's own, decided or not (not one between two of the AI, nor a movie)? Whatever's said to
	 * "you" goes by it: so it isn't one, either, if there are two people playing each other.
	 */
	get theirs(): boolean {
		const theirs = this.mode === "match" || this.mode === "training" || this.mode === "trial" || this.mode === "lesson";
		return theirs && !this.settings.watch && !this.forTwo;
	}

	/** Is it only there to be seen behind a menu: the title's fight, or whoever's being chosen? */
	get backdrop(): boolean {
		return this.mode === "attract" || this.mode === "choosing";
	}

	/** Is nobody playing, but somebody watching: a match between two of the AI, or one that has been fought? */
	get watched(): boolean {
		return this.mode === "cinematic" || this.mode === "watch";
	}

	/** Are there two people playing, each other? */
	get forTwo(): boolean {
		return this.pair !== null;
	}

	/** Is somebody at the controls: a fight of their own (or of the two of them), not decided yet? */
	get played(): boolean {
		return (this.theirs || this.forTwo) && !this.match?.decided;
	}

	/** A menu has come up, or gone: what's pressed for it is no move of anybody's (see `HumanController.inMenu`). */
	set inMenu(up: boolean) {
		this.human.inMenu = up;
		if (this.pair) this.pair.inMenu = up;
	}

	/** The buttons the player has had down in a fight of their own since this was last asked. */
	takePresses(): number {
		const { presses } = this;
		this.presses = 0;
		return presses;
	}

	/** Can a press get on to the next round, or the result? (In a fight somebody's playing, not one they're watching.) */
	get skips(): boolean {
		return this.mode === "match" && !this.settings.watch;
	}

	/** Advance one tick while paused. */
	stepOnce(): void {
		this.pendingSteps++;
	}

	/**
	 * Build a round and start it: true once it's on. If it can't be, the title comes back up in its place and says so
	 * (every way into a fight comes through here, and none of them waits to hear); and if the title's own fight won't
	 * start either, there's nothing to go back to, and the game stops.
	 */
	async restart(seed = this.seed): Promise<boolean> {
		try {
			return await this.build(seed);
		} catch (e) {
			console.error(e);
		}
		if (this.mode === "attract") {
			this.halt();
			this.onStopped?.();
		} else if (await this.toTitle()) this.onNoStart?.();
		return false;
	}

	/**
	 * Does the round about to be built go on from the one before it, in the street as that left it? A match's rounds do,
	 * one after another, and so do survival's waves.
	 */
	private get goesOn(): boolean {
		if (this.watching) return this.watching.at > 0;
		const run = this.mode === "match" && this.kind === "survival" ? this.survival : null;
		return (this.match?.round ?? 1) > 1 || (run?.wave.n ?? 1) > 1;
	}

	/** (True once it's on; and it never is, if another has been begun on meanwhile.) */
	private async build(seed: number): Promise<boolean> {
		const turn = ++this.building;
		this.busy = true;
		// (A guard kept up, or a run, was the last fight's.)
		for (const p of this.controllers) p.latch.drop();
		try {
			this.seed = seed;
			const cinematic = this.mode === "cinematic";
			const movie = this.mode === "movie" ? this.movie : null;
			const timeLimit = this.match ? INTRO_TICKS + this.roundSeconds * 60 : 0;
			// (Nobody playing, the camera is behind one of them for a fight, then the other; or where it's been asked to be.)
			const turnAbout =
				cinematic && this.match
					? this.match.round % 2 === 0
					: (this.mode === "attract" && seed % 2 === 1) || this.watching?.from === "two";
			const follow: 0 | 1 = turnAbout ? 1 : 0;
			// (In training the super hurl is always there to practise. A cinematic round is made to last.)
			const twisted = this.mode === "match" ? this.twist : null;
			const shows = this.standing?.shows;
			// (The player's, in a fight at a level: a named opponent, a run or the day's fight has one of its own.)
			const slows = this.mode === "match" && this.kind === "match" && !this.foe ? this.settings.difficulty : null;
			const rules = {
				timeLimit,
				seenFrom: this.forTwo ? ("side" as const) : follow,
				freeSuper:
					this.mode === "training" ||
					this.mode === "trial" ||
					this.mode === "lesson" ||
					shows !== undefined ||
					Boolean(twisted?.freeSuper),
				damageScale: cinematic ? CINEMATIC.damage : MATCH.damage * (twisted?.damageScale ?? 1),
				noKoBefore: cinematic ? INTRO_TICKS + CINEMATIC.minSeconds * 60 : shows ? Number.MAX_SAFE_INTEGER : 0,
				// (Nothing in a trial or a lesson is about keeping clear of a fire; nor in choosing somebody.)
				harmlessFire: this.mode === "trial" || this.mode === "lesson" || this.mode === "choosing",
				// (A movie's fight goes to its script.)
				...(movie ? movieRules(movie.scene) : {}),
				...(slows && bulletTicks(slows) > 0 ? { bulletTime: bulletTicks(slows) } : {}),
				// Survival's shades, coming for the player, and hurting.
				...(this.survival && this.kind === "survival"
					? {
							shades: {
								caller: 1 as const,
								count: this.survival.wave.shades,
								slingers: this.survival.wave.slingers,
								brutes: this.survival.wave.brutes,
								first: INTRO_TICKS + Math.round(SURVIVAL.call.first * 60),
								every: Math.round(SURVIVAL.call.every * 60),
								blow: this.survival.wave.blow,
								stun: SURVIVAL.blow.stun,
							},
						}
					: {}),
			};
			// (A round is fought somewhere new each time, unless the player has said where, or it's survival, which is all in
			// one place; the trials stay in one, too, and training where it's put. A named opponent's fight starts in their
			// own corner. A scene says where it is, where its fighters start and what they wear.)
			const settled = this.mode === "training" || this.mode === "trial" || this.mode === "lesson";
			const night = this.kind === "survival" && this.survival ? nightAt(placeBy(this.survival.place) ?? HOME) : null;
			const chosen = this.mode === "match" && this.kind === "match" ? placeOf(this.terms) : night;
			const corner = this.mode === "match" && this.foe && (this.match?.round ?? 1) === 1 ? this.foe.corner : null;
			const theirs = chosen ?? corner;
			const goesOn = this.goesOn;
			const asked = this.mode === "training" ? this.trainingAt : settled ? 0 : (theirs ?? startFor(seed));
			// (Up on a roof, in a street that goes on from the round before, only if there's still a roof there.)
			const start = goesOn ? startIn(this.sim, asked) : asked;
			// Everything the round is built from, kept: the same round can be built again from it. (One being watched has it.)
			const plan: RoundStart = this.taping?.start ?? {
				seed,
				fighters: movie ? castFor(movie.scene, this.fighterDefs) : this.lineup(),
				rules,
				start,
				brickwork: this.settings.brickwork,
				...(movie?.scene.cast ? { bench: benchFor(movie.scene) } : {}),
				scene: movie?.scene ?? (shows ? SHOWN_AT : this.standing ? theStage() : null),
				// (Survival: what the player has left from the waves before. It changes as a wave ends, so it's kept here.)
				health: this.survival && this.kind === "survival" ? this.survival.health : null,
				wreck: goesOn ? wreckOf(this.sim, standingAt(start, this.forTwo)) : null,
				round: this.match?.round ?? 1,
				// (Nobody comes to training, the lessons, a film or the fight behind the title.)
				answer: this.match ? answerFor(this.mode === "match" ? this.kind : "match", this.nth, this.match.round) : 0,
			};
			const [next] = await Promise.all([buildRound(plan), this.view.dress([...plan.fighters, ...(plan.bench ?? [])])]);
			if (turn !== this.building) {
				next.dispose();
				return false;
			}
			this.sim.dispose();
			this.sim = next;
			this.roundStart = plan;
			this.ending = null;
			this.knockout = null;
			if ((this.match?.results.length ?? 0) === 0) this.taped = [];
			// (Given the world, it can find a wall to run up.)
			this.dummy = new TrainingDummy(seed, next);
			// (In a cinematic match each carries on down its list from where it had got to the round before.)
			const carried = cinematic && this.match !== null && this.match.round > 1 ? [this.ai, this.stand] : [];
			// (In a match against the AI, what it has learned of the player's habits it keeps from round to round;
			// the rival starts from her file on them.)
			const learned =
				this.mode === "match" && this.match !== null && this.match.round > 1
					? this.ai.habits.snapshot()
					: this.mode === "match" && this.foe?.rival
						? this.rivalFile
						: null;
			this.ai = new FighterAI(seed, this.foeLevel, next);
			if (learned) this.ai.habits.restore(learned);
			this.stand = new FighterAI(seed + 101, this.settings.difficulty, next);
			if (movie) {
				// (Given the world, it can find a wall to run up, and something to drive them into.)
				movie.play = new Choreography(movie.scene, seed, next);
				Object.assign(movie, unplayed());
				this.view.director.reset();
			}
			// A duel gives every blow its moment: a cut in close (the director), and a hit-stop.
			const style = movie?.scene.style ?? "action";
			this.view.director.cutting = CUTTING[style];
			this.view.director.rig.opens = movie?.scene.opens ?? null;
			// (Or, shot in one take, bullet time for the ones that matter: nothing's cut to.)
			this.slow.bullet = CUTTING[style].oneTake === true;
			this.slow.everyHit = this.slow.bullet ? BULLET.hit : style === "duel" ? MOVIE.hitStop : null;
			// (A fight being watched can be shot as a film is, too.)
			this.view.filmed = movie !== null || this.watching?.from === "film";
			const beats = shows ? beatsFor(shows, plan.fighters[0].moveset) : null;
			this.stage = beats ? new Showing(next, beats) : this.standing ? new Choosing(next) : null;
			// (What's shown is seen from the side, as a fight for two is.)
			const staged = this.stage instanceof Choosing;
			this.view.setBeside(this.stage !== null, staged);
			this.view.directing = this.view.filmed || staged;
			this.view.follow = follow;
			this.view.flourishes = movie === null;
			this.view.effects.showNumbers = !this.view.filmed;
			this.view.unmarked = movie?.scene.unmarked ?? false;
			this.ai.showcase = cinematic;
			this.stand.showcase = cinematic;
			for (const [k, was] of carried.entries())
				(k === 0 ? this.ai : this.stand).resume(was.shownSoFar, ...was.turnsTaken);
			this.replay = null;
			this.replayState = "none";
			this.slow.reset();
			this.heat.reset(this.match?.round ?? 1);
			this.answer.reset(this.match ? plan.answer : null, plan.seed);
			this.tally.reset(this.match ? INTRO_TICKS : 0);
			// (Only the player's own hero's strings count as played whole.)
			this.tally.moveset = next.fighters[0].def.moveset;
			this.coach.reset();
			this.turns.reset();
			this.showing = null;
			if (this.trial) this.trial = new TrialRun(this.trial.path);
			this.restartIn = -1;
			this.loop.reset();
			// (Somewhere that hasn't been drawn before is made ready now, behind the title, not as it's first seen.)
			const fresh = !this.view.knows(next.arena.name);
			this.view.setLight(this.lightFor());
			this.view.setSim(next, goesOn ? "next" : "new");
			if (movie) Object.assign(movie.show, movie.scene.beats[0]?.show);
			this.view.show(movie?.show ?? null);
			if (staged) this.view.present(false);
			if (fresh || movie?.scene.dressed || plan.bench) await this.view.warmUp(next);
			// A match opens on the two of them as they come in, one and then the other, and it's behind the player as "Fight!"
			// is called. Each round after that opens with the camera sweeping in (from alternate sides).
			if (this.match) {
				const { round } = this.match;
				if (round > 1) this.view.fightCamera.sweepIn(round % 2 === 1 ? 1 : -1);
				this.view.enter(round > 1, MATCH.announce);
			}
			for (const l of this.restartListeners) l(next);
			return true;
		} finally {
			if (turn === this.building) this.busy = false;
		}
	}

	/**
	 * Start the match again from the beginning and feed it the inputs
	 * recorded so far. When it catches up, the state fingerprint must match.
	 */
	async replayFromStart(): Promise<void> {
		const recording = { log: this.sim.inputLog.slice(), hash: this.sim.hash(), endTick: this.sim.tick };
		if (!(await this.restart(this.seed)) || recording.endTick === 0) return;
		this.replay = recording;
		this.replayState = "running";
	}

	/** One frame: the browser calls it, and so does the benchmark, on its own clock. */
	readonly frame = (now: number) => {
		// (Never negative: a clock that steps back mustn't run anything in reverse.)
		const dt = this.lastTime ? Math.max(0, Math.min((now - this.lastTime) / 1000, 0.25)) : 0;
		this.lastTime = now;
		this.frameDt = dt;
		if (this.busy) return;

		let ticks: number;
		let alpha: number;
		// Seconds of game time this frame: zero while paused, slower in slow motion.
		// Animation, effects and the HUD run on this so they pause and slow with the game.
		let gameDt = 0;
		if (this.settings.paused) {
			ticks = this.pendingSteps;
			this.pendingSteps = 0;
			alpha = 1;
			this.loop.reset();
		} else {
			gameDt = dt * this.settings.timeScale * this.slow.scale;
			({ ticks, alpha } = this.loop.advance(gameDt));
		}
		this.slow.advance(dt);

		let simMs = 0;
		// (With a menu up the devices are read whether the fight runs or not: what's pressed there must go by, not
		// come out as moves once it's gone. See `HumanController.inMenu`.)
		if (ticks > 0 || this.human.inMenu) {
			// One device sample per frame, reused for every tick in it.
			const { yaw, round } = this.view.fightCamera;
			this.keepUp();
			const human = this.human.read(yaw, round);
			if (this.theirs) this.presses |= human.buttons;
			if (this.watching) this.watchKeys(human.buttons);
			// (Between rounds, a press is for the next one; as they come in, it's enough of that. With two playing, either's.)
			if (this.human.pressed && this.skips) this.match?.press();
			if (this.human.pressed && this.match?.phase === "intro") this.view.leaveOff();
			// (But a key only tapped is a press for the first of them, not a hold through them all.)
			const held = ticks > 1 ? this.human.held(human) : human;
			// (Two people playing: each has what they've pressed themselves, and neither what the other has.)
			const both = this.pair?.read(yaw) ?? null;
			const bothHeld = both && ticks > 1 ? (this.pair?.held(both) ?? both) : both;
			if (this.stage && this.picked && !this.asked) {
				if (this.stage instanceof Choosing) this.stage.pick();
				this.picked = false;
			}
			for (let i = 0; i < ticks; i++) {
				const inputs = this.stage ? null : this.nextInputs(i === 0 ? human : held, i === 0 ? both : bothHeld);
				if (this.mode === "match") this.coach.look(this.sim.tick, this.sim.fighters);
				if (this.mode === "lesson") this.lesson?.look(this.sim.tick, this.sim.fighters[1]);
				const t0 = performance.now();
				if (inputs) this.sim.step(inputs);
				else this.stage?.step();
				simMs += performance.now() - t0;
				if (this.tellsTurns) this.turns.watch(this.sim.tick - 1, this.sim.fighters, this.sim.peekEvents());
				this.checkReplay();
				this.noteEnd();
			}
		}

		if (this.stage instanceof Choosing && this.stage.thrown) {
			this.stage.thrown = false;
			this.view.present(true);
		}

		const events = this.sim.drainEvents();
		const [one, two] = this.sim.fighters;
		const movie = this.movie;
		this.heat.update(
			gameDt,
			[one.hp / one.def.maxHp, two.hp / two.def.maxHp],
			// (A movie's fight is scripted: it builds by how far through it is.)
			movie ? Math.max(0, movie.play.beat) / movie.scene.beats.length : 0,
		);
		this.answer.update(gameDt, this.heat.level, this.sim.winner !== null || this.sim.timeUp);
		if (this.movie && !this.settings.paused) this.movieFrame(dt);
		if (movie?.play.coming(this.sim.fighters)) this.slow.windUp();
		this.slow.watch(events);
		this.tally.watch(events, this.sim.tick);
		this.coach.watch(events);
		if (this.survival && this.kind === "survival" && !this.match?.decided)
			for (const e of events)
				if (e.type === "shade" && e.how === "hit") {
					this.survival.felled++;
					this.survival.felledNow++;
				}
		this.roundEvents(events);
		this.lessonFrame(events, dt);
		for (const l of this.eventListeners) l(events, this);
		this.trialFrame(dt);
		if (this.restartIn > 0) {
			this.restartIn -= dt;
			if (this.restartIn <= 0) void this.restart(this.mode === "attract" ? this.seed + 1 : this.seed);
		}
		if (this.match && !this.settings.paused) {
			// The next round is a fresh fight, or the next of what's being watched (at whatever pace: its calls keep to it).
			// (The result is the menu's to show.)
			const step = this.match.update(this.watching ? dt * this.settings.timeScale : dt);
			if (step === "startRound") void (this.watching ? this.watchOn() : this.restart(this.seed + 1));
		}

		const r0 = performance.now();
		// From behind a fighter (the title screen's fight too: behind one of them, a fight about); or
		// side-on, with both framed, if that's what the player has asked for their own fights, or there are two playing.
		this.view.fightCamera.chase = this.watching
			? this.watching.from !== "side"
			: !this.forTwo && !this.stage && (this.mode === "attract" || this.settings.camera === "chase");
		this.view.flashes = this.settings.flashes;
		this.view.outlines = this.settings.outlines;
		this.view.shake = this.settings.shake;
		this.view.heat = this.heat.level;
		this.view.slowed = this.slow.slowed;
		this.view.director.bullet = this.slow.moment;
		this.view.overhead = this.answer.air;
		this.view.render(this.sim, alpha, gameDt, dt, this.settings.showPhysics, this.settings.showHitboxes);
		const renderMs = performance.now() - r0;
		this.onFrame?.({ frameMs: dt * 1000, ticks, simMs, renderMs });
		for (const l of this.onFrameListeners) l(gameDt);
	};

	/**
	 * A movie's own clock: the shot and caption each beat asks for as it
	 * starts, and once the knockout has had its moment and the end card its
	 * time, the end. (One that never gets its knockout ends a while after
	 * its last beat, or at `MOVIE.longest`.)
	 */
	private movieFrame(dt: number): void {
		const movie = this.movie as MovieRun;
		movie.seconds += dt;
		const play = movie.play;
		const beat = play.current;
		if (play.beat !== movie.cued && beat) {
			movie.cued = play.beat;
			if (beat.shot) this.view.director.cue(beat.shot, beat.who);
			if (beat.caption) movie.caption = { text: beat.caption, at: movie.seconds };
			if (beat.black) movie.blackTill = movie.seconds + beat.black;
			if (beat.score !== undefined) movie.score = beat.score;
			Object.assign(movie.show, beat.show);
			this.view.show(movie.show);
			movie.going = -1;
			movie.shots = beat.cuts ?? [];
			movie.nextShot = movie.seconds + (beat.shot?.hold ?? MOVIE.hold);
			this.slow.pace = beat.pace ?? 1;
		}
		const shot = movie.shots[0];
		if (shot && beat && movie.seconds >= movie.nextShot) {
			this.view.director.cue(shot, beat.who);
			movie.shots = movie.shots.slice(1);
			movie.nextShot = movie.seconds + (shot.hold ?? MOVIE.hold);
		}
		// (Within a trade, a go can have a shot of its own.)
		const go = play.go;
		if (go && go.at !== movie.going && beat) {
			movie.going = go.at;
			if (go.shot) this.view.director.cue(go.shot, beat.who);
		}
		// Out of beats: the end card comes a while after the knockout, or if the script ran on past that, after it.
		if (movie.koAt !== null && movie.endAfter === null && play.over)
			movie.endAfter = Math.max(MOVIE.afterKo, movie.seconds - movie.koAt);
		if (
			movie.koAt === null &&
			((play.over && play.log.length > 0 && this.sim.tick - (play.log.at(-1)?.ended ?? 0) > 360) ||
				movie.seconds > MOVIE.longest)
		) {
			movie.koAt = movie.seconds;
			movie.endAfter = MOVIE.afterKo;
		}
		if (movie.koAt !== null && movie.endAfter !== null && movie.seconds > movie.koAt + movie.endAfter + MOVIE.endFor)
			movie.over = true;
	}

	/** A knockout or the clock running out: score the round, or (outside a match) just go again. */
	private roundEvents(events: readonly SimEvent[]): void {
		// (Of a round being watched, how it ended is known: should it ever not come out so, it ends there all the same.)
		const taped = this.taping;
		const end = endIn(events) ?? (taped && this.sim.tick >= taped.log.length ? taped.end : null);
		if (!end) return;
		const ko = end.how === "ko";
		if (this.movie) {
			// The end of the movie's fight: in slow motion, and the director's last shot round the one who's down.
			// (With somebody still to come in, it isn't the end of it; but it's as much of a moment.)
			if (ko && this.movie.koAt === null) {
				if (this.movie.play.last) {
					this.movie.koAt = this.movie.seconds;
					this.movie.winner = end.winner;
				}
				this.slow.knockout(true);
			}
			return;
		}
		const match = this.match;
		if (!match) {
			if (ko) {
				this.slow.knockout(false);
				this.restartIn = KO_RESTART;
			}
			return;
		}
		const { winner, how } = end;
		const w = winner === null ? null : this.sim.fighters[winner];
		const perfect = w !== null && w !== undefined && w.hp >= w.def.maxHp;
		if (match.phase === "fight" || match.phase === "intro") {
			// The round as the player played it, with what its end is worth (a knockout pays for the time left).
			if (ko && winner === 0) this.tally.timeBonus(this.timeLeft ?? 0);
			const stats = this.tally.finish({ winner, how, perfect }, this.sim.tick, this.sim.crowd?.falling(0));
			// (And lost, what it was that beat them.)
			const beaten = winner === 1 && this.theirs ? { beaten: this.coach.report() } : {};
			match.endRound({ winner, how, perfect, stats, start: this.roundStart.start, ...beaten });
			if (this.ending && this.mode === "match") {
				const { tick, hash } = this.ending;
				this.taped.push({ start: this.roundStart, end: { how, winner, hash }, log: this.sim.inputLog.slice(0, tick) });
			}
			if (match.decided) {
				// (Drawn, it can be won by somebody who didn't win the last of it: nobody makes anything of that.)
				this.view.victor = match.winner === winner ? winner : null;
				this.matchOver();
			}
		}
		if (events.some((e) => e.type === "ko")) this.slow.knockout(match.decided);
	}

	/** The match is decided: the ladder moves on (or ends), and whoever keeps the score hears of it. */
	private matchOver(): void {
		const m = this.match;
		const run = this.ladder;
		if (m && run && this.kind === "ladder") {
			const score = m.results.reduce((sum, r) => sum + (r.stats?.score ?? 0), 0);
			const won = m.winner === 0;
			run.score += score;
			run.results.push({ opponent: this.foe?.name ?? "", won, score });
			if (!won || run.rung + 1 >= ROSTER.length) run.over = true;
		}
		const lasting = this.survival;
		if (m && lasting && this.kind === "survival") {
			lasting.score += m.results.reduce((sum, r) => sum + (r.stats?.score ?? 0), 0);
			const me = this.sim.fighters[0];
			if (m.winner === 0) {
				lasting.cleared++;
				lasting.health = Math.min(1, me.hp / me.def.maxHp + SURVIVAL.heal);
			} else lasting.over = true;
		}
		if (m && this.versus && m.winner !== null) this.versus.won[m.winner]++;
		for (const l of this.matchOverListeners) l(this);
	}

	/** What the AI opponent has learned of the player's habits (the rival keeps it). */
	learnedHabits(): HabitsSnapshot {
		return this.ai.habits.snapshot();
	}

	/** Whoever is playing, each with the fighter that's theirs (the first of them's is the first). */
	private get controllers(): readonly HumanController[] {
		return this.pair?.players ?? [this.human];
	}

	/** What's to be kept up for the player, if they've asked (see `Latch`), whether a blow's being felt just now, and what a button on the screen goes by. */
	private keepUp(): void {
		for (const [i, p] of this.controllers.entries()) {
			p.latch.block = this.settings.tapBlock;
			p.latch.run = this.settings.tapRun;
			const { kind } = this.sim.fighters[i as 0 | 1].action;
			p.felt = FELT.has(kind);
			p.touch.plight = plightOf(kind);
			p.touch.anywhere = this.match?.phase === "roundOver";
		}
	}

	/** What the two of them do this tick: the player's `human` and the AI's, or with two playing, `both` of theirs. */
	private nextInputs(human: InputFrame, both: InputPair | null): InputPair {
		const recorded = this.replay?.log[this.sim.tick];
		if (recorded) return recorded;
		if (this.taping) return pressedAt(this.taping, this.sim.tick);
		const movie = this.movie;
		if (movie) {
			// The script plays both; blows knock out only once its finish has come (see `Choreography.mayKnockOut`).
			const [a, b] = this.sim.fighters;
			movie.play.setRules(this.sim.rules, this.sim.fighters, this.sim.arena.halfSize);
			return movie.play.think(this.sim.tick, a, b, this.sim.props ?? undefined);
		}
		// Held still while the round is announced, and once it's decided.
		if (this.match && !this.match.fighting) return STILL;
		// (The round's own time, for the tally, runs from the first tick they're let go.)
		if (this.match) this.tally.begin(this.sim.tick);
		const [me, them] = this.sim.fighters;
		const props = this.sim.props ?? undefined;
		const s = this.settings;
		this.sim.rules.refillHealth = s.refillHealth;
		if (both) return both;
		const level = this.foeLevel;
		// A cinematic match isn't allowed to end with things unshown: in a round that could decide it, nobody
		// is knocked out while either of them still has something on their list (the round's clock still runs).
		if (this.mode === "cinematic" && this.match) {
			const deciding = this.match.wins.some((w) => w >= MATCH.roundsToWin - 1);
			const unshown = this.ai.showcaseLeft.length + this.stand.showcaseLeft.length > 0;
			this.sim.rules.noKoBefore =
				deciding && unshown ? this.sim.rules.timeLimit : INTRO_TICKS + CINEMATIC.minSeconds * 60;
		}
		this.ai.setDifficulty(level);
		this.stand.setDifficulty(this.mode === "cinematic" || this.mode === "attract" ? level : s.difficulty);
		// Both AIs watch every tick (they see the fight a little late, so they need to keep looking).
		const ai = this.ai.think(them, me, props);
		const watched = s.watch || this.mode === "attract" || this.mode === "cinematic";
		const p1 = watched ? this.stand.think(me, them, props) : (this.shown(me, them) ?? human);
		if (s.opponent === "ai" || (this.mode !== "training" && this.mode !== "trial" && this.mode !== "lesson"))
			return [p1, ai];
		this.dummy.mode = s.opponent;
		return [p1, this.dummy.think(them, me, props)];
	}

	/** A trial's string being shown: what's pressed for it (null: nothing's being shown, or that's the end of it). */
	private shown(me: Readonly<FighterState>, them: Readonly<FighterState>): InputFrame | null {
		const pressed = this.showing?.think(me, them) ?? null;
		if (!pressed) this.showing = null;
		return pressed;
	}

	private checkReplay(): void {
		if (!this.replay || this.sim.tick < this.replay.endTick) return;
		this.replayState = this.sim.hash() === this.replay.hash ? "match" : "mismatch";
		this.replay = null;
	}

	/**
	 * The end of a round of a match, just now: how many ticks there were to it, and the fight then, to know it by when it's
	 * played again (a clip of a knockout, or all of it). Or one being watched has come to where it ended: as it did?
	 */
	private noteEnd(): void {
		const { sim } = this;
		if (this.watching) {
			const r = this.taping;
			if (r && sim.tick === r.log.length && !cameOut(r, sim)) this.watching.same = false;
			return;
		}
		if (this.ending || this.mode !== "match") return;
		const events = sim.peekEvents();
		const end = endIn(events);
		if (!end) return;
		const hash = sim.hash();
		this.ending = { ...end, tick: sim.tick, hash };
		const ko = events.find((e) => e.type === "ko");
		if (ko) this.knockout = { tick: ko.tick, hash };
	}

	/**
	 * The knockout that ended the match just played, if one did: how its round was built, and where the knockout came.
	 * A clip can be made of it (see movie/clip.ts). Only in the player's own matches (not cinematic mode, a movie or
	 * the title screen's fight), once the result is up.
	 */
	get finalKnockout(): { start: RoundStart; ko: Knockout } | null {
		const m = this.match;
		if (this.mode !== "match" || m?.phase !== "matchOver" || m.last?.how !== "ko" || !this.knockout) return null;
		return { start: this.roundStart, ko: this.knockout };
	}

	/**
	 * Carry on with a twin of this fight: the same round built again from where it started and played on to the same
	 * tick from the same inputs, so the same to the last bit (`Sim.hash`). A knockout's clip plays one through the
	 * view, which has so seen all of it (the craters, the blood, the body where it fell): taken in, the picture goes
	 * on from it as it is. Only once a match is over (the AI looks about the world it was given, and doesn't again
	 * till the next fight, which is built anew), and only a true twin.
	 */
	adopt(twin: Sim): boolean {
		if (this.match?.phase !== "matchOver" || twin === this.sim) return false;
		// (A twin that has gone further: this one goes on to meet it, as it would have, both held still now it's over.)
		while (this.sim.tick < twin.tick) this.sim.step(STILL);
		if (twin.tick !== this.sim.tick || twin.hash() !== this.sim.hash()) return false;
		this.sim.dispose();
		this.sim = twin;
		return true;
	}
}
