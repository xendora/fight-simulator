import * as THREE from "three/webgpu";

/** One of the numbers, colours or pictures a shader is given. */
export interface Given {
	name: string;
	node: { value: unknown };
}

/** A shader as three.js writes it, with no graphics card and no page: what's written, and all it's given. */
export interface Written {
	vertex: string;
	fragment: string;
	given: Given[];
}

type Builder = THREE.NodeBuilder & {
	vertexShader: string;
	fragmentShader: string;
	uniforms: { vertex: Given[]; fragment: Given[] };
	build(): void;
};

let renderer: THREE.WebGPURenderer | null = null;

/**
 * Write out the shader something's drawn with (WebGL 2's). By itself: in no scene, so with no lights, fog or shadow in
 * it, which are the scene's and the same for everything there.
 */
export function written(object: THREE.Mesh): Written {
	if (!renderer) {
		const nothing = () => {};
		const canvas = { width: 1, height: 1, style: {}, addEventListener: nothing, removeEventListener: nothing };
		renderer = new THREE.WebGPURenderer({ canvas: canvas as unknown as HTMLCanvasElement, forceWebGL: true });
		(renderer as unknown as { _bindings: unknown })._bindings = { getSharedBindGroup: (group: unknown) => group };
	}
	const { backend } = renderer as unknown as { backend: { createNodeBuilder(o: THREE.Mesh, r: unknown): Builder } };
	const builder = backend.createNodeBuilder(object, renderer);
	const material = object.material as THREE.Material;
	Object.assign(builder, {
		scene: new THREE.Scene(),
		camera: new THREE.PerspectiveCamera(),
		material,
		lightsNode: null,
		environmentNode: null,
		fogNode: null,
		clippingContext: null,
	});
	(builder.context as { material: unknown }).material = material;
	builder.build();
	return {
		vertex: builder.vertexShader,
		fragment: builder.fragmentShader,
		given: [...builder.uniforms.vertex, ...builder.uniforms.fragment],
	};
}
