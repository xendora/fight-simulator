import * as THREE from "three/webgpu";
import type { CapeSheet } from "../anim/capeSheet";
import type { HeroLook } from "../content/fighters";
import { onSheetAt } from "../paint/patterns";
import { flatSuit } from "./flatSuit";
import { bodyMaterial } from "./heroRig";
import {
	cutOf,
	drawnOn,
	paintCape,
	plainSpec,
	type SuitSpec,
	shade,
	suitMaterial,
	type Wearer,
	wearer,
} from "./heroSuit";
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
		/**
		 * Whose it is: its cloth and what's drawn on it go with the suit they've got on, `length` of it for all of that; and it
		 * wears with the fight, as that does (`HeroRig.worn`).
		 */
		suit: { of: Pick<HeroLook, "emblem" | "suit">; length: number; who: Wearer } | null = null,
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
			const cloth = cutOf(suit?.of ?? { emblem: "chevron" }).cape;
			const who = suit?.who ?? wearer();
			const cape = { width: size.width, length: suit?.length ?? size.length };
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
					// (Its lining's plain.)
					pattern: back || !suit ? null : drawnOn(suit.of, "cape"),
				};
			};
			outer = suitMaterial({ spec: sheet(color, 1.1, false), who, cape });
			inner = suitMaterial({ spec: sheet(lining, 1.2, true), who, cape }, THREE.BackSide);
		} else {
			// (Comic: what's drawn on it, where on the sheet of that each point of it is.)
			const { scale, off } = onSheetAt("cape");
			const long = suit?.length ?? size.length;
			for (let i = 0; i < uv.length; i += 2) {
				uv[i] = ((uv[i] as number) / size.width) * scale[0] + off[0];
				uv[i + 1] = ((uv[i + 1] as number) / long) * scale[1] + off[1];
			}
			const make = suit?.of.suit;
			outer = flatSuit({ color, drawn: make ? { pattern: make.pattern, inks: make.inks.comic.cape } : null });
			inner = bodyMaterial(lining, { side: THREE.BackSide });
		}
		this.mesh = big(new THREE.Mesh(geo, outer));
		this.mesh.name = "cape";
		this.mesh.castShadow = true;
		this.mesh.frustumCulled = false;
		const back = new THREE.Mesh(geo, inner);
		back.frustumCulled = false;
		this.mesh.add(back);
	}

	/** The sheet has been laid again. */
	update(): void {
		this.position.needsUpdate = true;
		this.normal.needsUpdate = true;
	}
}
