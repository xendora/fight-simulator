import * as THREE from "three/webgpu";
import { look } from "./look";

/**
 * Ink outlines, comic-book style: each outlined shape gets a slightly fatter
 * copy of itself drawn in black with only its inside faces showing, so it
 * peeks out round the edges as a line.
 */

export const INK = new THREE.MeshBasicMaterial({ color: 0x0a0a0f, side: THREE.BackSide });

/** Every ink material (the cars have their own, cut with the car): the graphics setting shows or hides them all. */
export const INKS: THREE.Material[] = [INK];

/** Does the look in use draw ink outlines at all? (If not, none is made.) */
export function inked(): boolean {
	return look().outlines;
}

/** How thick the line is on a hero's body (metres, at standard size). */
export const BODY_LINE = 0.013;

/**
 * A copy of a shape pushed out along its surface by `thickness`. Points that
 * share a position (the corners of a box, the rim of a cylinder's cap) move
 * together, so the hull stays closed at hard edges.
 */
export function inflated(geo: THREE.BufferGeometry, thickness: number): THREE.BufferGeometry {
	const out = geo.clone();
	const pos = out.getAttribute("position") as THREE.BufferAttribute;
	const nor = out.getAttribute("normal") as THREE.BufferAttribute;
	const sums = new Map<string, [number, number, number]>();
	const key = (i: number) => `${pos.getX(i).toFixed(4)},${pos.getY(i).toFixed(4)},${pos.getZ(i).toFixed(4)}`;
	for (let i = 0; i < pos.count; i++) {
		const k = key(i);
		const s = sums.get(k) ?? [0, 0, 0];
		s[0] += nor.getX(i);
		s[1] += nor.getY(i);
		s[2] += nor.getZ(i);
		sums.set(k, s);
	}
	for (let i = 0; i < pos.count; i++) {
		const s = sums.get(key(i)) as [number, number, number];
		const l = Math.hypot(s[0], s[1], s[2]) || 1;
		pos.setXYZ(
			i,
			pos.getX(i) + (s[0] / l) * thickness,
			pos.getY(i) + (s[1] / l) * thickness,
			pos.getZ(i) + (s[2] / l) * thickness,
		);
	}
	pos.needsUpdate = true;
	return out;
}

/** Give a mesh its ink outline (as a child, so it moves with it). Null in a look without ink. */
export function outline(mesh: THREE.Mesh, thickness = BODY_LINE, ink: THREE.Material = INK): THREE.Mesh | null {
	if (!inked()) return null;
	const line = new THREE.Mesh(inflated(mesh.geometry, thickness), ink);
	line.name = "outline";
	// (Counter the mesh's own scale, so a squashed part still has an even line.)
	mesh.add(line);
	return line;
}
