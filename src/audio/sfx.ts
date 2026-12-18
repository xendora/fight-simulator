import { bodyScale } from "../content/fighters";
import { HEAT } from "../content/heat";
import { KICKING_PARTS, MOVES, type MoveId } from "../content/moves";
import { PROP_SPECS } from "../content/props";
import { heatOver } from "../heat";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import type { Vec3 } from "../sim/vec";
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

/** Where on screen (and how far off) a point in the world is, for placing its sound. */
export type Locate = (p: Readonly<Vec3>) => Voice;

/** Distance covered per footstep, standard body (m). */
const STEP_LENGTH = 0.85;
/** How long a car's alarm goes after it's hit hard (s), and the gap between beeps. */
const ALARM = { seconds: 5, beat: 0.26 };

/** The music, under the sound effects, at full volume. */
const MUSIC_LEVEL = 0.32;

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
	/** How hot the fight is (0..1, see HEAT): its blows sound the heavier for it. */
	heat = 0;
	/** Distance each fighter has run since their last footstep, and whether they were on the ground. */
	private readonly strode = [0, 0];
	private readonly wasGrounded = [true, true];
	/** Car alarms going: which prop, seconds left, seconds to the next beep, which pitch is next. */
	private readonly alarms: { prop: number; left: number; wait: number; high: boolean }[] = [];
	private hornIn = 6;
	private ambience: { gain: GainNode } | null = null;
	/** A movie's sound, while one plays (and the style it asked for, until there's an audio context to make it on). */
	private movie: MovieSound | null = null;
	private movieStyle: SoundStyle | null = null;
	private movieChain: ReturnType<typeof movieChain> | null = null;
	/** A film's sound being written down instead of played (see `record`). */
	private recording: { sound: FilmSound; game: Synth; clock: () => number } | null = null;

	constructor(target: Window) {
		// Browsers only allow audio after the player has pressed something.
		const unlock = () => {
			this.ensure();
			void this.ctx?.resume();
		};
		target.addEventListener("keydown", unlock);
		target.addEventListener("pointerdown", unlock);
	}

	/** Stop everything while nobody can see the game (and start again after). */
	hush(quiet: boolean): void {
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
		return this.synth;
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

	/** The match's calls: a round announced, "fight!", time up, the match won or lost. */
	sting(what: "round" | "fight" | "win" | "lose" | "timeUp"): void {
		this.count(`sting:${what}`);
		this.ready()?.sting(what);
	}

	/** Play the fight's music, or stop it (it fades). `intensity` 0..1 picks it up for the tense moments. */
	setMusic(on: boolean, intensity = 0): void {
		this.wantMusic = on;
		if (this.music) this.music.intensity = intensity;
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
			if (!synth) continue;
			switch (e.type) {
				case "attack": {
					// Heavier, slower strikes cut the air lower and longer.
					const move = MOVES[e.move as MoveId];
					synth.whoosh(feet(e.who), Math.min(1, (move.startup - 5) / 9 + (move.damage - 1) / 3));
					break;
				}
				case "hit": {
					const part = e.move in MOVES ? MOVES[e.move as MoveId].part : undefined;
					if (e.move === "thrownProp" || e.move === "wallSlam") synth.thud(locate(e.point), e.strength);
					else if (e.move === "headbutt") {
						// Skull on skull: a heavy, dull crack (no ring of a fist), and the thud of the weight behind it.
						synth.hit(locate(e.point), Math.max(0.75, e.strength), e.counter, true);
						synth.thud(locate(e.point), 0.6);
					} else if (e.move === "knees") {
						// A knee into the body: a short smack, mostly thud.
						synth.hit(locate(e.point), e.strength, false, true);
						synth.thud(locate(e.point), 0.35 + e.strength);
					} else if (e.move === "drive") {
						// The run's end: let go into whatever was there (that has its own sound too), or bowled over.
						synth.hit(locate(e.point), Math.max(0.7, e.strength), false, true);
						synth.thud(locate(e.point), 0.8);
					} else if (part === "head" || part === "shoulder") {
						// A head or a shoulder: the whole weight behind it, so a low smack and a dull thud under it, no crack.
						synth.hit(locate(e.point), e.strength * 0.85, e.counter, true);
						synth.thud(locate(e.point), e.strength);
					} else synth.hit(locate(e.point), e.strength, e.counter, part !== undefined && KICKING_PARTS.has(part));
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
					synth.hit(locate(e.point), e.strength, false, true);
					synth.parry(locate(e.point), 0.3 + 0.4 * e.strength);
					if (e.strength >= 0.7) synth.thud(locate(e.point), e.strength);
					break;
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
					synth.whoosh(feet(e.who), 0.1);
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
					synth.whoosh(feet(e.who), 0.5 + 0.5 * e.power);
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
					// Through (or against) a building: masonry, and often a window with it.
					synth.material(locate(e.point), "concrete", 0.5 + 0.5 * e.strength, e.chunks > 0);
					if (e.chunks >= 3) synth.material(locate(e.point), "glass", 0.6);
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
				case "clapStart":
					synth.whoosh(feet(e.who), 0.5);
					break;
				case "clapCharge":
					// Held: the power gathering in it.
					synth.charge(feet(e.who));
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
				case "propThrow":
					synth.whoosh(feet(e.who), 1);
					break;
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
