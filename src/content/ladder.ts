import * as maths from "../maths";
import { AI_LEVELS, type AiLevel, type AiStyle, type Difficulty, type Signature } from "./ai";
import { type FighterDef, type HeroLook, heroes, type Smear } from "./fighters";
import { GEAR, type GearName } from "./gear";
import type { CityLight } from "./lights";
import { movedAs, type OwnMotion } from "./motion";

/**
 * The ladder: a run of named opponents, each fighting their own way, from a
 * reckless beginner to a rival who keeps a file on the player. Every one is
 * one of the heroes' bodies (the same moves, build and reach) in colours
 * of their own, with an AI level, a style (see `AiStyle`) and a signature
 * they go for every round (see `Signature`), a way of standing of their own
 * (see `Motion`), and a place in the city, where their first round is fought:
 * theirs on the map, too, till the player has beaten them (see `BLOCK`).
 */

export interface Opponent {
	/** (And what they wear goes by it: see `GEAR`.) */
	id: GearName;
	name: string;
	/** Whose body they fight in: 0 Kestrel's, 1 Basalt's, 2 Vesper's. */
	body: number;
	/** One line on how they fight, and what beats it. */
	line: string;
	/** How they rate, for challenges and records (the level they're nearest). */
	rating: Difficulty;
	level: AiLevel;
	/** Their colours: bright, as the HUD and the menus have them, and as they're drawn (`gritty`: see `HeroLook`). */
	colors: {
		primary: number;
		secondary: number;
		accent: number;
		cape: { color: number; lining: number };
		gritty: { primary: number; secondary: number; accent: number; cape: { color: number; lining: number } };
		/** What smears off a heavy blow of theirs. */
		smear: Smear;
	};
	/** How they carry themselves, where it's not as whoever's body they have. */
	motion: OwnMotion;
	/** Their voice: the pitch of the one that goes with the body, times this (higher comes from a smaller mouth, too). */
	voice: number;
	/** Rounds to win against them (the last of the ladder is best of three). */
	rounds: number;
	/** Where their fight starts (one of `STARTS`): their first round is there, the rest wherever the round falls. */
	corner: number;
	/** The light they're fought in, wherever it is (null: the look's own, an afternoon). */
	light: CityLight | null;
	/** Remembers the player from one fight to the next (see `Profile.rival`). */
	rival?: boolean;
}

const with_ = (base: Difficulty, more: Partial<AiLevel>, style: AiStyle, signature?: Signature): AiLevel => ({
	...AI_LEVELS[base],
	...more,
	style,
	...(signature ? { signature } : {}),
});

export const ROSTER: readonly Opponent[] = [
	{
		id: "tinder",
		name: "Tinder",
		body: 0,
		line: "All gas. Comes straight at you and forgets to block: let them run onto a strike.",
		rating: "easy",
		// (Off a run, every time: backs off to get one, if need be.)
		level: with_(
			"easy",
			{ aggression: 0.8 },
			{ approach: 1.6, string: 1.3, rush: 1.4, guard: 0.4, hover: 0.4, runUp: 2.5, fetch: 0.3 },
			{ options: ["runUp"], every: 3 },
		),
		colors: {
			primary: 0xe0582a,
			secondary: 0x2a1a14,
			accent: 0xffd24a,
			cape: { color: 0xffd24a, lining: 0x9a5a10 },
			gritty: {
				primary: 0x8e4a2c,
				secondary: 0x201612,
				accent: 0xa89048,
				cape: { color: 0x8a7238, lining: 0x3a2a12 },
			},
			smear: { on: 0xff5a1c, back: 0xb3123a, into: 0xffe04a },
		},
		// (Bent toward you with their hands down, and hopping to be off.)
		motion: {
			stance: { lean: 13, hip: 0.89, handL: [0.24, 1.16, 0.36], handR: [-0.26, 1.12, 0.26] },
			bounce: { often: 2.4, high: 0.045 },
			run: { hip: 0.86, lean: 27, sprint: 10, hand: [0.24, 1.05, 0.14], elbow: [0.5, 0, -1] },
		},
		voice: 1.12,
		rounds: 1,
		corner: 1,
		light: "day",
	},
	{
		id: "magpie",
		name: "Magpie",
		body: 0,
		line: "Throws whatever is lying about, and keeps their distance to do it. Close in.",
		rating: "easy",
		// (Looks across the street for the next thing to throw.)
		level: with_(
			"easy",
			{ defend: 0.45, punish: 0.4 },
			{ fetch: 4, back: 1.5, hover: 1.3, approach: 0.7, dash: 0.4 },
			{ options: ["fetch"], every: 5, reach: 22 },
		),
		colors: {
			primary: 0x1e2230,
			secondary: 0xe8e8ee,
			accent: 0x3ac0e0,
			cape: { color: 0x101218, lining: 0x3ac0e0 },
			gritty: {
				primary: 0x1e2028,
				secondary: 0x9a9ca2,
				accent: 0x4a8494,
				cape: { color: 0x14161a, lining: 0x2e5660 },
			},
			smear: { on: 0x2fd0f0, back: 0xe6ebf5, into: 0x6a6cff },
		},
		// (Back on their heels, arms out from their sides: ready to go for something.)
		motion: {
			stance: {
				lean: -4,
				chest: -34,
				handL: [0.38, 1.08, 0.24],
				handR: [-0.42, 1.12, 0.04],
				elbowL: [0.8, -0.3, -0.6],
				elbowR: [-0.8, -0.3, -0.6],
			},
			sway: { often: 0.7, far: 0.045, shoulders: 9 },
			hands: 0.045,
		},
		voice: 0.87,
		rounds: 1,
		corner: 6,
		light: "rain",
	},
	{
		id: "bulwark",
		name: "Bulwark",
		body: 1,
		line: "Hides behind a guard and waits for you to swing. A grab beats a guard.",
		rating: "normal",
		level: with_(
			"normal",
			{ aggression: 0.35, defend: 0.85, parry: 0.8, punish: 0.85 },
			{ guard: 2.4, weave: 0.3, back: 1.3, hover: 1.4, grab: 0.6, dash: 0.4, fetch: 0.3 },
			{ options: ["guard"], every: 3 },
		),
		colors: {
			primary: 0x5a6a3a,
			secondary: 0x2a2e22,
			accent: 0xd8c890,
			cape: { color: 0x2a2e22, lining: 0x5a6a3a },
			gritty: {
				primary: 0x4a5434,
				secondary: 0x22241e,
				accent: 0x9a9070,
				cape: { color: 0x22241e, lining: 0x3a4228 },
			},
			smear: { on: 0x5fb33a, back: 0xd8934a, into: 0xcfe23c },
		},
		// (Up behind their forearms, and hardly a move out of them.)
		motion: {
			stance: { lean: 14, hip: 0.82, handL: [0.2, 1.42, 0.36], handR: [-0.19, 1.39, 0.32] },
			bounce: { often: 0.45, high: 0.008 },
			sway: { often: 0.2, far: 0.025, shoulders: 3 },
		},
		voice: 0.92,
		rounds: 1,
		corner: 2,
		light: null,
	},
	{
		id: "clamp",
		name: "Clamp",
		body: 1,
		line: "Wants hold of you: grabs, pounces, throws you into walls. Strike first.",
		rating: "normal",
		level: with_(
			"normal",
			{ breakGrab: 0.6 },
			{ grab: 2.8, pounce: 3, approach: 1.3, string: 0.7, drive: 2.2, dash: 1.2, fetch: 0.4 },
			{ options: ["grab", "pounce"], every: 5 },
		),
		colors: {
			primary: 0x6a2a6a,
			secondary: 0x1e141e,
			accent: 0xe0e04a,
			cape: { color: 0x1e141e, lining: 0x6a2a6a },
			gritty: {
				primary: 0x4a2a48,
				secondary: 0x1a141a,
				accent: 0x9e9a48,
				cape: { color: 0x1a141a, lining: 0x3e2240 },
			},
			smear: { on: 0xa62fb4, back: 0xd8e02c, into: 0xff5fa2 },
		},
		// (Crouched, arms wide, and never quite where they were.)
		motion: {
			stance: {
				lean: 27,
				hip: 0.76,
				handL: [0.42, 0.98, 0.42],
				handR: [-0.42, 0.95, 0.38],
				footL: [0.31, 0.08, 0.1],
				footR: [-0.32, 0.08, -0.13],
			},
			sway: { often: 0.46, far: 0.075, shoulders: 11 },
			hands: 0.04,
		},
		voice: 1.15,
		rounds: 1,
		corner: 3,
		light: "evening",
	},
	{
		id: "comet",
		name: "Comet",
		body: 0,
		line: "Never stands still: dashes through walls, drops out of the sky, stomps. Block, then punish.",
		rating: "normal",
		level: with_(
			"normal",
			{ reaction: [10, 13], aggression: 0.75, recover: 0.85, defend: 0.7, comboFinish: 0.8 },
			{
				dash: 1.7,
				tear: 3,
				weave: 1.8,
				jumpIn: 2.2,
				stomp: 2.2,
				aerial: 2.2,
				rush: 1.5,
				approach: 1.4,
				hover: 0.6,
				fetch: 0.4,
			},
			{ options: ["tear", "aerial"], every: 5 },
		),
		colors: {
			primary: 0xe8e8f0,
			secondary: 0x2a3a5a,
			accent: 0x4aa0ff,
			cape: { color: 0x4aa0ff, lining: 0x1a3a7a },
			gritty: {
				primary: 0xa0a2a8,
				secondary: 0x22283a,
				accent: 0x4a6e98,
				cape: { color: 0x3a5478, lining: 0x1a2438 },
			},
			smear: { on: 0x3f9bff, back: 0x6a3df0, into: 0xc4ecff },
		},
		// (A runner waiting for the gun: low, one foot back, ready to be off.)
		motion: {
			stance: {
				lean: 21,
				hip: 0.84,
				chest: -34,
				handL: [0.16, 1.08, 0.42],
				handR: [-0.3, 1.02, -0.06],
				elbowR: [-0.6, -0.2, -1],
				footL: [0.11, 0.09, 0.2],
				footR: [-0.12, 0.14, -0.32],
			},
			bounce: { often: 1.5, high: 0.02 },
			stride: 1.04,
			run: { hip: 0.85, lean: 26, sprint: 12, hand: [0.2, 1.05, 0.14], elbow: [0.35, 0, -1] },
		},
		voice: 1.2,
		rounds: 1,
		corner: 7,
		light: "night",
	},
	{
		id: "heron",
		name: "Heron",
		body: 2,
		// (Measured: the blow lands a sixth of a second after the first sign of the dash, so nobody answers it on sight, and
		// punching at nothing as they come stops none. A guard that's up already lets one in eight through, not one in two.)
		line: "Darts in from out of reach, strikes, hops back out. Have your guard up before they come.",
		rating: "tough",
		// (In and out: a dash in from out of reach, hardly ever a walk, and hardly there before they hop back for the next.
		// Something light lying in the way is kicked at them from out there, too: it's that which wants the room, and they
		// go looking for nothing. All that hopping about costs them: as sharp as hard, they win little more than tough.)
		level: with_(
			"hard",
			{ comboFinish: 0.7 },
			{
				dash: 4,
				back: 1.5,
				hover: 1.4,
				approach: 0.3,
				string: 0.9,
				grab: 0.5,
				clap: 0.5,
				aerial: 0.4,
				runUp: 0.3,
				tear: 0.3,
				fetch: 0.3,
			},
			{ options: ["dash", "fetch"], every: 1.5, reach: 0 },
		),
		colors: {
			primary: 0xe0a02c,
			secondary: 0x2c3846,
			accent: 0xf4f1e6,
			cape: { color: 0x5d7186, lining: 0xe0a02c },
			gritty: {
				primary: 0x8e6c2c,
				secondary: 0x20262e,
				accent: 0xaaa690,
				cape: { color: 0x3e4c5a, lining: 0x6a4e20 },
			},
			smear: { on: 0xffbe1e, back: 0x6f8fc8, into: 0xfff0c0 },
		},
		// (A fencer: one hand out at you, the other up behind, in and out on the balls of their feet.)
		motion: {
			stance: {
				hip: 0.9,
				hips: -50,
				chest: -64,
				lean: 7,
				handL: [0.05, 1.27, 0.53],
				handR: [-0.2, 1.6, -0.24],
				elbowL: [0.6, -0.9, 0],
				elbowR: [-0.7, -0.4, -0.6],
				footL: [0.03, 0.11, 0.3],
				footR: [-0.08, 0.1, -0.25],
			},
			bounce: { often: 2.1, high: 0.026 },
			sway: { often: 0.85, far: 0.055, shoulders: 4 },
			run: { hip: 0.86, lean: 17, sprint: 14, hand: [0.24, 1, 0.06], elbow: [0.45, 0, -1] },
		},
		voice: 0.553,
		rounds: 1,
		corner: 8,
		light: "day",
	},
	{
		id: "rampart",
		name: "Rampart",
		body: 1,
		line: "Hits like a falling wall, and knows where the walls are. Don't stand with your back to one.",
		rating: "hard",
		// (Gathering blows as heavy as these costs them, since there's so long to see each coming: with one always due every
		// three seconds, as sharp as hard, they won half their rounds. So they're as sharp as they come, and that's what makes
		// it hard.)
		level: with_(
			"savage",
			{ parry: 0.45 },
			{ charge: 1.4, clap: 1.4, rush: 1.6, string: 1.3, hover: 0.7, fetch: 0.4 },
			{ options: ["charge", "clap"], every: 5 },
		),
		colors: {
			primary: 0x8a8a80,
			secondary: 0x2a2a28,
			accent: 0xff4a3a,
			cape: { color: 0x2a2a28, lining: 0xff4a3a },
			gritty: {
				primary: 0x6a6a62,
				secondary: 0x222220,
				accent: 0x9a3a30,
				cape: { color: 0x222220, lining: 0x5a2420 },
			},
			smear: { on: 0xff3350, back: 0x7f95ad, into: 0xffa6b4 },
		},
		// (One fist kept back, loaded.)
		motion: {
			stance: {
				lean: 14,
				hips: -14,
				chest: -36,
				handL: [0.24, 1.18, 0.5],
				handR: [-0.42, 1.12, -0.04],
				elbowR: [-0.8, -0.3, -0.8],
			},
			breath: { often: 0.3, high: 0.024 },
		},
		voice: 0.84,
		rounds: 1,
		corner: 5,
		light: "nightRain",
	},
	{
		id: "nightjar",
		name: "Nightjar",
		body: 0,
		line: "Watches. Remembers. Keeps a file on you from every fight, and leans on what's in it.",
		rating: "hard",
		level: with_(
			"hard",
			{
				reaction: [6, 8],
				defend: 0.92,
				parry: 0.7,
				turn: 0.8,
				recover: 0.95,
				punish: 0.95,
				breakGrab: 0.8,
				whim: 0.15,
				learn: 0.16,
				duck: 0.6,
			},
			{ hover: 1.2, guard: 1.1, weave: 1.6, fetch: 0.5 },
			{ options: ["weave"], every: 6 },
		),
		colors: {
			primary: 0x2a2236,
			secondary: 0x0e0c12,
			accent: 0xb07aff,
			cape: { color: 0x0e0c12, lining: 0xb07aff },
			gritty: {
				primary: 0x26222e,
				secondary: 0x0e0c10,
				accent: 0x7a5aa0,
				cape: { color: 0x0e0c10, lining: 0x4a3666 },
			},
			smear: { on: 0x7a5cff, back: 0x2fe0a8, into: 0xc9b4ff },
		},
		// (Perfectly still, hands open and low, all of it in how they look at you.)
		motion: {
			stance: {
				hip: 0.94,
				hips: -24,
				chest: -38,
				lean: 1,
				handL: [0.22, 1.02, 0.34],
				handR: [-0.24, 1.06, 0.16],
				elbowL: [0.7, -0.5, -0.6],
				elbowR: [-0.8, -0.5, -0.5],
				footL: [0.08, 0.08, 0.2],
				footR: [-0.11, 0.08, -0.2],
			},
			bounce: { often: 0.4, high: 0.004 },
			sway: { often: 0.18, far: 0.014, shoulders: 2 },
			breath: { often: 0.2, high: 0.005 },
			hands: 0.01,
			stride: 1.06,
			arms: 0.7,
		},
		voice: 1.3,
		rounds: 2,
		corner: 4,
		light: "night",
		rival: true,
	},
];

export function opponentById(id: string): Opponent | undefined {
	return ROSTER.find((o) => o.id === id);
}

/** The rival (the ladder's last opponent). */
export const RIVAL = ROSTER.find((o) => o.rival) as Opponent;

/** One of a level's numbers (the first of two, where it's between them), and which way it goes from easy to hard. */
const numberOf = (level: Readonly<AiLevel>, what: keyof AiLevel): number => {
	const n = level[what];
	return Number(Array.isArray(n) ? n[0] : n);
};
const better = (what: keyof AiLevel): number =>
	Math.sign(numberOf(AI_LEVELS.hard, what) - numberOf(AI_LEVELS.easy, what));

/**
 * The same opponent on a harder level: fighting their own way, as good at everything as that level says, and at
 * whatever they're better at than their own as good as ever. (What they're worse at than their own has it is their way,
 * too: how little the one behind a guard comes out from it.)
 */
export function raised(o: Opponent, rating: Difficulty): Opponent {
	const [was, now] = [AI_LEVELS[o.rating], AI_LEVELS[rating]];
	const level: AiLevel = { ...o.level };
	for (const what of Object.keys(now) as (keyof AiLevel)[]) {
		const own = numberOf(o.level, what);
		const theirWay = better(what) * (own - numberOf(was, what)) < 0;
		const asGood = better(what) * (own - numberOf(now, what)) >= 0;
		if (!theirWay && !asGood) Object.assign(level, { [what]: now[what] });
	}
	return { ...o, rating, level };
}

/** The fighter an opponent is: a hero's body and build, under their own name and colours, with a voice of their own. */
export function opponentDef(o: Opponent): FighterDef {
	const base = heroes()[o.body] as FighterDef;
	const c = o.colors;
	const gear = GEAR[o.id];
	const look: HeroLook = {
		...base.look,
		motion: movedAs(base.look.motion, o.motion),
		primary: c.primary,
		secondary: c.secondary,
		accent: c.accent,
		cape: gear.cape ? { ...gear.cape, color: c.cape.color, lining: c.cape.lining } : undefined,
		gear,
		gritty: base.look.gritty ? { ...base.look.gritty, ...c.gritty } : undefined,
		smear: c.smear,
	};
	const voice = {
		...base.voice,
		pitch: base.voice.pitch * o.voice,
		mouth: base.voice.mouth * maths.pow(o.voice, -0.3),
	};
	return { ...base, name: o.name, look, voice };
}
