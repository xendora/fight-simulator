import { type ArenaDef, testArena } from "../content/arena";
import { isCity, SMASH } from "../content/city";
import { DAMAGE, units } from "../content/damage";
import { type FighterDef, heroes } from "../content/fighters";
import { MOVES, type MoveId } from "../content/moves";
import { range, STOMP } from "../content/power";
import { canLift, PROP_SPECS, THROW } from "../content/props";
import {
	act,
	activeHitbox,
	afterMove,
	type CombatContext,
	decide,
	endTick,
	hurt,
	isInvulnerable,
	landFromFall,
	resolveHits,
	tracksOpponent,
} from "./combat";
import { Destruction, INTACT } from "./destruction";
import type { SimEvent } from "./events";
import {
	type ActionKind,
	ageBuffers,
	centreOffset,
	createFighter,
	type FighterState,
	faceToward,
	finishMove,
	forwardOf,
	freeAction,
	readInput,
	setAction,
} from "./fighter";
import { actGrab, decideGrab, landThrow, resolveGrabs } from "./grab";
import type { InputFrame } from "./input";
import { initPhysics, RAPIER, tiltXQuat, WORLD_GRAVITY } from "./physics";
import { landPounce, resolvePounce } from "./pounce";
import { Props } from "./props";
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
	/** A round's length in ticks (0: no limit). When it runs out, whoever has more of their health left wins. */
	timeLimit: number;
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
	/** Index of the fighter who won (by KO, or on health when time ran out), once someone has. */
	winner: 0 | 1 | null = null;
	/** Time ran out (with `winner` still null, the round was a draw). */
	timeUp = false;
	/** Events since the last drainEvents(). */
	private events: SimEvent[] = [];
	/** Destructible buildings, in a city. */
	readonly destruction: Destruction | null = null;
	/** Street props (cars, lamp posts, barriers, crates), in a city. */
	readonly props: Props | null = null;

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
		this.rules = { refillHealth: false, timeLimit: 0, ...options.rules };

		this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
		this.world.timestep = DT;

		for (const block of this.arena.blocks) {
			const desc = RAPIER.RigidBodyDesc.fixed().setTranslation(block.center.x, block.center.y, block.center.z);
			if (block.tiltX) desc.setRotation(tiltXQuat(block.tiltX));
			const body = this.world.createRigidBody(desc);
			this.world.createCollider(RAPIER.ColliderDesc.cuboid(block.half.x, block.half.y, block.half.z), body);
		}

		if (isCity(this.arena)) {
			this.destruction = new Destruction(this.world, this.arena.structures);
			this.props = new Props(this.world, this.arena.props);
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
		const destruction = this.destruction;
		const ctx: CombatContext = {
			tick: this.tick,
			events: this.events,
			room: (p, x, z, max) => this.solidAlong(p, x, z, max),
			world: destruction
				? {
						smash: (p, d, s) => this.smashAt(p, d, s),
						blast: (p, r, power, by) => this.blastProps(p, r, power, by),
						pickUp: (f, opp) => this.pickUp(f, opp),
						throwAt: (f, opp) => this.throwAt(f, opp),
						putDown: (f) => this.putDown(f),
					}
				: undefined,
		};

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
		const first = solid ? easeApart(contactDepth(a, b, wa, wb), a, b) : null;
		const da = first ? offset(wa, first, -first.depth / 2) : wa;
		const db = first ? offset(wb, first, first.depth / 2) : wb;
		let ma = this.collide(0, da, frozen[0] as boolean);
		let mb = this.collide(1, db, frozen[1] as boolean);
		// ...and if a wall stopped one of them taking its share, the other takes the rest.
		const rest = solid ? easeApart(contactDepth(a, b, ma.moved, mb.moved), a, b) : null;
		if (rest && rest.depth > 1e-4) {
			ma = this.collide(0, offset(ma.moved, rest, -rest.depth), frozen[0] as boolean);
			const left = easeApart(contactDepth(a, b, ma.moved, mb.moved), a, b);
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
				const flying = { x: f.vel.x, y: f.vel.y, z: f.vel.z };
				finishMove(f, m.asked, m.moved, m.grounded);
				this.hitBuildings(f, m.hits, flying, ctx);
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
		this.strikeProps(ctx);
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

		// Time: whoever has more of their health left takes the round.
		if (this.rules.timeLimit > 0 && !this.timeUp && this.winner === null && this.tick + 1 >= this.rules.timeLimit) {
			this.timeUp = true;
			const left = fighters.map((f) => f.hp / f.def.maxHp) as [number, number];
			this.winner = Math.abs(left[0] - left[1]) < 1e-9 ? null : left[0] > left[1] ? 0 : 1;
			this.events.push({ type: "timeUp", tick: this.tick, winner: this.winner });
		}

		this.holdProps();
		this.missiles(ctx);
		this.world.step();
		destruction?.afterStep();
		this.props?.afterStep();
		this.inputLog.push([inputs[0], inputs[1]]);
		this.tick++;
	}

	/**
	 * A fighter who ran into building chunks this tick: flying fast into one
	 * breaks through (keeping some speed) and, if they were sent flying,
	 * hurts; slamming into one a little slower just hurts.
	 */
	private hitBuildings(f: FighterState, hits: readonly ChunkHit[], vel: Vec3, ctx: CombatContext): void {
		if (hits.length === 0) return;
		// The hardest hit: speed straight into the face of what was hit.
		let best: ChunkHit | null = null;
		let into = 0;
		for (const h of hits) {
			const s = -(vel.x * h.normal.x + vel.y * h.normal.y + vel.z * h.normal.z);
			if (s > into) {
				into = s;
				best = h;
			}
		}
		if (!best) return;
		// Flying, or skidding along the floor after a hard knock.
		const skidding = (f.action.kind === "knockdown" || f.action.kind === "ko") && Math.hypot(vel.x, vel.z) > 1;
		const thrown = f.action.kind === "launched" || skidding;
		const flying = thrown || f.action.kind === "pounce" || (f.action.kind === "stomp" && f.action.plunging);
		let broke = 0;
		// One slam per flight: a car shoved along by the body doesn't get hit again and again.
		const fresh = !f.action.slammed;
		if (best.prop !== undefined) {
			// A prop: dented or snapped and shoved by the body's momentum; the body stops.
			if (flying && fresh && into >= SMASH.slamSpeed) this.slamProp(best.prop, best.point, vel, into, f);
		} else if (flying && into >= SMASH.breakSpeed) broke = this.smashAt(best.point, vel, into);
		if (broke > 0) {
			// Through the wall: carry on, a little slower.
			f.vel.x = vel.x * SMASH.throughKeeps;
			f.vel.y = vel.y * SMASH.throughKeeps;
			f.vel.z = vel.z * SMASH.throughKeeps;
			f.grounded = false;
		}
		if (thrown && fresh && into >= SMASH.slamSpeed && !f.koed) {
			f.action.slammed = true;
			const k = Math.min(1, (into - SMASH.slamSpeed) / (SMASH.fullSpeed - SMASH.slamSpeed));
			const damage = hurt(f, units(SMASH.slamDamage[0] + (SMASH.slamDamage[1] - SMASH.slamDamage[0]) * k), ctx.tick);
			if (f.hp <= 0) {
				f.koed = true;
				ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: (1 - f.index) as 0 | 1 });
			}
			ctx.events.push({
				type: "hit",
				tick: ctx.tick,
				attacker: (1 - f.index) as 0 | 1,
				victim: f.index,
				move: "wallSlam",
				damage,
				counter: false,
				launch: true,
				combo: f.comboHits,
				comboDamage: f.comboDamage,
				point: { ...best.point },
				strength: Math.min(1, 0.3 + k),
			});
		}
		if (broke === 0 && thrown && into >= SMASH.slamSpeed && best.prop === undefined) {
			const strength = Math.min(1, into / SMASH.fullSpeed);
			ctx.events.push({ type: "smash", tick: ctx.tick, point: { ...best.point }, strength, chunks: 0 });
		}
	}

	/** A body flung into a prop: it takes damage by the speed, and the body's momentum shoves it. */
	private slamProp(i: number, point: Vec3, vel: Vec3, into: number, f: FighterState): void {
		const props = this.props;
		if (!props) return;
		const k = Math.min(1, (into - SMASH.slamSpeed) / (SMASH.fullSpeed - SMASH.slamSpeed));
		const momentum = FIGHTER_MASS * f.def.weight * PROP_SHOVE;
		// Pushed through its middle, so it slides more than it rocks.
		const middle = { x: point.x, y: props.position(i).y, z: point.z };
		const hit = props.hit(
			i,
			middle,
			{ x: vel.x * momentum, y: Math.max(0, vel.y) * momentum, z: vel.z * momentum },
			units(1 + 2 * k),
		);
		this.events.push({
			type: "propHit",
			tick: this.tick,
			prop: i,
			point: { ...point },
			strength: 0.3 + 0.7 * k,
			damage: hit.damage,
			broke: hit.broke,
		});
	}

	/**
	 * Strikes that meet a prop instead of the opponent: it's dented and
	 * shoved, and the blow stops there (a short freeze, as on a hit).
	 */
	private strikeProps(ctx: CombatContext): void {
		const props = this.props;
		if (!props) return;
		for (const f of this.fighters) {
			const a = f.action;
			if (f.hitStop > 0 || a.kind !== "attack" || a.connected) continue;
			const hb = activeHitbox(f);
			if (!hb) continue;
			const i = props.touching(hb.center, hb.radius);
			if (i < 0) continue;
			const move = MOVES[a.move as MoveId];
			const boost = a.power === undefined ? 1 : 1 + a.power;
			const damage = units(move.damage) * f.def.power * boost;
			const fwd = { x: Math.sin(f.facing), z: Math.cos(f.facing) };
			// A shove that a crate feels and a car barely does.
			const push = Math.min(STRIKE_SHOVE * move.damage * boost, props.mass(i) * MAX_SHOVE_SPEED);
			const hit = props.hit(i, hb.center, { x: fwd.x * push, y: push * 0.25, z: fwd.z * push }, damage);
			a.connected = true;
			a.hits++;
			f.hitStop = PROP_HITSTOP;
			ctx.events.push({
				type: "propHit",
				tick: ctx.tick,
				prop: i,
				point: { ...hb.center },
				strength: Math.min(1, (move.damage * boost) / 2.5),
				damage: hit.damage,
				broke: hit.broke,
			});
		}
	}

	/** A stomp's blast: props round it are thrown up and out, and damaged, more the closer. */
	private blastProps(point: Vec3, radius: number, power: number, by: FighterState): void {
		const props = this.props;
		if (!props) return;
		for (let i = 0; i < props.count; i++) {
			if (!props.present(i)) continue;
			const p = props.position(i);
			const dx = p.x - point.x;
			const dz = p.z - point.z;
			const d = Math.hypot(dx, dz);
			if (d > radius || Math.abs(p.y - point.y) > 3) continue;
			const falloff = 1 - 0.5 * (d / radius);
			const m = props.mass(i);
			const out = m * (1 + 4 * power) * falloff;
			const up = m * (1.5 + 4.5 * power) * falloff;
			const nx = d > 1e-3 ? dx / d : 0;
			const nz = d > 1e-3 ? dz / d : 0;
			const damage = units(range(STOMP.damage, power)) * falloff * by.def.power;
			const hit = props.hit(
				i,
				{ x: p.x - nx * 0.3, y: p.y - 0.2, z: p.z - nz * 0.3 },
				{ x: nx * out, y: up, z: nz * out },
				damage,
			);
			this.events.push({
				type: "propHit",
				tick: this.tick,
				prop: i,
				point: p,
				strength: Math.min(1, 0.3 + power * falloff),
				damage: hit.damage,
				broke: hit.broke,
			});
		}
	}

	/** Pick up the nearest prop the fighter can lift, unless the opponent is close enough to grab instead. */
	private pickUp(f: FighterState, opp: FighterState): boolean {
		const props = this.props;
		if (!props || f.holding >= 0) return false;
		if (Math.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z) < THROW.clearOf) return false;
		let best = -1;
		let bestD = Number.POSITIVE_INFINITY;
		const feet = { x: f.pos.x, y: f.pos.y + 0.4, z: f.pos.z };
		for (let i = 0; i < props.count; i++) {
			if (!props.loose(i) || !canLift(props.kind(i), f.def.power)) continue;
			const d = props.distanceTo(i, feet);
			if (d <= f.def.radius + THROW.reach && d < bestD) {
				best = i;
				bestD = d;
			}
		}
		if (best < 0) return false;
		props.lift(best, f.index);
		f.holding = best;
		f.holdingHalf = props.half(best).x;
		// (They turn to face it as they bend for it: see holdProps.)
		this.events.push({ type: "propLift", tick: this.tick, who: f.index, prop: best });
		return true;
	}

	/** Where a fighter holds their prop: overhead, rising there as they lift it. */
	private holdPoint(f: FighterState): Vec3 {
		const props = this.props as Props;
		const i = f.holding;
		const half = props.half(i);
		const over = { x: f.pos.x, y: f.pos.y + 2 * centreOffset(f.def) + half.y + 0.05, z: f.pos.z };
		if (f.action.kind !== "lift") return over;
		const from = props.liftFrom(i);
		const t = Math.min(1, f.action.frame / THROW.lift);
		const k = t * t * (3 - 2 * t);
		return { x: from.x + (over.x - from.x) * k, y: from.y + (over.y - from.y) * k, z: from.z + (over.z - from.z) * k };
	}

	/** Carried props go with their fighter; one knocked out of their hands falls. */
	private holdProps(): void {
		const props = this.props;
		if (!props) return;
		for (const f of this.fighters) {
			const i = f.holding;
			if (i < 0) continue;
			const k = f.action.kind;
			if (!props.present(i) || props.heldBy(i) !== f.index) {
				f.holding = -1;
				if (k === "lift" || k === "carry" || k === "throwProp") f.action = freeAction();
				continue;
			}
			// Turning to face it while bending to pick it up (at their usual turning speed).
			if (k === "lift") faceToward(f, props.liftFrom(i));
			if (k === "lift" || k === "carry" || k === "throwProp") props.carry(i, this.holdPoint(f), f.facing);
			else this.putDown(f);
		}
	}

	/** Throw the held prop in an arc that comes down on the opponent's chest. */
	private throwAt(f: FighterState, opp: FighterState): void {
		const props = this.props;
		const i = f.holding;
		if (!props || i < 0) return;
		const from = props.position(i);
		const to = { x: opp.pos.x, y: opp.pos.y + centreOffset(opp.def) * 1.1, z: opp.pos.z };
		let dx = to.x - from.x;
		let dz = to.z - from.z;
		const d = Math.hypot(dx, dz);
		if (d < 0.5) {
			dx = Math.sin(f.facing);
			dz = Math.cos(f.facing);
		} else {
			dx /= d;
			dz /= d;
		}
		const speed = THROW.speed[props.kind(i)];
		const t = Math.min(1.2, Math.max(0.15, d / speed));
		const vy = (to.y - from.y) / t + 0.5 * -WORLD_GRAVITY * t;
		props.release(i, { x: dx * speed, y: vy, z: dz * speed }, f.index, this.tick, true);
		f.holding = -1;
		this.events.push({ type: "propThrow", tick: this.tick, who: f.index, prop: i });
	}

	/** Set the held prop down (or let it fall, if knocked out of their hands). */
	private putDown(f: FighterState): void {
		const props = this.props;
		const i = f.holding;
		if (!props || i < 0) return;
		const fwd = forwardOf(f);
		props.release(i, { x: fwd.x * 1.5, y: 0.5, z: fwd.z * 1.5 }, f.index, this.tick, false);
		f.holding = -1;
	}

	/**
	 * Thrown props in flight: they hit the opponent (or are blocked, or
	 * dodged), smash into buildings, and stop being dangerous once they slow.
	 */
	private missiles(ctx: CombatContext): void {
		const props = this.props;
		if (!props) return;
		for (let i = 0; i < props.count; i++) {
			const by = props.thrownBy(i);
			if (by < 0 || !props.present(i)) continue;
			const v = props.velocity(i);
			const speed = Math.hypot(v.x, v.y, v.z);
			const age = this.tick - props.thrownAt(i);
			if (age > THROW.deadlyFrames || (age > 6 && speed < THROW.deadlySpeed)) {
				props.spent(i, false);
				continue;
			}
			const half = props.half(i);
			// Where it will be by next tick (it would bounce off them before then), and how far its corners reach.
			const now = props.position(i);
			const p = { x: now.x + v.x * DT, y: now.y + v.y * DT, z: now.z + v.z * DT };
			const reach = Math.hypot(half.x, half.y, half.z);
			// Into a building: it smashes through, a little slower.
			if (speed >= SMASH.breakSpeed) {
				const ahead = { x: p.x + v.x * DT * 2, y: p.y + v.y * DT * 2, z: p.z + v.z * DT * 2 };
				this.smashAt(ahead, v, speed * Math.min(1, props.mass(i) / 300 + 0.6));
			}
			const victim = this.fighters[1 - by] as FighterState;
			const thrower = this.fighters[by] as FighterState;
			if (isInvulnerable(victim)) continue;
			const top = victim.pos.y + 2 * centreOffset(victim.def) - victim.def.radius;
			const y = Math.max(victim.pos.y + victim.def.radius, Math.min(top, p.y));
			const gap = Math.hypot(p.x - victim.pos.x, p.y - y, p.z - victim.pos.z);
			if (gap > reach + victim.def.radius) continue;
			this.missileHit(i, victim, thrower, v, speed, ctx);
		}
	}

	private missileHit(
		i: number,
		victim: FighterState,
		thrower: FighterState,
		v: Vec3,
		speed: number,
		ctx: CombatContext,
	): void {
		const props = this.props as Props;
		const kind = props.kind(i);
		const spec = PROP_SPECS[kind];
		const k = Math.min(1, speed / THROW.speed[kind]);
		const damage = units(spec.weight) * range(THROW.speedFactor, k) * thrower.def.power;
		const len = Math.hypot(v.x, v.z) || 1;
		const dir = { x: v.x / len, z: v.z / len };
		const point = props.position(i);
		const strength = Math.min(1, spec.weight / 2.5);
		const facing = forwardOf(victim);
		const front = -(dir.x * facing.x + dir.z * facing.z) > 0.17;
		props.spent(i, true);
		victim.hitStop = 7;
		if (front && victim.grounded && (victim.action.kind === "guard" || victim.action.kind === "blockstun")) {
			// Blocked: some gets through, and a shove.
			victim.hp = Math.max(1, victim.hp - Math.round(damage * DAMAGE.chip));
			setAction(victim, "blockstun", 16);
			victim.vel.x = dir.x * 3;
			victim.vel.z = dir.z * 3;
			ctx.events.push({
				type: "block",
				tick: ctx.tick,
				attacker: thrower.index,
				victim: victim.index,
				move: "thrownProp",
				point,
				strength,
			});
			return;
		}
		const dealt = hurt(victim, damage, ctx.tick);
		const heavy = spec.weight >= 1.5;
		if (victim.hp <= 0 || heavy) {
			setAction(victim, "launched");
			victim.vel.x = (dir.x * 6) / victim.def.weight;
			victim.vel.z = (dir.z * 6) / victim.def.weight;
			victim.vel.y = 5 / victim.def.weight;
			victim.grounded = false;
		} else {
			setAction(victim, "hitstun", THROW.stagger);
			victim.vel.x = (dir.x * 4) / victim.def.weight;
			victim.vel.z = (dir.z * 4) / victim.def.weight;
		}
		if (victim.hp <= 0) {
			victim.koed = true;
			ctx.events.push({ type: "ko", tick: ctx.tick, victim: victim.index, winner: thrower.index });
		}
		victim.lastHit = {
			tick: ctx.tick,
			dirX: dir.x,
			dirZ: dir.z,
			strength,
			height: point.y - victim.pos.y,
			blocked: false,
		};
		ctx.events.push({
			type: "hit",
			tick: ctx.tick,
			attacker: thrower.index,
			victim: victim.index,
			move: "thrownProp",
			damage: dealt,
			counter: false,
			launch: heavy,
			combo: victim.comboHits,
			comboDamage: victim.comboDamage,
			point,
			strength,
		});
		// Light things break on the hit; heavy ones dent.
		const hit = props.hit(i, point, { x: 0, y: 0, z: 0 }, units(kind === "crate" ? 1.5 : 0.75));
		ctx.events.push({
			type: "propHit",
			tick: ctx.tick,
			prop: i,
			point,
			strength,
			damage: hit.damage,
			broke: hit.broke,
		});
	}

	/** Break building chunks round a point; tells the renderer and sound. */
	private smashAt(point: Vec3, dir: Vec3, speed: number): number {
		if (!this.destruction) return 0;
		const broke = this.destruction.smash(point, dir, speed, this.rng);
		if (broke > 0) {
			this.events.push({
				type: "smash",
				tick: this.tick,
				point: { ...point },
				strength: Math.min(1, speed / SMASH.fullSpeed),
				chunks: broke,
			});
		}
		return broke;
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
		if (frozen) return { asked: want, moved: { x: 0, y: 0, z: 0 }, grounded: f.grounded, hits: [] };
		const collider = this.colliders[i] as InstanceType<typeof RAPIER.Collider>;
		// Fixed things block fighters, and so do props; loose debris doesn't (fighters shove it aside).
		const props = this.props;
		this.controller.computeColliderMovement(
			collider,
			want,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			// (Answered from our own records: calling into the physics engine here, mid-query, isn't allowed.)
			(c) => this.blocksFighters(c.handle),
		);
		const m = this.controller.computedMovement();
		const hits: ChunkHit[] = [];
		if (this.destruction) {
			for (let k = 0; k < this.controller.numComputedCollisions(); k++) {
				const c = this.controller.computedCollision(k);
				const handle = c?.collider?.handle;
				if (handle === undefined || !c) continue;
				const prop = props?.propOf(handle);
				if (prop === undefined && this.destruction.chunkOf(handle) === undefined) continue;
				hits.push({
					point: { x: c.witness1.x, y: c.witness1.y, z: c.witness1.z },
					normal: { x: c.normal1.x, y: c.normal1.y, z: c.normal1.z },
					prop,
				});
			}
		}
		return {
			asked: want,
			moved: { x: m.x, y: m.y, z: m.z },
			grounded: this.controller.computedGrounded(),
			hits,
		};
	}

	/** Does a collider stop fighters? Intact building chunks and props do; loose debris doesn't. */
	private blocksFighters(handle: number): boolean {
		const d = this.destruction;
		const chunk = d?.chunkOf(handle);
		if (d && chunk !== undefined) return d.state(chunk) === INTACT;
		const prop = this.props?.propOf(handle);
		if (this.props && prop !== undefined) return this.props.blocks(handle);
		return true;
	}

	/**
	 * How far along a level line from a point (at chest height) the first
	 * thing solid to fighters is: a wall, block, intact building or prop. Up
	 * to `max`. For the AI, between ticks.
	 */
	solidAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
		const len = Math.hypot(dirX, dirZ);
		if (len < 1e-6) return max;
		const ray = new RAPIER.Ray({ x: from.x, y: from.y + 1, z: from.z }, { x: dirX / len, y: 0, z: dirZ / len });
		const hit = this.world.castRay(
			ray,
			max,
			true,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => this.blocksFighters(c.handle),
		);
		return hit ? hit.timeOfImpact : max;
	}

	/**
	 * How far along a level line from a point (at chest height) the first
	 * intact building wall is, up to `max`: something a body can be smashed
	 * through. For the AI, between ticks.
	 */
	buildingAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
		const d = this.destruction;
		const len = Math.hypot(dirX, dirZ);
		if (!d || len < 1e-6) return max;
		const ray = new RAPIER.Ray({ x: from.x, y: from.y + 1, z: from.z }, { x: dirX / len, y: 0, z: dirZ / len });
		const hit = this.world.castRay(
			ray,
			max,
			true,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => {
				const chunk = d.chunkOf(c.handle);
				return chunk !== undefined && d.state(chunk) === INTACT;
			},
		);
		return hit ? hit.timeOfImpact : max;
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
	// Getting up is solid: someone standing over them gets eased aside as they rise.
	return k !== "knockdown" && k !== "ko" && k !== "held";
}

/** Most an overlap that was already there (someone getting up under another) is undone in one tick, metres. */
const EASE_APART = 0.1;

/**
 * Fighters never move into each other, but an overlap that was already
 * there (one was lying down, or getting up, under the other) is undone a
 * little each tick rather than all at once, so nobody is shoved across
 * the ground in a single frame.
 */
function easeApart(c: Contact | null, a: FighterState, b: FighterState): Contact | null {
	if (!c) return null;
	const reach = a.def.radius + b.def.radius;
	const was = Math.max(0, reach - Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z));
	const keep = Math.max(0, was - EASE_APART);
	const depth = c.depth - keep;
	return depth > 1e-4 ? { ...c, depth } : null;
}

interface Collided {
	/** The move handed to the character controller (after fighter-vs-fighter pushes). */
	asked: Vec3;
	moved: Vec3;
	grounded: boolean;
	/** Building chunks it ran into on the way. */
	hits: ChunkHit[];
}

/** Running into a building chunk or a prop: where, and its outward face direction there. */
interface ChunkHit {
	point: Vec3;
	normal: Vec3;
	/** Set when it was a prop. */
	prop?: number;
}

/** A fighter's mass for shoving things, kg (times their weight). */
const FIGHTER_MASS = 90;
/** Share of a flung body's momentum that goes into the prop it hits. */
const PROP_SHOVE = 2;
/** Impulse (kg·m/s) per unit of X a strike shoves a prop with, and the most speed it can give one. */
const STRIKE_SHOVE = 260;
const MAX_SHOVE_SPEED = 9;
/** Freeze on striking a prop. */
const PROP_HITSTOP = 5;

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
