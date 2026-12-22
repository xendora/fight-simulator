import type { V } from "./ik";
import { type Joints, type Q, rotateBy } from "./skeleton";

/**
 * A knocked-out body gone limp: the skeleton's joints as loose points held
 * together by the bones between them, falling under gravity, tumbling with
 * the blow that felled them, and kept out of the floor, walls, cars and
 * crates by the same clearance that guards a living body. It slides down
 * what it hits and drapes over what it lands on.
 *
 * Purely visual and headless: the simulation only knows they're out.
 */

const NAMES = [
	"pelvis",
	"abs",
	"chest",
	"neck",
	"head",
	"shoulderL",
	"shoulderR",
	"elbowL",
	"elbowR",
	"fistL",
	"fistR",
	"hipL",
	"hipR",
	"kneeL",
	"kneeR",
	"ankleL",
	"ankleR",
] as const;
type Name = (typeof NAMES)[number];
const INDEX = Object.fromEntries(NAMES.map((n, i) => [n, i])) as Record<Name, number>;

/** How big each joint is for keeping it out of things (standard body; the torso and limbs widen with bulk). */
const RADIUS: Record<Name, [number, boolean]> = {
	pelvis: [0.14, true],
	abs: [0.12, true],
	chest: [0.15, true],
	neck: [0.06, true],
	head: [0.13, false],
	shoulderL: [0.08, true],
	shoulderR: [0.08, true],
	elbowL: [0.06, true],
	elbowR: [0.06, true],
	fistL: [0.066, true],
	fistR: [0.066, true],
	hipL: [0.085, true],
	hipR: [0.085, true],
	kneeL: [0.075, true],
	kneeR: [0.075, true],
	// (The foot hangs below the ankle.)
	ankleL: [0.09, false],
	ankleR: [0.09, false],
};

/** Bones and braces: pairs of joints that keep their distance. */
const STICKS: [Name, Name][] = [
	// Spine, and braces that keep it from folding flat.
	["pelvis", "abs"],
	["abs", "chest"],
	["chest", "neck"],
	["neck", "head"],
	["pelvis", "chest"],
	["chest", "head"],
	// Shoulders and hips, braced into a torso that holds its shape.
	["chest", "shoulderL"],
	["chest", "shoulderR"],
	["shoulderL", "shoulderR"],
	["neck", "shoulderL"],
	["neck", "shoulderR"],
	["pelvis", "hipL"],
	["pelvis", "hipR"],
	["hipL", "hipR"],
	["abs", "hipL"],
	["abs", "hipR"],
	["shoulderL", "hipL"],
	["shoulderR", "hipR"],
	["shoulderL", "hipR"],
	["shoulderR", "hipL"],
	["abs", "shoulderL"],
	["abs", "shoulderR"],
	// Limbs.
	["shoulderL", "elbowL"],
	["elbowL", "fistL"],
	["shoulderR", "elbowR"],
	["elbowR", "fistR"],
	["hipL", "kneeL"],
	["kneeL", "ankleL"],
	["hipR", "kneeR"],
	["kneeR", "ankleR"],
];

/** Pairs that may come no closer than a share of how far apart they started (limbs don't fold flat or pass through the body). */
const APART: [Name, Name, number][] = [
	["shoulderL", "fistL", 0.3],
	["shoulderR", "fistR", 0.3],
	["hipL", "ankleL", 0.35],
	["hipR", "ankleR", 0.35],
	["kneeL", "kneeR", 0.6],
	["ankleL", "ankleR", 0.5],
	["head", "pelvis", 0.75],
	["elbowL", "elbowR", 0.5],
	["kneeL", "chest", 0.45],
	["kneeR", "chest", 0.45],
];

/**
 * Knees and elbows only bend one way. Each: the bone above the joint, the
 * joint, the end of the bone below it, the two points that give the body's
 * left-to-right line there (the hinge's axis), and which way the lower bone
 * may swing from straight: a shin only backward (−1), a forearm only forward (+1).
 */
const HINGES: [Name, Name, Name, Name, Name, number][] = [
	["hipL", "kneeL", "ankleL", "hipL", "hipR", -1],
	["hipR", "kneeR", "ankleR", "hipL", "hipR", -1],
	["shoulderL", "elbowL", "fistL", "shoulderL", "shoulderR", 1],
	["shoulderR", "elbowR", "fistR", "shoulderL", "shoulderR", 1],
];
/** How much of a joint bent the wrong way is put right each round. */
const HINGE_STIFF = 0.5;

const SUBSTEP = 1 / 120;
const MAX_SUBSTEPS = 5;
const ROUNDS = 8;
/** Share of its motion the body keeps each step in the air. */
const DRAG = 0.992;
/** Share of its sliding speed a joint keeps each step while it's against something. */
const GRIP = 0.82;
/** How soon the toes point down along the leg as the body turns face down (1: only once it's flat on its face). */
const TOES = 1.6;
/** Seconds after which a body at rest stops being simulated. */
const SETTLE_AFTER = 6;

/** Where the body is drawn: its feet, its turn, and its size. */
export interface RagdollPlace {
	x: number;
	y: number;
	z: number;
	yaw: number;
	scale: number;
}

export type KeepOut = (p: V, radius: number, out: V, toward?: Readonly<V>) => boolean;

export class Ragdoll {
	/** Joint positions in the world: x, y, z each, in NAMES order. */
	readonly points = new Float32Array(NAMES.length * 3);
	private readonly before = new Float32Array(NAMES.length * 3);
	private readonly rest: number[] = [];
	private readonly apart: number[] = [];
	private readonly radius: number[] = [];
	private carry = 0;
	age = 0;
	private readonly p: V = { x: 0, y: 0, z: 0 };
	private readonly push: V = { x: 0, y: 0, z: 0 };
	private readonly open: V = { x: 0, y: 0, z: 0 };

	/**
	 * Go limp from a pose: the joints as drawn (rig space, with where the rig
	 * is placed), moving at `vel` (m/s), and spun by the blow (`spin`: extra
	 * speed at the head, fading to none at the feet).
	 */
	constructor(
		j: Readonly<Joints>,
		place: Readonly<RagdollPlace>,
		bulk: number,
		vel: Readonly<V>,
		spin: Readonly<V>,
		private readonly gravity: number,
	) {
		const c = Math.cos(place.yaw);
		const s = Math.sin(place.yaw);
		const k = place.scale;
		const pts = this.points;
		for (const [i, n] of NAMES.entries()) {
			const p = j[n];
			pts[i * 3] = place.x + (p.x * c + p.z * s) * k;
			pts[i * 3 + 1] = place.y + p.y * k;
			pts[i * 3 + 2] = place.z + (-p.x * s + p.z * c) * k;
			const [r, wide] = RADIUS[n];
			this.radius.push(r * (wide ? bulk : 1) * k);
		}
		// Higher parts get more of the blow's spin.
		const low = Math.min(...NAMES.map((_, i) => pts[i * 3 + 1] as number));
		const high = Math.max(...NAMES.map((_, i) => pts[i * 3 + 1] as number));
		for (let i = 0; i < NAMES.length; i++) {
			const t = high > low ? ((pts[i * 3 + 1] as number) - low) / (high - low) : 0.5;
			this.before[i * 3] = (pts[i * 3] as number) - (vel.x + spin.x * t) * SUBSTEP;
			this.before[i * 3 + 1] = (pts[i * 3 + 1] as number) - (vel.y + spin.y * t) * SUBSTEP;
			this.before[i * 3 + 2] = (pts[i * 3 + 2] as number) - (vel.z + spin.z * t) * SUBSTEP;
		}
		for (const [a, b] of STICKS) this.rest.push(this.gap(INDEX[a], INDEX[b]));
		for (const [a, b, share] of APART) this.apart.push(this.gap(INDEX[a], INDEX[b]) * share);
	}

	private gap(a: number, b: number): number {
		const p = this.points;
		return Math.hypot(
			(p[a * 3] as number) - (p[b * 3] as number),
			(p[a * 3 + 1] as number) - (p[b * 3 + 1] as number),
			(p[a * 3 + 2] as number) - (p[b * 3 + 2] as number),
		);
	}

	/** At rest (so nothing more needs working out). */
	get settled(): boolean {
		return this.age > SETTLE_AFTER;
	}

	/**
	 * Move the body on by `dt` seconds.
	 * @param tow where the simulation has the body (its feet), while it's still carrying it along
	 *   (flying, skidding, going through a wall): the hips are drawn after it. Null once it's come to rest.
	 * @param keepOut moves a joint out of the floor, walls and props
	 */
	step(dt: number, tow: Readonly<V> | null, keepOut: KeepOut): void {
		if (this.settled) return;
		this.age += dt;
		this.carry = Math.min(this.carry + dt, SUBSTEP * MAX_SUBSTEPS);
		const pts = this.points;
		const was = this.before;
		while (this.carry >= SUBSTEP) {
			this.carry -= SUBSTEP;
			for (let i = 0; i < pts.length; i += 3) {
				for (let a = 0; a < 3; a++) {
					const now = pts[i + a] as number;
					const v = (now - (was[i + a] as number)) * DRAG;
					was[i + a] = now;
					pts[i + a] = now + v - (a === 1 ? this.gravity * SUBSTEP * SUBSTEP : 0);
				}
			}
			if (tow) {
				// Carried along by where the simulation has the body: the hips follow it across the ground.
				const h = INDEX.pelvis * 3;
				const pull = 0.12;
				const dx = (tow.x - (pts[h] as number)) * pull;
				const dz = (tow.z - (pts[h + 2] as number)) * pull;
				for (const n of ["pelvis", "abs", "chest", "hipL", "hipR"] as const) {
					const i = INDEX[n] * 3;
					pts[i] = (pts[i] as number) + dx;
					pts[i + 2] = (pts[i + 2] as number) + dz;
				}
			}
			for (let round = 0; round < ROUNDS; round++) this.hold();
			this.offSolids(keepOut);
		}
	}

	/** Bones keep their length; limbs keep from folding flat. */
	private hold(): void {
		const pts = this.points;
		const pull = (a: number, b: number, rest: number, onlyApart: boolean) => {
			const ia = a * 3;
			const ib = b * 3;
			const dx = (pts[ib] as number) - (pts[ia] as number);
			const dy = (pts[ib + 1] as number) - (pts[ia + 1] as number);
			const dz = (pts[ib + 2] as number) - (pts[ia + 2] as number);
			const d = Math.hypot(dx, dy, dz) || 1e-6;
			if (onlyApart && d >= rest) return;
			const off = ((d - rest) / d) * 0.5;
			pts[ia] = (pts[ia] as number) + dx * off;
			pts[ia + 1] = (pts[ia + 1] as number) + dy * off;
			pts[ia + 2] = (pts[ia + 2] as number) + dz * off;
			pts[ib] = (pts[ib] as number) - dx * off;
			pts[ib + 1] = (pts[ib + 1] as number) - dy * off;
			pts[ib + 2] = (pts[ib + 2] as number) - dz * off;
		};
		for (const [k, [a, b]] of STICKS.entries()) pull(INDEX[a], INDEX[b], this.rest[k] as number, false);
		for (const [k, [a, b]] of APART.entries()) pull(INDEX[a], INDEX[b], this.apart[k] as number, true);
		for (const h of HINGES) this.hinge(h);
	}

	/**
	 * Keep a knee or elbow from bending backward: if the lower bone has swung
	 * to the wrong side of the upper one, the joint and the far end are moved
	 * until it's straight again.
	 */
	private hinge([top, mid, end, left, right, way]: (typeof HINGES)[number]): void {
		const pts = this.points;
		const t = INDEX[top] * 3;
		const m = INDEX[mid] * 3;
		const e = INDEX[end] * 3;
		const l = INDEX[left] * 3;
		const r = INDEX[right] * 3;
		// The upper bone, and the body's left-to-right line.
		const ux = (pts[m] as number) - (pts[t] as number);
		const uy = (pts[m + 1] as number) - (pts[t + 1] as number);
		const uz = (pts[m + 2] as number) - (pts[t + 2] as number);
		const ax = (pts[l] as number) - (pts[r] as number);
		const ay = (pts[l + 1] as number) - (pts[r + 1] as number);
		const az = (pts[l + 2] as number) - (pts[r + 2] as number);
		// The way the joint faces: square to both (forward, for a limb hanging down).
		let nx = uy * az - uz * ay;
		let ny = uz * ax - ux * az;
		let nz = ux * ay - uy * ax;
		const nl = Math.hypot(nx, ny, nz);
		// (A limb held straight out to the side has no forward to speak of: leave it be.)
		if (nl < 0.3 * Math.hypot(ux, uy, uz) * Math.hypot(ax, ay, az)) return;
		nx /= nl;
		ny /= nl;
		nz /= nl;
		const fx = (pts[e] as number) - (pts[m] as number);
		const fy = (pts[e + 1] as number) - (pts[m + 1] as number);
		const fz = (pts[e + 2] as number) - (pts[m + 2] as number);
		// How far the lower bone has swung the wrong way (metres at its end).
		const wrong = -way * (fx * nx + fy * ny + fz * nz);
		if (wrong <= 0) return;
		const k = wrong * HINGE_STIFF * 0.5 * way;
		pts[e] = (pts[e] as number) + nx * k;
		pts[e + 1] = (pts[e + 1] as number) + ny * k;
		pts[e + 2] = (pts[e + 2] as number) + nz * k;
		pts[m] = (pts[m] as number) - nx * k;
		pts[m + 1] = (pts[m + 1] as number) - ny * k;
		pts[m + 2] = (pts[m + 2] as number) - nz * k;
	}

	/**
	 * How far a knee or elbow is bent the wrong way, as a share of the lower
	 * bone's length (0: not at all). For tests.
	 */
	bentBackward(): number {
		const pts = this.points;
		let worst = 0;
		for (const [top, mid, end, left, right, way] of HINGES) {
			const at = (n: Name, a: number) => pts[INDEX[n] * 3 + a] as number;
			const u = [0, 1, 2].map((a) => at(mid, a) - at(top, a)) as [number, number, number];
			const ax = [0, 1, 2].map((a) => at(left, a) - at(right, a)) as [number, number, number];
			const f = [0, 1, 2].map((a) => at(end, a) - at(mid, a)) as [number, number, number];
			const n = [u[1] * ax[2] - u[2] * ax[1], u[2] * ax[0] - u[0] * ax[2], u[0] * ax[1] - u[1] * ax[0]];
			const nl = Math.hypot(...n);
			if (nl < 0.3 * Math.hypot(...u) * Math.hypot(...ax)) continue;
			const wrong = (-way * (f[0] * (n[0] as number) + f[1] * (n[1] as number) + f[2] * (n[2] as number))) / nl;
			worst = Math.max(worst, wrong / (Math.hypot(...f) || 1));
		}
		return worst;
	}

	/** Out of the floor, walls and props, dragging against whatever it touches. */
	private offSolids(keepOut: KeepOut): void {
		const pts = this.points;
		const was = this.before;
		// Open space: the middle of the body, a little above it.
		const c = INDEX.chest * 3;
		this.open.x = pts[c] as number;
		this.open.y = (pts[c + 1] as number) + 0.6;
		this.open.z = pts[c + 2] as number;
		for (let n = 0; n < NAMES.length; n++) {
			const i = n * 3;
			this.p.x = pts[i] as number;
			this.p.y = pts[i + 1] as number;
			this.p.z = pts[i + 2] as number;
			if (!keepOut(this.p, this.radius[n] as number, this.push, this.open)) continue;
			pts[i] = this.p.x + this.push.x;
			pts[i + 1] = this.p.y + this.push.y;
			pts[i + 2] = this.p.z + this.push.z;
			// No bounce off it, and it grips: only the slide along the surface is kept, and that soon stops.
			const pl = Math.hypot(this.push.x, this.push.y, this.push.z) || 1;
			const nx = this.push.x / pl;
			const ny = this.push.y / pl;
			const nz = this.push.z / pl;
			const vx = this.p.x - (was[i] as number);
			const vy = this.p.y - (was[i + 1] as number);
			const vz = this.p.z - (was[i + 2] as number);
			const into = vx * nx + vy * ny + vz * nz;
			was[i] = (pts[i] as number) - (vx - nx * into) * GRIP;
			was[i + 1] = (pts[i + 1] as number) - (vy - ny * into) * GRIP;
			was[i + 2] = (pts[i + 2] as number) - (vz - nz * into) * GRIP;
		}
	}

	/** Move the whole body (when clearance has had to shift what's drawn). */
	shift(dx: number, dy: number, dz: number): void {
		for (let i = 0; i < this.points.length; i += 3) {
			this.points[i] = (this.points[i] as number) + dx;
			this.points[i + 1] = (this.points[i + 1] as number) + dy;
			this.points[i + 2] = (this.points[i + 2] as number) + dz;
			this.before[i] = (this.before[i] as number) + dx;
			this.before[i + 1] = (this.before[i + 1] as number) + dy;
			this.before[i + 2] = (this.before[i + 2] as number) + dz;
		}
	}

	/** Where to place the rig so the body is drawn round it: under the hips. */
	placeUnder(out: RagdollPlace): RagdollPlace {
		const h = INDEX.pelvis * 3;
		out.x = this.points[h] as number;
		out.z = this.points[h + 2] as number;
		let low = Number.POSITIVE_INFINITY;
		for (let i = 1; i < this.points.length; i += 3) low = Math.min(low, this.points[i] as number);
		out.y = low - 0.1;
		return out;
	}

	/**
	 * The body as the rig's joints (in the rig's own space, for a rig placed
	 * at `place`), with each part of the torso turned to follow its points.
	 */
	toJoints(place: Readonly<RagdollPlace>, out: Joints): Joints {
		const c = Math.cos(place.yaw);
		const s = Math.sin(place.yaw);
		const k = 1 / place.scale;
		for (const [i, n] of NAMES.entries()) {
			const x = ((this.points[i * 3] as number) - place.x) * k;
			const y = ((this.points[i * 3 + 1] as number) - place.y) * k;
			const z = ((this.points[i * 3 + 2] as number) - place.z) * k;
			const p = out[n];
			p.x = x * c - z * s;
			p.y = y;
			p.z = x * s + z * c;
		}
		// Each part faces the way its points lie: "left" from one side to the other, "up" along the spine.
		frame(out.qPelvis, sub(out.hipL, out.hipR), sub(out.abs, out.pelvis));
		frame(out.qSpine, sub(out.shoulderL, out.shoulderR, sub(out.hipL, out.hipR)), sub(out.chest, out.pelvis));
		frame(out.qChest, sub(out.shoulderL, out.shoulderR), sub(out.neck, out.abs));
		frame(out.qHead, sub(out.shoulderL, out.shoulderR), sub(out.head, out.neck));
		// (The feet take the whole body's turn: here, the hips'. But face down, the toes lie along the leg. Pointing
		// the way the body faces they'd be in the ground, and clearance would lift the whole of it off them, again
		// and again.)
		frame(out.qBody, sub(out.hipL, out.hipR), sub(out.chest, out.pelvis));
		const down = -rotateBy(out.qBody, 0, 0, 1, ahead).y;
		if (down > 0) tip(out.qBody, Math.min(1, down * TOES) * (Math.PI / 2));
		return out;
	}
}

/** The parts of clearance a limp body needs. */
export interface LimpGuard {
	pushOut: KeepOut;
	settle(joints: Readonly<Joints>, bulk: number, at: Readonly<RagdollPlace>, shift: V): number;
}

/**
 * One frame of a limp body, as it's drawn: move it on, work out where the
 * rig sits and its joints, and give clearance the last word. Fills `place`
 * and `joints`; returns how deep the deepest part still is (0 when clear).
 */
export function limpFrame(
	ragdoll: Ragdoll,
	dt: number,
	tow: Readonly<V> | null,
	guard: LimpGuard,
	bulk: number,
	place: RagdollPlace,
	joints: Joints,
	shift: V,
): number {
	ragdoll.step(dt, tow, (p, r, out, toward) => guard.pushOut(p, r, out, toward));
	ragdoll.placeUnder(place);
	ragdoll.toJoints(place, joints);
	const depth = guard.settle(joints, bulk, place, shift);
	if (shift.x !== 0 || shift.y !== 0 || shift.z !== 0) {
		ragdoll.shift(shift.x, shift.y, shift.z);
		place.x += shift.x;
		place.y += shift.y;
		place.z += shift.z;
	}
	return depth;
}

const ahead: V = { x: 0, y: 0, z: 0 };
const ta: V = { x: 0, y: 0, z: 0 };
const tb: V = { x: 0, y: 0, z: 0 };
let flip = false;
/** a − b (plus `add`, if given), into one of two scratch vectors in turn. */
function sub(a: Readonly<V>, b: Readonly<V>, add?: Readonly<V>): V {
	flip = !flip;
	const o = flip ? ta : tb;
	const ax = add ? add.x : 0;
	const ay = add ? add.y : 0;
	const az = add ? add.z : 0;
	const x = a.x - b.x + ax;
	const y = a.y - b.y + ay;
	const z = a.z - b.z + az;
	o.x = x;
	o.y = y;
	o.z = z;
	return o;
}

/** Turn a rotation about its own x axis (its left): what pointed ahead of it goes down toward its feet. */
function tip(q: Q, angle: number): void {
	const s = Math.sin(angle / 2);
	const c = Math.cos(angle / 2);
	const [x, y, z, w] = q;
	q[0] = x * c + w * s;
	q[1] = y * c + z * s;
	q[2] = z * c - y * s;
	q[3] = w * c - x * s;
}

/** The rotation whose x axis is along `left` and whose y axis is as near `up` as that allows. */
function frame(out: Q, left: Readonly<V>, up: Readonly<V>): void {
	let lx = left.x;
	let ly = left.y;
	let lz = left.z;
	const ll = Math.hypot(lx, ly, lz) || 1;
	lx /= ll;
	ly /= ll;
	lz /= ll;
	// forward = left × up
	let fx = ly * up.z - lz * up.y;
	let fy = lz * up.x - lx * up.z;
	let fz = lx * up.y - ly * up.x;
	const fl = Math.hypot(fx, fy, fz);
	if (fl < 1e-6) {
		out[0] = 0;
		out[1] = 0;
		out[2] = 0;
		out[3] = 1;
		return;
	}
	fx /= fl;
	fy /= fl;
	fz /= fl;
	// up = forward × left
	const ux = fy * lz - fz * ly;
	const uy = fz * lx - fx * lz;
	const uz = fx * ly - fy * lx;
	// Rotation matrix with columns (left, up, forward) → quaternion.
	const m00 = lx;
	const m11 = uy;
	const m22 = fz;
	const tr = m00 + m11 + m22;
	if (tr > 0) {
		const s = Math.sqrt(tr + 1) * 2;
		out[3] = s / 4;
		out[0] = (uz - fy) / s;
		out[1] = (fx - lz) / s;
		out[2] = (ly - ux) / s;
	} else if (m00 > m11 && m00 > m22) {
		const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
		out[3] = (uz - fy) / s;
		out[0] = s / 4;
		out[1] = (ux + ly) / s;
		out[2] = (fx + lz) / s;
	} else if (m11 > m22) {
		const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
		out[3] = (fx - lz) / s;
		out[0] = (ux + ly) / s;
		out[1] = s / 4;
		out[2] = (fy + uz) / s;
	} else {
		const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
		out[3] = (ly - ux) / s;
		out[0] = (fx + lz) / s;
		out[1] = (fy + uz) / s;
		out[2] = s / 4;
	}
}
