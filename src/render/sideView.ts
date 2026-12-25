import type { PerspectiveCamera } from "three/webgpu";
import type { Vec3 } from "../sim/vec";
import { angleDelta } from "../sim/vec";
import {
	clamp,
	distanceToFit,
	ease,
	type Look,
	lerp,
	type Obstacle,
	type Over,
	pitchOver,
	type Sight,
	smooth,
	takeIn,
} from "./framing";

/** The two of them from the side: for two people at one screen, or whoever would rather have it (Options). */
export const SIDE = {
	/** How far down it looks with nothing in the way (radians), and from over a wall that is. */
	pitch: (13 * Math.PI) / 180,
	above: (40 * Math.PI) / 180,
	/**
	 * It comes no nearer than this (metres, from midway between them), each of them near a third of the picture's height,
	 * and goes back no further for two who are far apart.
	 */
	near: 6.4,
	/** (Or for a move that's being shown, off the move list, this near: there's nothing else to be seen.) */
	shown: 4.6,
	far: 48,
	/** How much of the way from the middle of the picture to its edges they take up, and the most they ever may. */
	fill: 0.62,
	most: 0.86,
	/** It looks at a point this far over their feet, midway between them. */
	lift: 1.05,
	/** Closer together than this (metres) and it holds its side, instead of chasing the line between them. */
	hold: 1,
	/** How it looks over a car, for whichever of them is behind it (see `Over`). */
	over: {
		see: 0.5,
		waist: 0.95,
		lookOver: (28 * Math.PI) / 180,
		maxPitch: (42 * Math.PI) / 180,
		width: 0.35,
	} satisfies Over,
	/**
	 * Walls are solid to it. It feels out what there is to be seen of them from each bearing round them (`bearings` of
	 * them, `probes` a frame), and has the picture from the best of those: right at the side of them, or as near to that
	 * as shows them both. What's wrong with each is counted in radians, as how much further round it would go for one
	 * with nothing wrong with it: nothing for being up to `slack` off the very side of them, so it isn't for ever turning
	 * as they step round each other; `end` more for each radian past `aside` (looking along the line between them, there's
	 * no telling how far apart they are), `behind` with one of them behind the other in the picture; `unseen` for each of
	 * them that can't be seen from there, and as much again for each second one of them has been out of its sight (`grows`,
	 * for no more than `patience`), and `between` with something in the way of what's midway between them; `lack` for all
	 * of the room it takes to have both in the picture with the view opened
	 * right out, `more` for all of what it would like; `steep` to do better than that by looking down over a wall from
	 * `above`; and `car` to have to look down steeply over one. And how far it is from where the camera is now counts for
	 * a share (`go`), and `across` if that's on the other side of them: from there they've changed places, left and right.
	 */
	walls: {
		bearings: 40,
		probes: 6,
		slack: 0.4,
		aside: 0.6,
		end: 0.9,
		behind: 0.8,
		unseen: 1.7,
		grows: 2,
		patience: 2,
		between: 0.6,
		lack: 5,
		more: 1.5,
		steep: 0.9,
		car: 1.2,
		go: 0.7,
		across: 1,
		/** As a fight starts, the first of them is on the left, where their health is, for this much. */
		left: 0.6,
		/**
		 * Where it is, it stays. It goes along with the best place as that moves (up to `near` round from it, for at least
		 * `move` better for each radian), but off to anywhere else only when that has been `better` for `sure` seconds, and
		 * `hold` after the last time at the soonest.
		 */
		near: 0.5,
		move: 0.25,
		better: 0.35,
		sure: 0.3,
		hold: 1.2,
	},
	/**
	 * With a wall in the way it comes in to the near side of it, if that much more of them is seen from there (of 2, all
	 * there is of both). It keeps this far off the wall, and comes no closer than this to midway between them (metres).
	 * If that's further than `cut` (metres) it's a cut, and it's made once there has been reason for it for so long
	 * (seconds): a post that's gone by again at once isn't one, or it was in and out in as many frames. A wall that has
	 * come up behind it is come in from at once.
	 */
	gain: 0.75,
	margin: 0.45,
	closest: 1.4,
	cut: 1,
	sure: { in: 0.1, out: 0.5 },
	/** What they can be seen past, this far to either side of the middle of them, hasn't hidden them (metres). */
	beside: 0.8,
	/** And opens its view out, up to this (degrees, top to bottom), to have both of them in it all the same. */
	wide: 84,
	/** Head and feet of both are within this share of the way to the picture's edges, wherever it has been put. */
	keep: 0.95,
	/**
	 * And where they can't both be had in it, however wide it's opened (one of them flung away down a lane it was stood
	 * across, with its back to the wall), it doesn't go round to where they can: it cuts there, after so long of it, and
	 * no sooner than so long after the last time (seconds). To the other side of them, where left is right, only for want
	 * of anything on this one (`across`, in place of `walls.across`).
	 */
	out: { after: 0.08, rest: 1.2, across: 2.5 },
	/**
	 * How fast it goes round (1/s, and at most: radians a second); and at most in a hurry: with one of them out of sight,
	 * say, or more than its slack off the side of them, all of it by `ends` more than that (radians).
	 */
	turn: 2.6,
	easy: 1.4,
	hurry: 2.8,
	ends: 0.6,
	/** Once there's room again it draws back out at this rate (1/s), and its view closes in again. */
	backOut: 2.5,
	/** One of them that's been out of its sight this long (seconds), behind a wall, is shown through it (see `CityView.cutAway`). */
	lost: 0.2,
};

/** What a fight adds to the picture for a moment (see `FightCamera`): the fight's camera works it out, whichever view it is. */
export interface Drama {
	/** Pushed in at a heavy blow (0 to 1), and knocked along with whoever it hit (metres). */
	push: number;
	along: Vec3;
	/** A knockout (0 to 1). */
	ko: number;
	/** Further round (radians) and further out (a share of how far off it is): the sweep in as a round starts, the drift round a knockout. */
	turn: number;
	out: number;
}

/** From somewhere: how far off that is, and how much of each of them is seen from there (0 to 1), and from all the way out. */
interface Place {
	reach: number;
	seen: readonly [number, number];
	away: readonly [number, number];
}

/** How high on them it looks for each of them (metres over their feet, for someone 1.8 m tall): a quick look, and a better one. */
const GLANCE = [1.2] as const;
const LOOK = [1.6, 0.8] as const;

/**
 * The view of both of them from the side.
 *
 * It looks at a point midway between them, from as far off as has them both in the picture. It never goes through a
 * wall for that: with one in the way it goes round to where they're both seen, or comes in to the near side of it and
 * opens its view out. It used to stand at right angles to them wherever that was, and a third of the time that was
 * behind the wall round the block, or inside a building cut open for it, with the furniture hanging in the air.
 */
export class SideView {
	/** Which way it is from them to the camera (a yaw, 0: the camera is on +z), and how far down it looks. */
	yaw = 0;
	pitch = SIDE.pitch;
	distance = SIDE.near;
	/** It comes no nearer than this (metres): see `SIDE.near`. */
	comesTo = SIDE.near;
	readonly target: Vec3 = { x: 0, y: 1, z: 0 };
	/** What it may not pass through (the city's standing walls), if anything. */
	sight: Sight | null = null;
	/** How far the walls round the block are from the middle of it (metres). It's never past them, whoever it can't see. */
	edge = Number.POSITIVE_INFINITY;
	/** What `yaw` would be had it never gone round for a wall's sake: at the side of them, on the side it has always been. */
	straight = 0;
	/** How much it's under a roof (0 to 1). */
	under = 0;
	/** How long each of them has been behind a wall, to it (seconds). */
	private readonly lost: [number, number] = [0, 0];
	/** The side of them from which the first of the two is on the left. */
	private left = 0;
	/** Where the picture is to be taken from (a yaw), seconds since it last went off to somewhere else, and seconds there's been somewhere better by far. */
	private bearing = 0;
	private stayed = 0;
	private betterFor = 0;
	/**
	 * At each bearing: how much of them is seen (0 to 2), what's wrong with it for want of room, from how far up that is,
	 * and how far down it would have to look to see over a car. The next to try.
	 */
	private readonly sees: number[] = new Array(SIDE.walls.bearings).fill(2);
	private readonly wants: number[] = new Array(SIDE.walls.bearings).fill(0);
	private readonly tilts: number[] = new Array(SIDE.walls.bearings).fill(SIDE.pitch);
	private readonly overs: number[] = new Array(SIDE.walls.bearings).fill(0);
	private probe = 0;
	/** How far off walls let it be (metres), and how long there's been reason to go past one, in or out (seconds). */
	private arm = Number.POSITIVE_INFINITY;
	private past = 0;
	/** How long one of them has been out of the picture for want of room, and since it last cut to somewhere else for that (seconds). */
	private out = 0;
	private sinceCut = SIDE.out.rest;
	/** The camera's own field of view (degrees), with all the room it wants. */
	fov = 50;
	private readonly look: Look = { turn: 0, tilt: 0 };
	/** The middle of each of them. */
	private readonly middles: readonly [Vec3, Vec3] = [
		{ x: 0, y: 0, z: 0 },
		{ x: 0, y: 0, z: 0 },
	];
	private readonly eye: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly spot: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly body: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly beyond: Vec3 = { x: 0, y: 0, z: 0 };
	private snapped = false;

	/** Straight to where it should be on the next update. */
	snap(): void {
		this.snapped = false;
		this.arm = Number.POSITIVE_INFINITY;
		this.past = 0;
		this.stayed = SIDE.walls.hold;
		this.betterFor = 0;
		this.lost.fill(0);
		this.out = 0;
		this.sinceCut = SIDE.out.rest;
	}

	/** Has this one been behind a wall for a moment, with nowhere they're both seen from? */
	hides(who: 0 | 1): boolean {
		return this.lost[who] > SIDE.lost;
	}

	/** @param points Feet and head of the two of them, the first one's first. */
	update(
		camera: PerspectiveCamera,
		a: Readonly<Vec3>,
		b: Readonly<Vec3>,
		points: readonly Vec3[],
		dt: number,
		obstacles: readonly Obstacle[],
		count: number,
		drama: Readonly<Drama>,
	): void {
		const first = !this.snapped;
		this.sinceCut += dt;
		const cut = !first && this.out > SIDE.out.after && this.sinceCut >= SIDE.out.rest;
		if (cut) this.sinceCut = 0;
		/** Straight to where it should be, whichever that's for. */
		const fresh = first || cut;
		if (cut) this.snapped = false;
		const tanV = Math.tan((this.fov * Math.PI) / 360);
		const tanH = tanV * camera.aspect;
		const dx = b.x - a.x;
		const dz = b.z - a.z;
		const sep = Math.hypot(dx, dz);
		const t = fresh ? 1 : ease(8, dt);
		const target = this.target;
		target.x += (a.x + dx / 2 - target.x) * t;
		target.y += ((a.y + b.y) / 2 + SIDE.lift - target.y) * t;
		target.z += (a.z + dz / 2 - target.z) * t;
		if (sep > SIDE.hold || fresh) this.left = Math.atan2(-dz, dx);

		// Where from.
		for (let i = fresh ? SIDE.walls.bearings : SIDE.walls.probes; i > 0; i--)
			this.feel(a, b, points, tanH, tanV, obstacles, count);
		this.choose(sep, first, cut, dt);
		// (Straight at the side of them, on whichever side that's nearer to what it was: for the controls.)
		const other = Math.abs(angleDelta(this.straight, this.left)) > Math.PI / 2;
		const straight = other ? this.left + Math.PI : this.left;
		if (fresh) {
			this.yaw = this.bearing;
			if (first)
				this.straight = Math.abs(angleDelta(this.yaw, this.left)) > Math.PI / 2 ? this.left + Math.PI : this.left;
			// (A cut leaves the controls as they are, unless it's to the other side of them.)
			else if (Math.abs(angleDelta(this.straight, this.yaw)) > Math.PI / 2) this.straight += Math.PI;
		} else {
			// (It hurries for one of them out of sight, or hard up against a wall; and the nearer it has come to looking along
			// the line between them, as when they go round each other faster than it does.)
			const round = Math.abs(angleDelta(this.left, this.yaw));
			const end = smooth(clamp((Math.min(round, Math.PI - round) - SIDE.walls.slack) / SIDE.ends, 0, 1));
			const hurry = Math.max(...this.lost) > 0 || this.arm < this.comesTo * 0.6 ? 1 : end;
			const most = lerp(SIDE.easy, SIDE.hurry, hurry) * dt;
			const turned = (off: number) => clamp(off * ease(SIDE.turn, dt), -most, most);
			this.yaw += turned(angleDelta(this.yaw, this.bearing));
			this.straight += turned(angleDelta(this.straight, straight));
		}

		// How far down: over anything in the street that's in front of either.
		const view = this.yaw + drama.turn;
		const over = this.looksOver(view, this.distance, a, b, obstacles, count);
		// (Up over a wall, too, where it sees over it from above.)
		const tilt = Math.max(this.tilts[this.nearest(view)] as number, over);
		if (fresh) this.pitch = tilt;
		else this.pitch += (tilt - this.pitch) * ease(tilt > this.pitch ? 6 : 2, dt);
		const pitch = this.pitch;

		// How far off: enough for both of them, for where it is and not where it's going, so nobody's lost as it turns.
		const fill = lerp(SIDE.fill, SIDE.most - 0.04, drama.ko);
		const nearest = lerp(this.comesTo, this.comesTo * 0.7, drama.ko);
		const comfort = clamp(distanceToFit(target, points, tanH, tanV, fill, pitch, view), nearest, SIDE.far);
		const least = clamp(distanceToFit(target, points, tanH, tanV, SIDE.most, pitch, view), nearest, SIDE.far);
		if (fresh) this.distance = comfort;
		else this.distance += (comfort - this.distance) * ease(comfort > this.distance ? 6 : 1.5 + 2 * drama.ko, dt);
		this.distance = Math.max(this.distance, least);
		let far = this.distance * (1 + drama.out);
		if (drama.push > 1e-3) far = Math.max(far * (1 - drama.push), Math.min(far, least));
		far = this.within(view, pitch, far, a, b, fresh, dt);

		const eye = this.eye;
		this.at(view, pitch, far, eye);
		for (const k of ["x", "y", "z"] as const) eye[k] += drama.along[k];
		camera.position.set(eye.x, eye.y, eye.z);
		this.takeAll(camera, points, tanH, tanV, drama, dt, fresh);
		this.snapped = true;
	}

	/** Turn it where it stands, and open its view, by as little as has both of them in the picture. */
	private takeAll(
		camera: PerspectiveCamera,
		points: readonly Vec3[],
		tanH: number,
		tanV: number,
		drama: Readonly<Drama>,
		dt: number,
		fresh: boolean,
	): void {
		const { eye, look, target } = this;
		const x = target.x + drama.along.x - eye.x;
		const y = target.y + drama.along.y - eye.y;
		const z = target.z + drama.along.z - eye.z;
		const aim = () => {
			look.turn = Math.atan2(x, z);
			look.tilt = Math.atan2(y, Math.hypot(x, z));
		};
		aim();
		const need = takeIn(look, eye, points, tanH * SIDE.keep, tanV * SIDE.keep);
		const all = (Math.atan(Math.max(need.tall, need.across / camera.aspect) / SIDE.keep) * 360) / Math.PI;
		const fov = clamp(all, this.fov, SIDE.wide);
		const now = fresh || fov > camera.fov ? fov : camera.fov + (fov - camera.fov) * ease(SIDE.backOut, dt);
		if (Math.abs(now - camera.fov) > 0.01) {
			camera.fov = now;
			camera.updateProjectionMatrix();
		}
		const tall = Math.tan((camera.fov * Math.PI) / 360) * SIDE.keep;
		// (Is there one of them it can't have in it at all, from there?)
		for (const i of [0, 1] as const) {
			const [feet, head] = [points[i * 2] as Vec3, points[i * 2 + 1] as Vec3];
			for (const k of ["x", "y", "z"] as const) this.middles[i][k] = (feet[k] + head[k]) / 2;
		}
		aim();
		const { tall: up, across } = takeIn(look, eye, this.middles, tall * camera.aspect, tall);
		this.out = Math.max(up, across / camera.aspect) > Math.tan((SIDE.wide * Math.PI) / 360) ? this.out + dt : 0;
		aim();
		takeIn(look, eye, points, tall * camera.aspect, tall);
		const flat = Math.cos(look.tilt);
		camera.lookAt(eye.x + Math.sin(look.turn) * flat, eye.y + Math.sin(look.tilt), eye.z + Math.cos(look.turn) * flat);
	}

	/** Where that is: so far off from what it looks at, that way and that far down. */
	private at(yaw: number, pitch: number, reach: number, out: Vec3): Vec3 {
		const flat = Math.cos(pitch) * reach;
		out.x = this.target.x + Math.sin(yaw) * flat;
		out.y = this.target.y + Math.sin(pitch) * reach;
		out.z = this.target.z + Math.cos(yaw) * flat;
		return out;
	}

	/**
	 * How much of this one is seen from there, past the walls (0 to 1): looking for them so high over their feet. What's
	 * no wider than a pillar doesn't count: they're out from behind it in a moment, one side or the other.
	 */
	private seen(sight: Sight, eye: Readonly<Vec3>, f: Readonly<Vec3>, heights: readonly number[]): number {
		let n = 0;
		for (const up of heights) if (this.clear(sight, eye, f, up, 0)) n++;
		if (n > 0) return n / heights.length;
		for (const side of [-SIDE.beside, SIDE.beside]) if (this.clear(sight, eye, f, GLANCE[0], side)) n++;
		return n / 2;
	}

	/** Is there a clear way from there to so high over their feet, and so far to one side of them? */
	private clear(sight: Sight, eye: Readonly<Vec3>, f: Readonly<Vec3>, up: number, side: number): boolean {
		const { body, spot } = this;
		const x = eye.x - f.x;
		const z = eye.z - f.z;
		const flat = Math.hypot(x, z) || 1;
		body.x = f.x + (z / flat) * side;
		body.y = f.y + up;
		body.z = f.z - (x / flat) * side;
		// (And past where it would stand, by as far as it keeps off a wall.)
		const far = Math.hypot(eye.x - body.x, eye.y - body.y, eye.z - body.z);
		const on = 1 + SIDE.margin / Math.max(far, 0.1);
		spot.x = body.x + (eye.x - body.x) * on;
		spot.y = body.y + (eye.y - body.y) * on;
		spot.z = body.z + (eye.z - body.z) * on;
		return sight(body, spot) >= 1;
	}

	/** How far off the walls round the block let it be, that way from them and that far down. */
	private room(yaw: number, pitch: number): number {
		const flat = Math.cos(pitch);
		const to = (at: number, way: number) => (this.edge - at * Math.sign(way)) / Math.max(Math.abs(way), 1e-6);
		const most = Math.min(to(this.target.x, Math.sin(yaw) * flat), to(this.target.z, Math.cos(yaw) * flat));
		return Math.max(SIDE.closest, most - SIDE.margin);
	}

	/**
	 * That way from them, and that far down: as far off as it would like, or if a good deal more of them is seen from the
	 * near side of whatever is in the way, there.
	 */
	private place(yaw: number, pitch: number, want: number, a: Vec3, b: Vec3, heights: readonly number[]): Place {
		const { sight, eye } = this;
		if (!sight) return { reach: want, seen: [1, 1], away: [1, 1] };
		const from = (reach: number): [number, number] => {
			this.at(yaw, pitch, reach, eye);
			return [this.seen(sight, eye, a, heights), this.seen(sight, eye, b, heights)];
		};
		const away = from(want);
		const out: Place = { reach: want, seen: away, away };
		if (away[0] + away[1] >= 2 - SIDE.gain) return out;
		const beyond = this.at(yaw, pitch, want + SIDE.margin, this.beyond);
		const clear = sight(this.target, beyond) * (want + SIDE.margin) - SIDE.margin;
		const reach = Math.max(SIDE.closest, clear);
		if (reach >= want) return out;
		const seen = from(reach);
		return seen[0] + seen[1] > away[0] + away[1] + SIDE.gain ? { reach, seen, away } : out;
	}

	/** How far down it must look to see both of them over what's in the street, from there (radians; 0: there's nothing). */
	private looksOver(
		yaw: number,
		reach: number,
		a: Readonly<Vec3>,
		b: Readonly<Vec3>,
		obstacles: readonly Obstacle[],
		count: number,
	): number {
		if (count === 0) return 0;
		const eye = this.at(yaw, 0, reach, this.eye);
		let most = 0;
		for (const f of [a, b]) {
			const x = eye.x - f.x;
			const z = eye.z - f.z;
			most = Math.max(most, pitchOver(f, obstacles, count, Math.atan2(x, z), Math.hypot(x, z), SIDE.over));
		}
		return most;
	}

	/** What there is to be seen of them from the next of the bearings, and how much room there. */
	private feel(
		a: Vec3,
		b: Vec3,
		points: readonly Vec3[],
		tanH: number,
		tanV: number,
		obstacles: readonly Obstacle[],
		count: number,
	): void {
		const c = SIDE.walls;
		const k = this.probe;
		this.probe = (k + 1) % c.bearings;
		const yaw = (k * 2 * Math.PI) / c.bearings;
		// (The view opened right out, against as it is.)
		const wide = Math.tan((SIDE.wide * Math.PI) / 360) / tanV;
		const from = (pitch: number) => {
			const fits = (more: number, fill: number) =>
				distanceToFit(this.target, points, tanH * more, tanV * more, fill, pitch, yaw);
			const want = clamp(fits(1, SIDE.fill), this.comesTo, SIDE.far);
			const { reach, seen } = this.place(yaw, pitch, Math.min(want, this.room(yaw, pitch)), a, b, GLANCE);
			const lacks = clamp(1 - reach / fits(wide, SIDE.keep), 0, 1);
			const between = !this.sight || this.sight(this.target, this.at(yaw, pitch, reach, this.eye)) >= 1 ? 0 : c.between;
			const wants = c.lack * lacks + c.more * clamp(1 - reach / want, 0, 1) + between;
			return { reach, seen: seen[0] + seen[1], wants };
		};
		const wrong = (p: { seen: number; wants: number }) => c.unseen * (2 - p.seen) + p.wants;
		let best = from(SIDE.pitch);
		let tilt = SIDE.pitch;
		if (wrong(best) > c.steep) {
			const up = from(SIDE.above);
			up.wants += c.steep;
			if (wrong(up) < wrong(best)) {
				best = up;
				tilt = SIDE.above;
			}
		}
		this.sees[k] = this.snapped ? lerp(this.sees[k] ?? best.seen, best.seen, 0.6) : best.seen;
		this.wants[k] = best.wants;
		this.tilts[k] = tilt;
		this.overs[k] = this.looksOver(yaw, best.reach, a, b, obstacles, count);
	}

	/** The bearing nearest to a yaw. */
	private nearest(yaw: number): number {
		const n = SIDE.walls.bearings;
		const turn = yaw / (2 * Math.PI);
		return Math.round((turn - Math.floor(turn)) * n) % n;
	}

	/** Something felt out at each bearing (see `feel`), at one of any. */
	private felt(all: readonly number[], at: number): number {
		const n = all.length;
		const turn = at / (2 * Math.PI);
		const u = (turn - Math.floor(turn)) * n;
		const i = Math.floor(u) % n;
		return lerp(all[i] as number, all[(i + 1) % n] as number, u - Math.floor(u));
	}

	/**
	 * Where the picture should be taken from (see `SIDE.walls`): sets `bearing`. With the two of them `sep` metres apart.
	 * `first`: there has been none yet. `cut`: how far it is to go there is neither here nor there.
	 */
	private choose(sep: number, first: boolean, cut: boolean, dt: number): void {
		const c = SIDE.walls;
		const fresh = first || cut;
		const unseen = c.unseen * (1 + c.grows * Math.min(Math.max(...this.lost), c.patience));
		const wrong = (at: number): number => {
			const round = Math.abs(angleDelta(this.left, at));
			const off = Math.min(round, Math.PI - round);
			// (How far apart they are in the picture, side to side.)
			const apart = sep * Math.cos(off);
			return (
				Math.max(0, off - c.slack) +
				c.end * Math.max(0, off - c.aside) +
				c.behind * (sep > SIDE.hold ? smooth(clamp(1 - apart / 1.1, 0, 1)) : 0) +
				unseen * (2 - this.felt(this.sees, at)) +
				this.felt(this.wants, at) +
				c.car *
					clamp((this.felt(this.overs, at) - SIDE.over.lookOver) / (SIDE.over.maxPitch - SIDE.over.lookOver), 0, 1) +
				(first && round > Math.PI / 2 ? c.left : 0)
			);
		};
		const cost = (at: number) =>
			wrong(at) +
			(fresh ? 0 : c.go * Math.abs(angleDelta(this.yaw, at))) +
			(first ? 0 : (cut ? SIDE.out.across : c.across) * clamp(0.5 - 2 * Math.cos(angleDelta(this.straight, at)), 0, 1));
		let here = this.bearing;
		let stay = fresh ? Number.POSITIVE_INFINITY : cost(here);
		let best = here;
		let least = stay;
		const steps = 2 * c.bearings;
		for (let i = -2; i < steps; i++) {
			const at = i < 0 ? this.left + (i + 2) * Math.PI : (i * 2 * Math.PI) / steps;
			const costs = cost(at);
			if (costs < least) {
				least = costs;
				best = at;
			}
			const away = Math.abs(angleDelta(this.bearing, at));
			if (away <= c.near && costs + c.move * away < stay) {
				stay = costs + c.move * away;
				here = at;
			}
		}
		this.stayed += dt;
		this.betterFor = least < stay - c.better ? this.betterFor + dt : 0;
		if (fresh || (this.betterFor >= c.sure && this.stayed >= c.hold)) {
			here = best;
			this.stayed = 0;
			this.betterFor = 0;
		}
		this.bearing = here;
	}

	/**
	 * Walls are solid to it: how far off it may be, that way (no more than `most`). It comes in past one, and goes back out
	 * past it, in a single step, once there has been reason to for a moment; with none between it draws back out gently.
	 */
	private within(yaw: number, pitch: number, most: number, a: Vec3, b: Vec3, fresh: boolean, dt: number): number {
		const { sight, eye } = this;
		const far = Math.min(most, this.room(yaw, pitch));
		const { reach, seen, away } = this.place(yaw, pitch, far, a, b, LOOK);
		const was = this.arm;
		const past = this.past;
		this.past = 0;
		if (fresh) this.arm = reach;
		else if (was >= far) {
			const cut = far - reach > SIDE.cut;
			if (cut) this.past = past + dt;
			this.arm = !cut || this.past > SIDE.sure.in ? reach : Number.POSITIVE_INFINITY;
		} else if (reach <= was) this.arm = reach;
		else if (!sight || sight(this.at(yaw, pitch, was, eye), this.at(yaw, pitch, reach, this.spot)) >= 1) {
			this.arm = was + (reach - was) * ease(SIDE.backOut, dt);
		} else {
			this.past = past + dt;
			if (this.past > SIDE.sure.out) this.arm = reach;
		}
		if (this.arm > far - 0.02) this.arm = Number.POSITIVE_INFINITY;
		const from = this.arm < far ? seen : away;
		for (const i of [0, 1] as const) this.lost[i] = from[i] < 0.5 ? this.lost[i] + dt : 0;
		// (That's as much as is known of the bearing it's at, too, better than what a glance from there told.)
		this.sees[this.nearest(yaw)] = seen[0] + seen[1];
		const out = Math.min(far, this.arm);
		if (sight) {
			const up = this.at(yaw, pitch, out, eye);
			const roof = sight(up, { x: up.x, y: up.y + 4, z: up.z }) < 1 ? 1 : 0;
			this.under = fresh ? roof : this.under + (roof - this.under) * ease(5, dt);
		}
		return out;
	}

	/**
	 * How much of a sweep in there's room for (a share of it, signed for the side): the most of `shares` that has both of
	 * them seen the whole way in, from the side asked for or the other.
	 */
	sweepRoom(
		a: Vec3,
		b: Vec3,
		side: number,
		sweep: { readonly turn: number; readonly out: number; readonly shares: readonly number[] },
	): number {
		for (const share of sweep.shares)
			for (const way of [side, -side]) {
				const clear = [1, 0.6, 0.3].every((left) => {
					const far = this.distance * (1 + sweep.out * share * left);
					const { reach, seen } = this.place(this.yaw + sweep.turn * share * way * left, this.pitch, far, a, b, GLANCE);
					return reach >= far && seen[0] + seen[1] >= 2;
				});
				if (clear) return share * way;
			}
		return 0;
	}
}
