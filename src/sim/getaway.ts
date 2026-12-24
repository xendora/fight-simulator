import { GETAWAY, type GetawayWay } from "../content/getaway";
import * as maths from "../maths";
import type { Crowd, Person } from "./crowd";
import type { SimEvent } from "./events";
import type { FighterState } from "./fighter";
import type { Props } from "./props";
import type { Rng } from "./rng";
import { DT } from "./time";

/** A stretch of its way: from where, which way (a turn, as a fighter's facing), how long, and how much that turns a metre. */
interface Stretch {
	x: number;
	z: number;
	yaw: number;
	long: number;
	bend: number;
}

/** A place along it, and the way it goes there. */
interface Spot {
	x: number;
	z: number;
	yaw: number;
}

const turned = (a: number): number => maths.atan2(maths.sin(a), maths.cos(a));
const STILL = { x: 0, z: 0 };

/** The way from one corner to the next, each of them rounded off (see GETAWAY.corner). */
function rounded(from: readonly [number, number], corners: GetawayWay["way"]): Stretch[] {
	const all = [from, ...corners];
	const legs = corners.map(([x, z], i) => {
		const [ax, az] = all[i] as readonly [number, number];
		return { x: ax, z: az, yaw: maths.atan2(x - ax, z - az), long: maths.hypot(x - ax, z - az) };
	});
	const out: Stretch[] = [];
	// How much of this leg the corner before it has had.
	let had = 0;
	for (const [i, leg] of legs.entries()) {
		const next = legs[i + 1];
		const turn = next ? turned(next.yaw - leg.yaw) : 0;
		const half = maths.tan(Math.abs(turn) / 2);
		// (As wide as there's room for, where a leg's too short for all of it.)
		const cut = next ? Math.min(GETAWAY.corner.round * half, leg.long - had, next.long / 2) : 0;
		const s = maths.sin(leg.yaw);
		const c = maths.cos(leg.yaw);
		const straight = leg.long - had - cut;
		if (straight > 1e-6) out.push({ x: leg.x + s * had, z: leg.z + c * had, yaw: leg.yaw, long: straight, bend: 0 });
		if (cut > 1e-6) {
			const r = cut / half;
			const at = leg.long - cut;
			const long = r * Math.abs(turn);
			out.push({ x: leg.x + s * at, z: leg.z + c * at, yaw: leg.yaw, long, bend: turn / long });
		}
		had = cut;
	}
	return out;
}

/**
 * The parked car there's somebody in (see GETAWAY): sat there till they've had enough of the fight, then off through
 * the streets, and then wherever that ends. It's one of the street's own cars all the while, a body in the physics world
 * like the rest: driving it is saying how fast it goes, and which way, tick by tick; and once it has been stopped, by
 * whatever that was, it's nothing but a car. Whoever's in it is one of the street's people (`Person.mood` "drive").
 */
export class Getaway {
	/** `there`: it has got to where it was going, with them still in it. `stopped`: they're getting out. `empty`: they have. */
	phase: "parked" | "starting" | "going" | "there" | "stopped" | "empty" = "parked";
	/** How fast it's being driven (m/s), and how much it's turning a metre (for its wheels: to its left, more than 0). */
	speed = 0;
	bend = 0;
	/** The tick it pulled out. */
	left = 0;
	/** Which prop it is. */
	readonly car: number;
	private readonly way: readonly Stretch[];
	private readonly long: number;
	/** How far along that it is (metres). */
	private at = 0;
	/** Since when it's been doing what it's doing; how much more of the two of them whoever's in it will stand (ticks). */
	private since = 0;
	private nerve: number;
	/** How long it's been held up, and when it last sounded its horn. */
	private held = 0;
	private horn = -1;
	private readonly health: number;
	private readonly spot: Spot = { x: 0, z: 0, yaw: 0 };

	constructor(
		{ car, way }: GetawayWay,
		private readonly props: Props,
		private readonly crowd: Crowd,
		/** Whose car it is: their place in the crowd. */
		readonly driver: number,
		rng: Rng,
	) {
		this.car = car;
		this.nerve = rng.int(...GETAWAY.nerve);
		const { x, z } = props.position(car);
		this.way = rounded([x, z], way);
		this.long = this.way.reduce((sum, s) => sum + s.long, 0);
		this.health = props.health(car);
	}

	/** How far it has gone in all (metres), `alpha` of the way from the last tick to this one. */
	gone(alpha: number): number {
		return Math.max(0, this.at - this.speed * DT * (1 - alpha));
	}

	/** Under way, and fast enough to knock somebody down? */
	get hits(): boolean {
		return this.phase === "going" && this.speed >= GETAWAY.hits.from;
	}

	/**
	 * Somebody up on it as it goes, their feet there: how it takes them along (metres a second). Null: they aren't on it, or
	 * it isn't going anywhere.
	 */
	carries(pos: Readonly<{ x: number; y: number; z: number }>): { x: number; z: number } | null {
		if (this.phase !== "going") return null;
		const { props, car } = this;
		const at = props.position(car);
		const half = props.half(car);
		const yaw = props.yaw(car);
		const [s, c] = [maths.sin(yaw), maths.cos(yaw)];
		const [x, z] = [pos.x - at.x, pos.z - at.z];
		const up = pos.y - at.y - half.y;
		if (Math.abs(x * c - z * s) > half.x + 0.3 || Math.abs(x * s + z * c) > half.z + 0.3 || up < -0.3 || up > 0.3)
			return null;
		const v = props.velocity(car);
		const turn = props.spin(car).y;
		return { x: v.x + turn * z, z: v.z - turn * x };
	}

	/** With its engine running, and its lamps on? */
	get running(): boolean {
		return this.phase === "starting" || this.phase === "going";
	}

	/** Where it is on its way (or would be, so far along), and which way that goes. */
	private along(at: number, out: Spot): number {
		let left = at;
		for (const [i, s] of this.way.entries()) {
			if (left > s.long && i < this.way.length - 1) {
				left -= s.long;
				continue;
			}
			const d = Math.min(left, s.long);
			const yaw = s.yaw + s.bend * d;
			const straight = Math.abs(s.bend) < 1e-6;
			out.x = s.x + (straight ? maths.sin(s.yaw) * d : (maths.cos(s.yaw) - maths.cos(yaw)) / s.bend);
			out.z = s.z + (straight ? maths.cos(s.yaw) * d : (maths.sin(yaw) - maths.sin(s.yaw)) / s.bend);
			out.yaw = yaw;
			return s.bend;
		}
		return 0;
	}

	/** How fast it can be going here, to take the next corner as it should, and to stop where it ends (m/s). */
	private most(): number {
		const { speed, brakes, corner } = GETAWAY;
		let most = Math.min(speed, Math.sqrt(2 * brakes * Math.max(0, this.long - this.at)));
		let to = -this.at;
		for (const s of this.way) {
			// (A bend is a corner, as slow as it's tight; one it's past is no matter.)
			if (s.bend !== 0 && to + s.long > 0) {
				const tight = Math.min(1, Math.abs(s.bend) * corner.round);
				const here = speed + (corner.speed - speed) * tight;
				most = Math.min(most, Math.sqrt(here * here + 2 * brakes * Math.max(0, to)));
			}
			to += s.long;
		}
		return most;
	}

	/** Is there somebody in the road in front of it that they'd stop for? */
	private somebody(fighters: readonly Readonly<FighterState>[]): boolean {
		const { short, aside } = GETAWAY.stops;
		const ahead = short + (this.speed * this.speed) / (2 * GETAWAY.brakes);
		const { x, z } = this.props.position(this.car);
		const yaw = this.props.yaw(this.car);
		const half = this.props.half(this.car);
		const s = maths.sin(yaw);
		const c = maths.cos(yaw);
		const inFront = (px: number, pz: number, long: number): boolean => {
			const on = (px - x) * s + (pz - z) * c - half.z;
			const off = (px - x) * c - (pz - z) * s;
			return on > -0.3 && on < ahead + long && Math.abs(off) < half.x + aside + long;
		};
		for (const p of this.crowd.people)
			if (p.y < 1 && inTheRoad(p) && inFront(p.x, p.z, p.mood === "down" || p.mood === "dead" ? 0.6 : 0)) return true;
		// (Of the two of them, only one who's lying there.)
		for (const f of fighters)
			if (f.pos.y < 1 && (f.koed || f.action.kind === "knockdown") && inFront(f.pos.x, f.pos.z, 0.6)) return true;
		return false;
	}

	/** Is it no use to them any more: lifted, cut in two, wrecked, hit too hard, or not on its wheels? */
	private get done(): boolean {
		const { props, car } = this;
		if (!props.present(car) || props.heldBy(car) >= 0 || props.thrownBy(car) >= 0) return true;
		if (props.sliced(car) || props.broken(car) || props.health(car) <= this.health - GETAWAY.enough) return true;
		const { x, z } = props.lay(car);
		return 1 - 2 * (x * x + z * z) < 0.94;
	}

	/** It has come up against somebody, or been stopped some other way: it's only a car now, and they're getting out. */
	stop(tick: number, events: SimEvent[]): void {
		if (this.phase === "stopped" || this.phase === "empty") return;
		const { car, props } = this;
		if (this.phase === "going")
			events.push({ type: "getaway", tick, prop: car, how: "stops", point: props.position(car) });
		this.phase = "stopped";
		this.since = tick;
		this.speed = 0;
		this.bend = 0;
	}

	/** Each tick, before the physics has its say. */
	step(tick: number, fighters: readonly Readonly<FighterState>[], events: SimEvent[]): void {
		if (this.phase === "empty") return;
		const { props, car, crowd } = this;
		const p = crowd.people[this.driver] as Person;
		const point = props.position(car);
		if (this.phase === "stopped") {
			// (Out of it as it comes to rest, but not while it's up in somebody's hands or on its way through the air.)
			const down = props.present(car) && props.heldBy(car) < 0 && props.still(car, 1);
			if (tick - this.since < GETAWAY.out || (props.present(car) && !down && tick - this.since < 6 * GETAWAY.out)) {
				this.sit(p);
				return;
			}
			this.phase = "empty";
			crowd.getOut(this.driver, point, props.yaw(car), props.half(car).x);
			events.push({ type: "getaway", tick, prop: car, how: "out", point: { x: p.x, y: p.y, z: p.z } });
			return;
		}
		this.sit(p);
		if (this.done) {
			this.stop(tick, events);
			return;
		}
		if (this.phase === "parked") {
			const frightened = p.why !== null;
			p.why = null;
			if (tick < GETAWAY.waits) return;
			if (frightened) this.nerve -= GETAWAY.fright;
			if (fighters.some((f) => f.pos.y < 3 && props.distanceTo(car, f.pos) < GETAWAY.near)) this.nerve--;
			if (this.nerve > 0) return;
			this.phase = "starting";
			this.since = tick;
			events.push({ type: "getaway", tick, prop: car, how: "starts", point });
		} else if (this.phase === "starting") {
			if (tick - this.since < GETAWAY.starts) return;
			this.phase = "going";
			this.left = tick;
			events.push({ type: "getaway", tick, prop: car, how: "goes", point });
		} else if (this.phase === "going") this.drive(tick, fighters, events, point);
	}

	private drive(
		tick: number,
		fighters: readonly Readonly<FighterState>[],
		events: SimEvent[],
		point: Readonly<{ x: number; y: number; z: number }>,
	): void {
		const { props, car, spot } = this;
		this.along(this.at, spot);
		// Behind where it should be by now: something's holding it, and it's only pushing at that as it would pull away.
		const behind = maths.hypot(spot.x - point.x, spot.z - point.z) > 0.12;
		const v = props.velocity(car);
		if (behind) this.speed = Math.min(this.speed, maths.hypot(v.x, v.z));
		const waits = this.somebody(fighters);
		const most = waits ? 0 : this.most();
		this.speed += Math.max(-GETAWAY.brakes * DT, Math.min(GETAWAY.picksUp * DT, most - this.speed));
		if (waits || behind) {
			if (this.horn < 0 || tick - this.horn >= GETAWAY.horn) {
				this.horn = tick;
				events.push({ type: "getaway", tick, prop: car, how: "waits", point: { ...point } });
			}
			this.held++;
			if (this.held >= GETAWAY.held) {
				this.stop(tick, events);
				return;
			}
		} else this.held = Math.max(0, this.held - 1);
		if (!behind) this.at = Math.min(this.long, this.at + this.speed * DT);
		this.bend = this.along(this.at, spot);
		const pull = (d: number) => Math.max(-1, Math.min(1, d / DT / (this.speed + 1.5))) * (this.speed + 1.5);
		props.drive(car, pull(spot.x - point.x), pull(spot.z - point.z), turned(spot.yaw - props.yaw(car)) / DT);
		if (this.long - this.at < 0.02) {
			this.phase = "there";
			this.speed = 0;
			this.bend = 0;
			props.drive(car, 0, 0, 0);
			events.push({ type: "getaway", tick, prop: car, how: "there", point: { ...point } });
		}
	}

	/** Whoever's in it goes where it goes. */
	private sit(p: Person): void {
		const { x, y, z } = this.props.position(this.car);
		const v = this.phase === "going" ? this.props.velocity(this.car) : STILL;
		p.vx = v.x;
		p.vz = v.z;
		p.x = x;
		p.y = Math.max(0, y - this.props.half(this.car).y);
		p.z = z;
		p.heading = this.props.yaw(this.car);
	}
}

/** Somebody in the street who's in the way of a car: not in the air, at a window, in somebody's hands or in the car itself. */
function inTheRoad(p: Readonly<Person>): boolean {
	const { mood } = p;
	return !p.haunt && mood !== "fly" && mood !== "held" && mood !== "peep" && mood !== "away" && mood !== "drive";
}
