/**
 * Street furniture: things that get knocked about, dented, snapped, blown
 * up and thrown. Sizes are half-extents of the collision box in metres,
 * health is in health points (like fighters'), mass in kg.
 */

import * as maths from "../maths";
import { INSETS } from "./streetMarks";
import type { SwingId } from "./swings";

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
	| "bike"
	| "cover"
	| "junction"
	| "trestle"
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
	/** Who can pick it up: nobody, only the strong (see `FighterDef.strong`), or anyone. */
	lift: "no" | "strong" | "anyone";
	/** Speed across the ground when thrown, m/s (heavier goes slower). */
	throwSpeed: number;
	/**
	 * Swung at someone (Punch, holding it): which way (see SWINGS in swings.ts), and the units of X it does. Left out:
	 * it's only ever thrown (a drum of fuel, a bystander).
	 */
	swing?: { how: SwingId; damage: number };
	/**
	 * Where the palms go under it, held up over somebody's head (metres; see `HOLD`): how far below its middle its
	 * underside is there (a car's floor is well over the bottom of its wheels, and a bench is held by its seat), and how
	 * far out to each side of its middle they are (along a post, which lies level: one hand ahead of the other). Left
	 * out: nobody holds it like that (a bystander is held by the neck).
	 */
	palms?: { under: number; apart: number };
	/** The same whichever way round it's turned. */
	round?: boolean;
	/** How well it grips the road (tyres and smooth undersides slide). */
	friction: number;
	/**
	 * It falls this many times as fast as other loose things do. (A crate's fall is a real one, but nobody else's is:
	 * the two of them come down at three times that. Falling as a crate does, a car hung in the air beside them like a
	 * balloon.) Bearing down on the street so much harder, it'd stop short, so its `friction` is all there is to hold it.
	 */
	falls?: number;
	/** Thrown at a fighter it leaves them dazed for this many ticks (and on their feet), not knocked back. */
	stuns?: number;
	/**
	 * It blows up once broken: `fuse` ticks later (burning meanwhile), with a
	 * blast `radius` metres across worth `damage` units of X at its heart.
	 */
	explodes?: { fuse: number; radius: number; damage: number };
	/** Thrown, it bursts on the first thing it meets, whatever that is. */
	bursts?: true;
	/** Never lobbed: it's slung down at the street in front of them, to slide on into their legs (see SLING). */
	slung?: true;
	/** Carried on the arm, not overhead: with Block it's held up for a shield, and it's thrown flat (see SHIELD). */
	shield?: true;
	/** Let into the street where it was put, flush with it: in nobody's way, till it's pulled out or blown out. */
	set?: true;
	/**
	 * Full of live cable. Broken open, it crackles for `fuse` ticks and then goes off, through everyone with a foot on the
	 * ground within `radius` metres of it: they stand there dazed for `stuns` ticks, and it hurts (`damage`, units of X).
	 * A body flung into it takes all of it at once.
	 */
	shocks?: { fuse: number; radius: number; stuns: number; damage: number };
}

const spec = (s: PropSpec) => s;

export const PROP_SPECS: Readonly<Record<PropKind, PropSpec>> = {
	car: spec({
		kind: "car",
		half: { x: 0.95, y: 0.72, z: 2.15 },
		mass: 1300,
		health: 320,
		anchored: false,
		weight: 4.5,
		material: "metal",
		breaks: "wreck",
		lift: "anyone",
		// (Its floor's two rails, between the wheels.)
		palms: { under: 0.54, apart: 0.42 },
		swing: { how: "down", damage: 3.5 },
		throwSpeed: 15,
		friction: 0.25,
		falls: 2.3,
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
		palms: { under: 0.75, apart: 0.4 },
		swing: { how: "down", damage: 4 },
		throwSpeed: 13,
		friction: 0.25,
		falls: 2.3,
		explodes: { fuse: 50, radius: 6.5, damage: 3 },
	}),
	// (Posts and hydrants give way to any body flung into them: nothing thin stops a flying fighter dead. Snapped off,
	// a post can be picked up: see `Props.loose`.)
	lamp: spec({
		kind: "lamp",
		half: { x: 0.12, y: 2.6, z: 0.12 },
		mass: 150,
		health: 40,
		anchored: true,
		weight: 2.5,
		material: "metal",
		breaks: "snap",
		lift: "anyone",
		palms: { under: 0.075, apart: 0.22 },
		swing: { how: "round", damage: 2 },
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
		weight: 2.5,
		material: "metal",
		breaks: "snap",
		lift: "anyone",
		palms: { under: 0.075, apart: 0.22 },
		swing: { how: "round", damage: 2 },
		throwSpeed: 13,
		friction: 0.7,
	}),
	barrier: spec({
		kind: "barrier",
		half: { x: 0.9, y: 0.42, z: 0.28 },
		mass: 220,
		health: 140,
		anchored: false,
		weight: 2.25,
		material: "concrete",
		breaks: "smash",
		lift: "anyone",
		palms: { under: 0.42, apart: 0.34 },
		swing: { how: "down", damage: 2.25 },
		throwSpeed: 14,
		friction: 0.7,
	}),
	crate: spec({
		kind: "crate",
		half: { x: 0.38, y: 0.38, z: 0.38 },
		mass: 35,
		health: 90,
		anchored: false,
		weight: 1.75,
		material: "wood",
		breaks: "smash",
		lift: "anyone",
		// (On its boards, which are set in between the battens.)
		palms: { under: 0.365, apart: 0.24 },
		swing: { how: "over", damage: 1.5 },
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
		weight: 1.4,
		material: "metal",
		breaks: "smash",
		lift: "anyone",
		palms: { under: 0.48, apart: 0.16 },
		round: true,
		swing: { how: "over", damage: 1.3 },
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
		weight: 1.6,
		material: "metal",
		breaks: "smash",
		lift: "anyone",
		palms: { under: 0.46, apart: 0.18 },
		round: true,
		throwSpeed: 16,
		friction: 0.6,
		explodes: { fuse: 5, radius: 4.2, damage: 2 },
		bursts: true,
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
		weight: 2,
		material: "wood",
		breaks: "smash",
		lift: "anyone",
		// (By its seat, between the ends: the legs hang down past them.)
		palms: { under: -0.03, apart: 0.34 },
		swing: { how: "round", damage: 1.75 },
		throwSpeed: 14,
		friction: 0.7,
	}),
	// A motorbike: light for what it does. It goes along the ground, on its side and broadside on, at their legs; and
	// there isn't much in its tank to go up.
	bike: spec({
		kind: "bike",
		half: { x: 0.3, y: 0.54, z: 1.02 },
		mass: 130,
		health: 120,
		anchored: false,
		weight: 2.5,
		material: "metal",
		breaks: "smash",
		lift: "anyone",
		// (By the frame, under the engine: the wheels hang down to either side of them.)
		palms: { under: 0.3, apart: 0.24 },
		swing: { how: "down", damage: 2 },
		slung: true,
		throwSpeed: 17,
		friction: 0.2,
		explodes: { fuse: 36, radius: 3, damage: 1.25 },
	}),
	// A manhole cover, set in the road.
	cover: spec({
		kind: "cover",
		half: { x: 0.32, y: 0.035, z: 0.32 },
		mass: 55,
		health: 360,
		anchored: false,
		weight: 2,
		material: "metal",
		breaks: "smash",
		lift: "anyone",
		round: true,
		shield: true,
		set: true,
		throwSpeed: 24,
		friction: 0.5,
	}),
	// A street cabinet, the kind with the lightning on its door.
	junction: spec({
		kind: "junction",
		half: { x: 0.42, y: 0.7, z: 0.2 },
		mass: 160,
		// (The plainest kick any of them has is enough for it.)
		health: 44,
		anchored: true,
		weight: 1.5,
		material: "metal",
		breaks: "smash",
		lift: "no",
		throwSpeed: 13,
		friction: 0.7,
		shocks: { fuse: 40, radius: 2.2, stuns: 66, damage: 0.75 },
	}),
	// A low barrier of the police's (see POLICE): a board on two pairs of legs, to be kicked over, or broken over somebody.
	trestle: spec({
		kind: "trestle",
		half: { x: 0.75, y: 0.5, z: 0.24 },
		mass: 18,
		health: 45,
		anchored: false,
		weight: 1.4,
		material: "wood",
		breaks: "smash",
		lift: "anyone",
		// (By the foot of the board: the legs hang down past them.)
		palms: { under: -0.18, apart: 0.34 },
		swing: { how: "over", damage: 1.3 },
		throwSpeed: 17,
		friction: 0.6,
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

/** Where the full-size manhole covers are, out of all that's let into the streets (the middle of each). */
export const COVERS = INSETS.filter((i) => i.of === "manhole" && !i.grid).map(({ at }) => ({
	x: (at.x0 + at.x1) / 2,
	z: (at.z0 + at.z1) / 2,
}));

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
		{ kind: "barrel", at: { x: -14.9, z: -13.4 }, yaw: 0 },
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
		{ kind: "barrier", at: { x: -27, z: -3 }, yaw: QUARTER },
		{ kind: "barrier", at: { x: 27, z: 4 }, yaw: QUARTER },
		// The petrol station's pumps, two to an island under its canopy, and a car filling up between them.
		...PUMPS.map((at) => ({ kind: "pump" as const, at, yaw: 0 })),
		{ kind: "car", at: { x: 0.6, z: 18.5 }, yaw: QUARTER, color: 0x9aa3ab },
		// Motorbikes at the kerb: by the diner, the kiosk and the bank.
		{ kind: "bike", at: { x: 17.6, z: 7.65 }, yaw: QUARTER },
		{ kind: "bike", at: { x: -6.35, z: -17.3 }, yaw: Math.PI },
		{ kind: "bike", at: { x: -21.6, z: 11.65 }, yaw: -QUARTER },
		// The iron covers in the roads, each where the road has it (see INSETS).
		...COVERS.map((at) => ({ kind: "cover" as const, at, yaw: 0 })),
		// Junction boxes, their backs to a wall on each side of the block.
		{ kind: "junction", at: { x: 16.7, z: -2.7 }, yaw: -QUARTER },
		{ kind: "junction", at: { x: -16.7, z: 0.7 }, yaw: QUARTER },
		{ kind: "junction", at: { x: -14.2, z: 18.2 }, yaw: QUARTER },
		{ kind: "junction", at: { x: 18.9, z: -13.7 }, yaw: 0 },
	];
	return props;
}

/** Picking things up and throwing them. Frames are ticks, speeds m/s. */
export const THROW = {
	/** How far past touching a prop can be and still be picked up. */
	reach: 0.9,
	/** Picking up is only possible with the opponent at least this far away (closer, it's a grab), or lying there. */
	clearOf: 2.4,
	/**
	 * How long it's in their hands, by its weight: something as light as a bin, and something as heavy as a car (see
	 * `handled`). Frames bending down to lift it overhead, how fast they walk with it (a share of running), and the
	 * frame of the throw it leaves their hands on. The throw is over `after` frames later.
	 */
	lift: [10, 20] as const,
	carrySpeed: [0.85, 0.65] as const,
	release: [6, 10] as const,
	after: 12,
	/** It's thrown a little ahead of someone on the move: where they'd be by then, but no further than this (metres). */
	lead: 0.9,
	/** A throw stays dangerous until it slows to this, or this many frames pass. */
	deadlySpeed: 4,
	deadlyFrames: 150,
	/** Hitting a fighter: damage scales with speed, between these shares of the prop's weight in X. */
	speedFactor: [0.6, 1.3] as const,
	/**
	 * Light things stagger (frames): the longer the further off whoever threw it is by then, between these distances
	 * (metres), so there's time to run in after it and carry on. Heavy ones knock down.
	 */
	stagger: [28, 52] as const,
	from: [3, 10] as const,
	/** It hits once it's this near their body (metres): touching. */
	touch: 0.01,
	/**
	 * What it does after, by the square of its weight against theirs (`weighs`): someone standing up to one counts as
	 * `stand` kg (`braced` times that behind a guard). Something weightless would spring back off them with `bounce` of
	 * its speed and a `hop` (m/s); something endlessly heavy would go on with `roll` of it. So a crate comes back (`aside`
	 * radians off the way it came, clear of whoever threw it coming in after it), a barrier stops dead, and a car
	 * goes on through them with four fifths of its speed, turning over at `spin` of what it was at the least. (By weight
	 * alone, a car of 1300 kg was all but stopped by one person.) They're sent off
	 * ahead of it: at `off` times its speed, and `up` (m/s), by the same weight, and never more slowly than `least`.
	 * Behind a guard they're driven back at `shove` (m/s, by the same again).
	 */
	stand: 400,
	braced: 4,
	bounce: 0.25,
	aside: 0.9,
	roll: 0.9,
	hop: 2.5,
	spin: 0.4,
	off: 1.25,
	up: [5, 9] as const,
	least: 6,
	shove: [3, 12] as const,
	/** Both are held on the contact for so many ticks, by the same weight. */
	held: [7, 11] as const,
	/**
	 * A bystander is held by the neck, in one hand: the hand is this far ahead of the fighter and this
	 * high (metres, for a fighter of standard size), and `at` is how far up a bystander their neck is.
	 */
	neck: { reach: 0.52, height: 1.7, at: 1.42 },
} as const;

/**
 * What's in their hands is on their hands: held up over their head, its underside (`PropSpec.palms`) rests on their
 * fists, `high` up from their feet with the arms all but straight (standard body, metres), a little `ahead` of them.
 * (Everything was once held by the bottom of its box, 5 cm over the head: a car's floor is 18 cm over that, and the
 * arms are shorter, so it hung in the air a foot above the fists.)
 */
export const HOLD = {
	high: 1.82,
	ahead: 0.04,
	/** A hand is a fist, its middle this far from what it's on. */
	fist: 0.05,
	/**
	 * Thrown, it's drawn `back` over their head and then heaved, over the last `heave` of the time it's in their hands,
	 * this far `forward` of it and up, to go clear of the top of their head by `clear` (metres).
	 */
	throw: { back: 0.18, heave: 0.42, forward: 0.22, clear: 0.05 },
} as const;

/**
 * Picking something up (see `liftedAt`), by how far through the lift they are (0 to 1) once they've bent down for it
 * (`bend`, a share of the whole; the rest are shares of what's left). They get under the side of it that's nearer: that
 * goes up over `near`, no further in front of them than `close` (standard body, metres), with the far side following
 * over `far`, so that it's tipped away from them (by no more than `tip`, radians, for something light and something
 * heavy). Only once the near side is as high as their head does it come over it (from `over` on), turning to the way
 * it's held (`round`) and coming level. A step off it to begin with (or right up against it, with no room to bend, or
 * past the `end` of the side they're at by less than this), they step up to it (or back, or along), at `step` m/s.
 * Something small (less `broad` than that any way, half of it, in metres) they go straight at, however it's turned.
 */
export const LIFT = {
	bend: 0.27,
	near: [0, 0.72] as const,
	far: [0.22, 0.94] as const,
	over: 0.44,
	round: [0.42, 1] as const,
	close: 0.46,
	tip: [0.35, 0.7] as const,
	step: 7,
	end: 0.25,
	broad: 0.5,
} as const;

/**
 * Something thrown at them has the answers a strike has (see `meetMissile` in rules/thrown.ts). A guard pressed just as
 * it gets there (in the parry's own window) catches anything no heavier than `mass`: it's in their hands, and going up
 * over their head, ready to be swung or thrown back `take` frames on, the catch having pushed them back at `give` m/s.
 * Anything heavier is turned aside: it goes off across the way it came, at `across` of its speed (`least` m/s at the
 * least) with `on` of it left the old way, thrown up at `up`, and they're shoved back as fast as it still comes on. A
 * strike that meets one of the light things on its way, or comes within `meet` metres of it, breaks it. And the light
 * things are thrown high enough to go over someone who ducks, `clear` metres over their head at the lowest: all but a
 * drum of fuel, which comes down at their feet and goes off there.
 */
export const CATCH = {
	mass: 100,
	take: 12,
	give: 2.5,
	freeze: 5,
	/**
	 * On its way over their head it's first brought into their hands, in this many ticks (see `caughtAt`): this share of
	 * their own radius off the middle of them, and its underside no higher than this (standard body, m).
	 */
	into: 4,
	hug: 0.65,
	high: 1.7,
	across: 0.75,
	least: 7.5,
	on: 0.22,
	up: 3,
	/** Turned aside, frames both are held on the contact: from the lightest thing there is for that to a van. */
	held: [6, 11] as const,
	meet: 0.35,
	clear: 0.06,
} as const;

/**
 * What's slung along the ground (`PropSpec.slung`: a motorbike). It's held across their shoulders, tipped `back` over them
 * (radians, for the first `wind` of the time it's in their hands), and then brought over and down in front of them, turning
 * over with their arms, till on the `release`th frame it's on its side, its wheels to them, so far `ahead` of them and so
 * far `up` (standard body, metres). It leaves their hands going down at the street, to come to that this share of the way
 * to whoever it's for (no nearer or further off than `lands`, metres), and slides the rest broadside on: under a jump,
 * into anybody's legs, ducking or not.
 */
export const SLING = {
	/** What it's called. */
	name: "Road Rash",
	release: 10,
	wind: 0.35,
	back: 0.25,
	ahead: 1.05,
	up: 0.9,
	share: 0.42,
	lands: [1.1, 2.6] as const,
} as const;

/**
 * A manhole cover, on the arm. Where the middle of it is, against whoever has it: so far round from the way they face (to
 * their left, radians) and so far out, up from their feet (standard body, metres); how far up on its edge it's stood
 * (`tip`: 0 flat, a quarter turn upright), and how far round from ahead it then faces (`turn`).
 *
 * Block holds it up in front of them, in `raise` ticks (and it's back by their side in `lower`), and it's a guard that nothing gets through: it's the cover that's
 * worn by what it stops (its own health), and not their arms (see GUARD). What's worth this much at once (`drops`,
 * units of X) knocks it out of their hands, and still does no more than that. There's no parrying with it, nor any going
 * through it; but a grab goes round it, as round any guard. Punch or Kick lets fly with it, across from their left side,
 * flat and spinning (`spin`, radians a second), at the height of a head: there's ducking it.
 */
export const SHIELD = {
	/** What it's called, thrown. */
	name: "Discus",
	raise: 4,
	lower: 9,
	drops: 3.5,
	spin: 16,
	low: { round: 0.9, out: 0.34, up: 1.08, tip: 1.47, turn: 1.1 },
	high: { round: 0.08, out: 0.47, up: 1.28, tip: 1.5, turn: 0.04 },
	/** Driven back at them by what it has just stopped, and out again over this many ticks. */
	struck: { round: 0.05, out: 0.38, up: 1.24, tip: 1.36, turn: 0.1 },
	gives: 9,
	wound: { round: 0.95, out: 0.62, up: 1.16, tip: 0.16, turn: 0 },
	flung: { round: -0.12, out: 0.86, up: 1.38, tip: 0.04, turn: 0 },
	/** Wound back by this share of the time till it leaves their hands. */
	wind: 0.5,
	/** Pulled out of the road: they've bent to it by this share of the lift, and have it up on their arm by the end. */
	bend: 0.34,
} as const;

/** Is this one carried on the arm, for a shield (see SHIELD)? */
export const onTheArm = (kind: PropKind | null): boolean => kind !== null && PROP_SPECS[kind].shield === true;

/** Between what the lightest and the heaviest things take in the hands: a bin's, and a car's (see THROW). */
function handled(kind: PropKind, [light, heavy]: readonly [number, number]): number {
	const { bin, car } = PROP_SPECS;
	const k = maths.log(PROP_SPECS[kind].mass / bin.mass) / maths.log(car.mass / bin.mass);
	return light + (heavy - light) * Math.min(1, Math.max(0, k));
}

/** How far it's tipped back as it's lifted (radians). */
export const liftTip = (kind: PropKind): number => handled(kind, LIFT.tip);

/** How long something takes to lift (frames): a crate goes up in half the time a car does. */
export const liftFrames = (kind: PropKind): number => Math.round(handled(kind, THROW.lift));

/** The frame of the throw it leaves their hands on. */
export const releaseFrame = (kind: PropKind): number =>
	PROP_SPECS[kind].slung ? SLING.release : Math.round(handled(kind, THROW.release));

/** How fast they walk with it overhead, as a share of running. */
export const carrySpeed = (kind: PropKind): number => handled(kind, THROW.carrySpeed);

/** How heavy a kind of thing is, for what it looks and sounds like landing: 0 (a litter bin) to 1 (a van). */
export function bulk(kind: PropKind): number {
	const { bin, van } = PROP_SPECS;
	const k = maths.log(PROP_SPECS[kind].mass / bin.mass) / maths.log(van.mass / bin.mass);
	return Math.min(1, Math.max(0, k));
}

/**
 * Loose things coming up against whatever's there (see `propsMeet` in rules/thrown.ts), by how much speed it costs them
 * at once (m/s): from this much it's seen and heard, and at `hard` it's as hard as they come.
 */
export const LANDS = {
	from: 2.5,
	hard: 8,
	/** The same thing isn't heard landing again for so many ticks (a car comes down on one corner, and then the next). */
	rest: 9,
	/** Thrown, it's worn by this much itself, by the hardest there is (units of X): in time it's broken. */
	wear: 1,
	/** ...and does this to any other thing it hits, if it's a car (units of X: see `against`). */
	things: 3.4,
} as const;

/**
 * What a car's weight does, once it's thrown, to what it meets (see `ploughs` and `bores` in rules/thrown.ts): anything
 * of `mass` kg or more. The physics alone had it stopped dead by a lamp post, slide off over a parked car's roof without
 * moving it, and bounce off the front of a building.
 */
export const PLOUGH = {
	mass: 1000,
	/** What breaks, and is this many times lighter, only takes its own share of the car's speed off it: it's gone through. */
	over: 3,
	/**
	 * What doesn't break goes along with it, both at the speed their two weights leave them (the car that's hit, half);
	 * and is slewed round by where it was caught (`slews`, a share of all it could be).
	 */
	slews: 0.45,
	/**
	 * Into a building, it takes out what's in the way of its nose, `ahead` ticks before it gets there, and this much more
	 * all round than it is itself (metres). Each chunk takes off its speed as if so many kg of it went along (`chunk`);
	 * and it breaks them, and they fly, as if it was going `throws` times as fast.
	 */
	ahead: 3,
	hole: 0.05,
	chunk: 45,
	throws: 1.5,
	/**
	 * Whoever it has hit is carried along on the front of it, off their feet, for as long as it's going this fast (m/s)
	 * and would be on them within so many ticks: a little (`before`) faster than it goes itself.
	 */
	carries: { from: 3, within: 8, before: 1.08 },
	/** Somebody's caught between it and another thing with no more than this to spare either side of them (metres). */
	pinned: 0.3,
} as const;

/** What something of this kind does to another it's thrown into (units of X), by its weight: a car sets a petrol pump off, a crate doesn't snap a post. */
export const against = (kind: PropKind): number =>
	LANDS.things * maths.pow(PROP_SPECS[kind].mass / PROP_SPECS.car.mass, 0.4);

/** How big a thing it is, something of this kind landing `hard` (0 to 1): 0 (nothing much) to 1 (a van, from high up). */
export const landsAs = (kind: PropKind, hard: number): number => (0.5 + 0.5 * hard) * (0.25 + 0.75 * bulk(kind));

/**
 * Kicking a loose light thing at the opponent where it lies (a Street Volley): Kick on the ground, with one by their
 * feet that lies more or less the opponent's way, and the opponent too far off for the kick itself. Off the foot it's
 * a thrown thing like any other. Frames are ticks.
 */
export const PUNT = {
	/** What it's called. */
	name: "Street Volley",
	/** No heavier than this (kg): a crate, a bin, a drum of fuel, a bench. */
	mass: 80,
	/** How far past touching it can be (metres), and how far off the way to the opponent (the cosine of the angle). */
	reach: 0.8,
	toward: 0.4,
	/** With the opponent nearer than this (metres, between the two of them), a kick is for them. */
	clearOf: 2.3,
	/** The foot meets it on this frame, it's held there for so many, and it's all over by the last. */
	at: 8,
	freeze: 3,
	frames: 24,
	/** They step up to it on the way, no faster than this (m/s), to this far from touching it (metres). */
	step: 6,
	near: 0.3,
	/** It goes at this share of the speed it's thrown at (and faster off a run, as a strike hits harder), and hits for this share of what it does thrown. */
	speed: 1.1,
	force: 0.8,
	/** Aimed at this height on them (a share of their own). */
	high: 0.55,
} as const;

/**
 * What a fighter carries is solid to walls, like they are: see `carryTo` in rules/carrying.ts.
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
 * `offFighters` in rules/room.ts.
 */
export const ON_FIGHTER = {
	/** It is on them once it's this deep in their body (metres)... */
	depth: 0.1,
	/** ...or bearing on the top of their head: this near the crown (a share of their radius, plus metres). */
	crown: 0.3,
	slack: 0.03,
	/**
	 * ...or coming down across them where they lie: this near the line they lie along, from head to foot (metres),
	 * and falling faster than this (m/s). One that's standing beside them is left where it is.
	 */
	lying: 0.3,
	falling: 1,
	/** It leaves them fast enough to be clear of them in this long (seconds), along the ground, and at this upward (m/s). */
	within: 0.4,
	up: 1.5,
	/** It doesn't go where a wall is in its way, or a post, or anything with this share of its own weight or more. */
	stops: 0.5,
	/**
	 * And moving no faster than this (m/s), still on them, it has been stopped: it's sent off again, if there's anywhere it
	 * can get this share of the way to.
	 */
	still: 0.6,
	room: 0.3,
} as const;

/** What a fighter can pick up. A van, only the strong; a car, either of them (they're superheroes). */
export function canLift(kind: PropKind, who: { readonly strong?: boolean }): boolean {
	const lift = PROP_SPECS[kind].lift;
	return lift === "anyone" || (lift === "strong" && who.strong === true);
}

/**
 * What goes through whoever's by a junction box as it goes off (see `PropSpec.shocks`): both of the two alike, whoever
 * broke it, and any of the street's people. It goes by the ground they stand on, so somebody in the air has nothing to
 * fear from it; and there's no guarding it. Everyone in it is held on the spot for `freeze` ticks. Lying there, it only hurts.
 */
export const SHOCK = {
	freeze: 9,
	/** It reaches this far up from the ground it stands on (metres). */
	high: 1.2,
	/** It crawls over whoever it has gone through for so many ticks, stiff with it; then they're only dazed. To look at. */
	crawls: 34,
	/** The street's people: how hard it hurts them (see HARM). */
	crowd: 6,
	/** And how far off it's a fright. */
	scares: 9,
} as const;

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

/**
 * The alarm of a car or a van that's hit hard (`from`, a hit's strength), for so many seconds: how long there is between
 * its beeps, and how bright its lights are as they go on and off with it (a share of its side lights').
 */
export const ALARM = { from: 0.45, seconds: 5, beat: 0.26, lit: 1.6 } as const;

/**
 * What a blast leaves burning: the fuel, on the ground where the thing stood
 * (a car, a drum, a pump), and a car's wreck. Either burns both fighters
 * alike, a little and for as long as they're in it, and never knocks anyone
 * out: it's somewhere not to stand, and somewhere to throw them. Whatever's
 * beside it that can blow up catches after a while, so a row of parked cars
 * can go one after another. Times in ticks, distances in metres.
 */
export const FIRE = {
	/** So many burn at once: the oldest goes out for another. */
	most: 8,
	/** Fuel: how far across it is from its middle, how far off its level it still burns them, and how long it lasts. */
	fuel: { radius: 0.75, up: 0.6, lasts: 210 },
	/** (It only lies where it's near the ground: what goes up higher than this leaves none.) */
	low: 2,
	/** A wreck: how near its sides it burns them, and how long it lasts. */
	wreck: { reach: 0.1, lasts: 720 },
	/** In it, they're burnt at once and then every so often, by so much (units of X). */
	burn: { every: 20, damage: 0.2 },
	/** What's this near catches once it has burned this long (looked for so often from then on), and blows up this long after. */
	spread: { near: 3.1, after: 180, every: 30, fuse: 80 },
} as const;

/**
 * A hydrant knocked off leaves the main under it open: a column of water for the rest of the fight (`Jets`, `burn` in
 * rules/blasts.ts). It lifts whoever gets into it, on their feet or off them, with a jump's air moves still theirs; and
 * it puts out what's burning near it, a car about to go up too. Metres, m/s, ticks.
 */
export const JET = {
	/** In it: this near its middle, through theirs. */
	radius: 0.55,
	/** How high it takes their feet, and how hard it pushes them there (m/s², over what holds them down). */
	lifts: 4.5,
	push: 70,
	/** Off to one side, this fast, till they're so far from its middle (in the air, up to so far over it; or lying there). */
	off: 2.4,
	clear: 1.05,
	over: 1.5,
	/** What's burning this near the middle of it goes out: each tick is worth so many of the fire's. */
	douses: { near: 2.4, by: 10 },
} as const;
