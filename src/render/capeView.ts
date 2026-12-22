import { uniform } from "three/tsl";
import * as THREE from "three/webgpu";
import { CAPE_COLS, CAPE_ROWS, type Cape } from "../anim/cape";
import type { Emblem } from "../content/fighters";
import { asFighter, bodyMaterial, bodyRim } from "./heroRig";
import { paintCape, plainSpec, SUIT_CUTS, type SuitSpec, shade, suitMaterial } from "./heroSuit";
import { look, muted } from "./look";
import { big } from "./shadows";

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
		/** The colours are the gritty look's own (use them as they are). */
		authored = false,
		/** Roughly how wide and long it is (metres), for laying the cloth's weave. */
		size = { width: 0.5, length: 1 },
		/** Whose it is (gritty look): the cloth goes with the suit, and it wears with the fight (`HeroRig.wearNode`). */
		suit: { emblem: Emblem; wear: THREE.Node<"float"> } | null = null,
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
		let outer: THREE.Material;
		let inner: THREE.Material;
		if (look().shading === "pbr") {
			// (Gritty: the suit's material, its cloth heavy and its hem turned and sewn round the free edges.)
			paintCape(geo, size.width);
			const cloth = SUIT_CUTS[suit?.emblem ?? "chevron"].cape;
			const wear = suit?.wear ?? uniform(0);
			const sheet = (hex: number, mute: number, back: boolean): SuitSpec => {
				const c = authored ? hex : muted(hex, mute);
				const fine = { ...cloth, tile: cloth.tile * 1.6, relief: cloth.relief * 0.6 };
				return {
					...plainSpec(c, back ? fine : cloth),
					rim: back ? 0 : 1,
					sheen: back ? 0.15 : 0.25,
					panel: { width: 0.022, color: shade(c, 0.86), layer: back ? fine : cloth },
					stitch: { color: shade(c, 0.62), strength: 0.75 },
					worn: { roughness: 0.97, metalness: 0, amount: 0.8 },
					dirt: back ? 0.4 : 0.65,
					rips: 0.7,
				};
			};
			outer = suitMaterial(sheet(color, 1.1, false), wear, bodyRim());
			inner = suitMaterial(sheet(lining, 1.2, true), wear, bodyRim(), THREE.BackSide);
		} else {
			outer = bodyMaterial(color, { side: THREE.FrontSide });
			inner = bodyMaterial(lining, { side: THREE.BackSide });
		}
		this.mesh = big(new THREE.Mesh(geo, asFighter(outer)));
		this.mesh.name = "cape";
		this.mesh.castShadow = true;
		this.mesh.frustumCulled = false;
		const back = new THREE.Mesh(geo, asFighter(inner));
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
