import { type BodyBones, type Carried, carriedPoint } from "./bones";
import type { CapePlace } from "./cape";
import type { Clearance } from "./clearance";
import type { V } from "./ik";
import type { P } from "./points";

/**
 * What's worn gives. A shield on an arm, a fan of a collar, tongues of flame along a head (see gear.ts) stand out further
 * than the body does, and the body is all that's kept clear of the floor and the walls (`Clearance`): if it were kept clear
 * by what it wears, somebody lying on the ground would hover over it on their own shield. So it's the other way about: they
 * lie where anybody would, and what's under them gives way, pushed in or folded down as far as it takes to be out of whatever
 * it's in.
 *
 * What gives together has bones of its own, after all of the body's (`SPARE_BONES`): where the bone it's worn on is, and
 * then moved.
 */

/** Something worn that gives as one. */
export interface Soft {
	/** The bones it's worn on; its own are as many, from this one on. */
	on: readonly number[];
	own: number;
	/**
	 * How much of a push each place on it takes, by where it was made: so much for each metre, and so much anyway. (Nothing
	 * at its root and all of it at its far edge, for what folds; all of it everywhere, for what's only pushed in.)
	 */
	grows: P;
	from: number;
	/** Where on the body it's worn (as it was made): it goes out of things toward there. */
	root: P;
	/** Which of the skin's points are looked at. */
	points: readonly number[];
}

/** They're kept this far off (metres)... */
const OFF = 0.004;
/** ...gone over so many times at the most, as what's pushed out of one thing can come up against the next (among loose bricks, one after another)... */
const ROUNDS = 8;
/** ...and it's moved no further than this. */
const MOST = 0.24;
/**
 * What's wedged all the same, between two things nearer together than it's wide, is drawn in toward what it's worn on as
 * far as has it out of both (the body's clear of things, so there's always room at the root): how far is found by halves,
 * so many of them.
 */
const HALVES = 5;
/** A place that takes less of a push than this has the rest of it moved for this much. */
const LEAST = 0.25;
/**
 * The first so many of a lot's points are all over it (each is the furthest there is from those before it): with nothing as
 * near any of them as the rest are to the nearest of them, and so much more for how it bends, the rest needn't be looked at.
 */
const FIRST = 32;
const BENDS = 1.2;

/** One of them, with what's worked out once. */
interface Piece extends Soft {
	/** The points that are looked at, by themselves: as they were made, and which bones have how much of each. */
	skin: Carried;
	/** How much of a push each of them takes, and where it is with nothing pushing. */
	much: Float32Array;
	at: Float32Array;
	/** How far any of them is from the root, and from the nearest of the `FIRST`. */
	reach: number;
	cover: number;
}

export class Gives {
	private readonly pieces: readonly Piece[];
	/** How far any of it gave when it was last asked, at the most (metres): for whoever's measuring. */
	most = 0;

	/** @param skin whose points those are (a point's shares come to as much for each of them: one, or whatever it is) */
	constructor(skin: Carried, soft: readonly Soft[]) {
		this.pieces = soft.map((s) => {
			const of = (list: ArrayLike<number>, each: number) =>
				Float32Array.from(
					s.points.flatMap((i) => Array.from({ length: each }, (_, k) => list[i * each + k] as number)),
				);
			const position = of(skin.position, 3);
			const weight = of(skin.weight, 4);
			for (let i = 0; i < weight.length; i += 4) {
				const all = weight.subarray(i, i + 4);
				const sum = all.reduce((a, b) => a + b, 0) || 1;
				for (let k = 0; k < 4; k++) all[k] = (all[k] as number) / sum;
			}
			const p = (i: number, k: number) => position[i * 3 + k] as number;
			const each = s.points.map((_, i) => i);
			const apart = (i: number, k: number) => Math.hypot(p(i, 0) - p(k, 0), p(i, 1) - p(k, 1), p(i, 2) - p(k, 2));
			const first = each.slice(0, FIRST);
			return {
				...s,
				skin: { position, bone: of(skin.bone, 4), weight },
				much: Float32Array.from(each, (i) => {
					const much = s.from + p(i, 0) * s.grows[0] + p(i, 1) * s.grows[1] + p(i, 2) * s.grows[2];
					return Math.min(1.2, Math.max(0, much));
				}),
				at: new Float32Array(each.length * 3),
				reach: Math.max(...each.map((i) => Math.hypot(p(i, 0) - s.root[0], p(i, 1) - s.root[1], p(i, 2) - s.root[2]))),
				cover: BENDS * Math.max(...each.map((i) => Math.min(...first.map((k) => apart(i, k))))),
			};
		});
	}

	/** As it's worn, with nothing in its way: once the body's own bones are where they are. */
	hang(bones: BodyBones): void {
		for (const s of this.pieces) this.put(bones, s, 0, 0, 0);
	}

	/** Out of whatever's solid there, with the body drawn at `at`. */
	keepOut(bones: BodyBones, at: Readonly<CapePlace>, clearance: Pick<Clearance, "around">): void {
		const c = Math.cos(at.yaw) * at.scale;
		const s = Math.sin(at.yaw) * at.scale;
		const { p, out, root } = this;
		const world = (o: V) => {
			const { x, y, z } = o;
			o.x = at.x + x * c + z * s;
			o.y = at.y + y * at.scale;
			o.z = at.z - x * s + z * c;
		};
		this.most = 0;
		for (const piece of this.pieces) {
			const { points, much, at: now } = piece;
			const m = bones.matrices;
			const b = (piece.on[0] as number) * 16;
			const r = piece.root;
			const from = (k: number) =>
				(m[b + k] as number) * r[0] +
				(m[b + 4 + k] as number) * r[1] +
				(m[b + 8 + k] as number) * r[2] +
				(m[b + 12 + k] as number);
			const own: P = [from(0), from(1), from(2)];
			[root.x, root.y, root.z] = own;
			world(root);
			const push = clearance.around(root, piece.reach * at.scale + 0.02);
			const near = OFF + piece.cover * at.scale;
			let laid = 0;
			let stuck = false;
			let [dx, dy, dz] = [0, 0, 0];
			for (let round = 0; round <= ROUNDS; round++) {
				let worst = 0;
				let close = false;
				let [wx, wy, wz] = [0, 0, 0];
				for (let k = 0; k < points.length && (k < FIRST || close); k++) {
					if (k === laid) {
						carriedPoint(piece.skin, k, m, p);
						world(p);
						now[k * 3] = p.x;
						now[k * 3 + 1] = p.y;
						now[k * 3 + 2] = p.z;
						laid++;
					}
					const a = much[k] as number;
					p.x = (now[k * 3] as number) + dx * a;
					p.y = (now[k * 3 + 1] as number) + dy * a;
					p.z = (now[k * 3 + 2] as number) + dz * a;
					if (k < FIRST) {
						if (!push(p, near, out, root)) continue;
						close = true;
					}
					if (!push(p, OFF, out, root)) continue;
					const for_ = 1 / Math.max(LEAST, a);
					const far = Math.sqrt(out.x * out.x + out.y * out.y + out.z * out.z) * for_;
					if (far <= worst) continue;
					worst = far;
					wx = out.x * for_;
					wy = out.y * for_;
					wz = out.z * for_;
				}
				if (worst === 0) break;
				// (Pushed about as often as it may be, and in something still. A hair's breadth is only it kept off.)
				stuck = round === ROUNDS && worst > OFF * 1.5;
				if (round === ROUNDS) break;
				dx += wx;
				dy += wy;
				dz += wz;
			}
			const far = Math.sqrt(dx * dx + dy * dy + dz * dz);
			if (far === 0) continue;
			this.most = Math.max(this.most, far);
			if (stuck || far > MOST * at.scale) {
				/** Is any of it in something, that much of its size? */
				const caught = (share: number) => {
					for (let k = 0; k < points.length; k++) {
						p.x = root.x + ((now[k * 3] as number) - root.x) * share;
						p.y = root.y + ((now[k * 3 + 1] as number) - root.y) * share;
						p.z = root.z + ((now[k * 3 + 2] as number) - root.z) * share;
						if (push(p, 0, out, root)) return true;
					}
					return false;
				};
				let [share, no] = [0, 1];
				for (let k = 0; k < HALVES; k++) {
					const half = (share + no) / 2;
					if (caught(half)) no = half;
					else share = half;
				}
				this.drawIn(bones, piece, own, share);
				continue;
			}
			// (Back into the body's own frame.)
			const k = 1 / (at.scale * at.scale);
			this.put(bones, piece, (dx * c - dz * s) * k, dy * at.scale * k, (dx * s + dz * c) * k);
		}
	}

	/** Its own bones: where those it's worn on are, but with only so much of its size, all round this place. */
	private drawIn(bones: BodyBones, piece: Piece, root: P, share: number): void {
		const m = bones.matrices;
		for (let i = 0; i < piece.on.length; i++) {
			const of = (piece.on[i] as number) * 16;
			const to = (piece.own + i) * 16;
			for (let k = 0; k < 12; k++) m[to + k] = (m[of + k] as number) * share;
			for (const [k, r] of root.entries()) m[to + 12 + k] = r + ((m[of + 12 + k] as number) - r) * share;
		}
	}

	/** Its own bones: where those it's worn on are, and moved by so much of this as each place on it takes. */
	private put(bones: BodyBones, piece: Piece, x: number, y: number, z: number): void {
		const m = bones.matrices;
		const [gx, gy, gz] = piece.grows;
		for (let i = 0; i < piece.on.length; i++) {
			const of = (piece.on[i] as number) * 16;
			const to = (piece.own + i) * 16;
			for (let k = 0; k < 16; k++) m[to + k] = m[of + k] as number;
			if (x === 0 && y === 0 && z === 0) continue;
			for (const [col, much] of [gx, gy, gz, piece.from].entries()) {
				const at = to + col * 4;
				m[at] = (m[at] as number) + x * much;
				m[at + 1] = (m[at + 1] as number) + y * much;
				m[at + 2] = (m[at + 2] as number) + z * much;
			}
		}
	}

	private readonly p: V = { x: 0, y: 0, z: 0 };
	private readonly out: V = { x: 0, y: 0, z: 0 };
	private readonly root: V = { x: 0, y: 0, z: 0 };
}
