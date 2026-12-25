import type { HeroLook } from "../content/fighters";
import type { Motion, Stance } from "../content/motion";
import { MOVES, type MoveId } from "../content/moves";
import type { Flourish } from "./flourish";
import { FIST, type Hand } from "./hands";
import { jointOf, type Limb, MOVE_ANIMS, sampleKeys, strikingLimb } from "./moveAnims";
import { FLOURISHES, type Flourishes } from "./ownFlourishes";
import { OWN, type Stages } from "./ownPoses";
import { clonePose, leanTo, type P3, type Pose, pose, turnHips } from "./pose";
import { mirror, POSES, type PoseName } from "./poses";
import { type Joints, newJoints, solveSkeleton } from "./skeleton";

/**
 * Everybody's poses, as one of them carries themselves (see content/motion.ts).
 *
 * The poses in poses.ts are written from one guard, and nearly all of them are partly that guard: the hand that isn't
 * striking, the foot that stays where it is, how far bent they are. In a hero's own library that guard is how *they*
 * stand; whatever a pose has just as the guard has it, it has as they have it instead; and on their feet they carry the
 * rest of it as low, as bent and as far side on as they stand, as far as leaves the hands and feet it places where they
 * were (so what lands still lands on its hitbox). Some they have ways of their own for (ownPoses.ts).
 *
 * One is made the first time it's asked for, from data, and kept.
 */
export interface Library {
	readonly motion: Motion;
	/** How they come in, and what they do when they've won. */
	readonly flourishes: Flourishes;
	readonly poses: Readonly<Record<PoseName, Readonly<Pose>>>;
	/** How they stand with next to nothing left in them. */
	readonly spent: Readonly<Pose>;
	/** An arm or a leg knocked aside, whichever it was; and a dash's other foot forward. */
	readonly aside: Readonly<Record<"armL" | "armR" | "legL" | "legR", Readonly<Pose>>>;
	readonly dashOther: Readonly<Pose>;
	/** Getting up: on their feet in their own time, or sprung up off their back in one go. (By the share of the time it takes.) */
	readonly climb: Stages;
	readonly spring: Stages;
}

/** A pose's hands and feet, and what each bends at. */
const ENDS = [
	["handL", "elbowL", "fistL"],
	["handR", "elbowR", "fistR"],
	["footL", "kneeL", "ankleL"],
	["footR", "kneeR", "ankleR"],
] as const;

/** A foot this low is on the ground (m); tipped, or raised, further than this (degrees, m) they aren't on their feet. */
const ON_GROUND = 0.13;
const UPRIGHT = 8;
const RAISED = 0.02;
/** With their hips lower than the first of these they're as the pose has them (kneeling, crouched), higher than the second all theirs (m). */
const LOW = [0.62, 0.84] as const;
/** A pose bent further than the first of these has less of their own bend on top of it, and past the second none (degrees). */
const BENT = [24, 46] as const;
/** Turned this far round from the guard by the pose itself, there's none of their own turn in it (degrees). */
const TURNED = 70;
/** What a hand or foot may fall short of where it's put (m), and what strikes be moved from where it was. */
const SHORT = 0.005;
const MOVED = 0.01;
/** A foot of their stance that a pose leaves further out of reach than this (m) is where the pose had it. */
const REACHED = 0.015;

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const same = (a: Readonly<P3>, b: Readonly<P3>) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const guard: Readonly<Pose> = POSES.guard;
const chestOf = (p: Readonly<Pose>) => p.pelvisYaw + p.twist;

/** How somebody stands, as a pose: facing whoever they're facing, however they're turned. */
export function stood(s: Readonly<Stance>): Pose {
	const p = pose({
		hip: [0, s.hip, 0],
		pelvisYaw: s.hips,
		twist: s.chest - s.hips,
		headPitch: s.nod,
		headYaw: -s.chest,
		handL: [...s.handL],
		handR: [...s.handR],
		elbowL: [...s.elbowL],
		elbowR: [...s.elbowR],
		footL: [...s.footL],
		footR: [...s.footR],
		kneeL: [...s.kneeL],
		kneeR: [...s.kneeR],
	});
	leanTo(p, s.lean, s.side);
	return p;
}

/** What lands in each pose a strike hits with. */
let struck: Map<PoseName, Limb[]> | null = null;
function lands(name: PoseName): readonly Limb[] {
	if (!struck) {
		struck = new Map();
		for (const id of Object.keys(MOVES) as MoveId[]) {
			const m = MOVES[id];
			for (let n = 0; n < (m.hits ?? 1); n++) {
				const hit = sampleKeys(MOVE_ANIMS[id], m.startup + n * (m.hitEvery ?? 4)).b;
				struck.set(hit, [...(struck.get(hit) ?? []), strikingLimb(id)]);
			}
		}
	}
	return struck.get(name) ?? [];
}

/** From the tips of an open hand's fingers to its heel (metres). */
const HAND = 0.17;
/**
 * A pose has a palm on whatever it's on as a hand of ordinary size would be: a bigger one's as much further off, and a smaller
 * one nearer. (Basalt's went a centimetre into the ground.)
 */
function sized(as: Readonly<Pose>, bulk: number): Pose {
	const p = clonePose(as);
	for (const [open, palm, hand] of [
		[p.openL, p.palmL, p.handL],
		[p.openR, p.palmR, p.handR],
	] as const) {
		const l = Math.hypot(...palm);
		if (open < 1 || l < 1e-3) continue;
		for (const k of [0, 1, 2] as const) hand[k] -= (palm[k] / l) * FIST * (bulk - 1);
	}
	return p;
}

/** One of everybody's poses, as somebody who stands like this has it. */
function carried(name: PoseName, own: Readonly<Pose>, stance: Readonly<Stance>, bulk: number): Pose {
	const p: Readonly<Pose> = POSES[name];
	const base = sized(p, bulk);
	const theirs: boolean[] = [];
	for (const [end, bend] of ENDS) {
		// (Which way it bends goes with where it is: the leg that kicks bends as the kick has it.)
		const left = same(p[end], guard[end]);
		theirs.push(left);
		if (!left) continue;
		base[end] = [...own[end]];
		if (same(p[bend], guard[bend])) base[bend] = [...own[bend]];
	}
	// (Flat against a wall, it's the wall that says how they're turned.)
	const standing =
		!name.startsWith("wall") &&
		Math.abs(p.bodyPitch) < UPRIGHT &&
		Math.abs(p.lift) < RAISED &&
		Math.min(p.footL[1], p.footR[1]) <= ON_GROUND;
	if (!standing) return base;

	const j = newJoints();
	const solve = (q: Readonly<Pose>): Joints => {
		j.settled = false;
		return solveSkeleton(q, bulk, j);
	};
	/** How far each hand and foot is from where the pose puts it (with a palm that's only up on its fingers there, its heel). */
	const short = (q: Readonly<Pose>, s: Readonly<Joints>) =>
		ENDS.map(([end, , joint], i) => {
			const [x, y, z] = placed(q, q[end]);
			const heel = i < 2 ? HAND * Math.sin((s.hands[i] as Hand).up) : 0;
			return Math.hypot(s[joint].x - x, s[joint].y - y, s[joint].z - z) + heel;
		});
	// (A foot of theirs that the pose's own body can't reach isn't one it can stand on.)
	const from = short(base, solve(base));
	for (const [i, [end, bend]] of ENDS.entries()) {
		if (i < 2 || !theirs[i] || (from[i] as number) < REACHED) continue;
		const lower = with_(base, p, stance, 1);
		if ((short(lower, solve(lower))[i] as number) < REACHED) continue;
		base[end] = [...p[end]];
		base[bend] = [...p[bend]];
	}
	const start = solve(base);
	const was = short(base, start);
	const parts = lands(name).map((limb) => ({ joint: jointOf(limb), at: { ...(start[jointOf(limb)] as Point) } }));
	const fits = (k: number) => {
		const q = with_(base, p, stance, k);
		const s = solve(q);
		if (short(q, s).some((d, i) => d > Math.max(SHORT, was[i] as number))) return false;
		return parts.every(({ joint, at }) => {
			const to = s[joint] as Point;
			return Math.hypot(to.x - at.x, to.y - at.y, to.z - at.z) < MOVED;
		});
	};
	if (fits(1)) return with_(base, p, stance, 1);
	let most = 0;
	for (let step = 0.5; step > 0.02; step /= 2) if (fits(most + step)) most += step;
	return with_(base, p, stance, most);
}

/** A pose with this much (0 to 1) of what's theirs of how they carry themselves: how low, how bent and how far round. */
function with_(base: Readonly<Pose>, p: Readonly<Pose>, stance: Readonly<Stance>, k: number): Pose {
	const o = clonePose(base);
	const high = clamp((p.hip[1] - LOW[0]) / (LOW[1] - LOW[0])) * k;
	const bent = clamp((BENT[1] - Math.abs(p.lean)) / (BENT[1] - BENT[0])) * high;
	const chest = chestOf(p);
	const round = Math.abs(p.spin) > 1 ? 0 : clamp(1 - Math.abs(chest - chestOf(guard)) / TURNED) * k;
	o.hip[1] += (stance.hip - (guard.hip[1] as number)) * high;
	// (However they're turned, they lean the way they did, and their head's to whatever it was.)
	const chestBy = (stance.chest - chestOf(guard)) * round;
	turnHips(o, stance.hips * round);
	o.twist += chestBy;
	o.headYaw -= chestBy;
	leanTo(o, (stance.lean - guard.lean) * bent, stance.side * bent);
	o.headPitch += (stance.nod - guard.headPitch) * bent;
	return o;
}

type Point = { x: number; y: number; z: number };
const spot: P3 = [0, 0, 0];
/** Where a hand or foot of an upright pose is put, in the rig: turned with the body, if that's spun. */
function placed(p: Readonly<Pose>, [x, y, z]: Readonly<P3>): Readonly<P3> {
	const a = (p.spin * Math.PI) / 180;
	const b = (p.bodyPitch * Math.PI) / 180;
	const dy = y - p.hip[1];
	const dz = z - p.hip[2];
	const up = dy * Math.cos(b) - dz * Math.sin(b);
	const on = dy * Math.sin(b) + dz * Math.cos(b);
	spot[0] = x * Math.cos(a) + on * Math.sin(a);
	spot[1] = up + p.hip[1] + p.lift;
	spot[2] = -x * Math.sin(a) + on * Math.cos(a) + p.hip[2];
	return spot;
}

function make(motion: Motion, bulk: number): Library {
	const own = stood(motion.stance);
	const ways = OWN[motion.ways](own);
	const poses = {} as Record<PoseName, Pose>;
	for (const name of Object.keys(POSES) as PoseName[]) {
		const theirs = name === "guard" ? own : ways.poses[name];
		poses[name] = theirs ? sized(theirs, bulk) : carried(name, own, motion.stance, bulk);
	}
	const { enter, wins, stands } = FLOURISHES[motion.ways](poses.guard);
	const theirs = <F extends Flourish>(f: F): F => ({
		...f,
		keys: f.keys.map((k) => (k.pose === poses.guard ? k : { ...k, pose: sized(k.pose, bulk) })),
	});
	return {
		motion,
		flourishes: { enter: theirs(enter), wins: [theirs(wins[0]), theirs(wins[1])], stands },
		poses,
		spent: sized(ways.spent, bulk),
		aside: {
			armL: poses.armAside,
			armR: mirror(poses.armAside),
			legL: poses.legAside,
			legR: mirror(poses.legAside),
		},
		dashOther: mirror(poses.dash),
		climb: [[0, poses.down], ...ways.climb.map(([at, p]): Stages[number] => [at, sized(p, bulk)]), [1, poses.guard]],
		spring: [
			[0, poses.down],
			[0.3, poses.springLoad],
			[0.56, poses.springArch],
			[0.76, poses.land],
			[1, poses.guard],
		],
	};
}

/** By whose they are, and (as a named opponent's are put together afresh each time) by what they say. */
const kept = new Map<string, Library>();
let known = new WeakMap<Motion, { bulk: number; library: Library }>();

/** The poses of whoever looks like this. */
export function libraryOf(look: Pick<HeroLook, "motion" | "bulk">): Library {
	const { motion, bulk } = look;
	const had = known.get(motion);
	if (had?.bulk === bulk) return had.library;
	const key = `${bulk} ${JSON.stringify(motion)}`;
	const library = kept.get(key) ?? make(motion, bulk);
	kept.set(key, library);
	known.set(motion, { bulk, library });
	return library;
}

/** Everybody's poses have been changed (the pose editor): each library is made again from them, the next time it's asked for. */
export function forgetLibraries(): void {
	kept.clear();
	known = new WeakMap();
}
