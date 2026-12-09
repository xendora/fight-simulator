import { Animator } from "../anim/animator";
import { bodyScale } from "../content/fighters";
import type { FighterState } from "../sim/fighter";
import { angleDelta } from "../sim/vec";
import { HeroRig } from "./heroRig";

/** The character controller keeps bodies this far off the ground; drop the drawing by the same. */
const SKIN = 0.02;

/** A generated hero, posed each frame from the fighter's simulation state. */
export class FighterView {
	readonly rig: HeroRig;
	readonly animator = new Animator();
	private shakeFrame = 0;

	constructor(state: Readonly<FighterState>) {
		this.rig = new HeroRig(state.def.look);
		this.rig.root.name = state.def.name;
		this.rig.root.scale.setScalar(bodyScale(state.def));
	}

	get root() {
		return this.rig.root;
	}

	/** Place the body between the last two ticks; alpha 0 = previous tick, 1 = latest. */
	update(state: Readonly<FighterState>, alpha: number, dt: number): void {
		const p = state.prevPos;
		const c = state.pos;
		const root = this.rig.root;
		root.position.set(p.x + (c.x - p.x) * alpha, p.y + (c.y - p.y) * alpha - SKIN, p.z + (c.z - p.z) * alpha);
		root.rotation.y = state.prevFacing + angleDelta(state.prevFacing, state.facing) * alpha;

		// Shudder along the blow while frozen in hit-stop.
		const hit = state.lastHit;
		if (state.hitStop > 0 && hit) {
			this.shakeFrame++;
			const s = (this.shakeFrame % 2 === 0 ? 1 : -1) * 0.05 * hit.strength;
			root.position.x += hit.dirX * s;
			root.position.z += hit.dirZ * s;
		}

		this.rig.apply(this.animator.update(state, alpha, dt));

		// White flash on the victim for the freeze after a clean hit.
		const kind = state.action.kind;
		const flashing = state.hitStop > 0 && (kind === "hitstun" || kind === "launched");
		this.rig.flash(flashing ? 0.9 : 0);
	}
}
