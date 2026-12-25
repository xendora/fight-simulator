import { context, Fn, passTexture, texture, uniform } from "three/tsl";
import * as THREE from "three/webgpu";

/** What one step of it works out at each of its pixels, from what the step before left (the first has nothing). */
export type HalfStep = (before: THREE.TextureNode | null) => THREE.Node<"vec4">;

const quad = new THREE.QuadMesh(new THREE.NodeMaterial());
const size = new THREE.Vector2();
let kept: THREE.RendererUtils.RendererState | undefined;

/**
 * Something worked out over the whole picture at half its size each way (a quarter of the pixels), in one or more
 * steps, after the scene has been drawn and before whatever lays it over the picture asks for it: contact shading
 * (contactShade.ts), what a wet street gives back (wetMirror.ts), and the light in the haze (haze.ts). Its steps are
 * made with the grade and drawn in the warm-up; and only for a picture that reads it, so never on Low (see `Grade.render`).
 */
export class HalfPass extends THREE.Node<"vec4"> {
	static get type(): string {
		return "HalfPass";
	}

	/** How big it is, and how big the picture is (pixels), for its steps. */
	readonly size = uniform(new THREE.Vector2(1, 1));
	readonly full = uniform(new THREE.Vector2(2, 2));
	/** Not worked out for now: whatever reads it has to leave it out meanwhile. */
	resting = false;
	private readonly targets: THREE.RenderTarget[];
	private readonly materials: THREE.NodeMaterial[];
	private readonly result: THREE.TextureNode;

	/**
	 * @param from what it reads (of the scene, or another of these): that has to have been drawn first
	 * @param format how many numbers it keeps at each of its pixels
	 */
	constructor(
		label: string,
		readonly from: THREE.Node | readonly THREE.Node[],
		format: THREE.PixelFormat,
		private readonly steps: readonly HalfStep[],
	) {
		super("vec4");
		this.updateBeforeType = THREE.NodeUpdateType.FRAME;
		this.targets = steps.map((_, i) => {
			const t = new THREE.RenderTarget(1, 1, { depthBuffer: false, type: THREE.HalfFloatType, format });
			t.texture.name = `${label} ${i + 1}`;
			t.texture.generateMipmaps = false;
			return t;
		});
		this.materials = steps.map((_, i) => {
			const m = new THREE.NodeMaterial();
			m.name = `${label} ${i + 1}`;
			return m;
		});
		const last = this.targets[this.targets.length - 1] as THREE.RenderTarget;
		// (Typed for a pass of the scene: any node that draws a picture of its own before it's read will do.)
		this.result = passTexture(this as unknown as THREE.PassNode, last.texture);
	}

	/** It, to be read in the picture's own shader. */
	get picture(): THREE.TextureNode {
		return this.result;
	}

	override updateBefore({ renderer }: THREE.NodeFrame): undefined {
		if (!renderer || this.resting) return;
		renderer.getDrawingBufferSize(size);
		this.full.value.copy(size);
		const w = Math.max(1, Math.ceil(size.x / 2));
		const h = Math.max(1, Math.ceil(size.y / 2));
		if (this.size.value.x !== w || this.size.value.y !== h) {
			this.size.value.set(w, h);
			for (const t of this.targets) t.setSize(w, h);
		}
		kept = THREE.RendererUtils.resetRendererState(renderer, kept as THREE.RendererUtils.RendererState);
		for (const [i, target] of this.targets.entries()) {
			quad.material = this.materials[i] as THREE.NodeMaterial;
			renderer.setRenderTarget(target);
			quad.render(renderer);
		}
		THREE.RendererUtils.restoreRendererState(renderer, kept);
	}

	override setup(builder: THREE.NodeBuilder): THREE.Node {
		const shared = context((builder as unknown as { getSharedContext(): object }).getSharedContext());
		for (const [i, material] of this.materials.entries()) {
			const before = i > 0 ? texture((this.targets[i - 1] as THREE.RenderTarget).texture) : null;
			(material as unknown as { contextNode: THREE.Node }).contextNode = shared as unknown as THREE.Node;
			const step = this.steps[i] as HalfStep;
			material.fragmentNode = Fn(() => step(before))();
			material.needsUpdate = true;
		}
		return this.result;
	}

	override dispose(): void {
		super.dispose();
		for (const t of this.targets) t.dispose();
		for (const m of this.materials) m.dispose();
	}
}
