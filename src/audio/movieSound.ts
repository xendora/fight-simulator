import { MOVES } from "../content/moves";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import { Score } from "./score";
import { CENTRE, Synth, type Voice } from "./synth";

/**
 * How a movie sounds.
 *
 * - "action": the game's own sound (its music and the city), as a match has it.
 * - "duel": a film's sound, after the hand-drawn duels it's modelled on.
 *   Long stand-offs nearly silent, wind and a low rumble under them and now
 *   and then a heartbeat; no music with a beat to it in the exchanges (the
 *   blows are the rhythm), only a drone that rises with them; every blow
 *   landing as a film hears one (a sub drop, the punch of the body, the
 *   crack, a rush of air, and a room's worth of echo off the big ones);
 *   silence, all of it gone, as the finish comes; and after the last blow a
 *   ring in the ears and the wind coming back.
 *
 * - "exchange": the duel's blows, the light ones lighter (they come six a
 *   second), over a score that drives as hard as the script says (see
 *   `Score`), from a low note in a stand-off to flat out at the end.
 */
export type SoundStyle = "action" | "duel" | "exchange";

/** The sound that runs on under a movie (0..1 each): wind, a drone, the game's music, and how muffled it all is (slow motion). */
export interface Bed {
	wind: number;
	drone: number;
	music: number;
	muffle: number;
	/** How hard the score drives, for a scene that has one. */
	score?: number;
}

/** What a duel's sound needs to know of the movie each frame. */
export interface MovieMoment {
	/** Real seconds since the last frame. */
	dt: number;
	/** How fast the game's clock runs (below 1: slow motion). */
	slow: number;
	/** The script's finish has begun, or the beat asks for silence (see `Beat.hush`): nothing is heard but the blows. */
	finishing: boolean;
	/** Someone's been knocked out. */
	over: boolean;
	/** How hard the script has the score driving (0..1), and whether each of them has a blade out. */
	score?: number;
	blades?: readonly [boolean, boolean];
}

/** The sound's own numbers. Levels 0..1, times in seconds. */
export const SCORE = {
	/** This long without a blow, and it's a stand-off again: the wind comes up and the drone goes. */
	calmAfter: 2.2,
	/** How fast the exchange's heat cools (1/s), and how much a blow of each strength adds. */
	cool: 0.45,
	heat: 0.55,
	/** A heartbeat this often in a stand-off (69 a minute, as in the film it follows). */
	pulseEvery: 60 / 69,
	/** Wind in a stand-off, and under an exchange. */
	// (A stand-off sits about 12 dB under an exchange, as in the film measured.)
	wind: { calm: 0.55, fighting: 0.2, after: 0.45, alone: 1.4 },
	/** After the knockout, the ring in the ears lasts this long. */
	ring: 4,
	/** How much of everything goes to the echo. */
	reverb: 0.3,
} as const;

/**
 * Plays a movie's sound for one style: turns what happens into the synth's
 * recipes, and keeps the bed under it moving. Everything it plays goes to
 * `synth`, everything continuous to `bed`, so the same decisions make the
 * sound heard live and the sound of a film rendered offline.
 */
export class MovieSound {
	/** How hot the exchange is (0..1): the drone follows it. */
	private heat = 0;
	/** Seconds since the last blow landed, and since the last heartbeat. */
	private sinceHit = Number.POSITIVE_INFINITY;
	private sinceBeat = 0;
	private rang = false;
	/** Who has a blade out. */
	private blades: readonly [boolean, boolean] = [false, false];

	constructor(
		readonly style: SoundStyle,
		private readonly synth: Synth,
		private readonly bed: (b: Bed) => void,
	) {}

	/** Does it handle the fight's own blows (rather than the game's sound)? */
	get styled(): boolean {
		return this.style !== "action";
	}

	/** Blade against blade. */
	private get crossed(): boolean {
		return this.blades[0] && this.blades[1];
	}

	/** Each frame: the bed, and the heartbeat. */
	frame(m: MovieMoment): void {
		if (this.style === "action") {
			this.bed({ wind: 0, drone: 0, music: m.over ? 0 : 1, muffle: 0 });
			return;
		}
		this.blades = m.blades ?? [false, false];
		if (this.style === "exchange") {
			// (The score is the script's, start to finish: only the wind comes and goes with it.)
			const score = m.score ?? 0;
			const wind = score < 0.05 ? SCORE.wind.alone : score < 0.15 ? SCORE.wind.calm : SCORE.wind.fighting * 0.6;
			this.bed({ wind, drone: 0, music: 0, muffle: m.slow < 0.5 ? 0.85 : 0, score });
			return;
		}
		this.heat *= Math.exp(-SCORE.cool * m.dt);
		this.sinceHit += m.dt;
		this.sinceBeat += m.dt;
		const calm = this.sinceHit > SCORE.calmAfter;
		// As the finish comes: nothing. Not the wind, not the drone.
		const silent = m.finishing && !m.over;
		const wind = silent ? 0 : m.over ? SCORE.wind.after : calm ? SCORE.wind.calm : SCORE.wind.fighting;
		this.bed({
			wind,
			drone: silent || m.over ? 0 : Math.min(1, this.heat),
			music: 0,
			muffle: m.slow < 0.5 ? 1 : 0,
		});
		if (calm && !silent && !m.over && this.sinceBeat >= SCORE.pulseEvery) {
			this.sinceBeat = 0;
			this.synth.pulse(CENTRE, 0.8);
		}
	}

	/**
	 * This frame's events, in a duel's way (a duel's blows, falls and big
	 * moves); what it leaves to the game's own sound (a wall breaking, a car,
	 * an explosion) it returns.
	 */
	handle(events: readonly SimEvent[], sim: Sim, locate: (p: { x: number; y: number; z: number }) => Voice): SimEvent[] {
		if (this.style === "action") return events.slice();
		const rest: SimEvent[] = [];
		const s = this.synth;
		const body = (who: 0 | 1) => {
			const f = sim.fighters[who];
			return locate({ x: f.pos.x, y: f.pos.y + 1, z: f.pos.z });
		};
		for (const e of events) {
			switch (e.type) {
				case "attack":
					if (this.blades[e.who]) s.swish(body(e.who), 0.5, MOVES[e.move].startup / 60);
					else s.whoosh(body(e.who), 0.6, MOVES[e.move].startup / 60);
					break;
				case "shade":
					if (e.how === "hit") s.hit(locate(e.point), 0.5);
					else if (e.how === "gone") s.puff(locate(e.point));
					break;
				case "hit": {
					if (e.damage <= 0 && e.move === "superHurl") break;
					if (this.style === "exchange" && e.strength < 0.6 && !e.ender) {
						s.hit(locate(e.point), 0.35 + e.strength * 0.6, { counter: e.counter });
						s.crack(locate(e.point), e.strength);
						break;
					}
					const strength = 0.3 + 0.7 * e.strength;
					s.impact(locate(e.point), strength + (e.counter ? 0.15 : 0));
					if (this.style === "exchange") s.crack(locate(e.point), 1);
					this.heat = Math.min(1, this.heat + SCORE.heat * strength);
					this.sinceHit = 0;
					break;
				}
				case "block":
					if (this.crossed) {
						s.steel(locate(e.point), e.strength);
						break;
					}
					s.block(locate(e.point), e.strength);
					if (this.style === "exchange") break;
					s.impact(locate(e.point), 0.2);
					break;
				case "parry":
					if (this.crossed) s.steel(locate(e.point), 0.5 + 0.5 * e.strength);
					else if (this.style === "exchange") s.block(locate(e.point), 0.6 + 0.4 * e.strength);
					else s.parry(locate(e.point));
					break;
				case "clash":
					if (this.crossed) {
						s.steel(locate(e.point), 1);
						s.impact(locate(e.point), 0.25 + 0.4 * e.strength);
						break;
					}
					s.parry(locate(e.point));
					s.impact(locate(e.point), 0.3 + 0.6 * e.strength);
					break;
				case "slip":
					s.whoosh(locate(e.point), 0.35);
					break;
				case "recover":
					s.whoosh(body(e.who), 0.4);
					break;
				case "knockdown":
					s.thud(body(e.who), 0.8);
					s.impact(body(e.who), 0.35);
					break;
				case "ko":
					s.impact(body(e.victim), 1);
					s.knockout(body(e.victim));
					if (!this.rang) s.ring(CENTRE, SCORE.ring);
					this.rang = true;
					break;
				case "dodge":
					s.whoosh(body(e.who), 0.25);
					break;
				case "grab":
					s.reach(body(e.who));
					break;
				case "dash":
					s.whoosh(locate(e.point), 0.8);
					break;
				case "finish":
				case "pounce":
				case "propThrow":
				case "swing":
					s.whoosh(body(e.who), 1);
					break;
				case "superHurl":
					s.whoosh(locate(e.point), 1);
					s.swell(locate(e.point), 0.9, 0.5);
					break;
				case "burst":
					s.breakOut(locate(e.point));
					break;
				case "tear":
					s.whoosh(locate(e.point), 1);
					s.swell(locate(e.point), 0.5, 0.3);
					break;
				case "clapStart":
				case "chargeStart":
					s.swell(body(e.who), 0.9, 0.3);
					break;
				case "clap":
					s.thunderclap(locate(e.point), e.power);
					s.impact(locate(e.point), 0.6 + 0.4 * e.power);
					break;
				case "land":
				case "slam":
					s.thud(locate(e.point), 0.5 + 0.5 * e.strength);
					break;
				default:
					rest.push(e);
			}
		}
		return rest;
	}
}

/** A sound asked of the synth, and when (film seconds): to be played again offline. */
export interface SynthCall {
	t: number;
	/** Which chain it went to: the movie's (with its echo) or the game's. */
	bus: "movie" | "game";
	name: string;
	args: unknown[];
}

/**
 * A stand-in for the synth that only writes down what it's asked to play,
 * and when (`clock`): what a film's sound is rendered from afterwards.
 */
export function recordingSynth(calls: SynthCall[], bus: SynthCall["bus"], clock: () => number): Synth {
	return new Proxy({} as Synth, {
		get: (_, name) =>
			name === "when"
				? 0
				: (...args: unknown[]) => {
						calls.push({ t: clock(), bus, name: String(name), args: JSON.parse(JSON.stringify(args)) });
					},
		set: () => true,
	});
}

/** An echo, made in code: a couple of seconds of noise dying away, a little different in each ear. */
function impulse(ctx: BaseAudioContext, seconds: number): AudioBuffer {
	const len = Math.floor(ctx.sampleRate * seconds);
	const buf = ctx.createBuffer(2, len, ctx.sampleRate);
	for (let c = 0; c < 2; c++) {
		const d = buf.getChannelData(c);
		for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
	}
	return buf;
}

/** A loop of noise: white, or brown (a rumble). */
function noiseLoop(ctx: BaseAudioContext, brown: boolean): AudioBufferSourceNode {
	const len = ctx.sampleRate * 4;
	const buf = ctx.createBuffer(1, len, ctx.sampleRate);
	const d = buf.getChannelData(0);
	let last = 0;
	for (let i = 0; i < len; i++) {
		const w = Math.random() * 2 - 1;
		last = brown ? (last + w * 0.02) / 1.02 : w;
		d[i] = brown ? last * 3.5 : w;
	}
	const src = ctx.createBufferSource();
	src.buffer = buf;
	src.loop = true;
	return src;
}

/** An exchange's tone (decibels), and how much louder it goes in. Set from what the film it follows measures. */
const TONE = { low: -3, mid: 3, high: 8, level: 1.25 } as const;

/**
 * The chain a movie's sound goes through, on any audio context (live, or
 * offline for a film): the synth for the blows into an echo, and the bed
 * under it (wind, rumble and a drone), all through a filter that muffles it
 * in slow motion. `set` moves the bed to a new state at a time.
 */
export function movieChain(ctx: BaseAudioContext, out: AudioNode, style: SoundStyle, live = true) {
	const muffle = ctx.createBiquadFilter();
	muffle.type = "lowpass";
	muffle.frequency.value = 18000;
	if (style === "exchange") {
		// (Close and hard, as the films it follows are mixed: the top brought up, the very bottom held back, and all
		// of it louder into the limiter.)
		const low = ctx.createBiquadFilter();
		low.type = "lowshelf";
		low.frequency.value = 95;
		low.gain.value = TONE.low;
		const mid = ctx.createBiquadFilter();
		mid.type = "peaking";
		mid.frequency.value = 900;
		mid.Q.value = 0.5;
		mid.gain.value = TONE.mid;
		const high = ctx.createBiquadFilter();
		high.type = "highshelf";
		high.frequency.value = 2600;
		high.gain.value = TONE.high;
		const level = ctx.createGain();
		level.gain.value = TONE.level;
		muffle.connect(low).connect(mid).connect(high).connect(level).connect(out);
	} else muffle.connect(out);
	const dry = ctx.createGain();
	dry.connect(muffle);
	const verb = ctx.createConvolver();
	verb.buffer = impulse(ctx, 2.4);
	const wet = ctx.createGain();
	wet.gain.value = SCORE.reverb;
	dry.connect(wet).connect(verb).connect(muffle);
	const synth = new Synth(ctx, dry);
	// The wind: noise through a band that wanders, and a rumble under it.
	const wind = ctx.createGain();
	wind.gain.value = 0;
	wind.connect(muffle);
	const gust = noiseLoop(ctx, false);
	const band = ctx.createBiquadFilter();
	band.type = "bandpass";
	band.frequency.value = 420;
	band.Q.value = 0.8;
	const lfo = ctx.createOscillator();
	lfo.frequency.value = 0.09;
	const depth = ctx.createGain();
	depth.gain.value = 220;
	lfo.connect(depth).connect(band.frequency);
	const gustLevel = ctx.createGain();
	gustLevel.gain.value = 0.05;
	gust.connect(band).connect(gustLevel).connect(wind);
	const rumble = noiseLoop(ctx, true);
	const low = ctx.createBiquadFilter();
	low.type = "lowpass";
	low.frequency.value = 140;
	const rumbleLevel = ctx.createGain();
	rumbleLevel.gain.value = 0.12;
	rumble.connect(low).connect(rumbleLevel).connect(wind);
	// The drone: two low saws a fifth apart, drifting against each other, darkly filtered.
	const drone = ctx.createGain();
	drone.gain.value = 0;
	const dark = ctx.createBiquadFilter();
	dark.type = "lowpass";
	dark.frequency.value = 260;
	dark.connect(drone).connect(muffle);
	const oscs = [36.7, 36.9, 55.0].map((f) => {
		const o = ctx.createOscillator();
		o.type = "sawtooth";
		o.frequency.value = f;
		const g = ctx.createGain();
		g.gain.value = 0.05;
		o.connect(g).connect(dark);
		return o;
	});
	for (const n of [gust, rumble, lfo, ...oscs]) n.start();
	const score = new Score(ctx, muffle);
	const ramp = (p: AudioParam, v: number, at: number, k: number) => p.setTargetAtTime(v, at, k);
	return {
		synth,
		/** In without the echo (the game's own sounds). */
		plain: muffle as AudioNode,
		set(b: Bed, at: number): void {
			ramp(wind.gain, b.wind, at, 0.35);
			ramp(drone.gain, b.drone, at, 0.5);
			ramp(muffle.frequency, b.muffle > 0 ? 18000 - 17000 * b.muffle : 18000, at, 0.08);
			if (b.score !== undefined && live) {
				score.level = b.score;
				score.update();
			}
		},
		score,
		stop(): void {
			score.stop();
			for (const n of [gust, rumble, lfo, ...oscs]) n.stop();
		},
	};
}

/** What a film's sound is made from: the synth's calls, the bed as it went, and when the game's music played. */
export interface FilmSound {
	style: SoundStyle;
	calls: SynthCall[];
	beds: { t: number; bed: Bed }[];
	seconds: number;
}

/** Rendering a film's sound, it stops this often to lay down what comes next, and that this far ahead (seconds). */
const LAID = { every: 1, ahead: 1.5 } as const;

/**
 * Render a film's sound offline: every call played again at its time, the
 * bed moved as it was, through the same chains, into one stereo buffer.
 */
export async function renderFilmSound(film: FilmSound, sampleRate = 48_000): Promise<AudioBuffer> {
	const { Music } = await import("./music");
	const ctx = new OfflineAudioContext(2, Math.ceil(film.seconds * sampleRate), sampleRate);
	const limiter = ctx.createDynamicsCompressor();
	limiter.threshold.value = -10;
	limiter.knee.value = 8;
	limiter.ratio.value = 12;
	limiter.attack.value = 0.002;
	limiter.release.value = 0.15;
	// (A hair under full: the limiter lets the very front of a blow through, and the encoder adds a little of its own.)
	const trim = ctx.createGain();
	trim.gain.value = 0.9;
	limiter.connect(trim).connect(ctx.destination);
	const master = ctx.createGain();
	master.gain.value = 0.8;
	master.connect(limiter);
	const movie = movieChain(ctx, master, film.style, false);
	const game = new Synth(ctx, movie.plain);
	for (const { t, bed } of film.beds) movie.set(bed, t);
	// The game's music, while the bed asked for it.
	const musicGain = ctx.createGain();
	musicGain.gain.value = 0.32;
	musicGain.connect(master);
	const music = new Music(ctx, musicGain);
	let from = -1;
	for (const { t, bed } of film.beds) {
		if (bed.music > 0 && from < 0) from = t;
		if (bed.music <= 0 && from >= 0) {
			music.renderBetween(from, t);
			from = -1;
		}
	}
	if (from >= 0) music.renderBetween(from, film.seconds);
	// Everything else is laid down as it comes to it, a little ahead, not all at the start: thousands of notes
	// waiting their turn would each cost it time from the first moment to the last.
	const scored = film.beds.some((b) => (b.bed.score ?? 0) > 0);
	let bed = 0;
	const level = (t: number) => {
		while (bed + 1 < film.beds.length && (film.beds[bed + 1] as (typeof film.beds)[number]).t <= t) bed++;
		return film.beds[bed]?.bed.score ?? 0;
	};
	const calls = [...film.calls].sort((a, b) => a.t - b.t);
	let called = 0;
	const layTo = (until: number) => {
		if (scored) movie.score.layTo(Math.min(until, film.seconds), level);
		for (; called < calls.length; called++) {
			const c = calls[called] as SynthCall;
			if (c.t >= until) break;
			const synth = c.bus === "movie" ? movie.synth : game;
			synth.when = Math.max(0, c.t - ctx.currentTime);
			const play = (synth as unknown as Record<string, (...a: unknown[]) => void>)[c.name];
			play?.apply(synth, c.args);
		}
	};
	layTo(LAID.ahead);
	for (let t = LAID.every; t < film.seconds; t += LAID.every) {
		void ctx.suspend(t).then(() => {
			layTo(t + LAID.ahead);
			void ctx.resume();
		});
	}
	return ctx.startRendering();
}
