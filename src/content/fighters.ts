import type { Gear } from "./gear";
import { MOTIONS, type Motion } from "./motion";
import type { SuitMake } from "./suits";

/** Shapes for the generated chest emblem. */
export type Emblem = "chevron" | "diamond" | "star";

/**
 * The three colours that smear off the two of them when someone lands a
 * heavy blow (see `Grade.struck`): the way it went, the way it came from, and
 * what the first fades into as it trails away. (That one is a neighbour of
 * the first, or near white: far apart, they go muddy where they meet.)
 */
export interface Smear {
	on: number;
	back: number;
	into: number;
}

/** A knockout's, whoever lands it: red into gold, and blue behind. Nobody else has these. */
export const KNOCKOUT_SMEAR: Smear = { on: 0xea1714, back: 0x1947f7, into: 0xffb71f };

/**
 * How a cape's cut: how far it hangs (metres), how wide it is at the top (1: from shoulder to shoulder) and how many times
 * that at the hem, and how many folds it hangs in. And how much of that length there is of it across the hem, if it isn't
 * cut level: seven shares, from the left shoulder's side to the right's.
 */
export interface CapeCut {
	length: number;
	width: number;
	flare: number;
	folds: number;
	hem?: readonly number[];
}

/** How a hero looks. The simulation never reads this. */
export interface HeroLook {
	primary: number;
	secondary: number;
	accent: number;
	skin: number;
	/** What smears off a heavy blow of theirs: it's how you tell whose it was. */
	smear: Smear;
	emblem: Emblem;
	/** Width of the body relative to a standard build (1 = standard). */
	bulk: number;
	/** How they carry themselves. */
	motion: Motion;
	/** A cape, if they wear one: its colour and lining, and how it's cut. */
	cape?: { color: number; lining: number } & CapeCut;
	/** What they wear over the body they have, if they're one of the ladder's: it's theirs alone (see gear.ts). */
	gear?: Gear;
	/** What's drawn on the suit they've got on, and what it's made of, if it's one that's been earned (see suits.ts). */
	suit?: SuitMake;
	/**
	 * A hood over the cowl, in the cloth and colour of their cape (a scarf, for whoever wears one): fuller than the
	 * head and down round the neck, the masked face set back in it. It's the head's own shape, inside what clearance
	 * checks of a head.
	 */
	hood?: boolean;
	/** The light in their eyes and round them when a movie lights either (see `Show` in scenes.ts); else their accent's. */
	eyes?: number;
	aura?: number;
	/**
	 * The colours they're drawn in: muted, worn versions of the hero's own (so
	 * the two are still told apart at a glance), used as they are. (The others
	 * are the bright ones the HUD and the menus have.)
	 */
	gritty?: {
		primary: number;
		secondary: number;
		accent: number;
		skin: number;
		cape?: { color: number; lining: number };
	};
}

/**
 * How a hero sounds when a blow costs them something: thrown, taken, or the last (see `Synth.shout`). The
 * simulation never reads this.
 */
export interface HeroVoice {
	/** The pitch they shout at (Hz): up from it with the effort, down as they run out of breath. */
	pitch: number;
	/** The size of their mouth and throat, against a plain one's: a bigger one sounds lower whatever the pitch. */
	mouth: number;
	/** How much breath there is in it, and how rough it is (0..1 each). */
	breath: number;
	rasp: number;
	/** How loud they are, against the others. */
	loud: number;
}

/** Whose strikes a fighter has (see `MoveDef.only`): a named opponent keeps the set of the hero they're built on. */
export type Moveset = "kestrel" | "basalt" | "vesper";

export interface FighterDef {
	name: string;
	/** Whose way of fighting they have: their own strikes, among the ones everyone has. */
	moveset: Moveset;
	look: HeroLook;
	voice: HeroVoice;
	/** Capsule radius and the half-length of its straight middle, in metres. */
	radius: number;
	halfHeight: number;
	/** Top ground speed, m/s. */
	runSpeed: number;
	/** How fast ground speed changes, m/s². */
	groundAccel: number;
	/** How fast speed changes in the air, m/s². */
	airAccel: number;
	/** Highest jump, metres above the ground they jumped from. */
	jumpHeight: number;
	/** Seconds of holding jump for the highest jump; shorter holds jump proportionally lower. */
	jumpCharge: number;
	/** Gravity for this fighter, m/s² (heavier than real for snappy jumps). */
	gravity: number;
	/** How fast the fighter turns to face the opponent, rad/s. */
	turnRate: number;
	maxHp: number;
	/** Damage dealt is multiplied by this. */
	power: number;
	/** Knockback taken is divided by this. */
	weight: number;
	/** Strong enough to lift what only the strong can: a van. */
	strong?: boolean;
	/**
	 * What only they can do, besides their own strikes: jump again off the ground (see AIR_JUMP), or go through a light
	 * blow with a heavy one of their own (see ARMOUR). (Vesper's is her reach, and that's in her strikes.)
	 */
	airJump?: boolean;
	armour?: boolean;
	/** The same, as the move list tells whoever plays them (keys in braces: see `withKeys`). */
	way: { title: string; say: string };
}

/** Height every pose and hitbox is authored for; bigger heroes are scaled up from it. */
export const STANDARD_HEIGHT = 1.8;

/**
 * The heroes, in the order they're offered: the same moves, a few of their own each, and different builds. The
 * first two are the pair a fight has when nothing says otherwise (`defaultPair`); the movies cast them by place.
 */
export function heroes(): Roster {
	return [
		{
			name: "Kestrel",
			moveset: "kestrel",
			look: {
				primary: 0x1f8f8c,
				secondary: 0x16323a,
				accent: 0xf2b632,
				skin: 0xd9a07a,
				// Teal into deep blue, and gold behind.
				smear: { on: 0x14c4bd, back: 0xf7b22a, into: 0x2a5cff },
				emblem: "chevron",
				bulk: 0.92,
				motion: MOTIONS.kestrel,
				// Long and light: it streams out behind a hero who's always moving.
				cape: { color: 0xf2b632, lining: 0x9a6a12, length: 1.02, width: 0.96, flare: 1.75, folds: 6 },
				// Weathered teal, near-black slate, tarnished brass; an ochre cape lined in brown.
				gritty: {
					primary: 0x2b6763,
					secondary: 0x1a2427,
					accent: 0xa8843f,
					skin: 0xb08068,
					cape: { color: 0x7f6430, lining: 0x3a2b16 },
				},
			},
			// Light and quick, and clean.
			voice: { pitch: 172, mouth: 0.98, breath: 0.5, rasp: 0.2, loud: 1 },
			radius: 0.4,
			halfHeight: 0.5,
			runSpeed: 8.5,
			groundAccel: 75,
			airAccel: 22,
			jumpHeight: 8,
			jumpCharge: 2,
			gravity: 32,
			turnRate: 14,
			maxHp: 1040,
			power: 1,
			weight: 1,
			airJump: true,
			way: {
				title: "A second jump",
				say: "{Jump} again in the air takes you up once more, the way you push, with an air move given back: over a strike, after someone you've sent flying, or on into a glide. Once a jump.",
			},
		},
		{
			name: "Basalt",
			moveset: "basalt",
			look: {
				primary: 0xb8362f,
				secondary: 0x2b2e35,
				accent: 0xe8e2d0,
				skin: 0x8d5a3b,
				// Red into ember, and bone behind.
				smear: { on: 0xe8231a, back: 0xe9dcc0, into: 0xff8f1f },
				emblem: "diamond",
				bulk: 1.15,
				motion: MOTIONS.basalt,
				// Short and heavy: a mantle to the small of the back.
				cape: { color: 0x2b2e35, lining: 0x8f2a25, length: 0.66, width: 1.06, flare: 1.2, folds: 5 },
				// Oxblood, gunmetal, old bone; a charcoal mantle lined in dark red.
				gritty: {
					primary: 0x7a2924,
					secondary: 0x2a2b2e,
					accent: 0xaea795,
					skin: 0x7a5038,
					cape: { color: 0x26272a, lining: 0x521c18 },
				},
			},
			// From the bottom of a big chest, and rough.
			voice: { pitch: 106, mouth: 1.16, breath: 0.35, rasp: 0.6, loud: 1.35 },
			radius: 0.45,
			halfHeight: 0.5,
			runSpeed: 7.5,
			groundAccel: 60,
			airAccel: 18,
			jumpHeight: 8,
			jumpCharge: 2,
			gravity: 32,
			turnRate: 12,
			// (Hardly more health than Kestrel, and a little taken off what he hits with. The hard hitting is in his strikes:
			// his weight, his reach, blows that land for a third more than anyone's all the same, and nothing light to stop
			// them, are worth a good deal already. At 1 he won 56 fights in a hundred, from each of the others.)
			maxHp: 1050,
			power: 0.95,
			weight: 1.25,
			strong: true,
			armour: true,
			way: {
				title: "Nothing light stops a heavy blow",
				say: "Once a heavy strike of yours is on its way, a light one hurts you but doesn't stop it: once a strike, and not while you're still charging it. A heavy blow stops it, and a grab.",
			},
		},
		{
			name: "Vesper",
			moveset: "vesper",
			look: {
				primary: 0x1f6a84,
				secondary: 0x1b2a30,
				accent: 0x58e1ff,
				skin: 0xc99a78,
				// The green flash as the sun goes, into the pale of it, and bone behind. (Every teal and cyan is
				// somebody's already: Kestrel's, his Wraith suit's, Magpie's.)
				smear: { on: 0x52ff7c, back: 0xe9e2cf, into: 0xd4ffe2 },
				emblem: "star",
				bulk: 0.86,
				motion: MOTIONS.vesper,
				hood: true,
				// Long and narrow: a scarf down to the backs of the knees.
				cape: { color: 0xd8d0bd, lining: 0x1d5b63, length: 1.15, width: 0.84, flare: 0.66, folds: 2 },
				eyes: 0x6ff3ff,
				// Petrol teal, a bluer and darker one than Kestrel's; slate, verdigris, a bone scarf lined in teal.
				gritty: {
					primary: 0x22414e,
					secondary: 0x1e272b,
					accent: 0x4fb6c6,
					skin: 0xa77b5c,
					cape: { color: 0xb3aa95, lining: 0x22444a },
				},
			},
			// Under her breath, more than half of it.
			voice: { pitch: 244, mouth: 0.86, breath: 0.75, rasp: 0.1, loud: 0.85 },
			// The tallest, and the leanest: every blow reaches a little further (hitboxes grow with height). (No
			// taller: a street door is 2 m, and anyone has to get through one with a little to spare.)
			radius: 0.39,
			halfHeight: 0.58,
			runSpeed: 8.3,
			groundAccel: 72,
			airAccel: 20,
			jumpHeight: 8,
			jumpCharge: 2,
			gravity: 32,
			turnRate: 14,
			// (Nearly as quick as Kestrel: against him a longer reach is only worth something to someone who can keep up. At
			// 8 m/s she won four fights in ten from him, between two of the AI.)
			maxHp: 1020,
			power: 1.03,
			weight: 1.1,
			way: {
				title: "The longest reach",
				say: "{Punch} toward them, and {Kick}, land nearly half a metre further off than anyone else's. Stay out there and there's little they can hit you back with; right up close, you're slower than they are.",
			},
		},
	];
}

/** Every hero, in the order offered: always at least the two a fight has when nothing says otherwise. */
export type Roster = [FighterDef, FighterDef, ...FighterDef[]];

/** The pair a fight has when nothing says otherwise: the first two heroes. */
export function defaultPair(): [FighterDef, FighterDef] {
	const [a, b] = heroes();
	return [a, b];
}

export function fighterHeight(def: FighterDef): number {
	return 2 * (def.radius + def.halfHeight);
}

/** Scale from the standard build to this hero, for poses and hitboxes. */
export function bodyScale(def: FighterDef): number {
	return fighterHeight(def) / STANDARD_HEIGHT;
}
