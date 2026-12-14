import * as THREE from "three/webgpu";
import { BODY } from "../anim/skeleton";

/**
 * A hero's shaped parts for the gritty look, made in code once at the start:
 * a torso lofted through cross-sections, limbs turned on a lathe, gloves
 * with a thumb, boots with a sole and toe, a masked head with a jaw and a
 * brow, and pads over the shoulders, elbows and knees.
 *
 * Each part is made in the frame `HeroRig.applyJoints` places it in, and
 * stays inside the shape it replaces (the primitives the comic look still
 * draws, which `Clearance`'s spheres were set for), so nothing drawn reaches
 * further than before. Pads sit inside their joint's clearance sphere.
 *
 * Texture coordinates are in metres (round the part, and along it), so one
 * cloth or leather tile is the same size on a forearm as on a chest.
 */

/** One cross-section of a loft: at `y`, half-width `w`, depth in front `f` and behind `k`, squareness `n`. */
export interface Ring {
	y: number;
	w: number;
	f: number;
	k: number;
	/** Superellipse exponent: 2 is an ellipse, more is squarer. */
	n?: number;
	/** The section's middle, off the axis. */
	cx?: number;
	cz?: number;
}

const sgnPow = (v: number, p: number) => Math.sign(v) * Math.abs(v) ** p;

/**
 * Loft a closed tube through cross-sections along y. A ring of zero size
 * closes an end. Normals are smooth across the seam, and point along the
 * axis at a closed end.
 */
export function loft(rings: readonly Ring[], segments: number): THREE.BufferGeometry {
	const cols = segments + 1;
	const pos: number[] = [];
	const uvs: number[] = [];
	let around = 0;
	for (const r of rings) around = Math.max(around, Math.PI * (r.w + (r.f + r.k) / 2));
	for (const r of rings) {
		const p = 2 / (r.n ?? 2);
		for (let j = 0; j < cols; j++) {
			const t = (j / segments) * Math.PI * 2;
			const c = Math.cos(t);
			const s = Math.sin(t);
			pos.push((r.cx ?? 0) + r.w * sgnPow(c, p), r.y, (r.cz ?? 0) + (s >= 0 ? r.f : r.k) * sgnPow(s, p));
			uvs.push((j / segments) * around, r.y);
		}
	}
	const index: number[] = [];
	for (let i = 0; i < rings.length - 1; i++) {
		for (let j = 0; j < segments; j++) {
			const a = i * cols + j;
			const b = a + cols;
			index.push(a, b, a + 1, b, b + 1, a + 1);
		}
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
	geo.setIndex(index);
	geo.computeVertexNormals();
	const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
	for (const [i, r] of rings.entries()) {
		const row = i * cols;
		if (r.w === 0 && r.f === 0 && r.k === 0) {
			// A closed end: straight out along the axis.
			const dir = i === 0 ? -1 : 1;
			for (let j = 0; j < cols; j++) nor.setXYZ(row + j, 0, dir, 0);
			continue;
		}
		// The seam: one normal for both copies of the point.
		const x = nor.getX(row) + nor.getX(row + segments);
		const y = nor.getY(row) + nor.getY(row + segments);
		const z = nor.getZ(row) + nor.getZ(row + segments);
		const l = Math.hypot(x, y, z) || 1;
		nor.setXYZ(row, x / l, y / l, z / l);
		nor.setXYZ(row + segments, x / l, y / l, z / l);
	}
	return geo;
}

/** A limb turned on a lathe: radius by height, round the y axis. */
export function lathe(profile: readonly (readonly [number, number])[], segments: number): THREE.BufferGeometry {
	return loft(
		profile.map(([y, r]) => ({ y, w: r, f: r, k: r })),
		segments,
	);
}

/**
 * A limb turned on a lathe, kept inside the capsule it replaces (radius
 * `r`, `h` from its middle to either tip): no point of the profile reaches
 * past it.
 */
function limb(profile: readonly (readonly [number, number])[], r: number, h: number, segments: number) {
	const straight = h - r;
	return lathe(
		profile.map(([y, radius]) => {
			const past = Math.max(0, Math.abs(y) - straight);
			const most = past >= r ? 0 : Math.sqrt(r * r - past * past);
			return [y, Math.min(radius, most * 0.985)] as const;
		}),
		segments,
	);
}

/** Close a loft's ends: a point just past the first and last ring. */
function capped(rings: Ring[], reach = 0.004): Ring[] {
	const first = rings[0] as Ring;
	const last = rings[rings.length - 1] as Ring;
	return [
		{ y: first.y - reach, w: 0, f: 0, k: 0, cx: first.cx, cz: first.cz },
		...rings,
		{ y: last.y + reach, w: 0, f: 0, k: 0, cx: last.cx, cz: last.cz },
	];
}

const scaleRings = (rings: Ring[], b: number): Ring[] =>
	rings.map((r) => ({ ...r, w: r.w * b, f: r.f * b, k: r.k * b, cx: (r.cx ?? 0) * b, cz: (r.cz ?? 0) * b }));

/**
 * The ribcage: broad at the chest, the back a little flatter than the
 * front, narrowing to the waist (centred where the comic look's chest
 * cylinder is, inside it: radius 0.15 to 0.2, depth 0.68 of that).
 */
export function chestShape(b: number): THREE.BufferGeometry {
	return loft(capped(scaleRings(CHEST, b), 0.002), 28);
}

/** The comic look's chest cylinder's radius at a height (its depth is 0.68 of it). */
const chestRadius = (y: number) => 0.15 + (0.05 * (y + 0.18)) / 0.36;

/** The ribcage's sections, as shares of that cylinder: half-width, front, back. */
const CHEST: Ring[] = (
	[
		[-0.18, 0.84, 0.58, 0.6, 2.2],
		[-0.12, 0.87, 0.6, 0.62, 2.2],
		[-0.05, 0.92, 0.625, 0.64, 2.25],
		[0.02, 0.96, 0.65, 0.64, 2.25],
		[0.08, 0.965, 0.655, 0.635, 2.25],
		[0.13, 0.965, 0.65, 0.64, 2.25],
		[0.162, 0.94, 0.6, 0.62, 2.2],
		[0.175, 0.82, 0.5, 0.54, 2.1],
		[0.18, 0.55, 0.36, 0.4, 2],
	] as const
).map(([y, w, f, k, n]) => {
	const r = chestRadius(y);
	return { y, w: w * r, f: f * r, k: k * r, n };
});

/** A section of a loft at any height, between its rings. */
function sectionAt(rings: readonly Ring[], y: number): Ring {
	for (let i = 0; i < rings.length - 1; i++) {
		const a = rings[i] as Ring;
		const c = rings[i + 1] as Ring;
		if (y <= c.y || i === rings.length - 2) {
			const t = Math.min(1, Math.max(0, (y - a.y) / (c.y - a.y)));
			const l = (p: number, q: number) => p + (q - p) * t;
			return { y, w: l(a.w, c.w), f: l(a.f, c.f), k: l(a.k, c.k), n: l(a.n ?? 2, c.n ?? 2) };
		}
	}
	return rings[0] as Ring;
}

/** The emblem's patch: the chest's own surface over the breastbone, lifted a hair off it (uv 0..1 over it). */
export function emblemPatch(b: number, size: number, centreY: number): THREE.BufferGeometry {
	const cols = 12;
	const rows = 12;
	const pos: number[] = [];
	const uvs: number[] = [];
	for (let r = 0; r <= rows; r++) {
		const y = centreY + (r / rows - 0.5) * size;
		const ring = sectionAt(CHEST, y);
		const p = 2 / (ring.n ?? 2);
		for (let c = 0; c <= cols; c++) {
			// Across the patch; the angle on the section that gives it, and how far forward that is.
			const x = (c / cols - 0.5) * size;
			const cosT = sgnPow(Math.max(-1, Math.min(1, x / (ring.w * b))), 1 / p);
			const sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
			pos.push(x, y, ring.f * b * sinT ** p + 0.002);
			uvs.push(c / cols, r / rows);
		}
	}
	const index: number[] = [];
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < cols; c++) {
			const a = r * (cols + 1) + c;
			const d = a + cols + 1;
			index.push(a, a + 1, d, a + 1, d + 1, d);
		}
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
	geo.setIndex(index);
	geo.computeVertexNormals();
	return geo;
}

/** The waist: narrower than the ribcage, inside the comic look's waist cylinder (radius 0.15, depth 0.105). */
export function waistShape(b: number): THREE.BufferGeometry {
	const rings: Ring[] = [
		{ y: -0.1, w: 0.13, f: 0.094, k: 0.098, n: 2.2 },
		{ y: -0.05, w: 0.126, f: 0.096, k: 0.097, n: 2.3 },
		{ y: 0, w: 0.12, f: 0.093, k: 0.094, n: 2.3 },
		{ y: 0.05, w: 0.122, f: 0.095, k: 0.096, n: 2.3 },
		{ y: 0.1, w: 0.128, f: 0.096, k: 0.098, n: 2.3 },
	];
	return loft(capped(scaleRings(rings, b), 0.002), 28);
}

/** The hips, in trunks: inside the comic look's flattened ball (0.17 across, 0.105 up, 0.122 deep). */
export function hipsShape(b: number): THREE.BufferGeometry {
	const rings: Ring[] = [];
	const steps = 14;
	for (let i = 0; i <= steps; i++) {
		const y = -0.105 + (0.21 * i) / steps;
		const s = Math.sqrt(Math.max(0, 1 - (y / 0.105) ** 2));
		rings.push({ y: y * b, w: 0.166 * s, f: 0.112 * s, k: 0.12 * s, n: 2 });
	}
	return loft(scaleRings(rings, b), 28);
}

/** The belt round the hips (as wide as the comic look's), with its buckle. */
export function beltShape(b: number): THREE.BufferGeometry {
	const rings: Ring[] = [
		{ y: -0.025, w: 0.15, f: 0.106, k: 0.106 },
		{ y: -0.021, w: 0.158, f: 0.113, k: 0.113 },
		{ y: 0.021, w: 0.158, f: 0.113, k: 0.113 },
		{ y: 0.025, w: 0.15, f: 0.106, k: 0.106 },
	];
	const belt = loft(scaleRings(rings, b), 28);
	const buckle = new THREE.BoxGeometry(0.05 * b, 0.038, 0.012);
	buckle.translate(0, 0, 0.107 * b);
	return merge([belt, buckle]);
}

/** The neck (inside the comic look's capsule, radius 0.05): a little thicker where it meets the shoulders. */
export function neckShape(b: number): THREE.BufferGeometry {
	const r = 0.05 * b;
	return limb(
		[
			[-0.09, 0],
			[-0.085, 0.03 * b],
			[-0.065, 0.049 * b],
			[-0.03, 0.047 * b],
			[0, 0.044 * b],
			[0.04, 0.043 * b],
			[0.07, 0.04 * b],
			[0.085, 0.025 * b],
			[0.09, 0],
		].map(([y, w]) => [Math.max(-0.04 - r, Math.min(0.04 + r, y as number)), w as number] as const),
		r,
		0.04 + r,
		14,
	);
}

/** Where the head reaches out to (the comic look's head is a ball of 0.12; clearance checks 0.125). */
const HEAD_MOST = 0.123;

/** A point on the head's surface, given a direction from its middle (x left, y up, z forward). */
function headPoint(dx: number, dy: number, dz: number, out: THREE.Vector3): THREE.Vector3 {
	const smooth = (a: number, b: number, v: number) => {
		const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
		return t * t * (3 - 2 * t);
	};
	let x = dx * 0.112;
	let y = dy * 0.122;
	let z = dz * 0.116;
	const front = smooth(0.2, 0.8, dz);
	const low = smooth(0, -0.7, dy);
	// The skull a little fuller behind and above.
	if (dz < 0) z *= 1 + 0.04 * -dz;
	// The jaw: narrower toward the chin, the chin forward.
	x *= 1 - 0.28 * low * smooth(-0.4, 0.6, dz);
	z += 0.012 * front * low;
	// Cheekbones and the brow, standing a little proud; eye sockets set in.
	const brow = Math.exp(-(((dy - 0.22) / 0.1) ** 2)) * front;
	const eyes = Math.exp(-(((dy - 0.08) / 0.08) ** 2) - ((Math.abs(dx) - 0.33) / 0.15) ** 2) * front;
	const nose = Math.exp(-(((dy + 0.05) / 0.12) ** 2) - (dx / 0.1) ** 2) * front;
	const bump = 0.008 * brow - 0.006 * eyes + 0.009 * nose;
	const l = Math.hypot(dx, dy, dz) || 1;
	x += (dx / l) * bump;
	y += (dy / l) * bump;
	z += (dz / l) * bump;
	out.set(x, y, z);
	const r = out.length();
	if (r > HEAD_MOST) out.multiplyScalar(HEAD_MOST / r);
	return out;
}

/**
 * A head under a cowl: the mask over the skull, brow and eyes, the jaw and
 * mouth bare. Two groups: 0 the mask, 1 the skin.
 */
export function headShape(): THREE.BufferGeometry {
	const segs = 30;
	const rows = 22;
	const pos: number[] = [];
	const uvs: number[] = [];
	const p = new THREE.Vector3();
	for (let r = 0; r <= rows; r++) {
		const phi = (r / rows) * Math.PI;
		for (let c = 0; c <= segs; c++) {
			const t = (c / segs) * Math.PI * 2;
			headPoint(Math.sin(phi) * Math.cos(t), Math.cos(phi), Math.sin(phi) * Math.sin(t), p);
			pos.push(p.x, p.y, p.z);
			uvs.push((c / segs) * 0.72, (1 - r / rows) * 0.36);
		}
	}
	const mask: number[] = [];
	const skin: number[] = [];
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < segs; c++) {
			const a = r * (segs + 1) + c;
			const d = a + segs + 1;
			// Bare: the face below the nose and above the chin, in front of the ears. (Decided a quad at a
			// time, by its middle's direction, so the mask's edge runs along the mesh's own lines.)
			const phi = ((r + 0.5) / rows) * Math.PI;
			const t = ((c + 0.5) / segs) * Math.PI * 2;
			const bare = Math.abs(t - Math.PI / 2) < 1.05 && phi > Math.PI * 0.545 && phi < Math.PI * 0.84;
			(bare ? skin : mask).push(a, a + 1, d, a + 1, d + 1, d);
		}
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
	geo.setIndex([...mask, ...skin]);
	geo.addGroup(0, mask.length, 0);
	geo.addGroup(mask.length, skin.length, 1);
	geo.computeVertexNormals();
	// (The seam, and the poles: one normal for every copy of a point.)
	const nor = geo.getAttribute("normal") as THREE.BufferAttribute;
	for (let r = 0; r <= rows; r++) {
		const row = r * (segs + 1);
		if (r === 0 || r === rows) {
			for (let c = 0; c <= segs; c++) nor.setXYZ(row + c, 0, r === 0 ? 1 : -1, 0);
			continue;
		}
		const x = nor.getX(row) + nor.getX(row + segs);
		const y = nor.getY(row) + nor.getY(row + segs);
		const z = nor.getZ(row) + nor.getZ(row + segs);
		const l = Math.hypot(x, y, z) || 1;
		nor.setXYZ(row, x / l, y / l, z / l);
		nor.setXYZ(row + segs, x / l, y / l, z / l);
	}
	return geo;
}

/** The two lenses over the eyes (the left one at +x), on the mask's surface. */
export function lensShape(): THREE.BufferGeometry {
	const parts: THREE.BufferGeometry[] = [];
	const p = new THREE.Vector3();
	for (const side of [-1, 1]) {
		const lens = new THREE.SphereGeometry(1, 14, 8);
		lens.scale(0.024, 0.012, 0.008);
		lens.rotateZ(side * -0.22);
		// Where the eye is, on the surface: tipped to face out along it.
		const dir = new THREE.Vector3(side * 0.34, 0.09, 0.94).normalize();
		headPoint(dir.x, dir.y, dir.z, p);
		const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
		lens.applyQuaternion(q);
		// (Its back half sunk into the mask, its face standing proud of it.)
		p.addScaledVector(dir, 0.001);
		lens.translate(p.x, p.y, p.z);
		parts.push(lens);
	}
	return merge(parts);
}

/** The deltoid under a shoulder pad (inside the comic look's shoulder ball, 0.075). */
export function shoulderShape(b: number): THREE.BufferGeometry {
	return new THREE.SphereGeometry(0.066 * b, 18, 12);
}

/**
 * A pad: part of a sphere of radius `r` round a joint, the cap within
 * `spread` radians of `dir`, with a rolled rim.
 */
function padShape(r: number, dir: THREE.Vector3, spread: number, thick: number): THREE.BufferGeometry {
	const rings: Ring[] = [];
	const steps = 5;
	// Built about +y, then turned to face `dir`.
	for (let i = 0; i <= steps; i++) {
		const a = (spread * i) / steps;
		const rr = r * Math.sin(a);
		rings.push({ y: r * Math.cos(a), w: rr, f: rr, k: rr });
	}
	// The rim rolls under, then back in to the body.
	const a = spread;
	const inner = r - thick;
	rings.push({ y: inner * Math.cos(a), w: inner * Math.sin(a), f: inner * Math.sin(a), k: inner * Math.sin(a) });
	rings.reverse();
	const geo = loft(rings, 16);
	geo.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
	return geo;
}

/** A shoulder pad, over the top and outside of the shoulder (`side` +1 left, -1 right). */
export function shoulderPad(b: number, side: number): THREE.BufferGeometry {
	return padShape(0.074 * b, new THREE.Vector3(side * 0.55, 0.85, 0), 1.05, 0.012);
}

/**
 * The upper arm, shoulder (−y) to elbow (+y), inside the comic look's
 * capsule (radius 0.058, 0.326 long).
 */
export function upperArmShape(b: number): THREE.BufferGeometry {
	const h = (BODY.upperArm - 0.08) / 2 + 0.058 * b;
	return limb(
		[
			[-h, 0],
			[-h + 0.012, 0.034 * b],
			[-h + 0.04, 0.052 * b],
			[-0.06, 0.056 * b],
			[-0.01, 0.057 * b],
			[0.05, 0.052 * b],
			[0.1, 0.047 * b],
			[h - 0.03, 0.044 * b],
			[h - 0.01, 0.03 * b],
			[h, 0],
		],
		0.058 * b,
		h,
		16,
	);
}

/**
 * The forearm, elbow (−y) to wrist (+y), with a glove's cuff at the wrist:
 * inside the comic look's capsule (radius 0.052, 0.274 long).
 */
export function forearmShape(b: number): THREE.BufferGeometry {
	const h = (BODY.forearm - 0.12) / 2 + 0.052 * b;
	return limb(
		[
			[-h, 0],
			[-h + 0.012, 0.03 * b],
			[-h + 0.035, 0.044 * b],
			[-0.06, 0.05 * b],
			[-0.02, 0.049 * b],
			[0.03, 0.042 * b],
			[0.07, 0.037 * b],
			// The glove's cuff, flared.
			[0.075, 0.045 * b],
			[0.1, 0.046 * b],
			[h - 0.014, 0.043 * b],
			[h - 0.004, 0.03 * b],
			[h, 0],
		],
		0.052 * b,
		h,
		16,
	);
}

/**
 * A pad over the elbow or knee: round the joint at local `y`, facing −z
 * (the elbow's point is behind the forearm) or +z (a knee's front).
 */
export function jointPad(r: number, y: number, facing: number): THREE.BufferGeometry {
	const geo = padShape(r, new THREE.Vector3(0, 0, facing), 0.85, 0.01);
	geo.translate(0, y, 0);
	return geo;
}

/**
 * A gloved fist round the hand's middle: knuckles along +y (the way the
 * forearm points), the palm toward +z, the thumb at +x (`thumb` −1 puts it
 * at −x). Inside the comic look's ball (0.062).
 */
export function gloveShape(b: number, thumb: number): THREE.BufferGeometry {
	const s = b;
	const rings: Ring[] = [
		{ y: -0.044, w: 0.033, f: 0.025, k: 0.025, n: 2.2 },
		{ y: -0.03, w: 0.042, f: 0.031, k: 0.03, n: 2.6 },
		{ y: 0, w: 0.045, f: 0.034, k: 0.032, n: 2.8 },
		// The knuckles stand up on the back of the hand (−z); the curled fingers round the front.
		{ y: 0.025, w: 0.044, f: 0.033, k: 0.035, n: 3 },
		{ y: 0.04, w: 0.04, f: 0.03, k: 0.03, n: 2.8 },
		{ y: 0.048, w: 0.03, f: 0.022, k: 0.02, n: 2.4 },
	];
	const fist = loft(capped(scaleRings(rings, s), 0.004), 16);
	// The thumb: across the front of the curled fingers, from the side of the palm.
	const thumbGeo = lathe(
		[
			[-0.02, 0],
			[-0.017, 0.0095],
			[0, 0.011],
			[0.016, 0.0095],
			[0.02, 0],
		],
		10,
	);
	thumbGeo.scale(s, s, s);
	thumbGeo.rotateZ(thumb * 1.0);
	thumbGeo.translate(thumb * 0.018 * s, 0.006 * s, 0.026 * s);
	return merge([fist, thumbGeo]);
}

/** The thigh, hip (−y) to knee (+y), inside the comic look's capsule (radius 0.08, 0.48 long). */
export function thighShape(b: number): THREE.BufferGeometry {
	const h = (BODY.thigh - 0.1) / 2 + 0.08 * b;
	return limb(
		[
			[-h, 0],
			[-h + 0.016, 0.05 * b],
			[-h + 0.05, 0.074 * b],
			[-0.1, 0.079 * b],
			[-0.03, 0.077 * b],
			[0.06, 0.068 * b],
			[0.14, 0.058 * b],
			[h - 0.04, 0.054 * b],
			[h - 0.012, 0.04 * b],
			[h, 0],
		],
		0.08 * b,
		h,
		18,
	);
}

/**
 * The shin, knee (−y) to ankle (+y), booted from mid-calf down: inside the
 * comic look's capsule (radius 0.065, 0.44 long). Two groups: 0 the suit's
 * leg above the boot, 1 the boot.
 */
export function shinShape(b: number): THREE.BufferGeometry {
	const h = (BODY.shin - 0.1) / 2 + 0.065 * b;
	const geo = limb(
		[
			[-h, 0],
			[-h + 0.014, 0.04 * b],
			[-h + 0.04, 0.056 * b],
			[-0.12, 0.063 * b],
			[-0.07, 0.064 * b],
			[-0.03, 0.058 * b],
			// The top of the boot, rolled.
			[-0.012, 0.054 * b],
			[-0.008, 0.06 * b],
			[0.004, 0.06 * b],
			[0.01, 0.055 * b],
			[0.08, 0.049 * b],
			[0.15, 0.046 * b],
			[h - 0.02, 0.046 * b],
			[h - 0.006, 0.034 * b],
			[h, 0],
		],
		0.065 * b,
		h,
		18,
	);
	// (The boot starts at the seventh ring: six bands of 18 quads above it are the suit.)
	const index = geo.getIndex() as THREE.BufferAttribute;
	const split = 6 * 18 * 6;
	geo.addGroup(0, split, 0);
	geo.addGroup(split, index.count - split, 1);
	return geo;
}

/**
 * A boot's foot, round the ankle (turned as the body is): heel behind, toe
 * in front, inside the comic look's foot block (0.1 wide, 0.07 high from
 * 0.08 below the ankle, 0.06 behind it to 0.16 in front). Two groups: 0
 * the leather, 1 the sole.
 */
export function bootShape(b: number): THREE.BufferGeometry {
	const wide = 0.05 * b;
	// Sections from heel to toe (y here is forward; turned after): half-width, top and bottom.
	const sections: [number, number, number, number][] = [
		[-0.056, 0.6, -0.02, -0.066],
		[-0.05, 0.84, -0.014, -0.068],
		[-0.03, 0.9, -0.011, -0.068],
		[0.01, 0.92, -0.012, -0.068],
		[0.05, 0.95, -0.026, -0.068],
		[0.09, 0.96, -0.04, -0.068],
		[0.125, 0.92, -0.048, -0.068],
		[0.148, 0.78, -0.053, -0.068],
		[0.155, 0.5, -0.058, -0.066],
	];
	const upper = (top: number, bottom: number): [number, number] => [(top + bottom) / 2, (top - bottom) / 2];
	// (Turned so +y becomes +z: a section's front, +z, becomes −y. So `f` is how far down it reaches.)
	const rings: Ring[] = sections.map(([y, w, top, bottom]) => {
		const [mid, half] = upper(top, bottom);
		return { y, w: w * wide, f: half, k: half, n: 3, cz: -mid };
	});
	const leather = loft(capped(rings, 0.003), 18);
	leather.rotateX(Math.PI / 2);
	const sole: Ring[] = sections.map(([y, w]) => ({
		y,
		w: Math.min(1, w + 0.04) * wide,
		f: 0.007,
		k: 0.007,
		n: 4,
		cz: 0.073,
	}));
	const soleGeo = loft(capped(sole, 0.002), 18);
	soleGeo.rotateX(Math.PI / 2);
	const geo = merge([leather, soleGeo]);
	const leatherCount = (leather.getIndex() as THREE.BufferAttribute).count;
	geo.addGroup(0, leatherCount, 0);
	geo.addGroup(leatherCount, (geo.getIndex() as THREE.BufferAttribute).count - leatherCount, 1);
	return geo;
}

/** Several indexed geometries (position, normal, uv) as one. */
export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
	const pos: number[] = [];
	const nor: number[] = [];
	const uvs: number[] = [];
	const index: number[] = [];
	for (const g of parts) {
		const base = pos.length / 3;
		const p = g.getAttribute("position") as THREE.BufferAttribute;
		const n = g.getAttribute("normal") as THREE.BufferAttribute;
		const u = g.getAttribute("uv") as THREE.BufferAttribute | undefined;
		for (let i = 0; i < p.count; i++) {
			pos.push(p.getX(i), p.getY(i), p.getZ(i));
			nor.push(n.getX(i), n.getY(i), n.getZ(i));
			uvs.push(u ? u.getX(i) : 0, u ? u.getY(i) : 0);
		}
		const idx = g.getIndex();
		if (idx) for (let i = 0; i < idx.count; i++) index.push(base + idx.getX(i));
		else for (let i = 0; i < p.count; i++) index.push(base + i);
		g.dispose();
	}
	const out = new THREE.BufferGeometry();
	out.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	out.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
	out.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
	out.setIndex(index);
	return out;
}

/** Seeded numbers (the same grime every visit). */
function dice(seed: number): () => number {
	let s = seed % 2147483647;
	if (s <= 0) s += 2147483646;
	return () => {
		s = (s * 16807) % 2147483647;
		return (s - 1) / 2147483646;
	};
}

/** Value noise that wraps round the tile, `cells` across. */
function wrapNoise(size: number, cells: number, rand: () => number): Float32Array {
	const lattice = new Float32Array(cells * cells);
	for (let i = 0; i < lattice.length; i++) lattice[i] = rand();
	const at = (x: number, y: number) => lattice[(y % cells) * cells + (x % cells)] as number;
	const out = new Float32Array(size * size);
	for (let y = 0; y < size; y++) {
		const fy = (y / size) * cells;
		const iy = Math.floor(fy);
		const ty = fy - iy;
		const sy = ty * ty * (3 - 2 * ty);
		for (let x = 0; x < size; x++) {
			const fx = (x / size) * cells;
			const ix = Math.floor(fx);
			const tx = fx - ix;
			const sx = tx * tx * (3 - 2 * tx);
			const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx;
			const c = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
			out[y * size + x] = a + (c - a) * sy;
		}
	}
	return out;
}

/** Stretch a field to fill 0..1. */
function stretch(f: Float32Array): Float32Array {
	let lo = Number.POSITIVE_INFINITY;
	let hi = Number.NEGATIVE_INFINITY;
	for (const v of f) {
		lo = Math.min(lo, v);
		hi = Math.max(hi, v);
	}
	for (let i = 0; i < f.length; i++) f[i] = ((f[i] as number) - lo) / (hi - lo || 1);
	return f;
}

/** The side of the grime tile, in texels. */
export const GRIME_TILE = 256;

/**
 * What a fight leaves on a suit, as a tile that wraps: R where dust and
 * dirt gather (blotches), G scuffs and scratches, B spatter. Each is 0..1,
 * and a part shows more of it the higher its value is over a threshold the
 * fight lowers.
 */
export function bakeGrime(size = GRIME_TILE): Uint8Array {
	const rand = dice(4243);
	const n = size * size;
	const blotch = new Float32Array(n);
	for (const [cells, amp] of [
		[3, 1],
		[6, 0.5],
		[12, 0.3],
		[24, 0.18],
	] as const) {
		const f = wrapNoise(size, cells, rand);
		for (let i = 0; i < n; i++) blotch[i] = (blotch[i] as number) + (f[i] as number) * amp;
	}
	stretch(blotch);
	// Scuffs: short straight scratches.
	const scuff = new Float32Array(n);
	for (let k = 0; k < 140; k++) {
		const x0 = rand() * size;
		const y0 = rand() * size;
		const a = rand() * Math.PI;
		const len = 6 + rand() * 26;
		const depth = 0.35 + 0.65 * rand();
		for (let s = 0; s < len; s++) {
			const x = (((Math.round(x0 + Math.cos(a) * s) % size) + size) % size) as number;
			const y = (((Math.round(y0 + Math.sin(a) * s) % size) + size) % size) as number;
			const i = y * size + x;
			scuff[i] = Math.max(scuff[i] as number, depth);
		}
	}
	// Spatter: drops in clusters, bigger in the middle of each.
	const spatter = new Float32Array(n);
	for (let c = 0; c < 26; c++) {
		const cx = rand() * size;
		const cy = rand() * size;
		const drops = 6 + Math.floor(rand() * 14);
		const reach = 6 + rand() * 18;
		const weight = rand();
		for (let d = 0; d < drops; d++) {
			const a = rand() * Math.PI * 2;
			const far = rand() * reach;
			const r = Math.max(0.8, (1 - far / reach) * (1.5 + rand() * 3.5));
			const px = cx + Math.cos(a) * far;
			const py = cy + Math.sin(a) * far;
			const R = Math.ceil(r);
			for (let dy = -R; dy <= R; dy++) {
				for (let dx = -R; dx <= R; dx++) {
					const t = Math.hypot(dx, dy) / r;
					if (t >= 1) continue;
					const x = (((Math.floor(px) + dx) % size) + size) % size;
					const y = (((Math.floor(py) + dy) % size) + size) % size;
					const i = y * size + x;
					spatter[i] = Math.max(spatter[i] as number, (0.4 + 0.6 * weight) * (1 - t * t * 0.5));
				}
			}
		}
	}
	const out = new Uint8Array(n * 4);
	for (let i = 0; i < n; i++) {
		out[i * 4] = Math.round((blotch[i] as number) * 255);
		out[i * 4 + 1] = Math.round((scuff[i] as number) * 255);
		out[i * 4 + 2] = Math.round((spatter[i] as number) * 255);
		out[i * 4 + 3] = 255;
	}
	return out;
}
