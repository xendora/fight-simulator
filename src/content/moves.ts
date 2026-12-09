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
	| "meteorFist";

export type AttackButton = "Punch" | "Kick";
export type V3 = readonly [number, number, number];

export interface Hitbox {
	/** Centre on the first active frame. */
	at: V3;
	/** Centre on the last active frame, if the strike sweeps. */
	to?: V3;
	radius: number;
}

export interface MoveDef {
	id: MoveId;
	name: string;
	/** Named kung fu technique, announced when it starts. */
	technique?: string;
	/** Performed in the air; ends early on landing. */
	air?: boolean;
	startup: number;
	active: number;
	recovery: number;
	damage: number;
	/** Damage through a block. */
	chip: number;
	hitstun: number;
	blockstun: number;
	/** Frames both fighters freeze on contact. */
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
	/** Upward speed of the attacker (m/s) set over a frame range. */
	rise?: { speed: number; from: number; to: number };
	/**
	 * Diving air attack: velocity locked from this frame until landing. With
	 * aim, the dive points at the opponent when it starts (at the same speed,
	 * between shallow and steep), so it connects from anywhere in front; it
	 * doesn't steer after that, so a dodge still beats it. With onlyBelow it
	 * only dives at someone clearly below; otherwise the strike stays put.
	 */
	dive?: { forward: number; down: number; from: number; aim?: boolean; onlyBelow?: boolean };
	/** Follow-ups: pressing this button inside the cancel window starts the next move. */
	cancels?: readonly { button: AttackButton; to: MoveId }[];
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
}

const m = (def: MoveDef) => def;

export const MOVES: Readonly<Record<MoveId, MoveDef>> = {
	// Fists: jab → cross → hook → uppercut.
	jab: m({
		id: "jab",
		name: "Jab",
		startup: 5,
		active: 3,
		recovery: 9,
		damage: 30,
		chip: 3,
		hitstun: 16,
		blockstun: 10,
		hitStop: 5,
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
		name: "Cross",
		startup: 7,
		active: 3,
		recovery: 12,
		damage: 40,
		chip: 4,
		hitstun: 18,
		blockstun: 12,
		hitStop: 6,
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
		name: "Hook",
		startup: 8,
		active: 3,
		recovery: 14,
		damage: 55,
		chip: 6,
		hitstun: 20,
		blockstun: 13,
		hitStop: 7,
		knockback: [3.5, 0],
		hitbox: { at: [0.45, 1.5, 0.5], to: [0, 1.5, 0.68], radius: 0.3 },
		lunge: { speed: 2.5, from: 0, to: 9 },
		cancels: [
			{ button: "Punch", to: "uppercut" },
			{ button: "Kick", to: "axeKick" },
		],
	}),
	uppercut: m({
		id: "uppercut",
		name: "Uppercut",
		startup: 9,
		active: 4,
		recovery: 20,
		damage: 70,
		chip: 8,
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
		name: "Front kick",
		startup: 8,
		active: 3,
		recovery: 14,
		damage: 50,
		chip: 5,
		hitstun: 18,
		blockstun: 13,
		hitStop: 6,
		knockback: [6, 0],
		hitbox: { at: [0.1, 0.95, 0.88], radius: 0.3 },
		lunge: { speed: 2, from: 0, to: 8 },
		cancels: [{ button: "Kick", to: "roundhouse" }],
	}),
	roundhouse: m({
		id: "roundhouse",
		name: "Roundhouse",
		startup: 10,
		active: 4,
		recovery: 18,
		damage: 70,
		chip: 7,
		hitstun: 22,
		blockstun: 15,
		hitStop: 8,
		knockback: [6, 0],
		hitbox: { at: [-0.55, 1.35, 0.45], to: [0.05, 1.4, 0.85], radius: 0.34 },
		lunge: { speed: 2.5, from: 2, to: 10 },
		cancels: [
			{ button: "Punch", to: "risingDragon" },
			{ button: "Kick", to: "spinHookKick" },
		],
	}),
	sweep: m({
		id: "sweep",
		name: "Sweep",
		startup: 10,
		active: 4,
		recovery: 20,
		damage: 60,
		chip: 6,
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
		name: "Tiger Palm",
		technique: "Tiger Palm",
		startup: 11,
		active: 4,
		recovery: 16,
		damage: 80,
		chip: 9,
		hitstun: 26,
		blockstun: 16,
		hitStop: 9,
		knockback: [7, 0],
		hitbox: { at: [0, 1.3, 0.82], radius: 0.32 },
		lunge: { speed: 5, from: 4, to: 12 },
		cancels: [{ button: "Kick", to: "whirlwindKick" }],
	}),
	whirlwindKick: m({
		id: "whirlwindKick",
		name: "Whirlwind Kick",
		technique: "Whirlwind Kick",
		startup: 12,
		active: 5,
		recovery: 24,
		damage: 110,
		chip: 12,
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
		name: "Rising Dragon",
		technique: "Rising Dragon",
		startup: 8,
		active: 8,
		recovery: 26,
		damage: 90,
		chip: 10,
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
		name: "Air punch",
		air: true,
		startup: 6,
		active: 6,
		recovery: 12,
		damage: 50,
		chip: 5,
		hitstun: 20,
		blockstun: 12,
		hitStop: 6,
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
		name: "Flying kick",
		air: true,
		startup: 7,
		active: 16,
		recovery: 10,
		damage: 80,
		chip: 8,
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
		name: "Elbow Rush",
		startup: 9,
		active: 4,
		recovery: 16,
		damage: 55,
		chip: 6,
		hitstun: 20,
		blockstun: 14,
		hitStop: 7,
		knockback: [4, 0],
		hitbox: { at: [0.08, 1.35, 0.58], radius: 0.32 },
		lunge: { speed: 9, from: 0, to: 12 },
		cancels: [
			{ button: "Punch", to: "mantisFlurry" },
			{ button: "Kick", to: "sideKick" },
		],
	}),
	mantisFlurry: m({
		id: "mantisFlurry",
		name: "Mantis Flurry",
		technique: "Mantis Flurry",
		startup: 6,
		active: 18,
		recovery: 14,
		damage: 16,
		chip: 2,
		hitstun: 14,
		blockstun: 8,
		hitStop: 3,
		knockback: [1.2, 0],
		hits: 5,
		hitEvery: 4,
		hitbox: { at: [0.1, 1.42, 0.7], to: [-0.06, 1.36, 0.72], radius: 0.3 },
		lunge: { speed: 2, from: 0, to: 24 },
		cancels: [{ button: "Kick", to: "craneKick" }],
	}),
	craneKick: m({
		id: "craneKick",
		name: "Crane Kick",
		technique: "Crane Kick",
		startup: 10,
		active: 5,
		recovery: 22,
		damage: 75,
		chip: 8,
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
		name: "Side Kick",
		startup: 11,
		active: 4,
		recovery: 18,
		damage: 65,
		chip: 7,
		hitstun: 24,
		blockstun: 16,
		hitStop: 9,
		knockback: [13, 0],
		hitbox: { at: [0, 1.05, 1.0], radius: 0.34 },
		lunge: { speed: 3, from: 4, to: 12 },
	}),
	spinBackfist: m({
		id: "spinBackfist",
		name: "Spinning Backfist",
		startup: 8,
		active: 3,
		recovery: 14,
		damage: 45,
		chip: 5,
		hitstun: 18,
		blockstun: 12,
		hitStop: 7,
		knockback: [3.5, 0],
		hitbox: { at: [-0.4, 1.5, 0.5], to: [0.02, 1.5, 0.74], radius: 0.3 },
		lunge: { speed: 3.5, from: 0, to: 9 },
		cancels: [{ button: "Punch", to: "hammerFist" }],
	}),
	hammerFist: m({
		id: "hammerFist",
		name: "Hammer Fist",
		technique: "Hammer Fist",
		startup: 13,
		active: 4,
		recovery: 22,
		damage: 85,
		chip: 10,
		hitstun: 26,
		blockstun: 18,
		hitStop: 11,
		knockback: [2, 3],
		knockdown: true,
		hitbox: { at: [0, 1.9, 0.6], to: [0, 0.95, 0.7], radius: 0.36 },
		lunge: { speed: 3, from: 4, to: 13 },
	}),
	lowKick: m({
		id: "lowKick",
		name: "Low Kick",
		startup: 7,
		active: 3,
		recovery: 12,
		damage: 35,
		chip: 4,
		hitstun: 17,
		blockstun: 11,
		hitStop: 5,
		knockback: [2, 0],
		hitbox: { at: [0.06, 0.45, 0.86], radius: 0.28 },
		cancels: [
			{ button: "Kick", to: "axeKick" },
			{ button: "Punch", to: "cross" },
		],
	}),
	axeKick: m({
		id: "axeKick",
		name: "Falling Axe",
		technique: "Falling Axe",
		startup: 14,
		active: 5,
		recovery: 22,
		damage: 85,
		chip: 10,
		hitstun: 26,
		blockstun: 18,
		hitStop: 11,
		knockback: [2, 3],
		knockdown: true,
		hitbox: { at: [0.06, 2.0, 0.72], to: [0.06, 0.75, 0.86], radius: 0.34 },
		lunge: { speed: 2, from: 2, to: 12 },
	}),
	dragonTail: m({
		id: "dragonTail",
		name: "Dragon Tail",
		technique: "Dragon Tail",
		startup: 9,
		active: 5,
		recovery: 22,
		damage: 70,
		chip: 7,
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
		name: "Tornado Kick",
		technique: "Tornado Kick",
		startup: 12,
		active: 5,
		recovery: 24,
		damage: 95,
		chip: 10,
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
		name: "Meteor Fist",
		technique: "Meteor Fist",
		air: true,
		startup: 8,
		active: 10,
		recovery: 12,
		damage: 70,
		chip: 8,
		hitstun: 24,
		blockstun: 15,
		hitStop: 10,
		knockback: [3, -12],
		knockdown: true,
		spike: true,
		hitbox: { at: [0, 0.7, 0.72], radius: 0.4 },
		dive: { forward: 4, down: 12, from: 8, aim: true },
		landing: 10,
	}),
};

export function totalFrames(move: MoveDef): number {
	return move.startup + move.active + move.recovery;
}

export type Stick = "neutral" | "toward" | "back";

/** Which move each button starts, by stick direction (toward or away from the opponent). */
export const STARTERS: Readonly<{
	ground: Record<AttackButton, Record<Stick, MoveId>>;
	air: Record<AttackButton, MoveId>;
}> = {
	ground: {
		Punch: { neutral: "jab", toward: "rushElbow", back: "spinBackfist" },
		Kick: { neutral: "frontKick", toward: "sideKick", back: "sweep" },
	},
	air: { Punch: "airPunch", Kick: "flyingKick" },
};

export interface ComboPath {
	/** How to enter it, e.g. "→P P K". */
	inputs: string;
	moves: MoveId[];
}

/**
 * Every string the move data allows, from each starter through its
 * follow-ups. Used for the in-game move list and by the training dummy.
 */
export function comboPaths(): ComboPath[] {
	const out: ComboPath[] = [];
	const arrow: Record<Stick, string> = { neutral: "", toward: "→", back: "←" };
	const walk = (id: MoveId, inputs: string[], moves: MoveId[]) => {
		const next = MOVES[id].cancels ?? [];
		out.push({ inputs: inputs.join(" "), moves });
		for (const c of next) {
			if (moves.includes(c.to)) continue;
			walk(c.to, [...inputs, c.button === "Punch" ? "P" : "K"], [...moves, c.to]);
		}
	};
	for (const button of ["Punch", "Kick"] as const) {
		for (const stick of ["neutral", "toward", "back"] as const) {
			const id = STARTERS.ground[button][stick];
			walk(id, [`${arrow[stick]}${button === "Punch" ? "P" : "K"}`], [id]);
		}
		const air = STARTERS.air[button];
		walk(air, [`air ${button === "Punch" ? "P" : "K"}`], [air]);
	}
	return out;
}
