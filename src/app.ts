import type { Difficulty } from "./content/ai";
import { cityArena } from "./content/city";
import { type FighterDef, heroes } from "./content/fighters";
import { HumanController } from "./input/humanController";
import { CINEMATIC, MATCH, Match } from "./match";
import type { GameView } from "./render/gameView";
import type { QualityChoice } from "./render/quality";
import { FighterAI } from "./sim/ai/fighterAI";
import { DUMMY_MODES, type DummyMode, TrainingDummy } from "./sim/ai/trainingDummy";
import type { SimEvent } from "./sim/events";
import { type InputFrame, NEUTRAL } from "./sim/input";
import { FixedStepLoop } from "./sim/loop";
import { type InputPair, Sim } from "./sim/sim";
import { SlowMotion } from "./slowmo";

export type ReplayState = "none" | "running" | "match" | "mismatch";

/**
 * What the game is doing: showing a fight behind the title screen (the AI
 * plays both sides), playing a match of rounds against the AI, training
 * against the practice dummy with the debug keys, or cinematic: a match
 * between the two AIs, made to last, in which they show all they can do
 * (see CINEMATIC).
 */
export type Mode = "attract" | "match" | "training" | "cinematic";

/** Who player 2 is: the AI opponent, or the practice dummy in one of its modes. */
export type Opponent = "ai" | DummyMode;
export const OPPONENTS: readonly Opponent[] = ["ai", ...DUMMY_MODES];

export interface DevSettings {
	paused: boolean;
	/** 1 = normal speed; lower for slow motion. */
	timeScale: number;
	showPhysics: boolean;
	showHitboxes: boolean;
	showStats: boolean;
	opponent: Opponent;
	/** How good the AI opponent is. */
	difficulty: Difficulty;
	/** Watch: the AI plays player 1 too. */
	watch: boolean;
	/** Training: health refills a moment after a combo. */
	refillHealth: boolean;
	/** Sound effects, and the fight's music. */
	sound: boolean;
	music: boolean;
	/** How much drawing work to spend, or "auto" to let the game find what this machine manages. */
	quality: QualityChoice;
	/** The view of a fight: from behind the player ("chase"), or from the side with both fighters framed. */
	camera: "chase" | "side";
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
		showStats: true,
		opponent: "ai",
		difficulty: "normal",
		watch: false,
		refillHealth: false,
		sound: true,
		music: true,
		quality: "auto",
		camera: "chase",
	};
	mode: Mode = "attract";
	/** The match being played (match mode only). */
	match: Match | null = null;
	/** Which hero the player plays in a match (index into the heroes), the AI taking the other. */
	playerHero: 0 | 1 = 0;
	replayState: ReplayState = "none";
	/** Called after every rendered frame (the stats overlay listens here). */
	onFrame: ((times: FrameTimes) => void) | null = null;
	/** Called after every rendered frame. */
	readonly onFrameListeners: ((gameDt: number) => void)[] = [];
	/** Called with each frame's simulation events (HUD, effects, audio). */
	readonly eventListeners: ((events: readonly SimEvent[], app: App) => void)[] = [];
	/** Called after a restart with the new simulation. */
	readonly restartListeners: ((sim: Sim) => void)[] = [];

	private dummy: TrainingDummy;
	private ai: FighterAI;
	/** Plays player 1 in watch mode. */
	private stand: FighterAI;
	private replay: { log: InputPair[]; hash: string; endTick: number } | null = null;
	private pendingSteps = 0;
	private lastTime = 0;
	/** Building the next fight: frames wait until it's ready. */
	busy = false;
	/** When time slows: after a knockout, and for a beat when a blow that matters lands (see slowmo.ts). */
	readonly slow = new SlowMotion();
	private restartIn = -1;

	private constructor(
		readonly view: GameView,
		sim: Sim,
		/** The defs the running match uses, shared so tuning sliders change it live. */
		readonly fighterDefs: [FighterDef, FighterDef],
		private seed: number,
	) {
		this.sim = sim;
		this.human = new HumanController(window);
		this.dummy = new TrainingDummy(seed);
		this.ai = new FighterAI(seed, this.settings.difficulty, sim);
		this.stand = new FighterAI(seed + 101, this.settings.difficulty, sim);
		view.setSim(sim);
	}

	static async create(view: GameView, seed = 1): Promise<App> {
		const defs = heroes();
		const sim = await Sim.create({ seed, fighters: defs, arena: cityArena() });
		return new App(view, sim, defs, seed);
	}

	/** The two fighters in play order: the player's hero first in a match. */
	private lineup(): [FighterDef, FighterDef] {
		const [a, b] = this.fighterDefs;
		return this.mode === "match" && this.playerHero === 1 ? [b, a] : [a, b];
	}

	/** How long a round is in this mode (seconds). */
	private get roundSeconds(): number {
		return this.mode === "cinematic" ? CINEMATIC.roundSeconds : MATCH.roundSeconds;
	}

	/** Seconds left on the round's clock (in a match; otherwise null). */
	get timeLeft(): number | null {
		const limit = this.sim.rules.timeLimit;
		if (!this.match || limit <= 0) return null;
		return Math.min(this.roundSeconds, Math.max(0, Math.ceil((limit - this.sim.tick) / 60)));
	}

	/** Start a match against the AI: best of three rounds. */
	async startMatch(hero: 0 | 1, difficulty: Difficulty): Promise<void> {
		this.mode = "match";
		this.playerHero = hero;
		this.settings.difficulty = difficulty;
		this.settings.opponent = "ai";
		this.settings.watch = false;
		this.settings.refillHealth = false;
		this.settings.paused = false;
		this.match = new Match();
		await this.restart(this.seed + 1);
	}

	/** Cinematic mode: the two AIs fight a match and show everything they have. Nobody plays. */
	async startCinematic(): Promise<void> {
		this.mode = "cinematic";
		this.settings.opponent = "ai";
		this.settings.watch = false;
		this.settings.refillHealth = false;
		this.settings.paused = false;
		this.match = new Match();
		await this.restart(this.seed + 1);
	}

	/** Train against the practice dummy: no rounds, and the debug keys work. */
	async startTraining(): Promise<void> {
		this.mode = "training";
		this.match = null;
		this.settings.opponent = "stand";
		this.settings.watch = false;
		this.settings.paused = false;
		await this.restart(this.seed);
	}

	/** Back to the title screen, with the AI fighting itself behind it. */
	async toTitle(seed = this.seed + 7): Promise<void> {
		this.mode = "attract";
		this.match = null;
		this.settings.opponent = "ai";
		this.settings.watch = false;
		this.settings.refillHealth = false;
		this.settings.paused = false;
		await this.restart(seed);
	}

	start(): void {
		this.view.renderer.setAnimationLoop(this.frame);
	}

	/** Advance one tick while paused. */
	stepOnce(): void {
		this.pendingSteps++;
	}

	async restart(seed = this.seed): Promise<void> {
		this.busy = true;
		try {
			this.seed = seed;
			const cinematic = this.mode === "cinematic";
			const timeLimit = this.match ? INTRO_TICKS + this.roundSeconds * 60 : 0;
			// (In training the super hurl is always there to practise. A cinematic round is made to last.)
			const rules = {
				timeLimit,
				freeSuper: this.mode === "training",
				damageScale: cinematic ? CINEMATIC.damage : 1,
				noKoBefore: cinematic ? INTRO_TICKS + CINEMATIC.minSeconds * 60 : 0,
			};
			const next = await Sim.create({ seed, fighters: this.lineup(), arena: cityArena(), rules });
			this.sim.dispose();
			this.sim = next;
			this.dummy = new TrainingDummy(seed);
			// (In a cinematic match each carries on down its list from where it had got to the round before.)
			const carried = cinematic && this.match !== null && this.match.round > 1 ? [this.ai, this.stand] : [];
			this.ai = new FighterAI(seed, this.settings.difficulty, next);
			this.stand = new FighterAI(seed + 101, this.settings.difficulty, next);
			this.ai.showcase = cinematic;
			this.stand.showcase = cinematic;
			for (const [k, was] of carried.entries())
				(k === 0 ? this.ai : this.stand).resume(was.shownSoFar, ...was.turnsTaken);
			// (Nobody playing, the camera is behind one of them for a fight, then the other.)
			const turnAbout =
				cinematic && this.match ? this.match.round % 2 === 0 : this.mode === "attract" && seed % 2 === 1;
			this.view.follow = turnAbout ? 1 : 0;
			this.replay = null;
			this.replayState = "none";
			this.slow.reset();
			this.restartIn = -1;
			this.loop.reset();
			this.view.setSim(next);
			// Each round opens with the camera sweeping in (from alternate sides).
			if (this.match) this.view.fightCamera.sweepIn(this.match.round % 2 === 1 ? 1 : -1);
			for (const l of this.restartListeners) l(next);
		} finally {
			this.busy = false;
		}
	}

	/**
	 * Start the match again from the beginning and feed it the inputs
	 * recorded so far. When it catches up, the state fingerprint must match.
	 */
	async replayFromStart(): Promise<void> {
		const recording = { log: this.sim.inputLog.slice(), hash: this.sim.hash(), endTick: this.sim.tick };
		await this.restart(this.seed);
		if (recording.endTick === 0) return;
		this.replay = recording;
		this.replayState = "running";
	}

	/** One frame: the browser calls it, and so does the benchmark, on its own clock. */
	readonly frame = (now: number) => {
		// (Never negative: a clock that steps back mustn't run anything in reverse.)
		const dt = this.lastTime ? Math.max(0, Math.min((now - this.lastTime) / 1000, 0.25)) : 0;
		this.lastTime = now;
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
		if (ticks > 0) {
			// One device sample per frame, reused for every tick in it.
			const human = this.human.read(this.view.fightCamera.yaw);
			for (let i = 0; i < ticks; i++) {
				const inputs = this.nextInputs(human);
				const t0 = performance.now();
				this.sim.step(inputs);
				simMs += performance.now() - t0;
				this.checkReplay();
			}
		}

		const events = this.sim.drainEvents();
		this.slow.watch(events);
		this.roundEvents(events);
		for (const l of this.eventListeners) l(events, this);
		if (this.restartIn > 0) {
			this.restartIn -= dt;
			if (this.restartIn <= 0) void this.restart(this.mode === "attract" ? this.seed + 1 : this.seed);
		}
		if (this.match && !this.settings.paused) {
			// The next round is a fresh fight; the result is the menu's to show.
			if (this.match.update(dt) === "startRound") void this.restart(this.seed + 1);
		}

		const r0 = performance.now();
		// From behind a fighter (the title screen's fight too: behind one of them, a fight about); or
		// side-on, with both framed, if that's what the player has asked for their own fights.
		this.view.fightCamera.chase = this.mode === "attract" || this.settings.camera === "chase";
		this.view.render(this.sim, alpha, gameDt, dt, this.settings.showPhysics, this.settings.showHitboxes);
		const renderMs = performance.now() - r0;
		this.onFrame?.({ frameMs: dt * 1000, ticks, simMs, renderMs });
		for (const l of this.onFrameListeners) l(gameDt);
	};

	/** A knockout or the clock running out: score the round, or (outside a match) just go again. */
	private roundEvents(events: readonly SimEvent[]): void {
		const ko = events.find((e) => e.type === "ko");
		const time = events.find((e) => e.type === "timeUp");
		if (!ko && !time) return;
		const match = this.match;
		if (!match) {
			if (ko) {
				this.slow.knockout(false);
				this.restartIn = KO_RESTART;
			}
			return;
		}
		const winner = ko && ko.type === "ko" ? ko.winner : time && time.type === "timeUp" ? time.winner : null;
		const w = winner === null ? null : this.sim.fighters[winner];
		match.endRound({
			winner,
			how: ko ? "ko" : winner === null ? "draw" : "time",
			perfect: w !== null && w !== undefined && w.hp >= w.def.maxHp,
		});
		if (ko) this.slow.knockout(match.decided);
	}

	private nextInputs(human: InputFrame): InputPair {
		const recorded = this.replay?.log[this.sim.tick];
		if (recorded) return recorded;
		// Held still while the round is announced, and once it's decided.
		if (this.match && !this.match.fighting) return [NEUTRAL, NEUTRAL];
		const [me, them] = this.sim.fighters;
		const props = this.sim.props ?? undefined;
		const s = this.settings;
		this.sim.rules.refillHealth = s.refillHealth;
		const level = this.mode === "cinematic" ? CINEMATIC.level : s.difficulty;
		// A cinematic match isn't allowed to end with things unshown: in a round that could decide it, nobody
		// is knocked out while either of them still has something on their list (the round's clock still runs).
		if (this.mode === "cinematic" && this.match) {
			const deciding = this.match.wins.some((w) => w >= MATCH.roundsToWin - 1);
			const unshown = this.ai.showcaseLeft.length + this.stand.showcaseLeft.length > 0;
			this.sim.rules.noKoBefore =
				deciding && unshown ? this.sim.rules.timeLimit : INTRO_TICKS + CINEMATIC.minSeconds * 60;
		}
		this.ai.setDifficulty(level);
		this.stand.setDifficulty(level);
		// Both AIs watch every tick (they see the fight a little late, so they need to keep looking).
		const ai = this.ai.think(them, me, props);
		const watched = s.watch || this.mode === "attract" || this.mode === "cinematic";
		const p1 = watched ? this.stand.think(me, them, props) : human;
		if (s.opponent === "ai" || this.mode !== "training") return [p1, ai];
		this.dummy.mode = s.opponent;
		return [p1, this.dummy.think(them, me, props)];
	}

	private checkReplay(): void {
		if (!this.replay || this.sim.tick < this.replay.endTick) return;
		this.replayState = this.sim.hash() === this.replay.hash ? "match" : "mismatch";
		this.replay = null;
	}
}
