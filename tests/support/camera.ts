import { PerspectiveCamera, Quaternion, Vector3 } from "three";
import type { ArenaDef } from "../../src/content/arena";
import { isCity } from "../../src/content/city";
import {
	FightCamera,
	heldOver,
	hurlOf,
	type Obstacle,
	type Sight,
	streetObstacles,
} from "../../src/render/fightCamera";
import { INTACT } from "../../src/sim/destruction";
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

/** What `CityView.clearTo` sees: the walls round the block, and every chunk still standing. */
export function citySight(arena: ArenaDef, sim: Sim): Sight {
	if (!isCity(arena)) return () => 1;
	const walls = arena.blocks
		.filter((b) => b.kind === "wall")
		.map((b) => ({ center: b.center, half: { x: b.half.x, y: 1000, z: b.half.z } }));
	let first = 0;
	const buildings = arena.structures.map((s) => {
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
	return (from, to) => {
		let clear = 1;
		for (const w of walls) clear = Math.min(clear, meets(from, to, w.center, w.half));
		for (const b of buildings) {
			if (!touches(from, to, b.center, b.half)) continue;
			for (const [i, c] of b.chunks.entries())
				if (sim.destruction?.state(b.from + i) === INTACT) clear = Math.min(clear, meets(from, to, c.center, c.half));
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
		const [a, b] = order.map((i) => this.sim.fighters[i].pos) as [Vec3, Vec3];
		this.cam.update(this.camera, a, b, points, dt, this.obstacles, count);
	}

	/** How far down it looks (degrees). */
	get tilt(): number {
		this.camera.updateMatrixWorld();
		const down = this.camera.getWorldDirection(new Vector3()).y;
		return (Math.asin(-down) * 180) / Math.PI;
	}
}
