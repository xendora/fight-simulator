import * as THREE from "three/webgpu";
import { CAPE_COLS, CAPE_ROWS, type Cape } from "../anim/cape";
import { bodyMaterial } from "./heroRig";

/**
 * A cape, drawn: one sheet of cloth whose corners follow the simulated
 * points (which are in the world, so this mesh sits in the scene itself, not
 * on the hero).
 */
export class CapeView {
	readonly mesh: THREE.Mesh;
	private readonly cloth: readonly ReturnType<typeof bodyMaterial>[];
	private readonly position: THREE.BufferAttribute;

	constructor(
		private readonly cape: Cape,
		color: number,
		lining: number,
		/** The colours are the gritty look's own (use them as they are). */
		authored = false,
		/** Roughly how wide and long it is (metres), for laying the cloth's weave. */
		size = { width: 0.5, length: 1 },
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
		// Texture coordinates in metres, across and down (the weave in the gritty look).
		const uv = new Float32Array(CAPE_COLS * CAPE_ROWS * 2);
		for (let r = 0; r < CAPE_ROWS; r++) {
			for (let c = 0; c < CAPE_COLS; c++) {
				uv[(r * CAPE_COLS + c) * 2] = (c / (CAPE_COLS - 1)) * size.width;
				uv[(r * CAPE_COLS + c) * 2 + 1] = (1 - r / (CAPE_ROWS - 1)) * size.length;
			}
		}
		geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
		// The outside in the cape's colour, the lining darker: two sheets, one facing each way.
		// (Gritty: heavy woven cloth, the lining a finer weave and darker still.)
		const outer = bodyMaterial(color, {
			side: THREE.FrontSide,
			mute: 1.1,
			authored,
			rim: true,
			surface: { kind: "cloth", tile: 3.2, roughness: [0.72, 0.95], relief: 0.35, variation: 0.35, cavity: 0.4 },
		});
		const inner = bodyMaterial(lining, {
			side: THREE.BackSide,
			mute: 1.2,
			authored,
			surface: { kind: "cloth", tile: 6, roughness: [0.6, 0.85], relief: 0.2, variation: 0.25, cavity: 0.3 },
		});
		this.mesh = new THREE.Mesh(geo, outer);
		this.mesh.name = "cape";
		this.mesh.castShadow = true;
		this.mesh.frustumCulled = false;
		const back = new THREE.Mesh(geo, inner);
		back.frustumCulled = false;
		this.mesh.add(back);
		this.cloth = [outer, inner];
	}

	/** Lit up, as the body it's on is (see `HeroRig.flash`); 0 turns it off. */
	flash(amount: number): void {
		for (const m of this.cloth) {
			m.emissive.setHex(0xffffff);
			m.emissiveIntensity = amount;
		}
	}

	/** Copy the cloth's points in. */
	update(): void {
		(this.position.array as Float32Array).set(this.cape.points);
		this.position.needsUpdate = true;
		this.mesh.geometry.computeVertexNormals();
	}
}
