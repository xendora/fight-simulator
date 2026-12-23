import type { Motion } from "../content/motion";
import type { Vec3 } from "../sim/vec";
import type { Place } from "./contact";
import { solveTwoBone, type V } from "./ik";
import { FOOT } from "./limbs";
import type { P3, Pose } from "./pose";
import { BODY } from "./skeleton";

/**
 * How their feet carry them.
 *
 * A foot is either on the ground, and then it stays where it was put, in the world, while the body goes on over it;
 * or it's in the air, on its way to where it comes down next. (Drawn going round and round under a body that slides
 * along, a foot on the ground went over it at nearly half the speed of the run.) Running, which of the two each is goes
 * by a stride whose length goes with their speed, and the rest of them goes with the stride: hips and shoulders turning
 * against each other, the hips falling and rising, the arms against the legs. Standing, a foot stays put until the
 * body has left it behind, or turned away from over it, and then steps after it.
 *
 * All of it is laid over the pose the animator has come to, after that has eased and been held to a limb's speed: a
 * foot that stands still in the world is going backward under a runner at the whole speed of the run. How long the
 * strides are, how high the feet come and how much of the rest of them goes with it is whoever's it is (`Motion`).
 */

/** What somebody's feet are doing this frame. None: they go where the pose has them. */
export type Footing =
	/** Getting along (rig, standard body, m/s: to their left, and forward), and whether the arms swing with it. */
	| { how: "go"; left: number; fwd: number; arms: boolean; stride?: number }
	/** Standing: where the pose has them, a step at a time, each of this long (s). */
	| { how: "stand"; left: number; fwd: number; step: number }
	/**
	 * One leap, low over the ground: which way (rig), how far there is of it still to go (standard body, m), and how
	 * long they've been at it (s). Off the far foot and onto the near one.
	 */
	| { how: "leap"; left: number; fwd: number; more: number; since: number }
	/** Off the ground, close along it: as the pose has them, but no toes trailing on it. */
	| { how: "skim" };

/** A foot that has just come down: whose, where (world), and how hard (0..1: a shuffle on the spot to flat out). */
export interface Step {
	who: 0 | 1;
	at: Vec3;
	hard: number;
}

/** By how fast they go (standard body, m/s): how far from one fall of a foot to the next of the same one... */
const PACES = [0, 1, 2.4, 4, 6, 8.5, 14] as const;
const STRIDES = [1, 1.25, 1.9, 2.6, 3.3, 4, 5.2] as const;
/** ...how much of that the foot is on the ground for... */
const CONTACT = [0.6, 0.76, 0.84, 0.84, 0.84, 0.86, 0.9] as const;
/** ...and how high it's picked up on the way to the next. */
const LIFT = [0.06, 0.08, 0.12, 0.2, 0.28, 0.36, 0.44] as const;

/** How far somebody goes from one fall of a foot to the next of the same one, at this speed (both for the standard body). */
export const strideAt = (speed: number, { stride }: Pick<Motion, "stride">) => table(STRIDES, speed) * stride;

/** Slower than the first of these they stand, and step after themselves; faster than the second, they walk (m/s). */
const WALK = [0.6, 0.9] as const;
/** What the stride is worked out from comes up to how fast they're going no faster than this (m/s²): quick short steps first. */
const PACE = 45;
/** The least time a foot is in the air for (s), and the fastest it's swung on to wherever it's going now (m/s, over the body). */
const SWING = 0.1;
const SWUNG = 6;
/** Coming down, a foot's reaching this far past where it lands at the most (m), so it's going back with the ground as it does. */
const REACHES = 0.16;
/** Going more to the side than this (the share of it that's sideways), they set off with the near foot. */
const ASIDE = 0.8;
/** The furthest a foot on the ground is left behind, or out to the side of where it would come down (m): then it's picked up. */
const LEFT_BEHIND = 0.58;
/**
 * The heel's up this far (degrees) by the time the foot leaves the ground, at a jog or faster. And going backward it's up
 * this far as it comes down, toes first.
 */
const HEEL_OFF = 48;
const TOES_FIRST = 30;
/**
 * How far a foot's toes are pointed past square to its shin (degrees; see limbs.ts), hanging off the ground halfway
 * through a step. (On it, that's a few more than its heel's up by, as far as there's room for: so its toes are always on
 * the ground.) Walking, it comes down with its toes up this far, heel first. And the most they're ever pointed: past
 * square to the shin, and down.
 */
const TOES = { hung: 8, on: 6, up: 9, most: 58, down: 85 } as const;
/** Off the ground, no part of a foot is nearer it than this (m), till it comes down. */
const CLEARS = 0.028;
/**
 * Going by the other one, a foot in the air keeps this far to its own side of it (m), over so much of the way, and goes out
 * there no quicker than this (m/s). Further than `crossed` over on the other side already, it isn't going by it.
 */
const PASSES = { apart: 0.19, over: 0.34, crossed: -0.1, quick: 3.5 } as const;
/** The most an ankle bends (degrees): past it, a foot on the ground comes up onto its toes. */
const ANKLE = 36;
/** The furthest an ankle is put from its hip (m): a leg straight, but for a hair. And a heel comes up no further than this. */
const LEG = 0.992 * (BODY.thigh + BODY.shin);
const ON_TOES = 68;
/** How fast a heel comes down again with nothing to hold it up (degrees a second). */
const HEEL_DOWN = 700;

/** Standing, a foot steps after the body once it's this far out of place (m), or turned this far away from it (radians)... */
const OUT_OF_PLACE = 0.13;
const TURNED = 0.44;
/** ...or once its leg's this much too short to have it there (m); one at a time, unless it's further out than this (m). */
const SHORT = 0.02;
const BOTH = 0.42;
/** It comes down as far ahead of its place as they'll go in this long (s), and no further than this (m). */
const AHEAD = [0.09, 0.3] as const;
/** How long one takes, on the spot (s). */
export const STEP = 0.15;
/**
 * The right leg, when they're sparing it (`Gait.lame`): how much later in the stride it comes down, and how much less of
 * it that foot's on the ground for, with the other down for longer; and as their weight comes onto it, how far they go
 * down (m) and over to that side and forward (degrees), at a stroll and at a run.
 */
const LIMP = { late: 0.08, short: 0.24, long: 0.1, dips: [0.045, 0.07], over: [9, 10], bows: 5 } as const;
/** How high a step standing goes: at least, and with how far it goes (m). */
const STEP_UP = [0.035, 0.12] as const;

/** An ankle the pose has higher than this isn't one of a foot on the ground, up on its toes or not: that foot's the pose's (m). */
const HELD_UP = 0.2;
/** Standing in a pose of its own (a strike, a throw), a foot with its ankle no higher than this is flat on the ground (m). */
const FLAT = 0.1;
/** The furthest a foot on the ground is left turned from the hips over it (radians): then it turns with them, where it is. */
const TWISTED = 0.9;
/** How quickly a foot in the air comes round to the way it'll come down (1/s). */
const COME_ROUND = 24;

/** The hips against the chest as they stride (degrees each way), and the arms (m, for the standard body). */
const HIPS = 9;
const ARMS = 0.26;
/** The fastest any of that goes from one side of it to the other (the whole way there and back is 4, a second). */
const SWINGS = 30;
/**
 * The hips turn with the way they run, but no further than this (degrees), at so much a second, and no faster than this
 * (degrees a second); and the chest turns back over them to whoever they're facing by this share of it.
 */
const HIPS_ROUND = 82;
const HIPS_TURN = 12;
const HIPS_FAST = 540;
const CHEST_BACK = 0.85;
/**
 * Leaning into it as they speed up, and back as they stop: degrees for each m/s², the most forward and back, and the
 * spring it goes through (how quick, and how soon it settles), which takes them a little past upright and back.
 */
const LEAN = { by: 0.3, fwd: 20, back: 22, side: 14, quick: 15, settle: 0.42 } as const;
/** How quickly all this comes on, and goes off again (s): a strike started at a run is out in five frames. */
const ON = 0.1;
const OFF = 0.07;

/**
 * A leap (see `Footing`), by the clock (s): the far foot pushes off till the first of these, the near one comes down at
 * the second and the far one after it at the third; how high each goes (m), and how deep they sink on the near leg.
 */
const LEAP = { push: 0.055, down: 0.17, after: 0.25, high: [0.12, 0.17] } as const;

const DEG = Math.PI / 180;
/** The ankle's height with the sole flat, and the ball of the foot from it (standard body, m). */
const SOLE = FOOT.down + FOOT.round;

interface Foot {
	readonly side: 1 | -1;
	/** On the ground, and if so where, sole flat, and which way it points (world). */
	down: boolean;
	x: number;
	z: number;
	yaw: number;
	/** Which way it points in the rig (radians to the left of ahead). */
	way: number;
	/** Off it by a step of its own (or, just taken over from the pose, with the rest of them: down off a jump, say). */
	stepped: boolean;
	/** How far through the step (0..1), how high that goes, and how far out it's kept to go by the other one (m). */
	through: number;
	high: number;
	aside: number;
	/**
	 * The heel's this far up off the ground (degrees), over the ball of the foot; how far it was as it left it, and how far
	 * it will be as it comes down.
	 */
	heel: number;
	left: number;
	lands: number;
	/** The ankle, with the sole flat or on its way between two places (rig, standard body); and as it's drawn. */
	readonly at: P3;
	readonly drawn: P3;
}

const newFoot = (side: 1 | -1): Foot => ({
	side,
	down: false,
	x: 0,
	z: 0,
	yaw: 0,
	way: 0,
	stepped: false,
	through: 1,
	high: 0,
	aside: 0,
	heel: 0,
	left: 0,
	lands: 0,
	at: [0, 0, 0],
	drawn: [0, 0, 0],
});

/** What's laid over the pose for the stride, so it can be taken off again. */
interface Sway {
	hip: P3;
	handL: P3;
	handR: P3;
	pelvisYaw: number;
	lean: number;
	side: number;
	twist: number;
}
const noSway = (): Sway => ({
	hip: [0, 0, 0],
	handL: [0, 0, 0],
	handR: [0, 0, 0],
	pelvisYaw: 0,
	lean: 0,
	side: 0,
	twist: 0,
});

export class Gait {
	/** Whose stride it is. */
	motion!: Motion;
	/** How much they're sparing their right leg (0..1: see `LIMP`). */
	lame = 0;
	/** How far through a stride they are (0..1): the left foot comes down at 0, the right halfway (or late, lame). */
	phase = 0;
	/** Which feet came down this frame, and how hard (0..1). */
	readonly fell: [number, number] = [0, 0];
	private readonly feet: readonly [Foot, Foot] = [newFoot(1), newFoot(-1)];
	private known = false;
	private going = false;
	/** Which feet have left the ground in the leap they're in (they come down once). */
	private readonly leapt: [boolean, boolean] = [false, false];
	private pace = 0;
	/** How much of the stride is on them (0..1). */
	private on = 0;
	/** How far round the way they go has the hips (degrees), and how far round they are with how they stand on top of it. */
	private hips = 0;
	private turned = 0;
	private swing = 0;
	private arms = 0;
	private bob = 0;
	private limps = 0;
	private readonly was = { left: 0, fwd: 0, on: false };
	private readonly lean = { fwd: 0, left: 0, vFwd: 0, vLeft: 0 };
	private readonly sway = noSway();
	// Where they're drawn.
	private x = 0;
	private z = 0;
	private yaw = 0;
	private c = 1;
	private s = 0;
	private k = 1;

	/** Nothing of it left: they're drawn some other way altogether. */
	none(): void {
		Object.assign(this.sway, noSway());
		this.known = false;
		this.going = false;
		this.on = 0;
		this.pace = 0;
	}

	/** The steps that came down this frame, on ground at this height. */
	steps(who: 0 | 1, y: number, out: Step[]): void {
		for (const [i, foot] of this.feet.entries()) {
			const hard = this.fell[i] as number;
			if (hard > 0 && foot.stepped) out.push({ who, at: { x: foot.x, y, z: foot.z }, hard });
		}
	}

	/** Take off what the stride laid over the pose, before that's eased on to the next. */
	off(out: Pose): void {
		const { sway } = this;
		for (const key of ["hip", "handL", "handR"] as const) {
			for (let i = 0; i < 3; i++) out[key][i] = (out[key][i] as number) - (sway[key][i] as number);
		}
		for (const key of ["pelvisYaw", "lean", "side", "twist"] as const) out[key] -= sway[key];
	}

	/**
	 * Put the feet where they go, and lay the stride over the rest.
	 *
	 * @param out the pose as it's eased and limited, and `target` what it's on its way to, whose feet are where they stand
	 * @param at where they're drawn, and `scale` their size against the standard body
	 */
	lay(
		out: Pose,
		target: Readonly<Pose>,
		footing: Footing | null,
		at: Readonly<Place>,
		scale: number,
		dt: number,
	): void {
		const far = Math.hypot(at.x - this.x, at.z - this.z);
		this.x = at.x;
		this.z = at.z;
		this.yaw = at.yaw;
		this.c = Math.cos(at.yaw);
		this.s = Math.sin(at.yaw);
		this.k = scale;
		this.fell[0] = 0;
		this.fell[1] = 0;
		// (Put somewhere else altogether: they start again from how they stand there.)
		if (far > 1.5 * scale) this.known = false;
		const tipped = Math.abs(out.bodyPitch) > 25 || Math.abs(target.bodyPitch) > 25;
		const spun = Math.abs(out.spin) > 25 || Math.abs(target.spin) > 25;
		const skims = footing?.how === "skim";
		const feet = footing && footing.how !== "skim" && !tipped && !spun ? footing : null;
		if (!feet) this.known = false;
		else if (!this.known) this.find(out);
		const go = feet?.how === "go" ? feet : null;
		const speed = feet && feet.how !== "leap" ? Math.hypot(feet.left, feet.fwd) : 0;
		this.pace += Math.max(-PACE * dt, Math.min(PACE * dt, (go ? speed : 0) - this.pace));
		const walking = go !== null && speed > (this.going ? WALK[0] : WALK[1]);
		if (feet?.how !== "leap") this.leapt[0] = this.leapt[1] = false;
		const reach = go?.stride ?? 1;
		const stride = strideAt(this.pace, this.motion) * reach;
		const contact = Math.min(table(CONTACT, this.pace) * reach, stride * 0.9);
		if (go && walking) {
			if (!this.going) this.setOff(go.left / speed, go.fwd / speed, contact, contact / stride);
			this.phase = (this.phase + (speed * dt) / stride) % 1;
		}
		this.going = walking;
		this.on = Math.max(0, Math.min(1, this.on + (walking ? dt / ON : -dt / OFF)));
		// The rest of them first: where a foot can go is where its hip has got to.
		this.carry(out, go, dt);
		if (feet) {
			if (feet.how === "leap") this.leap(out, target, feet, dt);
			else if (walking) this.stride(out, feet.left / speed, feet.fwd / speed, speed, stride, contact, dt);
			else this.stand(out, target, feet.left, feet.fwd, feet.how === "stand" ? feet.step : STEP, dt);
		}
		for (const [i, foot] of this.feet.entries()) {
			if (feet) this.place(out, target, foot, i as 0 | 1, walking, dt);
			else if (skims) this.skim(out, foot, i as 0 | 1);
			else if (!tipped && !spun) this.flat(out, target, foot, i as 0 | 1);
		}
	}

	/** When in the stride a foot comes down (0..1), and how long it's on the ground for against the usual. */
	private comes(i: number): number {
		return i === 0 ? 0 : 0.5 - LIMP.late * this.lame;
	}
	private lasts(i: number): number {
		return 1 + (i === 0 ? LIMP.long : -LIMP.short) * this.lame;
	}

	/** Going along over the ground: up off it, however its toes hang. */
	private skim(out: Pose, foot: Foot, i: 0 | 1): void {
		const ankle = i === 0 ? out.footL : out.footR;
		this.fromPose(out, ankle, foot.drawn);
		foot.way = heading(out, i);
		KNEEL[0] = Math.sin(foot.way);
		KNEEL[2] = Math.cos(foot.way);
		const tipped = Math.max(0, (i === 0 ? out.toesL : out.toesR) + this.leaning(out, foot, KNEEL));
		const up = ankleAt(Math.min(90, tipped)) + CLEARS;
		if (foot.drawn[1] >= up) return;
		foot.drawn[1] = up;
		this.toPose(out, foot.drawn, ankle);
	}

	/** Not stepping: but a foot the pose has flat on the ground under a knee out over its toes is up on them all the same. */
	private flat(out: Pose, target: Readonly<Pose>, foot: Foot, i: 0 | 1): void {
		const ankle = i === 0 ? out.footL : out.footR;
		if (this.fromPose(target, i === 0 ? target.footL : target.footR, HOME[i] as P3)[1] > FLAT) return;
		if (this.fromPose(out, ankle, foot.at)[1] > FLAT) return;
		foot.at[1] = SOLE;
		foot.way = heading(out, i);
		foot.heel = 0;
		KNEEL[0] = Math.sin(foot.way);
		KNEEL[2] = Math.cos(foot.way);
		this.up(foot);
		this.bent(out, foot, KNEEL);
		if (foot.heel > 0) this.toPose(out, foot.drawn, ankle);
	}

	/** The feet as they're drawn, just now taken over from the pose: on the ground where they stand, or on their way down. */
	private find(out: Readonly<Pose>): void {
		this.known = true;
		this.going = false;
		for (const [i, foot] of this.feet.entries()) {
			this.fromPose(out, i === 0 ? out.footL : out.footR, foot.at);
			foot.way = heading(out, i);
			foot.through = 0;
			foot.high = STEP_UP[0];
			foot.aside = 0;
			foot.heel = 0;
			foot.left = 0;
			foot.down = false;
			foot.stepped = false;
			if (foot.at[1] >= HELD_UP) continue;
			// (Up on its toes, it's flat a little further back. With its knee behind it, that high, it's in the air.)
			KNEEL[0] = Math.sin(foot.way);
			KNEEL[2] = Math.cos(foot.way);
			for (let n = 0; n < 3; n++) foot.drawn[n] = foot.at[n] as number;
			const heel = heelFor(foot.at[1]);
			if (heel - this.leaning(out, foot, KNEEL) < TOES.most) this.plant(foot, heel);
		}
	}

	/** Set down where its ankle is, pointing the way it has come round to, with its heel up this far (degrees). */
	private plant(foot: Foot, heel: number): void {
		const on = forward(heel);
		const x = foot.at[0] - Math.sin(foot.way) * on;
		const z = foot.at[2] - Math.cos(foot.way) * on;
		foot.down = true;
		foot.through = 1;
		foot.heel = heel;
		foot.at[0] = x;
		foot.at[1] = SOLE;
		foot.at[2] = z;
		foot.x = this.x + (x * this.c + z * this.s) * this.k;
		foot.z = this.z + (-x * this.s + z * this.c) * this.k;
		foot.yaw = this.yaw + foot.way;
	}

	/** Where a foot that's on the ground has got to in the rig, now that's moved on. */
	private left(foot: Foot): void {
		const x = (foot.x - this.x) / this.k;
		const z = (foot.z - this.z) / this.k;
		foot.at[0] = x * this.c - z * this.s;
		foot.at[1] = SOLE;
		foot.at[2] = x * this.s + z * this.c;
	}

	/** Pick a foot up from where it's drawn. */
	private pick(foot: Foot, high: number): void {
		foot.down = false;
		foot.stepped = true;
		foot.through = 0;
		foot.high = high;
		foot.aside = 0;
		for (let i = 0; i < 3; i++) foot.at[i] = foot.drawn[i] as number;
		foot.left = foot.heel;
		foot.heel = 0;
	}

	/** Somewhere on the ground (rig) brought in to where the leg reaches, with the heel up this far as it lands. */
	private within(out: Readonly<Pose>, foot: Foot, x: number, z: number, heel: number): V {
		hipOf(out, foot.side);
		const up = HIP.y - ankleAt(heel);
		const far = Math.sqrt(Math.max(0, LEG * LEG - up * up));
		const short = Math.min(1, far / Math.max(1e-6, Math.hypot(x - HIP.x, z - HIP.z)));
		SPOT.x = HIP.x + (x - HIP.x) * short;
		SPOT.z = HIP.z + (z - HIP.z) * short;
		return SPOT;
	}

	/** How much too short a leg is to have its foot where that's on the ground (m): up on its toes, if it's behind them. */
	private short(out: Readonly<Pose>, foot: Foot): number {
		hipOf(out, foot.side);
		const sin = Math.sin(foot.way);
		const cos = Math.cos(foot.way);
		const x = foot.at[0] - HIP.x;
		const z = foot.at[2] - HIP.z;
		const heel = x * sin + z * cos < 0 ? HEEL_OFF : 0;
		const on = forward(heel);
		return Math.hypot(x + sin * on, ankleAt(heel) - HIP.y, z + cos * on) - LEG;
	}

	/** On with a step, to come down here (rig) in this long, or as near it as the leg goes. Down? */
	private step(out: Readonly<Pose>, foot: Foot, x_: number, z_: number, due: number, dt: number): boolean {
		const { x, z } = this.within(out, foot, x_, z_, foot.lands);
		const left = Math.max(due, Math.hypot(x - foot.at[0], z - foot.at[2]) / SWUNG);
		if (dt > 0 && left > due + dt && foot.through > 0.5) {
			// (Nearly down, and it's to come down somewhere else: up again on the way there, from where it is.)
			const was = rise(foot);
			foot.through = Math.max(0.5, Math.min(foot.through, 1 - left / STEP));
			foot.at[1] += was - rise(foot);
		}
		const was = foot.through;
		// (On the nearest frame to when it's due, not the first after it.)
		const now = left <= 1.5 * dt ? 1 : was + ((1 - was) * dt) / left;
		foot.through = now;
		// (Of what's left of the way, by where it has got to: so it ends up there however that moves meanwhile.)
		const e = smooth(was);
		const k = e >= 1 ? 1 : (smooth(now) - e) / (1 - e);
		const on = forward(foot.lands);
		foot.at[0] += (x + Math.sin(foot.way) * on - foot.at[0]) * k;
		foot.at[1] += (ankleAt(foot.lands) - foot.at[1]) * k;
		foot.at[2] += (z + Math.cos(foot.way) * on - foot.at[2]) * k;
		if (now < 1) return false;
		this.plant(foot, foot.lands);
		return true;
	}

	/** Walking or running, this way over the ground (rig, a unit long), with a stride and what of it a foot is down for (m). */
	private stride(
		out: Readonly<Pose>,
		left: number,
		fwd: number,
		speed: number,
		length: number,
		usual: number,
		dt: number,
	): void {
		const turned = this.turned * DEG;
		const wide = lerp(0.14, 0.085 + 0.04 * Math.abs(Math.sin(turned)), Math.min(1, this.pace / 3));
		const width = wide + this.motion.apart;
		const high = table(LIFT, this.pace) * this.motion.lift;
		// (How far the heel comes up: hardly at all at a stroll.)
		const heels = Math.max(0.3, Math.min(1, this.pace / 2.4));
		const back = left * Math.sin(turned) + fwd * Math.cos(turned) < 0;
		for (const [i, foot] of this.feet.entries()) {
			const contact = Math.min(usual * this.lasts(i), length * 0.92);
			const share = contact / length;
			const ph = (this.phase + this.comes(i)) % 1;
			const down = ph < share;
			// Where it comes down: ahead of the hips the way they go, and out to its own side of them. (Late, it's wherever
			// it would have got to by now.)
			const due = down ? 0 : ((1 - ph) * length) / speed;
			const along = down ? (0.5 - ph / share) * contact : contact / 2 + Math.min(REACHES, speed * due);
			const x = left * along + Math.cos(turned) * width * foot.side;
			const z = fwd * along - Math.sin(turned) * width * foot.side;
			if (foot.down) {
				this.left(foot);
				const behind = -(foot.at[0] * left + foot.at[2] * fwd);
				const across = Math.abs((foot.at[0] - x) * fwd - (foot.at[2] - z) * left);
				// (Down a moment early, it stays.)
				const off = !down && ph < (1 + share) / 2;
				// (Left in front of them as they go back, there's no coming up over its toes to reach it.)
				const far = back && this.short(out, foot) > 0;
				if (off || far || behind > LEFT_BEHIND || across > LEFT_BEHIND) this.pick(foot, high);
			}
			if (foot.down) {
				// Up over its toes as they leave it behind; going backward, down off them as they come over it.
				const over = down ? 2 * (ph / share) - 1 : -1;
				const up = back ? TOES_FIRST * smooth(-over) : HEEL_OFF * smooth(over);
				foot.heel += Math.max(-HEEL_DOWN * dt, up * heels - foot.heel);
				continue;
			}
			foot.lands = back ? TOES_FIRST * heels : 0;
			foot.high += (high - foot.high) * Math.min(1, dt * 12);
			if (this.step(out, foot, x, z, Math.max(due, (1 - foot.through) * SWING), dt)) {
				this.fell[i] = Math.min(1, 0.2 + (0.8 * this.pace) / (PACES.at(-1) as number));
			}
		}
	}

	/**
	 * Setting off: on from whichever foot is in front, and the one behind comes through. Off to the side it's the near foot
	 * that goes out first, off the far one: that coming through would be across the other leg.
	 */
	private setOff(left: number, fwd: number, contact: number, share: number): void {
		const along = this.feet.map((foot) => {
			if (foot.down) this.left(foot);
			return foot.at[0] * left + foot.at[2] * fwd;
		}) as [number, number];
		const front = along[1] > along[0] ? 1 : 0;
		const on = Math.abs(left) > ASIDE ? 1 - front : front;
		const ph = share * this.lasts(on) * Math.max(0.05, Math.min(0.9, 0.5 - (along[on] as number) / contact));
		this.phase = (ph + 1 - this.comes(on)) % 1;
	}

	/** Standing, or shuffling along. */
	private stand(
		out: Readonly<Pose>,
		target: Readonly<Pose>,
		left: number,
		fwd: number,
		time: number,
		dt: number,
	): void {
		const off: [number, number] = [0, 0];
		const far: [number, number] = [0, 0];
		for (const [i, foot] of this.feet.entries()) {
			const home = this.fromPose(target, i === 0 ? target.footL : target.footR, HOME[i] as P3);
			if (!foot.down) continue;
			this.left(foot);
			if (home[1] > HELD_UP) {
				this.pick(foot, 0);
				continue;
			}
			const turned = Math.abs(shortest(foot.yaw - this.yaw - heading(target, i)));
			const { x, z } = this.within(out, foot, home[0], home[2], heelFor(home[1]));
			far[i] = Math.hypot(foot.at[0] - x, foot.at[2] - z);
			off[i] = Math.max(far[i] / OUT_OF_PLACE, turned / TURNED, this.short(out, foot) / SHORT);
		}
		const first = off[1] > off[0] ? 1 : 0;
		for (const i of [first, 1 - first] as const) {
			const foot = this.feet[i] as Foot;
			const other = this.feet[1 - i] as Foot;
			if (!foot.down || (off[i] as number) <= 1) continue;
			if (other.down || (far[i] as number) > BOTH) {
				this.pick(foot, STEP_UP[0] + STEP_UP[1] * Math.min(1, (far[i] as number) / 0.6));
			}
		}
		// (Going along, it comes down ahead of its place, for the body to come over it.)
		const speed = Math.hypot(left, fwd);
		const lead = speed > 0 ? Math.min(AHEAD[0], AHEAD[1] / speed) : 0;
		for (const [i, foot] of this.feet.entries()) {
			const home = HOME[i] as P3;
			if (foot.down) {
				foot.heel = Math.max(heelFor(home[1]), foot.heel - HEEL_DOWN * dt);
				continue;
			}
			if (home[1] > HELD_UP) {
				// The pose's own, held up.
				this.fromPose(out, i === 0 ? out.footL : out.footR, foot.at);
				foot.through = 0;
				foot.high = 0;
				continue;
			}
			foot.lands = heelFor(home[1]);
			if (this.step(out, foot, home[0] + left * lead, home[2] + fwd * lead, (1 - foot.through) * time, dt)) {
				this.fell[i] = 0.08 + 0.25 * Math.min(1, foot.high / 0.15);
			}
		}
	}

	/** A leap: off the foot that's furthest from where they're going, and down on the other. */
	private leap(out: Readonly<Pose>, target: Readonly<Pose>, how: Extract<Footing, { how: "leap" }>, dt: number): void {
		const { left, fwd, more, since } = how;
		for (const i of [0, 1]) this.fromPose(target, i === 0 ? target.footL : target.footR, HOME[i] as P3);
		const along = (p: P3) => p[0] * left + p[2] * fwd;
		// (Straight ahead or back, it's as their feet stand.)
		const near = along(HOME[0]) >= along(HOME[1]) ? 0 : 1;
		for (const [i, foot] of this.feet.entries()) {
			const home = HOME[i] as P3;
			const first = i === near;
			const at = first ? LEAP.down : LEAP.after;
			if (foot.down) {
				this.left(foot);
				// (Down, it stays, unless they never got as far as that: up against somebody.)
				if (this.leapt[i] && this.short(out, foot) < SHORT) {
					foot.heel = Math.max(0, foot.heel - HEEL_DOWN * dt);
					continue;
				}
				if (!this.leapt[i] && !first && since < LEAP.push) {
					// (Pushing off: up onto the ball of it.)
					foot.heel = Math.min(HEEL_OFF, foot.heel + (HEEL_OFF / LEAP.push) * dt);
					continue;
				}
				this.pick(foot, (first ? LEAP.high[0] : LEAP.high[1]) * this.motion.dodge.high);
			}
			this.leapt[i] = true;
			const x = home[0] + left * more;
			const z = home[2] + fwd * more;
			foot.lands = 0;
			if (this.step(out, foot, x, z, Math.max(at - since, (1 - foot.through) * SWING), dt)) {
				this.fell[i] = first ? 0.7 : 0.35;
			}
		}
	}

	/** The rest of them with the stride, and with how hard they're speeding up or stopping. */
	private carry(out: Pose, go: Extract<Footing, { how: "go" }> | null, dt: number): void {
		const { sway, was, lean, motion } = this;
		// The hips go round to the way they run; the chest stays on whoever they're facing.
		let to = 0;
		const speed = go ? Math.hypot(go.left, go.fwd) : 0;
		const back = go !== null && speed > 0 && go.fwd / speed < BACKWARD;
		if (go && speed > 0) {
			to = Math.atan2(back ? -go.left : go.left, back ? -go.fwd : go.fwd) / DEG;
			// (From however they stand: side on, there's further to go one way than the other.)
			to = (Math.max(-HIPS_ROUND, Math.min(HIPS_ROUND, to)) - out.pelvisYaw) * Math.min(1, speed / 3);
		}
		const round = (to - this.hips) * (1 - Math.exp(-HIPS_TURN * dt));
		this.hips += Math.max(-HIPS_FAST * dt, Math.min(HIPS_FAST * dt, round));
		// Leaning, by how hard they speed up or slow down.
		if (dt > 0) {
			const fwd = go && was.on ? (go.fwd - was.fwd) / dt : 0;
			const left = go && was.on ? (go.left - was.left) / dt : 0;
			const wantFwd = Math.max(-LEAN.back, Math.min(LEAN.fwd, fwd * LEAN.by));
			const wantLeft = Math.max(-LEAN.side, Math.min(LEAN.side, left * LEAN.by));
			const { quick, settle } = LEAN;
			// (In steps no spring runs away with, however long the frame.)
			for (let left_ = dt; left_ > 0; left_ -= 1 / 120) {
				const h = Math.min(left_, 1 / 120);
				lean.vFwd += (quick * quick * (wantFwd - lean.fwd) - 2 * settle * quick * lean.vFwd) * h;
				lean.vLeft += (quick * quick * (wantLeft - lean.left) - 2 * settle * quick * lean.vLeft) * h;
				lean.fwd += lean.vFwd * h;
				lean.left += lean.vLeft * h;
			}
			was.on = go !== null;
			was.fwd = go?.fwd ?? 0;
			was.left = go?.left ?? 0;
		}
		const w = this.on;
		const share = table(CONTACT, this.pace) / table(STRIDES, this.pace);
		const amount = Math.max(0, Math.min(1, (this.pace - 0.25) / 2)) * w;
		const running = Math.max(0, Math.min(1, (this.pace - 2.5) / 2));
		const turn = 2 * Math.PI * this.phase;
		// (Setting off again, it's from another foot, and turning back it's the other way about: they come round to that.)
		const come = (from: number, to_: number, most: number) =>
			from + Math.max(-most * dt, Math.min(most * dt, to_ - from));
		// Lowest as each foot's under them, running (walking, that's when they're highest).
		this.bob = come(this.bob, Math.cos(2 * (turn - Math.PI * share)), 2 * SWINGS);
		// The left foot forward, the hips go round to the right and the shoulders to the left. And the other way going back.
		this.swing = come(this.swing, Math.cos(turn) * amount * (back ? -1 : 1), SWINGS);
		const { bob, swing: stride } = this;
		// Lame, down on that side as their weight comes onto it.
		const weight = 0.5 + 0.5 * Math.cos(turn + 2 * Math.PI * this.comes(1) - Math.PI * share * this.lasts(1));
		this.limps = come(this.limps, weight * weight * amount * this.lame, SWINGS);
		const bows = LIMP.bows * this.limps;
		const over = lerp(...LIMP.over, running) * this.limps;
		sway.hip[0] = 0.02 * Math.cos(turn - Math.PI * share) * amount * (1 - running) + 0.004 * lean.left;
		sway.hip[1] = lerp(0.012, -0.034, running) * bob * amount * motion.bob - 0.004 * Math.max(0, -lean.fwd);
		sway.hip[1] -= lerp(...LIMP.dips, running) * this.limps;
		sway.hip[2] = -0.004 * lean.fwd;
		sway.pelvisYaw = this.hips - HIPS * stride;
		this.arms = come(this.arms, go?.arms ? 1 : 0, 1 / OFF);
		sway.twist = -CHEST_BACK * this.hips + lerp(HIPS, motion.shoulders, this.arms) * stride;
		// (How they lean is over their hips: turned, it's still the way it was over the ground.)
		const stood = out.pelvisYaw * DEG;
		const f = out.lean * Math.cos(stood) - out.side * Math.sin(stood) + lean.fwd + bows;
		const l = out.lean * Math.sin(stood) + out.side * Math.cos(stood) + lean.left - over;
		this.turned = out.pelvisYaw + this.hips;
		const c = Math.cos(this.turned * DEG);
		const s = Math.sin(this.turned * DEG);
		sway.lean = f * c + l * s - out.lean;
		sway.side = -f * s + l * c - out.side + 3 * stride;
		const arms = ARMS * motion.arms * this.arms * stride * (1 + 0.35 * Math.max(0, (this.pace - 8.5) / 5.5));
		sway.handL[1] = -0.22 * arms;
		sway.handL[2] = -arms;
		sway.handR[1] = 0.22 * arms;
		sway.handR[2] = arms;
		for (const key of ["hip", "handL", "handR"] as const) {
			for (let i = 0; i < 3; i++) out[key][i] = (out[key][i] as number) + (sway[key][i] as number);
		}
		for (const key of ["pelvisYaw", "lean", "side", "twist"] as const) out[key] += sway[key];
	}

	/** Draw a foot where it is: up on its toes as far as its heel is up, and its knee over it. */
	private place(out: Pose, target: Readonly<Pose>, foot: Foot, i: 0 | 1, walking: boolean, dt: number): void {
		const knee = i === 0 ? out.kneeL : out.kneeR;
		const hips = this.turned * DEG;
		const to = walking ? this.hips * DEG + 0.1 * foot.side : heading(target, i);
		if (foot.down) {
			const off = shortest(foot.yaw - this.yaw - hips);
			foot.way = hips + Math.max(-TWISTED, Math.min(TWISTED, off));
			if (Math.abs(off) > TWISTED) {
				// (Round on the ball of it.)
				const yaw = this.yaw + foot.way;
				foot.x += FOOT.toe * this.k * (Math.sin(foot.yaw) - Math.sin(yaw));
				foot.z += FOOT.toe * this.k * (Math.cos(foot.yaw) - Math.cos(yaw));
				foot.yaw = yaw;
				this.left(foot);
			}
		} else foot.way += shortest(to - foot.way) * (1 - Math.exp(-COME_ROUND * dt));
		knee[0] = Math.sin(foot.way);
		knee[1] = 0;
		knee[2] = Math.cos(foot.way);
		const { at, drawn } = foot;
		let toes: number;
		if (foot.down) {
			this.up(foot);
			const leans = this.bent(out, foot, knee);
			toes = Math.min(foot.heel - leans + TOES.on, TOES.most, TOES.down - leans);
		} else {
			const t = foot.through;
			drawn[0] = at[0];
			drawn[1] = at[1] + rise(foot);
			drawn[2] = at[2];
			this.pass(foot, this.feet[1 - i] as Foot, hips, walking, dt);
			// As it left the ground, then hanging from its shin, and then the way it's about to come down.
			const lands = foot.lands > 0 ? foot.lands : -TOES.up * Math.max(0, 1 - this.pace / 6) * (walking ? 1 : 0);
			const near = Math.abs(2 * t - 1) ** 1.5;
			const leans = this.leaning(out, foot, knee);
			toes = lerp(leans + TOES.hung, t < 0.5 ? foot.left : lands, near) - leans;
			toes = Math.max(-ANKLE, Math.min(toes, TOES.most, TOES.down - leans));
			const tipped = toes + leans;
			drawn[1] = Math.max(drawn[1], (tipped > 0 ? ankleAt(tipped) : onHeel(tipped)) + CLEARS * Math.min(1, 6 * t));
		}
		this.toPose(out, drawn, i === 0 ? out.footL : out.footR);
		out[i === 0 ? "toesL" : "toesR"] = toes;
		out[i === 0 ? "downL" : "downR"] = foot.down ? 1 : 0;
	}

	/** A foot in the air goes by the other one, not through it: on its own side of it, across the hips. */
	private pass(foot: Foot, other: Foot, hips: number, walking: boolean, dt: number): void {
		const c = Math.cos(hips);
		const s = Math.sin(hips);
		const x = foot.drawn[0] - other.drawn[0];
		const z = foot.drawn[2] - other.drawn[2];
		const across = (x * c - z * s) * foot.side;
		const along = Math.abs(x * s + z * c);
		const by = walking && across > PASSES.crossed ? 1 - smooth(along / PASSES.over) : 0;
		const short = Math.max(0, PASSES.apart - across) * by;
		foot.aside += Math.max(-PASSES.quick * dt, Math.min(PASSES.quick * dt, short - foot.aside));
		foot.drawn[0] += c * foot.aside * foot.side;
		foot.drawn[2] -= s * foot.aside * foot.side;
	}

	/** A foot on the ground with its heel up: the ball of it stays where it is. */
	private up({ at, drawn, heel, way }: Foot): void {
		const on = forward(heel);
		drawn[0] = at[0] + Math.sin(way) * on;
		drawn[1] = ankleAt(heel);
		drawn[2] = at[2] + Math.cos(way) * on;
	}

	/**
	 * An ankle only bends so far: with the knee further out over the toes than that, the heel comes up; and with them so
	 * far behind that the leg doesn't reach. Returns how far over them the shin leans (degrees).
	 */
	private bent(out: Readonly<Pose>, foot: Foot, knee: Readonly<P3>): number {
		const least = foot.heel;
		for (let n = 0; ; n++) {
			const leans = this.leaning(out, foot, knee);
			const [x, y, z] = foot.drawn;
			const short = leans > 0 ? Math.hypot(x - HIP.x, y - HIP.y, z - HIP.z) - LEG : 0;
			const past = Math.max(leans - foot.heel - ANKLE, short > 0 ? Math.min(20, 500 * short) : -90);
			if (n === 4 || (past <= 0.5 && (past > -0.5 || foot.heel <= least))) return leans;
			foot.heel = Math.max(least, Math.min(ON_TOES, foot.heel + past * 0.8));
			this.up(foot);
		}
	}

	/** How far over its toes its shin leans, drawn where it is (degrees). */
	private leaning(out: Readonly<Pose>, foot: Foot, knee: Readonly<P3>): number {
		hipOf(out, foot.side);
		POLE.x = knee[0];
		POLE.y = 0;
		POLE.z = knee[2];
		ANKLE_AT.x = foot.drawn[0];
		ANKLE_AT.y = foot.drawn[1];
		ANKLE_AT.z = foot.drawn[2];
		solveTwoBone(HIP, ANKLE_AT, BODY.thigh, BODY.shin, POLE, KNEE, END);
		const over = (KNEE.x - END.x) * knee[0] + (KNEE.z - END.z) * knee[2];
		return Math.atan2(over, KNEE.y - END.y) / DEG;
	}

	/** A hand or foot of a pose, in the rig. */
	private fromPose(p: Readonly<Pose>, [x, y, z]: Readonly<P3>, o: P3): P3 {
		const cp = Math.cos(p.bodyPitch * DEG);
		const sp = Math.sin(p.bodyPitch * DEG);
		const cs = Math.cos(p.spin * DEG);
		const ss = Math.sin(p.spin * DEG);
		const dy = y - p.hip[1];
		const dz = z - p.hip[2];
		const up = dy * cp - dz * sp;
		const on = dy * sp + dz * cp;
		o[0] = x * cs + on * ss;
		o[1] = up + p.hip[1] + p.lift;
		o[2] = -x * ss + on * cs + p.hip[2];
		return o;
	}

	/** And back again. */
	private toPose(p: Readonly<Pose>, [x, y, z]: Readonly<P3>, o: P3): void {
		const cp = Math.cos(p.bodyPitch * DEG);
		const sp = Math.sin(p.bodyPitch * DEG);
		const cs = Math.cos(p.spin * DEG);
		const ss = Math.sin(p.spin * DEG);
		const up = y - p.hip[1] - p.lift;
		const dz = z - p.hip[2];
		const on = x * ss + dz * cs;
		o[0] = x * cs - dz * ss;
		o[1] = up * cp + on * sp + p.hip[1];
		o[2] = -up * sp + on * cp + p.hip[2];
	}
}

/** Going back at more than this off square (the cosine of how far from straight ahead), the hips are turned as if going forward. */
const BACKWARD = -0.2;

const v = (): V => ({ x: 0, y: 0, z: 0 });
const HOME: readonly [P3, P3] = [
	[0, 0, 0],
	[0, 0, 0],
];
const KNEEL: P3 = [0, 0, 1];
const HIP = v();
const POLE = v();
const KNEE = v();
const END = v();
const ANKLE_AT = v();
const SPOT = v();

/** Where a leg hangs from (rig). */
function hipOf(p: Readonly<Pose>, side: 1 | -1): void {
	const turn = p.pelvisYaw * DEG;
	HIP.x = p.hip[0] + BODY.hipOut * side * Math.cos(turn);
	HIP.y = p.hip[1] + p.lift - BODY.hipDown;
	HIP.z = p.hip[2] - BODY.hipOut * side * Math.sin(turn);
}

/** Which way a foot of a pose points on the ground (radians to the left of ahead): the way its knee goes. */
function heading(p: Readonly<Pose>, i: number): number {
	const [x, , z] = i === 0 ? p.kneeL : p.kneeR;
	return Math.atan2(x, z);
}

/** How far up off the straight way to where it comes down a foot in the air is (m). */
const rise = (foot: Readonly<Foot>) => foot.high * Math.sin(Math.PI * foot.through ** 0.75);
/** With its heel up this far (degrees) and the ball of it staying where it is, how far on from flat an ankle is, and how high... */
const forward = (heel: number) => FOOT.toe * (1 - Math.cos(heel * DEG)) + FOOT.down * Math.sin(heel * DEG);
const ankleAt = (heel: number) => FOOT.round + FOOT.down * Math.cos(heel * DEG) + FOOT.toe * Math.sin(heel * DEG);
/** (And with the toes up, on its heel.) */
const onHeel = (heel: number) => FOOT.round + FOOT.down * Math.cos(heel * DEG) + FOOT.heel * Math.sin(heel * DEG);
/** ...and how far up it is (degrees) with the ankle this high. */
function heelFor(y: number): number {
	const long = Math.hypot(FOOT.toe, FOOT.down);
	return Math.max(0, Math.asin(Math.min(1, (y - FOOT.round) / long)) - Math.atan2(FOOT.down, FOOT.toe)) / DEG;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** The short way round, in radians. */
const shortest = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function table(of: readonly number[], pace: number): number {
	for (let i = 1; i < PACES.length; i++) {
		const from = PACES[i - 1] as number;
		const to = PACES[i] as number;
		if (pace <= to) return lerp(of[i - 1] as number, of[i] as number, Math.max(0, (pace - from) / (to - from)));
	}
	return of.at(-1) as number;
}
