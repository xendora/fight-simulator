import * as THREE from "three/webgpu";
import { FIGURE } from "../anim/limp";
import * as full from "./crowdBodies";
import {
	girth,
	type Hair,
	LIMBS,
	type Long,
	lid,
	merged,
	metres,
	round,
	SKIRTS,
	SKULL,
	shirtTail,
	torsoRings,
	tube,
	type Wear,
} from "./crowdBodies";
import type { Ring } from "./heroShapes";

/**
 * The crowd's shapes again (see `crowdBodies`) in half the faces, for whoever's small in the picture: under an eighth
 * of its height from head to foot (`DETAIL` in `crowdDetail`). Each part has the size and the outline of the one in
 * full, to a few millimetres from any side, in the same frame, with the same metres on it and the same light: so
 * nobody's seen to change as they're drawn with the one and then the other. (`tests/crowdFar.test.ts` measures them.)
 * Hands, shoes and phones aren't here: there's next to nothing to save on them, and they're the same at any size.
 */

type Shape = THREE.BufferGeometry;

/** An end closed with a point there. */
const tip = (y: number, cz = 0): Ring => ({ y, w: 0, f: 0, k: 0, cz });

/**
 * A ring with so few sides is narrower, seen from most ways round, than one with more: how much bigger it has to be to
 * look as wide.
 */
const rounder = (sides: number) => (sides / Math.PI) * Math.sin(Math.PI / sides);
const grown = (r: Readonly<Ring>, from: number, to: number): Ring => {
	const by = rounder(from) / rounder(to);
	return { ...r, w: r.w * by, f: r.f * by, k: r.k * by };
};

/**
 * A point has its light from the nearest of the full shape's faces, but for those that face another way: how far off
 * (metres) counts as much as facing square to it.
 */
const SAME_SIDE = 0.03;

/**
 * This shape, lit as the full one is: each of its points has the normal that has where it's nearest to it (on the same
 * side of it). With so few faces its own would lean over at every end, and it'd be shaded as a barrel is.
 * @param where where on the full one a point's light is, if not right by it (the point, to be moved)
 */
function litAs(shape: Shape, by: Shape, where?: (p: THREE.Vector3) => void): Shape {
	const [P, N] = [shape.getAttribute("position"), shape.getAttribute("normal")];
	const [Q, M] = [by.getAttribute("position"), by.getAttribute("normal")];
	// (The full one's faces, the way each of them faces, and which points it's between.)
	const faces: { face: THREE.Triangle; way: THREE.Vector3; between: readonly number[] }[] = [];
	const index = by.index as THREE.BufferAttribute;
	for (let k = 0; k < index.count; k += 3) {
		const between = [index.getX(k), index.getX(k + 1), index.getX(k + 2)] as const;
		const face = new THREE.Triangle().setFromAttributeAndIndices(Q, ...between);
		const way = face.getNormal(new THREE.Vector3());
		if (way.lengthSq() > 0) faces.push({ face, way, between });
	}
	const [p, own, near] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
	const [at, share, n] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
	for (let i = 0; i < P.count; i++) {
		p.fromBufferAttribute(P, i);
		own.fromBufferAttribute(N, i);
		where?.(p);
		let [least, best] = [Number.POSITIVE_INFINITY, faces[0]];
		for (const f of faces) {
			const turned = (1 - f.way.dot(own)) * SAME_SIDE ** 2;
			if (turned >= least) continue;
			const off = f.face.closestPointToPoint(p, near).distanceToSquared(p) + turned;
			if (off >= least) continue;
			[least, best] = [off, f];
			at.copy(near);
		}
		best?.face.getBarycoord(at, share);
		n.set(0, 0, 0);
		for (const [k, point] of (best?.between ?? []).entries())
			n.addScaledVector(near.fromBufferAttribute(M, point), share.getComponent(k));
		n.normalize();
		N.setXYZ(i, n.x, n.y, n.z);
	}
	return shape;
}

/**
 * A limb with a point at each end in place of a rounded cap, and nothing between its two joints.
 * @param end how far past its joint it's as thick as it gets, and how far past that its point is (shares of its radius)
 */
function limb(
	[length, r0, r1]: readonly [number, number, number],
	of: Shape,
	end: readonly [number, number] = [0.22, 0.78],
): Shape {
	const rings = [tip(-length - r1 * 0.78), round(-length - r1 * 0.22, r1), round(r0 * end[0], r0), tip(r0 * end[1])];
	return litAs(merged([tube(rings, 5, undefined, girth([round(0, r0)]))]), of, (p) => {
		// (Its sides have the light of the middle of the full one's, all the way along: that's rounded over at its ends.)
		if (p.x !== 0 || p.z !== 0) p.y = length / -2;
	});
}
export const upperArm = (): Shape => limb(LIMBS.upperArm, full.upperArm());
export const forearm = (): Shape => limb(LIMBS.forearm, full.forearm());
// (Its end's in under their clothes, and mustn't come through them as they stride.)
export const thigh = (): Shape => limb(LIMBS.thigh, full.thigh(), [-0.3, 0.5]);
export const shin = (): Shape => limb(LIMBS.shin, full.shin());

/** How many sides a body has, here and in full. */
const SIDES = 8;
const IN_FULL = 10;

/**
 * One of a body's rings with so many. With fewer corners it's further in between them, and somebody running had their
 * legs out through a skirt or a jacket there: so it's that much squarer too, its corners a few millimetres further out.
 */
const SQUARER = 1.15;
const eight = (r: Readonly<Ring>): Ring => ({ ...grown(r, IN_FULL, SIDES), n: (r.n ?? 2) * SQUARER });

export function torso(wear: Wear): Shape {
	const all = torsoRings(wear);
	const at = (y: number) => all.find((r) => r.y === y) as Ring;
	const [hem, chest, top] = [all[0] as Ring, at(0.49), at(0.582)];
	// (A hoodie's hem is gathered in, and it hangs over that.)
	const hips = wear === "hoodie" ? [hem, all[2] as Ring] : [hem];
	// The shoulders' slope is one face, from the points of them up into the neck.
	const slope: Ring = { y: 0.567, w: top.w + 0.036, f: top.f + 0.006, k: top.k + 0.006, n: 2.1 };
	const rings = [...hips, at(0.2), at(0.38), chest, slope].map(eight);
	const foot = rings[0] as Ring;
	const cut = wear === "shirt" ? shirtTail(foot) : undefined;
	const parts = [tube([...rings, tip(0.642)], SIDES, cut, girth(all)), lid(foot, SIDES, foot.y + 0.012, false, cut)];
	if (wear === "hoodie") {
		const hood = metres(new THREE.TorusGeometry(0.083, 0.034, 3, 6), Math.PI * 0.17, Math.PI * 0.064);
		hood.rotateX(Math.PI / 2 - 0.3);
		hood.translate(0, FIGURE.spine + 0.016, -0.045);
		parts.push(hood);
	}
	if (wear === "jacket" || wear === "coat") {
		const collar = metres(new THREE.TorusGeometry(0.066, 0.02, 3, 4, Math.PI * 1.4), 0.32, Math.PI * 0.04);
		collar.rotateX(Math.PI / 2);
		collar.rotateY(Math.PI * 0.8);
		collar.translate(0, FIGURE.spine + 0.034, -0.002);
		parts.push(collar);
	}
	return litAs(merged(parts), full.torso(wear));
}

export function skirt(wear: Long): Shape {
	const all = SKIRTS[wear];
	const [hem, low, mid, top] = all as [Ring, Ring, Ring, Ring];
	// (One ring for the two between the hem and the waist: this far from the lower to the upper, and a little out.)
	const u = wear === "dress" ? 0.6 : 0.5;
	const mix = (key: "w" | "f" | "k") => low[key] + (mid[key] - low[key]) * u + 0.004;
	const between: Ring = { y: low.y + (mid.y - low.y) * u, w: mix("w"), f: mix("f"), k: mix("k"), n: mid.n };
	const rings = [hem, between, top].map(eight);
	const parts = [tube(rings, SIDES, undefined, girth(all)), lid(rings[0] as Ring, SIDES, hem.y + 0.1)];
	return litAs(merged(parts), full.skirt(wear));
}

export function head(): Shape {
	const neck = metres(new THREE.CylinderGeometry(0.045, 0.049, 0.12, 5, 1, true), Math.PI * 0.092, 0.12);
	neck.translate(0, 0.03, 0.005);
	const [, , , cheek, brow, crown] = SKULL as readonly [Ring, Ring, Ring, Ring, Ring, Ring, ...Ring[]];
	const jaw: Ring = { y: -0.104, w: 0.052, f: 0.076, k: 0.034, cz: 0.014 };
	const face = tube(
		[tip(-0.13, 0.025), ...[jaw, cheek, brow, crown].map((r) => grown(r, 8, 6)), tip(0.144)],
		6,
		undefined,
		girth(SKULL),
	);
	face.translate(0, FIGURE.neck, 0);
	const nose = metres(new THREE.ConeGeometry(0.018, 0.05, 3, 1, true), 0.1, 0.042);
	nose.rotateX(Math.PI / 2);
	nose.translate(0, FIGURE.neck - 0.01, 0.103);
	return litAs(merged([neck, face, nose]), full.head());
}

export function hair(kind: Hair): Shape {
	const long = kind === "long";
	const down = long ? Math.PI * 0.62 : Math.PI * 0.5;
	// (Big enough, and turned so, that no corner of the skull comes through its flat faces: `tests/crowdLooks.test.ts`.)
	const r = long ? 0.136 : kind === "cap" ? 0.134 : 0.132;
	const cap = metres(new THREE.SphereGeometry(r, 8, 2, Math.PI / 8, Math.PI * 2, 0, down), Math.PI * 0.2, down * r);
	const u = cap.getAttribute("uv");
	for (let i = 0; i < u.count; i++) u.setX(i, u.getX(i) + (Math.PI * 0.2) / 16);
	cap.scale(0.82, kind === "beanie" ? 1.15 : 1.0, 0.96);
	cap.rotateX(-0.42);
	cap.translate(0, FIGURE.neck + 0.03, -0.012);
	const parts: Shape[] = [cap];
	if (long) {
		const back = tube([tip(-0.165), round(-0.13, 0.078), round(0.0, 0.099), round(0.1, 0.09)], 6);
		back.scale(1, 1, 0.55);
		back.translate(0, FIGURE.neck - 0.1, -0.06);
		parts.push(back);
	}
	if (kind === "cap") {
		const peak = metres(new THREE.CylinderGeometry(0.09, 0.09, 0.012, 4, 1, false, 0, Math.PI), 0.28, 0.09);
		peak.rotateY(-Math.PI / 2);
		peak.rotateX(0.15);
		peak.translate(0, FIGURE.neck + 0.084, 0.076);
		parts.push(peak);
	}
	return litAs(merged(parts), full.hair(kind));
}
