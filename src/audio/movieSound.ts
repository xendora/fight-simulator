import { MOVES } from "../content/moves";
import { LASH } from "../content/power";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import { type Around, Loops } from "./around";
import { evenOut } from "./loudness";
import { type Band, type CutShort, MUSIC_LEVEL, Music } from "./music";
import { Place } from "./place";
import { Score } from "./score";
import { CENTRE, type Locate, Synth } from "./synth";
import { type Ending, TRACKS, type Track } from "./tracks";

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
 *
 * - "rumble": an exchange's, with people all round it: a murmur under
 *   everything that rises with the fight, an "ooh" at the heavy blows, and
 *   a roar for a knockout and whoever comes in next.
 */
export type SoundStyle = "action" | "duel" | "exchange" | "rumble";

/** The sound that runs on under a movie (0..1 each): wind, a drone, and how muffled it all is (slow motion). */
export interface Bed {
	wind: number;
	drone: number;
	muffle: number;
	/** How hard the score drives, for a scene that has one. */
	score?: number;
	/** How loud the people round it are, for one that has them. */
	crowd?: number;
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
	/** How fast the people round it settle again (1/s), and no sooner than this after one "ooh" is there another (s). */
	settles: 0.35,
	gaspEvery: 1.4,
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
	private sinceGasp = 0;
	private rang = false;
	/** How worked up the people round it are (0..1). */
	private roused = 0;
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

	/** Is it the exchange's sound, whatever else it has with it? */
	private get exchanged(): boolean {
		return this.style === "exchange" || this.style === "rumble";
	}

	/** Blade against blade. */
	private get crossed(): boolean {
		return this.blades[0] && this.blades[1];
	}

	/** Each frame: the bed, and the heartbeat. */
	frame(m: MovieMoment): void {
		// (The game's own sound has all it needs from the fight.)
		if (this.style === "action") return;
		this.blades = m.blades ?? [false, false];
		this.sinceGasp += m.dt;
		if (this.exchanged) {
			// (The score is the script's, start to finish: only the wind comes and goes with it.)
			const score = m.score ?? 0;
			const wind = score < 0.05 ? SCORE.wind.alone : score < 0.15 ? SCORE.wind.calm : SCORE.wind.fighting * 0.6;
			const bed: Bed = { wind, drone: 0, muffle: m.slow < 0.5 ? 0.85 : 0, score };
			if (this.style === "rumble") {
				this.roused *= Math.exp(-SCORE.settles * m.dt);
				// (They hold their breath with everybody else.)
				bed.crowd = m.finishing && !m.over ? 0.12 : 0.22 + 0.2 * score + 0.58 * this.roused;
				bed.wind = 0;
			}
			this.bed(bed);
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
	handle(events: readonly SimEvent[], sim: Sim, locate: Locate): SimEvent[] {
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
					if (this.exchanged && e.strength < 0.6 && !e.ender) {
						s.hit(locate(e.point), 0.35 + e.strength * 0.6, { counter: e.counter });
						s.crack(locate(e.point), e.strength);
						break;
					}
					const strength = 0.3 + 0.7 * e.strength;
					if (this.style === "rumble" && this.sinceGasp > SCORE.gaspEvery) {
						this.sinceGasp = 0;
						this.roused = Math.max(this.roused, 0.3 + 0.35 * e.strength);
						if (e.combo % 2 === 0) s.gasp(CENTRE, e.strength);
						else s.cheer(CENTRE, e.strength * 0.7);
					}
					s.impact(locate(e.point), strength + (e.counter ? 0.15 : 0));
					if (this.exchanged) s.crack(locate(e.point), 1);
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
					if (this.exchanged) break;
					s.impact(locate(e.point), 0.2);
					break;
				case "parry":
					if (this.crossed) s.steel(locate(e.point), 0.5 + 0.5 * e.strength);
					else if (this.exchanged) s.block(locate(e.point), 0.6 + 0.4 * e.strength);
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
				case "enter":
					// (Another fight, and another knockout to come.)
					this.rang = false;
					this.roused = Math.max(this.roused, 0.8);
					s.cheer(CENTRE, 1);
					s.whoosh(locate(e.point), 1);
					break;
				case "ko":
					if (this.style === "rumble") {
						this.roused = 1;
						s.cheer(CENTRE, 1);
						s.cheer(CENTRE, 0.8);
					}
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
				case "fault":
					s.pound(locate(e.point), e.power);
					s.impact(locate(e.point), 0.5 + 0.4 * e.power);
					break;
				case "lash":
					s.lashed(locate(e.point), e.power, LASH.out / 60);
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

/** Something asked of the game's music, and when (film seconds). */
export interface MusicCall {
	t: number;
	name: "begin" | "start" | "stop" | "cut" | "answer" | "land" | "top" | "dip" | "pickUp" | "intensity";
	args: unknown[];
}

/** The same for the music: it's told what the game's is, and only writes it down. */
export class WrittenMusic implements Band {
	on = false;
	key = (TRACKS[0] as Track).root;
	private level = -1;
	/** What it was picked up from, till the knockout says how far off that was. */
	private picked: MusicCall | null = null;

	constructor(
		private readonly calls: MusicCall[],
		private readonly clock: () => number,
	) {}

	private ask(name: MusicCall["name"], ...args: unknown[]): MusicCall {
		const call = { t: this.clock(), name, args };
		this.calls.push(call);
		return call;
	}

	get intensity(): number {
		return this.level;
	}

	set intensity(level: number) {
		if (level === this.level) return;
		this.level = level;
		this.ask("intensity", level);
	}

	begin(track: Track, seed: number, resting = false): void {
		this.key = track.root;
		this.ask("begin", track, seed, resting);
	}

	/** (How long before the knockout this is, nobody knows till it comes.) */
	pickUp(was: CutShort): void {
		this.on = true;
		this.key = was.track.root;
		this.picked = this.ask("pickUp", was, 0);
	}

	start(): void {
		this.on = true;
		this.ask("start");
	}

	stop(fade?: number): void {
		this.on = false;
		this.ask("stop", fade);
	}

	cut(): void {
		if (this.picked) this.picked.args[1] = this.clock() - this.picked.t;
		this.picked = null;
		this.ask("cut");
	}

	answer(how: Ending, whole: boolean): void {
		this.ask("answer", how, whole);
	}

	land(hold: number): void {
		this.ask("land", hold);
	}

	top(): void {
		this.ask("top");
	}

	dip(deep: number, hold: number): void {
		this.ask("dip", deep, hold);
	}

	/** (Rendered, it lays itself down as it goes.) */
	update(): void {}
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

/** The voices of a lot of people at once, in bands: middle (Hz), width, how loud, and how often it swells (Hz). */
const CROWD_BANDS = [
	[480, 0.9, 0.1, 0.13],
	[1050, 1.1, 0.06, 0.21],
	[2300, 1.3, 0.018, 0.34],
] as const;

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
	if (style === "exchange" || style === "rumble") {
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
	// The people round it: a wash of voices in two bands, each coming and going at its own pace.
	const crowd = ctx.createGain();
	crowd.gain.value = 0;
	crowd.connect(muffle);
	const people = style === "rumble" ? noiseLoop(ctx, false) : null;
	const waves: OscillatorNode[] = [];
	if (people)
		for (const [hz, q, level, rate] of CROWD_BANDS) {
			const f = ctx.createBiquadFilter();
			f.type = "bandpass";
			f.frequency.value = hz;
			f.Q.value = q;
			const g = ctx.createGain();
			g.gain.value = level;
			const wave = ctx.createOscillator();
			wave.frequency.value = rate;
			const swell = ctx.createGain();
			swell.gain.value = level * 0.35;
			wave.connect(swell).connect(g.gain);
			waves.push(wave);
			people.connect(f).connect(g).connect(crowd);
		}
	const running = [gust, rumble, lfo, ...(people ? [people] : []), ...waves];
	const oscs = [36.7, 36.9, 55.0].map((f) => {
		const o = ctx.createOscillator();
		o.type = "sawtooth";
		o.frequency.value = f;
		const g = ctx.createGain();
		g.gain.value = 0.05;
		o.connect(g).connect(dark);
		return o;
	});
	for (const n of [...running, ...oscs]) n.start();
	const score = new Score(ctx, muffle);
	const ramp = (p: AudioParam, v: number, at: number, k: number) => p.setTargetAtTime(v, at, k);
	return {
		synth,
		/** In without the echo (the game's own sounds). */
		plain: muffle as AudioNode,
		set(b: Bed, at: number): void {
			ramp(wind.gain, b.wind, at, 0.35);
			ramp(drone.gain, b.drone, at, 0.5);
			if (people) ramp(crowd.gain, b.crowd ?? 0, at, 0.25);
			ramp(muffle.frequency, b.muffle > 0 ? 18000 - 17000 * b.muffle : 18000, at, 0.08);
			if (b.score !== undefined && live) {
				score.level = b.score;
				score.update();
			}
		},
		score,
		stop(): void {
			score.stop();
			for (const n of [...running, ...oscs]) n.stop();
		},
	};
}

/**
 * What a film's sound is made from: the synth's calls and the music's, the bed as it went, and for the game's own sound
 * what ran on round the fight (see `Loops`) and the place it was all in (how much of a street, and of a room: see
 * `Place`).
 */
export interface FilmSound {
	style: SoundStyle;
	calls: SynthCall[];
	music: MusicCall[];
	beds: { t: number; bed: Bed }[];
	around: { t: number; now: Around }[];
	places: { t: number; street: number; room: number }[];
	seconds: number;
}

/** Rendering a film's sound, it stops this often to lay down what comes next, and that this far ahead (seconds). */
const LAID = { every: 1, ahead: 1.5 } as const;
/** And this often to bring the music on, which lays itself down a little ahead of the clock. */
const PLAYED_ON = 0.1;
/** The last of it dies away, about as a clip's picture goes to black, rather than being cut off (s). */
const GOES = 0.6;
/** A context stops only between one of these and the next (samples). */
const QUANTUM = 128;

/**
 * Render a film's sound offline: every call played again at its time, the bed and what ran on moved as they were, and
 * the music told what it was told when it was told it, through the same chains, into one stereo buffer. Then all of it
 * is brought to the one loudness (see `evenOut`).
 */
export async function renderFilmSound(film: FilmSound, sampleRate = 48_000): Promise<AudioBuffer> {
	const ctx = new OfflineAudioContext(2, Math.ceil(film.seconds * sampleRate), sampleRate);
	const limiter = ctx.createDynamicsCompressor();
	limiter.threshold.value = -10;
	limiter.knee.value = 8;
	limiter.ratio.value = 12;
	limiter.attack.value = 0.002;
	limiter.release.value = 0.15;
	const out = ctx.createGain();
	out.gain.setValueAtTime(1, Math.max(0, film.seconds - GOES));
	out.gain.linearRampToValueAtTime(0, film.seconds);
	limiter.connect(out).connect(ctx.destination);
	const master = ctx.createGain();
	master.gain.value = 0.8;
	master.connect(limiter);
	const movie = movieChain(ctx, master, film.style, false);
	const place = new Place(ctx, movie.plain);
	const game = new Synth(ctx, place.in, movie.plain);
	const musicGain = ctx.createGain();
	musicGain.gain.value = MUSIC_LEVEL;
	musicGain.connect(master);
	const music = new Music(ctx, musicGain);

	/** What there is to do each time it stops, by the quantum. (It can stop once at each, and not before the first.) */
	const stops = new Map<number, (() => void)[]>();
	const at = (t: number, what: () => void) => {
		const k = Math.round((t * sampleRate) / QUANTUM);
		const there = stops.get(k);
		if (there) there.push(what);
		else stops.set(k, [what]);
	};
	for (const { t, street, room } of film.places) at(t, () => place.set(street, room, ctx.currentTime));
	for (const { t, bed } of film.beds) movie.set(bed, t);
	if (film.around.length > 0) {
		const loops = new Loops(ctx, movie.plain);
		for (const { t, now } of film.around) at(t, () => loops.set(now, ctx.currentTime));
	}
	if (film.music.some((c) => c.name === "start" || c.name === "pickUp")) {
		const told = music as unknown as Record<string, (...args: unknown[]) => void>;
		for (const { t, name, args } of film.music)
			at(t, () => {
				if (name === "intensity") music.intensity = args[0] as number;
				else told[name]?.call(music, ...args);
			});
		for (let t = 0; t < film.seconds; t += PLAYED_ON) at(t, () => {});
	}
	// The sounds are laid down as it comes to them, a little ahead, not all at the start: thousands of notes waiting
	// their turn would each cost it time from the first moment to the last.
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
	for (let t = 0; t < film.seconds; t += LAID.every) at(t, () => layTo(t + LAID.ahead));
	for (const [k, all] of stops) {
		const go = () => {
			for (const what of all) what();
			music.update();
		};
		const t = (k * QUANTUM) / sampleRate;
		if (k === 0) go();
		else if (t < film.seconds)
			void ctx.suspend(t).then(() => {
				go();
				void ctx.resume();
			});
	}
	const made = await ctx.startRendering();
	evenOut([made.getChannelData(0), made.getChannelData(1)], sampleRate);
	return made;
}
