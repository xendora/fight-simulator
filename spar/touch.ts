import { THICK } from "../src/anim/flesh";
import { SOLE_AT, SOLES, strikingLimb } from "../src/anim/moveAnims";
import { type Joints, rotateBy } from "../src/anim/skeleton";
import { bodyScale } from "../src/content/fighters";
import { MOVES, type MoveId } from "../src/content/moves";
import type { FighterState } from "../src/sim/fighter";

type P = { x: number; y: number; z: number };
type Name = keyof Joints;

/** How thick a body is drawn (the gritty look's): along each of its bones (standard body, m), and what of it strikes. */
const T = THICK.skin;
const BONES: readonly (readonly [Name, Name, number])[] = [
	["neck", "chest", T.throat],
	["chest", "abs", T.ribs],
	["abs", "pelvis", T.belly],
	["shoulderL", "shoulderR", 0.075],
	["shoulderL", "elbowL", 0.062],
	["shoulderR", "elbowR", 0.062],
	["elbowL", "foreL", T.forearm],
	["elbowR", "foreR", T.forearm],
	["hipL", "kneeL", T.thigh],
	["hipR", "kneeR", T.thigh],
	["kneeL", "ankleL", T.shin],
	["kneeR", "ankleR", T.shin],
];
const [ACROSS, UP, DEEP] = T.head;
/** (Butted with the brow.) */
const PARTS = { ...T, head: DEEP } as const;

/** Which way a head is turned, for `airBetween`: a metre up out of the top of it, and a metre out of its brow (its own frame). */
export function turnOf(j: Readonly<Joints>): { crown: P; brow: P } {
	return {
		crown: rotateBy(j.qHead, 0, 1, 0, { x: 0, y: 0, z: 0 }, j.head),
		brow: rotateBy(j.qHead, 0, 0, 1, { x: 0, y: 0, z: 0 }, j.head),
	};
}

/** How far the outside of a head is from its middle on the side a point's on (m, a body of ordinary size). */
function headTo(p: P, on: Record<string, P>, k: number): number {
	const { head, crown, brow } = on as Record<"head" | "crown" | "brow", P>;
	const x = p.x - head.x;
	const y = p.y - head.y;
	const z = p.z - head.z;
	const far = Math.hypot(x, y, z) || 1;
	const along = (q: P) => (x * (q.x - head.x) + y * (q.y - head.y) + z * (q.z - head.z)) / (k * far);
	const up = along(crown);
	const ahead = along(brow);
	const aside = Math.sqrt(Math.max(0, 1 - up * up - ahead * ahead));
	return 1 / Math.hypot(aside / ACROSS, up / UP, ahead / DEEP);
}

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
 * @param by where the striker's joints are, and `on` the other's, with the way their head's turned (world; see `turnOf`)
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
		least = Math.min(least, Math.hypot(p.x - head.x, p.y - head.y, p.z - head.z) - headTo(p, on, k) * k - own);
		for (const [from, to, round] of BONES) {
			least = Math.min(least, fromLine(p, on[from] as P, on[to] as P) - round * v.def.look.bulk * k - own);
		}
	}
	return least;
}

/** The middle of a body, head to hips, as balls along it: a joint, or between two, and how big round. */
const MIDDLE: readonly (readonly [Name, Name, number])[] = [
	["head", "head", (ACROSS + UP + DEEP) / 3],
	["neck", "chest", T.throat],
	["chest", "chest", T.chest],
	["chest", "abs", T.ribs],
	["abs", "abs", T.abs],
	["abs", "pelvis", T.belly],
	["pelvis", "pelvis", T.pelvis],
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
	const round = (at: Name, r: number, f: Readonly<FighterState>) =>
		r * bodyScale(f.def) * (at === "head" ? 1 : f.def.look.bulk);
	for (const [from, to, r] of MIDDLE) {
		const p = between(a, from, to);
		for (const [other, end, s] of MIDDLE) {
			const q = between(b, other, end);
			const clear = round(from, r, fa) + round(other, s, fb);
			deepest = Math.max(deepest, clear - Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
		}
	}
	return deepest;
}
