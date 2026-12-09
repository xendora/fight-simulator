import { solveTwoBone, type V } from "./ik";
import type { P3, Pose } from "./pose";

/**
 * Where every joint of a posed hero is, in the rig's own space (feet on the
 * floor at y = 0, facing +z, standard 1.8 m body). This is the one place the
 * body's shape is worked out: the drawn rig and the clearance checks both
 * use it, so what is checked is exactly what is drawn.
 */

/** Body measurements for the standard 1.8 m figure (the rig is scaled for each hero). */
export const BODY = {
	chest: 0.28,
	shoulderUp: 0.14,
	shoulderOut: 0.19,
	neck: 0.2,
	head: 0.36,
	headRadius: 0.12,
	hipOut: 0.1,
	hipDown: 0.06,
	upperArm: 0.29,
	forearm: 0.29,
	thigh: 0.42,
	shin: 0.41,
};

/** A rotation as a unit quaternion [x, y, z, w]. */
export type Q = [number, number, number, number];

export interface Joints {
	pelvis: V;
	abs: V;
	chest: V;
	neck: V;
	head: V;
	shoulderL: V;
	shoulderR: V;
	elbowL: V;
	elbowR: V;
	fistL: V;
	fistR: V;
	hipL: V;
	hipR: V;
	kneeL: V;
	kneeR: V;
	ankleL: V;
	ankleR: V;
	/** Orientations: the whole body, pelvis, spine, chest, head. */
	qBody: Q;
	qPelvis: Q;
	qSpine: Q;
	qChest: Q;
	qHead: Q;
}

export type Limb = "handL" | "handR" | "footL" | "footR";

const v = (): V => ({ x: 0, y: 0, z: 0 });
const q = (): Q => [0, 0, 0, 1];

export function newJoints(): Joints {
	return {
		pelvis: v(),
		abs: v(),
		chest: v(),
		neck: v(),
		head: v(),
		shoulderL: v(),
		shoulderR: v(),
		elbowL: v(),
		elbowR: v(),
		fistL: v(),
		fistR: v(),
		hipL: v(),
		hipR: v(),
		kneeL: v(),
		kneeR: v(),
		ankleL: v(),
		ankleR: v(),
		qBody: q(),
		qPelvis: q(),
		qSpine: q(),
		qChest: q(),
		qHead: q(),
	};
}

const D = Math.PI / 180;

function axis(out: Q, x: number, y: number, z: number, angle: number): Q {
	const s = Math.sin(angle / 2);
	out[0] = x * s;
	out[1] = y * s;
	out[2] = z * s;
	out[3] = Math.cos(angle / 2);
	return out;
}

/** out = a × b (b applied first, then a). */
function mul(out: Q, a: Readonly<Q>, b: Readonly<Q>): Q {
	const [ax, ay, az, aw] = a;
	const [bx, by, bz, bw] = b;
	out[0] = aw * bx + ax * bw + ay * bz - az * by;
	out[1] = aw * by - ax * bz + ay * bw + az * bx;
	out[2] = aw * bz + ax * by - ay * bx + az * bw;
	out[3] = aw * bw - ax * bx - ay * by - az * bz;
	return out;
}

/** Rotate (x, y, z) by q and add to `base`, into out. */
function rotate(out: V, r: Readonly<Q>, x: number, y: number, z: number, base?: Readonly<V>): V {
	const [qx, qy, qz, qw] = r;
	const ix = qw * x + qy * z - qz * y;
	const iy = qw * y + qz * x - qx * z;
	const iz = qw * z + qx * y - qy * x;
	const iw = -qx * x - qy * y - qz * z;
	out.x = ix * qw + iw * -qx + iy * -qz - iz * -qy + (base?.x ?? 0);
	out.y = iy * qw + iw * -qy + iz * -qx - ix * -qz + (base?.y ?? 0);
	out.z = iz * qw + iw * -qz + ix * -qy - iy * -qx + (base?.z ?? 0);
	return out;
}

const tmpA: Q = [0, 0, 0, 1];
const tmpB: Q = [0, 0, 0, 1];
const pole = v();
const target = v();

/**
 * Pose → joints. `fixLimb` may move a hand or foot target (in rig space)
 * before the arm or leg is solved: that's how hands and feet are kept out of
 * walls and the floor without bending the rest of the body.
 *
 * @param bulk how broad the hero is (widths scale with it)
 */
export function solveSkeleton(
	p: Readonly<Pose>,
	bulk: number,
	out: Joints,
	fixLimb?: (limb: Limb, at: V) => void,
): Joints {
	const pivotY = p.hip[1];
	const pivotZ = p.hip[2];
	// Whole body: spin about the vertical, then pitch (three.js Euler order "YXZ").
	mul(out.qBody, axis(tmpA, 0, 1, 0, p.spin * D), axis(tmpB, 1, 0, 0, p.bodyPitch * D));
	mul(out.qPelvis, out.qBody, axis(tmpA, 0, 1, 0, p.pelvisYaw * D));
	// Spine: lean then side bend (Euler order "XYZ" with no y).
	mul(tmpB, axis(tmpA, 1, 0, 0, p.lean * D), axis(tmpB, 0, 0, 1, -p.side * D));
	mul(out.qSpine, out.qPelvis, tmpB);
	mul(out.qChest, out.qSpine, axis(tmpA, 0, 1, 0, p.twist * D));
	mul(tmpB, axis(tmpA, 0, 1, 0, p.headYaw * D), axis(tmpB, 1, 0, 0, p.headPitch * D));
	mul(out.qHead, out.qChest, tmpB);

	/** Body-frame point → rig space (after whole-body pitch, spin and lift). */
	const place = (pt: Readonly<P3>, o: V): V => {
		rotate(o, out.qBody, pt[0], pt[1] - pivotY, pt[2] - pivotZ);
		o.y += pivotY + p.lift;
		o.z += pivotZ;
		return o;
	};

	place(p.hip, out.pelvis);
	rotate(out.abs, out.qSpine, 0, 0.12, 0, out.pelvis);
	rotate(out.chest, out.qSpine, 0, BODY.chest, 0, out.pelvis);
	rotate(out.neck, out.qChest, 0, BODY.neck + 0.03, 0, out.chest);
	rotate(out.head, out.qChest, 0, BODY.head, 0, out.chest);

	for (const side of [1, -1] as const) {
		const L = side === 1;
		const shoulder = L ? out.shoulderL : out.shoulderR;
		rotate(shoulder, out.qChest, side * BODY.shoulderOut * bulk, BODY.shoulderUp, 0, out.chest);
		place(L ? p.handL : p.handR, target);
		fixLimb?.(L ? "handL" : "handR", target);
		const e = L ? p.elbowL : p.elbowR;
		rotate(pole, out.qBody, e[0], e[1], e[2]);
		solveTwoBone(
			shoulder,
			target,
			BODY.upperArm,
			BODY.forearm,
			pole,
			L ? out.elbowL : out.elbowR,
			L ? out.fistL : out.fistR,
		);

		const hip = L ? out.hipL : out.hipR;
		rotate(hip, out.qPelvis, side * BODY.hipOut * bulk, -BODY.hipDown, 0, out.pelvis);
		place(L ? p.footL : p.footR, target);
		fixLimb?.(L ? "footL" : "footR", target);
		const k = L ? p.kneeL : p.kneeR;
		rotate(pole, out.qBody, k[0], k[1], k[2]);
		solveTwoBone(hip, target, BODY.thigh, BODY.shin, pole, L ? out.kneeL : out.kneeR, L ? out.ankleL : out.ankleR);
	}
	return out;
}

/** Rotate a rig-space offset by one of the joint orientations (for callers placing things on the body). */
export function rotateBy(r: Readonly<Q>, x: number, y: number, z: number, out: V, base?: Readonly<V>): V {
	return rotate(out, r, x, y, z, base);
}
