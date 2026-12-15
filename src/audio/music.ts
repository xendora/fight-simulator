/**
 * Fight music, generated: a short driving loop of kick, snare, hats, a bass
 * line and the odd stab, sequenced a little ahead of the clock. It picks up
 * (busier hats, a higher bass) when the fight is at its tensest.
 */

const TEMPO = 126;
const STEP = 60 / TEMPO / 4;
/** D minor, as semitones above D. */
const BASS = [0, 0, 0, 0, 3, 3, -2, -2, 0, 0, 0, 0, 5, 5, 7, 3];
const STABS = [12, 15, 19, 17, 15, 12, 10, 12];

export class Music {
	private playing = false;
	private nextTime = 0;
	private step = 0;
	/** 0 (the usual drive) to 1 (the deciding moments). */
	intensity = 0;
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

	start(): void {
		if (this.playing) return;
		this.playing = true;
		this.step = 0;
		this.nextTime = this.ctx.currentTime + 0.05;
		const t = this.ctx.currentTime;
		this.bus.gain.cancelScheduledValues(t);
		this.bus.gain.setValueAtTime(Math.max(0.0001, this.bus.gain.value), t);
		this.bus.gain.linearRampToValueAtTime(1, t + 0.4);
	}

	/** Stop, fading out over a moment (a knockout cuts the music short). */
	stop(fade = 0.5): void {
		if (!this.playing) return;
		this.playing = false;
		const t = this.ctx.currentTime;
		this.bus.gain.cancelScheduledValues(t);
		this.bus.gain.setValueAtTime(this.bus.gain.value, t);
		this.bus.gain.linearRampToValueAtTime(0, t + fade);
	}

	/** Call often (every frame): queues the notes coming up in the next fifth of a second. */
	update(): void {
		if (!this.playing) return;
		// (A tab left in the background falls behind: skip ahead rather than play a burst of old notes.)
		if (this.nextTime < this.ctx.currentTime - 0.1) this.nextTime = this.ctx.currentTime + 0.02;
		while (this.nextTime < this.ctx.currentTime + 0.2) {
			this.playStep(this.step, this.nextTime);
			this.step = (this.step + 1) % 128;
			this.nextTime += STEP;
		}
	}

	/** Schedule `seconds` of the loop from now (for rendering it offline). */
	render(seconds: number): void {
		this.playing = true;
		this.bus.gain.value = 1;
		let t = this.ctx.currentTime + 0.01;
		for (let i = 0; t < seconds; i++, t += STEP) this.playStep(i % 128, t);
	}

	/** Schedule the loop from one time to another (seconds on the context's clock: a film's sound being rendered). */
	renderBetween(from: number, to: number): void {
		this.bus.gain.setValueAtTime(0, from);
		this.bus.gain.linearRampToValueAtTime(1, from + 0.4);
		this.bus.gain.setValueAtTime(1, Math.max(from + 0.4, to - 0.5));
		this.bus.gain.linearRampToValueAtTime(0, to);
		let i = 0;
		for (let t = from + 0.05; t < to; t += STEP) this.playStep(i++ % 128, t);
	}

	private playStep(i: number, t: number): void {
		const s = i % 16;
		const bar = Math.floor(i / 16);
		const hot = this.intensity > 0.5;
		if (s % 4 === 0) this.kick(t);
		if (s === 4 || s === 12) this.snare(t);
		if (s % 2 === 0 || hot) this.hat(t, s % 4 === 2 ? 0.05 : 0.028);
		// Bass: a note per 8th, following the bar's pattern.
		if (s % 2 === 0) {
			const semis = (BASS[(bar * 2 + Math.floor(s / 8)) % BASS.length] as number) + (hot && s % 4 === 2 ? 12 : 0);
			this.bass(t, 73.42 * 2 ** (semis / 12));
		}
		// A stab on the off-beat every other bar.
		if (bar % 2 === 1 && (s === 6 || s === 14)) {
			this.stab(t, 146.83 * 2 ** ((STABS[(bar + (s === 14 ? 1 : 0)) % STABS.length] as number) / 12));
		}
	}

	private kick(t: number): void {
		const o = this.ctx.createOscillator();
		o.frequency.setValueAtTime(150, t);
		o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
		const g = this.ctx.createGain();
		g.gain.setValueAtTime(0.5, t);
		g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
		o.connect(g).connect(this.bus);
		o.start(t);
		o.stop(t + 0.18);
	}

	private hit(t: number, type: BiquadFilterType, freq: number, peak: number, dur: number): void {
		const src = this.ctx.createBufferSource();
		src.buffer = this.noise;
		const f = this.ctx.createBiquadFilter();
		f.type = type;
		f.frequency.value = freq;
		const g = this.ctx.createGain();
		g.gain.setValueAtTime(peak, t);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		src.connect(f).connect(g).connect(this.bus);
		src.start(t, Math.random() * 0.2);
		src.stop(t + dur + 0.02);
	}

	private snare(t: number): void {
		this.hit(t, "bandpass", 1800, 0.22, 0.12);
	}

	private hat(t: number, peak: number): void {
		this.hit(t, "highpass", 7000, peak, 0.035);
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
		g.gain.exponentialRampToValueAtTime(peak, t + 0.008);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		o.connect(f).connect(g).connect(this.bus);
		o.start(t);
		o.stop(t + dur + 0.02);
	}

	private bass(t: number, freq: number): void {
		this.voice(t, "sawtooth", freq, 0.2, STEP * 1.8, 520);
	}

	private stab(t: number, freq: number): void {
		this.voice(t, "square", freq, 0.07, STEP * 2.5, 2200);
		this.voice(t, "square", freq * 1.5, 0.045, STEP * 2.5, 2200);
	}
}
