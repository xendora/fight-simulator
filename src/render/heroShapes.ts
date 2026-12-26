import * as THREE from "three/webgpu";

/**
 * Shapes lofted through cross-sections and turned on a lathe (what a shade, a car and a bystander are put together from).
 * (A fighter's body is one skin: see src/paint/body.)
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
