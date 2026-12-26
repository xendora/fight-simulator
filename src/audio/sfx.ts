import { alarmed } from "../alarms";
import type { Flourished } from "../anim/flourish";
import type { Step } from "../anim/gait";
import { Answer } from "../answer";
import { SIRENS } from "../content/answer";
import { CLIP } from "../content/clip";
import type { FighterDef } from "../content/fighters";
import { isOwnFinish } from "../content/grabs";
import { HEAT } from "../content/heat";
import { MOVES, type MoveId } from "../content/moves";
import { CHARGE, LASH } from "../content/power";
import { ALARM, bulk, PLOUGH, PROP_SPECS } from "../content/props";
import { swingOf } from "../content/swings";
import { heatOver } from "../heat";
import { IMPACTS, showWeight } from "../render/impact";
import type { SimEvent } from "../sim/events";
import type { Sim } from "../sim/sim";
import { type Air, type Around, capes, DRY, Loops, OF_THINGS, overhead, silence, wreckage } from "./around";
import { Cues } from "./cues";
import {
	type Bed,
	type FilmSound,
	type MovieMoment,
	MovieSound,
	movieChain,
	recordingSynth,
	type SoundStyle,
	WrittenMusic,
} from "./movieSound";
import { type Band, MUSIC_LEVEL, Music } from "./music";
import { Place } from "./place";
import { sirens } from "./sirens";
import { Feet, type Tread, WHOLE_FLAGS } from "./steps";
import { CENTRE, type Locate, Synth, type Voice } from "./synth";
import { type Ending, TRACKS, type Track } from "./tracks";
import { type Said, Voices } from "./voices";

/**
 * The music gives way to what happens: this many dB down, for so long (s). A blow by its weight, from a light one to
 * the heaviest; one that's guarded; and what goes off or comes down.
 */
const GIVES_WAY = {
	blow: { deep: [3, 6], hold: [0.08, 0.18] },
	guard: { deep: 2.5, hold: 0.08 },
	blast: { deep: 7, hold: 0.3 },
} as const;
/** A heavy blow's film impact, against the blow itself. */
const HEAVY_IMPACT = 0.5;

/**
 * The crowd, heard: those watching within `near` metres of the fight count (`full` of them is a
 * crowd at its loudest); how many cheering at once is a full cheer; the chance someone just
 * scared screams, and the seconds before the next one can; and the same between the groans of
 * the hurt as they come down.
 */
const CROWD_HEARD = {
	near: 32,
	full: 18,
	cheering: 8,
	/** Seconds between one cheer and the next, at the least. */
	cheerRest: 0.6,
	screams: 0.6,
	screamRest: 0.35,
	groanRest: 0.5,
};

/**
 * A shade's blow is heard coming, from where it stands: they're mostly behind whoever they're after. No more than one
 * hiss in this many seconds, however many swing at once.
 */
const SHADE_HISS = 0.12;
/** But a blow this long on its way (seconds: from out of their sight, see `SHADE.warn`) is always heard. */
const SHADE_LONG = 0.4;

/** Something burning or spraying is heard all the time: whether there's a wall between is looked for this often (s). */
const LOOK = 0.4;

/**
 * The call for how a round or a match ended, by who won it (null: nobody). With nobody playing, whoever won, it was
 * won.
 */
export function resultCall(winner: 0 | 1 | null, watching: boolean): Ending {
	if (winner === null) return "draw";
	return winner === 0 || watching ? "win" : "lose";
}

/** How heavy a fighter is, for the sound of blows: 0 (Kestrel's weight) to 1 (more than Basalt's). */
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
	/** The sound effects (what runs on round the fight and a movie's sound with them), on their way to the master. */
	private fx: GainNode | null = null;
	private synth: Synth | null = null;
	private music: Music | null = null;
	private musicGain: GainNode | null = null;
	private wantMusic = false;
	/** Which piece of music this is (see `setMusic`), and which music has begun it (null: none yet). */
	private piece = 0;
	private begunOn: Band | null = null;
	/** Is it the calm version that's wanted; and has the music itself said how the match ended (see `ended`)? */
	private resting = false;
	private told = false;
	/** How hot the fight is (0..1, see HEAT): its blows sound the heavier for it. */
	heat = 0;
	/** How far the city has got to answering it: which sirens there are, and where, goes by it (see sirens.ts). */
	answer: Readonly<Answer> = new Answer();
	/**
	 * Player 1's own fight, while there is one, and its clock (whole seconds left): they're told things (see Cues). Or
	 * `both`: there are two people playing it.
	 */
	mine: { timeLeft: number | null; both: boolean } | null = null;
	private readonly cues = new Cues();
	/** What each fighter has to say, and when. */
	private readonly voices = new Voices();
	/** Their footsteps, and when each is due. */
	private readonly feet = new Feet();
	/** Car alarms going: which prop, seconds left, seconds to the next beep, which pitch is next. */
	private readonly alarms: { prop: number; left: number; wait: number; high: boolean }[] = [];
	private hornIn = 6;
	/** What runs on under it all (the city, the murmur, rain, fire, water; see `Loops`). The tests read how it is now. */
	private loops: Loops | null = null;
	readonly around: Readonly<Around> = silence();
	/** Seconds till the walls between are looked for again, for a fire or a spray that's already heard. */
	private lookIn = 0;
	/** The street, or the room, that what happens in it rings in; and how much of each it is (see `Place`). */
	private place: Place | null = null;
	readonly ringing: Readonly<{ street: number; room: number }> = { street: 0, room: 0 };
	/** Each person as last heard, and what's due from them. */
	private readonly heard: { mood: string; cheer: number }[] = [];
	private hushed = false;
	/** When it was asked to start (`performance.now()`). */
	private wokenAt = 0;
	private screamRest = 0;
	private groanRest = 0;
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
	/** A film's sound being written down instead of played, or (`clip`) a knockout's clip's (see `record`). */
	private recording: {
		sound: FilmSound;
		game: Synth;
		music: WrittenMusic;
		clock: () => number;
		clip: boolean;
		/** What ran on round the fight, as it was last written down. */
		last: string;
	} | null = null;

	constructor(target: Window) {
		// (A mouse's button counts as it goes down, and a finger only as it comes up.)
		for (const pressed of ["keydown", "pointerdown", "pointerup", "touchend", "click"])
			target.addEventListener(pressed, this.wake);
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
		this.place = new Place(ctx, this.fx);
		this.synth = new Synth(ctx, this.place.in, this.fx);
		this.ctx = ctx;
		this.loops = new Loops(ctx, this.fx);
		return this.synth;
	}

	/**
	 * The crowd, heard (they're in the simulation; this only listens): a
	 * murmur as loud as how many are watching near the fight, and from where
	 * they stand; a cheer from those on a side when a blow lands for it (the
	 * crowd's own `cheer`, freshly started); an "ooh" a beat after a heavy
	 * blow and a roar at a knockout (`gaspIn`, `roarIn`); and a scream from
	 * anyone who's just been scared off, flung or grabbed (a few at a time).
	 * (And the hurt, who groan where they lie: see `handle`. The dead don't.)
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
		this.groanRest = Math.max(0, this.groanRest - dt);
		if (crowd && a && b && !quiet) {
			const mx = (a.pos.x + b.pos.x) / 2;
			const mz = (a.pos.z + b.pos.z) / 2;
			for (const [k, p] of crowd.people.entries()) {
				const was = this.heard[k];
				const looking = p.mood === "watch" || (p.mood === "peep" && p.lean > 0.5);
				if (looking && Math.hypot(p.x - mx, p.z - mz) < CROWD_HEARD.near) {
					const v = locate(p, true);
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
				const scared = p.mood === "flee" || p.mood === "fly" || p.mood === "held" || (p.mood === "fright" && p.near);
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
		this.around.murmur.level = size * spot.level;
		this.around.murmur.pan = spot.pan;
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

	/**
	 * The music there is to ask anything of: a film's, while one's made. (With everything hushed, none: it's left as
	 * it is.)
	 */
	private get band(): Band | null {
		if (this.recording) return this.recording.music;
		return this.hushed ? null : this.music;
	}

	private ready(): Synth | null {
		if (this.recording) return this.recording.game;
		const ctx = this.ctx;
		if (ctx?.state !== "running" || !this.master || !this.soundOn) return null;
		return this.synth;
	}

	/**
	 * What runs on round the fight, to how it is now: none of it in a movie with a sound of its own (`air` null), and
	 * nothing burning, spraying, flapping, wailing or flying while the fight's stopped (a car about to go up would roar all
	 * through a pause). And the place it all rings in, out in the street or under a roof.
	 */
	private surround(sim: Sim, dt: number, locate: Locate, air: Readonly<Air> | null): void {
		const now = this.around;
		const under = air?.under ?? 0;
		now.city.level = air ? 1 : 0;
		now.rain.level = air?.rain ?? 0;
		now.city.dull = now.murmur.dull = now.rain.dull = under;
		if (air && dt > 0) {
			this.lookIn -= dt;
			wreckage(sim, locate, now, this.lookIn <= 0);
			if (this.lookIn <= 0) this.lookIn = LOOK;
			capes(sim, locate, now);
			sirens(this.answer, locate, under, now);
			overhead(air.rotor, sim, locate, under, now);
		} else {
			const quiet = [...OF_THINGS, "cape", "rotor", ...SIRENS.each.map((s) => s.loop)] as const;
			for (const what of quiet) now[what].level = 0;
		}
		const { ringing, recording, ctx } = this;
		const [street, room] = air ? [1 - under, under] : [0, 0];
		if (recording) {
			const { sound, clock } = recording;
			if (ringing.street !== street || ringing.room !== room || sound.places.length === 0)
				sound.places.push({ t: clock(), street, room });
			const state = JSON.stringify(now);
			if (air && state !== recording.last) sound.around.push({ t: clock(), now: JSON.parse(state) });
			recording.last = state;
		}
		Object.assign(ringing, { street, room });
		if (ctx?.state !== "running") return;
		this.loops?.set(now, ctx.currentTime);
		this.place?.set(street, room, ctx.currentTime);
	}

	private count(name: string): void {
		this.played[name] = (this.played[name] ?? 0) + 1;
	}

	/** Menu sounds. */
	ui(what: "move" | "pick" | "back"): void {
		this.count(`ui:${what}`);
		this.ready()?.ui(what);
	}

	/**
	 * The match's calls, in the music's own key: a round announced, "fight!" (with which the music's in, at the top of
	 * its tune), and the match won, lost or drawn (see `resultCall`), if the music hasn't said so already.
	 */
	sting(what: "round" | "fight" | Ending): void {
		if (this.told && what !== "round" && what !== "fight") return;
		this.count(`sting:${what}`);
		this.ready()?.sting(what, this.band?.key);
		if (what === "fight") this.band?.top();
	}

	/**
	 * A round's over, or (`match`) the whole of it, and this is how. The music says so, in a phrase of its own (see
	 * `answer` in tracks.ts), once the knockout has had its silence; with none playing, nothing does.
	 */
	ended(how: Ending, match: boolean): void {
		const { band } = this;
		if (!band?.on) return;
		this.count(match ? `music:match:${how}` : `music:${how}`);
		band.answer(how, match);
		this.told = match;
	}

	/**
	 * Play the fight's music, or stop it (it fades, and keeps its place: a pause doesn't send it back to the
	 * top). `intensity` 0..1 brings its parts in (see LAYERS). `piece` says which piece it is: a new one (a new
	 * match) starts from its first bar, on the next of the tracks, going its own way. `resting`: the calm version of
	 * it, for when there's no match on.
	 */
	setMusic(on: boolean, intensity = 0, piece = this.piece, resting = false): void {
		this.wantMusic = on;
		if (piece !== this.piece || resting !== this.resting) {
			this.piece = piece;
			this.resting = resting;
			this.begunOn = null;
			this.told = false;
		}
		const { band } = this;
		if (!band) return;
		band.intensity = intensity;
		if (this.begunOn === band) return;
		band.begin(TRACKS[piece % TRACKS.length] as Track, piece, resting);
		this.begunOn = band;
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

	/**
	 * What the fighters say (see `Voices`), each in their own voice, from where their head is. (A movie with a sound
	 * of its own has none of it.)
	 */
	private speak(said: readonly Said[], sim: Sim, locate: Locate, synth: Synth | null): void {
		if (this.movie?.styled) return;
		for (const s of said) {
			const f = sim.fighters[s.who];
			if (s.what === "stop") synth?.choke(s.who);
			else if (f?.def.voice) {
				this.count(`voice:${s.what}`);
				const head = { x: f.pos.x, y: f.pos.y + 1.6, z: f.pos.z };
				synth?.shout(locate(head), f.def.voice, s.what, s.hard, s.who, s.delay);
			}
		}
	}

	/** What they do as they come in, or having won, that's to be heard (see `Performer`). */
	flourish(done: readonly Flourished[], sim: Sim, locate: Locate): void {
		const synth = this.ready();
		for (const { who, mark } of done) {
			this.count(`flourish:${mark}`);
			const f = sim.fighters[who];
			const at = (up: number) => locate({ x: f.pos.x, y: f.pos.y + up, z: f.pos.z });
			if (mark === "land") synth?.thud(at(0.1), 0.45);
			else if (mark === "cloth") synth?.cloth(at(1.3));
			else if (mark === "fists") synth?.hit(at(1.2), 0.35, { weight: heft(f.def), body: heft(f.def) });
			else if (f.def.voice) synth?.shout(at(1.6), f.def.voice, "roar", 1, who);
		}
	}

	/**
	 * Their feet, on whatever's under them (see `Feet`): steps, a run up a wall, touching down; and their clothes as
	 * they jump.
	 */
	private walk(
		sim: Sim,
		dt: number,
		locate: Locate,
		steps: readonly Step[],
		underfoot: Tread,
		synth: Synth | null,
	): void {
		for (const { who, what, at, hard } of this.feet.frame(sim, dt, steps)) {
			this.count(what === "land" ? "touchdown" : what);
			if (!synth) continue;
			const v = locate({ x: at.x, y: at.y + 0.1, z: at.z });
			const heavy = Math.min(1, Math.max(0, (sim.fighters[who].def.weight - 1) * 3));
			if (what === "climb") synth.climb(v, heavy);
			else if (what === "jump") synth.cloth(v);
			else if (what === "step") synth.step(v, heavy, underfoot(at), hard);
			else synth.touchdown(v, heavy, underfoot(at), hard);
		}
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
	 * Write a film's sound down instead of playing it: everything asked for,
	 * at `clock`'s time, to be rendered afterwards (`renderFilmSound`). Ends
	 * with `stopRecording`, which hands it over. `clip`: it's of the knockout
	 * that ended the match just played, and has the music the match had, bar
	 * for bar, up to there.
	 */
	record(clock: () => number, clip = false): void {
		const sound: FilmSound = { style: "action", calls: [], music: [], beds: [], around: [], places: [], seconds: 0 };
		const music = new WrittenMusic(sound.music, clock);
		this.recording = { sound, game: recordingSynth(sound.calls, "game", clock), music, clock, clip, last: "" };
		const style = this.movieStyle ?? this.movie?.style ?? null;
		this.movie = null;
		this.movieStyle = style;
		if (!clip) return;
		const was = this.music?.cutShort;
		if (was) music.pickUp(was);
		else {
			// (The match had none playing: the same track, then, driving hard, from the top.)
			music.begin(TRACKS[this.piece % TRACKS.length] as Track, this.piece);
			music.intensity = 1;
		}
		this.wantMusic = true;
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

	/**
	 * Called every frame: footsteps, landings, alarms, what runs on round the fight, and the music's next notes. `air`
	 * is the weather, as the picture has it, `steps` are the feet that have just come down in it, and `underfoot` says
	 * what the ground is at a point.
	 */
	update(
		sim: Sim,
		dt: number,
		locate: Locate,
		air: Readonly<Air> = DRY,
		steps: readonly Step[] = [],
		underfoot: Tread = () => WHOLE_FLAGS,
	): void {
		if (this.master) this.master.gain.value = this.soundOn || this.musicOn ? this.volume : 0;
		if (this.fx) this.fx.gain.value = this.soundLevel;
		if (this.musicGain) this.musicGain.gain.value = MUSIC_LEVEL * this.musicLevel;
		this.hissRest = Math.max(0, this.hissRest - dt);
		// (A duel has its own wind, not the city's traffic.)
		const quiet = this.movie?.styled === true;
		const { band, recording } = this;
		if (band && (recording || this.ctx?.state === "running")) {
			// (A film has its music however the player has theirs.)
			const on = this.wantMusic && (this.musicOn || recording !== null);
			if (on && !band.on) {
				band.start();
				this.count("music:start");
			} else if (!on && band.on) band.stop();
			band.update();
		}
		const synth = this.ready();
		if (dt > 0) this.crowdSound(sim, dt, locate, synth);
		this.surround(sim, dt, locate, quiet ? null : air);
		if (dt <= 0) return;
		// (A film has none of these: they're the player's, not the fight's.)
		const mine = this.recording ? null : this.mine;
		const cue = this.cues.frame(mine ? sim : null, dt, mine?.timeLeft ?? null, mine?.both);
		if (cue) {
			this.count(`cue:${cue}`);
			synth?.cue(cue);
		}
		this.walk(sim, dt, locate, steps, underfoot, synth);
		this.speak(this.voices.frame(sim, dt), sim, locate, synth);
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

	/** The music, out of the way of what's happening; and at a knockout, gone. */
	private giveWay(events: readonly SimEvent[]): void {
		const { band } = this;
		if (!band?.on) return;
		const { blow, guard, blast } = GIVES_WAY;
		for (const e of events) {
			if (e.type === "ko") {
				band.cut();
				// (A clip ends moments after: all it has of what's said then is the last of it, as the words come up.)
				if (this.recording?.clip) {
					band.land(CLIP.koAfter);
					band.intensity = 0;
				}
			} else if (e.type === "hit") {
				const at = ([from, to]: readonly [number, number]) => from + (to - from) * Math.min(1, e.strength);
				band.dip(at(blow.deep), at(blow.hold));
			} else if (e.type === "block") band.dip(guard.deep, guard.hold);
			else if (
				e.type === "explosion" ||
				e.type === "clap" ||
				e.type === "fault" ||
				(e.type === "collapse" && e.landed && e.strength > 0.3)
			)
				band.dip(blast.deep, blast.hold);
		}
	}

	handle(all: readonly SimEvent[], sim: Sim, locate: Locate): void {
		const synth = this.ready();
		// (A movie's own sound takes the fight's blows; the rest is the game's.)
		const events = this.movie?.styled && (synth || this.recording) ? this.movie.handle(all, sim, locate) : all;
		this.giveWay(events);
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
			else if (e.type === "bystanderHurt" && this.groanRest <= 0 && !this.movie?.styled) {
				this.groanRest = CROWD_HEARD.groanRest;
				this.count("crowd:groan");
				synth?.groan(locate(e.point));
			}
			// (A press of the player's that came to nothing: see `Cues`, which says it if there's somebody playing.)
			else if (e.type === "refused" && (e.who === 0 || this.mine?.both)) this.cues.refuse();
			this.speak(this.voices.hear(e, sim), sim, locate, synth);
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
					// A blast, or a thunderclap's wave: air, all of it at once. A fault line: the ground, from under them.
					// Masonry: the weight of it, and chips off it. A shade's claw: the tear of it, and little behind it.
					// None of them is a fist.
					else if (e.move === "explosion" || e.move === "clap") synth.blasted(locate(e.point), e.strength);
					else if (e.move === "fault") synth.heaved(locate(e.point), e.strength);
					// (A scarf round them: a slap of cloth, and it's pulled tight.)
					else if (e.move === "lash") synth.wrapped(locate(e.point), 0.4 + e.strength);
					// (Live cable, through them.)
					else if (e.move === "shock") synth.jolted(locate(e.point));
					// (But off the outside of a building it's an awning, or a length of pipe.)
					else if (e.made) {
						synth.thud(locate(e.point), 0.3 + 0.5 * e.strength);
						synth.material(locate(e.point), e.made, 0.4 + 0.6 * e.strength);
					} else if (e.move === "collapse" || e.move === "debris") synth.masonry(locate(e.point), e.strength);
					// (A big one's shoulder is a body going into them; a ball of fire bursts on them.)
					else if (e.move === "shade" && e.shade === "brute") {
						synth.hit(locate(e.point), 0.75, { ...how, part: "shoulder" });
						synth.thud(locate(e.point), 0.8);
					} else if (e.move === "shade" && e.shade === "slinger") synth.blasted(locate(e.point), 0.3 + e.strength);
					else if (e.move === "shade") synth.claw(locate(e.point), 0.3 + e.strength);
					else if (e.move === "headbutt") {
						// Skull on skull: a heavy, dull crack (no ring of a fist), and the thud of the weight behind it.
						synth.hit(locate(e.point), Math.max(0.75, e.strength), { ...how, part: "head" });
						synth.thud(locate(e.point), 0.6);
					} else if (e.move === "knees") {
						// A knee into the body: a short smack, mostly thud.
						synth.hit(locate(e.point), e.strength, { ...how, counter: false, part: "knee" });
						synth.thud(locate(e.point), 0.35 + e.strength);
					} else if (e.move === "vice") {
						// Squeezed, not struck.
						synth.crush(locate(e.point), 0.3 + e.strength);
					} else if (e.move === "farewell") {
						// A sole planted on them, and the leg straightened: a boot's smack, and the shove under it.
						synth.hit(locate(e.point), 0.2 + e.strength, { ...how, counter: false, part: "foot" });
						synth.whoosh(locate(e.point), 0.5);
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
					// (On iron, there's no guard behind it to be heard giving.)
					if (e.shield) synth.iron(locate(e.point), e.strength);
					else synth.block(locate(e.point), e.strength, e.gone);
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
					const big = e.kind === "brute";
					// (Whatever's on its way is heard for as long as it takes to get there, from where it is.)
					const soon = (e.lands ?? 0) / 60;
					switch (e.how) {
						case "rise":
							synth.breath(at);
							break;
						case "swing":
							// (A long one is from behind them, and this is all there is to tell them: never left out.)
							if (this.hissRest > 0 && soon <= SHADE_LONG) break;
							this.hissRest = SHADE_HISS;
							synth.hiss(at, soon);
							break;
						case "gather":
							if (big) synth.growl(at, soon);
							else synth.kindle(at, soon);
							break;
						case "charge":
							synth.roar(at);
							break;
						case "throw":
							synth.flung(at);
							break;
						case "out":
							synth.fizzle(at);
							break;
						case "reel":
							synth.hit(at, 0.6, { part: "shoulder" });
							break;
						case "hit":
							synth.hit(at, big ? 0.8 : 0.5, big ? { part: "shoulder" } : undefined);
							break;
						case "gone":
							synth.puff(at);
							break;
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
					synth.whoosh(feet(e.who), e.finish === "headbutt" || isOwnFinish(e.finish) ? 0.3 : 0.8);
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
				case "fittingLand":
					// What was up on the front of a building, down on the pavement.
					synth.thud(locate(e.point), 0.1 + 0.8 * e.strength);
					synth.material(locate(e.point), e.made, 0.25 + 0.6 * e.strength, e.strength >= 0.5);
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
				case "airJump":
					synth.hop(locate(e.point));
					break;
				case "armour":
					synth.shrug(locate(e.point));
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
				case "bulletTime":
					synth.slowing(feet(e.who), e.on);
					break;
				case "clapStart":
					synth.whoosh(feet(e.who), 0.5);
					break;
				case "clapCharge":
					// Held: the power gathering in it, an octave under a strike's.
					synth.charge(feet(e.who), true);
					if (e.what === "fault") synth.grind(feet(e.who));
					if (e.what === "lash") synth.windUp(feet(e.who));
					break;
				case "clap":
					synth.thunderclap(locate(e.point), e.power);
					break;
				case "clapLands":
					// One from the air, as it comes down on the street.
					synth.comesDown(locate(e.point), e.strength);
					break;
				case "fault":
					synth.pound(locate(e.point), e.power);
					break;
				case "faultRun":
					synth.split(locate(e.point), e.strength);
					break;
				case "lash":
					synth.lashed(locate(e.point), e.power, LASH.out / 60);
					break;
				case "lashEnd":
					// On nobody, it cracks as it comes to its end; against something hard, a slap. (On somebody, that has a
					// sound of its own: their guard's, and it's pulled tight all the same.)
					if (e.how === "guard") synth.wrapped(locate(e.point), 0.25);
					else if (e.how !== "them") synth.snapped(locate(e.point), e.how === "solid");
					break;
				case "lashHauled":
					// Heels dug in, in front of her.
					synth.dugIn(locate(e.point), heft(sim.fighters[e.victim]?.def));
					break;
				case "propSliced":
					// Metal parting: the clang of it, and the thud of the halves dropping.
					synth.material(locate(e.point), "metal", 1, true);
					synth.thud(locate(e.point), 0.6);
					break;
				case "propLift":
					synth.whoosh(feet(e.who), 0.3);
					if (sim.props?.kind(e.prop) === "cover") synth.prised(feet(e.who));
					break;
				case "propThrow": {
					const kind = sim.props?.kind(e.prop);
					if (e.kicked && kind && sim.props) {
						// Kicked across the street: a foot on whatever it is, and away.
						const at = locate(sim.props.position(e.prop));
						synth.hit(at, 0.4, { part: "foot" });
						synth.material(at, PROP_SPECS[kind].material, 0.5);
						synth.whoosh(at, 0.5);
					} else if (kind === "cover") synth.spins(feet(e.who));
					else synth.whoosh(feet(e.who), 1);
					break;
				}
				case "catch": {
					// The smack of it into two hands, and what it's made of giving a little. (A manhole cover, onto an arm.)
					const kind = sim.props?.kind(e.prop);
					if (kind === "cover") {
						synth.iron(locate(e.point), 0.4 + 0.4 * e.strength);
						break;
					}
					synth.block(locate(e.point), 0.4 + 0.5 * e.strength);
					if (kind && PROP_SPECS[kind].material !== "soft")
						synth.material(locate(e.point), PROP_SPECS[kind].material, 0.25);
					break;
				}
				case "propLand": {
					// Something heavy coming down, on whatever it's made of: a car's bodywork, a barrier's concrete, a crate.
					const kind = sim.props?.kind(e.prop);
					if (!kind) break;
					if (kind === "cover") {
						synth.lid(locate(e.point), 0.3 + 0.7 * e.strength);
						break;
					}
					synth.thud(locate(e.point), 0.15 + 0.85 * e.strength);
					synth.material(locate(e.point), PROP_SPECS[kind].material, 0.2 + 0.6 * e.strength);
					// (A car: the street shakes with it.)
					if (PROP_SPECS[kind].mass >= PLOUGH.mass) synth.deep(locate(e.point), e.strength);
					break;
				}
				case "propHit": {
					const kind = sim.props?.kind(e.prop);
					if (!kind) break;
					// (A body, not a thing: a thud.)
					const made = PROP_SPECS[kind].material;
					if (made === "soft") synth.thud(locate(e.point), 0.3 + 0.5 * e.strength);
					else if (kind === "cover") synth.iron(locate(e.point), 0.3 + 0.7 * e.strength);
					// (A steel cabinet is thin sheet, and has no windows to go.)
					else if (kind === "junction") synth.material(locate(e.point), "tin", 0.4 + 0.6 * e.strength, e.broke);
					else synth.material(locate(e.point), made, 0.3 + 0.7 * e.strength, e.broke);
					// (With a car behind it: the weight of that, and its bodywork.)
					if (e.ram) {
						const at = locate(e.point);
						synth.impact({ ...at, level: at.level * HEAVY_IMPACT }, 0.6 + 0.4 * e.strength);
						if (made !== "metal") synth.material(at, "metal", 0.7);
					}
					// (And a car's alarm, till it stops or the car's wrecked.)
					if (alarmed(e, sim) && !this.alarms.some((a) => a.prop === e.prop)) {
						this.alarms.push({ prop: e.prop, left: ALARM.seconds, wait: 0.3, high: false });
					}
					if (kind === "hydrant" && e.broke) synth.gush(locate(e.point));
					break;
				}
				case "getaway": {
					const from = locate(e.point);
					if (e.how === "starts") synth.starter(from);
					else if (e.how === "waits") synth.horn(from);
					else if (e.how === "out") synth.carDoor(from);
					else if (e.how === "there") synth.switchedOff(from);
					else synth.tyres(from, e.how === "goes" ? 0.4 : 1);
					break;
				}
				case "burn":
					synth.sizzle(locate(e.point));
					break;
				case "shock":
					synth.shock(locate(e.point), 1);
					break;
				case "ignite":
					if (sim.props) synth.ignite(locate(sim.props.position(e.prop)));
					break;
				case "jet":
					synth.soaked(locate(e.point));
					break;
				case "doused":
					synth.quench(locate(e.point));
					break;
				case "explosion":
					synth.explosion(locate(e.point), e.power);
					break;
				case "timeUp":
					synth.sting("timeUp", this.band?.key);
					break;
			}
		}
	}

	/** Stop anything that carries on by itself (alarms), for a new fight. */
	reset(): void {
		this.alarms.length = 0;
		this.voices.reset();
	}
}

export { CENTRE };
