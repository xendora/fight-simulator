/**
 * Movies: fights played to a script, and how each part of one is shot.
 *
 * A scene is a list of beats, played in order. Each beat is one fighter
 * doing one thing (`Act`), while the other stands ready, guards or slips
 * the blow (`Beat.other`). Both play through the same input frames a
 * person does (see `Choreography` in `src/sim/ai/choreographer.ts`), so
 * what happens is still the simulation's to decide: a script says what is
 * tried, not what lands. The same scene always plays out the same way.
 *
 * Each beat can carry a shot (`Beat.shot`): the shot list. The camera cuts
 * to it as the beat starts and holds it for `Shot.hold` seconds; after
 * that, and on any beat without one, the automatic director picks the
 * angles itself (see `Director` in `src/render/director.ts`).
 */

import type { Smear } from "./fighters";
import type { PropKind } from "./props";

/** The kinds of shot the director knows. */
export type ShotKind =
	/** High and far, slowly coming down and in on the two of them. */
	| "establishing"
	/** Side-on to the line between them, both in frame. */
	| "wide"
	/** Behind the subject's shoulder, looking at the other one. */
	| "overShoulder"
	/** Down by the subject's feet, looking up at them: the hero shot. */
	| "lowAngle"
	/** Tight on the subject's head and chest. */
	| "closeUp"
	/** Round and round the two of them. */
	| "orbit"
	/** Alongside them, keeping pace: a dolly down the street. */
	| "tracking"
	/** Straight down from above. */
	| "overhead"
	/** A medium shot of the subject with the camera tilted over. */
	| "dutch"
	/** Low and tight across a blow as it lands (the director's own pick on a heavy hit). */
	| "impact"
	/** Behind a body flying through the air (the director's own pick on a super hurl). */
	| "flight"
	/** Side-on and far back through a long lens, both full length: how a duel's exchanges are shot. */
	| "profile"
	/** Very far and low: two small figures and a lot of ground and sky. */
	| "vista"
	/** As close as it gets on the subject's face. */
	| "eyes"
	/** Down on the ground by the subject's feet. */
	| "feet"
	/** Waist up and side-on, the two of them filling the frame: hands trading. */
	| "twoShot"
	/** The subject from behind and low, all of them, against the sky. */
	| "back"
	/** Close on the subject's fist, hanging at their side. */
	| "fist"
	/** Straight down from very high, as two of them come together. */
	| "top"
	/** The subject alone, side-on, the camera keeping level with them wherever they go. */
	| "alone"
	/** The subject from in front, all of them, to their own side of the picture: somebody coming in as a match's called. */
	| "entrance"
	/** The subject from in front and a little below, the camera coming round and in: somebody who has won. */
	| "victor"
	/** The subject on their way down out of the sky, from the ground by where they'll land, looking up, and then level with them. */
	| "arrival"
	/** All of it from above and to one side: whoever's left standing, and everybody lying dead there. */
	| "field";

export const SHOT_KINDS: readonly ShotKind[] = [
	"establishing",
	"wide",
	"overShoulder",
	"lowAngle",
	"closeUp",
	"orbit",
	"tracking",
	"overhead",
	"dutch",
	"impact",
	"flight",
	"profile",
	"vista",
	"eyes",
	"feet",
	"twoShot",
	"back",
	"fist",
	"top",
	"alone",
	"entrance",
	"victor",
	"arrival",
	"field",
];

export interface Shot {
	kind: ShotKind;
	/** Who it's on (the beat's own fighter if left out). */
	on?: 0 | 1;
	/** Seconds it is held before the automatic director may cut away (default `MOVIE.hold`). */
	hold?: number;
}

/** A way to finish a grab (see `Hands.grab`). */
export type Finish = "throw" | "takedown" | "hurl" | "superHurl" | "headbutt" | "own" | "drive";

/**
 * What the other one does about each blow of a string, in a trade: takes it
 * (`t`), blocks it (`b`), parries it (`p`: which leaves whoever threw it
 * open), or ducks under it (`d`: a blow to the head). In order, a letter a
 * blow; the last letter goes for any blows after it.
 */
export type Answers = string;

/** One go of a trade: whose, the string they throw, and how it's met. */
export interface Go {
	who: 0 | 1;
	inputs: string;
	met: Answers;
	/** In off a dash (from out of reach). */
	dash?: boolean;
	/** How it's shot from here on (left out: the shot goes on). */
	shot?: Shot;
}

/** What a fighter does in a beat. Strings are named by their inputs, as in the move list ("→P P K", "air P K"). */
export type Act =
	/** Stand ready, facing them. */
	| { do: "wait"; seconds: number }
	/** Walk until this far from them (in or out). */
	| { do: "walk"; to: number }
	/** Walk round them, this way (1: anticlockwise seen from above), for so long. */
	| { do: "circle"; seconds: number; way?: 1 | -1 }
	/** A string on the ground (stepping in first), off a sprint ("run P P"), or beside them lying down ("floor P"). (`up`: it ends in a launcher, and they go up after them, catch them in the air and drive them down.) */
	| { do: "string"; inputs: string; dash?: boolean; up?: "plummet" }
	/** Both at it, blow for blow: each go begins the moment whoever's it is can throw it. */
	| { do: "trade"; goes: readonly Go[] }
	/** Both throw at the same moment (in off a dash, if there's room for one): the blows meet. */
	| { do: "meet"; inputs: readonly [string, string]; dash?: boolean }
	/** Call up so many shades, in ranks behind them (hands brought together: a small clap). */
	| { do: "call"; shades: number }
	/** Let the shades go, and fight through them with these strings in turn, till so many are left (the others: the other one's). */
	| { do: "fell"; left: number; strings: readonly string[] }
	/** Up again, after the knockout. (The fight's still lost: it's for the last shot of a movie.) */
	| { do: "rise" }
	/** The next of the scene's `cast` comes down out of the sky, in the place of this one, who's knocked out, and stays where they lie. */
	| { do: "enter" }
	/** Back to the middle of the place. */
	| { do: "middle" }
	/** Turn and walk away from them. */
	| { do: "leave"; seconds: number }
	/** A hop in with an air string (and a springboard off them into another, or an air grab). */
	| { do: "air"; inputs: string; spring?: string | "grab" }
	/** Up, and a swoop out of a glide. */
	| { do: "glide" }
	/** Up the nearest building's wall and a kick off it at them (an air string if there's no wall near). */
	| { do: "wall" }
	/** A knee dropped on them from a hop, while they lie there. */
	| { do: "drop" }
	/** Taken by the ankle, while they lie there, and smashed down this way and that. */
	| { do: "smash" }
	/** Grab them, and finish it so (a Wall Drive goes at the nearest solid thing). */
	| { do: "grab"; finish: Finish }
	/** A charged strike, held to full. */
	| { do: "charge"; button: "punch" | "kick" }
	/** A jump at them and a stomp. */
	| { do: "stomp" }
	/** A leap onto them, and elbows down from on top. */
	| { do: "pounce" }
	/** Tear through, straight at them (and whatever's between). */
	| { do: "tear" }
	/** Their hero's own power (a thunderclap, a fault line), held for this share of all it has. */
	| { do: "clap"; power: number }
	/** Pick up the nearest thing that can be thrown (the nearest car, say), and throw it at them. */
	| { do: "lift"; what?: PropKind };

/**
 * What is seen on them, each of the two: 0 (not at all) to 1. Once a beat has
 * set one it stays so until another sets it again.
 */
export interface Show {
	/** A fire of light round them, in their own colour. */
	aura?: readonly [number, number];
	/** Their eyes lit. */
	eyes?: readonly [number, number];
	/** Stood at ease: arms hanging, no guard up (while they're only standing, or walking). */
	ease?: readonly [number, number];
	/** A blade in their hand. (Put away, it goes spinning off and stands in the ground.) */
	blade?: readonly [number, number];
}

export interface Beat {
	who: 0 | 1;
	act: Act;
	/** What the other one does meanwhile: stands and takes it (default), guards, or dodges as it comes. */
	other?: "ready" | "guard" | "dodge";
	/** Seconds of breath before it starts, once the beat before is over. */
	pause?: number;
	/** How it's shot (left out: the automatic director chooses). */
	shot?: Shot;
	/**
	 * Silence under it: the wind and the drone gone (in a duel's sound), as before the blow that
	 * ends it. The finish is always silent.
	 */
	hush?: boolean;
	/** Words on screen as it starts (a line, under the picture). */
	caption?: string;
	/**
	 * The end of the fight: this beat's blows knock out (and nothing before it can). A super hurl
	 * knocks out against the wall at the end of its flight. `"last"`: only the last blow of its string
	 * does, and whatever they have left; the ones before it only hurt.
	 */
	finish?: boolean | "last";
	/** And then how, one after another, each for its hold (after `shot`, within the same beat). */
	cuts?: readonly Shot[];
	/** How fast it all goes while this beat's on (1: as it is; less, slower), for a run seen from every side. */
	pace?: number;
	/** What's seen on them from here on (see `Show`). */
	show?: Show;
	/** Black for this many seconds as it starts: the picture cut, the sound going on. */
	black?: number;
	/** How hard the score drives from here on (0: silent, 1: flat out), for a scene that has one. */
	score?: number;
}

/** A fighter's colours for a scene: bright ones, and the ones they're drawn in (`gritty`: see `HeroLook`), used as they are. */
export interface Dressed {
	primary: number;
	secondary: number;
	accent: number;
	skin: number;
	gritty: { primary: number; secondary: number; accent: number; skin: number };
	smear: Smear;
	/** The light in their eyes, and round them (see `Show`). */
	eyes: number;
	aura: number;
}

export interface Scene {
	id: string;
	title: string;
	/** Under the title on the opening card. */
	tagline: string;
	/** Seed for the fight (the crowd, the debris; the fighters' own choices are the script's). */
	seed: number;
	/**
	 * Every blow before the finish does this share of its damage. (Nobody is knocked out before it
	 * whatever they take; the finish's blows do all the damage a combo can.)
	 */
	damage: number;
	/**
	 * How it's shot and sounds: "action" (the default) is the game's own sound and a director
	 * that cuts in on what matters; "duel" gives every blow its moment (a cut in close, the
	 * colour gone, a hit-stop) and a film's sound (see `SoundStyle` in `src/audio/movieSound.ts`);
	 * "exchange" stays side-on and lets the blows run, cutting in only on the hardest, over a score;
	 * "rumble" is the duel's blows and moments, with both of them kept in the picture throughout, over a score and
	 * a crowd.
	 */
	style?: "action" | "duel" | "exchange" | "rumble";
	/** Where it happens (else the city block): bare ground to the horizon, or a pit with people all round it. */
	place?: "plain" | "pit";
	/** The light it's in (else the look's own). */
	light?: "dusk" | "floodlit";
	/**
	 * Who's in it, if not the first two heroes: the first two begin, and each of the rest comes in as somebody is knocked
	 * out (`enter`). A hero by their moves' name, a named opponent by their id.
	 */
	cast?: readonly [string, string, ...string[]];
	/** What they wear (no capes), if not their own colours. */
	dressed?: readonly [Dressed, Dressed];
	/** How many shades there are to call up. */
	shades?: number;
	/** No wounds are drawn on them, however long it goes on (dust and wear still are). */
	unmarked?: boolean;
	/** The knockout's blow sends them off at least this fast (m/s: along, up). */
	sentOff?: readonly [number, number];
	/** How many people are about in the street (else as many as in a match). */
	crowd?: number;
	/** Where the fighters start (else the arena's own places). */
	spawns?: readonly [{ x: number; z: number }, { x: number; z: number }];
	beats: Beat[];
}

/** How a movie runs. Times in seconds. */
export const MOVIE = {
	/** The opening card (the title, over the first beats), and how long it takes to fade. */
	titleFor: 4.5,
	titleFade: 1,
	/** After the knockout: how long until the end card, and how long that shows before it's over. */
	afterKo: 4,
	endFor: 4,
	/** A scripted shot is held this long, unless it says otherwise. */
	hold: 2.5,
	/** A beat that hasn't finished in this long is given up (so a scene never stalls). */
	beatLimit: 9,
	/** A fighter knocked down lies there this long before getting up (unless a beat wants them down). */
	lie: 0.6,
	/** The picture's shape: wider than the screen, with bars above and below (width over height). */
	aspect: 2.39,
	/** In a duel, every blow that lands stops time for a moment: this slow, this long (real seconds). */
	hitStop: { seconds: 0.11, scale: 0.08 },
	/** The finish's blows do this many times their damage (up to what a combo can take: see `hurt`). */
	finishDamage: 1e4,
	/** The whole thing is given up after this long, knockout or not. */
	longest: 900,
	/** A trade, or a fight through the shades, may take this long before it's given up (seconds). */
	tradeLimit: 40,
} as const;

/**
 * Street Justice: Kestrel against Basalt in the plaza, from a stand-off to
 * the super hurl that ends it. Kestrel is fighter 0, Basalt fighter 1.
 */
const STREET_JUSTICE: Scene = {
	id: "street-justice",
	title: "Street Justice",
	tagline: "Kestrel · Basalt",
	seed: 7,
	damage: 1,
	beats: [
		{ who: 0, act: { do: "wait", seconds: 2.5 }, shot: { kind: "establishing", hold: 3 } },
		{ who: 1, act: { do: "walk", to: 4.5 }, shot: { kind: "lowAngle", hold: 2.5 } },
		{ who: 0, act: { do: "circle", seconds: 1.6, way: 1 }, shot: { kind: "orbit", hold: 2 } },
		{ who: 0, act: { do: "string", inputs: "P P P K" }, other: "guard", shot: { kind: "overShoulder", hold: 2 } },
		{ who: 1, act: { do: "string", inputs: "K P" }, shot: { kind: "closeUp", hold: 1.4 }, pause: 0.3 },
		{ who: 0, act: { do: "string", inputs: "←K K" }, shot: { kind: "tracking", hold: 2 }, pause: 0.4 },
		{ who: 0, act: { do: "string", inputs: "floor P" }, shot: { kind: "overhead", hold: 1.6 } },
		{ who: 1, act: { do: "string", inputs: "→P P P K" }, shot: { kind: "lowAngle", on: 1, hold: 2 }, pause: 0.5 },
		{ who: 0, act: { do: "air", inputs: "air P K" }, shot: { kind: "orbit", hold: 2 }, pause: 0.4 },
		{ who: 1, act: { do: "grab", finish: "drive" }, shot: { kind: "tracking", hold: 2.2 }, pause: 0.4 },
		{ who: 1, act: { do: "pounce" }, shot: { kind: "lowAngle", on: 0, hold: 1.8 }, pause: 0.3 },
		{ who: 0, act: { do: "tear" }, shot: { kind: "wide", hold: 1.6 }, pause: 0.8 },
		{ who: 1, act: { do: "clap", power: 1 }, shot: { kind: "dutch", hold: 2.4 }, pause: 0.5 },
		{ who: 0, act: { do: "glide" }, shot: { kind: "wide", hold: 2.5 }, pause: 0.6 },
		{ who: 1, act: { do: "walk", to: 8 }, pause: 0.4 },
		{ who: 1, act: { do: "string", inputs: "run P P K" }, shot: { kind: "tracking", on: 1, hold: 2.5 } },
		{ who: 0, act: { do: "string", inputs: "K K P" }, other: "dodge", pause: 0.6 },
		{ who: 0, act: { do: "charge", button: "kick" }, shot: { kind: "closeUp", hold: 1.6 }, pause: 0.4 },
		{
			who: 0,
			act: { do: "grab", finish: "superHurl" },
			shot: { kind: "lowAngle", hold: 1.2 },
			pause: 0.8,
			finish: true,
		},
	],
};

/**
 * Dust and Thunder: the two of them alone in the plaza, shot the way the
 * hand-drawn duels are. A long stand-off (far off, then their eyes, their
 * feet), then the exchanges side-on with every blow cut in on, a knockdown
 * and the dust after it, a thunderclap, a last stand-off, and in silence the
 * run in that ends it.
 */
const DUST_AND_THUNDER: Scene = {
	id: "dust-and-thunder",
	title: "Dust and Thunder",
	tagline: "Kestrel · Basalt",
	seed: 11,
	damage: 1,
	style: "duel",
	// (The two of them alone: only the faces at the windows to see it.)
	crowd: 0,
	spawns: [
		{ x: -6, z: -4 },
		{ x: 6, z: -4 },
	],
	beats: [
		// The stand-off.
		{ who: 0, act: { do: "wait", seconds: 4 }, shot: { kind: "vista", hold: 4.4 } },
		{ who: 1, act: { do: "wait", seconds: 2.2 }, shot: { kind: "eyes", hold: 2.2 } },
		{ who: 0, act: { do: "wait", seconds: 1.8 }, shot: { kind: "eyes", hold: 1.8 } },
		{ who: 1, act: { do: "walk", to: 8 }, shot: { kind: "feet", hold: 2.2 } },
		{ who: 0, act: { do: "walk", to: 4.2 }, shot: { kind: "profile", hold: 2.6 } },
		{ who: 0, act: { do: "wait", seconds: 1.2 }, shot: { kind: "overShoulder", on: 1, hold: 1.2 } },
		// The first exchange.
		{ who: 0, act: { do: "string", inputs: "→P K" }, other: "guard", shot: { kind: "profile", hold: 1 } },
		{ who: 1, act: { do: "string", inputs: "K P" }, pause: 0.2 },
		{ who: 0, act: { do: "string", inputs: "→P P K K" }, pause: 0.3 },
		{ who: 1, act: { do: "charge", button: "punch" }, shot: { kind: "eyes", hold: 0.9 }, pause: 0.3 },
		{ who: 1, act: { do: "string", inputs: "←K K" }, pause: 0.2 },
		// Down, and up again out of the dust.
		{ who: 0, act: { do: "wait", seconds: 1.5 }, shot: { kind: "vista", hold: 2.2 }, pause: 0.6 },
		{ who: 0, act: { do: "string", inputs: "K K K" }, shot: { kind: "profile", hold: 0.8 } },
		{ who: 1, act: { do: "tear" }, pause: 0.4 },
		{ who: 0, act: { do: "clap", power: 1 }, shot: { kind: "feet", hold: 1.2 }, pause: 0.5 },
		{ who: 0, act: { do: "air", inputs: "air ←P P" }, pause: 0.4 },
		{ who: 1, act: { do: "pounce" }, pause: 0.4 },
		// The last stand-off, and in silence, the run in.
		{ who: 0, act: { do: "walk", to: 9 }, shot: { kind: "vista", hold: 3 }, pause: 0.6 },
		{ who: 1, act: { do: "wait", seconds: 2 }, shot: { kind: "eyes", hold: 2 }, hush: true },
		{ who: 0, act: { do: "wait", seconds: 1.8 }, shot: { kind: "eyes", hold: 1.8 }, hush: true },
		{ who: 0, act: { do: "string", inputs: "run K K" }, shot: { kind: "profile", hold: 1.2 }, finish: true },
	],
};

/** Kestrel in old gold with cold light in the eyes, Basalt in dried blood with white. */
const GOLD: Dressed = {
	primary: 0xc08a2c,
	secondary: 0x94681f,
	accent: 0xe0ab45,
	skin: 0xc8963c,
	gritty: { primary: 0xb07c26, secondary: 0x85601f, accent: 0xc99a3e, skin: 0xb58638 },
	smear: { on: 0xf09a1c, back: 0x27c4e8, into: 0xfff0c4 },
	eyes: 0x9ff0ff,
	aura: 0x2fb8ff,
};
const OXBLOOD: Dressed = {
	primary: 0x5a1114,
	secondary: 0x3d0b0e,
	accent: 0x7c1d1d,
	skin: 0x5e1518,
	gritty: { primary: 0x6b1014, secondary: 0x570c10, accent: 0x7d1a1a, skin: 0x611014 },
	smear: { on: 0xc40f2c, back: 0xf2ece4, into: 0xff6b45 },
	eyes: 0xffffff,
	aura: 0xff5a48,
};

/** Its exchanges go a little quicker than life. */
const TRADE_PACE = 1.15;

/**
 * Ash and Gold: the two of them on an empty plain at dusk, after the
 * hand-drawn "Combat gods REMAKE" (Jhanzou), part for part with these two
 * and this game's own moves: the long stand-off in close-ups, the run at
 * each other, the first exchange blow for blow, a handful of shades, the
 * harder exchanges with their eyes lit, the light that goes up round them,
 * an army, the blades, the blow that puts him on his knees, and the last
 * rush. Then the one who's left, walking away; and the one who isn't,
 * opening his eyes.
 */
const ASH_AND_GOLD: Scene = {
	id: "ash-and-gold",
	title: "Ash and Gold",
	tagline: "Kestrel · Basalt",
	seed: 29,
	damage: 0.6,
	style: "exchange",
	place: "plain",
	light: "dusk",
	dressed: [GOLD, OXBLOOD],
	shades: 48,
	unmarked: true,
	sentOff: [24, 8],
	spawns: [
		{ x: -26, z: 0 },
		{ x: 26, z: 0 },
	],
	beats: [
		// The stand-off: each of them alone in the picture.
		{
			who: 0,
			act: { do: "wait", seconds: 4.2 },
			shot: { kind: "back", hold: 4.2 },
			score: 0.1,
			show: { ease: [1, 1] },
		},
		{ who: 1, act: { do: "wait", seconds: 2.8 }, shot: { kind: "lowAngle", hold: 2.8 }, score: 0.16 },
		{ who: 0, act: { do: "wait", seconds: 2.6 }, shot: { kind: "fist", hold: 2.6 }, score: 0.22 },
		{
			who: 1,
			act: { do: "wait", seconds: 2.6 },
			shot: { kind: "eyes", hold: 2.6 },
			score: 0.28,
			show: { eyes: [0, 1] },
		},
		{ who: 0, act: { do: "wait", seconds: 2.2 }, shot: { kind: "alone", hold: 2.2 }, score: 0.34 },
		{ who: 1, act: { do: "wait", seconds: 2.2 }, shot: { kind: "alone", hold: 2.2 }, score: 0.4 },
		// The run at each other, seen from every side.
		{
			who: 0,
			act: { do: "meet", inputs: ["run P", "run P"] },
			black: 0.45,
			show: { ease: [0, 0] },
			pace: 0.36,
			shot: { kind: "alone", on: 0, hold: 1.5 },
			cuts: [
				{ kind: "alone", on: 1, hold: 1.2 },
				{ kind: "feet", on: 0, hold: 0.8 },
				{ kind: "eyes", on: 1, hold: 0.8 },
				{ kind: "top", hold: 3 },
			],
			score: 0.5,
		},
		// The first exchange.
		{
			who: 0,
			pace: TRADE_PACE,
			act: {
				do: "trade",
				goes: [
					{ who: 0, inputs: "P P", met: "dd", shot: { kind: "profile", hold: 6 } },
					{ who: 1, inputs: "P P", met: "bp" },
					{ who: 0, inputs: "K K", met: "bb" },
					{ who: 1, inputs: "P P P", met: "tbp" },
					{ who: 0, inputs: "P K P", met: "ttp" },
					{ who: 1, inputs: "←P", met: "d" },
					{ who: 0, inputs: "P P", met: "tp" },
					{ who: 1, inputs: "P K P P", met: "bbbp", shot: { kind: "twoShot", hold: 2.4 } },
					{ who: 0, inputs: "P P P", met: "bbp" },
					{ who: 1, inputs: "P P", met: "dd" },
					{ who: 0, inputs: "K K", met: "tt", shot: { kind: "profile", hold: 5 } },
					{ who: 1, inputs: "P K", met: "dt" },
					{ who: 0, inputs: "P K P", met: "btp" },
					{ who: 1, inputs: "→P", met: "p" },
					{ who: 0, inputs: "P K P K K", met: "t" },
				],
			},
			score: 0.6,
		},
		// Knocked back, he sends four of his shades.
		{ who: 1, act: { do: "walk", to: 8 }, shot: { kind: "profile", hold: 1.6 }, pause: 0.2 },
		{ who: 1, act: { do: "call", shades: 4 }, shot: { kind: "alone", on: 1, hold: 1.6 } },
		{
			who: 0,
			act: { do: "fell", left: 0, strings: ["P K", "K K", "←P", "←K", "P P"] },
			shot: { kind: "profile", hold: 9 },
		},
		{ who: 0, act: { do: "wait", seconds: 1.4 }, shot: { kind: "closeUp", hold: 1.4 }, score: 0.5 },
		{ who: 1, act: { do: "wait", seconds: 1.3 }, shot: { kind: "lowAngle", hold: 1.3 } },
		// In through the air, and at it again, harder.
		{
			who: 1,
			act: { do: "air", inputs: "air K" },
			shot: { kind: "alone", on: 1, hold: 1 },
			other: "guard",
			score: 0.65,
		},
		{
			who: 1,
			pace: TRADE_PACE,
			act: {
				do: "trade",
				goes: [
					{ who: 1, inputs: "P P", met: "bp", shot: { kind: "profile", hold: 6 } },
					{ who: 0, inputs: "P P K", met: "ddp" },
					{ who: 1, inputs: "P K P", met: "btp" },
					{ who: 0, inputs: "←P", met: "d" },
					{ who: 1, inputs: "K K", met: "tt" },
					{ who: 0, inputs: "P P P", met: "btp" },
					{ who: 1, inputs: "P P", met: "bp", shot: { kind: "twoShot", hold: 3.2 } },
					{ who: 0, inputs: "P K P", met: "bbp" },
					{ who: 1, inputs: "P P P", met: "bbp" },
					{ who: 0, inputs: "P P", met: "dd" },
					{ who: 1, inputs: "→P P P K", met: "t", shot: { kind: "profile", hold: 4 } },
				],
			},
		},
		// Put down by it; and up, with the light in his eyes too.
		{ who: 1, act: { do: "wait", seconds: 1.2 }, shot: { kind: "alone", on: 0, hold: 1.6 }, score: 0.45 },
		{ who: 0, act: { do: "wait", seconds: 1.8 }, shot: { kind: "eyes", on: 0, hold: 1.8 }, show: { eyes: [1, 1] } },
		// He draws a blade; it's kicked out of his hand.
		{
			who: 0,
			pace: TRADE_PACE,
			act: {
				do: "trade",
				goes: [
					{ who: 0, inputs: "→P", met: "p", dash: true, shot: { kind: "profile", hold: 2 } },
					{ who: 1, inputs: "K K", met: "bb" },
					{ who: 0, inputs: "P P", met: "bp", shot: { kind: "twoShot", hold: 2 } },
					{ who: 1, inputs: "P P", met: "bp" },
					{ who: 0, inputs: "P K", met: "dt" },
				],
			},
			score: 0.65,
		},
		{ who: 1, act: { do: "wait", seconds: 1 }, shot: { kind: "fist", on: 1, hold: 1.2 }, show: { blade: [0, 1] } },
		{
			who: 1,
			pace: TRADE_PACE,
			act: {
				do: "trade",
				goes: [
					{ who: 1, inputs: "←P", met: "d", shot: { kind: "profile", hold: 6 } },
					{ who: 1, inputs: "P P P", met: "ddp" },
					{ who: 0, inputs: "P K", met: "tt" },
					{ who: 1, inputs: "P P", met: "dd" },
					{ who: 0, inputs: "K K", met: "tt" },
				],
			},
		},
		{ who: 0, act: { do: "string", inputs: "←P K" }, show: { blade: [0, 0] } },
		// Toe to toe, eyes lit, till they hit each other at the same moment.
		{
			who: 0,
			pace: TRADE_PACE,
			act: {
				do: "trade",
				goes: [
					{ who: 0, inputs: "P P", met: "bp", dash: true, shot: { kind: "twoShot", hold: 7 } },
					{ who: 1, inputs: "P P P", met: "ddp" },
					{ who: 0, inputs: "P K P", met: "tbp" },
					{ who: 1, inputs: "P P", met: "tp" },
					{ who: 0, inputs: "P P P", met: "bbp" },
					{ who: 1, inputs: "←P", met: "d" },
					{ who: 0, inputs: "P P", met: "tp" },
				],
			},
			score: 0.72,
		},
		{ who: 0, act: { do: "meet", inputs: ["→K", "→K"] }, shot: { kind: "profile", hold: 2.2 } },
		// Apart; and the light goes up round both of them.
		{ who: 0, act: { do: "walk", to: 6.5 }, shot: { kind: "profile", hold: 3 }, score: 0.35 },
		{
			who: 0,
			act: { do: "wait", seconds: 3 },
			black: 0.25,
			shot: { kind: "profile", hold: 3.2 },
			show: { aura: [1, 1], ease: [1, 1] },
			score: 0.55,
		},
		{
			who: 0,
			act: { do: "meet", inputs: ["→P", "→P"], dash: true },
			shot: { kind: "top", hold: 1 },
			show: { ease: [0, 0] },
			score: 0.85,
		},
		{
			who: 1,
			pace: TRADE_PACE,
			act: {
				do: "trade",
				goes: [
					{ who: 1, inputs: "P P P", met: "btp", shot: { kind: "profile", hold: 9 } },
					{ who: 0, inputs: "P P K", met: "ttp" },
					{ who: 1, inputs: "K K", met: "bb" },
					{ who: 0, inputs: "←P", met: "t" },
					{ who: 1, inputs: "P K P", met: "ddp" },
					{ who: 0, inputs: "K K", met: "tt" },
					{ who: 1, inputs: "P P", met: "dd" },
					{ who: 0, inputs: "K K P", met: "t" },
				],
			},
		},
		// Up off the ground, and driven down into it.
		{
			who: 0,
			act: { do: "air", inputs: "air ←P", spring: "grab" },
			shot: { kind: "profile", hold: 9 },
			score: 0.9,
		},
		// On his knees, he calls up all the rest.
		{ who: 0, act: { do: "walk", to: 13 }, shot: { kind: "profile", hold: 2.4 }, show: { aura: [0, 0] }, score: 0.4 },
		{ who: 1, act: { do: "wait", seconds: 1.2 }, shot: { kind: "closeUp", hold: 1.4 } },
		{ who: 1, act: { do: "call", shades: 44 }, shot: { kind: "alone", on: 1, hold: 2.8 }, score: 0.55 },
		{
			who: 1,
			act: { do: "wait", seconds: 2 },
			shot: { kind: "back", on: 0, hold: 2 },
			show: { ease: [1, 1] },
		},
		{ who: 0, act: { do: "wait", seconds: 1.4 }, shot: { kind: "fist", hold: 1.4 } },
		{ who: 0, act: { do: "wait", seconds: 1.4 }, shot: { kind: "eyes", hold: 1.4 }, score: 0.75 },
		{
			who: 0,
			act: {
				do: "fell",
				left: 0,
				strings: [
					"K K",
					"P P K",
					"←K K",
					"P K K",
					"stomp",
					"←P P",
					"→P P K",
					"K K K",
					"P P P P",
					"clap",
					"→K",
					"→P K",
					"P P K K",
					"←P K",
				],
			},
			shot: { kind: "profile", hold: 4 },
			cuts: [
				{ kind: "twoShot", hold: 0.1 },
				{ kind: "alone", on: 0, hold: 60 },
			],
			show: { ease: [0, 1] },
			score: 0.95,
		},
		// The blades.
		{
			who: 0,
			act: { do: "walk", to: 12 },
			shot: { kind: "alone", hold: 1.8 },
			show: { blade: [1, 0], ease: [0, 0] },
			score: 0.5,
		},
		{ who: 0, act: { do: "wait", seconds: 0.8 }, shot: { kind: "fist", hold: 0.8 } },
		{ who: 1, act: { do: "wait", seconds: 1.5 }, shot: { kind: "lowAngle", hold: 1.5 }, show: { blade: [1, 1] } },
		{ who: 1, act: { do: "wait", seconds: 1 }, shot: { kind: "eyes", hold: 1 } },
		{
			who: 0,
			act: { do: "meet", inputs: ["→P", "→P"], dash: true },
			shot: { kind: "profile", hold: 3 },
			score: 0.88,
		},
		{
			who: 0,
			pace: TRADE_PACE,
			act: {
				do: "trade",
				goes: [
					{ who: 0, inputs: "P P P", met: "bbp" },
					{ who: 1, inputs: "←P P", met: "bp" },
					{ who: 0, inputs: "←P P", met: "bp" },
					{ who: 1, inputs: "P P P", met: "bbp" },
					{ who: 0, inputs: "P P", met: "dd", shot: { kind: "twoShot", hold: 2 } },
					{ who: 1, inputs: "P P P", met: "bbp" },
					{ who: 0, inputs: "←P P", met: "bp", shot: { kind: "profile", hold: 9 } },
					{ who: 1, inputs: "P P", met: "dd" },
					{ who: 0, inputs: "P P P", met: "bbp" },
					{ who: 1, inputs: "←P P", met: "bp" },
				],
			},
		},
		{ who: 0, act: { do: "meet", inputs: ["←P", "←P"] }, shot: { kind: "twoShot", hold: 1.6 } },
		{ who: 0, act: { do: "string", inputs: "K K K" }, shot: { kind: "profile", hold: 3 } },
		// Both thrown away: hand to hand, the last exchange.
		{
			who: 1,
			act: { do: "wait", seconds: 1.2 },
			shot: { kind: "profile", hold: 1.6 },
			show: { blade: [0, 0] },
			score: 0.7,
		},
		{
			who: 1,
			pace: TRADE_PACE,
			act: {
				do: "trade",
				goes: [
					{ who: 1, inputs: "P P", met: "dd", dash: true, shot: { kind: "profile", hold: 9 } },
					{ who: 0, inputs: "P P P", met: "btp" },
					{ who: 1, inputs: "P K P", met: "ttp" },
					{ who: 0, inputs: "K K", met: "bt" },
					{ who: 1, inputs: "P P", met: "bp", shot: { kind: "twoShot", hold: 3 } },
					{ who: 0, inputs: "P K P", met: "bbp" },
					{ who: 1, inputs: "P P P", met: "bbp" },
					{ who: 0, inputs: "P P", met: "bp" },
					{ who: 1, inputs: "→P P P K", met: "t", shot: { kind: "profile", hold: 4 } },
				],
			},
			score: 0.85,
		},
		// That one hurt. He comes on, slowly.
		{ who: 1, act: { do: "wait", seconds: 1.4 }, shot: { kind: "alone", on: 0, hold: 2.2 }, score: 0.3 },
		{ who: 1, act: { do: "walk", to: 6 }, shot: { kind: "lowAngle", on: 1, hold: 1.8 } },
		{ who: 1, act: { do: "wait", seconds: 1.6 }, shot: { kind: "eyes", on: 1, hold: 1.6 } },
		{
			who: 0,
			act: { do: "wait", seconds: 2.2 },
			shot: { kind: "closeUp", on: 0, hold: 2.2 },
			show: { aura: [1, 0] },
			score: 0.5,
		},
		// The last rush.
		{
			who: 0,
			pace: TRADE_PACE,
			act: {
				do: "trade",
				goes: [
					{ who: 0, inputs: "→P P P", met: "t", dash: true, shot: { kind: "profile", hold: 12 } },
					{ who: 0, inputs: "P K P K K", met: "t" },
					{ who: 0, inputs: "→P P K", met: "t", dash: true },
					{ who: 0, inputs: "K K K", met: "t", dash: true },
				],
			},
			score: 1,
		},
		{ who: 0, act: { do: "string", inputs: "→P P K", dash: true }, shot: { kind: "profile", hold: 2 } },
		{
			who: 0,
			act: { do: "charge", button: "punch" },
			shot: { kind: "eyes", on: 0, hold: 0.8 },
			cuts: [{ kind: "twoShot", hold: 4 }],
			hush: true,
			finish: true,
		},
		// After it: where he lies; the one who's left, and gone; and in the dust, later, a man on his feet.
		{ who: 0, act: { do: "wait", seconds: 3 }, shot: { kind: "alone", on: 1, hold: 4 }, score: 0, pause: 1.2 },
		{
			who: 0,
			act: { do: "wait", seconds: 3 },
			shot: { kind: "alone", on: 0, hold: 3 },
			show: { aura: [0, 0], ease: [1, 0] },
		},
		{ who: 0, act: { do: "wait", seconds: 2.6 }, shot: { kind: "closeUp", on: 0, hold: 2.6 }, show: { eyes: [0, 0] } },
		{ who: 0, act: { do: "leave", seconds: 4 }, shot: { kind: "alone", on: 0, hold: 4 } },
		{ who: 1, act: { do: "rise" }, black: 2.2, show: { ease: [0, 1] } },
		{ who: 1, act: { do: "wait", seconds: 2.4 }, shot: { kind: "back", on: 1, hold: 2.4 } },
		{ who: 1, act: { do: "wait", seconds: 0.9 }, shot: { kind: "eyes", on: 1, hold: 4 } },
		{ who: 1, act: { do: "wait", seconds: 2 }, show: { eyes: [0, 1] }, score: 0.12 },
	],
};

/** One more of a rumble's drops in, in the place of whoever's just been killed: their name, and a look at them. */
const dropsIn = (who: 0 | 1, name: string, score: number): Beat[] => [
	{ who, act: { do: "enter" }, shot: { kind: "arrival", hold: 2.3 }, caption: name, score },
	{ who, act: { do: "wait", seconds: 0.9 }, shot: { kind: "lowAngle", hold: 1.1 } },
];

/** And a look at the one who's down, with the crowd gone quiet, while the other goes back to the middle. */
const liesDead = (who: 0 | 1): Beat => ({
	who: (1 - who) as 0 | 1,
	act: { do: "middle" },
	shot: { kind: "alone", on: who, hold: 1.8 },
	cuts: [{ kind: "victor", on: (1 - who) as 0 | 1, hold: 4 }],
	pause: 0.8,
	score: 0.08,
});

/**
 * Last One Standing: a royal rumble. Everybody in the game goes into a pit, always one against one, and the dead stay
 * where they fall. Whoever wins stays in, as hurt as they are, for the next one down.
 *
 * Ten fights, and each its own: Magpie is too much for Tinder (1); Kestrel (0) comes in, and goes through Magpie, Clamp
 * and Comet; Basalt (1) breaks Kestrel, and then Heron and Bulwark (0); Vesper (0) brings Basalt down, and Rampart; and
 * then, over all of them lying there, Nightjar (1), fresh, against somebody who can hardly stand.
 *
 * Both are in the picture in every shot that isn't somebody's face, a body lying there, or somebody on their way down.
 */
const LAST_ONE_STANDING: Scene = {
	id: "last-one-standing",
	title: "Last One Standing",
	tagline: "A royal rumble · Eleven go in",
	seed: 41,
	damage: 0.5,
	style: "rumble",
	place: "pit",
	light: "floodlit",
	cast: [
		"tinder",
		"magpie",
		"kestrel",
		"clamp",
		"comet",
		"basalt",
		"heron",
		"bulwark",
		"vesper",
		"rampart",
		"nightjar",
	],
	sentOff: [9, 5.5],
	spawns: [
		{ x: -5.5, z: 0 },
		{ x: 5.5, z: 0 },
	],
	beats: [
		{ who: 0, act: { do: "wait", seconds: 3.6 }, shot: { kind: "establishing", hold: 4.4 }, score: 0.12 },
		{ who: 1, act: { do: "wait", seconds: 1.5 }, shot: { kind: "lowAngle", hold: 1.5 }, caption: "Magpie" },
		{ who: 0, act: { do: "wait", seconds: 1.5 }, shot: { kind: "lowAngle", hold: 1.5 }, caption: "Tinder" },

		// 1. Magpie throws whatever is lying about. Tinder comes straight in, all of it at once, and walks onto a kick.
		{ who: 1, act: { do: "lift", what: "crate" }, shot: { kind: "orbit", hold: 2.6 }, score: 0.4 },
		{ who: 0, act: { do: "string", inputs: "run P P K" }, shot: { kind: "profile", hold: 1.4 }, score: 0.5 },
		{ who: 0, act: { do: "string", inputs: "P P P P" }, other: "guard", pause: 0.1 },
		{ who: 1, act: { do: "string", inputs: "→P P K" }, pause: 0.1, score: 0.6 },
		{ who: 0, act: { do: "string", inputs: "→P K" }, other: "dodge", shot: { kind: "orbit", hold: 1.4 }, pause: 0.3 },
		{
			who: 1,
			act: { do: "string", inputs: "K K K" },
			shot: { kind: "profile", hold: 0.8 },
			pause: 0.1,
			hush: true,
			score: 0,
			finish: "last",
		},
		liesDead(0),

		// 2. Kestrel, and Magpie never gets going.
		...dropsIn(0, "Kestrel", 0.4),
		{ who: 1, act: { do: "lift", what: "barrel" }, shot: { kind: "wide", hold: 2.4 }, score: 0.6 },
		{ who: 0, act: { do: "string", inputs: "P K P P K" }, pause: 0.5 },
		{ who: 1, act: { do: "string", inputs: "→P P P" }, other: "guard", pause: 0.3, score: 0.7 },
		{
			who: 0,
			act: { do: "string", inputs: "→P P K K" },
			shot: { kind: "profile", hold: 0.8 },
			hush: true,
			score: 0,
			finish: "last",
		},
		liesDead(1),

		// 3. Clamp only wants hold of them.
		...dropsIn(1, "Clamp", 0.4),
		{ who: 1, act: { do: "grab", finish: "hurl" }, shot: { kind: "wide", hold: 1.8 }, score: 0.6 },
		{ who: 1, act: { do: "grab", finish: "takedown" }, shot: { kind: "twoShot", hold: 1.6 }, pause: 0.5 },
		{ who: 0, act: { do: "string", inputs: "K K P" }, pause: 0.4, score: 0.72 },
		{ who: 1, act: { do: "string", inputs: "→P P K" }, other: "dodge", shot: { kind: "orbit", hold: 1.4 }, pause: 0.3 },
		{
			who: 0,
			act: { do: "charge", button: "kick" },
			shot: { kind: "profile", hold: 1.6 },
			pause: 0.1,
			hush: true,
			score: 0,
			finish: "last",
		},
		liesDead(1),

		// 4. Comet is never on the ground, and it's settled off it.
		...dropsIn(1, "Comet", 0.45),
		{ who: 1, act: { do: "glide" }, shot: { kind: "wide", hold: 1.6 }, score: 0.66 },
		{ who: 1, act: { do: "stomp" }, shot: { kind: "wide", hold: 1.4 }, pause: 0.3 },
		{ who: 1, act: { do: "string", inputs: "run K K" }, shot: { kind: "tracking", hold: 1.4 }, pause: 0.3, score: 0.8 },
		{ who: 0, act: { do: "string", inputs: "P K P K" }, pause: 0.3 },
		{ who: 1, act: { do: "air", inputs: "air P P" }, other: "guard", pause: 0.2 },
		{
			who: 0,
			act: { do: "air", inputs: "air P K" },
			shot: { kind: "wide", hold: 1.2 },
			pause: 0.2,
			hush: true,
			score: 0,
			finish: "last",
		},
		liesDead(1),

		// 5. Three down to Kestrel, and then Basalt.
		...dropsIn(1, "Basalt", 0.5),
		{ who: 0, act: { do: "wait", seconds: 1 }, shot: { kind: "closeUp", hold: 1.2 } },
		{
			who: 0,
			act: { do: "string", inputs: "→P P K K" },
			other: "guard",
			shot: { kind: "profile", hold: 1 },
			score: 0.7,
		},
		{ who: 1, act: { do: "string", inputs: "→P K K" }, pause: 0.2 },
		{ who: 1, act: { do: "lift", what: "car" }, shot: { kind: "wide", hold: 3 }, pause: 0.2, score: 0.8 },
		{ who: 1, act: { do: "clap", power: 0.8 }, shot: { kind: "wide", hold: 1.4 }, pause: 0.4, score: 0.8 },
		{
			who: 0,
			act: { do: "string", inputs: "run P P K K" },
			shot: { kind: "tracking", hold: 1.6 },
			pause: 0.6,
			score: 0.9,
		},
		{ who: 1, act: { do: "grab", finish: "own" }, shot: { kind: "twoShot", hold: 1.8 }, pause: 0.4 },
		{ who: 1, act: { do: "wait", seconds: 1 }, shot: { kind: "eyes", hold: 1 }, hush: true, score: 0 },
		{
			who: 1,
			act: { do: "charge", button: "punch" },
			shot: { kind: "profile", hold: 1.6 },
			pause: 0.1,
			hush: true,
			finish: "last",
		},
		liesDead(0),
		{ who: 1, act: { do: "wait", seconds: 2 }, shot: { kind: "field", hold: 2.4 } },

		// 6. Heron darts in and out, and gets caught.
		...dropsIn(0, "Heron", 0.4),
		{ who: 0, act: { do: "string", inputs: "run P P K" }, shot: { kind: "tracking", hold: 1.4 }, score: 0.66 },
		{ who: 0, act: { do: "string", inputs: "P P K" }, pause: 0.3 },
		{ who: 1, act: { do: "string", inputs: "K P" }, other: "dodge", shot: { kind: "orbit", hold: 1.4 }, pause: 0.1 },
		{ who: 0, act: { do: "string", inputs: "K K P K" }, score: 0.78 },
		{
			who: 1,
			act: { do: "grab", finish: "superHurl" },
			shot: { kind: "twoShot", hold: 1.2 },
			pause: 0.4,
			hush: true,
			score: 0,
			finish: "last",
		},
		liesDead(0),

		// 7. Bulwark: two walls, one of them behind a guard till it's broken down.
		...dropsIn(0, "Bulwark", 0.4),
		{
			who: 1,
			act: { do: "string", inputs: "→P P P K" },
			other: "guard",
			shot: { kind: "profile", hold: 1 },
			score: 0.66,
		},
		{ who: 0, act: { do: "string", inputs: "K P" }, pause: 0.1 },
		{ who: 0, act: { do: "clap", power: 0.7 }, shot: { kind: "wide", hold: 1.4 }, pause: 0.4, score: 0.78 },
		{ who: 1, act: { do: "string", inputs: "run P P K" }, shot: { kind: "tracking", hold: 1.4 }, pause: 0.5 },
		{ who: 0, act: { do: "string", inputs: "P K K" }, other: "guard", pause: 0.3 },
		{
			who: 1,
			act: { do: "grab", finish: "headbutt" },
			shot: { kind: "twoShot", hold: 1.6 },
			pause: 0.2,
			hush: true,
			score: 0,
			finish: "last",
		},
		liesDead(0),

		// 8. Three down to Basalt, and then Vesper, too quick for a big man who's hurt.
		...dropsIn(0, "Vesper", 0.5),
		{ who: 1, act: { do: "string", inputs: "→P P K" }, other: "dodge", shot: { kind: "profile", hold: 1 }, score: 0.7 },
		{ who: 0, act: { do: "string", inputs: "→P P P K" }, pause: 0.1 },
		{ who: 1, act: { do: "string", inputs: "P K P" }, other: "guard", pause: 0.3 },
		{ who: 0, act: { do: "string", inputs: "K K P K" }, pause: 0.1, score: 0.8 },
		{ who: 1, act: { do: "grab", finish: "hurl" }, shot: { kind: "wide", hold: 1.6 }, pause: 0.4 },
		{ who: 0, act: { do: "clap", power: 0.9 }, shot: { kind: "wide", hold: 1.6 }, pause: 0.5 },
		{ who: 1, act: { do: "string", inputs: "→P P P K" }, pause: 0.4, score: 0.9 },
		{ who: 0, act: { do: "wait", seconds: 0.9 }, shot: { kind: "eyes", hold: 0.9 }, hush: true, score: 0 },
		{
			who: 0,
			act: { do: "string", inputs: "K K K" },
			shot: { kind: "profile", hold: 0.8 },
			hush: true,
			finish: "last",
		},
		liesDead(1),

		// 9. Rampart hits like a falling wall, twice.
		...dropsIn(1, "Rampart", 0.45),
		{ who: 1, act: { do: "lift", what: "car" }, shot: { kind: "wide", hold: 3 }, score: 0.72 },
		{
			who: 1,
			act: { do: "string", inputs: "run P P K" },
			shot: { kind: "tracking", hold: 1.4 },
			pause: 0.4,
			score: 0.84,
		},
		{ who: 0, act: { do: "string", inputs: "K P P K" }, pause: 0.3 },
		{ who: 1, act: { do: "string", inputs: "→P K P" }, other: "dodge", shot: { kind: "orbit", hold: 1.4 }, pause: 0.4 },
		{
			who: 0,
			act: { do: "string", inputs: "→P P P P" },
			shot: { kind: "profile", hold: 1 },
			hush: true,
			score: 0,
			finish: "last",
		},
		liesDead(1),
		{ who: 0, act: { do: "wait", seconds: 2.2 }, shot: { kind: "field", hold: 2.6 } },

		// 10. The last to come.
		...dropsIn(1, "Nightjar", 0.5),
		{ who: 0, act: { do: "wait", seconds: 1.2 }, shot: { kind: "closeUp", hold: 1.4 } },
		{ who: 1, act: { do: "string", inputs: "→P P K K" }, shot: { kind: "profile", hold: 1 }, score: 0.74 },
		{ who: 1, act: { do: "string", inputs: "P K P K" }, other: "guard", pause: 0.3 },
		{ who: 0, act: { do: "string", inputs: "K P P K" }, pause: 0.2 },
		{ who: 1, act: { do: "air", inputs: "air P K" }, shot: { kind: "wide", hold: 1 }, pause: 0.4, score: 0.84 },
		{ who: 1, act: { do: "grab", finish: "takedown" }, shot: { kind: "twoShot", hold: 1.4 }, pause: 0.3 },
		{ who: 0, act: { do: "string", inputs: "→P K K" }, other: "guard", pause: 0.6 },
		{
			who: 1,
			act: { do: "string", inputs: "run K K" },
			shot: { kind: "tracking", hold: 1.4 },
			pause: 0.5,
			score: 0.94,
		},
		{ who: 1, act: { do: "walk", to: 9 }, shot: { kind: "orbit", hold: 2 }, pause: 0.4, score: 0.3 },
		{ who: 0, act: { do: "wait", seconds: 1.2 }, shot: { kind: "eyes", hold: 1.2 }, hush: true, score: 0 },
		{ who: 1, act: { do: "wait", seconds: 1 }, shot: { kind: "eyes", hold: 1 }, hush: true },
		// Up again with everything they have left, and one blow they get under.
		{ who: 0, act: { do: "string", inputs: "run P P K" }, shot: { kind: "tracking", hold: 1.6 }, score: 0.95 },
		{ who: 1, act: { do: "string", inputs: "→P P" }, other: "dodge", shot: { kind: "profile", hold: 1 }, score: 1 },
		{ who: 0, act: { do: "string", inputs: "P K P P K" }, pause: 0.1 },
		{
			who: 0,
			act: { do: "string", inputs: "run P P P K" },
			shot: { kind: "tracking", hold: 1.4 },
			pause: 0.4,
			hush: true,
			score: 0,
			finish: "last",
		},

		// The one who's left, and the ten who aren't.
		{ who: 0, act: { do: "wait", seconds: 1.4 }, shot: { kind: "alone", on: 1, hold: 2.2 }, pause: 1, score: 0.1 },
		{ who: 0, act: { do: "wait", seconds: 4.4 }, shot: { kind: "field", hold: 4.6 }, score: 0.3 },
		{ who: 0, act: { do: "wait", seconds: 4 }, shot: { kind: "victor", hold: 5 }, score: 0.5 },
	],
};

export const SCENES: readonly Scene[] = [STREET_JUSTICE, DUST_AND_THUNDER, ASH_AND_GOLD, LAST_ONE_STANDING];

export function sceneById(id: string | null | undefined): Scene | undefined {
	return SCENES.find((s) => s.id === id);
}
