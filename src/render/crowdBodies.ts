import * as THREE from "three/webgpu";
import { FIGURE } from "../anim/limp";
import { loft, type Ring } from "./heroShapes";

/**
 * The shapes the crowd is drawn with: a body that joins (shoulders the arms
 * hang from, elbows, knees), hands, shoes, a head with a chin and a nose,
 * hair, and clothes: a shirt, a jacket, a long coat, a dress, a hoodie. Each
 * at a standard person's size (`FIGURE`, the limp body's own), in the frame
 * it's drawn in (see `CrowdView`):
 *
 * - a torso from the pelvis (its origin) up to the neck, `FIGURE.spine` above;
 * - a head (with its neck) from the neck up;
 * - a limb hanging down -y from the joint it turns on, its length along it.
 *
 * Their texture coordinates are in metres (round the part, and along it), so what they're made of (`crowdMaterial`)
 * is laid on at its own size whatever the part.
 */

export type Wear = "shirt" | "jacket" | "coat" | "dress" | "hoodie";
export const WEARS: readonly Wear[] = ["shirt", "jacket", "coat", "dress", "hoodie"];
export type Hair = "short" | "long" | "cap" | "beanie";
export const HAIRS: readonly Hair[] = ["short", "long", "cap", "beanie"];

/** Where the shoulders are (from the pelvis), and how long each part of an arm and a leg is. */
export const BODY = {
	shoulderY: FIGURE.spine - FIGURE.shoulderDrop,
	shoulderX: FIGURE.shoulder - 0.045,
	upperArm: FIGURE.arm * 0.52,
	forearm: FIGURE.arm * 0.48,
	thigh: FIGURE.leg * 0.51,
	shin: FIGURE.leg * 0.49,
} as const;

/**
 * A limb turned on a lathe: its rounded end `length` down -y from its joint (radius `r1` there), widening to `r0`
 * at the joint, and a rounded cap over the joint (so the part before it overlaps it: no gap at an elbow).
 */
function limb(length: number, r0: number, r1: number, segments = 5): THREE.BufferGeometry {
	const rings: Ring[] = [];
	const cap = 2;
	// (Bottom to top: the end's cap, the length of it, the cap over the joint.)
	for (let i = 0; i <= cap; i++) {
		const a = Math.PI - (i / cap) * (Math.PI / 2);
		const r = r1 * Math.sin(a);
		rings.push({ y: -length + r1 * 0.7 * Math.cos(a), w: r, f: r, k: r });
	}
	for (let i = 1; i < 3; i++) {
		const t = 1 - i / 3;
		const r = r0 + (r1 - r0) * t;
		rings.push({ y: -length * t, w: r, f: r, k: r });
	}
	for (let i = 0; i <= cap; i++) {
		const a = Math.PI / 2 - (i / cap) * (Math.PI / 2);
		const r = r0 * Math.sin(a);
		rings.push({ y: r0 * 0.7 * Math.cos(a), w: r, f: r, k: r });
	}
	return loft(rings, segments);
}

/** Texture coordinates made metres: `u` metres round, `v` along. */
function metres(g: THREE.BufferGeometry, u: number, v: number): THREE.BufferGeometry {
	const a = g.getAttribute("uv") as THREE.BufferAttribute;
	for (let i = 0; i < a.count; i++) a.setXY(i, a.getX(i) * u, a.getY(i) * v);
	return g;
}

/** A rounded box: half-sizes, centred. */
function pebble(hx: number, hy: number, hz: number): THREE.BufferGeometry {
	const g = new THREE.SphereGeometry(1, 7, 5);
	g.scale(hx, hy, hz);
	return metres(g, Math.PI * (hx + hz), Math.PI * hy);
}

export function upperArm(): THREE.BufferGeometry {
	return limb(BODY.upperArm, 0.052, 0.044);
}
export function forearm(): THREE.BufferGeometry {
	return limb(BODY.forearm, 0.043, 0.034);
}
export function thigh(): THREE.BufferGeometry {
	return limb(BODY.thigh, 0.078, 0.058);
}
export function shin(): THREE.BufferGeometry {
	return limb(BODY.shin, 0.056, 0.044);
}
/** A hand hanging from the wrist. */
export function hand(): THREE.BufferGeometry {
	const g = pebble(0.031, 0.05, 0.022);
	g.translate(0, -0.05, 0);
	return g;
}
/** A shoe: the ankle at its origin, its sole a few centimetres under it, the toe forward (+z). */
export function shoe(): THREE.BufferGeometry {
	const g = pebble(0.048, 0.04, 0.11);
	g.translate(0, -0.035, 0.045);
	return g;
}

/** A torso's rings, for what's worn over it (from the pelvis up). */
function torsoRings(wear: Wear): Ring[] {
	const y = BODY.shoulderY;
	const top = FIGURE.spine;
	const bulk = wear === "jacket" || wear === "hoodie" ? 0.012 : wear === "coat" ? 0.016 : 0;
	const hem = wear === "coat" ? -0.42 : wear === "jacket" || wear === "hoodie" ? -0.12 : -0.08;
	const rings: Ring[] = [
		{ y: hem - 0.01, w: 0, f: 0, k: 0 },
		{ y: hem, w: 0.145 + bulk + (wear === "coat" ? 0.04 : 0), f: 0.095 + bulk, k: 0.105 + bulk, n: 2.2 },
		{ y: 0.04, w: 0.155 + bulk, f: 0.1 + bulk, k: 0.11 + bulk, n: 2.3 },
		{ y: 0.2, w: 0.145 + bulk, f: 0.095 + bulk, k: 0.095 + bulk, n: 2.2 },
		{ y: 0.38, w: 0.175 + bulk, f: 0.115 + bulk, k: 0.1 + bulk, n: 2.4 },
		{ y: y - 0.02, w: 0.215 + bulk, f: 0.095 + bulk, k: 0.095 + bulk, n: 2.8 },
		{ y: y + 0.04, w: 0.17, f: 0.075 + bulk * 0.5, k: 0.075 + bulk * 0.5, n: 2.4 },
		{ y: top - 0.01, w: 0.07, f: 0.055, k: 0.055 },
		{ y: top, w: 0, f: 0, k: 0 },
	];
	return rings;
}

/** A torso in what they're wearing. */
export function torso(wear: Wear): THREE.BufferGeometry {
	const parts: THREE.BufferGeometry[] = [loft(torsoRings(wear), 8)];
	if (wear === "dress") {
		const skirt = metres(new THREE.CylinderGeometry(0.15, 0.27, 0.46, 10, 1, true), Math.PI * 0.42, 0.46);
		skirt.translate(0, -0.25, 0);
		parts.push(skirt);
	}
	if (wear === "hoodie") {
		const hood = metres(new THREE.TorusGeometry(0.085, 0.032, 4, 10), Math.PI * 0.17, Math.PI * 0.064);
		hood.rotateX(Math.PI / 2 - 0.3);
		hood.translate(0, FIGURE.spine - 0.02, -0.045);
		parts.push(hood);
	}
	if (wear === "jacket" || wear === "coat") {
		const collar = metres(new THREE.TorusGeometry(0.072, 0.02, 3, 8, Math.PI * 1.4), 0.32, Math.PI * 0.04);
		collar.rotateX(Math.PI / 2);
		collar.rotateY(Math.PI * 0.8);
		collar.translate(0, FIGURE.spine - 0.03, 0);
		parts.push(collar);
	}
	return merged(parts);
}

/** The head on its neck: a skull a little longer than it's wide, a chin, a nose (the neck's foot at the origin). */
export function head(): THREE.BufferGeometry {
	const neck = metres(new THREE.CylinderGeometry(0.044, 0.048, 0.12, 6, 1, true), Math.PI * 0.092, 0.12);
	neck.translate(0, 0.03, 0.005);
	const skull: Ring[] = [
		{ y: -0.125, w: 0, f: 0, k: 0 },
		{ y: -0.12, w: 0.03, f: 0.055, k: 0.01, cz: 0.02 },
		{ y: -0.09, w: 0.065, f: 0.085, k: 0.05, cz: 0.012 },
		{ y: -0.035, w: 0.082, f: 0.098, k: 0.085 },
		{ y: 0.03, w: 0.088, f: 0.1, k: 0.1 },
		{ y: 0.09, w: 0.075, f: 0.085, k: 0.092 },
		{ y: 0.125, w: 0.04, f: 0.045, k: 0.05 },
		{ y: 0.138, w: 0, f: 0, k: 0 },
	];
	const face = loft(skull, 8);
	face.translate(0, FIGURE.neck, 0);
	const nose = metres(new THREE.ConeGeometry(0.017, 0.042, 5), 0.1, 0.042);
	nose.rotateX(Math.PI / 2);
	nose.translate(0, FIGURE.neck - 0.01, 0.107);
	return merged([neck, face, nose]);
}

/** Hair, or what's on the head (in the head's frame). */
export function hair(kind: Hair): THREE.BufferGeometry {
	const long = kind === "long";
	const down = long ? Math.PI * 0.62 : Math.PI * 0.5;
	// (Clear of the skull by more than looks needed: its flat faces cut in between its points. A cap's stiffer, and
	// stands off a little more.)
	const r = kind === "cap" ? 0.129 : 0.127;
	const cap = metres(new THREE.SphereGeometry(r, 8, 4, 0, Math.PI * 2, 0, down), Math.PI * 0.2, down * r);
	cap.scale(0.82, kind === "beanie" ? 1.15 : 1.0, 0.96);
	// (Low at the back of the head, up off the brow at the front.)
	cap.rotateX(-0.42);
	cap.translate(0, FIGURE.neck + 0.03, -0.012);
	const parts: THREE.BufferGeometry[] = [cap];
	if (long) {
		const back = metres(new THREE.CapsuleGeometry(0.095, 0.14, 2, 7), Math.PI * 0.16, 0.33);
		back.scale(1, 1, 0.55);
		back.translate(0, FIGURE.neck - 0.1, -0.06);
		parts.push(back);
	}
	if (kind === "cap") {
		const peak = metres(new THREE.CylinderGeometry(0.09, 0.09, 0.012, 6, 1, false, 0, Math.PI), 0.28, 0.09);
		// (Off the crown's front edge, dipping a little: any lower, the brow shows between the two.)
		peak.rotateY(-Math.PI / 2);
		peak.rotateX(0.15);
		peak.translate(0, FIGURE.neck + 0.084, 0.076);
		parts.push(peak);
	}
	return merged(parts);
}

/**
 * Pieces as one geometry, indexed (each piece's own points shared by its triangles: a crowd is many people, and
 * every point is drawn for each of them), with normals and texture coordinates.
 */
function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
	const pos: number[] = [];
	const nor: number[] = [];
	const uv: number[] = [];
	const index: number[] = [];
	for (const p of parts) {
		if (!p.getAttribute("normal")) p.computeVertexNormals();
		const P = p.getAttribute("position") as THREE.BufferAttribute;
		const N = p.getAttribute("normal") as THREE.BufferAttribute;
		const U = p.getAttribute("uv") as THREE.BufferAttribute | undefined;
		const start = pos.length / 3;
		for (let i = 0; i < P.count; i++) {
			pos.push(P.getX(i), P.getY(i), P.getZ(i));
			nor.push(N.getX(i), N.getY(i), N.getZ(i));
			uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
		}
		if (p.index) for (let i = 0; i < p.index.count; i++) index.push(start + p.index.getX(i));
		else for (let i = 0; i < P.count; i++) index.push(start + i);
	}
	const out = new THREE.BufferGeometry();
	out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
	out.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
	out.setIndex(index);
	return out;
}
