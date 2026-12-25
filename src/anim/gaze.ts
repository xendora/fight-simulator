import { MOVES, type MoveId } from "../content/moves";
import type { ActionKind, FighterState } from "../sim/fighter";
import type { Drawn, Place } from "./contact";
import type { V } from "./ik";
import type { Pose } from "./pose";
import { newJoints, type Q, rotateBy, solveTrunk } from "./skeleton";

/**
 * Eyes on the other one. A pose turns the head as it was drawn, over a chest that twists and leans as the
 * pose has it, so left at that a fighter looks past whoever they're fighting; here the head is turned to
 * face the other's, wherever that has got to, as far as a neck goes. It's laid over the pose last of all:
 * the head only turns about its own middle, so nothing that's checked against the ground or the walls moves.
 */
export const NECK = {
	/** How far it turns on the chest: to a side, up and down (degrees). */
	side: 76,
	up: 60,
	down: 46,
	/**
	 * The fastest their face goes round (degrees a second, over the ground: a chest twisting under a head kept still is
	 * no turn of theirs): after them as a dancer's head whips round, never in a leap.
	 */
	speed: 1000,
} as const;
/** The chin kept down a little, looking out from under the brow (degrees). */
const CHIN = 4;
/** Further round behind them than this, off the way the chest faces (degrees), they start to give it up; than that, they have. */
const BEHIND = { from: 110, to: 150 } as const;
/** With them nearly straight above or below, which side they're to means less and less (from this share of the way out). */
const LEVEL = 0.35;
/** How fast their eyes go to where the other's head has got to, and they start and leave off looking (1/s). */
const AFTER = 30;
const ON = 20;
const OFF = 32;

/** How much of it they do, by what they're doing (all of it, where it isn't said). */
const HEED: Partial<Record<ActionKind, number>> = {
	getup: 0.6,
	deflected: 0.6,
	parryWhiff: 0.6,
	pounceMiss: 0.6,
	// (Eyes on what they're picking up, and on who they have hold of and are throwing about: as the pose has it.)
	lift: 0.3,
	throw: 0,
	takedown: 0,
	headbutt: 0,
	vice: 0,
	legSmash: 0,
	// The blow has their head, or they've no say over it.
	held: 0,
	stunned: 0,
	hitstun: 0,
	launched: 0,
	knockdown: 0,
	ko: 0,
};
/** Turning over (a flip, a roll), they find the other again this far through it. */
const FOUND = 0.62;
/** Their head is their own again this many frames after striking with it. */
const BUTTED = 5;

const DEG = 180 / Math.PI;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const smooth = (t: number) => {
	const c = clamp(t, 0, 1);
	return c * c * (3 - 2 * c);
};

function heed(f: Readonly<FighterState>): number {
	const a = f.action;
	if (a.kind === "recover" || a.kind === "roll") return a.duration > 0 && a.frame / a.duration > FOUND ? 1 : 0;
	if (a.kind === "attack") {
		// (Struck with the head, it goes where the blow does, and their eyes are back on them once it's over.)
		const { part, startup, active } = MOVES[a.move as MoveId];
		if (part === "head" && a.frame < startup + active + BUTTED) return 0;
	}
	return HEED[a.kind] ?? 1;
}

/** The way a face points, turned so far to a side and down (degrees), into `out`. */
function pointing(side: number, down: number, out: V): V {
	const flat = Math.cos(down / DEG);
	out.x = Math.sin(side / DEG) * flat;
	out.y = -Math.sin(down / DEG);
	out.z = Math.cos(side / DEG) * flat;
	return out;
}

export class Gaze {
	/** How far it has the head turned on the chest (degrees), and how much of that there is of it (0 to 1). */
	private yaw = 0;
	private pitch = 0;
	private level = 0;
	/** Where they're looking, and the way their face points for it, in the world. */
	private readonly look: V = { x: 0, y: 0, z: 0 };
	private readonly face: V = { x: 0, y: 0, z: 1 };
	private seen = false;
	private readonly own = newJoints();
	private readonly theirs = newJoints();
	private readonly way: V = { x: 0, y: 0, z: 0 };
	private readonly to: V = { x: 0, y: 0, z: 0 };
	private readonly inverse: Q = [0, 0, 0, 1];

	/**
	 * Turn a pose's head to look at the other of them.
	 * @param at where they're drawn themselves, and `scale` how big
	 * @param foe the other of them; or a place, if it's something else they look at
	 * @param rocked how far a blow has thrown the head, as drawn: that goes on top, or a guard would take one unmoved
	 * @param share how much of it there's to be, besides what goes with what they're doing (0..1)
	 */
	turn(
		p: Pose,
		f: Readonly<FighterState>,
		at: Readonly<Place> | null,
		scale: number,
		foe: Readonly<Drawn> | Readonly<V> | null,
		rocked: { readonly headPitch: number; readonly headYaw: number },
		dt: number,
		share = 1,
	): void {
		let want = 0;
		if (at && foe) want = share * heed(f) * this.find(p, at, scale, foe, dt);
		else this.seen = false;
		this.level += (want - this.level) * (1 - Math.exp(-(want > this.level ? ON : OFF) * dt));
		if (this.level < 0.002) this.level = 0;
		p.headYaw += (this.yaw + rocked.headYaw - p.headYaw) * this.level;
		p.headPitch += (this.pitch + rocked.headPitch - p.headPitch) * this.level;
	}

	/** Turn toward where their head is; how far it can be done from here (0: they're behind). */
	private find(
		p: Readonly<Pose>,
		at: Readonly<Place>,
		scale: number,
		foe: Readonly<Drawn> | Readonly<V>,
		dt: number,
	): number {
		const { look, way, own, inverse, face, to } = this;
		const k = this.seen ? 1 - Math.exp(-AFTER * dt) : 1;
		this.seen = true;
		this.eyesOf(foe, way);
		look.x += (way.x - look.x) * k;
		look.y += (way.y - look.y) * k;
		look.z += (way.z - look.z) * k;

		// The way there from their own head, as their chest has it.
		solveTrunk(p, own);
		const c = Math.cos(at.yaw);
		const s = Math.sin(at.yaw);
		const q = own.qChest;
		inverse[0] = -q[0];
		inverse[1] = -q[1];
		inverse[2] = -q[2];
		inverse[3] = q[3];
		const x = (look.x - at.x) / scale;
		const z = (look.z - at.z) / scale;
		const y = (look.y - at.y) / scale;
		rotateBy(inverse, x * c - z * s - own.head.x, y - own.head.y, x * s + z * c - own.head.z, way);
		const flat = Math.hypot(way.x, way.z);
		const far = Math.hypot(flat, way.y);
		if (far < 1e-3) return 0;
		const side = Math.atan2(way.x, way.z) * DEG * smooth(flat / far / LEVEL);
		const down = -Math.atan2(way.y, flat) * DEG + CHIN;

		// As far as a neck goes, and from where their face was no faster than one turns.
		if (this.level === 0) {
			pointing(p.headYaw, p.headPitch, face);
			this.out(face, q, c, s);
		}
		pointing(clamp(side, -NECK.side, NECK.side), clamp(down, -NECK.up, NECK.down), to);
		this.out(to, q, c, s);
		const apart = Math.acos(clamp(face.x * to.x + face.y * to.y + face.z * to.z, -1, 1));
		const most = (NECK.speed / DEG) * dt;
		if (apart > most) {
			// (Round the great circle between them.)
			const a = Math.sin(apart - most) / Math.sin(apart);
			const b = Math.sin(most) / Math.sin(apart);
			to.x = face.x * a + to.x * b;
			to.y = face.y * a + to.y * b;
			to.z = face.z * a + to.z * b;
		}
		// (Back on the chest: turned from under them faster than that, it takes the head with it.)
		rotateBy(inverse, to.x * c - to.z * s, to.y, to.x * s + to.z * c, way);
		this.yaw = clamp(Math.atan2(way.x, way.z) * DEG, -NECK.side, NECK.side);
		this.pitch = clamp(-Math.atan2(way.y, Math.hypot(way.x, way.z)) * DEG, -NECK.up, NECK.down);
		pointing(this.yaw, this.pitch, face);
		this.out(face, q, c, s);
		return 1 - smooth((Math.abs(side) - BEHIND.from) / (BEHIND.to - BEHIND.from));
	}

	/** Where the other's head is, or whatever else it is they look at, into `out`. */
	private eyesOf(foe: Readonly<Drawn> | Readonly<V>, out: V): void {
		if (!("pose" in foe)) {
			out.x = foe.x;
			out.y = foe.y;
			out.z = foe.z;
			return;
		}
		const head = (foe.limp ?? solveTrunk(foe.pose, this.theirs)).head;
		const c = Math.cos(foe.yaw);
		const s = Math.sin(foe.yaw);
		out.x = foe.x + (head.x * c + head.z * s) * foe.scale;
		out.y = foe.y + head.y * foe.scale;
		out.z = foe.z + (-head.x * s + head.z * c) * foe.scale;
	}

	/** A direction as their chest has it, out into the world. */
	private out(d: V, chest: Readonly<Q>, c: number, s: number): void {
		rotateBy(chest, d.x, d.y, d.z, d);
		const { x, z } = d;
		d.x = x * c + z * s;
		d.z = -x * s + z * c;
	}
}
