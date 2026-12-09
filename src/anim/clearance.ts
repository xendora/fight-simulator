import type { ArenaDef } from "../content/arena";
import type { V } from "./ik";
import type { Pose } from "./pose";
import { type Joints, type Limb, rotateBy, solveSkeleton } from "./skeleton";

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

interface Box {
	cx: number;
	cy: number;
	cz: number;
	hx: number;
	hy: number;
	hz: number;
	/** Rotation about x (ramps). */
	cos: number;
	sin: number;
}

/** A body part as a sphere in the rig's space, standard body. */
interface Part {
	name: string;
	at: V;
	radius: number;
}

/** How much a part may still overlap a surface (metres): touching, not inside. */
export const CLEAR_TOLERANCE = 0.005;

export class Clearance {
	private readonly boxes: Box[];
	private readonly parts: Part[] = [];
	private readonly push: V = { x: 0, y: 0, z: 0 };
	private readonly world: V = { x: 0, y: 0, z: 0 };
	/** A point known to be in open space (the body's hips over its feet), to push buried parts back toward. */
	private readonly open: V = { x: 0, y: 0, z: 0 };
	/** The part found deepest by the last deepest() (for test messages). */
	deepestPart = "";

	constructor(arena: Readonly<ArenaDef>) {
		this.boxes = arena.blocks.map((b) => ({
			cx: b.center.x,
			cy: b.center.y,
			cz: b.center.z,
			hx: b.half.x,
			hy: b.half.y,
			hz: b.half.z,
			cos: Math.cos(b.tiltX ?? 0),
			sin: Math.sin(b.tiltX ?? 0),
		}));
		for (let i = 0; i < 40; i++) this.parts.push({ name: "", at: { x: 0, y: 0, z: 0 }, radius: 0 });
	}

	/**
	 * Solve a pose with every part kept clear. Fills `joints` (rig space) and
	 * `shift` (world: how far to move the whole drawn body), and returns how
	 * deep the deepest part still is (0 when clear).
	 */
	fit(pose: Readonly<Pose>, bulk: number, at: Readonly<Placement>, joints: Joints, shift: V): number {
		const s = at.scale;
		this.setOpen(at);
		solveSkeleton(pose, bulk, joints, (limb, target) => this.fixLimb(limb, target, bulk, at));
		const count = this.bodyParts(joints, bulk);
		shift.x = 0;
		shift.y = 0;
		shift.z = 0;
		for (let round = 0; round < 4; round++) {
			// Push out along each axis by the most any part needs (both ways, if squeezed).
			let px = 0;
			let nx = 0;
			let py = 0;
			let ny = 0;
			let pz = 0;
			let nz = 0;
			for (let i = 0; i < count; i++) {
				const part = this.parts[i] as Part;
				this.toWorld(part.at, at, shift);
				if (!this.pushOut(this.world, part.radius * s, this.push, this.open)) continue;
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
		return this.deepest(joints, bulk, at, shift);
	}

	/** How deep the deepest part of an already-solved body goes into any solid (0 when clear). */
	deepest(joints: Readonly<Joints>, bulk: number, at: Readonly<Placement>, shift: Readonly<V>): number {
		const count = this.bodyParts(joints, bulk);
		this.setOpen(at);
		let worst = 0;
		this.deepestPart = "";
		for (let i = 0; i < count; i++) {
			const part = this.parts[i] as Part;
			this.toWorld(part.at, at, shift);
			if (this.pushOut(this.world, part.radius * at.scale, this.push, this.open)) {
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
			// Into the box's frame.
			const dx = p.x + out.x - b.cx;
			const dy0 = p.y + out.y - b.cy;
			const dz0 = p.z + out.z - b.cz;
			const dy = dy0 * b.cos + dz0 * b.sin;
			const dz = -dy0 * b.sin + dz0 * b.cos;
			if (Math.abs(dx) > b.hx + radius || Math.abs(dy) > b.hy + radius || Math.abs(dz) > b.hz + radius) continue;
			const qx = Math.max(-b.hx, Math.min(b.hx, dx));
			const qy = Math.max(-b.hy, Math.min(b.hy, dy));
			const qz = Math.max(-b.hz, Math.min(b.hz, dz));
			let mx = dx - qx;
			let my = dy - qy;
			let mz = dz - qz;
			const dist = Math.hypot(mx, my, mz);
			if (dist >= radius) continue;
			if (dist > 1e-9) {
				// Outside but too close: straight out to the surface plus the radius.
				const k = (radius - dist) / dist;
				mx *= k;
				my *= k;
				mz *= k;
			} else {
				// Centre inside: out through the nearest face that faces open space. (The faces
				// the open point lies beyond; any other face may lead straight into the next
				// solid, like the bottom of a wall into the floor.)
				let tx = 0;
				let ty = 0;
				let tz = 0;
				if (toward) {
					tx = toward.x - b.cx;
					const ty0 = toward.y - b.cy;
					const tz0 = toward.z - b.cz;
					ty = ty0 * b.cos + tz0 * b.sin;
					tz = -ty0 * b.sin + tz0 * b.cos;
				}
				const open = (t: number, h: number) => !toward || Math.abs(t) > h;
				const best = { size: Number.POSITIVE_INFINITY, x: 0, y: 0, z: 0 };
				const consider = (t: number, d: number, h: number, axisIndex: 0 | 1 | 2) => {
					if (!open(t, h)) return;
					const side = toward ? Math.sign(t) : Math.sign(d || 1);
					const e = side * h - d;
					if (Math.abs(e) >= best.size) return;
					best.size = Math.abs(e);
					best.x = axisIndex === 0 ? e + side * radius : 0;
					best.y = axisIndex === 1 ? e + side * radius : 0;
					best.z = axisIndex === 2 ? e + side * radius : 0;
				};
				consider(tx, dx, b.hx, 0);
				consider(ty, dy, b.hy, 1);
				consider(tz, dz, b.hz, 2);
				if (!Number.isFinite(best.size)) continue;
				mx = best.x;
				my = best.y;
				mz = best.z;
			}
			// Back to the world.
			out.x += mx;
			out.y += my * b.cos - mz * b.sin;
			out.z += my * b.sin + mz * b.cos;
			moved = true;
		}
		return moved;
	}

	/** Slide a hand or foot target (rig space) out of any surface. */
	private fixLimb(limb: Limb, target: V, bulk: number, at: Readonly<Placement>): void {
		const hand = limb === "handL" || limb === "handR";
		// A fist is a ball; a foot hangs below the ankle, so the ankle keeps its height above the floor.
		const radius = (hand ? 0.062 * bulk : 0.08) * at.scale;
		this.toWorld(target, at, { x: 0, y: 0, z: 0 });
		if (!this.pushOut(this.world, radius, this.push)) return;
		// Back into the rig's space (undo the facing and size).
		const c = Math.cos(at.yaw);
		const sn = Math.sin(at.yaw);
		const wx = this.push.x / at.scale;
		const wz = this.push.z / at.scale;
		target.x += wx * c - wz * sn;
		target.y += this.push.y / at.scale;
		target.z += wx * sn + wz * c;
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
		const mid = (a: Readonly<V>, c: Readonly<V>, radius: number) =>
			put((a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2, radius);
		const tmp: V = { x: 0, y: 0, z: 0 };
		const off = (q: Joints["qBody"], base: Readonly<V>, x: number, y: number, z: number, radius: number) => {
			rotateBy(q, x, y, z, tmp, base);
			at(tmp, radius);
		};

		at(j.head, 0.125, "head");
		at(j.neck, 0.05 * b, "neck");
		// Chest: a flattened, tapered barrel; its thinnest half-depth front to back.
		name = "chest";
		off(j.qChest, j.chest, 0, -0.08, 0, 0.12 * b);
		off(j.qChest, j.chest, 0, 0.14, 0, 0.136 * b);
		at(j.abs, 0.105 * b, "abs");
		at(j.pelvis, 0.12 * b, "pelvis");
		for (const s of ["L", "R"] as const) {
			const shoulder = s === "L" ? j.shoulderL : j.shoulderR;
			const elbow = s === "L" ? j.elbowL : j.elbowR;
			const fist = s === "L" ? j.fistL : j.fistR;
			const hip = s === "L" ? j.hipL : j.hipR;
			const knee = s === "L" ? j.kneeL : j.kneeR;
			const ankle = s === "L" ? j.ankleL : j.ankleR;
			at(shoulder, 0.075 * b, `arm${s}`);
			mid(shoulder, elbow, 0.058 * b);
			at(elbow, 0.055 * b, `elbow${s}`);
			mid(elbow, fist, 0.052 * b);
			at(fist, 0.062 * b, `fist${s}`);
			at(hip, 0.08 * b, `leg${s}`);
			mid(hip, knee, 0.08 * b);
			at(knee, 0.07 * b, `knee${s}`);
			mid(knee, ankle, 0.065 * b);
			at(ankle, 0.06 * b, `ankle${s}`);
			// The foot: heel and toe along its sole.
			name = `foot${s}`;
			off(j.qBody, ankle, 0, -0.045, -0.05, 0.035);
			off(j.qBody, ankle, 0, -0.045, 0.14, 0.035);
		}
		return n;
	}
}
