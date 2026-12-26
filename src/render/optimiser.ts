/** What's given up to keep the frames coming, at one step of it (see `Optimiser`). */
export interface Saving {
	/** The share of the graphics setting's pixels drawn, across and down (never fewer than Low draws: `pixelRatioFor`). */
	share: number;
	/** What's hardly missed: the cars throw plain shadows, and a dry street by day gives nothing back. */
	spare: boolean;
}

/** Nothing given up: the graphics setting just as it is. */
export const NOTHING_SAVED: Saving = { share: 1, spare: false };

/** What's given up, a step at a time: what's hardly missed first, then sharpness, a little at a time. */
export const SAVINGS: readonly Saving[] = [
	NOTHING_SAVED,
	{ share: 1, spare: true },
	{ share: 0.9, spare: true },
	{ share: 0.8, spare: true },
	{ share: 0.7, spare: true },
];
const MOST = SAVINGS.length - 1;

/** Frames longer than this on the whole (ms) aren't keeping up with 60 a second, and how long one's meant to be. */
const LATE = 18.5;
const MEANT = 16;
/** No slower than this, it's only just late: a step at a time. */
const JUST = 22;
/** How much of the game is looked at at a time (ms), and the fewest frames that is. */
const WINDOW = 1200;
const FEWEST = 5;
/** How much is let go by at the start, and after a step, while it settles (ms). */
const SETTLE = 750;
/** A frame this long is a stall, not the machine's speed (as `AutoQuality` has it), unless there are more than so many together. */
const STALL = 200;
const STALLS = 3;
/** It has all been worth it if frames then take no more than this share of what they did. */
const HELPED = 0.9;
/** How long all has to be well before something's put back (ms), at first and at the most: twice as long each time it's too much. */
const CALM = 20_000;
const LONGEST = 320_000;

/**
 * Keeps the frames coming, if it's asked to (Options: "Auto-optimise"). A plain state machine: fed how long each frame
 * took, it says which of `SAVINGS` to go to. On a machine that keeps up it never does a thing. It goes down in the
 * middle of a fight, as that's when it's wanted, but only ever comes back up between fights (`quiet`), so the picture
 * is never seen to go to and fro; and if not even the last step makes the frames come faster, something else is
 * setting the pace, and it gives everything back and leaves it at that.
 */
export class Optimiser {
	/** Which of `SAVINGS` it's on. */
	step = 0;
	private frames = 0;
	private time = 0;
	private settling = SETTLE;
	private stalls = 0;
	/** The step it began to go down from, and how long its frames took. */
	private from: { step: number; ms: number } | null = null;
	/** How long all has been well, how long it has to be, and whether what was last put back is still on trial. */
	private calm = 0;
	private wait = CALM;
	private trying = false;
	/** How the last look at it went, and whether there's nothing more to give up, or it's no use. */
	private well = false;
	private spent = false;
	private done = false;

	/** Whether how long the frames take is for `AutoQuality` to judge: they're all right, or this can do no more about it. */
	get leavesIt(): boolean {
		return this.well || this.spent;
	}

	/** Take one frame's real length (ms), and whether nothing's being fought. Returns the step to go to, if it's another. */
	frame(ms: number, quiet: boolean): number | null {
		if (this.done || !(ms > 0)) return null;
		if (ms <= STALL) this.stalls = 0;
		else if (++this.stalls <= STALLS) return null;
		if (this.settling > 0) {
			this.settling -= ms;
			return null;
		}
		this.frames++;
		this.time += ms;
		if (this.time < WINDOW || this.frames < FEWEST) return null;
		const mean = this.time / this.frames;
		const time = this.time;
		this.frames = this.time = 0;
		return mean > LATE ? this.late(mean) : this.fine(time, quiet);
	}

	/** Begin again: it's been turned on, or there's another graphics setting. */
	reset(): void {
		Object.assign(this, new Optimiser());
	}

	/** Another setting was picked for it: what it has given up stays given up, but it's to be judged afresh. */
	settle(): void {
		this.settling = SETTLE;
		this.frames = this.time = 0;
		this.from = null;
	}

	private late(ms: number): number | null {
		this.well = false;
		this.calm = 0;
		if (this.trying) this.wait = Math.min(this.wait * 2, LONGEST);
		this.trying = false;
		if (this.step === MOST) {
			this.spent = true;
			const { from } = this;
			if (!from || ms <= from.ms * HELPED) return null;
			this.done = true;
			return this.go(from.step);
		}
		this.from ??= { step: this.step, ms };
		// (Well behind, as many steps at once as it looks to take: the time goes mostly by how many pixels there are.)
		const wanted = (SAVINGS[this.step] as Saving).share * Math.sqrt(MEANT / ms);
		let to = this.step + 1;
		while (ms > JUST && to < MOST && (SAVINGS[to] as Saving).share > wanted) to++;
		return this.go(to);
	}

	private fine(time: number, quiet: boolean): number | null {
		this.well = true;
		this.spent = false;
		this.from = null;
		this.calm += time;
		if (this.calm >= CALM) this.trying = false;
		if (!quiet || this.step === 0 || this.calm < this.wait) return null;
		this.calm = 0;
		this.trying = true;
		return this.go(this.step - 1);
	}

	private go(step: number): number {
		this.step = step;
		this.settling = SETTLE;
		return step;
	}
}
