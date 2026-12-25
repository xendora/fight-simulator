import { clonePose, lerpPose, type Pose } from "./pose";
import { POSES } from "./poses";

/**
 * What somebody does with nobody to fight: the way they come in as a match's round is called, and what they do once
 * they've won one. Each hero has an entrance and two of the other (see ownFlourishes.ts); a named opponent has those of
 * the hero whose body they have.
 *
 * It's a few poses gone through by the clock, in place of how they'd stand there, and only while that's all they're
 * doing: the simulation knows nothing of it, has them where they are and gives them back on the tick the fight starts.
 * Their feet are the stride's (see gait.ts): put somewhere else, or turned round, they step there.
 */

/** Something in one that's heard, and maybe raises dust, as it would in a fight. */
export type FlourishMark = "land" | "fists" | "cloth" | "roar";

/** Who it was, and what. */
export interface Flourished {
	who: 0 | 1;
	mark: FlourishMark;
}

export interface FlourishKey {
	/** When they're like this (s). */
	at: number;
	pose: Readonly<Pose>;
	/** How far round to their left they've turned from the way they face (degrees). */
	turn?: number;
	/** How much of their eyes are on the other one (0..1; all, where it isn't said): the rest of the way it's the pose's own head. */
	heed?: number;
	/** They fall to it: slowly at first. */
	falls?: boolean;
	/** What there is to hear as they get to it. */
	mark?: FlourishMark;
}

export interface Flourish {
	keys: readonly FlourishKey[];
	/** They stay as the last of it has them, till there's something else to do. (Otherwise that's back on their guard.) */
	holds?: boolean;
}

/**
 * The way they come in. At the start of a match the camera's on one of them and then on the other (see
 * `GameView.enter`): `from` is where in it they are as the first round's called (s; before it starts, they wait), for
 * the first of the two and for the second, so that the best of it is while it's on them. The second has less time left
 * for it, and goes through it quicker (`SECOND`): both are on their guard as the fight starts. They don't do all of it
 * again for a later round: that takes it up from `again`.
 */
export interface Entrance extends Flourish {
	from: readonly [number, number];
	again: number;
}

/** How much quicker the second of them comes in than the first. */
export const SECOND = 1.3;

/** One cut short gives way to how they stand in this long (s). */
const GIVES_WAY = 0.16;
/** Further off the ground than this (m), they're in the air. */
const OFF_GROUND = 0.02;

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Goes through one, frame by frame. */
export class Performer {
	private doing: Flourish | null = null;
	/** How far into it they are (s), and how much longer they're to stand there before it (s). */
	private t = 0;
	private wait = 0;
	private pace = 1;
	private leaving = false;
	/** How much of it there is on them (0..1). */
	level = 0;
	/** As it has them now, how far round (degrees), and how much of their eyes are on the other. */
	readonly pose: Pose = clonePose(POSES.guard);
	turn = 0;
	heed = 1;
	/** What there was to hear since the last frame. */
	readonly marks: FlourishMark[] = [];

	/** Are they at it (not still waiting to start)? */
	get on(): boolean {
		return this.level > 0;
	}

	/** How much of them it has (0..1), eased. */
	get share(): number {
		return smooth(this.level);
	}

	/** Does it have them in the air? */
	get aloft(): boolean {
		return this.pose.lift > OFF_GROUND;
	}

	/** Start on one: from `from` seconds into it, once they've stood there for `after` seconds, so much quicker or slower than it's written. */
	start(what: Readonly<Flourish>, from = 0, after = 0, pace = 1): void {
		this.doing = what;
		this.t = from;
		this.wait = after;
		this.pace = pace;
		this.leaving = false;
		this.level = 0;
		this.marks.length = 0;
		if (after <= 0) {
			this.level = 1;
			this.sample();
		}
	}

	/** That's enough of it: back to how they stand. */
	stop(): void {
		if (this.level <= 0) this.doing = null;
		this.leaving = true;
	}

	/** On by this long. `able`: standing there with nothing else to do. It waits for that to start; and done with that, so is it. */
	step(dt: number, able: boolean): void {
		this.marks.length = 0;
		const what = this.doing;
		if (!what) return;
		if (this.level > 0 && !able) this.leaving = true;
		if (this.leaving) {
			this.level -= dt / GIVES_WAY;
			if (this.level <= 0 || !able) this.end();
			return;
		}
		if (!able) return;
		if (this.level <= 0) {
			this.wait -= dt;
			if (this.wait > 0) return;
			this.level = 1;
		}
		const was = this.t;
		this.t += dt * this.pace;
		for (const k of what.keys) if (k.mark && k.at > was && k.at <= this.t) this.marks.push(k.mark);
		if (!what.holds && this.t >= (what.keys.at(-1) as FlourishKey).at) this.end();
		else this.sample();
	}

	private end(): void {
		// (Brought down out of the air before their time, they land all the same.)
		if (this.aloft) this.marks.push("land");
		this.doing = null;
		this.leaving = false;
		this.level = 0;
		this.turn = 0;
		this.heed = 1;
	}

	/** Where in it they are. */
	private sample(): void {
		const { keys } = this.doing as Flourish;
		let i = 1;
		while (i < keys.length - 1 && this.t > (keys[i] as FlourishKey).at) i++;
		const a = keys[i - 1] as FlourishKey;
		const b = keys[i] as FlourishKey;
		const u = Math.max(0, Math.min(1, (this.t - a.at) / (b.at - a.at)));
		const k = b.falls ? u * u : smooth(u);
		lerpPose(this.pose, a.pose, b.pose, k);
		this.turn = (a.turn ?? 0) + ((b.turn ?? 0) - (a.turn ?? 0)) * k;
		this.heed = (a.heed ?? 1) + ((b.heed ?? 1) - (a.heed ?? 1)) * k;
	}
}
