import * as THREE from "three/webgpu";
import { CAPE_COLS, CAPE_ROWS, type Cape } from "../anim/cape";

/**
 * A cape, drawn: one sheet of cloth whose corners follow the simulated
 * points (which are in the world, so this mesh sits in the scene itself, not
 * on the hero).
 */
export class CapeView {
	readonly mesh: THREE.Mesh;
	private readonly position: THREE.BufferAttribute;

	constructor(
		private readonly cape: Cape,
		color: number,
		lining: number,
		ramp: THREE.Texture,
	) {
		const geo = new THREE.BufferGeometry();
		this.position = new THREE.BufferAttribute(new Float32Array(CAPE_COLS * CAPE_ROWS * 3), 3);
		this.position.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute("position", this.position);
		const index: number[] = [];
		for (let r = 0; r < CAPE_ROWS - 1; r++) {
			for (let c = 0; c < CAPE_COLS - 1; c++) {
				const a = r * CAPE_COLS + c;
				const b = a + 1;
				const d = a + CAPE_COLS;
				const e = d + 1;
				index.push(a, d, b, b, d, e);
			}
		}
		geo.setIndex(index);
		// The outside in the cape's colour, the lining darker: two sheets, one facing each way.
		const outer = new THREE.MeshToonMaterial({ color, gradientMap: ramp, side: THREE.FrontSide });
		const inner = new THREE.MeshToonMaterial({ color: lining, gradientMap: ramp, side: THREE.BackSide });
		this.mesh = new THREE.Mesh(geo, outer);
		this.mesh.name = "cape";
		this.mesh.castShadow = true;
		this.mesh.frustumCulled = false;
		const back = new THREE.Mesh(geo, inner);
		back.frustumCulled = false;
		this.mesh.add(back);
	}

	/** Copy the cloth's points in. */
	update(): void {
		(this.position.array as Float32Array).set(this.cape.points);
		this.position.needsUpdate = true;
		this.mesh.geometry.computeVertexNormals();
	}
}
