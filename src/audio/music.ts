/**
 * Fight music, generated: the tracks in tracks.ts, played. Each bar is worked
 * out as it comes (`compose`), with the parts in as far as `intensity` has
 * brought them, and laid down a little ahead of the clock. A piece carries
 * on through a match (quieter between rounds, waiting through a pause: see
 * `Sfx.setMusic`), and a new match is a new piece, on the next track.
 *
 * The end of a round is its moment: it stops dead at the knockout (`cut`),
 * says how the round went (`answer`), and comes back in at the top of its
 * tune with "Fight!" (`top`). And it gives way to the blows (`dip`).
 *
 * What a knockout cut short is kept (`cutShort`), so that a clip of it has
 * the same bars again, up to there (`pickUp`). A film's music is this one,
 * told again what it was told (see `WrittenMusic` in movieSound.ts).
 */

import {
	answer,
	atRest,
	CALM,
	compose,
	type Ending,
	type Instrument,
	LAP,
	LAYERS,
	type Note,
	TRACKS,
	type Track,
} from "./tracks";

/** The music, under the sound effects, at full volume. */
export const MUSIC_LEVEL = 0.44;

/** How loud each instrument is at full level (before the music's own level). */
const MIX: Record<Instrument, number> = {
	kick: 0.43,
	snare: 0.44,
	hat: 0.105,
	open: 0.1,
	perc: 0.3,
	tom: 0.2,
	bass: 0.24,
	pad: 0.045,
	lead: 0.09,
	second: 0.06,
	pluck: 0.09,
	soft: 0.12,
	brass: 0.07,
};

/** How much more of a wave it takes to be as loud as a square one. */
const WAVES: Readonly<Record<string, number>> = { sawtooth: 1.6, triangle: 1.7, sine: 1.4 };

/**
 * The echo of what's sung or picked: so much of it comes back three sixteenths later on the left, then this much of
 * that on the right, and so on, from one side to the other, each a little duller.
 */
const ECHO = {
	of: new Set<Instrument>(["lead", "second", "perc", "pluck", "soft", "brass"]),
	send: 0.3,
	again: 0.42,
	cutoff: 2600,
};

/**
 * The end of a round: for how long there's nothing at all before it says how that went (s; and the end of a match),
 * and how loud it says it, against the music of a fight: by then there's nothing left to give way to.
 */
export const ROUND_END = { hold: 1.3, match: 1.5, loud: 0.85 } as const;

/** It's laid down this far ahead of the clock (s). */
const AHEAD = 0.2;

/** What was playing as a knockout cut it short. */
export interface CutShort {
	track: Track;
	seed: number;
	/** Where in the piece it had got to, in sixteenths. */
	at: number;
	/** Every bar of it since "Fight!", by its number, and how hard it drove in it. */
	bars: ReadonlyMap<number, number>;
}

/** What the game asks of its music: `Music`, which plays it, or whatever writes it down for a film. */
export type Band = Pick<
	Music,
	| "on"
	| "key"
	| "intensity"
	| "begin"
	| "start"
	| "stop"
	| "cut"
	| "answer"
	| "land"
	| "top"
	| "dip"
	| "pickUp"
	| "update"
>;

/** Where its players can stand, left to right. */
const STANDS = [-0.7, -0.35, 0, 0.35, 0.7] as const;

/**
 * Somewhere to play it: five places from left to right, the echo going from side to side, and one level over the lot.
 * There are two, taken in turn: what was already laid down on the one that's left goes with it, and whatever comes
 * next starts clean on the other.
 */
class Deck {
	private readonly level: AudioParam;
	private readonly stands: readonly AudioNode[];
	private readonly delays: readonly DelayNode[];
	private readonly echo: GainNode;

	constructor(ctx: BaseAudioContext, out: AudioNode) {
		const all = ctx.createGain();
		all.gain.value = 0;
		all.connect(out);
		this.level = all.gain;
		const stand = (pan: number) => {
			const p = ctx.createStereoPanner();
			p.pan.value = pan;
			p.connect(all);
			return p;
		};
		this.stands = STANDS.map(stand);
		const gain = (value: number) => {
			const g = ctx.createGain();
			g.gain.value = value;
			return g;
		};
		const dull = ctx.createBiquadFilter();
		dull.type = "lowpass";
		dull.frequency.value = ECHO.cutoff;
		const [left, right] = [-0.8, 0.8].map((side) => {
			const d = ctx.createDelay(1);
			d.connect(stand(side));
			return d;
		}) as [DelayNode, DelayNode];
		this.delays = [left, right];
		this.echo = gain(ECHO.send);
		this.echo.connect(dull).connect(left);
		left.connect(gain(ECHO.again)).connect(right);
		right.connect(gain(ECHO.again)).connect(left);
	}

	/** A note's sound, to where it stands (and to the echo, if it has one). */
	take(sound: AudioNode, n: Note): void {
		const place = Math.round((Math.max(-0.7, Math.min(0.7, n.pan ?? 0)) + 0.7) / 0.35);
		sound.connect(this.stands[place] as AudioNode);
		if (ECHO.of.has(n.inst)) sound.connect(this.echo);
	}

	/** The echo, in time with the music. */
	inTime(sixteenth: number): void {
		for (const d of this.delays) d.delayTime.value = 3 * sixteenth;
	}

	/** To this level from `at` on, over about so long (s). */
	fade(to: number, at: number, over: number): void {
		this.level.cancelScheduledValues(at);
		this.level.setTargetAtTime(to, at, over / 3);
	}
}

export class Music {
	private playing = false;
	private nextTime = 0;
	/** Sixteenths into the piece (it carries on from here when started again). */
	private step = 0;
	private track: Track = TRACKS[0] as Track;
	private seed = 1;
	/** It's the calm version that's playing, which knows nothing of rounds. */
	private resting = false;
	/** The bar being played, worked out as it began: its notes, by the sixteenth they fall on. */
	private bar: Note[][] = [];
	/** What it's saying of a round that's over: its notes, by the sixteenth, and how far it has got. */
	private said: { notes: Note[][]; step: number } | null = null;
	/** When it was cut dead by a knockout, till it's back (context time); and what it was playing then. */
	private cutAt: number | null = null;
	cutShort: CutShort | null = null;
	/** How hard each bar has driven since "Fight!"; and, picking up what was cut short, how hard each is to. */
	private driven = new Map<number, number>();
	private again: ReadonlyMap<number, number> | null = null;
	/** Has it been playing for a fight since it was last at the top of the tune? */
	private fought = false;
	/** 0 (nothing), 0.1 (between rounds: the pad, a soft kick), to 1 (the deciding moments: everything, an octave up). */
	intensity = 0.5;
	private readonly noise: AudioBuffer;
	private readonly decks: readonly [Deck, Deck];
	private deck: Deck;
	/** What gives way to the blows; till when it's down, and to what. */
	private readonly way: AudioParam;
	private down = { till: 0, to: 1 };

	constructor(
		private readonly ctx: BaseAudioContext,
		out: AudioNode,
	) {
		const way = ctx.createGain();
		way.connect(out);
		this.way = way.gain;
		this.decks = [new Deck(ctx, way), new Deck(ctx, way)];
		this.deck = this.decks[0];
		this.deck.inTime(this.sixteenth);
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

	/** The key it's in (its root, Hz): the match's calls are in it too. */
	get key(): number {
		return this.track.root;
	}

	/** A new piece: this track, from its first bar, going its own way (`seed`); or the calm version of it. */
	begin(track: Track, seed: number, resting = false): void {
		this.track = track;
		this.seed = seed;
		this.resting = resting;
		this.step = 0;
		this.bar = [];
		this.said = null;
		this.cutAt = null;
		this.cutShort = null;
		this.driven = new Map();
		this.again = null;
		this.fought = false;
		this.turnOver(0.3);
		this.nextTime = this.ctx.currentTime + 0.05;
		if (this.playing) this.deck.fade(1, this.ctx.currentTime, 0.1);
	}

	/**
	 * The piece a knockout cut short, from so many seconds before it did, bar for bar as it was: each driving as hard
	 * as it drove. (From less far back than that, it comes in when it did: at the top of the tune, with "Fight!".)
	 */
	pickUp(was: CutShort, before: number): void {
		this.playing = true;
		this.begin(was.track, was.seed);
		this.again = was.bars;
		const from = was.at - before / this.sixteenth;
		const [first = 0] = was.bars.keys();
		this.step = Math.max(Math.ceil(from), first * 16);
		this.nextTime = this.ctx.currentTime + (this.step - from) * this.sixteenth;
	}

	/** Play on from where it was (fading in). */
	start(): void {
		if (this.playing) return;
		this.playing = true;
		this.nextTime = this.ctx.currentTime + 0.05;
		this.deck.fade(this.said ? ROUND_END.loud : 1, this.ctx.currentTime, 0.4);
	}

	/** Stop, fading out over a moment, keeping its place. */
	stop(fade = 0.5): void {
		if (!this.playing) return;
		this.playing = false;
		this.deck.fade(0, this.ctx.currentTime, fade);
	}

	/** The knockout: it stops dead, in the middle of whatever it was playing, and there's nothing at all for a while. */
	cut(): void {
		if (!this.playing || this.resting || this.cutAt !== null) return;
		const now = this.ctx.currentTime;
		// (It's laid down ahead of the clock: where it had got to is where the clock has.)
		const at = this.step - (this.nextTime - now) / this.sixteenth;
		this.cutShort = { track: this.track, seed: this.seed, at, bars: this.driven };
		this.driven = new Map();
		this.turnOver(0.03);
		this.said = null;
		this.cutAt = now;
		this.nextTime = now + ROUND_END.hold;
	}

	/** How the round that's over went, or (`whole`) the match, said once it's been quiet long enough (see tracks.ts). */
	answer(how: Ending, whole: boolean): void {
		this.say(answer(this.track, how, whole), whole ? 4 : 2, whole ? ROUND_END.match : ROUND_END.hold);
	}

	/**
	 * Only where that comes down for a round won, its last bar, so long after the knockout: a clip has no time for
	 * more.
	 */
	land(hold: number): void {
		const last = answer(this.track, "win", false).filter((n) => n.step >= 16);
		this.say(
			last.map((n) => ({ ...n, step: n.step - 16 })),
			1,
			hold,
		);
	}

	private say(said: readonly Note[], bars: number, hold: number): void {
		if (!this.playing || this.resting) return;
		// (The clock can end one too.)
		this.cut();
		this.nextTime = (this.cutAt ?? 0) + hold;
		const notes = Array.from({ length: 16 * bars }, (): Note[] => []);
		for (const n of said) notes[n.step]?.push(n);
		this.said = { notes, step: 0 };
		this.deck.fade(ROUND_END.loud, this.nextTime - 0.05, 0.02);
	}

	/**
	 * "Fight!": in on the beat, at the top of the tune (its next time round, if there's been a fight since the last),
	 * whatever it was in the middle of.
	 */
	top(): void {
		this.cutShort = null;
		if (!this.playing || this.resting) return;
		this.turnOver(0.1);
		this.said = null;
		this.cutAt = null;
		this.driven = new Map();
		this.step = (Math.floor(this.step / (16 * LAP)) + (this.fought ? 1 : 0)) * 16 * LAP;
		this.fought = false;
		this.bar = [];
		this.nextTime = this.ctx.currentTime + 0.02;
		this.deck.fade(1, this.ctx.currentTime, 0.01);
	}

	/** Out of the way of a blow: down by so many dB at once, for so long (s), and back. */
	dip(deep: number, hold: number): void {
		const now = this.ctx.currentTime;
		const { till, to } = this.down;
		// (A light one landing while it's down for a heavy one leaves it there.)
		this.down = { till: Math.max(till, now + hold), to: Math.min(now < till ? to : 1, 10 ** (-deep / 20)) };
		this.way.cancelScheduledValues(now);
		this.way.setTargetAtTime(this.down.to, now, 0.006);
		this.way.setTargetAtTime(1, this.down.till, 0.07);
	}

	/** On to the other deck, while what's on this one dies away over `fade` seconds. */
	private turnOver(fade: number): void {
		this.deck.fade(0, this.ctx.currentTime, fade);
		this.deck = this.decks[this.deck === this.decks[0] ? 1 : 0];
		this.deck.inTime(this.sixteenth);
	}

	private get sixteenth(): number {
		return 60 / this.track.tempo / 4 / (this.resting ? CALM : 1);
	}

	/** Call often (every frame): lays down what's coming up in the next fifth of a second. */
	update(): void {
		if (!this.playing) return;
		// (A tab left in the background falls behind: skip ahead rather than play a burst of old notes.)
		if (this.nextTime < this.ctx.currentTime - 0.1) this.nextTime = this.ctx.currentTime + 0.02;
		this.lay(this.ctx.currentTime + AHEAD);
	}

	/** Lay down `seconds` of it from now, at the intensity it has (offline: to check it). */
	render(seconds: number): void {
		this.start();
		this.lay(seconds);
	}

	/** Everything that's due before `until`. */
	private lay(until: number): void {
		for (; this.nextTime < until; this.nextTime += this.sixteenth) {
			for (const n of this.said ? this.saying(this.said) : this.due(this.nextTime)) this.play(n, this.nextTime);
		}
	}

	/** The next sixteenth of what it's saying. */
	private saying(said: { notes: Note[][]; step: number }): readonly Note[] {
		const notes = said.notes[said.step++] ?? [];
		if (said.step >= said.notes.length) this.said = null;
		return notes;
	}

	/** The next sixteenth of the piece, at `t`. */
	private due(t: number): readonly Note[] {
		if (this.cutAt !== null) {
			// (Back from a knockout, softly, at the next bar line.)
			this.cutAt = null;
			this.step = Math.ceil(this.step / 16) * 16;
			this.deck.fade(1, t, 0.3);
		}
		const s = this.step++ % 16;
		if (s === 0 || this.bar.length === 0) {
			// A new bar: worked out now, at the intensity it has now.
			this.bar = Array.from({ length: 16 }, () => []);
			const bar = Math.floor((this.step - 1) / 16);
			const level = this.again?.get(bar) ?? this.intensity;
			if (level > LAYERS.drums[0]) this.fought = true;
			if (!this.resting) this.driven.set(bar, level);
			const notes = this.resting ? atRest(this.track, bar, this.seed) : compose(this.track, bar, level, this.seed);
			for (const n of notes) {
				// (Picked up part way through one, whatever's being held then is heard for the rest of it.)
				const gone = n.step < s && n.step + n.len > s ? s - n.step : 0;
				this.bar[n.step + gone]?.push(gone > 0 ? { ...n, step: s, len: n.len - gone } : n);
			}
		}
		return this.bar[s] ?? [];
	}

	private play(n: Note, t: number): void {
		const level = n.level * MIX[n.inst];
		const dur = n.len * this.sixteenth;
		const { lead, bassWave } = this.track;
		switch (n.inst) {
			case "kick":
				this.kick(n, t, level);
				break;
			case "snare":
				this.hit(n, t, "bandpass", 1800, level, 0.12);
				this.drum(n, t, 190, level * 0.4, 0.08);
				break;
			case "hat":
				this.hit(n, t, "highpass", 7000, level, 0.035);
				break;
			case "open":
				this.hit(n, t, "highpass", 6500, level, 0.16);
				break;
			case "perc":
				this.hit(n, t, "bandpass", 2600, level, 0.04);
				break;
			case "tom":
				this.drum(n, t, 135, level, 0.2);
				this.hit(n, t, "lowpass", 900, level * 0.25, 0.05);
				break;
			case "bass":
				// (A driving one is struck; a long one is held.)
				if (n.len > 4) this.sing(n, t, bassWave, level, dur, { cutoff: 420, attack: 0.02 });
				else this.voice(n, t, bassWave, level, Math.max(dur * 0.9, this.sixteenth * 1.8), 680);
				break;
			case "pad":
				this.pad(n, t, level, dur);
				break;
			case "lead":
				this.sing(n, t, lead, level, dur, { cutoff: 3400, attack: 0.008 });
				break;
			case "second":
				this.sing(n, t, lead, level, dur, { cutoff: 2200, attack: 0.012 });
				break;
			case "soft":
				this.sing(n, t, "triangle", level, dur, { cutoff: 3000, attack: 0.04 });
				break;
			case "brass":
				this.sing(n, t, "sawtooth", level, dur, { cutoff: 2600, attack: 0.025 });
				break;
			case "pluck":
				this.voice(n, t, "triangle", level, 0.55, 2400);
				break;
		}
	}

	/**
	 * A note's level, from nothing (a gain left as it's made is full up: a wave starting a hair before it's told is a
	 * click).
	 */
	private quiet(): GainNode {
		const g = this.ctx.createGain();
		g.gain.value = 0;
		return g;
	}

	private kick(n: Note, t: number, peak: number): void {
		const o = this.ctx.createOscillator();
		o.frequency.setValueAtTime(150, t);
		o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
		const g = this.quiet();
		g.gain.setValueAtTime(Math.max(0.0002, peak), t);
		g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
		this.deck.take(o.connect(g), n);
		o.start(t);
		o.stop(t + 0.18);
	}

	/** A skin: a tone dropping in pitch (a tom, the body of a snare). */
	private drum(n: Note, t: number, freq: number, peak: number, dur: number): void {
		const o = this.ctx.createOscillator();
		o.frequency.setValueAtTime(freq * 1.6, t);
		o.frequency.exponentialRampToValueAtTime(freq, t + 0.03);
		o.frequency.exponentialRampToValueAtTime(freq * 0.7, t + dur);
		const g = this.quiet();
		g.gain.setValueAtTime(Math.max(0.0002, peak), t);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		this.deck.take(o.connect(g), n);
		o.start(t);
		o.stop(t + dur + 0.02);
	}

	private hit(n: Note, t: number, type: BiquadFilterType, freq: number, peak: number, dur: number): void {
		const src = this.ctx.createBufferSource();
		src.buffer = this.noise;
		const f = this.ctx.createBiquadFilter();
		f.type = type;
		f.frequency.value = freq;
		const g = this.quiet();
		g.gain.setValueAtTime(Math.max(0.0002, peak), t);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		this.deck.take(src.connect(f).connect(g), n);
		src.start(t, Math.random() * 0.2);
		src.stop(t + dur + 0.02);
	}

	/** A struck note: brightest and loudest as it starts, and dying away from there. */
	private voice(n: Note, t: number, type: OscillatorType, level: number, dur: number, cutoff: number): void {
		const peak = level * (WAVES[type] ?? 1);
		const o = this.ctx.createOscillator();
		o.type = type;
		o.frequency.value = n.freq;
		const f = this.ctx.createBiquadFilter();
		f.type = "lowpass";
		f.frequency.setValueAtTime(cutoff, t);
		f.frequency.exponentialRampToValueAtTime(cutoff * 0.35, t + dur);
		const g = this.quiet();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.008);
		g.gain.exponentialRampToValueAtTime(0.001, t + dur);
		this.deck.take(o.connect(f).connect(g), n);
		o.start(t);
		o.stop(t + dur + 0.02);
	}

	/**
	 * A note that's sung: two waves a hair apart, held till it's let go of at its end, and wavering if it's a long
	 * one.
	 */
	private sing(
		n: Note,
		t: number,
		type: OscillatorType,
		level: number,
		dur: number,
		how: { cutoff: number; attack: number },
	): void {
		const peak = level * (WAVES[type] ?? 1);
		const f = this.ctx.createBiquadFilter();
		f.type = "lowpass";
		f.frequency.setValueAtTime(how.cutoff, t);
		f.frequency.exponentialRampToValueAtTime(how.cutoff * 0.5, t + dur);
		const g = this.quiet();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.min(how.attack, dur * 0.3));
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak * 0.6), t + dur * 0.75);
		g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		for (const off of [-5, 5]) {
			const o = this.ctx.createOscillator();
			o.type = type;
			o.frequency.value = n.freq;
			o.detune.setValueAtTime(off, t);
			if (n.len >= 6) {
				o.detune.setValueAtTime(off, t + 0.22);
				let way = 1;
				for (let at = t + 0.3; at < t + dur; at += 0.092, way = -way)
					o.detune.linearRampToValueAtTime(off + 9 * way, at);
			}
			o.connect(f);
			o.start(t);
			o.stop(t + dur + 0.02);
		}
		this.deck.take(f.connect(g), n);
	}

	/** A held chord note: two saws a hair apart, darkened, swelling in and dying away with the bar. */
	private pad(n: Note, t: number, peak: number, dur: number): void {
		const f = this.ctx.createBiquadFilter();
		f.type = "lowpass";
		f.frequency.value = 900;
		const g = this.quiet();
		g.gain.setValueAtTime(0.0001, t);
		g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + Math.min(0.25, dur * 0.3));
		g.gain.setValueAtTime(Math.max(0.0002, peak), t + dur * 0.7);
		g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
		for (const off of [-6, 7]) {
			const o = this.ctx.createOscillator();
			o.type = "sawtooth";
			o.frequency.value = n.freq;
			o.detune.value = off;
			o.connect(f);
			o.start(t);
			o.stop(t + dur + 0.02);
		}
		this.deck.take(f.connect(g), n);
	}
}
