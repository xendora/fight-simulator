import { type ArenaDef, testArena } from "../content/arena";
import { type FighterDef, heroes } from "../content/fighters";
import {
	act,
	afterMove,
	type CombatContext,
	decide,
	endTick,
	landFromFall,
	resolveHits,
	tracksOpponent,
} from "./combat";
import type { SimEvent } from "./events";
import {
	type ActionKind,
	ageBuffers,
	centreOffset,
	createFighter,
	type FighterState,
	faceToward,
	finishMove,
	readInput,
} from "./fighter";
import { actGrab, decideGrab, landThrow, resolveGrabs } from "./grab";
import type { InputFrame } from "./input";
import { initPhysics, RAPIER, tiltXQuat, WORLD_GRAVITY } from "./physics";
import { landPounce, resolvePounce } from "./pounce";
import { Rng } from "./rng";
import { landStomp } from "./stomp";
import { DT } from "./time";
import type { Vec3 } from "./vec";

export type InputPair = readonly [InputFrame, InputFrame];

export interface SimOptions {
	arena?: ArenaDef;
	fighters?: [FighterDef, FighterDef];
	seed?: number;
	rules?: Partial<Rules>;
}

export interface Rules {
	/** Training: health refills once a fighter has gone a moment without being hit. */
	refillHealth: boolean;
}

/** Ticks without being hit before training refills health. */
const REFILL_DELAY = 90;

/**
 * Fighters start this far above their spawn point and drop onto it. Starting
 * exactly in contact makes the character controller treat the ground as
 * already overlapping, and the fighter slowly sinks into it.
 */
const SPAWN_LIFT = 0.05;
const lifted = (p: Vec3): Vec3 => ({ x: p.x, y: p.y + SPAWN_LIFT, z: p.z });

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
	readonly rules: Rules;
	/** Index of the fighter who won by KO, once someone has. */
	winner: 0 | 1 | null = null;
	/** Events since the last drainEvents(). */
	private events: SimEvent[] = [];

	private readonly world: InstanceType<typeof RAPIER.World>;
	private readonly controller: InstanceType<typeof RAPIER.KinematicCharacterController>;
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
		const defs = options.fighters ?? heroes();
		this.rules = { refillHealth: false, ...options.rules };

		this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
		this.world.timestep = DT;

		for (const block of this.arena.blocks) {
			const desc = RAPIER.RigidBodyDesc.fixed().setTranslation(block.center.x, block.center.y, block.center.z);
			if (block.tiltX) desc.setRotation(tiltXQuat(block.tiltX));
			const body = this.world.createRigidBody(desc);
			this.world.createCollider(RAPIER.ColliderDesc.cuboid(block.half.x, block.half.y, block.half.z), body);
		}

		const [s0, s1] = this.arena.spawns.map(lifted) as [Vec3, Vec3];
		const face0 = Math.atan2(s1.x - s0.x, s1.z - s0.z);
		this.fighters = [createFighter(0, defs[0], s0, face0), createFighter(1, defs[1], s1, face0 + Math.PI)];
		for (const f of this.fighters) {
			const body = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(f.pos.x, f.pos.y + centreOffset(f.def), f.pos.z),
			);
			const collider = this.world.createCollider(RAPIER.ColliderDesc.capsule(f.def.halfHeight, f.def.radius), body);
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
		const fighters = this.fighters;
		const [a, b] = fighters;
		const ctx: CombatContext = { tick: this.tick, events: this.events };

		for (const f of fighters) {
			f.prevPos.x = f.pos.x;
			f.prevPos.y = f.pos.y;
			f.prevPos.z = f.pos.z;
			f.prevFacing = f.facing;
		}
		// Fighters in hit-stop are frozen this tick, but still read their buttons.
		const frozen = fighters.map((f) => {
			const isFrozen = f.hitStop > 0;
			if (isFrozen) f.hitStop--;
			return isFrozen;
		});
		for (const f of fighters) readInput(f, inputs[f.index]);
		for (const f of fighters) {
			if (frozen[f.index]) continue;
			const other = fighters[1 - f.index] as FighterState;
			decide(f, other, inputs[f.index], ctx);
			decideGrab(f, other, ctx);
		}
		const want = fighters.map((f) => {
			if (frozen[f.index]) return { x: 0, y: 0, z: 0 };
			const input = inputs[f.index];
			return actGrab(f, fighters[1 - f.index] as FighterState, input) ?? act(f, input);
		});

		// Split any fighter-vs-fighter overlap between the two moves...
		const solid = isSolid(a) && isSolid(b);
		const wa = want[0] as Vec3;
		const wb = want[1] as Vec3;
		const first = solid ? contactDepth(a, b, wa, wb) : null;
		const da = first ? offset(wa, first, -first.depth / 2) : wa;
		const db = first ? offset(wb, first, first.depth / 2) : wb;
		let ma = this.collide(0, da, frozen[0] as boolean);
		let mb = this.collide(1, db, frozen[1] as boolean);
		// ...and if a wall stopped one of them taking its share, the other takes the rest.
		const rest = solid ? contactDepth(a, b, ma.moved, mb.moved) : null;
		if (rest && rest.depth > 1e-4) {
			ma = this.collide(0, offset(ma.moved, rest, -rest.depth), frozen[0] as boolean);
			const left = contactDepth(a, b, ma.moved, mb.moved);
			if (left && left.depth > 1e-4) mb = this.collide(1, offset(mb.moved, left, left.depth), frozen[1] as boolean);
		}

		const moves = [ma, mb];
		for (const f of fighters) {
			const i = f.index;
			const other = fighters[1 - i] as FighterState;
			if (!frozen[i]) {
				const m = moves[i] as Collided;
				const wasGrounded = f.grounded;
				const fallSpeed = -f.vel.y;
				finishMove(f, m.asked, m.moved, m.grounded);
				landFromFall(f, wasGrounded, fallSpeed, ctx);
				landThrow(f, ctx);
				landStomp(f, other, ctx);
				landPounce(f);
				afterMove(f, ctx);
				if (tracksOpponent(f)) faceToward(f, other.pos);
			}
			if (f.pos.y < FALL_LIMIT) this.respawn(f);
			const body = this.bodies[i] as InstanceType<typeof RAPIER.RigidBody>;
			body.setNextKinematicTranslation({ x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z });
		}

		resolveHits(fighters, ctx);
		resolveGrabs(fighters, ctx);
		resolvePounce(fighters, ctx);
		for (const f of fighters) {
			if (frozen[f.index]) continue;
			ageBuffers(f);
			endTick(f, ctx);
		}
		for (const f of fighters) {
			if (f.koed && this.winner === null) this.winner = (1 - f.index) as 0 | 1;
			if (
				this.rules.refillHealth &&
				!f.koed &&
				f.hp < f.def.maxHp &&
				this.tick - f.lastHitTick > REFILL_DELAY &&
				f.action.kind === "free"
			) {
				f.hp = f.def.maxHp;
			}
		}

		this.world.step();
		this.inputLog.push([inputs[0], inputs[1]]);
		this.tick++;
	}

	/** Hand over the events since the last call. */
	drainEvents(): SimEvent[] {
		const out = this.events;
		this.events = [];
		return out;
	}

	/** Events since the last drain, without removing them. */
	peekEvents(): readonly SimEvent[] {
		return this.events;
	}

	/**
	 * Slide a fighter's move along the world. Colliders only move on
	 * world.step(), so this can be called again for the same tick with a
	 * corrected move. Fighters ignore each other here (kinematic bodies are
	 * excluded); contactDepth keeps them apart.
	 */
	private collide(i: number, want: Vec3, frozen: boolean): Collided {
		const f = this.fighters[i] as FighterState;
		if (frozen) return { asked: want, moved: { x: 0, y: 0, z: 0 }, grounded: f.grounded };
		const collider = this.colliders[i] as InstanceType<typeof RAPIER.Collider>;
		this.controller.computeColliderMovement(
			collider,
			want,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		);
		const m = this.controller.computedMovement();
		return {
			asked: want,
			moved: { x: m.x, y: m.y, z: m.z },
			grounded: this.controller.computedGrounded(),
		};
	}

	private respawn(f: FighterState): void {
		const spawn = lifted(this.arena.spawns[f.index]);
		f.pos = { ...spawn };
		f.prevPos = { ...spawn };
		f.vel = { x: 0, y: 0, z: 0 };
		const body = this.bodies[f.index] as InstanceType<typeof RAPIER.RigidBody>;
		body.setTranslation({ x: spawn.x, y: spawn.y + centreOffset(f.def), z: spawn.z }, true);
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
				f.jumpCharge,
			);
			nums.push(f.hp, f.hitStop, f.action.frame, ACTION_CODES.indexOf(f.action.kind), f.comboHits, f.juggles);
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

const ACTION_CODES: ActionKind[] = [
	"free",
	"attack",
	"guard",
	"parryWhiff",
	"blockstun",
	"hitstun",
	"launched",
	"knockdown",
	"getup",
	"stunned",
	"dodge",
	"landing",
	"ko",
	"grab",
	"hold",
	"throw",
	"takedown",
	"held",
	"stomp",
	"stompLand",
	"pounce",
	"pounceMount",
	"pounceMiss",
	"legSmash",
];

/**
 * Lying fighters can be walked over, and a held one goes where the grabber
 * puts them (as does one just thrown over the grabber's hip); everyone else
 * pushes.
 */
function isSolid(f: FighterState): boolean {
	const k = f.action.kind;
	if (k === "launched" && f.action.landDamage !== undefined && f.action.frame < 12) return false;
	return k !== "knockdown" && k !== "getup" && k !== "ko" && k !== "held";
}

interface Collided {
	/** The move handed to the character controller (after fighter-vs-fighter pushes). */
	asked: Vec3;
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
export function contactDepth(a: FighterState, b: FighterState, da: Vec3, db: Vec3): Contact | null {
	const ya = a.pos.y + da.y;
	const yb = b.pos.y + db.y;
	if (ya >= yb + 2 * centreOffset(b.def) || yb >= ya + 2 * centreOffset(a.def)) return null;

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
