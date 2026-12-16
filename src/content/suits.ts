import type { FighterDef, HeroLook, Smear } from "./fighters";

/**
 * Suits a player can earn for their hero: new colours for the suit and the
 * cape, in both looks (the comic look's colours, and the gritty look's own,
 * muted and worn). Only colours: a suit never changes a hero's shape (their
 * cape's length and flare are checked against walls and floors) or anything
 * the fight reads. Each is earned by something done (see `unlock`).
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
	/** The ladder: this far up it (7 is the top). */
	| { kind: "ladder"; rung: number };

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
				primary: 0x8a4a58,
				secondary: 0x24161c,
				accent: 0xb09a60,
				cape: { color: 0x8a7444, lining: 0x3a301a },
			},
			smear: { on: 0xffd34a, back: 0xe85a8a, into: 0xffa07a },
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
	},
	{
		id: "basalt-verdigris",
		hero: "Basalt",
		name: "Verdigris",
		unlock: { kind: "ladder", rung: 7 },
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
	},
];

/** A hero's suits, their own first. */
export function suitsFor(hero: string): Suit[] {
	return SUITS.filter((s) => s.hero === hero);
}

export function suitById(id: string | undefined): Suit | undefined {
	return SUITS.find((s) => s.id === id);
}

/** The hero in this suit (the same hero, in other colours; a suit for another hero changes nothing). */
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
	};
	return { ...def, look };
}
