import { type CityDef, SMASH } from "../content/city";
import { alongFlight, type Flight, feetOn, runOf, upWay } from "../content/stairs";
import { KERB, type Underfoot } from "./kerbs";

/**
 * Stairs, as the feet on them find them. The simulation has whoever's on a
 * flight on a slope, from the edge of one step to the edge of the next (see
 * content/stairs.ts), and up on the side of that, as they're round
 * underneath. That's well over the steps as they're drawn. So they're drawn
 * lower, at about how high the steps are under them, rising smoothly; and
 * each foot is on a tread, or on its way to one: for the gait, a flight is
 * what a kerb is, with more edges to it (`Underfoot`).
 */
export const TREADS = {
	/** The character controller keeps bodies this far off what they're on; drawn, they're lower by as much (m). */
	skin: 0.02,
	/**
	 * Off the open side of a flight, they're over onto the floor there by this far out past the edge of it, from as far
	 * inside it (m); and jumping off it, or falling, it has less to do with them, till this far over it or under (m).
	 */
	edge: 0.3,
	over: 0.8,
	under: 0.4,
	/** How quickly a foot's picked up over the next step (m/s), and how long before it's there (s). */
	rises: 12,
	soon: 0.015,
	/**
	 * They're drawn this far under where the treads are under them, on average (m), going up or down it: their knees bent,
	 * so that the leg behind still reaches the step it's on.
	 */
	low: 0.06,
	/**
	 * A foot's on a step from this far ahead of its ankle, or at the least from here, which is the ball of it; and its toes
	 * are this far from the face of the next one up (standard body, m).
	 */
	middle: 0.02,
	ball: 0.11,
	shin: 0.07,
} as const;

const smooth = (t: number) => {
	const c = Math.max(0, Math.min(1, t));
	return c * c * (3 - 2 * c);
};

/** Along the flight first, and then out to the side of it. */
const WAYS = [
	[-1, 0],
	[1, 0],
	[0, -1],
	[0, 1],
] as const;

/** One flight, as it's drawn: heights are the world's. */
export class Treads implements Underfoot {
	readonly rises = TREADS.rises;
	readonly soon = TREADS.soon;
	private readonly run: number;
	/** How high whoever's on the floor is drawn at the foot of it, and at the head. (As they are on any floor: a skin's thickness in.) */
	private readonly from: number;
	private readonly to: number;

	constructor(readonly flight: Readonly<Flight>) {
		this.run = runOf(flight);
		this.from = flight.foot.y - (flight.storey > 0 ? TREADS.skin : 0);
		this.to = flight.head.y - TREADS.skin;
	}

	/** Which tread is there, along the flight: 0 is the floor it goes up from, and the last is the floor it goes up to. */
	private treadAt(along: number): number {
		return Math.max(0, Math.min(this.flight.steps, Math.floor(along / this.flight.tread + 1e-6) + 1));
	}

	private height(tread: number): number {
		const { foot, rise, steps } = this.flight;
		return tread <= 0 ? this.from : tread >= steps ? this.to : foot.y + tread * rise;
	}

	/** Out past the open side of it, the floor that's there: the one it goes up to by the top couple of steps, and otherwise the one it goes up from. */
	private beyond(along: number): number {
		return this.flight.steps - this.treadAt(along) < 2.5 ? this.to : this.from;
	}

	/** That steep all the way up, but for the first step of it and the last. */
	climb(x: number, z: number, wayX: number, wayZ: number): number {
		const { tread, rise, wide, up } = this.flight;
		const { along, out } = alongFlight(this.flight, x, z);
		if (Math.abs(out) > wide / 2) return 0;
		const [ux, uz] = upWay(up);
		const on = smooth(along / tread + 1) * smooth((this.run - along) / tread);
		return (rise / tread) * (ux * wayX + uz * wayZ) * on;
	}

	/** Two steps of theirs, and each of them up as many of the flight's as there are to that. */
	steps(stride: number): number {
		const two = 2 * this.flight.tread;
		return two * Math.max(1, Math.round(stride / two));
	}

	at(x: number, z: number): number {
		const { along, out } = alongFlight(this.flight, x, z);
		return out > this.flight.wide / 2 ? this.beyond(along) : this.height(this.treadAt(along));
	}

	nearAt(x: number, z: number): boolean {
		const { along, out } = alongFlight(this.flight, x, z);
		const reach = KERB.glide;
		return along > -reach && along < this.run + reach && out < this.flight.wide / 2 + reach;
	}

	/** For somebody's middle: as high as each tread by the middle of it, and a slope from the one to the next. */
	glide(x: number, z: number): number {
		const { tread, rise, wide } = this.flight;
		const { run, from, to } = this;
		const { along, out } = alongFlight(this.flight, x, z);
		// (Up to the landing by the end of it.)
		const last = (rise / 2) * smooth((along - run + 2 * tread) / (2 * tread));
		const on = Math.max(from, Math.min(to, this.flight.foot.y + (along / tread + 0.5) * rise + last));
		const low = TREADS.low * smooth((on - from) / rise) * smooth((to - on) / rise);
		const off = smooth((out - wide / 2 + TREADS.edge) / (2 * TREADS.edge));
		return off > 0 ? on - low + (this.beyond(along) - on + low) * off : on - low;
	}

	underFoot(x: number, z: number, yaw: number, scale: number, round = 0): number {
		const s = Math.sin(yaw) * scale;
		const c = Math.cos(yaw) * scale;
		const { along, side } = KERB.foot;
		let top = Number.NEGATIVE_INFINITY;
		for (const [i, a] of along.entries()) {
			const l = a + (i - 1) * round;
			for (const n of [-1, 0, 1]) {
				const b = n * (side + round);
				top = Math.max(top, this.at(x + s * l + c * b, z + c * l - s * b));
			}
		}
		return top;
	}

	/**
	 * Whether a foot there is on one tread: the ball of it, and with room for the shin over it to lean out past its toes.
	 * (Its heel may be out over the step below: `from` is how far back toward it the foot's to be on this one.)
	 */
	firm(x: number, z: number, yaw: number, scale: number, level?: number, from: number = TREADS.ball): boolean {
		const top = this.underFoot(x, z, yaw, scale);
		if (level !== undefined && Math.abs(top - level) > 1e-3) return false;
		const s = Math.sin(yaw) * scale;
		const c = Math.cos(yaw) * scale;
		const over = (l: number) => this.at(x + s * l, z + c * l) - top;
		return over(TREADS.ball) > -1e-3 && over(from) > -1e-3 && over(KERB.foot.along[2] + TREADS.shin) < 1e-3;
	}

	/** The tread there, the next one up and the next one down; the one it's on its way to first, if that's one of them. */
	choices(x: number, z: number, own: number): readonly number[] {
		const { along, out } = alongFlight(this.flight, x, z);
		const n = this.treadAt(along);
		const all = [n, n + 1, n - 1].filter((k) => k >= 0 && k <= this.flight.steps).map((k) => this.height(k));
		if (out > this.flight.wide / 2 - TREADS.edge) all.push(this.beyond(along));
		const was = all.findIndex((h) => Math.abs(h - own) < 1e-3);
		return was > 0 ? [all[was] as number, ...all.filter((_, k) => k !== was)] : all;
	}

	/** How far to move a foot along the flight (or in off the side of it) for it to be on that tread: well on, if it can be. */
	beside(
		x: number,
		z: number,
		yaw: number,
		scale: number,
		level: number,
		reaches: (dx: number, dz: number) => boolean,
		out: { x: number; z: number },
	): boolean {
		const [ux, uz] = upWay(this.flight.up);
		const [ox, oz] = upWay(this.flight.off);
		for (const from of [TREADS.middle, TREADS.ball]) {
			for (let far = 0; far <= KERB.foot.most; far += 0.03) {
				for (const [u, o] of WAYS) {
					out.x = (ux * u + ox * o) * far * scale;
					out.z = (uz * u + oz * o) * far * scale;
					if (this.firm(x + out.x, z + out.z, yaw, scale, level, from) && reaches(out.x, out.z)) return true;
					if (far === 0) break;
				}
			}
		}
		return false;
	}

	/**
	 * Somebody whose feet the simulation has at `y` there, `radius` round: how much lower they're drawn, and how high that
	 * has the floor under them. Null if they aren't on it, nor just over it.
	 */
	under(x: number, y: number, z: number, radius: number): On | null {
		const { flight, run } = this;
		const { skin, edge, over, under } = TREADS;
		const { along, out } = alongFlight(flight, x, z);
		if (along < -KERB.glide || along > run || out > flight.wide / 2 + edge || out < -flight.wide / 2) return null;
		const { treads } = this;
		// (Out past the end of it, or the side, they're on the floor there.)
		const floor = (along < 0 || out < flight.wide / 2 ? this.from : this.beyond(along)) + skin;
		const on = Math.max(floor, feetOn(flight, along, out, radius, skin, SMASH.inset)?.up ?? floor);
		if (y < on - under || y > on + over) return null;
		const share = 1 - (y > on ? smooth((y - on) / over) : smooth((on - y) / under));
		treads.down = (this.glide(x, z) - (on - skin)) * share;
		treads.level = on - skin + treads.down;
		return treads;
	}
	private readonly treads: On = { treads: this, down: 0, level: 0 };
}

/** Somebody on a flight of stairs. */
interface On {
	treads: Treads;
	down: number;
	level: number;
}

/** All the flights of a city. */
export class Flights {
	private readonly all: Treads[] = [];

	constructor(city: CityDef) {
		for (const s of city.structures) for (const f of s.inside?.flights ?? []) this.all.push(new Treads(f));
	}

	/** Whichever of them somebody's on, or just over: how they're drawn on it. */
	under(x: number, y: number, z: number, radius: number): On | null {
		for (const treads of this.all) {
			const on = treads.under(x, y, z, radius);
			if (on) return on;
		}
		return null;
	}
}
