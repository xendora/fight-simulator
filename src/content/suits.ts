import type { FighterDef, HeroLook, Smear } from "./fighters";
import { unlike } from "./sight";

/**
 * Suits a player can earn for their hero: other colours for the suit and the
 * cape, in both looks (the comic look's, and the gritty look's own, muted and
 * worn), and something of its own drawn all over each, on a cloth of its own
 * (`SuitMake`): so one's told from another with no colour at all. It's only
 * how they're coloured in. A suit never changes a hero's shape (their body's,
 * and their cape's length and flare, are checked against walls and floors) or
 * anything the fight reads. Each is earned by something done (see `unlock`).
 */

/** What earns a suit. */
export type SuitUnlock =
	| { kind: "start" }
	/** Medals of any colour, or golds, won in challenges. */
	| { kind: "medals"; n: number }
	| { kind: "golds"; n: number }
	/** Days played (not in a row: any days). */
	| { kind: "days"; n: number }
	/** A match won against the AI at this level or better, as this hero. */
	| { kind: "win"; level: "normal" | "hard"; hero: string }
	/** Combo trials passed. */
	| { kind: "trials"; n: number }
	/** The ladder: this far up it (8 is the top; or cleared, however many there were on it then). */
	| { kind: "ladder"; rung: number }
	/** A hero's mastery: this level, as that hero (see `MASTERY`). */
	| { kind: "mastery"; hero: string; level: number }
	/** Survival: this many waves lasted in one run. */
	| { kind: "survival"; waves: number };

/** What can be drawn on one: how it's painted is src/paint/patterns.ts's. */
export type Pattern =
	| "sunset"
	| "burnt"
	| "rays"
	| "rings"
	| "wisps"
	| "cracks"
	| "scales"
	| "slabs"
	| "lattice"
	| "line"
	| "wraps"
	| "fade"
	| "sparks"
	| "staves";

/** What one can be made of: what each of these is like is the drawing's to say (`CLOTHS` in src/render/heroSuit.ts). */
export type Cloth = "twill" | "satin" | "felt" | "gauze" | "linen" | "hide" | "lacquer" | "bronze";

type Two = readonly [number, number];

/** What's drawn on a suit, and in what; and how it's made, where that isn't as its hero's own is (see `SUIT_CUTS`). */
export interface SuitMake {
	pattern: Pattern;
	/** The two inks of it on the body, and on the cape: in the comic look's colours, and in the gritty look's own. */
	inks: Readonly<Record<"comic" | "gritty", { body: Two; cape: Two }>>;
	/** How much of a metal each ink is on the body, and how rough. (All of this from here on is the gritty look's.) */
	metal?: Two;
	rough?: Two;
	/** The suit's cloth, and the cape's. */
	cloth?: Cloth;
	cape?: Cloth;
	/** The panels down its sides: how wide they are (half of it, in metres: 0 for none), and the piping along them. */
	panel?: { half: number; pipe?: number };
	/** What there is of iron on it (a brow, knuckles, toes). */
	iron?: { color: number; metal: number; rough: Two };
}

export interface Suit {
	id: string;
	hero: string;
	name: string;
	unlock: SuitUnlock;
	/** The colours (absent: the hero's own). */
	colors?: {
		primary: number;
		secondary: number;
		accent: number;
		cape: { color: number; lining: number };
		gritty: { primary: number; secondary: number; accent: number; cape: { color: number; lining: number } };
		/** What smears off a heavy blow in it. (Never the other hero's: they may be who it's landing on.) */
		smear: Smear;
	};
	/** And what it's like besides (absent: as the hero's own is). */
	make?: SuitMake;
}

export const SUITS: readonly Suit[] = [
	{ id: "kestrel", hero: "Kestrel", name: "Standard", unlock: { kind: "start" } },
	{
		id: "kestrel-dusk",
		hero: "Kestrel",
		name: "Dusk",
		unlock: { kind: "medals", n: 5 },
		colors: {
			primary: 0x2a3a78,
			secondary: 0x121628,
			accent: 0xff8a3d,
			cape: { color: 0xff8a3d, lining: 0x8a3a12 },
			gritty: {
				primary: 0x2b3456,
				secondary: 0x15171f,
				accent: 0xb0703f,
				cape: { color: 0x84522c, lining: 0x3a2214 },
			},
			smear: { on: 0x4a5cff, back: 0xff8a3d, into: 0xa06aff },
		},
		make: {
			pattern: "sunset",
			inks: {
				comic: { body: [0xffa03d, 0xe2483a], cape: [0xffe08a, 0xf2542e] },
				gritty: { body: [0xc27a3c, 0x96402a], cape: [0xd9a45c, 0xa84c2a] },
			},
			panel: { half: 0 },
		},
	},
	{
		id: "kestrel-ash",
		hero: "Kestrel",
		name: "Ash",
		unlock: { kind: "win", level: "hard", hero: "Kestrel" },
		colors: {
			primary: 0xd8d8d0,
			secondary: 0x3a3c40,
			accent: 0xd63a2e,
			cape: { color: 0xd63a2e, lining: 0x6a1812 },
			gritty: {
				primary: 0x9c9c94,
				secondary: 0x2a2b2e,
				accent: 0x8e3a30,
				cape: { color: 0x6e2a24, lining: 0x2e1210 },
			},
			smear: { on: 0xf1e9dc, back: 0x6f93b8, into: 0xff9a4a },
		},
		make: {
			pattern: "burnt",
			inks: {
				comic: { body: [0x26221f, 0xff7a2a], cape: [0x1c1412, 0xffb04a] },
				gritty: { body: [0x161413, 0xc4602a], cape: [0x0f0b0a, 0xc4602a] },
			},
			rough: [0.97, 0.7],
			cloth: "felt",
			cape: "felt",
			panel: { half: 0 },
		},
	},
	{
		id: "kestrel-dawn",
		hero: "Kestrel",
		name: "Dawn",
		unlock: { kind: "days", n: 3 },
		colors: {
			primary: 0xe86a8a,
			secondary: 0x3a1e2e,
			accent: 0xffe08a,
			cape: { color: 0xffe08a, lining: 0xb08a30 },
			gritty: {
				primary: 0x7a3a4a,
				secondary: 0x24161c,
				accent: 0xb09a60,
				cape: { color: 0x9a834e, lining: 0x3a301a },
			},
			smear: { on: 0xffd34a, back: 0xe85a8a, into: 0xffa07a },
		},
		make: {
			pattern: "rays",
			inks: {
				comic: { body: [0xffe08a, 0xffffff], cape: [0xe86a8a, 0xffffff] },
				gritty: { body: [0xd2b46c, 0xe8dab0], cape: [0x642838, 0xe8dab0] },
			},
			cloth: "satin",
			cape: "satin",
			panel: { half: 0 },
		},
	},
	{
		id: "kestrel-halo",
		hero: "Kestrel",
		name: "Halo",
		unlock: { kind: "mastery", hero: "Kestrel", level: 15 },
		colors: {
			primary: 0xf0e6c8,
			secondary: 0x2a2418,
			accent: 0xffc84a,
			cape: { color: 0xe8b23a, lining: 0x7a4e12 },
			gritty: {
				primary: 0xa89e86,
				secondary: 0x221e16,
				accent: 0xb08a3c,
				cape: { color: 0x8e6e2c, lining: 0x3a2810 },
			},
			smear: { on: 0xfff2b0, back: 0xff5a6a, into: 0xffc84a },
		},
		make: {
			pattern: "rings",
			inks: {
				comic: { body: [0xffc020, 0xffc020], cape: [0xfff6dc, 0xfff6dc] },
				gritty: { body: [0x98691c, 0x98691c], cape: [0xe6dab6, 0xe6dab6] },
			},
			metal: [0.9, 0.9],
			rough: [0.28, 0.28],
			cloth: "twill",
			panel: { half: 0.012, pipe: 0.003 },
		},
	},
	{
		id: "kestrel-wraith",
		hero: "Kestrel",
		name: "Wraith",
		unlock: { kind: "survival", waves: 7 },
		colors: {
			primary: 0x3a3f48,
			secondary: 0x16181c,
			accent: 0x5ad8ff,
			cape: { color: 0x22262c, lining: 0x2a8aa8 },
			gritty: {
				primary: 0x30343a,
				secondary: 0x131416,
				accent: 0x4a90a4,
				cape: { color: 0x1e2126, lining: 0x22505e },
			},
			smear: { on: 0x5ad8ff, back: 0xff6a3a, into: 0xbaf0ff },
		},
		make: {
			pattern: "wisps",
			inks: {
				comic: { body: [0xbaf0ff, 0x5a7a8a], cape: [0x9fe8ff, 0x3a5a68] },
				gritty: { body: [0xaab6ba, 0x5b6a72], cape: [0x8fa2aa, 0x3a464e] },
			},
			cloth: "gauze",
			cape: "gauze",
			panel: { half: 0 },
		},
	},
	{ id: "basalt", hero: "Basalt", name: "Standard", unlock: { kind: "start" } },
	{
		id: "basalt-ember",
		hero: "Basalt",
		name: "Ember",
		unlock: { kind: "days", n: 7 },
		colors: {
			primary: 0x2a2624,
			secondary: 0x141210,
			accent: 0xff6a1a,
			cape: { color: 0x3a1a10, lining: 0xff6a1a },
			gritty: {
				primary: 0x2a2624,
				secondary: 0x161412,
				accent: 0xa8582a,
				cape: { color: 0x241814, lining: 0x6a3018 },
			},
			smear: { on: 0xff7a1a, back: 0xb8b2c4, into: 0xffd36a },
		},
		make: {
			pattern: "cracks",
			inks: {
				comic: { body: [0xffb03a, 0xd8380e], cape: [0xffb03a, 0xd8380e] },
				gritty: { body: [0xf08a35, 0x9a3a16], cape: [0xe07a2c, 0x8a3212] },
			},
			rough: [0.5, 0.8],
			cloth: "hide",
			cape: "hide",
			panel: { half: 0 },
			iron: { color: 0x2c2522, metal: 0.5, rough: [0.4, 0.62] },
		},
	},
	{
		id: "basalt-verdigris",
		hero: "Basalt",
		name: "Verdigris",
		unlock: { kind: "ladder", rung: 8 },
		colors: {
			primary: 0x3a8a74,
			secondary: 0x2e2a22,
			accent: 0xc89a4a,
			cape: { color: 0x2e2a22, lining: 0x3a8a74 },
			gritty: {
				primary: 0x3a5e52,
				secondary: 0x22201c,
				accent: 0x8e7444,
				cape: { color: 0x22201c, lining: 0x2e4a40 },
			},
			smear: { on: 0xf08a34, back: 0x3fae8c, into: 0xffd27a },
		},
		make: {
			pattern: "scales",
			inks: {
				comic: { body: [0xe8b45a, 0xa8e0c8], cape: [0xc89a4a, 0x7ad0b4] },
				gritty: { body: [0xb08c50, 0x86ab9c], cape: [0x9a7a46, 0x4e7c6c] },
			},
			metal: [0.85, 0],
			rough: [0.32, 0.85],
			cloth: "bronze",
			panel: { half: 0 },
			iron: { color: 0x8e7444, metal: 0.8, rough: [0.3, 0.5] },
		},
	},
	{
		id: "basalt-slate",
		hero: "Basalt",
		name: "Slate",
		unlock: { kind: "trials", n: 6 },
		colors: {
			primary: 0x4a5a6e,
			secondary: 0x1e232a,
			accent: 0xe8e2d0,
			cape: { color: 0x1e232a, lining: 0x7a8ea8 },
			gritty: {
				primary: 0x3a4452,
				secondary: 0x1a1d22,
				accent: 0xaea795,
				cape: { color: 0x1a1d22, lining: 0x46546a },
			},
			smear: { on: 0x8c8ff0, back: 0xe8dcc0, into: 0xcfd4ff },
		},
		make: {
			pattern: "slabs",
			inks: {
				comic: { body: [0x8fa4bc, 0xf4efe0], cape: [0x46566a, 0xe8e2d0] },
				gritty: { body: [0x66727f, 0xcfcabb], cape: [0x3c4858, 0xaea795] },
			},
			cloth: "hide",
			panel: { half: 0 },
			iron: { color: 0x4a5058, metal: 0.35, rough: [0.45, 0.7] },
		},
	},
	{
		id: "basalt-gilt",
		hero: "Basalt",
		name: "Gilt",
		unlock: { kind: "golds", n: 8 },
		colors: {
			primary: 0x1e1e22,
			secondary: 0x101012,
			accent: 0xf2c84a,
			cape: { color: 0xf2c84a, lining: 0x6a5010 },
			gritty: {
				primary: 0x202024,
				secondary: 0x121214,
				accent: 0xa88a40,
				cape: { color: 0x7e6630, lining: 0x302610 },
			},
			smear: { on: 0xffc93a, back: 0x8a3fa0, into: 0xfff0a8 },
		},
		make: {
			pattern: "lattice",
			inks: {
				comic: { body: [0xf2c84a, 0xf2c84a], cape: [0xf2c84a, 0x1e1e22] },
				gritty: { body: [0xb8923f, 0xb8923f], cape: [0xb8923f, 0x17151a] },
			},
			metal: [0.9, 0.9],
			rough: [0.28, 0.28],
			cloth: "lacquer",
			cape: "satin",
			panel: { half: 0 },
			iron: { color: 0xa8842f, metal: 0.9, rough: [0.22, 0.4] },
		},
	},
	{
		id: "basalt-monolith",
		hero: "Basalt",
		name: "Monolith",
		unlock: { kind: "mastery", hero: "Basalt", level: 15 },
		colors: {
			primary: 0x1c1a20,
			secondary: 0x0c0b0e,
			accent: 0xff4ab0,
			cape: { color: 0x1c1a20, lining: 0xc02a80 },
			gritty: {
				primary: 0x1e1c22,
				secondary: 0x0e0d10,
				accent: 0x9a3a70,
				cape: { color: 0x1e1c22, lining: 0x5a1e40 },
			},
			smear: { on: 0xff4ab0, back: 0xe8f0ff, into: 0xff9ad8 },
		},
		make: {
			pattern: "line",
			inks: {
				comic: { body: [0xff4ab0, 0x8a1c5c], cape: [0xff4ab0, 0x8a1c5c] },
				gritty: { body: [0xcf4a98, 0x5a1c42], cape: [0xb8428a, 0x4a1836] },
			},
			rough: [0.35, 0.4],
			cloth: "lacquer",
			cape: "satin",
			panel: { half: 0 },
			iron: { color: 0x17151a, metal: 0.6, rough: [0.12, 0.26] },
		},
	},
	{
		id: "basalt-revenant",
		hero: "Basalt",
		name: "Revenant",
		unlock: { kind: "survival", waves: 14 },
		colors: {
			primary: 0xd8ccb0,
			secondary: 0x3a2a20,
			accent: 0xc0502a,
			cape: { color: 0x5a2a18, lining: 0xc0502a },
			gritty: {
				primary: 0x9a907c,
				secondary: 0x2a2018,
				accent: 0x8a4428,
				cape: { color: 0x44241a, lining: 0x7a3a22 },
			},
			smear: { on: 0xffb07a, back: 0x7ab0ff, into: 0xffe0c0 },
		},
		make: {
			pattern: "wraps",
			inks: {
				comic: { body: [0x2a1c14, 0xc0502a], cape: [0x2a120a, 0xe0703a] },
				gritty: { body: [0x1b1511, 0x80452a], cape: [0x140d0a, 0x8e4c2c] },
			},
			cloth: "linen",
			cape: "linen",
			panel: { half: 0 },
			iron: { color: 0x6a3a24, metal: 0.3, rough: [0.7, 0.95] },
		},
	},
	{ id: "vesper", hero: "Vesper", name: "Standard", unlock: { kind: "start" } },
	{
		id: "vesper-afterglow",
		hero: "Vesper",
		name: "Afterglow",
		unlock: { kind: "win", level: "hard", hero: "Vesper" },
		colors: {
			primary: 0x6a2a55,
			secondary: 0x1e1a24,
			accent: 0xffb0d8,
			cape: { color: 0xf2a0c8, lining: 0x6a2a55 },
			gritty: {
				primary: 0x4f2a44,
				secondary: 0x1d1a20,
				accent: 0xb07a92,
				cape: { color: 0xa0687e, lining: 0x3a1f32 },
			},
			smear: { on: 0xff8cff, back: 0x8fd0ff, into: 0xffd6f6 },
		},
		make: {
			pattern: "fade",
			inks: {
				comic: { body: [0xff9ac8, 0xffe0ee], cape: [0x6a2a55, 0xffe6f2] },
				gritty: { body: [0xb8728c, 0xdfb9c2], cape: [0x42223a, 0xdcb2bc] },
			},
			cloth: "satin",
			cape: "satin",
			panel: { half: 0 },
		},
	},
	{
		id: "vesper-firefly",
		hero: "Vesper",
		name: "Firefly",
		unlock: { kind: "medals", n: 12 },
		colors: {
			primary: 0x26302a,
			secondary: 0x161a17,
			accent: 0xc8ff3a,
			cape: { color: 0xd8f06a, lining: 0x26302a },
			gritty: {
				primary: 0x2a312b,
				secondary: 0x181b18,
				accent: 0x9ab84a,
				cape: { color: 0x9aa85a, lining: 0x262c22 },
			},
			smear: { on: 0xa3ff19, back: 0x9a6bff, into: 0xeaffb0 },
		},
		make: {
			pattern: "sparks",
			inks: {
				comic: { body: [0xd8ff5a, 0x5a7a2a], cape: [0x26302a, 0x6a8a3a] },
				gritty: { body: [0xc6dc62, 0x55692f], cape: [0x222a20, 0x5f6c38] },
			},
			cloth: "gauze",
			panel: { half: 0 },
		},
	},
	{
		id: "vesper-nocturne",
		hero: "Vesper",
		name: "Nocturne",
		unlock: { kind: "mastery", hero: "Vesper", level: 15 },
		colors: {
			primary: 0x1c2350,
			secondary: 0x0f1222,
			accent: 0xd8e0ff,
			cape: { color: 0xd8dde8, lining: 0x1c2350 },
			gritty: {
				primary: 0x1f2540,
				secondary: 0x121420,
				accent: 0x9aa2b8,
				cape: { color: 0x9aa0ad, lining: 0x1a1f36 },
			},
			smear: { on: 0x2424e6, back: 0xe6eaf5, into: 0x8f8fff },
		},
		make: {
			pattern: "staves",
			inks: {
				comic: { body: [0xe8edff, 0xe8edff], cape: [0x1c2350, 0x1c2350] },
				gritty: { body: [0xb9c0d2, 0xb9c0d2], cape: [0x1c2138, 0x1c2138] },
			},
			metal: [0.6, 0.6],
			rough: [0.35, 0.35],
			cloth: "satin",
			panel: { half: 0.012, pipe: 0.002 },
		},
	},
];

/** A hero's suits, their own first. */
export function suitsFor(hero: string): Suit[] {
	return SUITS.filter((s) => s.hero === hero);
}

export function suitById(id: string | undefined): Suit | undefined {
	return SUITS.find((s) => s.id === id);
}

/** The hero in this suit (the same hero, coloured in another way; a suit for another hero changes nothing). */
export function wearing(def: FighterDef, suit: Suit | undefined): FighterDef {
	const c = suit?.colors;
	if (!c || suit.hero !== def.name) return def;
	const look: HeroLook = {
		...def.look,
		primary: c.primary,
		secondary: c.secondary,
		accent: c.accent,
		cape: def.look.cape ? { ...def.look.cape, color: c.cape.color, lining: c.cape.lining } : undefined,
		gritty: def.look.gritty
			? {
					...def.look.gritty,
					primary: c.gritty.primary,
					secondary: c.gritty.secondary,
					accent: c.gritty.accent,
					cape: c.gritty.cape,
				}
			: undefined,
		smear: c.smear,
		suit: suit.make,
	};
	return { ...def, look };
}

/** What's seen of a hero, in both looks: most of the body, and then the rest of their suit and their cape. */
function seen({ look }: FighterDef): { most: number[]; rest: number[] } {
	const cape = (c: { color: number } | undefined) => c?.color ?? look.primary;
	const plain = look.gritty ?? look;
	return {
		most: [look.primary, plain.primary],
		rest: [look.secondary, cape(look.cape), plain.secondary, cape(plain.cape)],
	};
}

/**
 * The same hero in the suit least like the one they have on, whether anybody has earned it or not: for when two people
 * have both chosen them, and each has to know which is theirs (whatever colours they can tell apart: see sight.ts).
 */
export function wornApart(def: FighterDef, hero: FighterDef): FighterDef {
	const on = seen(def);
	const apart = (other: FighterDef) => {
		const { most, rest } = seen(other);
		const trim = rest.map((c, i) => unlike(c, on.rest[i] ?? c)).reduce((sum, d) => sum + d, 0) / rest.length;
		return Math.min(...most.map((c, i) => unlike(c, on.most[i] ?? c))) + 0.2 * trim;
	};
	const others = suitsFor(hero.name).map((suit) => wearing(hero, suit));
	return others.reduce((best, other) => (apart(other) > apart(best) ? other : best), def);
}
