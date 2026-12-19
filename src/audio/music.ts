/**
 * Fight music, generated: the tracks in tracks.ts, played. Each bar is worked
 * out as it comes (`compose`), with the parts in as far as `intensity` has
 * brought them, and laid down a little ahead of the clock. A piece carries
 * on through a match (quieter between rounds, waiting through a pause: see
 * `Sfx.setMusic`), and a new match is a new piece, on the next track.
 */

import { compose, type Note, TRACKS, type Track } from "./tracks";

/** How loud each instrument is at full level (before the music's own level). */
const MIX = {
	kick: 0.48,
	snare: 0.2,
	hat: 0.03,
	open: 0.04,
	perc: 0.07,
	tom: 0.24,
	bass: 0.18,
	pad: 0.028,
	lead: 0.05,
} as const;

export class Music {
	private playing = false;
	private nextTime = 0;
	/** Sixteenths into the piece (it carries on from here when started again). */
	private step = 0;
	private track: Track = TRACKS[0] as Track;
	private seed = 1;
	/** The bar being played, worked out as it began: its notes, by the sixteenth they fall on. */
	private bar: Note[][] = [];
	/** 0 (between rounds: the pad, a soft kick) to 1 (the deciding moments: everything, an octave up). */
	intensity = 0.5;
	private readonly noise: AudioBuffer;
	private readonly bus: GainNode;

	constructor(
		private readonly ctx: BaseAudioContext,
		out: AudioNode,
	) {
		this.bus = ctx.createGain();
		this.bus.gain.value = 0;
		this.bus.connect(out);
		const len = Math.floor(ctx.sampleRate * 0.5);
		this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
		const data = this.noise.getChannelData(0);
		for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
	}

	get on(): boolean {
		return this.playing;
	}

	/** The track playing, by name. */
	get trackName(): string {
		return this.track.name;
	}

	/** A new piece: this track, from its first bar, going its own way (`seed`). */
	begin(track: Track, seed: number): void {
		this.track = track;
		this.seed = seed;
		this.step = 0;
		this.bar = [];
	}

	/** Play on from where it was (fading in). */
	start(): void {
		if (this.playing) return;
		this.playing = true;
		this.nextTime = this.ctx.currentTime + 0.05;
		const t = this.ctx.currentTime;
		this.bus.gain.cancelScheduledValues(t);
		this.bus.gain.setValueAtTime(Math.max(0.0001, this.bus.gain.value), t);
		this.bus.gain.linearRampToValueAtTime(1, t + 0.4);
	}

	/** Stop, fading out over a moment, keeping its place. */
	stop(fade = 0.5): void {
		if (!this.playing) return;
		this.playing = false;
		const t = this.ctx.currentTime;
		this.bus.gain.cancelScheduledValues(t);
		this.bus.gain.setValueAtTime(this.bus.gain.value, t);
		this.bus.gain.linearRampToValueAtTime(0, t + fade);
	}

	private get sixteenth(): number {
		return 60 / this.track.tempo / 4;
	}

	/** Call often (every frame): lays down what's coming up in the next fifth of a second. */
	update(): void {
		if (!this.playing) return;
		// (A tab left in the background falls behind: skip ahead rather than play a burst of old notes.)
		if (this.nextTime < this.ctx.currentTime - 0.1) this.nextTime = this.ctx.currentTime + 0.02;
		while (this.nextTime < this.ctx.currentTime + 0.2) {
			this.playStep(this.nextTime);
			this.nextTime += this.sixteenth;
		}
	}

	/** Lay down `seconds` of it from now, at the intensity it has (offline: to check it). */
	render(seconds: number): void {
		this.playing = true;
		this.bus.gain.value = 1;
		for (let t = this.ctx.currentTime + 0.01; t < seconds; t += this.sixteenth) this.playStep(t);
	}

	/** Lay it down from one time to another (seconds on the context's clock: a film's sound being rendered). */
	renderBetween(from: number, to: number): void {
		this.bus.gain.setValueAtTime(0, from);
		this.bus.gain.linearRampToValueAtTime(1, from + 0.4);
		this.bus.gain.setValueAtTime(1, Math.max(from + 0.4, to - 0.5));
		this.bus.gain.linearRampToValueAtTime(0, to);
		for (let t = from + 0.05; t < to; t += this.sixteenth) this.playStep(t);
	}

	private playStep(t: number): void {
		const s = this.step % 16;
		if (s === 0 || this.bar.length === 0) {
			// A new bar: worked out now, at the intensity it has now.
			this.bar = Array.from({ length: 16 }, () => []);
			for (const n of compose(this.track, Math.floor(this.step / 16), this.intensity, this.seed))
				this.bar[n.step]?.push(n);
		}
		for (const n of this.bar[s] ?? []) this.play(n, t);
		this.step++;
	}

	private play(n: Note, t: number): void {
		const level = n.level * MIX[n.inst];
		const dur = n.len * this.sixteenth;
		switch (n.inst) {
			case "kick":
				this.kick(t, level);
				break;
			case "snare":
				this.hit(t, "bandpass", 1800, level, 0.12);
				this.drum(t, 190, level * 0.4, 0.08);
				break;
			case "hat":
				this.hit(t, "highpass", 7000, level, 0.035);
				break;
			case "open":
				this.hit(t, "highpass", 6500, level, 0.16);
				break;
			case "perc":
				this.hit(t, "bandpass", 2600, level, 0.04);
				break;
			case "tom":
				this.drum(t, 135, level, 0.2);
				this.hit(t, "lowpass", 900, level * 0.25, 0.05);
				break;
			case "bass":
				this.voice(t, this.track.bassWave, n.freq, level, Math.max(dur * 0.9, this.sixteenth * 1.8), 520);
				break;
			case "pad":
				this.pad(t, n.freq, level, dur);
				break;
			case "lead":
				this.voice(t, this.track.lead, n.freq, level, dur * 0.95, 2400);
				break;
		}
	}

	private kick(t: number, peak: number): void {
		const o = this.ctx.createOscillator();
		o.frequency.setValueAtTime(150, t);
		o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
		const g = this.ctx.createGain();
		g.gain.setValueAtTime(Math.max(0.0002, peak), t);
		g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
		o.connect(g).connect(this.bus);
		o.start(t);
		o.stop(t + 0.18);
	}

	/** A skin: a tone dropping in pitch (a tom, the body of a snare). */
	private drum(t: number, freq: number, peak: number, dur: number): void {
		const o = this.ctx.createOscillator();
		o.frequency.setValueAtTime(freq * 1.6, t);
		o.frequency.exponentialRampToValueAtTime(freq, t + 0.03);
		o.frequency.exponentialRampToValueAtTime(freq * 0.7, t + dur);
		const g = this.ctx.createGain();
		g.gain.setValueAtTime(Math.max(0.0002, peak), t);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		o.connect(g).connect(this.bus);
		o.start(t);
		o.stop(t + dur + 0.02);
	}

	private hit(t: number, type: BiquadFilterType, freq: number, peak: number, dur: number): void {
		const src = this.ctx.createBufferSource();
		src.buffer = this.noise;
		const f = this.ctx.createBiquadFilter();
		f.type = type;
		f.frequency.value = freq;
		const g = this.ctx.createGain();
		g.gain.setValueAtTime(Math.max(0.0002, peak), t);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		src.connect(f).connect(g).connect(this.bus);
		src.start(t, Math.random() * 0.2);
		src.stop(t + dur + 0.02);
	}

	private voice(t: number, type: OscillatorType, freq: number, peak: number, dur: number, cutoff: number): void {
		const o = this.ctx.createOscillator();
		o.type = type;
		o.frequency.value = freq;
		const f = this.ctx.createBiquadFilter();
		f.type = "lowpass";
		f.frequency.setValueAtTime(cutoff, t);
		f.frequency.exponentialRampToValueAtTime(cutoff * 0.35, t + dur);
		const g = this.ctx.createGain();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.008);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		o.connect(f).connect(g).connect(this.bus);
		o.start(t);
		o.stop(t + dur + 0.02);
	}

	/** A held chord note: two saws a hair apart, darkened, swelling in and dying away with the bar. */
	private pad(t: number, freq: number, peak: number, dur: number): void {
		const f = this.ctx.createBiquadFilter();
		f.type = "lowpass";
		f.frequency.value = 900;
		const g = this.ctx.createGain();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.min(0.25, dur * 0.3));
		g.gain.setValueAtTime(Math.max(0.0002, peak), t + dur * 0.7);
		g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		for (const off of [-6, 7]) {
			const o = this.ctx.createOscillator();
			o.type = "sawtooth";
			o.frequency.value = freq;
			o.detune.value = off;
			o.connect(f);
			o.start(t);
			o.stop(t + dur + 0.02);
		}
		f.connect(g).connect(this.bus);
	}
}
