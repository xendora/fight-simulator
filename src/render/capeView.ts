import { uniform } from "three/tsl";
import * as THREE from "three/webgpu";
import type { CapeSheet } from "../anim/capeSheet";
import type { Emblem } from "../content/fighters";
import { asFighter, bodyMaterial } from "./heroRig";
import { paintCape, plainSpec, SUIT_CUTS, type SuitSpec, shade, suitMaterial } from "./heroSuit";
import { look, muted } from "./look";
import { big } from "./shadows";

/**
 * A cape, drawn: one sheet of cloth (see `CapeSheet`, whose points are in the
 * world, so this mesh sits in the scene itself, not on the hero). And what
 * there is of one past its wearer's hand (see `Scarf`), in the same cloth.
 */
export class CapeView {
	readonly mesh: THREE.Mesh;
	private readonly position: THREE.BufferAttribute;
	private readonly normal: THREE.BufferAttribute;

	constructor(
		sheet: Readonly<Pick<CapeSheet, "rows" | "cols" | "points" | "normals"> & Partial<Pick<CapeSheet, "hangs">>>,
		color: number,
		lining: number,
		/** The colours are the gritty look's own (use them as they are). */
		authored = false,
		/** Roughly how wide and long it is (metres), for laying the cloth's weave. */
		size = { width: 0.5, length: 1 },
		/** Whose it is (gritty look): the cloth goes with the suit, and it wears with the fight (`HeroRig.wearNode`, `side`). */
		suit: { emblem: Emblem; wear: THREE.Node<"float">; side: THREE.Node<"float"> } | null = null,
	) {
		const geo = new THREE.BufferGeometry();
		const { rows, cols, points, normals, hangs } = sheet;
		this.position = new THREE.BufferAttribute(points, 3);
		this.position.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute("position", this.position);
		this.normal = new THREE.BufferAttribute(normals, 3);
		this.normal.setUsage(THREE.DynamicDrawUsage);
		geo.setAttribute("normal", this.normal);
		const index: number[] = [];
		for (let r = 0; r < rows - 1; r++) {
			for (let c = 0; c < cols - 1; c++) {
				const a = r * cols + c;
				const b = a + 1;
				const d = a + cols;
				const e = d + 1;
				index.push(a, d, b, b, d, e);
			}
		}
		geo.setIndex(index);
		// Texture coordinates in metres, across and down (the weave in the gritty look).
		const uv = new Float32Array(cols * rows * 2);
		for (let r = 0; r < rows; r++) {
			for (let c = 0; c < cols; c++) {
				const n = r * cols + c;
				uv[n * 2] = (c / (cols - 1)) * size.width;
				uv[n * 2 + 1] = (1 - (hangs?.down[n] ?? r / (rows - 1))) * size.length;
			}
		}
		geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
		// The outside in the cape's colour, the lining darker: two sheets, one facing each way.
		let outer: THREE.Material;
		let inner: THREE.Material;
		if (look().shading === "pbr") {
			// (Gritty: the suit's material, its cloth heavy and its hem turned and sewn round the free edges.)
			paintCape(
				geo,
				size.width,
				hangs?.up.map((v) => v * size.length),
			);
			const cloth = SUIT_CUTS[suit?.emblem ?? "chevron"].cape;
			const wear = suit?.wear ?? uniform(0);
			const sheet = (hex: number, mute: number, back: boolean): SuitSpec => {
				const c = authored ? hex : muted(hex, mute);
				const fine = { ...cloth, tile: cloth.tile * 1.6, relief: cloth.relief * 0.6 };
				return {
					...plainSpec(c, back ? fine : cloth),
					// (In folds, light round the edge would be a bright line down every one.)
					rim: back ? 0 : 0.2,
					sheen: back ? 0.15 : 0.25,
					panel: { width: 0.022, color: shade(c, 0.86), layer: back ? fine : cloth },
					stitch: { color: shade(c, 0.62), strength: 0.75 },
					worn: { roughness: 0.97, metalness: 0, amount: 0.8 },
					dirt: back ? 0.4 : 0.65,
					rips: 0.7,
				};
			};
			outer = suitMaterial(sheet(color, 1.1, false), wear);
			inner = suitMaterial(sheet(lining, 1.2, true), wear, THREE.BackSide);
		} else {
			outer = bodyMaterial(color, { side: THREE.FrontSide });
			inner = bodyMaterial(lining, { side: THREE.BackSide });
		}
		this.mesh = big(new THREE.Mesh(geo, asFighter(outer, suit?.side)));
		this.mesh.name = "cape";
		this.mesh.castShadow = true;
		this.mesh.frustumCulled = false;
		const back = new THREE.Mesh(geo, asFighter(inner, suit?.side));
		back.frustumCulled = false;
		this.mesh.add(back);
	}

	/** The sheet has been laid again. */
	update(): void {
		this.position.needsUpdate = true;
		this.normal.needsUpdate = true;
	}
}
