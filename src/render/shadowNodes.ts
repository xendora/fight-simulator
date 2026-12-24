import type * as THREE from "three/webgpu";

/** What three.js draws the shadow of a material with, besides what's in the shape itself. */
interface ShadowNodes {
	colorNode: THREE.Node | null;
	depthNode: THREE.Node | null;
	positionNode: THREE.Node | null;
}

/** What of a material those are made from. */
type Source = Pick<
	THREE.NodeMaterial,
	| "version"
	| "colorNode"
	| "castShadowNode"
	| "maskNode"
	| "maskShadowNode"
	| "depthNode"
	| "positionNode"
	| "castShadowPositionNode"
> & { map: THREE.Texture | null };

/**
 * Write the shadows' shaders short, and once.
 *
 * Three.js writes a material's shadow a shader with the whole of its colour in it, for the alpha at the end of that,
 * and makes the nodes for it afresh for every material. So the shadow of a brick wall had its mortar, its grime and
 * its signs worked out, to find that it's solid; and that was written over again for each building, each car, each
 * part of a suit. It was 1.2 seconds of the page's own time before the first fight, and as much again for the driver
 * to take it all out.
 *
 * But a shadow's alpha is only ever looked at where it's tested (`alphaTest`). Anything else throws the shadow its
 * shape has, less what its mask takes away: so that's all its shader is given, and whatever has the same mask and the
 * same way of moving its points has the same shader.
 *
 * It's done where three.js makes those nodes, which is no part of what it promises. If that's ever gone, shadows are
 * written the long way, as they were, and `e2e/loading.spec.ts`, which counts what's written, says so.
 */
export function shortShadows(renderer: THREE.WebGPURenderer): void {
	const own = renderer as unknown as { _getShadowNodes?: (material: Source) => ShadowNodes };
	const make = own._getShadowNodes;
	if (typeof make !== "function") return;
	const made = new Map<string, ShadowNodes>();
	const id = (node: THREE.Node | null | undefined) => (node as { id?: number } | null | undefined)?.id ?? "-";
	own._getShadowNodes = (material) => {
		const { alphaTest, alphaHash, alphaTestNode } = material as unknown as THREE.NodeMaterial;
		const { castShadowNode, maskNode, maskShadowNode, depthNode, positionNode, castShadowPositionNode } = material;
		if (alphaTest > 0 || alphaHash || alphaTestNode || castShadowNode) return make.call(renderer, material);
		const key = `${id(maskShadowNode ?? maskNode)} ${id(depthNode)} ${id(castShadowPositionNode ?? positionNode)}`;
		let nodes = made.get(key);
		if (!nodes) {
			nodes = make.call(renderer, {
				version: 0,
				map: null,
				colorNode: null,
				castShadowNode: null,
				maskNode,
				maskShadowNode,
				depthNode,
				positionNode,
				castShadowPositionNode,
			});
			made.set(key, nodes);
		}
		return nodes;
	};
}
