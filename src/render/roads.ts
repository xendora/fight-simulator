import { float, ivec2, textureLoad } from "three/tsl";
import * as THREE from "three/webgpu";
import type { Levels } from "../anim/kerbs";

/**
 * Where the roads are, for shaders: which squares of the street lie a kerb
 * lower than what's beside them (see `Levels`). One small sheet, there from
 * the start, and filled as the fight's place is put up.
 *
 * It's for what's flat on the ground, or lands on it: a stain up on a pavement
 * stops at its edge, where it would hang out over the road.
 */
const SHEET = { size: 256, square: 0.25 };
const squares = new Uint8Array(SHEET.size ** 2);
const sheet = new THREE.DataTexture(squares, SHEET.size, SHEET.size, THREE.RedFormat);
let laid: Levels | null = null;

/** The roads of the place the fight's in now (null: it's all one level). */
export function layRoads(levels: Levels | null): void {
	if (levels === laid) return;
	laid = levels;
	const { size, square } = SHEET;
	const middle = (k: number) => (k + 0.5 - size / 2) * square;
	for (let j = 0; j < size; j++)
		for (let i = 0; i < size; i++) squares[j * size + i] = levels && levels.at(middle(i), middle(j)) < 0 ? 255 : 0;
	sheet.needsUpdate = true;
}

/** Whether there's road at a place (x, z) in the street: 1, or up on a pavement, 0. */
export function onRoad(at: THREE.Node<"vec2">): THREE.Node<"float"> {
	const { size, square } = SHEET;
	const cell = at
		.div(square)
		.add(size / 2)
		.floor()
		.clamp(0, size - 1);
	return float(textureLoad(sheet, ivec2(cell)).x);
}
