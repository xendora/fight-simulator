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
	return carved(loft(capped(scaleRings(CHEST, b), 0.002), 36), b, chestCarve, CHEST_Y);
}

/**
 * The comic look's: a drum, tapered to the waist and flattened front to back, its top sloping in to the neck. (A cape
 * lies on that and goes down their back: with the top as wide as the shoulders, the cloth was in it.)
 */
export function chestDrum(b: number): THREE.BufferGeometry {
	const geo = new THREE.CylinderGeometry(0.2 * b, 0.15 * b, 0.36, 16, 8);
	const p = geo.getAttribute("position") as THREE.BufferAttribute;
	for (let i = 0; i < p.count; i++) {
		if (p.getY(i) > 0.179) p.setXYZ(i, p.getX(i) * 0.72, 0.18, p.getZ(i) * 0.72);
	}
	geo.computeVertexNormals();
	geo.scale(1, 1, 0.66);
	return geo;
}

/** The chest's height, bottom to top (its rings'), for the carving. */
const CHEST_Y = [-0.182, 0.182] as const;

/**
 * How far in from the ribcage's surface the muscle under the suit shows (metres), at a point across it (`x`, of a
 * standard build) and up it (`up`, 0 at its bottom, 1 at its top): the breastbone, the underside of each
 * pectoral (curving up toward the arm), the ribs below them, the hollow under the collarbones.
 */
function chestCarve(x: number, up: number): number {
	const ax = Math.abs(x);
	const under = 0.3 + 0.9 * ax;
	let inward = 0.02 * bump(ax, 0, 0.016) * smoothstep(0.15, 0.4, up);
	inward += 0.024 * bump(up, under, 0.05) * smoothstep(0.16, 0.02, ax);
	inward += 0.014 * smoothstep(under - 0.02, under - 0.25, up) * smoothstep(0.0, 0.05, ax);
	inward += 0.01 * bump(up, 0.86, 0.05) * smoothstep(0.02, 0.06, ax);
	return inward;
}

/** The abdomen in blocks: a line down the middle and two across, and the sides in from them. */
function absCarve(x: number, up: number): number {
	const ax = Math.abs(x);
	let inward = 0;
	for (const r of [0.35, 0.65]) inward += 0.016 * bump(up, r, 0.03) * smoothstep(0.12, 0.0, ax);
	inward += 0.016 * bump(ax, 0, 0.012);
	return inward + 0.01 * smoothstep(0.06, 0.14, ax);
}

/**
 * A torso part with the muscle under the suit carved into its front: only ever in (toward its axis), so it stays
 * inside the shape the clearance is set for. (`b` is the build: the carving goes by a standard one's widths.)
 */
function carved(
	geo: THREE.BufferGeometry,
	b: number,
	carve: (x: number, up: number) => number,
	span: readonly [number, number],
): THREE.BufferGeometry {
	const p = geo.getAttribute("position") as THREE.BufferAttribute;
	for (let i = 0; i < p.count; i++) {
		const x = p.getX(i);
		const y = p.getY(i);
		const z = p.getZ(i);
		if (z <= 0) continue;
		const up = (y - span[0]) / (span[1] - span[0]);
		const inward = carve(x / b, up) * smoothstep(0, 0.05, z);
		const len = Math.hypot(x, z) || 1;
		p.setXYZ(i, x - (x / len) * inward, y, z - (z / len) * inward);
	}
	geo.computeVertexNormals();
	return geo;
}

/** The waist's height, bottom to top. */
const ABS_Y = [-0.102, 0.102] as const;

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
	// (On the chest as it's carved: printed on it, it follows the muscle under it.)
	return carved(geo, b, chestCarve, CHEST_Y);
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
	return carved(loft(capped(scaleRings(rings, b), 0.002), 36), b, absCarve, ABS_Y);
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

const smoothstep = (a: number, b: number, v: number) => {
	const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
	return t * t * (3 - 2 * t);
};
const bump = (v: number, at: number, w: number) => Math.exp(-(((v - at) / w) ** 2));

/**
 * A point on the head's surface, given a direction from its middle (x left, y up, z forward): the skull, the jaw
 * narrowing to the chin, and a face carved into it (never built out: it stays inside `HEAD_MOST`). The sockets
 * set in under the brow, in either side of the nose and under the cheekbones, a line for the mouth, the temples in.
 */
function headPoint(dx: number, dy: number, dz: number, out: THREE.Vector3): THREE.Vector3 {
	let x = dx * 0.11;
	const y = dy * 0.123;
	let z = dz * 0.117;
	const front = smoothstep(0.15, 0.75, dz);
	const low = smoothstep(0.05, -0.75, dy);
	// The skull a little fuller behind and above.
	if (dz < 0) z *= 1 + 0.05 * -dz;
	// The jaw: narrower toward the chin, the chin forward.
	x *= 1 - 0.3 * low * smoothstep(-0.3, 0.6, dz);
	z += 0.006 * front * low;
	const ax = Math.abs(dx);
	let inward = 0.016 * bump(dy, 0.1, 0.075) * bump(ax, 0.32, 0.13) * front;
	inward += 0.005 * bump(dy, -0.12, 0.1) * bump(ax, 0.24, 0.07) * front;
	inward += 0.004 * bump(dy, -0.32, 0.08) * bump(ax, 0.5, 0.12) * front;
	inward += 0.003 * bump(dy, -0.43, 0.02) * bump(ax, 0, 0.16) * front;
	inward += 0.007 * bump(dy, 0.18, 0.12) * bump(ax, 0.72, 0.12);
	const l = Math.hypot(dx, dy, dz) || 1;
	out.set(x - (dx / l) * inward, y - (dy / l) * inward, z - (dz / l) * inward);
	const r = out.length();
	if (r > HEAD_MOST) out.multiplyScalar(HEAD_MOST / r);
	return out;
}

/** Is a direction from the head's middle in one of the eyes (they light), or in the bare face (below the mask)? */
function faceAt(dx: number, dy: number, dz: number): "eye" | "bare" | "mask" {
	if ((dy - 0.1) ** 2 / 0.05 ** 2 + (Math.abs(dx) - 0.33) ** 2 / 0.11 ** 2 < 1 && dz > 0.6) return "eye";
	if (dz > 0.35 && dy < -0.05 && dy > -0.62 && Math.abs(dx) < 0.62) return "bare";
	return "mask";
}

/** A hood's own surface, from the head's middle (across, up, front to back): fuller than the skull, inside what clearance checks. */
const HOOD = [0.117, 0.123, 0.121] as const;
/** The face in a hood's opening, set back by this share of itself. */
const HOOD_FACE = 0.92;

/** A hood's opening, in degrees: how far either side of straight ahead, and how far above and below level. */
const OPENING = { across: 45, top: 30, bottom: -60 } as const;

/**
 * How far into a hood's opening a direction from the head's middle is: 1 well inside (the face shows), 0 on the
 * hood, between at its edge. The opening runs along lines of the head's own grid (every 7.5° round it and 5° up it;
 * the comic look's ball, 15° and 10°), so its edge is clean: an oval cut across them was a staircase.
 */
export function hoodOpening(dx: number, dy: number, dz: number): number {
	return smoothstep(-4, 4, intoOpening(dx, dy, dz));
}

/** How far into a hood's opening a direction from the head's middle is, in degrees (less than 0: on the hood). */
export function intoOpening(dx: number, dy: number, dz: number): number {
	const l = Math.hypot(dx, dy, dz) || 1;
	const across = (Math.atan2(dx, dz) * 180) / Math.PI;
	const up = (Math.asin(Math.max(-1, Math.min(1, dy / l))) * 180) / Math.PI;
	return Math.min(OPENING.across - Math.abs(across), OPENING.top - up, up - OPENING.bottom);
}

/** What the comic look's cowl leaves bare, the jaw: so far round to either side of straight ahead, and from so far down (degrees, along the ball's own lines). */
const JAW = { across: 75, top: -10 } as const;

/** What the comic look has over the head: a cowl or a hood, a ball round all of it down to the neck, with the jaw's or the face's opening left out. */
export function headShell(radius: number, hood: boolean): THREE.BufferGeometry {
	const ball = new THREE.SphereGeometry(radius, 24, 18);
	const pos = ball.getAttribute("position") as THREE.BufferAttribute;
	const index = ball.getIndex() as THREE.BufferAttribute;
	const kept: number[] = [];
	const D = 180 / Math.PI;
	for (let i = 0; i < index.count; i += 3) {
		const [a, b, c] = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
		const x = pos.getX(a) + pos.getX(b) + pos.getX(c);
		const y = pos.getY(a) + pos.getY(b) + pos.getY(c);
		const z = pos.getZ(a) + pos.getZ(b) + pos.getZ(c);
		const jaw = Math.abs(Math.atan2(x, z)) * D < JAW.across && Math.atan2(y, Math.hypot(x, z)) * D < JAW.top;
		if (hood ? hoodOpening(x, y, z) < 0.5 : !jaw) kept.push(a, b, c);
	}
	ball.setIndex(kept);
	return ball;
}

/**
 * A point on a hooded head (Vesper's): the hood over the top, back and sides and down round the neck, a seam
 * raised along it from the brow to the nape, and the masked face (as `headPoint` has it) set back in the opening.
 */
function hoodPoint(dx: number, dy: number, dz: number, out: THREE.Vector3): THREE.Vector3 {
	const open = hoodOpening(dx, dy, dz);
	const l = Math.hypot(dx, dy, dz) || 1;
	const seam = 1 + 0.03 * bump(dx / l, 0, 0.07) * smoothstep(-0.35, 0.25, dy / l) * smoothstep(0.95, 0.6, dz / l);
	headPoint(dx, dy, dz, out).multiplyScalar(HOOD_FACE);
	out.set(
		(dx / l) * HOOD[0] * seam * (1 - open) + out.x * open,
		(dy / l) * HOOD[1] * seam * (1 - open) + out.y * open,
		(dz / l) * HOOD[2] * seam * (1 - open) + out.z * open,
	);
	const most = out.length();
	if (most > HEAD_MOST) out.multiplyScalar(HEAD_MOST / most);
	return out;
}

/**
 * A head under a cowl: the mask over the skull, brow and eyes, its eyes lit white, the jaw and mouth bare.
 * Three groups: 0 the mask, 1 the skin, 2 the eyes (chosen a quad at a time by its middle's direction, so each
 * edge runs along the mesh's own lines). Hooded, a fourth, 3, is the hood, and the rest is what shows in its opening.
 */
export function headShape(hooded = false): THREE.BufferGeometry {
	const segs = 48;
	const rows = 36;
	const pos: number[] = [];
	const uvs: number[] = [];
	const p = new THREE.Vector3();
	for (let r = 0; r <= rows; r++) {
		const phi = (r / rows) * Math.PI;
		for (let c = 0; c <= segs; c++) {
			const t = (c / segs) * Math.PI * 2;
			(hooded ? hoodPoint : headPoint)(Math.sin(phi) * Math.cos(t), Math.cos(phi), Math.sin(phi) * Math.sin(t), p);
			pos.push(p.x, p.y, p.z);
			uvs.push((c / segs) * 0.72, (1 - r / rows) * 0.36);
		}
	}
	const groups: Record<"mask" | "bare" | "eye" | "hood", number[]> = { mask: [], bare: [], eye: [], hood: [] };
	for (let r = 0; r < rows; r++) {
		for (let c = 0; c < segs; c++) {
			const a = r * (segs + 1) + c;
			const d = a + segs + 1;
			const phi = ((r + 0.5) / rows) * Math.PI;
			const t = ((c + 0.5) / segs) * Math.PI * 2;
			const [dx, dy, dz] = [Math.sin(phi) * Math.cos(t), Math.cos(phi), Math.sin(phi) * Math.sin(t)];
			// (Hooded, the face is in the hood's shadow: the mask all over it, and only the eyes lit.)
			const face = faceAt(dx, dy, dz);
			const which = !hooded ? face : hoodOpening(dx, dy, dz) < 0.5 ? "hood" : face === "eye" ? "eye" : "mask";
			groups[which].push(a, a + 1, d, a + 1, d + 1, d);
		}
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
	geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
	geo.setIndex([...groups.mask, ...groups.bare, ...groups.eye, ...groups.hood]);
	geo.addGroup(0, groups.mask.length, 0);
	geo.addGroup(groups.mask.length, groups.bare.length, 1);
	geo.addGroup(groups.mask.length + groups.bare.length, groups.eye.length, 2);
	if (hooded) geo.addGroup(groups.mask.length + groups.bare.length + groups.eye.length, groups.hood.length, 3);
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
 * dirt gather (blotches), G scuffs and scratches, B spatter, A where sweat
 * soaks through (broad patches of its own). Each is 0..1, and a part shows
 * more of it the higher its value is over a threshold the fight lowers.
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
	// Sweat: broad soft patches, not where the dust is.
	const damp = new Float32Array(n);
	for (const [cells, amp] of [
		[2, 1],
		[4, 0.6],
		[8, 0.25],
	] as const) {
		const f = wrapNoise(size, cells, rand);
		for (let i = 0; i < n; i++) damp[i] = (damp[i] as number) + (f[i] as number) * amp;
	}
	stretch(damp);
	const out = new Uint8Array(n * 4);
	for (let i = 0; i < n; i++) {
		out[i * 4] = Math.round((blotch[i] as number) * 255);
		out[i * 4 + 1] = Math.round((scuff[i] as number) * 255);
		out[i * 4 + 2] = Math.round((spatter[i] as number) * 255);
		out[i * 4 + 3] = Math.round((damp[i] as number) * (1 - 0.5 * (blotch[i] as number)) * 255);
	}
	return out;
}
