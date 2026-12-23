/**
 * An audio context to look into. Nothing plays: every node that's made is written down, with what each of its
 * settings was told to do and where it was connected to, so a recipe can be checked for what it would have played.
 */

export interface Param {
	value: number;
	/** What it was told to go to, and when (context time, seconds), in the order it was told. */
	moves: { to: number; at: number }[];
	/** Made to swing by another node's output. */
	driven: boolean;
}

export interface Made {
	kind: string;
	/** An oscillator's wave, or a filter's kind. */
	type: string;
	params: Record<string, Param>;
	/** What it's connected to. */
	to: (Made | Param)[];
	loop: boolean;
	buffer: unknown;
	started: number | null;
	stopped: number | null;
}

const PARAMS: Record<string, readonly string[]> = {
	Gain: ["gain"],
	Oscillator: ["frequency", "detune"],
	BiquadFilter: ["frequency", "Q", "gain", "detune"],
	BufferSource: ["playbackRate", "detune"],
	StereoPanner: ["pan"],
	DynamicsCompressor: ["threshold", "knee", "ratio", "attack", "release"],
	Delay: ["delayTime"],
	Convolver: [],
	WaveShaper: [],
	Analyser: [],
	ChannelMerger: [],
	ChannelSplitter: [],
};

const isParam = (x: Made | Param): x is Param => "moves" in x;

export function fakeAudio(sampleRate = 200) {
	const made: Made[] = [];
	const param = (): Param => {
		const p: Param & Record<string, unknown> = { value: 0, moves: [], driven: false };
		const to = (v: number, at: number) => {
			if (!Number.isFinite(v) || !Number.isFinite(at))
				throw new TypeError("a setting was told something that isn't a number");
			p.moves.push({ to: v, at });
			return p;
		};
		for (const how of ["setValueAtTime", "linearRampToValueAtTime", "setTargetAtTime"]) p[how] = to;
		p.exponentialRampToValueAtTime = (v: number, at: number) => {
			if (!(v > 0)) throw new RangeError("an exponential ramp can't get to zero");
			return to(v, at);
		};
		p.cancelScheduledValues = (at: number) => {
			p.moves = p.moves.filter((m) => m.at < at);
			return p;
		};
		return p;
	};
	const node = (kind: string): Made => {
		const params = Object.fromEntries((PARAMS[kind] ?? []).map((n) => [n, param()]));
		const n: Made & Record<string, unknown> = {
			kind,
			type: "",
			params,
			to: [],
			loop: false,
			buffer: null,
			started: null,
			stopped: null,
			...params,
			connect(other: Made | Param) {
				n.to.push(other);
				if (isParam(other)) other.driven = true;
				return other;
			},
			disconnect() {
				n.to.length = 0;
			},
			start(at = 0) {
				n.started = at;
			},
			stop(at = 0) {
				n.stopped = at;
			},
		};
		made.push(n);
		return n;
	};
	const ctx: Record<string, unknown> = {
		currentTime: 0,
		sampleRate,
		state: "running",
		destination: node("Destination"),
		createBuffer: (channels: number, length: number, rate: number) => {
			const data = Array.from({ length: channels }, () => new Float32Array(length));
			return { numberOfChannels: channels, length, sampleRate: rate, getChannelData: (c: number) => data[c] };
		},
		suspend: async () => {
			ctx.state = "suspended";
		},
		resume: async () => {
			ctx.state = "running";
		},
	};
	for (const kind of Object.keys(PARAMS)) ctx[`create${kind}`] = () => node(kind);
	return { ctx: ctx as unknown as BaseAudioContext, made };
}

/**
 * An offline context of the same kind: it renders nothing, but goes about it as a real one does, on through its time,
 * stopping wherever it was told to (at every 128th sample, as they do) until it's told to go on. `all` is each that
 * was made, with what was made in it.
 */
export function fakeOffline() {
	const all: ReturnType<typeof fakeAudio>[] = [];
	class Offline {
		constructor(channels: number, length: number, rate: number) {
			const { ctx, made } = fakeAudio(rate);
			const stops: { frame: number; go: () => void }[] = [];
			let goOn = () => {};
			Object.assign(ctx, {
				suspend: (t: number) => {
					const frame = Math.ceil(Math.floor(t * rate) / 128) * 128;
					if (frame >= length || stops.some((s) => s.frame === frame))
						return Promise.reject(new Error(`it can't stop at ${t}`));
					return new Promise<void>((go) => stops.push({ frame, go }));
				},
				resume: () => {
					goOn();
					return Promise.resolve();
				},
				startRendering: async () => {
					for (const { frame, go } of stops.sort((a, b) => a.frame - b.frame)) {
						(ctx as unknown as { currentTime: number }).currentTime = frame / rate;
						const on = new Promise<void>((resolve) => {
							goOn = resolve;
						});
						go();
						await on;
					}
					return ctx.createBuffer(channels, length, rate);
				},
			});
			all.push({ ctx, made });
			// biome-ignore lint/correctness/noConstructorReturn: a stand-in, all of it.
			return ctx;
		}
	}
	return { Offline, all };
}

/** The most a setting was ever told to be. */
export const most = (p: Param | undefined) => Math.max(...(p?.moves ?? []).map((m) => m.to), p?.value ?? 0);
