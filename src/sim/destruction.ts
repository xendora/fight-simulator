import { type ChunkDef, SMASH, type StructureDef } from "../content/city";
import { RAPIER } from "./physics";
import type { Rng } from "./rng";
import type { Vec3 } from "./vec";

/** A chunk is part of its building, breaking loose as debris, or cleared away. */
export const INTACT = 0;
export const LOOSE = 1;
export const GONE = 2;

interface Chunk {
	def: ChunkDef;
	structure: number;
	body: InstanceType<typeof RAPIER.RigidBody> | null;
	state: number;
	/** Chunks it touches in the same building, for working out what's still held up. */
	neighbors: number[];
	/** Resting on the ground. */
	footing: boolean;
}

type World = InstanceType<typeof RAPIER.World>;

/**
 * Destructible buildings. Every chunk starts as a fixed body (part of the
 * building: it blocks fighters like any wall). A hard enough impact breaks
 * the chunks round it loose: they become dynamic debris that tumbles and
 * piles up but no longer blocks fighters. Whatever is then no longer joined
 * to the ground through other intact chunks falls too.
 *
 * Lives in the simulation's physics world, so it's deterministic and replays.
 */
export class Destruction {
	private readonly chunks: Chunk[] = [];
	private readonly byCollider = new Map<number, number>();
	/** Loose chunks, oldest first (the oldest are cleared when there are too many). */
	private readonly loose: number[] = [];
	/** Counts every change to which chunks are intact (for anything caching the solid shape). */
	version = 0;
	/** The chunks the last smash or blast broke loose (those it left unsupported too). */
	readonly loosened: number[] = [];
	/** Transforms for drawing: position and rotation (x, y, z, qx, qy, qz, qw) per chunk, now and a tick ago. */
	readonly now: Float32Array;
	readonly before: Float32Array;

	constructor(
		private readonly world: World,
		readonly structures: readonly StructureDef[],
	) {
		for (const [s, structure] of structures.entries()) {
			const first = this.chunks.length;
			for (const def of structure.chunks) {
				const body = world.createRigidBody(
					RAPIER.RigidBodyDesc.fixed().setTranslation(def.center.x, def.center.y, def.center.z),
				);
				const collider = world.createCollider(
					RAPIER.ColliderDesc.cuboid(
						Math.max(0.01, def.half.x - SMASH.inset),
						Math.max(0.01, def.half.y - SMASH.inset),
						Math.max(0.01, def.half.z - SMASH.inset),
					)
						.setDensity(SMASH.density)
						.setFriction(0.8)
						.setRestitution(0.05),
					body,
				);
				this.byCollider.set(collider.handle, this.chunks.length);
				this.chunks.push({
					def,
					structure: s,
					body,
					state: INTACT,
					neighbors: [],
					footing: def.center.y - def.half.y < 0.05,
				});
			}
			linkNeighbors(this.chunks, first, this.chunks.length);
		}
		this.now = new Float32Array(this.chunks.length * 7);
		this.before = new Float32Array(this.chunks.length * 7);
		for (let i = 0; i < this.chunks.length; i++) {
			const c = (this.chunks[i] as Chunk).def.center;
			this.now.set([c.x, c.y, c.z, 0, 0, 0, 1], i * 7);
		}
		this.before.set(this.now);
	}

	get count(): number {
		return this.chunks.length;
	}

	/** How many chunks are loose debris right now. */
	get looseCount(): number {
		return this.loose.length;
	}

	state(i: number): number {
		return (this.chunks[i] as Chunk).state;
	}

	def(i: number): ChunkDef {
		return (this.chunks[i] as Chunk).def;
	}

	structureOf(i: number): number {
		return (this.chunks[i] as Chunk).structure;
	}

	/** The chunk a collider belongs to, if it's one. */
	chunkOf(colliderHandle: number): number | undefined {
		return this.byCollider.get(colliderHandle);
	}

	/**
	 * Break the building chunks round a point, flinging them along `dir` at
	 * a share of `speed`. The hole's size grows with the speed (or is `hole`
	 * metres across its radius, if that's given). Returns how many chunks
	 * broke (none if it was too slow).
	 */
	smash(point: Vec3, dir: Vec3, speed: number, rng: Rng, hole?: number): number {
		this.loosened.length = 0;
		if (speed < SMASH.breakSpeed) return 0;
		const k = Math.min(1, (speed - SMASH.breakSpeed) / (SMASH.fullSpeed - SMASH.breakSpeed));
		const radius = hole ?? SMASH.radius[0] + (SMASH.radius[1] - SMASH.radius[0]) * k;
		const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
		let broke = 0;
		for (let i = 0; i < this.chunks.length; i++) {
			const c = this.chunks[i] as Chunk;
			if (c.state !== INTACT || boxDistance(c.def, point) > radius) continue;
			const fly = speed * SMASH.carry;
			this.loosen(i, {
				x: (dir.x / len) * fly + rng.range(-1, 1) * SMASH.scatter,
				y: (dir.y / len) * fly + rng.range(0, 1) * SMASH.scatter,
				z: (dir.z / len) * fly + rng.range(-1, 1) * SMASH.scatter,
			});
			broke++;
		}
		if (broke > 0) this.collapse(rng);
		return broke;
	}

	/**
	 * A blast: every intact chunk within `radius` of a point is blown away
	 * from it at `speed` (the nearer, the faster), and whatever that leaves
	 * unsupported falls. Returns how many chunks broke.
	 */
	blast(point: Vec3, radius: number, speed: number, rng: Rng): number {
		this.loosened.length = 0;
		let broke = 0;
		for (let i = 0; i < this.chunks.length; i++) {
			const c = this.chunks[i] as Chunk;
			if (c.state !== INTACT) continue;
			const d = boxDistance(c.def, point);
			if (d > radius) continue;
			const dx = c.def.center.x - point.x;
			const dy = c.def.center.y - point.y;
			const dz = c.def.center.z - point.z;
			const len = Math.hypot(dx, dy, dz) || 1;
			const fly = speed * (1 - 0.5 * (d / radius));
			this.loosen(i, {
				x: (dx / len) * fly + rng.range(-1, 1) * SMASH.scatter,
				y: (dy / len) * fly + rng.range(0.5, 1.5) * SMASH.scatter,
				z: (dz / len) * fly + rng.range(-1, 1) * SMASH.scatter,
			});
			broke++;
		}
		if (broke > 0) this.collapse(rng);
		return broke;
	}

	/** Is any intact chunk within `radius` of a point? */
	touching(point: Vec3, radius: number): boolean {
		for (const c of this.chunks) {
			if (c.state === INTACT && boxDistance(c.def, point) <= radius) return true;
		}
		return false;
	}

	/** Record where every loose chunk is (call once per tick, after the physics step). */
	afterStep(): void {
		this.before.set(this.now);
		for (const i of this.loose) {
			const c = this.chunks[i] as Chunk;
			if (!c.body) continue;
			const t = c.body.translation();
			const r = c.body.rotation();
			this.now.set([t.x, t.y, t.z, r.x, r.y, r.z, r.w], i * 7);
		}
	}

	/** Anything no longer joined to the ground through intact chunks falls. */
	private collapse(rng: Rng): void {
		const held = new Uint8Array(this.chunks.length);
		const queue: number[] = [];
		for (let i = 0; i < this.chunks.length; i++) {
			const c = this.chunks[i] as Chunk;
			if (c.state === INTACT && c.footing) {
				held[i] = 1;
				queue.push(i);
			}
		}
		while (queue.length > 0) {
			const i = queue.pop() as number;
			for (const n of (this.chunks[i] as Chunk).neighbors) {
				if (held[n] || (this.chunks[n] as Chunk).state !== INTACT) continue;
				held[n] = 1;
				queue.push(n);
			}
		}
		for (let i = 0; i < this.chunks.length; i++) {
			if ((this.chunks[i] as Chunk).state === INTACT && !held[i]) {
				this.loosen(i, { x: rng.range(-0.5, 0.5), y: 0, z: rng.range(-0.5, 0.5) });
			}
		}
	}

	private loosen(i: number, vel: Vec3): void {
		const c = this.chunks[i] as Chunk;
		if (!c.body || c.state !== INTACT) return;
		c.state = LOOSE;
		c.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
		c.body.setLinvel(vel, true);
		c.body.setAngvel({ x: vel.z * 0.6, y: 0, z: -vel.x * 0.6 }, true);
		this.loose.push(i);
		this.loosened.push(i);
		this.version++;
		// Too much debris: clear the oldest.
		while (this.loose.length > SMASH.maxLoose) {
			const old = this.loose.shift() as number;
			const o = this.chunks[old] as Chunk;
			if (o.body) this.world.removeRigidBody(o.body);
			o.body = null;
			o.state = GONE;
		}
	}
}

/** Distance from a point to a chunk's box (0 inside). */
function boxDistance(def: ChunkDef, p: Vec3): number {
	const dx = Math.max(0, Math.abs(p.x - def.center.x) - def.half.x);
	const dy = Math.max(0, Math.abs(p.y - def.center.y) - def.half.y);
	const dz = Math.max(0, Math.abs(p.z - def.center.z) - def.half.z);
	return Math.hypot(dx, dy, dz);
}

/** Chunks touch when their boxes meet face to face (or edge to edge). */
function linkNeighbors(chunks: Chunk[], from: number, to: number): void {
	const gap = 0.05;
	for (let i = from; i < to; i++) {
		const a = (chunks[i] as Chunk).def;
		for (let j = i + 1; j < to; j++) {
			const b = (chunks[j] as Chunk).def;
			const ox = a.half.x + b.half.x + gap - Math.abs(a.center.x - b.center.x);
			const oy = a.half.y + b.half.y + gap - Math.abs(a.center.y - b.center.y);
			const oz = a.half.z + b.half.z + gap - Math.abs(a.center.z - b.center.z);
			if (ox > 0 && oy > 0 && oz > 0) {
				(chunks[i] as Chunk).neighbors.push(j);
				(chunks[j] as Chunk).neighbors.push(i);
			}
		}
	}
}
