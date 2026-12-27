import * as maths from "../maths";
import type { Moveset } from "./fighters";

/**
 * Grabs as data. Frame counts are simulation ticks (60 a second); distances
 * are metres for a standard 1.8 m body.
 *
 * A grab beats a guard but loses to strikes. Once it catches someone the
 * grabber holds them and picks a finish: Punch hip-throws them, Kick slams
 * them down, and Grab again hurls them (the same throw over the hip, let go
 * far harder: they fly a long way, low, and go through whatever they meet).
 * With the super meter full, Jump is the super hurl: swung round and let go
 * at the far wall, through everything on the way (see SUPER_HURL). Tear is
 * a headbutt that lets them go dazed on their feet (see CLINCH), Clap each
 * hero's own way (see OWN_FINISH), and Dodge runs them into whatever is ahead
 * (see DRIVE).
 * The one being held can break free by pressing Grab quickly, out of any of
 * them, till its first blow lands.
 */

export type GrabFinish = "throw" | "takedown" | "headbutt" | OwnFinish;

/**
 * What Clap does with someone in their hands: each hero's own. Kestrel's three knees and a shove, over before they
 * know it (see CLINCH.knees); Basalt's arms round them and squeezed, which keeps them close and takes half their guard
 * with it (see VICE); and Vesper's foot in the middle of them, which puts them back out at the end of her reach
 * (see FAREWELL).
 */
export type OwnFinish = "knees" | "vice" | "farewell";
export const OWN_FINISH: Readonly<Record<Moveset, OwnFinish>> = {
	kestrel: "knees",
	basalt: "vice",
	vesper: "farewell",
};
/** Is this action (or this blow) one of those? */
export const isOwnFinish = (what: string): what is OwnFinish => (Object.values(OWN_FINISH) as string[]).includes(what);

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
	/** Frames after being caught (once the catch's freeze is over) in which pressing Grab breaks free, if nothing has landed yet. */
	breakWindow: 12,
	/** Both fighters stagger back this long after a break. */
	breakStagger: 16,
	breakPush: 6,
} as const;

export interface FinishDef {
	id: GrabFinish | "legSmash" | "plummet";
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
	headbutt: {
		id: "headbutt",
		name: "Skull Bell",
		duration: 22,
		impact: 8,
		damage: 1.25,
		hitStop: 10,
	},
	knees: {
		id: "knees",
		name: "Piston Knees",
		duration: 36,
		// The first of three (see CLINCH.knees); each is worth `damage`.
		impact: 8,
		damage: 0.6,
		hitStop: 6,
	},
	vice: {
		id: "vice",
		name: "Stone Vice",
		duration: 46,
		// The first of two (see VICE.squeezes); each is worth `damage`.
		impact: 16,
		damage: 1,
		hitStop: 8,
	},
	farewell: {
		id: "farewell",
		name: "Long Farewell",
		duration: 28,
		impact: 12,
		damage: 1.25,
		hitStop: 9,
	},
};

/**
 * Striking in the clinch, still holding them. The headbutt lets them go on
 * their feet, dazed (not again before `rest`: then just staggered), a step
 * apart. The knees land three times and the last shoves them off to kick range.
 */
export const CLINCH = {
	/** Frames dazed after the headbutt, and frames before another can daze (otherwise a stagger of `stagger`). */
	daze: 36,
	rest: 480,
	stagger: 24,
	/** How hard the headbutt sends them back (m/s, before their weight): a step apart. */
	push: 5,
	/** The frames the knees land on, and the shove that ends them (m/s), and the stagger it leaves. */
	knees: [8, 16, 24] as const,
	shove: 8,
	shoveStun: 20,
} as const;

/**
 * Basalt's: both arms round them, up off their feet, and squeezed, twice; then set down in front of him, the breath
 * out of them, and with this share of a whole guard gone (it mends as any does: see GUARD). He's the first of the two
 * to be free, but not by enough to hit them for nothing: what it's worth is that they've half a guard to hold up.
 */
export const VICE = {
	/** The frames it's squeezed on, and the one they're let go. */
	squeezes: [16, 30] as const,
	release: 37,
	/** How near he holds them for it (metres: see GRAB.holdGap), chest to chest, till he sets them down. */
	gap: 0.3,
	guard: 0.5,
	/** Frames staggered, let go, and how hard they're put from him (m/s, before their weight). */
	stun: 13,
	push: 3,
} as const;

/**
 * Vesper's: a foot in the middle of them, and the leg straightened. They go staggering back to where she can reach
 * them and they can't reach her.
 */
export const FAREWELL = { push: 13, stun: 26 } as const;

/**
 * Wall Drive: Dodge while holding. The grabber turns to the way the stick
 * points (or keeps the way they face), then charges, carrying the one held
 * ahead of them. Whatever stops them stops it: a building's wall or a car
 * (they're slammed into it and through it, if it gives: the hurl's rules),
 * a boundary wall (cracked, and they're dazed by it). With nothing in the way,
 * the charge ends in a tackle, the driver on top of them.
 */
export const DRIVE = {
	/** Frames turning to the way it goes (at most `turn` radians a frame), and the most frames of running. */
	windup: 12,
	turn: 0.28,
	run: 36,
	/** Running speed (m/s), and how near something solid has to be ahead of the one carried to slam them into it (metres). */
	speed: 9,
	near: 0.9,
	/** Slammed: let go at this (m/s, along and up), and damage in units of X on top of the slam's own. */
	release: [16, 2] as const,
	damage: 1,
	/** Frames the driver runs on after letting go, slowing (through the hole they made, if they made one). */
	follow: 24,
	/** The one carried held back this far from where the driver carries them (metres): something stopped them. */
	held: 0.35,
	/** No wall: the tackle at the end, in units of X, and frames down; the driver stays on top (`POUNCE.mount`). */
	tackle: 1.5,
	down: 52,
	hitStop: 10,
} as const;

/**
 * The hurl: a hip throw let go far harder, to send them into (and through)
 * a building. It does little by itself: its damage is in what they hit.
 * Flying into a wall hurts by the speed (SMASH.slamDamage), each wall they
 * go through hurts again, and then they come down and slide.
 */
export const HURL = {
	/** Speed on release, m/s: along the throw, and up (low and flat, so they reach a wall before the ground). */
	speed: { fwd: 17, up: 4.5 },
	/** Units of X when they finally come down (a hip throw's slam is 2). */
	damage: 1,
	/** The share of their speed they keep, sliding on across the ground, after coming down. */
	slide: 0.6,
	/** The AI hurls when a building is within this far in some direction (metres). */
	reach: 13,
} as const;

/**
 * A hip throw finds something to finish on. With a car, a post, a pump or a building's window near the way they'd go,
 * the grabber turns that way as they load them on the hip and lets go harder, so that's what they're thrown into: it
 * dents, snaps or gives, and hurts them on top of the landing. With nothing there a throw is as it was, and at a wall
 * with no window in it, that's what the hurl is for. (Nothing there but fuel burning on the ground about where a throw
 * puts them down: then it turns for that, and they lie in it.)
 */
export const THROW_ONTO = {
	/** So far off at most, from the edge of whoever's thrown (metres). */
	near: 2.6,
	/** And so far round from the way they'd go (radians), looked for every `step`; the further round, the less it's fancied (metres a radian). */
	off: 1.05,
	step: 0.07,
	fancy: 1.2,
	/** The turn is made while they're pulled off balance, no faster than this (radians a frame). */
	turn: 0.15,
	/** The speed they're let go at, along the throw and up (m/s): over what breaks a window. */
	speed: { fwd: 9.5, up: 4.4 },
} as const;

/**
 * The super meter: it fills as a fighter deals damage and as they take it
 * (each is the share of the meter gained for taking away, or losing, the
 * whole of a health bar), and it's spent in parts. One part pays for a way out
 * of being hit (see BURST), or for a tear or a hero's own power that's still
 * resting; the whole of it, for a super hurl. So there's a choice to make every
 * few seconds, and most of all for whoever is losing. (It once filled in six
 * seconds, bought only the hurl, and then stood full.)
 */
export const SUPER = {
	dealt: 0.42,
	taken: 0.5,
	/** For each of survival's shades put down. */
	shade: 0.02,
	/**
	 * For saving one of the street's people from the other one (see `saved` in rules/carrying.ts): once for each of them.
	 */
	saved: 0.1,
	parts: 3,
	/** What each thing costs, in parts. */
	costs: { burst: 1, tear: 1, clap: 1, slow: 1, hurl: 3 },
} as const;

/**
 * The super hurl: the grabber swings the one they hold right round and lets
 * go at the boundary wall furthest away. They fly there in a straight line,
 * level, and nothing in between stops them: building walls are smashed
 * open, cars and crates wrecked and knocked aside, each costing them a
 * little more, and the wall at the end costs most of all (and stuns them:
 * see WALL_HIT). Damage in units of X; a combo's cap still holds.
 */
export const SUPER_HURL = {
	/** Frames of the swing before they're let go, and of the whole move (the thrower recovers after). */
	release: 44,
	duration: 68,
	/** Frames before the next, counted from letting go, however full the meter is by then: ten seconds. */
	rest: 600,
	/** The swing starts slow and whips up: the turn made by frame f is (f / release) to this power. */
	whip: 1.6,
	/** The one swung moves no further than this in a frame (metres): fast, but never a leap. */
	catchUp: 0.29,
	/** How far in front of the grabber the one swung is held, at the start and by the end (a share of the usual hold). */
	arm: [1, 1.5] as const,
	/** How fast they fly (m/s), and the frames it takes to get to that speed. */
	speed: 42,
	ramp: 3,
	/** How high their feet fly above the floor (metres). */
	height: 0.9,
	/** Everything within this far of their path is broken (metres), from this far ahead of them. */
	bore: 1.8,
	ahead: 3.2,
	/** Things knocked out of the way leave at about this speed (m/s): along the flight, sideways, and up. */
	fling: { along: 16, side: 14, up: 7 },
	damage: {
		/** Let go. */
		release: 0.5,
		/** Each building wall they go through. */
		wall: 0.5,
		/** Each car, crate, post... they go through (only the first few count). */
		prop: 0.25,
		maxProps: 4,
		/** The wall that stops them. */
		end: 2.5,
	},
	/** Chunks broken within this many frames of the last are the same wall (a building's far wall is further on than that). */
	wallGap: 5,
	/** The freeze as they hit the wall at the end. */
	hitStop: 14,
	/** A flight is over by this many frames, whatever happened (nothing should ever make it last). */
	maxFrames: 150,
} as const;

/**
 * Sent flying into a wall that holds (a boundary wall, or a building's at
 * too slow a speed to break it), a fighter is left dazed: once they are
 * back on their feet they stand stunned.
 */
export const WALL_HIT = {
	/** How hard a hit it takes (0: just fast enough to hurt, SMASH.slamSpeed; 1: as fast as it gets, SMASH.fullSpeed). */
	from: 0.2,
	/** Frames stunned, from the lightest hit that counts to the hardest. */
	stun: [36, 60] as const,
	/** No second wall stun for this long after one, or after coming back off one (frames), so a wall is not a trap. */
	rest: 480,
} as const;

/**
 * And if whoever sent them is near enough to make something of it, they
 * aren't left dazed at the foot of it: once a combo, they come back off it.
 * Flat against it for a moment, and then thrown up and back the way they
 * came, to land within reach. So a wall that holds behind someone (a
 * boundary wall, a car, a building's at too slow a speed to break it) is
 * worth another string, and where the two of them stand matters.
 */
export const WALL_BACK = {
	/** The other one is no further off than this (metres), and about level with them. */
	near: 7.5,
	level: 1.5,
	/** Frames held against it first: time to see it, and to set off. */
	freeze: 9,
	/** Then up (m/s), and back as fast as brings them down this far from the other one (metres), but no slower or faster than this (m/s). */
	lift: 7.5,
	to: 1.1,
	speed: [2, 7.5] as const,
	/** Off the wall, whichever way they're going: at least this share of it straight out. */
	out: 0.35,
} as const;

/**
 * Plummet: Grab in the air, beside an opponent who is off the ground too (a
 * jump, or flying from a launcher). Caught, they're turned over and driven
 * straight down: they come down on their back, hurt by how fast they hit
 * (and through a floor, from high enough), and the grabber drops after them.
 * It counts as one of the moves a jump allows.
 */
export const PLUMMET = {
	/** Reaching out: frames before the hands can catch, frames they can, and frames falling empty-handed after. */
	startup: 5,
	active: 5,
	recovery: 14,
	/** Reach past touching, across and up or down. */
	reach: 0.7,
	reachUp: 1.3,
	/** The freeze on the catch. */
	catchStop: 8,
	/** They're driven down at this (m/s), and a little along the way the grabber faces. */
	drive: 14,
	along: 2,
	/** In units of X when they land: this, and up to `most` more the faster they hit (from `drive` up to `fullSpeed` m/s). */
	damage: 2,
	most: 1,
	fullSpeed: 26,
	hitStop: 12,
	/** Frames down. */
	down: 52,
	/** The grabber: frames of driving them down, and how they follow (m/s back, and down). */
	frames: 16,
	back: 1.5,
	follow: 6,
	/** How they land: the turn of their body, degrees, as they're let go and on the floor (on their back). */
	spinFrom: -40,
	spinTo: -90,
} as const;

/** The landing after a plummet, as a finish (its damage is worked out when they hit). */
export const PLUMMET_LAND: FinishDef = {
	id: "plummet",
	name: "Plummet",
	duration: 0,
	impact: 0,
	damage: PLUMMET.damage,
	hitStop: PLUMMET.hitStop,
	down: PLUMMET.down,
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
	/** They come down this far from the grabber (metres, between two of ordinary height), and stay there. */
	lands: 2,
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
	const swingUp = 0.9 + 0.9 * Math.max(0, maths.cos(r));
	const hand = { fwd: 0.2 - 0.4 * maths.sin(r), up: 0.2 + (swingUp - 0.2) * pickup * pickup * (3 - 2 * pickup) };
	// The held fighter faces the grabber, so their "forward" is the grabber's backward.
	const pelvis = { fwd: hand.fwd - maths.sin(r) * LEG_SMASH.leg, up: hand.up + maths.cos(r) * LEG_SMASH.leg };
	return { pitch, hand, pelvis };
}
