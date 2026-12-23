import { bodyScale } from "../content/fighters";
import { SPRINT } from "../content/flow";
import { HARD_LANDING } from "../sim/combat";
import type { FighterState } from "../sim/fighter";
import type { Sim } from "../sim/sim";
import type { Vec3 } from "../sim/vec";

/**
 * Getting about, as it's heard: a footstep by what it comes down on, a run up a wall, touching down, and a flick of
 * cloth on a jump. When each is due is worked out here (`Feet`), from how the fighters are moving; how it sounds is
 * `Synth.step` and the rest, from the table here; and what's underfoot is the view's to say (`GameView.underfoot`).
 */

/**
 * What a foot comes down on: the street's setts and flags, a home's boards, an office's carpet, a shop's tiles, bare
 * concrete (a store's floor, a roof), earth, and a car.
 */
export type Ground = "sett" | "flag" | "boards" | "carpet" | "tiles" | "slab" | "earth" | "metal";

export interface Underfoot {
	on: Ground;
	/** How far gone to pieces it is there (0..1), and how wet. */
	broken: number;
	wet: number;
}

export const WHOLE_FLAGS: Readonly<Underfoot> = { on: "flag", broken: 0, wet: 0 };

/** What's underfoot at a point: the view answers (`GameView.underfoot`), as it does where a sound comes from. */
export type Tread = (p: Readonly<Vec3>) => Readonly<Underfoot>;

/** One part of a step: the band it's in (Hz) and how narrow that is (Q), how loud, and for how long (s). */
type Part = readonly [band: number, q: number, loud: number, lasts: number];

/**
 * How a step sounds on each: the click of the heel, the sole coming down a moment after it, and the knock of what's
 * under both (its pitch and where that falls to, Hz; how loud; for how long).
 */
export const TREADS: Readonly<
	Record<Ground, { heel: Part; sole: Part; knock: readonly [from: number, to: number, loud: number, lasts: number] }>
> = {
	// Granite: a hard click, and a scuff over the joints.
	sett: { heel: [2700, 2, 1, 0.016], sole: [3600, 0.8, 0.27, 0.05], knock: [210, 120, 0.12, 0.035] },
	// A concrete flag: flatter and duller, a slap.
	flag: { heel: [1200, 1.4, 1.05, 0.024], sole: [950, 0.8, 0.32, 0.06], knock: [130, 75, 0.14, 0.05] },
	// Boards over joists: hollow.
	boards: { heel: [430, 3, 0.62, 0.05], sole: [1500, 0.8, 0.08, 0.04], knock: [188, 136, 0.17, 0.1] },
	// A pat, and next to nothing over it.
	carpet: { heel: [250, 0.8, 0.9, 0.06], sole: [430, 0.6, 0.1, 0.09], knock: [92, 58, 0.24, 0.06] },
	// Glazed tiles: a bright tap that rings a little.
	tiles: { heel: [4300, 5, 1.45, 0.022], sole: [2150, 3.5, 0.42, 0.035], knock: [330, 240, 0.07, 0.03] },
	// Bare concrete with grit on it.
	slab: { heel: [2000, 1, 0.42, 0.018], sole: [6000, 0.7, 0.22, 0.075], knock: [116, 74, 0.2, 0.05] },
	// Earth: soft and low, and crumbling a little.
	earth: { heel: [390, 0.8, 0.38, 0.045], sole: [2000, 0.45, 0.21, 0.11], knock: [70, 44, 0.26, 0.07] },
	// The roof of a car: a panel giving and springing back.
	metal: { heel: [760, 7, 0.9, 0.12], sole: [1650, 9, 0.4, 0.09], knock: [142, 118, 0.17, 0.2] },
};

/**
 * How far they go from one step to the next, in a body of the usual size (m), as the run is drawn: longer in a sprint.
 */
const STRIDE = { step: 0.85, sprint: 0.8, climb: 1.15 };
/** Slower than this along the ground is no step (m/s). */
const WALKING = 1.2;
/** Off the ground going up at least this fast of their own doing, they've jumped (m/s). */
const JUMPED = 2;

/**
 * Off the ground for less than this (s), they've stepped over something, and nobody touches down; off a kerb it's this
 * much of a landing.
 */
const DOWN = { after: 0.08, least: 0.3 };

/**
 * Something of theirs to be heard: a step, a foot up a wall, touching down, a jump; and how hard (0..1: a walk to flat
 * out, a kerb to a drop).
 */
export interface Footfall {
	who: 0 | 1;
	what: "step" | "climb" | "land" | "jump";
	hard: number;
}

/** When each fighter's feet are heard, a frame at a time. */
export class Feet {
	/**
	 * How far each has gone since their last step (m), how long they've been off the ground (s), and how fast they
	 * were coming down.
	 */
	private readonly gone = [0, 0];
	private readonly up = [0, 0];
	private readonly falling = [0, 0];
	private readonly out: Footfall[] = [];

	frame(sim: Sim, dt: number): readonly Footfall[] {
		this.out.length = 0;
		for (const f of sim.fighters) this.follow(f, dt);
		return this.out;
	}

	private follow(f: Readonly<FighterState>, dt: number): void {
		const who = f.index;
		const scale = bodyScale(f.def);
		const speed = Math.hypot(f.vel.x, f.vel.z);
		const free = f.action.kind === "free";
		const say = (what: Footfall["what"], hard: number) => this.out.push({ who, what, hard: Math.min(1, hard) });
		/** On by so much: one of these every so far. */
		const go = (by: number, each: number, what: Footfall["what"], hard: number) => {
			this.gone[who] = (this.gone[who] as number) + by;
			if ((this.gone[who] as number) < each * scale) return;
			this.gone[who] = 0;
			say(what, hard);
		};
		const own = speed / f.def.runSpeed;
		if (f.wallRun) go(Math.abs(f.vel.y) * dt, STRIDE.climb, "climb", 1);
		else if (f.grounded && speed > WALKING && (free || f.action.kind === "carry")) {
			// (The stride lengthens in a sprint, as it's drawn: see the animator's `locomotion`.)
			const sprint = Math.max(0, Math.min(1, (own - 1) / (SPRINT.speed - 1)));
			go(speed * dt, STRIDE.step * (1 + STRIDE.sprint * sprint), "step", own / SPRINT.speed);
		} else if (speed < 0.3) this.gone[who] = STRIDE.step * scale * 0.6;
		const up = this.up[who] as number;
		if (f.grounded) {
			// (Hard landings have a louder sound of their own, from their event.)
			const hard = Math.max(DOWN.least, (this.falling[who] as number) / HARD_LANDING);
			if (up > DOWN.after && free) say("land", hard);
			this.up[who] = 0;
			return;
		}
		if (up === 0 && free && f.vel.y > JUMPED) say("jump", 1);
		this.up[who] = up + dt;
		this.falling[who] = Math.max(0, -f.vel.y);
	}
}
