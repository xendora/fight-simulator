/**
 * A movie's score, generated: low strings, war drums and a driving figure
 * under them, in B minor. How hard it drives is one number (`Beat.score`,
 * 0 to 1), and the parts come in one by one as it rises: a held note and a
 * slow drum in a stand-off, then the drums proper and the figure, then the
 * chords over it, and flat out, everything an octave up.
 *
 * It's laid down step by step a little ahead of the clock, live or offline.
 */
const TEMPO = 143;
const STEP = 60 / TEMPO / 4;
/** Two bars on each: B, G, E, F sharp (hertz, the octave of the lowest string). */
const ROOTS = [61.74, 49.0, 41.2, 46.25];
/** The figure, as semitones over B, sixteen to a bar (two bars of it). */
const FIGURE = [0, 0, 7, 0, 3, 0, 2, 0, 0, 0, 7, 0, 8, 7, 3, 2, 0, 0, 7, 0, 3, 0, 2, 0, 0, 0, 10, 8, 7, 3, 2, 3];
/** How hard each of the big drums is struck, sixteen to a bar. */
const DRUMS = [1, 0, 0, 0.45, 0, 0, 0.8, 0, 0, 0.4, 0, 0, 0.85, 0, 0.35, 0.5];

/** From what level each part is in, and by when it's all there. */
const IN = { drums: [0.45, 0.7], figure: [0.5, 0.8], chords: [0.68, 0.9], top: [0.88, 1] } as const;

const ease = (level: number, [from, to]: readonly [number, number]) =>
	Math.max(0, Math.min(1, (level - from) / (to - from)));

export class Score {
	private readonly bus: GainNode;
	private readonly noise: AudioBuffer;
	private step = 0;
	private next = -1;
	/** How hard it's driving. */
	level = 0;

	constructor(
		private readonly ctx: BaseAudioContext,
		out: AudioNode,
	) {
		this.bus = ctx.createGain();
		this.bus.gain.value = 0.55;
		this.bus.connect(out);
		const len = Math.floor(ctx.sampleRate * 0.6);
		this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
		const d = this.noise.getChannelData(0);
		for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
	}

	/** Live: lay down what's coming up in the next fifth of a second. */
	update(): void {
		const now = this.ctx.currentTime;
		if (this.next < now - 0.1) this.next = now + 0.03;
		while (this.next < now + 0.2) {
			this.play(this.step, this.next, this.level);
			this.step = (this.step + 1) % 128;
			this.next += STEP;
		}
	}

	/** Offline: on up to a time, as hard at each moment as `levelAt` says. */
	layTo(until: number, levelAt: (t: number) => number): void {
		if (this.next < 0) this.next = 0.02;
		for (; this.next < until; this.next += STEP) {
			this.play(this.step, this.next, levelAt(this.next));
			this.step = (this.step + 1) % 128;
		}
	}

	/** Silence, now. */
	stop(): void {
		this.bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
	}

	private play(i: number, t: number, level: number): void {
		if (level <= 0.01) return;
		const s = i % 16;
		const bar = Math.floor(i / 16);
		const root = ROOTS[Math.floor(bar / 2) % ROOTS.length] as number;
		// The held note under it all: the lowest strings, and the fifth over them.
		if (s === 0) {
			const held = level < 0.45 ? (ROOTS[0] as number) : root;
			const peak = 0.1 + 0.14 * level;
			this.string(t, held, peak, STEP * 17, 260 + 500 * level, 0.25);
			this.string(t, held * 1.5, peak * 0.55, STEP * 17, 320 + 500 * level, 0.3);
		}
		const drums = ease(level, IN.drums);
		if (drums <= 0) {
			// A stand-off: one slow drum, two beats apart, coming up as it does.
			if (s % 8 === 0) this.drum(t, 58, 0.2 + 0.7 * level, 0.5);
			if (s % 8 === 2) this.drum(t, 52, 0.08 + 0.35 * level, 0.35);
		} else {
			const hit = DRUMS[s] as number;
			if (hit > 0) this.drum(t, 64 - 8 * hit, hit * (0.35 + 0.45 * drums), 0.28 + 0.2 * hit);
			// (The skins on the off-beat, and a run of them into every fourth bar.)
			if (s === 4 || s === 12) this.skin(t, 0.2 * drums);
			if (bar % 4 === 3 && s >= 10) this.skin(t, 0.06 + 0.03 * (s - 9) * drums);
		}
		// (And over it, dry and high, what keeps it running: every other step, then every one.)
		if (drums > 0 && (s % 2 === 0 || level > 0.8)) this.shake(t, (s % 4 === 2 ? 0.11 : 0.06) * (0.5 + 0.5 * level));
		const figure = ease(level, IN.figure);
		if (figure > 0) {
			const semis = FIGURE[i % 32] as number;
			const top = ease(level, IN.top);
			if (s % 2 === 0 || top > 0 || level > 0.75) {
				const accent = s % 4 === 0 ? 1 : 0.65;
				const f = 123.47 * 2 ** (semis / 12);
				this.string(t, f, 0.11 * figure * accent, STEP * 1.5, 900 + 900 * figure, 0.008);
				if (top > 0) this.string(t, f * 2, 0.05 * top * accent, STEP * 1.3, 2600, 0.006);
			}
		}
		const chords = ease(level, IN.chords);
		if (chords > 0 && s === 0 && bar % 2 === 0) {
			// Low brass: the chord struck and left to swell.
			for (const [mult, part] of [
				[2, 1],
				[3, 0.7],
				[4, 0.6],
				[bar % 8 === 2 || bar % 8 === 6 ? 5.04 : 4.76, 0.5],
			] as const)
				this.string(t, root * mult, 0.085 * chords * part, STEP * 26, 1100, 0.06);
			if (level > 0.8) this.crash(t, 0.2 * chords);
		}
	}

	/** A bowed note: two saws a hair apart, darkened, swelling in over `attack`. */
	private string(t: number, freq: number, peak: number, dur: number, cutoff: number, attack: number): void {
		const ctx = this.ctx;
		const f = ctx.createBiquadFilter();
		f.type = "lowpass";
		f.frequency.setValueAtTime(cutoff, t);
		f.frequency.exponentialRampToValueAtTime(Math.max(80, cutoff * 0.5), t + dur);
		const g = ctx.createGain();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
		g.gain.setValueAtTime(Math.max(0.0002, peak), t + Math.max(attack, dur * 0.6));
		g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		for (const off of [-5, 6]) {
			const o = ctx.createOscillator();
			o.type = "sawtooth";
			o.frequency.value = freq;
			o.detune.value = off;
			o.connect(f);
			o.start(t);
			o.stop(t + dur + 0.02);
		}
		f.connect(g).connect(this.bus);
	}

	/** A big drum: the skin's drop in pitch, and the stick. */
	private drum(t: number, freq: number, peak: number, dur: number): void {
		const o = this.ctx.createOscillator();
		o.frequency.setValueAtTime(freq * 2.4, t);
		o.frequency.exponentialRampToValueAtTime(freq, t + 0.06);
		o.frequency.exponentialRampToValueAtTime(freq * 0.8, t + dur);
		const g = this.ctx.createGain();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.004);
		g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		o.connect(g).connect(this.bus);
		o.start(t);
		o.stop(t + dur + 0.02);
		this.burst(t, "lowpass", 900, peak * 0.4, 0.05);
	}

	private skin(t: number, peak: number): void {
		this.burst(t, "bandpass", 420, peak, 0.1);
		this.burst(t, "bandpass", 1900, peak * 0.5, 0.06);
	}

	private shake(t: number, peak: number): void {
		this.burst(t, "highpass", 6200, peak, 0.05);
	}

	private crash(t: number, peak: number): void {
		this.burst(t, "highpass", 5200, peak, 0.55);
	}

	private burst(t: number, type: BiquadFilterType, freq: number, peak: number, dur: number): void {
		const src = this.ctx.createBufferSource();
		src.buffer = this.noise;
		const f = this.ctx.createBiquadFilter();
		f.type = type;
		f.frequency.value = freq;
		const g = this.ctx.createGain();
		g.gain.setValueAtTime(Math.max(0.0002, peak), t);
		g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		src.connect(f).connect(g).connect(this.bus);
		src.start(t, Math.random() * 0.04);
		src.stop(t + dur + 0.01);
	}
}
