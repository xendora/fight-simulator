import type { Made } from "../content/city";
import type { HeroVoice } from "../content/fighters";
import type { StrikePart } from "../content/moves";
import type { Vec3 } from "../sim/vec";
import type { Cue } from "./cues";
import { TREADS, type Underfoot, WHOLE_FLAGS } from "./steps";

/**
 * Every sound in the game, generated: no sound files. Each recipe builds a
 * short graph of oscillators and filtered noise on whatever audio context
 * it's given, so the same recipes play live in the game and can be rendered
 * offline to check them.
 */

/** Where a sound plays from: left-right (-1..1), how loud (0..1), and whether it's behind whoever hears it. */
export interface Voice {
	pan: number;
	level: number;
	behind?: boolean;
	/** How dull it's got on the way (far off, or through a wall): nothing much of it over this (Hz). */
	cut?: number;
	/** In the player's own ear, not out in the place (which doesn't ring for it: see place.ts). */
	near?: boolean;
}

/**
 * Where a point in the world is for the ear (the view answers: `GameView.locate`). Asked once a sound, it looks for
 * walls between, too. What's asked every frame is asked at a `glance`, without that.
 */
export type Locate = (p: Readonly<Vec3>, glance?: boolean) => Voice;

/** A sound from behind loses its edge: nothing much over this (Hz). */
const BEHIND = 5000;
/** Dulled to no lower than this, a sound's as good as whole: not worth a filter (Hz). */
const WHOLE = 14000;

export const CENTRE: Voice = { pan: 0, level: 1, near: true };

/** What something that gets hit is made of. */
export type Material = Made;

/** The loudest a sound can be asked for: a little over full, for whoever hits harder than most. */
const LOUDEST = 1.25;

/**
 * A strike's swing: how long before it can land it's at its loudest (s), how long it takes to be gone from
 * there, how loud it is at the very start of its wind-up, against that, and how loud all of it is, against air
 * cut by nothing in particular (a dodge, a throw).
 */
const SWING = { before: 0.014, cut: 0.03, from: 0.07, level: 0.37 };

/**
 * How loud a footstep is, all told: a runner's some 5 dB over the city's hum (see `TREADS` for each kind of ground).
 */
const STEP = 0.4;

const rand = (lo: number, hi: number) => lo + Math.random() * (hi - lo);
/** A number a little off what it is, by up to a share of it either way. */
const vary = (x: number, by: number) => x * (1 + (Math.random() * 2 - 1) * by);

/**
 * What lands, as a hit sounds: the band its smack is in (Hz) and how sharp that is (Q), the
 * body's thump under it (Hz, at its lightest), how much crack it has over it, and how long it
 * rings on (against a fist's). A fist is sharp, an elbow bonier, a foot lower and longer, a knee
 * or a head dull, a shoulder mostly the weight behind it.
 */
const STRIKERS: Record<StrikePart, { band: number; q: number; thump: number; crack: number; length: number }> = {
	fist: { band: 1350, q: 0.9, thump: 170, crack: 1, length: 1 },
	elbow: { band: 1800, q: 1.4, thump: 185, crack: 1.25, length: 0.8 },
	foot: { band: 820, q: 0.8, thump: 150, crack: 0.75, length: 1.25 },
	knee: { band: 620, q: 1.1, thump: 125, crack: 0.35, length: 1.1 },
	head: { band: 520, q: 1.2, thump: 115, crack: 0.2, length: 1.2 },
	shoulder: { band: 430, q: 0.9, thump: 105, crack: 0.1, length: 1.35 },
};

/** The crowd's voices, against how they were first made: a full cheer some 9 dB under a jab, not 17. */
const CROWD_LOUD = 2.5;

/** What a fighter says: as they throw a big one, as one lands on them, and as the last one does; and having won, a `roar`. */
export type Shout = "effort" | "pain" | "cry" | "roar";

/** The mouth's three resonances (Hz), in one of plain size: open, half open, wide, round, and closing on it. */
const MOUTHS = {
	ah: [760, 1240, 2560],
	uh: [620, 1160, 2440],
	eh: [590, 1700, 2560],
	oh: [520, 880, 2400],
	shut: [310, 960, 2250],
} as const;

/**
 * How each is said: how long it is (s, the least of them to the most); its pitch as it begins, at its height and as
 * it ends (against the voice's own), and how far in that height is; the mouths it goes from and to (one of these
 * each time, never the last one again); how much of it is voice, the least of them and the most (the rest is
 * breath: a light effort is hardly more than that), and how far in it begins to give out; how much breath, and
 * how much of that is left all through and at the end of it; how rough it is, against the voice's own; and how loud.
 */
const SAID: Record<
	Shout,
	{
		length: readonly [number, number];
		pitch: readonly [number, number, number];
		height: number;
		mouths: readonly (readonly [keyof typeof MOUTHS, keyof typeof MOUTHS])[];
		voiced: readonly [number, number];
		holds: number;
		breath: number;
		left: readonly [number, number];
		rough: number;
		loud: number;
	}
> = {
	effort: {
		length: [0.13, 0.25],
		pitch: [0.95, 1.14, 0.8],
		height: 0.25,
		mouths: [
			["ah", "uh"],
			["uh", "shut"],
			["eh", "uh"],
			["uh", "uh"],
		],
		voiced: [0.3, 1],
		holds: 0.4,
		breath: 1.1,
		left: [0.28, 0.28],
		rough: 0.8,
		loud: 0.27,
	},
	pain: {
		length: [0.17, 0.38],
		pitch: [1.34, 1.28, 0.7],
		height: 0.15,
		mouths: [
			["uh", "shut"],
			["ah", "uh"],
			["oh", "shut"],
			["eh", "shut"],
		],
		voiced: [0.65, 1],
		holds: 0.35,
		breath: 0.6,
		left: [0.3, 0.4],
		rough: 1.4,
		loud: 0.32,
	},
	cry: {
		length: [0.85, 1.05],
		pitch: [1.25, 1.5, 0.5],
		height: 0.14,
		mouths: [
			["ah", "uh"],
			["eh", "uh"],
			["uh", "oh"],
		],
		voiced: [1, 1],
		holds: 0.2,
		breath: 0.8,
		left: [0.3, 0.6],
		rough: 1.5,
		loud: 0.45,
	},
	roar: {
		length: [0.9, 1.15],
		pitch: [0.82, 1.12, 0.74],
		height: 0.3,
		mouths: [
			["uh", "ah"],
			["oh", "ah"],
			["uh", "uh"],
		],
		voiced: [1, 1],
		holds: 0.6,
		breath: 0.9,
		left: [0.35, 0.45],
		rough: 1.8,
		loud: 0.36,
	},
};

/** How a blow lands, for its sound (see `Synth.hit`). */
export interface HitHow {
	/** What landed (a fist, unless it says). */
	part?: StrikePart;
	/** A counter-hit: a sting over it. */
	counter?: boolean;
	/** How heavy the one who threw it is, 0 (the lightest) to 1, and the one it landed on: heavier is lower. */
	weight?: number;
	body?: number;
}

export class Synth {
	private readonly noise: AudioBuffer;
	/**
	 * Seconds from now that what's asked for is played (0: at once). Rendering
	 * offline (a film's sound), everything is laid down at its own time.
	 */
	when = 0;
	/** What each fighter's throat last said: a way to cut it short, and which mouth it was said with (see `shout`). */
	private readonly throats: { cut: GainNode | null; mouth: number }[] = [
		{ cut: null, mouth: -1 },
		{ cut: null, mouth: -1 },
	];

	/**
	 * `out` is the place it all happens in; `ear`, where what's only for the player goes (the same, if it isn't
	 * given).
	 */
	constructor(
		readonly ctx: BaseAudioContext,
		readonly out: AudioNode,
		private readonly ear: AudioNode = out,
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
		g.gain.value = Number.isFinite(v.level) ? Math.max(0, Math.min(LOUDEST, v.level)) : 1;
		const p = this.ctx.createStereoPanner();
		p.pan.value = Number.isFinite(v.pan) ? Math.max(-1, Math.min(1, v.pan)) : 0;
		p.connect(v.near ? this.ear : this.out);
		const cut = Math.min(v.cut ?? WHOLE, v.behind ? BEHIND : WHOLE);
		if (cut < WHOLE) {
			const lp = this.ctx.createBiquadFilter();
			lp.type = "lowpass";
			lp.frequency.value = Math.max(100, cut);
			g.connect(lp).connect(p);
		} else g.connect(p);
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

	/** A blade going through the air: thinner and higher than a fist. (`until`: as for a `whoosh`.) */
	swish(v: Voice, weight: number, until?: number): void {
		const crest = until === undefined ? 0 : Math.max(0.03, until - SWING.before);
		const dur = until === undefined ? 0.11 + 0.08 * weight : crest + SWING.cut;
		this.burst(this.at(v), "bandpass", 1500, 0.35 + 0.25 * weight, dur, {
			q: 2.2,
			sweepTo: 5200,
			attack: until === undefined ? dur * 0.4 : crest,
			from: until === undefined ? undefined : SWING.from,
		});
	}

	/** The edge of a light blow, for a fight heard close to: skin and cloth, hardly a tenth of a second. */
	crack(v: Voice, strength: number): void {
		const to = this.at(v);
		this.burst(to, "highpass", 4300, 0.3 + 0.25 * strength, 0.04);
		this.burst(to, "bandpass", 2300, 0.28 + 0.2 * strength, 0.055, { q: 0.8 });
	}

	/** Time slowing down round them, or coming back up to speed (see BULLET_TIME): a breath, falling or rising. */
	slowing(v: Voice, on: boolean): void {
		const to = this.at(v);
		this.tone(to, "sine", on ? 190 : 62, on ? 55 : 170, 0.22, on ? 0.6 : 0.3);
		this.burst(to, "bandpass", on ? 1500 : 320, 0.3, on ? 0.5 : 0.28, { q: 1, sweepTo: on ? 240 : 1500 });
	}

	/** A shade, gone to dust: a breath of it. */
	puff(v: Voice): void {
		this.burst(this.at(v), "lowpass", 900, 0.22, 0.28, { sweepTo: 200, attack: 0.02 });
	}

	/** A shade, come up out of the dust: the same breath, drawn in. */
	breath(v: Voice): void {
		this.burst(this.at(v), "bandpass", 260, 0.38, 0.55, { q: 1.1, sweepTo: 1100, attack: 0.4 });
	}

	/** A shade's blow on its way (it lands so long on: `until`, seconds): a hiss, rising till it gets there. */
	hiss(v: Voice, until = 0.27): void {
		const dur = Math.max(0.24, until);
		this.burst(this.at(v), "bandpass", 1900, 0.42, dur, { q: 1.6, sweepTo: 4600, attack: dur * 0.63 });
	}

	/** A big shade with its head down, about to come (`until` it gets there, seconds): a growl, rising. */
	growl(v: Voice, until: number): void {
		const to = this.at(v);
		const dur = Math.max(0.4, until);
		this.tone(to, "sawtooth", 58, 96, 0.13, dur, 0, dur * 0.7);
		// (What a small speaker has of it.)
		this.burst(to, "bandpass", 330, 0.5, dur, { q: 1.4, sweepTo: 950, attack: dur * 0.75 });
	}

	/** And coming: a roar with it. */
	roar(v: Voice): void {
		const to = this.at(v);
		this.tone(to, "sawtooth", 150, 78, 0.2, 0.55, 0, 0.05);
		this.burst(to, "bandpass", 1150, 0.62, 0.55, { q: 1.1, sweepTo: 420, attack: 0.05 });
	}

	/** A shade working up a ball of its fire (`until` it gets there, seconds): a crackle, and a note climbing in it. */
	kindle(v: Voice, until: number): void {
		const to = this.at(v);
		const dur = Math.max(0.4, until);
		this.tone(to, "sine", 290, 760, 0.08, dur, 0, dur * 0.75);
		this.burst(to, "bandpass", 1300, 0.26, dur, { q: 2, sweepTo: 3000, attack: dur * 0.75 });
		for (let i = 0; i < 6; i++)
			this.burst(to, "bandpass", rand(2200, 4200), 0.2 + 0.03 * i, 0.03, {
				q: 3,
				delay: (dur * (i + rand(0.2, 0.8))) / 6,
			});
	}

	/** It's thrown... */
	flung(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "bandpass", 900, 0.5, 0.3, { q: 1.2, sweepTo: 2300, attack: 0.05 });
		this.tone(to, "triangle", 620, 240, 0.12, 0.24);
	}

	/** ...and goes out. */
	fizzle(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "bandpass", 2600, 0.4, 0.32, { q: 1, sweepTo: 700, attack: 0.008 });
		this.tone(to, "triangle", 330, 120, 0.12, 0.12);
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

	/** A burst of filtered noise, optionally sweeping the filter. (`from`: how loud it is at once, against its peak.) */
	private burst(
		to: AudioNode,
		filter: BiquadFilterType,
		freq: number,
		peak: number,
		duration: number,
		opts: { q?: number; sweepTo?: number; delay?: number; attack?: number; from?: number } = {},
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
		if (opts.from) g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * opts.from), t + 0.004);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + attack);
		g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
		src.connect(f).connect(g).connect(to);
		src.start(t, Math.random() * 0.5);
		src.stop(t + duration + 0.03);
	}

	// ── Fighting ───────────────────────────────────────────────────────

	/**
	 * A limb cutting the air. `weight` 0 (a jab) to 1 (a big spinning kick): heavier is lower and longer. A strike's
	 * says how long it is till it can land (`until`, seconds): it builds to that, rising, loudest a hair before, and is
	 * cut there, so the swing leads into the blow. (They once began with the wind-up and were over a twentieth of a
	 * second before the blow, a tenth on the heaviest: a hole just where it should build.)
	 */
	whoosh(v: Voice, weight: number, until?: number): void {
		const to = this.at(v);
		if (until !== undefined) {
			const crest = Math.max(0.03, until - SWING.before);
			this.burst(to, "bandpass", 420 - 120 * weight, (0.7 + 0.5 * weight) * SWING.level, crest + SWING.cut, {
				q: 1.4,
				sweepTo: 2100 - 900 * weight,
				attack: crest,
				from: SWING.from,
			});
			return;
		}
		const dur = 0.1 + 0.14 * weight;
		this.burst(to, "bandpass", 420 - 120 * weight, 0.7 + 0.5 * weight, dur, {
			q: 1.4,
			sweepTo: 2000 - 900 * weight,
			attack: dur * 0.35,
		});
	}

	/**
	 * A blow landing on a body: the thump of the body taking it, the smack of the contact, and, the
	 * harder it was (strength 0..1), a crack over it and a boom under. What landed sets the smack's
	 * band and how much crack it has (see STRIKERS); a heavier striker, and a heavier body, sound lower.
	 * And no two are alike: each is pitched, filtered and timed a little differently, and now and then
	 * has a second, higher smack in it. (Two jabs that differed only in their noise were heard as one
	 * sound played over and over, a hundred times a minute.)
	 */
	hit(v: Voice, strength: number, how: HitHow = {}): void {
		// (A heavier striker lands louder too.)
		const to = this.at({ pan: v.pan, level: v.level * (1 + 0.25 * (how.weight ?? 0)) });
		const s = Math.max(0.1, Math.min(1, strength));
		const k = STRIKERS[how.part ?? "fist"];
		const lower = 1 - 0.3 * (how.weight ?? 0) - 0.15 * (how.body ?? 0);
		const long = vary(k.length, 0.12);
		// The thump of the body taking it.
		this.tone(
			to,
			"sine",
			vary((k.thump - 70 * s) * lower, 0.1),
			vary(42, 0.1),
			vary(0.26 + 0.64 * s, 0.1),
			(0.11 + 0.12 * s) * long,
		);
		// The same body, higher up: a laptop's own speakers play next to nothing of the thump (a jab landing was hardly
		// louder on them than its swing).
		this.tone(
			to,
			"triangle",
			vary(k.thump * 2.3 * lower, 0.1),
			vary(150, 0.1),
			vary(0.2 - 0.12 * s * s, 0.1),
			(0.06 + 0.03 * s) * long,
			0,
			0.002,
		);
		// The smack of the contact (a hair after the thump, or before it), and half the time a second, higher one.
		const band = vary(k.band, 0.15) * (0.85 + 0.15 * lower);
		const late = rand(0, 0.007);
		// (Light blows are mostly this; the heaviest have the weight under it, which a harder smack would only push down
		// in the limiter.)
		const smack = vary(0.62 + 0.36 * s - 0.33 * s * s, 0.12);
		this.burst(to, "bandpass", band, smack, (0.045 + 0.04 * s) * long, { q: vary(k.q, 0.25), delay: late });
		if (Math.random() < 0.5)
			this.burst(to, "bandpass", band * rand(1.7, 2.4), smack * rand(0.3, 0.55), (0.03 + 0.02 * s) * long, {
				q: rand(1.5, 3),
				delay: late + rand(0.002, 0.01),
			});
		// The crack over it.
		if (s > 0.35) this.burst(to, "highpass", vary(3200, 0.2), 0.22 * s * k.crack * vary(1, 0.2), vary(0.03, 0.25));
		if (s > 0.7) {
			// The big ones: a low boom under it, and a crunch.
			this.tone(to, "sine", vary(70, 0.1) * lower, 28, 0.55 * s, vary(0.34, 0.15));
			this.burst(to, "lowpass", vary(500, 0.2), 0.3 * s, vary(0.16, 0.2));
		}
		if (how.counter) this.tone(to, "square", vary(340, 0.08), 150, 0.1, 0.13);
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

	/**
	 * A blow stopped by a guard: duller, with no ring to it; a heavy one shakes the body behind the guard too. `gone` is how
	 * much of the guard has gone with it: from half of it on, it gives a little under each blow, and that can be heard.
	 */
	block(v: Voice, strength: number, gone = 0): void {
		const to = this.at(v);
		const s = Math.max(0, Math.min(1, strength));
		// (A jab stopped is a pat of it, a full swing twice that and more: what it stopped can be heard.)
		const loud = 0.18 + 0.34 * s * s;
		this.burst(to, "lowpass", 900 - 200 * s, 1.5 * loud, 0.05 + 0.04 * s);
		this.tone(to, "triangle", 310 - 50 * s, 190 - 40 * s, loud, 0.06 + 0.04 * s);
		if (s > 0.5) {
			const w = (s - 0.5) / 0.5;
			this.tone(to, "sine", 120, 44, 0.36 * w, 0.12 + 0.08 * w);
			this.burst(to, "bandpass", 460, 0.34 * w, 0.09, { q: 0.8 });
		}
		if (gone > 0.5) {
			// A creak: a run of dry clicks close together, more of them and sharper the less there is left.
			const c = (gone - 0.5) / 0.5;
			for (let i = 0; i < 2 + Math.round(3 * c); i++) {
				const at = 0.012 + i * rand(0.013, 0.021);
				this.burst(to, "bandpass", rand(1500, 1900) + 500 * c, (0.5 + 0.9 * c) * rand(0.7, 1.1), 0.012, {
					q: 4,
					delay: at,
				});
			}
			this.tone(to, "sawtooth", 210 + 60 * c, 150, 0.05 + 0.07 * c, 0.09, 0.012);
		}
	}

	/**
	 * A blow stopped by a manhole cover held up in front of them: cast iron, thick and dull, a knell with little ring to
	 * it, and the arm behind it taking the weight.
	 */
	iron(v: Voice, strength: number): void {
		// (Over a guard of arms, whatever stops it, and well under the same blow landing.)
		const to = this.at({ ...v, level: v.level * 0.6 });
		const s = Math.max(0.15, Math.min(1, strength));
		const base = vary(236, 0.03);
		for (const [mult, peak, dur] of [
			[1, 0.34, 0.34],
			[2.31, 0.26, 0.42],
			[4.05, 0.15, 0.3],
			[6.2, 0.08, 0.2],
			[8.9, 0.05, 0.12],
		] as const) {
			this.tone(to, "sine", base * mult, base * mult * 0.994, peak * (0.45 + 0.55 * s), dur * (0.55 + 0.65 * s));
		}
		this.burst(to, "bandpass", vary(3100, 0.1), 0.5 * (0.4 + 0.6 * s), 0.022, { q: 1.2 });
		this.burst(to, "lowpass", 620, 0.7 * (0.3 + 0.7 * s), 0.07);
		if (s > 0.5) this.tone(to, "sine", 110, 42, 0.6 * s, 0.18);
	}

	/** One prised up out of its frame in the road: iron grating on iron, and it's free. */
	prised(v: Voice): void {
		const to = this.at(v);
		for (let i = 0; i < 4; i++)
			this.burst(to, "bandpass", rand(700, 1100) + 220 * i, 0.5 + 0.1 * i, 0.06, {
				q: 2.4,
				delay: 0.035 * i,
				sweepTo: rand(1500, 2300),
			});
		this.tone(to, "sawtooth", 180, 265, 0.09, 0.16, 0.01, 0.03);
		this.iron({ ...v, level: v.level * 0.45 }, 0.3);
	}

	/** One flying, spinning flat: the air chopped by it, a beat to each half turn, and going away. */
	spins(v: Voice): void {
		const to = this.at(v);
		for (let i = 0; i < 9; i++)
			this.burst(to, "bandpass", 620 + 34 * i, 0.9 * 0.86 ** i, 0.05, {
				q: 1.6,
				delay: 0.034 * i,
				attack: 0.016,
				sweepTo: 980 + 40 * i,
			});
	}

	/** And coming to rest: it rocks round on its rim, flatter and faster, like a coin. */
	lid(v: Voice, strength: number): void {
		const s = Math.max(0.2, Math.min(1, strength));
		this.iron(v, 0.35 + 0.6 * s);
		const to = this.at(v);
		let at = 0.16;
		for (let i = 0; i < 9; i++) {
			const much = s * 0.8 ** i;
			this.tone(to, "sine", vary(545, 0.02), 540, 0.2 * much, 0.11, at);
			this.burst(to, "bandpass", vary(2300, 0.1), 0.26 * much, 0.02, { q: 1.6, delay: at });
			at += 0.13 * 0.84 ** i;
		}
	}

	/**
	 * A box of live cable going off: a crack like a whip's, the mains howling through whatever's in its way, and the last
	 * of it spitting. `strength`: how loud and long.
	 */
	shock(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = 0.8 * Math.max(0.2, Math.min(1, strength));
		this.burst(to, "highpass", 2600, 0.7 * s, 0.05);
		this.burst(to, "bandpass", 950, 0.8 * s, 0.12, { q: 0.7, sweepTo: 420 });
		this.tone(to, "sine", 150, 50, 0.45 * s, 0.16);
		// (A hundred a second, and its harmonics: the mains, twice over.)
		this.tone(to, "sawtooth", 100, 98, 0.34 * s, 0.42, 0.01, 0.006);
		this.tone(to, "square", 200, 196, 0.13 * s, 0.34, 0.01, 0.006);
		for (let i = 0; i < 9; i++)
			this.burst(to, "bandpass", rand(2400, 6200), rand(0.3, 0.62) * s, rand(0.006, 0.02), {
				q: 2,
				delay: 0.03 + (0.5 * i) / 9 + rand(0, 0.03),
			});
	}

	/** And it going through somebody: the buzz of it, shut in by the body it's in, and every muscle they have. */
	jolted(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "lowpass", 520, 0.6, 0.12);
		for (let i = 0; i < 7; i++) {
			this.tone(to, "sawtooth", 104, 96, 0.2 - 0.018 * i, 0.034, 0.045 * i, 0.004);
			// (Higher up as well, for a laptop's own speakers.)
			this.burst(to, "bandpass", 1500 + 90 * i, 0.5 - 0.05 * i, 0.03, { q: 1.4, delay: 0.045 * i });
		}
		this.tone(to, "sine", 128, 74, 0.3, 0.2);
	}

	/** A car being started: the starter turning it over, slower on each cylinder as it's squeezed, till it catches and roars. */
	starter(v: Voice): void {
		const to = this.at(v);
		for (let i = 0; i < 6; i++) {
			const at = 0.02 + 0.075 * i;
			this.tone(to, "sawtooth", 205, 152, 0.1, 0.07, at, 0.012);
			this.burst(to, "bandpass", 780, 0.3, 0.06, { q: 1.4, delay: at, attack: 0.012, sweepTo: 520 });
		}
		const caught = 0.5;
		this.tone(to, "sawtooth", 62, 128, 0.3, 0.42, caught, 0.05);
		this.tone(to, "square", 124, 250, 0.09, 0.36, caught, 0.05);
		this.burst(to, "bandpass", 300, 0.7, 0.42, { q: 0.8, delay: caught, attack: 0.05, sweepTo: 640 });
		this.burst(to, "bandpass", 1500, 0.16, 0.34, { q: 0.7, delay: caught, attack: 0.05 });
	}

	/** Its horn, leant on for a third of a second: two notes that don't agree. */
	horn(v: Voice): void {
		const { ctx } = this;
		const t = ctx.currentTime + this.when;
		const [rise, held, gone] = [t + 0.02, t + 0.3, t + 0.36];
		const mouth = ctx.createBiquadFilter();
		mouth.type = "bandpass";
		mouth.frequency.value = 1150;
		mouth.Q.value = 0.5;
		mouth.connect(this.at(v));
		for (const hz of [412, 516]) {
			const o = ctx.createOscillator();
			o.type = "sawtooth";
			o.frequency.value = hz;
			const g = ctx.createGain();
			g.gain.setValueAtTime(0.0001, t);
			g.gain.exponentialRampToValueAtTime(0.3, rise);
			g.gain.setValueAtTime(0.3, held);
			g.gain.exponentialRampToValueAtTime(0.0001, gone);
			o.connect(g).connect(mouth);
			o.start(t);
			o.stop(gone + 0.03);
		}
	}

	/** Tyres losing their hold on the stones: a howl that shakes, with the rumble of the setts in it. `much`: how long. */
	tyres(v: Voice, much: number): void {
		const to = this.at(v);
		const long = 0.22 + 0.4 * much;
		const base = vary(860, 0.06);
		for (const [mult, peak] of [
			[1, 0.1],
			[1.51, 0.07],
			[2.24, 0.035],
		] as const)
			this.tone(to, "sawtooth", base * mult * 1.12, base * mult * 0.84, peak, long, 0, 0.03);
		this.burst(to, "bandpass", base * 1.4, 0.4, long, { q: 2.2, attack: 0.03, sweepTo: base });
		for (let at = 0; at < long; at += 0.034)
			this.burst(to, "bandpass", rand(180, 420), 0.4 * (1 - at / long), 0.03, { q: 1.2, delay: at });
	}

	/** Out of a car in a hurry: the catch, and the door let go behind them. */
	carDoor(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "bandpass", 2100, 0.3, 0.018, { q: 2 });
		this.tone(to, "square", 640, 520, 0.05, 0.03);
		const shut = 0.34;
		this.burst(to, "lowpass", 420, 0.9, 0.11, { delay: shut });
		this.tone(to, "sine", 132, 66, 0.4, 0.14, shut);
		this.burst(to, "bandpass", 1350, 0.4, 0.045, { q: 1.6, delay: shut + 0.004 });
		this.burst(to, "bandpass", 2700, 0.16, 0.03, { q: 2.4, delay: shut + 0.03 });
	}

	/** Its engine switched off: a last turn or two that shake it, and the brake pulled on. */
	switchedOff(v: Voice): void {
		const to = this.at(v);
		for (const [i, at] of [0, 0.05, 0.12, 0.22].entries()) {
			this.tone(to, "sawtooth", 74 - 9 * i, 48 - 6 * i, 0.2 - 0.04 * i, 0.06, at, 0.008);
			this.burst(to, "bandpass", 260, 0.3 - 0.06 * i, 0.05, { q: 1, delay: at });
		}
		for (let i = 0; i < 4; i++) this.burst(to, "bandpass", 1900, 0.14, 0.012, { q: 3, delay: 0.42 + 0.03 * i });
	}

	/** Reaching out to take hold of someone: hands and cloth, low and rough, a quarter of a second of it. */
	reach(v: Voice): void {
		const to = this.at(v);
		// (Cloth dragging: noise in short tugs, not one sweep of air.)
		for (let i = 0; i < 5; i++) {
			const at = i * 0.045;
			this.burst(to, "bandpass", rand(330, 460) + 45 * i, (0.62 + 0.14 * i) * rand(0.8, 1.15), 0.055, {
				q: 2.2,
				delay: at,
				attack: 0.018,
			});
		}
		this.tone(to, "triangle", 130, 205, 0.05, 0.24, 0, 0.12);
	}

	/** Breaking out of being hit: one deep push of air outward, a foot stamped under it, and nothing of a blow's smack. */
	breakOut(v: Voice): void {
		const to = this.at(v);
		this.tone(to, "sine", 150, 44, 0.34, 0.5);
		this.tone(to, "triangle", 330, 120, 0.16, 0.26);
		// (The air going: up as it goes, where a swing's comes down.)
		this.burst(to, "bandpass", 420, 0.75, 0.32, { sweepTo: 1700, attack: 0.01, q: 0.9 });
		this.burst(to, "lowpass", 900, 0.5, 0.16, { sweepTo: 260 });
	}

	/** A blast reaching a body: no smack in it, only the air hitting all of them at once. */
	blasted(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.2, Math.min(1, strength));
		this.tone(to, "sine", 92, 30, 0.28 + 0.36 * s, 0.26 + 0.16 * s);
		this.tone(to, "triangle", 210, 70, 0.14 + 0.12 * s, 0.16);
		this.burst(to, "lowpass", 760, 0.5 + 0.4 * s, 0.24 + 0.16 * s, { sweepTo: 150, attack: 0.012 });
	}

	/**
	 * In a fire: it hisses, and spits. (Nothing lands on them, so there's nothing low in it; and it comes three times a
	 * second for as long as they stay there, so it's some 9 dB under a jab.)
	 */
	sizzle(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "bandpass", 3600, 0.16, 0.32, { q: 0.7, attack: 0.035, sweepTo: 5200 });
		this.burst(to, "bandpass", 1200, 0.2, 0.24, { q: 0.8, attack: 0.02, sweepTo: 700 });
		for (let i = 0; i < 6; i++) {
			this.burst(to, "bandpass", rand(2200, 5200), rand(0.16, 0.34), rand(0.008, 0.022), {
				q: 2.6,
				delay: rand(0.01, 0.27),
			});
		}
	}

	/** Into the water of a broken main, and up: the slap of it on them, and the rush of it round them as they go. */
	soaked(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "bandpass", 900, 0.5, 0.12, { q: 0.6, sweepTo: 1700 });
		this.burst(to, "bandpass", 1800, 0.3, 0.55, { q: 0.5, attack: 0.05, sweepTo: 3400 });
		for (let i = 0; i < 5; i++)
			this.burst(to, "bandpass", rand(900, 2600), rand(0.12, 0.24), rand(0.02, 0.05), { q: 2, delay: rand(0.12, 0.6) });
	}

	/** Water on a fire: a hiss that's all there at once and dies away, and a crackle under it as the metal cools. */
	quench(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "highpass", 2600, 0.055, 1.3, { attack: 0.03, sweepTo: 5200 });
		this.burst(to, "bandpass", 1500, 0.2, 0.7, { q: 0.6, attack: 0.02, sweepTo: 800 });
		for (let i = 0; i < 6; i++)
			this.burst(to, "bandpass", rand(2400, 5000), rand(0.08, 0.18), rand(0.006, 0.016), {
				q: 3,
				delay: 0.25 + rand(0, 0.9),
			});
	}

	/** Masonry coming down on a body: the thud of it, and chips of it knocking off. */
	masonry(v: Voice, strength: number): void {
		const s = Math.max(0.2, Math.min(1, strength));
		this.thud(v, 0.65 * s);
		const to = this.at(v);
		this.burst(to, "lowpass", 480, 0.3 + 0.3 * s, 0.45, { sweepTo: 170, attack: 0.02 });
		const chips = 9 + Math.round(6 * s);
		for (let i = 0; i < chips; i++) {
			this.burst(to, "bandpass", rand(900, 2900), rand(0.3, 0.6) * (0.6 + 0.4 * s), rand(0.02, 0.05), {
				q: 2.6,
				delay: rand(0.01, 0.4),
			});
		}
	}

	/** A shade's claw getting there: the tear of it, and hardly any weight behind it. */
	claw(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.2, Math.min(1, strength));
		for (let i = 0; i < 3; i++) {
			this.burst(to, "bandpass", 3600 - 500 * i, 0.34 + 0.2 * s, 0.075, { q: 1.8, sweepTo: 1300, delay: 0.022 * i });
		}
		this.tone(to, "triangle", 240, 120, 0.12 + 0.12 * s, 0.07);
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
		this.hit(v, 0.9, { counter: true });
	}

	/** Hands closing on a body. */
	grab(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "lowpass", 1200, 0.3, 0.05);
		this.tone(to, "triangle", 420, 300, 0.16, 0.06);
	}

	/** Power building for a charged strike or jump: a rising whine. `deep`: for a hero's own power, an octave down and rumbling. */
	charge(v: Voice, deep = false): void {
		const to = this.at(v);
		const k = deep ? 0.5 : 1;
		this.tone(to, "sawtooth", 110 * k, 440 * k, 0.09, 0.65, 0, 0.3);
		this.tone(to, "sine", 220 * k, 880 * k, 0.14, 0.65, 0, 0.3);
		if (deep) this.burst(to, "bandpass", 160, 0.3, 0.7, { q: 1, sweepTo: 520, attack: 0.45 });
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

	/** One of those come down on the street from over it: a slap of air on stone, the weight of it, and grit thrown out. Strength 0..1. */
	comesDown(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0, Math.min(1, strength));
		this.tone(to, "sine", 96 - 20 * s, 32, 0.34 + 0.4 * s, 0.2 + 0.2 * s);
		this.tone(to, "triangle", 260, 110, 0.16 + 0.16 * s, 0.1);
		this.burst(to, "bandpass", 620, 0.95 + 0.75 * s, 0.1, { q: 0.7 });
		this.burst(to, "lowpass", 1100, 0.2 + 0.3 * s, 0.26 + 0.3 * s, { sweepTo: 240, attack: 0.012 });
		for (let i = 0; i < 3 + Math.round(5 * s); i++) {
			this.burst(to, "bandpass", rand(900, 2600), rand(0.08, 0.22) * (0.5 + 0.5 * s), rand(0.012, 0.034), {
				q: 2.8,
				delay: rand(0.03, 0.38),
			});
		}
	}

	/** Power gathering for a fault line, under the rest of it (see `charge`): stone leaning on stone, and grit running off. */
	grind(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "lowpass", 230, 0.4, 0.7, { sweepTo: 460, attack: 0.42 });
		for (let i = 0; i < 10; i++) {
			this.burst(to, "bandpass", rand(700, 1700), rand(0.1, 0.2) * (0.5 + 0.08 * i), rand(0.014, 0.034), {
				q: 3,
				delay: 0.06 * i + rand(0, 0.05),
			});
		}
	}

	/** Both fists driven into the street: the weight going in, the stone under them splitting, bits of it coming down. Power 0..1. */
	pound(v: Voice, power: number): void {
		const to = this.at(v);
		const p = Math.max(0, Math.min(1, power));
		this.tone(to, "sine", 108 - 26 * p, 28, 0.5 + 0.4 * p, 0.28 + 0.3 * p);
		this.tone(to, "triangle", 330, 118, 0.3 + 0.16 * p, 0.12);
		this.burst(to, "bandpass", 620, 1.15 + 0.75 * p, 0.1, { q: 0.8 });
		this.burst(to, "bandpass", 1750, 0.6 + 0.5 * p, 0.034, { q: 1.3 });
		for (let i = 0; i < 4 + Math.round(6 * p); i++) {
			this.burst(to, "bandpass", rand(800, 2600), rand(0.12, 0.3) * (0.6 + 0.4 * p), rand(0.014, 0.04), {
				q: 2.8,
				delay: rand(0.04, 0.45),
			});
		}
	}

	/** A step more of the street breaking open, off along it: a stone cracked through, dull and short. No two alike. Strength 0..1. */
	split(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.15, Math.min(1, strength));
		this.tone(to, "sine", vary(92, 0.12), 42, 0.2 + 0.24 * s, 0.09);
		this.burst(to, "bandpass", vary(560, 0.18), 0.62 + 0.6 * s, 0.055, { q: 1 });
		this.burst(to, "bandpass", vary(1550, 0.25), 0.4 + 0.44 * s, 0.022, { q: 2.2, delay: rand(0, 0.012) });
		for (let i = 0; i < 1 + Math.round(2 * s); i++) {
			this.burst(to, "bandpass", rand(1300, 3200), rand(0.07, 0.16) * (0.5 + 0.5 * s), rand(0.012, 0.026), {
				q: 3,
				delay: rand(0.05, 0.3),
			});
		}
	}

	/** The ground coming up under somebody: shoved from below (it goes up, where a blow comes down), and stones up with them. Strength 0..1. */
	heaved(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.2, Math.min(1, strength));
		this.tone(to, "sine", 48, 122, 0.46 + 0.32 * s, 0.16 + 0.08 * s);
		this.tone(to, "triangle", 190, 390, 0.3 + 0.2 * s, 0.12);
		this.burst(to, "lowpass", 420, 0.9 + 0.5 * s, 0.18 + 0.1 * s, { sweepTo: 1400, attack: 0.006 });
		for (let i = 0; i < 5 + Math.round(4 * s); i++) {
			this.burst(to, "bandpass", rand(700, 2100), rand(0.4, 0.8) * (0.6 + 0.4 * s), rand(0.014, 0.034), {
				q: 2.8,
				delay: rand(0.005, 0.2),
			});
		}
	}

	/** Power gathering for a scarf, under the rest of it (see `charge`): cloth whirled round, quicker and quicker. */
	windUp(v: Voice): void {
		const to = this.at(v);
		let at = 0;
		for (let i = 0; i < 6; i++) {
			const round = 0.15 - 0.014 * i;
			this.burst(to, "bandpass", vary(330 + 50 * i, 0.08), 0.52 + 0.08 * i, round, {
				q: 1.3,
				sweepTo: 820 + 130 * i,
				attack: round * 0.6,
				delay: at,
			});
			at += round * 0.86;
		}
	}

	/**
	 * It's let go: a rope of cloth cutting the air, thinner and higher as it goes, for as long as it takes to get out
	 * there (`until`, seconds). What it comes to at the end is another matter: `wrapped`, or `snapped`. Power 0..1.
	 */
	lashed(v: Voice, power: number, until: number): void {
		const to = this.at(v);
		const p = Math.max(0, Math.min(1, power));
		this.burst(to, "bandpass", 520, 0.32 + 0.12 * p, until + 0.03, { q: 1.1, sweepTo: 2300, attack: until, from: 0.3 });
		this.burst(to, "bandpass", 300, 0.5 + 0.3 * p, 0.09, { q: 0.9, sweepTo: 760, attack: 0.012 });
		this.tone(to, "triangle", 210, 480, 0.08 + 0.05 * p, until, 0, until * 0.8);
	}

	/**
	 * Round somebody: a heavy slap of cloth, and another as the end of it comes round, and the creak of it pulled tight.
	 * Strength 0..1.
	 */
	wrapped(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.2, Math.min(1, strength));
		this.tone(to, "sine", vary(168, 0.08), 62, 0.42 + 0.34 * s, 0.11);
		this.tone(to, "triangle", vary(340, 0.08), 170, 0.22 + 0.16 * s, 0.06);
		this.burst(to, "bandpass", vary(1050, 0.12), 0.95 + 0.45 * s, 0.05, { q: 0.8 });
		this.burst(to, "bandpass", vary(1900, 0.12), 0.6 + 0.3 * s, 0.022, { q: 1.4, delay: vary(0.052, 0.15) });
		this.burst(to, "bandpass", vary(760, 0.1), 0.34 + 0.2 * s, 0.26, {
			q: 3.4,
			delay: 0.07,
			attack: 0.06,
			sweepTo: 1500,
		});
	}

	/** Come to its end on nobody: the crack of it. Against something hard (`solid`), the flat slap it gives it. */
	snapped(v: Voice, solid = false): void {
		const to = this.at(v);
		if (solid) {
			this.burst(to, "bandpass", vary(900, 0.12), 1.2, 0.045, { q: 0.8 });
			this.tone(to, "sine", vary(150, 0.08), 80, 0.34, 0.07);
			return;
		}
		this.burst(to, "bandpass", vary(3000, 0.12), 0.95, 0.018, { q: 0.7 });
		this.burst(to, "bandpass", vary(1400, 0.12), 0.8, 0.03, { q: 0.9, delay: 0.004 });
		this.burst(to, "bandpass", vary(620, 0.1), 0.24, 0.2, { q: 0.8, delay: 0.03, attack: 0.02, sweepTo: 300 });
	}

	/** Hauled over the ground and stopped: heels scraping in, and their weight coming down on them. `heavy` 0..1. */
	dugIn(v: Voice, heavy: number): void {
		const to = this.at(v);
		const low = vary(1 - 0.15 * heavy, 0.06);
		this.burst(to, "bandpass", 1250 * low, 0.5, 0.17, { q: 0.9, sweepTo: 520, attack: 0.02 });
		this.tone(to, "sine", 118 * low, 58, 0.34 * (1 + 0.4 * heavy), 0.09, 0.05);
		this.burst(to, "bandpass", 640 * low, 0.45, 0.03, { q: 1.2, delay: 0.06 });
	}

	/** A body hitting the floor, or a hard landing. */
	thud(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.15, Math.min(1, strength));
		this.tone(to, "sine", 120, 38, 0.25 + 0.55 * s, 0.14 + 0.1 * s);
		this.burst(to, "lowpass", 340, 0.2 + 0.3 * s, 0.1 + 0.08 * s);
		// (And where a laptop's own speakers can play it: a body landing was quieter there than a swing.)
		this.burst(to, "bandpass", 520, 0.55 + 0.6 * s, 0.07 + 0.06 * s, { q: 0.8 });
		this.tone(to, "triangle", 330, 140, 0.08 + 0.1 * s, 0.07 + 0.03 * s, 0, 0.002);
	}

	/**
	 * A footstep, on whatever's underfoot (`TREADS`): lower and louder under a heavier body, louder at a run (`pace`,
	 * 0.1 a shuffle on the spot, 0.7 a run and 1 flat out), and no two alike. Broken ground crunches, and in the wet it splashes. Measured, a run is 3
	 * to 5 dB over the city's hum, and the sound on each ground about twice as unlike the next as two steps on the one.
	 */
	step(v: Voice, heavy: number, foot: Readonly<Underfoot> = WHOLE_FLAGS, pace = 0.5): void {
		const to = this.at(v);
		const { heel, sole, knock } = TREADS[foot.on];
		const loud = vary(1.2 * pace ** 0.43 * (1 + 0.45 * heavy), 0.2) * STEP;
		const low = vary(1 - 0.15 * heavy, 0.07);
		const [from, end, hum, lasts] = knock;
		const after = rand(0.012, 0.03) * (1.4 - 0.6 * pace);
		// (What's loose or wet underneath takes the hardness off the heel.)
		const hard = (1 - 0.8 * foot.broken) * (1 - 0.8 * foot.wet);
		this.burst(to, "bandpass", heel[0] * low, heel[2] * hard * loud, heel[3], { q: heel[1], attack: 0.0015 });
		this.burst(to, "bandpass", vary(sole[0] * low, 0.08), vary(sole[2], 0.2) * (1 - 0.5 * foot.wet) * loud, sole[3], {
			q: sole[1],
			delay: after,
			attack: 0.006,
		});
		this.tone(to, "sine", from * low, end * low, hum * loud * (1 + 0.5 * heavy), lasts, 0, 0.002);
		// A few pieces of it going under the foot, one after another: chips, and a bigger one among them.
		if (foot.broken > 0.05)
			for (let k = 0, n = 2 + Math.round(4 * foot.broken); k < n; k++) {
				const big = k === 0;
				const f = big ? rand(360, 480) : rand(1900, 5200);
				const much = big ? rand(1.3, 1.7) : rand(0.5, 1);
				this.burst(to, "bandpass", f * low, much * foot.broken * loud, rand(0.01, 0.028), {
					q: big ? 1.6 : 3,
					delay: rand(0, 0.1),
					attack: 0.001,
				});
			}
		// The film of water slapped and thrown out from under it, and now and then a drop of it falling back.
		if (foot.wet > 0) {
			this.burst(to, "bandpass", vary(600, 0.1) * low, 0.24 * foot.wet * loud, 0.03, { q: 1, attack: 0.004 });
			this.burst(to, "bandpass", vary(7000, 0.12), 0.32 * foot.wet * loud, vary(0.13, 0.2), {
				q: 0.4,
				sweepTo: 2600,
				attack: 0.016,
			});
			if (Math.random() < 0.6 * foot.wet) {
				const f = rand(750, 1500);
				this.tone(to, "sine", f, f * 1.5, 0.05 * loud, 0.03, rand(0.05, 0.12), 0.003);
			}
		}
	}

	/**
	 * Touching down off a jump, or a kerb (`hard`, 0..1): both feet at once on what's there, and the weight of them. (The
	 * weight's under it, not over it: the ground's own sound is the one to hear. A hard landing is a `thud`.)
	 */
	touchdown(v: Voice, heavy: number, foot: Readonly<Underfoot> = WHOLE_FLAGS, hard = 1): void {
		this.thud({ ...v, level: v.level * 0.55 * hard }, 0.25 + 0.2 * heavy);
		this.step({ ...v, level: v.level * (0.8 + 0.8 * hard) }, heavy, foot, 1);
	}

	/** A foot against a wall on the way up it: the sole's scrape, and a knock. */
	climb(v: Voice, heavy: number): void {
		const to = this.at(v);
		const low = vary(1 - 0.15 * heavy, 0.08);
		this.burst(to, "bandpass", 1900 * low, vary(0.075, 0.25) * (1 + 0.4 * heavy), 0.1, {
			q: 0.8,
			sweepTo: 950,
			attack: 0.012,
		});
		this.burst(to, "bandpass", 620 * low, vary(0.12, 0.2), 0.022, { q: 1.4 });
		this.tone(to, "sine", 120 * low, 70, 0.07 * (1 + 0.6 * heavy), 0.04);
	}

	/** Off the ground again with nothing under them: the air shoved down, a soft low cough of it, and their clothes after it. */
	hop(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "bandpass", vary(420, 0.1), 0.34, 0.14, { q: 0.9, sweepTo: 1250, attack: 0.012 });
		this.tone(to, "sine", vary(190, 0.08), 80, 0.16, 0.08);
		this.cloth(v);
	}

	/** A light blow on somebody who's coming on through it: a dead knock, as on stone, under the smack of it. */
	shrug(v: Voice): void {
		const to = this.at(v);
		this.tone(to, "triangle", vary(270, 0.06), 205, 0.34, 0.05);
		this.tone(to, "sine", vary(136, 0.06), 96, 0.3, 0.09);
		this.burst(to, "bandpass", vary(980, 0.08), 0.42, 0.018, { q: 2.4 });
		this.burst(to, "highpass", 3400, 0.09, 0.05, { delay: 0.02, attack: 0.01 });
	}

	/**
	 * Somebody squeezed in a big pair of arms: the weight of it, cloth and leather straining, a joint or two of
	 * their back, and the breath driven out of them. Strength 0..1.
	 */
	crush(v: Voice, strength: number): void {
		const to = this.at(v);
		const s = Math.max(0.2, Math.min(1, strength));
		this.tone(to, "sine", vary(126, 0.06), 66, 0.42 + 0.3 * s, 0.17);
		this.tone(to, "triangle", vary(232, 0.06), 150, 0.24 + 0.2 * s, 0.09);
		this.burst(to, "bandpass", vary(700, 0.1), 0.34 + 0.2 * s, 0.2, { q: 2.6, sweepTo: 390, attack: 0.035 });
		for (let i = 0; i < 3; i++) {
			this.burst(to, "bandpass", vary(1900, 0.2), 0.3, 0.013, { q: 4, delay: 0.03 + i * vary(0.036, 0.35) });
		}
		this.burst(to, "bandpass", vary(1250, 0.08), 0.14, 0.26, { q: 0.9, delay: 0.06, attack: 0.05, sweepTo: 760 });
	}

	/** Cloth pulled straight by a jump: a soft flick, and the snap at the end of it. */
	cloth(v: Voice): void {
		const to = this.at(v);
		this.burst(to, "bandpass", vary(650, 0.12), 0.1, vary(0.13, 0.15), { q: 0.7, sweepTo: 1700, attack: 0.05 });
		this.burst(to, "bandpass", vary(2300, 0.12), 0.07, 0.03, { q: 0.9, delay: 0.085, attack: 0.004 });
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

	// ── The heroes' voices ─────────────────────────────────────────────

	/**
	 * A fighter's shout, in their own voice (see `HeroVoice`): a buzz (a sawtooth, as vocal folds are) and breath,
	 * through the mouth's three resonances as they go from one shape to another. What keeps it from being a note: the
	 * buzz is never steady (its pitch shaken by noise, so its low harmonics are clear and its high ones a hiss, as a
	 * strained voice's are; and beating at half of itself, the rougher the voice the more), breath leads it and
	 * outlasts it, and a light effort is hardly more than breath. No two are alike. `strength` 0..1, and `throat`,
	 * whose it is: a throat says one thing at a time, so what it was saying stops.
	 */
	shout(v: Voice, who: HeroVoice, what: Shout, strength: number, throat: 0 | 1 = 0, delay = 0): void {
		const ctx = this.ctx;
		const S = SAID[what];
		const s = Math.max(0, Math.min(1, strength));
		const between = (r: readonly [number, number]) => r[0] + (r[1] - r[0]) * s;
		const t = ctx.currentTime + this.when + delay;
		const dur = vary(between(S.length), 0.12);
		const end = t + dur;
		const own = this.throats[throat] as (typeof this.throats)[number];
		if (own.cut) own.cut.gain.setTargetAtTime(0, t, 0.012);
		// (Not the mouth it was said with last time.)
		const n = S.mouths.length;
		let pick = Math.floor(Math.random() * n);
		if (pick === own.mouth) pick = (pick + 1) % n;
		own.mouth = pick;
		const [open, shut] = S.mouths[pick] as (typeof S.mouths)[number];

		const cut = ctx.createGain();
		cut.connect(this.at(v));
		own.cut = cut;
		const out = ctx.createGain();
		out.gain.value = vary(S.loud * who.loud * (0.62 + 0.38 * s), 0.08);
		out.connect(cut);

		// The voice: its pitch up as they push, and down as they run out.
		const pitch = vary(who.pitch, 0.06) * (1 + 0.12 * s);
		const [from, top, to] = S.pitch;
		const slide = (o: OscillatorNode, of: number) => {
			o.frequency.setValueAtTime(pitch * of * from, t);
			o.frequency.exponentialRampToValueAtTime(pitch * of * vary(top, 0.05), t + dur * S.height);
			o.frequency.exponentialRampToValueAtTime(pitch * of * vary(to, 0.08), end);
			o.start(t);
			o.stop(end + 0.04);
		};
		const rough = Math.min(1, who.rasp * S.rough);
		const buzz = ctx.createOscillator();
		buzz.type = "sawtooth";
		slide(buzz, 1);
		const shaken = ctx.createBufferSource();
		shaken.buffer = this.noise;
		const by = ctx.createGain();
		by.gain.value = 120 + 430 * rough;
		shaken.connect(by).connect(buzz.frequency);
		shaken.start(t, Math.random() * 0.3);
		shaken.stop(end + 0.04);
		const cords = ctx.createGain();
		cords.gain.value = 1 - 0.32 * rough;
		const half = ctx.createOscillator();
		slide(half, 0.5);
		const beat = ctx.createGain();
		beat.gain.value = 0.32 * rough;
		half.connect(beat).connect(cords.gain);
		const voiced = ctx.createGain();
		const on = what === "effort" ? 0.016 : 0.004;
		const level = Math.max(0.0002, between(S.voiced));
		voiced.gain.setValueAtTime(0.0001, t);
		voiced.gain.setValueAtTime(0.0001, t + on);
		voiced.gain.exponentialRampToValueAtTime(level, t + on + 0.014);
		voiced.gain.setValueAtTime(level, t + Math.max(on + 0.015, dur * S.holds));
		voiced.gain.exponentialRampToValueAtTime(level * 0.3, t + dur * 0.8);
		voiced.gain.exponentialRampToValueAtTime(0.0001, end + 0.03);
		buzz.connect(cords).connect(voiced);

		// The breath: a push of it before the voice, some all through, and the last of it after.
		const air = ctx.createBufferSource();
		air.buffer = this.noise;
		const blown = Math.max(0.0002, vary(who.breath * S.breath, 0.15));
		const breath = ctx.createGain();
		breath.gain.setValueAtTime(0.0001, t);
		breath.gain.exponentialRampToValueAtTime(blown, t + 0.012);
		breath.gain.exponentialRampToValueAtTime(blown * S.left[0], t + 0.012 + dur * 0.3);
		breath.gain.exponentialRampToValueAtTime(blown * S.left[1], t + dur * 0.75);
		breath.gain.exponentialRampToValueAtTime(0.0001, end + 0.09);
		air.connect(breath);
		air.start(t, Math.random() * 0.3);
		air.stop(end + 0.1);

		// The mouth: what of each gets out of it.
		for (const [i, q, share] of [
			[0, 4.5, 1.5],
			[1, 7, 1.2],
			[2, 9, 0.9],
		] as const) {
			const bp = ctx.createBiquadFilter();
			bp.type = "bandpass";
			bp.Q.value = q;
			const a = vary(MOUTHS[open][i] / who.mouth, 0.04);
			const b = vary(MOUTHS[shut][i] / who.mouth, 0.04);
			bp.frequency.setValueAtTime(a, t);
			bp.frequency.setValueAtTime(a, t + dur * 0.25);
			bp.frequency.exponentialRampToValueAtTime(b, end);
			const part = ctx.createGain();
			part.gain.value = share;
			voiced.connect(bp);
			breath.connect(bp);
			bp.connect(part).connect(out);
		}
		// (And what doesn't go by the mouth: the chest under it, and the edge of the breath over it.)
		const chest = ctx.createBiquadFilter();
		chest.type = "lowpass";
		chest.frequency.value = 330 / who.mouth;
		const under = ctx.createGain();
		under.gain.value = 0.28;
		voiced.connect(chest).connect(under).connect(out);
		const edge = ctx.createBiquadFilter();
		edge.type = "highpass";
		edge.frequency.value = 3600 / who.mouth;
		const over = ctx.createGain();
		over.gain.value = 0.16;
		breath.connect(edge).connect(over).connect(out);
	}

	/** Knocked out of them: whatever a throat is saying stops short. */
	choke(throat: 0 | 1): void {
		const own = this.throats[throat] as (typeof this.throats)[number];
		own.cut?.gain.setTargetAtTime(0, this.ctx.currentTime + this.when, 0.01);
		own.cut = null;
	}

	// ── The crowd ──────────────────────────────────────────────────────

	/**
	 * A voice: a buzz at `f0` (a sawtooth, as vocal folds are) through the
	 * mouth's two resonances, `formant` and a second higher one, rising a
	 * little and falling away over `dur` (`glide`: how far, a share of f0),
	 * with a shake in it (`vibrato`, a share of f0, at about 6 a second).
	 */
	private voice(
		to: AudioNode,
		f0: number,
		formant: number,
		peak: number,
		dur: number,
		delay: number,
		glide: number,
		vibrato: number,
	): void {
		const ctx = this.ctx;
		const t = ctx.currentTime + this.when + delay;
		const o = ctx.createOscillator();
		o.type = "sawtooth";
		o.frequency.setValueAtTime(f0, t);
		o.frequency.linearRampToValueAtTime(f0 * (1 + glide * 0.4), t + dur * 0.3);
		o.frequency.exponentialRampToValueAtTime(Math.max(40, f0 * (1 - glide)), t + dur);
		if (vibrato > 0) {
			const lfo = ctx.createOscillator();
			lfo.frequency.value = rand(5, 7.5);
			const depth = ctx.createGain();
			depth.gain.value = f0 * vibrato;
			lfo.connect(depth).connect(o.frequency);
			lfo.start(t);
			lfo.stop(t + dur + 0.03);
		}
		const g = ctx.createGain();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.min(0.06, dur * 0.25));
		g.gain.setValueAtTime(Math.max(0.0002, peak), t + dur * 0.55);
		g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		for (const [f, q, share] of [
			[formant, 5, 1],
			[formant * rand(2.2, 2.8), 7, 0.45],
		] as const) {
			const bp = ctx.createBiquadFilter();
			bp.type = "bandpass";
			bp.frequency.value = f;
			bp.Q.value = q;
			const part = ctx.createGain();
			part.gain.value = share;
			o.connect(bp).connect(part).connect(g);
		}
		g.connect(to);
		o.start(t);
		o.stop(t + dur + 0.03);
	}

	/**
	 * Those watching who are on a side, cheering a blow landed: a few voices
	 * shouting, each its own pitch and when, over the wash of a crowd's
	 * noise. `size` 0..1: how many.
	 */
	cheer(v: Voice, size: number): void {
		const to = this.at(v);
		const z = Math.max(0, Math.min(1, size));
		const long = rand(0.8, 1.3);
		const L = CROWD_LOUD;
		this.burst(to, "bandpass", rand(800, 1000), (0.06 + 0.16 * z) * L, long, { q: 0.8, attack: 0.08 });
		this.burst(to, "bandpass", rand(2100, 2600), (0.03 + 0.08 * z) * L, long * 0.8, { q: 1.2, attack: 0.1 });
		const voices = 2 + Math.round(6 * z);
		for (let i = 0; i < voices; i++) {
			const f0 = rand(170, 420);
			this.voice(to, f0, rand(650, 1100), rand(0.025, 0.05) * L, rand(0.35, 0.9), rand(0, 0.3), rand(0.1, 0.25), 0.02);
		}
	}

	/** A heavy blow, seen by those watching: an "ooh" from them, drawn in and let go. `size` 0..1: how many. */
	gasp(v: Voice, size: number): void {
		const to = this.at(v);
		const z = Math.max(0, Math.min(1, size));
		const L = CROWD_LOUD;
		this.burst(to, "bandpass", 1300, (0.04 + 0.08 * z) * L, 0.18, { q: 1, sweepTo: 2100, attack: 0.08 });
		const voices = 2 + Math.round(5 * z);
		for (let i = 0; i < voices; i++) {
			const f0 = rand(130, 260);
			this.voice(
				to,
				f0,
				rand(330, 460),
				rand(0.03, 0.055) * L,
				rand(0.4, 0.75),
				rand(0.05, 0.2),
				rand(0.05, 0.15),
				0.015,
			);
		}
	}

	/** One person screaming: high, shaking, rising and falling away. */
	scream(v: Voice): void {
		const to = this.at(v);
		const dur = rand(0.4, 0.85);
		const L = CROWD_LOUD;
		this.voice(to, rand(450, 900), rand(1000, 1450), rand(0.04, 0.07) * L, dur, 0, rand(0.15, 0.3), rand(0.025, 0.04));
		this.burst(to, "bandpass", rand(2300, 2900), 0.03 * L, dur * 0.8, { q: 2, attack: 0.03 });
	}

	/** Somebody hurt, as they lie there: low, through a mouth that's hardly open, sinking, a moment after they've come down. */
	groan(v: Voice): void {
		const to = this.at(v);
		const L = CROWD_LOUD;
		const f0 = rand(115, 235);
		const dur = rand(0.55, 1);
		this.voice(to, f0, rand(380, 560), rand(0.045, 0.065) * L, dur, rand(0.25, 0.6), rand(0.25, 0.4), 0.018);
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
			case "tin": {
				// Thin sheet and hollow tube (a duct, a drainpipe): it booms a little, rings, and rattles as it goes over.
				const base = rand(320, 460);
				for (const [mult, peak, dur] of [
					[1, 0.2, 0.2],
					[1.72, 0.16, 0.28],
					[2.91, 0.12, 0.34],
					[4.37, 0.07, 0.22],
				] as const) {
					this.tone(to, "sine", base * mult, base * mult * 0.975, peak * s, dur * (0.6 + 0.6 * s));
				}
				this.burst(to, "bandpass", 1900, 0.4 * s, 0.05, { q: 1.1 });
				this.burst(to, "lowpass", 520, 0.34 * s, 0.1);
				const rattles = breaking ? 10 : 5;
				for (let i = 0; i < rattles; i++) {
					this.burst(to, "bandpass", rand(1700, 4200), rand(0.1, 0.26) * s, rand(0.012, 0.03), {
						q: 4,
						delay: rand(0.05, breaking ? 0.6 : 0.36),
					});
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
			case "brick": {
				// Fired clay: a hard knock, and bricks clinking off each other as they go.
				this.tone(to, "sine", 98, 38, 0.6 * s, 0.24);
				this.burst(to, "lowpass", 620, 0.5 * s, breaking ? 0.55 : 0.24, { sweepTo: 240 });
				this.burst(to, "bandpass", 1500, 0.55 * s, 0.05, { q: 1.2 });
				const bits = breaking ? 13 : 3;
				for (let i = 0; i < bits; i++) {
					const f = rand(1400, 3000);
					const delay = rand(0.03, breaking ? 0.8 : 0.25);
					this.tone(to, "triangle", f, f * 0.96, rand(0.05, 0.13) * s, rand(0.02, 0.05), delay, 0.001);
					this.burst(to, "bandpass", f * 1.2, rand(0.06, 0.14) * s, 0.02, { q: 3, delay });
				}
				break;
			}
			case "plaster": {
				// Plaster on lath: a dry crack, and it crumbling down, with little weight in it and a lot of dust.
				this.tone(to, "sine", 160, 62, 0.48 * s, 0.14);
				this.burst(to, "bandpass", 850, 0.9 * s, 0.08, { q: 0.9 });
				this.burst(to, "bandpass", 2700, 0.24 * s, breaking ? 0.7 : 0.2, { q: 0.6, attack: 0.03, sweepTo: 1300 });
				const bits = breaking ? 9 : 3;
				for (let i = 0; i < bits; i++) {
					this.burst(to, "bandpass", rand(600, 1500), rand(0.08, 0.2) * s, rand(0.02, 0.05), {
						q: 2,
						delay: rand(0.03, breaking ? 0.6 : 0.2),
					});
				}
				break;
			}
			case "soft": {
				// A sofa or a bed, shoved: a dull whump, and its cloth.
				this.tone(to, "sine", 118, 58, 0.3 * s, 0.13);
				this.burst(to, "lowpass", 460, 0.6 * s, 0.15);
				this.burst(to, "bandpass", 1300, 0.1 * s, 0.2, { q: 0.7, attack: 0.03 });
				break;
			}
			case "canvas": {
				// An awning: the rip of it, a flap or two as it takes the air, and the light rattle of its frame.
				this.burst(to, "bandpass", 1300, s, 0.11, { q: 0.7, attack: 0.012, sweepTo: 3400 });
				for (let i = 0; i < 3; i++) {
					this.burst(to, "lowpass", rand(520, 860), (1.2 - 0.26 * i) * s, 0.075, {
						attack: 0.018,
						delay: 0.09 + 0.12 * i + rand(0, 0.04),
					});
				}
				for (let i = 0; i < 4; i++) {
					const f = rand(900, 1900);
					this.tone(to, "sine", f, f * 0.98, rand(0.08, 0.16) * s, rand(0.06, 0.14), rand(0.04, 0.34));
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

	// ── For the player alone ───────────────────────────────────────────

	/** What the player needs to know, heard (see cues.ts): quiet, dry, and from nowhere in particular. */
	cue(what: Cue): void {
		const to = this.at(CENTRE);
		/** A soft note, and its octave: nothing in the fight has a pitch like it. */
		const note = (f: number, delay: number, dur: number, peak = 0.13) => {
			this.tone(to, "triangle", f, f, peak, dur, delay, 0.006);
			this.tone(to, "sine", f * 2, f * 2, peak * 0.45, dur * 0.7, delay, 0.006);
		};
		switch (what) {
			// A power back: two notes up, each power its own; the super hurl's are three, higher. A part of the meter
			// there to spend is the first of those three.
			case "tear":
				note(392, 0, 0.12);
				note(523, 0.08, 0.2);
				break;
			case "clap":
				note(494, 0, 0.12);
				note(659, 0.08, 0.2);
				break;
			case "part":
				note(587, 0, 0.26, 0.12);
				break;
			case "super":
				note(587, 0, 0.12, 0.15);
				note(784, 0.08, 0.12, 0.15);
				note(1175, 0.16, 0.34, 0.16);
				break;
			// The clock: wood on wood, higher over the last few.
			case "tick":
			case "last": {
				const f = what === "last" ? 1750 : 1250;
				this.tone(to, "sine", f, f * 0.9, 0.2, 0.05, 0, 0.001);
				this.burst(to, "bandpass", f * 1.6, 0.16, 0.02, { q: 2 });
				break;
			}
			// Dazed: two tones a few beats a second apart, sinking.
			case "dazed":
				for (const [f, end] of [
					[318, 236],
					[327, 244],
				] as const) {
					this.tone(to, "triangle", f, end, 0.09, 0.7, 0, 0.05);
					this.tone(to, "sine", f / 2, end / 2, 0.07, 0.7, 0, 0.05);
				}
				break;
			// A parry that caught nothing: a dull click.
			case "missed":
				this.tone(to, "triangle", 260, 170, 0.18, 0.045, 0, 0.001);
				this.burst(to, "lowpass", 900, 0.3, 0.025);
				break;
			// A press that came to nothing: two dull knocks, the second lower. No.
			case "refused":
				for (const [f, delay] of [
					[330, 0],
					[247, 0.075],
				] as const) {
					this.tone(to, "triangle", f, f * 0.84, 0.17, 0.055, delay, 0.001);
					this.burst(to, "lowpass", 800, 0.2, 0.02, { delay });
				}
				break;
			case "heart":
				this.pulse(CENTRE, 0.5);
				// (Where a laptop's own speakers can play it.)
				this.burst(to, "bandpass", 340, 0.75, 0.08, { q: 0.9 });
				this.burst(to, "bandpass", 310, 0.5, 0.07, { q: 0.9, delay: 0.24 });
				break;
		}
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

	/**
	 * Short musical calls for the match: the round announced, "fight!", the match won, lost or drawn. `key` is the
	 * root of whatever music's playing (Hz), in any octave: they're in it, in the octave round the A below middle C.
	 */
	sting(what: "round" | "fight" | "win" | "lose" | "draw" | "timeUp", key = 220): void {
		const to = this.at(CENTRE);
		const home = key * 2 ** Math.round(Math.log2(220 / key));
		const note = (semis: number, delay: number, dur: number, peak = 0.14, type: OscillatorType = "square") => {
			const f = home * 2 ** (semis / 12);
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
				// (Open, neither major nor minor: it's struck over whatever chord the music comes in on.)
				for (const s of [0, 7, 12, 19]) note(s, 0, 0.5, 0.11, "sawtooth");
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
			case "draw":
				// (Out to the fifth and back where it began: neither glad nor sorry, and nothing settled.)
				[0, 7, 5, 0].forEach((s, i) => {
					note(s, i * 0.17, i === 3 ? 0.75 : 0.22, 0.13, "triangle");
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
