/**
 * Limp bodies for the street's people: someone knocked off their feet,
 * thrown, dangling from a fist or lying dead isn't a stiff figure tipped
 * over, but a body with weight, whose head, arms and legs trail, swing and
 * flop as it's flung about, and which comes to rest however it lands.
 *
 * Each is seven points joined by sticks (pelvis, neck, head, two hands, two
 * feet: the people are drawn with one piece to a limb), moved by their own
 * momentum and gravity, and kept the right distances apart. One point is
 * held: the simulation says where the body is (it decides where someone
 * lands, and where a fist has them), and the rest of them follows from it.
 *
 * Only to look at: nothing here touches the simulation.
 */

interface V {
	x: number;
	y: number;
	z: number;
}

/** The points of a body, in order. */
export const POINT = { pelvis: 0, neck: 1, head: 2, handL: 3, handR: 4, footL: 5, footR: 6 } as const;
const POINTS = 7;

/** The figure, standing, at standard size (metres). The crowd is drawn to these. */
export const FIGURE = {
	/** How high the hips are, and how far up from them the neck (where the shoulders hang from) and then the head. */
	hip: 0.84,
	spine: 0.58,
	neck: 0.15,
	/** The shoulders: this far either side of the neck, and this far below it. The arm's length. */
	shoulder: 0.24,
	shoulderDrop: 0.06,
	arm: 0.54,
	/** The hips: this far either side of the pelvis. The leg's length. */
	hipHalf: 0.09,
	leg: 0.8,
	/** How far each point keeps from the ground and from anything solid. */
	radius: [0.16, 0.15, 0.125, 0.055, 0.055, 0.075, 0.075] as readonly number[],
} as const;

export const LIMP = {
	gravity: 20,
	/** The share of its speed a point keeps each sixtieth of a second, in the air and (across the ground) lying on it. */
	drag: 0.972,
	scrape: 0.7,
	/** Times the sticks are put right each step. */
	passes: 6,
	/** The share of the way back in line with the spine the head is brought each pass (a neck isn't a string). */
	neckHolds: 0.35,
	/** The spine can't fold shorter than this share of its length, nor a leg up nearer the neck than this share of both. */
	spineFold: 0.93,
	hipFold: 0.7,
	/** Lying down, a body rolls flat (onto its back or its front) at this rate (per second). */
	flatten: 6,
	/** A held point that finds itself away from where it's held (grabbed off the ground) gets there at this rate (per second). */
	catchUp: 14,
	/** A body all of whose points move slower than this (m/s) for this long (seconds) has come to rest. */
	stillSpeed: 0.2,
	stillFor: 0.5,
	/** In a fist: the hands go to the arm that has them, this far along it from the fist; the legs kick this hard (m/s²). */
	clutch: 0.48,
	kick: 9,
	/** In a fist they don't swing free: their hips are brought this share of the way back under their neck each pass. */
	hang: 0.05,
	/** Getting up: seconds to ease from where they lay into how they're posed (if they're none the worse for it). */
	rise: 0.3,
} as const;

/** What holds a body: its hips (it goes where the simulation says), or its neck (it hangs from a fist). */
export type Pin = "pelvis" | "neck";

/** Moves a sphere's centre out of anything solid: returns whether it moved, with the move in `out`. */
export type KeepOut = (p: V, radius: number, out: V) => boolean;

export interface LimpStep {
	pin: Pin;
	/** Where the held point is (world). */
	at: Readonly<V>;
	/** How low the underside of a ball so big can be at a spot, by the ground there. */
	ground?: (x: number, z: number, radius: number) => number;
	keepOut?: KeepOut;
	/** In a fist: where whoever has them stands, from the body (a level unit vector). They clutch at the arm and kick. */
	holder?: Readonly<{ x: number; z: number }> | null;
}

export class LimpBodies {
	/** Where every point of every body is (x, y, z each, seven points a body), and was a step ago. */
	readonly points: Float32Array;
	private readonly before: Float32Array;
	/** Each body's left (a unit vector): the way its shoulders and hips lie. */
	readonly side: Float32Array;
	private readonly on: Uint8Array;
	private readonly pin: Uint8Array;
	private readonly slack: Float32Array;
	private readonly scale: Float32Array;
	private readonly still: Float32Array;
	private readonly rising: Float32Array;
	private readonly lastDt: Float32Array;
	private readonly clock: Float32Array;
	private readonly p: V = { x: 0, y: 0, z: 0 };
	private readonly out: V = { x: 0, y: 0, z: 0 };

	constructor(readonly count: number) {
		this.points = new Float32Array(count * POINTS * 3);
		this.before = new Float32Array(count * POINTS * 3);
		this.side = new Float32Array(count * 3);
		this.on = new Uint8Array(count);
		this.pin = new Uint8Array(count);
		this.slack = new Float32Array(count * 3);
		this.scale = new Float32Array(count).fill(1);
		this.still = new Float32Array(count);
		this.rising = new Float32Array(count);
		this.lastDt = new Float32Array(count);
		this.clock = new Float32Array(count);
	}

	/** Is this body limp just now? */
	active(i: number): boolean {
		return this.on[i] === 1;
	}

	/** Has it come to rest (see LIMP.stillFor)? */
	atRest(i: number): boolean {
		return this.on[i] === 1 && (this.still[i] as number) >= LIMP.stillFor;
	}

	/** Everybody back on their feet (a new fight). */
	reset(): void {
		this.on.fill(0);
	}

	/** Not limp any more. */
	end(i: number): void {
		this.on[i] = 0;
	}

	/**
	 * Go limp, from how they're standing: `pose` is where their seven points
	 * are now, `side` their left, `vel` how fast they're already moving (m/s).
	 */
	begin(i: number, pose: ArrayLike<number>, side: Readonly<V>, vel: Readonly<V>, scale: number): void {
		const o = i * POINTS * 3;
		const dt = 1 / 60;
		for (let k = 0; k < POINTS * 3; k += 3) {
			this.points[o + k] = pose[k] as number;
			this.points[o + k + 1] = pose[k + 1] as number;
			this.points[o + k + 2] = pose[k + 2] as number;
			this.before[o + k] = (pose[k] as number) - vel.x * dt;
			this.before[o + k + 1] = (pose[k + 1] as number) - vel.y * dt;
			this.before[o + k + 2] = (pose[k + 2] as number) - vel.z * dt;
		}
		this.side[i * 3] = side.x;
		this.side[i * 3 + 1] = side.y;
		this.side[i * 3 + 2] = side.z;
		this.on[i] = 1;
		this.pin[i] = 0;
		this.scale[i] = scale;
		this.still[i] = 0;
		this.rising[i] = 0;
		this.lastDt[i] = dt;
		this.clock[i] = i * 1.3;
	}

	/** One point of a body, into `out`. */
	point(i: number, which: number, out: V): V {
		const o = (i * POINTS + which) * 3;
		out.x = this.points[o] as number;
		out.y = this.points[o + 1] as number;
		out.z = this.points[o + 2] as number;
		return out;
	}

	/**
	 * Getting up: ease from where they lie into `pose` (their seven points as
	 * they're now posed, on their way to their feet), over so many seconds.
	 * Returns true once they're there: they're not limp any more.
	 */
	rise(i: number, pose: ArrayLike<number>, side: Readonly<V>, dt: number, over: number = LIMP.rise): boolean {
		if (this.on[i] !== 1) return true;
		const t = (this.rising[i] as number) + dt / over;
		this.rising[i] = t;
		if (t >= 1) {
			this.on[i] = 0;
			return true;
		}
		// (The share of what's left to cover this frame: so it arrives exactly as t reaches 1.)
		const k = Math.min(1, dt / over / Math.max(1e-3, 1 - (t - dt / over)));
		const o = i * POINTS * 3;
		for (let n = 0; n < POINTS * 3; n++) {
			const at = this.points[o + n] as number;
			this.points[o + n] = at + ((pose[n] as number) - at) * k;
			this.before[o + n] = this.points[o + n] as number;
		}
		const s = i * 3;
		const sx = (this.side[s] as number) + (side.x - (this.side[s] as number)) * k;
		const sy = (this.side[s + 1] as number) + (side.y - (this.side[s + 1] as number)) * k;
		const sz = (this.side[s + 2] as number) + (side.z - (this.side[s + 2] as number)) * k;
		const len = Math.hypot(sx, sy, sz) || 1;
		this.side[s] = sx / len;
		this.side[s + 1] = sy / len;
		this.side[s + 2] = sz / len;
		return false;
	}

	/** Move a limp body on by `dt` seconds. */
	step(i: number, dt: number, how: Readonly<LimpStep>): void {
		if (this.on[i] !== 1 || dt <= 0) return;
		const h = Math.min(dt, 1 / 30);
		const o = i * POINTS * 3;
		const P = this.points;
		const B = this.before;
		const s = this.scale[i] as number;
		const held = how.pin === "neck" ? POINT.neck : POINT.pelvis;
		this.rising[i] = 0;
		this.clock[i] = (this.clock[i] as number) + h;

		// Held somewhere new (seized where they lay, let go of): the held point isn't snatched there, it gets there.
		const kind = how.pin === "neck" ? 2 : 1;
		const sl = i * 3;
		if (this.pin[i] !== kind) {
			this.pin[i] = kind;
			this.slack[sl] = (P[o + held * 3] as number) - how.at.x;
			this.slack[sl + 1] = (P[o + held * 3 + 1] as number) - how.at.y;
			this.slack[sl + 2] = (P[o + held * 3 + 2] as number) - how.at.z;
		}
		const ease = Math.exp(-LIMP.catchUp * h);
		for (let k = 0; k < 3; k++) this.slack[sl + k] = (this.slack[sl + k] as number) * ease;
		const hx = how.at.x + (this.slack[sl] as number);
		const hy = how.at.y + (this.slack[sl + 1] as number);
		const hz = how.at.z + (this.slack[sl + 2] as number);

		// Momentum and gravity (a step's worth, however long the last one was).
		const ratio = h / ((this.lastDt[i] as number) || h);
		const keep = LIMP.drag ** (h * 60);
		this.lastDt[i] = h;
		for (let k = 0; k < POINTS; k++) {
			const a = o + k * 3;
			for (let c = 0; c < 3; c++) {
				const now = P[a + c] as number;
				const v = (now - (B[a + c] as number)) * ratio * keep;
				B[a + c] = now;
				P[a + c] = now + v - (c === 1 ? LIMP.gravity * h * h : 0);
			}
		}

		// In a fist: hands to the arm that has them, and legs kicking.
		const holder = how.holder;
		if (holder) {
			const t = this.clock[i] as number;
			for (const [hand, sign] of [
				[POINT.handL, 1],
				[POINT.handR, -1],
			] as const) {
				const a = o + hand * 3;
				const reach = LIMP.clutch * s;
				const wobble = Math.sin(t * 11 + sign) * 0.04;
				P[a] = (P[a] as number) + (hx + holder.x * reach - (P[a] as number)) * 0.3;
				P[a + 1] = (P[a + 1] as number) + (hy - 0.04 + wobble - (P[a + 1] as number)) * 0.3;
				P[a + 2] = (P[a + 2] as number) + (hz + holder.z * reach - (P[a + 2] as number)) * 0.3;
			}
			for (const [foot, sign] of [
				[POINT.footL, 1],
				[POINT.footR, -1],
			] as const) {
				const a = o + foot * 3;
				const push = Math.sin(t * 9) * sign * LIMP.kick * h * h;
				P[a] = (P[a] as number) + holder.x * push;
				P[a + 2] = (P[a + 2] as number) + holder.z * push;
			}
		}

		const set = (k: number, x: number, y: number, z: number) => {
			P[o + k * 3] = x;
			P[o + k * 3 + 1] = y;
			P[o + k * 3 + 2] = z;
		};
		/** Put two points `length` apart, moving each by its share (0: it doesn't move). */
		const stick = (a: number, b: number, length: number, shareA: number, shareB: number, least = false) => {
			const ia = o + a * 3;
			const ib = o + b * 3;
			const dx = (P[ib] as number) - (P[ia] as number);
			const dy = (P[ib + 1] as number) - (P[ia + 1] as number);
			const dz = (P[ib + 2] as number) - (P[ia + 2] as number);
			const d = Math.hypot(dx, dy, dz);
			if (d < 1e-6 || (least && d >= length)) return;
			const total = shareA + shareB;
			if (total <= 0) return;
			const k = (d - length) / d / total;
			P[ia] = (P[ia] as number) + dx * k * shareA;
			P[ia + 1] = (P[ia + 1] as number) + dy * k * shareA;
			P[ia + 2] = (P[ia + 2] as number) + dz * k * shareA;
			P[ib] = (P[ib] as number) - dx * k * shareB;
			P[ib + 1] = (P[ib + 1] as number) - dy * k * shareB;
			P[ib + 2] = (P[ib + 2] as number) - dz * k * shareB;
		};
		/** A limb: its end kept `length` from where it joins the body (a point of the trunk, moved along and aside). */
		const limb = (end: number, root: number, along: number, aside: number, length: number) => {
			const u = this.spine(i);
			const jx = (P[o + root * 3] as number) + u.x * along + (this.side[sl] as number) * aside;
			const jy = (P[o + root * 3 + 1] as number) + u.y * along + (this.side[sl + 1] as number) * aside;
			const jz = (P[o + root * 3 + 2] as number) + u.z * along + (this.side[sl + 2] as number) * aside;
			const ie = o + end * 3;
			const dx = (P[ie] as number) - jx;
			const dy = (P[ie + 1] as number) - jy;
			const dz = (P[ie + 2] as number) - jz;
			const d = Math.hypot(dx, dy, dz);
			if (d < 1e-6) {
				P[ie + 1] = jy - length;
				return;
			}
			const k = length / d;
			P[ie] = jx + dx * k;
			P[ie + 1] = jy + dy * k;
			P[ie + 2] = jz + dz * k;
		};
		const free = (k: number) => (k === held ? 0 : 1);
		/** In a fist, nothing of them but their hands comes back past it at whoever has them. */
		const clearOfHolder = () => {
			if (!holder) return;
			for (const k of [POINT.pelvis, POINT.head, POINT.footL, POINT.footR]) {
				const a = o + k * 3;
				const past = ((P[a] as number) - hx) * holder.x + ((P[a + 2] as number) - hz) * holder.z - 0.02;
				if (past <= 0) continue;
				P[a] = (P[a] as number) - holder.x * past;
				P[a + 2] = (P[a + 2] as number) - holder.z * past;
			}
		};

		for (let pass = 0; pass < LIMP.passes; pass++) {
			set(held, hx, hy, hz);
			if (holder) {
				const ip = o + POINT.pelvis * 3;
				P[ip] = (P[ip] as number) + (hx - (P[ip] as number)) * LIMP.hang;
				P[ip + 2] = (P[ip + 2] as number) + (hz - (P[ip + 2] as number)) * LIMP.hang;
			}
			clearOfHolder();
			stick(POINT.pelvis, POINT.neck, FIGURE.spine * s, free(POINT.pelvis), free(POINT.neck));
			// (The head: mostly where the spine points it.)
			const up = this.spine(i);
			const ih = o + POINT.head * 3;
			const inn = o + POINT.neck * 3;
			P[ih] = (P[ih] as number) + ((P[inn] as number) + up.x * FIGURE.neck * s - (P[ih] as number)) * LIMP.neckHolds;
			P[ih + 1] =
				(P[ih + 1] as number) +
				((P[inn + 1] as number) + up.y * FIGURE.neck * s - (P[ih + 1] as number)) * LIMP.neckHolds;
			P[ih + 2] =
				(P[ih + 2] as number) +
				((P[inn + 2] as number) + up.z * FIGURE.neck * s - (P[ih + 2] as number)) * LIMP.neckHolds;
			stick(POINT.neck, POINT.head, FIGURE.neck * s, 0.15 * free(POINT.neck), 1);
			// The head doesn't loll further than a neck lets it; nor does a leg fold up past the chest.
			stick(POINT.pelvis, POINT.head, (FIGURE.spine + FIGURE.neck) * LIMP.spineFold * s, 0, 1, true);
			this.squareUp(i);
			for (const foot of [POINT.footL, POINT.footR]) {
				stick(POINT.neck, foot, (FIGURE.spine + FIGURE.leg) * LIMP.hipFold * s, 0, 1, true);
			}
			stick(POINT.footL, POINT.footR, 0.16 * s, 1, 1, true);
			stick(POINT.head, POINT.handL, 0.2 * s, 0, 1, true);
			stick(POINT.head, POINT.handR, 0.2 * s, 0, 1, true);
			clearOfHolder();
			// (Last, so a limb is never left stretched.)
			limb(POINT.handL, POINT.neck, -FIGURE.shoulderDrop * s, FIGURE.shoulder * s, FIGURE.arm * s);
			limb(POINT.handR, POINT.neck, -FIGURE.shoulderDrop * s, -FIGURE.shoulder * s, FIGURE.arm * s);
			limb(POINT.footL, POINT.pelvis, 0, FIGURE.hipHalf * s, FIGURE.leg * s);
			limb(POINT.footR, POINT.pelvis, 0, -FIGURE.hipHalf * s, FIGURE.leg * s);
			// Nothing goes into the ground: and what lies on it scrapes to a stop.
			for (let k = 0; k < POINTS; k++) {
				const a = o + k * 3;
				const r = (FIGURE.radius[k] as number) * s;
				const floor = (how.ground ? how.ground(P[a] as number, P[a + 2] as number, r) : 0) + r;
				if ((P[a + 1] as number) >= floor) continue;
				P[a + 1] = floor;
				if (pass > 0) continue;
				const grip = LIMP.scrape ** (h * 60);
				B[a] = (P[a] as number) - ((P[a] as number) - (B[a] as number)) * grip;
				B[a + 2] = (P[a + 2] as number) - ((P[a + 2] as number) - (B[a + 2] as number)) * grip;
			}
		}
		const r = (FIGURE.radius[held] as number) * s;
		set(held, hx, Math.max(hy, (how.ground ? how.ground(hx, hz, r) : 0) + r), hz);

		// Walls, cars and the rest have the last word (but not over where the body is held).
		if (how.keepOut) {
			for (let k = 0; k < POINTS; k++) {
				if (k === held) continue;
				const a = o + k * 3;
				this.p.x = P[a] as number;
				this.p.y = P[a + 1] as number;
				this.p.z = P[a + 2] as number;
				if (!how.keepOut(this.p, (FIGURE.radius[k] as number) * s, this.out)) continue;
				P[a] = this.p.x + this.out.x;
				P[a + 1] = this.p.y + this.out.y;
				P[a + 2] = this.p.z + this.out.z;
			}
		}

		// Lying down, they roll flat: shoulders and hips level.
		this.squareUp(i);
		const u = this.spine(i);
		const lying = 1 - Math.min(1, Math.abs(u.y) * 1.6);
		if (lying > 0) {
			this.side[sl + 1] = (this.side[sl + 1] as number) * Math.exp(-LIMP.flatten * lying * h);
			this.squareUp(i);
		}

		// At rest?
		let fastest = 0;
		for (let n = 0; n < POINTS * 3; n += 3) {
			const v = Math.hypot(
				(P[o + n] as number) - (B[o + n] as number),
				(P[o + n + 1] as number) - (B[o + n + 1] as number),
				(P[o + n + 2] as number) - (B[o + n + 2] as number),
			);
			fastest = Math.max(fastest, v / h);
		}
		this.still[i] = fastest < LIMP.stillSpeed ? (this.still[i] as number) + h : 0;
	}

	private readonly u: V = { x: 0, y: 1, z: 0 };

	/** The way a body's spine points: from its hips to its neck (a unit vector). */
	spine(i: number): Readonly<V> {
		const o = i * POINTS * 3;
		const P = this.points;
		const x = (P[o + 3] as number) - (P[o] as number);
		const y = (P[o + 4] as number) - (P[o + 1] as number);
		const z = (P[o + 5] as number) - (P[o + 2] as number);
		const d = Math.hypot(x, y, z);
		if (d > 1e-6) {
			this.u.x = x / d;
			this.u.y = y / d;
			this.u.z = z / d;
		}
		return this.u;
	}

	/** Keep a body's left square to its spine (carried along as the body turns over, never recomputed from nothing). */
	private squareUp(i: number): void {
		const u = this.spine(i);
		const s = i * 3;
		let x = this.side[s] as number;
		let y = this.side[s + 1] as number;
		let z = this.side[s + 2] as number;
		const along = x * u.x + y * u.y + z * u.z;
		x -= u.x * along;
		y -= u.y * along;
		z -= u.z * along;
		let len = Math.hypot(x, y, z);
		if (len < 1e-4) {
			// (Dead in line with the spine: any level direction across it will do.)
			x = u.z;
			y = 0;
			z = -u.x;
			len = Math.hypot(x, z);
			if (len < 1e-4) {
				x = 1;
				z = 0;
				len = 1;
			}
		}
		this.side[s] = x / len;
		this.side[s + 1] = y / len;
		this.side[s + 2] = z / len;
	}
}
