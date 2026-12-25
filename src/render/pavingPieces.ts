import * as THREE from "three/webgpu";
import type { StoneKind } from "../anim/paving";
import { PAVING_DAMAGE, type PavingDamage, type Piece } from "../anim/pavingDamage";
import type { Lying, Stains } from "../anim/stains";
import type { Terrain } from "../anim/terrain";
import type { CityDef } from "../content/city";
import { STAINS } from "../content/stains";
import type { InsetKind } from "../content/streetMarks";
import { INSET_PICTURES } from "../paint/insets";
import { fractured } from "./fracture";
import { pavingMaterial } from "./street";
import { stoneTint } from "./streetPaint";

/** How much of its colour a piece of paving loses under a blast's thickest soot. */
const BURNT = 0.86;
/** What each instance says of itself, and how many numbers each of them is (see `pavingMaterial`). */
const TOLD = { stone: 4, about: 4, tint: 4 } as const;
/** Each kind's number, for the shader (as `StoneNodes`). */
const KINDS: Record<StoneKind, number> = { sett: 0, flag: 1, plaza: 2, kerb: 3, none: 4, cover: 5 };

/**
 * The paving lying out of its bed, drawn (see `PavingDamage.pieces`): whole
 * slabs, kerb stones and covers heaved up, their edge toward the hole raised so it
 * catches the light and throws a shadow, kerb stones gone down with the
 * ground, and the bigger pieces of a shattered slab sunk into the hole. Two
 * instanced meshes (whole stones are boxes, pieces are broken), made once in
 * one material, which draws each as the stone it was (`pavingMaterial`), so
 * nothing is built when a slab lifts: an instance not in use is drawn at no
 * size, and one is always drawn, so its shader is ready.
 */
export class PavingPieces {
	readonly group = new THREE.Group();
	private readonly whole: THREE.InstancedMesh;
	private readonly broken: THREE.InstancedMesh;
	private seen = -1;
	private burnsSeen = -1;
	private fallsSeen = -1;
	private stains: Stains | null = null;
	private readonly lying: Lying = { dust: 0, oil: 0, water: 0 };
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
		city: CityDef,
	) {
		this.group.name = "paving pieces";
		const material = pavingMaterial(city);
		// A whole stone: a plain block (sawn and dressed). A piece: a block broken a little on every side, flat.
		this.whole = this.mesh(fractured(3, 0), material, PAVING_DAMAGE.pieces.lifted, "heaved paving");
		this.broken = this.mesh(fractured(23, 3, 0.45), material, PAVING_DAMAGE.pieces.shards, "broken paving");
	}

	private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, count: number, name: string) {
		for (const [told, size] of Object.entries(TOLD)) {
			geometry.setAttribute(told, new THREE.InstancedBufferAttribute(new Float32Array(count * size), size));
		}
		const mesh = new THREE.InstancedMesh(geometry, material, count);
		for (let i = 0; i < count; i++) mesh.setMatrixAt(i, PavingPieces.NONE);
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

	/** Catch up with what's lying about (and what lies on it). */
	update(stains = this.stains): void {
		const d = this.damage;
		const falls = stains?.falls ?? 0;
		if (d.piecesVersion === this.seen && this.terrain.burns === this.burnsSeen && falls === this.fallsSeen) return;
		this.seen = d.piecesVersion;
		this.burnsSeen = this.terrain.burns;
		this.fallsSeen = falls;
		this.stains = stains;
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
			for (const told of Object.keys(TOLD)) mesh.geometry.getAttribute(told).needsUpdate = true;
		}
	}

	/** One piece: its box, turned to the way it lies, its top where the ground's been told it is. */
	private place(mesh: THREE.InstancedMesh, i: number, p: Piece): void {
		this.n.set(-p.gx, 1, -p.gz).normalize();
		this.q.setFromUnitVectors(PavingPieces.UP, this.n);
		this.turn.setFromAxisAngle(PavingPieces.UP, p.yaw);
		this.q.multiply(this.turn);
		// (The middle of the box is half its thickness under the middle of its top, square to it.)
		this.p.set(p.x, p.top + this.terrain.laidAt(p.x, p.z), p.z).addScaledVector(this.n, -p.thick / 2);
		this.m.compose(this.p, this.q, this.s.set(p.hx * 2, p.thick, p.hz * 2));
		mesh.setMatrixAt(i, this.m);
		// Which stone it is, for the shader to draw it as it was; a broken piece dirtier, one a blast has burnt black, and
		// one that dust has settled on paler.
		const s = p.state.stone;
		mesh.geometry.getAttribute("stone").setXYZW(i, s.cx, s.cz, s.hx, s.hz);
		mesh.geometry.getAttribute("about").setXYZW(i, s.id, KINDS[s.kind], p.hx * 2, p.hz * 2);
		stoneTint(s, this.tint);
		this.tint.multiplyScalar((p.whole ? 1 : 0.8 + 0.14 * p.id) * (1 - BURNT * this.terrain.sootAt(p.x, p.z)));
		const dust = this.stains?.at(p.x, p.z, this.lying).dust ?? 0;
		const [r, g, b] = STAINS.tones.dust.pale.map((v) => 1 + (v - 1) * dust) as [number, number, number];
		this.tint.setRGB(this.tint.r * r, this.tint.g * g, this.tint.b * b);
		// (And if it was let into the street, which of those it is: from 1.)
		const picture = s.inlay ? INSET_PICTURES.indexOf(s.inlay as InsetKind) + 1 : 0;
		mesh.geometry.getAttribute("tint").setXYZW(i, this.tint.r, this.tint.g, this.tint.b, picture);
	}
}
