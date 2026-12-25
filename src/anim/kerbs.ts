import type { CityDef } from "../content/city";
import type { V } from "./ik";
import { keptArrays, type PutBack } from "./kept";
import { type GroundRect, PAVING, type Paving, pavements, type Stone } from "./paving";

/**
 * The street's kerbs. The pavements and the plaza lie where the simulation's
 * floor is; the road between them is drawn a kerb's height lower, with the
 * kerb stones' faces down to it. Only to look at, as a crater is: to the
 * simulation it's all one flat floor, and whatever is drawn on the ground is
 * set down onto it as it lies (`Terrain`, which is given one of these).
 *
 * How low the ground lies at a point can be asked in a few ways, since not
 * everything goes over a kerb alike: a foot, a stain or a pebble is on the
 * one or the other (`at`), somebody walking over it goes down it as smoothly
 * as they walk (`glide`), something hard is on its edge till it's all but
 * clear of it (`lead`), a round thing rolls off it (`under`), and a big one
 * lies across it, leaning (`lie`).
 */
export const KERB = {
	/** How much lower the road is than what's beside it (m). */
	down: 0.08,
	/** Anybody crossing it comes down over so much ground either side of its edge (m), while their feet find it. */
	glide: 0.6,
	/** Something hard is down on the road within so much of the edge (m). */
	lead: 0.06,
	/** Higher than this off the ground, a thing goes over a kerb as smoothly as anybody (m): it isn't on it. */
	clear: 0.5,
	/** How quickly a foot's picked up over one (m/s), and how long before it's there, where it's the pose that has it (s). */
	rises: 3,
	soon: 0.045,
	/** Something half as long as the first of these (m) is a car: upright, it's on its wheels, so much of the way out along it. */
	wheels: { from: 1.5, at: 0.65 },
	/**
	 * A foot on the ground, as the ground sees it (standard body, m): from its heel to its toes, by its ankle, and as far
	 * out to each side as nothing else may be. It comes down on the road clear of any kerb by so much more, to have room to
	 * be picked up over it; or if there's no more of it than that on a pavement, with its ankle this far in on that and the
	 * ball of it on it, too. And to do so it's put down no further than so much from where it was going.
	 */
	foot: { along: [-0.085, 0.045, 0.175], side: 0.088, clear: 0.04, on: 0.03, ball: 0.14, most: 0.26 },
} as const;

/** What stands a kerb over the road: every pavement, and the plaza. */
export function raisedGround(city: CityDef): GroundRect[] {
	const p = PAVING.plazaHalf;
	return [...pavements(city), { x0: -p, z0: -p, x1: p, z1: p }];
}

/** How far off the ground a thing is, so big and lying so, by its underside: 0 on it, to 1 where it's clear of any kerb. */
export function offGround(at: Readonly<V>, half: Readonly<V>, q: Readonly<V & { w: number }>): number {
	const { x, y, z, w } = q;
	const under =
		Math.abs(2 * (x * y + z * w)) * half.x +
		Math.abs(1 - 2 * (x * x + z * z)) * half.y +
		Math.abs(2 * (y * z - x * w)) * half.z;
	return Math.max(0, Math.min(1, (at.y - under) / KERB.clear));
}

/** Up on a pavement, or down on the road (`Levels.choices`). */
const UP_FIRST: readonly number[] = [0, -KERB.down];
const DOWN_FIRST: readonly number[] = [-KERB.down, 0];

/** The ways a foot's moved to come down clear of a kerb: straight off it, or on. */
const WAYS = [
	[1, 0],
	[-1, 0],
	[0, 1],
	[0, -1],
] as const;

const smooth = (t: number) => {
	const c = Math.max(0, Math.min(1, t));
	return c * c * (3 - 2 * c);
};

/** How something lies that's across a kerb: so far down (m), and leant over: up by so much for each metre along x, and along z. */
export interface Lean {
	down: number;
	x: number;
	z: number;
}

type Way = readonly [number, number, number];

/**
 * What's underfoot as somebody's own feet find it, where it isn't all on one level: a street with its kerbs (`Levels`),
 * or a flight of stairs (treads.ts). How high it is anywhere is against the same nought as how high it has the body
 * (`Place.level`).
 */
export interface Underfoot {
	/** How quickly a foot's picked up over an edge of it (m/s), and how long before it's there (s). */
	readonly rises: number;
	readonly soon: number;
	/** Stairs: how steep they are there, that way (a unit long): so much up for each metre. */
	climb?(x: number, z: number, wayX: number, wayZ: number): number;
	/** ...and a stride about this long, in whole steps (m). */
	steps?(stride: number): number;
	/** How high it is at a point, and under somebody's middle on their way over an edge. */
	at(x: number, z: number): number;
	glide(x: number, z: number): number;
	/** Whether there's an edge within a step of a point. */
	nearAt(x: number, z: number): boolean;
	/** The highest it is under a foot whose ankle's here, pointing this way, so big, or no further from it than `round`. */
	underFoot(x: number, z: number, yaw: number, scale: number, round?: number): number;
	/** Whether a foot there is all on the one level or another (or on the one that's asked for), not across an edge. */
	firm(x: number, z: number, yaw: number, scale: number, level?: number): boolean;
	/** Which levels a foot that's to come down there might be put on: the one it's on its way to (`own`) first. */
	choices(x: number, z: number, own: number): readonly number[];
	/**
	 * How far to move a foot that's to come down there for it to be firm on this level: as little as will do, and to
	 * somewhere it `reaches`. Says whether there's anywhere.
	 */
	beside(
		x: number,
		z: number,
		yaw: number,
		scale: number,
		level: number,
		reaches: (dx: number, dz: number) => boolean,
		out: { x: number; z: number },
	): boolean;
}

/** How low the ground was laid, square by square of the terrain's grid. */
export class Levels implements Underfoot {
	readonly rises = KERB.rises;
	readonly soon = KERB.soon;
	/** Squares along a side. */
	readonly n: number;
	/**
	 * How low the ground itself is at each point of the grid (rows along z, as the terrain's are): the road's level
	 * wherever there's road beside it. So the last square of a pavement slopes down to the road, under its kerb stones.
	 */
	readonly base: Float32Array;
	/** Which squares are pavement or plaza. */
	private readonly high: Uint8Array;
	/** Which have an edge near enough for anybody on them to be on their way over it. */
	private readonly near: Uint8Array;
	/** Which have lost the kerb stone that was on them: what's left is the ground under it, sloping down to the road. */
	private readonly bank: Uint8Array;
	private banks = 0;

	constructor(
		readonly half: number,
		raised: readonly GroundRect[],
		readonly cell: number = PAVING.kerb.width,
	) {
		const n = Math.round((half * 2) / cell);
		this.n = n;
		this.high = new Uint8Array(n * n);
		this.near = new Uint8Array(n * n);
		this.bank = new Uint8Array(n * n);
		this.base = new Float32Array((n + 1) * (n + 1));
		const middle = (i: number) => -half + (i + 0.5) * cell;
		for (let j = 0; j < n; j++) {
			for (let i = 0; i < n; i++) {
				const [x, z] = [middle(i), middle(j)];
				if (raised.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1)) this.high[j * n + i] = 1;
			}
		}
		const reach = Math.ceil(KERB.glide / cell - 1e-6);
		for (let j = 0; j < n; j++) {
			for (let i = 0; i < n; i++) {
				const own = this.isHigh(i, j);
				let edge = false;
				for (let b = -reach; b <= reach && !edge; b++)
					for (let a = -reach; a <= reach && !edge; a++) edge = this.isHigh(i + a, j + b) !== own;
				if (edge) this.near[j * n + i] = 1;
			}
		}
		for (let j = 0; j <= n; j++) {
			for (let i = 0; i <= n; i++) {
				const all = this.isHigh(i - 1, j - 1) && this.isHigh(i, j - 1) && this.isHigh(i - 1, j) && this.isHigh(i, j);
				if (!all) this.base[j * (n + 1) + i] = -KERB.down;
			}
		}
	}

	/** Whether a square is pavement or plaza (past the edge of the grid: as the nearest in it is). */
	isHigh(i: number, j: number): boolean {
		const last = this.n - 1;
		return this.high[Math.max(0, Math.min(last, j)) * this.n + Math.max(0, Math.min(last, i))] === 1;
	}

	/** The square a point is in (-1: off the grid). */
	private squareAt(x: number, z: number): number {
		const i = Math.floor((x + this.half) / this.cell);
		const j = Math.floor((z + this.half) / this.cell);
		return i < 0 || j < 0 || i >= this.n || j >= this.n ? -1 : j * this.n + i;
	}

	/** Whether a point is on a pavement or the plaza. */
	highAt(x: number, z: number): boolean {
		const k = this.squareAt(x, z);
		return k >= 0 && this.high[k] === 1;
	}

	/** Whether there's a kerb within a step of a point, on it or beside it. */
	nearAt(x: number, z: number): boolean {
		const k = this.squareAt(x, z);
		return k >= 0 && this.near[k] === 1;
	}

	/** Whether a point is where a kerb stone was, and isn't now. */
	bankAt(x: number, z: number): boolean {
		const k = this.squareAt(x, z);
		return k >= 0 && this.bank[k] === 1;
	}

	/** How high the ground was laid at a point, as it's drawn: 0 up on a pavement, the road's level on the road. */
	at(x: number, z: number): number {
		const k = this.squareAt(x, z);
		if (k < 0) return 0;
		if (this.high[k] === 0) return -KERB.down;
		if (this.bank[k] === 0) return 0;
		// (The slope the kerb stone lay on.)
		const { n, cell, half, base } = this;
		const [i, j] = [k % n, Math.floor(k / n)];
		const [tx, tz] = [(x + half) / cell - i, (z + half) / cell - j];
		const p = j * (n + 1) + i;
		const [a, b] = [base[p] as number, base[p + 1] as number];
		const [c, d] = [base[p + n + 1] as number, base[p + n + 2] as number];
		return a + (b - a) * tx + (c - a) * tz + (a - b - c + d) * tx * tz;
	}

	/** And for somebody's middle, going over: down a kerb (or up it) by how much of the ground about them is which. */
	glide(x: number, z: number): number {
		const k = this.squareAt(x, z);
		if (k < 0) return 0;
		if (this.near[k] === 0) return this.high[k] === 0 ? -KERB.down : 0;
		const g = KERB.glide;
		const { cell, half } = this;
		const from = (v: number) => Math.floor((v - g + half) / cell);
		const to = (v: number) => Math.floor((v + g + half) / cell);
		const part = (v: number, i: number) =>
			Math.max(0, Math.min(v + g, -half + (i + 1) * cell) - Math.max(v - g, -half + i * cell));
		let share = 0;
		for (let j = from(z); j <= to(z); j++) {
			const deep = part(z, j);
			for (let i = from(x); i <= to(x); i++) if (this.isHigh(i, j)) share += part(x, i) * deep;
		}
		return -KERB.down * (1 - smooth(share / (4 * g * g)));
	}

	/** And for something hard: on the pavement till it's clear of the kerb, then down onto the road in no distance. */
	lead(x: number, z: number): number {
		const k = this.squareAt(x, z);
		if (k < 0 || this.high[k] === 1 || this.near[k] === 0) return this.at(x, z);
		return -KERB.down * smooth(this.toKerb(x, z) / KERB.lead);
	}

	/** And for something hard whose underside is so far off the ground: well up in the air, it goes over as anybody does. */
	hard(x: number, z: number, y: number): number {
		const k = this.squareAt(x, z);
		if (k < 0 || this.near[k] === 0) return this.at(x, z);
		const up = Math.max(0, Math.min(1, y / KERB.clear));
		const on = up < 1 ? this.lead(x, z) : 0;
		return up > 0 ? on + (this.glide(x, z) - on) * up : on;
	}

	/**
	 * And for something that has a size: its middle at `at`, half so big each way (`half`) and lying so (`q`). With its
	 * middle out over the road and a side of it on the pavement it leans on the kerb's edge; with its middle on the pavement
	 * it lies there, sticking out over the road. A car's on its wheels, each of them on the one or the other. (`held`: how
	 * low the ground has whoever has it in their hands, which is what it goes by when it's well up in them.)
	 */
	lie(at: Readonly<V>, half: Readonly<V>, q: Readonly<V & { w: number }>, held?: number): Readonly<Lean> {
		const { x, y, z, w } = q;
		// Its own three ways, each half as long as it is that way. It lies on the end of the one that's most upright.
		const ways = [
			[(1 - 2 * (y * y + z * z)) * half.x, 2 * (x * y + z * w) * half.x, 2 * (x * z - y * w) * half.x],
			[2 * (x * y - z * w) * half.y, (1 - 2 * (x * x + z * z)) * half.y, 2 * (y * z + x * w) * half.y],
			[2 * (x * z + y * w) * half.z, 2 * (y * z - x * w) * half.z, (1 - 2 * (x * x + y * y)) * half.z],
		] as const;
		const rise = (k: number) => Math.abs((ways[k] as (typeof ways)[0])[1]);
		const steep = (k: number) => rise(k) / Math.max(1e-6, k === 0 ? half.x : k === 1 ? half.y : half.z);
		const most = steep(0) > steep(1) ? (steep(0) > steep(2) ? 0 : 2) : steep(1) > steep(2) ? 1 : 2;
		const [n, u, v] = [ways[most], ways[(most + 1) % 3], ways[(most + 2) % 3]] as [Way, Way, Way];
		const up = offGround(at, half, q);
		const { lean } = this;
		lean.x = lean.z = lean.down = 0;
		if (up < 1) {
			const s = n[1] > 0 ? -1 : 1;
			const [mx, mz] = [at.x + s * n[0], at.z + s * n[2]];
			if (most === 1 && half.z > KERB.wheels.from) this.onWheels(mx, mz, u, v);
			else this.onEdge(mx, mz, u, v, rise(most));
			lean.x *= 1 - up;
			lean.z *= 1 - up;
			lean.down *= 1 - up;
		}
		if (up > 0) lean.down += (held ?? this.glide(at.x, at.z)) * up;
		return lean;
	}
	private readonly lean: Lean = { down: 0, x: 0, z: 0 };

	/** The middle of its underside there, that going out so far each of its two ways (`u`, `v`), and it so high over that: `lean`. */
	private onEdge(x: number, z: number, u: Way, v: Way, high: number): void {
		const { lean } = this;
		const k = this.squareAt(x, z);
		const D = KERB.down;
		lean.down = k < 0 || this.high[k] === 1 ? this.at(x, z) : -D;
		if (lean.down > -D) return;
		const [uu, vv] = [Math.hypot(u[0], u[2]), Math.hypot(v[0], v[2])];
		const far = this.toKerb(x, z, uu + vv + KERB.lead);
		if (far > uu + vv + KERB.lead) return;
		const [ex, ez] = [this.edge.x, this.edge.z];
		// Is any of it on the pavement, or all but: a corner of it, or a corner of the pavement's under its side?
		let on = 0;
		for (const i of [-1, 1])
			for (const j of [-1, 1]) on = Math.max(on, 1 + this.lead(x + i * u[0] + j * v[0], z + i * u[2] + j * v[2]) / D);
		const past = (w: Way, l: number) => Math.max(0, Math.abs(ex * w[0] + ez * w[2]) / Math.max(1e-6, l) - l);
		on = Math.max(on, 1 - smooth(Math.hypot(past(u, uu), past(v, vv)) / KERB.lead));
		if (on <= 0) return;
		// Then it's tipped over the edge as far as lets its far side down onto the road. (Going out past the edge, it's in the
		// balance for a moment first; and something tall doesn't lean as far as that.)
		const [dx, dz] = [ex / Math.max(1e-6, far), ez / Math.max(1e-6, far)];
		const out = Math.abs(u[0] * dx + u[2] * dz) + Math.abs(v[0] * dx + v[2] * dz);
		let tip = 0;
		for (let n = 0; n < 3; n++) tip = Math.min(D / Math.max(0.01, far + out - high * tip), D / Math.max(high, 0.01));
		tip *= smooth(far / KERB.lead) * on;
		lean.x = dx * tip;
		lean.z = dz * tip;
		// (It's turned about its own middle, so high over its underside: what's under that goes in under it as it leans.)
		const sinks = high * (Math.sqrt(1 + tip * tip) - 1);
		const onKerb = sinks - far * tip;
		const onRoad = sinks - D + (out - high * tip) * tip;
		lean.down = Math.max(-D, onRoad + (onKerb - onRoad) * on);
	}

	/** And a car's: flat on all four of its wheels, as near as can be, and none of them in the ground. */
	private onWheels(x: number, z: number, u: Way, v: Way): void {
		const { lean, corners } = this;
		// (Its own z is `u`: the way it goes.)
		const w = KERB.wheels.at;
		let [mean, a, b] = [0, 0, 0];
		for (let k = 0; k < 4; k++) {
			const [i, j] = [k & 1 ? 1 : -1, k & 2 ? 1 : -1];
			const l = this.lead(x + i * w * u[0] + j * v[0], z + i * w * u[2] + j * v[2]);
			corners[k] = l;
			mean += l / 4;
			a += (i * l) / 4;
			b += (j * l) / 4;
		}
		let over = 0;
		for (let k = 0; k < 4; k++)
			over = Math.max(over, (corners[k] as number) - mean - (k & 1 ? a : -a) - (k & 2 ? b : -b));
		lean.down = mean + over;
		const [uu, vv] = [w * (u[0] * u[0] + u[2] * u[2]), v[0] * v[0] + v[2] * v[2]];
		if (uu > 1e-4) [lean.x, lean.z] = [(a * u[0]) / uu, (a * u[2]) / uu];
		if (vv > 1e-4) [lean.x, lean.z] = [lean.x + (b * v[0]) / vv, lean.z + (b * v[2]) / vv];
	}
	private readonly corners = new Float64Array(4);

	/** And for a ball so big: beside a kerb, it's as low as it can be with the kerb's edge under its side. */
	under(x: number, z: number, r: number): number {
		const k = this.squareAt(x, z);
		if (k < 0 || r <= 0 || this.high[k] === 1 || this.near[k] === 0) return this.at(x, z);
		const d = this.toKerb(x, z);
		return d >= r ? -KERB.down : Math.max(-KERB.down, Math.sqrt(r * r - d * d) - r);
	}

	/**
	 * The highest the ground is under a foot whose ankle's here, pointing this way (as `yaw` turns anybody), so big, or no
	 * further from it than `round` all the way round.
	 */
	underFoot(x: number, z: number, yaw: number, scale: number, round = 0): number {
		if (!this.nearAt(x, z)) return this.at(x, z);
		const s = Math.sin(yaw) * scale;
		const c = Math.cos(yaw) * scale;
		const { along, side } = KERB.foot;
		let top = -KERB.down;
		for (const [i, l] of along.entries()) {
			const a = l + (i - 1) * round;
			for (const n of [-1, 0, 1]) {
				const b = n * (side + round);
				top = Math.max(top, this.at(x + s * a + c * b, z + c * a - s * b));
			}
		}
		return top;
	}

	/**
	 * Whether a foot there stands on the one or the other: all of it on the road, or its weight well on the pavement (or on
	 * the one of them that's asked for).
	 */
	firm(x: number, z: number, yaw: number, scale: number, level?: number): boolean {
		const top = this.underFoot(x, z, yaw, scale, KERB.foot.clear);
		const high = level === undefined ? undefined : level > -KERB.down / 2;
		if (top <= -KERB.down) return high !== true;
		if (high === false) return false;
		const m = KERB.foot.on * scale;
		const b = KERB.foot.ball * scale;
		const ball = this.at(x + b * Math.sin(yaw), z + b * Math.cos(yaw));
		const own = Math.min(ball, this.at(x + m, z), this.at(x - m, z), this.at(x, z + m), this.at(x, z - m));
		// (Down the bank where a kerb stone was, it's as good as on it.)
		return top - own < KERB.down * 0.75;
	}

	/** The pavement and the road, or the other way about: it's one of the two, wherever there's a kerb. */
	choices(_x: number, _z: number, own: number): readonly number[] {
		return own > -KERB.down / 2 ? UP_FIRST : DOWN_FIRST;
	}

	/** How far to move a foot for it to be firm on a pavement, or on the road: straight off the kerb, or on. */
	beside(
		x: number,
		z: number,
		yaw: number,
		scale: number,
		level: number,
		reaches: (dx: number, dz: number) => boolean,
		out: { x: number; z: number },
	): boolean {
		for (let far = 0; far <= KERB.foot.most; far += 0.02) {
			for (const [wx, wz] of WAYS) {
				out.x = wx * far * scale;
				out.z = wz * far * scale;
				if (this.firm(x + out.x, z + out.z, yaw, scale, level) && reaches(out.x, out.z)) return true;
				if (far === 0) break;
			}
		}
		return false;
	}

	/**
	 * How far a point on the road is from the nearest pavement, if there's any within `reach` of it (where a kerb stone's
	 * gone there's no edge); and the way there, as far as it is (`edge`).
	 */
	private toKerb(x: number, z: number, reach: number = this.cell): number {
		const { n, cell, half, edge } = this;
		const from = (v: number) => Math.max(0, Math.floor((v - reach + half) / cell));
		const to = (v: number) => Math.min(n - 1, Math.floor((v + reach + half) / cell));
		const nearest = (v: number, i: number) => Math.max(-half + i * cell, Math.min(-half + (i + 1) * cell, v)) - v;
		let least = Number.POSITIVE_INFINITY;
		for (let b = from(z); b <= to(z); b++) {
			const dz = nearest(z, b);
			for (let a = from(x); a <= to(x); a++) {
				if (this.high[b * n + a] === 0 || this.bank[b * n + a] === 1) continue;
				const dx = nearest(x, a);
				const far = Math.hypot(dx, dz);
				if (far >= least) continue;
				least = far;
				edge.x = dx;
				edge.z = dz;
			}
		}
		return least;
	}
	private readonly edge = { x: 0, z: 0 };

	/** The kerb stone on the square a point is in isn't there any more. Says whether that's news. */
	open(x: number, z: number): boolean {
		const k = this.squareAt(x, z);
		if (k < 0 || this.high[k] === 0 || this.bank[k] === 1) return false;
		this.bank[k] = 1;
		this.banks++;
		return true;
	}

	/** Every kerb stone back in its place. */
	close(): void {
		if (this.banks === 0) return;
		this.banks = 0;
		this.bank.fill(0);
	}

	/** Those that are out now, to be put back so. */
	asItIs(): PutBack {
		const bank = keptArrays([this.bank]);
		const { banks } = this;
		return () => {
			bank();
			this.banks = banks;
		};
	}
}

/**
 * A stretch of a pavement's edge that is all of one kerb stone: along x or z
 * (whichever `out` isn't), from one place to another, `out` the way to the
 * road. Its ends are cut square, or at a corner along the diagonal, to meet
 * the stretch round it: so much further in from the edge, it begins (`cut0`)
 * or ends (`cut1`) that much further along, or not so far.
 */
export interface KerbStretch {
	/** Whether it runs along x (its edge is at a z), and where its edge is. */
	alongX: boolean;
	edge: number;
	/** The way out to the road: toward higher x (or z), 1, or lower, -1. */
	out: 1 | -1;
	from: number;
	to: number;
	cut0: -1 | 0 | 1;
	cut1: -1 | 0 | 1;
	/** The stone it's the edge of, and a spot on that (the middle of a square of the grid). */
	stone: Stone;
	x: number;
	z: number;
}

/**
 * Every pavement's edge, stone by stone; or no longer than a square of the grid at a time, for where the ground's
 * bent and not broken (`stones` false).
 */
export function kerbStretches(levels: Levels, paving: Paving, stones = true): KerbStretch[] {
	const { n, cell, half } = levels;
	const stretches: KerbStretch[] = [];
	const middle = (i: number) => -half + (i + 0.5) * cell;
	const same = (a: Stone, b: Stone) => a.kind === b.kind && a.id === b.id && a.cx === b.cx && a.cz === b.cz;
	for (const alongX of [true, false]) {
		// (A square so far along a line, and so far in from the grid's own edge.)
		const high = (along: number, line: number) => (alongX ? levels.isHigh(along, line) : levels.isHigh(line, along));
		const on = (along: number, line: number) => {
			const [x, z] = alongX ? [middle(along), middle(line)] : [middle(line), middle(along)];
			return { stone: paving.stoneAt(x, z), x, z };
		};
		for (const out of [-1, 1] as const) {
			for (let line = 0; line < n; line++) {
				let last: KerbStretch | null = null;
				const lay = (s: Omit<KerbStretch, "alongX" | "edge" | "out">) => {
					const on = stones && last?.to === s.from && last.cut1 === 0 && s.cut0 === 0;
					if (last && on && same(last.stone, s.stone)) {
						last.to = s.to;
						last.cut1 = s.cut1;
						return;
					}
					last = { alongX, out, edge: -half + (line + (out > 0 ? 1 : 0)) * cell, ...s };
					stretches.push(last);
				};
				for (let k = 0; k < n; k++) {
					if (!high(k, line) || high(k, line + out)) continue;
					const [from, to] = [-half + k * cell, -half + (k + 1) * cell];
					// (At each end: on along the same line, round a corner of the pavement, or into the angle of another.)
					const [before, after] = [high(k - 1, line), high(k + 1, line)];
					if (before && high(k - 1, line + out)) lay({ from, to: from, cut0: -1, cut1: 0, ...on(k - 1, line) });
					lay({ from, to, cut0: before ? 0 : 1, cut1: after ? 0 : -1, ...on(k, line) });
					if (after && high(k + 1, line + out)) lay({ from: to, to, cut0: 0, cut1: 1, ...on(k + 1, line) });
				}
			}
		}
	}
	return stretches;
}

/** How the edge of a kerb stone is cut (m): see `kerbShape`. */
export const KERB_STONE = {
	/** Its face stands this far in from the road's edge, so that all of it is on the stone as the street is laid. */
	face: 0.003,
	/** Its top edge is rounded off, by this much. */
	round: 0.022,
	/** It goes down this far under the pavement, well into the road, and behind, where a flag may be gone, so far. */
	deep: 0.24,
	behind: 0.1,
} as const;

/** The kerb stones' edges as triangles: points, which way each faces, and which points are whose. */
export interface KerbShape {
	position: Float32Array;
	normal: Float32Array;
	index: Uint32Array;
	/** The point of the terrain's grid each of them goes by (how it's dug there, burnt, and what lies on it). */
	grid: Uint32Array;
	/** Each stretch's points: the first of them, and how many. Its sides' come first, by turns at the one end of it and the other. */
	first: Uint32Array;
	count: Uint32Array;
	/** Where each stretch's triangles begin in `index`, and where the last's end: its sides, and then its ends. */
	from: Uint32Array;
	/** How much of `index` a stretch's sides take, and each of its ends that's cut square. */
	sides: number;
	end: number;
}

/**
 * The kerb stones in their beds: each stretch the top of the stone, its rounded edge, its face, and its two ends. Or
 * only its top, its edge cut off and its face, in as few points as there can be, for where they're never taken up
 * (`stones` false).
 */
export function kerbShape(levels: Levels, stretches: readonly KerbStretch[], stones = true): KerbShape {
	const { face: F, round: R, deep, behind } = KERB_STONE;
	const W = PAVING.kerb.width - 0.002;
	// The section of it, from the foot of its face to the foot of its back: how far in from the edge, how high, and which
	// way it faces there (out to the road, and up). A pair in the same place is a crease.
	const section: [number, number, number, number][] = [[F, -deep, 1, 0]];
	const ARC = stones ? 3 : 1;
	for (let k = 0; k <= ARC; k++) {
		const a = (k / ARC) * (Math.PI / 2);
		section.push([F + R * (1 - Math.cos(a)), -R + R * Math.sin(a), Math.cos(a), Math.sin(a)]);
	}
	section.push([W, 0, 0, 1]);
	if (stones) section.push([W, 0, -1, 0], [W, -behind, -1, 0]);
	// (Its ends, where they're cut square: the same outline, without the creases.)
	const outline = stones ? section.filter((_, k) => k !== section.length - 2) : [];
	const position: number[] = [];
	const normal: number[] = [];
	const index: number[] = [];
	const grid: number[] = [];
	const first: number[] = [];
	const count: number[] = [];
	const from: number[] = [];
	let sides = 0;
	const { n, half, cell } = levels;
	const at = (v: number) => Math.max(0, Math.min(n, Math.round((v + half) / cell)));
	for (const s of stretches) {
		const start = position.length / 3;
		first.push(start);
		from.push(index.length);
		/** A point of it: `t` along, `inward` from its edge, `y` high, facing out, up and along. */
		const put = (t: number, inward: number, y: number, nOut: number, nUp: number, nAlong: number, end: number) => {
			const across = s.edge - s.out * inward;
			position.push(s.alongX ? t : across, y, s.alongX ? across : t);
			normal.push(s.alongX ? nAlong : nOut * s.out, nUp, s.alongX ? nOut * s.out : nAlong);
			// (Its own end, and the row of the grid along its edge or the one behind it.)
			const [a, b] = [at(end), at(inward < W / 2 ? s.edge : s.edge - s.out * PAVING.kerb.width)];
			grid.push(s.alongX ? b * (n + 1) + a : a * (n + 1) + b);
		};
		// (Seen from the road with up up, along is to the right or to the left: which way round its triangles go.)
		const turned = s.alongX === s.out > 0;
		const tri = (a: number, b: number, c: number) => (turned ? index.push(a, b, c) : index.push(a, c, b));
		for (const [inward, y, nOut, nUp] of section) {
			put(s.from + s.cut0 * inward, inward, y, nOut, nUp, 0, s.from);
			put(s.to + s.cut1 * inward, inward, y, nOut, nUp, 0, s.to);
		}
		for (let k = 0; k + 1 < section.length; k++) {
			const [p, q] = [section[k] as (typeof section)[number], section[k + 1] as (typeof section)[number]];
			if (p[0] === q[0] && p[1] === q[1]) continue;
			const a = start + k * 2;
			tri(a, a + 1, a + 3);
			tri(a, a + 3, a + 2);
		}
		sides = index.length - (from.at(-1) as number);
		for (const [cut, t, way] of [
			[s.cut0, s.from, -1],
			[s.cut1, s.to, 1],
		] as const) {
			if (cut !== 0 || !stones) continue;
			const c = position.length / 3;
			for (const [inward, y] of outline) put(t, inward, y, 0, 0, way, t);
			for (let k = 1; k + 1 < outline.length; k++) {
				if (way > 0) tri(c, c + k + 1, c + k);
				else tri(c, c + k, c + k + 1);
			}
		}
		count.push(position.length / 3 - start);
	}
	return {
		position: new Float32Array(position),
		normal: new Float32Array(normal),
		index: new Uint32Array(index),
		grid: new Uint32Array(grid),
		first: new Uint32Array(first),
		count: new Uint32Array(count),
		from: new Uint32Array([...from, index.length]),
		sides,
		end: Math.max(0, outline.length - 2) * 3,
	};
}
