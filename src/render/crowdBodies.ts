import * as THREE from "three/webgpu";
import { FIGURE } from "../anim/limp";
import type { Ring } from "./heroShapes";

/**
 * The shapes the crowd is drawn with: a body that joins (shoulders that run up into the neck, with the arms hung from
 * them, elbows, knees), hands with a palm and a thumb, shoes with a flat sole, a head with a chin and a nose, hair, and
 * clothes: a shirt, a jacket, a long coat, a dress, a hoodie. Each at a standard person's size (`FIGURE`, the limp body's
 * own), in the frame it's drawn in (see `CrowdView`):
 *
 * - a torso from the pelvis (its origin) up to the neck, `FIGURE.spine` above;
 * - what hangs below the waist of a dress or a coat (`skirt`), from the pelvis too: it goes with the legs;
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

/** Where a point of a ring is, `u` of the way round it. */
function onRing(r: Readonly<Ring>, u: number): [number, number] {
	const p = 2 / (r.n ?? 2);
	const [c, s] = [Math.cos(u * Math.PI * 2), Math.sin(u * Math.PI * 2)];
	const round = (v: number) => Math.sign(v) * Math.abs(v) ** p;
	return [(r.cx ?? 0) + r.w * round(c), (r.cz ?? 0) + (s >= 0 ? r.f : r.k) * round(s)];
}

/** Moves a point of a shape once it's laid. */
type Form = (p: THREE.Vector3) => void;

/** How far it is round the biggest of these, metres. */
export const girth = (rings: readonly Ring[]): number =>
	rings.reduce((most, r) => Math.max(most, Math.PI * (r.w + (r.f + r.k) / 2)), 0);

/**
 * Rings laid along y, bottom to top, with a skin over them. A ring of no size closes an end with a single point: nothing's
 * drawn twice, as everyone in the crowd is drawn with it.
 * @param around how far round what's on it goes (its texture coordinates), metres
 */
export function tube(
	rings: readonly Ring[],
	segments: number,
	form?: Form,
	around = girth(rings),
): THREE.BufferGeometry {
	const pos: number[] = [];
	const uvs: number[] = [];
	const index: number[] = [];
	const first: number[] = [];
	const p = new THREE.Vector3();
	const closed = (r: Readonly<Ring>) => r.w === 0 && r.f === 0 && r.k === 0;
	const put = (x: number, y: number, z: number, u: number) => {
		p.set(x, y, z);
		form?.(p);
		pos.push(p.x, p.y, p.z);
		uvs.push(u * around, y);
	};
	for (const r of rings) {
		first.push(pos.length / 3);
		if (closed(r)) put(r.cx ?? 0, r.y, r.cz ?? 0, 0.5);
		else
			for (let j = 0; j <= segments; j++)
				put(onRing(r, j / segments)[0], r.y, onRing(r, j / segments)[1], j / segments);
	}
	for (let i = 0; i < rings.length - 1; i++) {
		const [a, b] = [first[i] as number, first[i + 1] as number];
		for (let j = 0; j < segments; j++) {
			if (closed(rings[i] as Ring)) index.push(b + j, b + j + 1, a);
			else if (closed(rings[i + 1] as Ring)) index.push(a + j, b, a + j + 1);
			else index.push(a + j, b + j, a + j + 1, b + j, b + j + 1, a + j + 1);
		}
	}
	const geo = geometry(pos, uvs, index);
	// The seam: one normal for both copies of the point.
	const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
	const q = new THREE.Vector3();
	for (const [i, r] of rings.entries()) {
		if (closed(r)) continue;
		const at = first[i] as number;
		p.fromBufferAttribute(nor, at)
			.add(q.fromBufferAttribute(nor, at + segments))
			.normalize();
		nor.setXYZ(at, p.x, p.y, p.z);
		nor.setXYZ(at + segments, p.x, p.y, p.z);
	}
	return geo;
}

/** A ring filled in, facing down (or up), its middle at `y`: the underside of a hem or a sole, with an edge to it. */
export function lid(r: Readonly<Ring>, segments: number, y = r.y, up = false, form?: Form): THREE.BufferGeometry {
	const pos: number[] = [r.cx ?? 0, y, r.cz ?? 0];
	const uvs: number[] = [0, 0];
	const index: number[] = [];
	const p = new THREE.Vector3();
	for (let j = 0; j < segments; j++) {
		const [x, z] = onRing(r, j / segments);
		p.set(x, r.y, z);
		form?.(p);
		pos.push(p.x, p.y, p.z);
		uvs.push(x, z);
		const [one, two] = [1 + j, 1 + ((j + 1) % segments)];
		if (up) index.push(0, two, one);
		else index.push(0, one, two);
	}
	return geometry(pos, uvs, index);
}

function geometry(pos: number[], uvs: number[], index: number[]): THREE.BufferGeometry {
	const geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
	geo.setIndex(index);
	geo.computeVertexNormals();
	return geo;
}

/** A ring as broad as it's deep. */
export const round = (y: number, r: number): Ring => ({ y, w: r, f: r, k: r });

/**
 * A limb turned on a lathe: its rounded end `length` down -y from its joint (radius `r1` there), widening to `r0`
 * at the joint, and a rounded cap over the joint (so the part before it overlaps it: no gap at an elbow).
 */
function limb(length: number, r0: number, r1: number, segments = 5): THREE.BufferGeometry {
	const between = (t: number) => round(-length * t, r0 + (r1 - r0) * t);
	const half = Math.SQRT1_2;
	return tube(
		[
			round(-length - r1 * 0.7, 0),
			round(-length - r1 * 0.7 * half, r1 * half),
			between(1),
			between(2 / 3),
			between(1 / 3),
			between(0),
			round(r0 * 0.7 * half, r0 * half),
			round(r0 * 0.7, 0),
		],
		segments,
	);
}

/** Texture coordinates made metres: `u` metres round, `v` along. */
export function metres(g: THREE.BufferGeometry, u: number, v: number): THREE.BufferGeometry {
	const a = g.getAttribute("uv") as THREE.BufferAttribute;
	for (let i = 0; i < a.count; i++) a.setXY(i, a.getX(i) * u, a.getY(i) * v);
	return g;
}

/** Each part of an arm and of a leg: how long it is, and how thick at its joint and at its end. */
export const LIMBS = {
	upperArm: [BODY.upperArm, 0.052, 0.044],
	forearm: [BODY.forearm, 0.043, 0.034],
	thigh: [BODY.thigh, 0.078, 0.058],
	shin: [BODY.shin, 0.056, 0.044],
} as const;
export function upperArm(): THREE.BufferGeometry {
	return limb(...LIMBS.upperArm);
}
export function forearm(): THREE.BufferGeometry {
	return limb(...LIMBS.forearm);
}
export function thigh(): THREE.BufferGeometry {
	return limb(...LIMBS.thigh);
}
export function shin(): THREE.BufferGeometry {
	return limb(...LIMBS.shin);
}

/** A hand hanging from the wrist: a flat palm (its thin way side to side), the fingers curling in a little, and a thumb in front. */
export function hand(): THREE.BufferGeometry {
	const palm = tube(
		[
			{ y: -0.112, w: 0, f: 0, k: 0, cz: 0.006 },
			{ y: -0.097, w: 0.011, f: 0.022, k: 0.025, cz: 0.005 },
			{ y: -0.055, w: 0.015, f: 0.036, k: 0.035 },
			{ y: -0.012, w: 0.018, f: 0.024, k: 0.025 },
		],
		6,
	);
	const thumb = tube(
		[{ y: -0.055, w: 0, f: 0, k: 0 }, { y: -0.035, w: 0.01, f: 0.011, k: 0.011 }, round(0.005, 0.012)],
		3,
	);
	thumb.rotateX(-0.62);
	thumb.translate(0, -0.03, 0.026);
	return merged([palm, thumb]);
}

/** A shoe: the ankle at its origin, a flat sole 7.5 cm under it (its toe turned up a little), the toe forward (+z). */
export function shoe(): THREE.BufferGeometry {
	const sole: Ring = { y: -0.075, w: 0.038, f: 0.14, k: 0.055, n: 2.5 };
	const sprung: Form = (p) => {
		if (p.y < -0.06) p.y += Math.max(0, p.z - 0.1) * 0.45;
	};
	const upper = tube(
		[
			sole,
			{ y: -0.05, w: 0.047, f: 0.153, k: 0.063, n: 2.4 },
			{ y: -0.02, w: 0.044, f: 0.105, k: 0.06, n: 2.2 },
			{ y: 0.012, w: 0.037, f: 0.036, k: 0.046 },
		],
		8,
		sprung,
	);
	return merged([upper, lid(sole, 8, sole.y, false, sprung)]);
}

/** How many sides a body has. */
const SIDES = 10;

/** A shirt's hem, cut up at the sides. */
export const shirtTail =
	(hem: Readonly<Ring>): Form =>
	(p) => {
		if (p.y < hem.y + 0.001) p.y += 0.034 * (p.x / hem.w) ** 2;
	};

/** A torso's rings, for what's worn over it (from the hem up). */
export function torsoRings(wear: Wear): Ring[] {
	const bulk = wear === "jacket" || wear === "hoodie" ? 0.012 : wear === "coat" ? 0.016 : 0;
	// (Never past the thighs: the hem hangs just clear of them.)
	const hips: Ring[] = {
		shirt: [
			{ y: -0.1, w: 0.163, f: 0.103, k: 0.116, n: 2.4 },
			{ y: 0.02, w: 0.163, f: 0.102, k: 0.116, n: 2.4 },
		],
		jacket: [
			{ y: -0.12, w: 0.174, f: 0.114, k: 0.126, n: 2.4 },
			{ y: 0.02, w: 0.174, f: 0.113, k: 0.126, n: 2.4 },
		],
		// (Gathered into its ribbed hem.)
		hoodie: [
			{ y: -0.12, w: 0.163, f: 0.1, k: 0.114, n: 2.4 },
			{ y: -0.066, w: 0.166, f: 0.103, k: 0.117, n: 2.4 },
			{ y: -0.03, w: 0.182, f: 0.12, k: 0.132, n: 2.3 },
		],
		coat: [
			{ y: -0.03, w: 0.168, f: 0.108, k: 0.118, n: 2.3 },
			{ y: 0.06, w: 0.17, f: 0.112, k: 0.12, n: 2.3 },
		],
		dress: [
			{ y: 0.0, w: 0.13, f: 0.088, k: 0.095 },
			{ y: 0.1, w: 0.128, f: 0.086, k: 0.088 },
		],
	}[wear];
	const waist = wear === "dress" ? 0.133 : 0.146;
	const chest = wear === "dress" ? 0.164 : 0.174;
	return [
		...hips,
		{ y: 0.2, w: waist + bulk, f: 0.096 + bulk, k: 0.093 + bulk, n: 2.2 },
		{ y: 0.38, w: chest + bulk, f: 0.116 + bulk, k: 0.1 + bulk, n: 2.4 },
		{ y: 0.49, w: 0.196 + bulk * 0.7, f: 0.096 + bulk, k: 0.096 + bulk, n: 2.6 },
		// The shoulders, and up them into the neck.
		{ y: 0.55, w: 0.178 + bulk * 0.5, f: 0.068 + bulk * 0.6, k: 0.076 + bulk * 0.6, n: 2.2 },
		{ y: 0.582, w: 0.112 + bulk * 0.5, f: 0.061 + bulk * 0.4, k: 0.07 + bulk * 0.5 },
		{ y: 0.612, w: 0.059, f: 0.055, k: 0.06 },
	];
}

/** A torso in what they're wearing (of a coat or a dress, as far down as the waist: see `skirt`). */
export function torso(wear: Wear): THREE.BufferGeometry {
	const rings = torsoRings(wear);
	const [hem, neck] = [rings[0] as Ring, rings[rings.length - 1] as Ring];
	const cut = wear === "shirt" ? shirtTail(hem) : undefined;
	const parts = [
		tube(rings, SIDES, cut),
		lid(hem, SIDES, hem.y + 0.012, false, cut),
		lid(neck, SIDES, neck.y - 0.012, true),
	];
	if (wear === "hoodie") {
		const hood = metres(new THREE.TorusGeometry(0.083, 0.032, 4, 10), Math.PI * 0.17, Math.PI * 0.064);
		hood.rotateX(Math.PI / 2 - 0.3);
		hood.translate(0, FIGURE.spine + 0.016, -0.045);
		parts.push(hood);
	}
	if (wear === "jacket" || wear === "coat") {
		const collar = metres(new THREE.TorusGeometry(0.066, 0.02, 3, 8, Math.PI * 1.4), 0.32, Math.PI * 0.04);
		collar.rotateX(Math.PI / 2);
		collar.rotateY(Math.PI * 0.8);
		collar.translate(0, FIGURE.spine + 0.034, -0.002);
		parts.push(collar);
	}
	return merged(parts);
}

/** What hangs from the waist of a dress or a coat, legs and all under it. */
export type Long = "dress" | "coat";
export const LONG: readonly Long[] = ["dress", "coat"];
/**
 * How far a skirt goes from its middle where the knees are, to the front, the back and each side: any further out, they push
 * it, till it's `gives` times as deep as it was made. (Its top's inside whatever's over it, even then.)
 */
export const SKIRT = {
	front: { dress: 0.215, coat: 0.176 },
	back: { dress: 0.226, coat: 0.189 },
	side: { dress: 0.236, coat: 0.21 },
	knee: 0.062,
	gives: 1.7,
} as const;
export const SKIRTS: Readonly<Record<Long, readonly Ring[]>> = {
	dress: [
		{ y: -0.48, w: 0.245, f: 0.228, k: 0.238 },
		{ y: -0.2, w: 0.212, f: 0.18, k: 0.192 },
		{ y: 0.0, w: 0.167, f: 0.118, k: 0.132 },
		{ y: 0.13, w: 0.11, f: 0.049, k: 0.05 },
	],
	coat: [
		{ y: -0.44, w: 0.212, f: 0.18, k: 0.192, n: 2.2 },
		{ y: -0.12, w: 0.188, f: 0.134, k: 0.147, n: 2.3 },
		{ y: -0.025, w: 0.17, f: 0.11, k: 0.12, n: 2.3 },
		{ y: 0.1, w: 0.14, f: 0.062, k: 0.068, n: 2.3 },
	],
};
export function skirt(wear: Long): THREE.BufferGeometry {
	const rings = SKIRTS[wear];
	const hem = rings[0] as Ring;
	return merged([tube(rings, SIDES), lid(hem, SIDES, hem.y + 0.1)]);
}

/** A phone, held up: its back to what's being filmed (+z), its screen to whoever has it. */
export const PHONE = { w: 0.076, h: 0.158, d: 0.01 } as const;
export function phone(): THREE.BufferGeometry {
	return merged([new THREE.BoxGeometry(PHONE.w, PHONE.h, PHONE.d)]);
}

/** A flat piece a metre each way, facing +z: what an open window is made of (see `crowdWindows.ts`). */
export function flat(): THREE.BufferGeometry {
	return merged([new THREE.PlaneGeometry(1, 1)]);
}

/** A skull a little longer than it's wide, from its chin to its crown (`FIGURE.neck` over the neck's foot). */
export const SKULL: readonly Ring[] = [
	{ y: -0.125, w: 0, f: 0, k: 0 },
	{ y: -0.12, w: 0.03, f: 0.055, k: 0.01, cz: 0.02 },
	{ y: -0.09, w: 0.065, f: 0.085, k: 0.05, cz: 0.012 },
	{ y: -0.035, w: 0.082, f: 0.098, k: 0.085 },
	{ y: 0.03, w: 0.088, f: 0.1, k: 0.1 },
	{ y: 0.09, w: 0.075, f: 0.085, k: 0.092 },
	{ y: 0.125, w: 0.04, f: 0.045, k: 0.05 },
	{ y: 0.138, w: 0, f: 0, k: 0 },
];

/** The head on its neck: that, and a nose (the neck's foot at the origin). */
export function head(): THREE.BufferGeometry {
	const neck = metres(new THREE.CylinderGeometry(0.044, 0.048, 0.12, 6, 1, true), Math.PI * 0.092, 0.12);
	neck.translate(0, 0.03, 0.005);
	const face = tube(SKULL, 8);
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
export function merged(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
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
