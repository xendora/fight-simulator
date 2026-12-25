import type { Act } from "../content/crowd";
import type { Person } from "../sim/crowd";
import { SOLE } from "./crowdFeet";

/**
 * What the street's people do about whatever has frightened them (`Person.act`: see FRIGHT), as it looks: how far
 * they're bent and down, which way the head goes, where each hand is put and where each foot is. All of it is laid over
 * how they'd stand or go otherwise (`CrowdView`), and eased into and out of (`Holds`), so nobody snaps from one thing to
 * the next.
 *
 * Only to look at. Metres and radians, for the standard figure (`FIGURE`). A hand is where its wrist is, from the neck,
 * in the chest's own frame (to their left, up the spine, forward), however far they're bent; a foot is where its ankle
 * is, from under the hips as they stand (to their left, up off the ground, forward).
 */
export interface Hold {
	/** Bent forward from the hips; the hips lower than they stand, and back. */
	lean: number;
	down: number;
	back: number;
	/** The head: turned to their left, and bowed. */
	turn: number;
	nod: number;
	/** How much their legs are these feet's to place (0: they stand, or go, as they would): left, then right. */
	legs: number;
	feet: [Spot, Spot];
	/** The hands, left then right. */
	hands: [Reach, Reach];
}

interface Spot {
	x: number;
	y: number;
	z: number;
}

interface Reach extends Spot {
	/** How much of the way it's there (0: the arm hangs or swings as it would). */
	there: number;
	/** The way its elbow goes. */
	ex: number;
	ey: number;
	ez: number;
	/** Which way its palm faces: in, as an arm hangs (0), back at them (1), or away from them (-1). */
	palm: number;
}

const spot = (): Spot => ({ x: 0, y: 0, z: 0 });
const reach = (): Reach => ({ x: 0, y: 0, z: 0, there: 0, ex: 0, ey: -1, ez: 0, palm: 0 });
export const newHold = (): Hold => ({
	lean: 0,
	down: 0,
	back: 0,
	turn: 0,
	nod: 0,
	legs: 0,
	feet: [spot(), spot()],
	hands: [reach(), reach()],
});

/** How they run for it: arms up and waving, arms going like a runner's, bent low with their arms over their heads, or looking back. */
export type Gait = "waving" | "pumping" | "covered" | "looking";

/** Which of them somebody does goes by who they are and what they're running from: from anything coming down, mostly bent low. */
const WAYS: Record<"overhead" | "after", readonly Gait[]> = {
	overhead: ["covered", "pumping", "covered", "waving", "looking"],
	after: ["pumping", "waving", "looking", "pumping", "covered"],
};
export function gaitOf(p: Readonly<Pick<Person, "look" | "why">>): Gait {
	const ways = p.why === "blast" || p.why === "collapse" ? WAYS.overhead : WAYS.after;
	return ways[Math.floor(p.look / 3) % ways.length] as Gait;
}

/** How high an ankle is over the ground with the foot flat on it, and up on the ball of it (a knee on the ground). */
const FLAT = SOLE;
const TOES = 0.135;
/** How far a foot placed that high is tipped up onto its toes (radians). */
export const tipOf = (y: number): number => (1.05 * Math.max(0, y - FLAT)) / (TOES - FLAT);

/** Into `out`: on one knee (`k`: 0 the left, 1 the right), the other foot flat in front of them, and `down` this far. */
export function kneelOn(k: 0 | 1, out: Hold, down = 0.42): void {
	const s = k === 0 ? 1 : -1;
	out.down = down;
	out.legs = 1;
	foot(out.feet[1 - k] as Spot, -s * 0.1, FLAT, 0.3);
	foot(out.feet[k], s * 0.1, TOES, -0.34);
}

const set = (h: Reach, x: number, y: number, z: number, ex: number, ey: number, ez: number, palm = 0): void => {
	h.there = 1;
	h.palm = palm;
	h.x = x;
	h.y = y;
	h.z = z;
	h.ex = ex;
	h.ey = ey;
	h.ez = ez;
};
const foot = (f: Spot, x: number, y: number, z: number): void => {
	f.x = x;
	f.y = y;
	f.z = z;
};

/**
 * What somebody's doing about it, at its fullest, into `out` (true), or false if there's nothing more to it than how they
 * go. `t`: seconds, their own (they aren't quite still in any of it).
 */
export function holdOf(p: Readonly<Person>, t: number, out: Hold): boolean {
	const act: Act | null = p.act;
	if (!act) return false;
	// (The hand they do most with: half of them the left.)
	const left = p.look % 2 === 0;
	const s = left ? 1 : -1;
	const [near, far] = left ? out.hands : [out.hands[1], out.hands[0]];
	const [fore, rear] = left ? [out.feet[1], out.feet[0]] : out.feet;
	const knee = left ? 0 : 1;
	out.lean = out.down = out.back = out.turn = out.nod = 0;
	out.legs = near.there = far.there = 0;
	const shake = Math.sin(t * 23) * 0.006;
	/** A hand laid over their mouth. */
	const toMouth = () => set(near, s * 0.05, 0.045 + shake, 0.155, s * 0.6, -1, 0.2, 1);
	switch (act) {
		case "duck":
			// Down behind their own knees, both arms over the head.
			out.lean = 0.85;
			out.down = 0.3;
			out.back = 0.16;
			out.nod = 0.55 + shake;
			out.legs = 1;
			foot(fore, -s * 0.13, FLAT, 0.08);
			foot(rear, s * 0.13, FLAT, -0.08);
			set(near, s * 0.075, 0.25 + shake, 0.09, s, 0.25, 0.7);
			set(far, -s * 0.06, 0.27 + shake, 0.06, -s, 0.25, 0.7);
			break;
		case "crouch":
			// Thrown down onto a knee and a hand, turned from it, the other arm over their face.
			kneelOn(knee, out);
			out.lean = 0.92;
			out.back = 0.06;
			out.turn = -s * 0.45;
			out.nod = 0.45;
			set(near, -s * 0.07, 0.24 + shake, 0.2, s * 0.8, 0.5, 0.8);
			set(far, -s * 0.26, -0.36, 0.41, -s, 0, -0.4);
			break;
		case "ears":
			// Shoulders up, elbows wide, a hand flat over each ear.
			out.lean = 0.3;
			out.down = 0.05;
			out.back = 0.05;
			out.nod = 0.4 + shake;
			set(near, s * 0.15, 0.095, 0.075, s, -0.35, 0.3);
			set(far, -s * 0.15, 0.095, 0.075, -s, -0.35, 0.3);
			break;
		case "shield":
			// Leant back from the heat, face turned aside behind a forearm.
			out.lean = -0.1;
			out.turn = -s * 0.5;
			out.nod = 0.2;
			set(near, -s * 0.05, 0.13 + shake, 0.28, s, -0.3, 0.35, -1);
			set(far, -s * 0.36, -0.36, -0.06, -s * 0.6, 0, -1);
			break;
		case "ward":
			// Both hands out in front, holding it off.
			out.lean = -0.14;
			out.nod = -0.06;
			set(near, s * 0.17, -0.08 + Math.sin(t * 5) * 0.02, 0.41, s * 0.7, -1, 0);
			set(far, -s * 0.17, -0.13 - Math.sin(t * 5) * 0.02, 0.38, -s * 0.7, -1, 0);
			break;
		case "mouth":
			out.lean = 0.07;
			out.nod = 0.16;
			toMouth();
			// The other hand over it, or that arm held across them.
			if (p.look % 3 === 0) set(far, -s * 0.04, 0.05 + shake, 0.17, -s * 0.6, -1, 0.2, 1);
			else set(far, s * 0.05, -0.3, 0.17, -s, -0.6, 0);
			break;
		case "flinch":
			// Back from it, behind both forearms.
			out.lean = -0.16;
			out.turn = -s * 0.35;
			out.nod = 0.3;
			set(near, s * 0.1, 0.06, 0.25, s * 0.6, -1, 0.1, -1);
			set(far, -s * 0.12, 0, 0.27, -s * 0.6, -1, 0.1, -1);
			break;
		case "point":
			// An arm out straight at it, a little up; the other hand to their face, for some.
			out.lean = 0.04;
			out.nod = -0.1;
			set(near, s * 0.15, 0.09 + Math.sin(t * 6) * 0.015, 0.505, s * 0.3, -1, 0);
			if (p.look % 3 === 0) set(far, -s * 0.05, 0.045, 0.155, -s * 0.6, -1, 0.2, 1);
			break;
		case "sit":
			// Sat on the ground hurt, knees up, bowed over them with an arm round them, and a hand to their head.
			out.lean = 0.34 + Math.sin(t * 2.3) * 0.02;
			out.down = 0.69;
			out.back = 0.12;
			out.nod = 0.42;
			out.legs = 1;
			foot(fore, -s * 0.13, FLAT, 0.42);
			foot(rear, s * 0.11, FLAT, 0.33);
			set(near, s * 0.1, 0.17, 0.11, s, -0.55, 0.35);
			set(far, -s * 0.02, -0.33, 0.3, -s, -0.4, 0.2);
			break;
		case "kneel":
			if (p.job === "medic") {
				// Both hands to whoever it is, and busy.
				kneelOn(knee, out);
				out.lean = 0.42 + Math.sin(t * 1.7) * 0.03;
				out.nod = 0.4;
				set(near, s * 0.12, -0.2 + Math.sin(t * 3.7) * 0.025, 0.47, s * 0.8, -1, -0.2);
				set(far, -s * 0.07, -0.29, 0.44 + Math.sin(t * 2.9) * 0.02, -s * 0.8, -1, -0.2);
				break;
			}
			// On a knee beside them, a hand down to them and the other to their own face, shoulders going.
			kneelOn(knee, out);
			out.lean = 0.52 + Math.sin(t * 7) * 0.012;
			out.nod = 0.5;
			toMouth();
			set(far, -s * 0.13, -0.24, 0.46, -s * 0.6, -0.3, -1);
			break;
		case "run": {
			const gait = gaitOf(p);
			if (gait === "covered") {
				out.lean = 0.62;
				out.nod = 0.35;
				set(near, s * 0.075, 0.26, 0.07, s, 0.25, 0.7);
				set(far, -s * 0.06, 0.27, 0.04, -s, 0.25, 0.7);
			} else if (gait === "looking") {
				// (A look over the shoulder, and where they're going again.)
				out.lean = 0.2;
				out.turn = s * 1.15 * Math.max(0, Math.min(1, 0.5 + 1.6 * Math.sin(t * 2.4)));
			} else return false;
			break;
		}
		default: {
			const never: never = act;
			return never;
		}
	}
	return true;
}

/** How fast they come into a hold and out of it (the share of what's left of the way, a second). */
const EASE = 15;

/** The numbers of a hold, one after another. */
const NUMBERS = 6 + 6 + 16;
function pack(h: Readonly<Hold>, out: Float32Array, at: number): void {
	out[at] = h.lean;
	out[at + 1] = h.down;
	out[at + 2] = h.back;
	out[at + 3] = h.turn;
	out[at + 4] = h.nod;
	out[at + 5] = h.legs;
	for (const k of [0, 1] as const) {
		const f = h.feet[k];
		const r = h.hands[k];
		out.set([f.x, f.y, f.z], at + 6 + k * 3);
		out.set([r.there, r.x, r.y, r.z, r.ex, r.ey, r.ez, r.palm], at + 12 + k * 8);
	}
}

/** Everybody's hold as it is now, on its way from the last one to the next. */
export class Holds {
	private readonly now: Float32Array;
	private readonly share: Float32Array;
	private readonly want = new Float32Array(NUMBERS);

	constructor(count: number) {
		this.now = new Float32Array(count * NUMBERS);
		this.share = new Float32Array(count);
	}

	/** Nobody at anything (a new fight). */
	reset(): void {
		this.share.fill(0);
	}

	/** How much of a hold somebody has (0: nothing). */
	at(i: number): number {
		return this.share[i] as number;
	}

	/** Not at anything any more, from this very moment (off their feet). */
	drop(i: number): void {
		this.share[i] = 0;
	}

	/**
	 * A frame on (`dt` seconds): somebody's hold is `hold` (null: none), and as it is by now goes into `hold`-shaped `out`.
	 * Returns how much of it there is, 0 to 1.
	 */
	ease(i: number, hold: Readonly<Hold> | null, dt: number, out: Hold): number {
		const at = i * NUMBERS;
		const was = this.share[i] as number;
		const u = 1 - Math.exp(-EASE * dt);
		const share = was + ((hold ? 1 : 0) - was) * u;
		this.share[i] = share < 0.002 ? 0 : share;
		if (hold) {
			pack(hold, this.want, 0);
			const from = was === 0 ? 1 : u;
			for (let n = 0; n < NUMBERS; n++) {
				const v = this.now[at + n] as number;
				this.now[at + n] = v + ((this.want[n] as number) - v) * from;
			}
		} else if (share < 0.002) return 0;
		const o = (n: number) => this.now[at + n] as number;
		out.lean = o(0);
		out.down = o(1);
		out.back = o(2);
		out.turn = o(3);
		out.nod = o(4);
		out.legs = o(5);
		for (const k of [0, 1] as const) {
			const f = 6 + k * 3;
			foot(out.feet[k], o(f), o(f + 1), o(f + 2));
			const h = 12 + k * 8;
			set(out.hands[k], o(h + 1), o(h + 2), o(h + 3), o(h + 4), o(h + 5), o(h + 6), o(h + 7));
			out.hands[k].there = o(h);
		}
		return share;
	}
}
