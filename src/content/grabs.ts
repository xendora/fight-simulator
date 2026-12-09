/**
 * Grabs as data. Frame counts are simulation ticks (60 a second); distances
 * are metres for a standard 1.8 m body.
 *
 * A grab beats a guard but loses to strikes. Once it catches someone the
 * grabber holds them and picks a finish: Punch (or Grab again) hip-throws
 * them, Kick slams them down. The one being held can break free by pressing
 * Grab quickly.
 */

export type GrabFinish = "throw" | "takedown";

export const GRAB = {
	/** Reaching out: frames before the hands can catch. */
	startup: 6,
	/** Frames the hands can catch. */
	active: 4,
	/** Frames stuck in place after grabbing nothing. */
	recovery: 24,
	/** How far past touching the hands reach. */
	reach: 0.55,
	/** Small forward step while reaching (m/s). */
	step: 3,
	/** Freeze on the catch, so it reads. */
	catchStop: 5,
	/**
	 * Distance between the two while one holds the other. Much closer than
	 * their collision capsules allow (those are padded), so the hands reach.
	 */
	holdGap: 0.6,
	/** Longest the grabber can hold before throwing anyway. */
	holdMax: 36,
	/** How quickly the grabber can turn while holding (fraction of their turn rate), to aim the finish. */
	holdTurn: 0.6,
	/** Frames after being caught in which pressing Grab breaks free. */
	breakWindow: 12,
	/** Both fighters stagger back this long after a break. */
	breakStagger: 16,
	breakPush: 6,
} as const;

export interface FinishDef {
	id: GrabFinish | "legSmash";
	name: string;
	/** Frames for the whole finish. */
	duration: number;
	/** Frame the victim is released or hits the floor. */
	impact: number;
	/** In units of X (see damage.ts). */
	damage: number;
	hitStop: number;
	/** Throw: victim's speed on release, [forward, up] in m/s, before their weight. */
	knockback?: readonly [number, number];
	/** Frames the victim stays down. */
	down?: number;
}

export const FINISHES: Readonly<Record<GrabFinish, FinishDef>> = {
	throw: {
		id: "throw",
		name: "Throw",
		duration: 36,
		// Released here; the damage lands when they hit the floor.
		impact: 18,
		damage: 2,
		hitStop: 8,
		down: 44,
	},
	takedown: {
		id: "takedown",
		name: "Takedown",
		duration: 46,
		impact: 22,
		damage: 2.5,
		hitStop: 12,
		down: 60,
	},
};

export function grabFrames(): number {
	return GRAB.startup + GRAB.active + GRAB.recovery;
}

/**
 * The hip throw, shared by the simulation (where the thrown fighter is) and
 * the animation (how they're turned), so the two always agree.
 *
 * The grabber pulls the victim forward onto their toes, steps in and turns
 * their back into them with hips low, then straightens and bows: the victim
 * rotates over the grabber's hip and is let go with the speed and spin they
 * already have, flies on, and lands flat on their back on the far side.
 *
 * "Forward" is the throw direction: the way the grabber faces once turned
 * in, which is behind where they stood while holding. Distances are from
 * the grabber's position when the throw started; heights are of the
 * victim's pelvis. Standard 1.8 m bodies.
 */
export const HIP_THROW = {
	/** The grabber steps in toward the victim this far. */
	stepIn: 0.3,
	stepEnd: 10,
	/** The grabber turns half a circle over these frames to put their back into the victim. */
	turnFrom: 2,
	turnTo: 11,
	/** The victim shifts to the grabber's side so their head clears the grabber's shoulder. */
	side: 0.16,
	/** Pulled off balance and loaded on the hip by this frame; the rotation over the hip starts here. */
	loaded: 8,
	/** Let go on this frame (matches FINISHES.throw.impact). */
	release: 18,
	start: { fwd: -0.6, up: 0.95, pitch: 0 },
	load: { fwd: -0.56, up: 1.0, pitch: 32 },
	over: { fwd: 0.08, up: 1.38, pitch: 100 },
	/** Velocity at the release, per second: along the throw, up, and forward spin (degrees). */
	speed: { fwd: 5, up: 4, pitch: 480 },
	/** Body pitch on landing: a forward three-quarter turn leaves them flat on their back. */
	landPitch: 270,
} as const;

export interface ThrowPoint {
	/** Along the throw direction from where the grabber started. */
	fwd: number;
	/** To the grabber's right (once turned in). */
	side: number;
	/** Pelvis height. */
	up: number;
	/** Forward rotation of the whole body, degrees (90 = face down, 180 = upside down). */
	pitch: number;
}

const smoothstep = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

/** Cubic from p0 (at rest) to p1, arriving with speed v1 (units per span). */
function hermite(p0: number, p1: number, v1: number, t: number): number {
	const t2 = t * t;
	const t3 = t2 * t;
	return p0 + (p1 - p0) * (3 * t2 - 2 * t3) + v1 * (t3 - t2);
}

/** Where the thrown fighter is on a frame of the throw, up to the release. */
export function throwArc(frame: number): ThrowPoint {
	const h = HIP_THROW;
	const side = h.side * smoothstep(clamp01(frame / h.loaded));
	if (frame <= h.loaded) {
		const t = smoothstep(clamp01(frame / h.loaded));
		return {
			fwd: h.start.fwd + (h.load.fwd - h.start.fwd) * t,
			side,
			up: h.start.up + (h.load.up - h.start.up) * t,
			pitch: h.start.pitch + (h.load.pitch - h.start.pitch) * t,
		};
	}
	const span = h.release - h.loaded;
	const t = clamp01((frame - h.loaded) / span);
	// Speeds per span of frames, so the motion leaves the hip at exactly the release speed.
	const per = span / 60;
	return {
		fwd: hermite(h.load.fwd, h.over.fwd, h.speed.fwd * per, t),
		side,
		up: hermite(h.load.up, h.over.up, h.speed.up * per, t),
		pitch: hermite(h.load.pitch, h.over.pitch, h.speed.pitch * per, t),
	};
}

/**
 * Leg smash: Grab next to an opponent lying on the floor. The grabber takes
 * them by the ankle and, like swinging a sledgehammer, brings them over their
 * head to smash them down behind, back over to smash them down in front, then
 * swings them up and lets go so they fly away and land on their back.
 *
 * Damage in units of X: a smash each, and the landing. All three are one
 * combo, so the bonus makes it 5.25 X in all.
 */
export const LEG_SMASH = {
	/** How close to their feet the grabber must be (past touching). */
	reach: 0.9,
	duration: 66,
	/** Frames each smash hits the floor, and the frame they're let go. */
	impacts: [22, 42] as const,
	release: 54,
	smash: 1,
	hitStop: 6,
	/** Speed on release, along the grabber's facing and up, m/s. */
	toss: [8, 5] as const,
	/** The landing after the toss. */
	land: { id: "legSmash", name: "Leg smash", duration: 0, impact: 0, damage: 1.5, hitStop: 8, down: 44 } as FinishDef,
	/** Ankle to pelvis, standard body. */
	leg: 0.88,
	/** Clear space needed both ways along the swing (from the grabber, standard bodies), metres. */
	room: 2.6,
} as const;

/**
 * The swing, as the body's angle from the held ankle (degrees, the held
 * fighter's forward tilt: -90 lies flat away from the grabber, 0 points
 * straight up, +90 lies flat behind the grabber). Smashes go a little past
 * flat so the body meets the floor.
 */
const SMASH_KEYS: readonly [frame: number, angle: number][] = [
	[0, -95],
	[5, -95],
	[14, 0],
	[22, 115],
	[26, 115],
	[34, 0],
	[42, -115],
	[46, -115],
	[54, -45],
];

export interface SmashPoint {
	/** The held fighter's forward tilt, degrees. */
	pitch: number;
	/** Where the grabber's hands (and the ankle) are, in the grabber's frame: forward and up. */
	hand: { fwd: number; up: number };
	/** Where the held fighter's pelvis is, in the grabber's frame. */
	pelvis: { fwd: number; up: number };
}

/** The swing on a given frame of the leg smash. */
export function smashPath(frame: number): SmashPoint {
	let pitch = SMASH_KEYS[0]?.[1] ?? 0;
	for (let i = 1; i < SMASH_KEYS.length; i++) {
		const [f0, a0] = SMASH_KEYS[i - 1] as [number, number];
		const [f1, a1] = SMASH_KEYS[i] as [number, number];
		if (frame <= f1) {
			const t = Math.min(1, Math.max(0, (frame - f0) / (f1 - f0)));
			pitch = a0 + (a1 - a0) * t * t * (3 - 2 * t);
			break;
		}
		pitch = a1;
	}
	const r = (pitch * Math.PI) / 180;
	// Hands go overhead when the body points up, down by the hips when it's slammed flat;
	// at the start they reach down to the ankle on the floor and pick it up.
	const pickup = Math.min(1, frame / 8);
	// (1.8 m is about as high as arms reach overhead.)
	const swingUp = 0.9 + 0.9 * Math.max(0, Math.cos(r));
	const hand = { fwd: 0.2 - 0.4 * Math.sin(r), up: 0.2 + (swingUp - 0.2) * pickup * pickup * (3 - 2 * pickup) };
	// The held fighter faces the grabber, so their "forward" is the grabber's backward.
	const pelvis = { fwd: hand.fwd - Math.sin(r) * LEG_SMASH.leg, up: hand.up + Math.cos(r) * LEG_SMASH.leg };
	return { pitch, hand, pelvis };
}
