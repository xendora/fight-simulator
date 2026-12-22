/**
 * Street furniture: things that get knocked about, dented, snapped, blown
 * up and thrown. Sizes are half-extents of the collision box in metres,
 * health is in health points (like fighters'), mass in kg.
 */

export type PropKind =
	| "car"
	| "van"
	| "lamp"
	| "light"
	| "barrier"
	| "crate"
	| "bin"
	| "barrel"
	| "hydrant"
	| "bench"
	| "pump"
	| "person";

/** What it's made of: how it sounds, and what flies off it. */
export type PropMaterial = "metal" | "concrete" | "wood" | "soft";

export interface PropSpec {
	kind: PropKind;
	half: { x: number; y: number; z: number };
	mass: number;
	/** Damage it takes before it breaks. */
	health: number;
	/**
	 * Fixed in place until broken (a lamp post stands until snapped);
	 * otherwise a loose body that can be shoved, rolled and flipped.
	 */
	anchored: boolean;
	/** Units of X it hits a fighter for when it strikes them flying. */
	weight: number;
	material: PropMaterial;
	/**
	 * What happens when its health runs out: a vehicle is wrecked (and stays
	 * where it is, still solid), a post snaps and falls, anything else is
	 * smashed and gone.
	 */
	breaks: "wreck" | "snap" | "smash";
	/** Who can pick it up: nobody, only the strong (see THROW.strength), or anyone. */
	lift: "no" | "strong" | "anyone";
	/** Speed across the ground when thrown, m/s (heavier goes slower). */
	throwSpeed: number;
	/** How well it grips the road (tyres and smooth undersides slide). */
	friction: number;
	/** Thrown at a fighter it leaves them dazed for this many ticks (and on their feet), not knocked back. */
	stuns?: number;
	/**
	 * It blows up once broken: `fuse` ticks later (burning meanwhile), with a
	 * blast `radius` metres across worth `damage` units of X at its heart.
	 */
	explodes?: { fuse: number; radius: number; damage: number };
}

const spec = (s: PropSpec) => s;

export const PROP_SPECS: Readonly<Record<PropKind, PropSpec>> = {
	car: spec({
		kind: "car",
		half: { x: 0.95, y: 0.72, z: 2.15 },
		mass: 1300,
		health: 320,
		anchored: false,
		weight: 4,
		material: "metal",
		breaks: "wreck",
		lift: "anyone",
		throwSpeed: 11,
		friction: 0.45,
		explodes: { fuse: 50, radius: 5.5, damage: 2.5 },
	}),
	van: spec({
		kind: "van",
		half: { x: 1.05, y: 1.0, z: 2.5 },
		mass: 2200,
		health: 420,
		anchored: false,
		weight: 5,
		material: "metal",
		breaks: "wreck",
		lift: "strong",
		throwSpeed: 9,
		friction: 0.45,
		explodes: { fuse: 50, radius: 6.5, damage: 3 },
	}),
	// (Posts and hydrants give way to any body flung into them: nothing thin stops a flying fighter dead.)
	lamp: spec({
		kind: "lamp",
		half: { x: 0.12, y: 2.6, z: 0.12 },
		mass: 150,
		health: 40,
		anchored: true,
		weight: 2,
		material: "metal",
		breaks: "snap",
		lift: "no",
		throwSpeed: 13,
		friction: 0.7,
	}),
	// A traffic light: a shorter, stouter post.
	light: spec({
		kind: "light",
		half: { x: 0.13, y: 2.2, z: 0.13 },
		mass: 180,
		health: 40,
		anchored: true,
		weight: 2,
		material: "metal",
		breaks: "snap",
		lift: "no",
		throwSpeed: 13,
		friction: 0.7,
	}),
	barrier: spec({
		kind: "barrier",
		half: { x: 0.9, y: 0.42, z: 0.28 },
		mass: 220,
		health: 140,
		anchored: false,
		weight: 1.5,
		material: "concrete",
		breaks: "smash",
		lift: "anyone",
		throwSpeed: 14,
		friction: 0.7,
	}),
	crate: spec({
		kind: "crate",
		half: { x: 0.38, y: 0.38, z: 0.38 },
		mass: 35,
		health: 90,
		anchored: false,
		weight: 1,
		material: "wood",
		breaks: "smash",
		lift: "anyone",
		throwSpeed: 17,
		friction: 0.7,
	}),
	// A litter bin: light, and soon flattened.
	bin: spec({
		kind: "bin",
		half: { x: 0.3, y: 0.48, z: 0.3 },
		mass: 22,
		health: 45,
		anchored: false,
		weight: 0.8,
		material: "metal",
		breaks: "smash",
		lift: "anyone",
		throwSpeed: 18,
		friction: 0.6,
	}),
	// A drum of fuel: it goes up almost as soon as it's broken, wherever it is by then.
	barrel: spec({
		kind: "barrel",
		half: { x: 0.32, y: 0.46, z: 0.32 },
		mass: 45,
		health: 35,
		anchored: false,
		weight: 1.2,
		material: "metal",
		breaks: "smash",
		lift: "anyone",
		throwSpeed: 16,
		friction: 0.6,
		explodes: { fuse: 5, radius: 4.2, damage: 2 },
	}),
	// A fire hydrant: broken off, the main under it sprays for the rest of the fight.
	hydrant: spec({
		kind: "hydrant",
		half: { x: 0.2, y: 0.4, z: 0.2 },
		mass: 90,
		health: 40,
		anchored: true,
		weight: 1.5,
		material: "metal",
		breaks: "smash",
		lift: "no",
		throwSpeed: 13,
		friction: 0.7,
	}),
	// A bystander, picked up off the street (see sim/crowd.ts): only a prop while carried or in the air.
	// Thrown at someone they daze them; nothing breaks them, and they run off after.
	person: spec({
		kind: "person",
		half: { x: 0.25, y: 0.85, z: 0.25 },
		mass: 70,
		health: 1e9,
		anchored: false,
		weight: 1.5,
		material: "soft",
		breaks: "wreck",
		lift: "anyone",
		throwSpeed: 15,
		friction: 0.7,
		stuns: 70,
	}),
	// A petrol pump, bolted to its island: a strong blow breaks it open, it catches, and
	// a moment later the fuel under it goes up, harder and wider than a car (and sets off the
	// pumps beside it, and whatever else is in reach).
	pump: spec({
		kind: "pump",
		half: { x: 0.42, y: 0.9, z: 0.28 },
		mass: 400,
		health: 70,
		anchored: true,
		weight: 3,
		material: "metal",
		breaks: "smash",
		lift: "no",
		throwSpeed: 10,
		friction: 0.6,
		explodes: { fuse: 30, radius: 8, damage: 3.5 },
	}),
	bench: spec({
		kind: "bench",
		half: { x: 0.85, y: 0.4, z: 0.28 },
		mass: 70,
		health: 90,
		anchored: false,
		weight: 1.5,
		material: "wood",
		breaks: "smash",
		lift: "anyone",
		throwSpeed: 14,
		friction: 0.7,
	}),
};

export interface PropDef {
	kind: PropKind;
	/** Ground position (the prop rests on the ground there) and facing (radians about up). */
	at: { x: number; z: number };
	yaw: number;
	/** Car paint, or other tint. */
	color?: number;
}

const TAXI = 0xf2c21a;
/** Where the petrol station's pumps stand: two islands, along the street, under its canopy (see `cityArena`). */
export const PUMPS = [
	{ x: -1.5, z: 17 },
	{ x: 1.5, z: 17 },
	{ x: -1.5, z: 20 },
	{ x: 1.5, z: 20 },
] as const;
const QUARTER = Math.PI / 2;

/**
 * Props round the plaza and along the streets: a block in the middle of the
 * day, with traffic stopped where it stood. (The first eighteen keep their
 * order and places: tests find them by it.)
 */
export function cityProps(): PropDef[] {
	const props: PropDef[] = [
		// Parked cars along the streets.
		{ kind: "car", at: { x: 12.5, z: -5.5 }, yaw: 0, color: 0xc0392b },
		{ kind: "car", at: { x: -12.5, z: 6.5 }, yaw: Math.PI, color: 0x2f6db3 },
		{ kind: "car", at: { x: 6, z: 12.5 }, yaw: QUARTER, color: 0xe2b23a },
		{ kind: "car", at: { x: -7.5, z: -12.5 }, yaw: -QUARTER, color: 0x3d8f5a },
		// Lamp posts at the corners of the plaza.
		{ kind: "lamp", at: { x: 11.2, z: 11.2 }, yaw: Math.PI * 0.25 },
		{ kind: "lamp", at: { x: -11.2, z: 11.2 }, yaw: Math.PI * 0.75 },
		{ kind: "lamp", at: { x: 11.2, z: -11.2 }, yaw: -Math.PI * 0.25 },
		{ kind: "lamp", at: { x: -11.2, z: -11.2 }, yaw: -Math.PI * 0.75 },
		// Concrete barriers.
		{ kind: "barrier", at: { x: -3, z: 13.5 }, yaw: 0 },
		{ kind: "barrier", at: { x: 15, z: 2 }, yaw: QUARTER },
		{ kind: "barrier", at: { x: -15.5, z: -2 }, yaw: QUARTER },
		// Crates by the warehouse and at the plaza's edges.
		{ kind: "crate", at: { x: 8.5, z: -8.5 }, yaw: 0.3 },
		{ kind: "crate", at: { x: -8.8, z: 8.4 }, yaw: -0.2 },
		{ kind: "crate", at: { x: 13.5, z: 13.8 }, yaw: 0.1 },
		{ kind: "crate", at: { x: 14.4, z: 13.9 }, yaw: 0.5 },
		{ kind: "crate", at: { x: 12.6, z: 13.5 }, yaw: 0 },
		// And either side of the kiosk, by where fights start.
		{ kind: "crate", at: { x: -5.6, z: -19.6 }, yaw: 0.25 },
		{ kind: "crate", at: { x: 5.8, z: -19.4 }, yaw: -0.4 },

		// Traffic, stopped in the streets round the plaza: cars, taxis and vans.
		{ kind: "car", at: { x: 12.4, z: 1.2 }, yaw: 0, color: TAXI },
		{ kind: "van", at: { x: 12.6, z: 7.6 }, yaw: 0, color: 0xe8e4da },
		{ kind: "car", at: { x: -12.4, z: -0.6 }, yaw: Math.PI, color: TAXI },
		{ kind: "van", at: { x: -12.7, z: -7.4 }, yaw: Math.PI, color: 0x35506b },
		{ kind: "car", at: { x: 0.5, z: 12.3 }, yaw: QUARTER, color: 0x8e44ad },
		{ kind: "car", at: { x: -7.6, z: 12.7 }, yaw: QUARTER, color: TAXI },
		{ kind: "car", at: { x: 8.6, z: -12.6 }, yaw: -QUARTER, color: 0x7f8c8d },
		// ...and in the back streets, behind the buildings.
		{ kind: "car", at: { x: 27.2, z: -8 }, yaw: 0, color: 0x2c3e50 },
		{ kind: "van", at: { x: -27.3, z: 9 }, yaw: Math.PI, color: 0xb5651d },
		{ kind: "car", at: { x: 10, z: 27.3 }, yaw: QUARTER, color: TAXI },
		{ kind: "car", at: { x: -12, z: -27.2 }, yaw: -QUARTER, color: 0xc0392b },

		// Traffic lights where the streets meet.
		{ kind: "light", at: { x: 13.7, z: 12.6 }, yaw: Math.PI * 1.25 },
		{ kind: "light", at: { x: -13.6, z: 13.6 }, yaw: Math.PI * 0.75 },
		{ kind: "light", at: { x: -13.6, z: -13.6 }, yaw: Math.PI * 0.25 },
		{ kind: "light", at: { x: 13.4, z: -11.6 }, yaw: -Math.PI * 0.25 },
		// More lamp posts, down the back streets.
		{ kind: "lamp", at: { x: 26, z: 11 }, yaw: -QUARTER },
		{ kind: "lamp", at: { x: -26, z: -11 }, yaw: QUARTER },
		{ kind: "lamp", at: { x: -6.5, z: 26.5 }, yaw: Math.PI },
		// Hydrants on the pavements.
		{ kind: "hydrant", at: { x: 11.7, z: 4.6 }, yaw: 0 },
		{ kind: "hydrant", at: { x: -11.7, z: -4.2 }, yaw: 0 },
		{ kind: "hydrant", at: { x: -4.6, z: 11.7 }, yaw: 0 },
		{ kind: "hydrant", at: { x: 16.2, z: -12.4 }, yaw: 0 },
		// Litter bins.
		{ kind: "bin", at: { x: 10.3, z: -7.9 }, yaw: 0 },
		{ kind: "bin", at: { x: -10.5, z: 9.6 }, yaw: 0 },
		{ kind: "bin", at: { x: 9.8, z: 9.7 }, yaw: 0 },
		{ kind: "bin", at: { x: -9.7, z: -9.8 }, yaw: 0 },
		{ kind: "bin", at: { x: 2.6, z: 10.4 }, yaw: 0 },
		{ kind: "bin", at: { x: -16, z: 8.6 }, yaw: 0 },
		// Benches in the plaza.
		{ kind: "bench", at: { x: 0, z: 8.6 }, yaw: Math.PI },
		{ kind: "bench", at: { x: 8.2, z: -2.6 }, yaw: -QUARTER },
		{ kind: "bench", at: { x: -8.6, z: -1.2 }, yaw: QUARTER },
		{ kind: "bench", at: { x: -1.5, z: -9.4 }, yaw: 0 },
		// Fuel drums: by the warehouse, the petrol station and the diner, and one behind the kiosk.
		{ kind: "barrel", at: { x: 11.6, z: 15.6 }, yaw: 0 },
		{ kind: "barrel", at: { x: 12.2, z: 16.7 }, yaw: 0 },
		{ kind: "barrel", at: { x: -6.3, z: 20 }, yaw: 0 },
		{ kind: "barrel", at: { x: 6.3, z: 20.4 }, yaw: 0 },
		{ kind: "barrel", at: { x: 16, z: 6.2 }, yaw: 0 },
		{ kind: "barrel", at: { x: 4.7, z: -22.2 }, yaw: 0 },
		{ kind: "barrel", at: { x: -15.9, z: -11.6 }, yaw: 0 },
		// ...and a few left out in the plaza and by where fights start, for whoever gets to them first.
		{ kind: "barrel", at: { x: 6.4, z: -14.4 }, yaw: 0 },
		{ kind: "barrel", at: { x: -6.6, z: -15 }, yaw: 0 },
		{ kind: "barrel", at: { x: 3.6, z: 2.4 }, yaw: 0 },
		{ kind: "barrel", at: { x: -2.6, z: -4.2 }, yaw: 0 },
		// More crates and barriers.
		{ kind: "crate", at: { x: 16.3, z: -10.8 }, yaw: 0.2 },
		{ kind: "crate", at: { x: -10.3, z: 15.3 }, yaw: -0.3 },
		{ kind: "crate", at: { x: -15.8, z: 2.2 }, yaw: 0.1 },
		{ kind: "crate", at: { x: -15.9, z: 3.4 }, yaw: 0.6 },
		{ kind: "crate", at: { x: 6.6, z: 17.4 }, yaw: 0 },
		{ kind: "barrier", at: { x: 2.5, z: -27 }, yaw: 0 },
		{ kind: "barrier", at: { x: -27.4, z: -3 }, yaw: QUARTER },
		{ kind: "barrier", at: { x: 27.4, z: 4 }, yaw: QUARTER },
		// The petrol station's pumps, two to an island under its canopy, and a car filling up between them.
		...PUMPS.map((at) => ({ kind: "pump" as const, at, yaw: 0 })),
		{ kind: "car", at: { x: 0.6, z: 18.5 }, yaw: QUARTER, color: 0x9aa3ab },
	];
	return props;
}

/** Picking things up and throwing them. Frames are ticks, speeds m/s. */
export const THROW = {
	/** How far past touching a prop can be and still be picked up. */
	reach: 0.9,
	/** Picking up is only possible with the opponent at least this far away (closer, it's a grab). */
	clearOf: 2.4,
	/** A fighter at least this strong (power) can lift what only the strong can (a van). */
	strength: 1.04,
	/** Frames bending down to lift it overhead. */
	lift: 16,
	/** Walking speed while carrying, as a share of running. */
	carrySpeed: 0.65,
	/** Frames of the throw, and the one it leaves the hands on. */
	throwFrames: 22,
	release: 10,
	/** It's thrown a little ahead of someone on the move: where they'd be by then, but no further than this (metres). */
	lead: 0.9,
	/** A throw stays dangerous until it slows to this, or this many frames pass. */
	deadlySpeed: 4,
	deadlyFrames: 150,
	/** Hitting a fighter: damage scales with speed, between these shares of the prop's weight in X. */
	speedFactor: [0.6, 1.3] as const,
	/** Light things stagger (frames); heavy ones knock down. */
	stagger: 24,
	/** It hits once it's this near their body (metres): touching. */
	touch: 0.01,
	/**
	 * What it does after, by its weight against theirs: someone standing up to one counts as `stand` kg
	 * (`braced` times that behind a guard). Something weightless would spring back off them with `bounce` of its
	 * speed and a `hop` (m/s); something endlessly heavy would go on with `roll` of it. So a crate comes back, a
	 * barrier stops dead, and a car rolls on after them, turning over at `spin` of what it was. They're sent off
	 * ahead of it: at `off` times its speed, and `up` (m/s), by the same weight, and never more slowly than `least`.
	 */
	stand: 800,
	braced: 4,
	bounce: 0.25,
	roll: 0.7,
	hop: 2.5,
	spin: 0.4,
	off: 1.3,
	up: [5, 7] as const,
	least: 6,
	/**
	 * A bystander is held by the neck, in one hand: the hand is this far ahead of the fighter and this
	 * high (metres, for a fighter of standard size), and `at` is how far up a bystander their neck is.
	 */
	neck: { reach: 0.52, height: 1.7, at: 1.42 },
} as const;

/**
 * What a fighter carries is solid to walls, like they are: see `Sim.carryTo`.
 * Against one it stays where it fits and slides back over their head, and
 * they can't walk on past where their hands would leave it.
 */
export const CARRY = {
	/** It can be this far from over their head: its narrower half, less this (metres), so their hands stay under it... */
	margin: 0.15,
	/** ...or this, if that is less (something small). */
	least: 0.15,
	/** And this much lower than they'd hold it (under a ceiling). */
	low: 0.12,
	/** Further off than that by this (pulled, or lifted where there's no room for it), it's out of their hands. */
	lost: 0.25,
	/**
	 * Moving, it counts as this much smaller all round (so that what it only touches isn't in its way), and is
	 * kept this far off what stops it: more than the corners of the smaller box are short by at any angle,
	 * and than a chunk's collider is smaller than the wall drawn (`SMASH.inset`).
	 */
	skin: 0.03,
	gap: 0.08,
	/** Stopped, it's left this much further off again. */
	clear: 0.01,
	/** It turns to the way its carrier faces by no more than this a tick (radians): more than they turn by. */
	turn: 0.3,
} as const;

/**
 * Nothing rests on a fighter. A prop that comes down on one (a van dropped
 * as its carrier is hit, a car a blast tumbles onto them) gives way: see
 * `Sim.offFighters`.
 */
export const ON_FIGHTER = {
	/** It is on them once it's this deep in their body (metres)... */
	depth: 0.1,
	/** ...or bearing on the top of their head: this near the crown (a share of their radius, plus metres). */
	crown: 0.3,
	slack: 0.03,
	/** It leaves them fast enough to be clear of them in this long (seconds), along the ground, and at this upward (m/s). */
	within: 0.4,
	up: 1.5,
} as const;

/** What a fighter can pick up. A van, only the strong; a car, either of them (they're superheroes). */
export function canLift(kind: PropKind, power: number): boolean {
	const lift = PROP_SPECS[kind].lift;
	return lift === "anyone" || (lift === "strong" && power >= THROW.strength);
}

/** A blast from something blowing up (a car, a fuel drum, a petrol pump). */
export const BLAST = {
	/** At the rim, a blast does this share of what it does at its heart. */
	edge: 0.4,
	/** How fast it throws a fighter: along the ground and up, m/s, at its heart (before their weight). */
	fling: [11, 8] as const,
	/** Blocked (guarding, facing it): this share of the damage gets through, and they keep their feet. */
	guarded: 0.35,
	/** Building chunks within this share of its radius are blown out. */
	wreckShare: 0.75,
	/** How fast the pieces fly, m/s. */
	debrisSpeed: 14,
	/** Other props are thrown at this speed (m/s) at its heart, whatever they weigh, and hurt by its damage. */
	propFling: 7,
} as const;
