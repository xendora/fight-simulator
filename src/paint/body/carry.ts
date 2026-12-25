import { type Bind, boneAt } from "../../anim/bones";
import { clamp, dot, type P, smooth, sub } from "../../anim/points";
import type { Form } from "./form";

/** Which bones carry the skin: how much of a point each of them has, by where on the body it is. */

/** Bones along a line of them, by how far along it each has all of what's there (metres). */
type Knots = readonly (readonly [number, number])[];
const knots = (list: [number, string][]): Knots => list.map(([at, name]) => [at, boneAt(name)]);
const TRUNK = knots([
	[-0.03, "pelvis"],
	[0.13, "spine"],
	[0.28, "chest"],
	[0.47, "chest"],
	[0.535, "neck"],
	[0.6, "head"],
]);
const LEG = knots([
	[-0.075, "pelvis"],
	[-0.005, "hipHalfL"],
	[0.085, "thighL"],
	[0.21, "thighMidL"],
	[0.335, "thighLowL"],
	[0.42, "kneeL"],
	[0.505, "shinL"],
	[0.765, "shinL"],
	[0.815, "ankleL"],
	[0.86, "footL"],
]);
const armOf = (b: number): Knots =>
	knots([
		[-0.06 * b, "chest"],
		[-0.012, "clavL"],
		[0.05, "upperL"],
		[0.13, "upperMidL"],
		[0.225, "upperLowL"],
		[0.29, "elbowL"],
		[0.352, "foreL"],
		[0.43, "foreMidL"],
		[0.51, "handL"],
	]);

/** As much as `much` of something `u` along a line of bones, shared out between those either side of it. */
function share(w: Float32Array, line: Knots, u: number, much: number): void {
	if (much <= 0) return;
	const put = (bone: number, v: number) => {
		w[bone] = (w[bone] as number) + v * much;
	};
	let i = 0;
	while (i < line.length && u > (line[i] as Knots[number])[0]) i++;
	const [after, to] = line[Math.min(i, line.length - 1)] as Knots[number];
	const [before, from] = line[Math.max(0, i - 1)] as Knots[number];
	if (to === from || i === 0 || i === line.length) {
		put(to, 1);
		return;
	}
	const t = 0.5 * smooth(before, after, u) + 0.5 * clamp((u - before) / (after - before), 0, 1);
	put(from, 1 - t);
	put(to, t);
}

/** How far in front of the ankle's middle the shin still goes (metres). */
const INSTEP = 0.03;

/** How far down the arm (from the shoulder) and the leg (from the hip) a place is, over the bend of each. */
export function alongArm(bind: Bind, p: P): number {
	const u = dot(sub(p, bind.shoulder), bind.arm.y);
	const v = dot(sub(p, bind.elbow), bind.fore.y);
	const k = smooth(-0.03, 0.03, u - 0.29 + v);
	return u * (1 - k) + (0.29 + v) * k;
}
export function alongLeg(bind: Bind, p: P): number {
	const u = dot(sub(p, bind.hip), bind.thigh.y);
	const v = dot(sub(p, bind.knee), bind.shin.y);
	const k = smooth(-0.03, 0.03, u - 0.42 + v);
	// (In front of the ankle it's the foot already, however high up the instep: that's where a foot folds.)
	const ahead = v > 0.3 ? Math.max(0, dot(sub(p, bind.ankle), bind.shin.z) - INSTEP) : 0;
	return u * (1 - k) + (0.42 + v + ahead) * k;
}

/** Which bones carry a point of the left half (a share for each of `BONES`), before it's evened out over the skin. */
export function carriedBy({ bind, trunk, neck, arm, leg }: Form): (p: P, w: Float32Array) => void {
	const down = armOf(bind.b);
	return (p, w) => {
		w.fill(0);
		const [x, y, z] = p;
		// (Well down an arm or a leg there's nothing else a point could be on.)
		const body = Math.min(trunk.f(x, y, z), neck.f(x, y, z));
		const onArm = y > 0.7 && x > 0.1 ? arm.f(x, y, z) : 1;
		const u = alongArm(bind, p);
		const armed =
			onArm < 1 ? Math.max(smooth(-0.022, 0.022, body - onArm), onArm < 0.05 ? smooth(0.13, 0.2, u) : 0) : 0;
		// (Between the legs, only the arch itself is the hips'; the insides of the thighs under it go with the legs.)
		const arch = 0.004 + 0.036 * smooth(0.765, 0.812, y);
		const onLeg = y < 1.05 ? leg.f(x, y, z) : 1;
		const legged =
			Math.max(smooth(-0.03, 0.03, body - onLeg) * smooth(0, arch, x), y < 0.72 && x < 0.32 ? 1 : 0) * (1 - armed);
		share(w, down, u, armed);
		share(w, LEG, alongLeg(bind, p), legged);
		// (Out along the shoulders it's the chest's however high it is, not the neck's.)
		const up = y - bind.pelvis[1];
		share(w, TRUNK, up - Math.max(0, x - 0.055) * 0.9 * smooth(0.3, 0.42, up), (1 - armed) * (1 - legged));
	};
}
