import { texture, uniform } from "three/tsl";
import type * as THREE from "three/webgpu";

/** What one thing can have where another has something else. */
type Value = number | THREE.Color | THREE.Vector2 | THREE.Vector3 | THREE.Vector4 | THREE.Texture;

/** What a thing's own values are asked for with, as the materials it's drawn in are made (see `Alike`). */
export interface Ask {
	/** A number, a colour or a vector of its own: as three.js's `uniform` is. */
	value: typeof uniform;
	/** A picture of its own, to be read with `sample`. */
	picture: (its: THREE.Texture) => THREE.TextureNode;
}

/**
 * Things drawn alike: by one shader, told of each what's its own (the buildings' walls: see `facade.ts`; and all that a
 * fighter wears: `suitMaterial`).
 *
 * Three.js writes a shader out once for every set of nodes it's given, and however alike two buildings are, two sets
 * are written twice. (It was the longest thing left of the wait before the first fight: the walls of fourteen
 * buildings, twenty-nine times over, a second and more of the page's own time.) So there's one set, the first one's.
 * Whatever's a building's own in it is asked for through `Ask`; for the others the same questions are asked over again,
 * in the same order, and it's only the answers that are kept, with their materials. As each is drawn, the nodes are
 * given that one's.
 *
 * So nothing may differ from one to the next but what's asked for so. `tests/walls.test.ts` writes out every building's
 * walls by themselves, and compares, and `tests/suits.test.ts` every suit.
 */
export class Alike<T, M extends Record<keyof M, THREE.NodeMaterial>> {
	/** The first one's materials, whose nodes are everybody's. */
	private first: M | null = null;
	/** What was asked for as they were made; and whose answers those have now. */
	private readonly asked: { value: Value }[] = [];
	private whose: readonly Value[] | null = null;
	/** Nothing, added to a colour: it's what has the nodes told, as each mesh is drawn. */
	private readonly told = uniform(0).onObjectUpdate(({ material }) => {
		// (The one it's being drawn in: a body is one mesh in several of them.)
		const own = material?.userData.own as readonly Value[] | undefined;
		if (own && own !== this.whose) {
			this.whose = own;
			for (const [i, node] of this.asked.entries()) node.value = own[i] as Value;
		}
		return 0;
	});

	/** (`make`: the materials for one of them, with everything that's its own in them asked for through `ask`.) */
	constructor(private readonly make: (thing: T, ask: Ask) => M) {}

	/** Materials for one of them. */
	of(thing: T): M {
		const { asked, first } = this;
		const own: Value[] = [];
		const ask = <N extends { value: Value }>(value: Value, node: () => N): N => {
			const at = own.push(value) - 1;
			if (!first) asked.push(node());
			const its = asked[at];
			if (its?.value.constructor !== value.constructor)
				throw new Error(`not alike: value ${at} is another kind of thing`);
			return its as N;
		};
		const made = this.make(thing, {
			value: ((value: number) => ask(value, () => uniform(value))) as typeof uniform,
			picture: (its) =>
				ask(its, () => {
					const node = texture(its);
					// (Never one with another that happens to have the same picture: the next thing's may not.)
					node.mergeable = false;
					return node;
				}),
		});
		if (own.length !== asked.length) throw new Error(`not alike: ${own.length} values, not ${asked.length}`);
		if (!first) {
			this.first = made;
			for (const material of Object.values(made) as THREE.NodeMaterial[]) {
				material.colorNode = (material.colorNode as THREE.Node<"vec3">).add(this.told);
			}
		}
		// (The nodes just made for any but the first are let go of: they're quick to make. It's writing them out that isn't.)
		const its = {} as M;
		for (const key of Object.keys(made) as (keyof M)[]) {
			const material = (this.first as M)[key].clone() as M[keyof M];
			material.userData.own = own;
			its[key] = material;
		}
		return its;
	}
}
