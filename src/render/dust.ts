import {
	abs,
	cameraPosition,
	float,
	min,
	mix,
	positionWorld,
	smoothstep,
	step,
	texture,
	uniform,
	uv,
	varying,
	vec3,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { DUST } from "../content/dust";
import { OVER_FIGHTERS } from "./heroRig";
import type { Light } from "./look";
import { skyOver } from "./sky";

/**
 * Dust and smoke in the light they're in. A puff is a card that faces the camera, but it's shaded as the ball of dust
 * it stands for: the sun on one side of it, the sky on its top and what comes up off the ground on its underside, and
 * whatever's near (a lamp, a fire, a blow's flare). It's not one of three.js's lit materials: a cloud is a good many
 * layers of these, each most of the picture, and the sun's shadow and the lamps are looked up once a puff (see
 * `Motes`), not at every pixel of every one.
 */

/** The light in the air: what a white thing would give back of the sun square on, of the sky overhead and of the ground below. */
export interface Air {
	sun: THREE.Color;
	toSun: THREE.Vector3;
	sky: THREE.Color;
	ground: THREE.Color;
}

const AIR = {
	sun: uniform(new THREE.Color()),
	toSun: uniform(new THREE.Vector3(0, 1, 0)),
	sky: uniform(new THREE.Color()),
	ground: uniform(new THREE.Color()),
};

/** What `l` puts in the air: the same sums as three.js does for anything matte, so it's as bright as what it's among. */
export function airIn(l: Light): Air {
	const part = (hex: number, much: number) => new THREE.Color(hex).multiplyScalar(much / Math.PI);
	const from = (down: boolean) => skyOver(l, down, new THREE.Color()).multiplyScalar(l.environment);
	return {
		sun: part(l.sun.color, l.sun.intensity),
		toSun: new THREE.Vector3(...l.sun.from).normalize(),
		sky: part(l.fill.sky, l.fill.intensity).add(from(false)),
		ground: part(l.fill.ground, l.fill.intensity).add(from(true)),
	};
}

/** Another light (only uniforms change: see `GameView.setLight`): what it puts in the air. */
export function relightAir(l: Light): Air {
	const air = airIn(l);
	AIR.sun.value.copy(air.sun);
	AIR.toSun.value.copy(air.toSun);
	AIR.sky.value.copy(air.sky);
	AIR.ground.value.copy(air.ground);
	return air;
}

/** The middle of each of the two, for it to keep clear of (w: 1, or 0 for nobody). `GameView` says every frame. */
export const NEAR_WHOM = [uniform(new THREE.Vector4()), uniform(new THREE.Vector4())] as const;

/** From one number to another by 0..1. */
const range = ([a, b]: readonly [number, number], t: THREE.Node<"float">) => mix(float(a), float(b), t);

/**
 * The one material for all of it. Of each puff: `tint`, its colour in white light and how thick it is (written under
 * nought for a building's cloud); `spot`, the middle of it and how high the ground is there; `near`, the light on it
 * from what's near, and how much of the sun gets to it. `shape`: what a puff looks like (its alpha).
 */
export function dustMaterial(
	tint: THREE.Node<"vec4">,
	spot: THREE.Node<"vec4">,
	near: THREE.Node<"vec4">,
	shape: THREE.Texture,
): THREE.MeshBasicNodeMaterial {
	const material = new THREE.MeshBasicNodeMaterial({
		transparent: true,
		depthWrite: false,
		side: THREE.DoubleSide,
		...OVER_FIGHTERS,
		fog: true,
	});
	const s = texture(shape);
	// Which way the ball's surface looks here: out from its middle, by how far out on the card this is.
	const r = uv().mul(2).sub(1).length().min(1);
	const off = positionWorld.sub(spot.xyz);
	const toward = cameraPosition.sub(spot.xyz).normalize();
	const normal = off
		.div(off.length().max(1e-3))
		.mul(r)
		.add(toward.mul(r.mul(r).oneMinus().sqrt()));
	const { lit } = DUST;
	// (The sun by how high it stands, as on the ground, and a little more of a low one.)
	const high = AIR.toSun.y.max(0);
	const falls = mix(high, float(1), lit.side);
	const sun = AIR.sun.mul(falls).mul(range(lit.sun, normal.dot(AIR.toSun).mul(0.5).add(0.5)));
	const sky = mix(AIR.ground, AIR.sky, range(lit.sky, normal.y.mul(0.5).add(0.5)).min(1));
	// (Thicker and thinner through it, so it isn't one flat tone.)
	const deep = s.a.mul(0.24).add(0.84);
	material.colorNode = tint.xyz.mul(sky.add(sun.mul(near.w)).add(near.xyz)).mul(deep);

	// No hard line where the card goes into the ground. (How big it is: all its corners are as far from its middle.)
	const size = varying(off.length()).mul(Math.SQRT2);
	const low = smoothstep(0, min(size, 1).mul(DUST.soft.ground), positionWorld.y.sub(spot.w));
	// And nobody hidden in it: how near the line of sight goes to the middle of either, and whether they're beyond.
	const { clear } = DUST;
	const cloud = step(tint.w, 0);
	const kept = (k: "to" | "from" | "out") => mix(float(clear.feet[k]), float(clear.cloud[k]), cloud);
	const eye = positionWorld.sub(cameraPosition);
	const far = eye.length();
	const along = eye.div(far);
	let left: THREE.Node<"float"> = float(1);
	for (const who of NEAR_WHOM) {
		const to = who.xyz.sub(cameraPosition);
		const past = to.dot(along);
		const miss = to
			.sub(along.mul(past))
			.mul(vec3(1, clear.tall, 1))
			.length();
		const about = smoothstep(kept("from"), kept("out"), miss).oneMinus();
		const before = smoothstep(-clear.behind, 0, past.sub(far));
		left = left.mul(about.mul(before).mul(who.w).mul(kept("to").oneMinus()).oneMinus());
	}
	material.opacityNode = abs(tint.w).mul(s.a).mul(low).mul(left);
	return material;
}
