import { attribute, cross, normalize, positionWorld, step, varying, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import type { Lie } from "./ragged";
import { changed } from "./uploads";

/**
 * Where each block of a building was built. A building's walls are painted by where each point is in the world (see
 * `facade.ts`), so a block that isn't where it was built any more would be painted as something else. So each instance
 * of a building's meshes says how it has been moved since, as one piece: turned by so much, and shifted. Its material
 * works back from that to where each point was (`builtAt`), and paints that. For one that hasn't been moved that's
 * where it is, to the last bit.
 */
export class Rest {
	/** How each has been turned (a quaternion), and shifted after that; and which way it's thinnest (see `THIN`). */
	private readonly turn: THREE.InstancedBufferAttribute;
	private readonly shift: THREE.InstancedBufferAttribute;
	private readonly v = new THREE.Vector3();

	/** (The mesh's geometry must be its own: these are laid on it, one for each instance.) */
	constructor(mesh: THREE.InstancedMesh) {
		const n = mesh.instanceMatrix.count;
		const turn = new Float32Array(n * 4);
		for (let i = 0; i < n; i++) turn[i * 4 + 3] = 1;
		this.turn = new THREE.InstancedBufferAttribute(turn, 4);
		this.shift = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
		mesh.geometry.setAttribute("turn", this.turn);
		mesh.geometry.setAttribute("shift", this.shift);
	}

	/** Instance `k` is where it was built. `thin`: it's a piece of a broken floor or wall between rooms, thinnest this way. */
	still(k: number, thin: Lie["n"] | null = null): void {
		this.set(k, 0, 0, 0, 1, 0, 0, 0, thin);
	}

	/**
	 * Instance `k` has been turned by `q` about what was at `built`, which is now at `now`. `away`: it has come away
	 * from its building, on its way down.
	 */
	moved(
		k: number,
		q: Readonly<THREE.Quaternion>,
		built: Readonly<{ x: number; y: number; z: number }>,
		now: Readonly<{ x: number; y: number; z: number }>,
		thin: Lie["n"] | null = null,
		away = false,
	): void {
		const v = this.v.set(built.x, built.y, built.z).applyQuaternion(q as THREE.Quaternion);
		this.set(k, q.x, q.y, q.z, q.w, now.x - v.x, now.y - v.y, now.z - v.z, thin, away ? AWAY : 0);
	}

	private set(
		k: number,
		qx: number,
		qy: number,
		qz: number,
		qw: number,
		x: number,
		y: number,
		z: number,
		thin: Lie["n"] | null,
		away = 0,
	): void {
		const w = (thin ? THIN[thin] : 0) + away;
		const t = this.turn;
		const s = this.shift;
		// (Most are where they were, and stay there: nothing to send.)
		if (t.getW(k) === qw && t.getX(k) === qx && t.getY(k) === qy && t.getZ(k) === qz) {
			if (s.getX(k) === x && s.getY(k) === y && s.getZ(k) === z && s.getW(k) === w) return;
		} else {
			t.setXYZW(k, qx, qy, qz, qw);
			changed(t, k, 1);
		}
		s.setXYZW(k, x, y, z, w);
		changed(s, k, 1);
	}
}

/** Which way a piece of a broken floor or a wall between rooms is thinnest, as its material is told it (0: it isn't one). */
export const THIN = { x: 1, z: 2, y: 3 } as const;
/** And this much more, for what has come away from its building. */
const AWAY = 4;

/** A direction turned by a quaternion. */
const turned = (v: THREE.Node<"vec3">, q: THREE.Node<"vec4">): THREE.Node<"vec3"> => {
	const t = cross(q.xyz, v).mul(2);
	return v.add(t.mul(q.w)).add(cross(q.xyz, t));
};

/** For a building's material: each point as it was built (see `Rest`). */
export function builtAt() {
	const turn = attribute<"vec4">("turn", "vec4");
	const shift = attribute<"vec4">("shift", "vec4");
	const undo = vec4(turn.xyz.negate(), turn.w);
	// (The same all over an instance, so what comes out between its corners is what went in.)
	const q = varying(turn);
	const back = vec4(q.xyz.negate(), q.w);
	const what = varying(shift.w);
	const away = step(AWAY - 0.5, what);
	return {
		/** Where the point was. */
		at: varying(turned(positionWorld.sub(shift.xyz), undo)),
		/** A direction as it was before the block was moved, and one from then as it is now. */
		before: (v: THREE.Node<"vec3">) => normalize(turned(v, back)),
		now: (v: THREE.Node<"vec3">) => turned(v, q),
		/** Which way a piece of a broken floor or wall between rooms is thinnest (`THIN`), or 0. */
		thin: what.sub(away.mul(AWAY)),
		/** 1 for what's on its way down: whatever light its room had, it has none of it any more. */
		away,
	};
}
