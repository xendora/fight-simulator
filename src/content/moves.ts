import { DAMAGE } from "./damage";
import type { Moveset } from "./fighters";

/**
 * Every attack as data. Frame counts are simulation ticks (60 a second).
 * Positions are metres in the attacker's frame, for a standard 1.8 m body:
 * x = toward the attacker's left, y = up from the feet, z = forward.
 */

export type MoveId =
	| "jab"
	| "cross"
	| "hook"
	| "uppercut"
	| "frontKick"
	| "roundhouse"
	| "sweep"
	| "tigerPalm"
	| "whirlwindKick"
	| "risingDragon"
	| "airPunch"
	| "flyingKick"
	| "rushElbow"
	| "mantisFlurry"
	| "craneKick"
	| "sideKick"
	| "spinBackfist"
	| "hammerFist"
	| "lowKick"
	| "axeKick"
	| "dragonTail"
	| "spinHookKick"
	| "meteorFist"
	| "batteringRam"
	| "cometKnee"
	| "ramsHead"
	| "turningElbow"
	| "risingKnee"
	| "anvilElbow"
	| "avalanche"
	| "stoneBrow"
	| "twinComet"
	| "scissorKnee"
	| "nightfall"
	| "longShadow"
	| "talon"
	| "osprey"
	| "windhover"
	| "keystone"
	| "bedrock"
	| "headstone"
	| "lunge"
	| "riposte"
	| "longKick"
	| "skywardElbow"
	| "stoop"
	| "ricochet"
	| "millstone"
	| "gavel"
	| "pestle"
	| "hailfall";

export type AttackButton = "Punch" | "Kick";
export type V3 = readonly [number, number, number];

/**
 * The part of the body a strike lands with. Only the views read it (where the
 * strike is drawn touching, what glows and trails, how it sounds): to the
 * simulation a strike is its hitbox, whatever hits.
 */
export type StrikePart = "fist" | "foot" | "elbow" | "knee" | "head" | "shoulder";

/** Whether a part is swung like a kick (sounds, score) or like a punch. */
export const KICKING_PARTS: ReadonlySet<StrikePart> = new Set(["foot", "knee"]);

export interface Hitbox {
	/** Centre on the first active frame. */
	at: V3;
	/** Centre on the last active frame, if the strike sweeps. */
	to?: V3;
	radius: number;
}

/** What a press of a button in the middle of a string leads to. */
export interface Follow {
	button: AttackButton;
	to: MoveId;
}

export interface MoveDef {
	id: MoveId;
	name: string;
	/** Named kung fu technique, announced when it starts. */
	technique?: string;
	/** What lands: a fist, a foot, an elbow, a knee, the head or a shoulder. */
	part: StrikePart;
	/**
	 * A hero's own: only a fighter with this set of moves has it (see `FighterDef.moveset`), where another would throw
	 * one of theirs, or one of everybody's, or nothing (see `startersOf`, `followsOf`).
	 */
	only?: Moveset;
	/** Performed in the air; ends early on landing. */
	air?: boolean;
	startup: number;
	active: number;
	recovery: number;
	/** In units of X (see damage.ts); a jab is 1. Blocked, a share of it still gets through. */
	damage: number;
	/** What a combo it opens pays, where that isn't the usual (see `comboPays`). */
	opens?: "light" | "risky";
	hitstun: number;
	blockstun: number;
	/**
	 * Frames both fighters freeze on contact. Next to none for an ordinary blow, so an exchange of them
	 * flows; a hold for a heavy one, so the two are told apart at a glance (`LIGHT_STOP`).
	 */
	hitStop: number;
	/** Knockback on the victim: [forward, up] in m/s, before their weight. */
	knockback: readonly [number, number];
	/** Sends the victim flying (they land in a knockdown). */
	launch?: boolean;
	/** Knocks the victim off their feet. */
	knockdown?: boolean;
	hitbox: Hitbox;
	/** Forward speed of the attacker (m/s) over a frame range. */
	lunge?: { speed: number; from: number; to: number };
	/** Upward speed of the attacker (m/s) set over a frame range, and how fast it carries them away backward, if it does. */
	rise?: { speed: number; from: number; to: number; back?: number };
	/**
	 * Diving air attack: velocity locked from this frame until landing. With
	 * aim, the dive points at the opponent when it starts (at the same speed,
	 * between shallow and steep), so it connects from anywhere in front; it
	 * doesn't steer after that, so a dodge still beats it. With onlyBelow it
	 * only dives at someone clearly below; otherwise the strike stays put.
	 */
	dive?: {
		forward: number;
		down: number;
		from: number;
		aim?: boolean;
		onlyBelow?: boolean;
		/**
		 * The steepest and shallowest it aims, degrees below the horizontal (negative: above). Without
		 * them a dive only aims down at someone below; with them it can go level, or up at someone above.
		 */
		angles?: readonly [number, number];
	};
	/** Turns to face the opponent over its wind-up (at most `turn` radians a frame): off a wall, they're behind. */
	turnToFoe?: number;
	/**
	 * Only for someone lying knocked down (and not punished there yet: see `floorPunished`); it passes
	 * over anyone standing. It keeps them down.
	 */
	downed?: boolean;
	/** Hits harder for the height it was started from above where it lands: `per` units of X a metre, at most `most`. */
	fall?: { per: number; most: number };
	/**
	 * Follow-ups: pressing this button inside the cancel window starts the next move. (Where a button leads to a hero's
	 * own and to one of everybody's, that hero throws theirs: ask `followsOf`.)
	 */
	cancels?: readonly Follow[];
	/** First frame a follow-up can start (default: first active frame). */
	cancelFrom?: number;
	/** After connecting, jump can cancel the recovery (to chase a launched opponent). */
	jumpCancel?: boolean;
	/** Frames of recovery after an air move lands. */
	landing?: number;
	/** Strikes that land several times: how many, and how many frames apart. */
	hits?: number;
	hitEvery?: number;
	/** Drives an airborne victim straight down (knockback up is negative). */
	spike?: boolean;
	/** Drives them into the ground too hard to roll out of (see RECOVER): they're down until they spring up. */
	pins?: boolean;
}

/** A strike that freezes no longer than this is a light one: it snaps out and straight back. */
export const LIGHT_STOP = 3;

const m = (def: MoveDef) => def;

export const MOVES: Readonly<Record<MoveId, MoveDef>> = {
	// Fists: jab → cross → hook → uppercut.
	jab: m({
		id: "jab",
		part: "fist",
		name: "Jab",
		startup: 5,
		active: 3,
		recovery: 9,
		damage: 1,
		opens: "light",
		hitstun: 20,
		blockstun: 10,
		hitStop: 1,
		knockback: [2, 0],
		hitbox: { at: [0.12, 1.45, 0.72], radius: 0.24 },
		lunge: { speed: 2.5, from: 0, to: 6 },
		cancels: [
			{ button: "Punch", to: "cross" },
			{ button: "Kick", to: "lowKick" },
		],
	}),
	cross: m({
		id: "cross",
		part: "fist",
		name: "Cross",
		startup: 7,
		active: 3,
		recovery: 12,
		damage: 1.25,
		hitstun: 23,
		blockstun: 12,
		hitStop: 1,
		knockback: [3, 0],
		hitbox: { at: [-0.05, 1.45, 0.78], radius: 0.26 },
		lunge: { speed: 3, from: 0, to: 8 },
		cancels: [
			{ button: "Punch", to: "hook" },
			{ button: "Kick", to: "tigerPalm" },
		],
	}),
	hook: m({
		id: "hook",
		part: "fist",
		name: "Hook",
		startup: 8,
		active: 3,
		recovery: 14,
		damage: 1.5,
		hitstun: 24,
		blockstun: 13,
		hitStop: 3,
		knockback: [3.5, 0],
		hitbox: { at: [0.45, 1.5, 0.5], to: [0, 1.5, 0.68], radius: 0.3 },
		lunge: { speed: 2.5, from: 0, to: 9 },
		cancels: [
			{ button: "Punch", to: "uppercut" },
			{ button: "Kick", to: "craneKick" },
			{ button: "Kick", to: "headstone" },
			{ button: "Kick", to: "axeKick" },
		],
	}),
	uppercut: m({
		id: "uppercut",
		part: "fist",
		name: "Uppercut",
		startup: 9,
		active: 4,
		recovery: 20,
		damage: 1.75,
		hitstun: 24,
		blockstun: 15,
		hitStop: 9,
		knockback: [2, 11],
		launch: true,
		hitbox: { at: [-0.05, 1.15, 0.6], to: [-0.05, 1.9, 0.5], radius: 0.32 },
		lunge: { speed: 2, from: 0, to: 9 },
		jumpCancel: true,
	}),

	// Legs.
	frontKick: m({
		id: "frontKick",
		part: "foot",
		name: "Front kick",
		startup: 8,
		active: 3,
		recovery: 14,
		damage: 1.25,
		hitstun: 22,
		blockstun: 13,
		hitStop: 2,
		knockback: [6, 0],
		hitbox: { at: [0.1, 0.95, 0.88], radius: 0.3 },
		lunge: { speed: 2, from: 0, to: 8 },
		cancels: [
			{ button: "Kick", to: "roundhouse" },
			{ button: "Punch", to: "stoneBrow" },
		],
	}),
	roundhouse: m({
		id: "roundhouse",
		part: "foot",
		name: "Roundhouse",
		startup: 10,
		active: 4,
		recovery: 18,
		damage: 1.75,
		hitstun: 25,
		blockstun: 15,
		hitStop: 5,
		knockback: [6, 0],
		hitbox: { at: [-0.55, 1.35, 0.45], to: [0.05, 1.4, 0.85], radius: 0.34 },
		lunge: { speed: 2.5, from: 2, to: 10 },
		cancels: [
			{ button: "Punch", to: "risingDragon" },
			{ button: "Punch", to: "turningElbow" },
			{ button: "Punch", to: "spinBackfist" },
			{ button: "Kick", to: "spinHookKick" },
		],
	}),
	// (Vesper's, and so is what follows it: her legs are the longest there are.)
	sweep: m({
		id: "sweep",
		part: "foot",
		name: "Sweep",
		only: "vesper",
		startup: 10,
		active: 4,
		recovery: 20,
		damage: 1.5,
		opens: "risky",
		hitstun: 20,
		blockstun: 14,
		hitStop: 7,
		knockback: [2, 5],
		knockdown: true,
		hitbox: { at: [-0.7, 0.2, 0.45], to: [0.2, 0.2, 0.95], radius: 0.34 },
		cancels: [{ button: "Kick", to: "dragonTail" }],
	}),

	// Kung fu: chains that turn into named techniques.
	tigerPalm: m({
		id: "tigerPalm",
		part: "fist",
		name: "Tiger Palm",
		technique: "Tiger Palm",
		startup: 11,
		active: 4,
		recovery: 16,
		damage: 2,
		hitstun: 26,
		blockstun: 16,
		hitStop: 9,
		knockback: [7, 0],
		hitbox: { at: [0, 1.3, 0.82], radius: 0.32 },
		lunge: { speed: 5, from: 4, to: 12 },
		cancels: [
			{ button: "Kick", to: "whirlwindKick" },
			{ button: "Punch", to: "turningElbow" },
		],
	}),
	whirlwindKick: m({
		id: "whirlwindKick",
		part: "foot",
		name: "Whirlwind Kick",
		technique: "Whirlwind Kick",
		startup: 12,
		active: 5,
		recovery: 24,
		damage: 2.5,
		hitstun: 30,
		blockstun: 18,
		hitStop: 12,
		knockback: [16, 5],
		launch: true,
		hitbox: { at: [-0.6, 1.45, 0.4], to: [0.1, 1.45, 0.9], radius: 0.38 },
		lunge: { speed: 3, from: 4, to: 14 },
	}),
	risingDragon: m({
		id: "risingDragon",
		part: "fist",
		name: "Rising Dragon",
		technique: "Rising Dragon",
		only: "kestrel",
		startup: 8,
		active: 8,
		recovery: 26,
		damage: 2.25,
		hitstun: 28,
		blockstun: 16,
		hitStop: 10,
		knockback: [2, 13],
		launch: true,
		hitbox: { at: [-0.05, 1.4, 0.55], to: [-0.05, 2.6, 0.45], radius: 0.36 },
		rise: { speed: 9, from: 8, to: 14 },
		// Dashes in before rising, so it reaches someone a roundhouse knocked back.
		lunge: { speed: 6, from: 0, to: 9 },
	}),

	// Air.
	airPunch: m({
		id: "airPunch",
		part: "fist",
		name: "Air punch",
		air: true,
		startup: 6,
		active: 6,
		recovery: 12,
		damage: 1.25,
		hitstun: 24,
		blockstun: 12,
		hitStop: 2,
		knockback: [4, 2],
		// Sweeps from straight ahead down to the feet: hits someone level with you or below a jump.
		hitbox: { at: [-0.05, 1.1, 0.75], to: [-0.05, 0.1, 0.62], radius: 0.36 },
		// From high in a jump it swoops down onto them; level with them (a juggle) it just punches.
		dive: { forward: 9, down: 12, from: 2, aim: true, onlyBelow: true },
		cancels: [
			{ button: "Kick", to: "flyingKick" },
			{ button: "Punch", to: "meteorFist" },
		],
		landing: 5,
	}),
	flyingKick: m({
		id: "flyingKick",
		part: "foot",
		name: "Flying kick",
		air: true,
		startup: 7,
		active: 16,
		recovery: 10,
		damage: 2,
		hitstun: 24,
		blockstun: 16,
		hitStop: 9,
		knockback: [7, 4],
		knockdown: true,
		hitbox: { at: [0.1, 0.45, 0.8], radius: 0.36 },
		dive: { forward: 14, down: 10, from: 7, aim: true },
		landing: 10,
	}),
	// Directional starters and their follow-ups.
	rushElbow: m({
		id: "rushElbow",
		part: "elbow",
		name: "Elbow Rush",
		only: "basalt",
		startup: 11,
		active: 4,
		recovery: 20,
		damage: 1.5,
		hitstun: 24,
		blockstun: 14,
		// (Heavy enough that a light blow doesn't stop him on the way in: see ARMOUR.)
		hitStop: 5,
		knockback: [4, 0],
		hitbox: { at: [0.08, 1.35, 0.58], radius: 0.32 },
		lunge: { speed: 8.5, from: 0, to: 14 },
		cancels: [
			{ button: "Punch", to: "keystone" },
			{ button: "Kick", to: "bedrock" },
		],
	}),
	mantisFlurry: m({
		id: "mantisFlurry",
		part: "fist",
		name: "Mantis Flurry",
		technique: "Mantis Flurry",
		only: "kestrel",
		startup: 6,
		active: 18,
		recovery: 14,
		damage: 0.4,
		hitstun: 16,
		blockstun: 8,
		hitStop: 1,
		knockback: [1.2, 0],
		hits: 5,
		hitEvery: 4,
		hitbox: { at: [0.1, 1.42, 0.7], to: [-0.06, 1.36, 0.72], radius: 0.3 },
		lunge: { speed: 2, from: 0, to: 24 },
		cancels: [
			{ button: "Kick", to: "risingKnee" },
			{ button: "Punch", to: "uppercut" },
		],
	}),
	craneKick: m({
		id: "craneKick",
		part: "foot",
		name: "Crane Kick",
		technique: "Crane Kick",
		only: "kestrel",
		startup: 10,
		active: 5,
		recovery: 22,
		damage: 2,
		hitstun: 24,
		blockstun: 15,
		hitStop: 10,
		knockback: [4, 11],
		launch: true,
		hitbox: { at: [0.06, 1.1, 0.78], to: [0.06, 1.7, 0.7], radius: 0.34 },
		rise: { speed: 6, from: 6, to: 12 },
		jumpCancel: true,
	}),
	sideKick: m({
		id: "sideKick",
		part: "foot",
		name: "Side Kick",
		only: "vesper",
		startup: 12,
		active: 4,
		recovery: 18,
		damage: 1.75,
		opens: "risky",
		hitstun: 24,
		blockstun: 16,
		hitStop: 9,
		// Hard enough to take them off their feet and send them flying (through a wall, if one's there).
		knockback: [13, 3],
		launch: true,
		hitbox: { at: [0, 1.05, 1.12], radius: 0.34 },
		lunge: { speed: 3, from: 4, to: 13 },
	}),
	spinBackfist: m({
		id: "spinBackfist",
		part: "fist",
		name: "Spinning Backfist",
		startup: 8,
		active: 3,
		recovery: 14,
		damage: 1.5,
		hitstun: 23,
		blockstun: 12,
		hitStop: 2,
		knockback: [3.5, 0],
		hitbox: { at: [-0.4, 1.5, 0.5], to: [0.02, 1.5, 0.74], radius: 0.3 },
		lunge: { speed: 3.5, from: 0, to: 9 },
		cancels: [
			{ button: "Punch", to: "hammerFist" },
			{ button: "Kick", to: "risingKnee" },
			{ button: "Kick", to: "headstone" },
			{ button: "Kick", to: "nightfall" },
		],
	}),
	hammerFist: m({
		id: "hammerFist",
		part: "fist",
		name: "Hammer Fist",
		technique: "Hammer Fist",
		startup: 13,
		active: 4,
		recovery: 22,
		damage: 2,
		hitstun: 26,
		blockstun: 18,
		hitStop: 11,
		knockback: [2, 3],
		knockdown: true,
		pins: true,
		hitbox: { at: [0, 1.9, 0.6], to: [0, 0.95, 0.7], radius: 0.36 },
		lunge: { speed: 3, from: 4, to: 13 },
	}),
	lowKick: m({
		id: "lowKick",
		part: "foot",
		name: "Low Kick",
		startup: 7,
		active: 3,
		recovery: 12,
		damage: 1,
		hitstun: 21,
		blockstun: 11,
		hitStop: 1,
		knockback: [2, 0],
		hitbox: { at: [0.06, 0.45, 0.86], radius: 0.28 },
		cancels: [
			{ button: "Kick", to: "craneKick" },
			{ button: "Kick", to: "bedrock" },
			{ button: "Kick", to: "axeKick" },
			{ button: "Punch", to: "cross" },
		],
	}),
	axeKick: m({
		id: "axeKick",
		part: "foot",
		name: "Falling Axe",
		technique: "Falling Axe",
		only: "vesper",
		startup: 14,
		active: 5,
		recovery: 22,
		damage: 2,
		hitstun: 26,
		blockstun: 18,
		hitStop: 11,
		knockback: [2, 3],
		knockdown: true,
		pins: true,
		hitbox: { at: [0.06, 2.0, 0.72], to: [0.06, 0.75, 0.86], radius: 0.34 },
		lunge: { speed: 2, from: 2, to: 12 },
	}),
	dragonTail: m({
		id: "dragonTail",
		part: "foot",
		name: "Dragon Tail",
		technique: "Dragon Tail",
		only: "vesper",
		startup: 9,
		active: 5,
		recovery: 22,
		damage: 1.75,
		hitstun: 24,
		blockstun: 15,
		hitStop: 10,
		knockback: [3, 12],
		launch: true,
		hitbox: { at: [-0.5, 0.35, 0.6], to: [0.1, 1.2, 0.8], radius: 0.42 },
		lunge: { speed: 3, from: 0, to: 9 },
	}),
	spinHookKick: m({
		id: "spinHookKick",
		part: "foot",
		name: "Tornado Kick",
		technique: "Tornado Kick",
		startup: 12,
		active: 5,
		recovery: 24,
		damage: 2.25,
		hitstun: 28,
		blockstun: 17,
		hitStop: 11,
		knockback: [15, 5],
		launch: true,
		hitbox: { at: [-0.6, 1.5, 0.4], to: [0.12, 1.5, 0.88], radius: 0.38 },
		lunge: { speed: 3.5, from: 2, to: 14 },
	}),
	meteorFist: m({
		id: "meteorFist",
		part: "fist",
		name: "Meteor Fist",
		technique: "Meteor Fist",
		air: true,
		startup: 8,
		active: 10,
		recovery: 12,
		damage: 1.75,
		hitstun: 24,
		blockstun: 15,
		hitStop: 10,
		knockback: [3, -12],
		knockdown: true,
		pins: true,
		spike: true,
		hitbox: { at: [0, 0.7, 0.72], radius: 0.4 },
		dive: { forward: 4, down: 12, from: 8, aim: true },
		landing: 10,
	}),
	// Off a run: Punch or Kick while sprinting (see SPRINT), in place of the rushing starters.
	batteringRam: m({
		id: "batteringRam",
		name: "Battering Ram",
		technique: "Battering Ram",
		part: "shoulder",
		startup: 8,
		active: 8,
		recovery: 20,
		damage: 1.75,
		hitstun: 22,
		blockstun: 16,
		hitStop: 9,
		// A shove, not a launch: they reel back with the runner still on them.
		knockback: [9, 2],
		hitbox: { at: [0, 1.22, 0.55], radius: 0.36 },
		// Still running: the shoulder carries on at a sprint through its whole active time.
		lunge: { speed: 12, from: 0, to: 16 },
		cancels: [
			{ button: "Punch", to: "mantisFlurry" },
			{ button: "Punch", to: "ramsHead" },
			{ button: "Punch", to: "riposte" },
			{ button: "Kick", to: "longShadow" },
		],
	}),
	cometKnee: m({
		id: "cometKnee",
		name: "Comet Knee",
		technique: "Comet Knee",
		part: "knee",
		startup: 9,
		active: 5,
		recovery: 22,
		damage: 2,
		hitstun: 24,
		blockstun: 15,
		hitStop: 10,
		knockback: [3, 11],
		launch: true,
		hitbox: { at: [0.08, 1.0, 0.6], to: [0.08, 1.5, 0.55], radius: 0.34 },
		lunge: { speed: 9, from: 0, to: 9 },
		rise: { speed: 7, from: 7, to: 12 },
		jumpCancel: true,
		cancels: [{ button: "Kick", to: "twinComet" }],
	}),

	// Close in: the head, the elbows and the knees.
	ramsHead: m({
		id: "ramsHead",
		name: "Ram's Head",
		technique: "Ram's Head",
		part: "head",
		only: "basalt",
		startup: 9,
		active: 3,
		recovery: 18,
		damage: 1.75,
		// The longest stagger that doesn't knock them down: they reel where they stand, still in reach.
		// (It drives in after them: a body Battering Ram shoved is still going.)
		hitstun: 30,
		blockstun: 10,
		hitStop: 10,
		knockback: [1.5, 0],
		hitbox: { at: [0, 1.48, 0.5], radius: 0.3 },
		lunge: { speed: 8, from: 0, to: 9 },
		// On the other button: the hardest blows there are don't come to someone who only ever presses the one.
		cancels: [{ button: "Kick", to: "avalanche" }],
	}),
	turningElbow: m({
		id: "turningElbow",
		name: "Turning Elbow",
		technique: "Turning Elbow",
		part: "elbow",
		only: "basalt",
		startup: 13,
		active: 4,
		recovery: 16,
		damage: 1.5,
		hitstun: 24,
		// Blocked, it leaves the blocker stuck longer than the elbow takes to come back: safe on a guard.
		blockstun: 22,
		hitStop: 10,
		knockback: [5, 3],
		knockdown: true,
		hitbox: { at: [-0.3, 1.42, 0.4], to: [0, 1.42, 0.6], radius: 0.32 },
		lunge: { speed: 5, from: 1, to: 12 },
	}),
	risingKnee: m({
		id: "risingKnee",
		name: "Rising Knee",
		technique: "Rising Knee",
		part: "knee",
		only: "kestrel",
		startup: 8,
		active: 4,
		recovery: 18,
		damage: 1.75,
		hitstun: 22,
		blockstun: 14,
		hitStop: 9,
		knockback: [2, 10],
		launch: true,
		hitbox: { at: [0.08, 0.95, 0.55], to: [0.08, 1.35, 0.5], radius: 0.32 },
		lunge: { speed: 3, from: 0, to: 8 },
		jumpCancel: true,
		cancels: [{ button: "Kick", to: "scissorKnee" }],
	}),
	anvilElbow: m({
		id: "anvilElbow",
		name: "Anvil Elbow",
		technique: "Anvil Elbow",
		part: "elbow",
		only: "basalt",
		startup: 10,
		active: 6,
		recovery: 26,
		damage: 2,
		hitstun: 26,
		blockstun: 18,
		hitStop: 11,
		// Dropped onto someone whose knee has just gone from under them: straight down into the floor.
		knockback: [1, -10],
		knockdown: true,
		pins: true,
		spike: true,
		hitbox: { at: [-0.04, 1.48, 0.5], to: [0.06, 0.52, 0.76], radius: 0.38 },
		lunge: { speed: 3, from: 0, to: 10 },
	}),

	// Each hero's own way in: what they throw with the stick at the opponent, and away from them.
	// Kestrel's: off one foot, the right fist driven straight down the middle with the leg kicked out behind. The
	// quickest way in there is, and not much in it.
	talon: m({
		id: "talon",
		name: "Talon",
		technique: "Talon",
		part: "fist",
		only: "kestrel",
		startup: 7,
		active: 3,
		recovery: 13,
		damage: 1.25,
		hitstun: 23,
		blockstun: 13,
		hitStop: 2,
		knockback: [3.5, 0],
		hitbox: { at: [-0.02, 1.42, 0.82], radius: 0.28 },
		lunge: { speed: 11, from: 0, to: 9 },
		cancels: [
			{ button: "Punch", to: "mantisFlurry" },
			{ button: "Kick", to: "craneKick" },
		],
	}),
	// Off both feet, laid out flat in the air, and both heels into them.
	osprey: m({
		id: "osprey",
		name: "Osprey",
		technique: "Osprey",
		part: "foot",
		only: "kestrel",
		startup: 12,
		active: 4,
		recovery: 22,
		damage: 2,
		opens: "risky",
		hitstun: 24,
		blockstun: 16,
		hitStop: 10,
		knockback: [14, 4],
		launch: true,
		hitbox: { at: [0.08, 1.12, 0.98], radius: 0.36 },
		lunge: { speed: 7, from: 2, to: 13 },
	}),
	// Over backwards, a foot taking them under the chin on the way: it carries him back out of reach.
	windhover: m({
		id: "windhover",
		name: "Windhover",
		technique: "Windhover",
		part: "foot",
		only: "kestrel",
		startup: 9,
		active: 5,
		recovery: 24,
		damage: 1.5,
		opens: "risky",
		hitstun: 24,
		blockstun: 14,
		hitStop: 9,
		knockback: [2, 13],
		launch: true,
		hitbox: { at: [-0.06, 1.0, 0.78], to: [-0.06, 1.8, 0.62], radius: 0.36 },
		lunge: { speed: 3, from: 0, to: 7 },
		rise: { speed: 6.5, from: 8, to: 12, back: 3 },
		// (And once he's over the top of it, straight back at them, up where it has sent them.)
		cancelFrom: 20,
		cancels: [{ button: "Kick", to: "ricochet" }],
	}),
	// Basalt's: a hook dug in under the ribs, which folds them over it. (Low enough to find someone ducking.)
	keystone: m({
		id: "keystone",
		name: "Keystone",
		technique: "Keystone",
		part: "fist",
		only: "basalt",
		startup: 11,
		active: 4,
		recovery: 22,
		damage: 1.75,
		hitstun: 28,
		blockstun: 15,
		hitStop: 9,
		knockback: [2, 0],
		hitbox: { at: [0.44, 1.02, 0.42], to: [0.02, 1.06, 0.66], radius: 0.34 },
		lunge: { speed: 4, from: 0, to: 11 },
		cancels: [
			{ button: "Punch", to: "ramsHead" },
			{ button: "Kick", to: "headstone" },
		],
	}),
	// A boot in the face, walked straight through them: they go down flat on their back, and stay there.
	headstone: m({
		id: "headstone",
		name: "Headstone",
		technique: "Headstone",
		part: "foot",
		only: "basalt",
		startup: 13,
		active: 4,
		recovery: 24,
		damage: 1.5,
		opens: "risky",
		hitstun: 26,
		blockstun: 17,
		hitStop: 11,
		knockback: [7, 3],
		knockdown: true,
		pins: true,
		hitbox: { at: [-0.05, 1.42, 0.84], radius: 0.34 },
		lunge: { speed: 6, from: 2, to: 15 },
	}),
	// The knee brought up to his chest and the whole of him stamped down through theirs: it goes from under them.
	bedrock: m({
		id: "bedrock",
		name: "Bedrock",
		technique: "Bedrock",
		part: "foot",
		only: "basalt",
		startup: 12,
		active: 4,
		recovery: 24,
		damage: 1.5,
		hitstun: 30,
		blockstun: 15,
		hitStop: 9,
		knockback: [1, 0],
		hitbox: { at: [-0.02, 0.72, 0.72], to: [-0.02, 0.34, 0.74], radius: 0.34 },
		lunge: { speed: 3, from: 2, to: 11 },
		cancels: [
			{ button: "Punch", to: "anvilElbow" },
			{ button: "Kick", to: "headstone" },
		],
	}),
	// Vesper's: a fencer's lunge, the whole of her in one line behind the leading fist. Half a metre longer than
	// anybody else's way in, and slower for it.
	lunge: m({
		id: "lunge",
		name: "Lunge",
		technique: "Lunge",
		part: "fist",
		only: "vesper",
		startup: 12,
		active: 3,
		recovery: 16,
		damage: 1.75,
		hitstun: 25,
		blockstun: 14,
		hitStop: 3,
		knockback: [4, 0],
		hitbox: { at: [0.04, 1.34, 1.14], radius: 0.28 },
		lunge: { speed: 11, from: 1, to: 13 },
		cancels: [
			{ button: "Punch", to: "riposte" },
			{ button: "Kick", to: "sweep" },
		],
	}),
	// And straight after it, or after anything of hers that leaves them at the end of her reach, the other hand.
	riposte: m({
		id: "riposte",
		name: "Riposte",
		technique: "Riposte",
		part: "fist",
		only: "vesper",
		startup: 9,
		active: 3,
		recovery: 14,
		damage: 1.75,
		hitstun: 26,
		blockstun: 13,
		hitStop: 3,
		knockback: [3, 0],
		hitbox: { at: [-0.04, 1.36, 1.02], radius: 0.28 },
		lunge: { speed: 5, from: 0, to: 9 },
		cancels: [
			{ button: "Punch", to: "spinBackfist" },
			{ button: "Kick", to: "sideKick" },
		],
	}),
	// In place of everybody's front kick: side on, leaning right away from it, the heel as far out as it goes.
	longKick: m({
		id: "longKick",
		name: "Long Kick",
		part: "foot",
		only: "vesper",
		startup: 10,
		active: 3,
		recovery: 15,
		damage: 1.25,
		hitstun: 23,
		blockstun: 13,
		hitStop: 2,
		knockback: [5, 0],
		hitbox: { at: [0.04, 1.02, 1.2], radius: 0.3 },
		lunge: { speed: 2.5, from: 0, to: 10 },
		cancels: [
			{ button: "Kick", to: "roundhouse" },
			{ button: "Punch", to: "riposte" },
		],
	}),

	// The last of each hero's strings, and the hardest single blows there are (DAMAGE.heaviest).
	avalanche: m({
		id: "avalanche",
		name: "Avalanche",
		technique: "Avalanche",
		part: "shoulder",
		only: "basalt",
		startup: 12,
		active: 6,
		recovery: 24,
		damage: 3.25,
		hitstun: 30,
		blockstun: 18,
		hitStop: 13,
		knockback: [17, 5],
		launch: true,
		hitbox: { at: [0, 1.15, 0.57], radius: 0.4 },
		lunge: { speed: 10, from: 4, to: 16 },
	}),
	stoneBrow: m({
		id: "stoneBrow",
		name: "Stone Brow",
		technique: "Stone Brow",
		part: "head",
		only: "basalt",
		startup: 11,
		active: 3,
		recovery: 22,
		damage: 3.25,
		hitstun: 32,
		blockstun: 14,
		hitStop: 13,
		knockback: [6, 4],
		knockdown: true,
		hitbox: { at: [0, 1.48, 0.5], radius: 0.32 },
		lunge: { speed: 6, from: 0, to: 10 },
	}),
	twinComet: m({
		id: "twinComet",
		name: "Twin Comet",
		technique: "Twin Comet",
		part: "knee",
		only: "kestrel",
		startup: 6,
		active: 5,
		recovery: 24,
		damage: 3.25,
		hitstun: 28,
		blockstun: 16,
		hitStop: 13,
		knockback: [10, 9],
		launch: true,
		hitbox: { at: [-0.08, 1.2, 0.6], to: [-0.08, 1.5, 0.52], radius: 0.38 },
		rise: { speed: 8, from: 3, to: 9 },
	}),
	scissorKnee: m({
		id: "scissorKnee",
		name: "Scissor Knee",
		technique: "Scissor Knee",
		part: "knee",
		only: "kestrel",
		startup: 8,
		active: 5,
		recovery: 24,
		damage: 3.25,
		hitstun: 28,
		blockstun: 16,
		hitStop: 13,
		knockback: [13, 5],
		launch: true,
		hitbox: { at: [0.08, 1.3, 0.6], to: [0.08, 1.46, 0.58], radius: 0.38 },
		lunge: { speed: 5, from: 0, to: 8 },
		rise: { speed: 7, from: 4, to: 10 },
	}),
	// Vesper's: an axe kick from as high as she reaches, dropped through them into the ground.
	nightfall: m({
		id: "nightfall",
		name: "Nightfall",
		technique: "Nightfall",
		part: "foot",
		only: "vesper",
		startup: 12,
		active: 5,
		recovery: 24,
		damage: 3.25,
		hitstun: 30,
		blockstun: 18,
		hitStop: 13,
		knockback: [2, -6],
		knockdown: true,
		pins: true,
		spike: true,
		hitbox: { at: [0.06, 2.12, 0.84], to: [0.06, 0.86, 0.96], radius: 0.38 },
		lunge: { speed: 3, from: 0, to: 10 },
	}),
	// And off a run, a spinning back kick: turned away, then the heel driven straight out at them as far as
	// any blow there is reaches.
	longShadow: m({
		id: "longShadow",
		name: "Long Shadow",
		technique: "Long Shadow",
		part: "foot",
		only: "vesper",
		startup: 11,
		active: 5,
		recovery: 24,
		damage: 3.25,
		hitstun: 30,
		blockstun: 18,
		hitStop: 13,
		knockback: [16, 5],
		launch: true,
		hitbox: { at: [0.02, 1.18, 0.92], to: [0.02, 1.22, 1.08], radius: 0.36 },
		lunge: { speed: 4, from: 0, to: 11 },
	}),
	// Off the ground: back + Punch in the air, Punch in a glide, Kick on a wall, Kick over someone lying down.
	skywardElbow: m({
		id: "skywardElbow",
		name: "Skyward Elbow",
		technique: "Skyward Elbow",
		part: "elbow",
		air: true,
		startup: 6,
		active: 4,
		recovery: 12,
		damage: 1.25,
		hitstun: 20,
		blockstun: 12,
		hitStop: 8,
		// Up: someone falling goes up again, someone standing is lifted into the air.
		knockback: [1, 9],
		launch: true,
		hitbox: { at: [0, 1.0, 0.6], to: [0, 1.9, 0.45], radius: 0.36 },
		cancels: [
			{ button: "Punch", to: "meteorFist" },
			{ button: "Kick", to: "flyingKick" },
		],
		landing: 6,
	}),
	stoop: m({
		id: "stoop",
		name: "Stoop",
		technique: "Stoop",
		part: "shoulder",
		air: true,
		startup: 6,
		active: 26,
		recovery: 10,
		damage: 2,
		hitstun: 24,
		blockstun: 16,
		hitStop: 10,
		knockback: [10, 4],
		launch: true,
		hitbox: { at: [0, 1.1, 0.6], radius: 0.4 },
		// Level along the glide, at whoever is ahead: on the ground, in the air, up on a roof.
		dive: { forward: 20, down: 1, from: 6, aim: true, angles: [-30, 50] },
		landing: 14,
	}),
	ricochet: m({
		id: "ricochet",
		name: "Ricochet",
		technique: "Ricochet",
		part: "foot",
		air: true,
		// Off the wall, turning to them on the way, then straight at them.
		startup: 12,
		active: 30,
		recovery: 10,
		damage: 2.25,
		hitstun: 26,
		blockstun: 16,
		hitStop: 11,
		knockback: [12, 4],
		launch: true,
		hitbox: { at: [0.1, 0.9, 0.75], radius: 0.38 },
		dive: { forward: 16, down: 4, from: 12, aim: true, angles: [-30, 70] },
		turnToFoe: 0.28,
		landing: 10,
	}),
	millstone: m({
		id: "millstone",
		name: "Millstone",
		technique: "Millstone",
		part: "knee",
		air: true,
		startup: 8,
		active: 30,
		recovery: 6,
		damage: 1.5,
		hitstun: 0,
		blockstun: 0,
		hitStop: 11,
		knockback: [0, 0],
		hitbox: { at: [0, 0.2, 0.35], radius: 0.35 },
		// Straight down onto the body.
		dive: { forward: 3, down: 14, from: 8, aim: true },
		downed: true,
		fall: { per: 1 / 6, most: 1 },
		landing: 24,
	}),
	// On someone lying down, from the ground: Punch or Kick beside them; Punch on top of them after a pounce.
	gavel: m({
		id: "gavel",
		name: "Gavel",
		technique: "Gavel",
		part: "elbow",
		// Down on one knee beside them, the elbow driven into the body.
		startup: 9,
		active: 5,
		recovery: 24,
		damage: 2,
		hitstun: 0,
		blockstun: 0,
		hitStop: 11,
		knockback: [0, 0],
		hitbox: { at: [0, 0.35, 0.6], radius: 0.4 },
		lunge: { speed: 3, from: 0, to: 10 },
		downed: true,
	}),
	pestle: m({
		id: "pestle",
		name: "Pestle",
		technique: "Pestle",
		part: "foot",
		// A heel stamped down onto them.
		startup: 7,
		active: 4,
		recovery: 20,
		damage: 1.5,
		hitstun: 0,
		blockstun: 0,
		hitStop: 10,
		knockback: [0, 0],
		hitbox: { at: [0.05, 0.25, 0.55], radius: 0.38 },
		lunge: { speed: 2, from: 0, to: 8 },
		downed: true,
	}),
	hailfall: m({
		id: "hailfall",
		name: "Hailfall",
		technique: "Hailfall",
		part: "elbow",
		// On top of them after a pounce: three elbows, one each side and the last with both.
		startup: 6,
		active: 18,
		recovery: 8,
		damage: 0.5,
		hitstun: 0,
		blockstun: 0,
		hitStop: 6,
		knockback: [0, 0],
		hits: 3,
		hitEvery: 8,
		hitbox: { at: [0, 0.3, 0.3], radius: 0.45 },
		downed: true,
	}),
};

export function totalFrames(move: MoveDef): number {
	return move.startup + move.active + move.recovery;
}

export type Stick = "neutral" | "toward" | "back";

/** The strikes each button starts, by where they are and which way the stick points. */
export interface Starters {
	/** On the ground, by stick direction: toward or away from the opponent. */
	ground: Record<AttackButton, Record<Stick, MoveId>>;
	air: Record<AttackButton, MoveId>;
	/** In the air with the stick away from the opponent (the rest is as `air`). */
	airBack: Partial<Record<AttackButton, MoveId>>;
	/** While sprinting (see SPRINT: a strike that would carry the run), whatever the stick. */
	run: Record<AttackButton, MoveId>;
	/** Gliding (see MOBILITY.glide), running up a wall, and in the air over an opponent lying knocked down. */
	glide: Partial<Record<AttackButton, MoveId>>;
	wall: Partial<Record<AttackButton, MoveId>>;
	downed: Partial<Record<AttackButton, MoveId>>;
	/** On the ground beside an opponent lying knocked down (and not punished there yet), and on top of one after a pounce. */
	floor: Partial<Record<AttackButton, MoveId>>;
	mount: Partial<Record<AttackButton, MoveId>>;
}

/** What everybody's buttons start, off the ground and round someone who is down. */
export const STARTERS: Readonly<Omit<Starters, "ground">> = {
	air: { Punch: "airPunch", Kick: "flyingKick" },
	airBack: { Punch: "skywardElbow" },
	run: { Punch: "batteringRam", Kick: "cometKnee" },
	glide: { Punch: "stoop" },
	wall: { Kick: "ricochet" },
	downed: { Kick: "millstone" },
	floor: { Punch: "gavel", Kick: "pestle" },
	mount: { Punch: "hailfall" },
};

/**
 * On their feet, each hero comes at them in their own way, and gets out of it in their own way: what the stick
 * toward the opponent and away from them starts. (What it starts let go of is near enough everybody's.)
 */
const STANDING: Readonly<Record<Moveset, Starters["ground"]>> = {
	kestrel: {
		Punch: { neutral: "jab", toward: "talon", back: "spinBackfist" },
		Kick: { neutral: "frontKick", toward: "osprey", back: "windhover" },
	},
	basalt: {
		Punch: { neutral: "jab", toward: "rushElbow", back: "spinBackfist" },
		Kick: { neutral: "frontKick", toward: "headstone", back: "bedrock" },
	},
	vesper: {
		Punch: { neutral: "jab", toward: "lunge", back: "spinBackfist" },
		Kick: { neutral: "longKick", toward: "sideKick", back: "sweep" },
	},
};

/** Every set of moves there is, in the order the heroes are offered. */
export const MOVESETS = Object.keys(STANDING) as readonly Moveset[];

const ALL_STARTERS = Object.fromEntries(
	MOVESETS.map((set) => [set, { ...STARTERS, ground: STANDING[set] }]),
) as unknown as Readonly<Record<Moveset, Starters>>;

/** What each button starts for a fighter with this set of moves. */
export const startersOf = (set: Moveset): Readonly<Starters> => ALL_STARTERS[set];

const FOLLOWS = new Map<string, readonly Follow[]>();

/**
 * What can follow a strike, for a fighter with this set of moves: one strike at most on each button, their own
 * before everybody's, and never another hero's.
 */
export function followsOf(set: Moveset, id: MoveId): readonly Follow[] {
	const key = `${set} ${id}`;
	let out = FOLLOWS.get(key);
	if (!out) {
		const all = MOVES[id].cancels ?? [];
		const on = (button: AttackButton) => {
			const there = all.filter((c) => c.button === button);
			return there.find((c) => MOVES[c.to].only === set) ?? there.find((c) => MOVES[c.to].only === undefined);
		};
		out = [...new Set(all.map((c) => c.button))].flatMap((b) => on(b) ?? []);
		FOLLOWS.set(key, out);
	}
	return out;
}

/** The strike this button leads to from this one, for a fighter with this set of moves (none: nothing does). */
export const followOn = (set: Moveset, id: MoveId, button: AttackButton): MoveId | undefined =>
	followsOf(set, id).find((c) => c.button === button)?.to;

/**
 * Where a string is started: standing, in the air, running, gliding, on a wall, in the air over
 * someone lying down, on the ground beside them, or on top of them after a pounce.
 */
export type StringContext = "ground" | "air" | "run" | "glide" | "wall" | "downed" | "floor" | "mount";

export interface ComboPath {
	/** How to enter it, e.g. "→P P K", "air ←P K", "run P P", "glide P", "wall K", "downed K". */
	inputs: string;
	moves: MoveId[];
	context: StringContext;
	/** Whose it is, if it has a strike in it that only this set has (see `MoveDef.only`). */
	only?: Moveset;
}

/** How many times its hits' total a combo that opens with this strike counts for as it ends (see DAMAGE.comboBonus). */
export function comboPays(opener: MoveId, charged = false): number {
	return DAMAGE.comboBonus[charged ? "risky" : (MOVES[opener].opens ?? "usual")];
}

/**
 * Every string the move data allows, from each starter through its
 * follow-ups. Used for the in-game move list and by the training dummy.
 * Given a set of moves, only the strings a fighter with it can play;
 * otherwise every hero's, one that more than one of them has just once.
 */
export function comboPaths(set?: Moveset): ComboPath[] {
	if (set) return pathsOf(set);
	const seen = new Set<string>();
	return MOVESETS.flatMap(pathsOf).filter((p) => {
		const it = pathKey(p);
		return !seen.has(it) && seen.add(it);
	});
}

/** The same presses for the same strikes: the same string, whoever plays it. */
export const pathKey = (p: Readonly<ComboPath>): string => `${p.inputs}: ${p.moves.join(" ")}`;

function pathsOf(set: Moveset): ComboPath[] {
	const out: ComboPath[] = [];
	const starters = startersOf(set);
	const arrow: Record<Stick, string> = { neutral: "", toward: "→", back: "←" };
	const letter = (b: AttackButton) => (b === "Punch" ? "P" : "K");
	const walk = (id: MoveId, inputs: string[], moves: MoveId[], context: StringContext) => {
		const path: ComboPath = { inputs: inputs.join(" "), moves, context };
		if (moves.some((m) => MOVES[m].only)) path.only = set;
		out.push(path);
		for (const c of followsOf(set, id)) {
			if (moves.includes(c.to)) continue;
			walk(c.to, [...inputs, letter(c.button)], [...moves, c.to], context);
		}
	};
	for (const button of ["Punch", "Kick"] as const) {
		for (const stick of ["neutral", "toward", "back"] as const) {
			const id = starters.ground[button][stick];
			walk(id, [`${arrow[stick]}${letter(button)}`], [id], "ground");
		}
		const air = starters.air[button];
		walk(air, [`air ${letter(button)}`], [air], "air");
		const back = starters.airBack[button];
		if (back) walk(back, [`air ←${letter(button)}`], [back], "air");
		const run = starters.run[button];
		walk(run, [`run ${letter(button)}`], [run], "run");
		for (const context of ["glide", "wall", "downed", "floor", "mount"] as const) {
			const id = starters[context][button];
			if (id) walk(id, [`${context} ${letter(button)}`], [id], context);
		}
	}
	return out;
}

const HAS = new Map<Moveset, ReadonlySet<MoveId>>();

/** Every strike a fighter with this set of moves has: whatever any of their strings has in it. */
export function movesOf(set: Moveset): ReadonlySet<MoveId> {
	let has = HAS.get(set);
	if (!has) {
		has = new Set(pathsOf(set).flatMap((p) => p.moves));
		HAS.set(set, has);
	}
	return has;
}

/** Can a fighter with this set of moves use this move? */
export const hasMove = (set: Moveset, id: MoveId): boolean => movesOf(set).has(id);
