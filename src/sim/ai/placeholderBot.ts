import * as maths from "../../maths";
import type { FighterState } from "../fighter";
import { Button, type InputFrame, makeInput } from "../input";
import { Rng } from "../rng";

type Mode = "approach" | "circle" | "retreat" | "idle";

/**
 * Stand-in opponent for Phase 0: wanders around the player and jumps now and
 * then, through the same input frames a human produces. Phase 4 replaces it.
 */
export class PlaceholderBot {
	private readonly rng: Rng;
	private mode: Mode = "idle";
	private modeTicks = 0;
	private circleDir = 1;
	private jumpHold = 0;

	constructor(seed: number) {
		this.rng = new Rng(seed);
	}

	think(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const dist = maths.hypot(dx, dz) || 1;
		const fx = dx / dist;
		const fz = dz / dist;

		if (--this.modeTicks <= 0) this.pickMode(dist);

		let mx = 0;
		let mz = 0;
		switch (this.mode) {
			case "approach":
				if (dist > 2.5) {
					mx = fx;
					mz = fz;
				}
				break;
			case "retreat":
				mx = -fx;
				mz = -fz;
				break;
			case "circle": {
				// Sidestep around the opponent while drifting toward a 5 m gap.
				const pull = Math.max(-1, Math.min(1, (dist - 5) * 0.3));
				mx = -fz * this.circleDir + fx * pull;
				mz = fx * this.circleDir + fz * pull;
				break;
			}
			case "idle":
				break;
		}

		let buttons = 0;
		if (this.jumpHold > 0) {
			this.jumpHold--;
			buttons |= Button.Jump;
		} else if (self.grounded && this.rng.chance(0.012)) {
			// Crouch a little or a lot: jumps are charged by holding.
			this.jumpHold = this.rng.int(6, 70);
		}
		return makeInput(mx, mz, buttons);
	}

	private pickMode(dist: number): void {
		const weights: Record<Mode, number> =
			dist > 10
				? { approach: 6, circle: 2, retreat: 0, idle: 2 }
				: dist < 3
					? { approach: 1, circle: 4, retreat: 4, idle: 1 }
					: { approach: 3, circle: 4, retreat: 1, idle: 2 };
		let r = this.rng.next() * (weights.approach + weights.circle + weights.retreat + weights.idle);
		for (const mode of Object.keys(weights) as Mode[]) {
			r -= weights[mode];
			if (r < 0) {
				this.mode = mode;
				break;
			}
		}
		this.modeTicks = this.rng.int(30, 90);
		this.circleDir = this.rng.chance(0.5) ? 1 : -1;
	}
}
