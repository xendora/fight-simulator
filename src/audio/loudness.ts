/**
 * How loud a film comes out. Every film, and every clip of a knockout, is brought to one loudness, about what's
 * around it wherever it's put: the whole of it by one gain, so that a duel's silences stay as far under its blows as
 * they were made to be. All that's held back is the very front of the hardest blows, where that would take them over
 * full, and only for as long as it would.
 */
export const FILM_LEVEL = {
	/** Over the whole of it (LUFS: see `loudness`). The big video sites play things at about -14. */
	lufs: -16,
	/** The most it ever is, full being 1, between its samples too. (The encoder adds a little of its own to a peak.) */
	most: 0.85,
	/**
	 * A peak over that is turned down for, over so long before it (s, at the longest), and let go of over about so long
	 * after. (Any longer, and a run of blows is held down as a whole, not just their fronts; a low boom takes this
	 * without a buzz.)
	 */
	ahead: 0.004,
	after: 0.025,
} as const;

/** A filter of the second order: what it takes of the last three samples in, and of the last two out. */
type Filter = readonly [b0: number, b1: number, b2: number, a1: number, a2: number];

/**
 * What a sound goes through before it's measured (BS.1770): the top a little up, as a head does it, and the bottom
 * off.
 */
function asHeard(rate: number): readonly [Filter, Filter] {
	const shelf = () => {
		const k = Math.tan((Math.PI * 1681.974450955533) / rate);
		const q = k / 0.7071752369554196;
		const high = 10 ** (3.999843853973347 / 20);
		const band = high ** 0.4996667741545416;
		const a = 1 + q + k * k;
		return [
			(high + band * q + k * k) / a,
			(2 * (k * k - high)) / a,
			(high - band * q + k * k) / a,
			(2 * (k * k - 1)) / a,
			(1 - q + k * k) / a,
		] as const;
	};
	const k = Math.tan((Math.PI * 38.13547087602444) / rate);
	const q = k / 0.5003270373238773;
	const a = 1 + q + k * k;
	return [shelf(), [1, -2, 1, (2 * (k * k - 1)) / a, (1 - q + k * k) / a]];
}

/**
 * How loud a sound is over the whole of it, as broadcasters measure it (BS.1770, in LUFS): by how it's heard, a
 * stretch of 400 ms at a time, leaving out the silences and whatever's a good way under the rest. Turned up by `gain`,
 * and down by `held`, moment by moment, if it says so.
 */
export function loudness(
	channels: readonly Float32Array[],
	rate: number,
	gain = 1,
	held: Float32Array | null = null,
): number {
	const hop = Math.round(rate * 0.1);
	const length = channels[0]?.length ?? 0;
	const power = new Float64Array(Math.floor(length / hop));
	const [[b0, b1, b2, a1, a2], [, , , c1, c2]] = asHeard(rate);
	for (const x of channels) {
		// (What each filter remembers.)
		let [p1, p2, q1, q2] = [0, 0, 0, 0];
		for (let k = 0, i = 0; k < power.length; k++) {
			let sum = 0;
			for (const end = i + hop; i < end; i++) {
				const v = (x[i] as number) * gain * (held ? (held[i] as number) : 1);
				const shelved = b0 * v + p1;
				p1 = b1 * v - a1 * shelved + p2;
				p2 = b2 * v - a2 * shelved;
				const out = shelved + q1;
				q1 = -2 * shelved - c1 * out + q2;
				q2 = shelved - c2 * out;
				sum += out * out;
			}
			power[k] = (power[k] as number) + sum / hop;
		}
	}
	const blocks: number[] = [];
	for (let k = 3; k < power.length; k++)
		blocks.push(
			((power[k - 3] as number) + (power[k - 2] as number) + (power[k - 1] as number) + (power[k] as number)) / 4,
		);
	const lufs = (p: number) => 10 * Math.log10(p) - 0.691;
	const over = (least: number) => {
		const loud = blocks.filter((p) => lufs(p) > least);
		return loud.length > 0 ? lufs(loud.reduce((a, b) => a + b, 0) / loud.length) : Number.NEGATIVE_INFINITY;
	};
	return over(over(-70) - 10);
}

/**
 * What each sample on either side of a moment halfway between two counts for in what the sound is there, the nearest
 * first.
 */
const HALFWAY = [0.624, -0.176, 0.071, -0.018] as const;

/**
 * How far out a sound is at each moment, in whichever ear it's further: at each sample, and halfway to the next, where
 * there can be a peak that no sample shows, and whatever plays it would be over full there.
 */
function peaks(channels: readonly Float32Array[]): Float32Array {
	const out = new Float32Array(channels[0]?.length ?? 0);
	const [a, b, c, d] = HALFWAY;
	for (const x of channels)
		for (let i = 0; i < out.length; i++) {
			let peak = Math.abs(x[i] as number);
			// (Not in the last few samples at either end, where there's nothing left to be heard.)
			if (i > 2 && i < out.length - 4) {
				const near = a * ((x[i] as number) + (x[i + 1] as number)) + b * ((x[i - 1] as number) + (x[i + 2] as number));
				const far =
					c * ((x[i - 2] as number) + (x[i + 3] as number)) + d * ((x[i - 3] as number) + (x[i + 4] as number));
				peak = Math.max(peak, Math.abs(near + far));
			}
			if (peak > (out[i] as number)) out[i] = peak;
		}
	return out;
}

/**
 * What each moment of a sound is turned down by (1: not at all) so that none of it, turned up by `gain`, is over the
 * most there can be.
 */
function holding(peaks: Float32Array, rate: number, gain: number): Float32Array {
	const { most, ahead, after } = FILM_LEVEL;
	const held = new Float32Array(peaks.length);
	// Back from the end, so that by the time a peak comes it's been turned down for.
	const down = 1 / (rate * ahead);
	let v = 1;
	for (let i = held.length - 1; i >= 0; i--) {
		const peak = (peaks[i] as number) * gain;
		v = Math.min(v + down, peak > most ? most / peak : 1);
		held[i] = v;
	}
	const up = 1 - Math.exp(-1 / (rate * after));
	v = 1;
	for (let i = 0; i < held.length; i++) {
		v = Math.min(held[i] as number, v + (1 - v) * up);
		held[i] = v;
	}
	return held;
}

/**
 * Bring a film's sound (its channels, changed where they are) to the loudness they all have: see `FILM_LEVEL`. Says
 * by how much it was turned up, and the most any moment of it was held back (dB).
 */
export function evenOut(channels: readonly Float32Array[], rate: number): { up: number; held: number } {
	let was = { up: 0, lufs: loudness(channels, rate) };
	// (Nothing to be heard in it.)
	if (!Number.isFinite(was.lufs)) return { up: 0, held: 0 };
	const furthest = peaks(channels);
	let up = FILM_LEVEL.lufs - was.lufs;
	let gain = 1;
	let held: Float32Array = new Float32Array(0);
	// What's held back is some of how loud it is, so each dB it's turned up is worth a little less than one: it takes a
	// few goes to come out right.
	for (let go = 0; go < 6; go++) {
		gain = 10 ** (up / 20);
		held = holding(furthest, rate, gain);
		const now = { up, lufs: loudness(channels, rate, gain, held) };
		const off = FILM_LEVEL.lufs - now.lufs;
		if (Math.abs(off) < 0.05) break;
		up += off / Math.max(0.2, (now.lufs - was.lufs) / (now.up - was.up));
		was = now;
	}
	let least = 1;
	for (const x of channels) for (let i = 0; i < x.length; i++) x[i] = (x[i] as number) * gain * (held[i] as number);
	for (const v of held) least = Math.min(least, v);
	return { up: 20 * Math.log10(gain), held: -20 * Math.log10(least) };
}
