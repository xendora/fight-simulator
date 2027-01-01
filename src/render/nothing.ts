import type * as THREE from "three/webgpu";

/** Is there nothing in this to draw just now: none of the many it can be, or none of its triangles? */
function isNothing(object: THREE.Object3D, geometry: THREE.BufferGeometry): boolean {
	return (object as THREE.InstancedMesh).count === 0 || geometry.drawRange.count === 0;
}

/**
 * Leave out of every picture, and of the sun's map, whatever has nothing in it at the time. three.js works out all there
 * is to know about such a thing, for each picture it's in, and then asks the graphics card to draw none of it. A street
 * with no shades in it, no window broken and no blow on its way had 46 of those a frame, of 364 draws.
 *
 * (So whatever may have something in it later has to have it while the game warms up, or its shader is built in the
 * middle of a fight: see `GameView.warmUp`.)
 */
export function skipNothing(renderer: THREE.WebGPURenderer): void {
	const draw = renderer.renderObject;
	renderer.renderObject = (object, scene, camera, geometry, ...rest) => {
		if (!isNothing(object, geometry)) draw.call(renderer, object, scene, camera, geometry, ...rest);
	};
}
