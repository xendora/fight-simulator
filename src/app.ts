import { type FighterDef, placeholderFighters } from "./content/fighters";
import { HumanController } from "./input/humanController";
import type { GameView } from "./render/gameView";
import { PlaceholderBot } from "./sim/ai/placeholderBot";
import { type InputFrame, NEUTRAL } from "./sim/input";
import { FixedStepLoop } from "./sim/loop";
import { type InputPair, Sim } from "./sim/sim";

export type Opponent = "bot" | "idle";
export type ReplayState = "none" | "running" | "match" | "mismatch";

export interface DevSettings {
	paused: boolean;
	/** 1 = normal speed; lower for slow motion. */
	timeScale: number;
	showPhysics: boolean;
	showStats: boolean;
	opponent: Opponent;
}

export interface FrameTimes {
	frameMs: number;
	ticks: number;
	simMs: number;
	renderMs: number;
}

/**
 * Glue between the pieces: feeds input to the simulation at a fixed 60 ticks
 * a second and draws the result every display frame.
 */
export class App {
	sim: Sim;
	readonly loop = new FixedStepLoop();
	readonly human: HumanController;
	readonly settings: DevSettings = {
		paused: false,
		timeScale: 1,
		showPhysics: false,
		showStats: true,
		opponent: "bot",
	};
	replayState: ReplayState = "none";
	/** Called after every rendered frame (the stats overlay listens here). */
	onFrame: ((times: FrameTimes) => void) | null = null;

	private bot: PlaceholderBot;
	private replay: { log: InputPair[]; hash: string; endTick: number } | null =
		null;
	private pendingSteps = 0;
	private lastTime = 0;
	private busy = false;

	private constructor(
		readonly view: GameView,
		sim: Sim,
		/** The defs the running match uses, shared so tuning sliders change it live. */
		readonly fighterDefs: [FighterDef, FighterDef],
		private seed: number,
	) {
		this.sim = sim;
		this.human = new HumanController(window);
		this.bot = new PlaceholderBot(seed);
		view.setSim(sim);
	}

	static async create(view: GameView, seed = 1): Promise<App> {
		const defs = placeholderFighters();
		const sim = await Sim.create({ seed, fighters: defs });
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
			const next = await Sim.create({ seed, fighters: this.fighterDefs });
			this.sim.dispose();
			this.sim = next;
			this.bot = new PlaceholderBot(seed);
			this.replay = null;
			this.replayState = "none";
			this.loop.reset();
			this.view.setSim(next);
		} finally {
			this.busy = false;
		}
	}

	/**
	 * Start the match again from the beginning and feed it the inputs
	 * recorded so far. When it catches up, the state fingerprint must match.
	 */
	async replayFromStart(): Promise<void> {
		const recording = {
			log: this.sim.inputLog.slice(),
			hash: this.sim.hash(),
			endTick: this.sim.tick,
		};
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
		if (this.settings.paused) {
			ticks = this.pendingSteps;
			this.pendingSteps = 0;
			alpha = 1;
			this.loop.reset();
		} else {
			({ ticks, alpha } = this.loop.advance(dt * this.settings.timeScale));
		}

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

		const r0 = performance.now();
		this.view.render(this.sim, alpha, dt, this.settings.showPhysics);
		const renderMs = performance.now() - r0;
		this.onFrame?.({ frameMs: dt * 1000, ticks, simMs, renderMs });
	};

	private nextInputs(human: InputFrame): InputPair {
		const recorded = this.replay?.log[this.sim.tick];
		if (recorded) return recorded;
		const [me, them] = this.sim.fighters;
		const p2 =
			this.settings.opponent === "bot" ? this.bot.think(them, me) : NEUTRAL;
		return [human, p2];
	}

	private checkReplay(): void {
		if (!this.replay || this.sim.tick < this.replay.endTick) return;
		this.replayState =
			this.sim.hash() === this.replay.hash ? "match" : "mismatch";
		this.replay = null;
	}
}
