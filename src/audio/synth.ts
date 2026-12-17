/**
 * Every sound in the game, generated: no sound files. Each recipe builds a
 * short graph of oscillators and filtered noise on whatever audio context
 * it's given, so the same recipes play live in the game and can be rendered
 * offline to check them.
 */

/** Where a sound plays from: left-right (-1..1) and how loud (0..1). */
export interface Voice {
	pan: number;
	level: number;
}

export const CENTRE: Voice = { pan: 0, level: 1 };

/** What something that gets hit is made of. */
export type Material = "metal" | "wood" | "concrete" | "glass";

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

export class Synth {
	private readonly noise: AudioBuffer;
	/**
	 * Seconds from now that what's asked for is played (0: at once). Rendering
	 * offline (a film's sound), everything is laid down at its own time.
	 */
	when = 0;

	constructor(
		readonly ctx: BaseAudioContext,
		readonly out: AudioNode,
	) {
		const len = Math.floor(ctx.sampleRate * 1.5);
		this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
		const data = this.noise.getChannelData(0);
		for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
	}

	// ── Building blocks ────────────────────────────────────────────────

	/** A place in the stereo picture to play into. */
	private at(v: Voice): AudioNode {
		// (Never trust where it came from: a sound must not be able to throw.)
		const g = this.ctx.createGain();
		g.gain.value = Number.isFinite(v.level) ? Math.max(0, Math.min(1, v.level)) : 1;
		const p = this.ctx.createStereoPanner();
		p.pan.value = Number.isFinite(v.pan) ? Math.max(-1, Math.min(1, v.pan)) : 0;
		g.connect(p).connect(this.out);
		return g;
	}

	/** Steel on steel: the edge of it, and the two blades ringing, out of tune with each other. */
	steel(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.2, Math.min(1, strength));
		const base = rand(1500, 2100);
		for (const [mult, peak, dur] of [
			[1, 0.2, 0.5],
			[1.47, 0.16, 0.42],
			[2.09, 0.13, 0.32],
			[2.83, 0.1, 0.22],
			[4.31, 0.07, 0.12],
		] as const)
			this.tone(to, "sine", base * mult, base * mult * 0.995, peak * (0.5 + 0.5 * s), dur * (0.5 + 0.7 * s));
		this.burst(to, "highpass", 5200, 0.3 + 0.25 * s, 0.035);
		this.burst(to, "bandpass", 2600, 0.2 * s, 0.09, { q: 2 });
	}

	/** A blade going through the air: thinner and higher than a fist. */
	swish(v: Voice, weight: number): void {
		const dur = 0.11 + 0.08 * weight;
		this.burst(this.at(v), "bandpass", 1500, 0.35 + 0.25 * weight, dur, {
			q: 2.2,
			sweepTo: 5200,
			attack: dur * 0.4,
		});
	}

	/** The edge of a light blow, for a fight heard close to: skin and cloth, hardly a tenth of a second. */
	crack(v: Voice, strength: number): void {
		const to = this.at(v);
		this.burst(to, "highpass", 4300, 0.3 + 0.25 * strength, 0.04);
		this.burst(to, "bandpass", 2300, 0.28 + 0.2 * strength, 0.055, { q: 0.8 });
	}

	/** A shade, gone to dust: a breath of it. */
	puff(v: Voice): void {
		this.burst(this.at(v), "lowpass", 900, 0.22, 0.28, { sweepTo: 200, attack: 0.02 });
	}

	/** A pitched tone sliding from one frequency to another, fading out. */
	private tone(
		to: AudioNode,
		type: OscillatorType,
		from: number,
		end: number,
		peak: number,
		duration: number,
		delay = 0,
		attack = 0.004,
	): void {
		const ctx = this.ctx;
		const t = ctx.currentTime + this.when + delay;
		const o = ctx.createOscillator();
		o.type = type;
		o.frequency.setValueAtTime(from, t);
		o.frequency.exponentialRampToValueAtTime(Math.max(1, end), t + duration);
		const g = ctx.createGain();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
		g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
		o.connect(g).connect(to);
		o.start(t);
		o.stop(t + duration + 0.03);
	}

	/** A burst of filtered noise, optionally sweeping the filter. */
	private burst(
		to: AudioNode,
		filter: BiquadFilterType,
		freq: number,
		peak: number,
		duration: number,
		opts: { q?: number; sweepTo?: number; delay?: number; attack?: number } = {},
	): void {
		const ctx = this.ctx;
		const t = ctx.currentTime + this.when + (opts.delay ?? 0);
		const src = ctx.createBufferSource();
		src.buffer = this.noise;
		const f = ctx.createBiquadFilter();
		f.type = filter;
		f.Q.value = opts.q ?? 1;
		f.frequency.setValueAtTime(freq, t);
		if (opts.sweepTo) f.frequency.exponentialRampToValueAtTime(opts.sweepTo, t + duration);
		const g = ctx.createGain();
		const attack = opts.attack ?? 0.003;
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
		g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
		src.connect(f).connect(g).connect(to);
		src.start(t, Math.random() * 0.5);
		src.stop(t + duration + 0.03);
	}

	// ── Fighting ───────────────────────────────────────────────────────

	/** A limb cutting the air. `weight` 0 (a jab) to 1 (a big spinning kick): heavier is lower and longer. */
	whoosh(v: Voice, weight: number): void {
		const to = this.at(v);
		const dur = 0.1 + 0.14 * weight;
		this.burst(to, "bandpass", 420 - 120 * weight, 0.7 + 0.5 * weight, dur, {
			q: 1.4,
			sweepTo: 2000 - 900 * weight,
			attack: dur * 0.35,
		});
	}

	/** A blow landing on a body. Strength 0..1: light taps to bone-shaking; a counter adds a sting. */
	hit(v: Voice, strength: number, counter = false, kick = false): void {
		const to = this.at(v);
		const s = Math.max(0.1, Math.min(1, strength));
		// The thump of the body taking it.
		this.tone(to, "sine", 170 - 70 * s, 42, 0.3 + 0.6 * s, 0.11 + 0.12 * s);
		// The smack of the contact.
		this.burst(to, "bandpass", kick ? 800 : 1300, 0.3 + 0.35 * s, 0.045 + 0.04 * s, { q: 0.9 });
		if (s > 0.45) this.burst(to, "highpass", 3200, 0.22 * s, 0.03);
		if (s > 0.7) {
			// The big ones: a low boom under it, and a crunch.
			this.tone(to, "sine", 70, 28, 0.55 * s, 0.34);
			this.burst(to, "lowpass", 500, 0.3 * s, 0.16);
		}
		if (counter) this.tone(to, "square", 340, 150, 0.1, 0.13);
	}

	/** The weight under a blow late in a fight (see HEAT): a drop into the sub, and the ground shaking with it. `power` 0..1. */
	deep(v: Voice, power: number): void {
		const p = Math.max(0, Math.min(1, power));
		if (p <= 0.02) return;
		const to = this.at(v);
		this.tone(to, "sine", 74 - 16 * p, 29, 0.45 * p, 0.16 + 0.3 * p);
		// (Higher up too, or small speakers would have none of it.)
		this.tone(to, "triangle", 150, 52, 0.26 * p, 0.12 + 0.18 * p);
		this.burst(to, "lowpass", 420, 0.3 * p, 0.14 + 0.26 * p, { sweepTo: 80 });
	}

	/** A blow stopped by a guard: duller, with no ring to it. */
	block(v: Voice, strength: number): void {
		const to = this.at(v);
		this.burst(to, "lowpass", 800, 0.28 + 0.2 * strength, 0.06);
		this.tone(to, "triangle", 300, 190, 0.2 + 0.15 * strength, 0.07);
	}

	/** A parry: a bright ring, like a blade turned aside (`level`: how loud, 0..1). */
	parry(v: Voice, level = 1): void {
		const to = this.at({ pan: v.pan, level: v.level * level });
		for (const [mult, peak, dur] of [
			[1, 0.3, 0.55],
			[1.5, 0.16, 0.42],
			[2.76, 0.1, 0.3],
			[4.07, 0.06, 0.2],
		] as const) {
			this.tone(to, "sine", 1150 * mult, 1130 * mult, peak, dur);
		}
		this.burst(to, "highpass", 3500, 0.25, 0.05);
	}

	/** A guard smashed open. */
	guardBreak(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "lowpass", 1600, 0.5, 0.2);
		this.tone(to, "sawtooth", 220, 60, 0.25, 0.25);
		this.hit(v, 0.9, true);
	}

	/** Hands closing on a body. */
	grab(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "lowpass", 1200, 0.3, 0.05);
		this.tone(to, "triangle", 420, 300, 0.16, 0.06);
	}

	/** Power building for a charged strike or jump: a rising whine. */
	charge(v: Voice): void {
		const to = this.at(v);
		this.tone(to, "sawtooth", 110, 440, 0.09, 0.65, 0, 0.3);
		this.tone(to, "sine", 220, 880, 0.14, 0.65, 0, 0.3);
	}

	/**
	 * A thunderclap: the crack of the hands, the boom of the air going out
	 * from them, and the rush of it rolling away down the street. Power 0..1.
	 */
	thunderclap(v: Voice, power: number): void {
		const to = this.at(v);
		const p = Math.max(0, Math.min(1, power));
		// The crack.
		this.burst(to, "highpass", 2400, 0.45 + 0.3 * p, 0.05);
		this.burst(to, "bandpass", 1100, 0.4 + 0.3 * p, 0.07, { q: 0.8 });
		// The boom under it, lower and longer the harder it was.
		this.tone(to, "sine", 130 - 40 * p, 30, 0.5 + 0.45 * p, 0.35 + 0.45 * p);
		this.tone(to, "triangle", 75, 34, 0.2 + 0.3 * p, 0.3 + 0.2 * p);
		// And the wave leaving: air, falling away.
		this.burst(to, "lowpass", 1400, 0.3 + 0.4 * p, 0.3 + 0.5 * p, { sweepTo: 160, attack: 0.02, delay: 0.02 });
	}

	/** A body hitting the floor, or a hard landing. */
	thud(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.15, Math.min(1, strength));
		this.tone(to, "sine", 120, 38, 0.25 + 0.55 * s, 0.14 + 0.1 * s);
		this.burst(to, "lowpass", 340, 0.2 + 0.3 * s, 0.1 + 0.08 * s);
	}

	/** A footstep. */
	step(v: Voice, heavy: number): void {
		const to = this.at(v);
		this.burst(to, "lowpass", rand(520, 820), 0.12 + 0.08 * heavy, 0.04);
		this.tone(to, "sine", 95 - 20 * heavy, 55, 0.1 + 0.12 * heavy, 0.05);
	}

	// ── A movie's sound (see movieSound.ts) ─────────────────────────────

	/**
	 * A blow as a film hears it: a sub drop under everything, the punch of
	 * the body, the crack of contact and a rush of air off it. Heavier is
	 * lower, longer and louder. Strength 0..1.
	 */
	impact(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.15, Math.min(1, strength));
		this.tone(to, "sine", 62 + 20 * (1 - s), 27, 0.5 + 0.5 * s, 0.25 + 0.75 * s);
		this.tone(to, "sine", 180 - 60 * s, 46, 0.45 + 0.45 * s, 0.1 + 0.16 * s);
		this.tone(to, "triangle", 95, 38, 0.25 * s, 0.2 + 0.2 * s);
		this.burst(to, "highpass", 2600 + 1600 * (1 - s), 0.3 + 0.3 * s, 0.025 + 0.03 * s);
		this.burst(to, "bandpass", 1100, 0.35 + 0.3 * s, 0.05 + 0.05 * s, { q: 0.7 });
		this.burst(to, "lowpass", 700, 0.3 + 0.35 * s, 0.12 + 0.3 * s, { sweepTo: 90 });
	}

	/** The ringing in the ears after the biggest blow: a high tone left hanging. */
	ring(v: Voice, seconds: number): void {
		const to = this.at(v);
		this.tone(to, "sine", 3150, 2980, 0.05, seconds, 0, 0.05);
		this.tone(to, "sine", 1580, 1570, 0.025, seconds * 0.8, 0, 0.05);
	}

	/** A heartbeat: lub-dub, felt more than heard. */
	pulse(v: Voice, level: number): void {
		const to = this.at(v);
		const l = Math.max(0, Math.min(1, level));
		this.tone(to, "sine", 64, 36, 0.55 * l, 0.16);
		this.tone(to, "sine", 56, 32, 0.4 * l, 0.14, 0.24);
	}

	/** Something gathering: noise rising and brightening over `seconds`, then gone (into the blow it leads to). */
	swell(v: Voice, seconds: number, peak = 0.35): void {
		const to = this.at(v);
		this.burst(to, "bandpass", 300, peak, seconds, { q: 1.2, sweepTo: 3800, attack: seconds * 0.95 });
		this.tone(to, "sawtooth", 55, 110, peak * 0.25, seconds, 0, seconds * 0.95);
	}

	/** The knockout blow: everything drops out from under it. */
	knockout(v: Voice): void {
		const to = this.at(v);
		this.tone(to, "sine", 95, 26, 0.9, 1.1);
		this.burst(to, "lowpass", 600, 0.5, 0.6);
		this.burst(to, "highpass", 2500, 0.3, 0.08);
	}

	// ── The city ───────────────────────────────────────────────────────

	/** Something blowing up: a crack, a deep boom that rolls away, and debris pattering down after it. */
	explosion(v: Voice, size: number): void {
		const to = this.at(v);
		const s = Math.max(0.3, Math.min(1, size));
		this.burst(to, "highpass", 1800, 0.5 * s, 0.07);
		this.tone(to, "sine", 110, 24, 0.95 * s, 0.9 + 0.5 * s);
		this.tone(to, "triangle", 70, 30, 0.5 * s, 0.5);
		this.burst(to, "lowpass", 900, 0.75 * s, 0.9 + 0.6 * s, { sweepTo: 120 });
		this.burst(to, "bandpass", 2600, 0.14 * s, 0.6, { delay: 0.25, q: 0.8, attack: 0.1 });
	}

	/** Something catching fire: a soft whump and a crackle. */
	ignite(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "lowpass", 500, 0.3, 0.3, { attack: 0.05 });
		this.burst(to, "highpass", 3000, 0.08, 0.5, { attack: 0.1 });
	}

	/** Water bursting from a broken main. */
	gush(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "bandpass", 1500, 0.35, 1.6, { q: 0.5, attack: 0.08, sweepTo: 2600 });
	}

	/** Something hit: the sound of what it's made of. `breaking` when it gives way. */
	material(v: Voice, what: Material, strength: number, breaking = false): void {
		const to = this.at(v);
		const s = Math.max(0.15, Math.min(1, strength));
		switch (what) {
			case "metal": {
				// Car bodywork: a clang of clashing partials, and the crunch of it folding.
				const base = rand(170, 240);
				for (const [mult, peak, dur] of [
					[1, 0.3, 0.5],
					[1.59, 0.2, 0.42],
					[2.14, 0.14, 0.32],
					[2.83, 0.1, 0.24],
					[3.61, 0.07, 0.16],
				] as const) {
					this.tone(to, "sine", base * mult, base * mult * 0.985, peak * s, dur * (0.6 + 0.6 * s));
				}
				this.burst(to, "bandpass", 2400, 0.3 * s, 0.07, { q: 1.5 });
				this.burst(to, "lowpass", 700, 0.3 * s, 0.12);
				if (breaking) {
					this.burst(to, "lowpass", 1400, 0.45, 0.45, { sweepTo: 300 });
					this.material(v, "glass", 0.8);
				}
				break;
			}
			case "glass": {
				// A splash of high noise, and shards ringing as they scatter.
				this.burst(to, "highpass", 4200, 0.28 * s, 0.22);
				const shards = Math.round(6 + 8 * s);
				for (let i = 0; i < shards; i++) {
					const f = rand(2400, 7200);
					this.tone(to, "sine", f, f * 0.97, rand(0.03, 0.08) * s, rand(0.06, 0.2), rand(0, 0.38));
				}
				break;
			}
			case "wood": {
				// A crate: a hollow knock and splintering cracks.
				this.tone(to, "sine", 210, 95, 0.4 * s, 0.1);
				this.burst(to, "bandpass", 1100, 0.4 * s, 0.07, { q: 2 });
				const cracks = breaking ? 6 : 2;
				for (let i = 0; i < cracks; i++) {
					this.burst(to, "bandpass", rand(900, 2600), rand(0.12, 0.3) * s, rand(0.02, 0.05), {
						q: 3,
						delay: rand(0.02, breaking ? 0.3 : 0.1),
					});
				}
				break;
			}
			case "concrete": {
				// Masonry: a deep thud, a rumble, and rubble ticking down after it.
				this.tone(to, "sine", 80, 30, 0.6 * s, 0.3);
				this.burst(to, "lowpass", 420, 0.4 * s, breaking ? 0.9 : 0.35, { sweepTo: 160 });
				const bits = breaking ? 14 : 4;
				for (let i = 0; i < bits; i++) {
					this.burst(to, "bandpass", rand(1200, 3600), rand(0.04, 0.1) * s, rand(0.015, 0.04), {
						q: 2.5,
						delay: rand(0.05, breaking ? 0.9 : 0.3),
					});
				}
				break;
			}
		}
	}

	/** One beep of a car alarm (two alternating pitches, a little way off). */
	alarmBeep(v: Voice, high: boolean): void {
		const to = this.at(v);
		const f = this.ctx.createBiquadFilter();
		f.type = "lowpass";
		f.frequency.value = 2600;
		f.connect(to);
		this.tone(f, "square", high ? 980 : 760, high ? 980 : 760, 0.09, 0.2, 0, 0.01);
	}

	/** A horn somewhere across town. */
	distantHorn(v: Voice): void {
		const to = this.at(v);
		const f = this.ctx.createBiquadFilter();
		f.type = "lowpass";
		f.frequency.value = 900;
		f.connect(to);
		const dur = rand(0.35, 0.9);
		this.tone(f, "sawtooth", 392, 388, 0.02, dur, 0, 0.05);
		this.tone(f, "sawtooth", 494, 490, 0.016, dur, 0, 0.05);
	}

	// ── Menus and the match ────────────────────────────────────────────

	ui(what: "move" | "pick" | "back"): void {
		const to = this.at(CENTRE);
		if (what === "move") this.tone(to, "triangle", 660, 640, 0.2, 0.05);
		else if (what === "pick") {
			this.tone(to, "triangle", 520, 520, 0.28, 0.07);
			this.tone(to, "triangle", 780, 780, 0.28, 0.12, 0.06);
		} else this.tone(to, "triangle", 420, 300, 0.24, 0.1);
	}

	/** Short musical calls for the match: the round announced, "fight!", a round or the match won or lost. */
	sting(what: "round" | "fight" | "win" | "lose" | "timeUp"): void {
		const to = this.at(CENTRE);
		const note = (semis: number, delay: number, dur: number, peak = 0.14, type: OscillatorType = "square") => {
			const f = 220 * 2 ** (semis / 12);
			const lp = this.ctx.createBiquadFilter();
			lp.type = "lowpass";
			lp.frequency.value = 2400;
			lp.connect(to);
			this.tone(lp, type, f, f, peak, dur, delay, 0.01);
			this.tone(lp, "triangle", f * 2, f * 2, peak * 0.5, dur, delay, 0.01);
		};
		switch (what) {
			case "round":
				note(0, 0, 0.22);
				note(7, 0.16, 0.34);
				break;
			case "fight":
				for (const s of [0, 4, 7, 12]) note(s, 0, 0.5, 0.11, "sawtooth");
				this.burst(to, "highpass", 2500, 0.2, 0.12);
				this.tone(to, "sine", 110, 55, 0.4, 0.3);
				break;
			case "win":
				[0, 4, 7, 12, 16].forEach((s, i) => {
					note(s, i * 0.11, i === 4 ? 0.7 : 0.2);
				});
				break;
			case "lose":
				[7, 3, 0, -5].forEach((s, i) => {
					note(s, i * 0.2, i === 3 ? 0.8 : 0.28, 0.12, "triangle");
				});
				break;
			case "timeUp":
				note(12, 0, 0.14);
				note(12, 0.18, 0.14);
				note(12, 0.36, 0.5);
				break;
		}
	}
}
