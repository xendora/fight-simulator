import { SOLE_AT, SOLES, strikingLimb } from "../src/anim/moveAnims";
import type { Joints } from "../src/anim/skeleton";
import { bodyScale } from "../src/content/fighters";
import { MOVES, type MoveId } from "../src/content/moves";
import type { FighterState } from "../src/sim/fighter";

type P = { x: number; y: number; z: number };
type Name = keyof Joints;

/** How thick a body is drawn along each of its bones, and round its head (standard body, m). */
const BONES: readonly (readonly [Name, Name, number])[] = [
	["neck", "chest", 0.1],
	["chest", "abs", 0.125],
	["abs", "pelvis", 0.115],
	["shoulderL", "shoulderR", 0.075],
	["shoulderL", "elbowL", 0.058],
	["shoulderR", "elbowR", 0.058],
	["elbowL", "fistL", 0.052],
	["elbowR", "fistR", 0.052],
	["hipL", "kneeL", 0.08],
	["hipR", "kneeR", 0.08],
	["kneeL", "ankleL", 0.065],
	["kneeR", "ankleR", 0.065],
];
const HEAD = 0.123;
const PARTS = { fist: 0.062, foot: 0.06, elbow: 0.055, knee: 0.07, head: HEAD, shoulder: 0.075 } as const;

/** The joints that strike in a move: its own one, or either hand of a flurry. */
function striking(id: MoveId): Name[] {
	const limb = strikingLimb(id);
	const one = (limb.startsWith("foot") ? `ankle${limb.slice(-1)}` : limb) as Name;
	if ((MOVES[id].hits ?? 1) === 1 || one === "head") return [one];
	const side = one.slice(0, -1);
	return [`${side}L`, `${side}R`] as Name[];
}

/** How far a point is from a line between two others. */
function fromLine(p: P, a: P, b: P): number {
	const x = b.x - a.x;
	const y = b.y - a.y;
	const z = b.z - a.z;
	const l = x * x + y * y + z * z;
	const t = l > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y + (p.z - a.z) * z) / l)) : 0;
	return Math.hypot(p.x - a.x - x * t, p.y - a.y - y * t, p.z - a.z - z * t);
}

/**
 * The air between what strikes and whoever it struck, as they're drawn: from the outside of one to the
 * outside of the other, in metres (below zero: pressed in by so much).
 * @param by where the striker's joints are, and `on` the other's (world)
 */
export function airBetween(
	id: MoveId,
	by: Record<string, P>,
	a: Readonly<FighterState>,
	on: Record<string, P>,
	v: Readonly<FighterState>,
): number {
	const { part } = MOVES[id];
	const own = (SOLES.has(id) ? SOLE_AT : PARTS[part] * (part === "head" ? 1 : a.def.look.bulk)) * bodyScale(a.def);
	const k = bodyScale(v.def);
	let least = Number.POSITIVE_INFINITY;
	for (const joint of striking(id)) {
		const p = by[joint] as P;
		const head = on.head as P;
		least = Math.min(least, Math.hypot(p.x - head.x, p.y - head.y, p.z - head.z) - HEAD * k - own);
		for (const [from, to, round] of BONES) {
			least = Math.min(least, fromLine(p, on[from] as P, on[to] as P) - round * v.def.look.bulk * k - own);
		}
	}
	return least;
}

/** The middle of a body, head to hips, as balls along it: a joint, or between two, and how big round. */
const MIDDLE: readonly (readonly [Name, Name, number])[] = [
	["head", "head", HEAD],
	["neck", "chest", 0.1],
	["chest", "chest", 0.13],
	["chest", "abs", 0.125],
	["abs", "abs", 0.12],
	["abs", "pelvis", 0.115],
	["pelvis", "pelvis", 0.12],
];

/** How far the middle of one body is drawn inside the middle of the other, in metres (below zero: the air between). */
export function insideEachOther(
	a: Record<string, P>,
	fa: Readonly<FighterState>,
	b: Record<string, P>,
	fb: Readonly<FighterState>,
): number {
	let deepest = Number.NEGATIVE_INFINITY;
	const between = (w: Record<string, P>, from: Name, to: Name): P => {
		const p = w[from] as P;
		const q = w[to] as P;
		return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2, z: (p.z + q.z) / 2 };
	};
	const round = (r: number, f: Readonly<FighterState>) => r * bodyScale(f.def) * (r === HEAD ? 1 : f.def.look.bulk);
	for (const [from, to, r] of MIDDLE) {
		const p = between(a, from, to);
		for (const [other, end, s] of MIDDLE) {
			const q = between(b, other, end);
			deepest = Math.max(deepest, round(r, fa) + round(s, fb) - Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
		}
	}
	return deepest;
}
