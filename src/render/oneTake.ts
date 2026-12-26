import type { PerspectiveCamera } from "three/webgpu";
import type { ShotKind } from "../content/scenes";
import type { PropBox, Props } from "../sim/props";
import type { Vec3 } from "../sim/vec";
import type { BulletKind, BulletMoment } from "../slowmo";
import type { Sight } from "./fightCamera";

/**
 * One camera for a whole film: it's never cut, never shaken, and never let go of the two of them (the project owner's
 * word for the rumble: "keep the camera steady and a single shot camera"). It goes round them on a rig whose every part
 * (where it's looking, how far round, how far off, how high, how long a lens) comes to where it should be as a heavy
 * thing on a good spring does, with no jerk at either end, whatever they do.
 *
 * Left to itself it's side-on to the two of them, near enough for both to fill it, and hardly turns while it's within
 * reach of that. As a blow that matters lands and time all but stops (`BULLET` in src/slowmo.ts) it swings round them in
 * close, on its own time: the blow's seen from all round, and there's never a cut to it or away from it.
 *
 * What the script calls a shot is, to this, somewhere to go (`GOES`).
 */
export const ONE_TAKE = {
	/** The lens (degrees), and round a blow. */
	lens: 38,
	close: 33,
	/** With them far apart it's a wider one, sooner than be further off than this (metres): up to so wide. */
	wide: { from: 7.4, most: 62 },
	/**
	 * Further apart than this (metres), and it's with one of them: whoever went, thrown across the place or run off. It
	 * has the other as if they were only so far away: that's where they'll come into the picture, at whoever it's on. The
	 * further off they are, the closer in it is on that one: for every metre more, so much less, down to `alone`.
	 */
	reach: 10,
	closes: { by: 1.2, alone: 3.5 },
	/** The nearest it is to them, and round a blow; and the furthest (metres). */
	near: 3.9,
	tight: 3.3,
	far: 13,
	/** The place it's in: never further from the middle of it than this, either way. */
	within: 15.4,
	/**
	 * And it stays in the open middle, this near the centre, whatever they do: thrown out among the walls, they're
	 * followed from there with a longer lens (down to so long), and not run after. Round a blow it may go further, where
	 * there's room; and the higher it is over the walls, the further.
	 */
	open: 7.5,
	swung: 11,
	cramped: 6,
	/** Whoever it's in on the face of goes faster than this (m/s): it's let go of. */
	runs: 3,
	long: 17,
	/** How much of the picture they may take up, across and up and down, and the room round each of them (metres). */
	fills: { x: 0.7, y: 0.8 },
	room: { x: 0.75, y: 0.22 },
	/** How high it is, and round a blow. */
	up: 1.85,
	low: 1.15,
	/** Highest it'll go to see over something. */
	over: 5.2,
	/** How quick each part of the rig is (1/s): where it's looking, round, off (out, in), up, the lens, and the camera on it. */
	quick: { look: 4.2, someone: 2.6, round: 1.7, out: 4.5, in: 2.1, up: 2.6, lens: 2.2, eye: 9 },
	/** Off to somebody or somewhere else, it sets out gently, and is as quick as that again after so long (seconds). */
	gently: { quick: 1.5, for: 1.6 },
	/** And with somebody at the edge of the picture, as quick as this. */
	hurry: 6.5,
	/** It goes no faster than this (m/s). */
	fastest: 14,
	/** It turns no faster than this, whatever goes by it, and gathers speed for it (or loses it) no quicker (radians a second, and a second each second). */
	head: { fastest: 2.4, gathers: 11 },
	/** It never means to go further round than this at once (radians). */
	turn: 1.1,
	/** Off side-on by no more than this share, it stays where it is. */
	lax: 0.22,
	/** It looks where they'll be so long on (seconds), up to so far (metres). */
	ahead: 0.16,
	aheadMost: 1.6,
	/** Going faster than `from` (m/s: flying, that is), and it looks further on by what it would trail them, all of it by `all`. */
	leads: { from: 4, all: 9, most: 6 },
	/** Somebody this high up isn't looked for any higher: they come down into the picture (metres). */
	sky: 5,
	/** Going round a blow it can't see, it gives that up after so long (seconds). */
	blind: 0.15,
	/** How often it looks for somewhere better (seconds). */
	think: 0.13,
	/** Round a blow: how far (radians), and for how long (seconds). */
	swing: {
		windUp: { by: 0.35, for: 1.3 },
		blow: { by: 1.05, for: 1.5 },
		release: { by: 0.7, for: 1.4 },
		wall: { by: 1.8, for: 2.4 },
		ko: { by: 2.5, for: 3.3 },
	} satisfies Record<BulletKind, { by: number; for: number }>,
	/** Getting past a car: seen coming so long before (seconds), lined up from this far off its side (metres), and over the top by so much. */
	car: { sees: 1.1, from: 2.7, over: 0.4, near: 1.7, clear: 0.55, staying: 0.4 },
	/** So far off a wall (metres), and off the ground. */
	margin: 0.45,
	floor: 0.45,
	/** And off anybody. */
	clear: 1.9,
} as const;

/** Where a shot of the script's has it go. */
interface Going {
	/** Of the two of them, or one (whoever the shot's on)? */
	of: "both" | "one" | "all";
	/** How far off (at the least, for the two of them), how high, and how high up them it looks (a share of their height). */
	off: number;
	up: number;
	at?: number;
	/** From in front of them. */
	front?: boolean;
	lens?: number;
}

export const GOES: Partial<Record<ShotKind, Going>> = {
	establishing: { of: "both", off: 14.5, up: 7.5 },
	arrival: { of: "both", off: 7.5, up: 1 },
	field: { of: "all", off: 12.5, up: 8.5 },
	alone: { of: "one", off: 4.8, up: 1.9, at: 0.25 },
	lowAngle: { of: "one", off: 3.7, up: 1, at: 0.6 },
	victor: { of: "one", off: 3.6, up: 1.25, at: 0.6, front: true },
	closeUp: { of: "one", off: 2.7, up: 1.6, at: 0.8, front: true, lens: 32 },
	eyes: { of: "one", off: 2.7, up: 1.6, at: 0.8, front: true, lens: 32 },
};

/**
 * A car it may have to get past. It doesn't go round one: it goes through it, in at one side's window and out at the
 * other's (asked for by the project owner, to keep the one shot unbroken). One that isn't on its wheels it goes over.
 */
export interface Car {
	x: number;
	z: number;
	yaw: number;
	halfX: number;
	halfZ: number;
	top: number;
	/** The front windows: how high the middle of them is, and how far along from the middle of the car (null: not to be gone through). */
	window: { y: number; along: number } | null;
}

/** Where a car's front windows are, from the middle of it (metres): between the belt and the roof, and before the seats. */
export const WINDOW = { up: 0.43, along: 0.28 } as const;

/** The cars in the place as they stand (`boxes`: any to work with). One that's overturned, cut or moving has no way through. */
export function carsIn(props: Readonly<Props> | null, boxes: PropBox[]): Car[] {
	const cars: Car[] = [];
	for (let i = 0; i < (props?.count ?? 0); i++) {
		if (!props?.present(i) || props.kind(i) !== "car" || props.heldBy(i) >= 0) continue;
		props.box(i, boxes, 0);
		const { center, half, q, cut } = boxes[0] as PropBox;
		// (Which way is up for it, and along it.)
		const up = 1 - 2 * (q.x * q.x + q.z * q.z);
		const [ax, az] = [2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y)];
		const v = props.velocity(i);
		const parked = up > 0.96 && !cut && Math.hypot(v.x, v.y, v.z) < 0.5;
		cars.push({
			x: center.x,
			z: center.z,
			yaw: Math.atan2(ax, az),
			halfX: half.x,
			halfZ: half.z,
			top: center.y + (Math.abs(up) > 0.7 ? half.y : half.x),
			window: parked ? { y: center.y + WINDOW.up, along: WINDOW.along } : null,
		});
	}
	return cars;
}

/** Who it's shooting (as the director's told: see `Subjects`). */
export interface Shown {
	feet: readonly [Readonly<Vec3>, Readonly<Vec3>];
	height: readonly [number, number];
	heads?: readonly [Readonly<Vec3>, Readonly<Vec3>];
	facing?: readonly [{ x: number; z: number }, { x: number; z: number }];
	dead?: readonly Vec3[];
}

const DEG = Math.PI / 180;
const TURN = 2 * Math.PI;
const FILM = 2.39;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const smooth = (t: number) => t * t * t * (t * (6 * t - 15) + 10);
/** The shortest way round from one angle to another. */
const about = (from: number, to: number) => {
	const d = (to - from) % TURN;
	return d > Math.PI ? d - TURN : d < -Math.PI ? d + TURN : d;
};

/** Coming up to a wall, it's slowed from this long before it (seconds). */
const BRAKES = 0.3;

/** Where a line in the ground from one point to another first comes into a box about the middle (null: it doesn't). */
function crosses(a: { x: number; z: number }, b: { x: number; z: number }, hx: number, hz: number) {
	let [enter, leave] = [0, 1];
	for (const [p, q, h] of [
		[a.x, b.x, hx],
		[a.z, b.z, hz],
	] as const) {
		const d = q - p;
		if (Math.abs(d) < 1e-6) {
			if (Math.abs(p) > h) return null;
			continue;
		}
		const [t0, t1] = [(-h - p) / d, (h - p) / d];
		enter = Math.max(enter, Math.min(t0, t1));
		leave = Math.min(leave, Math.max(t0, t1));
	}
	return enter > leave || enter === 0 ? null : { x: a.x + (b.x - a.x) * enter, z: a.z + (b.z - a.z) * enter };
}

/** A smooth way through these points, 0 to 1 along it (Catmull and Rom's, by how far it is from each to the next). */
export function through(by: readonly Readonly<Vec3>[], t: number): Vec3 {
	const far = by.map((p, i) => {
		const q = by[i - 1];
		return q ? Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z) : 0;
	});
	const whole = far.reduce((a, b) => a + b, 0);
	let left = clamp(t, 0, 1) * whole;
	let i = 1;
	while (i < by.length - 1 && left > (far[i] as number)) left -= far[i++] as number;
	const u = clamp(left / ((far[i] as number) || 1), 0, 1);
	const at = (k: number) => by[clamp(k, 0, by.length - 1)] as Readonly<Vec3>;
	const [p0, p1, p2, p3] = [at(i - 2), at(i - 1), at(i), at(i + 1)];
	const mix = (axis: "x" | "y" | "z") => {
		const [a, b, c, d] = [p0[axis], p1[axis], p2[axis], p3[axis]];
		return 0.5 * (2 * b + (c - a) * u + (2 * a - 5 * b + 4 * c - d) * u * u + (3 * b - a - 3 * c + d) * u ** 3);
	};
	return { x: mix("x"), y: mix("y"), z: mix("z") };
}

/** How far apart the two of them are, along the ground (metres). */
const between = ([a, b]: People): number => (a && b ? Math.hypot(a.feet.x - b.feet.x, a.feet.z - b.feet.z) : 0);

type People = { feet: Vec3; head: Vec3; now: Vec3; hips: Vec3; shins: Vec3 }[];

/** How fast a heavy head turns next, with so far to go (radians): as fast as it takes, within what it can do, and in time to stop there. */
function turned(left: number, v: number, dt: number): number {
	const { fastest, gathers } = ONE_TAKE.head;
	const most = Math.min(fastest, Math.sqrt(2 * gathers * Math.abs(left)), Math.abs(left) / dt);
	const want = Math.sign(left) * most;
	return v + clamp(want - v, -gathers * dt, gathers * dt);
}

/** One part of the rig: critically damped, so it comes to rest where it should be and never past it. */
class Spring {
	v = 0;
	constructor(public x: number) {}
	/** Exactly solved for the step, so a long frame's as steady as a short one. */
	to(goal: number, quick: number, dt: number): number {
		const off = this.x - goal;
		const j = this.v + quick * off;
		const e = Math.exp(-quick * dt);
		this.x = goal + (off + j * dt) * e;
		this.v = (this.v - quick * j * dt) * e;
		return this.x;
	}
	set(x: number): void {
		this.x = x;
		this.v = 0;
	}
}

export class OneTake {
	/** What the script has asked for, and for how much longer (seconds). */
	private asked: { going: Going; on: 0 | 1; left: number } | null = null;
	private started = false;
	private readonly look = [new Spring(0), new Spring(1), new Spring(0)] as const;
	private readonly eye = [new Spring(0), new Spring(1), new Spring(0)] as const;
	private readonly round = new Spring(0);
	private readonly off = new Spring(8);
	private readonly up = new Spring(ONE_TAKE.up);
	private readonly lens = new Spring(ONE_TAKE.lens);
	/** Where it means to be, round them, and how high it has to be to see them. */
	private to = 0;
	private rise = 0;
	private wait = 0;
	/** The swing round a blow that's on: which one, from where, which way and how far. */
	private swing: { id: number; kind: BulletKind; t: number; from: number; by: number; lost: boolean } | null = null;
	/** How long whatever it's going round has been out of sight (seconds). */
	private unseen = 0;
	private lastSwing = 1;
	/** Where they were (for where they'll be). */
	private was: [Vec3, Vec3] | null = null;
	private readonly going: [Vec3, Vec3] = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: 0 },
	];
	/** What it may go through, or has to get over (told each frame). */
	cars: readonly Readonly<Car>[] = [];
	/** The car it's getting past: which, and whether by the windows; how far it's brought down (or up) to it, and along. */
	private past: { car: Readonly<Car>; through: boolean } | null = null;
	private readonly aside = [new Spring(0), new Spring(0)] as const;
	private readonly dip = new Spring(0);
	private readonly over = new Spring(0);
	private readonly along = new Spring(0);
	/** How many cars it's been through (for the tests). */
	through = 0;
	/** The way it comes in at the start of the film, if the scene has one: along these, in so long (seconds). */
	opens: { by: readonly Vec3[]; for: number } | null = null;
	private opening = 0;
	/** How far off it means to be (it may be further: see `ONE_TAKE.open`), and how far from the middle of the place it may go. */
	private meant = 4;
	private readonly bound = new Spring(ONE_TAKE.open);
	/** Seconds since it was last sent off to somebody or somewhere else. */
	private since = 0;
	/** Seconds it's been held up by a wall. */
	private stuck = 0;

	reset(): void {
		this.asked = null;
		this.started = false;
		this.swing = null;
		this.was = null;
		this.stuck = 0;
		this.since = 10;
		this.head.fresh = true;
		this.bound.set(ONE_TAKE.open);
		this.past = null;
		this.through = 0;
		this.opening = 0;
		for (const s of [...this.aside, this.dip, this.over, this.along]) s.set(0);
		this.rise = 0;
		this.wait = 0;
	}

	/** Swinging round a blow just now? */
	get swinging(): BulletKind | null {
		return this.swing && this.swing.t < ONE_TAKE.swing[this.swing.kind].for ? this.swing.kind : null;
	}

	/** Is it on the two of them, and not on one of them for the script? */
	get both(): boolean {
		return this.asked === null || this.asked.going.of !== "one";
	}

	/** A shot of the script's: somewhere to go, for so long. (Any it has nowhere for is the two of them.) */
	go(kind: ShotKind, on: 0 | 1, hold: number): void {
		const going = GOES[kind];
		this.asked = going ? { going, on, left: hold } : null;
		this.since = 0;
	}

	/** They're at it: whatever it was looking at, it's the two of them now. */
	fight(): void {
		if (this.asked?.going.of === "one") this.asked = null;
	}

	update(
		camera: PerspectiveCamera,
		s: Readonly<Shown>,
		dt: number,
		moment: Readonly<BulletMoment> | null,
		sight: Sight | null,
		blocked: Sight | null,
	): void {
		if (this.asked) {
			this.asked.left -= dt;
			if (this.asked.left <= 0) {
				this.asked = null;
				this.since = 0;
			}
		}
		this.since += dt;
		this.foresee(s, dt);
		// (Off at a run, whoever it was looking in the face: it's a fight again, and it's to have them both.)
		const asked = this.asked;
		if (asked?.going.front) {
			const { x, z } = this.going[asked.on];
			if (Math.hypot(x, z) > ONE_TAKE.runs) this.asked = null;
		}
		const ask = this.asked;
		const one = ask?.going.of === "one" ? ask.on : null;
		const Q = ONE_TAKE.quick;
		const people = this.people(s);

		// What it's looking at.
		const at = this.middle(s, people, ask);
		if (!this.started) {
			for (const [i, v] of [at.x, at.y, at.z].entries()) (this.look[i] as Spring).set(v);
			this.to = this.sideOn(people, one, s) ?? 0;
			this.round.set(this.to);
		}
		const { quick: gently, for: till } = ONE_TAKE.gently;
		const usual = one === null && ask?.going.of !== "all" ? Q.look : Q.someone;
		// (Somebody on their way out of the picture, thrown or thrown at: it's quicker, the nearer the edge they are.)
		const edge = one === null && this.started && ask?.going.of !== "all" ? this.edge(camera, people) : 0;
		const calm = gently + (usual - gently) * clamp(this.since / till, 0, 1) ** 2;
		const settled = clamp(this.since / till, 0, 1) ** 2;
		const quick = calm + (ONE_TAKE.hurry - calm) * edge * settled;
		const lead = one === null && ask?.going.of !== "all" ? this.leading(quick) : { x: 0, z: 0 };
		const look = {
			x: this.look[0].to(at.x + lead.x, quick, dt),
			y: this.look[1].to(at.y, quick, dt),
			z: this.look[2].to(at.z + lead.z, quick, dt),
		};

		// A blow that matters: round them, in close.
		if (moment && moment.id !== this.swing?.id) this.start(moment, look, people, one, sight, blocked);
		const swing = this.swing;
		const on = this.swinging !== null;
		if (swing) swing.t += dt;

		// How far off.

		const usually = on ? ONE_TAKE.close : (ask?.going.lens ?? ONE_TAKE.lens);
		const wants = ask?.going.of === "all" ? ONE_TAKE.lens + 8 : this.wants(people, one, look, camera.aspect, usually);
		const lens = this.lens.to(wants, wants > this.lens.x ? 4 : Q.lens, dt);
		const least = ask ? ask.going.off : on ? ONE_TAKE.tight : ONE_TAKE.near;
		let far =
			one !== null
				? least
				: Math.max(least, Math.min(ONE_TAKE.wide.from, this.fits(people, look, camera.aspect, usually)));
		this.meant = far;
		if (ask?.going.of === "all" && s.dead)
			far = clamp(5 + 0.6 * Math.max(...s.dead.map((p) => Math.hypot(p.x - look.x, p.z - look.z))), 10, far);

		// How far round.
		if (swing && on) {
			const { for: long } = ONE_TAKE.swing[swing.kind];
			const eye = { x: this.eye[0].x, y: this.eye[1].x, z: this.eye[2].x };
			const seen = this.hides(eye, people, one, sight, blocked) === 0;
			this.unseen = seen ? 0 : this.unseen + dt;
			if (this.unseen > ONE_TAKE.blind) swing.lost = true;
			// (Round behind something, or they've gone behind it: it's no use going on with it.)
			if (swing.lost) {
				this.wait -= dt;
				if (this.wait <= 0) {
					this.wait = ONE_TAKE.think;
					this.think(look, far, s, people, one, sight, blocked);
				}
				const by = clamp(this.to - this.round.x, -ONE_TAKE.turn, ONE_TAKE.turn);
				this.round.to(this.round.x + by, 3, dt);
			} else {
				this.to = swing.from + swing.by * smooth(Math.min(1, swing.t / long));
				this.round.to(this.to, 7, dt);
				this.wait = 0;
			}
		} else {
			this.wait -= dt;
			if (this.wait <= 0) {
				this.wait = ONE_TAKE.think;
				this.think(look, far, s, people, one, sight, blocked);
				// (Where it starts, it's there already.)
				if (!this.started) this.round.set(this.to);
			}
			const by = clamp(this.to - this.round.x, -ONE_TAKE.turn, ONE_TAKE.turn);
			this.round.to(this.round.x + by, Q.round, dt);
		}

		// How high.
		const high = (ask ? ask.going.up : on ? ONE_TAKE.low : ONE_TAKE.up) + this.rise;
		const up = this.up.to(this.stuck > 0.3 ? Math.max(high, ONE_TAKE.over) : high, Q.up, dt);

		// (A wall behind it: it comes in to this side of it.)
		const ground = Math.min(...people.map((p) => p.feet.y), 1.5);
		const [sx, cz] = [Math.sin(this.round.x), Math.cos(this.round.x)];
		this.bound.to(on ? ONE_TAKE.swung : ONE_TAKE.open, on ? 4 : 1.4, dt);
		const place = (r: number): Vec3 =>
			this.bounded({ x: look.x + sx * r, y: Math.max(0, ground) + up, z: look.z + cz * r });
		if (sight) {
			const there = place(far);
			const from = this.nearestOf(people, there);
			const clear = sight(from, there);
			if (clear < 1) {
				const room = Math.hypot(there.x - from.x, there.z - from.z) * clear - ONE_TAKE.margin;
				far = clamp(room + Math.hypot(from.x - look.x, from.z - look.z), 2.4, far);
			}
		}
		if (!this.started) {
			this.off.set(far);
			this.up.set(high);
		}
		const r = this.off.to(
			far,
			far > this.off.x
				? gently + (Q.out + (ONE_TAKE.hurry - Q.out) * edge - gently) * (0.4 + 0.6 * settled)
				: on
					? 2.6
					: Q.in,
			dt,
		);

		// The camera on the end of it: it goes there itself, round anybody and never through a wall.
		const goal = place(r);
		for (const p of people) {
			const [x, z] = [goal.x - p.feet.x, goal.z - p.feet.z];
			const d = Math.hypot(x, z) || 1e-3;
			if (d < ONE_TAKE.clear && p.feet.y < goal.y + 0.5) {
				goal.x = p.feet.x + (x / d) * ONE_TAKE.clear;
				goal.z = p.feet.z + (z / d) * ONE_TAKE.clear;
			}
		}
		goal.x = clamp(goal.x, -ONE_TAKE.within, ONE_TAKE.within);
		goal.z = clamp(goal.z, -ONE_TAKE.within, ONE_TAKE.within);
		goal.y = Math.max(ONE_TAKE.floor, goal.y);
		if (this.opens && this.opening < this.opens.for) {
			this.comeIn(camera, look, dt);
			return;
		}
		const out = this.outOfCar(goal);
		goal.x += this.aside[0].to(out?.x ?? 0, 3.5, dt);
		goal.z += this.aside[1].to(out?.z ?? 0, 3.5, dt);
		this.getPast(goal, dt);
		goal.y = Math.max(ONE_TAKE.floor, goal.y);
		if (!this.started) for (const [i, v] of [goal.x, goal.y, goal.z].entries()) (this.eye[i] as Spring).set(v);
		this.started = true;
		const before = { x: this.eye[0].x, y: this.eye[1].x, z: this.eye[2].x };
		const eye = {
			x: this.eye[0].to(goal.x, Q.eye, dt),
			y: this.eye[1].to(goal.y, Q.eye, dt),
			z: this.eye[2].to(goal.z, Q.eye, dt),
		};
		// (No faster than a camera could be run along a rail.)
		const gone = Math.hypot(eye.x - before.x, eye.y - before.y, eye.z - before.z);
		const held = dt > 0 && gone > ONE_TAKE.fastest * dt ? (ONE_TAKE.fastest * dt) / gone : 1;
		if (held < 1)
			for (const [i, axis] of (["x", "y", "z"] as const).entries()) {
				const spring = this.eye[i] as Spring;
				spring.x = eye[axis] = before[axis] + (eye[axis] - before[axis]) * held;
				spring.v *= held;
			}
		this.keepOut(before, eye, sight, dt);

		camera.position.set(eye.x, eye.y, eye.z);
		camera.up.set(0, 1, 0);
		this.aim(camera, look, dt);
		if (Math.abs(camera.fov - lens) > 0.005) {
			camera.fov = lens;
			camera.updateProjectionMatrix();
		}
	}

	/** The first seconds of the film: along the way the scene has it come in, and what the rig has then is where that leaves it. */
	private comeIn(camera: PerspectiveCamera, look: Readonly<Vec3>, dt: number): void {
		const { by, for: long } = this.opens as NonNullable<OneTake["opens"]>;
		this.opening += dt;
		// (Off already as it's first seen, and slowing at the end of it.)
		const t = Math.min(1, this.opening / long);
		const at = through(by, t + 0.25 * t * (1 - t) * (1 - t));
		const was = this.started ? this.eye.map((s) => s.x) : null;
		for (const [i, v] of [at.x, at.y, at.z].entries()) {
			const spring = this.eye[i] as Spring;
			spring.set(v);
			if (was && dt > 0) spring.v = (v - (was[i] as number)) / dt;
		}
		const [x, z] = [at.x - look.x, at.z - look.z];
		this.round.set(this.round.x + about(this.round.x, Math.atan2(x, z)));
		this.to = this.round.x;
		this.off.set(Math.hypot(x, z));
		this.up.set(at.y);
		this.since = 0;
		this.started = true;
		camera.position.set(at.x, at.y, at.z);
		camera.up.set(0, 1, 0);
		this.aim(camera, look, dt);
	}

	/** Turned to what it's looking at: just so, but for how fast it can turn, and how soon it's at it (see `ONE_TAKE.head`). */
	private aim(camera: PerspectiveCamera, look: Readonly<Vec3>, dt: number): void {
		const { x, y, z } = camera.position;
		const flat = Math.hypot(look.x - x, look.z - z) || 1e-6;
		const [yaw, pitch] = [Math.atan2(look.x - x, look.z - z), Math.atan2(look.y - y, flat)];
		if (this.head.fresh) {
			this.head = { fresh: false, yaw, pitch, yawV: 0, pitchV: 0 };
		} else if (dt > 0) {
			const h = this.head;
			h.yawV = turned(about(h.yaw, yaw), h.yawV, dt);
			h.pitchV = turned(pitch - h.pitch, h.pitchV, dt);
			// (That's how fast it goes, whichever way: not so fast across and up both.)
			const over = Math.max(1, Math.hypot(h.yawV, h.pitchV) / ONE_TAKE.head.fastest);
			h.yawV /= over;
			h.pitchV /= over;
			h.yaw += h.yawV * dt;
			h.pitch += h.pitchV * dt;
		}
		const h = this.head;
		const c = Math.cos(h.pitch);
		camera.lookAt(x + Math.sin(h.yaw) * c, y + Math.sin(h.pitch), z + Math.cos(h.yaw) * c);
	}
	private head = { fresh: true, yaw: 0, pitch: 0, yawV: 0, pitchV: 0 };

	/** A car in its way: through the windows, or over the top of one that isn't on its wheels. */
	private getPast(goal: Vec3, dt: number): void {
		const { sees, from, over, near } = ONE_TAKE.car;
		const [ex, ez] = [this.eye[0].x, this.eye[2].x];
		const ahead = { x: ex + this.eye[0].v * sees, z: ez + this.eye[2].v * sees };
		const local = (car: Readonly<Car>, x: number, z: number) => {
			const [c, n] = [Math.cos(car.yaw), Math.sin(car.yaw)];
			return { x: (x - car.x) * c - (z - car.z) * n, z: (x - car.x) * n + (z - car.z) * c };
		};
		const was = this.past;
		// (Past it: well out the other side, or gone off some other way.)
		if (was) {
			const now = this.cars.find((c) => Math.hypot(c.x - was.car.x, c.z - was.car.z) < 0.8);
			if (now) was.car = now;
			const at = local(was.car, ex, ez);
			const by = local(was.car, goal.x, goal.z);
			const [hx, hz] = [was.car.halfX + 0.3, was.car.halfZ + 0.3];
			const inside = Math.abs(at.x) < hx && Math.abs(at.z) < hz;
			const coming = crosses(at, local(was.car, ahead.x, ahead.z), hx, hz) ?? crosses(at, by, hx, hz);
			if (!now || (!inside && !coming)) this.past = null;
		}
		if (!this.past)
			for (const car of this.cars) {
				const a = local(car, ex, ez);
				const b = local(car, ahead.x, ahead.z);
				const [hx, hz] = [car.halfX + 0.3, car.halfZ + 0.3];
				const hit = crosses(a, b, hx, hz) ?? (Math.abs(a.x) < hx && Math.abs(a.z) < hz ? a : null);
				if (!hit) continue;
				const lined = car.window !== null && Math.abs(hit.z - car.window.along) < near;
				this.past = { car, through: lined && Math.abs(b.x - a.x) > 0.6 * Math.abs(b.z - a.z) };
				if (this.past.through) this.through++;
				break;
			}
		const { past } = this;
		let [dip, rise, along] = [0, 0, 0];
		if (past) {
			const { car } = past;
			const at = local(car, ex, ez);
			// How near its side: lined up by the time it's there.
			const beside = Math.max(0, Math.abs(at.x) - car.halfX - 0.15);
			const u = clamp(1 - beside / from, 0, 1);
			const k = Math.min(1, u * u * (3 - 2 * u) * 1.15);
			if (past.through && car.window) {
				dip = (car.window.y - goal.y) * k;
				along = (car.window.along - local(car, goal.x, goal.z).z) * k;
			} else rise = Math.max(0, car.top + over - goal.y) * Math.min(1, k * 1.4);
		}
		const quick = past?.through ? 9 : 4;
		const down = this.dip.to(dip, quick, dt) + this.over.to(rise, 5, dt);
		const side = this.along.to(along, quick, dt);
		goal.y += down;
		if (Math.abs(side) > 1e-4) {
			const yaw = (past?.car ?? this.last)?.yaw ?? 0;
			goal.x += Math.sin(yaw) * side;
			goal.z += Math.cos(yaw) * side;
		}
		if (past) this.last = past.car;
	}
	private last: Readonly<Car> | null = null;

	/** How near the edge of the picture is whichever of them is nearest it: 0, well inside; 1, at it. */
	private edge(camera: PerspectiveCamera, people: People): number {
		const [x, y, z] = [this.eye[0].x, this.eye[1].x, this.eye[2].x];
		const [lx, ly, lz] = [this.look[0].x - x, this.look[1].x - y, this.look[2].x - z];
		const far = Math.hypot(lx, ly, lz) || 1;
		const flat = Math.hypot(lx, lz) || 1e-3;
		const half = Math.tan((camera.fov * DEG) / 2);
		const tall = half * Math.min(1, camera.aspect / FILM);
		let most = 0;
		for (const p of people)
			for (const q of [p.feet, p.head]) {
				const [dx, dy, dz] = [q.x - x, q.y - y, q.z - z];
				const deep = Math.max(0.3, (dx * lx + dy * ly + dz * lz) / far);
				const across = Math.abs(dx * lz - dz * lx) / flat / deep / (half * camera.aspect);
				const up = Math.abs((dy * flat * flat - ly * (dx * lx + dz * lz)) / (flat * far)) / deep / tall;
				most = Math.max(most, across, up);
			}
		const u = clamp((most - 0.62) / 0.3, 0, 1);
		return u * u * (3 - 2 * u);
	}

	/** How each of them is going (metres a second of the picture's own time: slowed, they're slow). */
	private foresee(s: Readonly<Shown>, dt: number): void {
		const was = this.was;
		for (const i of [0, 1] as const) {
			const f = s.feet[i];
			const g = this.going[i];
			const p = was?.[i];
			// (Somebody new in their place hasn't flown there.)
			const jumped = !p || Math.hypot(f.x - p.x, f.y - p.y, f.z - p.z) > 60 * Math.max(dt, 1 / 60);
			if (jumped) this.since = 0;
			const k = 1 - Math.exp(-12 * dt);
			for (const axis of ["x", "y", "z"] as const) {
				const v = jumped || dt <= 0 ? 0 : (f[axis] - (p as Vec3)[axis]) / dt;
				g[axis] = jumped ? 0 : g[axis] + (v - g[axis]) * k;
			}
		}
		this.was = [{ ...s.feet[0] }, { ...s.feet[1] }] as [Vec3, Vec3];
	}

	/** The two of them as they'll be in a moment, feet and head; and what of them is to be seen, as they are. */
	private people(s: Readonly<Shown>): People {
		const both: People = ([0, 1] as const).map((i) => {
			const g = this.going[i];
			const ahead = (v: number) => clamp(v * ONE_TAKE.ahead, -ONE_TAKE.aheadMost, ONE_TAKE.aheadMost);
			const f = s.feet[i];
			const top = s.heads?.[i] ?? { x: f.x, y: f.y + s.height[i] - 0.15, z: f.z };
			const down = Math.max(0, f.y - ONE_TAKE.sky);
			const feet = { x: f.x + ahead(g.x), y: Math.max(0, f.y - down + ahead(g.y)), z: f.z + ahead(g.z) };
			const head = { x: top.x + ahead(g.x), y: Math.max(0.2, top.y - down + ahead(g.y)), z: top.z + ahead(g.z) };
			const now = { x: top.x, y: top.y, z: top.z };
			const hips = { x: (f.x + top.x) / 2, y: Math.max(0.3, (f.y + top.y) / 2), z: (f.z + top.z) / 2 };
			const shins = { x: f.x, y: Math.min(hips.y, f.y + 0.4), z: f.z };
			return { feet, head, now, hips, shins };
		});
		// Too far apart to have them both: with whoever went (and it stays with them till the other one's there).
		const apart = between(both);
		if (apart <= ONE_TAKE.reach) this.with = null;
		else {
			const fast = (i: 0 | 1) => Math.hypot(this.going[i].x, this.going[i].z);
			this.with ??= fast(0) > fast(1) ? 0 : 1;
			const [who, other] = [both[this.with], both[1 - this.with]] as [People[0], People[0]];
			const { by, alone } = ONE_TAKE.closes;
			const k = 1 - Math.max(alone, ONE_TAKE.reach - by * (apart - ONE_TAKE.reach)) / apart;
			const [x, z] = [(who.feet.x - other.feet.x) * k, (who.feet.z - other.feet.z) * k];
			both[1 - this.with] = {
				feet: { ...other.feet, x: other.feet.x + x, z: other.feet.z + z },
				head: { ...other.head, x: other.head.x + x, z: other.head.z + z },
				// (Nothing's in the way of somebody who isn't there.)
				now: who.now,
				hips: who.hips,
				shins: who.shins,
			};
		}
		return both;
	}
	/** Whichever of them it's with, the two of them being too far apart to have both (null: they aren't). */
	with: 0 | 1 | null = null;

	/** How much further on to look, for whoever's flying: what it would trail them by, at this quickness. */
	private leading(quick: number): { x: number; z: number } {
		const { from, all, most } = ONE_TAKE.leads;
		const [a, b] = this.going;
		const who = this.with === null ? null : this.going[this.with];
		const [x, z] = who ? [who.x, who.z] : [(a.x + b.x) / 2, (a.z + b.z) / 2];
		const fast = who ? Math.hypot(x, z) : Math.max(Math.hypot(a.x, a.z), Math.hypot(b.x, b.z));
		const k = (clamp((fast - from) / (all - from), 0, 1) * 2) / quick;
		const over = Math.max(1, (Math.hypot(x, z) * k) / most);
		return { x: (x * k) / over, z: (z * k) / over };
	}

	private middle(s: Readonly<Shown>, people: People, ask: Readonly<{ going: Going; on: 0 | 1 }> | null): Vec3 {
		if (ask?.going.of === "one") {
			const { feet, head } = people[ask.on] as (typeof people)[0];
			const k = ask.going.at ?? 0.6;
			// (Lying there, the middle of them.)
			const up = head.y - feet.y > 1 ? k : 0.5;
			return {
				x: feet.x + (head.x - feet.x) * up,
				y: feet.y + Math.max(0.3, (head.y - feet.y) * up),
				z: feet.z + (head.z - feet.z) * up,
			};
		}
		if (ask?.going.of === "all") {
			const all = [...people.map((p) => p.feet), ...(s.dead ?? [])];
			const mean = (axis: "x" | "z") => all.reduce((sum, p) => sum + p[axis], 0) / all.length;
			return { x: mean("x"), y: 0.4, z: mean("z") };
		}
		const span = (axis: "x" | "y" | "z") => {
			const v = people.flatMap((p) => [p.feet[axis], p.head[axis]]);
			return (Math.min(...v) + Math.max(...v)) / 2;
		};
		return { x: span("x"), y: Math.max(0.75, span("y")), z: span("z") };
	}

	/** How far off it takes to have both of them in, from where it is round them. */
	private fits(people: People, look: Readonly<Vec3>, aspect: number, lens: number, round = this.round.x): number {
		const { fills, room, far } = ONE_TAKE;
		const half = Math.tan((lens * DEG) / 2);
		const wide = half * aspect * fills.x;
		const tall = half * Math.min(1, aspect / FILM) * fills.y;
		const [sx, cz] = [Math.sin(round), Math.cos(round)];
		let r = 0;
		for (const p of people)
			for (const q of [p.feet, p.head]) {
				const [x, z] = [q.x - look.x, q.z - look.z];
				const near = x * sx + z * cz;
				const across = Math.abs(x * cz - z * sx) + room.x;
				r = Math.max(r, near + across / wide, near + (Math.abs(q.y - look.y) + room.y) / tall);
			}
		return Math.min(far, r);
	}

	/**
	 * The lens it takes, from where it is, to have them in the picture and filling it. It's the usual one with the camera
	 * where it means to be: wider with them too far apart for that, and longer with them out where it doesn't follow.
	 */
	private wants(people: People, one: 0 | 1 | null, look: Readonly<Vec3>, aspect: number, usually: number): number {
		if (!this.started) return usually;
		const { fills, room, wide, long } = ONE_TAKE;
		const [x, y, z] = [look.x - this.eye[0].x, look.y - this.eye[1].x, look.z - this.eye[2].x];
		const far = Math.hypot(x, y, z) || 1;
		const flat = Math.hypot(x, z) || 1e-3;
		let most = 0;
		for (const [i, p] of people.entries()) {
			if (one !== null && i !== one) continue;
			for (const q of [p.feet, p.head]) {
				const [dx, dy, dz] = [q.x - this.eye[0].x, q.y - this.eye[1].x, q.z - this.eye[2].x];
				const deep = Math.max(1, (dx * x + dy * y + dz * z) / far);
				const across = Math.abs(dx * z - dz * x) / flat + room.x;
				const up = Math.abs((dy * flat * flat - y * (dx * x + dz * z)) / (flat * far)) + room.y;
				most = Math.max(most, across / deep / (aspect * fills.x), up / deep / (Math.min(1, aspect / FILM) * fills.y));
			}
		}
		const need = (2 * Math.atan(most)) / DEG;
		const shorter = usually - clamp((far - this.meant - 0.5) * 7, 0, usually - long);
		return clamp(need, one === null ? shorter : Math.min(shorter, usually), one === null ? wide.most : usually);
	}

	/** Kept to the open middle of the place, as far as it may go from it just now. */
	private bounded(p: Vec3): Vec3 {
		const most = this.bound.x + 2 * Math.max(0, p.y - 3.8);
		const d = Math.hypot(p.x, p.z);
		if (d > most) {
			p.x *= most / d;
			p.z *= most / d;
		}
		return p;
	}

	/** The angle side-on to the two of them that's nearest to where it is (null: they're on top of one another). */
	private sideOn(people: People, one: 0 | 1 | null, s: Readonly<Shown>): number | null {
		if (one !== null) {
			const f = s.facing?.[one];
			return f ? Math.atan2(f.x, f.z) : null;
		}
		const [a, b] = people as [(typeof people)[0], (typeof people)[0]];
		const [x, z] = [b.feet.x - a.feet.x, b.feet.z - a.feet.z];
		if (Math.hypot(x, z) < 0.35) return null;
		const side = Math.atan2(x, z) + Math.PI / 2;
		const by = about(this.round.x, side);
		return this.round.x + (Math.abs(by) > Math.PI / 2 ? by - Math.sign(by) * Math.PI : by);
	}

	/** How many of the lines to them (head and hips) something's in the way of, from here (0 to 1). */
	private hides(
		eye: Readonly<Vec3>,
		people: People,
		one: 0 | 1 | null,
		sight: Sight | null,
		blocked: Sight | null,
	): number {
		let hidden = 0;
		let lines = 0;
		for (const [i, p] of people.entries()) {
			if (one !== null && i !== one) continue;
			for (const to of [p.now, p.hips, p.shins]) {
				lines++;
				if ((sight && sight(eye, to) < 0.97) || (blocked && blocked(to, eye) < 1)) hidden++;
			}
		}
		return hidden / lines;
	}

	/** Somewhere better to be: near side-on, not far to go, with nothing in the way there nor on the way. */
	private think(
		look: Readonly<Vec3>,
		far: number,
		s: Readonly<Shown>,
		people: People,
		one: 0 | 1 | null,
		sight: Sight | null,
		blocked: Sight | null,
	): void {
		const here = this.round.x;
		const side = this.sideOn(people, one, s);
		const [a, b] = people as [(typeof people)[0], (typeof people)[0]];
		const apart = one !== null ? 1 : clamp(Math.hypot(a.feet.x - b.feet.x, a.feet.z - b.feet.z) / 1.2, 0, 1);
		const front = one !== null && this.asked?.going.front === true;
		const base = this.asked?.going.up ?? ONE_TAKE.up;
		let best = { cost: Number.POSITIVE_INFINITY, to: this.to, rise: this.rise, hidden: 1 };
		for (const rise of [0, 1.1, 3.6]) {
			for (const way of [1, -1]) {
				let passed = 0;
				const { x, z } = this.started ? { x: this.eye[0].x, z: this.eye[2].x } : look;
				let last: Vec3 = { x, y: Math.max(this.eye[1].x, base + rise), z };
				for (let k = way === 1 ? 0 : 1; k <= 12; k++) {
					const turn = k * 0.22 * way;
					const to = here + turn;
					const r =
						one !== null
							? far
							: clamp(this.fits(people, look, 2.4, ONE_TAKE.lens, to), ONE_TAKE.near, ONE_TAKE.wide.from + 0.6);
					const eye = this.bounded({ x: look.x + Math.sin(to) * r, y: base + rise, z: look.z + Math.cos(to) * r });
					const out = this.outOfCar(eye);
					eye.x += out?.x ?? 0;
					eye.z += out?.z ?? 0;
					// (From where that leaves it.)
					const from = Math.atan2(eye.x - look.x, eye.z - look.z);
					const hidden = this.hides(eye, people, one, sight, blocked);
					const short = sight ? 1 - sight(this.nearestOf(people, eye), eye) : 0;
					passed += hidden * 0.12;
					// (There's a wall to go through on the way there.)
					if (sight && sight(last, eye) < 1) passed += 1.4;
					last = eye;
					let cost = 5 * hidden + 1.5 * short + 0.3 * rise + 0.28 * Math.abs(turn) + passed;
					if (side !== null && one === null)
						cost += 1.4 * apart * Math.max(0, 1 - Math.abs(Math.cos(from - side)) - ONE_TAKE.lax);
					else if (side !== null && front) cost += 0.7 * Math.max(0, Math.abs(about(from, side)) - 0.6);
					// (Through a car, never stopping in one.)
					if (out) cost += ONE_TAKE.car.staying;
					// (Kept from backing off as far as it means to, it'd stand between them.)
					if (one === null)
						cost += ONE_TAKE.cramped * clamp((r - Math.hypot(eye.x - look.x, eye.z - look.z)) / r - 0.2, 0, 1);
					cost -= 0.12 * Math.max(0, 1 - Math.abs(to - this.to) / 0.25);
					if (cost < best.cost) best = { cost, to, rise, hidden };
				}
			}
			// (Higher only for what can't be seen from there.)
			if (best.hidden === 0 && best.cost < 1.2) break;
		}
		this.to = best.to;
		this.rise = best.rise;
	}

	/** The way out of a car from there, by its nearer side (null: it isn't in one). So it goes through them, and never stops in one. */
	private outOfCar(p: Readonly<Vec3>): { x: number; z: number } | null {
		for (const car of this.cars) {
			if (p.y > car.top + 0.3) continue;
			const [c, n] = [Math.cos(car.yaw), Math.sin(car.yaw)];
			const [dx, dz] = [p.x - car.x, p.z - car.z];
			const [x, z] = [dx * c - dz * n, dx * n + dz * c];
			const { clear } = ONE_TAKE.car;
			const [ox, oz] = [car.halfX + clear - Math.abs(x), car.halfZ + clear - Math.abs(z)];
			if (ox <= 0 || oz <= 0) continue;
			const [ax, az] = ox < oz ? [ox * (Math.sign(x) || 1), 0] : [0, oz * (Math.sign(z) || 1)];
			return { x: ax * c + az * n, z: az * c - ax * n };
		}
		return null;
	}

	/** A blow that matters has begun: which way round it, and how far there's room to go. */
	private start(
		moment: Readonly<BulletMoment>,
		look: Readonly<Vec3>,
		people: People,
		one: 0 | 1 | null,
		sight: Sight | null,
		blocked: Sight | null,
	): void {
		const from = this.round.x;
		const { by } = ONE_TAKE.swing[moment.kind];
		// (The way it's going already, if there's nothing in it: a wind-up runs on into its blow.)
		const first = Math.abs(this.round.v) > 0.05 ? Math.sign(this.round.v) : -this.lastSwing;
		const step = 0.25;
		const room = (way: number) => {
			let clear = 0;
			for (let a = step; a <= by + step; a += step) {
				const r = ONE_TAKE.tight + 0.6;
				const to = from + way * a;
				const eye = { x: look.x + Math.sin(to) * r, y: ONE_TAKE.low, z: look.z + Math.cos(to) * r };
				if (this.outOfCar(eye) || this.hides(eye, people, one, sight, blocked) > 0) break;
				if (sight && sight(this.nearestOf(people, eye), eye) < 1) break;
				clear = a;
			}
			return Math.min(by, clear);
		};
		const [along, other] = [room(first), room(-first)];
		const way = other > along + 0.3 ? -first : first;
		// (Hemmed in, it still goes a little way.)
		const far = Math.max(0.3, along, way === first ? 0 : other);
		this.swing = { id: moment.id, kind: moment.kind, t: 0, from, by: way * far, lost: false };
		this.unseen = 0;
		this.lastSwing = way;
		this.rise = 0;
	}

	/** Whichever of them is the nearer to a point (their hips): what there's to be no wall in front of. */
	private nearestOf(people: People, eye: Readonly<Vec3>): Vec3 {
		const [a, b] = people as [(typeof people)[0], (typeof people)[0]];
		const far = (p: Readonly<Vec3>) => Math.hypot(p.x - eye.x, p.z - eye.z);
		return far(a.hips) < far(b.hips) ? a.hips : b.hips;
	}

	/**
	 * No way through a wall: it slows as it comes up to one, along each way it's going, and slides along it; and if
	 * that's held it up for long, it's over the top (see `stuck`).
	 */
	private keepOut(before: Readonly<Vec3>, eye: Vec3, sight: Sight | null, dt: number): void {
		if (!sight || dt <= 0) return;
		let held = false;
		for (const axis of ["x", "z"] as const) {
			const step = eye[axis] - before[axis];
			if (Math.abs(step) < 1e-6) continue;
			const coming = (Math.abs(step) / dt) * BRAKES;
			const reach = Math.abs(step) + coming + ONE_TAKE.margin;
			const there = { ...before, [axis]: before[axis] + Math.sign(step) * reach };
			const room = sight(before, there) * reach - ONE_TAKE.margin;
			if (room >= coming + Math.abs(step)) continue;
			const share = clamp(room / (coming + Math.abs(step)), 0, 1);
			const spring = this.eye[axis === "x" ? 0 : 2];
			spring.x = before[axis] + step * share;
			spring.v *= share;
			eye[axis] = spring.x;
			held ||= share < 0.5;
		}
		// (Round a corner of one, both ways at once.)
		if (sight(before, eye) < 1) {
			held = true;
			for (const [i, axis] of (["x", "y", "z"] as const).entries()) {
				(this.eye[i] as Spring).set(before[axis]);
				eye[axis] = before[axis];
			}
		}
		this.stuck = held ? this.stuck + dt : Math.max(0, this.stuck - 2 * dt);
	}
}
