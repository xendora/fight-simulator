import * as THREE from "three/webgpu";

/** Draws the physics engine's collision shapes as lines. */
export class PhysicsDebugView {
	readonly lines: THREE.LineSegments;
	private readonly geometry = new THREE.BufferGeometry();

	constructor() {
		this.lines = new THREE.LineSegments(
			this.geometry,
			new THREE.LineBasicMaterial({
				vertexColors: true,
				depthTest: false,
				transparent: true,
				opacity: 0.85,
			}),
		);
		this.lines.renderOrder = 10;
		this.lines.frustumCulled = false;
		this.lines.visible = false;
	}

	update(vertices: Float32Array, rgba: Float32Array): void {
		const count = vertices.length / 3;
		const rgb = new Float32Array(count * 3);
		for (let i = 0; i < count; i++) {
			rgb[i * 3] = rgba[i * 4] as number;
			rgb[i * 3 + 1] = rgba[i * 4 + 1] as number;
			rgb[i * 3 + 2] = rgba[i * 4 + 2] as number;
		}
		this.geometry.setAttribute(
			"position",
			new THREE.BufferAttribute(vertices, 3),
		);
		this.geometry.setAttribute("color", new THREE.BufferAttribute(rgb, 3));
		this.geometry.computeBoundingSphere();
	}
}
