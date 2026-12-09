import * as THREE from "three/webgpu";
import { centreOffset, type FighterState } from "../sim/fighter";
import { angleDelta } from "../sim/vec";

/** Placeholder body: a capsule with a visor showing which way the fighter faces. */
export class FighterView {
	readonly root = new THREE.Group();

	constructor(state: Readonly<FighterState>) {
		const def = state.def;
		const body = new THREE.Mesh(
			new THREE.CapsuleGeometry(def.radius, def.halfHeight * 2, 6, 16),
			new THREE.MeshStandardMaterial({ color: def.color, roughness: 0.55 }),
		);
		body.position.y = centreOffset(def);
		body.castShadow = true;
		const visor = new THREE.Mesh(
			new THREE.BoxGeometry(def.radius * 1.2, 0.14, 0.2),
			new THREE.MeshStandardMaterial({ color: 0xf5f5f5, roughness: 0.3 }),
		);
		visor.position.set(
			0,
			2 * centreOffset(def) - def.radius * 0.9,
			def.radius * 0.85,
		);
		visor.castShadow = true;
		this.root.add(body, visor);
		this.root.name = def.name;
	}

	/** Place the body between the last two ticks; alpha 0 = previous tick, 1 = latest. */
	update(state: Readonly<FighterState>, alpha: number): void {
		const p = state.prevPos;
		const c = state.pos;
		this.root.position.set(
			p.x + (c.x - p.x) * alpha,
			p.y + (c.y - p.y) * alpha,
			p.z + (c.z - p.z) * alpha,
		);
		this.root.rotation.y =
			state.prevFacing + angleDelta(state.prevFacing, state.facing) * alpha;
	}
}
