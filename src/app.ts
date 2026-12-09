import type { Difficulty } from "./content/ai";
import { cityArena } from "./content/city";
import { type FighterDef, heroes } from "./content/fighters";
import { HumanController } from "./input/humanController";
import type { GameView } from "./render/gameView";
import { FighterAI } from "./sim/ai/fighterAI";
import { DUMMY_MODES, type DummyMode, TrainingDummy } from "./sim/ai/trainingDummy";
import type { SimEvent } from "./sim/events";
import type { InputFrame } from "./sim/input";
import { FixedStepLoop } from "./sim/loop";
import { type InputPair, Sim } from "./sim/sim";

export type ReplayState = "none" | "running" | "match" | "mismatch";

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
}

export interface FrameTimes {
	frameMs: number;
	ticks: number;
	simMs: number;
	renderMs: number;
}

/** Seconds of slow motion after a knockout, and how slow. */
const KO_SLOWMO = { seconds: 1.4, scale: 0.25 };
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
	};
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
	private busy = false;
	private slowmo = 0;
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
			const next = await Sim.create({ seed, fighters: this.fighterDefs, arena: cityArena() });
			this.sim.dispose();
			this.sim = next;
			this.dummy = new TrainingDummy(seed);
			this.ai = new FighterAI(seed, this.settings.difficulty, next);
			this.stand = new FighterAI(seed + 101, this.settings.difficulty, next);
			this.replay = null;
			this.replayState = "none";
			this.slowmo = 0;
			this.restartIn = -1;
			this.loop.reset();
			this.view.setSim(next);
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

	private readonly frame = (now: number) => {
		const dt = this.lastTime ? Math.min((now - this.lastTime) / 1000, 0.25) : 0;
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
			const scale = this.settings.timeScale * (this.slowmo > 0 ? KO_SLOWMO.scale : 1);
			gameDt = dt * scale;
			({ ticks, alpha } = this.loop.advance(gameDt));
		}
		if (this.slowmo > 0) this.slowmo -= dt;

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
		if (events.some((e) => e.type === "ko")) {
			this.slowmo = KO_SLOWMO.seconds;
			this.restartIn = KO_RESTART;
		}
		for (const l of this.eventListeners) l(events, this);
		if (this.restartIn > 0) {
			this.restartIn -= dt;
			if (this.restartIn <= 0) void this.restart();
		}

		const r0 = performance.now();
		this.view.render(this.sim, alpha, gameDt, dt, this.settings.showPhysics, this.settings.showHitboxes);
		const renderMs = performance.now() - r0;
		this.onFrame?.({ frameMs: dt * 1000, ticks, simMs, renderMs });
		for (const l of this.onFrameListeners) l(gameDt);
	};

	private nextInputs(human: InputFrame): InputPair {
		const recorded = this.replay?.log[this.sim.tick];
		if (recorded) return recorded;
		const [me, them] = this.sim.fighters;
		const props = this.sim.props ?? undefined;
		const s = this.settings;
		this.sim.rules.refillHealth = s.refillHealth;
		this.ai.setDifficulty(s.difficulty);
		this.stand.setDifficulty(s.difficulty);
		// Both AIs watch every tick (they see the fight a little late, so they need to keep looking).
		const ai = this.ai.think(them, me, props);
		const p1 = s.watch ? this.stand.think(me, them, props) : human;
		if (s.opponent === "ai") return [p1, ai];
		this.dummy.mode = s.opponent;
		return [p1, this.dummy.think(them, me, props)];
	}

	private checkReplay(): void {
		if (!this.replay || this.sim.tick < this.replay.endTick) return;
		this.replayState = this.sim.hash() === this.replay.hash ? "match" : "mismatch";
		this.replay = null;
	}
}
