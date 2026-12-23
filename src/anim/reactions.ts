import { MOVES, type MoveId } from "../content/moves";
import type { LastHit } from "../sim/fighter";
import { strikingLimb } from "./moveAnims";
import { leanTo, type P3, type Pose } from "./pose";

/**
 * How a blow rocks whoever it lands on. What the body does goes by where it
 * was hit (the head, the body, a leg), which way the blow went into it
 * (straight, across, down, up, from behind) and how hard: so what they see
 * done to them says what did it, and from which side.
 *
 * Each blow is a push, and the body is a spring: it's thrown furthest a few
 * frames after it's let go of, comes back past upright and settles, so the
 * next blow of a string finds a head to hit and throws it as far again.
 * Every blow has its own say, and they add up.
 */

/** A direction in somebody's own frame: toward their left, up, and the way they face. */
export interface Way {
	left: number;
	up: number;
	fwd: number;
}

/** A change to a pose at the most a blow does: metres and degrees, as in `Pose`. */
export interface Rock {
	hip: P3;
	lean: number;
	side: number;
	twist: number;
	headPitch: number;
	headYaw: number;
	handL: P3;
	handR: P3;
	footL: P3;
	footR: P3;
	kneeL: P3;
	kneeR: P3;
}
const VECS = ["hip", "handL", "handR", "footL", "footR", "kneeL", "kneeR"] as const;
const NUMS = ["lean", "side", "twist", "headPitch", "headYaw"] as const;
/** What's thrown about besides the body itself. */
const LIMBS: ReadonlySet<string> = new Set(["handL", "handR", "footL", "footR", "kneeL", "kneeR"]);

const rock = (r: Partial<Rock>): Rock => ({
	hip: [0, 0, 0],
	lean: 0,
	side: 0,
	twist: 0,
	headPitch: 0,
	headYaw: 0,
	handL: [0, 0, 0],
	handR: [0, 0, 0],
	footL: [0, 0, 0],
	footR: [0, 0, 0],
	kneeL: [0, 0, 0],
	kneeR: [0, 0, 0],
	...r,
});

/** The same, going the other way: left for right. */
function other(r: Readonly<Rock>): Rock {
	const flip = (v: Readonly<P3>): P3 => [-v[0], v[1], v[2]];
	return {
		hip: flip(r.hip),
		lean: r.lean,
		side: -r.side,
		twist: -r.twist,
		headPitch: r.headPitch,
		headYaw: -r.headYaw,
		handL: flip(r.handR),
		handR: flip(r.handL),
		footL: flip(r.footR),
		footR: flip(r.footL),
		kneeL: flip(r.kneeR),
		kneeR: flip(r.kneeL),
	};
}

/**
 * What a blow does, at its most, from standing. Those with a side to them are written for a blow going
 * to their left (it came from their right, and landed on that side), and turned round for the other.
 */
export const ROCKS = {
	/** Hit in the face: the head goes straight back, chin up, and the shoulders after it. */
	headBack: rock({
		hip: [0, -0.01, -0.07],
		lean: -30,
		headPitch: -34,
		twist: 14,
		handL: [0.16, -0.13, -0.24],
		handR: [-0.2, -0.13, -0.14],
	}),
	/** On the side of it: whipped round and away from the blow, the shoulders turned with it, the far arm flung out. */
	headAcross: rock({
		hip: [0.05, -0.03, -0.02],
		lean: -8,
		side: 30,
		twist: 26,
		headPitch: 8,
		headYaw: 48,
		handL: [0.24, -0.3, -0.12],
		handR: [0.02, -0.1, -0.02],
	}),
	/** On top of it: driven down onto the chest, the knees giving. */
	headDown: rock({
		hip: [0, -0.13, -0.05],
		lean: 42,
		headPitch: 36,
		handL: [0.08, -0.46, 0.02],
		handR: [-0.08, -0.42, 0.12],
	}),
	/** Under the chin: snapped back and up, onto the toes. */
	headUp: rock({
		hip: [0, 0.04, -0.03],
		lean: -26,
		headPitch: -48,
		handL: [0.2, -0.36, -0.2],
		handR: [-0.22, -0.34, -0.1],
	}),
	/** From behind: thrown forward over the toes. */
	headForward: rock({
		hip: [0, -0.03, 0.05],
		lean: 28,
		headPitch: 26,
		handL: [0.12, -0.2, 0.1],
		handR: [-0.14, -0.18, 0.2],
	}),
	/** In the stomach: folded over it, the hips driven back, the arms down round it. */
	bodyBack: rock({
		hip: [0, -0.06, -0.12],
		lean: 32,
		headPitch: 16,
		handL: [0.01, -0.38, -0.06],
		handR: [-0.05, -0.34, 0.06],
	}),
	/** In the ribs: folded over that side, the elbow down to it, the hips knocked out from under. */
	bodyAcross: rock({
		hip: [0.1, -0.06, -0.03],
		lean: 14,
		side: -26,
		twist: 10,
		headPitch: 12,
		headYaw: -8,
		handL: [0.12, -0.1, -0.04],
		handR: [-0.1, -0.4, 0],
	}),
	/** In the back: the hips driven forward, the chest and head left behind, the arms flung wide. */
	bodyForward: rock({
		hip: [0, -0.02, 0.12],
		lean: -24,
		headPitch: -24,
		handL: [0.26, -0.2, -0.2],
		handR: [-0.28, -0.18, -0.1],
	}),
	/** On a leg (their right): kicked across from under them, the knee giving inward and that hip dropping. */
	leg: rock({
		hip: [-0.05, -0.09, -0.02],
		lean: 14,
		side: -13,
		twist: -6,
		headPitch: 10,
		handL: [0.16, -0.16, -0.04],
		handR: [-0.16, -0.34, 0],
		footR: [0.2, 0.05, -0.06],
		kneeR: [0.9, 0, 0],
	}),
	/** Struck where they lie: doubled up round the blow. */
	floor: rock({
		lean: 24,
		headPitch: 18,
		handL: [0, 0.1, 0.12],
		handR: [0, 0.1, 0.12],
		footL: [0, 0.03, -0.12],
		footR: [0, 0.03, -0.12],
	}),
} satisfies Record<string, Rock>;
type RockName = keyof typeof ROCKS;
/** The same, the other way: what lands on their left side. */
const TURNED = Object.fromEntries(Object.entries(ROCKS).map(([k, r]) => [k, other(r)])) as Record<RockName, Rock>;

/** How high up them a blow is one to the head, and how low one to a leg (standard body, m above the feet). */
const HEAD_FROM = 1.25;
const LEG_BELOW = 0.72;
export type Zone = "head" | "body" | "leg" | "floor";
export const zoneOf = (height: number): Zone => (height > HEAD_FROM ? "head" : height < LEG_BELOW ? "leg" : "body");

/** Every blow goes on into them this much... */
const INTO = 0.45;
/** ...from the side of whatever strikes, a little across them: an elbow, swung, more, and a flurry's, from either in turn. */
const FROM_SIDE = 0.13;
const ELBOW_SIDE = 0.3;
const FLURRY_SIDE = 0.46;
/** And up, or down, by how it sends them (m, for each m/s). */
const SENT = 0.04;
const STRAIGHT: Readonly<Way> = { left: 0, up: 0, fwd: 1 };
const ways = new Map<string, Way>();

/**
 * Which way a strike goes into them, in the striker's own frame (a unit long): it's all in the move
 * already (the way its hitbox sweeps, the side of what strikes, how it sends them), so a new one needs
 * nothing said about it. `nth` is which of its blows, for one that lands several: they come from either
 * side in turn.
 */
export function wayOf(id: MoveId, nth = 1): Readonly<Way> {
	const m = MOVES[id];
	const many = (m.hits ?? 1) > 1;
	const turn = many && nth % 2 === 0;
	const key = turn ? `${id}'` : id;
	const known = ways.get(key);
	if (known) return known;
	const { at, to } = m.hitbox;
	const limb = strikingLimb(id);
	const from = (limb.endsWith("L") ? 1 : limb.endsWith("R") ? -1 : 0) * (turn ? -1 : 1);
	const side = many ? FLURRY_SIDE : m.part === "elbow" ? ELBOW_SIDE : FROM_SIDE;
	const left = (to ? to[0] - at[0] : 0) - from * side;
	const up = (to ? to[1] - at[1] : 0) + m.knockback[1] * SENT;
	const fwd = INTO + (to ? to[2] - at[2] : 0);
	const l = Math.hypot(left, up, fwd);
	const way = { left: left / l, up: up / l, fwd: fwd / l };
	ways.set(key, way);
	return way;
}

/** The way a blow went into somebody, from what the simulation says of it: in the world, a unit long. */
export function blowWay(hit: Readonly<LastHit>, out: { x: number; y: number; z: number }) {
	const w = hit.move ? wayOf(hit.move, hit.nth) : STRAIGHT;
	// (The way it pushed them is the way whoever struck was facing: forward, and that turned to its left.)
	out.x = hit.dirX * w.fwd + hit.dirZ * w.left;
	out.y = w.up;
	out.z = hit.dirZ * w.fwd - hit.dirX * w.left;
	if (hit.down) {
		// (Something swung at them, down from overhead: no strike of anyone's, so it says so itself.)
		const along = Math.sqrt(1 - hit.down * hit.down);
		out.x *= along;
		out.z *= along;
		out.y = -hit.down;
	}
	return out;
}

/**
 * The spring: how far they are thrown by a blow a time after it let go of them (1 at the most). It peaks
 * in `peak` seconds, is back upright at `back`, goes a little past it and settles.
 */
const SPRING = { peak: 0.05, back: 0.18 } as const;
const TURNS = Math.PI / SPRING.back;
const DIES = TURNS / Math.tan(TURNS * SPRING.peak);
const MOST = Math.exp(-DIES * SPRING.peak) * Math.sin(TURNS * SPRING.peak);
const swing = (t: number) => (Math.exp(-DIES * t) * Math.sin(TURNS * t)) / MOST;
/** Gone altogether, once it's this old (seconds). */
const GONE = 0.6;
/** Held on the contact, they're this far into it... */
const HELD = 0.2;
/** ...which is where the spring is this long after it starts. */
const FROM = 0.005;
/** How far the lightest blow there is rocks them, and how much more the hardest does (shares of `ROCKS`). */
const LEAST = 0.34;
const MORE = 0.76;
/** The share of it that gets through a guard. */
const GUARDED = 0.45;
/**
 * Still reeling from the last blow, they've less to take the next with: it throws them this much further, the most
 * once they're on their way back from it, and less so the longer it's been (seconds). Never further than the hardest
 * blow there is does. (While they're still being thrown by the last, the two add up as it is.)
 */
const REELING = { more: 0.45, from: 0.08, most: 0.18, for: 0.6 } as const;
/** What's kept of the last blow for as long as they're reeling from it, taken on over this long (seconds). */
const KEPT = 0.24;
const KEPT_IN = 0.07;

interface Push {
	rock: Rock;
	/** Landed on somebody lying down. */
	floor: boolean;
	much: number;
	/** Seconds since it let go of them (none yet: still held on it). */
	age: number;
}

const smooth = (t: number) => {
	const c = Math.max(0, Math.min(1, t));
	return c * c * (3 - 2 * c);
};

export class Reactions {
	/** The last few blows, the latest first. */
	private readonly pushes: Push[] = Array.from({ length: 5 }, () => ({
		rock: rock({}),
		floor: false,
		much: 0,
		age: GONE,
	}));
	/** What they put on the pose they were last asked to, and how much of it is on the body as drawn, which follows after. */
	private readonly asked = rock({});
	private readonly drawn = rock({});

	/** Nothing has hit them for a while. */
	get still(): boolean {
		return this.pushes.every((p) => p.age >= GONE);
	}

	/**
	 * A blow has landed on them. `way` is which way it went, in their own frame; `strength` is the
	 * simulation's (0 to 1); `rocked` how far one throws them, against anybody else (`Motion.rocked`).
	 */
	land(zone: Zone, way: Readonly<Way>, strength: number, blocked: boolean, rocked = 1): void {
		const last = this.pushes[0] as Push;
		const { from, most, for: till } = REELING;
		const reeling = last.floor ? 0 : Math.min((last.age - from) / (most - from), (till - last.age) / (till - most));
		const p = this.pushes.pop() as Push;
		this.pushes.unshift(p);
		p.age = 0;
		p.floor = zone === "floor";
		p.much = Math.min(LEAST + MORE, (LEAST + MORE * strength) * (1 + REELING.more * Math.max(0, reeling))) * rocked;
		if (blocked) p.much *= GUARDED;
		const to = clear(p.rock);
		if (zone === "floor") {
			blend(to, ROCKS.floor, 1);
			return;
		}
		const flat = Math.hypot(way.left, way.fwd);
		const down = smooth(-way.up / 0.8);
		const up = smooth(way.up / 0.8);
		const level = 1 - Math.max(down, up);
		// (More across than it is: a hook is told from a jab at a glance.)
		const aside = flat > 0 ? way.left / flat : 0;
		const across = smooth(Math.abs(aside) / 0.72);
		const along = (flat > 0 ? -way.fwd / flat : 0) * Math.sqrt(1 - 0.72 * across * across);
		const sided = aside >= 0 ? ROCKS : TURNED;
		if (zone === "leg") {
			// (Straight on, it's the leg in front.)
			blend(to, Math.abs(aside) < 0.1 ? TURNED.leg : sided.leg, 1);
			return;
		}
		if (zone === "head") {
			if (along > 0) blend(to, ROCKS.headBack, along * level);
			else blend(to, ROCKS.headForward, -along * level);
			blend(to, sided.headAcross, across * (level + 0.35 * up));
			blend(to, ROCKS.headDown, down);
			blend(to, ROCKS.headUp, up);
			return;
		}
		if (along > 0) blend(to, ROCKS.bodyBack, along);
		else blend(to, ROCKS.bodyForward, -along);
		blend(to, sided.bodyAcross, across);
	}

	/** Time goes on, once they've been let go of. */
	step(dt: number): void {
		for (const p of this.pushes) if (p.age < GONE) p.age += dt;
	}

	/**
	 * Rock a pose by all of them. `limbs` is how much their arms and legs are thrown about as well (0 for a
	 * guard that's holding), `kept` how much of the last is with them till they're over it, `held` that
	 * they're still held on the contact, only just into it. Lying down (`lying`), only what has hit them there.
	 */
	apply(t: Pose, limbs: number, kept: number, held: boolean, lying: boolean): void {
		this.none();
		for (const [i, p] of this.pushes.entries()) {
			if (p.age >= GONE || p.floor !== lying) continue;
			let k = held && i === 0 ? HELD : swing(p.age + FROM);
			if (i === 0 && !held) k += KEPT * kept * smooth(p.age / KEPT_IN) * (1 - Math.max(0, k));
			blend(this.asked, p.rock, k * p.much, limbs);
		}
		add(t, this.asked, 1);
	}

	/** Nothing of them on the pose this time. */
	none(): void {
		clear(this.asked);
	}

	/** The body as drawn has gone this share of the way from where it was to the pose asked for. */
	follow(share: number): void {
		for (const n of NUMS) this.drawn[n] += (this.asked[n] - this.drawn[n]) * share;
		for (const n of VECS) {
			const [d, a] = [this.drawn[n], this.asked[n]];
			for (let i = 0; i < 3; i++) (d[i] as number) += ((a[i] as number) - (d[i] as number)) * share;
		}
	}

	/** What of them is on the body as drawn. */
	get on(): Readonly<Rock> {
		return this.drawn;
	}

	/** Take what they've put on it off the body as drawn: how it would be if nothing had hit it. */
	off(t: Pose): void {
		add(t, this.drawn, -1);
	}
}

function clear(r: Rock): Rock {
	for (const n of NUMS) r[n] = 0;
	for (const n of VECS) r[n].fill(0);
	return r;
}

/** So much of one more onto it (its arms and legs by `limbs` as well). */
function blend(to: Rock, r: Readonly<Rock>, k: number, limbs = 1): void {
	for (const n of NUMS) to[n] += r[n] * k;
	for (const n of VECS) {
		const s = LIMBS.has(n) ? k * limbs : k;
		for (let i = 0; i < 3; i++) (to[n][i] as number) += (r[n][i] as number) * s;
	}
}

function add(t: Pose, r: Readonly<Rock>, k: number): void {
	// (It's thrown the way the blow went, however far round their hips are.)
	leanTo(t, r.lean * k, r.side * k);
	for (const n of ["twist", "headPitch", "headYaw"] as const) t[n] += r[n] * k;
	for (const n of VECS) for (let i = 0; i < 3; i++) (t[n][i] as number) += (r[n][i] as number) * k;
}

/** Each of them at its most, from how somebody stands: for the checks every pose goes through. */
export const rockedFrom = (stance: Readonly<Pose>, rocked = 1): Readonly<Record<string, Pose>> =>
	Object.fromEntries(
		(["ROCKS", "TURNED"] as const).flatMap((from) =>
			Object.entries(from === "ROCKS" ? ROCKS : TURNED)
				.filter(([name]) => name !== "floor")
				.map(([name, r]) => {
					const p = structuredClone(stance) as Pose;
					add(p, r, (LEAST + MORE) * rocked);
					return [from === "ROCKS" ? name : `${name} (their left)`, p];
				}),
		),
	);
