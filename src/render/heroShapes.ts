import * as THREE from "three/webgpu";

/**
 * Shapes lofted through cross-sections and turned on a lathe (what a shade, a car and a bystander are put together from),
 * and the comic look's chest, cowl and hood. (The gritty look's bodies are one skin each: see src/paint/body.)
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
 * The comic look's chest: a drum, tapered to the waist and flattened front to back, its top sloping in to the neck. (A cape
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

const smoothstep = (a: number, b: number, v: number) => {
	const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
	return t * t * (3 - 2 * t);
};
/** A hood's opening, in degrees: how far either side of straight ahead, and how far above and below level. */
const OPENING = { across: 45, top: 30, bottom: -60 } as const;

/**
 * How far into a hood's opening a direction from the head's middle is: 1 well inside (the face shows), 0 on the
 * hood, between at its edge. The opening runs along the ball's own lines (every 15° round it and 10° up it), so its edge
 * is clean: an oval cut across them was a staircase.
 */
function hoodOpening(dx: number, dy: number, dz: number): number {
	return smoothstep(-4, 4, intoOpening(dx, dy, dz));
}

/** How far into a hood's opening a direction from the head's middle is, in degrees (less than 0: on the hood). */
function intoOpening(dx: number, dy: number, dz: number): number {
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
