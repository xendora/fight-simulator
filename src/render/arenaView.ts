import * as THREE from "three/webgpu";
import type { ArenaDef, BlockKind } from "../content/arena";
import { big } from "./shadows";

const COLORS: Record<BlockKind, number> = {
	ground: 0x8b9099,
	wall: 0x5b6270,
	block: 0xc9a66b,
	ramp: 0xb5895a,
};

/** Meshes for the arena's static blocks, plus a 1 m grid on the ground. */
export function buildArena(arena: ArenaDef): THREE.Group {
	const group = new THREE.Group();
	group.name = "arena";
	const materials = new Map<BlockKind, THREE.MeshStandardMaterial>();
	for (const block of arena.blocks) {
		let material = materials.get(block.kind);
		if (!material) {
			material = new THREE.MeshStandardMaterial({
				color: COLORS[block.kind],
				roughness: 0.9,
			});
			materials.set(block.kind, material);
		}
		const mesh = big(
			new THREE.Mesh(new THREE.BoxGeometry(block.half.x * 2, block.half.y * 2, block.half.z * 2), material),
		);
		mesh.position.set(block.center.x, block.center.y, block.center.z);
		if (block.tiltX) mesh.rotation.x = block.tiltX;
		mesh.castShadow = block.kind !== "ground";
		mesh.receiveShadow = true;
		group.add(mesh);
	}
	const size = arena.halfSize * 2;
	const grid = new THREE.GridHelper(size, size, 0x5d636c, 0x737983);
	grid.position.y = 0.005;
	group.add(grid);
	return group;
}

export function disposeTree(root: THREE.Object3D): void {
	const materials = new Set<THREE.Material>();
	root.traverse((obj) => {
		const mesh = obj as THREE.Mesh;
		if (mesh.geometry) mesh.geometry.dispose();
		const m = mesh.material;
		if (Array.isArray(m)) for (const x of m) materials.add(x);
		else if (m) materials.add(m);
	});
	for (const m of materials) m.dispose();
}
