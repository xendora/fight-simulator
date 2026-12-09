import { DT } from "./time";

export interface LoopOptions {
	/** Seconds per tick. */
	dt?: number;
	/** Longest frame (seconds) that is fed into the accumulator; longer gaps are dropped. */
	maxFrame?: number;
	/** Most ticks run for one frame, so a slow frame cannot snowball. */
	maxTicks?: number;
}

export interface LoopAdvance {
	/** How many simulation ticks to run now. */
	ticks: number;
	/** How far (0..1) the render time lies between the last two ticks. */
	alpha: number;
}

/**
 * Fixed-timestep accumulator. Pure bookkeeping: it decides how many ticks to
 * run for a frame and how far to interpolate, and never touches the game.
 */
export class FixedStepLoop {
	readonly dt: number;
	private readonly maxFrame: number;
	private readonly maxTicks: number;
	private accumulator = 0;

	constructor(options: LoopOptions = {}) {
		this.dt = options.dt ?? DT;
		this.maxFrame = options.maxFrame ?? 0.25;
		this.maxTicks = options.maxTicks ?? 5;
	}

	/** Feed one frame's elapsed time (already scaled for slow motion). */
	advance(frameSeconds: number): LoopAdvance {
		const elapsed = Math.min(Math.max(frameSeconds, 0), this.maxFrame);
		this.accumulator += elapsed;
		let ticks = Math.floor(this.accumulator / this.dt + 1e-9);
		if (ticks > this.maxTicks) {
			ticks = this.maxTicks;
			// Drop the backlog instead of trying to catch up forever.
			this.accumulator = 0;
		} else {
			this.accumulator -= ticks * this.dt;
			if (this.accumulator < 0) this.accumulator = 0;
		}
		return { ticks, alpha: this.accumulator / this.dt };
	}

	reset(): void {
		this.accumulator = 0;
	}
}
