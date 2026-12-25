/**
 * The place a fight's in, as it rings: a street, whose echo comes back a moment later off the fronts across it and
 * takes its time to die away, and a room, close and boxy and soon over. Both are made in code, once, with the audio
 * context, and run from then on: going in under a roof only fades one into the other (`Place.set`). What's meant for
 * the player's own ear (the match's calls, the menus, `CENTRE`) is in no place, and has none of it.
 */

/**
 * How each rings: for how long (s), when the first of it comes back, and how many plain returns there are after that
 * one before it's all a wash; how much of its edge that has lost by the end (0: all of it, 1: none); and how much of
 * a sound is sent to it. Measured on a jab landing, against the blow itself: the street's first return is some 25 dB
 * under it.
 */
export const PLACES = {
	street: { seconds: 1.3, first: 0.055, returns: 6, edge: 0.12, send: 0.42 },
	room: { seconds: 0.42, first: 0.009, returns: 9, edge: 0.35, send: 1.3 },
} as const;

export type PlaceName = keyof typeof PLACES;

/**
 * A place's echo as one ear has it, written into `out` (at this rate, samples a second): a few plain returns off its
 * walls, then the wash of the rest of them, dying away.
 */
export function echoOf(place: PlaceName, rate: number, out: Float32Array): void {
	const { seconds, first, returns, edge } = PLACES[place];
	const n = Math.floor(rate * seconds);
	const from = Math.floor(rate * first);
	let wash = 0;
	for (let i = from; i < n; i++) {
		const left = 1 - (i - from) / (n - from);
		// (The top of it goes first, as it does off every wall it meets.)
		wash += (Math.random() * 2 - 1 - wash) * (edge + (1 - edge) * left);
		out[i] = wash * left ** 3 * 0.5;
	}
	for (let k = 0; k < returns; k++) {
		const at = Math.floor(rate * (first + (k * 0.031 + 0.013 * Math.random()) * (seconds / 1.2)));
		if (at < n) out[at] = (out[at] as number) + (Math.random() < 0.5 ? -1 : 1) * 0.8 * 0.7 ** k;
	}
}

/** What rings, on any audio context: everything put `in` comes out as it is, and again as the place gives it back. */
export class Place {
	readonly in: GainNode;
	private readonly sends: Record<PlaceName, AudioParam>;
	private readonly was: Record<PlaceName, number> = { street: 0, room: 0 };

	constructor(ctx: BaseAudioContext, out: AudioNode) {
		this.in = ctx.createGain();
		this.in.connect(out);
		const ring = (place: PlaceName) => {
			const buffer = ctx.createBuffer(2, Math.floor(ctx.sampleRate * PLACES[place].seconds), ctx.sampleRate);
			for (let ear = 0; ear < 2; ear++) echoOf(place, ctx.sampleRate, buffer.getChannelData(ear));
			const echo = ctx.createConvolver();
			echo.buffer = buffer;
			const send = ctx.createGain();
			send.gain.value = 0;
			this.in.connect(send).connect(echo).connect(out);
			return send.gain;
		};
		this.sends = { street: ring("street"), room: ring("room") };
	}

	/** How much of a street it is, and of a room (0..1 each), from `at` (context time) on. */
	set(street: number, room: number, at: number): void {
		for (const [place, much] of [
			["street", street],
			["room", room],
		] as const) {
			const to = much * PLACES[place].send;
			if (Math.abs(to - this.was[place]) < 0.001 && (to > 0 || this.was[place] === 0)) continue;
			this.was[place] = to;
			this.sends[place].setTargetAtTime(to, at, 0.12);
		}
	}
}
