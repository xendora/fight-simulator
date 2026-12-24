import type { BuildingUse, FittingKind } from "./city";

/**
 * What's in the rooms of each kind of building, so that whoever is sent in
 * through a wall lands in a diner, a bank or somebody's kitchen. All of it is
 * data: `fitOut` in city.ts finds each thing its place, and what each piece
 * looks like is in render/furniture.ts.
 *
 * What's taller than a person's chest is no deeper than half a metre or so:
 * indoors the camera is often between the fight and a wall at its back, and
 * comes no nearer to that than this, so nothing there stands in its way.
 */

/**
 * What has things on it, or in it: each of them in a room has its own (`ChunkDef.tint` says which). Of the rest,
 * what's in a set together is all one colour.
 */
export const STOCKED: ReadonlySet<FittingKind> = new Set<FittingKind>([
	"shelf",
	"coffee",
	"plant",
	"cooker",
	"till",
	"goods",
	"chiller",
	"cartons",
	"display",
	"rack",
	"stall",
	"desk",
	"racking",
	"pallet",
]);

/**
 * One piece of a set: what it is, how far along the wall from the set's middle, and how far out from the wall its own
 * back is (metres); and which way it's turned, if not into the room (quarter turns: 1 along the wall, toward the end of
 * it `along` counts up to, 2 to the wall, 3 back along it).
 */
export type Piece = readonly [kind: FittingKind, along: number, out: number, turn?: 0 | 1 | 2 | 3];

export interface FittingSet {
	/** The first of them is what it's for, and has to fit. The rest go with it where there's room for them. */
	pieces: readonly Piece[];
	/** It goes by the middle of a wall, or out in the middle of the floor. (If neither, along a wall from a corner.) */
	at?: "wall" | "floor";
	/** With fewer of them than this it's no use to anyone, and is left out. */
	least?: number;
	/** Which set to have in its place, where there's no room for it. */
	or?: string;
}

/** Things that go together. */
export const SETS = {
	/** A sofa, with a low table on a rug in front of it. */
	lounge: {
		pieces: [
			["sofa", 0, 0],
			["rug", 0, 0.9],
			["coffee", 0, 1.2],
		],
		at: "wall",
	},
	/** A bed, with a lamp on a cupboard either side of it. */
	double: {
		pieces: [
			["bed", 0, 0],
			["bedside", -0.95, 0],
			["bedside", 0.95, 0],
		],
		at: "wall",
		or: "sideways",
	},
	/** The same, with its side to the wall. */
	sideways: {
		pieces: [
			["bed", 0, 0, 1],
			["bedside", -1.25, 0],
			["bedside", 1.25, 0],
		],
	},
	/** A kitchen's sink and cooker, side by side, and the fridge. */
	units: {
		pieces: [
			["sink", 0, 0],
			["cooker", 0.93, 0],
			["fridge", -0.98, 0],
		],
	},
	/** A table, and a chair at either end of it. */
	dining: {
		pieces: [
			["table", 0, 0],
			["chair", -0.93, 0.15, 1],
			["chair", 0.93, 0.15, 3],
		],
		at: "wall",
	},
	/** A desk against the wall, and the chair at it. */
	workplace: {
		pieces: [
			["desk", 0, 0],
			["swivel", 0, 0.76, 2],
		],
	},
	/** A table in the middle of the room, and four chairs round it. */
	conference: {
		pieces: [
			["table", 0, 0.64],
			["swivel", -0.33, 1.5, 2],
			["swivel", 0.33, 1.5, 2],
			["swivel", -0.33, 0],
			["swivel", 0.33, 0],
		],
		at: "floor",
		least: 3,
	},
	/** A diner's booth: a table out from the wall, a bench with a high back on each side of it. */
	booth: {
		pieces: [
			["booth", 0, 0],
			["settle", -0.64, 0, 1],
			["settle", 0.64, 0, 3],
		],
		least: 2,
	},
	/** Its counter, and the stools along it. */
	soda: {
		pieces: [
			["bar", 0, 0],
			["stool", 0, 0.7],
			["stool", -0.65, 0.7],
			["stool", 0.65, 0.7],
		],
		at: "wall",
	},
	/** A shop's aisle: shelves of goods back to back in the middle of the floor. */
	gondola: {
		pieces: [
			["goods", 0, 0.42],
			["goods", 0, 0, 2],
		],
		at: "floor",
		least: 2,
	},
	/** A warehouse's racks, two bays of them. */
	bays: {
		pieces: [
			["racking", -0.61, 0],
			["racking", 0.61, 0],
		],
	},
	/** Two loaded pallets, waiting in the middle of the floor. */
	loads: {
		pieces: [
			["pallet", -0.6, 0],
			["pallet", 0.6, 0],
		],
		at: "floor",
	},
	/** Seats for whoever is waiting. */
	waiting: {
		pieces: [
			["chair", 0, 0],
			["chair", -0.62, 0],
			["chair", 0.62, 0],
		],
		at: "wall",
	},
} as const satisfies Record<string, FittingSet>;

/** What goes in a room, by what the room is for, what names it first. (What there's no room for is left out.) */
export const ROOMS = {
	// Somebody's home.
	living: ["lounge", "telly", "shelf", "lamp", "plant"],
	bedroom: ["double", "wardrobe", "lamp"],
	kitchen: ["units", "dining", "counter"],
	bathroom: ["bath", "basin", "toilet"],
	landing: ["wardrobe", "shelf", "chair", "plant", "lamp", "cartons"],
	// A hotel's.
	lobby: ["reception", "lounge", "plant", "lamp"],
	guest: ["double", "telly", "wardrobe", "lamp"],
	// A shop's: by the door, the aisles behind, and what's kept at the back; and a kiosk's one room.
	shop: ["till", "gondola", "chiller", "goods", "goods"],
	aisles: ["gondola", "goods", "chiller", "goods", "goods"],
	stock: ["cartons", "goods", "cartons", "pallet", "counter"],
	kiosk: ["till", "rack", "chiller", "rack", "goods", "gondola"],
	books: ["display", "till", "shelf", "shelf", "shelf"],
	reading: ["shelf", "lounge", "shelf", "lamp", "shelf"],
	// A diner's.
	booths: ["booth", "booth", "booth", "plant"],
	soda: ["soda", "booth", "booth"],
	galley: ["grill", "units", "counter"],
	// A bank's, on the street.
	banking: ["teller", "teller", "waiting", "plant"],
	vault: ["safe", "safe", "cabinet", "cabinet", "cartons"],
	// An office's.
	desks: ["workplace", "workplace", "cabinet", "plant"],
	meeting: ["conference", "plant", "cabinet", "telly"],
	foyer: ["waiting", "cabinet", "plant", "cartons"],
	// A warehouse's hall.
	depot: ["bays", "bays", "loads", "bays", "workplace", "bays", "jack", "cartons", "pallet", "cartons"],
} as const satisfies Record<string, readonly (keyof typeof SETS | FittingKind)[]>;

export type RoomKind = keyof typeof ROOMS;

/**
 * What each kind of building's rooms are for, a storey at a time (the last of them again on every storey above it). On
 * the ground floor the first of them is the one the street door opens into, and so on by how far each is from it. Where
 * every storey is alike, they come one place on at each, so no two of a kind are over each other.
 */
export const KITS = {
	flats: [["living", "bedroom", "kitchen", "bathroom"]],
	hotel: [["lobby"], ["guest"]],
	grocer: [["shop", "aisles", "aisles", "stock"]],
	kiosk: [["kiosk"]],
	station: [["shop", "stock"]],
	books: [["books"], ["reading"]],
	diner: [["soda", "booths", "booths", "galley"]],
	bank: [
		["banking", "banking", "desks", "vault"],
		["desks", "meeting", "desks", "desks"],
		["meeting", "desks", "desks", "desks"],
	],
	// (The bank's lower wing: the vault, and more offices.)
	strongroom: [
		["vault", "desks"],
		["desks", "desks"],
	],
	offices: [["desks", "desks", "meeting", "desks"]],
	depot: [["depot"]],
} as const satisfies Record<string, readonly (readonly RoomKind[])[]>;

export type Kit = keyof typeof KITS;

/** What the room with the stairs in it is instead, in a building with others on the same storey for all of that. */
export const BY_STAIRS: Partial<Record<Kit, RoomKind>> = { flats: "landing", bank: "foyer", offices: "foyer" };

/** What a building has in it if nobody says otherwise, by what it's for. */
export const KIT_OF: Record<BuildingUse, Kit> = { home: "flats", office: "offices", shop: "grocer", store: "depot" };
