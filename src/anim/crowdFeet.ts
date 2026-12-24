import type { Levels } from "./kerbs";
import { FIGURE } from "./limp";

/**
 * Where the feet of the street's people are.
 *
 * A foot on the ground stays where it was put, in the world, while the body goes on over it: down on its heel, then flat,
 * then up on its toes and off, and through the air to where it comes down next. How long a stride is goes by how fast
 * they're going, and how far on in it they are by how far they've really moved, whichever way that is (they go sideways and
 * back off facing the fight). Standing, a foot stays put until the body has left it behind or turned away from over it, and
 * then steps after it. The hips are as high as the legs reach.
 *
 * (Drawn going round and round under a body that slid along, a walker's lower foot went over the ground faster than
 * they did, and everyone stood four centimetres deep in the street.)
 *
 * Only to look at. Metres and radians; the numbers are for the standard figure (`FIGURE`).
 */

/** How high the hips are, stood with the knees a little bent, and how high an ankle is over a sole flat on the ground. */
export const HIPS = 0.87;
export const SOLE = 0.075;
/** What a foot turns over as its heel comes up, this far ahead of the ankle; and as its toes do, this far behind. */
const BALL = 0.125;
const HEEL = 0.055;
/** Tipped up further than that, it's on the end of its toe: this far ahead of the ankle and below it. */
const TOE = { ahead: 0.153, under: 0.05 } as const;
/** The furthest an ankle is from its hip: a leg straight, but for a hair. */
const LEG = FIGURE.leg * 0.996;

/** How somebody goes. */
interface Pace {
	/** From one fall of a foot to the next of the same one, and the share of that it's on the ground for. */
	cycle: number;
	hold: number;
	/** How far ahead of them it comes down: this share of how far they go over it. */
	ahead: number;
	/** The hips: this much lower than standing, and so much up and down with each step (lowest over the foot). */
	drop: number;
	bounce: number;
	/** A foot: up on its toes this far as it leaves the ground, its toes up this far as it lands, and picked up this high. */
	tip: number;
	toes: number;
	lift: number;
	/** How far to each side it comes down. */
	apart: number;
}

/** By how fast they're going (m/s): a shuffle, a walk, a jog and flat out. */
const SPEEDS = [0.3, 1.3, 2.7, 4.6] as const;
const PACES: readonly Pace[] = [
	{ cycle: 0.55, hold: 0.68, ahead: 0.46, drop: 0.004, bounce: 0, tip: 0.3, toes: 0.08, lift: 0.03, apart: 0.09 },
	{ cycle: 1.2, hold: 0.6, ahead: 0.42, drop: 0.012, bounce: 0, tip: 0.75, toes: 0.28, lift: 0.045, apart: 0.075 },
	{ cycle: 1.8, hold: 0.43, ahead: 0.42, drop: 0.05, bounce: 0.02, tip: 1, toes: 0.16, lift: 0.11, apart: 0.06 },
	{ cycle: 2.7, hold: 0.34, ahead: 0.38, drop: 0.06, bounce: 0.035, tip: 1.2, toes: 0.05, lift: 0.22, apart: 0.05 },
];
const PACED = Object.keys(PACES[0] as Pace) as (keyof Pace)[];

/**
 * Sparing a leg: a short stride; the bad foot down only for a moment, a little ahead, and dragged through turned out with its
 * toes along the ground, and the good one hurried past it. How far they go down as their weight comes onto the bad one.
 */
const LIMP = {
	cycle: 0.86,
	bad: { hold: 0.36, ahead: 0.6, tip: 0.2, toes: 0, lift: 0.004, out: 0.5 },
	good: { hold: 0.76, ahead: 0.3, tip: 0.6, toes: 0.12, lift: 0.045, out: 0.12 },
	/** The good foot comes down this far on in the stride from the bad one's landing. */
	after: 0.31,
	drop: 0.03,
	dip: 0.055,
	apart: 0.1,
} as const;

/** They're under way from the first of these (m/s), and stood again below the second. */
const GOES = [0.38, 0.22] as const;
/** Standing: how far apart the feet are (each side), one a little ahead of the other, and toes out. */
const STOOD = { apart: 0.105, ahead: 0.045, out: 0.17 } as const;
/** A foot steps after the body once it's this far out of place or this far turned from it; how long that takes (s), how high it goes. */
const STEP = { off: 0.11, turned: 0.5, takes: 0.27, lift: 0.045, tip: 0.35, both: 0.42 } as const;
/** The fastest a foot goes up or down (m/s). */
const UP = 3;
/** Under way, a foot on the ground this far from its hip can't stay there. */
const LEFT_BEHIND = 0.66;
/** The most the legs turn from the way the body faces toward the way they go: forward, and backing off. */
const LEGS_ROUND = [1.25, 0.8] as const;
/** Moved further than this between two frames, they've been put there: their feet are under them (m). */
const PUT = 0.9;

interface Foot {
	/** Where it is, flat on the ground (world, under its ankle), and the way it points. */
	x: number;
	z: number;
	yaw: number;
	/** Where it left the ground, how far through the stride (or the step) that was, and how far through it is now (-1: on the ground). */
	fromX: number;
	fromZ: number;
	fromYaw: number;
	since: number;
	air: number;
	/** By the clock (a step after the body), not by the stride. */
	quick: boolean;
	/** Up on its toes (over 0) or its heel, and off the ground. */
	tip: number;
	up: number;
	/** Where it's to come down, off the ground; and how low the ground is under it, down off a kerb (m). */
	toX: number;
	toZ: number;
	low: number;
}

interface Walker {
	on: boolean;
	x: number;
	z: number;
	speed: number;
	going: boolean;
	/** The way they're going (world), how far round from the way they face the legs are, and where they are in the stride (cycles). */
	dirX: number;
	dirZ: number;
	turn: number;
	phase: number;
	hips: number;
	feet: [Foot, Foot];
}

/** Where they are and how they're going. */
export interface Going {
	x: number;
	z: number;
	/** The way they face (world), and how fast they're going (m/s). */
	heading: number;
	vx: number;
	vz: number;
	/** How big they are (1: the standard figure). */
	scale: number;
	/** Which leg they're sparing: 0 the left, 1 the right, -1 neither. */
	bad: number;
	/** Theirs: which foot's the forward one, standing. */
	look: number;
	/** Where the roads lie lower than the pavements, how low is where, and how far down that has them (m). */
	levels?: Levels | null;
	level?: number;
}

/** How they're stood, or going, this frame. All lengths in the world's metres. */
export interface Stance {
	/** Left, then right: where the ankle is (x and z in the world, y over where they stand), the way the foot points, and up on its toes. */
	x: [number, number];
	y: [number, number];
	z: [number, number];
	yaw: [number, number];
	tip: [number, number];
	/** Is it on the ground? And how much higher that is under it than where they stand (one's on a kerb and the other isn't). */
	down: [boolean, boolean];
	step: [number, number];
	/** How high the hips are (for the standard figure), and the way the legs go (world). */
	hips: number;
	legs: number;
	/** Under way; and how far the left leg's ahead of the right one, -1 to 1 (for the arms). */
	going: boolean;
	swing: number;
	/** How much of their weight is on the leg they're sparing, 0 to 1. */
	onBad: number;
}

export const newStance = (): Stance => ({
	x: [0, 0],
	y: [SOLE, SOLE],
	z: [0, 0],
	yaw: [0, 0],
	tip: [0, 0],
	down: [true, true],
	step: [0, 0],
	hips: HIPS,
	legs: 0,
	going: false,
	swing: 0,
	onBad: 0,
});

const newFoot = (): Foot => ({
	x: 0,
	z: 0,
	yaw: 0,
	fromX: 0,
	fromZ: 0,
	fromYaw: 0,
	since: 0,
	air: -1,
	quick: false,
	tip: 0,
	up: 0,
	toX: 0,
	toZ: 0,
	low: 0,
});

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const ease = (t: number) => {
	const u = clamp(t, 0, 1);
	return u * u * (3 - 2 * u);
};
const share = (v: number) => v - Math.floor(v);
const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));

/** Everybody's feet. */
export class CrowdFeet {
	private readonly walkers: Walker[] = [];
	private readonly pace: Pace = { ...(PACES[0] as Pace) };

	constructor(count: number) {
		for (let i = 0; i < count; i++) {
			this.walkers.push({
				on: false,
				x: 0,
				z: 0,
				speed: 0,
				going: false,
				dirX: 0,
				dirZ: 1,
				turn: 0,
				phase: 0,
				hips: HIPS,
				feet: [newFoot(), newFoot()],
			});
		}
	}

	/** Nobody's anywhere yet (a new fight). */
	reset(): void {
		for (const w of this.walkers) w.on = false;
	}

	/** Off their feet: next time, they're put under them. */
	drop(i: number): void {
		(this.walkers[i] as Walker).on = false;
	}

	/** Somebody's feet, a frame on (`dt` seconds), into `out`. */
	step(i: number, p: Readonly<Going>, dt: number, out: Stance): Stance {
		const w = this.walkers[i] as Walker;
		const s = p.scale;
		const moved = Math.hypot(p.x - w.x, p.z - w.z);
		if (!w.on || moved > PUT) this.put(w, p);
		else if (dt > 0) {
			w.speed += (moved / dt - w.speed) * (1 - Math.exp(-14 * dt));
			const v = Math.hypot(p.vx, p.vz);
			if (v > 0.1) {
				w.dirX = p.vx / v;
				w.dirZ = p.vz / v;
			} else if (moved > 1e-3) {
				w.dirX = (p.x - w.x) / moved;
				w.dirZ = (p.z - w.z) / moved;
			}
			w.x = p.x;
			w.z = p.z;
			const goes = w.speed > GOES[w.going ? 1 : 0] * s;
			this.turnLegs(w, p, goes, dt);
			if (goes) this.go(w, p, moved, dt);
			else this.stand(w, p, dt);
			w.going = goes;
			for (const f of w.feet) f.low = toward(f.low, this.under(f, p), UP * dt);
		}
		return this.stance(w, p, dt, out);
	}

	/**
	 * How high the ground is that a foot goes by: the highest there is under any of it, and on its way, where it's to come
	 * down too. So it's up over a kerb before it gets there, and down from one once it's clear.
	 */
	private under(f: Readonly<Foot>, p: Readonly<Going>): number {
		if (!p.levels) return 0;
		const own = p.levels.underFoot(f.x, f.z, f.yaw, p.scale);
		return f.air < 0 ? own : Math.max(own, p.levels.underFoot(f.toX, f.toZ, f.yaw, p.scale));
	}

	/** Put somewhere: stood there, both feet under them. */
	private put(w: Walker, p: Readonly<Going>): void {
		w.on = true;
		w.x = p.x;
		w.z = p.z;
		w.speed = 0;
		w.going = false;
		w.turn = 0;
		w.hips = HIPS;
		w.dirX = Math.sin(p.heading);
		w.dirZ = Math.cos(p.heading);
		for (const k of [0, 1] as const) {
			const f = w.feet[k];
			this.rest(p, k, 0, f);
			f.air = -1;
			f.quick = false;
			f.tip = f.up = 0;
			f.low = this.under(f, p);
		}
	}

	/** The legs turn toward the way they're going, as far as hips do, or to go straight back; and square up again, stood. */
	private turnLegs(w: Walker, p: Readonly<Going>, goes: boolean, dt: number): void {
		const round = wrap(Math.atan2(w.dirX, w.dirZ) - p.heading);
		let to = 0;
		if (goes) {
			if (Math.abs(round) < 1.85) to = clamp(round, -LEGS_ROUND[0], LEGS_ROUND[0]);
			else to = clamp(wrap(round - Math.PI), -LEGS_ROUND[1], LEGS_ROUND[1]);
		}
		w.turn += (to - w.turn) * (1 - Math.exp(-9 * dt));
	}

	/** Where a foot is, stood: into `at`, `lead` seconds on from now. */
	private rest(p: Readonly<Going>, k: 0 | 1, lead: number, at: { x: number; z: number; yaw: number }): void {
		const sign = k === 0 ? 1 : -1;
		const sin = Math.sin(p.heading);
		const cos = Math.cos(p.heading);
		const side = sign * STOOD.apart * p.scale;
		const fore = (p.look % 2 === k ? 1 : -1) * STOOD.ahead * p.scale;
		at.x = p.x + p.vx * lead + cos * side + sin * fore;
		at.z = p.z + p.vz * lead - sin * side + cos * fore;
		at.yaw = p.heading + sign * STOOD.out;
	}

	private readonly place = { x: 0, z: 0, yaw: 0 };

	/** Stood: each foot where it is till the body's gone from over it, and then after it, one at a time. */
	private stand(w: Walker, p: Readonly<Going>, dt: number): void {
		const at = this.place;
		const s = p.scale;
		let worst = -1;
		let most = 1;
		for (const k of [0, 1] as const) {
			const f = w.feet[k];
			if (f.air >= 0 && !f.quick) this.pick(f, true, 0);
			if (f.air >= 0) continue;
			this.rest(p, k, 0, at);
			const off = Math.max(
				Math.hypot(at.x - f.x, at.z - f.z) / (STEP.off * s),
				Math.abs(wrap(at.yaw - f.yaw)) / STEP.turned,
			);
			if (off > most) {
				most = off;
				worst = k;
			}
		}
		if (worst >= 0) {
			const other = w.feet[1 - worst] as Foot;
			if (other.air < 0 || most * STEP.off > STEP.both) this.pick(w.feet[worst] as Foot, true, 0);
		}
		for (const k of [0, 1] as const) {
			const f = w.feet[k];
			if (f.air < 0) {
				f.up = 0;
				f.tip = toward(f.tip, 0, 10 * dt);
				continue;
			}
			f.air = Math.min(1, f.air + dt / STEP.takes);
			this.rest(p, k, STEP.takes * (1 - f.air), at);
			this.carry(f, at, f.air);
			f.up = toward(f.up, STEP.lift * Math.sin(Math.PI * f.air), UP * dt);
			f.tip = toward(f.tip, STEP.tip * Math.sin(Math.PI * Math.min(1, f.air * 1.25)), 14 * dt);
			if (f.air >= 1) f.air = -1;
		}
	}

	/** Off the ground, `since` the start of its way (0 to 1). */
	private pick(f: Foot, quick: boolean, since: number): void {
		f.fromX = f.x;
		f.fromZ = f.z;
		f.fromYaw = f.yaw;
		f.since = since;
		f.air = since;
		f.quick = quick;
	}

	/** On its way from where it left the ground to `to`, `u` of the way there. */
	private carry(f: Foot, to: Readonly<{ x: number; z: number; yaw: number }>, u: number): void {
		const e = ease(u);
		f.toX = to.x;
		f.toZ = to.z;
		f.x = f.fromX + (to.x - f.fromX) * e;
		f.z = f.fromZ + (to.z - f.fromZ) * e;
		f.yaw = f.fromYaw + wrap(to.yaw - f.fromYaw) * e;
	}

	/** The pace they go at. */
	private paceAt(v: number): Pace {
		const top = SPEEDS.length - 1;
		let n = 0;
		while (n < top - 1 && v > (SPEEDS[n + 1] as number)) n++;
		const from = SPEEDS[n] as number;
		const u = clamp((v - from) / ((SPEEDS[n + 1] as number) - from), 0, 1);
		const a = PACES[n] as Pace;
		const b = PACES[n + 1] as Pace;
		for (const key of PACED) this.pace[key] = a[key] + (b[key] - a[key]) * u;
		return this.pace;
	}

	/** Under way: each foot down, over and through, by how far they've gone. */
	private go(w: Walker, p: Readonly<Going>, moved: number, dt: number): void {
		const s = p.scale;
		const lame = p.bad >= 0;
		const pace = this.paceAt(w.speed / s);
		const cycle = (lame ? LIMP.cycle : pace.cycle) * s;
		const legs = p.heading + w.turn;
		const [sin, cos] = [Math.sin(legs), Math.cos(legs)];
		const back = w.dirX * sin + w.dirZ * cos < -0.2;
		w.phase += moved / cycle;
		const how = (k: 0 | 1) => (lame ? (k === p.bad ? LIMP.bad : LIMP.good) : pace);
		const late = (k: 0 | 1) => (lame ? (k === p.bad ? 0 : 1 - LIMP.after) : k * 0.5);
		if (!w.going) {
			// Off: the foot that's further behind them first, already half way through (it's under them).
			const along = (k: 0 | 1) => (w.feet[k].x - p.x) * w.dirX + (w.feet[k].z - p.z) * w.dirZ;
			const up = w.feet[0].air >= 0 ? 0 : w.feet[1].air >= 0 ? 1 : along(0) < along(1) ? 0 : 1;
			const since = 0.4;
			w.phase = how(up).hold + (1 - how(up).hold) * since - late(up);
			this.pick(w.feet[up], false, since);
		}
		const at = this.place;
		for (const k of [0, 1] as const) {
			const f = w.feet[k];
			const h = how(k);
			const u = share(w.phase + late(k));
			const over = h.hold * cycle;
			const sign = k === 0 ? 1 : -1;
			const apart = sign * (lame ? LIMP.apart : pace.apart) * s;
			/** Where it's down, `on` through the stride (over 1, less: where it comes down next). */
			const down = (on: number) => {
				const along = h.ahead * over - on * cycle;
				at.x = p.x + cos * apart + w.dirX * along;
				at.z = p.z - sin * apart + w.dirZ * along;
				at.yaw = legs + sign * ("out" in h ? h.out : 0.1);
			};
			if (f.air < 0) {
				if (u >= h.hold) this.pick(f, false, (u - h.hold) / (1 - h.hold));
				else {
					down(u);
					const off = Math.hypot(f.x - p.x - cos * apart, f.z - p.z + sin * apart);
					if (off > LEFT_BEHIND * s) this.pick(f, true, 0);
				}
			}
			if (f.air >= 0 && f.quick) {
				if (u >= h.hold) this.pick(f, false, (u - h.hold) / (1 - h.hold));
				else {
					// (Left behind, or caught half way through a step as they set off: down where it would be by now.)
					f.air = Math.min(1, f.air + dt / (STEP.takes * 0.6));
					down(u);
					this.carry(f, at, f.air);
					f.up = toward(f.up, STEP.lift * Math.sin(Math.PI * f.air), UP * dt);
					f.tip = toward(f.tip, 0, 14 * dt);
					if (f.air >= 1) f.air = -1;
					continue;
				}
			}
			const tip = back ? h.tip * 0.25 : h.tip;
			const toes = back ? -0.25 : h.toes;
			let to: number;
			if (f.air >= 0 && u < h.hold) {
				// Down.
				down(u);
				f.x = at.x;
				f.z = at.z;
				f.yaw = at.yaw;
				f.air = -1;
			}
			if (f.air >= 0) {
				const t = (u - h.hold) / (1 - h.hold);
				if (t < f.air) this.pick(f, false, t);
				f.air = t;
				down(u - 1);
				this.carry(f, at, (t - f.since) / Math.max(0.05, 1 - f.since));
				to = tip * (1 - ease(t / 0.7)) - toes * ease((t - 0.6) / 0.4);
				f.up = toward(f.up, h.lift * Math.sin(Math.PI * Math.min(1, t * 1.05)), UP * dt);
			} else {
				const q = u / h.hold;
				to = tip * ease((q - 0.5) / 0.5) - toes * (1 - ease(q / 0.22));
				f.up = 0;
			}
			f.tip = toward(f.tip, to, 16 * dt);
		}
	}

	/** Where it all leaves the ankles and the hips. */
	private stance(w: Walker, p: Readonly<Going>, dt: number, out: Stance): Stance {
		const s = p.scale;
		const legs = p.heading + w.turn;
		const lame = p.bad >= 0;
		const pace = this.paceAt(w.going ? w.speed / s : 0);
		const [sin, cos] = [Math.sin(legs), Math.cos(legs)];
		let hips: number = HIPS;
		out.onBad = 0;
		if (w.going) {
			hips -= lame ? LIMP.drop : pace.drop;
			if (lame) {
				const u = share(w.phase);
				out.onBad = u < LIMP.bad.hold + 0.04 ? Math.sin((Math.PI * u) / (LIMP.bad.hold + 0.04)) : 0;
				hips -= LIMP.dip * out.onBad;
			} else hips -= pace.bounce * Math.cos(4 * Math.PI * (w.phase - pace.hold / 2));
		}
		let most = 9;
		for (const k of [0, 1] as const) {
			const f = w.feet[k];
			// (Turned over the ball of the foot as its heel comes up; over its heel, with its toes up.)
			const over = f.tip > 0 ? BALL : -HEEL;
			const [ts, tc] = [Math.sin(f.tip), Math.cos(f.tip)];
			const ahead = over - over * tc + SOLE * ts;
			out.x[k] = f.x + Math.sin(f.yaw) * ahead * s;
			out.z[k] = f.z + Math.cos(f.yaw) * ahead * s;
			out.step[k] = f.low - (p.level ?? 0);
			out.y[k] = (f.up + Math.max(SOLE * tc + over * ts, TOE.under * tc + TOE.ahead * ts)) * s + out.step[k];
			out.yaw[k] = f.yaw;
			out.tip[k] = f.tip;
			out.down[k] = f.air < 0;
			if (f.air >= 0) continue;
			const side = (k === 0 ? 1 : -1) * FIGURE.hipHalf * s;
			const far = Math.hypot(out.x[k] - p.x - cos * side, out.z[k] - p.z + sin * side) / s;
			most = Math.min(most, out.y[k] / s + Math.sqrt(Math.max(0, LEG * LEG - far * far)));
		}
		// (As high as the legs reach; never right down for a foot that's been left somewhere.)
		hips = Math.max(HIPS - 0.13, Math.min(hips, most));
		w.hips = dt > 0 ? w.hips + (hips - w.hips) * (1 - Math.exp(-26 * dt)) : hips;
		out.hips = Math.max(HIPS - 0.14, Math.min(w.hips, most + 0.003));
		out.legs = legs;
		out.going = w.going;
		const [l, r] = w.feet;
		const along = (l.x - r.x) * w.dirX + (l.z - r.z) * w.dirZ;
		const ahead = w.dirX * sin + w.dirZ * cos;
		const full = (lame ? 0.5 : pace.cycle * 0.5) * s;
		out.swing = w.going ? clamp((along * ahead) / full, -1, 1) : 0;
		return out;
	}
}

/** `v` toward `to`, no further than `by`. */
const toward = (v: number, to: number, by: number) => v + clamp(to - v, -by, by);
