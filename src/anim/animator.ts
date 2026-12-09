import { bodyScale } from "../content/fighters";
import type { MoveId } from "../content/moves";
import type { ActionKind, FighterState } from "../sim/fighter";
import { MOVE_ANIMS, sampleKeys } from "./moveAnims";
import { clonePose, copyPose, lerpPose, type Pose } from "./pose";
import { POSES } from "./poses";

/** Distance covered in one full running cycle (two steps), standard body. */
const STRIDE = 1.7;
/** Speed (standard body, m/s) at which the run cycle is fully in. */
const FULL_RUN = 7;

/** How quickly the shown pose catches up with the target, per action (1/s). */
const FOLLOW: Partial<Record<ActionKind, number>> = {
	attack: 38,
	hitstun: 45,
	launched: 30,
	staggered: 40,
	guard: 30,
	blockstun: 40,
	free: 16,
	knockdown: 12,
	getup: 18,
	ko: 8,
};

const smooth = (t: number) => t * t * (3 - 2 * t);

/**
 * Works out a fighter's pose every rendered frame from their simulation
 * state. Purely visual: it reads the simulation and never changes it.
 */
export class Animator {
	/** The pose to draw. */
	readonly out: Pose = clonePose(POSES.guard);
	/** Set by the pose editor to show a pose as-is. */
	override: Pose | null = null;
	private readonly target: Pose = clonePose(POSES.guard);
	private phase = 0;
	private time = 0;
	private reaction = 0;
	private reactFwd = 0;
	private reactLeft = 0;
	private seenHit = -1;

	update(f: Readonly<FighterState>, alpha: number, dt: number): Pose {
		this.time += dt;
		if (this.override) return copyPose(this.out, this.override);
		const frozen = f.hitStop > 0;
		const frame = f.action.frame + (frozen ? 0 : alpha);
		this.buildTarget(f, frame, dt);
		this.addHitReaction(f, dt);

		const k = FOLLOW[f.action.kind] ?? 20;
		lerpPose(this.out, this.out, this.target, 1 - Math.exp(-k * dt));
		return this.out;
	}

	private buildTarget(f: Readonly<FighterState>, frame: number, dt: number): void {
		const t = this.target;
		const a = f.action;
		switch (a.kind) {
			case "free":
				if (f.grounded) this.locomotion(f, dt);
				else copyPose(t, POSES.jump);
				break;
			case "attack": {
				const keys = MOVE_ANIMS[a.move as MoveId];
				const s = sampleKeys(keys, frame);
				lerpPose(t, POSES[s.a], POSES[s.b], smooth(s.t));
				break;
			}
			case "guard":
				copyPose(t, a.connected ? POSES.parrySweep : POSES.block);
				break;
			case "blockstun":
				copyPose(t, POSES.block);
				break;
			case "parryWhiff":
				copyPose(t, POSES.parryWhiff);
				break;
			case "hitstun": {
				const high = (f.lastHit?.height ?? 1.5) > 1.25 * bodyScale(f.def);
				const hurt = high ? POSES.hitHigh : POSES.hitBody;
				const back = a.duration > 0 ? Math.max(0, (frame / a.duration - 0.6) / 0.4) : 0;
				lerpPose(t, hurt, POSES.guard, smooth(Math.min(1, back)));
				break;
			}
			case "staggered":
				copyPose(t, POSES.staggered);
				break;
			case "launched":
				copyPose(t, POSES.launched);
				// Tip over backward through the flight, ready to land flat.
				t.bodyPitch = -Math.min(75, frame * 4);
				break;
			case "knockdown":
				copyPose(t, POSES.down);
				break;
			case "getup": {
				const p = a.duration > 0 ? frame / a.duration : 1;
				if (p < 0.5) lerpPose(t, POSES.down, POSES.getupKneel, smooth(p * 2));
				else lerpPose(t, POSES.getupKneel, POSES.guard, smooth((p - 0.5) * 2));
				break;
			}
			case "dodge": {
				copyPose(t, POSES.dodge);
				const { fwd, left } = this.local(f, a.dirX ?? 0, a.dirZ ?? 0);
				t.lean += 18 * fwd;
				t.side += 22 * left;
				break;
			}
			case "landing":
				copyPose(t, POSES.land);
				break;
			case "ko":
				copyPose(t, POSES.ko);
				break;
		}
	}

	/** Procedural running: feet cycle with distance travelled so they don't slide much. */
	private locomotion(f: Readonly<FighterState>, dt: number): void {
		const t = this.target;
		copyPose(t, POSES.guard);
		const scale = bodyScale(f.def);
		const speed = Math.hypot(f.vel.x, f.vel.z) / scale;
		const w = Math.min(1, speed / FULL_RUN);
		this.phase = (this.phase + (speed * dt * 2 * Math.PI) / STRIDE) % (2 * Math.PI);

		// Breathing when still.
		const breath = Math.sin(this.time * 2.4) * 0.008 * (1 - w);
		t.hip[1] += breath;
		t.handL[1] += breath;
		t.handR[1] += breath;
		if (w < 0.02) return;

		const { fwd, left } = this.local(f, f.vel.x / (speed * scale), f.vel.z / (speed * scale));
		const feet: [Pose["footL"], number, number][] = [
			[t.footL, this.phase, 0.12],
			[t.footR, this.phase + Math.PI, -0.12],
		];
		for (const [foot, ph, x] of feet) {
			const off = Math.cos(ph) * (STRIDE / 4) * w;
			const lift = Math.max(0, -Math.sin(ph)) * 0.24 * w;
			foot[0] += (x - foot[0]) * w + left * off;
			foot[2] += (0 - foot[2]) * w + fwd * off;
			foot[1] += lift;
		}
		// Arms swing against the legs.
		const swing = Math.cos(this.phase) * 0.22 * w;
		const runL: [number, number, number] = [0.22, 1.12, 0.05 - swing];
		const runR: [number, number, number] = [-0.22, 1.12, 0.05 + swing];
		for (let i = 0; i < 3; i++) {
			t.handL[i] = (t.handL[i] as number) + ((runL[i] as number) - (t.handL[i] as number)) * w * 0.85;
			t.handR[i] = (t.handR[i] as number) + ((runR[i] as number) - (t.handR[i] as number)) * w * 0.85;
		}
		t.lean += 14 * w * fwd;
		t.side += 10 * w * left;
		t.twist *= 1 - w;
		t.hip[1] += -0.05 * w + 0.035 * w * Math.abs(Math.cos(this.phase));
	}

	/** Snap the body away from each new blow, then settle. */
	private addHitReaction(f: Readonly<FighterState>, dt: number): void {
		const hit = f.lastHit;
		if (hit && hit.tick !== this.seenHit) {
			this.seenHit = hit.tick;
			this.reaction = hit.strength * (hit.blocked ? 0.45 : 1);
			const l = this.local(f, hit.dirX, hit.dirZ);
			this.reactFwd = l.fwd;
			this.reactLeft = l.left;
		}
		if (this.reaction < 0.01) return;
		const r = this.reaction;
		const t = this.target;
		t.lean += 28 * r * this.reactFwd;
		t.side += 22 * r * this.reactLeft;
		t.headPitch += 34 * r * this.reactFwd;
		t.twist += 18 * r * this.reactLeft;
		// Freeze the reaction during hit-stop so the impact reads clearly.
		if (f.hitStop === 0) this.reaction *= Math.exp(-9 * dt);
	}

	/** A world direction in the fighter's own frame. */
	private local(f: Readonly<FighterState>, x: number, z: number): { fwd: number; left: number } {
		const s = Math.sin(f.facing);
		const c = Math.cos(f.facing);
		return { fwd: x * s + z * c, left: x * c - z * s };
	}
}
