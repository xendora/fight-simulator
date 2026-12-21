import { float, vec2 } from "three/tsl";
import type * as THREE from "three/webgpu";

/**
 * What has happened to each stone of the street, for the ground's shader
 * (`streetMaterial` in street.ts): the contract between how the paving is
 * drawn and how it breaks.
 *
 * The street's shader works out, for each point of the ground, which stone
 * it is on (`StoneNodes`, the same sums as `stoneOf` in src/anim/paving.ts)
 * and asks `stoneDamage` what has happened to that stone and to this point
 * of it. It then draws what it's told: cracks, the bedding where the stone
 * has gone, the stone (or the piece of it this point is on) leaning, a
 * shade over it, and wider joints round it.
 *
 * (A stub until the damage is in: an untouched street.)
 */

type F = THREE.Node<"float">;
type V2 = THREE.Node<"vec2">;

/** A point of the ground, as the stone it's on. */
export interface StoneNodes {
	/** 0 sett, 1 flag, 2 plaza slab, 3 kerb stone, 4 none (indoors). */
	kind: F;
	/** The stone's middle, in the world (x, z). */
	centre: V2;
	/** Half the stone's size each way (metres, x and z). */
	half: V2;
	/** Where the point is on the stone, 0..1 each way (x, z). */
	uv: V2;
	/** The stone's own steady number (0..1). */
	id: F;
	/** How far the point is from the stone's nearest edge (metres). */
	edge: F;
	/** The point in the world (x, z). */
	at: V2;
}

/** What has happened to a stone, at a point of it. */
export interface DamageNodes {
	/** How much of a crack is at this point: 0 none, 1 an open crack (dark, with chipped pale edges drawn by the street). */
	crack: F;
	/** 0: the stone is here; 1: it's gone from here (broken out, or lifted off), and the sand and earth it was laid on show. */
	gone: F;
	/** Which way the surface here leans (world x and z, added to the normal before it's normalised): a stone tipped, or the piece of it this point is on. */
	tilt: V2;
	/** A multiplier on the stone's colour (1 as it was): darker on a side that's sunk, dirtier where broken. */
	shade: F;
	/** How much wider its joints have opened (metres, added to the joint's half-width). */
	gap: F;
}

/** What has happened to the stone `s` at this point (as yet: nothing). */
export function stoneDamage(_s: StoneNodes): DamageNodes {
	return { crack: float(0), gone: float(0), tilt: vec2(0, 0), shade: float(1), gap: float(0) };
}
