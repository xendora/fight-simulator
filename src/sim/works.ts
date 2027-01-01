import { ANSWER } from "../content/answer";
import { type ArenaBlock, type ArenaDef, testArena } from "../content/arena";
import { type ChunkDef, isCity, keptOut, type StructureDef, underAwnings } from "../content/city";
import { CROWD, MEDIC, PRESS } from "../content/crowd";
import { DAMAGE } from "../content/damage";
import { defaultPair, type FighterDef } from "../content/fighters";
import { MOBILITY } from "../content/flow";
import { SUPER } from "../content/grabs";
import { MOVES, type MoveId, totalFrames } from "../content/moves";
import type { Flight } from "../content/stairs";
import { WRECK } from "../content/wreck";
import * as maths from "../maths";
import { bulletTime } from "./bulletTime";
import type { Wave } from "./clap";
import {
	act,
	afterMove,
	type CombatContext,
	decide,
	endTick,
	GETUP,
	landFromFall,
	resolveHits,
	tracksOpponent,
	tumbleOn,
} from "./combat";
import { Crowd, type WindowSpot } from "./crowd";
import { Destruction, INTACT } from "./destruction";
import type { SimEvent } from "./events";
import type { Fault } from "./fault";
import {
	type ActionKind,
	ageBuffers,
	centreOffset,
	createFighter,
	type FighterState,
	faceToward,
	finishMove,
	readInput,
	setAction,
} from "./fighter";
import { Fires } from "./fires";
import { Getaway } from "./getaway";
import { actGrab, breakOut, decideGrab, landThrow, resolveGrabs } from "./grab";
import { Jets } from "./jets";
import { hauledIn, resolveLash } from "./lash";
import { Openings } from "./openings";
import { initPhysics, RAPIER, stepWorld, tiltXQuat, WORLD_GRAVITY } from "./physics";
import { landPounce, resolvePounce } from "./pounce";
import { FIGHTER_GROUPS, type PropBox, Props } from "./props";
import { Rng } from "./rng";
import { contactDepth, easeApart, isSolid, offset } from "./rules/apart";
import { burn, explosions } from "./rules/blasts";
import { boreThrough, hitBuildings, tearThrough } from "./rules/bodies";
import { holdProps, liftable, pickUp, putDown } from "./rules/carrying";
import { collapses, comesOff, type Dropping, dropped, shrapnelHits } from "./rules/falling";
import { comesDownAt, LAID, offLaid } from "./rules/laid";
import { buildingAlong, clearAlong, freeWay, headroom, ontoAlong, solidAlong } from "./rules/lines";
import { type Collided, collide, downStairs, FALL_LIMIT, lifted, respawn, SKIN, SNAP, wallFor } from "./rules/moving";
import { knockAside, offFighters, offPosts, settleHalves } from "./rules/room";
import { minds, shadesCome, stepCrowd } from "./rules/street";
import { smashAt, stompBlast, strikeArenaWalls, strikeProps, strikeWalls } from "./rules/strikes";
import { drives, missiles, propsMeet, punt, puntable, throwAt } from "./rules/thrown";
import { faultLines, shockwaves, slopeAt } from "./rules/waves";
import type { Bolt, ShadeBlow, ShadeNews } from "./shades";
import type { InputPair, Rules, SimOptions } from "./sim";
import { landStomp } from "./stomp";
import { resolveTear } from "./tear";
import { DT } from "./time";
import type { Vec3 } from "./vec";
import type { Front } from "./wave";
import { offLine, offStood } from "./wreck";

/** Ticks without being hit before training refills health. */
const REFILL_DELAY = 90;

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

/** How far out the ground goes on, from the middle of the block (as far as there are streets to be seen), and how thick it is (m). */
const BEYOND = { far: 200, thick: 4 };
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

/**
 * The works of the simulation: everything there is in one, and the one order it all happens in (`step`). What goes on
 * between the fighters, the street and the buildings is in `rules/`, each file one sort of thing, as plain functions
 * that take the whole of it.
 *
 * It's for those files alone: everybody else has `Sim`, which is this less what's only its own.
 */
export class Works {
	tick = 0;
	readonly seed: number;
	readonly rng: Rng;
	readonly arena: ArenaDef;
	readonly fighters: [FighterState, FighterState];
	/** Who's still to come in, in their order (see `enter`), and where those they came in after are lying. */
	readonly bench: FighterDef[];
	readonly laid: Readonly<FighterState>[] = [];
	/** Every input the simulation has consumed, one pair per tick. */
	readonly inputLog: InputPair[] = [];
	readonly rules: Rules;
	/** Index of the fighter who won (by KO, or on health when time ran out), once someone has. */
	winner: 0 | 1 | null = null;
	/** Time ran out (with `winner` still null, the round was a draw). */
	timeUp = false;
	/** Events since the last drainEvents(). */
	events: SimEvent[] = [];
	/** Who has left themselves open, for the events to say so (see `Openings`). */
	readonly openings = new Openings();
	/** Destructible buildings, in a city. */
	readonly destruction: Destruction | null = null;
	/** Street props (cars, lamp posts, barriers, crates), in a city. */
	readonly props: Props | null = null;
	/** The people in the street, in a city. */
	readonly crowd: Crowd | null = null;
	/** The parked car there's somebody in, who'll have had enough of this before long (null: there isn't one). */
	readonly getaway: Getaway | null = null;
	readonly crowdBoxes: PropBox[] = [];
	/** The cosine and the sine of how far round each of those is turned. */
	readonly crowdTurns: number[] = [];
	readonly burningAt: Readonly<Vec3>[] = [];
	/** What a blast has left burning. */
	readonly fires: Fires;
	/** The mains that hydrants knocked off have left open. */
	readonly jets: Jets;
	/** Tearing through: the props each fighter's dash has already dealt with. */
	readonly torn: [Set<number>, Set<number>] = [new Set(), new Set()];
	/** Thunderclaps' shockwaves on their way (see `shockwaves`), and the band one crossed this tick. */
	readonly waves: Wave[] = [];

	readonly front: Front = {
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
	readonly faults: Fault[] = [];
	/** Pieces of wall a tear-through or a thunderclap broke loose, while they're still dangerous: which chunk, whose doing, until which tick. */
	readonly shrapnel: { chunk: number; by: 0 | 1; until: number }[] = [];
	/** Pieces of building lately broken loose, and whose doing that was, which hurt the bystanders they land on: see `debrisOnCrowd`. */
	readonly falling: { chunk: number; until: number; by: 0 | 1 | null }[] = [];
	/** What has been knocked off the outside of the buildings, till it's down: see `dropped`. */
	readonly dropping: Dropping[] = [];
	/** Who last broke a piece off each building (null: nobody), and so whatever comes down after it. */
	readonly wreckedBy: (0 | 1 | null)[] = [];
	/** Who has just gone into a live junction box, body and all, and is about to have all of it (-1: nobody; see `shock`). */
	inTheBox = -1;
	/** How many of them (pieces of wall: see `shrapnel`) have hit the opponent from each fighter's latest dash, and when the last did. */
	readonly struckByDebris: ({ tick: number; hits: number } | undefined)[] = [undefined, undefined];
	readonly fallen: number[] = [];
	readonly shadeNews: ShadeNews[] = [];
	readonly shadeBlows: ShadeBlow[] = [];
	readonly shadeOut: Bolt[] = [];
	/** The tick the shades last called up are let go (-1: none waiting). */
	shadesGo = -1;
	/** Until which tick each fighter has had enough of a building coming down on them. */
	readonly crushRest: [number, number] = [0, 0];
	/** Scratch, for `offFighters` and `propsMeet`. */
	readonly probe: Vec3 = { x: 0, y: 0, z: 0 };
	readonly jolt: Vec3 = { x: 0, y: 0, z: 0 };
	readonly swungBox = new Float32Array(7);
	readonly place = new Float64Array(7);
	readonly wayOff = { x: 1, z: 0 };
	readonly wayRoom = { x: 1, z: 0 };
	/** The colliders of the arena's own walls and blocks (which never break). */
	readonly arenaWalls = new Set<number>();
	/** The ground's own collider (by handle). */
	readonly grounds = new Set<number>();
	readonly wallBlocks: ArenaBlock[] = [];
	/** The height of the top of the boundary walls (undefined: there are none). */
	wallTop: number | undefined;
	/** A super hurl in flight: the fighter passing through everything, and the props already knocked out of their way. */
	passing = false;
	/** ...and the flight of stairs that somebody's walking on, whose steps don't stop them (see `onStairs`). */
	onSteps: Flight | null = null;
	readonly bored = new Set<number>();

	readonly world: InstanceType<typeof RAPIER.World>;
	readonly controller: InstanceType<typeof RAPIER.KinematicCharacterController>;
	readonly bodies: InstanceType<typeof RAPIER.RigidBody>[] = [];
	readonly colliders: InstanceType<typeof RAPIER.Collider>[] = [];
	disposed = false;

	/** Loads the physics engine if needed, then builds a fresh match. */
	static async create(options: SimOptions = {}): Promise<Works> {
		await initPhysics();
		return new Works(options);
	}

	private constructor(options: SimOptions) {
		this.seed = options.seed ?? 1;
		this.rng = new Rng(this.seed);
		this.arena = options.arena ?? testArena();
		const defs = options.fighters ?? defaultPair();
		this.bench = [...(options.bench ?? [])];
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

		// The ground goes on outside the walls: what's sent over them comes down there, and lies still. (With nothing there,
		// it fell for good, over a kilometre in a fight, and the physics had it to work out all the while.)
		const { halfSize } = this.arena;
		const wide = (BEYOND.far - halfSize) / 2;
		for (const [x, z, halfX, halfZ] of [
			[halfSize + wide, 0, wide, BEYOND.far],
			[-halfSize - wide, 0, wide, BEYOND.far],
			[0, halfSize + wide, halfSize, wide],
			[0, -halfSize - wide, halfSize, wide],
		] as const) {
			const slab = RAPIER.ColliderDesc.cuboid(halfX, BEYOND.thick / 2, halfZ);
			this.grounds.add(this.world.createCollider(slab.setTranslation(x, -BEYOND.thick / 2, z)).handle);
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
		for (const f of this.fighters) this.embody(f);

		this.controller = this.world.createCharacterController(SKIN);
		this.controller.enableAutostep(0.35, 0.2, false);
		this.controller.enableSnapToGround(SNAP);
		this.controller.setMaxSlopeClimbAngle((50 * Math.PI) / 180);
		this.controller.setMinSlopeSlideAngle((55 * Math.PI) / 180);
		this.controller.setApplyImpulsesToDynamicBodies(true);
	}

	/** Give a fighter their body in the world. */
	private embody(f: Readonly<FighterState>): void {
		const body = this.world.createRigidBody(
			RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(f.pos.x, f.pos.y + centreOffset(f.def), f.pos.z),
		);
		// (In a group of their own, so that a thing can be told to ignore fighters: see Props.slice.)
		this.colliders[f.index] = this.world.createCollider(
			RAPIER.ColliderDesc.capsule(f.def.halfHeight, f.def.radius).setCollisionGroups(FIGHTER_GROUPS),
			body,
		);
		this.bodies[f.index] = body;
	}

	/** What an earlier round left lying is put down where it lay, and comes to rest there before there's anybody about. */
	comeToRest(destruction: Destruction, props: Props): void {
		for (let t = 0; t < WRECK.settles; t++) {
			stepWorld(this.world);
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
			room: (p, x, z, max) => solidAlong(this, p, x, z, max),
			onto: (p, x, z, max) => ontoAlong(this, p, x, z, max),
			line: (p, dir, max) => clearAlong(this, p, dir, max),
			fires: this.rules.harmlessFire ? undefined : this.fires,
			headroom: (f, max) => headroom(this, f, max),
			freeWay: (f, x, z, max) => freeWay(this, f, x, z, max),
			placed: (f) => {
				const at = { x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z };
				this.colliders[f.index]?.setTranslation(at);
				this.bodies[f.index]?.setNextKinematicTranslation(at);
			},
			stairs: (f) => downStairs(this, f),
			slope: (x, y, z) => slopeAt(this, x, y, z)?.y ?? null,
			arenaHalf: this.arena.halfSize,
			wallTop: this.wallTop,
			freeSuper: this.rules.freeSuper,
			damageScale: this.rules.damageScale,
			noKoBefore: this.rules.noKoBefore,
			fatal: this.rules.fatal,
			sentOff: this.rules.sentOff,
			world: destruction
				? {
						smash: (p, d, s, by) => smashAt(this, p, d, s, by, by),
						blast: (p, r, power, by) => stompBlast(this, p, r, power, by),
						pickUp: (f, opp) => pickUp(this, f, opp),
						throwAt: (f, opp) => throwAt(this, f, opp),
						putDown: (f) => putDown(this, f),
						puntable: (f, opp) => puntable(this, f, opp),
						punt: (f, opp, prop) => punt(this, f, opp, prop),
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
		bulletTime(fighters[0], this.rules, this.winner !== null || this.timeUp, ctx);
		if (!frozen[0] && !frozen[1]) breakOut(fighters, ctx);
		for (const f of fighters) {
			if (frozen[f.index]) continue;
			const other = fighters[1 - f.index] as FighterState;
			decide(f, other, inputs[f.index], ctx);
			decideGrab(f, other, ctx);
		}
		const want = fighters.map((f) => {
			if (frozen[f.index]) return { x: 0, y: 0, z: 0 };
			boreThrough(this, f, ctx);
			tearThrough(this, f, ctx);
			if (this.jets.push(f)) ctx.events.push({ type: "jet", tick: ctx.tick, who: f.index, point: { ...f.pos } });
			const input = inputs[f.index];
			const other = fighters[1 - f.index] as FighterState;
			const move = hauledIn(f, other) ?? actGrab(f, other, input) ?? act(f, input);
			const off = offPosts(this, f);
			const clear = offLaid(this.laid, f);
			const aside = this.jets.aside[f.index];
			// (Up on the car that's fleeing, they go along with it.)
			const on = (f.grounded && this.getaway?.carries(f.pos)) || { x: 0, z: 0 };
			return {
				x: move.x + (off?.x ?? 0) + (clear?.x ?? 0) + aside.x + on.x * DT,
				y: move.y,
				z: move.z + (off?.z ?? 0) + (clear?.z ?? 0) + aside.z + on.z * DT,
			};
		});

		// Split any fighter-vs-fighter overlap between the two moves...
		const solid = isSolid(a) && isSolid(b);
		const wa = want[0] as Vec3;
		const wb = want[1] as Vec3;
		const first = solid ? easeApart(contactDepth(a, b, wa, wb), a, b) : null;
		const da = first ? offset(wa, first, -first.depth / 2) : wa;
		const db = first ? offset(wb, first, first.depth / 2) : wb;
		let ma = collide(this, 0, da, frozen[0] as boolean);
		let mb = collide(this, 1, db, frozen[1] as boolean);
		// ...and if a wall stopped one of them taking its share, the other takes the rest.
		const rest = solid ? easeApart(contactDepth(a, b, ma.moved, mb.moved), a, b) : null;
		if (rest && rest.depth > 1e-4) {
			ma = collide(this, 0, offset(ma.moved, rest, -rest.depth), frozen[0] as boolean);
			const left = easeApart(contactDepth(a, b, ma.moved, mb.moved), a, b);
			if (left && left.depth > 1e-4) mb = collide(this, 1, offset(mb.moved, left, left.depth), frozen[1] as boolean);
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
				f.wallRun = wallFor(this, f, m.hits, inputs[i]);
				hitBuildings(this, f, m, flying, ctx);
				landFromFall(f, wasGrounded, fallSpeed, ctx);
				landThrow(f, ctx);
				landStomp(f, other, ctx);
				landPounce(f);
				afterMove(f, ctx, inputs[i]);
				if (tracksOpponent(f) && !(wasOnWall && f.action.kind === "free")) {
					const shade = minds(this, f, other);
					const away = this.rules.atEase && other.koed ? inputs[i] : null;
					if (away && maths.hypot(away.moveX, away.moveZ) > 0.1)
						faceToward(f, { x: f.pos.x + away.moveX, y: f.pos.y, z: f.pos.z + away.moveZ });
					else if (!away) faceToward(f, shade ?? other.pos);
				}
			}
			if (f.pos.y < FALL_LIMIT) respawn(this, f);
			const body = this.bodies[i] as InstanceType<typeof RAPIER.RigidBody>;
			body.setNextKinematicTranslation({ x: f.pos.x, y: f.pos.y + centreOffset(f.def), z: f.pos.z });
		}

		this.openings.look(fighters);
		resolveHits(fighters, ctx);
		strikeProps(this);
		strikeWalls(this, ctx);
		strikeArenaWalls(this, ctx);
		resolveGrabs(fighters, ctx);
		resolvePounce(fighters, ctx);
		resolveTear(fighters, ctx);
		shockwaves(this, ctx);
		faultLines(this, ctx);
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

		holdProps(this, ctx);
		drives(this, ctx);
		missiles(this, ctx);
		shrapnelHits(this, ctx);
		explosions(this, ctx);
		burn(this, ctx);
		collapses(this, ctx);
		comesOff(this);
		dropped(this, ctx);
		knockAside(this);
		this.props?.returnPeople();
		offFighters(this);
		this.props?.beforeStep();
		stepWorld(this.world);
		destruction?.afterStep();
		this.props?.afterStep();
		propsMeet(this);
		settleHalves(this);
		stepCrowd(this);
		shadesCome(this, ctx);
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
	 * The next off the bench takes the place of someone knocked out, who stays lying where they fell (`laid`): down out of
	 * the sky, a good way from the one still standing. Only a movie's script asks for this. (Nobody: they weren't out, or
	 * there's nobody left.)
	 */
	enter(who: 0 | 1): boolean {
		const out = this.fighters[who];
		const other = this.fighters[1 - who] as FighterState;
		if (!out.koed || other.koed) return false;
		const def = this.bench.shift();
		if (!def) return false;
		this.laid.push(out);
		const { x, z } = comesDownAt(this.laid, other.pos, this.arena.halfSize, (x, z) => {
			const at = { x, y: 1, z };
			return this.destruction?.touching(at, LAID.about) === true || this.props?.roomAt(at, LAID.about) === false;
		});
		const f = createFighter(who, def, { x, y: LAID.from, z }, maths.atan2(other.pos.x - x, other.pos.z - z));
		f.grounded = false;
		f.coyote = 0;
		f.vel.y = -LAID.falling;
		this.world.removeRigidBody(this.bodies[who] as InstanceType<typeof RAPIER.RigidBody>);
		this.fighters[who] = f;
		this.embody(f);
		this.winner = null;
		this.events.push({ type: "enter", tick: this.tick, who, point: { x, y: 0, z } });
		return true;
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
			// (Only where there is any: a fight kept from before there was still has the fingerprint it had.)
			if (this.rules.bulletTime) nums.push(f.slowLeft, f.slowRest);
		}
		for (const { pos } of this.laid) nums.push(pos.x, pos.y, pos.z);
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

	/**
	 * What a press of Grab would pick up for them from where they stand, for the player to be told (-1: nothing; nor is
	 * a bystander said to be there for it). Or, with `within`, the nearest thing to be had for the walk.
	 */
	liftable(f: FighterState, within?: number): number {
		return liftable(this, f, within);
	}

	/**
	 * How far along a level line from a point (at chest height) the first
	 * thing solid to fighters is: a wall, block, intact building or prop. Up
	 * to `max`. For the AI, between ticks.
	 */
	solidAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
		return solidAlong(this, from, dirX, dirZ, max);
	}

	/**
	 * How far along that line the first thing worth throwing someone into is (a car, a post, a pump, a building's
	 * window: see THROW_ONTO), if it's the first thing there at all; `max` if not.
	 */
	ontoAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
		return ontoAlong(this, from, dirX, dirZ, max);
	}

	/**
	 * How far a fighter could rise straight up from where they are before the top of them met anything solid to
	 * fighters (a ceiling, a roof, a car's underside, the flight of stairs over this one), up to `max`: all of them, but
	 * for a few centimetres off their sides, so that what they're up against doesn't count. For setting someone's height
	 * directly (a throw letting go): never into a roof.
	 */
	headroom(f: Readonly<FighterState>, max: number): number {
		return headroom(this, f, max);
	}

	/**
	 * How far along a level line from a point (at chest height) the first
	 * intact building wall is, up to `max`: something a body can be smashed
	 * through. For the AI, between ticks.
	 */
	buildingAlong(from: Readonly<Vec3>, dirX: number, dirZ: number, max: number): number {
		return buildingAlong(this, from, dirX, dirZ, max);
	}
}
