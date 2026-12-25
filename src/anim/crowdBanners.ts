/**
 * How high each of the crowd's banners is held. A cloth is wider than the room people leave between them, so of two that
 * are across each other as they're seen (from the side, or a row behind) one goes up, clear of the other. Nobody changes
 * for a corner of a cloth, nor again for a while: a crowd that kept moving its banners would be all there was to see.
 * One that's across something else that ought to be seen goes up as well (`keepClear`).
 *
 * Only to look at. Metres, radians and seconds.
 */

/**
 * How much higher than the lowest each of the heights is, and how much of a cloth covered they'd put up with sooner than
 * go up there. They change for no less than `least` of a cloth, and not within `rest` of the last time; and go up or down at `speed`.
 */
export const OVER = { at: [0, 0.8, 1.55], tiring: [0, 0.05, 0.35], least: 0.3, rest: 3, speed: 1.2 } as const;

/** Just gone up, and no height yet (it's in nobody's way till it has one). */
const NONE = 255;

/** How many things there can be that aren't banners, and that they're held clear of all the same (see `keepClear`). */
const OTHERS = 2;

export class BannerHeights {
	/** How much higher than the low ones each of them is, just now. */
	readonly over: Float32Array;
	/** Which of the heights that's at, or on its way to, and how long since it changed. */
	private readonly level: Uint8Array;
	private readonly since: Float32Array;
	/** Up this frame, and the last. */
	private readonly up: Uint8Array;
	private readonly was: Uint8Array;
	/** How far round each is as it's seen, and how wide (each side of that); its foot, held low, and how tall it is. */
	private readonly way: Float32Array;
	private readonly half: Float32Array;
	private readonly foot: Float32Array;
	private readonly tall: Float32Array;
	private readonly off: Float32Array;
	private readonly eye = { x: 0, y: 0, z: 0 };

	constructor(private readonly count: number) {
		// (The others come after the banners, and stay where they are.)
		const all = count + OTHERS;
		this.over = new Float32Array(count);
		this.level = new Uint8Array(all);
		this.since = new Float32Array(count);
		this.up = new Uint8Array(all);
		this.was = new Uint8Array(all);
		this.way = new Float32Array(all);
		this.half = new Float32Array(all);
		this.foot = new Float32Array(all);
		this.tall = new Float32Array(all);
		this.off = new Float32Array(all);
	}

	/** Nobody has one up yet (a new fight). */
	reset(): void {
		for (const each of [this.over, this.level, this.since, this.up, this.was]) each.fill(0);
	}

	/** A frame on: they're seen from here (then `add` whoever has one up, and `settle`). */
	from(x: number, y: number, z: number): void {
		this.eye.x = x;
		this.eye.y = y;
		this.eye.z = z;
		this.up.fill(0);
	}

	/** Banner `k` is up: its middle here, its foot (held low) at `y`, this wide (each side of its middle) and this tall. */
	add(k: number, x: number, y: number, z: number, half: number, tall: number): void {
		this.put(k, x, y, z, half, tall);
		if (!this.was[k]) this.level[k] = NONE;
	}

	/** Something that's to be seen past those in front of it (`n`: the first there is, or the second), put as `add` has it. */
	keepClear(n: number, x: number, y: number, z: number, half: number, tall: number): void {
		this.put(this.count + n, x, y, z, half, tall);
	}

	private put(k: number, x: number, y: number, z: number, half: number, tall: number): void {
		const dx = x - this.eye.x;
		const dz = z - this.eye.z;
		const off = Math.max(0.5, Math.hypot(dx, dz));
		this.way[k] = Math.atan2(dx, dz);
		this.half[k] = half / off;
		this.foot[k] = (y - this.eye.y) / off;
		this.tall[k] = tall / off;
		this.off[k] = off;
		this.up[k] = 1;
	}

	/** How much of a cloth, held at this height, is across others as they're seen: 1 is the whole of one. */
	private across(k: number, level: number): number {
		const { way, half, tall, off } = this;
		const foot = (n: number, at: number) => (this.foot[n] as number) + (OVER.at[at] as number) / (off[n] as number);
		const own = foot(k, level);
		let sum = 0;
		for (let o = 0; o < this.up.length; o++) {
			const at = this.level[o] as number;
			if (o === k || !this.up[o] || at === NONE) continue;
			// (Only what's behind it can be hidden by it.)
			if (o >= this.count && (off[o] as number) < (off[k] as number)) continue;
			const round = (way[k] as number) - (way[o] as number);
			const apart = Math.abs(round - Math.PI * 2 * Math.round(round / (Math.PI * 2)));
			const [a, b] = [half[k] as number, half[o] as number];
			const wide = (a + b - apart) / (2 * Math.min(a, b));
			if (wide <= 0) continue;
			const other = foot(o, at);
			const [c, d] = [tall[k] as number, tall[o] as number];
			const high = (Math.min(own + c, other + d) - Math.max(own, other)) / Math.min(c, d);
			if (high > 0) sum += Math.min(1, wide) * Math.min(1, high);
		}
		return sum;
	}

	/** Each of them at the height where the least of it's across anybody else's, and on its way there. */
	settle(dt: number): void {
		for (let k = 0; k < this.count; k++) {
			if (!this.up[k]) continue;
			const own = this.level[k] as number;
			const fresh = own === NONE;
			this.since[k] = (this.since[k] as number) + dt;
			if (fresh || (this.since[k] as number) >= OVER.rest) {
				let best = own;
				let worth = fresh ? 9 : this.across(k, own) + (OVER.tiring[own] as number) - OVER.least;
				for (let n = 0; worth > 0 && n < OVER.at.length; n++) {
					const w = this.across(k, n) + (OVER.tiring[n] as number);
					if (n === own || w >= worth) continue;
					best = n;
					worth = w;
				}
				if (best !== own) {
					this.level[k] = best;
					this.since[k] = 0;
				}
			}
			// (One that's just going up may as well go straight there.)
			const to = OVER.at[this.level[k] as number] as number;
			const step = OVER.speed * dt;
			const at = this.over[k] as number;
			this.over[k] = fresh ? to : at + Math.max(-step, Math.min(step, to - at));
		}
		this.was.set(this.up);
	}
}
