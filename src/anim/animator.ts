import { bodyScale } from "../content/fighters";
import { HIP_THROW, throwArc } from "../content/grabs";
import type { MoveId } from "../content/moves";
import type { ActionKind, FighterState } from "../sim/fighter";
import { GRAB_ANIMS, type Key, MOVE_ANIMS, sampleKeys } from "./moveAnims";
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
	stunned: 40,
	guard: 30,
	blockstun: 40,
	free: 16,
	knockdown: 12,
	getup: 18,
	ko: 8,
	grab: 38,
	hold: 30,
	throw: 34,
	takedown: 34,
	held: 30,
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

		// A throw's path is already smooth; following it loosely would just lag behind it.
		const k = f.action.finish === "throw" ? 60 : (FOLLOW[f.action.kind] ?? 20);
		lerpPose(this.out, this.out, this.target, 1 - Math.exp(-k * dt));
		if (f.action.finish === "throw") {
			// The body's height and turn are the throw's path itself (the simulation hands
			// height over to the pose and back on the same tick), so they're never smoothed.
			this.out.bodyPitch = this.target.bodyPitch;
			this.out.lift = this.target.lift;
		}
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
			case "attack":
				this.keyed(MOVE_ANIMS[a.move as MoveId], frame);
				break;
			case "grab":
				this.keyed(GRAB_ANIMS.reach, frame);
				break;
			case "hold": {
				// Wrestling for control.
				copyPose(t, POSES.grabHold);
				const w = this.time * 9;
				t.side += 4 * Math.sin(w);
				t.twist += 5 * Math.sin(w * 0.7);
				break;
			}
			case "throw":
			case "takedown":
				this.keyed(GRAB_ANIMS.finish[a.kind], frame);
				break;
			case "held":
				if (a.finish === "throw") {
					// Limbs from the key poses; the body's turn and height from the throw's path.
					const k = frame - (a.finishFrom ?? 0);
					this.keyed(GRAB_ANIMS.held.throw, k);
					const p = throwArc(k);
					t.bodyPitch = p.pitch;
					t.lift = p.up - t.hip[1];
				} else if (a.finish) this.keyed(GRAB_ANIMS.held[a.finish], frame - (a.finishFrom ?? 0));
				else {
					// Struggling against the grip.
					copyPose(t, POSES.held);
					const w = this.time * 11;
					t.side -= 6 * Math.sin(w);
					t.twist += 8 * Math.sin(w * 0.8);
					t.headYaw += 14 * Math.sin(w * 0.6);
				}
				break;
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
			case "stunned": {
				// Dazed: sway in slow circles with the head lolling.
				copyPose(t, POSES.stunned);
				const w = this.time * 3.2;
				t.side += 11 * Math.sin(w);
				t.lean += 7 * Math.cos(w);
				t.headPitch += 12 * Math.sin(w * 2);
				t.headYaw += 18 * Math.cos(w);
				t.hip[0] += 0.04 * Math.sin(w);
				break;
			}
			case "launched":
				if (a.finish === "throw") {
					this.thrown(f, frame);
					break;
				}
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

	/**
	 * Flying from a hip throw: keep turning at the speed the throw gave them
	 * and come down so they land flat on their back exactly as they touch
	 * the floor (when the knockdown pose takes over).
	 */
	private thrown(f: Readonly<FighterState>, frame: number): void {
		const t = this.target;
		const h = HIP_THROW;
		// Time already flown, and time left until the floor (ballistic, floor at y = 0).
		const flown = frame / 60;
		const g = f.def.gravity;
		const y = Math.max(0, f.pos.y);
		const left = (f.vel.y + Math.sqrt(f.vel.y * f.vel.y + 2 * g * y)) / g;
		const q = Math.min(1, flown / Math.max(1e-3, flown + left));
		lerpPose(t, POSES.heldOver, POSES.thrownFlight, smooth(Math.min(1, q * 1.6)));
		t.bodyPitch = h.over.pitch + (h.landPitch - h.over.pitch) * q;
		// Pelvis from throw height down to lying height (the down pose's).
		t.lift = (POSES.down.hip[1] + POSES.down.lift - t.hip[1]) * q;
	}

	/** Blend between the key poses around this frame. */
	private keyed(keys: readonly Key[], frame: number): void {
		const s = sampleKeys(keys, frame);
		lerpPose(this.target, POSES[s.a], POSES[s.b], smooth(s.t));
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
