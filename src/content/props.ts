/**
 * Street furniture: things that get knocked about, dented, snapped and (in
 * time) thrown. Sizes are half-extents of the collision box in metres,
 * health is in health points (like fighters'), mass in kg.
 */

export type PropKind = "car" | "lamp" | "barrier" | "crate";

export interface PropSpec {
	kind: PropKind;
	half: { x: number; y: number; z: number };
	mass: number;
	/** Damage it takes before it's wrecked (car), snapped (lamp) or smashed (barrier, crate). */
	health: number;
	/**
	 * Fixed in place until broken (a lamp post stands until snapped);
	 * otherwise a loose body that can be shoved, rolled and flipped.
	 */
	anchored: boolean;
	/** Units of X it hits a fighter for when it strikes them flying (stage 3, throwing). */
	weight: number;
}

export const PROP_SPECS: Readonly<Record<PropKind, PropSpec>> = {
	car: { kind: "car", half: { x: 0.95, y: 0.72, z: 2.15 }, mass: 1300, health: 320, anchored: false, weight: 4 },
	lamp: { kind: "lamp", half: { x: 0.12, y: 2.6, z: 0.12 }, mass: 150, health: 60, anchored: true, weight: 2 },
	barrier: {
		kind: "barrier",
		half: { x: 0.9, y: 0.42, z: 0.28 },
		mass: 220,
		health: 140,
		anchored: false,
		weight: 1.5,
	},
	crate: { kind: "crate", half: { x: 0.38, y: 0.38, z: 0.38 }, mass: 35, health: 90, anchored: false, weight: 1 },
};

export interface PropDef {
	kind: PropKind;
	/** Ground position (the prop rests on the ground there) and facing (radians about up). */
	at: { x: number; z: number };
	yaw: number;
	/** Car paint, or other tint. */
	color?: number;
}

/** Props round the plaza and along the streets. */
export function cityProps(): PropDef[] {
	const props: PropDef[] = [
		// Parked cars along the streets.
		{ kind: "car", at: { x: 12.5, z: -5.5 }, yaw: 0, color: 0xc0392b },
		{ kind: "car", at: { x: -12.5, z: 6.5 }, yaw: Math.PI, color: 0x2f6db3 },
		{ kind: "car", at: { x: 6, z: 12.5 }, yaw: Math.PI / 2, color: 0xe2b23a },
		{ kind: "car", at: { x: -7.5, z: -12.5 }, yaw: -Math.PI / 2, color: 0x3d8f5a },
		// Lamp posts at the corners of the plaza.
		{ kind: "lamp", at: { x: 11.2, z: 11.2 }, yaw: Math.PI * 0.25 },
		{ kind: "lamp", at: { x: -11.2, z: 11.2 }, yaw: Math.PI * 0.75 },
		{ kind: "lamp", at: { x: 11.2, z: -11.2 }, yaw: -Math.PI * 0.25 },
		{ kind: "lamp", at: { x: -11.2, z: -11.2 }, yaw: -Math.PI * 0.75 },
		// Concrete barriers.
		{ kind: "barrier", at: { x: -3, z: 13.5 }, yaw: 0 },
		{ kind: "barrier", at: { x: 15, z: 2 }, yaw: Math.PI / 2 },
		{ kind: "barrier", at: { x: -15.5, z: -2 }, yaw: Math.PI / 2 },
		// Crates by the warehouse and at the plaza's edges.
		{ kind: "crate", at: { x: 8.5, z: -8.5 }, yaw: 0.3 },
		{ kind: "crate", at: { x: -8.8, z: 8.4 }, yaw: -0.2 },
		{ kind: "crate", at: { x: 13.5, z: 13.8 }, yaw: 0.1 },
		{ kind: "crate", at: { x: 14.4, z: 13.9 }, yaw: 0.5 },
		{ kind: "crate", at: { x: 12.6, z: 13.5 }, yaw: 0 },
		// And either side of the kiosk, by where fights start.
		{ kind: "crate", at: { x: -5.6, z: -19.6 }, yaw: 0.25 },
		{ kind: "crate", at: { x: 5.8, z: -19.4 }, yaw: -0.4 },
	];
	return props;
}

/** Picking things up and throwing them. Frames are ticks, speeds m/s. */
export const THROW = {
	/** How far past touching a prop can be and still be picked up. */
	reach: 0.9,
	/** Picking up is only possible with the opponent at least this far away (closer, it's a grab). */
	clearOf: 2.4,
	/** A fighter at least this strong (power) can lift a car. */
	carStrength: 1.1,
	/** Frames bending down to lift it overhead. */
	lift: 16,
	/** Walking speed while carrying, as a share of running. */
	carrySpeed: 0.65,
	/** Frames of the throw, and the one it leaves the hands on. */
	throwFrames: 22,
	release: 10,
	/** Speed across the ground when thrown, by what it is (heavier goes slower). */
	speed: { car: 11, lamp: 13, barrier: 14, crate: 17 } as Record<PropKind, number>,
	/** A throw stays dangerous until it slows to this, or this many frames pass. */
	deadlySpeed: 4,
	deadlyFrames: 150,
	/** Hitting a fighter: damage scales with speed, between these shares of the prop's weight in X. */
	speedFactor: [0.6, 1.3] as const,
	/** Light things stagger (frames); heavy ones knock down. */
	stagger: 24,
} as const;

/** What a fighter can pick up. Cars only by the strong. */
export function canLift(kind: PropKind, power: number): boolean {
	if (kind === "lamp") return false;
	if (kind === "car") return power >= THROW.carStrength;
	return true;
}
