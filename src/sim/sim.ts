import { type ArenaDef, testArena } from "../content/arena";
import { type FighterDef, placeholderFighters } from "../content/fighters";
import {
	centreOffset,
	createFighter,
	type FighterState,
	faceToward,
	finishMove,
	planMove,
} from "./fighter";
import type { InputFrame } from "./input";
import { initPhysics, RAPIER, tiltXQuat, WORLD_GRAVITY } from "./physics";
import { Rng } from "./rng";
import { DT } from "./time";
import type { Vec3 } from "./vec";

export type InputPair = readonly [InputFrame, InputFrame];

export interface SimOptions {
	arena?: ArenaDef;
	fighters?: [FighterDef, FighterDef];
	seed?: number;
}

/** Below this height a fighter is put back at their spawn point. */
const FALL_LIMIT = -30;

/**
 * The whole game state and its rules. It has no idea a renderer exists:
 * graphics, audio and UI only read from it, which is what makes headless
 * tests, AI-vs-AI runs and replays possible.
 */
export class Sim {
	tick = 0;
	readonly seed: number;
	readonly rng: Rng;
	readonly arena: ArenaDef;
	readonly fighters: [FighterState, FighterState];
	/** Every input the simulation has consumed, one pair per tick. */
	readonly inputLog: InputPair[] = [];

	private readonly world: InstanceType<typeof RAPIER.World>;
	private readonly controller: InstanceType<
		typeof RAPIER.KinematicCharacterController
	>;
	private readonly bodies: InstanceType<typeof RAPIER.RigidBody>[] = [];
	private readonly colliders: InstanceType<typeof RAPIER.Collider>[] = [];
	private disposed = false;

	/** Loads the physics engine if needed, then builds a fresh match. */
	static async create(options: SimOptions = {}): Promise<Sim> {
		await initPhysics();
		return new Sim(options);
	}

	private constructor(options: SimOptions) {
		this.seed = options.seed ?? 1;
		this.rng = new Rng(this.seed);
		this.arena = options.arena ?? testArena();
		const defs = options.fighters ?? placeholderFighters();

		this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
		this.world.timestep = DT;

		for (const block of this.arena.blocks) {
			const desc = RAPIER.RigidBodyDesc.fixed().setTranslation(
				block.center.x,
				block.center.y,
				block.center.z,
			);
			if (block.tiltX) desc.setRotation(tiltXQuat(block.tiltX));
			const body = this.world.createRigidBody(desc);
			this.world.createCollider(
				RAPIER.ColliderDesc.cuboid(block.half.x, block.half.y, block.half.z),
				body,
			);
		}

		const [s0, s1] = this.arena.spawns;
		const face0 = Math.atan2(s1.x - s0.x, s1.z - s0.z);
		this.fighters = [
			createFighter(0, defs[0], s0, face0),
			createFighter(1, defs[1], s1, face0 + Math.PI),
		];
		for (const f of this.fighters) {
			const body = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(
					f.pos.x,
					f.pos.y + centreOffset(f.def),
					f.pos.z,
				),
			);
			const collider = this.world.createCollider(
				RAPIER.ColliderDesc.capsule(f.def.halfHeight, f.def.radius),
				body,
			);
			this.bodies.push(body);
			this.colliders.push(collider);
		}

		this.controller = this.world.createCharacterController(0.02);
		this.controller.enableAutostep(0.35, 0.2, false);
		this.controller.enableSnapToGround(0.3);
		this.controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
		this.controller.setMinSlopeSlideAngle((55 * Math.PI) / 180);
		this.controller.setApplyImpulsesToDynamicBodies(true);
	}

	/** Advance exactly one tick. */
	step(inputs: InputPair): void {
		if (this.disposed) throw new Error("Sim was disposed");
		const [a, b] = this.fighters;
		for (const f of this.fighters) {
			f.prevPos.x = f.pos.x;
			f.prevPos.y = f.pos.y;
			f.prevPos.z = f.pos.z;
			f.prevFacing = f.facing;
		}

		const want = [planMove(a, inputs[0]), planMove(b, inputs[1])] as const;
		// Split any fighter-vs-fighter overlap between the two moves...
		const first = contactDepth(a, b, want[0], want[1]);
		const da = first ? offset(want[0], first, -first.depth / 2) : want[0];
		const db = first ? offset(want[1], first, first.depth / 2) : want[1];
		let ma = this.collide(0, da);
		let mb = this.collide(1, db);
		// ...and if a wall stopped one of them taking its share, the other takes the rest.
		const rest = contactDepth(a, b, ma.moved, mb.moved);
		if (rest && rest.depth > 1e-4) {
			ma = this.collide(0, offset(ma.moved, rest, -rest.depth));
			const left = contactDepth(a, b, ma.moved, mb.moved);
			if (left && left.depth > 1e-4)
				mb = this.collide(1, offset(mb.moved, left, left.depth));
		}

		const moves = [ma, mb];
		for (let i = 0; i < 2; i++) {
			const f = this.fighters[i] as FighterState;
			const other = this.fighters[1 - i] as FighterState;
			const input = inputs[i] as InputFrame;
			const m = moves[i] as Collided;
			finishMove(f, want[i] as Vec3, m.moved, m.grounded, input);
			faceToward(f, other.pos);
			if (f.pos.y < FALL_LIMIT) this.respawn(f);
			const body = this.bodies[i] as InstanceType<typeof RAPIER.RigidBody>;
			body.setNextKinematicTranslation({
				x: f.pos.x,
				y: f.pos.y + centreOffset(f.def),
				z: f.pos.z,
			});
		}

		this.world.step();
		this.inputLog.push([inputs[0], inputs[1]]);
		this.tick++;
	}

	/**
	 * Slide a fighter's move along the world. Colliders only move on
	 * world.step(), so this can be called again for the same tick with a
	 * corrected move. Fighters ignore each other here (kinematic bodies are
	 * excluded); contactDepth keeps them apart.
	 */
	private collide(i: number, want: Vec3): Collided {
		const collider = this.colliders[i] as InstanceType<typeof RAPIER.Collider>;
		this.controller.computeColliderMovement(
			collider,
			want,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC |
				RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		);
		const m = this.controller.computedMovement();
		return {
			moved: { x: m.x, y: m.y, z: m.z },
			grounded: this.controller.computedGrounded(),
		};
	}

	private respawn(f: FighterState): void {
		const spawn = this.arena.spawns[f.index];
		f.pos = { ...spawn };
		f.prevPos = { ...spawn };
		f.vel = { x: 0, y: 0, z: 0 };
		const body = this.bodies[f.index] as InstanceType<typeof RAPIER.RigidBody>;
		body.setTranslation(
			{ x: spawn.x, y: spawn.y + centreOffset(f.def), z: spawn.z },
			true,
		);
	}

	/** Physics shapes as line segments, for the debug overlay. */
	debugLines(): { vertices: Float32Array; colors: Float32Array } {
		const { vertices, colors } = this.world.debugRender();
		return { vertices, colors };
	}

	/** A fingerprint of the whole state: two sims fed the same inputs must agree on it. */
	hash(): string {
		let h = 0x811c9dc5;
		const mix = (bytes: Uint8Array) => {
			for (let i = 0; i < bytes.length; i++) {
				h ^= bytes[i] as number;
				h = Math.imul(h, 0x01000193);
			}
		};
		mix(this.world.takeSnapshot());
		const nums: number[] = [this.tick];
		for (const f of this.fighters) {
			nums.push(
				f.pos.x,
				f.pos.y,
				f.pos.z,
				f.vel.x,
				f.vel.y,
				f.vel.z,
				f.facing,
				f.coyote,
				f.jumpBuffer,
				f.jumps,
			);
		}
		mix(new Uint8Array(new Float64Array(nums).buffer));
		return (h >>> 0).toString(16).padStart(8, "0");
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.controller.free();
		this.world.free();
	}
}

interface Collided {
	moved: Vec3;
	grounded: boolean;
}

export interface Contact {
	/** Unit direction from a to b on the ground plane, taken from where they stood at the start of the tick. */
	nx: number;
	nz: number;
	/** How far apart (along n) the moves must be pushed so the capsules no longer overlap. */
	depth: number;
}

/**
 * Seen from above, would fighters a and b overlap after moving by da and db?
 * The direction comes from their positions before the move, so even a very
 * fast move can't pass through to the far side.
 */
export function contactDepth(
	a: FighterState,
	b: FighterState,
	da: Vec3,
	db: Vec3,
): Contact | null {
	const ya = a.pos.y + da.y;
	const yb = b.pos.y + db.y;
	if (ya >= yb + 2 * centreOffset(b.def) || yb >= ya + 2 * centreOffset(a.def))
		return null;

	let nx = b.pos.x - a.pos.x;
	let nz = b.pos.z - a.pos.z;
	const d = Math.hypot(nx, nz);
	if (d < 1e-6) {
		// Exactly on top of each other: split along a's facing so the result is deterministic.
		nx = Math.sin(a.facing);
		nz = Math.cos(a.facing);
	} else {
		nx /= d;
		nz /= d;
	}
	const rx = b.pos.x + db.x - (a.pos.x + da.x);
	const rz = b.pos.z + db.z - (a.pos.z + da.z);
	const along = rx * nx + rz * nz;
	const across = -rx * nz + rz * nx;
	const reach = a.def.radius + b.def.radius;
	if (Math.abs(across) >= reach) return null;
	const need = Math.sqrt(reach * reach - across * across);
	return along >= need ? null : { nx, nz, depth: need - along };
}

function offset(v: Vec3, c: Contact, amount: number): Vec3 {
	return { x: v.x + c.nx * amount, y: v.y, z: v.z + c.nz * amount };
}
