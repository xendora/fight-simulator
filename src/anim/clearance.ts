import type { ArenaDef } from "../content/arena";
import { eachBall, FIST, HAND_BALLS, type Hand, shapeOf, WRIST } from "./hands";
import type { V } from "./ik";
import { FOOT, type FootRoom } from "./limbs";
import type { Pose } from "./pose";
import { BODY, type Joints, type Limb, type Q, rotateBy, solveSkeleton } from "./skeleton";
import { type Lays, Lying } from "./terrain";

/**
 * Keeps a drawn body out of the arena's solid geometry: the floor, walls,
 * blocks and ramps. No body part may ever be drawn inside them.
 *
 * Hands and feet are slid out of a surface before the arm or leg is solved,
 * so they rest on it (a hand flat on the floor, a foot against a wall)
 * without moving the rest of the body. Whatever still pokes in (head,
 * torso, knees, elbows: say a body lying against a wall) is cleared by
 * moving the whole body out, the least distance that does it.
 *
 * Purely visual, like the rest of anim/: the simulation's capsules already
 * keep fighters out of walls; this covers the parts of the body that reach
 * past the capsule (a lying body, a swinging arm, a slam into the floor).
 */

/** Where a body is drawn: feet position, facing (radians about up) and size. */
export interface Placement {
	x: number;
	y: number;
	z: number;
	yaw: number;
	scale: number;
}

/**
 * Destructible building chunks: those still intact count as solid. So does what's on the outside of a building
 * (`outside`: an awning, a drainpipe) for as long as it's up. In the fight it isn't, but it comes off at a touch, and
 * till then no hand nor cape may be drawn in it.
 */
export interface ChunkSource {
	readonly count: number;
	/** Changes whenever a chunk stops being intact, or anything's knocked from where it was put. */
	readonly version: number;
	def(i: number): { center: V; half: V; outside?: "hung" | "stood" };
	structureOf(i: number): number;
	/** 0 while intact, 3 for a fitting that's where it was put (see sim/destruction.ts). */
	state(i: number): number;
	/** What's left of a wall with bricks out of it, as boxes (null: the chunk is all there, or isn't laid in brick). */
	parts?(i: number): readonly { center: V; half: V }[] | null;
	/**
	 * Loose bricks (see `BRICK`): which chunks they are, how many ticks have
	 * gone (they move every tick), and where each is now (position and
	 * rotation, seven numbers a chunk).
	 */
	readonly brickFirst?: number;
	readonly brickCount?: number;
	readonly ticks?: number;
	readonly now?: Float32Array;
}

/** Loose bricks are looked up by where they are, in squares this wide (metres). */
const BRICK_CELL = 1;

/** The intact chunks of one building, with the box round them all. */
interface ChunkGroup {
	min: V;
	max: V;
	boxes: Box[];
}

/** A plane in a box's own frame: a unit normal and an offset. */
interface Plane {
	x: number;
	y: number;
	z: number;
	d: number;
}

interface Box {
	cx: number;
	cy: number;
	cz: number;
	hx: number;
	hy: number;
	hz: number;
	/** Rotation, box frame to world, as a 3×3 matrix by rows. */
	m: [number, number, number, number, number, number, number, number, number];
	/** The floor itself (whose top may have been dug into: see `Clearance.ground`). */
	floor?: boolean;
	/** Cut in two: only the part of the box where `x·px + y·py + z·pz + d >= 0` (in its own frame) is there. */
	cut?: Plane | null;
}

const IDENTITY = (): Box["m"] => [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Rotation about x (ramps). */
function tiltX(a: number): Box["m"] {
	const c = Math.cos(a);
	const s = Math.sin(a);
	return [1, 0, 0, 0, c, -s, 0, s, c];
}

/** Rotation from a unit quaternion. */
function fromQuat(q: { x: number; y: number; z: number; w: number }, m: Box["m"]): void {
	const { x, y, z, w } = q;
	m[0] = 1 - 2 * (y * y + z * z);
	m[1] = 2 * (x * y - z * w);
	m[2] = 2 * (x * z + y * w);
	m[3] = 2 * (x * y + z * w);
	m[4] = 1 - 2 * (x * x + z * z);
	m[5] = 2 * (y * z - x * w);
	m[6] = 2 * (x * z - y * w);
	m[7] = 2 * (y * z + x * w);
	m[8] = 1 - 2 * (x * x + y * y);
}

/** A moving solid: an oriented box, or (cut in two) the part of one on one side of a plane. */
interface MovingBox {
	center: V;
	half: V;
	q: { x: number; y: number; z: number; w: number };
	cut?: Plane | null;
}

/** Moving solids, like street props: written into `out`, returning how many. */
export interface MovingSolids {
	solidBoxes(out: MovingBox[], past?: boolean): number;
}

/**
 * The ground as it's drawn, where that isn't flat and at nought: dug into, or its roads lower than its pavements (`Terrain`
 * is one). What's solid and stands on it is drawn moved onto it, so it's looked for where that has it.
 */
export interface DrawnGround extends Lays {
	/** How low the underside of a ball so big can be at a spot. */
	underBall(x: number, z: number, radius: number): number;
	/** How far something small, its underside at `y` over the flat floor, is moved to be on it. */
	settleHard(x: number, z: number, y: number): number;
}

/** A body part as a sphere in the rig's space, standard body. */
interface Part {
	name: string;
	at: V;
	radius: number;
}

/** How much a part may still overlap a surface (metres): touching, not inside. */
export const CLEAR_TOLERANCE = 0.005;
/** The share of last frame's move a body starts this frame's from (so it eases back over a few frames once clear). */
const KEEP_SHIFT = 0.8;
/** How far to look for room for a body that's squeezed (metres), nearest first; and which ways. */
const ESCAPE_DISTANCES = [0.12, 0.25, 0.4, 0.6] as const;
const ESCAPE_WAYS: readonly (readonly [number, number, number])[] = [
	[1, 0, 0],
	[-1, 0, 0],
	[0, 0, 1],
	[0, 0, -1],
	[0.7, 0, 0.7],
	[-0.7, 0, 0.7],
	[0.7, 0, -0.7],
	[-0.7, 0, -0.7],
	[0, 0.6, 0],
];

/** How many balls a body is, with a few to spare; and the left and the right of the middle. */
const PARTS = 90;
/** How far behind the middle of their chest what's over the top of their back goes (metres). */
const BACK = 0.14;
const SIDES = [1, -1] as const;

/** An open hand that's on its way round to how its palm's to be is only known to within this (metres), so it's given that much more room. */
const ON_ITS_WAY = 0.006;

/** (Not moved at all.) */
const NOWHERE: Readonly<V> = { x: 0, y: 0, z: 0 };
/** Nothing of a body is further than this from its middle, 0.9 m up from its feet (metres, a body of ordinary size). */
const REACH = 1.4;
/** What's near a spot is what's within reach of it, and so much further (metres). */
const NEAR_BY = 0.5;
/** A solid whose underside is this close to the floor (or below it) stands on the floor. */
const GROUNDED = 0.05;
/** And what's built on it goes on down so far below it (m): the road at its foot may be drawn that much lower. */
const FOOTING = 0.1;

export class Clearance {
	private readonly boxes: Box[];
	private readonly parts: Part[] = [];
	private readonly push: V = { x: 0, y: 0, z: 0 };
	private readonly world: V = { x: 0, y: 0, z: 0 };
	private readonly wrist: V = { x: 0, y: 0, z: 0 };
	/** A point known to be in open space (the body's hips over its feet), to push buried parts back toward. */
	private readonly open: V = { x: 0, y: 0, z: 0 };
	private groups: ChunkGroup[] = [];
	/** Moving solids, read fresh for each body fitted. */
	private readonly movingRaw: MovingBox[] = [];
	private readonly movingBoxes: Box[] = [];
	private readonly lying = new Lying();
	private movingCount = 0;
	private chunksVersion = -1;
	/** Loose bricks, as boxes, by the square of ground they're over; and the tick they were read on. */
	private readonly brickBoxes: Box[] = [];
	private readonly brickCells = new Map<number, Box[]>();
	private bricksTick = -1;
	/** The part found deepest by the last deepest() (for test messages). */
	deepestPart = "";

	/** The ground as it's drawn. With this set, the floor is that surface, not a flat one. */
	ground: DrawnGround | null = null;

	constructor(
		arena: Readonly<ArenaDef>,
		private readonly chunks?: ChunkSource,
		private readonly moving?: MovingSolids,
	) {
		this.boxes = arena.blocks.map((b) => {
			const floor = b.kind === "ground" && !b.tiltX;
			const more = !floor && !b.tiltX && Math.abs(b.center.y - b.half.y) <= GROUNDED ? FOOTING : 0;
			return {
				cx: b.center.x,
				cy: b.center.y - more / 2,
				cz: b.center.z,
				hx: b.half.x,
				hy: b.half.y + more / 2,
				hz: b.half.z,
				m: tiltX(b.tiltX ?? 0),
				floor,
			};
		});
		for (let i = 0; i < PARTS; i++) this.parts.push({ name: "", at: { x: 0, y: 0, z: 0 }, radius: 0 });
	}

	/**
	 * Solve a pose with every part kept clear. Fills `joints` (rig space) and
	 * `shift` (world: how far to move the whole drawn body), and returns how
	 * deep the deepest part still is (0 when clear).
	 */
	fit(pose: Readonly<Pose>, bulk: number, at: Readonly<Placement>, joints: Joints, shift: V): number {
		this.setOpen(at);
		this.refreshMoving();
		this.around(this.open, REACH * at.scale);
		solveSkeleton(
			pose,
			bulk,
			joints,
			(limb, target) => this.fixLimb(limb, target, bulk, at),
			this.roomFor(at),
			(hand, left, elbow, end, out) => this.fixHand(hand, left, elbow, end, out, bulk, at),
		);
		// Start from most of where the body was moved to last time (`shift` as it comes in), not from
		// scratch: a body squeezed past something is eased back as it comes clear, not snapped back,
		// and doesn't hop from one side of the thing to the other between frames.
		return this.settleFrom(joints, bulk, at, shift, shift.x * KEEP_SHIFT, shift.y * KEEP_SHIFT, shift.z * KEEP_SHIFT);
	}

	/**
	 * Move a body whose joints are already worked out (a ragdoll's) clear of
	 * anything it overlaps. Fills `shift` (world: how far to move the whole
	 * drawn body) and returns how deep the deepest part still is.
	 */
	settle(joints: Readonly<Joints>, bulk: number, at: Readonly<Placement>, shift: V): number {
		return this.settleFrom(joints, bulk, at, shift, 0, 0, 0);
	}

	/** `settle`, starting the search from a given move (0, 0, 0: from where the body is). */
	private settleFrom(
		joints: Readonly<Joints>,
		bulk: number,
		at: Readonly<Placement>,
		shift: V,
		fromX: number,
		fromY: number,
		fromZ: number,
	): number {
		const s = at.scale;
		this.setOpen(at);
		this.refreshMoving();
		const count = this.bodyParts(joints, bulk);
		// (A move too small to see is no move: the body goes back to exactly where it is.)
		const tiny = Math.hypot(fromX, fromY, fromZ) < 0.004;
		shift.x = tiny ? 0 : fromX;
		shift.y = tiny ? 0 : fromY;
		shift.z = tiny ? 0 : fromZ;
		// Only what's near is gone through for each part of them, and that's worked out once: as far as any of them
		// reaches, and as they're moved; and again with more round it for whoever has to go further.
		const started = Math.hypot(shift.x, shift.y, shift.z);
		let within = REACH * s + started;
		const wider = (more: number) => {
			within = REACH * s + started + more;
			this.around(this.open, within);
		};
		const gone = () => Math.hypot(shift.x, shift.y, shift.z) + REACH * s - within;
		this.around(this.open, within);
		// (Up to eight rounds: a body lying in a corner can touch the floor and both walls at once.)
		this.relax(count, at, shift, s, 8);
		if (gone() > NEAR_BY) {
			wider(gone() + 0.5);
			this.relax(count, at, shift, s, 8);
		}
		let depth = this.deepestNear(count, at, shift);
		if (depth <= CLEAR_TOLERANCE) return depth;
		// Still caught: squeezed between things that push opposite ways (a wall and a crate, a floor and
		// an overhang), where easing out a little at a time gets nowhere. Look for room nearby instead:
		// the nearest place the whole body fits, trying the closest first.
		// (And with none of those clear, once more from the best of them: a body slid round the corner of a
		// car, its feet now behind it, has further to go than one look reaches.)
		const best = { x: shift.x, y: shift.y, z: shift.z, depth };
		wider(Math.max(0, gone()) + 2 * (ESCAPE_DISTANCES.at(-1) as number));
		for (let look = 0; look < 2; look++) {
			const from = { x: best.x, y: best.y, z: best.z };
			for (const far of ESCAPE_DISTANCES) {
				for (const [dx, dy, dz] of ESCAPE_WAYS) {
					shift.x = from.x + dx * far;
					shift.y = from.y + dy * far;
					shift.z = from.z + dz * far;
					this.relax(count, at, shift, s, 3);
					depth = this.deepestNear(count, at, shift);
					if (depth < best.depth - 1e-6) {
						best.x = shift.x;
						best.y = shift.y;
						best.z = shift.z;
						best.depth = depth;
					}
					if (depth <= CLEAR_TOLERANCE) return depth;
				}
			}
		}
		shift.x = best.x;
		shift.y = best.y;
		shift.z = best.z;
		return this.deepestNear(count, at, shift);
	}

	/**
	 * Ease a body out of what it overlaps: each round, move it along each
	 * axis by the most any part needs (both ways, if squeezed). `count` is
	 * how many parts `bodyParts` laid out, and it goes by what's `around`.
	 */
	private relax(count: number, at: Readonly<Placement>, shift: V, s: number, rounds: number): void {
		for (let round = 0; round < rounds; round++) {
			let px = 0;
			let nx = 0;
			let py = 0;
			let ny = 0;
			let pz = 0;
			let nz = 0;
			for (let i = 0; i < count; i++) {
				const part = this.parts[i] as Part;
				this.toWorld(part.at, at, shift);
				if (!this.pushNear(this.world, part.radius * s, this.push, this.open)) continue;
				px = Math.max(px, this.push.x);
				nx = Math.min(nx, this.push.x);
				py = Math.max(py, this.push.y);
				ny = Math.min(ny, this.push.y);
				pz = Math.max(pz, this.push.z);
				nz = Math.min(nz, this.push.z);
			}
			if (px - nx + py - ny + pz - nz < 1e-5) break;
			shift.x += px + nx;
			shift.y += py + ny;
			shift.z += pz + nz;
		}
	}

	/** How deep the deepest part of an already-solved body goes into any solid (0 when clear). */
	deepest(joints: Readonly<Joints>, bulk: number, at: Readonly<Placement>, shift: Readonly<V>): number {
		const count = this.bodyParts(joints, bulk);
		this.setOpen(at);
		this.refreshMoving();
		this.around(this.open, REACH * at.scale + Math.hypot(shift.x, shift.y, shift.z));
		return this.deepestNear(count, at, shift);
	}

	/** The same, of the parts as they're laid out already, in what's `around`. */
	private deepestNear(count: number, at: Readonly<Placement>, shift: Readonly<V>): number {
		let worst = 0;
		this.deepestPart = "";
		for (let i = 0; i < count; i++) {
			const part = this.parts[i] as Part;
			this.toWorld(part.at, at, shift);
			if (this.pushNear(this.world, part.radius * at.scale, this.push, this.open)) {
				const d = Math.hypot(this.push.x, this.push.y, this.push.z);
				if (d > worst) {
					worst = d;
					this.deepestPart = part.name;
				}
			}
		}
		return worst;
	}

	/** The body's own spot is open space (the simulation keeps its capsule out of solids). */
	private setOpen(at: Readonly<Placement>): void {
		this.open.x = at.x;
		this.open.y = at.y + 0.9 * at.scale;
		this.open.z = at.z;
	}

	/**
	 * Move a sphere's centre out of every solid it overlaps. Returns whether
	 * it moved; `out` gets the move (world). A centre buried inside a solid
	 * goes out through the face toward `toward` (a point in open space), so a
	 * part deep in a thick wall comes back out on its own side.
	 */
	pushOut(p: V, radius: number, out: V, toward?: Readonly<V>): boolean {
		out.x = 0;
		out.y = 0;
		out.z = 0;
		let moved = false;
		for (const b of this.boxes) {
			// Dug ground: the floor's top is wherever the ground now is at that spot.
			const hit = b.floor && this.ground ? this.pushFloor(b, p, radius, out) : this.pushBox(b, p, radius, out, toward);
			if (hit) moved = true;
		}
		for (let i = 0; i < this.movingCount; i++) {
			if (this.pushBox(this.movingBoxes[i] as Box, p, radius, out, toward)) moved = true;
		}
		this.refreshBricks();
		if (this.brickCells.size > 0) {
			// (A brick is never more than a cell's half from its middle: look in the squares round the sphere.)
			const reach = radius + 0.2;
			const x = p.x + out.x;
			const z = p.z + out.z;
			for (let gx = Math.floor((x - reach) / BRICK_CELL); gx <= Math.floor((x + reach) / BRICK_CELL); gx++) {
				for (let gz = Math.floor((z - reach) / BRICK_CELL); gz <= Math.floor((z + reach) / BRICK_CELL); gz++) {
					const cell = this.brickCells.get(cellKey(gx, gz));
					if (!cell) continue;
					for (const b of cell) if (this.pushBox(b, p, radius, out, toward)) moved = true;
				}
			}
		}
		this.refreshChunks();
		for (const g of this.groups) {
			// Skip buildings nowhere near.
			const r = radius + 0.05;
			const x = p.x + out.x;
			const y = p.y + out.y;
			const z = p.z + out.z;
			if (
				x < g.min.x - r ||
				x > g.max.x + r ||
				y < g.min.y - r ||
				y > g.max.y + r ||
				z < g.min.z - r ||
				z > g.max.z + r
			) {
				continue;
			}
			for (const b of g.boxes) if (this.pushBox(b, p, radius, out, toward)) moved = true;
		}
		return moved;
	}

	/** What's solid near the last spot asked about, in the order `pushOut` goes through it. */
	private readonly near: Box[] = [];

	/**
	 * `pushOut`, for asking about many points round one spot (a cape's hundreds): only what's within reach of it is gone
	 * through for each. Good till the next spot is asked about, or anything moves.
	 */
	around(at: Readonly<V>, reach: number): (p: V, radius: number, out: V, toward?: Readonly<V>) => boolean {
		const { near } = this;
		near.length = 0;
		// (A point pushed out of one thing can come up against the next, so a little further than it's asked.)
		const far = reach + NEAR_BY;
		const add = (b: Box) => {
			const x = at.x - b.cx;
			const y = at.y - b.cy;
			const z = at.z - b.cz;
			const { m } = b;
			const dx = Math.max(0, Math.abs(m[0] * x + m[3] * y + m[6] * z) - b.hx);
			const dy = Math.max(0, Math.abs(m[1] * x + m[4] * y + m[7] * z) - b.hy);
			const dz = Math.max(0, Math.abs(m[2] * x + m[5] * y + m[8] * z) - b.hz);
			// (Dug ground may be piled up higher than it was.)
			const more = b.floor ? far + 0.5 : far;
			if (dx * dx + dy * dy + dz * dz <= more * more) near.push(b);
		};
		for (const b of this.boxes) add(b);
		for (let i = 0; i < this.movingCount; i++) add(this.movingBoxes[i] as Box);
		this.refreshBricks();
		if (this.brickCells.size > 0) {
			for (let gx = Math.floor((at.x - far) / BRICK_CELL); gx <= Math.floor((at.x + far) / BRICK_CELL); gx++)
				for (let gz = Math.floor((at.z - far) / BRICK_CELL); gz <= Math.floor((at.z + far) / BRICK_CELL); gz++)
					for (const b of this.brickCells.get(cellKey(gx, gz)) ?? []) add(b);
		}
		this.refreshChunks();
		for (const g of this.groups) {
			const dx = Math.max(0, g.min.x - at.x, at.x - g.max.x);
			const dy = Math.max(0, g.min.y - at.y, at.y - g.max.y);
			const dz = Math.max(0, g.min.z - at.z, at.z - g.max.z);
			if (dx * dx + dy * dy + dz * dz <= far * far) for (const b of g.boxes) add(b);
		}
		return this.pushNear;
	}

	private readonly pushNear = (p: V, radius: number, out: V, toward?: Readonly<V>): boolean => {
		out.x = 0;
		out.y = 0;
		out.z = 0;
		let moved = false;
		for (const b of this.near) {
			const hit = b.floor && this.ground ? this.pushFloor(b, p, radius, out) : this.pushBox(b, p, radius, out, toward);
			if (hit) moved = true;
		}
		return moved;
	};

	/** Out of the floor where its surface has been dug or piled up: straight up to wherever the ground is there. */
	private pushFloor(b: Box, p: V, radius: number, out: V): boolean {
		const x = p.x + out.x;
		const z = p.z + out.z;
		if (!this.ground || Math.abs(x - b.cx) > b.hx || Math.abs(z - b.cz) > b.hz) return false;
		const top = b.cy + b.hy + this.ground.underBall(x, z, radius);
		const low = p.y + out.y - radius;
		if (low >= top) return false;
		out.y += top - low;
		return true;
	}

	/** Read where the moving solids (props) are now. */
	private refreshMoving(): void {
		if (!this.moving) return;
		this.movingCount = this.moving.solidBoxes(this.movingRaw, true);
		for (let i = 0; i < this.movingCount; i++) {
			const r = this.movingRaw[i] as MovingBox;
			if (!this.movingBoxes[i]) this.movingBoxes[i] = { cx: 0, cy: 0, cz: 0, hx: 0, hy: 0, hz: 0, m: IDENTITY() };
			const b = this.movingBoxes[i] as Box;
			b.cx = r.center.x;
			b.cy = r.center.y;
			b.cz = r.center.z;
			b.hx = r.half.x;
			b.hy = r.half.y;
			b.hz = r.half.z;
			b.cut = r.cut ?? null;
			// (Where the ground has it, and leant as that has it: as it's drawn, see `PropView`.)
			const lie = this.ground && this.lying.of(i, this.ground, r.center, r.half, r.q);
			if (lie) b.cy += lie.up;
			fromQuat(lie ? lie.q : r.q, b.m);
		}
	}

	/** Read where the loose bricks are, once a tick. */
	private refreshBricks(): void {
		const c = this.chunks;
		if (!c?.brickCount || !c.now || c.ticks === this.bricksTick) return;
		this.bricksTick = c.ticks ?? -1;
		this.brickCells.clear();
		const first = c.brickFirst ?? 0;
		const now = c.now;
		for (let k = 0; k < c.brickCount; k++) {
			const i = first + k;
			if (!this.brickBoxes[k]) this.brickBoxes[k] = { cx: 0, cy: 0, cz: 0, hx: 0, hy: 0, hz: 0, m: IDENTITY() };
			// (1: loose. Cleared away, or not yet out of a wall, it isn't anywhere.)
			if (c.state(i) !== 1) continue;
			const b = this.brickBoxes[k] as Box;
			const o = i * 7;
			const h = c.def(i).half;
			b.cx = now[o] as number;
			b.cy = now[o + 1] as number;
			b.cz = now[o + 2] as number;
			b.hx = h.x;
			b.hy = h.y;
			b.hz = h.z;
			// (Drawn where the ground has it, too: see `CityView`.)
			if (this.ground) b.cy += this.ground.settleHard(b.cx, b.cz, b.cy - h.y);
			fromQuat(
				{ x: now[o + 3] as number, y: now[o + 4] as number, z: now[o + 5] as number, w: now[o + 6] as number },
				b.m,
			);
			const key = cellKey(Math.floor(b.cx / BRICK_CELL), Math.floor(b.cz / BRICK_CELL));
			const cell = this.brickCells.get(key);
			if (cell) cell.push(b);
			else this.brickCells.set(key, [b]);
		}
	}

	/** Rebuild the solid building chunks, and what's still up on the outside, when any have broken since last time. */
	private refreshChunks(): void {
		const c = this.chunks;
		if (!c || c.version === this.chunksVersion) return;
		this.chunksVersion = c.version;
		const byStructure = new Map<number, ChunkGroup>();
		for (let i = 0; i < c.count; i++) {
			const state = c.state(i);
			const d = c.def(i);
			if (state !== 0 && !(state === 3 && d.outside)) continue;
			let g = byStructure.get(c.structureOf(i));
			if (!g) {
				g = {
					min: { x: Number.POSITIVE_INFINITY, y: Number.POSITIVE_INFINITY, z: Number.POSITIVE_INFINITY },
					max: { x: Number.NEGATIVE_INFINITY, y: Number.NEGATIVE_INFINITY, z: Number.NEGATIVE_INFINITY },
					boxes: [],
				};
				byStructure.set(c.structureOf(i), g);
			}
			// (A wall with bricks out of it is what's left of it.)
			for (const box of c.parts?.(i) ?? [d]) {
				g.boxes.push({
					cx: box.center.x,
					cy: box.center.y,
					cz: box.center.z,
					hx: box.half.x,
					hy: box.half.y,
					hz: box.half.z,
					m: IDENTITY(),
				});
			}
			g.min.x = Math.min(g.min.x, d.center.x - d.half.x);
			g.min.y = Math.min(g.min.y, d.center.y - d.half.y);
			g.min.z = Math.min(g.min.z, d.center.z - d.half.z);
			g.max.x = Math.max(g.max.x, d.center.x + d.half.x);
			g.max.y = Math.max(g.max.y, d.center.y + d.half.y);
			g.max.z = Math.max(g.max.z, d.center.z + d.half.z);
		}
		this.groups = [...byStructure.values()];
	}

	/** Push a sphere (already moved by `out`) out of one box, adding to `out`. */
	private pushBox(b: Box, p: V, radius: number, out: V, toward?: Readonly<V>): boolean {
		// Into the box's frame.
		const m = b.m;
		const wx = p.x + out.x - b.cx;
		const wy = p.y + out.y - b.cy;
		const wz = p.z + out.z - b.cz;
		const dx = m[0] * wx + m[3] * wy + m[6] * wz;
		const dy = m[1] * wx + m[4] * wy + m[7] * wz;
		const dz = m[2] * wx + m[5] * wy + m[8] * wz;
		if (Math.abs(dx) > b.hx + radius || Math.abs(dy) > b.hy + radius || Math.abs(dz) > b.hz + radius) return false;
		const qx = Math.max(-b.hx, Math.min(b.hx, dx));
		const qy = Math.max(-b.hy, Math.min(b.hy, dy));
		const qz = Math.max(-b.hz, Math.min(b.hz, dz));
		let mx = dx - qx;
		let my = dy - qy;
		let mz = dz - qz;
		const dist = Math.hypot(mx, my, mz);
		// (A bare point, of no size at all, is in it or it isn't: `dist` is 0 either way once it's inside.)
		if (dist > 0 && dist >= radius) return false;
		// What's left of something cut in two: only the part on its side of the cut is there.
		const cut = b.cut;
		const past = cut ? cut.x * dx + cut.y * dy + cut.z * dz + cut.d + radius : 0;
		if (cut && past <= 0) return false;
		let size = 0;
		// Something standing on the floor has nothing under it: never push a part down
		// out of its underside (straight into the floor). Out through an open side instead.
		const grounded = b.cy - (Math.abs(m[3]) * b.hx + Math.abs(m[4]) * b.hy + Math.abs(m[5]) * b.hz) <= GROUNDED;
		const down = dist > 1e-9 && m[3] * mx + m[4] * my + m[5] * mz < -0.5 * dist;
		if (dist > 1e-9 && !(grounded && down)) {
			// Outside but too close: straight out to the surface plus the radius.
			const k = (radius - dist) / dist;
			mx *= k;
			my *= k;
			mz *= k;
			size = radius - dist;
		} else {
			// Centre inside: out through the nearest face that faces open space. (The faces
			// the open point lies beyond; any other face may lead straight into the next
			// solid, like the bottom of a wall into the floor.)
			let tx = 0;
			let ty = 0;
			let tz = 0;
			if (toward) {
				const ox = toward.x - b.cx;
				const oy = toward.y - b.cy;
				const oz = toward.z - b.cz;
				tx = m[0] * ox + m[3] * oy + m[6] * oz;
				ty = m[1] * ox + m[4] * oy + m[7] * oz;
				tz = m[2] * ox + m[5] * oy + m[8] * oz;
			}
			// (Something thrown, or driven, can have come so far onto them that the open point is in it itself. Then all of
			// them goes out by the one face, whichever that's nearest to.)
			const [ix, iy, iz] = [b.hx - Math.abs(tx), b.hy - Math.abs(ty), b.hz - Math.abs(tz)];
			const nearest = toward && ix >= 0 && iy >= 0 && iz >= 0 ? Math.min(ix, iy, iz) : -1;
			const open = (t: number, h: number) => !toward || Math.abs(t) > h || h - Math.abs(t) === nearest;
			const best = { size: Number.POSITIVE_INFINITY, x: 0, y: 0, z: 0 };
			const consider = (t: number, d: number, h: number, axisIndex: 0 | 1 | 2, under: boolean) => {
				if (!open(t, h)) return;
				const side = toward ? Math.sign(t) : Math.sign(d || 1);
				const e = side * h - d;
				const up = m[3 + axisIndex] as number;
				if (grounded && side * up < -0.5 && !(under && p.y + out.y + up * (e + side * radius) >= radius)) return;
				if (Math.abs(e) >= best.size) return;
				best.size = Math.abs(e);
				best.x = axisIndex === 0 ? e + side * radius : 0;
				best.y = axisIndex === 1 ? e + side * radius : 0;
				best.z = axisIndex === 2 ? e + side * radius : 0;
			};
			// (With no way out to the open side but underneath, as for someone under the high end of a ramp, it goes there,
			// if there's room for it over the floor.)
			for (const under of [false, true]) {
				if (Number.isFinite(best.size)) break;
				consider(tx, dx, b.hx, 0, under);
				consider(ty, dy, b.hy, 1, under);
				consider(tz, dz, b.hz, 2, under);
			}
			if (!Number.isFinite(best.size) && !cut) return false;
			mx = best.x;
			my = best.y;
			mz = best.z;
			size = best.size + radius;
		}
		// Out past the cut, where that's the shorter way (and doesn't lead down into the floor).
		if (cut && past < size && !(grounded && m[3] * cut.x + m[4] * cut.y + m[5] * cut.z > 0.5)) {
			mx = -cut.x * past;
			my = -cut.y * past;
			mz = -cut.z * past;
		} else if (!Number.isFinite(size)) return false;
		// Back to the world.
		out.x += m[0] * mx + m[1] * my + m[2] * mz;
		out.y += m[3] * mx + m[4] * my + m[5] * mz;
		out.z += m[6] * mx + m[7] * my + m[8] * mz;
		return true;
	}

	/** Where the body whose feet are being turned is, and whether a foot has room there, turned so: heel and toe clear of everything. */
	private footAt: Readonly<Placement> = { x: 0, y: 0, z: 0, yaw: 0, scale: 1 };
	private readonly footEnd: V = { x: 0, y: 0, z: 0 };
	private readonly footRoom: FootRoom = (ankle, turn: Readonly<Q>) => {
		const { footAt, footEnd } = this;
		for (const along of [FOOT.toe, FOOT.heel]) {
			rotateBy(turn, 0, -FOOT.down, along, footEnd, ankle);
			this.toWorld(footEnd, footAt, NOWHERE);
			// (A hair in is on it: a foot flat on the ground is.)
			if (this.pushOut(this.world, (FOOT.round - 0.001) * footAt.scale, this.push)) return false;
		}
		return true;
	};

	/** Whether a foot of a body drawn here has room (see limbs.ts). For one body at a time. */
	roomFor(at: Readonly<Placement>): FootRoom {
		this.footAt = at;
		return this.footRoom;
	}

	/** Slide a hand or foot target (rig space) out of any surface. */
	private fixLimb(limb: Limb, target: V, bulk: number, at: Readonly<Placement>): void {
		const hand = limb === "handL" || limb === "handR";
		// A fist is a ball; a foot hangs below the ankle, so the ankle keeps its height above the floor.
		const radius = (hand ? FIST * bulk : 0.08) * at.scale;
		this.toWorld(target, at, NOWHERE);
		if (!this.pushNear(this.world, radius, this.push)) return;
		this.toRig(this.push, at);
		target.x += this.push.x;
		target.y += this.push.y;
		target.z += this.push.z;
	}

	/** An open hand, all of it: how far it has to go to be out of whatever some of it is in (see `FixHand`). */
	private fixHand(
		hand: Hand,
		left: boolean,
		elbow: Readonly<V>,
		end: Readonly<V>,
		out: V,
		bulk: number,
		at: Readonly<Placement>,
	): boolean {
		let [px, nx, py, ny, pz, nz] = [0, 0, 0, 0, 0, 0];
		const more = hand.sure < 1 ? ON_ITS_WAY : 0;
		eachBall(hand, left, elbow, end, bulk, (ball, radius) => {
			this.toWorld(ball, at, NOWHERE);
			if (!this.pushNear(this.world, radius * at.scale + more, this.push, this.open)) return;
			const { x, y, z } = this.push;
			px = Math.max(px, x);
			nx = Math.min(nx, x);
			py = Math.max(py, y);
			ny = Math.min(ny, y);
			pz = Math.max(pz, z);
			nz = Math.min(nz, z);
		});
		out.x = px + nx;
		out.y = py + ny;
		out.z = pz + nz;
		if (Math.abs(out.x) + Math.abs(out.y) + Math.abs(out.z) < CLEAR_TOLERANCE) return false;
		this.toRig(out, at);
		return true;
	}

	/** So far in the world, as far in the rig's space (the facing and size undone). */
	private toRig(way: V, at: Readonly<Placement>): void {
		const c = Math.cos(at.yaw) / at.scale;
		const s = Math.sin(at.yaw) / at.scale;
		const { x, z } = way;
		way.x = x * c - z * s;
		way.y /= at.scale;
		way.z = x * s + z * c;
	}

	private toWorld(p: Readonly<V>, at: Readonly<Placement>, shift: Readonly<V>): void {
		const c = Math.cos(at.yaw);
		const sn = Math.sin(at.yaw);
		const s = at.scale;
		this.world.x = at.x + shift.x + (p.x * c + p.z * sn) * s;
		this.world.y = at.y + shift.y + p.y * s;
		this.world.z = at.z + shift.z + (-p.x * sn + p.z * c) * s;
	}

	/** The body as spheres, rig space: joints, the middles of limbs, the torso, the feet. */
	private bodyParts(j: Readonly<Joints>, b: number): number {
		let n = 0;
		let name = "";
		const put = (x: number, y: number, z: number, radius: number) => {
			const part = this.parts[n++] as Part;
			part.name = name;
			part.at.x = x;
			part.at.y = y;
			part.at.z = z;
			part.radius = radius;
		};
		const at = (p: Readonly<V>, radius: number, label?: string) => {
			if (label) name = label;
			put(p.x, p.y, p.z, radius);
		};
		// So much of the way from one joint to the next.
		const on = (a: Readonly<V>, c: Readonly<V>, t: number, radius: number) =>
			put(a.x + (c.x - a.x) * t, a.y + (c.y - a.y) * t, a.z + (c.z - a.z) * t, radius);
		const tmp: V = { x: 0, y: 0, z: 0 };
		const off = (q: Joints["qBody"], base: Readonly<V>, x: number, y: number, z: number, radius: number) => {
			rotateBy(q, x, y, z, tmp, base);
			at(tmp, radius);
		};

		at(j.head, 0.125, "head");
		at(j.neck, 0.05 * b, "neck");
		// Chest: a flattened, tapered barrel, its half-depth front to back; its ribs either side, and the blades of the
		// shoulders with what lies over them.
		name = "chest";
		off(j.qChest, j.chest, 0, -0.08, 0, 0.12 * b);
		// (The line their cape hangs from, and what's over it, is as far behind whatever their build: see `Lies`.)
		off(j.qChest, j.chest, 0, 0.14, Math.min(0, 0.136 * b - BACK), 0.136 * b);
		// (Nor is there room between any of these for a brick, or the edge of a slab.)
		for (const s of SIDES) {
			off(j.qChest, j.chest, 0.09 * b * s, -0.02, -0.012, 0.09 * b);
			off(j.qChest, j.chest, 0.07 * b * s, 0.055, 0.032, 0.093 * b);
			off(j.qChest, j.chest, 0.1 * b * s, 0.06, -0.03, 0.09 * b);
			off(j.qChest, j.chest, 0.13 * b * s, 0.15, -0.055, 0.08 * b);
			// (And where the chest has its shoulders: a yoke, or a hood's mantle, goes with it, and an arm's own joint is drawn
			// up out of there, or squashed in as a limp body comes down on it.)
			off(j.qChest, j.chest, BODY.shoulderOut * b * s, BODY.shoulderUp, 0, 0.08 * b);
		}
		name = "abs";
		for (const s of SIDES) off(j.qSpine, j.abs, 0.045 * b * s, 0, 0.004, 0.09 * b);
		// The hips, the waist over them and the seat.
		at(j.pelvis, 0.12 * b, "pelvis");
		off(j.qPelvis, j.pelvis, 0, -0.09, -0.004, 0.066 * b);
		for (const s of SIDES) {
			off(j.qPelvis, j.pelvis, 0.08 * b * s, 0.07, 0.008, 0.092 * b);
			off(j.qPelvis, j.pelvis, 0.085 * b * s, -0.048, -0.05, 0.078 * b);
		}
		for (const s of ["L", "R"] as const) {
			const shoulder = s === "L" ? j.shoulderL : j.shoulderR;
			const elbow = s === "L" ? j.elbowL : j.elbowR;
			const fore = s === "L" ? j.foreL : j.foreR;
			const hip = s === "L" ? j.hipL : j.hipR;
			const knee = s === "L" ? j.kneeL : j.kneeR;
			const ankle = s === "L" ? j.ankleL : j.ankleR;
			at(shoulder, 0.082 * b, `arm${s}`);
			on(shoulder, elbow, 0.36, 0.076 * b);
			on(shoulder, elbow, 0.7, 0.066 * b);
			at(elbow, 0.062 * b, `elbow${s}`);
			on(elbow, fore, 0.3, 0.07 * b);
			on(elbow, fore, 0.62, 0.05 * b);
			const hand = j.hands[s === "L" ? 0 : 1];
			const shape = shapeOf(hand.open);
			if (shape === "fist") at(fore, FIST * b, `fist${s}`);
			else {
				// An open one: its wrist, and from there its palm, fingers and thumb, as it's turned.
				name = `hand${s}`;
				const back = (-WRIST * b) / (Math.hypot(fore.x - elbow.x, fore.y - elbow.y, fore.z - elbow.z) || 1);
				const wrist = this.wrist;
				wrist.x = fore.x + (fore.x - elbow.x) * back;
				wrist.y = fore.y + (fore.y - elbow.y) * back;
				wrist.z = fore.z + (fore.z - elbow.z) * back;
				for (const [x, y, z, r] of HAND_BALLS[shape])
					off(hand.turn, wrist, (s === "L" ? x : -x) * b, y * b, z * b, r * b);
			}
			at(hip, 0.086 * b, `leg${s}`);
			on(hip, knee, 0.25, 0.09 * b);
			on(hip, knee, 0.5, 0.084 * b);
			on(hip, knee, 0.75, 0.075 * b);
			at(knee, 0.07 * b, `knee${s}`);
			// (A calf's behind the shin, which is what they kneel on.)
			const shin = s === "L" ? j.qShinL : j.qShinR;
			const long = Math.hypot(ankle.x - knee.x, ankle.y - knee.y, ankle.z - knee.z);
			off(shin, knee, 0, 0.25 * long, 0.018 * b, 0.064 * b);
			off(shin, knee, 0, 0.5 * long, 0.01 * b, 0.065 * b);
			on(knee, ankle, 0.75, 0.06 * b);
			at(ankle, 0.055 * b, `ankle${s}`);
			// The foot: its heel and the ball of it, each from edge to edge, its arch between them, and its toes, along its sole.
			name = `foot${s}`;
			const foot = s === "L" ? j.qFootL : j.qFootR;
			for (const e of SIDES) {
				off(foot, ankle, 0.011 * b * e, -FOOT.down, FOOT.heel, FOOT.round);
				off(foot, ankle, 0.024 * b * e, -FOOT.down, 0.085, FOOT.round);
			}
			off(foot, ankle, 0, -FOOT.down, 0.02, FOOT.round);
			off(foot, ankle, 0, -FOOT.down, FOOT.toe, FOOT.round);
		}
		return n;
	}
}

/** A square of ground's key, for looking loose bricks up by. */
function cellKey(gx: number, gz: number): number {
	return (gx + 4096) * 8192 + gz + 4096;
}
