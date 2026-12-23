import type { V } from "./ik";
import type { Joints } from "./skeleton";

/**
 * A cape: cloth pinned along the shoulders, hanging and flowing behind the
 * hero. Purely visual and headless (no drawing here): a grid of points held
 * together by their spacing, pulled by gravity and by how the hero moves,
 * kept out of the hero's own body and (through the same clearance that
 * guards the body) out of the floor, walls and anything else solid.
 */

export interface CapeSpec {
	/** How far it hangs from the shoulders, metres (standard body). */
	length: number;
	/** Width at the shoulders, as a share of the shoulder line; it flares to `flare` times that at the hem. */
	width: number;
	flare: number;
}

/** Where the body is drawn: its feet, its turn, and its size. */
export interface CapePlace {
	x: number;
	y: number;
	z: number;
	yaw: number;
	scale: number;
}

/** A ball the cloth can't pass into (part of the wearer's body), world space. */
export interface Ball extends V {
	r: number;
}

export const CAPE_COLS = 7;
export const CAPE_ROWS = 9;
/** The cloth is this thick for keeping it off things (metres). */
export const CAPE_SKIN = 0.025;
/**
 * How far off things a point is kept, one after another for as long as it's still in one: pushed out of a wall it can
 * land in the car beside it, and between two things close together there isn't room for all of the first.
 */
const SKINS = [CAPE_SKIN, CAPE_SKIN * 0.98, CAPE_SKIN / 2, CAPE_SKIN / 4, 0.002] as const;
const GRAVITY = 16;
/** Share of its motion the cloth keeps each step (the rest is air drag). */
const DRAG = 0.975;
/** Faster than this (m/s) the air takes hold of it, more the faster it goes (1/s for each m/s over): it streams out behind. */
const FAST = 8;
const WIND = 0.9;
/**
 * Keeping it down the back (see `Cape.behind`; metres, for a body of ordinary size): how far behind the shoulders
 * it's kept at least, how far past them to either side that goes, how much forward it may come for each metre past
 * the hips, and the most it's moved at a time.
 */
const BEHIND = { depth: 0.04, side: 0.05, swing: 0.5, most: 0.05 } as const;
/**
 * A light wind, the same for everyone out there and the way it takes the rain (see `RAIN.wind`), so that a cape is never a
 * board: how hard it pushes (m/s², next to gravity's), coming and going, and the ripples it sends down the cloth, in and
 * out from the back, more the nearer the hem. How often is in radians a second.
 */
const BREEZE = { x: 0.92, z: 0.39, push: 1.2, gust: 0.8, ripple: 1.1, often: 4.3, along: 0.75, across: 0.35 } as const;
const SUBSTEP = 1 / 120;
const MAX_SUBSTEPS = 5;
const ROUNDS = 5;

/** What the cloth is pinned to and collides with this frame, worked out from the drawn body. */
export interface CapeInputs {
	left: V;
	right: V;
	/** Unit vector pointing out of the wearer's back, world space. */
	back: V;
	balls: Ball[];
}

const v = (): V => ({ x: 0, y: 0, z: 0 });

export function newCapeInputs(): CapeInputs {
	return { left: v(), right: v(), back: v(), balls: Array.from({ length: 22 }, () => ({ x: 0, y: 0, z: 0, r: 0 })) };
}

/**
 * From the body as drawn (joints in the rig's own space, and where the rig
 * is placed), where the cape hangs from and what it must stay out of.
 */
export function capeInputs(j: Readonly<Joints>, place: Readonly<CapePlace>, bulk: number, out: CapeInputs): CapeInputs {
	const c = Math.cos(place.yaw);
	const s = Math.sin(place.yaw);
	const k = place.scale;
	const world = (p: Readonly<V>, o: V) => {
		o.x = place.x + (p.x * c + p.z * s) * k;
		o.y = place.y + p.y * k;
		o.z = place.z + (-p.x * s + p.z * c) * k;
		return o;
	};
	world(j.shoulderL, out.left);
	world(j.shoulderR, out.right);
	// Out of the back: the chest's own backward direction, turned into the world.
	const q = j.qChest;
	// Rotate (0, 0, -1) by the chest's rotation.
	const bx = -(2 * (q[0] * q[2] + q[3] * q[1]));
	const by = -(2 * (q[1] * q[2] - q[3] * q[0]));
	const bz = -(1 - 2 * (q[0] * q[0] + q[1] * q[1]));
	out.back.x = bx * c + bz * s;
	out.back.y = by;
	out.back.z = -bx * s + bz * c;
	const ball = (i: number, p: Readonly<V>, r: number) => {
		const b = out.balls[i] as Ball;
		world(p, b);
		b.r = r * k;
	};
	ball(0, j.head, 0.14);
	ball(1, j.neck, 0.09);
	ball(2, j.chest, 0.2 * bulk);
	ball(3, j.abs, 0.17 * bulk);
	ball(4, j.pelvis, 0.18 * bulk);
	ball(5, j.hipL, 0.11 * bulk);
	ball(6, j.hipR, 0.11 * bulk);
	ball(7, j.kneeL, 0.08 * bulk);
	ball(8, j.kneeR, 0.08 * bulk);
	ball(9, j.shoulderL, 0.085 * bulk);
	ball(10, j.shoulderR, 0.085 * bulk);
	// Between the hips and the chest, so the cloth can't slip in at the waist.
	const mid = out.balls[11] as Ball;
	mid.x = ((out.balls[2] as Ball).x + (out.balls[4] as Ball).x) / 2;
	mid.y = ((out.balls[2] as Ball).y + (out.balls[4] as Ball).y) / 2;
	mid.z = ((out.balls[2] as Ball).z + (out.balls[4] as Ball).z) / 2;
	mid.r = 0.17 * bulk * k;
	// The arms: the middle of each upper arm, the elbow, two along the forearm, the fist.
	const part = v();
	const along = (i: number, a: Readonly<V>, b: Readonly<V>, t: number, r: number) => {
		part.x = a.x + (b.x - a.x) * t;
		part.y = a.y + (b.y - a.y) * t;
		part.z = a.z + (b.z - a.z) * t;
		ball(i, part, r * bulk);
	};
	for (const [i, shoulder, elbow, fist] of [
		[12, j.shoulderL, j.elbowL, j.fistL],
		[17, j.shoulderR, j.elbowR, j.fistR],
	] as const) {
		along(i, shoulder, elbow, 0.5, 0.06);
		along(i + 1, elbow, fist, 0, 0.06);
		along(i + 2, elbow, fist, 0.4, 0.055);
		along(i + 3, elbow, fist, 0.75, 0.055);
		along(i + 4, elbow, fist, 1, 0.062);
	}
	return out;
}

/** Moves a point out of anything solid; returns whether it moved it (see Clearance.pushOut). */
export type KeepOut = (p: V, radius: number, out: V, toward?: Readonly<V>) => boolean;

export class Cape {
	/** The cloth's points, row by row from the shoulders down: x, y, z each. */
	readonly points = new Float32Array(CAPE_COLS * CAPE_ROWS * 3);
	private readonly before = new Float32Array(CAPE_COLS * CAPE_ROWS * 3);
	private started = false;
	private carry = 0;
	/** How long the wind has been blowing (seconds). */
	private blown = 0;
	private readonly p: V = v();
	private readonly push: V = v();
	private readonly open: V = v();
	/** Spacing down the cloth and across each row (standard body; scaled by the wearer's size). */
	private readonly down: number;
	private readonly across: number[];

	constructor(readonly spec: CapeSpec) {
		this.down = spec.length / (CAPE_ROWS - 1);
		this.across = [];
		for (let r = 0; r < CAPE_ROWS; r++) {
			const t = r / (CAPE_ROWS - 1);
			this.across.push((0.38 * spec.width * (1 + (spec.flare - 1) * t)) / (CAPE_COLS - 1));
		}
	}

	/** Forget where the cloth was: the next step hangs it afresh from wherever the wearer now is. */
	reset(): void {
		this.started = false;
		this.carry = 0;
	}

	/**
	 * Move the cloth on by `dt` seconds (0 leaves it where it is).
	 * @param keepOut moves a point out of the floor, walls and props (it has the last word)
	 */
	step(dt: number, inp: Readonly<CapeInputs>, scale: number, keepOut?: KeepOut): void {
		const pts = this.points;
		const was = this.before;
		// A fresh cape, or the wearer has jumped somewhere else entirely: hang it afresh.
		const far = Math.hypot(
			(pts[0] as number) - inp.left.x,
			(pts[1] as number) - inp.left.y,
			(pts[2] as number) - inp.left.z,
		);
		if (!this.started || far > 3) {
			this.hang(inp, scale);
			this.started = true;
		}
		this.carry = Math.min(this.carry + dt, SUBSTEP * MAX_SUBSTEPS);
		// Open space for the keep-out: just behind the shoulders (where the cape hangs from).
		this.open.x = (inp.left.x + inp.right.x) / 2;
		this.open.y = (inp.left.y + inp.right.y) / 2;
		this.open.z = (inp.left.z + inp.right.z) / 2;
		while (this.carry >= SUBSTEP) {
			this.carry -= SUBSTEP;
			this.blown += SUBSTEP;
			// (Where the wearer stands is when a gust gets to them: the two of them don't blow about together.)
			const gust =
				0.55 + 0.45 * Math.sin(this.blown * BREEZE.gust - (inp.left.x * BREEZE.x + inp.left.z * BREEZE.z) * 0.4);
			// Carry on moving, drift down.
			for (let i = CAPE_COLS * 3; i < pts.length; i += 3) {
				const speed =
					Math.hypot(
						(pts[i] as number) - (was[i] as number),
						(pts[i + 1] as number) - (was[i + 1] as number),
						(pts[i + 2] as number) - (was[i + 2] as number),
					) / SUBSTEP;
				const keep = speed > FAST ? DRAG / (1 + (speed - FAST) * WIND * SUBSTEP) : DRAG;
				const row = Math.floor(i / 3 / CAPE_COLS);
				const col = (i / 3) % CAPE_COLS;
				const wave = Math.sin(this.blown * BREEZE.often - row * BREEZE.along + col * BREEZE.across);
				const ripple = (BREEZE.ripple * gust * wave * row) / (CAPE_ROWS - 1);
				for (let a = 0; a < 3; a++) {
					const now = pts[i + a] as number;
					const vel = (now - (was[i + a] as number)) * keep;
					const pull =
						a === 0
							? BREEZE.x * BREEZE.push * gust + inp.back.x * ripple
							: a === 1
								? inp.back.y * ripple - GRAVITY
								: BREEZE.z * BREEZE.push * gust + inp.back.z * ripple;
					was[i + a] = now;
					pts[i + a] = now + vel + pull * SUBSTEP * SUBSTEP;
				}
			}
			for (let round = 0; round < ROUNDS; round++) {
				this.pin(inp, scale);
				this.spacing(scale);
				this.offBody(inp);
				this.behind(inp, scale);
			}
			if (keepOut) this.offSolids(keepOut);
		}
	}

	/** The top row sits along the shoulders, a little behind them. */
	private pin(inp: Readonly<CapeInputs>, scale: number): void {
		const pts = this.points;
		const cx = (inp.left.x + inp.right.x) / 2;
		const cy = (inp.left.y + inp.right.y) / 2;
		const cz = (inp.left.z + inp.right.z) / 2;
		for (let c = 0; c < CAPE_COLS; c++) {
			// From the left shoulder to the right (a bit narrower than the shoulders).
			const t = (c / (CAPE_COLS - 1) - 0.5) * this.spec.width;
			const i = c * 3;
			pts[i] = cx - (inp.left.x - inp.right.x) * t + inp.back.x * 0.1 * scale;
			pts[i + 1] = cy - (inp.left.y - inp.right.y) * t + inp.back.y * 0.1 * scale + 0.03 * scale;
			pts[i + 2] = cz - (inp.left.z - inp.right.z) * t + inp.back.z * 0.1 * scale;
		}
	}

	/** Hang straight down behind the back, at rest. */
	private hang(inp: Readonly<CapeInputs>, scale: number): void {
		this.pin(inp, scale);
		const pts = this.points;
		for (let r = 1; r < CAPE_ROWS; r++) {
			for (let c = 0; c < CAPE_COLS; c++) {
				const i = (r * CAPE_COLS + c) * 3;
				const top = c * 3;
				const spread =
					(c / (CAPE_COLS - 1) - 0.5) *
					(CAPE_COLS - 1) *
					((this.across[r] as number) - (this.across[0] as number)) *
					scale;
				const lx = inp.left.x - inp.right.x;
				const lz = inp.left.z - inp.right.z;
				const ll = Math.hypot(lx, lz) || 1;
				pts[i] = (pts[top] as number) - (lx / ll) * spread + inp.back.x * 0.04 * r * scale;
				pts[i + 1] = (pts[top + 1] as number) - this.down * r * scale;
				pts[i + 2] = (pts[top + 2] as number) - (lz / ll) * spread + inp.back.z * 0.04 * r * scale;
			}
		}
		this.before.set(pts);
	}

	/** Keep neighbouring points at their spacing (down the cloth, across it, and corner to corner). */
	private spacing(scale: number): void {
		const pts = this.points;
		const link = (a: number, b: number, rest: number, pinnedA: boolean) => {
			const ia = a * 3;
			const ib = b * 3;
			const dx = (pts[ib] as number) - (pts[ia] as number);
			const dy = (pts[ib + 1] as number) - (pts[ia + 1] as number);
			const dz = (pts[ib + 2] as number) - (pts[ia + 2] as number);
			const d = Math.hypot(dx, dy, dz) || 1e-6;
			const off = (d - rest) / d;
			// A pinned point doesn't give; the other takes all of it.
			const wa = pinnedA ? 0 : 0.5;
			const wb = pinnedA ? 1 : 0.5;
			pts[ia] = (pts[ia] as number) + dx * off * wa;
			pts[ia + 1] = (pts[ia + 1] as number) + dy * off * wa;
			pts[ia + 2] = (pts[ia + 2] as number) + dz * off * wa;
			pts[ib] = (pts[ib] as number) - dx * off * wb;
			pts[ib + 1] = (pts[ib + 1] as number) - dy * off * wb;
			pts[ib + 2] = (pts[ib + 2] as number) - dz * off * wb;
		};
		const down = this.down * scale;
		for (let r = 0; r < CAPE_ROWS; r++) {
			const across = (this.across[r] as number) * scale;
			for (let c = 0; c < CAPE_COLS; c++) {
				const i = r * CAPE_COLS + c;
				if (r > 0) link(i - CAPE_COLS, i, down, r === 1);
				if (c > 0 && r > 0) link(i - 1, i, across, false);
				if (c > 0 && r > 1) {
					const diag = Math.hypot(down, ((this.across[r - 1] as number) + (this.across[r] as number)) * 0.5 * scale);
					link(i - CAPE_COLS - 1, i, diag, false);
				}
			}
		}
	}

	/** Out of the wearer's own body. */
	private offBody(inp: Readonly<CapeInputs>): void {
		const pts = this.points;
		for (let i = CAPE_COLS * 3; i < pts.length; i += 3) {
			for (const b of inp.balls) {
				const dx = (pts[i] as number) - b.x;
				const dy = (pts[i + 1] as number) - b.y;
				const dz = (pts[i + 2] as number) - b.z;
				const reach = b.r + CAPE_SKIN;
				const d2 = dx * dx + dy * dy + dz * dz;
				if (d2 >= reach * reach) continue;
				const d = Math.sqrt(d2);
				if (d < 1e-6) {
					// Dead centre: out through the back.
					pts[i] = b.x + inp.back.x * reach;
					pts[i + 1] = b.y + inp.back.y * reach;
					pts[i + 2] = b.z + inp.back.z * reach;
					continue;
				}
				const k = reach / d;
				pts[i] = b.x + dx * k;
				pts[i + 1] = b.y + dy * k;
				pts[i + 2] = b.z + dz * k;
			}
		}
	}

	/**
	 * Behind the line of the shoulders, all the way down the back. Thrown forward (a dodge backward, a hard stop), a
	 * cape comes over a shoulder or round a side; it doesn't go in at the neck and hang down the chest. Past the hips
	 * it may swing forward again, further the lower it is.
	 */
	private behind(inp: Readonly<CapeInputs>, scale: number): void {
		const pts = this.points;
		const { left, right, back } = inp;
		const cx = (left.x + right.x) / 2;
		const cy = (left.y + right.y) / 2;
		const cz = (left.z + right.z) / 2;
		let sx = left.x - right.x;
		let sy = left.y - right.y;
		let sz = left.z - right.z;
		const wide = Math.hypot(sx, sy, sz) || 1;
		sx /= wide;
		sy /= wide;
		sz /= wide;
		// Down the back, from between the shoulders to the hips.
		const hips = inp.balls[4] as Ball;
		let dx = hips.x - cx;
		let dy = hips.y - cy;
		let dz = hips.z - cz;
		const long = Math.hypot(dx, dy, dz) || 1;
		dx /= long;
		dy /= long;
		dz /= long;
		for (let i = CAPE_COLS * 3; i < pts.length; i += 3) {
			const x = (pts[i] as number) - cx;
			const y = (pts[i + 1] as number) - cy;
			const z = (pts[i + 2] as number) - cz;
			if (Math.abs(x * sx + y * sy + z * sz) > wide / 2 + BEHIND.side * scale) continue;
			const past = Math.max(0, x * dx + y * dy + z * dz - long);
			const short = BEHIND.depth * scale - past * BEHIND.swing - (x * back.x + y * back.y + z * back.z);
			if (short <= 0) continue;
			const k = Math.min(BEHIND.most * scale, short);
			pts[i] = (pts[i] as number) + back.x * k;
			pts[i + 1] = (pts[i + 1] as number) + back.y * k;
			pts[i + 2] = (pts[i + 2] as number) + back.z * k;
		}
	}

	/**
	 * Out of the floor, walls and props: nothing of the cape is ever inside anything solid. A point there's no room for
	 * anywhere near goes up against the one above it, which there is.
	 */
	private offSolids(keepOut: KeepOut): void {
		const { points: pts, before: was, p, push, open } = this;
		for (let i = 0; i < pts.length; i += 3) {
			p.x = pts[i] as number;
			p.y = pts[i + 1] as number;
			p.z = pts[i + 2] as number;
			let inside = keepOut(p, SKINS[0], push, open);
			if (!inside) continue;
			for (let k = 1; inside && k < SKINS.length; k++) {
				p.x += push.x;
				p.y += push.y;
				p.z += push.z;
				inside = keepOut(p, SKINS[k] as number, push, open);
			}
			const above = i - CAPE_COLS * 3;
			pts[i] = !inside ? p.x : above < 0 ? open.x : (pts[above] as number);
			pts[i + 1] = !inside ? p.y : above < 0 ? open.y : (pts[above + 1] as number);
			pts[i + 2] = !inside ? p.z : above < 0 ? open.z : (pts[above + 2] as number);
			// It drags along what it touches rather than sliding freely.
			for (let a = 0; a < 3; a++)
				was[i + a] = (was[i + a] as number) + ((pts[i + a] as number) - (was[i + a] as number)) * 0.5;
		}
	}
}
