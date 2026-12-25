import { PerspectiveCamera, Quaternion, Vector3 } from "three";
import type { ArenaDef } from "../../src/content/arena";
import { type ChunkDef, type CityDef, isCity } from "../../src/content/city";
import { isOutside, OUTSIDE } from "../../src/content/outside";
import {
	FightCamera,
	heldOver,
	hurlOf,
	type Obstacle,
	type Sight,
	streetObstacles,
} from "../../src/render/fightCamera";
import { flightUnder } from "../../src/render/stairView";
import { FITTED, INTACT } from "../../src/sim/destruction";
import { centreOffset } from "../../src/sim/fighter";
import type { PropBox } from "../../src/sim/props";
import type { Sim } from "../../src/sim/sim";
import type { Vec3 } from "../../src/sim/vec";

/** The chase camera on a fight in the city, with nothing drawn: what `GameView` tells it, worked out from the simulation alone. */

/** How far along the line from `from` to `to` a box is first met (1: not on the way, or it starts inside it). */
export function meets(from: Vec3, to: Vec3, c: Vec3, h: Vec3): number {
	let t0 = Number.NEGATIVE_INFINITY;
	let t1 = Number.POSITIVE_INFINITY;
	for (const k of ["x", "y", "z"] as const) {
		const d = to[k] - from[k];
		if (Math.abs(d) < 1e-9) {
			if (Math.abs(from[k] - c[k]) > h[k]) return 1;
			continue;
		}
		const u = (c[k] - h[k] - from[k]) / d;
		const v = (c[k] + h[k] - from[k]) / d;
		t0 = Math.max(t0, Math.min(u, v));
		t1 = Math.min(t1, Math.max(u, v));
	}
	return t1 < t0 || t1 <= 0 || t0 >= 1 || t0 <= 0 ? 1 : t0;
}

/** Does a prop's box, turned as it lies, come between two points? */
export function hides(box: PropBox, from: Vec3, to: Vec3): boolean {
	const { x, y, z, w } = box.q;
	// (Turned back the other way, the box is square on.)
	const turn = new Quaternion(-x, -y, -z, w);
	const within = (p: Vec3) => {
		const v = new Vector3(p.x - box.center.x, p.y - box.center.y, p.z - box.center.z).applyQuaternion(turn);
		return { x: v.x, y: v.y, z: v.z };
	};
	return touches(within(from), within(to), { x: 0, y: 0, z: 0 }, box.half);
}

/** Does the line touch a box at all? */
function touches(from: Vec3, to: Vec3, c: Vec3, h: Vec3): boolean {
	const within = (["x", "y", "z"] as const).every((k) => Math.abs(from[k] - c[k]) <= h[k]);
	return within || meets(from, to, c, h) < 1;
}

/** The buildings of a city: the box round each, and what it's of (the first of its chunks is `from`). */
function boxed(city: CityDef) {
	let first = 0;
	return city.structures.map((s) => {
		const from = first;
		first += s.chunks.length;
		const lo = { x: Number.POSITIVE_INFINITY, y: Number.POSITIVE_INFINITY, z: Number.POSITIVE_INFINITY };
		const hi = { x: Number.NEGATIVE_INFINITY, y: Number.NEGATIVE_INFINITY, z: Number.NEGATIVE_INFINITY };
		for (const c of s.chunks)
			for (const k of ["x", "y", "z"] as const) {
				lo[k] = Math.min(lo[k], c.center[k] - c.half[k]);
				hi[k] = Math.max(hi[k], c.center[k] + c.half[k]);
			}
		return {
			chunks: s.chunks,
			from,
			center: { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2 },
			half: { x: (hi.x - lo.x) / 2, y: (hi.y - lo.y) / 2, z: (hi.z - lo.z) / 2 },
		};
	});
}

/** What `CityView.sunned` says: whether it's open from here, that way, over the walls and past every chunk still standing. */
export function skyOpen(city: CityDef, sim: Sim): (from: Readonly<Vec3>, way: Readonly<Vec3>) => boolean {
	const buildings = boxed(city);
	const walls = city.blocks.filter((b) => b.kind === "wall");
	return (from, way) => {
		const to = { x: from.x + way.x * 70, y: from.y + way.y * 70, z: from.z + way.z * 70 };
		if (walls.some((w) => touches(from, to, w.center, w.half))) return false;
		return !buildings.some(
			(b) =>
				touches(from, to, b.center, b.half) &&
				b.chunks.some((c, i) => sim.destruction?.state(b.from + i) === INTACT && touches(from, to, c.center, c.half)),
		);
	};
}

/** What `CityView.clearTo` sees: the walls round the block, every chunk still standing, and what's hung out on them. */
export function citySight(arena: ArenaDef, sim: Sim): Sight {
	if (!isCity(arena)) return () => 1;
	const inTheWay = (i: number, c: ChunkDef, built: boolean) => {
		const state = sim.destruction?.state(i);
		return state === INTACT || (!built && state === FITTED && isOutside(c.fitting) && OUTSIDE[c.fitting].hides);
	};
	const walls = arena.blocks
		.filter((b) => b.kind === "wall")
		.map((b) => ({ center: b.center, half: { x: b.half.x, y: 1000, z: b.half.z } }));
	const buildings = boxed(arena);
	return (from, to, built = false) => {
		let clear = 1;
		for (const w of walls) clear = Math.min(clear, meets(from, to, w.center, w.half));
		for (const b of buildings) {
			if (!touches(from, to, b.center, b.half)) continue;
			for (const [i, c] of b.chunks.entries())
				if (inTheWay(b.from + i, c, built)) clear = Math.min(clear, meets(from, to, c.center, c.half));
		}
		return clear;
	};
}

/** The chase camera behind one of the two in a fight, kept up with it frame by frame (`frame`). */
export class ChaseShot {
	readonly cam = new FightCamera();
	readonly camera = new PerspectiveCamera(50, 16 / 9, 0.1, 500);
	private readonly boxes: PropBox[] = [];
	private readonly obstacles: Obstacle[] = [];

	constructor(
		private readonly sim: Sim,
		arena: ArenaDef,
		private readonly who: 0 | 1 = 0,
	) {
		this.cam.chase = true;
		this.cam.sight = citySight(arena, sim);
		if (isCity(arena)) this.cam.edge = arena.halfSize;
	}

	/** One frame of the fight as it stands. */
	frame(dt = 1 / 60): void {
		const order = this.who === 0 ? ([0, 1] as const) : ([1, 0] as const);
		const points = order.flatMap((i) => {
			const f = this.sim.fighters[i];
			return [{ ...f.pos }, { x: f.pos.x, y: f.pos.y + 2 * centreOffset(f.def), z: f.pos.z }];
		});
		const me = this.sim.fighters[this.who];
		const count = streetObstacles(this.sim.props, me.pos, this.boxes, this.obstacles);
		this.cam.held = heldOver(me, this.sim.props);
		this.cam.hurl = hurlOf(this.sim.fighters, this.who);
		this.cam.climbing = flightUnder(me, this.sim.destruction, this.cam.onStairs);
		const [a, b] = order.map((i) => this.sim.fighters[i].pos) as [Vec3, Vec3];
		this.cam.update(this.camera, a, b, points, dt, this.obstacles, count);
	}

	/** Where a point is in the picture (0..1 across and down), or null if it's out of it. */
	where(p: Vec3): { x: number; y: number } | null {
		this.camera.updateMatrixWorld();
		const v = new Vector3(p.x, p.y, p.z).project(this.camera);
		return v.z < 1 && Math.max(Math.abs(v.x), Math.abs(v.y)) < 1 ? { x: (v.x + 1) / 2, y: (1 - v.y) / 2 } : null;
	}

	/** How far down it looks (degrees). */
	get tilt(): number {
		this.camera.updateMatrixWorld();
		const down = this.camera.getWorldDirection(new Vector3()).y;
		return (Math.asin(-down) * 180) / Math.PI;
	}
}

/** The same fight from the side, both of them in the picture: the view for two people at one screen. */
export class SideShot extends ChaseShot {
	constructor(sim: Sim, arena: ArenaDef) {
		super(sim, arena);
		this.cam.chase = false;
	}
}

/** A box a camera may not go through, or see through. */
export interface Solid {
	min: Vec3;
	max: Vec3;
}

/** Sight for a few boxes: how far along the line the first of them is (1: none in the way, or it starts inside it). */
export function boxSight(boxes: readonly Solid[]): Sight {
	const all = boxes.map(({ min, max }) => ({
		c: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
		h: { x: (max.x - min.x) / 2, y: (max.y - min.y) / 2, z: (max.z - min.z) / 2 },
	}));
	return (from, to) => all.reduce((clear, b) => Math.min(clear, meets(from, to, b.c, b.h)), 1);
}

/** How deep inside any of the boxes a point is (metres; 0 or less: in none of them). */
export function deepIn(p: Vec3, boxes: readonly Solid[]): number {
	let most = Number.NEGATIVE_INFINITY;
	for (const { min, max } of boxes)
		most = Math.max(most, Math.min(p.x - min.x, max.x - p.x, p.y - min.y, max.y - p.y, p.z - min.z, max.z - p.z));
	return most;
}
