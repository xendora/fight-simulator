import * as THREE from "three/webgpu";
import { PAVING_DAMAGE, type PavingDamage, type Piece } from "../anim/pavingDamage";
import type { Terrain } from "../anim/terrain";
import { fractured } from "./fracture";
import { rubbleMaterial } from "./street";
import { stoneColour } from "./streetPaint";

/** How much of its colour a piece of paving loses under a blast's thickest soot. */
const BURNT = 0.86;

/**
 * The paving lying out of its bed, drawn (see `PavingDamage.pieces`): whole
 * slabs and kerb stones heaved up, their edge toward the hole raised so it
 * catches the light and throws a shadow, and the bigger pieces of a
 * shattered slab sunk into the hole. Two instanced meshes (whole stones are
 * boxes, pieces are broken), made once in the rubble's material, so nothing
 * is built when a slab lifts, and no new shader program: an instance not in
 * use is drawn at no size, and one is always drawn, so its shader is ready.
 */
export class PavingPieces {
	readonly group = new THREE.Group();
	private readonly whole: THREE.InstancedMesh;
	private readonly broken: THREE.InstancedMesh;
	private seen = -1;
	private burnsSeen = -1;
	private readonly m = new THREE.Matrix4();
	private readonly q = new THREE.Quaternion();
	private readonly turn = new THREE.Quaternion();
	private readonly n = new THREE.Vector3();
	private readonly p = new THREE.Vector3();
	private readonly s = new THREE.Vector3();
	private readonly tint = new THREE.Color();
	private static readonly UP = new THREE.Vector3(0, 1, 0);
	private static readonly NONE = new THREE.Matrix4().makeScale(0, 0, 0);

	constructor(
		private readonly damage: PavingDamage,
		private readonly terrain: Terrain,
	) {
		this.group.name = "paving pieces";
		// (The rubble's material, the same as the debris': broken concrete, tinted by each instance's colour.)
		const material = rubbleMaterial(0xffffff);
		// A whole stone: a plain block (sawn and dressed). A piece: a block broken a little on every side, flat.
		this.whole = this.mesh(fractured(3, 0), material, PAVING_DAMAGE.pieces.lifted, "heaved paving");
		this.broken = this.mesh(fractured(23, 3, 0.45), material, PAVING_DAMAGE.pieces.shards, "broken paving");
	}

	private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, count: number, name: string) {
		const mesh = new THREE.InstancedMesh(geometry, material, count);
		const white = new THREE.Color(1, 1, 1);
		for (let i = 0; i < count; i++) {
			mesh.setMatrixAt(i, PavingPieces.NONE);
			mesh.setColorAt(i, white);
		}
		mesh.count = 1;
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		mesh.frustumCulled = false;
		mesh.name = name;
		this.group.add(mesh);
		return mesh;
	}

	/** Draw every instance (at no size): for warming up. */
	showExtras(on: boolean): void {
		if (on) {
			this.whole.count = this.whole.instanceMatrix.count;
			this.broken.count = this.broken.instanceMatrix.count;
		} else {
			this.seen = -1;
			this.update();
		}
	}

	/** Catch up with what's lying about. */
	update(): void {
		const d = this.damage;
		if (d.piecesVersion === this.seen && this.terrain.burns === this.burnsSeen) return;
		this.seen = d.piecesVersion;
		this.burnsSeen = this.terrain.burns;
		let w = 0;
		let b = 0;
		for (const piece of d.pieces) {
			if (piece.whole) {
				if (w < this.whole.instanceMatrix.count) this.place(this.whole, w++, piece);
			} else if (b < this.broken.instanceMatrix.count) this.place(this.broken, b++, piece);
		}
		for (const [mesh, used] of [
			[this.whole, w],
			[this.broken, b],
		] as const) {
			for (let i = used; i < mesh.count; i++) mesh.setMatrixAt(i, PavingPieces.NONE);
			if (used === 0) mesh.setMatrixAt(0, PavingPieces.NONE);
			mesh.count = Math.max(1, used);
			mesh.instanceMatrix.needsUpdate = true;
			if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		}
	}

	/** One piece: its box, turned to the way it lies, its top where the ground's been told it is. */
	private place(mesh: THREE.InstancedMesh, i: number, p: Piece): void {
		this.n.set(-p.gx, 1, -p.gz).normalize();
		this.q.setFromUnitVectors(PavingPieces.UP, this.n);
		this.turn.setFromAxisAngle(PavingPieces.UP, p.yaw);
		this.q.multiply(this.turn);
		// (The middle of the box is half its thickness under the middle of its top, square to it.)
		this.p.set(p.x, p.top, p.z).addScaledVector(this.n, -p.thick / 2);
		this.m.compose(this.p, this.q, this.s.set(p.hx * 2, p.thick, p.hz * 2));
		mesh.setMatrixAt(i, this.m);
		// The stone's own colour, a shade of its own; a broken piece dirtier, and one a blast has burnt black.
		stoneColour(p.state.stone, this.tint);
		this.tint.multiplyScalar(((p.whole ? 0.86 : 0.76) + 0.14 * p.id) * (1 - BURNT * this.terrain.sootAt(p.x, p.z)));
		mesh.setColorAt(i, this.tint);
	}
}
