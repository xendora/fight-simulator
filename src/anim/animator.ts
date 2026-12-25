import { bodyScale, type HeroLook } from "../content/fighters";
import { BURST, SPRINT } from "../content/flow";
import { DRIVE, PLUMMET, SUPER_HURL, smashPath, throwArc } from "../content/grabs";
import { LIGHT_STOP, MOVES, type MoveDef, type MoveId } from "../content/moves";
import { CHARGE, CLAP, FAULT, GATHER, LASH, POUNCE, range, STOMP, TEAR } from "../content/power";
import {
	bulk,
	CATCH,
	HOLD,
	onTheArm,
	PROP_SPECS,
	type PropKind,
	PUNT,
	SHIELD,
	SHOCK,
	SLING,
	THROW,
} from "../content/props";
import { isPost, type SwingGone, type SwingPlace, swingGone, swingOf, swingPlace } from "../content/swings";
import { caughtGone, sinceCaught } from "../sim/catching";
import { dodgeToGo } from "../sim/combat";
import { type ActionKind, type FighterState, fullJumpTicks } from "../sim/fighter";
import { liftGone } from "../sim/lifting";
import { DT } from "../sim/time";
import { Contact, type Drawn, type Inside, type Place } from "./contact";
import { dodgePose } from "./dodge";
import type { Flesh } from "./flesh";
import { type FlourishMark, Performer, SECOND } from "./flourish";
import { type Footing, Gait } from "./gait";
import { Gaze } from "./gaze";
import { armBehind, grips, newGrip, palmOn, palmsOf, rimOf, runs } from "./grip";
import { FIST } from "./hands";
import type { V } from "./ik";
import { type Library, libraryOf } from "./library";
import { ALONG_DIVE, GRAB_ANIMS, type Key, keysFor, type Limb, sampleKeys, strikingLimb } from "./moveAnims";
import type { Stages } from "./ownPoses";
import { SKIN } from "./pair";
import { clonePose, copyPose, leanTo, lerpPose, type P3, type Pose, turnHips } from "./pose";
import { POSES } from "./poses";
import { blowWay, Reactions, zoneOf } from "./reactions";
import { BODY, type Joints, newJoints, solveSkeleton } from "./skeleton";

/** Speed (standard body, m/s) at which their arms and body are carried as they are at a run. */
const FULL_RUN = 7;
/** Somebody pushed about on their feet steps after themselves this quickly (s: see gait.ts). */
const SHOVED = 0.1;
/** How quickly they're where an entrance has them (1/s). */
const PERFORMED = 30;
/** Slower than this (m/s), they're standing there. */
const STANDS = 0.3;
/** Both of them getting up to face each other, the second's so much behind the first (s): two people don't move as one. */
const BEHIND = 0.12;
/** Picked, and the blow they threw for it over, whoever's being chosen has stood there this long before they make anything of it (s). */
const PRESENTS = 0.08;
/** Running, their hips are down where a leg reaches the ground at each end of a stride by this speed (as `FULL_RUN`); and a sprint's are this much lower. */
const LOW_BY = 2.4;
const SPRINT_LOW = 0.04;
/** Running any way but forward they're bent this far forward (degrees), and going to a side this far over to it. */
const RUN_BENT = 6;
const RUN_OVER = 10;
/**
 * Standing (see `alive` and `Motion`): each hand goes round a circle of its own so many times a second, and in and out by
 * this much of how far round it goes; and with their weight going across the hips turn, and they lean, by this much of
 * what their shoulders do; and with each breath they lean back so far for each metre their shoulders come up (degrees).
 */
const ALIVE = { left: 0.83, right: 0.67, reach: 1.36, hips: 0.6, over: 0.3, breath: 150 } as const;
/**
 * How it's going shows on them, so that nobody has to look at the bars: from this share of their health down they stand
 * more and more as somebody with nothing left (`Library.spent`), breathing this often and this hard (as `Motion.breath`)
 * and with less of a bounce; it comes over them this quickly (1/s). Running, that hand stays in where it was by this
 * much, they're bent this much further (degrees), and by the time they've this share left and then this one, they limp.
 */
const SPENT = {
	from: 0.5,
	sinks: 1.6,
	breath: { often: 0.85, high: 0.026 },
	bounce: 0.25,
	held: 0.6,
	bent: 5,
	limps: [0.26, 0.1],
} as const;
/** What's between frames of theirs while they do these goes as quickly as they do (`Motion.quick`). */
const THEIR_OWN: ReadonlySet<ActionKind> = new Set<ActionKind>(["free", "guard", "landing", "getup"]);
/** The most a head's turned on its shoulders by a blow, whichever way they were looking (degrees). */
const WRUNG = 86;

/** How quickly the shown pose catches up with the target, per action (1/s). */
const FOLLOW: Partial<Record<ActionKind, number>> = {
	attack: 38,
	hitstun: 45,
	launched: 30,
	stunned: 40,
	deflected: 45,
	duck: 42,
	dash: 40,
	recover: 34,
	roll: 40,
	guard: 30,
	blockstun: 40,
	free: 16,
	knockdown: 22,
	getup: 24,
	ko: 8,
	grab: 38,
	airGrab: 38,
	plummet: 34,
	hold: 30,
	throw: 34,
	takedown: 34,
	headbutt: 38,
	knees: 38,
	vice: 34,
	farewell: 38,
	drive: 30,
	held: 30,
	stomp: 30,
	stompLand: 45,
	pounce: 34,
	tear: 34,
	clap: 40,
	fault: 40,
	lash: 42,
	burst: 55,
	pounceMount: 40,
	pounceMiss: 30,
	legSmash: 45,
	lift: 26,
	carry: 26,
	throwProp: 34,
	swing: 45,
	punt: 45,
};

/**
 * Swinging what's in hand: how much of its turn the hips and the shoulders go round with, how far their weight goes
 * across and forward (standard body, m) and how much further they bend with it (back from it, for one held out by its
 * end); down on the ground with it, how much of getting over it they stay there for; and how quickly their hands leave
 * it once it has gone (1/s).
 */
const SWUNG_BODY = { hips: 0.42, shoulders: 0.5, weight: 0.06, lean: 6, back: -8, down: 0.25, letGo: 15 } as const;
/**
 * His fists in the ground for a fault line: how many frames they stay there (see FAULT); and once it has them, how much
 * of the way up he is by the time he's free.
 */
const FAULT_DOWN = 10;
const FAULT_UP = 0.6;
/**
 * A thunderclap off the ground (see CLAP.air): how far over them he tips while he gathers one as steep as they come
 * (degrees); how many frames his hands stay together once it has gone, and over how many more it throws him open.
 */
const ALOFT = { tips: 24, stays: 3, opens: 6 } as const;
/**
 * Her scarf out (see LASH): how many frames her arm stays out after it once it's on its way back; how many it takes her
 * to haul on it, once it has them; and how many whoever that is takes to leave their arms and legs behind.
 */
const LASHED = { stays: 5, hauls: 7, drags: 5 } as const;
/** Kicking something: the leg swings through over this many frames, goes on up for so many, and the toes are so far past the ankle. */
const PUNT_SWING = 3;
const PUNT_UP = 5;
const PUNT_TOES = 0.13;

/**
 * A second jump (see AIR_JUMP): right over in the air, head first the way they're going (backward if that's away from
 * whoever they're facing), in so many frames: curled up over the first few, opening out from so far through it. How
 * quickly what's drawn keeps up with that (1/s). A strike out of the middle of one has it over by the time it lands.
 */
const HOP = { frames: 20, curl: 5, open: 11, follow: 34, back: -0.3 } as const;
/** How much of what a blow would throw them about there is in one they go straight through (see ARMOUR). */
const SHRUGGED = 0.3;

const smooth = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clampTo = (v: number, most: number) => Math.min(most, Math.max(-most, v));
/** The same, held at 0 before it starts and at 1 once it's over. */
const ramp = (t: number) => smooth(Math.max(0, Math.min(1, t)));
const DEG = Math.PI / 180;
/** Frames after its freeze a heavy strike stays on them as they start to go, and over which it then leaves them. */
const CONTACT_HELD = 3;
const CONTACT_FADE = 8;
/** The same for a light one, and for each blow of a strike that lands several times on someone lying down: soon, for the next. */
const BLOW_FADE = 5;
/** And for one of a flurry's, with the other hand on its way already. */
const BLOW_NEXT = 2;
/** How quickly what strikes gets to where it lands (1/s, as `FOLLOW`): there as the blow is, not a moment after. */
const REACH = 100;
/**
 * The most a strike's contact moves the whole body (standard body, m): to put a head or a
 * shoulder on the spot, or an elbow or knee that couldn't get there from where its shoulder
 * or hip is. Further than this and the strike is drawn a little short, rather than the body leaping.
 */
const CONTACT_BODY = 0.53;
/**
 * The same for a strike that dives onto them (see `MoveDef.dive`): the hit is decided a good way
 * short of the body, and a body flying in that fast carries on into it, so it may go this far.
 */
const CONTACT_DIVE = 0.6;
/** Something caught: frames from guard to hands on it. */
const CATCH_OPEN = 3;
/** Something thrown: frames after it's gone till their arms are down after it. */
const THROWN = 4;
/**
 * Picking something up: where their hands come at it from (standard body, metres): this high for something light and
 * something heavy, and so far ahead of them; on a post, so far each side of the middle of it; and how fast they go to
 * it (m/s). Up over their head, it's from under it; and what's caught, from this much wider.
 */
const LIFT_FROM = { light: 0.5, heavy: 0.32, ahead: 0.1, post: 0.3, speed: 16 } as const;
const UNDER_IT = 1.4;
const CAUGHT_WIDE = 0.2;
/** Held off to one side of them by a wall, their hands go this far after it (standard body, metres). */
const ASIDE = 0.3;
/** With a post along the way they face, one hand ahead of the other: their shoulders turned by this (degrees). */
const POST_TWIST = -22;
/** Whatever they're doing with something in their hands, those are on it. */
const IN_HAND: ReadonlySet<ActionKind> = new Set(["lift", "carry", "throwProp", "swing"]);
/** Dodging at someone, how near they come (metres past touching) before they straighten up off them. */
const AGAINST = 0.45;
/**
 * Striking somebody right up against them, the most they straighten up off them (degrees), how far back at the furthest,
 * and how far their hips go besides (standard body, m): so that neither's head is drawn in the other.
 */
const LEAN_OFF = { up: 45, back: -20, hips: 0.24 } as const;
/** (Leaning does nothing for what's nearer their hips than this.) */
const LEAN_FROM = 0.2;
/** The lowest it takes the hips of someone kneeling to strike who's lying there (standard body, m): any lower, and their knees would be in the ground. */
const CONTACT_KNEEL = 0.32;
/** The most the body gives an elbow or a knee that's nearer its shoulder or hip than the bone between is long. */
const CONTACT_ROOM = 0.16;
/** The most of that which may be backward (the spot nearer than the strike reaches to). */
const CONTACT_BACK = 0.1;
/** The fastest a contact is let go of after the freeze (share of it a second): over six frames at the least. */
const CONTACT_RELEASE = 10;
/** After the freeze, a spot this far from where the move has the joint is let go of altogether (m)... */
const CONTACT_LET_GO = 0.55;
/** ...easing off over this much nearer. */
const CONTACT_EASE_OFF = 0.3;
/**
 * Someone lying down is struck on top of the body: this far above the spot (which is in the middle of
 * its depth, see `strikeSpot`) (standard body, m). And a fist or foot's middle is this far above that.
 */
const CONTACT_TOP = 0.06;
const CONTACT_SOLE = 0.06;
/** The most it moves a hand or foot to bring the elbow or knee before it onto the spot, and a fist or foot itself. */
const CONTACT_LIMB = 0.35;
const CONTACT_TIP = 0.8;
type End = "handL" | "handR" | "footL" | "footR";
interface Striker {
	/** The joint of the skeleton that lands. */
	joint: keyof Joints;
	/**
	 * How far it stops short of the spot (standard body, m): about as far as its surface is from
	 * the joint. (Less for the head: the spot is on the chest's surface, in front of the face.)
	 */
	round: number;
	/** The pose's target that carries it (a hand or foot). */
	end?: End;
	/** For an elbow or knee, the joint it swings from, and the bone between. */
	root?: keyof Joints;
	bone?: number;
}
/** What lands, for each striking part. */
const STRIKERS: Readonly<Record<Limb, Striker>> = {
	fistL: { joint: "fistL", round: 0, end: "handL", root: "shoulderL", bone: BODY.upperArm + BODY.forearm },
	fistR: { joint: "fistR", round: 0, end: "handR", root: "shoulderR", bone: BODY.upperArm + BODY.forearm },
	footL: { joint: "ankleL", round: 0, end: "footL", root: "hipL", bone: BODY.thigh + BODY.shin },
	footR: { joint: "ankleR", round: 0, end: "footR", root: "hipR", bone: BODY.thigh + BODY.shin },
	elbowL: { joint: "elbowL", round: 0.05, end: "handL", root: "shoulderL", bone: BODY.upperArm },
	elbowR: { joint: "elbowR", round: 0.05, end: "handR", root: "shoulderR", bone: BODY.upperArm },
	kneeL: { joint: "kneeL", round: 0.06, end: "footL", root: "hipL", bone: BODY.thigh },
	kneeR: { joint: "kneeR", round: 0.06, end: "footR", root: "hipR", bone: BODY.thigh },
	head: { joint: "head", round: 0.05 },
	shoulderL: { joint: "shoulderL", round: 0.05 },
	shoulderR: { joint: "shoulderR", round: 0.05 },
};
/** The same part on their other side. */
const otherSide = (limb: Limb): Limb =>
	limb.endsWith("L")
		? (`${limb.slice(0, -1)}R` as Limb)
		: limb.endsWith("R")
			? (`${limb.slice(0, -1)}L` as Limb)
			: limb;
/** The flattest and steepest a body is laid out along a dive (as `Pose.bodyPitch`: 90 is flat, more is head down). */
const ALONG_DIVE_TILT: readonly [number, number] = [50, 140];
/** Fastest a hand or foot moves in the body's own frame (m/s): a hard kick's foot is about this fast. */
const LIMB_SPEED = 15;
/** The same outside strikes and hit reactions (moving about, jumping, landing): brisk, never a flick. */
const CALM_LIMB_SPEED = 9;
/** States whose hands and feet may move at strike speed. */
const STRIKING: ReadonlySet<ActionKind> = new Set<ActionKind>([
	"attack",
	"swing",
	"punt",
	"hitstun",
	"launched",
	"stunned",
	"deflected",
	"duck",
	"recover",
	"roll",
	"blockstun",
	"guard",
	"parryWhiff",
	"grab",
	"airGrab",
	"plummet",
	"throw",
	"takedown",
	"headbutt",
	"knees",
	"vice",
	"farewell",
	"drive",
	"legSmash",
	"superHurl",
	"held",
	"clap",
	"fault",
	"lash",
	"burst",
	"pounce",
	"throwProp",
]);
/** Seconds over which a new strike's pose is eased into (three ticks); and what else is. */
const STRIKE_EASE = 0.05;
const EASED: ReadonlySet<ActionKind> = new Set<ActionKind>([
	"duck",
	"dash",
	"stomp",
	"pounce",
	"pounceMiss",
	"lift",
	"getup",
]);
/** Fastest the hips move in the body's own frame (m/s). */
const HIP_SPEED = 7;
const LIMITED = ["hip", "handL", "handR", "footL", "footR"] as const;
const ENDS = ["handL", "handR", "footL", "footR"] as const;
/** Signed difference b − a in degrees, the short way round. */
const shortestTurn = (a: number, b: number) => ((((b - a) % 360) + 540) % 360) - 180;

/**
 * Following a path tied to the simulation (a throw, a swing, a tumble through
 * the air and the bounce off the floor): the body's tilt and height are drawn
 * exactly, never smoothed, or they'd lag behind where the body really is.
 */
function onPath(a: FighterState["action"]): boolean {
	if (a.kind === "held") return a.finish === "throw" || a.finish === "legSmash";
	if (a.kind === "recover" || a.kind === "roll") return true;
	return a.kind === "launched" || (a.kind === "knockdown" && a.frame < 16);
}

/** On their feet with nothing in hand and nothing to do: coming in, or having won (see flourish.ts), they're free to. */
function nothingToDo(f: Readonly<FighterState>): boolean {
	if (f.action.kind !== "free" || f.koed || !f.grounded || f.jumpCharge > 0 || f.holding >= 0) return false;
	return Math.hypot(f.vel.x, f.vel.z) < STANDS;
}

/**
 * Caught in the air and about to be driven down (see PLUMMET), still in the freeze of the catch: they
 * turn over in the grip from however they were, so that isn't on a path yet.
 */
function caughtStill(f: Readonly<FighterState>): boolean {
	const a = f.action;
	return a.kind === "launched" && a.landKind === "plummet" && f.hitStop > 0 && a.frame === 0;
}

/**
 * A body curled up and rolling along the ground, as a ball this round (its radius, standard body, m), its
 * middle this far above and in front of the hips as the pose stands upright. So at any tilt on the way over,
 * how high the hips are is worked out from the tilt (`rollHips`), and it's always the body's own back on the
 * ground.
 */
const BALL = { round: 0.45, up: 0.17, front: 0.27 } as const;
const rollHips = (pitch: number) => BALL.round - BALL.up * Math.cos(pitch * DEG) + BALL.front * Math.sin(pitch * DEG);
/** Frames for a body let go of by a blow to come out of the pose it was found in. */
const COME_AWAY = 7;
/**
 * Flung into something that holds (see `onWall`), in frames by the clock, since the freeze holds the action's own:
 * flat against it by the first of these; kept there till the second at least, and down it within so many more as
 * they fall; and, knocked out by it, that long before they go limp.
 */
const FLATTENED = { by: 3, till: 5, slide: 9, limp: 7 } as const;
/** Back off it instead: let go of over so many frames, tipped forward this far (degrees), and over that by this share of the flight. */
const OFF_WALL = { eases: 8, arch: 26, over: 0.55 } as const;
/** They're down it (folded up) by the time they fall this fast (m/s). */
const SLID = 5.5;
/** At the foot of it: sat there by the first of these frames, and lying where the simulation has them by the second. */
const SLUMPED = [5, 19] as const;
/** How far off the wall the middle of the chest is with the back (or the chest) on it, standard body, before `bulk` (m). */
const BACKED = 0.136;
/** Clearance starts from this share of how far it moved them the frame before (its own KEEP_SHIFT). */
const STILL_MOVED = 0.8;
/** The shares of a roll by which it's over (the feet under it again), and by which they start to stand up out of the skid. */
const ROLL_OVER = 0.6;
const ROLL_STAND = 0.68;
/** Tipped back less than this as they land (degrees), they aren't rolling over, only sliding: caught up with in so many frames. */
const ROLL_FROM = -42;
const ROLL_CATCH = 7;
/** The fastest the body drops to the ground as a roll starts (m a frame). */
const ROLL_DROP = 0.12;
/** How far out to the side a hand goes on its way from the tuck of a roll to out behind them (m). */
const ROLL_ROUND = 0.28;
/** Breaking out of being hit: flung open over so many frames from the press, and held so for so many after its freeze. */
const BURST_OPEN = 4;
const BURST_HELD = 7;
/** How many frames each bound of a dash lasts. */
const DASH_BOUND = 13;
/** A strike out of a dash comes up out of it over this many frames, the last of them a frame before it's out. */
const DASH_UP = 6;

/** A plummet's grip: the hands this far either side of where it took hold (m), let go of over this many frames of the drive. */
const PLUMMET_HANDS = 0.17;
/** Hands round an ankle: this far either side of the middle of it (m), palms on it. */
const ANKLE_HANDS = 0.11;
const PLUMMET_LET_GO = 6;
/** Frames, once a plummet's freeze is over, by which they're laid out on their back, however far the floor is. */
const PLUMMET_TUMBLE = 7;
/** The strides of somebody driven backward by a Wall Drive, against a run's: short and quick, scrambling to keep up. */
const SCRAMBLE = 0.6;
/** Frames (drawn, freeze or not) over which a body that hit the floor before it was laid flat (a thrown one) settles into lying there. */
const LAND_EASE = 5;
/** And over which one knocked flat from their feet (pounced on, tackled) falls there: inside the blow's freeze. */
const FALL_EASE = 8;
/** Frames over which a Wall Drive's driver, having let go, comes up out of the drive (running on all the while). */
const DRIVE_RISE = 8;
/** The same for one landing on their feet in the middle of a strike in the air (laid out flat in a swoop, say). */
const LAND_SWING = 10;
/** A flight cut short (spiked down from low, bouncing): the fastest the body tips and drops to lying (per frame: degrees, m). */
const FLIGHT_TURN = 7;
const FLIGHT_DROP = 0.1;

/**
 * Works out a fighter's pose every rendered frame from their simulation
 * state. Purely visual: it reads the simulation and never changes it.
 */
export class Animator {
	/** Whose poses they have, and how they carry themselves: their own (see library.ts). */
	private own!: Library;
	/** The pose to draw. */
	readonly out: Pose = clonePose(POSES.guard);
	/** Set by the pose editor to show a pose as-is. */
	override: Pose | null = null;
	private readonly target: Pose = clonePose(POSES.guard);
	private readonly scratch: Pose = clonePose(POSES.guard);
	private time = 0;
	/** Their feet, and the stride that carries them; and what the feet are doing this frame (null: what the pose has them doing). */
	readonly gait = new Gait();
	private footing: Footing | null = null;
	/** Coming in, or having won (see flourish.ts); and how far round to their left that has them turned (radians): they're drawn so. */
	private readonly performer = new Performer();
	yawed = 0;
	/** How little they have left in them (0..1: see `SPENT`), and how far through a breath they are. */
	private spent = 0;
	private breathed = 0;
	/** Turns the head to the other of them, last of all; and the head as posed, which it's laid over. */
	private readonly gaze = new Gaze();
	private headPitch = 0;
	private headYaw = 0;
	/** What's left of the blows that have hit them, and the tick of the last one seen. */
	private readonly reactions = new Reactions();
	private seenHit = -1;
	/** How they were as it landed: held so, only just rocked, through its freeze and a tick more (seconds held since). */
	private readonly struckAs: Pose = clonePose(POSES.guard);
	private holding = false;
	/** Frames since a blow last let go of them. */
	private loose = Number.POSITIVE_INFINITY;
	private heldFor = 0;
	/** Where on the other of them a strike of theirs is touching, and the other as drawn this frame. */
	private readonly contact: Contact;
	private foe: Readonly<Drawn> | null = null;
	private at: Readonly<Place> | null = null;
	/** Where they'd be drawn with nothing in the way of them. */
	private readonly root = { x: 0, z: 0 };
	private readonly blow = { x: 0, y: 0, z: 0 };
	/** Vertical speed when last in the air, and how deep the knees are still bent from the landing (0..1). */
	private airVy = 0;
	private wasAirborne = false;
	private squash = 0;
	/** The action last seen, and the body's tilt when the current flight began (a juggle carries on from it). */
	private seenAction: FighterState["action"] | null = null;
	private flightFrom = 0;
	/** And how far it was lifted (or lowered) as the action began, and the whole of how it was drawn. */
	private liftFrom = 0;
	private readonly before: Pose = clonePose(POSES.guard);
	/** Down from a throw: the body's tilt and lift as it met the floor. */
	private landFrom: [number, number] | null = null;
	private landFor = 0;
	private landEase = LAND_EASE;
	/** Landing out of a strike in the air. */
	private struckDown = false;
	/** What they've been flung flat against, for how long (frames), and how they were as they met it. */
	private wall: FighterState["action"]["wall"] | null = null;
	private wallFor = 0;
	/** Back off it again (see WALL_BACK): how long since it let go of them (frames). */
	private offFor = 0;
	private readonly wallFrom = clonePose(POSES.guard);
	private readonly walled = clonePose(POSES.guard);
	/** The strike this one was started out of, in a string (null: on its own). */
	private outOf: MoveId | null = null;
	/** The strike being eased into, and how long it has been going (seconds, up to STRIKE_EASE). */
	private easedFor: FighterState["action"] | null = null;
	private met = false;
	private glided = false;
	private easeIn = STRIKE_EASE;
	/** The drawn pose's hands, feet and hips last frame (to limit how fast they move). */
	private readonly was: Record<(typeof LIMITED)[number], [number, number, number]> = {
		hip: [0, 0, 0],
		handL: [0, 0, 0],
		handR: [0, 0, 0],
		footL: [0, 0, 0],
		footR: [0, 0, 0],
	};
	/** Spin and tumble, as continuous angles: the target's (and its last raw value), and the drawn body's. */
	private spinTo = 0;
	private rawSpin = 0;
	private spinNow = 0;
	private pitchTo = 0;
	private rawPitch = 0;
	private pitchNow = 0;
	/** The second jumps seen this time off the ground; and how much of the turn of one is left (degrees), which way, how long it has been going (frames). */
	private hops = 0;
	private hopLeft = 0;
	private hopWay = 1;
	private hopFor = 0;
	/** The line of the dive a body is laid out along (degrees below level). */
	private diveBelow = 0;
	/** The target pose solved, for finding where its elbow, knee, head or shoulder is (never drawn). */
	private readonly probe: Joints = newJoints();
	/** The target's hands, feet and hips before a contact moved them. */
	private readonly unmoved: Record<(typeof LIMITED)[number], P3> = {
		hip: [0, 0, 0],
		handL: [0, 0, 0],
		handR: [0, 0, 0],
		footL: [0, 0, 0],
		footR: [0, 0, 0],
	};
	private readonly turned: P3 = [0, 0, 0];
	private readonly rig: P3 = [0, 0, 0];
	private readonly inThem: Inside = { far: 0, part: { x: 0, y: 0, z: 0 } };
	/** How surely a strike is on its way to them, or on them, this frame (0 to 1). */
	private reaching = 0;
	/** Striking someone lying there, from the ground: their hips go no lower than kneeling. */
	private kneeling = false;
	/** A swing, as it's drawn: which of its frames, where that has what's swung, and how surely their hands are on it (0 to 1). */
	private swungTo = 0;
	private readonly swungAt: SwingPlace = { x: 0, y: 0, z: 0, turn: 0, tip: 0, into: 0 };
	private readonly swungGone: SwingGone = { wind: 0, strike: 0, over: 0 };
	private holdOn = 0;
	/** And how much of that each hand is: both, but for a cover on the arm (see `onArm`). */
	private readonly holds: [number, number] = [1, 1];
	/** What's in their hands, or was last: how they go on, once it has left them, is by that. */
	private lastHeld: PropKind = "crate";
	private readonly gripL = newGrip();
	private readonly gripR = newGrip();
	/** What's in their hands as it's drawn (see `heldNow`), and how far between the last two ticks that is; and where a palm is on it. */
	private readonly held = new Float64Array(7);
	private alpha = 1;
	/** Has each hand got to it yet? */
	private readonly gripped: [boolean, boolean] = [false, false];
	private readonly palm: V = { x: 0, y: 0, z: 0 };
	private readonly palmWay: V = { x: 0, y: 0, z: 0 };
	private readonly bent: V = { x: 0, y: 0, z: 0 };
	/** What they have their eyes on in place of the other one (a place in the world: whoever's looking at them; null: nothing). */
	eyes: Readonly<V> | null = null;
	/** How much of the way to the spot a strike's contact last moved the body and limb (see `landJoint`). */
	private contactHeld = 0;
	/** A strike that lands several times: the blows seen so far, the frame of the last and what landed it. */
	private blows = 0;
	private blowAt = 0;
	private blowLimb: Limb = "fistL";

	/** @param look whose it is (left out: whoever it's first asked to pose). */
	/** @param flesh the body they're drawn with (the gritty look's skin, if it isn't said) */
	constructor(
		look?: Readonly<HeroLook>,
		private readonly flesh: Flesh = "skin",
	) {
		this.contact = new Contact(flesh);
		if (look) this.be(look);
	}

	/** They're this one of them: stood as they stand. */
	private be(look: Readonly<HeroLook>): void {
		const own = libraryOf(look);
		if (own === this.own) return;
		this.own = own;
		this.gait.motion = own.motion;
		if (this.time > 0) return;
		for (const p of [this.out, this.target, this.scratch, this.struckAs, this.before]) copyPose(p, own.poses.guard);
	}

	/**
	 * They come in, as a match's round is called: found so, however they were. `turn`: are they the first of the two of them
	 * that's seen, or the second; `again`: they did the whole of it at the start of the match's first (see `Entrance`).
	 */
	enter(turn: 0 | 1, again: boolean): void {
		const { enter } = this.own.flourishes;
		if (again) this.performer.start(enter, enter.again - turn * BEHIND);
		else this.performer.start(enter, enter.from[turn], 0, turn === 1 ? SECOND : 1);
		this.found();
	}

	/**
	 * They stand to be looked at (see src/choosing.ts): as one of their wins leaves them. Found so, however they were; or
	 * gone through from the start (`through`), once they've nothing else to do.
	 */
	present(through: boolean): void {
		const { wins, stands } = this.own.flourishes;
		const what = wins[stands];
		this.performer.start(what, through ? 0 : (what.keys.at(-1)?.at ?? 0), through ? PRESENTS : 0);
		if (!through) this.found();
	}

	/** They're as the performance has them from one frame to the next, with nothing gone through on the way. */
	private found(): void {
		for (const p of [this.out, this.target, this.before]) copyPose(p, this.performer.pose);
		this.headPitch = this.out.headPitch;
		this.headYaw = this.out.headYaw;
		this.gait.none();
		this.yawed = this.performer.turn * DEG;
	}

	/** They've won: one or the other of what they do for it, once they've stood there with nothing else to do for so long (s). */
	win(which: 0 | 1, after: number): void {
		this.performer.start(this.own.flourishes.wins[which], 0, after);
	}

	/** That's enough of either. */
	leaveOff(): void {
		this.performer.stop();
	}

	/** Are they in the middle of either? And what there was to hear of it since the last frame. */
	get performing(): boolean {
		return this.performer.on;
	}
	get marks(): readonly FlourishMark[] {
		return this.performer.marks;
	}

	/**
	 * @param at where they're drawn this frame, and `foe` the other of them as they are, so that what strikes is
	 * put where it lands on them (left out: where the simulation says it did). Whoever has just been hit is posed
	 * first: see `poseOrder`.
	 */
	update(
		f: Readonly<FighterState>,
		alpha: number,
		dt: number,
		at: Readonly<Place> | null = null,
		foe: Readonly<Drawn> | null = null,
	): Pose {
		this.be(f.def.look);
		this.time += dt;
		if (this.override) {
			this.gait.none();
			return copyPose(this.out, this.override);
		}
		this.alpha = alpha;
		const { performer } = this;
		performer.step(dt, nothingToDo(f));
		this.yawed = performer.turn * performer.share * DEG;
		this.gait.off(this.out);
		this.footing = null;
		this.at = at;
		this.foe = foe;
		this.reaching = 0;
		this.root.x = f.prevPos.x + (f.pos.x - f.prevPos.x) * alpha;
		this.root.z = f.prevPos.z + (f.pos.z - f.prevPos.z) * alpha;
		const frozen = f.hitStop > 0;
		const frame = f.action.frame + (frozen ? 0 : alpha);
		this.takeBlow(f, dt);
		this.tire(f, dt);
		this.hopOver(f, dt);
		this.buildTarget(f, frame, dt);
		this.absorbLanding(f, dt);
		this.rocked(f, frame);

		// Spins and tumbles: the target is tracked as one continuous angle (it never
		// turns more than half a turn between frames), and the drawn body follows that.
		// Taking the short way round between the drawn body and a fast-spinning target
		// would flip direction whenever the drawn body lagged more than half a turn.
		this.spinTo += shortestTurn(this.rawSpin, this.target.spin);
		this.rawSpin = this.target.spin;
		this.pitchTo += shortestTurn(this.rawPitch, this.target.bodyPitch);
		this.rawPitch = this.target.bodyPitch;

		// A throw's path is already smooth; following it loosely would just lag behind it.
		// (Not while still frozen on the blow that sent them flying: see `struckStill`.)
		const exact = onPath(f.action) && !this.struckStill(f) && !caughtStill(f);
		// (Turning over, in the air or along the ground, the turn is the path's; curling up for it isn't.)
		const over = f.action.kind === "recover" || f.action.kind === "roll";
		const quick = THEIR_OWN.has(f.action.kind) ? this.own.motion.quick : 1;
		const own =
			this.hopLeft > 0 ? Math.max(HOP.follow, FOLLOW[f.action.kind] ?? 20) : (FOLLOW[f.action.kind] ?? 20) * quick;
		const rate = exact && !over ? 60 : performer.on ? PERFORMED : own;
		const k = rate + Math.max(0, REACH - rate) * this.reaching;
		// A strike started out of another (a string, a cancel) or from standing eases into its
		// wind-up over its first frames: the whole body setting off at full rate in one frame is a jolt.
		// (So does whatever else has them somewhere quite different from one frame to the next: see EASED; but not a catch,
		// where their hands go with what's in them. And lying down on the air for a glide, and up out of it; and coming up
		// out of a dash into whatever it's for. And a strike that's met before it was quite out: it's all the way there at once.)
		const { kind, caught, clashed = false } = f.action;
		const glides = kind === "free" && f.gliding !== this.glided;
		const met = clashed && !this.met;
		this.met = clashed;
		if (f.action !== this.easedFor || glides || met) {
			const eased = (kind === "attack" && !exact) || (EASED.has(kind) && !caught) || glides;
			this.easeIn = eased || this.easedFor?.kind === "dash" ? 0 : STRIKE_EASE;
			this.easedFor = f.action;
		}
		this.glided = f.gliding;
		this.easeIn = Math.min(STRIKE_EASE, this.easeIn + dt);
		const share = (1 - Math.exp(-k * dt)) * (this.easeIn / STRIKE_EASE);
		for (const key of LIMITED) {
			const o = this.out[key];
			const was = this.was[key];
			was[0] = o[0];
			was[1] = o[1];
			was[2] = o[2];
		}
		this.out.headPitch = this.headPitch;
		this.out.headYaw = this.headYaw;
		lerpPose(this.out, this.out, this.target, share);
		this.reactions.follow(share);
		// However far the target jumps (a strike cancelled into the next, a take-off), hands,
		// feet and hips move at most this fast: quick, but never in one leap. A strike's own
		// keys are well inside it, so strikes stay sharp.
		// (Driven down from a plummet, the tilt and drop are the path's, but the arms and legs are thrown
		// about by it no faster than any: the floor can be only a few frames off.)
		const plummeting = f.action.kind === "launched" && f.action.landKind === "plummet";
		if (dt > 0 && (!exact || plummeting || over)) {
			for (const key of LIMITED) {
				const o = this.out[key];
				const was = this.was[key];
				const limb = STRIKING.has(f.action.kind) ? LIMB_SPEED : CALM_LIMB_SPEED;
				const step = (key === "hip" ? HIP_SPEED : limb) * dt;
				const d = Math.hypot(o[0] - was[0], o[1] - was[1], o[2] - was[2]);
				if (d > step) {
					const k2 = step / d;
					o[0] = was[0] + (o[0] - was[0]) * k2;
					o[1] = was[1] + (o[1] - was[1]) * k2;
					o[2] = was[2] + (o[2] - was[2]) * k2;
				}
			}
		}
		// (Whatever the body's still catching up with, hands are on what's in them.)
		if ((IN_HAND.has(f.action.kind) || (f.holding >= 0 && onTheArm(f.holdingKind))) && this.holdOn > 0) {
			this.takeGrip(0, dt);
			this.takeGrip(1, dt);
		} else this.gripped[0] = this.gripped[1] = false;
		this.spinNow += (this.spinTo - this.spinNow) * share;
		this.pitchNow += (this.pitchTo - this.pitchNow) * share;
		if (exact) {
			// The body's height and turn are the throw's path itself (the simulation hands
			// height over to the pose and back on the same tick), so they're never smoothed.
			this.pitchNow = this.pitchTo;
			this.out.lift = this.target.lift;
			// (Rolling, where the hips are goes with it: between them that's how high the body is.)
			if (over) for (let i = 0; i < 3; i++) this.out.hip[i] = this.target.hip[i] as number;
		}
		// (Dropping in, they're as high as they've got to.)
		if (performer.on) this.out.lift = this.target.lift;
		// Keep the running angles small (whole turns make no difference to the body).
		const turns = Math.round(this.spinTo / 360) * 360;
		this.spinTo -= turns;
		this.spinNow -= turns;
		const flips = Math.round(this.pitchTo / 360) * 360;
		this.pitchTo -= flips;
		this.pitchNow -= flips;
		this.out.spin = this.spinNow;
		this.out.bodyPitch = this.pitchNow;
		const here = at ?? { x: this.root.x, y: f.pos.y, z: this.root.z, yaw: f.facing };
		// (Frozen on a blow, they're frozen on their feet.)
		const up = f.grounded ? 0 : f.pos.y;
		this.gait.lay(this.out, this.target, this.footing, here, bodyScale(f.def), frozen ? 0 : dt, up);
		this.headPitch = this.out.headPitch;
		this.headYaw = this.out.headYaw;
		const heed = this.eyes ? 1 : 1 - (1 - performer.heed) * performer.share;
		this.gaze.turn(this.out, f, at, bodyScale(f.def), this.eyes ?? foe, this.reactions.on, dt, heed);
		return this.out;
	}

	private buildTarget(f: Readonly<FighterState>, frame: number, dt: number): void {
		const { poses } = this.own;
		const t = this.target;
		const a = f.action;
		if (f.holdingKind) this.lastHeld = f.holdingKind;
		this.holds[0] = this.holds[1] = 1;
		if (a !== this.seenAction) {
			// Down from a flight (one cut short: a plummet onto a floor nearer than y = 0, a spike from low
			// down), or landing in the middle of a strike: from however the body met the floor. And bowled
			// over where they stood (a pounce, a tackle): falling, not laid flat in a frame.
			const was = this.seenAction;
			const down = a.kind === "knockdown" && was !== null && was.kind !== "knockdown" && was.kind !== "ko";
			this.landFrom = down ? [this.out.bodyPitch, this.out.lift] : null;
			this.landEase = was?.kind === "launched" ? LAND_EASE : FALL_EASE;
			this.struckDown = a.kind === "landing" && was?.kind === "attack";
			this.outOf = a.kind === "attack" && was?.kind === "attack" ? was.move : null;
			this.landFor = 0;
			this.contactHeld = 0;
			this.blows = 0;
			this.seenAction = a;
			copyPose(this.before, this.out);
			this.flightFrom = this.out.bodyPitch;
			this.liftFrom = this.out.lift;
			if (!(a.kind === "knockdown" && was?.wall)) this.wall = null;
		}
		switch (a.kind) {
			case "free":
				if (f.grounded) this.locomotion(f);
				else this.airborne(f);
				break;
			case "attack": {
				const keys = keysFor(a.move as MoveId, this.outOf);
				let at = frame;
				if (a.charging || a.power !== undefined) {
					// A charged strike holds its wind-up (the last key before the strike) until it's let go.
					const startup = MOVES[a.move as MoveId].startup;
					const wind = Math.max(0, ...keys.filter((k) => k[0] < startup).map((k) => k[0]));
					at = a.charging ? wind : Math.max(frame, wind);
				}
				this.keyed(keys, at);
				t.bodyPitch -= this.hopWay * this.hopLeft;
				if (a.dashed && !a.connected) {
					// Out of a dash: flat out still until the blow is nearly there, then up into it. (Not its turn,
					// if it's one that spins: that takes the time it takes.)
					const spin = t.spin;
					const up = (frame - MOVES[a.move as MoveId].startup + DASH_UP) / (DASH_UP - 1);
					if (up < 1) lerpPose(t, poses.dash, t, smooth(Math.max(0, up)));
					t.spin = spin;
				}
				const along = ALONG_DIVE[a.move as MoveId];
				if (along) this.alongDive(f, along.lead, along.pitch);
				this.reachContact(f, a, frame, dt);
				this.leanOff(f, a);
				if (a.charging) {
					// Walking it into range: the legs step while the arms stay coiled.
					this.onFoot(f);
					// Coiled at the end of the wind-up, sinking lower and shaking harder as power builds.
					const level = Math.min(1, (a.charge ?? 0) / CHARGE.max);
					t.hip[1] -= 0.07 * level;
					t.lean -= 5 * level;
					t.hip[0] += 0.012 * level * Math.sin(this.time * 83);
					t.side += 2.5 * level * Math.sin(this.time * 61);
					t.headPitch += 6 * level;
				}
				break;
			}
			case "pounce": {
				// (Up out of the crouch over a few frames: all in one, the foot it's off leapt half a metre.)
				const into = Math.max(0, Math.min(1, (frame - POUNCE.crouch + 1) / 4));
				lerpPose(t, poses.pounceCrouch, poses.pounceLeap, smooth(into));
				break;
			}
			case "tear": {
				// Gathered for a moment, then flung forward flat out, hands first; and up out of it into guard.
				// (Eased from each into the next: the dash is fast, but no part of them leaps.)
				const into = frame - TEAR.startup;
				if (into < 0) lerpPose(t, poses.guard, poses.pounceCrouch, smooth(Math.min(1, (frame + 1) / TEAR.startup)));
				else if (into < TEAR.frames) {
					lerpPose(t, poses.pounceCrouch, poses.pounceLeap, smooth(Math.min(1, (into + 1) / 5)));
				} else {
					const over = Math.max(1, a.duration - TEAR.startup - TEAR.frames);
					lerpPose(t, poses.pounceLeap, poses.guard, smooth(Math.min(1, (into - TEAR.frames) / over)));
				}
				break;
			}
			case "clap": {
				if (a.aloft !== undefined) {
					this.clapAloft(f, frame, a.aloft);
					break;
				}
				// Arms out wide over the wind-up, drawn further back and lower as it's held (shaking with it);
				// then the hands whipped together in front, held there a beat, and back to guard.
				const level = Math.min(1, (a.charge ?? 0) / CLAP.max);
				lerpPose(t, poses.clapWide, poses.clapCoil, smooth(level));
				if (a.power === undefined) {
					const out = smooth(Math.min(1, (frame + 1) / CLAP.startup));
					lerpPose(t, poses.guard, t, out);
					t.hip[0] += 0.012 * level * Math.sin(this.time * 83);
					t.side += 2 * level * Math.sin(this.time * 61);
				} else {
					const into = frame - CLAP.startup;
					const held = 7;
					if (into < CLAP.swing) {
						// (Slow off the mark, fastest as they meet.)
						const k = Math.min(1, (into + 1) / CLAP.swing);
						lerpPose(t, t, poses.clapMeet, k * k);
					} else if (into < CLAP.swing + held) copyPose(t, poses.clapMeet);
					else {
						const rest = Math.max(1, a.duration - CLAP.startup - CLAP.swing - held);
						lerpPose(t, poses.clapMeet, poses.guard, smooth(Math.min(1, (into - CLAP.swing - held) / rest)));
					}
				}
				if (f.grounded) this.shoved(f);
				break;
			}
			case "fault": {
				// Both fists up over the wind-up, drawn back behind his head as it's held (shaking with it); then down
				// into the ground. He's down there with them while the first of it runs, and up.
				const level = Math.min(1, (a.charge ?? 0) / FAULT.max);
				lerpPose(t, poses.faultRaise, poses.faultCoil, smooth(level));
				if (a.power === undefined) {
					lerpPose(t, poses.guard, t, smooth(Math.min(1, (frame + 1) / FAULT.startup)));
					t.hip[0] += 0.012 * level * Math.sin(this.time * 83);
					t.side += 2 * level * Math.sin(this.time * 61);
				} else {
					const into = frame - FAULT.startup;
					const down = FAULT.swing + FAULT_DOWN;
					if (into < FAULT.swing) {
						// The fists lead, down past either side of his head, and his back goes down after them. (What's drawn is
						// a frame or two behind this: they're in the ground as it breaks.)
						const k = Math.min(1, (into + 1.5) / FAULT.swing) ** 1.5;
						const lead = Math.min(1, (into + 2) / (FAULT.swing - 1.5));
						const out = Math.sin(Math.PI * lead) * 0.3;
						const from = [t.handL, t.handR].map((h) => [...h] as const);
						lerpPose(t, t, poses.faultDown, k);
						for (const [i, h] of [t.handL, t.handR].entries()) {
							const [a0, b0] = [from[i], i === 0 ? poses.faultDown.handL : poses.faultDown.handR];
							if (a0) for (let n = 0; n < 3; n++) h[n] = (a0[n] ?? 0) + ((b0[n] ?? 0) - (a0[n] ?? 0)) * lead;
							h[2] += out;
						}
					} else {
						const rest = Math.max(1, Math.round(range(FAULT.recovery, a.power)) - FAULT_DOWN);
						const up = (n: number) => smooth(Math.max(0, Math.min(1, (n - down) / rest)));
						let k = up(into);
						if (a.landed) {
							// (It has them: up from there and after them, and only partly up by the time he can do something else,
							// which has him up the rest of the way.)
							const since = (frame - a.duration) / FAULT.after + 1;
							const then = up(into - since * FAULT.after);
							k = Math.max(k, then + (FAULT_UP - then) * Math.max(0, Math.min(1, since)) ** 2);
						}
						lerpPose(t, poses.faultDown, poses.guard, k);
					}
				}
				if (f.grounded) this.shoved(f);
				break;
			}
			case "lash": {
				// The end of her scarf drawn back past her hip over the wind-up, further and lower as it's held (shaking
				// with it); then her arm flung out after it, and left there while it's out; and hauling, if it has them.
				const level = Math.min(1, (a.charge ?? 0) / LASH.max);
				const { lash } = a;
				if (a.power === undefined) {
					lerpPose(t, poses.lashWind, poses.lashCoil, smooth(level));
					lerpPose(t, poses.guard, t, smooth(Math.min(1, (frame + 1) / LASH.startup)));
					t.hip[0] += 0.01 * level * Math.sin(this.time * 83);
					t.side += 2 * level * Math.sin(this.time * 61);
				} else if (!lash) {
					// (Slow off the mark, her elbow leading and her hand last: all at once, that elbow leapt half a metre.)
					const k = Math.max(0, Math.min(1, (frame - LASH.startup) / LASH.swing));
					lerpPose(t, poses.lashWind, poses.lashCoil, smooth(level));
					const [x, y, z] = t.elbowR;
					lerpPose(t, t, poses.lashOut, k ** 1.3);
					const lead = Math.min(1, k * 2);
					for (const [i, from] of [x, y, z].entries())
						t.elbowR[i] = from + ((poses.lashOut.elbowR[i] ?? 0) - from) * lead;
				} else {
					copyPose(t, poses.lashOut);
					const from = lash.has?.frame ?? lash.turned?.frame ?? 0;
					if (lash.has) lerpPose(t, t, poses.lashHaul, smooth(Math.min(1, (frame - from + 1) / LASHED.hauls)));
					else if (lash.turned) {
						if (a.landed) copyPose(t, poses.lashHaul);
						const stays = a.landed ? 0 : LASHED.stays;
						const over = Math.max(1, a.duration - from - stays);
						lerpPose(t, t, poses.guard, smooth(Math.max(0, Math.min(1, (frame - from - stays) / over))));
					}
				}
				if (f.grounded) this.shoved(f);
				break;
			}
			case "burst": {
				// Out of being hit, whatever that had made of them: flung open within a few frames of the press (they go by
				// through the freeze), held there till it lets go of the two of them, and back into guard.
				const since = f.hitStop > 0 ? BURST.freeze - f.hitStop : BURST.freeze + frame;
				copyPose(t, f.grounded ? poses.burst : poses.burstAir);
				const out = Math.min(1, (since + 1) / BURST_OPEN);
				if (out < 1) this.outOfPose(this.before, t, 1 - (1 - out) ** 2);
				const back = (frame - BURST_HELD) / Math.max(1, a.duration - BURST_HELD);
				if (back > 0) lerpPose(t, t, f.grounded ? poses.guard : poses.jumpFall, smooth(Math.min(1, back)));
				break;
			}
			case "pounceMount": {
				// Pinning them, then climbing off into guard.
				const p = a.duration > 0 ? frame / a.duration : 1;
				lerpPose(t, poses.pounceMount, poses.guard, smooth(Math.max(0, (p - 0.6) / 0.4)));
				break;
			}
			case "pounceMiss": {
				const p = a.duration > 0 ? frame / a.duration : 1;
				lerpPose(t, poses.pounceSprawl, poses.guard, smooth(Math.max(0, (p - 0.5) / 0.5)));
				break;
			}
			case "legSmash": {
				// Two hands on the ankle, swinging it like a sledgehammer: lean into each smash.
				const p = smashPath(frame);
				const r = (p.pitch * Math.PI) / 180;
				copyPose(t, poses.smashBase);
				// (Either side of it.)
				t.handL = [ANKLE_HANDS, p.hand.up, p.hand.fwd];
				t.handR = [-ANKLE_HANDS, p.hand.up - 0.04, p.hand.fwd];
				t.lean = 10 + 34 * -Math.sin(r) * (Math.cos(r) < 0 ? 1 : 0.4);
				t.hip[1] = 0.9 - 0.16 * Math.max(0, -Math.cos(r));
				t.headPitch = 25 * -Math.sin(r);
				break;
			}
			case "lift": {
				// Bend to it, then straighten up raising it overhead.
				const p = a.duration > 0 ? frame / a.duration : 1;
				if (f.grounded) this.shoved(f);
				if (a.caught) {
					this.caught(f, sinceCaught(f, frame));
					break;
				}
				if (f.holdingPerson) {
					// A bystander: a hand out to their throat, then up they go.
					if (p < 0.4) lerpPose(t, poses.guard, poses.neckReach, smooth(p / 0.4));
					else lerpPose(t, poses.neckReach, poses.neckHold, smooth((p - 0.4) / 0.6));
					break;
				}
				if (onTheArm(f.holdingKind)) {
					// Right down to it where it lies, both hands to its rim; and up with it onto the arm.
					const { bend } = SHIELD;
					const up = smooth(Math.max(0, (Math.min(1, p) - bend) / (1 - bend)));
					const down = smooth(Math.min(1, p / bend));
					if (up > 0) lerpPose(t, poses.coverLow, poses.coverHeld, up);
					else lerpPose(t, poses.guard, poses.coverLow, down);
					this.onArm(f, down, 1 - up, 1 - ramp((up - 0.6) / 0.4));
					break;
				}
				// Down to it (right down, for something heavy, with their back straight), and up with it.
				const g = liftGone(Math.min(1, p));
				const heavy = bulk(f.holdingKind ?? "crate");
				lerpPose(t, poses.liftLow, poses.liftHeavy, heavy);
				if (g.near > 0) lerpPose(t, t, poses.carryOverhead, g.near);
				else lerpPose(t, poses.guard, t, g.down);
				// (Hands to the near side of it, low down; under that as it comes up; and under the middle of it.)
				const low = mix(mix(LIFT_FROM.light, LIFT_FROM.heavy, heavy), UNDER_IT, g.near);
				this.palms(
					f,
					low,
					mix(LIFT_FROM.ahead, HOLD.ahead, g.over),
					g.round,
					a.lifted ? this.turnedTo(f, a.lifted.way) : 1,
				);
				break;
			}
			case "carry":
				if (onTheArm(f.holdingKind)) {
					this.behindIt(f);
					this.onFoot(f);
					break;
				}
				copyPose(t, f.holdingPerson ? poses.neckHold : poses.carryOverhead);
				this.onFoot(f);
				this.palms(f);
				break;
			case "throwProp": {
				const r = a.release ?? THROW.release[1];
				if (onTheArm(this.lastHeld)) {
					// Round to that side with it, the right hand to the rim; and flung back across them, as flat as it goes.
					const gone = Math.min(1, frame / r);
					const { wind } = SHIELD;
					const back = smooth(Math.min(1, gone / wind));
					const out = Math.max(0, (gone - wind) / (1 - wind));
					if (gone < wind) {
						lerpPose(t, poses.coverHeld, poses.coverUp, smooth(f.shield));
						lerpPose(t, t, poses.discWind, back);
					} else if (gone < 1) lerpPose(t, poses.discWind, poses.discFling, out * out * (2 - out));
					else
						lerpPose(
							t,
							poses.discFling,
							poses.guard,
							ramp((frame - r - THROWN) / Math.max(1, a.duration - r - THROWN)),
						);
					if (f.holding >= 0) this.onArm(f, 1 - ramp(out * 3), 0, back, true);
					else this.letGo(dt);
					break;
				}
				if (PROP_SPECS[this.lastHeld].slung) {
					// Back a little, then over and down in front of them, bent to it; and up again.
					const gone = Math.min(1, frame / r);
					const { wind } = SLING;
					if (gone < wind) lerpPose(t, poses.carryOverhead, poses.throwWind, smooth(gone / wind));
					else if (gone < 1) lerpPose(t, poses.throwWind, poses.swingDown, (gone - wind) / (1 - wind));
					else
						lerpPose(
							t,
							poses.swingDown,
							poses.guard,
							ramp((frame - r - THROWN) / Math.max(1, a.duration - r - THROWN)),
						);
					if (f.holding >= 0) this.palms(f);
					else this.letGo(dt);
					break;
				}
				// Wind back, then heave it at them and follow through.
				const up = Math.max(3, Math.round(r * 0.4));
				const [held, wind, heave, after] = f.holdingPerson
					? [poses.neckHold, poses.neckWind, poses.neckHurl, poses.neckHurl]
					: [poses.carryOverhead, poses.throwWind, poses.throwPush, poses.throwHeave];
				// (Something light is gone in three frames of it: eased, half of the heave came in the middle one.)
				const through = (frame - r + up) / up;
				if (frame < r - up) lerpPose(t, held, wind, smooth(frame / (r - up)));
				else if (frame < r) lerpPose(t, wind, heave, up > 3 ? smooth(through) : through);
				// (Let go of at the top of it; it's then that they come down after it.)
				else if (frame < r + THROWN && heave !== after) lerpPose(t, heave, after, ramp((frame - r) / THROWN));
				else lerpPose(t, after, poses.guard, ramp((frame - r - THROWN) / Math.max(1, a.duration - r - THROWN)));
				if (f.holding >= 0) this.palms(f);
				else this.letGo(dt);
				break;
			}
			case "swing":
				this.swing(f, frame, dt);
				break;
			case "punt": {
				// The leg drawn back as they step up to it, swung through it, and up after it.
				const out = frame - PUNT.at;
				if (out < -PUNT_SWING) lerpPose(t, poses.guard, poses.puntBack, smooth(frame / (PUNT.at - PUNT_SWING)));
				else if (out < 0) lerpPose(t, poses.puntBack, poses.puntHit, (out + PUNT_SWING) / PUNT_SWING);
				else if (out < PUNT_UP) lerpPose(t, poses.puntHit, poses.puntThrough, smooth(out / PUNT_UP));
				else
					lerpPose(
						t,
						poses.puntThrough,
						poses.guard,
						ramp((out - PUNT_UP) / Math.max(1, a.duration - PUNT.at - PUNT_UP)),
					);
				// (On it as it's kicked: the toes, so the ankle's a little short of it.)
				const on = f.hitStop > 0 ? 1 : out <= 0 ? ramp((out + PUNT_SWING) / PUNT_SWING) : 1 - ramp(out / 2);
				if (a.strikeAt && on > 0) {
					const [rx, ry, rz] = this.toRig(f, a.strikeAt);
					const k = Math.max(0, 1 - PUNT_TOES / (Math.hypot(rx, rz) || 1));
					this.placeEnd("footR", rx * k, ry, rz * k, on);
					this.reaching = Math.max(this.reaching, on);
				}
				break;
			}
			case "stomp":
				copyPose(t, a.plunging ? poses.stompDive : poses.stompHang);
				if (!a.plunging) {
					// Gathering: curl tighter and shake as the hold builds.
					const level = Math.min(1, (a.stompHold ?? 0) / STOMP.holdMax);
					t.lean -= 8 * level;
					t.footL[1] += 0.12 * level;
					t.footR[1] += 0.12 * level;
					t.hip[0] += 0.015 * level * Math.sin(this.time * 77);
				}
				break;
			case "stompLand": {
				// Hold the landing, then rise back into guard.
				const p = a.duration > 0 ? frame / a.duration : 1;
				lerpPose(t, poses.stompImpact, poses.guard, smooth(Math.max(0, (p - 0.55) / 0.45)));
				break;
			}
			case "grab":
				this.keyed(GRAB_ANIMS.reach, frame);
				break;
			case "airGrab":
				this.keyed(GRAB_ANIMS.airReach, frame);
				break;
			case "plummet":
				this.keyed(GRAB_ANIMS.plummet, frame);
				// Hands on the one caught (where the simulation says they took hold), letting go as they're driven down.
				if (a.strikeAt) {
					const [rx, ry, rz] = this.toRig(f, a.strikeAt);
					const w = 1 - smooth(Math.min(1, frame / PLUMMET_LET_GO));
					this.placeEnd("handL", rx + PLUMMET_HANDS, ry, rz, w);
					this.placeEnd("handR", rx - PLUMMET_HANDS, ry, rz, w);
				}
				// (Down before it's over: crouched from the landing.)
				if (f.grounded) copyPose(t, poses.land);
				break;
			case "hold": {
				// Wrestling for control.
				copyPose(t, poses.grabHold);
				const w = this.time * 9;
				t.side += 4 * Math.sin(w);
				t.twist += 5 * Math.sin(w * 0.7);
				if (f.grounded) this.shoved(f);
				break;
			}
			case "throw":
			case "takedown":
			case "headbutt":
			case "knees":
			case "vice":
			case "farewell":
				this.keyed(GRAB_ANIMS.finish[a.kind], frame);
				break;
			case "drive": {
				// Planted, turning and dropping low into them; then running them along bent over, a shoulder
				// in their middle; let go, coming up out of it and running on.
				if (frame < DRIVE.windup) {
					lerpPose(t, poses.grabHold, poses.driveLoad, smooth(Math.min(1, (frame + 1) / DRIVE.windup)));
					if (f.grounded) this.shoved(f);
					break;
				}
				copyPose(t, poses.driveRun);
				if (a.hits > 0) {
					const from = a.duration - DRIVE.follow;
					lerpPose(t, t, poses.guard, smooth(Math.min(1, Math.max(0, (frame - from) / DRIVE_RISE))));
				}
				// (By how far they went this tick: stopped by a wall, the legs stop too.)
				this.onFoot(f, 1, (f.pos.x - f.prevPos.x) / DT, (f.pos.z - f.prevPos.z) / DT);
				break;
			}
			case "superHurl": {
				// Swinging them round at arm's length, leaning back against the pull; then the arms follow them out.
				const swing = smooth(Math.min(1, frame / SUPER_HURL.release));
				const after = smooth(Math.max(0, Math.min(1, (frame - SUPER_HURL.release) / 18)));
				copyPose(t, poses.grabHold);
				t.lean -= 20 * swing * (1 - after);
				t.hip[1] -= 0.08 * swing * (1 - after);
				t.handL[2] += 0.16 * swing;
				t.handR[2] += 0.16 * swing;
				if (after > 0) lerpPose(t, t, poses.guard, after);
				if (f.grounded) this.shoved(f);
				break;
			}
			case "held":
				if (a.finish === "throw") {
					// Limbs from the key poses; the body's turn and height from the throw's path.
					const k = frame - (a.finishFrom ?? 0);
					this.keyed(GRAB_ANIMS.held.throw, k);
					const p = throwArc(k);
					t.bodyPitch = p.pitch;
					t.lift = p.up - t.hip[1];
				} else if (a.finish === "legSmash") {
					// Hanging from the ankle in the swing: legs straight up to the grip, arms trailing.
					const p = smashPath(frame - (a.finishFrom ?? 0));
					copyPose(t, poses.dangled);
					t.bodyPitch = p.pitch;
					t.lift = p.pelvis.up - t.hip[1];
				} else if (a.finish === "superHurl") {
					// Swung round by the chest: the legs fly out behind as the swing whips up.
					const out = smooth(Math.min(1, (frame - (a.finishFrom ?? 0)) / (SUPER_HURL.release * 0.7)));
					copyPose(t, poses.held);
					t.lean -= 14 * out;
					t.headPitch -= 10 * out;
					t.footL[1] += 0.42 * out;
					t.footL[2] -= 0.55 * out;
					t.footR[1] += 0.5 * out;
					t.footR[2] -= 0.42 * out;
					t.handL[1] += 0.12 * Math.sin(this.time * 13) * out;
					t.handR[1] += 0.12 * Math.sin(this.time * 13 + 2) * out;
				} else if (a.finish === "drive") {
					// Swung round in front, then driven backward, folded over the driver, feet scrambling to keep up.
					const k = frame - (a.finishFrom ?? 0);
					lerpPose(t, poses.held, poses.driven, smooth(Math.min(1, k / DRIVE.windup)));
					// (Carried along by the driver, not by a speed of their own: by how far they went this tick.)
					this.onFoot(f, SCRAMBLE, (f.pos.x - f.prevPos.x) / DT, (f.pos.z - f.prevPos.z) / DT);
				} else if (a.finish) this.keyed(GRAB_ANIMS.held[a.finish], frame - (a.finishFrom ?? 0));
				else {
					// Struggling against the grip.
					copyPose(t, poses.held);
					const w = this.time * 11;
					t.side -= 6 * Math.sin(w);
					t.twist += 8 * Math.sin(w * 0.8);
					t.headYaw += 14 * Math.sin(w * 0.6);
				}
				break;
			case "guard":
				if (f.holding >= 0 && onTheArm(f.holdingKind)) this.behindIt(f);
				else copyPose(t, a.connected ? poses.parrySweep : poses.block);
				this.onFoot(f);
				break;
			case "blockstun": {
				if (f.holding >= 0 && onTheArm(f.holdingKind)) {
					// (What it stopped goes into the cover, and through that into their shoulder.)
					this.behindIt(f);
					this.shoved(f);
					break;
				}
				if (a.hauled !== undefined && f.hitStop === 0) {
					// (On the end of a scarf: over the ground on their heels.)
					lerpPose(t, poses.block, poses.dugIn, smooth(Math.min(1, (frame + 1) / LASHED.drags)));
					break;
				}
				if (!a.thrownOff) {
					copyPose(t, poses.block);
					this.shoved(f);
					break;
				}
				// Thrown back by someone breaking out: along with them (they go in the same few frames), and then catching
				// their feet as they stop.
				const since = f.hitStop > 0 ? BURST.freeze - f.hitStop : BURST.freeze + frame;
				copyPose(t, poses.thrownOff);
				const out = Math.min(1, (since + 1) / BURST_OPEN);
				if (out < 1) this.outOfPose(this.before, t, 1 - (1 - out) ** 2);
				const back = (frame - BURST_HELD) / Math.max(1, a.duration - BURST_HELD);
				if (back > 0) lerpPose(t, t, poses.guard, smooth(Math.min(1, back)));
				break;
			}
			case "parryWhiff":
				copyPose(t, poses.parryWhiff);
				this.shoved(f);
				break;
			case "hitstun":
				// (Standing as they stand; what the blow does to that is laid over it: see `rocked`.)
				copyPose(t, poses.guard);
				if (a.hauled !== undefined && f.hitStop === 0) {
					// On the end of a scarf (see LASH): in by the middle, with the rest of them after it.
					lerpPose(t, t, poses.hauled, smooth(Math.min(1, (frame + 1) / LASHED.drags)));
					break;
				}
				if (a.thrownOff && f.hitStop === 0) {
					// Run into by a tear, once it lets go of them: driven back over their heels, then swaying where they
					// stand till they've got hold of themselves.
					const p = a.duration > 0 ? Math.min(1, frame / a.duration) : 1;
					lerpPose(t, poses.thrownOff, poses.stunned, smooth(Math.max(0, Math.min(1, (p - 0.35) / 0.3))));
					const sway = Math.sin(Math.PI * p);
					t.side += 8 * sway * Math.sin(frame * 0.19);
					t.headYaw += 12 * sway * Math.cos(frame * 0.19);
					lerpPose(t, t, poses.guard, smooth(Math.max(0, (p - 0.78) / 0.22)));
					break;
				}
				this.comeAway(t);
				// (A leg that's been kicked goes where the kick sends it.)
				if (!f.lastHit || zoneOf(f.lastHit.height / bodyScale(f.def)) !== "leg") this.shoved(f);
				break;
			case "stunned": {
				// Dazed: sway in slow circles with the head lolling.
				copyPose(t, poses.stunned);
				this.shoved(f);
				const w = this.time * 3.2;
				t.side += 11 * Math.sin(w);
				t.lean += 7 * Math.cos(w);
				t.headPitch += 12 * Math.sin(w * 2);
				t.headYaw += 18 * Math.cos(w);
				t.hip[0] += 0.04 * Math.sin(w);
				if (a.shocked && frame < SHOCK.crawls) {
					// Live cable, through them: stiff with it and shaking, and only then dazed.
					const k = 1 - smooth(Math.max(0, (frame / SHOCK.crawls - 0.55) / 0.45));
					lerpPose(t, t, poses.shocked, k);
					const shake = (often: number, by: number) => by * k * Math.sin(this.time * often);
					t.hip[0] += shake(97, 0.011);
					t.handL[1] += shake(83, 0.02);
					t.handR[1] += shake(89, 0.02);
					t.handL[2] += shake(71, 0.016);
					t.handR[2] -= shake(77, 0.016);
					t.headYaw += shake(101, 5);
				}
				break;
			}
			case "launched": {
				if (a.wall && !(a.offWall && f.hitStop === 0)) {
					this.onWall(f, a.wall, dt);
					break;
				}
				if (this.wall) {
					// Off it again: from however they were against it.
					this.wall = null;
					this.offFor = 0;
					copyPose(this.before, this.out);
					this.flightFrom = this.out.bodyPitch;
				}
				if (a.spinTo !== undefined) {
					this.thrown(f, frame);
					break;
				}
				if (this.struckStill(f)) {
					// Frozen on the blow that sends them: rocked by it where they stood, so it's seen to land.
					copyPose(t, poses.guard);
					this.comeAway(t);
					break;
				}
				// Tip over backward through the flight, timed to land flat as they touch down; arms flailing.
				copyPose(t, poses.launched);
				// Hurled at the far wall: laid out flat on their back within a few frames, and held so the whole way.
				// (And after the wall stops them: `rocketProps` stays set, so the fall carries on from there.)
				const hurled = a.rocketProps !== undefined;
				const laid = smooth(Math.min(1, frame / 8));
				const q = hurled ? laid : this.flightDone(f, frame);
				const from = Math.max(-82, Math.min(0, this.flightFrom));
				t.bodyPitch = from + (-82 - from) * q;
				// Over the last half of the flight the hips come down to lying height, meeting the floor flat.
				// (Bouncing off the floor after a hard knock, they stay lying flat the whole way.)
				const settle = a.bounced ? 1 : hurled ? laid : smooth(Math.max(0, (q - 0.5) / 0.5));
				t.lift = (poses.down.hip[1] + poses.down.lift - t.hip[1]) * settle;
				if (!hurled && dt > 0) {
					// (No faster than a body tips over, however suddenly the floor comes: the landing settles the rest.)
					const n = dt * 60;
					t.bodyPitch = Math.max(this.out.bodyPitch - FLIGHT_TURN * n, t.bodyPitch);
					t.lift = Math.max(this.out.lift - FLIGHT_DROP * n, t.lift);
				}
				t.handL[1] += 0.14 * Math.sin(this.time * 9);
				t.handR[1] += 0.14 * Math.sin(this.time * 9 + 2);
				t.footL[1] += 0.1 * Math.sin(this.time * 7 + 1);
				if (a.offWall) {
					// Thrown forward off a wall, chest first, and out of how they were against it; over onto their back from there.
					t.bodyPitch += OFF_WALL.arch * Math.sin(Math.PI * Math.min(1, q / OFF_WALL.over));
					this.offFor += dt * 60;
					this.outOfPose(this.before, t, smooth(Math.min(1, this.offFor / OFF_WALL.eases)));
				} else if (!hurled) this.comeAway(t);
				break;
			}
			case "knockdown": {
				copyPose(t, poses.down);
				if (this.wall) {
					this.offWall(f, this.wall, dt);
					break;
				}
				// Hitting the floor: the body bounces once, then settles.
				const k = Math.min(1, frame / 14);
				const bounce = Math.sin(Math.PI * k) * (1 - k);
				t.lift += 0.16 * bounce;
				t.bodyPitch += 8 * bounce;
				t.headPitch -= 20 * bounce;
				// (By the clock, not the action's frames: they're still through the freeze of the landing.)
				this.landFor += dt * 60;
				if (this.landFrom && this.landFor < this.landEase) {
					const [pitch, lift] = this.landFrom;
					const e = smooth(this.landFor / this.landEase);
					t.bodyPitch = pitch + (t.bodyPitch - pitch) * e;
					t.lift = lift + (t.lift - lift) * e;
				}
				break;
			}
			case "getup": {
				const p = a.duration > 0 ? frame / a.duration : 1;
				const stages = a.spring ? this.own.spring : this.own.climb;
				let i = 1;
				while (i < stages.length - 1 && p > (stages[i] as Stages[number])[0]) i++;
				const [p0, a0] = stages[i - 1] as Stages[number];
				const [p1, a1] = stages[i] as Stages[number];
				lerpPose(t, a0, a1, smooth(Math.min(1, Math.max(0, (p - p0) / (p1 - p0)))));
				break;
			}
			case "recover": {
				// Knocked flying, and turning it over: on round backward the way they were tipping, curled up tight,
				// then opening out with the feet reaching for the ground.
				const p = a.duration > 0 ? Math.min(1, frame / a.duration) : 1;
				const from = this.flightFrom > 0 ? this.flightFrom - 360 : this.flightFrom;
				lerpPose(t, poses.launched, poses.flipTuck, smooth(Math.min(1, p / 0.25)));
				lerpPose(t, t, poses.jumpFall, smooth(Math.max(0, Math.min(1, (p - 0.6) / 0.4))));
				t.bodyPitch = from + (-360 - from) * smooth(p);
				t.lift = this.liftFrom * (1 - smooth(Math.min(1, p / 0.5)));
				break;
			}
			case "roll": {
				// Down from a flight, and over backward along the ground curled up, as a ball; the feet come under
				// them still sliding, low and wide with a hand down; and up into guard.
				// (From however they came down: still flailing, or off the foot of a wall. The tick it starts, they're
				// still as they landed.)
				const n = Math.max(0, frame - 1);
				const p = a.duration > 1 ? Math.min(1, n / (a.duration - 1)) : 1;
				const from = this.flightFrom > 0 ? this.flightFrom - 360 : this.flightFrom;
				const k = smooth(Math.min(1, n / ROLL_CATCH));
				if (from > ROLL_FROM) {
					// Hardly off their feet: no going over, just the skid.
					copyPose(t, poses.skid);
					if (p > ROLL_STAND) lerpPose(t, t, poses.guard, smooth((p - ROLL_STAND) / (1 - ROLL_STAND)));
					this.outOfPose(this.before, t, k);
					t.bodyPitch = from * (1 - k);
					break;
				}
				const pitch = from + (-360 - from) * smooth(Math.min(1, p / ROLL_OVER));
				lerpPose(t, poses.down, poses.flipTuck, smooth(Math.min(1, p / 0.28)));
				this.outOfPose(this.before, t, k);
				t.bodyPitch = pitch;
				// (Down onto the ground no faster than a body drops.)
				const high = this.before.hip[1] + this.liftFrom;
				const most = ROLL_DROP * n;
				t.lift = high + Math.max(-most, Math.min(most, rollHips(pitch) - high)) - t.hip[1];
				const feet = smooth(Math.max(0, Math.min(1, (p - ROLL_OVER * 0.66) / (ROLL_OVER * 0.5))));
				lerpPose(t, t, poses.skid, feet);
				// (The hand flung out behind them goes round by the outside: straight there is through their own shoulder.)
				t.handL[0] += ROLL_ROUND * Math.sin(Math.PI * feet);
				t.bodyPitch = pitch + (-360 - pitch) * feet;
				// (Right way up again: a whole turn is none.)
				if (feet >= 1) t.bodyPitch = 0;
				if (p > ROLL_STAND) lerpPose(t, t, poses.guard, smooth((p - ROLL_STAND) / (1 - ROLL_STAND)));
				break;
			}
			case "duck": {
				// Straight down under it, and up again at the end.
				const p = a.duration > 0 ? Math.min(1, frame / a.duration) : 1;
				lerpPose(t, poses.duck, poses.guard, smooth(Math.max(0, (p - 0.72) / 0.28)));
				if (f.grounded) this.shoved(f);
				break;
			}
			case "deflected": {
				// The arm or leg it struck with knocked aside, the body turned after it; then gathering itself.
				const p = a.duration > 0 ? Math.min(1, frame / a.duration) : 1;
				const limb = a.move ? strikingLimb(a.move) : "fistL";
				const leg = limb.startsWith("foot") || limb.startsWith("knee");
				const aside = this.own.aside[`${leg ? "leg" : "arm"}${limb.endsWith("R") ? "R" : "L"}`];
				lerpPose(t, aside, poses.guard, smooth(Math.max(0, (p - 0.5) / 0.5)));
				if (f.grounded) this.shoved(f);
				break;
			}
			case "dash": {
				// Flat out along the ground. A long one goes from foot to foot, changing over as each bound starts.
				const bound = Math.floor(frame / DASH_BOUND);
				const { dashOther } = this.own;
				const [from, to] = bound % 2 === 0 ? [dashOther, poses.dash] : [poses.dash, dashOther];
				const k = bound === 0 ? frame / 6 : (frame / DASH_BOUND - bound) * 1.3;
				if (bound === 0) copyPose(t, to);
				else lerpPose(t, from, to, smooth(Math.min(1, k)));
				// (The arms swing down past the hips on their way, not through the shoulders.)
				const down = 0.32 * Math.sin(Math.PI * Math.min(1, k));
				if (bound > 0) t.handL[1] -= down;
				t.handR[1] -= down;
				this.footing = { how: "skim" };
				break;
			}
			case "dodge": {
				const { fwd, left } = this.local(f, a.dirX ?? 0, a.dirZ ?? 0);
				// (Come up against the other one, both at it at once: shoulder to shoulder, not bent in over each other.)
				dodgePose(t, this.own, frame, fwd, left, this.upAgainst(f, a.dirX ?? 0, a.dirZ ?? 0));
				if (f.grounded) {
					this.footing = { how: "leap", left, fwd, more: dodgeToGo(frame) / bodyScale(f.def), since: frame * DT };
				}
				break;
			}
			case "landing": {
				// A hard landing: sink deep, then rise back up into guard over the recovery.
				copyPose(t, poses.land);
				const p = a.duration > 0 ? Math.min(1, frame / a.duration) : 1;
				const deep = (a.impact ?? 0.5) * (1 - smooth(p));
				t.hip[1] -= 0.18 * deep;
				t.lean += 12 * deep;
				t.handL[0] += 0.2 * deep;
				t.handR[0] -= 0.2 * deep;
				t.handL[1] -= 0.3 * deep;
				t.handR[1] -= 0.3 * deep;
				// Down in the middle of a strike (laid out in a swoop, a leg out in a kick, lifted by an
				// elbow driven up): from however the body was, over the first frames.
				this.landFor += dt * 60;
				if (this.struckDown && this.landFor < LAND_SWING) {
					lerpPose(t, this.out, copyPose(this.scratch, t), smooth(this.landFor / LAND_SWING));
				} else if (f.grounded) this.shoved(f);
				break;
			}
			case "ko":
				copyPose(t, poses.ko);
				break;
		}
	}

	/** How far up against the other fighter they are, going that way: 0 with room to spare, 1 with their chests together. */
	private upAgainst(f: Readonly<FighterState>, dirX: number, dirZ: number): number {
		const { foe } = this;
		if (!foe || Math.abs(foe.y - f.pos.y) > 1) return 0;
		const x = foe.x - this.root.x;
		const z = foe.z - this.root.z;
		const d = Math.hypot(x, z) || 1;
		const ahead = Math.max(0, (x * dirX + z * dirZ) / d);
		const touching = f.def.radius + foe.state.def.radius;
		return ahead * Math.min(1, Math.max(0, (touching + AGAINST - d) / AGAINST));
	}

	/**
	 * A thunderclap off the ground, aimed so far down (radians). Hanging there with his arms flung wide and a knee up,
	 * bent back further as it's held, and tipped over them the more the steeper it is; then his hands whipped together,
	 * out in front of him or down past his knees; and what leaves them throws him open, and up.
	 */
	private clapAloft(f: Readonly<FighterState>, frame: number, down: number): void {
		const { poses } = this.own;
		const t = this.target;
		const a = f.action;
		const steep = Math.min(1, down / (CLAP.air.steep * DEG));
		const level = Math.min(1, (a.charge ?? 0) / CLAP.air.holds);
		const meet = lerpPose(this.scratch, poses.clapAirLevel, poses.clapAirDown, steep);
		const into = frame - CLAP.startup;
		if (a.power === undefined || into < CLAP.swing) {
			lerpPose(t, poses.clapAirWide, poses.clapAirCoil, smooth(level));
			t.lean += ALOFT.tips * steep;
			if (a.power === undefined) {
				lerpPose(t, poses.jump, t, smooth(Math.min(1, (frame + 1) / CLAP.startup)));
				t.hip[0] += 0.012 * level * Math.sin(this.time * 83);
				t.side += 2 * level * Math.sin(this.time * 61);
			} else lerpPose(t, t, meet, Math.min(1, (into + 1) / CLAP.swing) ** 2);
			this.goingOver(a.power === undefined ? 1 - smooth(Math.min(1, frame / CLAP.startup)) : 0);
			return;
		}
		// (Open, he's as he'd be in any jump, by the time he's over it.)
		const since = into - CLAP.swing;
		const open = ramp((since + 1 - ALOFT.stays) / ALOFT.opens);
		if (open < 1) {
			lerpPose(t, meet, poses.clapAirOpen, open);
			return;
		}
		const over = Math.max(1, a.duration - CLAP.startup - CLAP.swing - ALOFT.stays - ALOFT.opens);
		this.airborne(f);
		lerpPose(t, poses.clapAirOpen, t, ramp((since + 1 - ALOFT.stays - ALOFT.opens) / over));
	}

	/** In the air on a jump or fall: stretched on the way up, tucked at the top, reaching down on the way down. */
	private airborne(f: Readonly<FighterState>): void {
		const { poses } = this.own;
		const t = this.target;
		if (f.wallRun) {
			// Up a wall: a quick scramble, hand over hand.
			const swing = 0.5 + 0.5 * Math.sin(this.time * 15);
			lerpPose(t, poses.wallRunA, poses.wallRunB, smooth(swing));
			return;
		}
		if (f.gliding) {
			copyPose(t, poses.glide);
			// Banking into a turn, and a little give in the arms.
			const speed = Math.hypot(f.vel.x, f.vel.z);
			if (speed > 0.5) t.side += 10 * this.local(f, f.vel.x / speed, f.vel.z / speed).left;
			t.handL[1] += 0.04 * Math.sin(this.time * 7);
			t.handR[1] -= 0.04 * Math.sin(this.time * 7);
			return;
		}
		// Vertical speed against that of a middling jump's take-off.
		const up = f.vel.y / 14;
		if (up > 0.2) lerpPose(t, poses.jump, poses.jumpRise, smooth(Math.min(1, (up - 0.2) / 0.6)));
		else if (up < -0.2) lerpPose(t, poses.jump, poses.jumpFall, smooth(Math.min(1, (-up - 0.2) / 0.6)));
		else copyPose(t, poses.jump);
		// Lean into any drift.
		const speed = Math.hypot(f.vel.x, f.vel.z);
		if (speed > 0.5) {
			const { fwd, left } = this.local(f, f.vel.x / speed, f.vel.z / speed);
			const w = Math.min(1, speed / f.def.runSpeed);
			leanTo(t, 12 * w * fwd, 8 * w * left);
		}
		this.goingOver(1);
	}

	/** Going over in the air (see AIR_JUMP): turned as far as there still is to go, and so much of the curling up for it. */
	private goingOver(curled: number): void {
		if (this.hopLeft <= 0) return;
		const t = this.target;
		const open = smooth(Math.max(0, Math.min(1, (this.hopFor - HOP.open) / (HOP.frames - HOP.open))));
		lerpPose(t, t, this.own.poses.flipTuck, smooth(Math.min(1, this.hopFor / HOP.curl)) * (1 - open) * curled);
		t.bodyPitch -= this.hopWay * this.hopLeft;
	}

	/** Off the ground again from where they were (see AIR_JUMP): how much of the turn that takes them over is still to go. */
	private hopOver(f: Readonly<FighterState>, dt: number): void {
		if (f.airJumps > this.hops) {
			const speed = Math.hypot(f.vel.x, f.vel.z);
			const fwd = speed > 1 ? this.local(f, f.vel.x / speed, f.vel.z / speed).fwd : 1;
			this.hopWay = fwd < HOP.back ? -1 : 1;
			this.hopLeft = 360;
			this.hopFor = 0;
		}
		this.hops = f.airJumps;
		if (this.hopLeft <= 0 || f.hitStop > 0) return;
		const { kind, move, frame, aloft } = f.action;
		const by = dt * 60;
		this.hopFor += by;
		if (f.grounded || (kind !== "free" && kind !== "attack" && aloft === undefined)) this.hopLeft = 0;
		else if (kind === "attack") {
			this.hopLeft *= 1 - Math.min(1, by / Math.max(1, MOVES[move as MoveId].startup - 1 - frame));
		} else {
			// (A thunderclap takes so long to come that it needn't be hurried, or hardly, and not all at once: it's over
			// as his hands meet.)
			const due = GATHER.startup + CLAP.swing - frame;
			const hurry = Math.max(0, (HOP.frames - this.hopFor) / Math.max(1, due) - 1) * Math.min(1, frame / 4);
			if (aloft !== undefined) this.hopFor += by * hurry;
			this.hopLeft = 360 * (1 - smooth(Math.min(1, this.hopFor / HOP.frames)));
		}
	}

	/** How far through a ballistic flight the fighter is (0 at the start, 1 touching the floor at y = 0). */
	private flightDone(f: Readonly<FighterState>, frame: number): number {
		const flown = frame / 60;
		const g = f.def.gravity;
		const y = Math.max(0, f.pos.y);
		const left = (f.vel.y + Math.sqrt(Math.max(0, f.vel.y * f.vel.y + 2 * g * y))) / g;
		return Math.min(1, flown / Math.max(1e-3, flown + left));
	}

	/**
	 * Touching down bends the knees in proportion to the speed of the fall,
	 * then they spring back up. (Hard landings also get a recovery in the
	 * simulation, shown by the landing pose.)
	 */
	private absorbLanding(f: Readonly<FighterState>, dt: number): void {
		if (!f.grounded) {
			this.airVy = f.vel.y;
			this.wasAirborne = true;
		} else if (this.wasAirborne) {
			this.wasAirborne = false;
			this.squash = Math.max(this.squash, Math.min(1, Math.max(0, (-this.airVy - 3) / 18)));
		}
		if (this.squash < 0.01) return;
		const k = f.action.kind;
		if (k === "free" || k === "guard" || k === "attack") {
			const s = this.squash * this.own.motion.sinks;
			const t = this.target;
			t.hip[1] -= 0.3 * s;
			leanTo(t, 16 * s, 0);
			t.headPitch += 8 * s;
			t.footL[0] += 0.06 * s;
			t.footR[0] -= 0.06 * s;
			t.handL[1] -= 0.25 * s;
			t.handR[1] -= 0.25 * s;
		}
		this.squash *= Math.exp(-6 * this.own.motion.springs * dt);
	}

	/**
	 * Flying from a hip throw: keep turning at the speed the throw gave them
	 * and come down so they land flat on their back exactly as they touch
	 * the floor (when the knockdown pose takes over).
	 */
	private thrown(f: Readonly<FighterState>, frame: number): void {
		const { poses } = this.own;
		const t = this.target;
		const a = f.action;
		const from = a.spinFrom ?? 0;
		const to = a.spinTo ?? -90;
		const plummet = a.landKind === "plummet";
		if (plummet && caughtStill(f)) {
			// Caught: turned over in the grip through the freeze, to the tilt they're driven down at.
			copyPose(t, poses.heldOver);
			const k = smooth(Math.min(1, (1.4 * (PLUMMET.catchStop - f.hitStop + 1)) / PLUMMET.catchStop));
			t.bodyPitch = this.flightFrom + (from - this.flightFrom) * k;
			return;
		}
		// Time already flown, and time left until the floor (ballistic, floor at y = 0).
		const flown = frame / 60;
		const g = f.def.gravity;
		const y = Math.max(0, f.pos.y);
		const left = (f.vel.y + Math.sqrt(f.vel.y * f.vel.y + 2 * g * y)) / g;
		let q = Math.min(1, flown / Math.max(1e-3, flown + left));
		// Driven down, the floor may well be nearer than y = 0 (a roof, a floor upstairs): laid out soon
		// whatever, so they meet it on their back.
		if (plummet) q = Math.max(q, smooth(Math.min(1, frame / PLUMMET_TUMBLE)));
		lerpPose(t, poses.heldOver, poses.thrownFlight, smooth(Math.min(1, q * 1.6)));
		t.bodyPitch = from + (to - from) * q;
		// Pelvis from throw height down to lying height (the down pose's).
		t.lift = (poses.down.hip[1] + poses.down.lift - t.hip[1]) * q;
	}

	/**
	 * A body laid out along a dive (see `ALONG_DIVE`): tilted to the line it flies (the dive's, once
	 * it's aimed; before that, the way they're going; after it hits, the line it came in on), turning
	 * about the part that leads, so that stays where the pose puts it. As much as the pose is laid out:
	 * none of it upright.
	 */
	private alongDive(f: Readonly<FighterState>, lead: keyof Joints, made: number): void {
		const t = this.target;
		const a = f.action;
		if (!a.connected) {
			const v = a.diveVel ?? f.vel;
			const level = Math.hypot(v.x, v.z);
			if (level + Math.abs(v.y) > 1) this.diveBelow = Math.atan2(-v.y, level) / DEG;
		}
		const k = Math.max(0, Math.min(1, t.bodyPitch / made));
		const want = Math.max(ALONG_DIVE_TILT[0], Math.min(ALONG_DIVE_TILT[1], 90 + this.diveBelow));
		const turn = (want - made) * k;
		if (Math.abs(turn) < 0.5) return;
		const bulk = f.def.look.bulk;
		this.probe.settled = false;
		const was = solveSkeleton(t, bulk, this.probe)[lead] as { x: number; y: number; z: number };
		const wx = was.x;
		const wy = was.y;
		const wz = was.z;
		t.bodyPitch += turn;
		this.probe.settled = false;
		const now = solveSkeleton(t, bulk, this.probe)[lead] as { x: number; y: number; z: number };
		// (The hands and feet are placed from the hips: moved with them, they keep their places on the body.)
		for (const key of LIMITED) {
			const v = t[key];
			v[0] += wx - now.x;
			v[1] += wy - now.y;
			v[2] += wz - now.z;
		}
	}

	/**
	 * Swinging what's in their hands (see SWINGS): they go round with it, or right down after it, and their hands are on
	 * it wherever it is until it's out of them.
	 */
	private swing(f: Readonly<FighterState>, frame: number, dt: number): void {
		const { poses } = this.own;
		const t = this.target;
		const a = f.action;
		const kind = a.swung;
		if (!kind) {
			copyPose(t, poses.guard);
			return;
		}
		// (What they hold is drawn on its way to where this tick has it. Held on a blow, it gets there and stays.)
		const frozen = f.hitStop > 0;
		const to = Math.max(0, frame - (a.behind ?? 0) - (frozen ? 0 : 1));
		this.swungTo = frozen ? Math.min(to, this.swungTo + dt / DT) : to;
		const size = bodyScale(f.def);
		const at = swingPlace(kind, this.swungTo, size, this.swungAt, a.checked);
		const gone = swingGone(kind, this.swungTo, a.checked, this.swungGone);
		if (swingOf(kind)?.how === "round") {
			lerpPose(t, poses.carryOverhead, poses.swingHold, at.into);
			// Hips and shoulders round with it, and their weight from the back foot to the front.
			const turn = at.turn / DEG;
			t.pelvisYaw += turn * SWUNG_BODY.hips;
			t.twist += turn * SWUNG_BODY.shoulders;
			const across = (smooth(gone.strike) * 2 - 1) * at.into;
			t.hip[0] += SWUNG_BODY.weight * across;
			t.hip[2] += SWUNG_BODY.weight * across;
			t.lean += (isPost(kind) ? SWUNG_BODY.lean : SWUNG_BODY.back) * smooth(gone.strike) * at.into;
		} else {
			lerpPose(t, poses.carryOverhead, poses.throwWind, smooth(gone.wind));
			if (gone.strike > 0) lerpPose(t, t, poses.swingDown, smooth(gone.strike));
			if (gone.over > 0) lerpPose(t, t, poses.guard, ramp((gone.over - SWUNG_BODY.down) / (1 - SWUNG_BODY.down)));
		}
		if (f.holding >= 0 || frozen) this.holdOn = 1;
		else this.letGo(dt);
		if (this.holdOn <= 0) return;
		const { gripL, gripR } = this;
		grips(kind, at, gone, size, this.thick(f), gripL, gripR);
		// (Drawn, a body stands a hair lower than the simulation has it; and what it holds may be on the other side of a kerb.)
		const up = SKIN + (this.at?.held ?? 0) - (this.at?.down ?? 0);
		for (const [grip, hand, palm, post] of [
			[gripL, t.handL, t.palmL, t.postL],
			[gripR, t.handR, t.palmR, t.postR],
		] as const) {
			grip.at[1] += up;
			for (const i of [0, 1, 2] as const) {
				grip.at[i] /= size;
				hand[i] = mix(hand[i], grip.at[i], this.holdOn);
				palm[i] = mix(palm[i], grip.palm[i], this.holdOn);
				post[i] = mix(post[i], grip.post[i], this.holdOn);
			}
		}
		this.openOn(kind);
	}

	/** How far the middle of a hand is from what it's on (m): an open palm's as far as a fist's front would be (see hands.ts). */
	private thick(f: Readonly<FighterState>): number {
		return (this.flesh === "skin" ? FIST * f.def.look.bulk : HOLD.fist) * bodyScale(f.def);
	}

	/** Their hands as they are on what they hold: round a post, and flat under anything else. */
	private openOn(kind: PropKind): void {
		const t = this.target;
		const open = isPost(kind) ? 1 : 2;
		t.openL = mix(t.openL, open, this.holdOn);
		t.openR = mix(t.openR, open, this.holdOn);
	}

	/**
	 * Something thrown at them, caught (see CATCH): both hands on the sides of it where it was met, and up over their
	 * head with it, as the simulation takes it there. (Somebody thrown at them is taken by the neck.)
	 */
	private caught(f: Readonly<FighterState>, since: number): void {
		const { poses } = this.own;
		const t = this.target;
		const { up, back } = caughtGone(since);
		if (f.holdingPerson) lerpPose(t, poses.neckReach, poses.neckHold, smooth(up));
		else if (onTheArm(f.holdingKind)) {
			// (By the rim of it, both hands, and round onto the arm.)
			const k = smooth(Math.min(1, since / (CATCH.freeze + CATCH.take)));
			lerpPose(t, poses.catchIt, poses.coverHeld, k);
			this.onArm(f, 1, 1 - k, 1 - ramp((k - 0.5) / 0.5));
		} else {
			lerpPose(t, poses.catchIt, poses.carryOverhead, up);
			// (To the sides of it, low down, or from under it if it's up at their head; and then under it.)
			const { y } = this.heldNow(f);
			const low = Math.min(UNDER_IT, this.toRig(f, { x: 0, y, z: 0 })[1] - 0.1);
			this.palms(f, mix(low, UNDER_IT, up), mix(LIFT_FROM.ahead, HOLD.ahead, back), up, 1, CAUGHT_WIDE * (1 - up));
		}
		// (There to meet it: up from their guard within a couple of frames.)
		const out = Math.min(1, (since + 1) / CATCH_OPEN);
		if (out < 1) this.outOfPose(this.before, t, 1 - (1 - out) ** 2);
	}

	/** Where the middle of what they hold is as it's drawn, between the last two ticks (and how it lies, in `this.held`). */
	private heldNow(f: Readonly<FighterState>): V {
		const { heldAt: to, heldWas: was } = f;
		const o = this.held;
		const same = (was[3] as number) * (to[3] as number) + (was[4] as number) * (to[4] as number);
		const way = same + (was[5] as number) * (to[5] as number) + (was[6] as number) * (to[6] as number) < 0 ? -1 : 1;
		for (let i = 0; i < 7; i++) o[i] = mix((was[i] as number) * (i < 3 ? 1 : way), to[i] as number, this.alpha);
		o[1] = (o[1] as number) + (this.at?.held ?? 0);
		const l = Math.hypot(o[3] as number, o[4] as number, o[5] as number, o[6] as number) || 1;
		for (let i = 3; i < 7; i++) o[i] = (o[i] as number) / l;
		return { x: o[0] as number, y: o[1] as number, z: o[2] as number };
	}

	/**
	 * Both hands on what they hold, wherever it has got to: each on the nearest of it to a spot under it, or in front of
	 * it before it's off the ground (`low`: how high up, and `ahead` of them; standard body, metres), as far apart as
	 * its palms are and `wider`; for a post, one hand ahead of the other as far as they've come round to that (`along`).
	 * @param on how far they're on it (0: wherever the pose has them)
	 */
	private palms(f: Readonly<FighterState>, low = UNDER_IT, ahead = Number.NaN, along = 1, on = 1, wider = 0): void {
		this.holdOn = f.holding >= 0 && !f.holdingPerson ? on : 0;
		const kind = f.holdingKind;
		if (this.holdOn <= 0 || !kind) return;
		const t = this.target;
		const size = bodyScale(f.def);
		const middle = this.toRig(f, this.heldNow(f));
		// (Held off to one side of them, by a wall: as far after it as they'd reach.)
		const mx = clampTo(middle[0], ASIDE) * (Number.isNaN(ahead) ? 1 : 0);
		const mz = Number.isNaN(ahead) ? clampTo(middle[2], ASIDE) : ahead;
		const { apart } = palmsOf(kind);
		const post = isPost(kind);
		if (post) t.twist += POST_TWIST * along;
		for (const side of [1, -1] as const) {
			const out = post ? mix(LIFT_FROM.post, 0, along) : apart / size + wider;
			const z = mz + (post ? (side * apart * along) / size : 0);
			palmOn(kind, this.held, this.fromRig(f, mx + side * out, low, z), this.thick(f), this.palm, this.palmWay);
			const grip = side === 1 ? this.gripL : this.gripR;
			const hand = side === 1 ? t.handL : t.handR;
			const palm = side === 1 ? t.palmL : t.palmR;
			const line = side === 1 ? t.postL : t.postR;
			const to = this.toRig(f, this.palm);
			// (And the way its palm faces, and the way a post runs, in the rig's own frame.)
			this.wayInRig(f, this.palmWay, grip.palm);
			const [, , , qx, qy, qz, qw] = this.held as unknown as readonly number[];
			runs(kind, qx as number, qy as number, qz as number, qw as number, this.palmWay);
			this.wayInRig(f, this.palmWay, grip.post);
			for (const i of [0, 1, 2] as const) {
				grip.at[i] = to[i];
				hand[i] = mix(hand[i], to[i], this.holdOn);
				palm[i] = mix(palm[i], grip.palm[i], this.holdOn);
				line[i] = mix(line[i], grip.post[i], this.holdOn);
			}
		}
		this.openOn(kind);
	}

	/** With a cover on their arm: by their side, or held up in front of them, or on its way there. */
	private behindIt(f: Readonly<FighterState>): void {
		const { poses } = this.own;
		lerpPose(this.target, poses.coverHeld, poses.coverUp, smooth(f.shield));
		this.onArm(f);
	}

	/**
	 * A cover on their left arm (see SHIELD), wherever it has got to: the forearm along the back of it, that hand past its
	 * middle. As it's pulled out of the road and as it's thrown, the rim of it is in their hands.
	 * @param left how surely the left hand's on it, @param rim how much of the way that is to its left edge, not behind it
	 * @param right how surely the right hand's on it, on its right edge (or, `near`, on the edge that's nearest them)
	 */
	private onArm(f: Readonly<FighterState>, left = 1, rim = 0, right = 0, near = false): void {
		this.holdOn = f.holding >= 0 ? 1 : 0;
		if (this.holdOn <= 0) return;
		const t = this.target;
		const { x, z } = this.heldNow(f);
		const yaw = this.at?.yaw ?? f.facing;
		const [lx, lz] = [Math.cos(yaw), -Math.sin(yaw)];
		const { palm, bent } = this;
		this.holds[0] = left;
		this.holds[1] = right;
		// (Their hands are as the arm brings them, along the back of it and over the edge.)
		for (const grip of [this.gripL, this.gripR]) {
			grip.palm.fill(0);
			grip.post.fill(0);
		}
		if (left > 0) {
			armBehind(this.held, yaw, bodyScale(f.def), palm, bent);
			const hand = this.toRig(f, palm);
			for (const i of [0, 1, 2] as const) this.gripL.at[i] = hand[i];
			const elbow = this.toRig(f, bent);
			for (let i = 0; i < 3; i++)
				t.elbowL[i] = mix(t.elbowL[i] as number, (elbow[i] as number) - (this.gripL.at[i] as number), left * (1 - rim));
			if (rim > 0) {
				rimOf(this.held, lx, 0, lz, palm);
				const edge = this.toRig(f, palm);
				for (const i of [0, 1, 2] as const) this.gripL.at[i] = mix(this.gripL.at[i], edge[i], rim);
			}
			for (const i of [0, 1, 2] as const) t.handL[i] = mix(t.handL[i], this.gripL.at[i], left);
		}
		if (right > 0) {
			if (near) rimOf(this.held, this.root.x - x, 0, this.root.z - z, palm);
			else rimOf(this.held, -lx, 0, -lz, palm);
			const edge = this.toRig(f, palm);
			for (const i of [0, 1, 2] as const) {
				this.gripR.at[i] = edge[i];
				t.handR[i] = mix(t.handR[i], edge[i], right);
			}
		}
	}

	/** A hand on what it holds: there it stays, once it has got there (at `LIFT_FROM.speed`, no faster). */
	private takeGrip(side: 0 | 1, dt: number): void {
		const on = this.holdOn * this.holds[side];
		if (on <= 0) {
			this.gripped[side] = false;
			return;
		}
		const hand = side === 0 ? this.out.handL : this.out.handR;
		const palm = side === 0 ? this.out.palmL : this.out.palmR;
		const post = side === 0 ? this.out.postL : this.out.postR;
		const grip = side === 0 ? this.gripL : this.gripR;
		const was = side === 0 ? this.was.handL : this.was.handR;
		for (const i of [0, 1, 2] as const) {
			hand[i] = mix(hand[i], grip.at[i], on);
			palm[i] = mix(palm[i], grip.palm[i], on);
			post[i] = mix(post[i], grip.post[i], on);
		}
		if (this.gripped[side]) return;
		const far = Math.hypot(hand[0] - was[0], hand[1] - was[1], hand[2] - was[2]);
		const step = LIFT_FROM.speed * dt;
		if (far <= step) this.gripped[side] = on > 0.99;
		else for (let i = 0; i < 3; i++) hand[i] = mix(was[i] as number, hand[i] as number, step / far);
	}

	/** What they held is gone: their hands come off where it was. */
	private letGo(dt: number): void {
		this.holdOn = Math.max(0, this.holdOn - dt * SWUNG_BODY.letGo);
	}

	/** How far they've turned to something they're picking up, for their hands to be on it: 0 with it beside them or behind. */
	private turnedTo(f: Readonly<FighterState>, way: number): number {
		return smooth(Math.min(1, Math.max(0, (Math.cos(way - (this.at?.yaw ?? f.facing)) - 0.3) / 0.5)));
	}

	/**
	 * A strike that lands: what strikes (a fist or foot, an elbow, a knee, the head, a shoulder) is on its way
	 * to them over its last few frames, on them as it lands and through the freeze, and then the move's own keys
	 * take it back. (The hit itself is decided against a padded body; this makes it look like contact.)
	 */
	private reachContact(f: Readonly<FighterState>, a: FighterState["action"], frame: number, dt: number): void {
		const move = MOVES[a.move as MoveId];
		const several = (move.hits ?? 1) > 1;
		this.kneeling = move.downed === true && f.grounded;
		const limb = strikingLimb(a.move as MoveId);
		if (a.strikeAt && a.connected) this.landed(f, a, move, limb, frame, dt);
		// One that lands several times standing comes from either side in turn.
		const next = this.foe && this.contact.next(f, this.foe, frame);
		if (!next) return;
		const [x, y, z] = this.toRig(f, next);
		const striker = STRIKERS[several && a.hits % 2 === 1 ? otherSide(limb) : limb];
		this.landJoint(striker, x, y, z, f.def.look.bulk, this.contact.sure, true);
		this.reaching = Math.max(this.reaching, this.contact.sure);
	}

	/**
	 * In close, a strike is thrown round whoever it's at, never through them: with their head or their chest in the
	 * other's (put there by the strike, or by the other folding up over it), they lean off, and then their hips give
	 * way as well. What strikes stays where it is.
	 */
	private leanOff(f: Readonly<FighterState>, a: FighterState["action"]): void {
		const { foe, at, target: t } = this;
		if (!foe || !at) return;
		const striker = STRIKERS[strikingLimb(a.move as MoveId)];
		// Back from them, over the ground (rig space), and how much of that is behind the way their hips face.
		const bx = at.x - foe.x;
		const bz = at.z - foe.z;
		const apart = Math.hypot(bx, bz);
		const c = Math.cos(at.yaw);
		const n = Math.sin(at.yaw);
		const x = apart > 0.1 ? (bx * c - bz * n) / apart : 0;
		const z = apart > 0.1 ? (bx * n + bz * c) / apart : -1;
		const turn = (t.spin + t.pelvisYaw) * DEG;
		const along = x * Math.sin(turn) + z * Math.cos(turn);
		const least = Math.max(t.lean - LEAN_OFF.up, Math.min(t.lean, LEAN_OFF.back));
		const most = t.lean + LEAN_OFF.up;
		let given = 0;
		let hx = 0;
		let hy = 0;
		let hz = 0;
		for (let i = 0; i < 6; i++) {
			this.probe.settled = false;
			const j = solveSkeleton(t, f.def.look.bulk, this.probe);
			const p = j[striker.joint] as V;
			if (i === 0) {
				hx = p.x;
				hy = p.y;
				hz = p.z;
			} else if (striker.end) {
				const e = this.unturn(hx - p.x, hy - p.y, hz - p.z);
				const v = t[striker.end];
				for (let k = 0; k < 3; k++) v[k] = (v[k] as number) + (e[k] as number);
			}
			const into = this.contact.inside(f, at, j, foe, this.inThem);
			if (!into) return;
			const far = into.far / bodyScale(f.def);
			// By as much as leaning takes that part of them back...
			const { part } = into;
			const out = (part.x - j.pelvis.x) * Math.sin(turn) + (part.z - j.pelvis.z) * Math.cos(turn);
			const up = part.y - j.pelvis.y;
			const long = Math.hypot(out, up);
			let leaned = 0;
			if (up > LEAN_FROM) {
				const to = Math.asin(Math.max(-1, Math.min(1, (out + far * along) / long)));
				const was = t.lean;
				t.lean = Math.max(least, Math.min(most, was + (to - Math.atan2(out, up)) / DEG));
				leaned = long * Math.sin(Math.atan2(out, up) + (t.lean - was) * DEG) - out;
			}
			// ...and the rest by the hips.
			const more = Math.min(LEAN_OFF.hips - given, Math.max(0, far - leaned * along));
			given += more;
			this.giveHips(x * more, z * more);
		}
	}

	/** The target's hips this much further across and ahead (rig space), with the hands and feet left where they are. */
	private giveHips(x: number, z: number): void {
		const t = this.target;
		const spin = t.spin * DEG;
		// (Where they are across goes round with the body, and how far ahead doesn't: see `placeBody`.)
		const across = Math.abs(Math.cos(spin)) > 0.3 ? x / Math.cos(spin) : 0;
		const ahead = z + across * Math.sin(spin);
		t.hip[0] += across;
		t.hip[2] += ahead;
		const [ux, uy, uz] = this.unturn(0, 0, ahead);
		for (const key of ENDS) {
			const v = t[key];
			v[0] -= ux;
			v[1] -= uy;
			v[2] += ahead - uz;
		}
	}

	/** The last blow of a strike to land (see `reachContact`). */
	private landed(
		f: Readonly<FighterState>,
		a: FighterState["action"],
		move: MoveDef,
		usual: Limb,
		frame: number,
		dt: number,
	): void {
		// (On them as they're drawn; or, if there's no knowing that, where the simulation has it.)
		const on = this.foe && this.contact.last(f, this.foe);
		const at = on ?? a.strikeAt;
		if (!at) return;
		const [rx, ry, rz] = this.toRig(f, at);
		// Held on them through the freeze and as they start to go, and then let go of.
		if (a.hits !== this.blows) {
			this.blows = a.hits;
			this.blowAt = frame;
			// (Blows rained down on someone lying there are each with whichever side the move brings down on the
			// spot; one that lands several times standing comes from one side and then the other.)
			if ((move.hits ?? 1) === 1) this.blowLimb = usual;
			else if (move.downed) this.blowLimb = this.nearerSide(f, usual, rx, ry, rz);
			else this.blowLimb = a.hits % 2 === 0 ? otherSide(usual) : usual;
		}
		const limb = this.blowLimb;
		const several = (move.hits ?? 1) > 1;
		const held = several && move.downed ? 0 : move.hitStop <= LIGHT_STOP ? 1 : CONTACT_HELD;
		const gone = several
			? move.downed
				? BLOW_FADE
				: BLOW_NEXT
			: move.hitStop <= LIGHT_STOP
				? BLOW_FADE
				: CONTACT_FADE;
		const w = f.hitStop > 0 ? 1 : Math.min(1, Math.max(0, 1 - (frame - this.blowAt - held) / gone));
		if (w <= 0) return;
		this.reaching = w;
		const frozen = f.hitStop > 0;
		const dive = move.air === true && move.dive !== undefined;
		const striker = STRIKERS[limb];
		const bulk = f.def.look.bulk;
		if (on) {
			this.landJoint(striker, rx, ry, rz, bulk, w, frozen, dive ? CONTACT_DIVE : CONTACT_BODY, dt);
			return;
		}
		if ((limb.startsWith("fist") || limb.startsWith("foot")) && !dive) {
			// A fist or foot is a target itself: put it there. (Down on someone lying down, on top of the
			// body, its middle above that by as much as there is of it below: the sole or knuckles touch.)
			this.placeEnd(striker.end as End, rx, ry + (move.downed ? CONTACT_TOP + CONTACT_SOLE : 0), rz, w);
			return;
		}
		// (The joint is the middle of the elbow, knee, head or shoulder: it stops short of the spot by
		// as much as there is of it, back the way it came, so its surface is what touches: from above,
		// onto someone lying down, otherwise from their side.)
		const most = dive ? CONTACT_DIVE : CONTACT_BODY;
		if (move.downed) {
			this.landJoint(striker, rx, ry + CONTACT_TOP + striker.round, rz, bulk, w, frozen, most, dt);
			return;
		}
		const back = Math.min(0.5, striker.round / (Math.hypot(rx, rz) || 1));
		this.landJoint(striker, rx - rx * back, ry, rz - rz * back, bulk, w, frozen, most, dt);
	}

	/** Of a striking part's two sides (an elbow, a fist), the one the target pose has nearer a spot (rig space). */
	private nearerSide(f: Readonly<FighterState>, limb: Limb, rx: number, ry: number, rz: number): Limb {
		const side = limb.at(-1);
		if (side !== "L" && side !== "R") return limb;
		const other = `${limb.slice(0, -1)}${side === "L" ? "R" : "L"}` as Limb;
		this.probe.settled = false;
		const j = solveSkeleton(this.target, f.def.look.bulk, this.probe);
		const d = (l: Limb) => {
			const p = j[STRIKERS[l].joint] as { x: number; y: number; z: number };
			return Math.hypot(p.x - rx, p.y - ry, p.z - rz);
		};
		return d(other) < d(limb) ? other : limb;
	}

	/** A point in the world, in the rig's frame (feet at the origin, facing +z, standard body size). */
	private toRig(f: Readonly<FighterState>, p: Readonly<{ x: number; y: number; z: number }>): P3 {
		const s = bodyScale(f.def);
		const at = this.at ?? f.pos;
		const yaw = this.at?.yaw ?? f.facing;
		const wx = p.x - at.x;
		const wz = p.z - at.z;
		const c = Math.cos(yaw);
		const sn = Math.sin(yaw);
		const o = this.rig;
		o[0] = (wx * c - wz * sn) / s;
		o[1] = (p.y - at.y) / s;
		o[2] = (wx * sn + wz * c) / s;
		return o;
	}

	/** A way in the world, in the rig's frame. */
	private wayInRig(f: Readonly<FighterState>, way: Readonly<V>, out: P3): void {
		const yaw = this.at?.yaw ?? f.facing;
		const c = Math.cos(yaw);
		const s = Math.sin(yaw);
		out[0] = way.x * c - way.z * s;
		out[1] = way.y;
		out[2] = way.x * s + way.z * c;
	}

	/** The other way about: a spot in the rig's frame, in the world. */
	private fromRig(f: Readonly<FighterState>, x: number, y: number, z: number): V {
		const s = bodyScale(f.def);
		const at = this.at ?? f.pos;
		const yaw = this.at?.yaw ?? f.facing;
		const c = Math.cos(yaw) * s;
		const sn = Math.sin(yaw) * s;
		return { x: at.x + x * c + z * sn, y: at.y + y * s, z: at.z - x * sn + z * c };
	}

	/**
	 * Move a hand or foot target `w` of the way to a spot (rig space). (The skeleton turns and tilts
	 * hand and foot targets with the body about the hips, so that's undone first.)
	 */
	private placeEnd(end: End, rx: number, ry: number, rz: number, w: number): void {
		const t = this.target;
		const py = t.hip[1];
		const pz = t.hip[2];
		const u = this.unturn(rx, ry - py - t.lift, rz - pz);
		const v = t[end];
		v[0] += (u[0] - v[0]) * w;
		v[1] += (u[1] + py - v[1]) * w;
		v[2] += (u[2] + pz - v[2]) * w;
	}

	/**
	 * Bring an elbow, a knee, the head or a shoulder onto a spot (rig space) by moving what
	 * carries it: the body (hips and hands) for the head and a shoulder, and for an elbow or
	 * knee the hand or foot beyond it, with the body following only as far as the spot is out
	 * of reach of the shoulder or hip it swings from. Solved a few times over, as a limb's
	 * middle doesn't follow its end one for one. Then all of it weighed by `w`.
	 */
	private landJoint(
		striker: Striker,
		cx: number,
		cy: number,
		cz: number,
		bulk: number,
		weight: number,
		frozen: boolean,
		most = CONTACT_BODY,
		dt = 0,
	): void {
		const t = this.target;
		let w = weight;
		for (const key of LIMITED) {
			const o = this.unmoved[key];
			const v = t[key];
			o[0] = v[0];
			o[1] = v[1];
			o[2] = v[2];
		}
		let bx = 0;
		let by = 0;
		let bz = 0;
		const down = this.kneeling ? Math.min(0, CONTACT_KNEEL - this.unmoved.hip[1]) : -most;
		for (let i = 0; i < 4; i++) {
			this.probe.settled = false;
			const j = solveSkeleton(t, bulk, this.probe);
			const p = j[striker.joint] as { x: number; y: number; z: number };
			const dx = cx - p.x;
			const dy = cy - p.y;
			const dz = cz - p.z;
			if (i === 0 && !frozen) {
				// Out of the freeze, both bodies move on: as the spot falls further behind where the
				// move would have the joint, it's let go of, rather than the limb dragged back to it.
				const off = Math.hypot(dx, dy, dz);
				w *= Math.min(1, Math.max(0, (CONTACT_LET_GO - off) / CONTACT_EASE_OFF));
				// (Never all at once, though: a move racing on after the freeze would fling the limb after it.)
				w = Math.min(weight, Math.max(w, this.contactHeld - CONTACT_RELEASE * dt));
			}
			this.contactHeld = w;
			if (w <= 0) return;
			let mx = dx;
			let my = dy;
			let mz = dz;
			if (striker.root && striker.bone) {
				const r = j[striker.root] as { x: number; y: number; z: number };
				const ex = cx - r.x;
				const ey = cy - r.y;
				const ez = cz - r.z;
				const d = Math.hypot(ex, ey, ez);
				const reach = striker.bone * 0.97;
				// (The bone is as long as it is: too near the shoulder or the hip, the body has to give it room.)
				const k = d > reach ? 1 - reach / d : d > 0.05 ? Math.max(1 - reach / d, -CONTACT_ROOM / d) : 0;
				mx = ex * k;
				my = ey * k;
				mz = ez * k;
			}
			// The body goes no further in all than `most`, and hardly back at all: a spot
			// it has gone on past (still lunging after the blow) is let go, not pulled back to.
			let nx = bx + mx;
			let ny = Math.max(by + my, down);
			let nz = Math.max(-CONTACT_BACK, bz + mz);
			const n = Math.hypot(nx, ny, nz);
			if (n > most) {
				nx *= most / n;
				ny *= most / n;
				nz *= most / n;
			}
			mx = nx - bx;
			my = ny - by;
			mz = nz - bz;
			bx = nx;
			by = ny;
			bz = nz;
			// (Moving the hips moves the body without its tilt: the hands and feet go with them as they are
			// placed from the hips. Only the body's turn is in the way of where the hips go across.)
			const m = this.unturn(mx, my, mz, false);
			for (const key of LIMITED) {
				// (The hips carry the hands, and a knee's foot; the other foot stays planted.)
				if ((key === "footL" || key === "footR") && key !== striker.end) continue;
				const v = t[key];
				v[0] += m[0];
				v[1] += m[1];
				v[2] += m[2];
			}
			if (striker.end) {
				// The rest of the way by the hand or foot.
				const e = this.unturn(dx - mx, dy - my, dz - mz);
				const v = t[striker.end];
				v[0] += e[0];
				v[1] += e[1];
				v[2] += e[2];
			}
		}
		if (striker.end) {
			// A hand or foot goes no further than the body did and CONTACT_LIMB besides.
			const o = this.unmoved[striker.end];
			const v = t[striker.end];
			const tip = striker.joint.startsWith("fist") || striker.joint.startsWith("ankle");
			const most = Math.hypot(bx, by, bz) + (tip ? CONTACT_TIP : CONTACT_LIMB);
			const d = Math.hypot(v[0] - o[0], v[1] - o[1], v[2] - o[2]);
			if (d > most) {
				for (let k = 0; k < 3; k++) v[k] = (o[k] as number) + ((v[k] as number) - (o[k] as number)) * (most / d);
			}
		}
		for (const key of LIMITED) {
			const o = this.unmoved[key];
			const v = t[key];
			for (let k = 0; k < 3; k++) v[k] = (o[k] as number) + ((v[k] as number) - (o[k] as number)) * w;
		}
	}

	/**
	 * A direction in the rig's frame, in the pose's own: the body's spin and tilt (as the target has them)
	 * undone (the tilt only with `tilt`).
	 */
	private unturn(x: number, y: number, z: number, tilt = true): P3 {
		const t = this.target;
		const sp = -t.spin * DEG;
		const x1 = x * Math.cos(sp) + z * Math.sin(sp);
		const z1 = -x * Math.sin(sp) + z * Math.cos(sp);
		const pt = tilt ? -t.bodyPitch * DEG : 0;
		const o = this.turned;
		o[0] = x1;
		o[1] = y * Math.cos(pt) - z1 * Math.sin(pt);
		o[2] = y * Math.sin(pt) + z1 * Math.cos(pt);
		return o;
	}

	/**
	 * Sent flying from their feet, and still in the freeze of the blow that did it. The flight
	 * starts when the freeze ends: until then they're drawn struck where they stand, or they'd
	 * be laid back out of reach of the fist, foot, knee or head before it was seen to land.
	 * (Not a body already tumbling in a juggle: that carries straight on.)
	 */
	private struckStill(f: Readonly<FighterState>): boolean {
		const a = f.action;
		return (
			a.kind === "launched" &&
			f.hitStop > 0 &&
			a.frame === 0 &&
			a.spinTo === undefined &&
			a.rocketProps === undefined &&
			Math.abs(this.flightFrom) < 20
		);
	}

	/** Blend between the key poses around this frame. */
	private keyed(keys: readonly Key[], frame: number): void {
		const { poses } = this.own;
		const s = sampleKeys(keys, frame);
		lerpPose(this.target, poses[s.a], poses[s.b], smooth(s.t));
	}

	/** How it's going, as it shows on them: a moment after whatever did it. */
	private tire(f: Readonly<FighterState>, dt: number): void {
		const left = f.hp / f.def.maxHp;
		const want = Math.max(0, Math.min(1, 1 - left / SPENT.from));
		this.spent += (want - this.spent) * (1 - Math.exp(-SPENT.sinks * dt));
		const [from, all] = SPENT.limps.map((share) => 1 - share / SPENT.from) as [number, number];
		this.gait.lame = smooth(Math.max(0, Math.min(1, (this.spent - from) / (all - from))));
		const { often } = this.own.motion.breath;
		this.breathed += dt * (often + (SPENT.breath.often - often) * this.spent);
	}

	/** On their feet and going somewhere, or nowhere: how they carry themselves. Their feet and the swing of it are `Gait`'s. */
	private locomotion(f: Readonly<FighterState>): void {
		const { poses } = this.own;
		const t = this.target;
		copyPose(t, poses.guard);
		if (this.performer.on) {
			this.perform(f);
			return;
		}
		const scale = bodyScale(f.def);
		const speed = Math.hypot(f.vel.x, f.vel.z) / scale;
		const w = Math.min(1, speed / FULL_RUN);
		const spent = smooth(this.spent);
		if (spent > 0) lerpPose(t, t, this.own.spent, spent * (1 - w));
		// Sprinting, 0 to 1, by how far past their own pace they're going.
		const sprint = Math.max(0, Math.min(1, ((speed * scale) / f.def.runSpeed - 1) / (SPRINT.speed - 1)));
		this.alive(f, (1 - w) ** 2 * (f.jumpCharge > 0 ? 0.25 : 1));
		this.jumpCrouch(f);
		this.onFoot(f);
		if (w < 0.02) return;

		const { fwd, left } = this.local(f, f.vel.x / (speed * scale), f.vel.z / (speed * scale));
		// Arms bent about square, to swing against the legs: from beside the hip at the back up to chest height in
		// front (never folded tight against the shoulder).
		if (this.footing?.how === "go") this.footing.arms = f.jumpCharge === 0;
		const { run, stance } = this.own.motion;
		const hurt = this.own.spent.handR;
		for (let i = 0; i < 3; i++) {
			const out = i === 0 ? -1 : 1;
			const right = (run.hand[i] as number) * out;
			const held = right + ((hurt[i] as number) - right) * SPENT.held * spent;
			t.handL[i] = (t.handL[i] as number) + ((run.hand[i] as number) - (t.handL[i] as number)) * w * 0.85;
			t.handR[i] = (t.handR[i] as number) + (held - (t.handR[i] as number)) * w * 0.85;
			// (The elbows straight back and a little out: out to the sides, as in their guard, they'd be along the arm.)
			t.elbowL[i] = (t.elbowL[i] as number) + ((run.elbow[i] as number) - (t.elbowL[i] as number)) * w;
			t.elbowR[i] = (t.elbowR[i] as number) + ((run.elbow[i] as number) * out - (t.elbowR[i] as number)) * w;
		}
		// (However far round they stand, they run square on: the hips and the chest of it `Gait`'s.)
		const chest = t.pelvisYaw + t.twist;
		turnHips(t, -t.pelvisYaw * w);
		t.twist -= chest * w;
		t.headYaw += chest * w;
		// (Head down and driving forward in a sprint.)
		const bent = RUN_BENT + (run.lean - RUN_BENT + run.sprint * sprint) * fwd + SPENT.bent * spent;
		leanTo(t, (bent - stance.lean) * w, (RUN_OVER * left - stance.side) * w);
		// (Low enough for a leg to reach the ground at each end of a stride.)
		t.hip[1] += (run.hip - stance.hip) * Math.min(1, speed / LOW_BY) - SPRINT_LOW * sprint;
	}

	/** Coming in, or having won: as it has them, in place of how they stand; still breathing, and stepping to wherever it puts their feet. */
	private perform(f: Readonly<FighterState>): void {
		const { pose, share, aloft } = this.performer;
		lerpPose(this.target, this.target, pose, share);
		this.alive(f, 1, share);
		if (!aloft) this.shoved(f);
	}

	/**
	 * They're on their feet, whatever else they're about: getting along at this speed (world, m/s; their own if it
	 * isn't given), with a run's strides or shorter ones.
	 */
	private onFoot(f: Readonly<FighterState>, stride = 1, vx = f.vel.x, vz = f.vel.z): void {
		const scale = bodyScale(f.def);
		const { fwd, left } = this.local(f, vx / scale, vz / scale);
		this.footing = { how: "go", left, fwd, arms: false, stride };
	}

	/** On their feet, and pushed about on them: stepping after themselves. */
	private shoved(f: Readonly<FighterState>, step = SHOVED): void {
		const scale = bodyScale(f.def);
		const { fwd, left } = this.local(f, f.vel.x / scale, f.vel.z / scale);
		this.footing = { how: "stand", left, fwd, step };
	}

	/**
	 * Nobody ready for a fight stands still: up and down on the balls of their feet, their weight going from one foot to
	 * the other with the shoulders turning after it, their hands circling, and their breath; each in a time of its own,
	 * so no two ever line up, and all of it as whoever it is does it. `k` is how much of it; and `still`, how much of it
	 * is only their breath.
	 */
	private alive(f: Readonly<FighterState>, k: number, still = 0): void {
		if (k <= 0) return;
		const t = this.target;
		// (And never the two of them in step, whoever they are: the second is a little slower about it than the first.)
		const beat = (this.time + 5.3 * f.index) * (1 - 0.2 * f.index) * 2 * Math.PI;
		const at = (often: number, late = 0) => Math.sin(beat * often - late);
		const { bounce, sway, breath, hands } = this.own.motion;
		const restless = k * (1 - still);
		// (Harder and quicker the less they have left; and there's no bounce in them then.)
		const deep = breath.high + (SPENT.breath.high - breath.high) * this.spent;
		const breathes = (late = 0) => Math.sin((this.breathed + 5.3 * f.index) * 2 * Math.PI - late);
		const high = bounce.high * (1 - (1 - SPENT.bounce) * this.spent);
		// (Down, and up again: never higher than they stand, or their legs would be straight.)
		const down = (late: number) => (-high * (1 - at(bounce.often, late)) * restless) / 2;
		// From one foot to the other, however they're set.
		const [x, z] = [t.footL[0] - t.footR[0], t.footL[2] - t.footR[2]];
		const across = (sway.far * restless) / (Math.hypot(x, z) || 1);
		const over = sway.shoulders * restless;
		t.hip[1] += down(0);
		t.hip[0] += across * x * at(sway.often);
		t.hip[2] += across * z * at(sway.often);
		t.twist += over * at(sway.often, 0.5);
		t.pelvisYaw -= over * ALIVE.hips * at(sway.often);
		leanTo(t, ALIVE.breath * deep * k * breathes(), over * ALIVE.over * at(sway.often, 0.9));
		// (They're carried by the shoulders, so they come after them.)
		for (const [hand, often, way] of [
			[t.handL, ALIVE.left, 1],
			[t.handR, ALIVE.right, -1],
		] as const) {
			hand[0] += across * x * 0.7 * at(sway.often, 0.7) + way * hands * restless * at(often);
			hand[1] += down(0.8) * 0.8 + deep * k * breathes(0.4) + hands * restless * at(often, 1.7);
			hand[2] += across * z * 0.7 * at(sway.often, 0.7) + hands * ALIVE.reach * restless * at(often, 2.6);
		}
	}

	/** Holding jump: sink into a crouch, deeper the longer it's held, arms swung back to spring. */
	private jumpCrouch(f: Readonly<FighterState>): void {
		if (f.jumpCharge <= 0) return;
		const t = this.target;
		const level = Math.min(1, f.jumpCharge / fullJumpTicks(f.def));
		const k = Math.min(1, 0.35 + level);
		t.hip[1] -= 0.32 * k;
		leanTo(t, 18 * k, 0);
		t.headPitch -= 10 * k;
		t.footL[0] += 0.08 * k;
		t.footR[0] -= 0.08 * k;
		// Arms swung down and back past the hips, ready to throw them up on take-off
		// (well clear of the shoulders, which drop and lean with the crouch).
		t.handL[1] -= 0.62 * k;
		t.handR[1] -= 0.62 * k;
		t.handL[2] -= 0.42 * k;
		t.handR[2] -= 0.3 * k;
		t.handL[0] += 0.06 * k;
		t.handR[0] -= 0.06 * k;
		// At full power it quivers, ready to go.
		if (level >= 1) t.hip[0] += 0.01 * Math.sin(this.time * 70);
	}

	/** A new blow is taken in as it lands (and held on the contact a moment); the ones before it move on. */
	private takeBlow(f: Readonly<FighterState>, dt: number): void {
		const hit = f.lastHit;
		if (hit && hit.tick !== this.seenHit) {
			this.seenHit = hit.tick;
			const lying = f.action.kind === "knockdown" || f.action.kind === "ko";
			const way = blowWay(hit, this.blow);
			const { fwd, left } = this.local(f, way.x, way.z);
			const zone = lying ? "floor" : zoneOf(hit.height / bodyScale(f.def));
			const { rocked } = this.own.motion;
			const much = f.action.shrugged ? rocked * SHRUGGED : rocked;
			this.reactions.land(zone, { left, up: way.y, fwd }, hit.strength, hit.blocked, much);
			this.reactions.off(copyPose(this.struckAs, this.out));
			this.holding = true;
			this.heldFor = 0;
			this.loose = 0;
			return;
		}
		// Held through the freeze, and for a tick more: a light blow has next to none, and what landed is to be seen there.
		// (Not once they've broken out of it: that has a freeze of its own, and nothing's holding them any more.)
		if (f.hitStop === 0) this.heldFor += dt;
		if (this.holding && f.hitStop === 0 && this.heldFor > DT * 1.01) this.holding = false;
		if (f.action.kind === "burst") this.holding = false;
		if (this.holding) return;
		this.reactions.step(dt);
		this.loose += dt * 60;
	}

	/**
	 * Held on a blow, they're as it found them; let go of, they come out of that over a few frames. It's the blow
	 * that throws them about (see `rocked`), not a change of pose.
	 */
	private comeAway(t: Pose): void {
		if (this.loose < COME_AWAY) this.outOfPose(this.struckAs, t, smooth(this.loose / COME_AWAY));
	}

	/** This much of the way (0 to 1) out of one pose into another, which is left holding it: any turn the short way round. */
	private outOfPose(from: Readonly<Pose>, t: Pose, k: number): void {
		const spin = from.spin + shortestTurn(from.spin, t.spin) * k;
		const pitch = from.bodyPitch + shortestTurn(from.bodyPitch, t.bodyPitch) * k;
		lerpPose(t, from, t, k);
		t.spin = spin;
		t.bodyPitch = pitch;
	}

	/** Knocked out, and let go of by what did it (a blow's freeze, a wall): time for the body to go limp. */
	limp(f: Readonly<FighterState>): boolean {
		return f.koed && f.hitStop === 0 && !(this.wall && this.wallFor < FLATTENED.limp);
	}

	/**
	 * Flung into something upright that held: flat against it within three frames, arms flung out, less of it for
	 * a slower hit; held there through the freeze; and down it as they fall, folding up.
	 */
	private onWall(f: Readonly<FighterState>, wall: NonNullable<FighterState["action"]["wall"]>, dt: number): void {
		const { poses } = this.own;
		if (this.wall !== wall) {
			this.wall = wall;
			this.wallFor = 0;
			copyPose(this.wallFrom, this.out);
		}
		this.wallFor += dt * 60;
		const t = this.target;
		const down = Math.min(-f.vel.y / SLID, (this.wallFor - FLATTENED.till) / FLATTENED.slide);
		if (this.facesWall(f, wall)) lerpPose(t, poses.wallFace, poses.wallKneel, ramp(down));
		else {
			lerpPose(t, poses.wallSoft, poses.wallFlat, wall.hard);
			lerpPose(t, t, poses.wallSlide, ramp(down));
		}
		this.setToWall(f, wall, t);
		lerpPose(t, this.wallFrom, t, ramp(this.wallFor / FLATTENED.by));
	}

	/** At the foot of what they were flung into: sat against it, and over onto their back, where the simulation has them. */
	private offWall(f: Readonly<FighterState>, wall: NonNullable<FighterState["action"]["wall"]>, dt: number): void {
		const { poses } = this.own;
		this.landFor += dt * 60;
		const [sat, lying] = SLUMPED;
		if (this.landFor >= lying) return;
		const w = this.walled;
		if (this.facesWall(f, wall)) copyPose(w, poses.wallKneel);
		else lerpPose(w, poses.wallSlide, poses.wallSlump, ramp(this.landFor / sat));
		this.setToWall(f, wall, w);
		lerpPose(this.target, w, this.target, ramp((this.landFor - sat) / (lying - sat)));
	}

	/** Is it their front that's to the wall, not their back? */
	private facesWall(f: Readonly<FighterState>, wall: { x: number; z: number }): boolean {
		return this.local(f, wall.x, wall.z).fwd < 0;
	}

	/** Turn a pose written for a wall right behind (or in front of) them to the one that's there, and up against it. */
	private setToWall(f: Readonly<FighterState>, wall: { x: number; z: number }, t: Pose): void {
		const { fwd, left } = this.local(f, wall.x, wall.z);
		const side = fwd < 0 ? -1 : 1;
		t.spin = Math.atan2(left * side, fwd * side) / DEG;
		const s = bodyScale(f.def);
		// (Lying in the air they were held off it by clearance, which only lets them back a little at a time.)
		const at = this.at;
		const off = at ? (at.x - this.root.x) * wall.x + (at.z - this.root.z) * wall.z : 0;
		const gap = f.def.radius + SKIN + STILL_MOVED * Math.max(0, off);
		const z = side * (BACKED * f.def.look.bulk - gap / s);
		for (const key of LIMITED) t[key][2] += z;
	}

	/** Rocked by whatever has hit them (see Reactions). */
	private rocked(f: Readonly<FighterState>, frame: number): void {
		if (this.reactions.still || this.wall) {
			this.reactions.none();
			return;
		}
		const a = f.action;
		const lying = a.kind === "knockdown" || a.kind === "ko";
		const reeling = a.kind === "hitstun" || this.struckStill(f);
		const limbs = reeling || lying ? 1 : a.kind === "launched" ? 0.6 : 0;
		// (Still not over the last of them till they're nearly able to move.)
		const over =
			a.kind === "hitstun" && a.duration > 0 ? smooth(Math.max(0, Math.min(1, (frame / a.duration - 0.6) / 0.4))) : 1;
		this.reactions.apply(this.target, limbs, 1 - over, this.holding, lying);
		this.target.headYaw = Math.max(-WRUNG, Math.min(WRUNG, this.target.headYaw));
	}

	/** A world direction in the fighter's own frame. */
	private local(f: Readonly<FighterState>, x: number, z: number): { fwd: number; left: number } {
		const s = Math.sin(f.facing);
		const c = Math.cos(f.facing);
		return { fwd: x * s + z * c, left: x * c - z * s };
	}
}
