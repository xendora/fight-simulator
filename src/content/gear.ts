import type { CapeCut, Emblem } from "./fighters";

/**
 * What each named opponent wears over the body they have from one of the heroes, so that they're told apart by their outline
 * and not by their colours alone: things on the head, the shoulders and the limbs, and a cape cut their own way, or none.
 * It's only to be seen: their reach, and what hits them, are the body's, and so is all that's kept clear of the floor and the
 * walls (what they wear gives way instead: see `Gives`). A hero's own shape stays as it is: this is for those a player fights.
 *
 * What it looks like is made in src/paint/body/gear.ts. Here is what everything else goes by.
 */
export interface Gear {
	/** Whose: an opponent's id. */
	name: GearName;
	/** The body it's made for. */
	body: Emblem;
	/** Pieces of that body that aren't there with it. */
	without: readonly ("yoke" | "head")[];
	/**
	 * What sort of thing is on their head, and how big it was as a simple shape. (Nothing that's drawn goes by either any
	 * more. Taking them out would change the rules' own number, `rulesOf` in vite.config.ts, and no fight kept or sent till
	 * then would play again: so they can go with the next change that does that anyway.)
	 */
	head?: "cowl" | "mask" | "helm";
	snug?: number;
	/** Their cape (null: they wear none). */
	cape: CapeCut | null;
	/**
	 * How far out from the middle of a forearm and a shin what they wear there stands, near its first joint and at its end
	 * (metres): their cape keeps off that, and a blow on that arm or leg lands on it.
	 */
	stands?: Partial<Record<"fore" | "shin", readonly [number, number]>>;
	/** What its plates are of, where there's a lot of them (a hero's iron is as dark as their second colour): their colour, and, for what isn't steel, how much of a metal and how rough. */
	plates?: { color: number; metal?: number; rough?: readonly [number, number] };
	/** A shield down each forearm, which their guard takes blows on: which way it is from the arm (degrees round it: 0 is its front, 90 the outside, 180 behind), and how far out its face is (metres). */
	shield?: { turn: number; out: number };
}

export const GEAR_NAMES = ["tinder", "magpie", "bulwark", "clamp", "comet", "heron", "rampart", "nightjar"] as const;
export type GearName = (typeof GEAR_NAMES)[number];
/** What its painting is asked for by (see src/paint/easel.ts). */
export const gearPainting = (name: GearName): string => `gear ${name}`;

export const GEAR = {
	// Reckless: nothing to catch the wind, and on fire: tongues of flame along the head and flaring off the gauntlets and boots.
	tinder: { name: "tinder", body: "chevron", without: ["yoke"], cape: null },
	// A thief of whatever's lying about: a beak, a ruff of feathers, more down the forearms, and a tail coat's two long tails.
	magpie: {
		name: "magpie",
		body: "chevron",
		without: ["yoke"],
		cape: { length: 1.28, width: 0.8, flare: 1.1, folds: 4, hem: [1, 0.96, 0.76, 0.4, 0.76, 0.96, 1] },
	},
	// All guard: a slab of a shield down each forearm, a collar up to the chin, and plates over the shoulders and thighs.
	bulwark: {
		name: "bulwark",
		body: "diamond",
		without: ["yoke"],
		cape: null,
		plates: { color: 0x6c7268 },
		shield: { turn: 205, out: 0.115 },
	},
	// All grip: gauntlets and boots like vices, and a cage of bars round a neck you couldn't get hold of.
	clamp: {
		name: "clamp",
		body: "diamond",
		without: ["yoke"],
		cape: null,
		snug: 0.8,
		plates: { color: 0x605e6a },
		stands: { fore: [0.104, 0.1], shin: [0.105, 0.104] },
	},
	// Never still: fins swept back off the head and the forearms, and a short cape that flies.
	comet: {
		name: "comet",
		body: "chevron",
		without: [],
		cape: { length: 0.52, width: 0.9, flare: 1.9, folds: 5, hem: [0.7, 0.86, 1, 1, 1, 0.86, 0.7] },
	},
	// A fencer, with a wading bird's plume: no hood, flared gloves and boots, and half a cape off one shoulder.
	heron: {
		name: "heron",
		body: "star",
		without: ["head"],
		head: "cowl",
		cape: { length: 0.86, width: 0.9, flare: 1.1, folds: 4, hem: [1, 0.96, 0.86, 0.72, 0.58, 0.46, 0.36] },
		stands: { fore: [0.105, 0.055], shin: [0.122, 0.055] },
	},
	// A castle wall: battlements on the shoulders, a flat-topped helm, and a cape that hangs like a curtain.
	rampart: {
		name: "rampart",
		body: "diamond",
		without: ["head"],
		head: "helm",
		cape: { length: 1.16, width: 1.06, flare: 1.02, folds: 7 },
		plates: { color: 0x54575b, metal: 0.1, rough: [0.62, 0.88] },
	},
	// The one who watches: a fan of a collar standing up behind the head, and a ragged cape to the ankles, wide as wings.
	nightjar: {
		name: "nightjar",
		body: "chevron",
		without: ["head"],
		head: "mask",
		cape: { length: 1.26, width: 1.1, flare: 2.1, folds: 7, hem: [0.8, 1, 0.88, 1, 0.9, 1, 0.78] },
	},
} as const satisfies Readonly<Record<GearName, Gear>>;
