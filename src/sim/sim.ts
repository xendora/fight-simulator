import { ANSWER } from "../content/answer";
import { type ArenaBlock, type ArenaDef, testArena } from "../content/arena";
import {
	type ChunkDef,
	isCity,
	keptOut,
	type Made,
	madeFrom,
	SMASH,
	STRUCTURE,
	type StructureDef,
	underAwnings,
} from "../content/city";
import { CROWD, HARM, harmOf, MEDIC, PRESS } from "../content/crowd";
import { DAMAGE, strengthOf, units } from "../content/damage";
import { bodyScale, defaultPair, type FighterDef } from "../content/fighters";
import { BURST, DUCK, MOBILITY } from "../content/flow";
import { GETAWAY } from "../content/getaway";
import { SUPER, SUPER_HURL, WALL_BACK, WALL_HIT } from "../content/grabs";
import { MOVES, type MoveId, totalFrames } from "../content/moves";
import { COMES_OFF, isOutside, landsHard, OUTSIDE, weightOf } from "../content/outside";
import { CLAP, CUT, FAULT, LASH, range, STOMP, TEAR } from "../content/power";
import {
	against,
	BLAST,
	bulk,
	CARRY,
	CATCH,
	canLift,
	FIRE,
	JET,
	LANDS,
	landsAs,
	ON_FIGHTER,
	onTheArm,
	PROP_SPECS,
	type PropKind,
	type PropSpec,
	PUNT,
	SHIELD,
	SHOCK,
	SLING,
	THROW,
} from "../content/props";
import { BRUTE, SHADE, type ShadeKind, SLINGER } from "../content/shades";
import { alongFlight, type Flight, STAIRS, upWay } from "../content/stairs";
import { between, carriedAs, isPost, type Quat, SWUNG, swingOf, turnBetween, turned } from "../content/swings";
import { WRECK } from "../content/wreck";
import * as maths from "../maths";
import { caughtAt, caughtGone, sinceCaught } from "./catching";
import { clapHits, letClap, type Wave } from "./clap";
import {
	act,
	activeHitbox,
	afterMove,
	type CombatContext,
	clearOfFlames,
	decide,
	endTick,
	GETUP,
	hurt,
	isAttacking,
	landFromFall,
	outOfTheWay,
	plungeThrough,
	resolveHits,
	runBoost,
	tracksOpponent,
	tumbleOn,
	wantsPounce,
} from "./combat";
import { Crowd, type Person, type WindowSpot } from "./crowd";
import { Destruction, INTACT, LOOSE, type Section, type Smashing } from "./destruction";
import type { SimEvent } from "./events";
import { type Fault, faultHits, letFault } from "./fault";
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
	movedBy,
	readInput,
	sentBy,
	setAction,
} from "./fighter";
import { Fires } from "./fires";
import { Getaway } from "./getaway";
import { actGrab, breakOut, byTheAnkle, decideGrab, landThrow, resolveGrabs, rocketHit } from "./grab";
import { chip, guardSays, shielded, wearGuard } from "./guard";
import type { InputFrame } from "./input";
import { Jets } from "./jets";
import { alongLash, hauledIn, resolveLash } from "./lash";
import { heldTurn, heldUp, type Lifted, liftedAt, slungAt, squareOn } from "./lifting";
import { Openings } from "./openings";
import { initPhysics, lob, RAPIER, tiltXQuat, WORLD_GRAVITY } from "./physics";
import { landPounce, resolvePounce } from "./pounce";
import { FIGHTER_GROUPS, type PropBox, Props, unrotate } from "./props";
import { refuse } from "./refused";
import { Rng } from "./rng";
import { shadeLands, topOf } from "./shadeBlows";
import type { Bolt, ShadeBlow, ShadeNews, ShadeRule } from "./shades";
import { armTurn, onArm, takenUp } from "./shield";
import { landStomp } from "./stomp";
import { type Swung, swingFrame, swingLands, swingOnto, swungAt } from "./swing";
import { resolveTear, tearing } from "./tear";
import { DT } from "./time";
import type { Vec3 } from "./vec";
import { type Front, inFront, levelOf, outTo, waveLeft } from "./wave";
import { offLine, offStood, type Wreck } from "./wreck";

export type InputPair = readonly [InputFrame, InputFrame];

export interface SimOptions {
	arena?: ArenaDef;
	fighters?: [FighterDef, FighterDef];
	seed?: number;
	rules?: Partial<Rules>;
	/** What an earlier round of the same match left of the city (see `wreckOf`): it starts out like that. */
	wreck?: Wreck | null;
}

export interface Rules {
	/** Training: health refills once a fighter has gone a moment without being hit. */
	refillHealth: boolean;
	/** A round's length in ticks (0: no limit). When it runs out, whoever has more of their health left wins. */
	timeLimit: number;
	/** Training: the super hurl needs no meter. */
	freeSuper: boolean;
	/**
	 * Every blow does this share of its damage (1: all of it). For fights
	 * that are meant to last: a show of everything the fighters can do.
	 */
	damageScale: number;
	/** Nobody can be knocked out before this tick (0: no such rule): until then, a blow leaves them at least a sliver. */
	noKoBefore: number;
	/** A strike that knocks someone out sends them off at least this fast (m/s: along, up), for a movie's last blow. */
	sentOff?: readonly [number, number];
	/** With the other one knocked out, the winner turns the way they walk (a movie's ending), not to whoever is down. */
	atEase?: boolean;
	/** Survival: one fighter's shades come for the other, and their blows land (left out: they hurt nobody). */
	shades?: ShadeRule;
	/** What's burning is only to look at: it hurts nobody and sets nothing off (a movie, a trial, a lesson). */
	harmlessFire?: boolean;
	/**
	 * Which of them the camera starts behind (left out: the first), or that it's side-on, with the first of them on the
	 * left: the crowd that's there already is where it looks.
	 */
	seenFrom?: 0 | 1 | "side";
}

/** Something off the outside of a building, on its way down (see `Sim.dropped`). */
interface Dropping {
	chunk: number;
	/** Whose doing it is, and whose body it was that touched it (null: nobody's): it hurts neither of them. */
	by: 0 | 1 | null;
	spares: 0 | 1 | null;
	/** The tick it's as good as down by, the one it last landed on, and how fast it was going up a tick ago (m/s). */
	until: number;
	landed: number;
	vy: number;
}

/** Ticks from a call to the shades being let go (they rise out of the ground in that time). */
const SHADES_RISE = 45;

/** Ticks without being hit before training refills health. */
const REFILL_DELAY = 90;

/**
 * Fighters start this far above their spawn point and drop onto it. Starting
 * exactly in contact makes the character controller treat the ground as
 * already overlapping, and the fighter slowly sinks into it.
 */
const SPAWN_LIFT = 0.05;
const lifted = (p: Vec3): Vec3 => ({ x: p.x, y: p.y + SPAWN_LIFT, z: p.z });

/** The two lines `firstAlong` looks along: how far up from the point it's given, and how far to the side (metres). */
const LOOK = [
	[1, 0],
	[1.12, 0.06],
] as const;
/** And the two `clearAlong` does: how far down from it, and how far to the side. */
const UNDER = [
	[0, 0],
	[0.25, 0.06],
] as const;
/** Looking for a window to throw someone through, `firstAlong` is asked from this much higher (metres). */
const WINDOW_UP = 0.6;
/** Below this height a fighter is put back at their spawn point. */
const FALL_LIMIT = -30;
/** The character controller keeps a fighter this far off whatever it's against (m). */
const SKIN = 0.02;
/** Whoever's on the ground stays on it over a drop of no more than this. */
const SNAP = 0.3;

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
	/** Who has left themselves open, for the events to say so (see `Openings`). */
	private readonly openings = new Openings();
	/** Destructible buildings, in a city. */
	readonly destruction: Destruction | null = null;
	/** Street props (cars, lamp posts, barriers, crates), in a city. */
	readonly props: Props | null = null;
	/** The people in the street, in a city. */
	readonly crowd: Crowd | null = null;
	/** The parked car there's somebody in, who'll have had enough of this before long (null: there isn't one). */
	readonly getaway: Getaway | null = null;
	private readonly crowdBoxes: PropBox[] = [];
	private readonly burningAt: Readonly<Vec3>[] = [];
	/** What a blast has left burning. */
	readonly fires: Fires;
	/** The mains that hydrants knocked off have left open. */
	readonly jets: Jets;
	/** Tearing through: the props each fighter's dash has already dealt with. */
	private readonly torn: [Set<number>, Set<number>] = [new Set(), new Set()];
	/** Thunderclaps' shockwaves on their way (see `shockwaves`), and the band one crossed this tick. */
	private readonly waves: Wave[] = [];
	private readonly front: Front = {
		x: 0,
		y: 0,
		z: 0,
		dirX: 0,
		dirY: 0,
		dirZ: 1,
		from: 0,
		to: 0,
		mouth: 0,
		spread: 0,
		up: 0,
		down: 0,
	};
	/** Fault lines on their way (see `faultLines`). */
	private readonly faults: Fault[] = [];
	/** Pieces of wall a tear-through or a thunderclap broke loose, while they're still dangerous: which chunk, whose doing, until which tick. */
	private readonly shrapnel: { chunk: number; by: 0 | 1; until: number }[] = [];
	/** Pieces of building lately broken loose, and whose doing that was, which hurt the bystanders they land on: see `debrisOnCrowd`. */
	private readonly falling: { chunk: number; until: number; by: 0 | 1 | null }[] = [];
	/** What has been knocked off the outside of the buildings, till it's down: see `dropped`. */
	private readonly dropping: Dropping[] = [];
	/** Who last broke a piece off each building (null: nobody), and so whatever comes down after it. */
	private readonly wreckedBy: (0 | 1 | null)[] = [];
	/** How many of them have hit the opponent from each fighter's latest dash, and when the last did. */
	/** Who has just gone into a live junction box, body and all, and is about to have all of it (-1: nobody; see `shock`). */
	private inTheBox = -1;
	private readonly struckByDebris: ({ tick: number; hits: number } | undefined)[] = [undefined, undefined];
	private readonly fallen: number[] = [];
	private readonly shadeNews: ShadeNews[] = [];
	private readonly shadeBlows: ShadeBlow[] = [];
	private readonly shadeOut: Bolt[] = [];
	/** The tick the shades last called up are let go (-1: none waiting). */
	private shadesGo = -1;
	/** Until which tick each fighter has had enough of a building coming down on them. */
	private readonly crushRest: [number, number] = [0, 0];
	/** Scratch, for `offFighters` and `propsMeet`. */
	private readonly probe: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly jolt: Vec3 = { x: 0, y: 0, z: 0 };
	private readonly swungBox = new Float32Array(7);
	private readonly place = new Float64Array(7);
	private readonly wayOff = { x: 1, z: 0 };
	private readonly wayRoom = { x: 1, z: 0 };
	/** The colliders of the arena's own walls and blocks (which never break). */
	private readonly arenaWalls = new Set<number>();
	/** The ground's own collider (by handle). */
	private readonly grounds = new Set<number>();
	private readonly wallBlocks: ArenaBlock[] = [];
	/** The height of the top of the boundary walls (undefined: there are none). */
	private wallTop: number | undefined;
	/** A super hurl in flight: the fighter passing through everything, and the props already knocked out of their way. */
	private passing = false;
	/** ...and the flight of stairs that somebody's walking on, whose steps don't stop them (see `onStairs`). */
	private onSteps: Flight | null = null;
	private readonly bored = new Set<number>();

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
		const defs = options.fighters ?? defaultPair();
		this.rules = {
			refillHealth: false,
			timeLimit: 0,
			freeSuper: false,
			damageScale: 1,
			noKoBefore: 0,
			...options.rules,
		};

		this.world = new RAPIER.World({ x: 0, y: WORLD_GRAVITY, z: 0 });
		this.world.timestep = DT;

		for (const block of this.arena.blocks) {
			const desc = RAPIER.RigidBodyDesc.fixed().setTranslation(block.center.x, block.center.y, block.center.z);
			if (block.tiltX) desc.setRotation(tiltXQuat(block.tiltX));
			const body = this.world.createRigidBody(desc);
			const collider = this.world.createCollider(
				RAPIER.ColliderDesc.cuboid(block.half.x, block.half.y, block.half.z),
				body,
			);
			// Walls and blocks: what a flung body slams into without breaking it.
			if (block.kind === "wall" || block.kind === "block") {
				this.arenaWalls.add(collider.handle);
				this.wallBlocks.push(block);
			}
			if (block.kind === "ground") this.grounds.add(collider.handle);
			if (block.kind === "wall")
				this.wallTop = Math.min(this.wallTop ?? Number.POSITIVE_INFINITY, block.center.y + block.half.y);
		}

		if (isCity(this.arena)) {
			const destruction = new Destruction(this.world, this.arena.structures, this.arena.brickwork);
			this.destruction = destruction;
			const left = options.wreck ?? null;
			const come = this.arena.answer ?? 0;
			const cordon = this.arena.cordon ?? { things: [], posts: [] };
			const police = come >= ANSWER.there.police;
			if (left) {
				// (What has come to it since stands on clear ground; whatever was here already lies where it was left.)
				const first = this.arena.props.length;
				const fresh = police ? cordon.things.filter((_, n) => !left.things.some((t) => t.prop === first + n)) : [];
				destruction.leaveAs(left, (x, z) => fresh.some((d) => offStood(d, x, z) < WRECK.come.rubble));
			}
			// The people in the street (with their own generator: they never touch the fight's).
			this.crowd = new Crowd(
				this.arena.halfSize,
				keptOut(this.arena.structures),
				this.arena.crowd ?? CROWD.count,
				this.seed,
				this.arena.spawns,
				// (Nobody's at a window that isn't there any more.)
				windowSpots(this.arena.structures).filter((w) => destruction.state(w.chunk) === INTACT),
				this.arena.shades,
				this.rules.seenFrom,
				underAwnings(this.arena.structures),
			);
			this.props = new Props(this.world, this.arena.props, this.crowd, { defs: cordon.things, here: police });
			if (left) {
				this.props.leaveAs(left.things);
				this.comeToRest(destruction, this.props);
			}
			if (come > 0) {
				const { props } = this;
				const [a, b] = this.arena.spawns;
				const fight = { x: (a.x + b.x) / 2, y: PRESS.eyes, z: (a.z + b.z) / 2 };
				// (Nobody's sat down where the car that may drive off would come by.)
				const { car = -1, way = [] } = this.arena.getaway ?? {};
				const parked = this.arena.props[car]?.at;
				const corners = [...(parked ? [parked] : []), ...way.map(([x, z]) => ({ x, z }))];
				const onWay = (x: number, z: number) =>
					corners.some((c, n) => offLine(x, z, corners[n - 1] ?? c, c) < MEDIC.road);
				this.crowd.answer(
					{
						press: come >= ANSWER.there.press,
						...(police && {
							police: {
								posts: cordon.posts,
								off: (x, z) => Math.min(...cordon.things.map((d) => offStood(d, x, z))),
							},
						}),
						...(come >= ANSWER.there.medics && {
							medics: {
								room: (x, z) =>
									props.roomAt({ x, y: 0.5, z }, MEDIC.room / 2) && !destruction.litter(x, z, 0.3) && !onWay(x, z),
								seen: (at, from) => props.inSight(at, from, true),
							},
						}),
					},
					this.arena.spawns,
					(x, z, r) => props.roomAt({ x, y: 0.9, z }, r),
					(x, z) => props.inSight({ x, y: PRESS.eyes, z }, fight),
				);
			}
			// (Not where what happens is what's been asked for: a film, a trial, a lesson. Nor in one that isn't where it was
			// parked any more: the round before this had that.)
			const { getaway } = this.arena;
			if (getaway && !this.rules.harmlessFire && !left?.things.some((t) => t.prop === getaway.car)) {
				const driver = this.crowd.sitIn();
				// (With a generator of its own, like the crowd's: it never touches the fight's.)
				const nerve = new Rng(this.seed ^ 0x5ca1ab1e);
				if (driver >= 0) this.getaway = new Getaway(getaway, this.props, this.crowd, driver, nerve);
			}
		}
		this.fires = new Fires(this.props);
		this.jets = new Jets(this.props);

		const [s0, s1] = this.arena.spawns.map(lifted) as [Vec3, Vec3];
		const face0 = maths.atan2(s1.x - s0.x, s1.z - s0.z);
		this.fighters = [createFighter(0, defs[0], s0, face0), createFighter(1, defs[1], s1, face0 + Math.PI)];
		for (const f of this.fighters) {
			const body = this.world.createRigidBody(
				RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(f.pos.x, f.pos.y + centreOffset(f.def), f.pos.z),
			);
			// (In a group of their own, so that a thing can be told to ignore fighters: see Props.slice.)
			const collider = this.world.createCollider(
				RAPIER.ColliderDesc.capsule(f.def.halfHeight, f.def.radius).setCollisionGroups(FIGHTER_GROUPS),
				body,
			);
			this.bodies.push(body);
			this.colliders.push(collider);
		}

		this.controller = this.world.createCharacterController(SKIN);
		this.controller.enableAutostep(0.35, 0.2, false);
		this.controller.enableSnapToGround(SNAP);
		this.controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
		this.controller.setMinSlopeSlideAngle((55 * Math.PI) / 180);
		this.controller.setApplyImpulsesToDynamicBodies(true);
	}

	/** What an earlier round left lying is put down where it lay, and comes to rest there before there's anybody about. */
	private comeToRest(destruction: Destruction, props: Props): void {
		for (let t = 0; t < WRECK.settles; t++) {
			this.world.step();
			if (t % 6 === 5 && destruction.atRest(WRECK.still) && props.atRest(WRECK.still)) break;
		}
		destruction.rest();
		props.rest();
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
			onto: (p, x, z, max) => this.ontoAlong(p, x, z, max),
			line: (p, dir, max) => this.clearAlong(p, dir, max),
			fires: this.rules.harmlessFire ? undefined : this.fires,
			headroom: (f, max) => this.headroom(f, max),
			freeWay: (f, x, z, max) => this.freeWay(f, x, z, max),
			placed: (f) => {
				const at = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
				this.colliders[f.index]?.setTranslation(at);
				this.bodies[f.index]?.setNextKinematicTranslation(at);
			},
			stairs: (f) => this.downStairs(f),
			slope: (x, y, z) => this.slopeAt(x, y, z)?.y ?? null,
			arenaHalf: this.arena.halfSize,
			wallTop: this.wallTop,
			freeSuper: this.rules.freeSuper,
			damageScale: this.rules.damageScale,
			noKoBefore: this.rules.noKoBefore,
			sentOff: this.rules.sentOff,
			world: destruction
				? {
						smash: (p, d, s, by) => this.smashAt(p, d, s, by, by),
						blast: (p, r, power, by) => this.stompBlast(p, r, power, by),
						pickUp: (f, opp) => this.pickUp(f, opp),
						throwAt: (f, opp) => this.throwAt(f, opp),
						putDown: (f) => this.putDown(f),
						puntable: (f, opp) => this.puntable(f, opp),
						punt: (f, opp, prop) => this.punt(f, opp, prop),
					}
				: undefined,
		};

		const told = this.events.length;
		for (const f of fighters) {
			f.prevPos.x = f.pos.x;
			f.prevPos.y = f.pos.y;
			f.prevPos.z = f.pos.z;
			f.prevFacing = f.facing;
		}
		const hpBefore = fighters.map((f) => f.hp);
		// Fighters in hit-stop are frozen this tick, but still read their buttons.
		const frozen = fighters.map((f) => {
			const isFrozen = f.hitStop > 0;
			if (isFrozen) f.hitStop--;
			return isFrozen;
		});
		for (const f of fighters) readInput(f, inputs[f.index]);
		if (!frozen[0] && !frozen[1]) breakOut(fighters, ctx);
		for (const f of fighters) {
			if (frozen[f.index]) continue;
			const other = fighters[1 - f.index] as FighterState;
			decide(f, other, inputs[f.index], ctx);
			decideGrab(f, other, ctx);
		}
		const want = fighters.map((f) => {
			if (frozen[f.index]) return { x: 0, y: 0, z: 0 };
			this.boreThrough(f, ctx);
			this.tearThrough(f, ctx);
			if (this.jets.push(f)) ctx.events.push({ type: "jet", tick: ctx.tick, who: f.index, point: { ...f.pos } });
			const input = inputs[f.index];
			const other = fighters[1 - f.index] as FighterState;
			const move = hauledIn(f, other) ?? actGrab(f, other, input) ?? act(f, input);
			const off = this.offPosts(f);
			const aside = this.jets.aside[f.index];
			// (Up on the car that's fleeing, they go along with it.)
			const on = (f.grounded && this.getaway?.carries(f.pos)) || { x: 0, z: 0 };
			return {
				x: move.x + (off?.x ?? 0) + aside.x + on.x * DT,
				y: move.y,
				z: move.z + (off?.z ?? 0) + aside.z + on.z * DT,
			};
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
				// (On a wall they turn to face it as they run up it: see wallRunning. Having turned for that
				// this tick, they don't turn again for the opponent if the wall has just run out.)
				const wasOnWall = f.wallRun !== null;
				// (Come to the top of the world's own wall, that's all there is of it to run up.)
				if (m.over) f.wallTicks = MOBILITY.wallRun.max;
				f.wallRun = this.wallFor(f, m.hits, inputs[i]);
				this.hitBuildings(f, m, flying, ctx);
				landFromFall(f, wasGrounded, fallSpeed, ctx);
				landThrow(f, ctx);
				landStomp(f, other, ctx);
				landPounce(f);
				afterMove(f, ctx, inputs[i]);
				if (tracksOpponent(f) && !(wasOnWall && f.action.kind === "free")) {
					const shade = this.minds(f, other);
					const away = this.rules.atEase && other.koed ? inputs[i] : null;
					if (away && maths.hypot(away.moveX, away.moveZ) > 0.1)
						faceToward(f, { x: f.pos.x + away.moveX, y: f.pos.y, z: f.pos.z + away.moveZ });
					else if (!away) faceToward(f, shade ?? other.pos);
				}
			}
			if (f.pos.y < FALL_LIMIT) this.respawn(f);
			const body = this.bodies[i] as InstanceType<typeof RAPIER.RigidBody>;
			body.setNextKinematicTranslation({ x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z });
		}

		this.openings.look(fighters);
		resolveHits(fighters, ctx);
		this.strikeProps();
		this.strikeWalls(ctx);
		this.strikeArenaWalls(ctx);
		resolveGrabs(fighters, ctx);
		resolvePounce(fighters, ctx);
		resolveTear(fighters, ctx);
		this.shockwaves(ctx);
		this.faultLines(ctx);
		resolveLash(fighters, ctx);
		for (const f of fighters) {
			// (Put down on a flight of stairs, there's no lying there.)
			if (f.action.kind === "knockdown" && f.grounded) tumbleOn(f, ctx);
			if (frozen[f.index]) continue;
			ageBuffers(f);
			endTick(f, ctx);
		}
		// The super meter: filled by damage dealt and by damage taken.
		for (const f of fighters) {
			const lost = (hpBefore[f.index] as number) - f.hp;
			if (lost <= 0) continue;
			// (By what the blows were worth, not by what a long fight's rules let through.)
			const share = lost / f.def.maxHp / (this.rules.damageScale || 1);
			const other = fighters[1 - f.index] as FighterState;
			f.super = Math.min(1, f.super + share * SUPER.taken);
			other.super = Math.min(1, other.super + share * SUPER.dealt);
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

		this.holdProps(ctx);
		this.drives(ctx);
		this.missiles(ctx);
		this.shrapnelHits(ctx);
		this.explosions(ctx);
		this.burn(ctx);
		this.collapses(ctx);
		this.comesOff();
		this.dropped(ctx);
		this.knockAside();
		this.props?.returnPeople();
		this.offFighters();
		this.props?.beforeStep();
		this.world.step();
		destruction?.afterStep();
		this.props?.afterStep();
		this.propsMeet();
		this.settleHalves();
		this.stepCrowd();
		this.shadesCome(ctx);
		this.openings.mark(this.events, told);
		this.inputLog.push([inputs[0], inputs[1]]);
		this.tick++;
	}

	/**
	 * Someone knocked out gets up again: the fight stays lost, but they're on
	 * their feet after it. Only a movie's script asks for this, after the end.
	 */
	revive(who: 0 | 1): void {
		const f = this.fighters[who];
		if (!f.koed) return;
		f.koed = false;
		f.hp = Math.max(1, f.hp);
		f.vel.x = 0;
		f.vel.z = 0;
		setAction(f, "getup", GETUP);
	}

	/**
	 * Somebody throws this blow from where they stand, whatever string it's the last of, at nobody: only the select
	 * screen asks for it, to be looked at (see src/choosing.ts).
	 */
	show(who: 0 | 1, move: MoveId): void {
		const { technique } = MOVES[move];
		setAction(this.fighters[who], "attack", totalFrames(MOVES[move]), move);
		this.events.push({ type: "attack", tick: this.tick, who, move, technique });
	}

	/**
	 * A fighter who ran into building chunks this tick: flying fast into one
	 * breaks through (keeping some speed) and, if they were sent flying,
	 * hurts; slamming into one a little slower just hurts.
	 */
	private hitBuildings(f: FighterState, m: Collided, vel: Vec3, ctx: CombatContext): void {
		const hits = m.hits;
		const rocket = f.action.kind === "launched" && f.action.rocket === true;
		if (hits.length === 0) {
			// A super hurl stopped dead by something that isn't on record: that's the end of it all the same.
			const asked = maths.hypot(m.asked.x, m.asked.z);
			if (rocket && f.action.frame >= SUPER_HURL.ramp && maths.hypot(m.moved.x, m.moved.z) < asked * 0.3) {
				const dir = { x: f.action.dirX ?? 0, z: f.action.dirZ ?? 0 };
				const r = f.def.radius;
				const point = { x: f.pos.x + dir.x * r, y: f.pos.y + centreOffset(f.def), z: f.pos.z + dir.z * r };
				this.hitWall(f, { point, normal: { x: -dir.x, y: 0, z: -dir.z }, wall: true }, 0, ctx);
			}
			return;
		}
		// The hardest hit: speed straight into the face of what was hit.
		let best: ChunkHit | null = null;
		let into = 0;
		for (const h of hits) {
			const s = -(vel.x * h.normal.x + vel.y * h.normal.y + vel.z * h.normal.z);
			// (A floor is ground to land on, like the street: only coming down on it very hard is a hit at all.)
			if (h.floor && s < SMASH.floorSpeed) continue;
			if (s > into) {
				into = s;
				best = h;
			}
		}
		if (!best) return;
		if (best.wall) {
			this.hitWall(f, best, into, ctx);
			return;
		}
		// Flying, or skidding along the floor after a hard knock.
		const skidding = (f.action.kind === "knockdown" || f.action.kind === "ko") && maths.hypot(vel.x, vel.z) > 1;
		const thrown = f.action.kind === "launched" || skidding;
		const flying = thrown || f.action.kind === "pounce" || (f.action.kind === "stomp" && f.action.plunging);
		let broke = 0;
		let cracked = false;
		// One slam per flight: a car shoved along by the body doesn't get hit again and again.
		const fresh = !f.action.slammed;
		if (best.prop !== undefined) {
			// A prop: dented or snapped and shoved by the body's momentum; the body stops.
			if (flying && fresh && into >= SMASH.slamSpeed && this.slamProp(best.prop, best.point, vel, into, f)) {
				// It gave way (a post snapped, a crate burst): on through it, a little slower, like a wall.
				f.vel.x = vel.x * SMASH.throughKeeps;
				f.vel.y = vel.y * SMASH.throughKeeps;
				f.vel.z = vel.z * SMASH.throughKeeps;
			}
		} else if (flying && into >= SMASH.breakSpeed) {
			broke = this.smashAt(best.point, vel, into, movedBy(f), f.index);
			cracked = this.destruction?.cracks === true;
		}
		if (broke > 0) {
			// Through the wall: carry on, a little slower. (Through a floor: a good deal slower.)
			const keeps = best.floor ? SMASH.floorKeeps : SMASH.throughKeeps;
			f.vel.x = vel.x * keeps;
			f.vel.y = vel.y * keeps;
			f.vel.z = vel.z * keeps;
			f.grounded = false;
			plungeThrough(f.action);
		}
		if (thrown && fresh && into >= SMASH.slamSpeed && !f.koed) {
			f.action.slammed = true;
			const k = Math.min(1, (into - SMASH.slamSpeed) / (SMASH.fullSpeed - SMASH.slamSpeed));
			if (broke === 0) this.flatten(f, best, k);
			const damage = hurt(f, units(SMASH.slamDamage[0] + (SMASH.slamDamage[1] - SMASH.slamDamage[0]) * k), ctx);
			if (f.hp <= 0) {
				f.koed = true;
				ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: (1 - f.index) as 0 | 1 });
			}
			ctx.events.push({
				type: "hit",
				tick: ctx.tick,
				attacker: (1 - f.index) as 0 | 1,
				victim: f.index,
				by: sentBy(f),
				move: "wallSlam",
				damage,
				counter: false,
				launch: true,
				combo: f.comboHits,
				comboDamage: f.comboDamage,
				point: { ...best.point },
				strength: Math.min(1, 0.3 + k),
			});
			// One that held sends them back, a car's side too; or a building's wall leaves them as dazed as any other.
			// (Into a live junction box, it's that which has them now: see `shock`.)
			if (broke > 0 || this.inTheBox === f.index) return;
			if (!this.backOff(f, best.point, ctx) && best.prop === undefined) this.daze(f, k, ctx);
		}
		// (One that cracked has said so: see `smashAt`.)
		if (broke === 0 && !cracked && thrown && into >= SMASH.slamSpeed && best.prop === undefined) {
			const strength = Math.min(1, into / SMASH.fullSpeed);
			ctx.events.push({
				type: "smash",
				tick: ctx.tick,
				point: { ...best.point },
				strength,
				chunks: 0,
				made: this.destruction?.madeAt(best.point) ?? "concrete",
				glass: false,
				by: sentBy(f),
				through: f.index,
			});
		}
	}

	/**
	 * A body flung into one of the arena's own walls (or blocks), which never
	 * break: it hurts by the speed, cracks the wall, and leaves them dazed. A
	 * super hurl ends here, with its heaviest blow.
	 */
	private hitWall(f: FighterState, hit: ChunkHit, into: number, ctx: CombatContext): void {
		const a = f.action;
		const other = this.fighters[1 - f.index] as FighterState;
		if (a.kind === "launched" && a.rocket) {
			a.rocket = false;
			a.slammed = true;
			f.vel.x = 0;
			f.vel.y = 0;
			f.vel.z = 0;
			rocketHit(f, SUPER_HURL.damage.end * other.def.power, { ...hit.point }, 1, ctx);
			f.hitStop = SUPER_HURL.hitStop;
			this.flatten(f, hit, 1);
			ctx.events.push({
				type: "wallCrack",
				tick: ctx.tick,
				point: { ...hit.point },
				normal: { ...hit.normal },
				strength: 1,
			});
			this.daze(f, 1, ctx);
			return;
		}
		const skidding = (a.kind === "knockdown" || a.kind === "ko") && maths.hypot(f.vel.x, f.vel.z) > 1;
		// (Only a wall's face: coming down on top of a block is a landing.)
		if (Math.abs(hit.normal.y) > 0.5 || into < SMASH.slamSpeed || a.slammed) return;
		if (a.kind !== "launched" && !skidding) return;
		a.slammed = true;
		const k = Math.min(1, (into - SMASH.slamSpeed) / (SMASH.fullSpeed - SMASH.slamSpeed));
		this.flatten(f, hit, k);
		ctx.events.push({
			type: "wallCrack",
			tick: ctx.tick,
			point: { ...hit.point },
			normal: { ...hit.normal },
			strength: 0.35 + 0.65 * k,
		});
		if (f.koed) return;
		const damage = hurt(f, units(SMASH.slamDamage[0] + (SMASH.slamDamage[1] - SMASH.slamDamage[0]) * k), ctx);
		if (f.hp <= 0) {
			f.koed = true;
			ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: other.index });
		}
		ctx.events.push({
			type: "hit",
			tick: ctx.tick,
			attacker: other.index,
			victim: f.index,
			by: sentBy(f),
			move: "wallSlam",
			damage,
			counter: false,
			launch: true,
			combo: f.comboHits,
			comboDamage: f.comboDamage,
			point: { ...hit.point },
			strength: Math.min(1, 0.3 + k),
		});
		if (!this.backOff(f, hit.point, ctx)) this.daze(f, k, ctx);
	}

	/**
	 * Flung into something upright that held, this hard (0..1): noted for the views, who draw them flat against it.
	 * Not over what's lower than they are (the bonnet of a car, a bench, what's left of a wall): there has to be
	 * something there at chest height for their back to be on.
	 */
	private flatten(f: FighterState, hit: ChunkHit, hard: number): void {
		const { x, y, z } = hit.normal;
		const l = maths.hypot(x, z);
		if (f.action.kind !== "launched" || Math.abs(y) > 0.5 || l === 0) return;
		// (`solidAlong` looks along a line a metre up from where it's asked from.)
		const chest = { x: f.pos.x, y: f.pos.y + 1.35 * bodyScale(f.def) - 1, z: f.pos.z };
		const reach = f.def.radius + 0.15;
		if (this.solidAlong(chest, -x / l, -z / l, reach) >= reach) return;
		f.action.wall = { x: x / l, z: z / l, hard };
	}

	/**
	 * Flat against something that held, and not far from whoever sent them there: back off it to them, once a combo
	 * (see WALL_BACK). Not out of a throw, whose landing is still to come.
	 */
	private backOff(f: FighterState, point: Readonly<Vec3>, ctx: CombatContext): boolean {
		const { wall, landDamage, rocketProps } = f.action;
		const other = this.fighters[1 - f.index] as FighterState;
		if (!wall || f.walled || f.koed || other.koed || landDamage !== undefined || rocketProps !== undefined)
			return false;
		const w = WALL_BACK;
		let x = other.pos.x - f.pos.x;
		let z = other.pos.z - f.pos.z;
		const far = maths.hypot(x, z);
		const down = f.pos.y - f.stoodAt;
		if (sentBy(f) !== other.index || far > w.near || Math.abs(other.pos.y - f.stoodAt) > w.level) return false;
		// Toward them, but clear of the wall whatever it's an angle to.
		const straight = far > 1e-3 ? (x * wall.x + z * wall.z) / far : 1;
		const more = Math.max(0, w.out - straight) * far;
		x += wall.x * more;
		z += wall.z * more;
		const l = maths.hypot(x, z) || 1;
		const g = f.def.gravity;
		const falls = (w.lift + Math.sqrt(maths.pow(w.lift, 2) + 2 * g * Math.max(0, down))) / g;
		const speed = Math.min(w.speed[1], Math.max(w.speed[0], (far - w.to) / falls));
		setAction(f, "launched");
		f.action.wall = wall;
		f.action.slammed = true;
		f.action.offWall = true;
		f.vel.x = (x / l) * speed;
		f.vel.y = w.lift;
		f.vel.z = (z / l) * speed;
		f.grounded = false;
		f.hitStop = w.freeze;
		f.walled = true;
		f.wallRest = ctx.tick + WALL_HIT.rest;
		ctx.events.push({ type: "offWall", tick: ctx.tick, who: f.index, point: { ...point }, after: w.freeze });
		return true;
	}

	/** A wall that held leaves them dazed (by how hard they hit it, 0..1): they stand stunned once they're up. */
	private daze(f: FighterState, k: number, ctx: CombatContext): void {
		if (f.koed || ctx.tick < f.wallRest || k < WALL_HIT.from) return;
		f.dazed = Math.round(range(WALL_HIT.stun, k));
		f.wallRest = ctx.tick + WALL_HIT.rest;
		ctx.events.push({ type: "dazed", tick: ctx.tick, who: f.index, frames: f.dazed });
	}

	/**
	 * A super hurl in flight: nothing between the one thrown and the far wall
	 * stops them. Building walls ahead are smashed open, props knocked out of
	 * the way (and wrecked), each costing them a little more.
	 */
	private boreThrough(f: FighterState, ctx: CombatContext): void {
		const a = f.action;
		if (a.kind !== "launched" || !a.rocket) return;
		if (a.frame === 0) this.bored.clear();
		if (f.koed || a.frame > SUPER_HURL.maxFrames) {
			// Out cold on the way (or going nowhere): the rest is an ordinary fall.
			a.rocket = false;
			f.vel.x *= 0.4;
			f.vel.z *= 0.4;
			return;
		}
		const dir = { x: a.dirX ?? 0, y: 0, z: a.dirZ ?? 0 };
		const mid = f.pos.y + centreOffset(f.def);
		const power = (this.fighters[1 - f.index] as FighterState).def.power;
		// Walls: a hole where they are, and one ahead, so the way is open before they get there.
		// (What costs them is a building's outside walls, as ever: the walls between its rooms just go.)
		let broke = 0;
		for (const ahead of [0, SUPER_HURL.ahead]) {
			const point = { x: f.pos.x + dir.x * ahead, y: mid, z: f.pos.z + dir.z * ahead };
			if (this.smashAt(point, dir, SUPER_HURL.speed, sentBy(f), f.index) > 0) broke += this.destruction?.outer ?? 0;
		}
		if (broke > 0) {
			// One wall, however many frames it takes to get through all of it.
			if (a.brokeAt === undefined || a.frame - a.brokeAt > SUPER_HURL.wallGap) {
				rocketHit(f, SUPER_HURL.damage.wall * power, { x: f.pos.x, y: mid, z: f.pos.z }, 0.7, ctx);
			}
			a.brokeAt = a.frame;
		}
		const props = this.props;
		if (!props) return;
		const fling = SUPER_HURL.fling;
		for (let i = 0; i < props.count; i++) {
			if (this.bored.has(i) || !props.present(i) || props.personOf(i) >= 0 || props.heldBy(i) >= 0) continue;
			const p = props.position(i);
			const half = props.half(i);
			const reach = Math.max(half.x, half.z);
			const along = (p.x - f.pos.x) * dir.x + (p.z - f.pos.z) * dir.z;
			if (along < -reach || along > SUPER_HURL.ahead + reach) continue;
			const off = (p.x - f.pos.x) * dir.z - (p.z - f.pos.z) * dir.x;
			if (Math.abs(off) > SUPER_HURL.bore + Math.min(half.x, half.z)) continue;
			if (Math.abs(p.y - mid) > SUPER_HURL.bore + half.y) continue;
			this.bored.add(i);
			// Off to whichever side it's already on (dead centre: one side for odd, the other for even).
			const side = Math.abs(off) > 0.05 ? Math.sign(off) : i % 2 === 0 ? 1 : -1;
			const mass = props.mass(i);
			const impulse = {
				x: (dir.x * fling.along + dir.z * side * fling.side) * mass,
				y: fling.up * mass,
				z: (dir.z * fling.along - dir.x * side * fling.side) * mass,
			};
			const hit = props.hit(i, p, impulse, props.health(i));
			this.propWasHit(i, p, 1, hit, sentBy(f));
			const counted = a.rocketProps ?? 0;
			if (counted < SUPER_HURL.damage.maxProps) {
				a.rocketProps = counted + 1;
				rocketHit(f, SUPER_HURL.damage.prop * power, { x: p.x, y: mid, z: p.z }, 0.45, ctx);
			}
			if (f.koed) return;
		}
	}

	/**
	 * Tearing through (see TEAR): whatever is in the dash's way is broken as
	 * they come to it. A building's wall gets a hole the size of them, and the
	 * pieces go on ahead (dangerous to the opponent for a moment: see
	 * `shrapnelHits`). A car or a van is cut in two. Posts snap. Anything
	 * loose is sent flying, as dangerous as if it had been thrown.
	 */
	private tearThrough(f: FighterState, ctx: CombatContext): void {
		if (!tearing(f)) return;
		const a = f.action;
		if (a.frame === TEAR.startup) this.torn[f.index]?.clear();
		const dir = { x: a.dirX ?? 0, y: 0, z: a.dirZ ?? 0 };
		const mid = f.pos.y + centreOffset(f.def);
		// Walls: a hole where they are, and one ahead, so the way is open before they get there.
		for (const ahead of [0, TEAR.ahead]) {
			const point = { x: f.pos.x + dir.x * ahead, y: mid, z: f.pos.z + dir.z * ahead };
			if (this.smashAt(point, dir, TEAR.speed, f.index, f.index, TEAR.hole) === 0 || !this.destruction) continue;
			for (const chunk of this.destruction.loosened) {
				// (What was on the outside of it falls as what it is: `dropped`.)
				if (this.destruction.def(chunk).outside) continue;
				this.shrapnel.push({ chunk, by: f.index, until: ctx.tick + TEAR.frames + TEAR.debris.frames });
			}
		}
		const props = this.props;
		const torn = this.torn[f.index];
		if (!props || !torn) return;
		const fling = TEAR.fling;
		for (let i = 0; i < props.count; i++) {
			if (torn.has(i) || !props.present(i) || props.personOf(i) >= 0 || props.heldBy(i) >= 0) continue;
			const p = props.position(i);
			const half = props.half(i);
			const reach = Math.max(half.x, half.z);
			const along = (p.x - f.pos.x) * dir.x + (p.z - f.pos.z) * dir.z;
			if (along < -reach || along > TEAR.ahead + reach) continue;
			const off = (p.x - f.pos.x) * dir.z - (p.z - f.pos.z) * dir.x;
			if (Math.abs(off) > f.def.radius + reach) continue;
			if (Math.abs(p.y - mid) > centreOffset(f.def) + half.y) continue;
			torn.add(i);
			// Off to whichever side it's already on (dead centre: one side for odd, the other for even).
			const side = Math.abs(off) > 0.05 ? Math.sign(off) : i % 2 === 0 ? 1 : -1;
			const spec = PROP_SPECS[props.kind(i)];
			if (spec.breaks === "wreck") {
				// A car, a van: cut in two along the line they went through it on, each part to its own side.
				const other = props.slice(i, f.pos, dir.x, dir.z);
				if (other >= 0) {
					torn.add(other);
					this.events.push({
						type: "propSliced",
						tick: this.tick,
						prop: i,
						by: f.index,
						point: { ...p },
						dirX: dir.x,
						dirZ: dir.z,
					});
					this.propWasHit(i, p, 1, { broke: true, damage: 0 }, f.index);
				} else if (props.sliced(i) && props.distanceTo(i, { x: f.pos.x, y: mid, z: f.pos.z }) < f.def.radius + 0.5) {
					// What's left of one, torn through again: shoved out of the way.
					const shove = CUT.shove;
					props.part(i, {
						x: dir.x * shove.along + dir.z * side * shove.side,
						y: shove.up,
						z: dir.z * shove.along - dir.x * side * shove.side,
					});
				}
			} else if (spec.anchored || props.broken(i)) {
				// A post or a hydrant: snapped off and knocked aside.
				const mass = props.mass(i);
				const impulse = {
					x: (dir.x * fling.along + dir.z * side * fling.side) * mass,
					y: fling.up * mass,
					z: (dir.z * fling.along - dir.x * side * fling.side) * mass,
				};
				this.propWasHit(i, p, 1, props.hit(i, p, impulse, props.health(i)), f.index);
			} else {
				// Anything loose: sent flying ahead and aside, and as dangerous as if it had been thrown.
				props.release(
					i,
					{
						x: dir.x * fling.along + dir.z * side * fling.side,
						y: fling.up,
						z: dir.z * fling.along - dir.x * side * fling.side,
					},
					f.index,
					this.tick,
					true,
				);
				this.events.push({ type: "propThrow", tick: this.tick, who: f.index, prop: i });
			}
		}
	}

	/**
	 * Thunderclaps (see CLAP). A clap whose hands have just met sends its
	 * shockwave off; and every wave on its way moves on a tick, having its say
	 * over whatever its front crosses: walls, rubble and furniture, the
	 * opponent, the street's props, the crowd, and the boundary wall at the end.
	 */
	private shockwaves(ctx: CombatContext): void {
		for (const f of this.fighters) {
			const wave = letClap(f, this.fighters[1 - f.index] as FighterState, ctx);
			if (!wave) continue;
			if (wave.dirY < 0) this.comesDown(wave);
			this.waves.push(wave);
		}
		for (let n = this.waves.length - 1; n >= 0; n--) {
			const w = this.waves[n] as Wave;
			const front = this.front;
			front.x = w.x;
			front.y = w.y;
			front.z = w.z;
			front.dirX = w.dirX;
			front.dirY = w.dirY;
			front.dirZ = w.dirZ;
			front.from = w.at;
			front.to = Math.min(w.reach, w.at + CLAP.speed * DT);
			front.mouth = CLAP.mouth;
			front.spread = CLAP.spread;
			front.up = w.up;
			front.down = w.down;
			w.at = front.to;
			this.waveOn(w, front, ctx);
			if (w.lands && w.at >= w.lands.at) {
				const strength = (0.35 + 0.65 * w.power) * waveLeft(w.lands.at, w.reach, CLAP.edge);
				const { dirX, dirZ } = w;
				this.events.push({ type: "clapLands", tick: this.tick, who: w.by, point: w.lands.point, dirX, dirZ, strength });
				w.lands = null;
			}
			if (w.at >= w.reach) this.waves.splice(n, 1);
		}
	}

	/**
	 * One aimed down: where its line comes to the ground, or the floor or the roof in its way, if it gets that far. And it
	 * goes no lower than what's under it there: a floor keeps it from whoever and whatever is below.
	 */
	private comesDown(w: Wave): void {
		const level = levelOf(w);
		const way = { x: w.dirX * level, y: w.dirY, z: w.dirZ * level };
		const hit = this.world.castRayAndGetNormal(
			new RAPIER.Ray({ x: w.x, y: w.y, z: w.z }, way),
			w.reach,
			true,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => this.ground(c.handle),
		);
		const out = hit?.timeOfImpact ?? w.reach;
		const point = { x: w.x + way.x * out, y: w.y + way.y * out, z: w.z + way.z * out };
		// (Up against a wall, it's what's at the foot of that.)
		const under = hit && hit.normal.y > 0.7 ? point.y : (this.groundAt(point.x, point.y, point.z, 0.05, 60)?.y ?? 0);
		w.down = w.y - under + 0.4;
		if (hit && hit.normal.y > 0.7) w.lands = { at: out, point };
	}

	/** What a shockwave does to everything in the band its front crossed this tick. */
	private waveOn(w: Wave, front: Readonly<Front>, ctx: CombatContext): void {
		const by = this.fighters[w.by] as FighterState;
		const foe = this.fighters[1 - w.by] as FighterState;
		const p = w.power;
		const out = (front.from + front.to) / 2;
		const left = waveLeft(out, w.reach, CLAP.edge);
		// Buildings first: what it breaks open, it carries on through.
		const d = this.destruction;
		if (d) {
			const W = CLAP.walls;
			const budget = Math.round(range(W.most, p)) - w.broke;
			const broke = d.wave(front, range(W.reach, p), budget, range(W.speed, p) * left, range(W.up, p) * left, this.rng);
			w.broke += broke;
			this.sentFlying(d, w.by);
			if (broke > 0) {
				const along = out * levelOf(w);
				const point = { x: w.x + w.dirX * along, y: w.y + w.dirY * out, z: w.z + w.dirZ * along };
				const strength = 0.4 + 0.6 * p * left;
				const of = (d as Destruction).went();
				this.events.push({ type: "smash", tick: this.tick, point, strength, chunks: broke, ...of, by: w.by });
			} else this.sayOff(w.by);
		}
		// The opponent, once: as the front gets to them (not someone who steps into its path behind it).
		const mid = { x: foe.pos.x, y: foe.pos.y + centreOffset(foe.def), z: foe.pos.z };
		if (!w.met && outTo(w, mid.x, mid.y, mid.z) < front.to + foe.def.radius) {
			w.met = true;
			const band = { ...front, from: Math.max(0, front.from - CLAP.catch), to: front.to + foe.def.radius };
			const at = inFront(band, mid.x, mid.y, mid.z, foe.def.radius);
			// (A wall it couldn't break stands between them: it stops there.)
			const walled = at >= 0 && d !== null && d.between({ x: w.x, y: w.y, z: w.z }, mid);
			if (at >= 0 && !walled && clapHits(by, foe, w, at, ctx) && foe.holding >= 0) this.putDown(foe, w.by);
		}
		const props = this.props;
		if (props) {
			const P = CLAP.props;
			for (let i = 0; i < props.count; i++) {
				if (!props.present(i) || props.personOf(i) >= 0 || props.heldBy(i) >= 0) continue;
				const at = props.position(i);
				const half = props.half(i);
				// (By the part of it nearest the wave's height: a lamp post is caught by its foot.)
				const y = Math.max(at.y - half.y, Math.min(at.y + half.y, w.y));
				if (inFront(front, at.x, y, at.z, Math.max(half.x, half.z)) < 0) continue;
				const rx = at.x - w.x;
				const rz = at.z - w.z;
				const flat = maths.hypot(rx, rz) || 1;
				// (A car is shoved; a crate flies.)
				const heft = Math.max(P.least, Math.min(1, P.heavy / props.mass(i)));
				const vel = {
					x: (rx / flat) * range(P.fling, p) * left * heft,
					y: range(P.up, p) * left * heft,
					z: (rz / flat) * range(P.fling, p) * left * heft,
				};
				const spec = PROP_SPECS[props.kind(i)];
				const strength = Math.min(1, 0.3 + 0.7 * p * left);
				if (spec.breaks === "wreck" || spec.anchored || spec.explodes || props.broken(i)) {
					// A car, a post, a drum: hit by it (dented, snapped, set alight) and pushed.
					const m = props.mass(i);
					const hit = props.hit(
						i,
						{ x: at.x - (rx / flat) * 0.3, y: at.y - 0.2, z: at.z - (rz / flat) * 0.3 },
						{ x: vel.x * m, y: vel.y * m, z: vel.z * m },
						units(range(P.damage, p)) * left * by.def.power,
					);
					this.propWasHit(i, at, strength, hit, w.by);
				} else {
					// Anything loose: thrown ahead of it, and as dangerous as if it had been thrown by hand.
					props.release(i, vel, w.by, this.tick, true);
					this.propWasHit(i, at, strength, { damage: 0, broke: false }, w.by);
				}
			}
		}
		this.crowd?.blow(front, range(CLAP.crowd, p) * left, w.by);
		// The boundary wall ahead of it holds, as ever: a strong one cracks it.
		if (!w.cracked) {
			// (Aimed down, it's that much lower there; and it may have come to the ground first.)
			const level = levelOf(w);
			const within = front.to * level;
			const strong = (at: number) => p * waveLeft(at / level, w.reach, CLAP.edge);
			const t = this.crackAhead(w, w.y, within, strong, CLAP.cracks, -w.dirY / level);
			if (t < within) w.cracked = true;
		}
	}

	/**
	 * What a front has just broken loose, or swept along, is dangerous for a moment: to the opponent, and to anyone in
	 * the street.
	 */
	private sentFlying(d: Destruction, by: 0 | 1): void {
		if (d.loosened.length === 0 && d.swept.length === 0) return;
		const until = this.tick + TEAR.debris.frames;
		if (d.swept.length > 0) {
			for (let k = this.shrapnel.length - 1; k >= 0; k--) {
				if (d.swept.includes((this.shrapnel[k] as (typeof this.shrapnel)[number]).chunk)) this.shrapnel.splice(k, 1);
			}
		}
		// (What came off the outside of a building goes by rules of its own: see `dropped`.)
		for (const chunk of d.loosened) if (!d.def(chunk).outside) this.shrapnel.push({ chunk, by, until });
		for (const chunk of d.swept) {
			this.shrapnel.push({ chunk, by, until });
			if (this.crowd) this.falling.push({ chunk, until: this.tick + CROWD.debrisFor, by });
		}
		this.noteDebris(by);
	}

	/**
	 * How far ahead of a front the boundary wall is (metres), along the way it's going. Nearer than `within`, the front
	 * has got to it: it holds, as ever, and cracks, `y` metres up (less so much for every metre there: `drop`), if there's
	 * at least so much strength `left` out there.
	 */
	private crackAhead(
		w: Readonly<{ x: number; z: number; dirX: number; dirZ: number }>,
		y: number,
		within: number,
		left: (at: number) => number,
		least: number,
		drop = 0,
	): number {
		if (this.wallBlocks.length === 0) return Number.POSITIVE_INFINITY;
		const half = this.arena.halfSize;
		const far = (o: number, v: number) =>
			v > 1e-6 ? (half - o) / v : v < -1e-6 ? (-half - o) / v : Number.POSITIVE_INFINITY;
		const tx = far(w.x, w.dirX);
		const tz = far(w.z, w.dirZ);
		const t = Math.min(tx, tz);
		if (t >= within) return t;
		const strength = left(t);
		const high = y - drop * t;
		if (strength >= least && high > 0 && high < (this.wallTop ?? 0)) {
			this.events.push({
				type: "wallCrack",
				tick: this.tick,
				point: { x: w.x + w.dirX * t, y: high, z: w.z + w.dirZ * t },
				normal: tx < tz ? { x: -Math.sign(w.dirX), y: 0, z: 0 } : { x: 0, y: 0, z: -Math.sign(w.dirZ) },
				strength,
			});
		}
		return t;
	}

	/**
	 * Fault lines (see FAULT). Fists that have just gone into the ground set
	 * one off; and every one on its way runs on a tick along the ground, as far
	 * as there is any and nothing stands in its way.
	 */
	private faultLines(ctx: CombatContext): void {
		for (const f of this.fighters) {
			const fault = letFault(f, ctx);
			if (fault) this.faults.push(fault);
		}
		for (let n = this.faults.length - 1; n >= 0; n--) {
			const w = this.faults[n] as Fault;
			if (this.runFault(w, ctx)) continue;
			// (Upstairs, the last of the floor it has broken goes once it's done.)
			for (const at of w.floor) this.breakFloor(at, w);
			this.faults.splice(n, 1);
		}
	}

	/** One of them, a tick on, and what it does to everything along the stretch it crossed. False: that was as far as it goes. */
	private runFault(w: Fault, ctx: CombatContext): boolean {
		const by = this.fighters[w.by] as FighterState;
		const foe = this.fighters[1 - w.by] as FighterState;
		const p = w.power;
		const from = w.at;
		const to = Math.min(w.reach, from + w.speed * DT);
		const left = waveLeft(to, w.reach, FAULT.edge);
		const at = { x: w.x + w.dirX * to, y: w.y, z: w.z + w.dirZ * to };
		const strength = (0.35 + 0.65 * p) * left;
		const breaks = (point: Vec3, last: boolean) => {
			const { dirX, dirZ } = w;
			this.events.push({ type: "faultRun", tick: this.tick, who: w.by, point, dirX, dirZ, strength, last });
		};
		// (On some stairs it runs up or down the slope of them: their steps are no wall to it.)
		const d = this.destruction;
		const slope = this.slopeAt(at.x, w.y, at.z);
		// A building's wall in its way: it breaks the foot of it, and that's where it ends.
		const foot = { x: at.x, y: (slope?.y ?? w.y) + FAULT.walls.at, z: at.z };
		if (d?.touching(foot, 0.25, slope?.flight)) {
			const into = { x: w.dirX, y: FAULT.walls.up, z: w.dirZ };
			this.smashAt(foot, into, range(FAULT.walls.speed, p * left), w.by);
			breaks({ x: w.x + w.dirX * from, y: w.y, z: w.z + w.dirZ * from }, true);
			return false;
		}
		// So does the edge of what it's running along, one of the arena's own blocks, and the boundary wall.
		// (Looked for a hand's breadth on as well: there's a hair's breadth between one panel of a floor and the next.)
		const ground =
			(slope && { y: slope.y, floor: true }) ??
			this.groundAt(at.x, w.y, at.z) ??
			this.groundAt(at.x + w.dirX * 0.1 + w.dirZ * 0.05, w.y, at.z + w.dirZ * 0.1 - w.dirX * 0.05);
		const edge = this.crackAhead(w, w.y + FAULT.walls.at, to, () => p * left, FAULT.cracks);
		if (!ground || edge < to) {
			breaks({ x: w.x + w.dirX * from, y: w.y, z: w.z + w.dirZ * from }, true);
			return false;
		}
		w.at = to;
		w.y = at.y = ground.y;
		// Rubble lying in its way hops up off it, and furniture with it.
		const front = this.front;
		Object.assign(front, { x: w.x, y: w.y, z: w.z, dirX: w.dirX, dirY: 0, dirZ: w.dirZ, from, to });
		Object.assign(front, { mouth: FAULT.half, spread: 0, up: 0.9, down: 0.5 });
		if (d) {
			d.wave(front, 0, 0, FAULT.hops.along * left, FAULT.hops.up * left, this.rng);
			this.sentFlying(d, w.by);
		}
		// The opponent, once: as it gets to them, if they're standing on it (not someone who steps onto it after, and not
		// someone it has gone under).
		const rx = foe.pos.x - w.x;
		const rz = foe.pos.z - w.z;
		const along = rx * w.dirX + rz * w.dirZ;
		if (!w.met && along < to) {
			w.met = true;
			const off = Math.abs(rx * w.dirZ - rz * w.dirX);
			// (On some stairs, it's by now that much further up or down than where they are on them.)
			const theirs = slope && this.slopeAt(foe.pos.x, foe.pos.y, foe.pos.z);
			const over = foe.pos.y - (theirs?.flight === slope?.flight ? (theirs?.y ?? w.y) : w.y);
			const on = off < FAULT.half + foe.def.radius && over < FAULT.clears && over > -FAULT.climbs;
			if (on && along > from - FAULT.catch && faultHits(by, foe, w, Math.max(0, along), ctx) && foe.holding >= 0)
				this.putDown(foe, w.by);
		}
		this.faultProps(w, at, left);
		this.crowd?.blow(front, range(FAULT.crowd, p) * left, w.by);
		const last = to >= w.reach;
		if (to >= w.next || last) {
			breaks(at, last);
			w.next += FAULT.step;
			// (Upstairs, what it runs along breaks behind it: under it, it would have nothing left to run on.)
			if (ground.floor && p * left >= FAULT.floors.from && to > FAULT.step * 1.5) {
				w.floor.push(at);
				if (w.floor.length > 2) this.breakFloor(w.floor.shift() as Vec3, w);
			}
		}
		return !last;
	}

	/** The flight of stairs at a point, for what's about that high there, and how high the slope of it is. */
	private slopeAt(x: number, y: number, z: number): { flight: Flight; y: number } | null {
		const d = this.destruction;
		const flight = d?.flightBy(x, y, z, 0);
		const on = flight ? d?.stairsUnder(flight, x, z, 0.02, 0) : null;
		return flight && typeof on === "number" ? { flight, y: on } : null;
	}

	/** What counts as ground: the arena's own, and any of a building that stands. (Not a prop, nor what's come loose.) */
	private ground(handle: number): boolean {
		const chunk = this.destruction?.chunkOf(handle);
		if (chunk !== undefined) return this.destruction?.state(chunk) === INTACT;
		return this.props?.propOf(handle) === undefined;
	}

	/** Something of a floor upstairs gives way under a fault line. */
	private breakFloor(at: Readonly<Vec3>, w: Readonly<Fault>): void {
		const { hole } = FAULT.floors;
		this.smashAt({ x: at.x, y: at.y - 0.05, z: at.z }, { x: 0, y: -1, z: 0 }, SMASH.breakSpeed, w.by, undefined, hole);
	}

	/** The street's props a fault line has got to, each of them once: what's light goes up, a car heaves over it. */
	private faultProps(w: Fault, at: Readonly<Vec3>, left: number): void {
		const props = this.props;
		if (!props) return;
		const P = FAULT.props;
		const p = w.power;
		const tip = { x: at.x, y: at.y + 0.15, z: at.z };
		for (let i = 0; i < props.count; i++) {
			if (!props.present(i) || props.personOf(i) >= 0 || props.heldBy(i) >= 0 || w.shaken.includes(i)) continue;
			if (props.distanceTo(i, tip) > FAULT.half) continue;
			w.shaken.push(i);
			const spec = PROP_SPECS[props.kind(i)];
			const c = props.position(i);
			const strength = Math.min(1, 0.3 + 0.7 * p * left);
			if (spec.breaks !== "wreck" && !spec.anchored && !spec.explodes && !props.broken(i)) {
				const along = range(P.along, p) * left;
				props.release(i, { x: w.dirX * along, y: range(P.up, p) * left, z: w.dirZ * along }, w.by, this.tick, true);
				this.propWasHit(i, c, strength, { damage: 0, broke: false }, w.by);
				continue;
			}
			// (By a point part of the way in from the end it has got to: that end comes up, and it doesn't go over.)
			const m = props.mass(i);
			const push = { x: w.dirX * m, y: m, z: w.dirZ * m };
			const under = { x: c.x + (tip.x - c.x) * 0.35, y: tip.y, z: c.z + (tip.z - c.z) * 0.35 };
			const shove = range(P.shoves, p) * left;
			const impulse = { x: push.x * shove, y: push.y * range(P.heaves, p) * left, z: push.z * shove };
			const by = this.fighters[w.by] as FighterState;
			const hit = props.hit(i, under, impulse, units(range(P.damage, p)) * left * by.def.power);
			this.propWasHit(i, under, strength, hit, w.by);
		}
	}

	/**
	 * The ground at a point, within a step up or down of a height: how high it is there, and whether it's a building's
	 * floor (or roof). Null: there's none, or something stands there. (Not a prop: what runs along the ground goes under it.)
	 */
	private groundAt(
		x: number,
		y: number,
		z: number,
		up: number = FAULT.climbs,
		down = up * 2.5,
	): { y: number; floor: boolean } | null {
		const ray = new RAPIER.Ray({ x, y: y + up, z }, { x: 0, y: -1, z: 0 });
		const hit = this.world.castRay(
			ray,
			down,
			true,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => this.ground(c.handle),
		);
		if (!hit || hit.timeOfImpact <= 0) return null;
		return { y: y + up - hit.timeOfImpact, floor: this.destruction?.chunkOf(hit.collider.handle) !== undefined };
	}

	/**
	 * Nothing rests on a fighter. A prop that comes down on one (a van dropped
	 * as its carrier is hit, a car a blast tumbles onto them) can't be held up
	 * by their head; and with something solid inside the body it moves, the
	 * character controller puts that body through the street to get it out.
	 * So the prop gives way: it's solid to nothing of theirs until they're
	 * clear of it (`settleHalves`), falls past them, and is sent off to its
	 * side, away from them.
	 */
	private offFighters(): void {
		const props = this.props;
		if (!props) return;
		const at = this.probe;
		const side = this.wayOff;
		for (let i = 0; i < props.count; i++) {
			// (Or it has given way already, and come to rest on them: sent into something that stopped it, say.)
			const again = props.parted(i) && props.still(i, ON_FIGHTER.still);
			// (Or it was turned aside, and they've gone in under it since: a van, on its way down onto the two of them.)
			if (!again && !props.gonePast(i) && !props.inTheWay(i)) continue;
			const p = props.position(i);
			const half = props.half(i);
			const reach = maths.hypot(half.x, half.y, half.z);
			let falling = -1;
			let on = false;
			let awayX = 0;
			let awayZ = 0;
			let widest = 0;
			for (const f of this.fighters) {
				const r = f.def.radius;
				const height = 2 * centreOffset(f.def);
				const dx = p.x - f.pos.x;
				const dz = p.z - f.pos.z;
				if (maths.hypot(dx, dz) > reach + r || Math.abs(p.y - f.pos.y - height / 2) > reach + height) continue;
				// (What it falls in the next tick or two counts as there already: it's caught before it's deep.)
				if (falling < 0) falling = Math.max(0, -props.velocity(i).y) * DT * 2;
				at.x = f.pos.x;
				at.z = f.pos.z;
				// Bearing on the top of their head...
				at.y = f.pos.y + height;
				let touching = props.distanceTo(i, at) < r * ON_FIGHTER.crown + ON_FIGHTER.slack + falling;
				// ...or well inside them.
				for (const y of [f.pos.y + r, f.pos.y + height / 2, f.pos.y + height - r]) {
					at.y = y;
					if (props.distanceTo(i, at) < r - ON_FIGHTER.depth) touching = true;
				}
				// ...or coming down on them where they lie: across their legs, say, and nowhere near the middle of them.
				const down = falling > ON_FIGHTER.falling * DT * 2;
				if (!touching && down) touching = this.fromLying(i, f) < ON_FIGHTER.lying + falling;
				if (!touching) continue;
				on = true;
				awayX += dx;
				awayZ += dz;
				widest = Math.max(widest, r);
			}
			if (!on) continue;
			// Off sideways (a car across its width: the short way), to the side further from them; dead over
			// them, the way it's going already (out of the hands of whoever was carrying it: forward).
			if (maths.hypot(awayX, awayZ) < 0.2) {
				const v = props.velocity(i);
				awayX = v.x;
				awayZ = v.z;
			}
			// The first of these ways it has room to go: across it to that side, or to the other, or along it. (The most
			// room, if none has. A van sent into a lamp post was stopped where it was, over the heads of the two of them.)
			const way = this.wayRoom;
			let most = -1;
			let fast = 0;
			for (let n = 0; n < 4 && most < 1; n++) {
				const to = n % 2 === 0 ? 1 : -1;
				const far = props.wayOff(i, awayX * to, awayZ * to, side, n > 1) + widest + CUT.clear;
				const room = this.roomToGo(i, side, far);
				if (room <= most) continue;
				most = room;
				way.x = side.x;
				way.z = side.z;
				fast = far / ON_FIGHTER.within;
			}
			if (!again || most > ON_FIGHTER.room) props.giveWay(i, way.x, way.z, fast, ON_FIGHTER.up);
		}
	}

	/** How much of the way there (0 to 1: `far` metres along the ground) a loose prop can go before something stops it. */
	private roomToGo(i: number, way: Readonly<{ x: number; z: number }>, far: number): number {
		const props = this.props as Props;
		const half = props.half(i);
		const least = props.mass(i) * ON_FIGHTER.stops;
		const hit = this.world.castShape(
			props.position(i),
			props.lay(i),
			{ x: way.x * far, y: 0, z: way.z * far },
			new RAPIER.Cuboid(half.x - CARRY.skin, half.y - CARRY.skin, half.z - CARRY.skin),
			0,
			1,
			false,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => {
				// (A wall, a post, or something about as heavy: anything lighter it takes along.)
				if (this.stopsCarried(c.handle)) return true;
				const other = props.propOf(c.handle);
				return other !== undefined && other !== i && (props.standing(other) || props.mass(other) >= least);
			},
		);
		return hit ? hit.time_of_impact : 1;
	}

	/**
	 * A prop that isn't solid to fighters for now (the parts of a car just cut
	 * in two: whoever cut it is in the middle of it as it parts; something
	 * that came down on one of them: `offFighters`) becomes solid, like
	 * anything else, once both fighters are clear of it.
	 */
	private settleHalves(): void {
		const props = this.props;
		if (!props) return;
		for (let i = 0; i < props.count; i++) {
			if (!props.parted(i)) continue;
			let clear = true;
			for (const f of this.fighters) {
				const r = f.def.radius;
				const top = f.pos.y + 2 * centreOffset(f.def) - r;
				// (Still over their head is not clear of them: solid, it would come down on them again.)
				const p = props.position(i);
				const over = Math.max(top, p.y);
				let gap = Infinity;
				for (const y of [f.pos.y + r, f.pos.y + centreOffset(f.def), top, over]) {
					gap = Math.min(gap, props.distanceTo(i, { x: f.pos.x, y, z: f.pos.z }) - r);
				}
				if (tearing(f) || gap < CUT.clear) clear = false;
				// (Off whoever it was going past, and on its way: it has left them behind.)
				if (props.passing(i) !== f.index || gap <= 0 || props.waiting(i)) continue;
				const v = props.velocity(i);
				if ((p.x - f.pos.x) * v.x + (p.z - f.pos.z) * v.z > 0) props.leaveBehind(i);
			}
			if (clear) props.solidify(i);
		}
	}

	/** How far a prop is from someone lying down: from the line they lie along, head to foot (on their feet: Infinity). */
	private fromLying(i: number, f: Readonly<FighterState>): number {
		const k = f.action.kind;
		if (k !== "knockdown" && k !== "ko" && k !== "getup") return Infinity;
		const props = this.props as Props;
		const scale = bodyScale(f.def);
		const at = this.probe;
		at.y = f.pos.y + LYING_AT * scale;
		let least = Infinity;
		// (Every third of a metre or so: nothing heavy enough to matter is narrower.)
		for (let n = -3; n <= 3; n++) {
			const along = (n / 3) * BODY_HALF_LENGTH * scale;
			at.x = f.pos.x + maths.sin(f.facing) * along;
			at.z = f.pos.z + maths.cos(f.facing) * along;
			least = Math.min(least, props.distanceTo(i, at));
		}
		return least;
	}

	/**
	 * Pieces of wall a tear-through broke loose: for a moment after, one that
	 * hits the opponent while it's still moving fast hurts them (a few from
	 * any one dash, at most). A guard facing it takes a share; a dodge, nothing.
	 */
	private shrapnelHits(ctx: CombatContext): void {
		const d = this.destruction;
		if (!d || this.shrapnel.length === 0) return;
		for (let n = this.shrapnel.length - 1; n >= 0; n--) {
			const s = this.shrapnel[n] as (typeof this.shrapnel)[number];
			if (ctx.tick > s.until || d.state(s.chunk) !== LOOSE) {
				this.shrapnel.splice(n, 1);
				continue;
			}
			const victim = this.fighters[1 - s.by] as FighterState;
			const o = s.chunk * 7;
			const x = d.now[o] as number;
			const y = d.now[o + 1] as number;
			const z = d.now[o + 2] as number;
			const vx = (x - (d.before[o] as number)) / DT;
			const vy = (y - (d.before[o + 1] as number)) / DT;
			const vz = (z - (d.before[o + 2] as number)) / DT;
			const speed = maths.hypot(vx, vy, vz);
			// (Spent: lying about, or as good as.)
			if (speed < TEAR.debris.speed) {
				if (ctx.tick > s.until - TEAR.debris.frames + 20) this.shrapnel.splice(n, 1);
				continue;
			}
			if (outOfTheWay(victim) || tearing(victim)) continue;
			const top = victim.pos.y + 2 * centreOffset(victim.def) - victim.def.radius;
			const at = Math.max(victim.pos.y + victim.def.radius, Math.min(top, y));
			if (maths.hypot(x - victim.pos.x, y - at, z - victim.pos.z) > victim.def.radius + TEAR.debris.reach) continue;
			this.shrapnel.splice(n, 1);
			const count = this.struckByDebris[s.by] ?? { tick: -1000, hits: 0 };
			// (Counted afresh for each dash.)
			if (ctx.tick - count.tick > TEAR.frames + TEAR.debris.frames) count.hits = 0;
			if (count.hits >= TEAR.debris.most) continue;
			count.hits++;
			count.tick = ctx.tick;
			this.struckByDebris[s.by] = count;
			const by = this.fighters[s.by] as FighterState;
			const flat = maths.hypot(vx, vz) || 1;
			const dir = { x: vx / flat, z: vz / flat };
			const point = { x, y, z };
			const damage = units(TEAR.debris.damage) * by.def.power;
			const strength = strengthOf(TEAR.debris.damage);
			const facing = forwardOf(victim);
			const front = -(dir.x * facing.x + dir.z * facing.z) > 0.17;
			if (front && victim.grounded && (victim.action.kind === "guard" || victim.action.kind === "blockstun")) {
				chip(victim, damage * DAMAGE.chip * (ctx.damageScale ?? 1));
				setAction(victim, "blockstun", 10);
				wearGuard(victim, TEAR.debris.damage, ctx.tick);
				ctx.events.push({
					type: "block",
					tick: ctx.tick,
					attacker: s.by,
					victim: victim.index,
					move: "debris",
					point,
					strength,
					...guardSays(victim),
				});
				continue;
			}
			const dealt = hurt(victim, damage, ctx);
			if (victim.hp <= 0) {
				victim.koed = true;
				setAction(victim, "launched");
				victim.vel.x = (dir.x * 5) / victim.def.weight;
				victim.vel.z = (dir.z * 5) / victim.def.weight;
				victim.vel.y = 4 / victim.def.weight;
				victim.grounded = false;
				ctx.events.push({ type: "ko", tick: ctx.tick, victim: victim.index, winner: s.by });
			} else if (victim.grounded && victim.action.kind !== "knockdown" && victim.action.kind !== "getup") {
				setAction(victim, "hitstun", THROW.stagger[0]);
				victim.vel.x = (dir.x * 3) / victim.def.weight;
				victim.vel.z = (dir.z * 3) / victim.def.weight;
			}
			victim.hitStop = 4;
			victim.lastHit = { tick: ctx.tick, dirX: dir.x, dirZ: dir.z, strength, height: y - victim.pos.y, blocked: false };
			ctx.events.push({
				type: "hit",
				tick: ctx.tick,
				attacker: s.by,
				victim: victim.index,
				move: "debris",
				damage: dealt,
				counter: false,
				launch: victim.koed,
				combo: victim.comboHits,
				comboDamage: victim.comboDamage,
				point,
				strength,
			});
		}
	}

	/**
	 * A body flung into a prop: it takes damage by the speed, and the body's
	 * momentum shoves it. Returns whether that broke it out of the way (a
	 * wreck stays in the way).
	 */
	private slamProp(i: number, point: Vec3, vel: Vec3, into: number, f: FighterState): boolean {
		const props = this.props;
		if (!props) return false;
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
		this.propWasHit(i, point, 0.3 + 0.7 * k, hit, movedBy(f));
		if (hit.broke && props.crackling(i) >= 0) {
			// (All of it there and then, through whoever has just put its door in.)
			props.goesOff(i);
			this.inTheBox = f.index;
		}
		return hit.broke && PROP_SPECS[props.kind(i)].breaks !== "wreck";
	}

	/**
	 * Strikes that meet a prop instead of the opponent: it's dented and
	 * shoved, and the blow stops there (a short freeze, as on a hit).
	 */
	private strikeProps(): void {
		const props = this.props;
		if (!props) return;
		for (const f of this.fighters) {
			const a = f.action;
			if (f.hitStop > 0 || a.kind !== "attack" || a.connected) continue;
			const hb = activeHitbox(f);
			if (!hb) continue;
			// Something light on its way at them is broken on whatever they meet it with (see CATCH).
			const on = props.touching(hb.center, hb.radius + CATCH.meet, 1 - f.index);
			const met = on >= 0 && props.mass(on) <= CATCH.mass && props.personOf(on) < 0;
			const i = met ? on : props.touching(hb.center, hb.radius);
			if (i < 0) continue;
			const move = MOVES[a.move as MoveId];
			const boost = a.power === undefined ? 1 : 1 + a.power;
			const damage = units(move.damage) * f.def.power * boost;
			const fwd = { x: maths.sin(f.facing), z: maths.cos(f.facing) };
			// A shove that a crate feels and a car barely does.
			const push = Math.min(STRIKE_SHOVE * move.damage * boost, props.mass(i) * MAX_SHOVE_SPEED);
			// (An iron cover isn't: it's knocked out of the way.)
			const iron = met && PROP_SPECS[props.kind(i)].shield === true;
			if (iron) {
				const { along, up } = BATTED;
				props.release(i, { x: fwd.x * along, y: up, z: fwd.z * along }, f.index, this.tick, false);
			}
			const hard = met && !iron ? Math.max(damage, props.health(i)) : damage;
			const hit = props.hit(i, hb.center, { x: fwd.x * push, y: push * 0.25, z: fwd.z * push }, hard);
			a.connected = true;
			a.hits++;
			f.hitStop = PROP_HITSTOP;
			this.propWasHit(i, hb.center, Math.min(1, (move.damage * boost) / 2.5), hit, f.index);
		}
	}

	/** A stomp's blast: props round it are thrown up and out and damaged, and a strong one blows the walls out. */
	private stompBlast(point: Vec3, radius: number, power: number, by: FighterState): void {
		this.blastProps(
			point,
			radius,
			1 + 4 * power,
			1.5 + 4.5 * power,
			units(range(STOMP.damage, power)) * by.def.power,
			-1,
			by.index,
		);
		if (power >= SMASH.stompBreaks) this.blastWalls(point, radius * SMASH.stompShare, 6 + 8 * power, by.index);
	}

	/**
	 * A blast at a point: props within `radius` are thrown outward and upward
	 * (at these speeds, m/s, at its heart) and damaged, less the further off.
	 * `skip` is a prop to leave out (the one that blew up); `by`, whose doing
	 * it is.
	 */
	private blastProps(
		point: Vec3,
		radius: number,
		out: number,
		up: number,
		damage: number,
		skip: number,
		by: 0 | 1 | null,
	): void {
		const props = this.props;
		if (!props) return;
		for (let i = 0; i < props.count; i++) {
			if (i === skip || !(props.present(i) || props.isSet(i))) continue;
			const p = props.position(i);
			const dx = p.x - point.x;
			const dz = p.z - point.z;
			const d = maths.hypot(dx, dz);
			if (d > radius || Math.abs(p.y - point.y) > 3) continue;
			const falloff = 1 - 0.5 * (d / radius);
			const m = props.mass(i);
			const nx = d > 1e-3 ? dx / d : 0;
			const nz = d > 1e-3 ? dz / d : 0;
			if (props.isSet(i)) {
				// Out of the road, and up over it, if there's enough of a thump under it: at the other one, if it's a fighter's doing.
				if (up * falloff < BLOWN.from) continue;
				props.summon(i);
				const rises = Math.min(BLOWN.most, up * falloff * BLOWN.up);
				const vel = { x: nx * out * falloff * BLOWN.out, y: rises, z: nz * out * falloff * BLOWN.out };
				const over = { x: nz * BLOWN.over, y: 1, z: -nx * BLOWN.over };
				props.release(i, vel, by ?? -1, this.tick, by !== null, over);
				this.propWasHit(i, p, 0.6, { damage: 0, broke: false }, by);
				continue;
			}
			const hit = props.hit(
				i,
				{ x: p.x - nx * 0.3, y: p.y - 0.2, z: p.z - nz * 0.3 },
				{ x: nx * m * out * falloff, y: m * up * falloff, z: nz * m * out * falloff },
				damage * falloff,
			);
			this.propWasHit(i, p, Math.min(1, 0.3 + 0.7 * falloff), hit, by);
		}
	}

	/** Tell the world a prop was hit, and by whose doing; and if that set it alight, that too. */
	private propWasHit(
		i: number,
		point: Vec3,
		strength: number,
		hit: { damage: number; broke: boolean },
		by: 0 | 1 | null,
		fuse = PROP_SPECS[(this.props as Props).kind(i)].explodes?.fuse,
	): void {
		this.events.push({
			type: "propHit",
			tick: this.tick,
			prop: i,
			point: { ...point },
			strength,
			damage: hit.damage,
			broke: hit.broke,
			by,
		});
		// (Whatever comes of its breaking is theirs too: see `explosions`.)
		if (hit.broke) this.props?.blame(i, by);
		if (hit.broke && fuse !== undefined) this.events.push({ type: "ignite", tick: this.tick, prop: i, fuse });
		const live = hit.broke ? (this.props?.crackling(i) ?? -1) : -1;
		if (live >= 0) {
			const at = (this.props as Props).position(i);
			this.events.push({ type: "crackle", tick: this.tick, prop: i, point: at, fuse: live });
		}
	}

	/**
	 * Buildings, a tick on: what has lost its support comes down (see
	 * `Destruction.step`). A section of wall or floor that comes down on a
	 * fighter hurts them and throws them down (a guard takes a share of it, a
	 * dodge takes nothing), and one that lands on anyone in the street kills
	 * them, or hurts them, if it's only the edge of it that has. Whoever walks
	 * into furniture sends it flying. (What's on the outside: `comesOff`.)
	 */
	private collapses(ctx: CombatContext): void {
		const d = this.destruction;
		if (!d) return;
		d.step(this.rng);
		const crowd = this.crowd;
		const C = STRUCTURE.crush;
		if (d.fell.chunks > 0) {
			const point = { x: d.fell.x, y: d.fell.y, z: d.fell.z };
			ctx.events.push({ type: "collapse", tick: ctx.tick, point, chunks: d.fell.chunks, landed: false, strength: 0 });
			crowd?.scare("collapse", point, 9);
		}
		for (const l of d.landings) {
			const point = { x: l.x, y: l.y, z: l.z };
			const strength = Math.min(1, (l.speed / 12) * Math.min(1, l.chunks / 6));
			ctx.events.push({ type: "collapse", tick: ctx.tick, point, chunks: l.chunks + l.broke, landed: true, strength });
			// (Set down gently, it only frightens them.)
			const knock = l.speed >= C.speed ? l.radius + 0.4 : 0;
			crowd?.scare("collapse", point, 8, knock, this.wreckedBy[l.structure] ?? null, l.speed * HARM.under);
		}
		for (const chunk of d.cameOff) {
			// (With the wall it was on gone: whoever broke that.)
			const by = this.wreckedBy[d.structureOf(chunk)] ?? null;
			this.letDrop(chunk, by, null);
			const made = this.madeOf(chunk);
			const point = { ...d.def(chunk).center };
			ctx.events.push({ type: "smash", tick: ctx.tick, point, strength: 0.15, chunks: 0, made, glass: false, by });
		}
		for (const sec of d.sections) {
			if (!sec || sec.vy > -C.speed) continue;
			for (const f of this.fighters) {
				if ((sec.hit & (1 << f.index)) !== 0) continue;
				const height = 2 * centreOffset(f.def);
				if (!d.over(sec, f.pos, height, f.def.radius + C.radius)) continue;
				sec.hit |= 1 << f.index;
				this.crush(f, sec, ctx);
			}
		}
		for (const f of this.fighters) {
			if (d.knock(f.pos, 2 * centreOffset(f.def), f.def.radius + 0.08, f.vel, this.rng) === 0) continue;
			const point = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
			ctx.events.push({ type: "smash", tick: ctx.tick, point, strength: 0.15, chunks: 0, ...d.went(), by: f.index });
		}
	}

	/** What a chunk of a building is made of. */
	private madeOf(chunk: number): Made {
		const d = this.destruction as Destruction;
		return madeFrom(d.def(chunk), (d.structures[d.structureOf(chunk)] as StructureDef).palette);
	}

	/** Something off the outside of a building is on its way down, by whose doing (`spares`: who touched it). */
	private letDrop(chunk: number, by: 0 | 1 | null, spares: 0 | 1 | null): void {
		this.dropping.push({ chunk, by, spares, until: this.tick + COMES_OFF.for / DT, landed: -999, vy: 0 });
		if (this.crowd) this.falling.push({ chunk, until: this.tick + CROWD.debrisFor, by });
	}

	/** Tells of what the last blow or touch took off the outside of a building, if it did (and broke nothing else). */
	private sayOff(by: 0 | 1 | null): void {
		const d = this.destruction;
		const one = d?.loosened.find((i) => d.def(i).outside);
		if (!d || one === undefined) return;
		const point = { ...d.def(one).center };
		this.events.push({ type: "smash", tick: this.tick, point, strength: 0.15, chunks: 0, ...d.went(), by });
	}

	/**
	 * What's on the outside of the buildings comes off at a touch (see content/outside.ts), before anybody can be drawn
	 * inside it: whoever goes by it, or is flung along it, takes it with them; and so does a strike, however light, what's
	 * in somebody's hands, and anything loose on its way past. (A blow that breaks walls has taken all it reached.)
	 */
	private comesOff(): void {
		const d = this.destruction;
		if (!d) return;
		const props = this.props;
		const C = COMES_OFF;
		const touched = (at: Vec3, tall: number, radius: number, vel: Vec3, by: 0 | 1 | null, spares = by) => {
			if (d.brush(at, tall, radius, vel, this.rng) === 0) return;
			this.noteDebris(by, spares);
			this.sayOff(by);
		};
		for (const f of this.fighters) {
			const r = f.def.radius;
			// (By where they've really got to: in a throw, say, that isn't what their speed says.)
			const vel = {
				x: (f.pos.x - f.prevPos.x) / DT,
				y: (f.pos.y - f.prevPos.y) / DT,
				z: (f.pos.z - f.prevPos.z) / DT,
			};
			const feet = { x: f.pos.x, y: f.pos.y + r, z: f.pos.z };
			touched(feet, 2 * (centreOffset(f.def) - r), r + C.near, vel, movedBy(f), f.index);
			const hb = f.hitStop === 0 && f.action.kind === "attack" ? activeHitbox(f) : null;
			if (hb) {
				const way = forwardOf(f);
				const fast = 4 + 2 * hb.move.damage;
				touched(hb.center, 0, hb.radius, { x: way.x * fast, y: 0, z: way.z * fast }, f.index);
			}
			if (f.holding < 0 || !props) continue;
			// Held, or swung: all along it, where it has got to.
			const at = this.place;
			props.placed(f.holding, at);
			let going = vel;
			if (f.action.kind === "swing" && f.holdingKind) {
				const { way } = swungAt(f, f.holdingKind, swingFrame(f));
				going = { x: way.x * 9, y: way.y * 9, z: way.z * 9 };
			}
			this.alongProp(f.holding, at, (p, radius) => touched(p, 0, radius, going, f.index));
		}
		const fast = (v: Vec3) => v.x * v.x + v.y * v.y + v.z * v.z >= C.speed * C.speed;
		for (let i = 0; props && i < props.count; i++) {
			if (!props.present(i) || props.heldBy(i) >= 0) continue;
			const v = props.velocity(i);
			if (!fast(v)) continue;
			props.placed(i, this.place);
			const threw = props.threw(i);
			this.alongProp(i, this.place, (p, radius) => touched(p, 0, radius, v, threw < 0 ? null : (threw as 0 | 1)));
		}
		// (Counting down: whatever it takes with it is put on the end.)
		for (let n = d.looseCount - 1; n >= 0; n--) {
			const i = d.strays[n];
			const o = (i ?? 0) * 7;
			if (i === undefined || d.joined(i)) continue;
			const v = { x: 0, y: 0, z: 0 };
			for (const [k, c] of (["x", "y", "z"] as const).entries())
				v[c] = ((d.now[o + k] as number) - (d.before[o + k] as number)) / DT;
			if (!fast(v)) continue;
			const half = d.size(i);
			const at = { x: d.now[o] as number, y: d.now[o + 1] as number, z: d.now[o + 2] as number };
			const radius = Math.min(half.x, half.y, half.z) + C.touch;
			// (Something of the sort itself, on its way down through another: as it came off.)
			const it = this.dropping.find((x) => x.chunk === i);
			const home = d.structureOf(i);
			if (it) touched(at, 0, radius, v, it.by, it.spares);
			else touched(at, 0, radius, v, (home >= 0 ? this.wreckedBy[home] : null) ?? null);
		}
	}

	/** Balls all along a prop, that between them are about as big as it is, where it is (as `Props.placed` has it). */
	private alongProp(i: number, at: Readonly<Float64Array>, each: (p: Vec3, radius: number) => void): void {
		const h = (this.props as Props).half(i);
		const long = h.x >= h.y && h.x >= h.z ? "x" : h.y >= h.z ? "y" : "z";
		const [a, b] = (["x", "y", "z"] as const).filter((k) => k !== long).map((k) => h[k]) as [number, number];
		const radius = Math.max(a, b);
		const reach = Math.max(0, h[long] - radius);
		const n = Math.ceil(reach / Math.max(0.2, radius));
		const back = { x: -(at[3] as number), y: -(at[4] as number), z: -(at[5] as number), w: at[6] as number };
		for (let k = -n; k <= n; k++) {
			const o = unrotate(back, { x: 0, y: 0, z: 0, [long]: n === 0 ? 0 : (reach * k) / n });
			each({ x: (at[0] as number) + o.x, y: (at[1] as number) + o.y, z: (at[2] as number) + o.z }, radius);
		}
	}

	/**
	 * What has come off the outside of the buildings, a tick further down: it hurts whoever it comes down on, by what it
	 * weighs and how fast it's going (but not whoever knocked it off, nor whoever's body did), and is heard as it lands.
	 */
	private dropped(ctx: CombatContext): void {
		const d = this.destruction;
		if (!d) return;
		const C = COMES_OFF;
		for (let n = this.dropping.length - 1; n >= 0; n--) {
			const it = this.dropping[n] as Dropping;
			const { fitting } = d.def(it.chunk);
			if (ctx.tick > it.until || d.state(it.chunk) !== LOOSE || !isOutside(fitting)) {
				this.dropping.splice(n, 1);
				continue;
			}
			if (it.until - ctx.tick > C.for / DT - C.ticks) d.keepDown(it.chunk, C.rises);
			const o = it.chunk * 7;
			const at = { x: d.now[o] as number, y: d.now[o + 1] as number, z: d.now[o + 2] as number };
			const vy = (at.y - (d.before[o + 1] as number)) / DT;
			const across = maths.hypot(at.x - (d.before[o] as number), at.z - (d.before[o + 2] as number)) / DT;
			const q = {
				x: d.now[o + 3] as number,
				y: d.now[o + 4] as number,
				z: d.now[o + 5] as number,
				w: d.now[o + 6] as number,
			};
			const half = d.size(it.chunk);
			if (Math.min(0, vy) - it.vy >= C.lands && ctx.tick - it.landed >= C.rest) {
				// Down: on the ground, or on something (or somebody) it may fall off yet.
				const up = [2 * (q.x * q.y + q.w * q.z), 1 - 2 * (q.x * q.x + q.z * q.z), 2 * (q.y * q.z - q.w * q.x)];
				const low = up.map(Math.abs) as [number, number, number];
				const point = { ...at, y: at.y - (low[0] * half.x + low[1] * half.y + low[2] * half.z) };
				const strength = landsHard(fitting, -it.vy);
				const made = this.madeOf(it.chunk);
				ctx.events.push({ type: "fittingLand", tick: ctx.tick, point, made, strength, by: it.by });
				if (-it.vy >= (OUTSIDE[fitting].breaks ?? Number.POSITIVE_INFINITY)) d.shatter(it.chunk);
				it.landed = ctx.tick;
				it.vy = vy;
				continue;
			}
			it.vy = vy;
			const speed = maths.hypot(across, vy);
			if (speed < C.hurts) continue;
			for (const f of this.fighters) {
				if (f.index === it.by || f.index === it.spares) continue;
				// (Its box, as it's turned, against the line up the middle of them.)
				const { radius } = f.def;
				const top = f.pos.y + 2 * centreOffset(f.def) - radius;
				const p = { x: f.pos.x, y: Math.max(f.pos.y + radius, Math.min(top, at.y)), z: f.pos.z };
				const on = nearestOn(half, at, q, p);
				if (maths.hypot(on.x - p.x, on.y - p.y, on.z - p.z) > radius + C.touch) continue;
				const worth = Math.max(C.least, Math.min(C.most, ((weightOf(fitting) ?? 0) * speed) / C.per));
				if (
					this.comesDownOn(f, worth, it.by, at, worth >= C.fells, { move: "debris", made: this.madeOf(it.chunk) }, ctx)
				)
					it.spares = f.index;
			}
		}
	}

	/** A falling section of a building comes down on a fighter. */
	private crush(f: FighterState, sec: Section, ctx: CombatContext): void {
		const C = STRUCTURE.crush;
		const worth = range(C.damage, Math.min(1, (sec.count - 2) / (C.full - 2)));
		const at = { x: 0, y: 0, z: 0, radius: 0 };
		(this.destruction as Destruction).whereabouts(sec, at);
		this.comesDownOn(f, worth, this.wreckedBy[sec.structure] ?? null, at, true, { move: "collapse" }, ctx);
	}

	/**
	 * Part of a building has come down on a fighter, from there: worth so much (units of X), by whose doing. It throws
	 * them down (`fells`), or only staggers them; a guard takes a share of it, and a dodge or a tear nothing (false: it
	 * hasn't touched them, nor if something has just come down on them already).
	 */
	private comesDownOn(
		f: FighterState,
		worth: number,
		by: 0 | 1 | null,
		from: Readonly<{ x: number; z: number }>,
		fells: boolean,
		what: { move: "collapse" | "debris"; made?: Made },
		ctx: CombatContext,
	): boolean {
		if (outOfTheWay(f) || tearing(f) || ctx.tick < (this.crushRest[f.index] ?? 0)) return false;
		this.crushRest[f.index] = ctx.tick + 40;
		const other = (1 - f.index) as 0 | 1;
		const mid = f.pos.y + centreOffset(f.def);
		const hitAt = { x: f.pos.x, y: mid + centreOffset(f.def) * 0.8, z: f.pos.z };
		const strength = strengthOf(worth);
		f.hitStop = fells ? 6 : 4;
		if (f.grounded && (f.action.kind === "guard" || f.action.kind === "blockstun")) {
			chip(f, units(worth) * BLAST.guarded * (ctx.damageScale ?? 1));
			setAction(f, "blockstun", 18);
			wearGuard(f, worth, ctx.tick);
			ctx.events.push({
				type: "block",
				tick: ctx.tick,
				attacker: other,
				victim: f.index,
				move: what.move,
				point: hitAt,
				strength,
				...guardSays(f),
			});
			return true;
		}
		if (f.holding >= 0) this.putDown(f, by);
		const dealt = hurt(f, units(worth), ctx);
		// Thrown down, and out from under it the way they were facing away from its middle.
		let dx = f.pos.x - from.x;
		let dz = f.pos.z - from.z;
		const flat = maths.hypot(dx, dz);
		if (flat > 1e-3) {
			dx /= flat;
			dz /= flat;
		} else {
			const fwd = forwardOf(f);
			dx = -fwd.x;
			dz = -fwd.z;
		}
		const down = fells || f.hp <= 0;
		if (down) {
			setAction(f, "launched");
			f.vel.x = (dx * 4) / f.def.weight;
			f.vel.z = (dz * 4) / f.def.weight;
			f.vel.y = 3 / f.def.weight;
			f.grounded = false;
		} else if (f.grounded && f.action.kind !== "knockdown" && f.action.kind !== "getup") {
			setAction(f, "hitstun", THROW.stagger[0]);
			f.vel.x = (dx * 2) / f.def.weight;
			f.vel.z = (dz * 2) / f.def.weight;
		}
		if (f.hp <= 0) {
			f.koed = true;
			ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: other });
		}
		f.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: mid - f.pos.y, blocked: false, by };
		ctx.events.push({
			type: "hit",
			tick: ctx.tick,
			attacker: other,
			victim: f.index,
			by,
			...what,
			damage: dealt,
			counter: false,
			launch: down,
			combo: f.comboHits,
			comboDamage: f.comboDamage,
			point: hitAt,
			strength,
		});
		return true;
	}

	/** Blow out the building chunks round a point, by whose doing; tells the renderer and sound. */
	private blastWalls(point: Vec3, radius: number, speed: number, by: 0 | 1 | null): number {
		if (!this.destruction) return 0;
		const broke = this.destruction.blast(point, radius, speed, this.rng);
		if (broke > 0) {
			this.noteDebris(by);
			const of = this.destruction.went();
			this.events.push({ type: "smash", tick: this.tick, point: { ...point }, strength: 1, chunks: broke, ...of, by });
		} else if (this.destruction.tookOff) {
			this.noteDebris(by);
			this.sayOff(by);
		}
		return broke;
	}

	/**
	 * A heavy strike that meets a wall knocks a hole in it (once per strike).
	 * It doesn't stop the strike: whoever is behind the wall can still be hit.
	 */
	private strikeWalls(ctx: CombatContext): void {
		const d = this.destruction;
		if (!d) return;
		for (const f of this.fighters) {
			const a = f.action;
			if (f.hitStop > 0 || a.kind !== "attack" || a.brokeWall) continue;
			const hb = activeHitbox(f);
			if (!hb) continue;
			const worth = hb.move.damage * (a.power === undefined ? 1 : 1 + a.power) * f.def.power;
			if (worth < SMASH.strikeBreaks || !d.touching(hb.center, hb.radius)) continue;
			a.brokeWall = true;
			const k = Math.min(1, (worth - SMASH.strikeBreaks) / (SMASH.fullStrike - SMASH.strikeBreaks));
			const fwd = forwardOf(f);
			const broke = d.blast(
				{ x: hb.center.x - fwd.x * 0.3, y: hb.center.y, z: hb.center.z - fwd.z * 0.3 },
				range(SMASH.strikeRadius, k) * bodyScale(f.def),
				7 + 9 * k,
				this.rng,
				true,
			);
			if (broke > 0 || d.cracks || d.tookOff) this.noteDebris(f.index);
			if (broke === 0 && !d.cracks) {
				this.sayOff(f.index);
				continue;
			}
			f.hitStop = Math.max(f.hitStop, PROP_HITSTOP);
			ctx.events.push({
				type: "smash",
				tick: ctx.tick,
				point: { ...hb.center },
				strength: 0.4 + 0.6 * k,
				chunks: broke,
				...d.went(),
				by: f.index,
				...(d.cracks ? { cracked: true } : {}),
			});
		}
	}

	/** A heavy strike that lands on one of the arena's own walls: it can't break it, but it cracks it. */
	private strikeArenaWalls(ctx: CombatContext): void {
		for (const f of this.fighters) {
			const a = f.action;
			if (f.hitStop > 0 || a.kind !== "attack" || a.brokeWall) continue;
			const hb = activeHitbox(f);
			if (!hb) continue;
			const worth = hb.move.damage * (a.power === undefined ? 1 : 1 + a.power) * f.def.power;
			if (worth < SMASH.strikeBreaks) continue;
			for (const block of this.wallBlocks) {
				// The nearest point of the wall to the fist or foot.
				const c = block.center;
				const h = block.half;
				const point = {
					x: Math.max(c.x - h.x, Math.min(c.x + h.x, hb.center.x)),
					y: Math.max(c.y - h.y, Math.min(c.y + h.y, hb.center.y)),
					z: Math.max(c.z - h.z, Math.min(c.z + h.z, hb.center.z)),
				};
				let nx = hb.center.x - point.x;
				let ny = hb.center.y - point.y;
				let nz = hb.center.z - point.z;
				let gap = maths.hypot(nx, ny, nz);
				if (gap > hb.radius) continue;
				if (gap < 1e-6) {
					// The blow reached right into the wall: it's cracked where it went in, facing back at whoever struck it.
					nx = f.pos.x - point.x;
					ny = 0;
					nz = f.pos.z - point.z;
					gap = maths.hypot(nx, nz) || 1;
				}
				a.brokeWall = true;
				const k = Math.min(1, (worth - SMASH.strikeBreaks) / (SMASH.fullStrike - SMASH.strikeBreaks));
				ctx.events.push({
					type: "wallCrack",
					tick: ctx.tick,
					point,
					normal: { x: nx / gap, y: ny / gap, z: nz / gap },
					strength: 0.25 + 0.5 * k,
				});
				break;
			}
		}
	}

	/**
	 * A body coming down, or lying where it fell, knocks light loose things
	 * (crates, bins, drums, benches) out from under it: there has to be room
	 * on the ground for all of it, not just for its capsule.
	 */
	private knockAside(): void {
		const props = this.props;
		if (!props) return;
		for (const f of this.fighters) {
			const k = f.action.kind;
			const falling = k === "launched" && f.vel.y < 0;
			if (!falling && k !== "knockdown" && k !== "ko" && k !== "roll") continue;
			const scale = bodyScale(f.def);
			// The body, laid out along the way it faces: about a metre either side of its middle.
			const reach = BODY_HALF_LENGTH * scale;
			const fx = maths.sin(f.facing);
			const fz = maths.cos(f.facing);
			for (let i = 0; i < props.count; i++) {
				if (!props.light(i)) continue;
				const p = props.position(i);
				const half = props.half(i);
				// (Only what it's about to land among: within a body's height below it, or beside it.)
				if (p.y - half.y > f.pos.y + 1 || p.y + half.y < f.pos.y - 1.8) continue;
				const rx = p.x - f.pos.x;
				const rz = p.z - f.pos.z;
				const along = Math.max(-reach, Math.min(reach, rx * fx + rz * fz));
				const ox = rx - fx * along;
				const oz = rz - fz * along;
				const off = maths.hypot(ox, oz);
				if (off >= maths.hypot(half.x, half.z) + BODY_HALF_WIDTH * scale) continue;
				// Out sideways from the body (or, dead on its line, to one side of it).
				if (off > 1e-3) props.nudge(i, ox / off, oz / off, KNOCK_ASIDE);
				else props.nudge(i, -fz, fx, KNOCK_ASIDE);
			}
		}
	}

	/**
	 * The wall a fighter is running up, if any: in the air, free to move,
	 * against a building's wall and pushing the stick into it (see MOBILITY).
	 * Returns the way into the wall, along the ground.
	 */
	private wallFor(f: FighterState, hits: readonly ChunkHit[], input: InputFrame): { x: number; z: number } | null {
		if (f.grounded || f.action.kind !== "free" || f.wallTicks >= MOBILITY.wallRun.max) return null;
		const stick = maths.hypot(input.moveX, input.moveZ);
		if (stick < 0.5) return null;
		// (Off the edge of a floor and down onto the stairs under it, they land on those: up the wall beside them, there's
		// only the ceiling.)
		const flight = this.destruction?.flightAt(f.pos.x, f.pos.y, f.pos.z);
		if (flight && this.destruction?.canClimb(flight)) return null;
		for (const h of hits) {
			// A wall, not a roof's edge or a car, nor a floor's: a building chunk met side on.
			if (h.prop !== undefined || h.edge || Math.abs(h.normal.y) > 0.3) continue;
			const nx = h.normal.x;
			const nz = h.normal.z;
			const len = maths.hypot(nx, nz);
			if (len < 1e-3) continue;
			// Whichever way the normal is given, "into the wall" is the way the stick is pushing.
			const dot = (input.moveX * nx + input.moveZ * nz) / (len * stick);
			if (Math.abs(dot) < MOBILITY.wallRun.into) continue;
			const sign = dot > 0 ? 1 : -1;
			return { x: (nx / len) * sign, z: (nz / len) * sign };
		}
		return null;
	}

	/**
	 * A body knocked flying, or lying where it fell, can't come to rest
	 * across a standing post (a lamp post, a traffic light, a hydrant): its
	 * capsule fits beside one, but the whole of it lying down doesn't. So it
	 * slides off sideways, a little each tick, until all of it is clear.
	 * Returns that tick's sideways move, if any.
	 */
	private offPosts(f: FighterState): { x: number; z: number } | null {
		const props = this.props;
		const k = f.action.kind;
		if (!props || (k !== "launched" && k !== "knockdown" && k !== "ko")) return null;
		const scale = bodyScale(f.def);
		const reach = BODY_HALF_LENGTH * scale;
		const fx = maths.sin(f.facing);
		const fz = maths.cos(f.facing);
		for (let i = 0; i < props.count; i++) {
			if (!props.standing(i)) continue;
			const p = props.position(i);
			const half = props.half(i);
			if (p.y - half.y > f.pos.y + 1.2 || p.y + half.y < f.pos.y - 0.5) continue;
			const rx = p.x - f.pos.x;
			const rz = p.z - f.pos.z;
			const along = rx * fx + rz * fz;
			if (Math.abs(along) > reach + half.x) continue;
			const ox = rx - fx * along;
			const oz = rz - fz * along;
			const off = maths.hypot(ox, oz);
			const short = maths.hypot(half.x, half.z) + BODY_HALF_WIDTH * scale - off;
			if (short <= 0) continue;
			const step = Math.min(short, SLIDE_OFF * DT);
			// Away from the post (dead on the body's line: to one side of it).
			return off > 1e-3 ? { x: (-ox / off) * step, z: (-oz / off) * step } : { x: fz * step, z: -fx * step };
		}
		return null;
	}

	/**
	 * Whatever a smash or a blast has just broken loose is dangerous to the street's people while it falls; and that,
	 * with whatever comes down for want of it, is `by`'s doing (null: nobody's). What was on the outside of the building
	 * is dangerous to the fighters too (but not to whoever's body took it off: `spares`).
	 */
	private noteDebris(by: 0 | 1 | null, spares: 0 | 1 | null = null): void {
		const d = this.destruction;
		if (!d) return;
		for (const chunk of d.loosened) {
			if (d.def(chunk).outside) {
				this.letDrop(chunk, by, spares);
				continue;
			}
			const home = d.structureOf(chunk);
			if (home >= 0) this.wreckedBy[home] = by;
			if (this.crowd) this.falling.push({ chunk, until: this.tick + CROWD.debrisFor, by });
		}
	}

	/**
	 * Falling masonry hurts whoever it lands on, or kills them, by how big a
	 * piece it is and how fast it's coming: any of a building still moving at
	 * speed, for a while after it broke loose.
	 */
	private debrisOnCrowd(crowd: Crowd): void {
		const d = this.destruction;
		if (!d) return;
		for (let n = this.falling.length - 1; n >= 0; n--) {
			const piece = this.falling[n] as (typeof this.falling)[number];
			if (this.tick > piece.until || d.state(piece.chunk) !== LOOSE) {
				this.falling.splice(n, 1);
				continue;
			}
			const o = piece.chunk * 7;
			const x = d.now[o] as number;
			const y = d.now[o + 1] as number;
			const z = d.now[o + 2] as number;
			const vx = (x - (d.before[o] as number)) / DT;
			const vy = (y - (d.before[o + 1] as number)) / DT;
			const vz = (z - (d.before[o + 2] as number)) / DT;
			if (maths.hypot(vx, vy, vz) < CROWD.debrisSpeed) continue;
			// (Knocked the way it's going across the ground; straight down, away from under it.)
			const across = maths.hypot(vx, vz);
			const size = d.size(piece.chunk);
			const reach = Math.max(size.x, size.z) + 0.1;
			const weighs = weightOf(d.def(piece.chunk).fitting) ?? size.x * size.y * size.z * SMASH.density;
			// (Only as it comes down has it the ground to crush them against.)
			const hard = maths.hypot(vx, vy < 0 ? vy * HARM.under : vy, vz);
			crowd.strike(
				{ x, y, z },
				reach,
				across > 0.5 ? vx / across : 0,
				across > 0.5 ? vz / across : 0,
				Math.min(7, 2 + across * 0.6),
				undefined,
				piece.by,
				true,
				harmOf(hard, weighs),
			);
		}
	}

	/**
	 * The street's people, a tick on: they run from the fighters and from
	 * whatever just happened (this tick's events), and keep out of the props.
	 */
	private stepCrowd(): void {
		const crowd = this.crowd;
		if (!crowd) return;
		for (let k = this.events.length - 1; k >= 0; k--) {
			const e = this.events[k] as SimEvent;
			if (e.tick !== this.tick) break;
			// People take fright at anything loud (what they do about it goes by what it was), and are thrown down by a blast.
			if (e.type === "explosion") crowd.scare("blast", e.point, e.radius * 3.5, e.radius * 0.9, e.by);
			else if (e.type === "shock") crowd.scare("blast", e.point, SHOCK.scares, e.radius, e.by, SHOCK.crowd);
			else if (e.type === "stompImpact")
				crowd.scare("loud", e.point, e.radius * 2.2, e.radius * 0.75, e.who, range(HARM.stomp, e.power));
			// (A thunderclap: whoever is in the wave's way is its own business: see `waveOn`.)
			else if (e.type === "clap" || e.type === "fault") crowd.scare("loud", e.point, e.reach * 1.4);
			// (Someone breaking out: whoever is right there is thrown off their feet, and the other's shades are done for.)
			else if (e.type === "burst") crowd.throwBack(e.point, BURST.reach, e.who);
			else if (e.type === "smash" && e.chunks > 0)
				crowd.scare("collapse", e.point, 8, 1.6, e.by, range(HARM.wall, e.strength));
			else if (e.type === "fittingLand" && e.strength >= 0.25) crowd.scare("collapse", e.point, 5);
			else if ((e.type === "hit" && e.strength >= 0.6) || (e.type === "propHit" && e.broke))
				crowd.scare("blow", e.point, 6);
			// A good blow gets a cheer from whoever landed it has on their side.
			if (e.type === "hit" && e.strength >= 0.45 && e.damage > 0) crowd.cheerFor(e.attacker);
		}
		// Whoever is in the way of the fight is hurt by it, or killed (see HARM): by a strike...
		for (const f of this.fighters) {
			const hb = f.action.kind === "attack" ? activeHitbox(f) : null;
			if (hb) {
				const worth = hb.move.damage * (1 + (f.action.power ?? 0)) * f.def.power;
				const speed = 5 + 4 * hb.move.damage;
				const harm = HARM.strike[0] + HARM.strike[1] * worth;
				const way = forwardOf(f);
				crowd.strike(hb.center, hb.radius + 0.15, way.x, way.z, speed, f.index, f.index, speed >= BRUTE.felled, harm);
			}
			// ...by whatever is being swung, all along it...
			if (f.action.kind === "swing" && f.holding >= 0 && f.holdingKind && swingLands(f.holdingKind, swingFrame(f))) {
				const { at, way, out } = swungAt(f, f.holdingKind, swingFrame(f));
				const l = maths.hypot(way.x, way.z) || 1;
				const { half, mass } = PROP_SPECS[f.holdingKind];
				const long = Math.max(half.x, half.y, half.z);
				const harm = harmOf(HARM.swing, mass);
				for (const k of long > 0.6 ? [-0.7, 0, 0.7] : [0]) {
					const p = { x: at.x + out.x * long * k, y: at.y, z: at.z + out.z * long * k };
					crowd.strike(p, 0.55, way.x / l, way.z / l, 9, f.index, f.index, true, harm);
				}
			}
			// ...by the end of a scarf lashed out, all the way it came this tick...
			const { lash } = f.action;
			if (f.action.kind === "lash" && lash && !lash.turned && lash.at > lash.was) {
				const { dirX, dirZ } = lash;
				const l = maths.hypot(dirX, dirZ) || 1;
				const parts = Math.max(1, Math.ceil((lash.at - lash.was) / 0.5));
				for (let k = 1; k <= parts; k++) {
					const p = alongLash(lash, lash.was + ((lash.at - lash.was) * k) / parts);
					crowd.strike(p, LASH.wide + 0.1, dirX / l, dirZ / l, LASH.crowd, f.index);
				}
			}
			// ...by someone tearing through...
			if (tearing(f)) {
				const mid = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
				crowd.strike(mid, TEAR.hole * 0.8, f.action.dirX ?? 0, f.action.dirZ ?? 0, 8, f.index, f.index, true);
			}
			// ...by a body flung the length of the block (everyone along the line of a super hurl: whoever's in the way of
			// the body itself, and whoever it goes close by)...
			if (f.action.kind === "launched" && f.action.rocket) {
				const mid = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
				const { dirX = 0, dirZ = 0 } = f.action;
				const harm = harmOf(SUPER_HURL.speed, HARM.body);
				crowd.strike(mid, SUPER_HURL.bore, dirX, dirZ, 9, undefined, sentBy(f), true, harm, f.def.radius);
			}
		}
		// ...and by anything thrown, for as long as it's still going (a car goes on after it has hit someone).
		const flying = this.props;
		for (let i = 0; flying && i < flying.count; i++) {
			const by = flying.threw(i);
			if (by < 0 || !flying.present(i)) continue;
			const v = flying.velocity(i);
			const speed = maths.hypot(v.x, v.z);
			if (speed < CROWD.bowlSpeed) {
				flying.settled(i);
				continue;
			}
			const half = flying.half(i);
			crowd.strike(
				flying.position(i),
				Math.max(half.x, half.z),
				v.x / speed,
				v.z / speed,
				Math.min(9, speed * 0.6),
				undefined,
				by === 0 ? 0 : 1,
				true,
				harmOf(speed, flying.mass(i)),
			);
		}
		// ...and by falling masonry.
		this.debrisOnCrowd(crowd);
		// Anyone leaning out of a window that's no longer there goes down with it.
		const d = this.destruction;
		if (d) {
			for (let k = crowd.street; k < crowd.people.length; k++) {
				const perch = (crowd.people[k] as (typeof crowd.people)[number]).perch;
				if (perch >= 0 && d.state(perch) !== INTACT) crowd.fall(k, this.wreckedBy[d.structureOf(perch)]);
			}
		}
		const props = this.props;
		const boxes = props ? props.solidBoxes(this.crowdBoxes) : 0;
		crowd.step(
			DT,
			this.fighters.map((f) => ({
				x: f.pos.x,
				y: f.pos.y,
				z: f.pos.z,
				speed: maths.hypot(f.vel.x, f.vel.z),
				by: movedBy(f),
				radius: f.def.radius,
				tall: 2 * centreOffset(f.def),
				facing: forwardOf(f),
				ahead: this.toward(f),
			})),
			(p, r, out) => {
				out.x = 0;
				out.y = 0;
				out.z = 0;
				let moved = false;
				for (let i = 0; i < boxes; i++) {
					const b = this.crowdBoxes[i] as PropBox;
					// (Only what's at their height; and flat on the ground is near enough: its turn about up.)
					if (Math.abs(p.y - b.center.y) > b.half.y + r) continue;
					const yaw = maths.atan2(2 * (b.q.w * b.q.y + b.q.x * b.q.z), 1 - 2 * (b.q.y * b.q.y + b.q.x * b.q.x));
					const c = maths.cos(yaw);
					const s = maths.sin(yaw);
					const dx = p.x + out.x - b.center.x;
					const dz = p.z + out.z - b.center.z;
					const lx = dx * c - dz * s;
					const lz = dx * s + dz * c;
					const ox = b.half.x + r - Math.abs(lx);
					const oz = b.half.z + r - Math.abs(lz);
					if (ox <= 0 || oz <= 0) continue;
					// Out through the nearer side.
					let px = ox < oz ? Math.sign(lx || 1) * ox : 0;
					let pz = ox < oz ? 0 : Math.sign(lz || 1) * oz;
					// (What's left of a car cut in two: only the part that's there, and out past the cut if that's nearer.)
					const cut = b.cut;
					const level = cut ? maths.hypot(cut.x, cut.z) : 0;
					if (cut && level > 0.3) {
						const past = (cut.x * lx + cut.z * lz + cut.d) / level + r;
						if (past <= 0) continue;
						if (past < Math.min(ox, oz)) {
							px = (-cut.x / level) * past;
							pz = (-cut.z / level) * past;
						}
					}
					out.x += px * c + pz * s;
					out.z += -px * s + pz * c;
					moved = true;
				}
				// (Nobody walks into burning fuel.)
				for (const b of this.fires.list) {
					if (b.prop >= 0 || p.y > 1) continue;
					const dx = p.x + out.x - b.at.x;
					const dz = p.z + out.z - b.at.z;
					const d = maths.hypot(dx, dz) || 1e-3;
					const past = FIRE.fuel.radius + r - d;
					if (past <= 0) continue;
					out.x += (dx / d) * past;
					out.z += (dz / d) * past;
					moved = true;
				}
				return moved;
			},
			undefined,
			(p, x, z, max) => this.solidAlong(p, x, z, max),
			this.alight(),
		);
		for (const k of crowd.takeFallen(this.fallen)) {
			const p = crowd.people[k] as (typeof crowd.people)[number];
			// (Where the middle of them lies.)
			const point = { x: p.x, y: p.y, z: p.z };
			this.events.push({ type: "bystanderDown", tick: this.tick, who: k, point, by: p.doomedBy });
		}
		for (const k of crowd.takeHurt(this.fallen)) {
			const p = crowd.people[k] as (typeof crowd.people)[number];
			const point = { x: p.x, y: p.y, z: p.z };
			this.events.push({ type: "bystanderHurt", tick: this.tick, who: k, point, by: p.hurtBy });
		}
		for (const { k, how, lands } of crowd.shades.takeNews(this.shadeNews)) {
			const p = crowd.people[k] as (typeof crowd.people)[number];
			const point = { x: p.x, y: p.y, z: p.z };
			const kind = p.haunt?.kind ?? "claw";
			const soon = lands > 0 ? { lands: Math.round(lands / DT) } : {};
			const by = how === "hit" ? { by: p.doomedBy } : {};
			this.events.push({ type: "shade", tick: this.tick, who: k, kind, how, ...soon, ...by, point });
			// (Each one put down is worth a little of the meter to whoever it was after, if it was them that did it.)
			const earned = how === "hit" && this.rules.shades && p.doomedBy === p.shade;
			const foe = earned ? this.fighters[p.shade as 0 | 1] : null;
			if (foe && !foe.koed) foe.super = Math.min(1, foe.super + SUPER.shade);
		}
		for (const { from, x, y, z } of crowd.shades.takeBroken(this.shadeOut))
			this.events.push({ type: "shade", tick: this.tick, who: from, kind: "slinger", how: "out", point: { x, y, z } });
	}

	/** Where everything's burning: fuel, wrecks, and whatever's about to blow up. */
	private alight(): readonly Readonly<Vec3>[] {
		const out = this.burningAt;
		out.length = 0;
		for (const f of this.fires.list) out.push(f.at);
		const props = this.props;
		for (let i = 0; props && i < props.count; i++) if (props.burning(i)) out.push(props.position(i));
		return out;
	}

	/** The way from a fighter to the other one, along the ground (a unit vector): the way the player's camera looks. */
	private toward(f: Readonly<FighterState>): { x: number; z: number } {
		const other = this.fighters[f.index === 0 ? 1 : 0];
		const x = other.pos.x - f.pos.x;
		const z = other.pos.z - f.pos.z;
		const d = maths.hypot(x, z) || 1;
		return { x: x / d, z: z / d };
	}

	/**
	 * Which of the shades at them a fighter turns to face, if any: the nearest. In survival, only one nearer than the
	 * opponent, who is still at them too; and on guard, whichever has a blow about to get there, unless the opponent's
	 * at them this moment.
	 */
	private minds(f: FighterState, other: FighterState): Vec3 | null {
		const shades = this.crowd?.shades;
		if (!shades) return null;
		const near = shades.nearest(f.index, f.pos, SHADE.minds);
		if (!this.rules.shades) return near;
		const far = maths.hypot(other.pos.x - f.pos.x, other.pos.z - f.pos.z);
		const k = f.action.kind;
		if ((k === "guard" || k === "blockstun") && !(far < SHADE.minds && isAttacking(other))) {
			const next = shades.coming(f.index, f.pos, SHADE.looks);
			if (next) return { x: next.x, y: f.pos.y, z: next.z };
		}
		return near && maths.hypot(near.x - f.pos.x, near.z - f.pos.z) <= far - 0.3 ? near : null;
	}

	/**
	 * Survival's shades (see `Rules.shades`): called up in ranks behind whoever's they are, and let go once they've
	 * risen. Every blow of theirs that gets to the one they're after does what it does (`shadeLands`), and what a guard
	 * timed right does back is done here: a claw's shade is put down, a brute goes on past, blown, and a slinger's fire
	 * goes back at them.
	 */
	private shadesCome(ctx: CombatContext): void {
		const shades = this.crowd?.shades;
		if (!shades) return;
		const blows = shades.takeBlows(this.shadeBlows);
		const rule = this.rules.shades;
		shades.fair = rule !== undefined;
		if (!rule) return;
		const caller = this.fighters[rule.caller];
		const foe = this.fighters[1 - rule.caller] as FighterState;
		const t = this.tick;
		const fighting = this.winner === null && !caller.koed && !foe.koed;
		const up = shades.up();
		if (fighting && t >= rule.first && (t - rule.first) % rule.every === 0 && up * 2 < rule.count) {
			const { x, z } = caller.pos;
			const more = (kind: ShadeKind, most = 0) => Math.max(0, most - shades.up(foe.index, kind));
			const brutes = more("brute", rule.brutes);
			const slingers = more("slinger", rule.slingers);
			shades.summon(rule.count - up, { x, z }, foe.pos.x - x, foe.pos.z - z, foe.index, brutes, slingers);
			this.shadesGo = t + SHADES_RISE;
		}
		if (t === this.shadesGo) shades.charge();
		if (!fighting) return;
		const by = rule.caller;
		const chest = foe.pos.y + centreOffset(foe.def) * 1.3;
		for (const { k, kind, x, z, ...way } of blows) {
			const d = maths.hypot(foe.pos.x - x, foe.pos.z - z) || 1;
			const claw = kind === "claw";
			// (By the time it's home they may have gone; and anyone tearing through goes through these too.)
			if ((claw && d > SHADE.reach + foe.def.radius) || foe.pos.y > 1.2 || tearing(foe)) continue;
			const to = { x: (foe.pos.x - x) / d, z: (foe.pos.z - z) / d };
			const point = { x: x + to.x * 0.6, y: chest, z: z + to.z * 0.6 };
			const { x: dirX, z: dirZ } = claw ? to : { x: way.dirX, z: way.dirZ };
			const met = shadeLands(foe, { kind, by, dirX, dirZ, point }, rule, ctx);
			if (met === "missed") continue;
			if (met === "parried") shades.turned(k, to.x, to.z, foe.index);
			else if (!claw) shades.arrived(k, met === "guarded");
			if (foe.koed) return;
		}
		// Their fire, at whoever it's for; or, sent back, at whoever called them up, if that's who's in its way.
		for (const b of [...shades.bolts]) {
			const f = b.back ? caller : foe;
			const top = topOf(f);
			const near = maths.hypot(f.pos.x - b.x, f.pos.z - b.z) < SLINGER.radius + f.def.radius;
			if (!near || b.y < f.pos.y || tearing(f)) continue;
			const point = { x: b.x, y: b.y, z: b.z };
			if (b.y > top) {
				// (Over their head: they ducked it.)
				if (f.action.kind === "duck" && !b.over)
					ctx.events.push({ type: "slip", tick: t, attacker: by, who: f.index, move: "shade", point });
				b.over = true;
				continue;
			}
			const speed = maths.hypot(b.vx, b.vz) || 1;
			const from = (b.back ? foe : caller).index;
			const on = { kind: "slinger", by: from, dirX: b.vx / speed, dirZ: b.vz / speed, point, back: b.back } as const;
			const met = shadeLands(f, on, rule, ctx);
			if (met === "missed") continue;
			if (met === "parried" && !b.back) shades.returned(b);
			else shades.spend(b, true);
			if (f.koed) return;
		}
	}

	/** Burning wrecks and fuel drums whose time has come: each blows up. */
	private explosions(ctx: CombatContext): void {
		const props = this.props;
		if (!props) return;
		for (const i of props.burnFuses()) {
			const { explodes: boom, shocks } = PROP_SPECS[props.kind(i)];
			if (shocks) this.shock(i, shocks, ctx);
			if (!boom || !props.present(i)) continue;
			const point = props.position(i);
			// (Whoever broke it did this, and whatever it sets off in its turn.)
			const by = props.brokenBy(i);
			// Whoever was carrying it has it go off in their hands.
			for (const f of this.fighters) if (f.holding === i) f.holding = -1;
			props.blownUp(i);
			ctx.events.push({
				type: "explosion",
				tick: ctx.tick,
				prop: i,
				point,
				radius: boom.radius,
				power: boom.damage / 3,
				by,
			});
			for (const f of this.fighters) this.blastFighter(f, point, boom.radius, boom.damage, by, ctx);
			this.blastProps(point, boom.radius, BLAST.propFling, BLAST.propFling * 0.8, units(boom.damage), i, by);
			this.blastWalls(point, boom.radius * BLAST.wreckShare, BLAST.debrisSpeed, by);
			// It leaves its fuel burning on the ground under it, and the wreck of it, if there's one.
			if (point.y < FIRE.low) this.fires.light({ x: point.x, y: 0, z: point.z }, -1, by);
			if (props.present(i)) this.fires.light(point, i, by);
		}
	}

	/**
	 * A junction box goes off (see SHOCK): through everyone near it with their feet on the ground (or lying on it), the one
	 * whose doing it is as much as the other; and whoever has just gone into it, on their feet or off them.
	 */
	private shock(i: number, live: NonNullable<PropSpec["shocks"]>, ctx: CombatContext): void {
		const props = this.props as Props;
		const into = this.inTheBox;
		this.inTheBox = -1;
		if (!props.present(i)) return;
		const point = props.position(i);
		const by = props.brokenBy(i);
		const { radius } = live;
		ctx.events.push({ type: "shock", tick: ctx.tick, prop: i, point, radius, by });
		for (const f of this.fighters) {
			if (f.koed) continue;
			if (f.index !== into) {
				const lying = f.action.kind === "knockdown" || f.action.kind === "getup";
				if (!f.grounded || (!lying && outOfTheWay(f))) continue;
				if (f.pos.y > point.y + SHOCK.high || point.y > f.pos.y + 2 * SHOCK.high) continue;
				if (props.distanceTo(i, { x: f.pos.x, y: Math.min(point.y, f.pos.y + 1), z: f.pos.z }) > radius) continue;
			}
			this.shocked(f, point, live, by, ctx);
		}
	}

	/** It goes through one of them: hurt, and dazed on their feet; or lying there, only hurt. */
	private shocked(
		f: FighterState,
		from: Readonly<Vec3>,
		{ damage: worth, stuns }: NonNullable<PropSpec["shocks"]>,
		by: 0 | 1 | null,
		ctx: CombatContext,
	): void {
		if (f.holding >= 0) this.putDown(f, by);
		const other = (1 - f.index) as 0 | 1;
		const dealt = hurt(f, units(worth), ctx);
		const back = maths.hypot(f.pos.x - from.x, f.pos.z - from.z) || 1;
		const dirX = (f.pos.x - from.x) / back;
		const dirZ = (f.pos.z - from.z) / back;
		const strength = strengthOf(worth);
		const mid = f.pos.y + centreOffset(f.def);
		const point = { x: f.pos.x, y: mid, z: f.pos.z };
		const down = f.hp <= 0;
		if (down) {
			f.koed = true;
			setAction(f, "launched");
			f.vel.x = (dirX * 4) / f.def.weight;
			f.vel.z = (dirZ * 4) / f.def.weight;
			f.vel.y = 4 / f.def.weight;
			f.grounded = false;
			ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: other });
		} else if (f.action.kind !== "knockdown" && f.action.kind !== "getup") {
			setAction(f, "stunned", stuns);
			f.action.shocked = true;
			f.vel.x = 0;
			f.vel.y = Math.min(0, f.vel.y);
			f.vel.z = 0;
		}
		f.hitStop = SHOCK.freeze;
		f.lastHit = { tick: ctx.tick, dirX, dirZ, strength, height: mid - f.pos.y, blocked: false, by };
		ctx.events.push({
			type: "hit",
			tick: ctx.tick,
			attacker: other,
			victim: f.index,
			by,
			move: "shock",
			damage: dealt,
			counter: false,
			launch: down,
			combo: f.comboHits,
			comboDamage: f.comboDamage,
			dazed: !down,
			point,
			strength,
		});
	}

	/**
	 * What's still burning (see FIRE): it burns whoever's in it, the one whose doing it is as much as the other, and what
	 * stands beside it for long enough goes up too, by the doing of whoever started it.
	 */
	private burn(ctx: CombatContext): void {
		const { fires, props } = this;
		fires.step();
		if (props) this.douse(ctx, props);
		if (!props || this.rules.harmlessFire) return;
		for (const f of this.fighters) {
			const last = fires.burnt[f.index];
			if (f.koed || clearOfFlames(f) || ctx.tick - last < FIRE.burn.every) continue;
			const fire = fires.list.find((b) => !b.doused && fires.short(b, f.pos, f.def.radius) < 0);
			if (!fire) continue;
			const at = { x: f.pos.x, y: f.pos.y + 0.1, z: f.pos.z };
			fires.burnt[f.index] = ctx.tick;
			// (Never the last of them: a round isn't decided by where someone happened to fall.)
			const worth = Math.round(units(FIRE.burn.damage) * (ctx.damageScale ?? 1));
			const damage = Math.min(worth, Math.max(0, f.hp - 1));
			f.hp -= damage;
			ctx.events.push({ type: "burn", tick: ctx.tick, victim: f.index, point: at, damage, by: fire.by });
		}
		for (const b of fires.list) {
			const since = b.age - FIRE.spread.after;
			if (b.doused || since < 0 || since % FIRE.spread.every !== 0) continue;
			for (let i = 0; i < props.count; i++) {
				if (i === b.prop || !props.present(i) || fires.from(b, i) > FIRE.spread.near) continue;
				if (!props.catchFire(i, FIRE.spread.fuse)) continue;
				this.propWasHit(i, props.position(i), 0.2, { damage: 0, broke: true }, b.by, FIRE.spread.fuse);
			}
		}
	}

	/** The water of a broken main puts out what's burning near it, and what's about to go up (see JET). */
	private douse(ctx: CombatContext, props: Props): void {
		const { near, by } = JET.douses;
		for (const { x, z } of this.jets.open()) {
			for (const b of this.fires.list) {
				if (this.fires.distance(b, { x, y: b.at.y, z }) > near) continue;
				if (!b.doused) ctx.events.push({ type: "doused", tick: ctx.tick, prop: b.prop, point: { ...b.at } });
				b.doused = true;
				b.age += by;
			}
			for (let i = 0; i < props.count; i++) {
				if (!props.burning(i) || !props.present(i)) continue;
				const point = props.position(i);
				if (props.distanceTo(i, { x, y: point.y, z }) <= near && props.douse(i))
					ctx.events.push({ type: "doused", tick: ctx.tick, prop: i, point });
			}
		}
	}

	/** A fighter caught in a blast (`by` whose doing): hurt and thrown clear, less the further from it (blocked, they keep their feet). */
	private blastFighter(
		f: FighterState,
		point: Vec3,
		radius: number,
		worth: number,
		by: 0 | 1 | null,
		ctx: CombatContext,
	): void {
		if (outOfTheWay(f)) return;
		const mid = f.pos.y + centreOffset(f.def);
		let dx = f.pos.x - point.x;
		let dz = f.pos.z - point.z;
		const flat = maths.hypot(dx, dz);
		const d = maths.hypot(flat, mid - point.y);
		if (d > radius + f.def.radius) return;
		if (flat > 1e-3) {
			dx /= flat;
			dz /= flat;
		} else {
			const fwd = forwardOf(f);
			dx = -fwd.x;
			dz = -fwd.z;
		}
		const falloff = 1 - (1 - BLAST.edge) * Math.min(1, d / radius);
		const facing = forwardOf(f);
		const front = -(dx * facing.x + dz * facing.z) > 0.17;
		const other = (1 - f.index) as 0 | 1;
		const hitAt = { x: f.pos.x, y: mid, z: f.pos.z };
		const strength = Math.min(1, 0.5 + 0.5 * falloff);
		f.hitStop = 8;
		if (front && f.grounded && (f.action.kind === "guard" || f.action.kind === "blockstun")) {
			chip(f, units(worth) * falloff * BLAST.guarded * (ctx.damageScale ?? 1));
			setAction(f, "blockstun", 22);
			f.vel.x = dx * 5;
			f.vel.z = dz * 5;
			wearGuard(f, worth * falloff, ctx.tick);
			ctx.events.push({
				type: "block",
				tick: ctx.tick,
				attacker: other,
				victim: f.index,
				move: "explosion",
				point: hitAt,
				strength,
				...guardSays(f),
			});
			return;
		}
		// (Whatever they were carrying is dropped.)
		if (f.holding >= 0) this.putDown(f, by);
		const dealt = hurt(f, units(worth) * falloff, ctx);
		setAction(f, "launched");
		f.vel.x = (dx * BLAST.fling[0] * falloff) / f.def.weight;
		f.vel.z = (dz * BLAST.fling[0] * falloff) / f.def.weight;
		f.vel.y = (BLAST.fling[1] * (0.6 + 0.4 * falloff)) / f.def.weight;
		f.grounded = false;
		if (f.hp <= 0) {
			f.koed = true;
			ctx.events.push({ type: "ko", tick: ctx.tick, victim: f.index, winner: other });
		}
		f.lastHit = { tick: ctx.tick, dirX: dx, dirZ: dz, strength, height: mid - f.pos.y, blocked: false, by };
		ctx.events.push({
			type: "hit",
			tick: ctx.tick,
			attacker: other,
			victim: f.index,
			by,
			move: "explosion",
			damage: dealt,
			counter: false,
			launch: true,
			combo: f.comboHits,
			comboDamage: f.comboDamage,
			point: hitAt,
			strength,
		});
	}

	/**
	 * The nearest thing they can lift, no further off them than this (metres; -1: nothing). And something only a stronger
	 * one could, there too.
	 */
	private nearestLift(f: Readonly<FighterState>, within: number): { best: number; heavy: number } {
		const props = this.props as Props;
		let best = -1;
		let bestD = f.def.radius + within;
		let heavy = -1;
		const feet = { x: f.pos.x, y: f.pos.y + 0.4, z: f.pos.z };
		for (let i = 0; i < props.count; i++) {
			if (!props.loose(i)) continue;
			const kind = props.kind(i);
			const can = canLift(kind, f.def);
			if (!can && PROP_SPECS[kind].lift === "no") continue;
			const d = props.distanceTo(i, feet);
			if (d > (can ? bestD : f.def.radius + within)) continue;
			if (!can) heavy = i;
			else {
				best = i;
				bestD = d;
			}
		}
		return { best, heavy };
	}

	/**
	 * What a press of Grab would pick up for them from where they stand, for the player to be told (-1: nothing; nor is
	 * a bystander said to be there for it). Or, with `within`, the nearest thing to be had for the walk.
	 */
	liftable(f: FighterState, within?: number): number {
		const opp = this.fighters[f.index === 0 ? 1 : 0];
		if (!this.props || f.holding >= 0 || !f.grounded || f.action.kind !== "free") return -1;
		if (within === undefined) {
			if (this.nearEnoughToGrab(f, opp)) return -1;
			// (On their way at the opponent, it would be a pounce.)
			const pace = maths.hypot(f.vel.x, f.vel.z);
			if (pace > 1 && wantsPounce(f, opp, f.vel.x / pace, f.vel.z / pace)) return -1;
		}
		const { best } = this.nearestLift(f, within ?? THROW.reach);
		return best >= 0 && this.props.personOf(best) < 0 ? best : -1;
	}

	/** Is Grab for the opponent, from there, and not for whatever's lying about? (Lying there, if it's to be the ankle.) */
	private nearEnoughToGrab(f: FighterState, opp: FighterState): boolean {
		if (opp.action.kind === "knockdown") return byTheAnkle(f, opp, (p, x, z, max) => this.solidAlong(p, x, z, max));
		return maths.hypot(opp.pos.x - f.pos.x, opp.pos.z - f.pos.z) < THROW.clearOf;
	}

	/**
	 * Pick up the nearest prop the fighter can lift, unless the opponent is close enough to grab instead: where it is and
	 * how it lies, and the way they turn to it.
	 */
	private pickUp(f: FighterState, opp: FighterState): Lifted | null {
		const props = this.props;
		if (!props || f.holding >= 0) return null;
		if (this.nearEnoughToGrab(f, opp)) return null;
		const { best, heavy } = this.nearestLift(f, THROW.reach);
		if (best < 0) {
			if (heavy >= 0) refuse(f, "lift", "heavy", { tick: this.tick, events: this.events }, 0, heavy);
			return null;
		}
		// (A bystander becomes a prop the moment they're picked up.)
		props.summon(best);
		const at = props.position(best);
		const lay = props.lay(best);
		const near = props.nearest(best, { x: f.pos.x, y: f.pos.y + 0.4, z: f.pos.z });
		// (They turn to it as they bend for it: see holdProps.)
		const way = squareOn(props.kind(best), lay, near, at, f.pos);
		this.takeHold(f, best, lay, way);
		this.events.push({ type: "propLift", tick: this.tick, who: f.index, prop: best });
		return { ...at, lay, way };
	}

	/** It's in their hands from now on: how it lay, and the way they'll be facing with it. */
	private takeHold(f: FighterState, i: number, lay: Readonly<Quat>, way: number): void {
		const props = this.props as Props;
		props.lift(i, f.index);
		f.holding = i;
		f.holdingKind = props.kind(i);
		f.shield = 0;
		f.shieldTook = 0;
		f.holdingTurn = onTheArm(f.holdingKind) ? armTurn(f, lay) : heldTurn(props.kind(i), lay, props.yaw(i), way);
		f.holdingPerson = props.personOf(i) >= 0;
		props.placed(i, f.heldAt);
		f.heldWas.set(f.heldAt);
	}

	/** Where a fighter holds a bystander: up by the neck, at arm's length, feet off the ground (on the way there, lifting them). */
	private neckPoint(f: FighterState, who: Readonly<Person>): Vec3 {
		const props = this.props as Props;
		const s = bodyScale(f.def);
		const fwd = forwardOf(f);
		const at = {
			x: f.pos.x + fwd.x * THROW.neck.reach * s,
			y: f.pos.y + THROW.neck.height * s - THROW.neck.at * who.scale + props.half(f.holding).y,
			z: f.pos.z + fwd.z * THROW.neck.reach * s,
		};
		const from = f.action.lifted ?? f.action.caught;
		if (f.action.kind !== "lift" || !from) return at;
		const t = Math.min(1, f.action.frame / f.action.duration);
		const k = t * t * (3 - 2 * t);
		return { x: from.x + (at.x - from.x) * k, y: from.y + (at.y - from.y) * k, z: from.z + (at.z - from.z) * k };
	}

	/** Put what they hold where their hands have it this tick, over their head or on its way there. False if a wall keeps it from them. */
	private holdIt(f: FighterState): boolean {
		const i = f.holding;
		const a = f.action;
		const yaw = f.facing + f.holdingTurn;
		if (onTheArm(f.holdingKind)) {
			let has = onArm(f);
			if (a.kind === "lift" && a.lifted) has = takenUp(f, a.lifted, a.lifted.lay, a.frame / a.duration);
			else if (a.kind === "lift" && a.caught) {
				// (Out of the air, it's straight onto their arm.)
				has = takenUp(f, a.caught, a.caught.lay, sinceCaught(f) / (CATCH.freeze + CATCH.take), 0);
			}
			return this.carryTo(i, has.at, yaw, has.q);
		}
		if (a.kind === "lift" && a.lifted) {
			const { at, q } = liftedAt(f, a.lifted, a.frame / a.duration);
			return this.carryTo(i, at, yaw, q);
		}
		if (a.kind === "lift" && a.caught) {
			const since = sinceCaught(f);
			const q = carriedAs(f.holdingKind ?? "crate", yaw);
			return this.carryTo(i, caughtAt(f, a.caught, since), yaw, between(a.caught.lay, q, caughtGone(since).into));
		}
		if (a.kind === "throwProp" && f.holdingKind && PROP_SPECS[f.holdingKind].slung) {
			const { at, q } = slungAt(f);
			return this.carryTo(i, at, yaw, q);
		}
		return this.carryTo(i, heldUp(f, 2 * centreOffset(f.def)), yaw);
	}

	/** Nothing in their hands any more. */
	private emptyHands(f: FighterState): void {
		f.holding = -1;
		f.holdingKind = null;
		f.shield = 0;
	}

	/** Carried props go with their fighter; one knocked out of their hands falls. */
	private holdProps(ctx: CombatContext): void {
		const props = this.props;
		if (!props) return;
		for (const f of this.fighters) {
			const i = f.holding;
			if (i < 0) continue;
			const k = f.action.kind;
			if (!props.present(i) || props.heldBy(i) !== f.index) {
				this.emptyHands(f);
				if (k === "lift" || k === "carry" || k === "throwProp") f.action = freeAction();
				continue;
			}
			if (k === "swing") {
				this.swingOn(f, ctx);
				continue;
			}
			// (Back over their head after a swing.)
			if (k === "carry" && f.action.frame <= 1) props.swinging(i, false);
			// Turning to it while bending to pick it up (at their usual turning speed).
			const { lifted } = f.action;
			if (k === "lift" && lifted) {
				const { x, y, z } = f.pos;
				faceToward(f, { x: x + maths.sin(lifted.way), y, z: z + maths.cos(lifted.way) });
			}
			const who = this.crowd?.people[props.personOf(i)];
			// (On the arm, it stays there behind a guard: it's what does the guarding.)
			const up = shielded(f);
			f.shield = Math.min(1, Math.max(0, f.shield + (up ? 1 / SHIELD.raise : -1 / SHIELD.lower)));
			if (f.shieldTook > 0) this.wearShield(f);
			if (f.holding < 0) continue;
			if (k !== "lift" && k !== "carry" && k !== "throwProp" && !up) this.putDown(f, this.stoppedBy(f));
			// (Someone held by the neck faces whoever has them.)
			else if (who) props.carry(i, this.neckPoint(f, who), f.facing + Math.PI);
			else if (!this.holdIt(f)) {
				// A wall kept it from them: it's out of their hands, where it is.
				props.release(i, { x: 0, y: 0, z: 0 }, f.index, this.tick, false);
				this.emptyHands(f);
				f.action = freeAction();
			}
			if (f.holding < 0) continue;
			f.heldWas.set(f.heldAt);
			props.placed(i, f.heldAt);
		}
	}

	/**
	 * What a cover held up for a shield has stopped (see SHIELD): it's that much the worse for it, and in the end it cracks
	 * right through. Something heavy enough at once knocks it off their arm.
	 */
	private wearShield(f: FighterState): void {
		const props = this.props as Props;
		const i = f.holding;
		const worth = f.shieldTook;
		f.shieldTook = 0;
		const by = (1 - f.index) as 0 | 1;
		const point = props.position(i);
		const hit = props.hit(i, point, { x: 0, y: 0, z: 0 }, units(worth));
		this.propWasHit(i, point, strengthOf(worth), hit, by);
		if (!hit.broke) {
			if (worth < SHIELD.drops) return;
			// Up off their arm, and away to that side of them.
			const { x, z } = forwardOf(f);
			props.release(i, { x: z * 3 - x * 1.5, y: 4, z: -x * 3 - z * 1.5 }, f.index, this.tick, false);
		}
		this.emptyHands(f);
	}

	/**
	 * Swinging what they've picked up (see SWINGS). It goes along its path by hand, too fast for the physics to say
	 * what's in its way, so that's worked out here, a part of the tick at a time: standing walls and the arena's own keep
	 * it from being wound back any further, and on its way round it breaks through what it can and is stopped by the
	 * rest; loose things are sent flying, once each; and then there's whoever it's meant for.
	 */
	private swingOn(f: FighterState, ctx: CombatContext): void {
		const props = this.props as Props;
		const i = f.holding;
		const a = f.action;
		const kind = a.swung;
		const s = kind && swingOf(kind);
		if (!kind || !s) {
			this.putDown(f);
			return;
		}
		props.swinging(i, true);
		const now = swingFrame(f);
		const put = (at: number) => {
			const swung = swungAt(f, kind, at);
			props.place(i, swung.at, swung.q);
			return swung;
		};
		// (Only what's built is in its way going back, as it is to something carried: it goes past anything loose.)
		const clear = (at: number) => this.swingMeets(i, swungAt(f, kind, at)).every((m) => m.prop !== undefined);
		if (now <= s.startup) {
			// Wound back, as far as there's room for it.
			if (!clear(now)) {
				const was = Math.min(a.checked?.wound ?? 1, Math.max(0, now - 1) / s.startup);
				let k = 1;
				for (; k > -0.1; k -= 0.25) {
					a.checked = { wound: was * Math.max(0, k) };
					if (clear(now)) break;
				}
				if (k <= -0.1) {
					// (No room for it at all: it's out of their hands.)
					this.putDown(f);
					f.action = freeAction();
					return;
				}
			}
			put(now);
			return;
		}
		if (now > s.startup + s.active) {
			// Back up over their head. (Something in its way: they let go of it.)
			if (clear(now)) put(now);
			else this.putDown(f);
			return;
		}
		// On its way. (Once it's been stopped it stays where that was.)
		const opp = this.fighters[1 - f.index] as FighterState;
		const from = Math.max(s.startup, now - 1);
		let was = from;
		for (let n = 1; n <= SWING_STEPS && a.checked?.stopped === undefined; n++) {
			const at = from + ((now - from) * n) / SWING_STEPS;
			const swung = swungAt(f, kind, at);
			if (this.swingThrough(f, i, kind, swung, was)) {
				a.checked = { ...a.checked, stopped: (was - s.startup) / s.active };
				break;
			}
			if (!a.connected && this.swingTouches(i, swung, opp)) {
				// (The moment it touches them: it's held on that.)
				let on = at;
				let off = was;
				for (let m = 0; m < 5; m++) {
					const mid = (off + on) / 2;
					if (this.swingTouches(i, swungAt(f, kind, mid), opp)) on = mid;
					else off = mid;
				}
				if (this.swingLandsOn(f, opp, i, kind, off, ctx)) return;
			}
			was = at;
		}
		if (f.holding !== i) return;
		const swung = put(now);
		if (now >= s.startup + s.active && s.how !== "round") this.swingDown(f, i, kind, swung);
	}

	/** Swung, it has reached the opponent, on this frame (whole or part). True if that's the end of it for this tick. */
	private swingLandsOn(
		f: FighterState,
		opp: FighterState,
		i: number,
		kind: PropKind,
		frame: number,
		ctx: CombatContext,
	): boolean {
		const props = this.props as Props;
		const s = swingOf(kind) as NonNullable<ReturnType<typeof swingOf>>;
		const a = f.action;
		const swung = swungAt(f, kind, frame);
		const chest = { x: opp.pos.x, y: opp.pos.y + 1.35 * centreOffset(opp.def), z: opp.pos.z };
		const point = this.swingNearest(i, swung, chest);
		const came = swingOnto(f, opp, kind, point, swung, props.mass(i), ctx);
		if (!came) return false;
		props.put(i, swung.at, swung.q);
		const { way, out } = swung;
		const until = ctx.tick + f.hitStop + 1;
		if (came === "parry") {
			// Turned aside, and out of their hands: back past whoever swung it.
			this.emptyHands(f);
			props.leave(
				i,
				{ x: way.x * 3 - out.x * 2, y: 3, z: way.z * 3 - out.z * 2 },
				{ x: 0, y: 4, z: 0 },
				f.index,
				until,
			);
			return true;
		}
		a.behind = a.frame - frame;
		const progress = (frame - s.startup) / s.active;
		if (came === "block") a.checked = { ...a.checked, stopped: progress };
		else a.checked = { ...a.checked, landed: progress };
		if (s.how === "down") {
			// Down on them, and on after them, as a thrown car goes on.
			this.emptyHands(f);
			const on = came === "hit" ? 3.5 : 1;
			props.leave(
				i,
				{ x: out.x * on, y: -1.5, z: out.z * on },
				{ x: out.z * 0.8, y: 0, z: -out.x * 0.8 },
				f.index,
				until,
			);
		}
		const strength = strengthOf(s.damage);
		const spent = s.how === "over" ? BROKEN_OVER : SWUNG.wear;
		const hit = props.wear(i, point, units(spent));
		this.propWasHit(i, point, strength, { damage: hit.damage, broke: hit.broke && !isPost(kind) }, f.index);
		if (hit.broke && f.holding === i) {
			// (Smashed; or a post, bent double: no more use.)
			this.emptyHands(f);
			if (props.present(i)) props.leave(i, { x: way.x * 4, y: 2, z: way.z * 4 }, { x: 0, y: 5, z: 0 }, f.index, until);
		}
		return true;
	}

	/** Brought down on nobody: a crate breaks on the ground, and a car is left where it is. */
	private swingDown(f: FighterState, i: number, kind: PropKind, swung: Readonly<Swung>): void {
		const props = this.props as Props;
		const over = swingOf(kind)?.how === "over";
		const landed = f.action.checked?.stopped === undefined;
		this.emptyHands(f);
		props.put(i, swung.at, swung.q);
		props.release(i, { x: 0, y: 0, z: 0 }, f.index, this.tick, false);
		if (!landed) return;
		const point = { x: swung.at.x, y: f.pos.y, z: swung.at.z };
		const strength = landsAs(kind, 1);
		this.events.push({ type: "propLand", tick: this.tick, prop: i, point, strength, by: f.index });
		const hit = props.hit(i, point, { x: 0, y: 0, z: 0 }, units(over ? BROKEN_OVER : SWUNG.wear));
		this.propWasHit(i, point, strength, hit, f.index);
	}

	/**
	 * What something swung meets, there: walls it breaks through (a few chunks of them: `SWUNG.holes`), other props sent
	 * flying. True if it's stopped by it: the arena's own walls, more of a building than it can break, a car. (`before`
	 * is the frame it was last clear on.)
	 */
	private swingThrough(f: FighterState, i: number, kind: PropKind, swung: Readonly<Swung>, before: number): boolean {
		const s = swingOf(kind);
		const props = this.props;
		if (!s || !props) return false;
		const a = f.action;
		const { way } = swung;
		const meets = this.swingMeets(i, swung, a.swept);
		let stopped = false;
		let wall: Vec3 | null = null;
		for (const m of meets) {
			const middle = m.prop === undefined ? m.at : props.position(m.prop);
			const point = this.swingNearest(i, swung, middle);
			if (m.prop !== undefined) {
				// (Once each a swing. Something light goes; a car hardly notices, and nor does a post in the ground till it snaps.)
				a.swept ??= [];
				a.swept.push(m.prop);
				const mass = props.mass(m.prop);
				const push = Math.min(mass, SWUNG.stops / 2) * s.shove;
				const hit = props.hit(
					m.prop,
					point,
					{ x: way.x * push, y: push * 0.25, z: way.z * push },
					units(s.damage * 0.6),
				);
				this.propWasHit(m.prop, point, strengthOf(s.damage), hit, f.index);
				if (mass > SWUNG.stops) stopped = true;
				continue;
			}
			if (m.chunk !== undefined && s.breaks > 0 && (a.holes ?? 0) < SWUNG.holes) {
				// (One already gone with the last.)
				if (this.destruction?.state(m.chunk) !== INTACT) continue;
				a.holes = (a.holes ?? 0) + 1;
				if (this.smashAt(point, way, s.breaks, f.index) > 0 && this.destruction?.state(m.chunk) !== INTACT) continue;
			}
			stopped = true;
			wall = point;
		}
		if (!stopped) return false;
		f.hitStop = Math.max(f.hitStop, PROP_HITSTOP);
		a.connected = true;
		if (wall) {
			const back = { x: -way.x, y: 0, z: -way.z };
			const l = maths.hypot(back.x, back.z) || 1;
			const normal = { x: back.x / l, y: 0, z: back.z / l };
			this.events.push({
				type: "wallCrack",
				tick: this.tick,
				point: wall,
				normal,
				strength: 0.2 + 0.4 * strengthOf(s.damage),
			});
		}
		const at = wall ?? swung.at;
		const hit = props.wear(i, at, units(s.how === "over" ? BROKEN_OVER : SWUNG.wear));
		this.propWasHit(i, at, strengthOf(s.damage), { damage: hit.damage, broke: hit.broke && !isPost(kind) }, f.index);
		if (hit.broke) {
			this.emptyHands(f);
			if (props.present(i)) {
				// (From where it had got to, not in what stopped it.)
				const short = swungAt(f, kind, before);
				props.put(i, short.at, short.q);
				props.leave(
					i,
					{ x: -way.x * 2, y: 1, z: -way.z * 2 },
					{ x: 0, y: -3, z: 0 },
					f.index,
					this.tick + f.hitStop + 1,
				);
			}
		}
		return true;
	}

	/** Everything solid that something swung is in, there: walls (a building's chunks, the arena's own), and other props (but not these). */
	private swingMeets(
		i: number,
		swung: Readonly<Swung>,
		but?: readonly number[],
	): { chunk?: number; prop?: number; at: Vec3 }[] {
		const props = this.props as Props;
		const half = props.half(i);
		const handles: number[] = [];
		this.world.intersectionsWithShape(
			swung.at,
			swung.q,
			new RAPIER.Cuboid(half.x - CARRY.skin, half.y - CARRY.skin, half.z - CARRY.skin),
			(c) => {
				handles.push(c.handle);
				return true;
			},
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
		);
		// (In a fixed order, whatever order the physics came on them in.)
		handles.sort((x, y) => x - y);
		const out: { chunk?: number; prop?: number; at: Vec3 }[] = [];
		const d = this.destruction;
		for (const h of handles) {
			const prop = props.propOf(h);
			if (prop !== undefined) {
				if (prop !== i && props.present(prop) && !but?.includes(prop)) out.push({ prop, at: swung.at });
				continue;
			}
			if (this.arenaWalls.has(h)) {
				out.push({ at: this.world.getCollider(h)?.translation() ?? swung.at });
				continue;
			}
			const chunk = d?.chunkOf(h);
			// (Furniture flies, and rubble is no hindrance.)
			if (chunk !== undefined && d?.state(chunk) === INTACT) out.push({ chunk, at: d.def(chunk).center });
		}
		return out;
	}

	/** Is something swung on a fighter, there? Its box against the line up the middle of them. */
	private swingTouches(i: number, swung: Readonly<Swung>, f: Readonly<FighterState>): boolean {
		const props = this.props as Props;
		const place = this.swungPlace(swung);
		const r = f.def.radius + SWUNG.touch;
		let from = f.pos.y + f.def.radius;
		let to = f.pos.y + 2 * centreOffset(f.def) - f.def.radius;
		const p = this.probe;
		p.x = f.pos.x;
		p.z = f.pos.z;
		const away = (y: number) => {
			p.y = y;
			return props.distanceFrom(i, place, p);
		};
		// (It's convex: one height is nearest, found by thirds.)
		for (let n = 0; n < 10; n++) {
			const third = (to - from) / 3;
			const a = away(from + third);
			const b = away(to - third);
			if (Math.min(a, b) <= r) return true;
			if (a < b) to -= third;
			else from += third;
		}
		return false;
	}

	/** The nearest point of something swung to a place. */
	private swingNearest(i: number, swung: Readonly<Swung>, to: Readonly<Vec3>): Vec3 {
		return nearestOn((this.props as Props).half(i), swung.at, swung.q, to);
	}

	/** Where something swung is, as the props keep places. */
	private swungPlace({ at, q }: Readonly<Swung>): Float32Array {
		const o = this.swungBox;
		o[0] = at.x;
		o[1] = at.y;
		o[2] = at.z;
		o[3] = q.x;
		o[4] = q.y;
		o[5] = q.z;
		o[6] = q.w;
		return o;
	}

	/** How far from over its carrier's head a prop can be and still be in their hands (along the ground). */
	private carrySlack(i: number): number {
		const half = (this.props as Props).halfHeld(i);
		return Math.max(CARRY.least, Math.min(half.x, half.z) - CARRY.margin);
	}

	/**
	 * Move a carried prop to where it's held (`at`, pointing along `yaw`), as
	 * far as walls let it. What a fighter carries is solid to the arena's
	 * walls and to buildings, like they are: against one it stays where it
	 * fits, sliding along it, and keeps the way it points while turning would
	 * put it in the wall. (It's a kinematic body, which the physics would move
	 * through anything.) Returns false if that leaves it too far from their
	 * hands to be held. (`lying`: how it's to lie, on its way up into their hands, where it's level.)
	 */
	private carryTo(i: number, at: Vec3, yaw: number, lying?: Readonly<Quat>): boolean {
		const props = this.props as Props;
		const half = props.half(i);
		const pos = props.position(i);
		let lay = props.lay(i);
		const shape = new RAPIER.Cuboid(half.x - CARRY.skin, half.y - CARRY.skin, half.z - CARRY.skin);
		if (!this.carryAlong(pos, lay, shape, at.x, at.y, at.z)) {
			// Stopped: what's left of the way, a direction at a time (so it slides along what stopped it).
			this.carryAlong(pos, lay, shape, pos.x, at.y, pos.z);
			this.carryAlong(pos, lay, shape, at.x, pos.y, pos.z);
			this.carryAlong(pos, lay, shape, pos.x, pos.y, at.z);
		}
		// It turns to the way they face, no faster than `CARRY.turn` (they turn slower than that, so it
		// keeps up; after a wall has held it back it comes round, not snaps round), and only into room.
		const to = lying ?? carriedAs(props.kind(i), yaw);
		const turn = turnBetween(lay, to);
		const next = turn <= CARRY.turn ? to : between(lay, to, CARRY.turn / turn);
		if (turn > 1e-6) {
			// (Turned, it must be as far off a wall as moving leaves it: a wall's chunks are a little
			// smaller than the wall drawn, so only touching them is already in it.)
			const room = CARRY.gap - CARRY.skin;
			const inTheWay = this.world.intersectionWithShape(
				pos,
				next,
				new RAPIER.Cuboid(half.x + room, half.y + room, half.z + room),
				RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
				undefined,
				undefined,
				undefined,
				(c) => this.stopsCarried(c.handle),
			);
			if (!inTheWay) lay = next;
		}
		const off = maths.hypot(at.x - pos.x, at.z - pos.z);
		if (off > this.carrySlack(i) + CARRY.lost || Math.abs(at.y - pos.y) > CARRY.low + CARRY.lost) return false;
		props.place(i, pos, lay);
		return true;
	}

	/**
	 * Move a carried prop's place (`pos`, changed here) straight to a point,
	 * or as far that way as it can go before a wall. Returns whether it got there.
	 */
	private carryAlong(
		pos: Vec3,
		rot: { x: number; y: number; z: number; w: number },
		shape: InstanceType<typeof RAPIER.Cuboid>,
		x: number,
		y: number,
		z: number,
	): boolean {
		const dx = x - pos.x;
		const dy = y - pos.y;
		const dz = z - pos.z;
		const far = maths.hypot(dx, dy, dz);
		// (One already in a wall, lifted from beside it, can still come out of it: only going in is stopped.)
		const hit =
			far < 1e-6
				? null
				: this.world.castShape(
						pos,
						rot,
						{ x: dx, y: dy, z: dz },
						shape,
						CARRY.gap,
						1,
						false,
						RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
						undefined,
						undefined,
						undefined,
						(c) => this.stopsCarried(c.handle),
					);
		if (!hit) {
			pos.x = x;
			pos.y = y;
			pos.z = z;
			return true;
		}
		// (The cast stops it the gap short of what it met. A little shorter still, measured square to that,
		// so that sliding along a wall from here it starts clear of the gap, not on its edge.)
		const n = hit.normal1;
		const square = Math.max(0.1, -(dx * n.x + dy * n.y + dz * n.z) / far);
		const share = Math.max(0, hit.time_of_impact * far - CARRY.clear / square) / far;
		pos.x += dx * share;
		pos.y += dy * share;
		pos.z += dz * share;
		return false;
	}

	/** Does a collider stop what a fighter carries? The arena's walls and blocks, and a building's standing chunks. */
	private stopsCarried(handle: number): boolean {
		if (this.arenaWalls.has(handle)) return true;
		const d = this.destruction;
		const chunk = d?.chunkOf(handle);
		return d !== null && d !== undefined && chunk !== undefined && d.state(chunk) === INTACT;
	}

	/**
	 * A fighter can't walk on past where their hands would leave what they
	 * carry: with it held back by a wall as far as it can be (`carrySlack`),
	 * the part of their move that takes them further from it is dropped.
	 */
	private tethered(f: FighterState, want: Vec3): Vec3 {
		const props = this.props;
		const i = f.holding;
		if (!props || i < 0 || (f.action.kind !== "carry" && f.action.kind !== "throwProp")) return want;
		// (By the neck, or on the arm, it isn't over them to begin with.)
		if (f.holdingPerson || onTheArm(f.holdingKind)) return want;
		const p = props.position(i);
		const lx = f.pos.x - p.x;
		const lz = f.pos.z - p.z;
		const off = maths.hypot(lx, lz);
		if (off < this.carrySlack(i)) return want;
		const further = (want.x * lx + want.z * lz) / off;
		if (further <= 0) return want;
		return { x: want.x - (lx / off) * further, y: want.y, z: want.z - (lz / off) * further };
	}

	/**
	 * Throw the held prop in an arc that comes down on the opponent's chest, or a little ahead of them on the move: at
	 * the head, if it's light, and a drum of fuel at their feet. (A cover flies flat; and a motorbike goes along the ground.)
	 */
	private throwAt(f: FighterState, opp: FighterState): void {
		const props = this.props;
		const i = f.holding;
		if (!props || i < 0) return;
		const from = props.position(i);
		const to = { x: opp.pos.x, y: opp.pos.y + centreOffset(opp.def) * 1.1, z: opp.pos.z };
		const { half, mass, throwSpeed, bursts, shield, slung } = PROP_SPECS[props.kind(i)];
		let past = 0;
		if (slung) {
			this.sling(f, opp, i);
			return;
		}
		if (bursts) {
			// (It goes off on whatever it meets, so that's them or the ground by them. At the head, it was over someone who
			// ducked or stepped back, and off down the street.)
			to.y = opp.pos.y + half.x;
		} else if (mass <= CATCH.mass && !f.holdingPerson) {
			// At the head, with the light things, so that they go over someone who ducks (see CATCH): clear of all of them,
			// to their far side. (It goes over and over as it flies, so it's as deep as it is from corner to corner.)
			const deep = shield ? half.y : maths.hypot(half.y, half.z);
			to.y = Math.max(to.y, opp.pos.y + DUCK.tall * bodyScale(opp.def) + deep + CATCH.clear);
			past = opp.def.radius + deep;
		}
		const { vel } = aim(from, to, opp, throwSpeed, f.facing, past);
		props.release(i, vel, f.index, this.tick, true);
		this.emptyHands(f);
		this.events.push({ type: "propThrow", tick: this.tick, who: f.index, prop: i });
	}

	/**
	 * Slung down at the street in front of them, to slide on into their legs (see SLING): over onto its side as it goes,
	 * and round till it's broadside on.
	 */
	private sling(f: FighterState, opp: FighterState, i: number): void {
		const props = this.props as Props;
		const { half, throwSpeed } = PROP_SPECS[props.kind(i)];
		const from = props.position(i);
		const x = opp.pos.x - from.x;
		const z = opp.pos.z - from.z;
		const d = maths.hypot(x, z) || 1;
		const [near, far] = SLING.lands;
		// (Right in front of them, it's at the ground just short of them.)
		const lands = Math.min(Math.max(near, Math.min(far, d * SLING.share)), Math.max(0.5, d - opp.def.radius - half.y));
		const to = { x: from.x + (x / d) * lands, y: f.pos.y + half.x + 0.03, z: from.z + (z / d) * lands };
		const { dir, vel } = aim(from, to, opp, throwSpeed, f.facing);
		// Lying on its side, its length across the way it's going: whichever way over and round is less of a turn.
		const yaw = maths.atan2(dir.x, dir.z);
		const lay = props.lay(i);
		let turn: Vec3 = { x: 0, y: 0, z: 0 };
		let least = Number.POSITIVE_INFINITY;
		for (const over of [1, -1]) {
			for (const round of [1, -1]) {
				const s = Math.SQRT1_2;
				const q = turned(carriedAs("bike", yaw + (round * Math.PI) / 2), { x: 0, y: 0, z: s * over, w: s });
				const by = turnFrom(lay, q);
				const much = maths.hypot(by.x, by.y, by.z);
				if (much < least - 1e-6) {
					least = much;
					turn = by;
				}
			}
		}
		// (All but there as it leaves their hands: what's left of it goes on the way down.)
		const time = Math.max(0.08, lands / throwSpeed);
		props.release(i, vel, f.index, this.tick, true, { x: turn.x / time, y: turn.y / time, z: turn.z / time });
		this.emptyHands(f);
		this.events.push({ type: "propThrow", tick: this.tick, who: f.index, prop: i });
	}

	/**
	 * Something light lying loose at a fighter's feet, between them and an opponent who's out of reach of a kick (see
	 * PUNT): which, how fast they step (m/s) to be behind it as the foot gets there, and where on it that lands. The
	 * nearest, if there's more.
	 */
	private puntable(f: FighterState, opp: FighterState): { prop: number; x: number; z: number; at: Vec3 } | null {
		const props = this.props;
		const tx = opp.pos.x - f.pos.x;
		const tz = opp.pos.z - f.pos.z;
		const far = maths.hypot(tx, tz);
		if (!props || far < PUNT.clearOf) return null;
		const feet = { x: f.pos.x, y: f.pos.y + 0.3, z: f.pos.z };
		let best = -1;
		let bestD = f.def.radius + PUNT.reach;
		for (let i = 0; i < props.count; i++) {
			if (!props.kickable(i)) continue;
			const d = props.distanceTo(i, feet);
			if (d > bestD) continue;
			const p = props.position(i);
			const x = p.x - f.pos.x;
			const z = p.z - f.pos.z;
			const l = maths.hypot(x, z);
			// (On the way to them, and not past them. Right on top of it, any way will do.)
			if (l > 0.1 && (x * tx + z * tz) / (l * far) < PUNT.toward) continue;
			if (maths.hypot(opp.pos.x - p.x, opp.pos.z - p.z) < 0.6) continue;
			best = i;
			bestD = d;
		}
		if (best < 0) return null;
		// To the far side of it from them.
		const p = props.position(best);
		const ax = opp.pos.x - p.x;
		const az = opp.pos.z - p.z;
		const a = maths.hypot(ax, az) || 1;
		const out = this.reachOf(best, -ax / a, -az / a) + f.def.radius + PUNT.near;
		const sx = p.x - (ax / a) * out - f.pos.x;
		const sz = p.z - (az / a) * out - f.pos.z;
		const speed = Math.min(1, (PUNT.step * PUNT.at * DT) / (maths.hypot(sx, sz) || 1)) / (PUNT.at * DT);
		const x = sx * speed;
		const z = sz * speed;
		const foot = { x: f.pos.x + x * PUNT.at * DT, y: f.pos.y + 0.24 * bodyScale(f.def), z: f.pos.z + z * PUNT.at * DT };
		return { prop: best, x, z, at: props.nearest(best, foot) };
	}

	/** How far a prop reaches from its middle along the ground, that way (a unit vector). */
	private reachOf(i: number, x: number, z: number): number {
		const props = this.props as Props;
		const p = props.position(i);
		const far = props.nearest(i, { x: p.x + x * 5, y: p.y, z: p.z + z * 5 });
		return maths.hypot(far.x - p.x, far.z - p.z);
	}

	/** Kick what's at their feet at the opponent (see PUNT): a shot at the middle of them, a little ahead of them on the move. */
	private punt(f: FighterState, opp: FighterState, i: number): void {
		const props = this.props;
		if (!props || i < 0 || !props.kickable(i)) return;
		const feet = { x: f.pos.x, y: f.pos.y + 0.3, z: f.pos.z };
		// (It has gone from there, or they never got to it.)
		if (props.distanceTo(i, feet) > f.def.radius + PUNT.reach) return;
		const from = props.position(i);
		const speed = PROP_SPECS[props.kind(i)].throwSpeed * PUNT.speed * runBoost(f.action.runUp ?? 0).knockback;
		const to = { x: opp.pos.x, y: opp.pos.y + PUNT.high * 2 * centreOffset(opp.def), z: opp.pos.z };
		const { dir, vel } = aim(from, to, opp, speed);
		f.action.connected = true;
		f.hitStop = PUNT.freeze;
		// (End over end.)
		const spin = { x: dir.z * 7, y: 1.5, z: -dir.x * 7 };
		props.kick(i, vel, spin, f.index, this.tick + PUNT.freeze + 1, PUNT.force);
		this.events.push({ type: "propThrow", tick: this.tick, who: f.index, prop: i, kicked: true });
	}

	/** Set the held prop down (or let it fall, if knocked out of their hands: `by` whoever's doing that was). */
	private putDown(f: FighterState, by: 0 | 1 | null = f.index): void {
		const props = this.props;
		const i = f.holding;
		if (!props || i < 0) return;
		const fwd = forwardOf(f);
		props.release(i, { x: fwd.x * 1.5, y: 0.5, z: fwd.z * 1.5 }, f.index, this.tick, false);
		this.emptyHands(f);
		if (by !== null && by !== f.index) this.saved(props.personOf(i), by, "freed");
	}

	/** Whose doing it is that they've stopped what they were at: the other one's, if they've just been hit or grabbed. */
	private stoppedBy(f: Readonly<FighterState>): 0 | 1 | null {
		if (f.action.kind === "held") return (1 - f.index) as 0 | 1;
		return f.lastHit && this.tick - f.lastHit.tick <= 1 ? sentBy(f) : f.index;
	}

	/**
	 * One of the street's people (`who`: their place in the crowd, or -1), saved by a fighter from the other one:
	 * knocked out of their hands, or caught when they'd been thrown. It's told, those on that side cheer, and it's worth
	 * a little of the meter, the first time for each of them (or two fighters could throw one back and forth for it).
	 */
	private saved(who: number, by: 0 | 1, how: "freed" | "caught"): void {
		const crowd = this.crowd;
		const p = crowd?.people[who];
		if (!crowd || !p || p.haunt) return;
		const f = this.fighters[by];
		if (!p.saved && !f.koed) f.super = Math.min(1, f.super + SUPER.saved);
		p.saved = true;
		crowd.cheerFor(by);
		const point = { x: p.x, y: p.y + 0.85, z: p.z };
		this.events.push({ type: "bystanderSaved", tick: this.tick, who, point, by, how });
	}

	/** The car that's fleeing, if there is one (see GETAWAY): on its way, and into whichever of the two of them is in it. */
	private drives(ctx: CombatContext): void {
		const g = this.getaway;
		const { props, crowd } = this;
		if (!g || !props || !crowd) return;
		g.step(this.tick, this.fighters, this.events);
		props.driven = g.hits ? g.car : -1;
		props.drivenFrom = g.left;
		crowd.coming = null;
		if (!g.running) return;
		const i = g.car;
		const at = props.position(i);
		const half = props.half(i);
		const yaw = props.yaw(i);
		const dirX = maths.sin(yaw);
		const dirZ = maths.cos(yaw);
		crowd.coming = { x: at.x + dirX * half.z, z: at.z + dirZ * half.z, dirX, dirZ, half: half.x };
		if (!g.hits) return;
		const v = props.velocity(i);
		const speed = maths.hypot(v.x, v.z);
		for (const f of this.fighters) {
			// (Along the side of it, it's only a car going by: it's what's in front of it that it runs into.)
			const ahead = (f.pos.x - at.x) * dirX + (f.pos.z - at.z) * dirZ;
			if (f.koed || ahead < half.z * 0.6 || g.carries(f.pos)) continue;
			const on = this.comesOnto(i, f, v, 2 * centreOffset(f.def));
			if (on === null) continue;
			// (Nothing touches them just now, or they're down, and there's no stopping any more: it goes on by.)
			if (outOfTheWay(f)) {
				props.letBy(i);
				continue;
			}
			if (!this.meetMissile(i, f, v, on * DT, speed, ctx))
				this.missileHit(i, f, null, v, on * DT, speed, ctx, GETAWAY.hits.share);
			props.driven = -1;
			crowd.coming = null;
			g.stop(this.tick, this.events);
			return;
		}
	}

	/**
	 * Thrown props in flight: they hit the opponent (or are blocked, or
	 * dodged), smash into buildings, and stop being dangerous once they slow.
	 */
	private missiles(ctx: CombatContext): void {
		const props = this.props;
		if (!props) return;
		props.goOn(this.tick);
		for (let i = 0; i < props.count; i++) {
			const by = props.thrownBy(i);
			// (Kicked, it's held on the foot for a moment first.)
			if (by < 0 || !props.present(i) || props.waiting(i)) continue;
			const v = props.velocity(i);
			const speed = maths.hypot(v.x, v.y, v.z);
			const age = this.tick - props.thrownAt(i);
			if (age > THROW.deadlyFrames || (age > 6 && speed < THROW.deadlySpeed)) {
				props.spent(i);
				continue;
			}
			// Into a building: it smashes through, a little slower.
			if (speed >= SMASH.breakSpeed) {
				const now = props.position(i);
				const ahead = { x: now.x + v.x * DT * 3, y: now.y + v.y * DT * 3, z: now.z + v.z * DT * 3 };
				const mass = props.mass(i);
				const post = { outright: mass >= SMASH.postHolds.mass, same: props.thrownAt(i) * props.count + i };
				this.smashAt(ahead, v, speed * Math.min(1, mass / 300 + 0.6), by === 0 ? 0 : 1, undefined, undefined, post);
			}
			const victim = this.fighters[1 - by] as FighterState;
			const thrower = this.fighters[by] as FighterState;
			if (outOfTheWay(victim)) continue;
			if (props.goingPast(i)) continue;
			const tall = 2 * centreOffset(victim.def);
			const on = this.comesOnto(i, victim, v, tall);
			if (on === null) continue;
			// Ducked: does it go over them? (By its own shape, turned as it is.)
			const { kind, frame } = victim.action;
			const low = kind === "duck" && frame >= DUCK.low[0] && frame < DUCK.low[1];
			if (low && this.comesOnto(i, victim, v, DUCK.tall * bodyScale(victim.def)) === null) {
				// (To the physics they're as tall as ever: it's solid to nobody while it's over them. And it hasn't missed
				// them till most of it has gone by: coming up into it, or it coming down on their back, it's hit them.)
				props.letBy(i);
				const at = props.position(i);
				if ((at.x - victim.pos.x) * v.x + (at.z - victim.pos.z) * v.z < 0) continue;
				props.goPast(i, victim.index);
				ctx.events.push({
					type: "slip",
					tick: ctx.tick,
					attacker: thrower.index,
					who: victim.index,
					move: "thrownProp",
					point: { x: victim.pos.x, y: at.y - props.half(i).y, z: victim.pos.z },
				});
				continue;
			}
			if (!this.meetMissile(i, victim, v, on * DT, speed, ctx))
				this.missileHit(i, victim, thrower, v, on * DT, speed, ctx);
		}
	}

	/**
	 * A guard pressed just as it gets there (see CATCH): something light is caught, and what's too heavy for that is
	 * turned aside. False if it wasn't met so, and hits them (or their guard).
	 */
	private meetMissile(i: number, f: FighterState, v: Vec3, on: number, speed: number, ctx: CombatContext): boolean {
		const props = this.props as Props;
		const a = f.action;
		const guarding = a.kind === "guard" || a.kind === "blockstun" || a.kind === "hitstun";
		const len = maths.hypot(v.x, v.z) || 1;
		const dir = { x: v.x / len, z: v.z / len };
		const facing = forwardOf(f);
		if (!guarding || !a.parryOk || !f.grounded || -(dir.x * facing.x + dir.z * facing.z) <= 0.17) return false;
		const kind = props.kind(i);
		const reeling = a.kind === "hitstun";
		const strength = bulk(kind);
		const at = props.position(i);
		const chest = { x: f.pos.x, y: f.pos.y + 1.4 * centreOffset(f.def), z: f.pos.z };
		const point = props.nearest(i, chest);
		point.x += v.x * on;
		point.z += v.z * on;
		if (props.mass(i) <= CATCH.mass && canLift(kind, f.def)) {
			const lay = props.lay(i);
			this.takeHold(f, i, lay, f.facing);
			setAction(f, "lift", CATCH.take);
			f.action.caught = { x: at.x + v.x * on, y: at.y + v.y * on, z: at.z + v.z * on, lay };
			f.buffer = null;
			f.vel.x = dir.x * CATCH.give;
			f.vel.z = dir.z * CATCH.give;
			f.hitStop = CATCH.freeze;
			ctx.events.push({ type: "catch", tick: ctx.tick, who: f.index, prop: i, point, strength });
			this.saved(props.personOf(i), f.index, "caught");
			return true;
		}
		// Too heavy: off to the side it's already more to (or, dead ahead, the side with more room).
		const off = (at.x - f.pos.x) * -dir.z + (at.z - f.pos.z) * dir.x;
		const room = (s: number) => this.solidAlong(f.pos, -dir.z * s, dir.x * s, 6);
		const side = Math.abs(off) > 0.15 ? Math.sign(off) : room(1) >= room(-1) ? 1 : -1;
		const across = Math.max(CATCH.least, speed * CATCH.across) * side;
		const still = len * CATCH.on;
		const stop = Math.round(range(CATCH.held, strength));
		const after = { x: -dir.z * across + dir.x * still, y: CATCH.up, z: dir.x * across + dir.z * still };
		props.struck(i, on, after, ctx.tick + stop + 1);
		props.goPast(i, f.index);
		if (a.kind !== "guard") setAction(f, "guard");
		f.action.connected = true;
		f.action.parryOk = false;
		f.vel.x = dir.x * still;
		f.vel.z = dir.z * still;
		f.hitStop = stop;
		ctx.events.push({
			type: "parry",
			tick: ctx.tick,
			attacker: (1 - f.index) as 0 | 1,
			victim: f.index,
			move: "thrownProp",
			point,
			strength,
			reeling,
		});
		return true;
	}

	/**
	 * What the physics step brought loose things up against (see LANDS). Anything that comes down makes itself heard,
	 * and the ground takes it. Something thrown does to whatever else it meets a good part of what it'd do to a
	 * person, once each: a car dents another, a post snaps, a petrol pump goes up. And it's worn by it itself: a drum of
	 * fuel bursts on the first thing in its way.
	 */
	private propsMeet(): void {
		const props = this.props;
		if (!props) return;
		const way = this.jolt;
		for (let i = 0; i < props.count; i++) {
			const lost = props.jolted(i, way);
			const threw = props.threw(i);
			const flying = threw >= 0 && props.wentAt(i) >= LANDS.from;
			if (props.personOf(i) >= 0) {
				props.bumped(i, lost);
				continue;
			}
			if (lost < LANDS.from && !flying) continue;
			const by = threw < 0 ? null : (threw as 0 | 1);
			let wall = false;
			if (flying && by !== null) {
				for (const handle of this.upAgainst(i)) {
					const j = props.propOf(handle);
					if (j === undefined) wall ||= this.arenaWalls.has(handle);
					else if (props.present(j) && props.meets(i, j)) this.propMeets(i, j, by);
				}
			}
			if (lost < LANDS.from || !props.present(i)) continue;
			const kind = props.kind(i);
			const spec = PROP_SPECS[kind];
			const hard = Math.min(1, (lost - LANDS.from) / (LANDS.hard - LANDS.from));
			const strength = landsAs(kind, hard);
			// (What it met is the way it was pushed from.)
			const point = props.foremost(i, { x: -way.x, y: -way.y, z: -way.z });
			const down = way.y > 0.6;
			if (down) {
				if (props.lands(i, this.tick, LANDS.rest))
					this.events.push({ type: "propLand", tick: this.tick, prop: i, point, strength, by });
			} else if (wall) {
				const l = maths.hypot(way.x, way.z) || 1;
				const normal = { x: way.x / l, y: 0, z: way.z / l };
				this.events.push({ type: "wallCrack", tick: this.tick, point, normal, strength });
			}
			if (!flying || by === null || props.broken(i)) continue;
			const hit = props.hit(i, point, { x: 0, y: 0, z: 0 }, spec.bursts ? spec.health : units(LANDS.wear * hard));
			if (hit.broke || !down) this.propWasHit(i, point, strength, hit, by);
		}
	}

	/** Something thrown has met another thing in the street. */
	private propMeets(i: number, j: number, by: 0 | 1): void {
		const props = this.props as Props;
		const spec = PROP_SPECS[props.kind(i)];
		const thrower = this.fighters[by] as FighterState;
		const fast = range(THROW.speedFactor, Math.min(1, props.wentAt(i) / spec.throwSpeed));
		const point = props.nearest(j, props.position(i));
		// (The physics has already had the one shove the other, but not what's planted in the ground: it goes with it as it snaps.)
		const to = props.position(j);
		const from = props.position(i);
		const l = maths.hypot(to.x - from.x, to.z - from.z) || 1;
		const push = props.standing(j) ? Math.min(props.mass(i), props.mass(j)) * spec.throwSpeed * 0.5 : 0;
		const shove = { x: ((to.x - from.x) / l) * push, y: 0, z: ((to.z - from.z) / l) * push };
		const does = against(props.kind(i));
		const hit = props.hit(j, point, shove, units(does) * fast * thrower.def.power * props.force(i));
		this.propWasHit(j, point, Math.min(1, does / 1.75), hit, by);
	}

	/** What a prop is touching, as the physics step left it (its colliders). */
	private upAgainst(i: number): number[] {
		const own = this.props?.colliderOf(i);
		if (!own) return [];
		const near: (typeof own)[] = [];
		// (What has broken since the step is still among them, as nothing at all.)
		this.world.contactPairsWith(own, (other: typeof own | null) => {
			if (other) near.push(other);
		});
		const touching: number[] = [];
		for (const other of near) {
			let on = false;
			this.world.contactPair(own, other, (m) => {
				for (let k = 0; k < m.numContacts(); k++) on ||= m.contactDist(k) < 0.02;
			});
			if (on) touching.push(other.handle);
		}
		return touching;
	}

	/**
	 * Does a prop in flight come up against a fighter this tick? Its own shape, going and turning as it is, against
	 * their body where the tick leaves them: found before the physics step, which would have it bounce off them first.
	 * Answers how far it has gone from where it began the tick when it touches them (0 to 1 ticks' travel; less than 0
	 * if they've run onto it), or null if it doesn't. (`tall`: how tall they are just now.)
	 */
	private comesOnto(i: number, f: FighterState, v: Readonly<Vec3>, tall: number): number | null {
		const props = this.props as Props;
		const r = f.def.radius + THROW.touch;
		const low = f.pos.y + f.def.radius;
		const high = f.pos.y + tall - f.def.radius;
		const half = props.half(i);
		const p = props.position(i);
		const most = maths.hypot(half.x, half.y, half.z) + (high - low) / 2 + r + maths.hypot(v.x, v.y, v.z) * DT;
		if (maths.hypot(p.x - f.pos.x, p.y - (low + high) / 2, p.z - f.pos.z) > most) return null;
		const w = props.spin(i);
		const turned = this.probe;
		const touching = (k: number): boolean => {
			// (Its shape is known as it was at the start of the tick: rather than move and turn it on, a place on them is
			// moved and turned back.)
			const away = (y: number): number => {
				const x = f.pos.x - v.x * DT * k - p.x;
				const up = y - v.y * DT * k - p.y;
				const z = f.pos.z - v.z * DT * k - p.z;
				turned.x = p.x + x - (w.y * z - w.z * up) * DT * k;
				turned.y = p.y + up - (w.z * x - w.x * z) * DT * k;
				turned.z = p.z + z - (w.x * up - w.y * x) * DT * k;
				return props.distanceTo(i, turned);
			};
			// The nearest it comes to the line up the middle of them. (It's convex: one place is nearest, found by thirds.)
			let from = low;
			let to = high;
			for (let n = 0; n < 10; n++) {
				const third = (to - from) / 3;
				const a = away(from + third);
				const b = away(to - third);
				if (Math.min(a, b) <= r) return true;
				if (a < b) to -= third;
				else from += third;
			}
			return false;
		};
		let clear = -1;
		let on = 0;
		if (touching(0)) {
			// (Well inside it already, whichever way it came: it's left where it is.)
			if (touching(clear)) return 0;
		} else {
			for (on = 0.25; on <= 1 && !touching(on); on += 0.25);
			if (on > 1) return null;
			clear = on - 0.25;
		}
		for (let n = 0; n < 6; n++) {
			const mid = (clear + on) / 2;
			if (touching(mid)) on = mid;
			else clear = mid;
		}
		return clear;
	}

	/**
	 * Something thrown hits a fighter, `on` seconds' travel from where it began the tick. (Or a car nobody threw, on its
	 * way down the street: then it's nobody's doing, and does this `share` of it.)
	 */
	private missileHit(
		i: number,
		victim: FighterState,
		thrower: FighterState | null,
		v: Vec3,
		on: number,
		speed: number,
		ctx: CombatContext,
		share = 1,
	): void {
		const props = this.props as Props;
		const other = (1 - victim.index) as 0 | 1;
		const doing = thrower ? {} : { by: null };
		const kind = props.kind(i);
		const spec = PROP_SPECS[kind];
		const k = Math.min(1, speed / spec.throwSpeed);
		const force = share * (thrower?.def.power ?? 1) * props.force(i);
		const damage = units(spec.weight) * range(THROW.speedFactor, k) * force;
		const len = maths.hypot(v.x, v.z) || 1;
		const dir = { x: v.x / len, z: v.z / len };
		// Where it touches them: its nearest point to their chest.
		const moved = { x: v.x * on, y: v.y * on, z: v.z * on };
		// They go the way it's going. (Past them already, it has caught them from above as it went over: they're knocked
		// back off it, not on after it.)
		const at = props.position(i);
		const backX = victim.pos.x - at.x - moved.x;
		const backZ = victim.pos.z - at.z - moved.z;
		const back = maths.hypot(backX, backZ);
		if (back > 0.1 && backX * dir.x + backZ * dir.z < 0) {
			dir.x = backX / back;
			dir.z = backZ / back;
		}
		const chest = victim.pos.y + 1.4 * centreOffset(victim.def);
		const point = props.nearest(i, { x: victim.pos.x - moved.x, y: chest - moved.y, z: victim.pos.z - moved.z });
		point.x += moved.x;
		point.y += moved.y;
		point.z += moved.z;
		const strength = Math.min(1, spec.weight / 2.5);
		const facing = forwardOf(victim);
		const front = -(dir.x * facing.x + dir.z * facing.z) > 0.17;
		const guarded = front && victim.grounded && (victim.action.kind === "guard" || victim.action.kind === "blockstun");
		victim.hitStop = 7;
		// Both are held on the contact. Then something light springs back off them, and something heavy goes on through.
		const mass = props.mass(i);
		const weighs = mass / (mass + THROW.stand * (guarded ? THROW.braced : 1));
		const keeps = weighs * (THROW.roll + THROW.bounce) - THROW.bounce;
		// (Not straight back, but off to the side of them it's on: whoever threw it is coming in after it.)
		const side = (at.x - victim.pos.x) * dir.z - (at.z - victim.pos.z) * dir.x < 0 ? -1 : 1;
		const [c, s] = keeps < 0 ? [maths.cos(THROW.aside), maths.sin(THROW.aside) * side] : [1, 0];
		const after = {
			x: (v.x * c - v.z * s) * keeps,
			y: THROW.hop * (1 - weighs),
			z: (v.z * c + v.x * s) * keeps,
		};
		props.struck(i, on, after, ctx.tick + victim.hitStop + 1);
		if (guarded) {
			// Blocked: some gets through, and a shove.
			chip(victim, damage * DAMAGE.chip * (ctx.damageScale ?? 1));
			setAction(victim, "blockstun", 16);
			victim.vel.x = dir.x * 3;
			victim.vel.z = dir.z * 3;
			wearGuard(victim, damage / units(1), ctx.tick);
			ctx.events.push({
				type: "block",
				tick: ctx.tick,
				attacker: other,
				victim: victim.index,
				move: "thrownProp",
				point,
				strength,
				...guardSays(victim),
			});
			return;
		}
		const dealt = hurt(victim, damage, ctx);
		const heavy = mass > CATCH.mass && spec.stuns === undefined;
		if (spec.stuns !== undefined && victim.hp > 0 && victim.grounded) {
			// Hit by a body: left dazed where they stand.
			setAction(victim, "stunned", spec.stuns);
			victim.vel.x = (dir.x * 2) / victim.def.weight;
			victim.vel.z = (dir.z * 2) / victim.def.weight;
		} else if (victim.hp <= 0 || heavy || spec.stuns !== undefined) {
			// (Sent off ahead of it: the heavier it is, the faster.)
			const away = Math.max(THROW.least, len * weighs * THROW.off) / victim.def.weight;
			setAction(victim, "launched");
			victim.vel.x = dir.x * away;
			victim.vel.z = dir.z * away;
			victim.vel.y = range(THROW.up, weighs) / victim.def.weight;
			victim.grounded = false;
		} else {
			const from = thrower?.pos ?? at;
			const off = maths.hypot(victim.pos.x - from.x, victim.pos.z - from.z);
			const far = Math.min(1, Math.max(0, (off - THROW.from[0]) / (THROW.from[1] - THROW.from[0])));
			setAction(victim, "hitstun", Math.round(range(THROW.stagger, far)));
			victim.vel.x = (dir.x * 4) / victim.def.weight;
			victim.vel.z = (dir.z * 4) / victim.def.weight;
		}
		if (victim.hp <= 0) {
			victim.koed = true;
			ctx.events.push({ type: "ko", tick: ctx.tick, victim: victim.index, winner: other });
		}
		victim.lastHit = {
			tick: ctx.tick,
			dirX: dir.x,
			dirZ: dir.z,
			strength,
			height: point.y - victim.pos.y,
			blocked: false,
			...doing,
		};
		ctx.events.push({
			type: "hit",
			tick: ctx.tick,
			attacker: other,
			victim: victim.index,
			...doing,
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
		const hit = props.hit(i, point, { x: 0, y: 0, z: 0 }, units(spec.breaks === "smash" ? 1.5 : 0.75));
		this.propWasHit(i, point, strength, hit, thrower ? thrower.index : null);
	}

	/**
	 * Break building chunks round a point; tells the renderer and sound. `by` is whose doing it is, and `through`
	 * whose body went through (if it was one).
	 */
	private smashAt(
		point: Vec3,
		dir: Vec3,
		speed: number,
		by: 0 | 1 | null,
		through?: 0 | 1,
		hole?: number,
		how?: Smashing,
	): number {
		if (!this.destruction) return 0;
		const broke = this.destruction.smash(point, dir, speed, this.rng, hole, how);
		const { cracks } = this.destruction;
		if (broke === 0 && !cracks && this.destruction.tookOff) {
			this.noteDebris(by, through);
			this.sayOff(by);
		}
		if (broke > 0 || cracks) {
			this.noteDebris(by, through);
			this.events.push({
				type: "smash",
				tick: this.tick,
				point: { ...point },
				strength: Math.min(1, speed / SMASH.fullSpeed),
				chunks: broke,
				...this.destruction.went(),
				by,
				...(through === undefined ? {} : { through }),
				...(cracks ? { cracked: true } : {}),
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
		if (frozen) return { asked: want, moved: { x: 0, y: 0, z: 0 }, grounded: f.grounded, hits: [], over: false };
		want = this.tethered(f, want);
		// Fixed things block fighters, and so do props; loose debris doesn't (fighters shove it aside).
		const props = this.props;
		// (Hurled at the far wall, they go through everything on the way: see boreThrough.)
		// (And so does someone tearing through: what's in their way is broken as they come to it.)
		this.passing = (f.action.kind === "launched" && f.action.rocket === true) || tearing(f);
		if (!this.passing) {
			const stairs = this.onStairs(i, want);
			if (stairs) return stairs;
		}
		// (Only someone on the ground is kept on it: a body in the air isn't to be pulled down onto
		// whatever is just below it.)
		let m = this.controlled(i, want, f.grounded);
		// (Keeping them down on it, it takes no notice of what's up against their side already: with their hip to the edge of
		// a floor, they were let down into that.)
		if (f.grounded && m.y < Math.min(0, want.y) - 0.004 && this.wedged(f, m)) m = this.controlled(i, want, false);
		if (f.grounded && !this.passing) m = this.inByHead(i, want, m) ?? m;
		const land = this.passing ? null : this.downOnStairs(f, m);
		this.passing = false;
		// The world ends at the walls round it, however high up they are: run up one, or glided at off a roof, they once
		// went over the top, fell for a second and more, and were put back where they had started. (A hair further out
		// than the walls themselves hold them, so that where there's a wall it's the wall that stops them.)
		const reach = this.arena.halfSize - f.def.radius - SKIN / 2;
		const x = keptIn(f.pos.x, m.x, reach);
		const z = keptIn(f.pos.z, m.z, reach);
		const { hits, clear } = this.met(f);
		// Against a wall of stacked chunks the controller can call the join between two of them
		// ground. Landing means something is underfoot: if nothing is, they haven't landed.
		let grounded = this.controller.computedGrounded();
		if (land !== null && grounded) {
			// (On a flight of stairs it's the slope of it that's underfoot, and nothing over that.)
			const y = Math.max(land - f.pos.y, Math.min(m.y, want.y));
			m = { x: m.x, y, z: m.z };
			grounded = f.pos.y + y <= land + 1e-6;
		} else if (grounded && !f.grounded && props) {
			const under = this.underfoot(f, m);
			const post = under === null ? undefined : props.propOf(under);
			if (under === null) grounded = false;
			else if (post !== undefined && props.standing(post)) {
				// Nothing thin holds a fighter up: come down on a hydrant or a post, and it breaks under them.
				const at = props.position(post);
				const hit = props.hit(post, at, { x: 0, y: 0, z: 0 }, props.health(post));
				this.propWasHit(post, at, 0.6, hit, movedBy(f));
				grounded = false;
			}
		}
		// The ground is flat, its top at 0 everywhere, with nothing under it: whoever is on it stays on it till they jump
		// or come to something. (The controller's sums are a little out on one as wide as the plain's. At a sprint they
		// had a body sink into it, on some lines, by a third of a metre and more; and at a dash hop up off it, a hand's
		// breadth, which ended one dash in five.)
		let up = m.y;
		const along = clear && f.grounded && want.y <= 0 && f.pos.y < SKIN * 3;
		if ((along || f.pos.y + up < SKIN / 2) && Math.max(Math.abs(f.pos.x), Math.abs(f.pos.z)) < this.arena.halfSize) {
			up = SKIN - f.pos.y;
			grounded = true;
		}
		return { asked: want, moved: { x, y: up, z }, grounded, hits, over: x !== m.x || z !== m.z };
	}

	/**
	 * In the air by a flight of stairs, once they've made this move, and still over the slope of it: how high that is there.
	 * Null: they aren't. (With a shoulder to the wall there, the controller had them down a good way over it, and they
	 * stayed there.)
	 */
	private downOnStairs(f: Readonly<FighterState>, moved: Readonly<Vec3>): number | null {
		const d = this.destruction;
		if (!d || f.grounded || moved.y > 0) return null;
		const [x, y, z] = [f.pos.x + moved.x, f.pos.y + moved.y, f.pos.z + moved.z];
		const flight = d.flightBy(x, y, z, f.def.radius);
		const on = flight && d.stairsUnder(flight, x, z, f.def.radius, SKIN);
		return on !== null && y > on + 0.03 ? on : null;
	}

	/** What the character controller makes of a fighter's move (`kept`: on the ground, over a small drop). */
	private controlled(i: number, want: Vec3, kept: boolean): Vec3 {
		if (kept) this.controller.enableSnapToGround(SNAP);
		else this.controller.disableSnapToGround();
		this.controller.computeColliderMovement(
			this.colliders[i] as InstanceType<typeof RAPIER.Collider>,
			want,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			// (Answered from our own records: calling into the physics engine here, mid-query, isn't allowed.)
			(c) => this.blocksFighters(c.handle),
		);
		return this.controller.computedMovement();
	}

	/** Would this move put a fighter into something solid, by more than a graze? */
	private wedged(f: Readonly<FighterState>, moved: Readonly<Vec3>): boolean {
		const { halfHeight, radius } = f.def;
		const inTheWay = this.world.intersectionWithShape(
			{ x: f.pos.x + moved.x, y: f.pos.y + moved.y + halfHeight + radius, z: f.pos.z + moved.z },
			{ x: 0, y: 0, z: 0, w: 1 },
			new RAPIER.Capsule(halfHeight, radius - SKIN / 2),
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => this.blocksFighters(c.handle),
		);
		return inTheWay !== null;
	}

	/** What a fighter came up against in the move just worked out: buildings, props and the world's walls. `clear`: nothing but the ground. */
	private met(f: Readonly<FighterState>): { hits: ChunkHit[]; clear: boolean } {
		const hits: ChunkHit[] = [];
		let clear = true;
		for (let k = 0; k < this.controller.numComputedCollisions(); k++) {
			const c = this.controller.computedCollision(k);
			const handle = c?.collider?.handle;
			if (handle === undefined || !c) continue;
			if (!this.grounds.has(handle)) clear = false;
			const prop = this.props?.propOf(handle);
			const wall = this.arenaWalls.has(handle);
			const chunk = this.destruction?.chunkOf(handle);
			if (prop === undefined && !wall && chunk === undefined) continue;
			const hit: ChunkHit = {
				point: { x: c.witness1.x, y: c.witness1.y, z: c.witness1.z },
				normal: { x: c.normal1.x, y: c.normal1.y, z: c.normal1.z },
				prop,
			};
			if (wall) hit.wall = true;
			const kind = chunk === undefined ? undefined : this.destruction?.def(chunk).kind;
			if (kind === "floor" || kind === "stair") {
				if (c.normal1.y > 0.5) hit.floor = true;
				else if (kind === "floor" || this.destruction?.flightAt(f.pos.x, f.pos.y, f.pos.z)) hit.edge = true;
			}
			hits.push(hit);
		}
		return { hits, clear };
	}

	/**
	 * Whoever's on their feet by a flight of stairs goes up it, and down it, as they walk: at their own pace along the slope
	 * from the edge of one step to the edge of the next (`Destruction.stairsUnder`), and onto the foot of it from beside it
	 * as well. The character controller is asked only about what's round the stairs, never about the steps. (With a shoulder
	 * along the wall beside them it's the wall that it finds under them, and it left them in the air; and nobody could get on
	 * from the side.) Null: there's none here to walk on. What's more than a step up of one is a wall, like any other.
	 */
	private onStairs(i: number, want: Readonly<Vec3>): Collided | null {
		const f = this.fighters[i] as FighterState;
		const d = this.destruction;
		if (!d || !f.grounded || want.y > 0) return null;
		const r = f.def.radius;
		const pace = maths.hypot(want.x, want.z);
		const flight = d.flightBy(f.pos.x, f.pos.y, f.pos.z, r + SKIN + pace);
		if (!flight) return null;
		const { climbs, rises, edge } = STAIRS;
		const under = (x: number, z: number) => d.stairsUnder(flight, x, z, r, SKIN);
		const at = alongFlight(flight, f.pos.x, f.pos.z);
		const [ux, uz] = upWay(flight.up);
		const [ox, oz] = upWay(flight.off);
		let along = want.x * ux + want.z * uz;
		let out = want.x * ox + want.z * oz;
		const here = under(f.pos.x, f.pos.z);
		if (here !== null && Math.abs(f.pos.y - here) < 0.05 && here > flight.foot.y + SKIN + 0.01) {
			along *= flight.tread / maths.hypot(flight.tread, flight.rise);
		}
		let to = under(f.pos.x + ux * along + ox * out, f.pos.z + uz * along + oz * out);
		// With their head coming up to the floor over it, they keep in by the wall till they're up through that.
		const next = to ?? here;
		const crown = f.pos.y + 2 * centreOffset(f.def);
		if (next !== null && next + crown - f.pos.y + SKIN > flight.lid && next < flight.head.y - climbs) {
			const past = at.out + out - (flight.wide / 2 - r - SKIN);
			if (past > 0) {
				const step = Math.min(past, Math.max(pace, 0.04));
				out -= step;
				if (past > step + 1e-6 && along > 0) along = 0;
				to = under(f.pos.x + ux * along + ox * out, f.pos.z + uz * along + oz * out);
			}
		}
		if (to === null || to - f.pos.y > climbs || to - f.pos.y < -SNAP) return null;
		// (Out over the edge of it, they go off that.)
		if (to < f.pos.y - 0.001 && Math.abs(at.out + out) > flight.wide / 2 + r * edge) return null;
		let rise = Math.min(to - f.pos.y, rises + Math.max(0, along) * (flight.rise / flight.tread));
		// (Off to the side by the head of it, onto the floor there: a step up, as it is on from beside it at the foot.)
		const over = flight.head.y + SKIN - f.pos.y;
		if (out > 0 && over <= climbs && at.out + out + r > flight.wide / 2) rise = Math.max(rise, Math.min(over, rises));
		this.onSteps = flight;
		const m = this.controlled(i, { x: ux * along + ox * out, y: rise, z: uz * along + oz * out }, false);
		const { hits } = this.met(f);
		const on = under(f.pos.x + m.x, f.pos.z + m.z);
		let y = f.pos.y + m.y;
		// (Let down onto it, there may be something against their side there: the edge of the floor they're getting off to.)
		const lip = on !== null && on < y - 0.004 && this.wedged(f, { x: m.x, y: on - f.pos.y, z: m.z });
		this.onSteps = null;
		if (on === null) return null;
		// (Something over them keeps them down: then there's no going on up.)
		if (m.y < rise - 0.01 && y < on - 0.02) {
			return { asked: want, moved: { x: 0, y: 0, z: 0 }, grounded: true, hits, over: false };
		}
		// (Stood on something that's lying on the stairs, or stepping up off them to the floor, that's what they're on.)
		if (m.y < rise + 0.01 && !lip) y = Math.min(on, f.pos.y + Math.max(rise, 0));
		return { asked: want, moved: { x: m.x, y: y - f.pos.y, z: m.z }, grounded: true, hits, over: false };
	}

	/**
	 * Stepping off the floor onto the stairs down from it, with the next flight up over them, there's only room for a head
	 * by the top: so whoever that's holding up goes straight in there, or along to it first. Null: they aren't held up.
	 */
	private inByHead(i: number, want: Readonly<Vec3>, moved: Readonly<Vec3>): Vec3 | null {
		const f = this.fighters[i] as FighterState;
		const pace = maths.hypot(want.x, want.z);
		if (pace < 0.01 || maths.hypot(moved.x, moved.z) > pace / 4) return null;
		const flight = this.destruction?.flightDown(f.pos.x, f.pos.y, f.pos.z, f.def.radius);
		if (!flight) return null;
		const [ox, oz] = upWay(flight.off);
		if (-(want.x * ox + want.z * oz) < pace / 3) return null;
		const m = this.controlled(i, { x: -ox * pace, y: want.y, z: -oz * pace }, false);
		if (maths.hypot(m.x, m.z) > pace / 2) return m;
		const [ux, uz] = upWay(flight.up);
		return this.controlled(i, { x: ux * pace, y: want.y, z: uz * pace }, false);
	}

	/** The way down the flight of stairs that a fighter's on, if they're any way up one, and how high they are there (`y`). */
	private downStairs(f: Readonly<FighterState>): { x: number; y: number; z: number } | null {
		const d = this.destruction;
		const flight = d?.flightAt(f.pos.x, f.pos.y, f.pos.z);
		if (!d || !flight || f.pos.y < flight.foot.y + STAIRS.tumble.from) return null;
		const on = d.stairsUnder(flight, f.pos.x, f.pos.z, f.def.radius, SKIN);
		if (on === null || f.pos.y > on + SNAP) return null;
		const [x, z] = upWay(flight.up);
		return { x: -x, y: on, z: -z };
	}

	/**
	 * Is there something solid under a fighter's feet once they've made this
	 * move: straight below their middle, or below a point out toward their
	 * edge on any side (standing on a ledge, or wedged on the lip of something)?
	 * Returns its collider, or null if there's nothing.
	 */
	private underfoot(f: FighterState, moved: Readonly<Vec3>): number | null {
		const r = f.def.radius;
		const x = f.pos.x + moved.x;
		const y = f.pos.y + moved.y + r;
		const z = f.pos.z + moved.z;
		for (const [ox, oz] of UNDERFOOT) {
			const ray = new RAPIER.Ray({ x: x + ox * r, y, z: z + oz * r }, { x: 0, y: -1, z: 0 });
			const hit = this.world.castRay(
				ray,
				r + SUPPORT_REACH,
				true,
				RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
				undefined,
				undefined,
				undefined,
				(c) => this.blocksFighters(c.handle),
			);
			if (hit) return hit.collider.handle;
		}
		return null;
	}

	/** Does a collider stop fighters? Intact building chunks and props do; loose debris doesn't. */
	private blocksFighters(handle: number): boolean {
		const d = this.destruction;
		const chunk = d?.chunkOf(handle);
		if (d && chunk !== undefined) {
			return !this.passing && d.state(chunk) === INTACT && !(this.onSteps && d.isStep(chunk, this.onSteps));
		}
		const prop = this.props?.propOf(handle);
		if (this.props && prop !== undefined) return !this.passing && this.props.blocks(handle);
		return true;
	}

	/**
	 * How far along a level line from a point (at chest height) the first
	 * thing solid to fighters is: a wall, block, intact building or prop. Up
	 * to `max`. For the AI, between ticks.
	 */
	solidAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
		return this.firstAlong(from, dirX, dirZ, max, (handle) => this.blocksFighters(handle));
	}

	/**
	 * How far along that line the first thing worth throwing someone into is (a car, a post, a pump, a building's
	 * window: see THROW_ONTO), if it's the first thing there at all; `max` if not.
	 */
	ontoAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
		const d = this.destruction;
		const props = this.props;
		// (The first thing there, and the first of this kind: the same one, give or take the hair's breadth between two chunks.)
		const which = (p: Readonly<Vec3>, first: number, is: (handle: number) => boolean) => {
			const reach = Math.min(max, first + 0.03);
			const far = first < max ? this.firstAlong(p, dirX, dirZ, reach, is) : reach;
			return first < max && far < reach ? far : max;
		};
		const first = this.solidAlong(from, dirX, dirZ, max);
		const thing = which(from, first, (h) => props?.propOf(h) !== undefined && this.blocksFighters(h));
		if (thing < max || !d) return thing;
		// (A window's sill is a metre up or more: over the line anything standing in the street is met on.)
		const up = { x: from.x, y: from.y + WINDOW_UP, z: from.z };
		const window = which(up, this.solidAlong(up, dirX, dirZ, max), (h) => {
			const chunk = d.chunkOf(h);
			return chunk !== undefined && d.state(chunk) === INTACT && d.def(chunk).kind === "window";
		});
		return window < first + 0.2 ? window : max;
	}

	/**
	 * How far a fighter could rise straight up from where they are before the top of them met anything solid to
	 * fighters (a ceiling, a roof, a car's underside, the flight of stairs over this one), up to `max`: all of them, but
	 * for a few centimetres off their sides, so that what they're up against doesn't count. For setting someone's height
	 * directly (a throw letting go): never into a roof.
	 */
	headroom(f: Readonly<FighterState>, max: number): number {
		const r = f.def.radius * 0.85;
		const hit = this.world.castShape(
			{ x: f.pos.x, y: f.pos.y + centreOffset(f.def) + f.def.radius - r, z: f.pos.z },
			{ x: 0, y: 0, z: 0, w: 1 },
			{ x: 0, y: 1, z: 0 },
			new RAPIER.Capsule(f.def.halfHeight, r),
			0,
			max,
			false,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => this.blocksFighters(c.handle),
		);
		return hit ? hit.time_of_impact : max;
	}

	/** How far a fighter could go this way along the ground before any of them came up against something solid, up to `max`. */
	private freeWay(f: Readonly<FighterState>, dirX: number, dirZ: number, max: number): number {
		// (A little narrower than they are, and off whatever they're standing on.)
		const hit = this.world.castShape(
			{ x: f.pos.x, y: f.pos.y + centreOffset(f.def) + SKIN, z: f.pos.z },
			{ x: 0, y: 0, z: 0, w: 1 },
			{ x: dirX, y: 0, z: dirZ },
			new RAPIER.Capsule(f.def.halfHeight - SKIN, f.def.radius - SKIN),
			SKIN,
			max,
			false,
			RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
			undefined,
			undefined,
			undefined,
			(c) => this.blocksFighters(c.handle),
		);
		return hit ? Math.max(0, hit.time_of_impact) : max;
	}

	/**
	 * How far along a line from a point (`dir`: a unit vector, not always level) the first thing solid to fighters is, up
	 * to `max`. Along that line and one a little under it and to the side: a car's roof comes up to about the height of a
	 * chest, and what goes over it by a finger's breadth hasn't gone over it.
	 */
	private clearAlong(from: Readonly<Vec3>, dir: Readonly<Vec3>, max: number): number {
		const flat = maths.hypot(dir.x, dir.z) || 1;
		let first = max;
		for (const [down, aside] of UNDER) {
			const at = { x: from.x - (dir.z / flat) * aside, y: from.y - down, z: from.z + (dir.x / flat) * aside };
			const hit = this.world.castRay(
				new RAPIER.Ray(at, { x: dir.x, y: dir.y, z: dir.z }),
				first,
				true,
				RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
				undefined,
				undefined,
				undefined,
				(c) => this.blocksFighters(c.handle),
			);
			if (hit) first = Math.min(first, hit.timeOfImpact);
		}
		return first;
	}

	/**
	 * How far along a level line from a point (at chest height) the first
	 * intact building wall is, up to `max`: something a body can be smashed
	 * through. For the AI, between ticks.
	 */
	buildingAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
		const d = this.destruction;
		if (!d) return max;
		return this.firstAlong(from, dirX, dirZ, max, (handle) => {
			const chunk = d.chunkOf(handle);
			return chunk !== undefined && d.state(chunk) === INTACT;
		});
	}

	/**
	 * Looking along a level line a metre up from a point: how far off the first collider that `stops` it is.
	 * Along two lines a hand's breadth apart, whichever is stopped sooner. There's a gap between any two of a
	 * building's chunks, if only of a few centimetres (`SMASH.inset`), and one line alone can run along it: where
	 * a building's rows are a metre tall it did so every time, and the AI saw straight through the walls.
	 */
	private firstAlong(
		from: Readonly<Vec3>,
		dirX: number,
		dirZ: number,
		max: number,
		stops: (handle: number) => boolean,
	): number {
		const len = maths.hypot(dirX, dirZ);
		if (len < 1e-6) return max;
		const x = dirX / len;
		const z = dirZ / len;
		let first = max;
		for (const [up, aside] of LOOK) {
			const ray = new RAPIER.Ray({ x: from.x - z * aside, y: from.y + up, z: from.z + x * aside }, { x, y: 0, z });
			const hit = this.world.castRay(
				ray,
				first,
				true,
				RAPIER.QueryFilterFlags.EXCLUDE_KINEMATIC | RAPIER.QueryFilterFlags.EXCLUDE_SENSORS,
				undefined,
				undefined,
				undefined,
				(c) => stops(c.handle),
			);
			if (hit) first = Math.min(first, hit.timeOfImpact);
		}
		return first;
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
			nums.push(f.hp, f.hitStop, f.action.frame, ACTION_CODES.indexOf(f.action.kind), f.comboHits, f.worn, f.juggles);
			nums.push(f.stoodAt, f.turnTried ? 1 : 0, f.walled ? 1 : 0, f.stompRest, f.comboBy.length, f.comboPay);
			nums.push(f.guardWorn, f.guardHit);
			for (let i = 0; i < DAMAGE.stale.memory; i++) nums.push(MOVE_CODES.indexOf(f.lately[i] as MoveId));
			nums.push(f.super, f.dazed, f.wallRest, f.sprint, f.sprintKeep, f.tearRest, f.clapRest, f.superRest);
			nums.push(f.burstRest, f.burstAsk, f.springs, f.airJumps, f.airPowers);
		}
		for (const b of this.fires.list) nums.push(b.at.x, b.at.y, b.at.z, b.prop, b.age);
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

/**
 * What it takes to land something on someone from there at this speed (m/s along the ground): a little ahead of them if
 * they're on the move, in an arc that comes down on `to`, or to that height so far `past` it (metres). (Right on top of
 * them, it goes the way its thrower faces.)
 */
function aim(
	from: Readonly<Vec3>,
	to: Vec3,
	at: Readonly<FighterState>,
	speed: number,
	facing = 0,
	past = 0,
): { dir: { x: number; z: number }; vel: Vec3 } {
	const pace = maths.hypot(at.vel.x, at.vel.z);
	if (pace > 0.5) {
		const there = maths.hypot(to.x - from.x, to.z - from.z) / speed;
		const lead = Math.min(THROW.lead, pace * there) / pace;
		to.x += at.vel.x * lead;
		to.z += at.vel.z * lead;
	}
	const d = maths.hypot(to.x - from.x, to.z - from.z);
	const dir =
		d < 0.5 ? { x: maths.sin(facing), z: maths.cos(facing) } : { x: (to.x - from.x) / d, z: (to.z - from.z) / d };
	return { dir, vel: { x: dir.x * speed, y: lob(d + past, to.y - from.y, speed, 1.2), z: dir.z * speed } };
}

/** The turn from one way of lying to another, the short way: about which axis of the world, as long as it's far (radians). */
function turnFrom(a: Readonly<Quat>, b: Readonly<Quat>): Vec3 {
	const q = turned(b, { x: -a.x, y: -a.y, z: -a.z, w: a.w });
	const way = q.w < 0 ? -1 : 1;
	const s = maths.hypot(q.x, q.y, q.z);
	const far = s < 1e-9 ? 0 : ((2 * maths.atan2(s, q.w * way)) / s) * way;
	return { x: q.x * far, y: q.y * far, z: q.z * far };
}

/**
 * A thump by a manhole cover blows it out of the road (see `Sim.blastProps`): one that would throw something up there at
 * this speed (m/s), and then this many times faster than that, but no more than `most`; `out` along the ground, and going
 * over and over (`over`, radians a second).
 */
const BLOWN = { from: 2.6, up: 1.7, most: 9, out: 0.6, over: 7 } as const;
/** A cover on its way at somebody, struck out of the air: it's off up over whoever threw it (m/s, along the ground and up), and nobody's any more. */
const BATTED = { along: 5, up: 7 } as const;

/** The nearest point of a box (its middle, how it lies, half its size) to a place. */
function nearestOn(half: Readonly<Vec3>, at: Readonly<Vec3>, q: Readonly<Quat>, to: Readonly<Vec3>): Vec3 {
	const l = unrotate(q, { x: to.x - at.x, y: to.y - at.y, z: to.z - at.z });
	l.x = Math.max(-half.x, Math.min(half.x, l.x));
	l.y = Math.max(-half.y, Math.min(half.y, l.y));
	l.z = Math.max(-half.z, Math.min(half.z, l.z));
	const w = unrotate({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, l);
	return { x: at.x + w.x, y: at.y + w.y, z: at.z + w.z };
}

/**
 * The windows people might watch a fight from: those a storey or more up
 * that look in toward the middle of the block, on buildings tall enough to
 * have an upstairs.
 */
function windowSpots(structures: readonly StructureDef[]): WindowSpot[] {
	const spots: WindowSpot[] = [];
	let first = 0;
	for (const b of structures) {
		const hung = b.chunks.filter((c) => c.outside === "hung");
		for (const [k, c] of b.chunks.entries()) {
			// (A window is more than one chunk tall: they lean over the bottom one.)
			if (c.kind !== "window" || !c.sill || b.height < 4 || c.center.y < 1.6 || c.center.y > 11) continue;
			// Its thin side is the way through the wall; outward is away from the building's middle.
			const alongX = c.half.x < c.half.z;
			const nx = alongX ? Math.sign(c.center.x - b.center.x) : 0;
			const nz = alongX ? 0 : Math.sign(c.center.z - b.center.z);
			// (By where it is itself: the bank's back windows look out over its own wing.)
			if (nx * -c.center.x + nz * -c.center.z <= 0) continue;
			// (Nor where there's an air conditioner or an awning in front of them.)
			const taken = ({ center: at }: ChunkDef) =>
				maths.hypot(at.x - c.center.x, at.z - c.center.z) < 0.9 && Math.abs(at.y - c.center.y) < 1.2;
			if (hung.some(taken)) continue;
			spots.push({
				chunk: first + k,
				x: c.center.x + nx * c.half.x,
				y: c.center.y,
				z: c.center.z + nz * c.half.z,
				nx,
				nz,
			});
		}
		first += b.chunks.length;
	}
	return spots;
}

const MOVE_CODES = Object.keys(MOVES) as MoveId[];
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
	"lift",
	"carry",
	"throwProp",
	"superHurl",
	"tear",
	"clap",
	"airGrab",
	"plummet",
	"headbutt",
	"knees",
	"vice",
	"farewell",
	"drive",
	"deflected",
	"duck",
	"recover",
	"roll",
	"dash",
	"burst",
	"swing",
	"punt",
	"fault",
	"lash",
];

/** So much of a move along one axis as keeps them within `reach` of the middle (from further out already: only back in). */
function keptIn(at: number, by: number, reach: number): number {
	if (by > 0 && at + by > reach) return Math.max(0, reach - at);
	if (by < 0 && at + by < -reach) return Math.min(0, -reach - at);
	return by;
}

/**
 * Lying fighters can be walked over, and a held one goes where the grabber
 * puts them (as does one just thrown over the grabber's hip); everyone else
 * pushes.
 */
function isSolid(f: FighterState): boolean {
	const k = f.action.kind;
	if (k === "launched" && f.action.landDamage !== undefined && f.action.frame < 12) return false;
	// (Hurled at the far wall, they go through everything: the one who threw them too.)
	if (k === "launched" && f.action.rocket) return false;
	// (On down the stairs, they go past whoever's on them. Stood against, they were held there, bouncing.)
	if (k === "launched" && f.action.onStairs) return false;
	// (Tearing through, the opponent is knocked out of the way, not run up against.)
	if (tearing(f)) return false;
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
	const was = Math.max(0, reach - maths.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z));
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
	/** Over the top of the walls round the arena: held on this side of them, by nothing there is to see. */
	over: boolean;
}

/** Running into a building chunk or a prop: where, and its outward face direction there. */
interface ChunkHit {
	point: Vec3;
	normal: Vec3;
	/** Set when it was a prop. */
	prop?: number;
	/** Set when it was one of the arena's own walls or blocks. */
	wall?: boolean;
	/** Set when it was a floor inside a building, come down onto. */
	floor?: boolean;
	/** Set when it was the edge of a floor, or the side of a step of the stairs they're on. */
	edge?: boolean;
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
/** What's being swung is tried for what's in its way at so many places a tick. */
const SWING_STEPS = 5;
/** Broken over someone (or on the ground), a crate is done for: more damage than it can take (units of X). */
const BROKEN_OVER = 10;
/**
 * A body lying down, for knocking things out from under it, and off it: half its length, half its width, and how high
 * the middle of it is (metres, standard size).
 */
const BODY_HALF_LENGTH = 1.05;
const BODY_HALF_WIDTH = 0.75;
const LYING_AT = 0.22;
/**
 * Where under a fighter to look for something to stand on (shares of their
 * radius from their middle): the middle, a ring halfway out, and a ring
 * nearly at their edge (wedged on the lip of something, that's all that's
 * under them). Not the very edge: a wall they're sliding down is there.
 */
const UNDERFOOT: readonly (readonly [number, number])[] = [
	[0, 0],
	...[0.55, 0.9].flatMap((r) =>
		Array.from({ length: 8 }, (_, k): [number, number] => [
			r * maths.cos((k * Math.PI) / 4),
			r * maths.sin((k * Math.PI) / 4),
		]),
	),
];
/** How far below their feet it can be and still be what they've landed on (metres). */
const SUPPORT_REACH = 0.2;
/** How fast a body lying across a post slides off it (m/s). */
const SLIDE_OFF = 3;
/** How fast a light prop is knocked out of a falling body's way (m/s). */
const KNOCK_ASIDE = 3.5;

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
	const d = maths.hypot(nx, nz);
	if (d < 1e-6) {
		// Exactly on top of each other: split along a's facing so the result is deterministic.
		nx = maths.sin(a.facing);
		nz = maths.cos(a.facing);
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
