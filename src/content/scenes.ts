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
	| "feet";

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
];

export interface Shot {
	kind: ShotKind;
	/** Who it's on (the beat's own fighter if left out). */
	on?: 0 | 1;
	/** Seconds it is held before the automatic director may cut away (default `MOVIE.hold`). */
	hold?: number;
}

/** A way to finish a grab (see `Hands.grab`). */
export type Finish = "throw" | "takedown" | "hurl" | "superHurl" | "headbutt" | "knees" | "drive";

/** What a fighter does in a beat. Strings are named by their inputs, as in the move list ("→P P K", "air P K"). */
export type Act =
	/** Stand ready, facing them. */
	| { do: "wait"; seconds: number }
	/** Walk until this far from them (in or out). */
	| { do: "walk"; to: number }
	/** Walk round them, this way (1: anticlockwise seen from above), for so long. */
	| { do: "circle"; seconds: number; way?: 1 | -1 }
	/** A string on the ground (stepping in first), off a sprint ("run P P"), or beside them lying down ("floor P"). */
	| { do: "string"; inputs: string }
	/** A hop in with an air string (and a springboard off them into another, or an air grab). */
	| { do: "air"; inputs: string; spring?: string | "grab" }
	/** Up, and a swoop out of a glide. */
	| { do: "glide" }
	/** Up the nearest building's wall and a kick off it at them (an air string if there's no wall near). */
	| { do: "wall" }
	/** A knee dropped on them from a hop, while they lie there. */
	| { do: "drop" }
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
	/** A thunderclap, held for this share of its full power. */
	| { do: "clap"; power: number }
	/** Pick up the nearest thing that can be thrown, and throw it at them. */
	| { do: "lift" };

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
	 * knocks out against the wall at the end of its flight.
	 */
	finish?: boolean;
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
	 * that cuts in on what matters; "duel" gives every blow its moment (a cut in close, a frame
	 * of flash, a hit-stop) and a film's sound (see `SoundStyle` in `src/audio/movieSound.ts`).
	 */
	style?: "action" | "duel";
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
	longest: 240,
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
		{ who: 1, act: { do: "string", inputs: "→P P P P" }, shot: { kind: "lowAngle", on: 1, hold: 2 }, pause: 0.5 },
		{ who: 0, act: { do: "air", inputs: "air P K" }, shot: { kind: "orbit", hold: 2 }, pause: 0.4 },
		{ who: 1, act: { do: "grab", finish: "drive" }, shot: { kind: "tracking", hold: 2.2 }, pause: 0.4 },
		{ who: 1, act: { do: "pounce" }, shot: { kind: "lowAngle", on: 0, hold: 1.8 }, pause: 0.3 },
		{ who: 0, act: { do: "tear" }, shot: { kind: "wide", hold: 1.6 }, pause: 0.8 },
		{ who: 1, act: { do: "clap", power: 1 }, shot: { kind: "dutch", hold: 2.4 }, pause: 0.5 },
		{ who: 0, act: { do: "glide" }, shot: { kind: "wide", hold: 2.5 }, pause: 0.6 },
		{ who: 1, act: { do: "walk", to: 8 }, pause: 0.4 },
		{ who: 1, act: { do: "string", inputs: "run P P P" }, shot: { kind: "tracking", on: 1, hold: 2.5 } },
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
		{ who: 0, act: { do: "string", inputs: "P K P K P" }, pause: 0.3 },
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

export const SCENES: readonly Scene[] = [STREET_JUSTICE, DUST_AND_THUNDER];

export function sceneById(id: string | null | undefined): Scene | undefined {
	return SCENES.find((s) => s.id === id);
}
