import * as THREE from "three/webgpu";
import type { CityDef } from "../content/city";
import { beyondMaterial, OUTSKIRTS } from "./beyond";
import { big } from "./shadows";
import { streetMaterial } from "./street";
import { wallMaterial } from "./wallMaterial";

/**
 * What lies round the block: the world beyond, and the boundary walls; and a flat ground for a city without a terrain.
 * (The ground itself, which craters, is `TerrainView`.)
 */

/** A flat ground for a city without a terrain (the street painted on a plane). */
export function flatGround(city: CityDef): THREE.Mesh {
	const size = city.halfSize * 2;
	const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), streetMaterial(city, null));
	ground.rotation.x = -Math.PI / 2;
	ground.position.y = 0.002;
	ground.receiveShadow = true;
	return ground;
}

/**
 * The world beyond the block, under the skyline (four strips round it:
 * nothing under the block itself, where a crater would otherwise show it
 * through the hole), and the boundary walls, drawn set back by `back` from
 * their true faces (which `WallView` draws, dents and all).
 */
export function surrounds(city: CityDef, back: number): THREE.Object3D[] {
	const out: THREE.Object3D[] = [];
	// (The city's streets going on, cobbled, with their pavements (`beyond.ts`); the walls worn concrete as their faces are.)
	const beyond = beyondMaterial();
	const far = OUTSKIRTS.far;
	const half = city.halfSize;
	for (const [x, z, w, d] of [
		[0, -(half + far) / 2, far * 2, far - half],
		[0, (half + far) / 2, far * 2, far - half],
		[-(half + far) / 2, 0, far - half, half * 2],
		[(half + far) / 2, 0, far - half, half * 2],
	] as const) {
		const strip = new THREE.Mesh(new THREE.PlaneGeometry(w, d), beyond);
		strip.rotation.x = -Math.PI / 2;
		strip.position.set(x, -0.01, z);
		out.push(strip);
	}
	out.push(...barriers(city, back));
	return out;
}

/** The four walls themselves, `back` behind the faces that take the dents. */
export function barriers(city: CityDef, back: number): THREE.Object3D[] {
	const out: THREE.Object3D[] = [];
	const barrier = wallMaterial();
	for (const block of city.blocks) {
		if (block.kind !== "wall") continue;
		const alongX = block.half.x > block.half.z;
		const side = alongX ? Math.sign(block.center.z) : Math.sign(block.center.x);
		const geo = new THREE.BoxGeometry(
			(block.half.x - (alongX ? 0 : back)) * 2,
			block.half.y * 2,
			(block.half.z - (alongX ? back : 0)) * 2,
		);
		// (The walls' material takes vertex colours, for the dented faces' broken concrete: these are whole.)
		const count = geo.getAttribute("position").count;
		geo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(count * 4).fill(1), 4));
		const mesh = big(new THREE.Mesh(geo, barrier));
		mesh.position.set(
			block.center.x + (alongX ? 0 : side * back),
			block.center.y,
			block.center.z + (alongX ? side * back : 0),
		);
		mesh.castShadow = true;
		mesh.receiveShadow = true;
		out.push(mesh);
	}
	return out;
}
