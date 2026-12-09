import type { SimEvent } from "../sim/events";

/**
 * A handful of impact sounds synthesised with Web Audio: no sound files.
 * A stand-in until the full audio pass in Phase 5.
 */
export class Sfx {
	volume = 0.6;
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private noise: AudioBuffer | null = null;

	constructor(target: Window) {
		// Browsers only allow audio after the player has pressed something.
		const unlock = () => {
			this.ensure();
			void this.ctx?.resume();
		};
		target.addEventListener("keydown", unlock);
		target.addEventListener("pointerdown", unlock);
	}

	private ensure(): AudioContext | null {
		if (this.ctx) return this.ctx;
		if (typeof AudioContext === "undefined") return null;
		const ctx = new AudioContext();
		this.master = ctx.createGain();
		this.master.connect(ctx.destination);
		const len = Math.floor(ctx.sampleRate * 0.5);
		this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
		const data = this.noise.getChannelData(0);
		for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
		this.ctx = ctx;
		return ctx;
	}

	handle(events: readonly SimEvent[]): void {
		if (this.ctx?.state !== "running" || !this.master) return;
		this.master.gain.value = this.volume;
		for (const e of events) {
			switch (e.type) {
				case "attack":
					this.whoosh(0.12);
					break;
				case "hit":
					this.thump(0.35 + e.strength * 0.65, e.counter);
					break;
				case "block":
					this.click(0.4 + e.strength * 0.3);
					break;
				case "parry":
					this.ring();
					break;
				case "knockdown":
					this.thump(0.5, false, 55);
					break;
				case "ko":
					this.boom();
					break;
				case "dodge":
				case "grab":
					this.whoosh(0.08);
					break;
				case "grabbed":
					this.click(0.5);
					break;
				case "finish":
					this.whoosh(0.16);
					break;
				case "chargeStart":
					// Rising whine while the charge builds.
					this.tone("sawtooth", 110, 440, 0.05, 0.65);
					this.tone("sine", 220, 880, 0.08, 0.65);
					break;
				case "chargeRelease":
					this.whoosh(0.12 + 0.12 * e.power);
					break;
				case "guardBreak":
					this.noiseBurst(0.6, 0.18, "lowpass", 1400);
					this.thump(0.9, true, 50);
					break;
				case "stomp":
					this.whoosh(0.1);
					break;
				case "pounce":
					this.whoosh(0.18);
					break;
				case "smash":
					// Crumbling masonry: a low thud and a long gritty crash.
					this.thump(0.5 + 0.5 * e.strength, false, 40);
					this.noiseBurst(0.4 + 0.4 * e.strength, 0.35 + Math.min(0.5, e.chunks * 0.05), "lowpass", 900);
					this.noiseBurst(0.25, 0.25, "bandpass", 2400, 0.7);
					break;
				case "propLift":
					this.whoosh(0.06);
					break;
				case "propThrow":
					this.whoosh(0.22);
					break;
				case "propHit":
					// A clang off metal, a knock off wood or concrete; a crash when it breaks.
					this.noiseBurst(0.3 + 0.3 * e.strength, e.broke ? 0.4 : 0.12, "bandpass", 1600, 1.2);
					this.tone("square", 420 + 200 * e.strength, 180, 0.06 + 0.06 * e.strength, 0.18);
					if (e.broke) this.thump(0.6, false, 60);
					break;
				case "land":
					this.thump(0.25 + 0.45 * e.strength, false, 50);
					break;
				case "slam":
					this.thump(0.6 + 0.4 * e.strength, false, 45);
					this.noiseBurst(0.35, 0.2, "lowpass", 500);
					break;
				case "stompImpact":
					this.thump(0.5 + 0.5 * e.power, false, 38);
					this.noiseBurst(0.3 + 0.5 * e.power, 0.25 + 0.4 * e.power, "lowpass", 380);
					break;
				case "grabBreak":
					this.click(0.9);
					this.whoosh(0.1);
					break;
			}
		}
	}

	private noiseBurst(gain: number, duration: number, filter: BiquadFilterType, freq: number, q = 1): void {
		const ctx = this.ctx as AudioContext;
		const src = ctx.createBufferSource();
		src.buffer = this.noise;
		const f = ctx.createBiquadFilter();
		f.type = filter;
		f.frequency.value = freq;
		f.Q.value = q;
		const g = ctx.createGain();
		const t = ctx.currentTime;
		g.gain.setValueAtTime(gain, t);
		g.gain.exponentialRampToValueAtTime(0.001, t + duration);
		src
			.connect(f)
			.connect(g)
			.connect(this.master as GainNode);
		src.start(t);
		src.stop(t + duration + 0.02);
	}

	private tone(type: OscillatorType, from: number, to: number, gain: number, duration: number): void {
		const ctx = this.ctx as AudioContext;
		const o = ctx.createOscillator();
		o.type = type;
		const t = ctx.currentTime;
		o.frequency.setValueAtTime(from, t);
		o.frequency.exponentialRampToValueAtTime(to, t + duration);
		const g = ctx.createGain();
		g.gain.setValueAtTime(gain, t);
		g.gain.exponentialRampToValueAtTime(0.001, t + duration);
		o.connect(g).connect(this.master as GainNode);
		o.start(t);
		o.stop(t + duration + 0.02);
	}

	private thump(strength: number, counter: boolean, low = 70): void {
		this.noiseBurst(0.5 * strength, 0.09, "bandpass", counter ? 1800 : 1100, 0.8);
		this.tone("sine", low * 2, low * 0.6, 0.9 * strength, 0.16 + strength * 0.08);
		if (counter) this.tone("square", 220, 110, 0.12, 0.12);
	}

	private click(strength: number): void {
		this.noiseBurst(0.35 * strength, 0.05, "highpass", 2500);
		this.tone("triangle", 700, 500, 0.25 * strength, 0.06);
	}

	private ring(): void {
		this.tone("sine", 1250, 1180, 0.35, 0.45);
		this.tone("sine", 1880, 1800, 0.2, 0.35);
		this.noiseBurst(0.3, 0.06, "highpass", 3000);
	}

	private whoosh(gain: number): void {
		const ctx = this.ctx as AudioContext;
		const src = ctx.createBufferSource();
		src.buffer = this.noise;
		const f = ctx.createBiquadFilter();
		f.type = "bandpass";
		f.Q.value = 1.5;
		const t = ctx.currentTime;
		f.frequency.setValueAtTime(400, t);
		f.frequency.exponentialRampToValueAtTime(1600, t + 0.12);
		const g = ctx.createGain();
		g.gain.setValueAtTime(0.001, t);
		g.gain.exponentialRampToValueAtTime(gain, t + 0.04);
		g.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
		src
			.connect(f)
			.connect(g)
			.connect(this.master as GainNode);
		src.start(t);
		src.stop(t + 0.16);
	}

	private boom(): void {
		this.tone("sine", 90, 35, 1, 0.8);
		this.noiseBurst(0.6, 0.5, "lowpass", 600);
	}
}
