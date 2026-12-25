import { type Bind, BONES, boneAt, SPARE_BONES } from "../../anim/bones";
import type { Soft } from "../../anim/gives";
import { add, clamp, dot, mul, type P, sub } from "../../anim/points";
import type { Dressed } from "./dress";
import type { Laid } from "./plates";

/**
 * What of the gear gives way together, and how (see `Gives`): worked out from the plates as they're laid. The points of each
 * lot are given bones of their own, how much of a push a place takes is fitted to how far along its plate it is (it has to go
 * evenly by where it is, for bones to do it), and a few points spread over it are kept, to be looked at as it's drawn.
 */

/**
 * Points of a lot are looked at till none's further than this from one that is (metres): the sharp edge of something can
 * come in between two of them only half as far as they're apart. Or till there are so many.
 */
const SPREAD = 0.012;
const MOST = 800;
/** One that takes less of a push than this is as good as the body. */
const TAKES = 0.2;
/** How evenly it's fitted: what's no thicker than this (metres) has no say in it. */
const THIN = 0.01;

/** The middle of the body, or of a limb, nearest to a place on what's worn there, by which bone has the most of it. */
function rootOf(bind: Bind, bone: string, p: P): P {
	const side = bone.endsWith("R") ? -1 : 1;
	const q: P = [p[0] * side, p[1], p[2]];
	const [a, b] = ((): [P, P] => {
		if (/^head|^jaw|^lip/.test(bone)) return [bind.head, bind.head];
		if (/^clav|^upper/.test(bone)) return [bind.shoulder, bind.elbow];
		if (/^elbow|^fore|^hand|^fist|^grip|^open/.test(bone)) return [bind.elbow, bind.fist];
		if (/^hipHalf|^thigh/.test(bone)) return [bind.hip, bind.knee];
		if (/^knee|^shin|^ankle|^foot/.test(bone)) return [bind.knee, bind.ankle];
		return bone === "pelvis" ? [bind.pelvis, bind.pelvis] : [bind.chest, bind.neck];
	})();
	const way = sub(b, a);
	const long = dot(way, way);
	const t = long > 0 ? clamp(dot(sub(q, a), way) / long, 0, 1) : 0;
	const o = add(a, mul(way, t));
	return [o[0] * side, o[1], o[2]];
}

/** Of these points, how much of a push each takes, by where it is: the nearest to `much` that goes evenly. */
function evenly(points: readonly P[], much: readonly number[]): { grows: P; from: number } {
	const n = points.length;
	const mean = (list: readonly number[]) => list.reduce((s, v) => s + v, 0) / n;
	const of = mean(much);
	if (much.every((v) => v === much[0])) return { grows: [0, 0, 0], from: of };
	const mid: P = [0, 1, 2].map((k) => mean(points.map((p) => p[k] as number))) as P;
	// (Least squares: three sums in three unknowns.)
	const a = [0, 1, 2].map((r) =>
		[0, 1, 2].map(
			(c) =>
				mean(points.map((p) => ((p[r] as number) - (mid[r] as number)) * ((p[c] as number) - (mid[c] as number)))) +
				(r === c ? THIN * THIN : 0),
		),
	) as [P, P, P];
	const b = [0, 1, 2].map((r) =>
		mean(points.map((p, i) => ((p[r] as number) - (mid[r] as number)) * ((much[i] as number) - of))),
	) as P;
	const det = (x: P, y: P, z: P) =>
		x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
	const all = det(...a);
	const put = (k: number) => a.map((row, r) => row.map((v, c) => (c === k ? (b[r] as number) : v)) as P) as [P, P, P];
	const grows = [0, 1, 2].map((k) => det(...put(k)) / all) as P;
	return { grows, from: of - dot(grows, mid) };
}

/** Which bones a point is on, and how much of it each has. */
const held = (to: Dressed, i: number): [slot: number, bone: number, share: number][] =>
	[0, 1, 2, 3].flatMap((k) => {
		const share = to.weight[i * 4 + k] as number;
		return share > 0 ? [[i * 4 + k, to.bone[i * 4 + k] as number, share] as [number, number, number]] : [];
	});

/**
 * Everything that's been laid, in lots that give together: each put on bones of its own. And with them, if there is one, a
 * head (that piece of it) that gives as one: whatever of it goes with the head and nothing else.
 */
export function slack(
	to: Dressed,
	laid: readonly Laid[],
	bind: Bind,
	head?: Readonly<Dressed["parts"][number]>,
): Soft[] {
	/** (`partly`: points that go along with it only as far as they're on its bones.) */
	const lots = new Map<string, { points: number[]; much: number[]; partly?: number[] }>();
	for (const { plate, first, each, much } of laid) {
		const name = plate.gives?.with ?? plate.name;
		for (let s = 0; s < each; s++) {
			const key = each === 1 || plate.gives?.both ? name : `${name} ${s}`;
			const lot = lots.get(key) ?? { points: [], much: [] };
			lots.set(key, lot);
			for (const [i, m] of much.entries()) {
				lot.points.push(first + i * each + s);
				lot.much.push(m);
			}
		}
	}
	const at = (i: number): P => [0, 1, 2].map((k) => to.position[i * 3 + k] as number) as P;
	const list: Soft[] = [];
	let own = BONES.length;
	if (head) {
		const partly = Array.from({ length: head.count }, (_, k) => head.start + k);
		const points = partly.filter((i) => held(to, i).every(([, bone]) => bone === boneAt("head")));
		lots.set("head", { points, much: points.map(() => 1), partly });
	}
	for (const { points, much, partly = points } of lots.values()) {
		// The bones it's on, the one with the most of it first.
		const has = new Map<number, number>();
		for (const i of points) for (const [, bone, share] of held(to, i)) has.set(bone, (has.get(bone) ?? 0) + share);
		const on = [...has].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([bone]) => bone);
		for (const i of partly)
			for (const [slot, bone] of held(to, i)) if (on.includes(bone)) to.bone[slot] = own + on.indexOf(bone);
		const where = points.map(at);
		const { grows, from } = evenly(where, much);
		const mid = mul(where.reduce(add, [0, 0, 0]), 1 / where.length);
		const root = rootOf(bind, BONES[on[0] as number] as string, mid);
		// Those that are looked at: whichever is furthest out each way (that's what comes up against anything flat), and then
		// each the furthest from all there are.
		const free = where.flatMap((p, i) => (dot(grows, p) + from >= TAKES ? [i] : []));
		const [xs, ys, zs] = [0, 1, 2].map((k) => Float64Array.from(free, (i) => (where[i] as P)[k] as number)) as [
			Float64Array,
			Float64Array,
			Float64Array,
		];
		const far = new Float64Array(free.length).fill(Number.POSITIVE_INFINITY);
		const looked: number[] = [];
		/** And whichever is the furthest from all that are, after it. */
		const look = (k: number): number => {
			const i = free[k] as number;
			if (!looked.includes(i)) looked.push(i);
			const [x, y, z] = [xs[k] as number, ys[k] as number, zs[k] as number];
			let next = 0;
			for (let n = 0; n < far.length; n++) {
				const [a, b, c] = [(xs[n] as number) - x, (ys[n] as number) - y, (zs[n] as number) - z];
				far[n] = Math.min(far[n] as number, a * a + b * b + c * c);
				if ((far[n] as number) > (far[next] as number)) next = n;
			}
			return next;
		};
		let next = 0;
		for (const x of [-1, 0, 1])
			for (const y of [-1, 0, 1])
				for (const z of [-1, 0, 1]) {
					if (!x && !y && !z) continue;
					const out = (n: number) => x * (xs[n] as number) + y * (ys[n] as number) + z * (zs[n] as number);
					next = look(free.reduce((best, _, n) => (out(n) > out(best) ? n : best), 0));
				}
		while (looked.length < MOST && (far[next] as number) >= SPREAD * SPREAD) next = look(next);
		list.push({ on, own, grows, from, root, points: looked.map((i) => points[i] as number) });
		own += on.length;
	}
	if (own > BONES.length + SPARE_BONES)
		throw new Error(`${own - BONES.length} bones of their own are more than there are`);
	return list;
}
