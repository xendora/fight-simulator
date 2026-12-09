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
	| "flyingKick";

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
	/** Diving air attack: velocity locked from this frame until landing. */
	dive?: { forward: number; down: number; from: number };
	/** Follow-ups: pressing this button inside the cancel window starts the next move. */
	cancels?: readonly { button: AttackButton; to: MoveId }[];
	/** First frame a follow-up can start (default: first active frame). */
	cancelFrom?: number;
	/** After connecting, jump can cancel the recovery (to chase a launched opponent). */
	jumpCancel?: boolean;
	/** Frames of recovery after an air move lands. */
	landing?: number;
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
		cancels: [{ button: "Punch", to: "cross" }],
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
		cancels: [{ button: "Punch", to: "uppercut" }],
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
		knockback: [8, 0],
		hitbox: { at: [-0.55, 1.35, 0.45], to: [0.05, 1.4, 0.85], radius: 0.34 },
		lunge: { speed: 2.5, from: 2, to: 10 },
		cancels: [{ button: "Punch", to: "risingDragon" }],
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
		knockback: [2, 4],
		knockdown: true,
		hitbox: { at: [-0.7, 0.2, 0.45], to: [0.2, 0.2, 0.95], radius: 0.34 },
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
		lunge: { speed: 2, from: 6, to: 14 },
	}),

	// Air.
	airPunch: m({
		id: "airPunch",
		name: "Air punch",
		air: true,
		startup: 6,
		active: 4,
		recovery: 12,
		damage: 50,
		chip: 5,
		hitstun: 20,
		blockstun: 12,
		hitStop: 6,
		knockback: [4, 2],
		hitbox: { at: [-0.05, 1.1, 0.75], radius: 0.3 },
		cancels: [{ button: "Kick", to: "flyingKick" }],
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
		dive: { forward: 14, down: 10, from: 7 },
		landing: 10,
	}),
};

export function totalFrames(move: MoveDef): number {
	return move.startup + move.active + move.recovery;
}
