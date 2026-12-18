/** Shapes for the generated chest emblem. */
export type Emblem = "chevron" | "diamond";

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
	/** A cape, if they wear one: its colour and lining, how far it hangs (metres) and how wide it flares. */
	cape?: { color: number; lining: number; length: number; flare: number };
	/** The light in their eyes and round them when a movie lights either (see `Show` in scenes.ts); else their accent's. */
	eyes?: number;
	aura?: number;
	/**
	 * The gritty look's colours: muted, worn versions of the hero's own (so
	 * the two are still told apart at a glance), used as they are.
	 */
	gritty?: {
		primary: number;
		secondary: number;
		accent: number;
		skin: number;
		cape?: { color: number; lining: number };
	};
}

/** Whose special moves a fighter has (see `MoveDef.only`): a named opponent keeps the set of the hero they're built on. */
export type Moveset = "kestrel" | "basalt";

export interface FighterDef {
	name: string;
	/** Their own moves, on top of the ones everyone has (none: only those). */
	moveset?: Moveset;
	look: HeroLook;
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
}

/** Height every pose and hitbox is authored for; bigger heroes are scaled up from it. */
export const STANDARD_HEIGHT = 1.8;

/** Two original heroes: the same moves, a few of their own each, and different builds. */
export function heroes(): [FighterDef, FighterDef] {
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
				// Long and light: it streams out behind a hero who's always moving.
				cape: { color: 0xf2b632, lining: 0x9a6a12, length: 1.02, flare: 1.7 },
				// Weathered teal, near-black slate, tarnished brass; an ochre cape lined in brown.
				gritty: {
					primary: 0x2b6763,
					secondary: 0x1a2427,
					accent: 0xa8843f,
					skin: 0xb08068,
					cape: { color: 0x7f6430, lining: 0x3a2b16 },
				},
			},
			radius: 0.4,
			halfHeight: 0.5,
			runSpeed: 8.5,
			groundAccel: 75,
			airAccel: 22,
			jumpHeight: 8,
			jumpCharge: 2,
			gravity: 32,
			turnRate: 14,
			maxHp: 1000,
			power: 1,
			weight: 1,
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
				// Short and heavy: a mantle to the small of the back.
				cape: { color: 0x2b2e35, lining: 0x8f2a25, length: 0.66, flare: 1.25 },
				// Oxblood, gunmetal, old bone; a charcoal mantle lined in dark red.
				gritty: {
					primary: 0x7a2924,
					secondary: 0x2a2b2e,
					accent: 0xaea795,
					skin: 0x7a5038,
					cape: { color: 0x26272a, lining: 0x521c18 },
				},
			},
			radius: 0.45,
			halfHeight: 0.5,
			runSpeed: 7.5,
			groundAccel: 60,
			airAccel: 18,
			jumpHeight: 8,
			jumpCharge: 2,
			gravity: 32,
			turnRate: 12,
			// (A little more of each than Kestrel, and no more: his weight, his reach and his own blows are worth a
			// good deal already. At 1150 and 1.12 he won more than six fights in ten between two of the AI.)
			maxHp: 1030,
			power: 1.04,
			weight: 1.25,
		},
	];
}

export function fighterHeight(def: FighterDef): number {
	return 2 * (def.radius + def.halfHeight);
}

/** Scale from the standard build to this hero, for poses and hitboxes. */
export function bodyScale(def: FighterDef): number {
	return fighterHeight(def) / STANDARD_HEIGHT;
}
