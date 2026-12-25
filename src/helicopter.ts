import { HELICOPTER, SEARCH } from "./content/helicopter";
import type { Vec3 } from "./sim/vec";

/** What there is to go by from up there, each frame. */
export interface Below {
	/** Where the two of them stand: whoever the picture is behind first. */
	who: readonly [Readonly<Vec3>, Readonly<Vec3>];
	/** Where the picture's taken from, and which way it looks (radians round). */
	eye: Readonly<Vec3>;
	ahead: number;
	/** How lit the street's lamps are (0: by day, when its own light is off too). */
	lamps: number;
	/** The way to the sun (a direction), and whether there's nothing standing that way from here, all the way up. */
	sun: Readonly<Vec3>;
	open(from: Readonly<Vec3>, way: Readonly<Vec3>): boolean;
}

const turnOf = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const toward = (from: number, to: number, most: number) => from + Math.max(-most, Math.min(most, to - from));

/** The road round the block as it's gone round by: this far out along each side of it, its corners cut (0..1 from its middle, by the bearing). */
function overRoad(bearing: number, out: number): { x: number; z: number } {
	const s = Math.sin(bearing);
	const c = Math.cos(bearing);
	const far = out / (s ** 8 + c ** 8) ** (1 / 8);
	return { x: s * far, z: c * far };
}

/**
 * How the helicopter is flown, and what its light is on: a plain state machine, only to look at and to hear. There's no
 * route: it goes where the fight can be seen from (or, by day, where it can be seen itself), and moves as something with
 * its weight does, so it's never anywhere else between one frame and the next.
 */
export class Flight {
	there = false;
	readonly at = { x: 0, y: 0, z: 0 };
	/** How fast it's going (m/s). */
	readonly going = { x: 0, y: 0, z: 0 };
	/** Which way it's pointing, how far its nose is down, and how far over it is to its right (radians). */
	yaw = 0;
	nose = 0;
	lean = 0;
	/** What its light's on, on the ground there, and how lit that is (0..1, of what the light it is allows). */
	readonly aim = { x: 0, y: 0, z: 0 };
	lit = 0;
	/** The middle of the fight, as it has got to following it. */
	private readonly over = { x: 0, y: 0, z: 0 };
	/**
	 * Which way it is from there (or by day, from the middle of the block), and how far out; which of the places there are
	 * it's making for; and what's known of each.
	 */
	private bearing = 0;
	private out = 0;
	private choice = 0;
	private readonly seen: boolean[] = [];
	private next = 0;
	private lookIn = 0;
	/** Whether there's anything between its light and what that's on, and how long there has been, or hasn't. */
	private clear = false;
	private clearFor = 0;
	/** Coming in, down one of the roads: to this end of it first (null: it's here). */
	private gate: { x: number; z: number } | null = null;
	/** Going over as the round begins: where its shadow crosses the street, and which way (null: it has gone on). */
	private pass: Crossing | null = null;
	private since = 0;

	/** Another round. */
	reset(): void {
		this.there = false;
		this.lit = 0;
		this.gate = this.pass = null;
	}

	/** @param air how long there has been one (`Answer.air`: null, there's none), @param dt the fight's own seconds */
	update(dt: number, air: number | null, b: Readonly<Below>): void {
		if (air === null) {
			this.reset();
			return;
		}
		const dark = b.lamps > 0;
		const [p, q] = b.who;
		const middle = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 };
		if (!this.there) this.begin(air, dark, middle, b);
		const ease = 1 - Math.exp(-dt / 1.2);
		for (const k of ["x", "y", "z"] as const) this.over[k] += (middle[k] - this.over[k]) * ease;
		this.since += dt;
		this.look(dt, dark, b);
		this.fly(dt, dark, b);
		this.shine(dt, dark, middle, b);
	}

	/** It's there from the start (over the street, or where it would be by now), or it's a long way off yet. */
	private begin(air: number, dark: boolean, middle: Readonly<Vec3>, b: Readonly<Below>): void {
		Object.assign(this.over, middle);
		Object.assign(this.going, { x: 0, y: 0, z: 0 });
		this.there = true;
		this.since = this.next = this.nose = this.lean = this.lookIn = 0;
		this.gate = this.pass = null;
		const { comes, pass, already } = HELICOPTER;
		const road = HELICOPTER.bright.places[0][1];
		if (air < 1) {
			// Down whichever of the roads is most nearly ahead of the picture.
			let best = -2;
			for (const [sx, sz, wx, wz] of ROADS) {
				const from = { x: sx * road + wx * comes.from, z: sz * road + wz * comes.from };
				const d = Math.hypot(from.x, from.z);
				const ahead = (from.x * Math.sin(b.ahead) + from.z * Math.cos(b.ahead)) / d;
				if (ahead <= best) continue;
				best = ahead;
				Object.assign(this.at, { x: from.x, y: comes.up, z: from.z });
				this.gate = { x: sx * road + wx * (road + 6), z: sz * road + wz * (road + 6) };
				this.yaw = Math.atan2(-wx, -wz);
				Object.assign(this.going, { x: -wx * HELICOPTER.far, z: -wz * HELICOPTER.far });
			}
			return;
		}
		const { places } = dark ? HELICOPTER.dark : HELICOPTER.bright;
		for (let k = 0; k < places.length; k++) this.seen[k] = this.sees(k, dark, b);
		this.choice = 0;
		this.bearing = b.ahead + places[0][0];
		this.choice = this.best(dark, b);
		const [aside, out] = placeOf(dark, this.choice);
		this.bearing = b.ahead + aside;
		this.out = out;
		Object.assign(this.at, this.place(this.bearing, out, dark));
		this.yaw = this.bearing + Math.PI / 2;
		if (!dark && air < already + 0.5 && b.sun.y >= pass.sun) this.pass = crossing(b);
	}

	/** Where it is for a bearing: by night round the fight, by day over the road round the block. */
	private place(bearing: number, out: number, dark: boolean): Vec3 {
		if (!dark) return { ...overRoad(bearing, out), y: HELICOPTER.bright.up };
		const { x, y, z } = this.over;
		return { x: x + Math.sin(bearing) * out, y: y + HELICOPTER.dark.up, z: z + Math.cos(bearing) * out };
	}

	/** Can the fight be seen from the `k`th of the places there are? By day: can that be seen, from where the picture's taken? */
	private sees(k: number, dark: boolean, b: Readonly<Below>): boolean {
		const [aside, out] = placeOf(dark, k);
		const from = dark ? { x: this.over.x, y: this.over.y + CHEST, z: this.over.z } : b.eye;
		return b.open(from, wayTo(from, this.place(b.ahead + aside, out, dark)));
	}

	/** Which of them is the best to be at now: somewhere to see from, not far round from here, and the one it's making for rather than another. */
	private best(dark: boolean, b: Readonly<Below>): number {
		const { places } = dark ? HELICOPTER.dark : HELICOPTER.bright;
		const cost = (k: number) =>
			(this.seen[k] ? 0 : 1) +
			HELICOPTER.round * Math.abs(turnOf(b.ahead + placeOf(dark, k)[0] - this.bearing)) +
			0.05 * k;
		let best = this.choice;
		let least = cost(best) - HELICOPTER.better;
		for (let k = 0; k < places.length; k++) {
			if (cost(k) >= least) continue;
			least = cost(k);
			best = k;
		}
		return best;
	}

	/** A look at one of the places it could be, and now and then a change of mind. */
	private look(dt: number, dark: boolean, b: Readonly<Below>): void {
		const { places } = dark ? HELICOPTER.dark : HELICOPTER.bright;
		this.lookIn -= dt;
		this.clearFor += dt;
		if (this.lookIn <= 0) {
			this.lookIn = HELICOPTER.looks;
			this.next = (this.next + 1) % places.length;
			this.seen[this.next] = this.sees(this.next, dark, b);
			this.choice = this.best(dark, b);
			const from = { x: this.aim.x, y: this.aim.y + CHEST, z: this.aim.z };
			const clear = dark && this.near() && b.open(from, wayTo(from, this.at));
			if (clear !== this.clear) this.clearFor = 0;
			this.clear = clear;
		}
		if (this.gate || this.pass) return;
		// (Round to it, and in or out, no faster than it flies.)
		const [aside, out] = placeOf(dark, this.choice);
		const most = HELICOPTER.speed * dt;
		const turn = turnOf(b.ahead + aside - this.bearing);
		this.bearing += Math.max(-most / this.out, Math.min(most / this.out, turn));
		this.out = toward(this.out, out, most / 2);
	}

	/** Near enough over them for its light to reach down to them. */
	private near(): boolean {
		const far = Math.hypot(this.at.x - this.over.x, this.at.z - this.over.z);
		return this.at.y - this.over.y > 0.8 * far;
	}

	private fly(dt: number, dark: boolean, b: Readonly<Below>): void {
		const { at, going, pass } = this;
		const { speed, far, picksUp, comes, pass: how } = HELICOPTER;
		const was = { x: going.x, z: going.z };
		if (pass && this.since < how.until) {
			const t = how.speed * (this.since - how.at);
			const lift = (HELICOPTER.over - pass.y) / b.sun.y;
			at.x = pass.x + pass.dx * t + b.sun.x * lift;
			at.y = HELICOPTER.over;
			at.z = pass.z + pass.dz * t + b.sun.z * lift;
			Object.assign(going, { x: pass.dx * how.speed, y: 0, z: pass.dz * how.speed });
			this.yaw = Math.atan2(pass.dx, pass.dz);
			this.nose = HELICOPTER.dips * how.speed;
			this.lean = 0;
			return;
		}
		if (pass) {
			this.pass = null;
			this.bearing = Math.atan2(at.x, at.z);
			this.out = HELICOPTER.bright.places[0][1];
		}
		if (this.gate && Math.hypot(at.x - this.gate.x, at.z - this.gate.z) < comes.near) {
			this.gate = null;
			this.bearing = dark ? Math.atan2(at.x - this.over.x, at.z - this.over.z) : Math.atan2(at.x, at.z);
			this.out = placeOf(dark, 0)[1];
		}
		const to = this.gate ? { ...this.gate, y: comes.up } : this.place(this.bearing, this.out, dark);
		// (Down to where it goes about by day only once it's out over the road.)
		if (Math.max(Math.abs(at.x), Math.abs(at.z)) < OUTSIDE) to.y = Math.max(to.y, HELICOPTER.over);
		if (dt <= 0) return;
		// As fast as it can still stop from by then (or slow down from, on its way in), and no faster than it goes about;
		// picking up speed, and losing it, as slowly.
		const d = { x: to.x - at.x, y: to.y - at.y, z: to.z - at.z };
		const flat = Math.hypot(d.x, d.z);
		const left = Math.max(0, flat - comes.near);
		const fast = this.gate
			? Math.min(far, Math.sqrt(speed ** 2 + 1.7 * picksUp * left))
			: Math.min(speed + 0.3 * Math.max(0, flat - 20), flat / 1.2, Math.sqrt(1.3 * picksUp * flat));
		const want = flat > 0.01 ? { x: (d.x / flat) * fast, z: (d.z / flat) * fast } : { x: 0, z: 0 };
		const change = Math.hypot(want.x - going.x, want.z - going.z);
		const share = change > 0 ? Math.min(1, (picksUp * dt) / change) : 0;
		going.x += (want.x - going.x) * share;
		going.z += (want.z - going.z) * share;
		going.y = toward(going.y, Math.max(-CLIMBS, Math.min(CLIMBS, d.y / 1.5)), picksUp * 0.5 * dt);
		at.x += going.x * dt;
		at.y += going.y * dt;
		at.z += going.z * dt;
		// Pointing the way it goes, once it's going; over into a turn, nose down for its speed.
		const pace = Math.hypot(going.x, going.z);
		if (pace > 1.5) {
			const turn = turnOf(Math.atan2(going.x, going.z) - this.yaw);
			const each = HELICOPTER.turns * dt;
			this.yaw = turnOf(this.yaw + Math.max(-each, Math.min(each, turn)));
		}
		const [s, c] = [Math.sin(this.yaw), Math.cos(this.yaw)];
		const [ax, az] = [(going.x - was.x) / dt, (going.z - was.z) / dt];
		const ease = 1 - Math.exp(-dt / 0.6);
		this.lean += (HELICOPTER.leans * (az * s - ax * c) - this.lean) * ease;
		this.nose += (HELICOPTER.dips * pace + HELICOPTER.leans * 0.6 * (ax * s + az * c) - this.nose) * ease;
	}

	/** Its light: on the two of them, a moment behind; and never through a wall. */
	private shine(dt: number, dark: boolean, middle: Readonly<Vec3>, b: Readonly<Below>): void {
		if (!dark) {
			this.lit = 0;
			return;
		}
		// (Between the two; or with them far apart, on the one the picture isn't behind.)
		const other = b.who[1];
		const [from, to] = SEARCH.apart;
		const apart = Math.hypot(b.who[0].x - other.x, b.who[0].z - other.z);
		const t = Math.max(0, Math.min(1, (apart - from) / (to - from)));
		const on = {
			x: middle.x + (other.x - middle.x) * t,
			y: middle.y + (other.y - middle.y) * t,
			z: middle.z + (other.z - middle.z) * t,
		};
		const { aim } = this;
		if (this.since <= dt && this.near()) {
			// (There as the round begins, it's on them already.)
			Object.assign(aim, on);
			const chest = { x: aim.x, y: aim.y + CHEST, z: aim.z };
			this.clear = b.open(chest, wayTo(chest, this.at));
			this.clearFor = SEARCH.found;
			this.lit = this.clear ? 1 : 0;
			return;
		}
		if (this.lit <= 0) {
			// (Out, it's got ready a little this side of them, to come up on to them.)
			const far = Math.hypot(this.at.x - on.x, this.at.z - on.z) || 1;
			const short = Math.min(FINDS, far / 3) / far;
			aim.x = on.x + (this.at.x - on.x) * short;
			aim.y = on.y;
			aim.z = on.z + (this.at.z - on.z) * short;
		} else if (this.clear) {
			const ease = 1 - Math.exp(-dt / SEARCH.behind);
			for (const k of ["x", "y", "z"] as const) aim[k] += (on[k] - aim[k]) * ease;
		}
		const { lost, found, down, up } = SEARCH;
		if (this.clearFor < (this.clear ? found : lost)) return;
		this.lit = Math.max(0, Math.min(1, this.lit + (this.clear ? dt / up : -dt / down)));
	}
}

/** How high up somebody its light has to get to, to be on them; how far short of them it comes up; how fast it can go up or down (m/s). */
const CHEST = 1.2;
const FINDS = 5;
const CLIMBS = 3;
/** Past this it's out over the road round the block (m, from the middle of it). */
const OUTSIDE = 35;

/** The `k`th of the places it can be: how far round from straight ahead, and how far out. */
function placeOf(dark: boolean, k: number): readonly [number, number] {
	const { places } = dark ? HELICOPTER.dark : HELICOPTER.bright;
	return places[k] ?? places[0];
}

/** The way each of the roads round the block runs out from it: which side of the block it's along, and which way off down it. */
const ROADS = [
	[1, 0, 0, 1],
	[1, 0, 0, -1],
	[-1, 0, 0, 1],
	[-1, 0, 0, -1],
	[0, 1, 1, 0],
	[0, 1, -1, 0],
	[0, -1, 1, 0],
	[0, -1, -1, 0],
] as const;

function wayTo(from: Readonly<Vec3>, to: Readonly<Vec3>): Vec3 {
	const d = { x: to.x - from.x, y: to.y - from.y, z: to.z - from.z };
	const far = Math.hypot(d.x, d.y, d.z) || 1;
	return { x: d.x / far, y: d.y / far, z: d.z / far };
}

interface Crossing {
	x: number;
	/** How high the street is there, or the roof they're on. */
	y: number;
	z: number;
	dx: number;
	dz: number;
}

/**
 * Where its shadow can be seen to go over the street as a round begins: between the two of them for choice, or else past
 * them, where the sun gets to the ground, with neither of them under it; and which way across the picture (null: they're
 * all in the shade).
 */
export function crossing(b: Readonly<Below>): Crossing | null {
	const [p, q] = b.who;
	const gap = Math.hypot(q.x - p.x, q.z - p.z) || 1;
	const f = { x: (q.x - p.x) / gap, z: (q.z - p.z) / gap };
	const y = Math.min(p.y, q.y) < UP_ON ? 0 : Math.min(p.y, q.y);
	const sunny = (x: number, z: number) => (b.open({ x, y: y + 0.1, z }, b.sun) ? 1 : 0);
	let best: Crossing | null = null;
	let most = 0.45;
	for (const on of [gap / 2, 5, 8, 11, 14]) {
		for (const aside of [0, 3, -3, 6, -6, 9, -9]) {
			if (Math.abs(aside) > (on + 7) * 0.6 - 2.5) continue;
			const x = p.x + f.x * on - f.z * aside;
			const z = p.z + f.z * on + f.x * aside;
			if (Math.max(Math.abs(x), Math.abs(z)) > INSIDE || !sunny(x, z)) continue;
			let lit = 1;
			let left = 0;
			let right = 0;
			for (const by of [1.7, 3.4]) {
				left += sunny(x - f.z * by, z + f.x * by);
				right += sunny(x + f.z * by, z - f.x * by);
				lit += sunny(x + f.x * by, z + f.z * by) + sunny(x - f.x * by, z - f.z * by);
			}
			const near = Math.min(...b.who.map((w) => Math.hypot(w.x - x, w.z - z)));
			const worth =
				(lit + left + right) / 9 -
				0.018 * Math.abs(on - gap / 2) -
				0.012 * Math.abs(aside) -
				0.2 * Math.max(0, 3 - near);
			if (worth <= most) continue;
			most = worth;
			// (On toward the side with the more sun: it's in view the longer.)
			const way = left >= right ? 1 : -1;
			best = { x, y, z, dx: -f.z * way, dz: f.x * way };
		}
	}
	return best;
}
/** No nearer than this to the walls round the block (m, from the middle of it); and with both of them this high up, they're on a roof. */
const INSIDE = 27;
const UP_ON = 2;
