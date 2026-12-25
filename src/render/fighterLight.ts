import {
	dot,
	float,
	mix,
	normalViewGeometry,
	normalWorldGeometry,
	positionViewDirection,
	uniform,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { type Light, look } from "./look";

/**
 * The light only the two fighters are in (gritty look), so that they stand
 * out from the street whatever light that's in, and keep the colours that
 * say who is who. There's an edge to them, along whatever of a body turns
 * away from the camera: in the suit's own colour, and strongest on the side
 * the light comes from. (It was white, all the way round and more than four
 * times as strong by night as by day: it painted over their suits.) And
 * what's in the shade gives a little of its own colour back.
 *
 * What goes with the light they're in is in uniforms (`lightFighters`), so
 * another one builds nothing.
 */

/**
 * What a fighter's materials write as their alpha, which an opaque one has no use for: more than sparks over each other
 * add up to. It's the first of the two's as it is, and the second's below nought, for the grade to know them apart.
 */
export const FIGHTER = 100;

type F = THREE.Node<"float">;
type V3 = THREE.Node<"vec3">;

/** What the light they're in has of it. */
const LIT = {
	/** How strong the edge is. */
	edge: uniform(0),
	/** Which way the light comes from. */
	from: uniform(new THREE.Vector3(0, 1, 0)),
	/** How much of its own colour a body gives back, in the shade as anywhere. */
	lift: uniform(0),
};
let sting = 1;

/** The edge itself, before it's in anybody's colour: one node, shared by all there is of them. */
let edgeNode: V3 | null = null;

function edgeLight(): V3 {
	const { color, power, side } = look().rim;
	// (By the surface as it's shaped, not as its relief bends it: by that, every thread of a weave caught it.)
	const turned = float(1).sub(dot(normalViewGeometry, positionViewDirection).abs()).max(0.0001).pow(power);
	const up = normalWorldGeometry.y.mul(0.4).add(0.6).max(0);
	const lit = dot(normalWorldGeometry, LIT.from as unknown as V3)
		.mul(0.8)
		.add(0.35)
		.clamp();
	return uniform(new THREE.Color(color)).mul(
		turned
			.mul(up)
			.mul(LIT.edge)
			.mul(mix(float(1), lit, side)),
	);
}

/**
 * What a fighter's surface gives out besides what falls on it, for a material's emissive: the light along its edge
 * (`much`: how much of that; in a cape's folds it would be a bright line down every one), and what it gives back of its
 * own colour (`own`).
 */
export function fighterLight(own: V3, much: F = float(1)): V3 {
	edgeNode ??= edgeLight();
	const brightest = own.r.max(own.g).max(own.b).max(0.04);
	return edgeNode
		.mul(much)
		.mul(mix(vec3(1), own.div(brightest), look().rim.own))
		.add(own.mul(LIT.lift));
}

/** The light a place is in (see `Light`): how strong all of that is there, and from where. */
export function lightFighters(l: Light): void {
	const { rim } = look();
	LIT.edge.value = l.edge ?? rim.strength;
	LIT.lift.value = l.lift ?? rim.lift;
	LIT.from.value.set(...l.sun.from).normalize();
	sting = l.sting ?? 1;
}

/** How white a body goes in the freeze after a clean hit (0 to 1), in the light it's in: the darker that is, the more it shows. */
export function hitFlash(): number {
	return look().overlays.bodyFlash * sting;
}
