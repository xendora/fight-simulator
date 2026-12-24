import { alongFlight, type Flight, upWay } from "../content/stairs";
import type { Destruction } from "../sim/destruction";
import type { FighterState } from "../sim/fighter";
import type { Vec3 } from "../sim/vec";
import { clamp, ease, lerp, type Sight } from "./framing";

/**
 * The view from behind a fighter (`FightCamera`), while they're on a flight of stairs. The way up is no wider than a
 * door, with the next flight close over it, and whoever runs up it is through the floor in half a second. Followed as
 * they are across a room, it was squeezed in against their own back there, or was left in the room they'd come from.
 *
 * So it has two places for it, both off the open side of the flight and a little behind them: in the room below, till
 * the edge of the floor they go up through comes between; and in the room above, looking down over that edge at them. It
 * goes from the one to the other by a cut, the same way round, as there is no other way through a floor but the one
 * they're on.
 */
export const STAIR_VIEW = {
	/** It's this once they're so far up from the foot of a flight, or down from the head of it; and till they're this near to either (metres). */
	on: 0.5,
	off: 0.28,
	/** Its fighter, up from their feet (standard body, metres): what it looks at, and what else it has to see of them. */
	chest: 1.25,
	head: 1.7,
	hips: 0.75,
	/** How far out from the middle of the flight it would be, and the least that's any use (metres). */
	far: 2.9,
	near: 1.2,
	/** ...and how far behind them along it, for each metre out: the way they're going, or away from an opponent who's by them. */
	behind: [0.8, 0.4, 0],
	/** How high its eye is over the floor it's on; it rises with them by this share of the way, no nearer than `gap` to a ceiling. */
	low: 1.75,
	rises: 0.3,
	high: 1.95,
	gap: 0.35,
	/** What it sees over the edge of the floor above clears it by this. */
	edge: 0.25,
	/** From this near either end of it, it would rather be on that floor (metres). */
	ends: 0.9,
	/** An opponent this near is in the picture too, so much of the way to them (metres, share). */
	both: 3.5,
	share: 0.35,
	/** It goes to where it should be at this (1/s), and looks there at this; and round behind them as they turn at this. */
	goes: 9,
	looks: 12,
	turns: 5,
	/** Seconds the one place has to be no good before it's the other. */
	sure: 0.05,
	/** How wide it sees (degrees, top to bottom). */
	fov: 66,
} as const;

/** The flight of stairs a fighter is on, if they are, and it's all there: well up from the foot of it and down from the head (or, already `on` it, not off it yet). */
export function flightUnder(
	f: Readonly<FighterState>,
	destruction: Readonly<Destruction> | null,
	on: boolean,
): Flight | null {
	const flight = destruction?.flightBy(f.pos.x, f.pos.y, f.pos.z, 0);
	if (!flight || !destruction?.canClimb(flight)) return null;
	const least = on ? STAIR_VIEW.off : STAIR_VIEW.on;
	return Math.min(f.pos.y - flight.foot.y, flight.head.y - f.pos.y) > least ? flight : null;
}

export class StairView {
	/** Is it to be had? */
	on = false;
	/** Where it's taken from, and what it looks at. */
	readonly eye: Vec3 = { x: 0, y: 0, z: 0 };
	readonly look: Vec3 = { x: 0, y: 0, z: 0 };
	/** Did it go somewhere else at once, this frame? */
	cut = false;
	/** From the room above? */
	private high = false;
	/** Seconds the place it has has been no good. */
	private poor = 0;
	/** Which way along the flight is ahead of them: up it 1, down it -1. */
	private ahead = 0;
	private readonly place: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly other: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly was: Vec3 = { x: 0, y: 0, z: 0 };

	stop(): void {
		this.on = false;
		this.cut = false;
	}

	/**
	 * A frame of it. `flight` is the one its fighter (`a`: their feet) is on, `b` the opponent, and `from` where the
	 * picture was taken from a frame ago.
	 */
	update(flight: Flight | null, a: Vec3, b: Vec3, from: Readonly<Vec3>, sight: Sight | null, dt: number): void {
		const c = STAIR_VIEW;
		const begins = !this.on;
		this.on = flight !== null && sight !== null;
		this.cut = false;
		if (!flight || !sight) return;
		const [ux, uz] = upWay(flight.up);
		const chest = this.at(a, c.chest);
		// Behind them: as they go along it, or from the opponent, if that's who they're there with.
		const apart = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
		const along = (p: Readonly<Vec3>, q: Readonly<Vec3>) => (p.x - q.x) * ux + (p.z - q.z) * uz;
		const speed = dt > 0 && !begins ? along(a, this.was) / dt : 0;
		const to = apart < c.both ? along(b, a) : Math.abs(speed) > 0.5 ? speed : this.ahead;
		const ahead = clamp(to * 2, -1, 1);
		if (begins) this.ahead = ahead;
		else this.ahead += (ahead - this.ahead) * ease(c.turns, dt);
		Object.assign(this.was, a);
		// The place it has, or the other.
		if (begins) {
			this.high = from.y > flight.head.y + 0.3;
			this.poor = c.sure;
		}
		const end = a.y - flight.foot.y < c.ends ? -1 : flight.head.y - a.y < c.ends ? 1 : 0;
		const good = this.stand(this.place, this.high, flight, a, chest, sight);
		this.poor = good ? 0 : this.poor + dt;
		const rather = end !== 0 && end > 0 !== this.high;
		let moved = false;
		if ((!good && this.poor >= c.sure) || rather) {
			if (this.stand(this.other, !this.high, flight, a, chest, sight)) {
				this.high = !this.high;
				this.poor = 0;
				Object.assign(this.place, this.other);
				moved = true;
			}
		}
		// (It goes there if there's nothing in the way, and if there is, it's a cut.)
		const eye = this.eye;
		if (begins) Object.assign(eye, from);
		const k = ease(c.goes, dt);
		eye.x += (this.place.x - eye.x) * k;
		eye.y += (this.place.y - eye.y) * k;
		eye.z += (this.place.z - eye.z) * k;
		this.cut = moved || sight(chest, eye) < 1 || sight(eye, this.place) < 1;
		if (this.cut) Object.assign(eye, this.place);
		// At them, and at whoever's there with them.
		const share = apart < c.both && sight(eye, this.at(b, c.chest)) >= 1 ? c.share : 0;
		const look = this.look;
		const l = begins ? 1 : ease(c.looks, dt);
		look.x += (lerp(chest.x, b.x, share) - look.x) * l;
		look.y += (lerp(chest.y, b.y + c.chest, share) - look.y) * l;
		look.z += (lerp(chest.z, b.z, share) - look.z) * l;
	}

	private at(p: Readonly<Vec3>, up: number): Vec3 {
		return { x: p.x, y: p.y + up, z: p.z };
	}

	/**
	 * Where it would stand in the room below them, or above: into `out`. Is it any good: far enough off to see them
	 * by, with their head and more in sight?
	 */
	private stand(
		out: Vec3,
		high: boolean,
		flight: Readonly<Flight>,
		a: Readonly<Vec3>,
		chest: Readonly<Vec3>,
		sight: Sight,
	): boolean {
		const c = STAIR_VIEW;
		const [ux, uz] = upWay(flight.up);
		const [ox, oz] = upWay(flight.off);
		const me = alongFlight(flight, a.x, a.z);
		const up = a.y - flight.foot.y;
		let y = Math.min(flight.foot.y + c.low + up * c.rises, flight.lid - c.gap);
		let far: number = c.far;
		if (high) {
			y = flight.head.y + c.high;
			// As far out as still sees them, from their hips up, over the edge of the floor.
			const down = a.y + c.hips - flight.head.y;
			if (down < c.edge) far = Math.min(far, ((flight.wide / 2) * (c.high - down)) / (c.edge - down));
			far = Math.max(far, flight.wide / 2 + c.gap);
		}
		const head = this.at(a, c.head);
		const hips = this.at(a, c.hips);
		let best = 0;
		for (const behind of c.behind) {
			const along = me.along - this.ahead * behind * far;
			const to = {
				x: flight.foot.x + ux * along + ox * far,
				y,
				z: flight.foot.z + uz * along + oz * far,
			};
			const off = Math.hypot(to.x - chest.x, to.y - chest.y, to.z - chest.z);
			const clear = sight(chest, to);
			const room = clear >= 1 ? off : Math.max(0, off * clear - c.gap);
			const k = room / Math.max(off, 1e-6);
			to.x = lerp(chest.x, to.x, k);
			to.y = lerp(chest.y, to.y, k);
			to.z = lerp(chest.z, to.z, k);
			// (Along the flight it's no use: that's right behind the edge of the steps.)
			const seen = (sight(to, head) >= 1 ? 1 : 0) + (sight(to, hips) >= 1 ? 0.5 : 0);
			const worth = room < c.near ? 0.01 * room : seen + 0.1 * Math.min(room, c.far) + 0.05 * behind;
			if (worth <= best) continue;
			best = worth;
			Object.assign(out, to);
		}
		return best > 1;
	}

	/** Which way the picture's taken from: round from its fighter (a turn, as `FightCamera.yaw` is). */
	round(a: Readonly<Vec3>): number {
		return Math.atan2(this.eye.x - a.x, this.eye.z - a.z);
	}
}
