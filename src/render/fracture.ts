import * as THREE from "three/webgpu";

/**
 * Broken pieces of masonry: a block cut through by a few fracture planes at
 * angles of their own, so every face is a flat break with a sharp edge, as a
 * piece knocked out of a wall is. (Corners rounded off instead read as soap
 * or pebbles, not wreckage.) Each shape is the same for a given seed, and
 * fills a unit box (each side of it touching), so it's drawn any size by its
 * scale. Built once, before any fight.
 */

/** A flat face: its corners in order, anticlockwise seen from outside. */
type Face = THREE.Vector3[];

/** A steady pseudo-random number in 0..1. */
function steady(n: number): number {
	let h = Math.imul(n | 0, 374761393);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967295;
}

/** The unit box's six faces. */
function block(): Face[] {
	const v = (x: number, y: number, z: number) => new THREE.Vector3(x / 2, y / 2, z / 2);
	return [
		[v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), v(1, -1, 1)],
		[v(-1, -1, -1), v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1)],
		[v(-1, 1, -1), v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1)],
		[v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1)],
		[v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1)],
		[v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1), v(1, -1, -1)],
	];
}

/**
 * What's left of a solid (convex, as `faces`) on the near side of a plane
 * (every point with `n · p <= d`): each face cut back to it, and the cut
 * itself a new face.
 */
export function cut(faces: readonly Face[], n: THREE.Vector3, d: number): Face[] {
	const out: Face[] = [];
	const edge: THREE.Vector3[] = [];
	for (const f of faces) {
		const kept: THREE.Vector3[] = [];
		for (let i = 0; i < f.length; i++) {
			const a = f[i] as THREE.Vector3;
			const b = f[(i + 1) % f.length] as THREE.Vector3;
			const da = n.dot(a) - d;
			const db = n.dot(b) - d;
			if (da <= 0) kept.push(a);
			if (Math.abs(da) < 1e-9) edge.push(a);
			if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
				const p = a.clone().lerp(b, da / (da - db));
				kept.push(p);
				edge.push(p);
			}
		}
		if (kept.length >= 3) out.push(kept);
	}
	// (Each point on the cut was found from both faces it's on: once each.)
	const cap: THREE.Vector3[] = [];
	for (const p of edge) if (!cap.some((q) => q.distanceToSquared(p) < 1e-12)) cap.push(p);
	if (cap.length < 3) return out;
	// Round the cut in order, anticlockwise seen from beyond it (the way it faces).
	const mid = new THREE.Vector3();
	for (const p of cap) mid.add(p);
	mid.divideScalar(cap.length);
	const u = new THREE.Vector3(1, 0, 0);
	if (Math.abs(n.x) > 0.9) u.set(0, 1, 0);
	u.sub(n.clone().multiplyScalar(u.dot(n))).normalize();
	const v = n.clone().cross(u);
	const at = new THREE.Vector3();
	const angle = (p: THREE.Vector3) => {
		at.subVectors(p, mid);
		return Math.atan2(at.dot(v), at.dot(u));
	};
	cap.sort((p, q) => angle(p) - angle(q));
	out.push(cap);
	return out;
}

/** The faces as triangles (each a fan from its first corner), with a normal of its own for each. */
function toGeometry(faces: readonly Face[]): THREE.BufferGeometry {
	const box = new THREE.Box3();
	for (const f of faces) for (const p of f) box.expandByPoint(p);
	const middle = box.getCenter(new THREE.Vector3());
	const size = box.getSize(new THREE.Vector3());
	const at: number[] = [];
	const put = (p: THREE.Vector3) =>
		at.push((p.x - middle.x) / size.x, (p.y - middle.y) / size.y, (p.z - middle.z) / size.z);
	for (const f of faces) {
		for (let i = 1; i + 1 < f.length; i++) {
			put(f[0] as THREE.Vector3);
			put(f[i] as THREE.Vector3);
			put(f[i + 1] as THREE.Vector3);
		}
	}
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.Float32BufferAttribute(at, 3));
	geometry.computeVertexNormals();
	return geometry;
}

/**
 * A piece of broken masonry: the unit box with its corners and edges broken
 * off and its faces sheared at an angle, by `cuts` planes; the deeper `bite`
 * (0 to 1), the more of it each takes.
 */
export function fractured(seed: number, cuts = 5, bite = 1): THREE.BufferGeometry {
	let faces = block();
	const r = (k: number) => steady(seed * 977 + k * 31 + 7);
	const n = new THREE.Vector3();
	for (let k = 0; k < cuts; k++) {
		const j = k * 11;
		if (k % 3 === 2) {
			// A face sheared off at an angle: no two sides of a broken piece are quite parallel.
			const axis = Math.floor(r(j) * 3);
			n.set(r(j + 2) - 0.5, r(j + 3) - 0.5, r(j + 4) - 0.5).multiplyScalar(0.9);
			n.setComponent(axis, r(j + 1) < 0.5 ? -1 : 1);
			n.normalize();
			const reach = 0.5 * (Math.abs(n.x) + Math.abs(n.y) + Math.abs(n.z));
			faces = cut(faces, n, reach * (0.92 - 0.3 * bite * r(j + 5)));
			continue;
		}
		// A corner, or an edge, broken off: a plane leaning toward it, as far in as the bite.
		n.set(
			(r(j) < 0.5 ? -1 : 1) * (0.25 + r(j + 1)),
			(r(j + 2) < 0.5 ? -1 : 1) * (0.25 + r(j + 3)),
			(r(j + 4) < 0.5 ? -1 : 1) * (0.25 + r(j + 5)),
		).normalize();
		const reach = 0.5 * (Math.abs(n.x) + Math.abs(n.y) + Math.abs(n.z));
		faces = cut(faces, n, reach * (1 - bite * (0.25 + 0.45 * r(j + 6))));
	}
	return toGeometry(faces);
}
