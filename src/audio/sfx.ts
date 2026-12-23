import { bodyScale, type FighterDef } from "../content/fighters";
import { HEAT } from "../content/heat";
import { MOVES, type MoveId } from "../content/moves";
import { CHARGE } from "../content/power";
import { bulk, PROP_SPECS } from "../content/props";
import { swingOf } from "../content/swings";
import { heatOver } from "../heat";
import { IMPACTS, showWeight } from "../render/impact";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import type { Vec3 } from "../sim/vec";
import { Cues } from "./cues";
import {
	type Bed,
	type FilmSound,
	type MovieMoment,
	MovieSound,
	movieChain,
	recordingSynth,
	type SoundStyle,
} from "./movieSound";
import { Music } from "./music";
import { CENTRE, Synth, type Voice } from "./synth";
import { TRACKS, type Track } from "./tracks";

/** Where on screen (and how far off) a point in the world is, for placing its sound. */
export type Locate = (p: Readonly<Vec3>) => Voice;

/** Distance covered per footstep, standard body (m). */
const STEP_LENGTH = 0.85;
/** How long a car's alarm goes after it's hit hard (s), and the gap between beeps. */
const ALARM = { seconds: 5, beat: 0.26 };

/** The music, under the sound effects, at full volume. */
const MUSIC_LEVEL = 0.32;
/** A heavy blow's film impact, against the blow itself. */
const HEAVY_IMPACT = 0.5;

/**
 * The crowd, heard: those watching within `near` metres of the fight count (`full` of them is a
 * crowd at its loudest); the murmur's level at its loudest; how many cheering at once is a full
 * cheer; and the chance someone just scared screams, and the seconds before the next one can.
 */
const CROWD_HEARD = {
	near: 32,
	full: 18,
	murmur: 0.07,
	cheering: 8,
	/** Seconds between one cheer and the next, at the least. */
	cheerRest: 0.6,
	screams: 0.6,
	screamRest: 0.35,
};

/** How heavy a fighter is, for the sound of blows: 0 (Kestrel's weight) to 1 (more than Basalt's). */
/**
 * A shade's blow is heard coming, from where it stands: they're mostly behind whoever they're after. No more than one
 * hiss in this many seconds, however many swing at once.
 */
const SHADE_HISS = 0.12;

/** The call for how a match ended, by who won it (null: nobody). With nobody playing, whoever won, it was won. */
export function resultCall(winner: 0 | 1 | null, watching: boolean): "win" | "lose" | "draw" {
	if (winner === null) return "draw";
	return winner === 0 || watching ? "win" : "lose";
}

const heft = (def: FighterDef | undefined) => Math.max(0, Math.min(1, ((def?.weight ?? 1) - 1) / 0.3));

/**
 * The game's sound: turns what happens in the fight into the synth's sounds,
 * placed left to right by where they happen on screen, with footsteps, a
 * city behind it all, car alarms and the fight's music. All generated.
 */
export class Sfx {
	volume = 0.7;
	/** Sound effects and music can each be turned off, and each has a level of its own, 0 to 1 (Options' sliders). */
	soundOn = true;
	musicOn = true;
	soundLevel = 1;
	musicLevel = 1;
	/** How many of each sound have played (the browser tests and debugging read this). */
	readonly played: Record<string, number> = {};
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	/** The sound effects (the city's hum and a movie's sound with them), on their way to the master. */
	private fx: GainNode | null = null;
	private synth: Synth | null = null;
	private music: Music | null = null;
	private musicGain: GainNode | null = null;
	private wantMusic = false;
	/** Which piece of music this is (see `setMusic`), and whether it's to be begun once there's music to begin. */
	private piece = 0;
	private pieceDue = true;
	/** How hot the fight is (0..1, see HEAT): its blows sound the heavier for it. */
	heat = 0;
	/** Player 1's own fight, while there is one, and its clock (whole seconds left): they're told things (see Cues). */
	mine: { timeLeft: number | null } | null = null;
	private readonly cues = new Cues();
	/** Distance each fighter has run since their last footstep, and whether they were on the ground. */
	private readonly strode = [0, 0];
	private readonly wasGrounded = [true, true];
	/** Car alarms going: which prop, seconds left, seconds to the next beep, which pitch is next. */
	private readonly alarms: { prop: number; left: number; wait: number; high: boolean }[] = [];
	private hornIn = 6;
	private ambience: { gain: GainNode } | null = null;
	/** The crowd's murmur (see `startMurmur`), each person as last heard, and what's due from them. */
	private murmur: { level: GainNode; pan: StereoPannerNode } | null = null;
	private readonly heard: { mood: string; cheer: number }[] = [];
	private hushed = false;
	/** When it was asked to start (`performance.now()`). */
	private wokenAt = 0;
	private screamRest = 0;
	/** Seconds before another shade's blow is heard coming (see `SHADE_HISS`). */
	private hissRest = 0;
	private cheerRest = 0;
	private cheering = 0;
	private readonly cheerAt = { x: 0, z: 0 };
	private gaspIn = -1;
	private roarIn = -1;
	/** A movie's sound, while one plays (and the style it asked for, until there's an audio context to make it on). */
	private movie: MovieSound | null = null;
	private movieStyle: SoundStyle | null = null;
	private movieChain: ReturnType<typeof movieChain> | null = null;
	/** A film's sound being written down instead of played (see `record`). */
	private recording: { sound: FilmSound; game: Synth; clock: () => number } | null = null;

	constructor(target: Window) {
		target.addEventListener("keydown", this.wake);
		target.addEventListener("pointerdown", this.wake);
	}

	/**
	 * The player has pressed something: browsers allow no sound till then. (A gamepad's buttons make no event, so
	 * whoever reads it calls this: played with nothing else, the game was once silent from start to finish.)
	 */
	readonly wake = (): void => {
		if (this.ctx?.state !== "suspended") this.wokenAt = performance.now();
		this.ensure();
		void this.ctx?.resume();
	};

	/** Asked to start, and not allowed to: a gamepad's button isn't enough for some browsers, and a key or a click is. */
	get refused(): boolean {
		// (Allowed, it still takes a moment to start.)
		return this.ctx?.state === "suspended" && !this.hushed && performance.now() - this.wokenAt > 500;
	}

	/** Stop everything while nobody can see the game (and start again after). */
	hush(quiet: boolean): void {
		this.hushed = quiet;
		if (!quiet) this.wokenAt = performance.now();
		if (!this.ctx) return;
		if (quiet) void this.ctx.suspend();
		else void this.ctx.resume();
	}

	private ensure(): Synth | null {
		if (this.synth) return this.synth;
		if (typeof AudioContext === "undefined") return null;
		const ctx = new AudioContext();
		// Everything goes through a limiter, so a pile-up of big hits never clips.
		const limiter = ctx.createDynamicsCompressor();
		limiter.threshold.value = -10;
		limiter.knee.value = 8;
		limiter.ratio.value = 12;
		limiter.attack.value = 0.002;
		limiter.release.value = 0.15;
		limiter.connect(ctx.destination);
		this.master = ctx.createGain();
		this.master.connect(limiter);
		this.fx = ctx.createGain();
		this.fx.connect(this.master);
		this.musicGain = ctx.createGain();
		this.musicGain.gain.value = MUSIC_LEVEL;
		this.musicGain.connect(this.master);
		this.music = new Music(ctx, this.musicGain);
		this.synth = new Synth(ctx, this.fx);
		this.ctx = ctx;
		this.startAmbience(ctx);
		this.startMurmur(ctx);
		return this.synth;
	}

	/**
	 * A crowd's murmur: noise through three resonances that wander, chattering
	 * at the pace of speech. It runs from the start, silent until there's a
	 * crowd watching (see `crowdSound`).
	 */
	private startMurmur(ctx: AudioContext): void {
		const len = ctx.sampleRate * 3;
		const buf = ctx.createBuffer(1, len, ctx.sampleRate);
		const data = buf.getChannelData(0);
		for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
		const src = ctx.createBufferSource();
		src.buffer = buf;
		src.loop = true;
		const level = ctx.createGain();
		level.gain.value = 0;
		const pan = ctx.createStereoPanner();
		// (The chatter: the level shaken a little, at two paces that never line up.)
		const chatter = ctx.createGain();
		chatter.gain.value = 0.8;
		for (const [rate, depth] of [
			[3.1, 0.12],
			[4.7, 0.09],
		] as const) {
			const lfo = ctx.createOscillator();
			lfo.frequency.value = rate;
			const d = ctx.createGain();
			d.gain.value = depth;
			lfo.connect(d).connect(chatter.gain);
			lfo.start();
		}
		for (const [f, q, share, drift] of [
			[520, 2.5, 1, 0.21],
			[1150, 3, 0.7, 0.33],
			[2450, 4, 0.35, 0.47],
		] as const) {
			const bp = ctx.createBiquadFilter();
			bp.type = "bandpass";
			bp.frequency.value = f;
			bp.Q.value = q;
			const wander = ctx.createOscillator();
			wander.frequency.value = drift;
			const by = ctx.createGain();
			by.gain.value = f * 0.08;
			wander.connect(by).connect(bp.frequency);
			wander.start();
			const g = ctx.createGain();
			g.gain.value = share;
			src.connect(bp).connect(g).connect(chatter);
		}
		chatter
			.connect(level)
			.connect(pan)
			.connect(this.fx as GainNode);
		src.start();
		this.murmur = { level, pan };
	}

	/**
	 * The crowd, heard (they're in the simulation; this only listens): a
	 * murmur as loud as how many are watching near the fight, and from where
	 * they stand; a cheer from those on a side when a blow lands for it (the
	 * crowd's own `cheer`, freshly started); an "ooh" a beat after a heavy
	 * blow and a roar at a knockout (`gaspIn`, `roarIn`); and a scream from
	 * anyone who's just been scared off, flung or grabbed (a few at a time).
	 */
	private crowdSound(sim: Sim, dt: number, locate: Locate, synth: Synth | null): void {
		const crowd = sim.crowd;
		const [a, b] = sim.fighters;
		// (A movie with a sound of its own has none of it; nor does a crowd of shades.)
		const quiet = this.movie?.styled === true;
		let watching = 0;
		let pan = 0;
		let loud = 0;
		let cheered = 0;
		const at = { x: 0, y: 1.6, z: 0 };
		this.screamRest = Math.max(0, this.screamRest - dt);
		if (crowd && a && b && !quiet) {
			const mx = (a.pos.x + b.pos.x) / 2;
			const mz = (a.pos.z + b.pos.z) / 2;
			for (const [k, p] of crowd.people.entries()) {
				const was = this.heard[k];
				const looking = p.mood === "watch" || (p.mood === "peep" && p.lean > 0.5);
				if (looking && Math.hypot(p.x - mx, p.z - mz) < CROWD_HEARD.near) {
					const v = locate(p);
					watching++;
					pan += v.pan;
					loud += v.level;
					if (was && p.cheer > was.cheer + 0.3) {
						cheered++;
						at.x += p.x;
						at.z += p.z;
					}
				}
				const calm = was !== undefined && (was.mood === "walk" || was.mood === "watch" || was.mood === "peep");
				const scared = p.mood === "flee" || p.mood === "fly" || p.mood === "held";
				if (calm && scared && this.screamRest <= 0 && Math.random() < CROWD_HEARD.screams) {
					this.screamRest = CROWD_HEARD.screamRest;
					this.count("crowd:scream");
					synth?.scream(locate(p));
				}
				if (was) {
					was.mood = p.mood;
					was.cheer = p.cheer;
				} else this.heard[k] = { mood: p.mood, cheer: p.cheer };
			}
		}
		const size = Math.min(1, watching / CROWD_HEARD.full);
		const spot = watching > 0 ? { pan: pan / watching, level: loud / watching } : { pan: 0, level: 0 };
		if (this.murmur && this.ctx) {
			const t = this.ctx.currentTime;
			this.murmur.level.gain.setTargetAtTime(CROWD_HEARD.murmur * size * spot.level, t, 0.6);
			this.murmur.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, spot.pan)), t, 0.6);
		}
		// (No more than one cheer every so often: those who start up meanwhile are in the next.)
		this.cheerRest = Math.max(0, this.cheerRest - dt);
		this.cheering += cheered;
		this.cheerAt.x += at.x;
		this.cheerAt.z += at.z;
		if (this.cheering > 0 && this.cheerRest <= 0) {
			const n = this.cheering;
			const where = { x: this.cheerAt.x / n, y: 1.6, z: this.cheerAt.z / n };
			this.cheering = 0;
			this.cheerAt.x = 0;
			this.cheerAt.z = 0;
			this.cheerRest = CROWD_HEARD.cheerRest;
			this.count("crowd:cheer");
			synth?.cheer(locate(where), Math.min(1, n / CROWD_HEARD.cheering));
		}
		for (const which of ["gasp", "roar"] as const) {
			const left = which === "gasp" ? this.gaspIn : this.roarIn;
			if (left < 0) continue;
			const now = left - dt;
			if (which === "gasp") this.gaspIn = now < 0 ? -1 : now;
			else this.roarIn = now < 0 ? -1 : now;
			if (now >= 0 || watching === 0) continue;
			this.count(`crowd:${which}`);
			if (which === "gasp") synth?.gasp(spot, size);
			else synth?.cheer({ pan: spot.pan, level: Math.min(1, spot.level * 1.4) }, 1);
		}
	}

	/** The city in the background: a low wash of far-off traffic. */
	private startAmbience(ctx: AudioContext): void {
		const len = ctx.sampleRate * 4;
		const buf = ctx.createBuffer(1, len, ctx.sampleRate);
		const data = buf.getChannelData(0);
		// Brown noise (each sample a small step from the last): a rumble rather than a hiss.
		let last = 0;
		for (let i = 0; i < len; i++) {
			last = (last + (Math.random() * 2 - 1) * 0.02) / 1.02;
			data[i] = last * 3.5;
		}
		const src = ctx.createBufferSource();
		src.buffer = buf;
		src.loop = true;
		const f = ctx.createBiquadFilter();
		f.type = "lowpass";
		f.frequency.value = 500;
		const gain = ctx.createGain();
		gain.gain.value = 0.05;
		src
			.connect(f)
			.connect(gain)
			.connect(this.fx as GainNode);
		src.start();
		this.ambience = { gain };
	}

	private ready(): Synth | null {
		if (this.recording) return this.recording.game;
		const ctx = this.ctx;
		if (ctx?.state !== "running" || !this.master || !this.soundOn) return null;
		return this.synth;
	}

	private count(name: string): void {
		this.played[name] = (this.played[name] ?? 0) + 1;
	}

	/** Menu sounds. */
	ui(what: "move" | "pick" | "back"): void {
		this.count(`ui:${what}`);
		this.ready()?.ui(what);
	}

	/** The match's calls: a round announced, "fight!", time up, the match won, lost or drawn (see `resultCall`). */
	sting(what: "round" | "fight" | "win" | "lose" | "draw" | "timeUp"): void {
		this.count(`sting:${what}`);
		this.ready()?.sting(what);
	}

	/**
	 * Play the fight's music, or stop it (it fades, and keeps its place: a pause doesn't send it back to the
	 * top). `intensity` 0..1 brings its parts in (see LAYERS). `piece` says which piece it is: a new one (a new
	 * match) starts from its first bar, on the next of the tracks, going its own way.
	 */
	setMusic(on: boolean, intensity = 0, piece = this.piece): void {
		this.wantMusic = on;
		if (piece !== this.piece) {
			this.piece = piece;
			this.pieceDue = true;
		}
		if (!this.music) return;
		this.music.intensity = intensity;
		if (this.pieceDue) {
			this.music.begin(TRACKS[piece % TRACKS.length] as Track, piece);
			this.pieceDue = false;
		}
	}

	/** The track playing (the browser tests and debugging read this). */
	get track(): string {
		return this.music?.trackName ?? "";
	}

	/** The weight under a blow, the more the hotter the fight. */
	private weigh(v: Voice, strength: number): void {
		const power = heatOver(this.heat, HEAT.from.sound) * (HEAT.least + (1 - HEAT.least) * strength);
		if (power > 0) this.ready()?.deep(v, power);
	}

	/** A movie starts (with the sound it asks for), or stops (null). */
	setMovie(style: SoundStyle | null): void {
		if (style === this.movieStyle && (this.movie || style === null)) return;
		this.movieStyle = style;
		this.movie = null;
		this.movieChain?.stop();
		this.movieChain = null;
		if (style === null) return;
		const rec = this.recording;
		if (rec) {
			const film = rec.sound;
			film.style = style;
			const bed = (b: Bed) => film.beds.push({ t: rec.clock(), bed: { ...b } });
			this.movie = new MovieSound(style, recordingSynth(film.calls, "movie", rec.clock), bed);
			return;
		}
		if (!this.ctx || !this.fx) return;
		const chain = movieChain(this.ctx, this.fx, style);
		this.movieChain = chain;
		const ctx = this.ctx;
		this.movie = new MovieSound(style, chain.synth, (b) => chain.set(b, ctx.currentTime));
	}

	/** Each frame of a movie: what its sound needs to know (its bed, the heartbeat). */
	movieFrame(m: MovieMoment): void {
		// (Made once there's somewhere to play it: the browser lets sound start only after a key or a click.)
		if (!this.movie && this.movieStyle && (this.ctx || this.recording)) {
			const style = this.movieStyle;
			this.movieStyle = null;
			this.setMovie(style);
		}
		if (this.soundOn || this.recording) this.movie?.frame(m);
	}

	/**
	 * Write a film's sound down instead of playing it: every sound asked for,
	 * at `clock`'s time, to be rendered afterwards (`renderFilmSound`). Ends
	 * with `stopRecording`, which hands it over.
	 */
	record(clock: () => number): void {
		const sound: FilmSound = { style: "action", calls: [], beds: [], seconds: 0 };
		this.recording = { sound, game: recordingSynth(sound.calls, "game", clock), clock };
		const style = this.movieStyle ?? this.movie?.style ?? null;
		this.movie = null;
		this.movieStyle = style;
	}

	stopRecording(seconds: number): FilmSound | null {
		const rec = this.recording;
		this.recording = null;
		this.movie = null;
		this.movieStyle = null;
		if (!rec) return null;
		rec.sound.seconds = seconds;
		return rec.sound;
	}

	/** Called every frame: footsteps, landings, alarms, the far-off city, and the music's next notes. */
	update(sim: Sim, dt: number, locate: Locate): void {
		if (this.master) this.master.gain.value = this.soundOn || this.musicOn ? this.volume : 0;
		if (this.fx) this.fx.gain.value = this.soundLevel;
		if (this.musicGain) this.musicGain.gain.value = MUSIC_LEVEL * this.musicLevel;
		this.hissRest = Math.max(0, this.hissRest - dt);
		// (A duel has its own wind, not the city's traffic.)
		const quiet = this.movie?.styled === true;
		if (this.ambience) this.ambience.gain.gain.value = this.soundOn && !quiet ? 0.05 : 0;
		const music = this.music;
		if (music && this.ctx?.state === "running") {
			const on = this.wantMusic && this.musicOn;
			if (on && !music.on) {
				music.start();
				this.count("music:start");
			} else if (!on && music.on) music.stop();
			music.update();
		}
		const synth = this.ready();
		if (dt <= 0) return;
		this.crowdSound(sim, dt, locate, synth);
		// (A film has none of these: they're the player's, not the fight's.)
		const mine = this.recording ? null : this.mine;
		const cue = this.cues.frame(mine ? sim : null, dt, mine?.timeLeft ?? null);
		if (cue) {
			this.count(`cue:${cue}`);
			synth?.cue(cue);
		}
		for (const f of sim.fighters) {
			const i = f.index;
			const scale = bodyScale(f.def);
			const heavy = Math.min(1, Math.max(0, (f.def.weight - 1) * 3));
			const at = () => locate({ x: f.pos.x, y: f.pos.y + 0.1, z: f.pos.z });
			const speed = Math.hypot(f.vel.x, f.vel.z);
			// Footsteps, by distance run.
			if (f.grounded && speed > 1.2 && (f.action.kind === "free" || f.action.kind === "carry")) {
				this.strode[i] = (this.strode[i] as number) + speed * dt;
				if ((this.strode[i] as number) >= STEP_LENGTH * scale) {
					this.strode[i] = 0;
					this.count("step");
					synth?.step(at(), heavy);
				}
			} else if (speed < 0.3) this.strode[i] = STEP_LENGTH * scale * 0.6;
			// Touching down from a jump (hard landings have their own, louder, event).
			if (f.grounded && !this.wasGrounded[i] && f.action.kind === "free") {
				this.count("touchdown");
				synth?.thud(at(), 0.25 + 0.2 * heavy);
			}
			this.wasGrounded[i] = f.grounded;
		}
		// Car alarms.
		for (let k = this.alarms.length - 1; k >= 0; k--) {
			const a = this.alarms[k] as (typeof this.alarms)[number];
			a.left -= dt;
			a.wait -= dt;
			const props = sim.props;
			if (a.left <= 0 || !props || !props.present(a.prop) || props.broken(a.prop)) {
				this.alarms.splice(k, 1);
				continue;
			}
			if (a.wait <= 0) {
				a.wait = ALARM.beat;
				a.high = !a.high;
				this.count("alarm");
				const v = locate(props.position(a.prop));
				synth?.alarmBeep({ pan: v.pan, level: v.level * 0.8 }, a.high);
			}
		}
		// Somewhere across town, now and then, a horn.
		this.hornIn -= dt;
		if (this.hornIn <= 0 && !quiet) {
			this.hornIn = 7 + Math.random() * 14;
			this.count("horn");
			synth?.distantHorn({ pan: Math.random() * 1.6 - 0.8, level: 0.5 + Math.random() * 0.5 });
		}
	}

	handle(all: readonly SimEvent[], sim: Sim, locate: Locate): void {
		const synth = this.ready();
		// (A movie's own sound takes the fight's blows; the rest is the game's.)
		const events = this.movie?.styled && (synth || this.recording) ? this.movie.handle(all, sim, locate) : all;
		const feet = (who: 0 | 1) => {
			const f = sim.fighters[who];
			return locate({ x: f.pos.x, y: f.pos.y + 1, z: f.pos.z });
		};
		for (const e of events) {
			this.count(e.type);
			// (Those watching react whether there's a sound to make or not: see `crowdSound`. A heavy blow, they
			// draw breath a beat after it; a knockout, they roar as it sinks in.)
			if (e.type === "hit" && showWeight(e.move, e.strength) >= IMPACTS.fight.from) this.gaspIn = 0.12;
			else if (e.type === "ko") this.roarIn = 0.35;
			// (A press of the player's that came to nothing: see `Cues`, which says it if there's somebody playing.)
			else if (e.type === "refused" && e.who === 0) this.cues.refuse();
			if (!synth) continue;
			switch (e.type) {
				case "attack": {
					// Heavier, slower strikes cut the air lower and longer, and each builds to where it can land.
					const move = MOVES[e.move as MoveId];
					const weight = Math.max(0, Math.min(1, (move.startup - 5) / 9 + (move.damage - 1) / 3));
					synth.whoosh(feet(e.who), weight, move.startup / 60);
					break;
				}
				case "swing": {
					// What's been picked up, swung: building to where it lands as a strike does, lower and longer the heavier it is.
					const kind = sim.props?.kind(e.prop);
					const s = kind && swingOf(kind);
					if (s) synth.whoosh(feet(e.who), 0.35 + 0.65 * bulk(kind), s.startup / 60);
					break;
				}
				case "hit": {
					const part = e.move in MOVES ? MOVES[e.move as MoveId].part : undefined;
					// (Who threw it and who took it: a heavier body sounds lower.)
					const how = {
						counter: e.counter,
						weight: heft(sim.fighters[e.attacker]?.def),
						body: heft(sim.fighters[e.victim]?.def),
					};
					if (e.move === "thrownProp" || e.move === "wallSlam") synth.thud(locate(e.point), e.strength);
					else if (e.move === "swing") {
						// The body taking the whole of it. (What it's made of has its own say: it's hit as hard, see `propHit`.)
						synth.hit(locate(e.point), Math.max(0.6, e.strength), { ...how, part: "shoulder" });
						synth.thud(locate(e.point), e.strength);
					}
					// A blast, or a thunderclap's wave: air, all of it at once. Masonry: the weight of it, and chips
					// off it. A shade's claw: the tear of it, and little behind it. None of them is a fist.
					else if (e.move === "explosion" || e.move === "clap") synth.blasted(locate(e.point), e.strength);
					else if (e.move === "collapse" || e.move === "debris") synth.masonry(locate(e.point), e.strength);
					else if (e.move === "shade") synth.claw(locate(e.point), 0.3 + e.strength);
					else if (e.move === "headbutt") {
						// Skull on skull: a heavy, dull crack (no ring of a fist), and the thud of the weight behind it.
						synth.hit(locate(e.point), Math.max(0.75, e.strength), { ...how, part: "head" });
						synth.thud(locate(e.point), 0.6);
					} else if (e.move === "knees") {
						// A knee into the body: a short smack, mostly thud.
						synth.hit(locate(e.point), e.strength, { ...how, counter: false, part: "knee" });
						synth.thud(locate(e.point), 0.35 + e.strength);
					} else if (e.move === "drive") {
						// The run's end: let go into whatever was there (that has its own sound too), or bowled over.
						synth.hit(locate(e.point), Math.max(0.7, e.strength), { ...how, counter: false, part: "shoulder" });
						synth.thud(locate(e.point), 0.8);
					} else if (part === "head" || part === "shoulder") {
						// A head or a shoulder: the whole weight behind it, so a low smack and a dull thud under it.
						synth.hit(locate(e.point), e.strength * 0.85, { ...how, part });
						synth.thud(locate(e.point), e.strength);
					} else synth.hit(locate(e.point), e.strength, { ...how, part: part ?? "fist" });
					// A heavy blow (heavy as the picture has it: see IMPACTS) lands as one does in a film too: the drop
					// into the sub, the punch of the body, the crack, and the rush of air off it.
					if (showWeight(e.move, e.strength) >= IMPACTS.fight.from) {
						const at = locate(e.point);
						synth.impact({ pan: at.pan, level: at.level * HEAVY_IMPACT }, e.strength);
					}
					this.weigh(locate(e.point), e.strength);
					if (e.move === "plummet") {
						// Driven into the ground from the air: the whole body landing, and the ground giving under it.
						synth.thud(locate(e.point), 1);
						synth.material(locate(e.point), "concrete", 0.8, true);
					}
					break;
				}
				case "block":
					synth.block(locate(e.point), e.strength);
					this.weigh(locate(e.point), e.strength * HEAT.blocked);
					break;
				case "parry":
					// (A jab turned aside is a tick of it; a full swing rings.)
					synth.parry(locate(e.point), 0.35 + 0.65 * e.strength);
					break;
				case "clash":
					// Strike on strike: the smack of it, with a ring over it.
					synth.hit(locate(e.point), e.strength, { part: "foot" });
					synth.parry(locate(e.point), 0.3 + 0.4 * e.strength);
					if (e.strength >= 0.7) synth.thud(locate(e.point), e.strength);
					break;
				case "shade": {
					// (Up out of the dust, a blow on its way, struck down, and back to dust: the last two as in the movies.)
					const at = locate(e.point);
					if (e.how === "rise") synth.breath(at);
					else if (e.how === "hit") synth.hit(at, 0.5);
					else if (e.how === "gone") synth.puff(at);
					else if (this.hissRest <= 0) {
						this.hissRest = SHADE_HISS;
						synth.hiss(at);
					}
					break;
				}
				case "slip":
					// The air of it going over.
					synth.whoosh(locate(e.point), 0.35);
					break;
				case "recover":
					// Turned over in the air, or rolling up off the ground.
					synth.whoosh(feet(e.who), 0.35);
					if (e.how === "roll") synth.thud(feet(e.who), 0.3);
					break;
				case "guardBreak":
					synth.guardBreak(locate(e.point));
					break;
				case "knockdown":
					synth.thud(feet(e.who), 0.55);
					break;
				case "ko":
					synth.knockout(feet(e.victim));
					break;
				case "dodge":
					synth.whoosh(feet(e.who), 0.15);
					break;
				case "grab":
					// (A sound of its own: heard, it can be answered, and it gets through a guard.)
					synth.reach(feet(e.who));
					break;
				case "grabbed":
					synth.grab(locate(e.point));
					break;
				case "grabBreak":
					synth.grab(locate(e.point));
					synth.whoosh(locate(e.point), 0.3);
					break;
				case "finish":
					// (In the clinch the blow is short and close: a small draw of breath, not a swing.)
					synth.whoosh(feet(e.who), e.finish === "headbutt" || e.finish === "knees" ? 0.3 : 0.8);
					break;
				case "chargeStart":
					synth.charge(feet(e.who));
					break;
				case "chargeRelease":
					// (Drawn back a little, and let go: see CHARGE.windBack.)
					synth.whoosh(feet(e.who), 0.5 + 0.5 * e.power, (CHARGE.windBack + 1) / 60);
					break;
				case "stomp":
					synth.whoosh(feet(e.who), 0.7);
					break;
				case "pounce":
					synth.whoosh(feet(e.who), 0.9);
					break;
				case "land":
					synth.thud(locate(e.point), 0.3 + 0.6 * e.strength);
					break;
				case "slam":
					synth.thud(locate(e.point), 0.6 + 0.4 * e.strength);
					break;
				case "stompImpact":
					synth.thud(locate(e.point), 0.6 + 0.4 * e.power);
					synth.material(locate(e.point), "concrete", 0.4 + 0.6 * e.power, e.power > 0.5);
					break;
				case "smash":
					// Through (or against) a building, or into what's in its rooms: each by what it's made of, and a
					// window's glass if there was one.
					// (A chair walked into is only knocked over.)
					synth.material(locate(e.point), e.made, (e.strength > 0.2 ? 0.5 : 0.4) + 0.5 * e.strength, e.chunks > 0);
					if (e.glass && e.made !== "glass") synth.material(locate(e.point), "glass", 0.6);
					break;
				case "collapse":
					// Part of a building coming down: it cracks as it goes, and lands with a thud and a rumble of masonry.
					if (!e.landed) synth.material(locate(e.point), "concrete", 0.3 + Math.min(0.3, e.chunks * 0.03));
					else if (e.strength > 0.05) {
						synth.thud(locate(e.point), 0.4 + 0.6 * e.strength);
						synth.material(locate(e.point), "concrete", 0.4 + 0.6 * e.strength, e.strength >= 0.3);
					}
					break;
				case "wallCrack":
					// A wall that holds: the thud of it, and the concrete cracking.
					synth.thud(locate(e.point), 0.5 + 0.5 * e.strength);
					synth.material(locate(e.point), "concrete", 0.4 + 0.6 * e.strength, e.strength >= 0.6);
					break;
				case "offWall":
					// The wall giving them back: a rush of air that builds till it lets them go.
					synth.whoosh(locate(e.point), 0.6, e.after / 60);
					break;
				case "springboard":
					// A foot pushing off a body, and the hop up.
					synth.thud(locate(e.point), 0.25);
					synth.whoosh(locate(e.point), 0.3);
					break;
				case "superHurl":
					synth.whoosh(locate(e.point), 1);
					synth.thud(locate(e.point), 0.5);
					break;
				case "dash":
					// A foot driving off the ground, and the air they tear through.
					synth.thud(locate(e.point), 0.3);
					synth.whoosh(locate(e.point), 0.65);
					break;
				case "tear":
					synth.whoosh(locate(e.point), 0.8);
					break;
				case "burst":
					synth.breakOut(locate(e.point));
					break;
				case "clapStart":
					synth.whoosh(feet(e.who), 0.5);
					break;
				case "clapCharge":
					// Held: the power gathering in it, an octave under a strike's.
					synth.charge(feet(e.who), true);
					break;
				case "clap":
					synth.thunderclap(locate(e.point), e.power);
					break;
				case "propSliced":
					// Metal parting: the clang of it, and the thud of the halves dropping.
					synth.material(locate(e.point), "metal", 1, true);
					synth.thud(locate(e.point), 0.6);
					break;
				case "propLift":
					synth.whoosh(feet(e.who), 0.3);
					break;
				case "propThrow": {
					const kind = sim.props?.kind(e.prop);
					if (e.kicked && kind && sim.props) {
						// Kicked across the street: a foot on whatever it is, and away.
						const at = locate(sim.props.position(e.prop));
						synth.hit(at, 0.4, { part: "foot" });
						synth.material(at, PROP_SPECS[kind].material, 0.5);
						synth.whoosh(at, 0.5);
					} else synth.whoosh(feet(e.who), 1);
					break;
				}
				case "catch": {
					// The smack of it into two hands, and what it's made of giving a little.
					const kind = sim.props?.kind(e.prop);
					synth.block(locate(e.point), 0.4 + 0.5 * e.strength);
					if (kind && PROP_SPECS[kind].material !== "soft")
						synth.material(locate(e.point), PROP_SPECS[kind].material, 0.25);
					break;
				}
				case "propLand": {
					// Something heavy coming down, on whatever it's made of: a car's bodywork, a barrier's concrete, a crate.
					const kind = sim.props?.kind(e.prop);
					if (!kind) break;
					synth.thud(locate(e.point), 0.15 + 0.85 * e.strength);
					synth.material(locate(e.point), PROP_SPECS[kind].material, 0.2 + 0.6 * e.strength);
					break;
				}
				case "propHit": {
					const kind = sim.props?.kind(e.prop);
					if (!kind) break;
					// (A body, not a thing: a thud.)
					const made = PROP_SPECS[kind].material;
					if (made === "soft") synth.thud(locate(e.point), 0.3 + 0.5 * e.strength);
					else synth.material(locate(e.point), made, 0.3 + 0.7 * e.strength, e.broke);
					// A car or van hit hard sets its alarm off (until it's wrecked).
					const vehicle = kind === "car" || kind === "van";
					if (vehicle && !e.broke && e.strength >= 0.45 && !this.alarms.some((a) => a.prop === e.prop)) {
						this.alarms.push({ prop: e.prop, left: ALARM.seconds, wait: 0.3, high: false });
					}
					if (kind === "hydrant" && e.broke) synth.gush(locate(e.point));
					break;
				}
				case "ignite":
					if (sim.props) synth.ignite(locate(sim.props.position(e.prop)));
					break;
				case "explosion":
					synth.explosion(locate(e.point), e.power);
					break;
				case "timeUp":
					synth.sting("timeUp");
					break;
			}
		}
	}

	/** Stop anything that carries on by itself (alarms), for a new fight. */
	reset(): void {
		this.alarms.length = 0;
	}
}

export { CENTRE };
