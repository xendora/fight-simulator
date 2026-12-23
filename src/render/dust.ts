import {
	abs,
	cameraPosition,
	cameraWorldMatrix,
	Fn,
	float,
	If,
	min,
	mix,
	positionWorld,
	smoothstep,
	step,
	texture,
	uniform,
	uv,
	varying,
	vec2,
	vec3,
	vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { BLAST_LOOK } from "../content/blast";
import { DUST } from "../content/dust";
import { noiseTexture } from "./fireView";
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

/**
 * How much is left here of something that mustn't hide either of the two: along the line of sight to one it's thinned to
 * `to` of itself, from this near the middle of them (`from`) out to where it's all there (`out`): in front of them, and
 * a little way behind.
 */
export function leftBefore(
	to: THREE.Node<"float">,
	from: THREE.Node<"float">,
	out: THREE.Node<"float">,
): THREE.Node<"float"> {
	const { tall, behind } = DUST.clear;
	const eye = positionWorld.sub(cameraPosition);
	const far = eye.length();
	const along = eye.div(far);
	let left: THREE.Node<"float"> = float(1);
	for (const who of NEAR_WHOM) {
		const toward = who.xyz.sub(cameraPosition);
		const past = toward.dot(along);
		const miss = toward
			.sub(along.mul(past))
			.mul(vec3(1, tall, 1))
			.length();
		const about = smoothstep(from, out, miss).oneMinus();
		const before = smoothstep(-behind, 0, past.sub(far));
		left = left.mul(about.mul(before).mul(who.w).mul(to.oneMinus()).oneMinus());
	}
	return left;
}

/** What a fire's smoke has added to how thick it's written, for the shader to know it by. */
export const SMOKES = 4;

/** From one number to another by 0..1. */
const range = ([a, b]: readonly [number, number], t: THREE.Node<"float">) => mix(float(a), float(b), t);

/**
 * The one material for all of it. Of each puff: `tint`, its colour in white light and how thick it is (written under
 * nought for a building's cloud); `spot`, the middle of it and how high the ground is there; `near`, the light on it
 * from what's near, and how much of the sun gets to it. `shape`: what a puff looks like (its alpha).
 *
 * A fire's smoke (written lower yet, by `SMOKES`) is in the same material, but thick enough for its billows to be seen:
 * lumps that catch the light and are in each other's shade, and an edge eaten into by them. Its `tint` is how pale it
 * is, which of all the ways it can billow is its own, and how far gone it is; and it's always upright on the screen.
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
	const round = off
		.div(off.length().max(1e-3))
		.mul(r)
		.add(toward.mul(r.mul(r).oneMinus().sqrt()));
	const smoke = step(tint.w, -SMOKES / 2);
	const thick = abs(tint.w).sub(smoke.mul(SMOKES));
	const { colour, fine, lumps, eaten, drifts, lit: billow } = BLAST_LOOK.smoke.billows;
	// (Its billows: which way each faces, and in w how much of the smoke there is here.)
	const facing = Fn(() => {
		const is = vec4(round, s.a).toVar();
		If(smoke.greaterThan(0.5), () => {
			const noise = noiseTexture();
			const at = uv()
				.mul(fine)
				.add(vec2(tint.y, tint.y.mul(3.7).sub(tint.z.mul(drifts))))
				.toVar();
			// (Read at one size of it, wherever: a texture can't work that out for itself in a branch.)
			const high = (x: number, y: number) => texture(noise, at.add(vec2(x, y))).level(float(0)).r;
			const here = high(0, 0).toVar();
			const right = cameraWorldMatrix.mul(vec4(1, 0, 0, 0)).xyz;
			const up = cameraWorldMatrix.mul(vec4(0, 1, 0, 0)).xyz;
			const bent = right.mul(here.sub(high(0.05, 0))).add(up.mul(here.sub(high(0, 0.05))));
			const crisp = texture(noise, at.mul(2.3)).level(float(0)).g;
			const body = r
				.oneMinus()
				.mul(1.7)
				.add(here.mul(0.65).add(crisp.mul(0.35)).sub(0.5).mul(eaten));
			is.assign(vec4(round.add(bent.mul(lumps)).normalize(), smoothstep(0, 0.55, body).mul(smoothstep(1, 0.8, r))));
		});
		return is;
	})();
	const normal = facing.xyz;
	const { lit } = DUST;
	// (The sun by how high it stands, as on the ground, and a little more of a low one.)
	const high = AIR.toSun.y.max(0);
	const falls = mix(high, float(1), lit.side);
	const sunward = normal.dot(AIR.toSun).mul(0.5).add(0.5);
	const sun = AIR.sun.mul(falls).mul(mix(range(lit.sun, sunward), range(billow, sunward), smoke));
	const sky = mix(AIR.ground, AIR.sky, range(lit.sky, normal.y.mul(0.5).add(0.5)).min(1));
	// (Thicker and thinner through it, so it isn't one flat tone.)
	const deep = s.a.mul(0.24).add(0.84);
	const own = mix(tint.xyz, vec3(...colour).mul(tint.x), smoke);
	material.colorNode = own.mul(sky.add(sun.mul(near.w)).add(near.xyz)).mul(deep);

	// No hard line where the card goes into the ground. (How big it is: all its corners are as far from its middle.)
	const size = varying(off.length()).mul(Math.SQRT2);
	const low = smoothstep(0, min(size, 1).mul(DUST.soft.ground), positionWorld.y.sub(spot.w));
	// And nobody hidden in it. (A building's cloud is thinned more than the dust of their own feet: it could hide them.)
	const { clear } = DUST;
	const cloud = step(tint.w, 0);
	const kept = (k: "to" | "from" | "out") => mix(float(clear.feet[k]), float(clear.cloud[k]), cloud);
	const left = leftBefore(kept("to"), kept("from"), kept("out"));
	material.opacityNode = thick.mul(facing.w).min(1).mul(low).mul(left);
	return material;
}
