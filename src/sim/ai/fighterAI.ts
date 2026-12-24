import {
	AI_LEVELS,
	AI_RANGE,
	AI_SHOWCASE,
	AI_SHOWN_ALL,
	type AiFinish,
	type AiLevel,
	type AiOption,
	AS_THEY_RISE,
	BIG_MOVES,
	CLAP_ALOFT,
	COVER,
	DASH_IN,
	type Difficulty,
	EXCHANGE,
	FETCH,
	FETCH_FIRST,
	FIRE_SHY,
	GONE,
	GUARD_WEAR,
	HERO_STYLE,
	HOP,
	HOP_AGAIN,
	MEET_IN_AIR,
	MEET_LASH,
	METER,
	OVER_SLUNG,
	OWN_FIRST,
	OWN_MOVES,
	OWN_SPOILT,
	ROOF,
	SHADES_HOLD,
	SHADES_MET,
	SIGNATURE,
	THROUGH,
	VARIETY,
	WAY_IN,
	WITH_COVER,
} from "../../content/ai";
import type { Moveset } from "../../content/fighters";
import { AIR_JUMP, DASH, DUCK, FLOW, PARRY, RECOVER } from "../../content/flow";
import {
	CLINCH,
	FINISHES,
	HIP_THROW,
	HURL,
	isOwnFinish,
	LEG_SMASH,
	SUPER,
	SUPER_HURL,
	THROW_ONTO,
	VICE,
} from "../../content/grabs";
import {
	type ComboPath,
	comboPays,
	followsOf,
	LIGHT_STOP,
	MOVES,
	type MoveDef,
	type MoveId,
	STARTERS,
	startersOf,
	totalFrames,
} from "../../content/moves";
import {
	CHARGE,
	CLAP,
	FAULT,
	GATHER,
	isOwnPower,
	LASH,
	lashThere,
	OWN_POWER,
	type OwnPower,
	POUNCE,
	POWER_KINDS,
	range,
} from "../../content/power";
import {
	FIRE,
	onTheArm,
	PROP_SPECS,
	type PropKind,
	type PropSpec,
	releaseFrame,
	SHIELD,
	THROW,
} from "../../content/props";
import { swingOf, swingReach } from "../../content/swings";
import * as maths from "../../maths";
import { canBurst } from "../burst";
import { canJumpAgain, dashSpeed, KNOCKDOWN, MAX_AIR_MOVES, PARRY_TAP, PARRY_WINDOW } from "../combat";
import { type ActionKind, type ActionState, type FighterState, fullJumpTicks, runUp, superParts } from "../fighter";
import { guardGone, shielded } from "../guard";
import { Button, type InputFrame, makeInput, NEUTRAL } from "../input";
import type { Props } from "../props";
import { Rng } from "../rng";
import type { Vec3 } from "../vec";
import {
	DRIVE_REACH,
	dashTo,
	Hands,
	inSwoop,
	isWhole,
	KICK_WALK,
	overDowned,
	RUN_NEAR,
	runReach,
	type SpringThen,
	type StringPools,
	type Surroundings,
	stringsFor,
} from "./hands";
import { type Incoming, incoming } from "./incoming";
import { type Foot, LEVELS, UpAndDown } from "./upAndDown";

export type { Surroundings } from "./hands";

/** The opponent as the AI last saw them: a copy, some ticks old. */
interface Seen {
	/** The AI's tick when this was seen. */
	tick: number;
	pos: Vec3;
	vel: Vec3;
	facing: number;
	grounded: boolean;
	/** The action itself, to tell a new action from the same one going on. */
	action: Readonly<ActionState>;
	kind: ActionKind;
	frame: number;
	move: MoveId | null;
	connected: boolean;
	charging: boolean;
	/** A strike out of a dash: coming from further off than it would reach. */
	dashed: boolean;
	/** Swinging something: what it is. */
	swung: PropKind | null;
	floorPunished: boolean;
	holding: number;
	/** Ticks still to be held on a blow that has just landed. */
	still: number;
	/** Jumps they've made (to tell one jump from the next). */
	jumps: number;
	hp: number;
	maxHp: number;
	/** How much of their guard has gone (0 to 1: see GUARD). It's there to be seen, as their health is. */
	worn: number;
	/** Behind a manhole cover (see SHIELD). */
	covered: boolean;
}

/** How far from the opponent a wall or car is worth steering the fight toward. */
const HERD_RANGE = 15;
/** How far from the opponent a building is worth steering the fight toward (to smash them through it). */
const BUILDING_RANGE = 22;
const HISTORY = 40;

/**
 * Remembers what the opponent did, to see it late like a person does: the
 * AI decides from how they were `delay` ticks ago.
 */
class Sight {
	private readonly seen: Seen[] = [];
	private next = 0;

	record(tick: number, o: Readonly<FighterState>): void {
		const a = o.action;
		const s: Seen = {
			tick,
			pos: { x: o.pos.x, y: o.pos.y, z: o.pos.z },
			vel: { x: o.vel.x, y: o.vel.y, z: o.vel.z },
			facing: o.facing,
			grounded: o.grounded,
			action: a,
			kind: a.kind,
			frame: a.frame,
			move: a.move,
			connected: a.connected,
			charging: Boolean(a.charging),
			dashed: Boolean(a.dashed),
			swung: a.swung ?? null,
			floorPunished: Boolean(a.floorPunished),
			holding: o.holding,
			still: o.hitStop,
			jumps: o.jumps,
			hp: o.hp,
			maxHp: o.def.maxHp,
			worn: guardGone(o),
			covered: shielded(o),
		};
		this.seen[this.next] = s;
		this.next = (this.next + 1) % HISTORY;
	}

	/** How they looked `delay` ticks ago (or as long ago as remembered). */
	ago(delay: number): Seen {
		const n = this.seen.length;
		const back = Math.min(delay, n - 1);
		return this.seen[(this.next - 1 - back + HISTORY * 2) % HISTORY] as Seen;
	}
}

/** What a fighter's habits come to, as numbers (see `Habits`). */
export interface HabitsSnapshot {
	guard: number;
	strike: number;
	grab: number;
	dodge: number;
	jump: number;
	pounce: number;
	heavy: number;
}
export const HABIT_KEYS: readonly (keyof HabitsSnapshot)[] = [
	"guard",
	"strike",
	"grab",
	"dodge",
	"jump",
	"pounce",
	"heavy",
];

/**
 * The opponent's habits, as shares of what they choose to do, learned as
 * the fight goes on.
 */
export class Habits {
	/** Of the things they start: guarding, striking, grabbing, dodging, jumping, pouncing. */
	guard = 0.2;
	strike = 0.5;
	grab = 0.1;
	dodge = 0.1;
	jump = 0.05;
	pounce = 0.05;
	/** Of their strikes, the share they charge up. */
	heavy = 0.1;
	private last: Readonly<ActionState> | null = null;
	private wasGrounded = true;
	private chargeSeen: Readonly<ActionState> | null = null;

	constructor(private readonly rate: number) {}

	observe(s: Seen): void {
		if (s.action !== this.last) {
			// (Out of a broken grab they stand on guard for a moment: that's none of their choosing.)
			const apart = this.last?.apart;
			this.last = s.action;
			const k = s.kind;
			if (k === "guard" && !apart) this.bump("guard");
			else if (k === "attack" && s.grounded) this.bump("strike");
			else if (k === "grab") this.bump("grab");
			else if (k === "dodge" || k === "duck") this.bump("dodge");
			else if (k === "dash") this.bump("strike");
			else if (k === "pounce") this.bump("pounce");
			if (k === "attack" && s.grounded) this.heavy *= 1 - this.rate;
		}
		if (s.charging && this.chargeSeen !== s.action) {
			this.chargeSeen = s.action;
			this.heavy += this.rate * 3 * (1 - this.heavy);
		}
		if (this.wasGrounded && !s.grounded && s.kind === "free") this.bump("jump");
		this.wasGrounded = s.grounded;
	}

	/** What it has learned, to keep (a rival remembers a player from one fight to the next). */
	snapshot(): HabitsSnapshot {
		const { guard, strike, grab, dodge, jump, pounce, heavy } = this;
		return { guard, strike, grab, dodge, jump, pounce, heavy };
	}

	/** Start from what was learned before (anything not a share from 0 to 1 is left as it is). */
	restore(s: Partial<HabitsSnapshot>): void {
		for (const k of HABIT_KEYS) {
			const v = s[k];
			if (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1) this[k] = v;
		}
	}

	private bump(which: "guard" | "strike" | "grab" | "dodge" | "jump" | "pounce"): void {
		const r = this.rate;
		this.guard *= 1 - r;
		this.strike *= 1 - r;
		this.grab *= 1 - r;
		this.dodge *= 1 - r;
		this.jump *= 1 - r;
		this.pounce *= 1 - r;
		this[which] += r;
	}
}

/** A reaction to something the opponent is doing: when to press what, and until when. */
interface Defence {
	kind: "parry" | "block" | "dodge" | "duck" | "hop" | "jab" | "back";
	pressAt: number;
	until: number;
	dirX: number;
	dirZ: number;
	/** It's one of the other one's shades that's coming, not them. */
	shade?: boolean;
	/** For a hop: crouched so long for it (ticks), if it has to be a high one. */
	crouch?: number;
}

/** Something the AI does in open play for a while. */
interface Intent {
	kind: "approach" | "hover" | "back" | "guard" | "circle";
	ticks: number;
}

/** With a way of finishing a grab still to be shown: how much keener it is to dash in, and how often that's to grab. */
const SHOW_DASH = 4;
const SHOW_GRAB = 0.75;

/**
 * Down to so few things still to be shown, whatever gets to them comes before anything else, and each of those as likely
 * as the next: this many times the likeliest of them. (`ease`: with no more than this left, it lets the other get on.
 * `things`: with no more than this, it goes a long way for what only one sort of thing out of the street will do.)
 */
const SHOW_FEW = { from: 10, push: 3, ease: 2, things: 14 };

/** What's done with things out of the street; and with them off their feet this far away (metres), it's time for that. */
const WITH_THINGS = ["fetch", "swing", "punt", "sling", "cover"] as const;
/**
 * And of those, what only the one sort of thing does, which it goes a long way for (metres), as there are few of them
 * about; with none left in the street, there's nothing to show of it.
 */
const ONLY_WITH: Readonly<Record<"sling" | "cover", (spec: Readonly<PropSpec>) => boolean>> = {
	sling: (spec) => spec.slung === true,
	cover: (spec) => spec.shield === true,
};
const ONLY = Object.keys(ONLY_WITH) as (keyof typeof ONLY_WITH)[];
const ONLY_WITHIN = 24;
const SHOW_ARM = 3.2;

/** How often it makes room for something that needs it, when that's all there is left but a very little. */
const SHOW_HOP = 0.6;

/** Further off than this (metres), there's room for anything. */
const SHOW_ROOM_FROM = 6;

/** What a fighter showing off makes sure to get round to (see `showcase`). */
const SHOW_PIECES = [
	"charge",
	"stomp",
	"pounce",
	"fetch",
	"swing",
	"punt",
	"sling",
	"cover",
	"jumpIn",
	"tear",
	"clap",
	"aerial",
	"runUp",
	"dash",
	"weave",
] as const;
/** The same for whoever has a second jump (see AIR_JUMP), and a power that can be done up there (see CLAP.air). */
const SHOW_PIECES_HOPS = [...SHOW_PIECES, "airJump", "clap:air"] as const;
/** And the ways of finishing a grab, each of which it gets round to (the super hurl whenever the meter's full). */
const SHOW_FINISHES = [
	"finish:throw",
	"finish:takedown",
	"finish:hurl",
	"finish:headbutt",
	"finish:own",
	"finish:drive",
] as const;
/** What's seen of one of its routines in the air. */
const IN_THE_AIR = /^(glide |wall |wallRun$|tear:air$|airJump$)/;
/**
 * How far off something still to be shown has to be done from (metres; 0: from anywhere). A running string needs its
 * run, a swoop or a kick off a wall the air to come out of.
 */
function roomToShow(what: string): number {
	const { room } = SIGNATURE;
	if (what.startsWith("run ")) return room.runUp ?? 0;
	if (IN_THE_AIR.test(what)) return room.aerial ?? 0;
	if (what.startsWith("mount ")) return POUNCE.minRange + 0.6;
	return room[what as Option] ?? 0;
}
/** What it goes for to get to something still to be shown (null: that comes of the fight, or of nothing it chooses). */
function wayToShow(what: string): Option | null {
	if (what.startsWith("air ")) return "jumpIn";
	if (what.startsWith("run ")) return "runUp";
	if (what.startsWith("mount ")) return "pounce";
	if (IN_THE_AIR.test(what)) return "aerial";
	// (A takedown puts them where a floor strike can be thrown at them: see `finishFor`.)
	if (what.startsWith("finish:") || what.startsWith("floor ")) return "grab";
	if ((WITH_THINGS as readonly string[]).includes(what)) return "fetch";
	if (what === "clap:air") return "clap";
	if (/^←?[PK]/.test(what)) return "string";
	if (what.startsWith("→")) return "rush";
	return (SHOW_PIECES as readonly string[]).includes(what) ? (what as Option) : null;
}
/** The button for each of those (in the same order). */
const FINISH_BUTTONS = [Button.Punch, Button.Kick, Button.Grab, Button.Tear, Button.Clap, Button.Dodge] as const;

type Option = AiOption;

/** Ticks of reach a strike has, roughly, in metres between centres: hitbox, lunge and both bodies. */
function reachOf(move: MoveDef): number {
	const lunge = move.lunge ? (move.lunge.speed * (move.lunge.to - move.lunge.from)) / 60 : 0;
	return move.hitbox.at[2] + move.hitbox.radius + lunge + 0.5;
}

/**
 * How many ticks after it's let go of a hero's own power gets to someone so far off, at this strength: a wave or a break
 * in the street as fast as it runs, a scarf as fast as it goes out. (Never, where it doesn't reach.)
 */
function getsThere(what: OwnPower, dist: number, power: number): number {
	if (what === "lash") {
		return LASH.swing + lashThere(dist - LASH.hand[0] - LASH.wide - BODY, range(LASH.reach, power));
	}
	const clap = what === "clap";
	const out = Math.max(0, dist - (clap ? CLAP.hands[0] + BODY : FAULT.from));
	if (out > range(clap ? CLAP.reach : FAULT.reach, power)) return Number.POSITIVE_INFINITY;
	return (clap ? CLAP.swing : FAULT.swing) + (out / (clap ? CLAP.speed : range(FAULT.speed, power))) * 60;
}
/** Roughly how thick anyone is, from their middle to the front of them. */
const BODY = 0.4;

const totalDamage = (p: ComboPath) => p.moves.reduce((sum, id) => sum + MOVES[id].damage, 0);
const ends = (p: ComboPath) => MOVES[p.moves[p.moves.length - 1] as MoveId];

/**
 * Opening with something slow counts against it by how many frames it takes, over 20 of them; and over so many for
 * whoever comes on through whatever light blow meets them on the way.
 */
const SHRUGS = 60;

/** The big moves (see BIG_MOVES). */
const BIG = ["tear", "clap", "stomp", "pounce"] as const satisfies readonly Option[];
/** The options that are attacks (as against moving about or guarding): the ones it mixes up. */
const ATTACKS: ReadonlySet<Option> = new Set<Option>([
	"string",
	"rush",
	"dash",
	"grab",
	"charge",
	"stomp",
	"pounce",
	"fetch",
	"jumpIn",
	"tear",
	"clap",
	"aerial",
	"roof",
	"runUp",
]);

const knocksAway = (m: MoveDef) => Boolean(m.launch || m.knockdown) || m.knockback[0] >= 5;
/** Sends them flying fast enough to go through a wall. */
const flings = (m: MoveDef) => Boolean(m.launch) && m.knockback[0] >= 7;

/**
 * Sprinting in, it decides this near (metres) whether to strike off the run: a little further out than
 * the furthest-reaching running strike is pressed from, so whichever it picks is still to be pressed.
 */
const RUN_DECIDE = Math.max(runReach(MOVES[STARTERS.run.Punch]), runReach(MOVES[STARTERS.run.Kick])) + 1;
/** Someone coming at it faster than this (m/s) is sprinting at it... */
const RUN_SEEN = 9;
/** ...and as they come within this many metres (as it sees them, late), it gets out of the way. */
const RUN_REACT = 5;
/** The least chance it does strike off the run (the more aggressive, the likelier). */
const RUN_STRIKE = 0.4;
/** How much it fancies sprinting in with a running strike, from some way off (see `choose`). */
const RUN_WEIGHT = 0.6;

/** About how long a dash at someone this far off takes to land something (ticks, from Dodge being tapped). */
const dashTicks = (f: Readonly<FighterState>, dist: number) => 4 + (dist - DASH.stop) / (dashSpeed(f) / 60);

/** Taking someone lying there by the ankle: ticks to set off for their feet and get hold, besides the way there. */
const ANKLE = 8;

/** The slower of the two floor strikes to land (frames): how long one takes, for whether there's time for it. */
const FLOOR_STARTUP = Math.max(...(["Punch", "Kick"] as const).map((b) => MOVES[STARTERS.floor[b] ?? "jab"].startup));

/** States it's been knocked about in, and comes out of wanting to hit back (see `strikeBack`). */
const KNOCKED: ReadonlySet<ActionKind> = new Set<ActionKind>([
	"hitstun",
	"blockstun",
	"deflected",
	"roll",
	"recover",
	"getup",
]);
/** How far out its guess is at when the next blow of a string lands, either way (ticks; see `nextLands`). */
const GUESS = 5;
/** A string to strike back with starts with a blow at least this quick (frames to land). */
const QUICK = 9;
/** Or this many, for a heavy blow of someone who comes on through a light one with it (see ARMOUR): no jab gets in first. */
const QUICK_THROUGH = 12;

/** Off their feet, or only just getting back on them. */
const offFeet = (kind: ActionKind) => kind === "launched" || kind === "knockdown" || kind === "getup";
/**
 * Not as far as that, but one of them up on something (a van's roof) and the other right at the foot of it: at
 * least this much between their feet, and no more than this across, nothing either throws reaches the other.
 */
const STACKED = { up: 1.2, across: 1.3 } as const;
/** Down off a roof at them: into a stomp no further over them than this (metres), or crouched so long for a glide (ticks). */
const OFF_ROOF = { low: 3, crouch: [4, 10] } as const;
/** Something thrown at it that it won't catch or duck: how often it steps aside from it, and doesn't only guard. */
const ASIDE = 0.65;
/** With a hold of someone and a car, a post or a window right there, how much it fancies a hip throw into it (against about 1 for each other way of finishing). */
const THROWN_INTO = 2.2;
/** They're on their way at it if they're coming this fast (m/s): no time for bringing a car down on them. */
const RUSHED = 3;
/** Seen doing any of these, they aren't getting out of the way of what's thrown at them now (see LET_FLY). */
const BUSY: ReadonlySet<ActionKind> = new Set([
	"attack",
	"hitstun",
	"stunned",
	"deflected",
	"landing",
	"lift",
	"throwProp",
	"swing",
	"punt",
	...POWER_KINDS,
	"stompLand",
	"grab",
]);
/** What has them standing there for as long as it takes to come down on them out of the air. */
const STOOD: ReadonlySet<ActionKind> = new Set(["stunned", ...POWER_KINDS]);
/** Seen doing any of these, they'll still be there when something slow gets to them (a fault line). */
const TIED: ReadonlySet<ActionKind> = new Set([...STOOD, "hitstun", "lift", "stompLand", "pounceMiss", "parryWhiff"]);
/**
 * And what's no time to be up there: something about to come round or fly at it (or on its way up into their hands), or
 * they're reeling, and it takes something quicker.
 */
const NO_STOMP: ReadonlySet<ActionKind> = new Set(["lift", "swing", "throwProp", "punt", "hitstun"]);
/** In reach of what they're carrying: as far off as it comes, and what they'd step in to use it (metres). */
const UNDER = 1.2;
/** Ticks after it threw something in which it goes in after it, if it hit them. */
const AFTER_THROW = 75;
/** Ticks after a throw before it thinks of throwing again, and before it's as keen on it as ever. */
const THROW_REST: readonly [number, number] = [180, 420];

/**
 * The AI opponent. It plays through the same controller a person does:
 * every tick it returns the buttons and stick it's pressing.
 *
 * - It sees the opponent late (by difficulty), so it reacts like a person:
 *   slow wind-ups can be parried or dodged on reaction, quick jabs can't.
 * - Every few ticks in open play it weighs its options (strings, grabs,
 *   charged strikes, stomps, pounces, throwing things, moving about) and
 *   picks one, loosely, so it isn't predictable.
 * - It learns the opponent's habits and leans against them: more grabs
 *   against a blocker, more parries against heavy hitters.
 * - It uses the place: it drives the opponent into walls and cars, and
 *   gets out of corners.
 */
/** What it holds off from while its shades do the work (see `SHADES_HOLD`). */
const HOLD_OFF = [
	"string",
	"rush",
	"dash",
	"approach",
	"grab",
	"charge",
	"pounce",
	"runUp",
	"tear",
	"clap",
	"jumpIn",
	"aerial",
	"stomp",
] as const;

export class FighterAI {
	level: AiLevel;
	readonly habits: Habits;
	private readonly rng: Rng;
	private readonly hands: Hands;
	private readonly sight = new Sight();
	/** How they look to it this tick (late). */
	private lastSeen: Seen | null = null;
	private tick = 0;
	private delay: number;
	private nextThink = 0;
	private defence: Defence | null = null;
	/** The opponent action last reacted to (each is reacted to once). */
	private reactedTo: Readonly<ActionState> | null = null;
	private intent: Intent | null = null;
	private circleDir = 1;
	/** Closing in at a sprint: the tick it last held Dodge for it (it only keeps holding, never presses up close). */
	private sprintedAt = -10;
	/** The knockdown last decided on, and what to do about it. */
	private downSeen: Readonly<ActionState> | null = null;
	/** When it last threw something (it doesn't go straight for the next thing to throw). */
	private threwAt = -THROW_REST[1];
	/** Whether it starts this fight by going for something to throw (see FETCH_FIRST). */
	private opensWith: boolean | null = null;
	/** The time they were last sent flying or put down that it thought of that for (see `armUp`). */
	private armedFor: Readonly<ActionState> | null = null;
	/** It has just hit them with something out of its hands (and gets the most out of it: see `think`). */
	private brokeOver = false;
	/** When it last went for its own thing (a named opponent's: see `AiLevel.signature`). */
	private sigAt = 0;
	/** Backing off to make room for its own thing (a hop back, not a walk). */
	private roomFor = false;
	/** The fire it's near: which prop, when it first was, and whether it runs from this one. */
	private fire: { prop: number; since: number; runs: boolean } | null = null;
	/** Its own knockdown: the one it has decided about, and the frame it gets up on (-1: it lies there). */
	private downFor: Readonly<ActionState> | null = null;
	private riseAt = -1;
	private downPlan: "leg" | "stomp" | "drop" | "floor" | "wait" = "wait";
	/** The opening last decided on (punish once per opening). */
	private openingSeen: Readonly<ActionState> | null = null;
	/** The early recovery (after landing a strike) it last decided whether to follow up. */
	private followedFor: FighterState["noRepeat"] = null;
	/** The launcher of its own it last decided whether to jump after. */
	private chasedFor: Readonly<ActionState> | null = null;
	/** Their jump it last decided whether to go up and grab them out of. */
	private antiAir = -1;
	/** Their knockdown it last decided whether to drop on from the air. */
	private droppedFor: Readonly<ActionState> | null = null;
	/** Coming back off a wall it put them into: the flight it last decided about, and the string it means to meet them with. */
	private meetingFor: Readonly<ActionState> | null = null;
	private meetingWith: ComboPath | null = null;
	/** Its own blow that last knocked them flying, and (meaning to be over them as they land) when they will. */
	private pursuedFor: Readonly<ActionState> | null = null;
	private pursuit: { land: number } | null = null;
	/** In a glide, the jump (its own) it last decided whether to swoop out of, and whether it will. */
	private glideFor = -1;
	private swoops = false;
	/** Holding them: the way to push the stick to aim the throw (null: don't). */
	private aim: { x: number; z: number } | null = null;
	private aimFor: Readonly<ActionState> | null = null;
	/** Holding them with a building in reach: this throw is going to be a hurl into it. */
	private hurling = false;
	/** Holding them with the super meter full: this one goes to the far wall. */
	private superHurling = false;
	/** The ways it last finished a grab, latest last (it mixes those up too: see `VARIETY.finish`). */
	private readonly lastFinishes: AiFinish[] = [];
	/** When its last headbutt landed (a second within `CLINCH.rest` only staggers them), and the blow in the clinch it last followed up. */
	private headbuttAt = Number.NEGATIVE_INFINITY;
	private clinchFor: Readonly<ActionState> | null = null;
	/** Its own pounce (or Wall Drive's tackle) it last came down on them from. */
	private mountedFor: Readonly<ActionState> | null = null;
	/** Its own tear it last counted as shown (see `noteShown`). */
	private tearSeen: Readonly<ActionState> | null = null;
	/** Someone gathering for their own power, right in front of it, that it has made up its mind about (see `meetPower`). */
	private gatherSeen: Readonly<ActionState> | null = null;
	/** They've gone down, and it has thought of breaking the street under them as they get up; it's going to; and since when it's been at it. */
	private waitThought = false;
	private waitSoon = false;
	private waitingAt = -1;
	/** How often it's been hit out of its own power since one last got to them (see OWN_SPOILT). */
	private spoilt = 0;
	/** Its own grab finish it last counted (see `lastFinishes`). */
	private finishSeen: Readonly<ActionState> | null = null;
	/**
	 * Showing off (cinematic mode): it goes for whatever it hasn't done yet.
	 * Strings are played to the end, and each in turn; so is each way of
	 * finishing a grab; and the things it does least (stomps, pounces,
	 * charged blows, throwing what's lying about) come up until they've been seen.
	 */
	private showing = false;
	private readonly shown = new Set<string>();
	/** Everything it has ever shown (`shown` is cleared a part at a time, to go round again). */
	private readonly everShown = new Set<string>();
	/** What there's nothing left in the street to do with (see ONLY_WITH). */
	private readonly nowhere = new Set<string>();
	private grabsShown = 0;
	/** The string it's in the middle of showing (it counts as shown once its last move is thrown). */
	private showingString: ComboPath | null = null;
	/**
	 * Showing off in the air: a high jump (off a building's wall, if there's
	 * one to run up), a glide over to them, and something to finish with.
	 */
	private aerial: {
		t: number;
		/** Ticks crouched for the jump. */
		crouch: number;
		/** The way to a wall to run up first (null: straight up from here), and ticks spent on it. */
		wall: { x: number; z: number } | null;
		climbed: number;
		leapt: boolean;
		finish: "kick" | "stomp" | "tear";
	} | null = null;
	private aerialsShown = 0;
	/**
	 * What it has done lately, so as not to do the same again and again: the strings it last started,
	 * and the last attacks it chose. A person mixes it up; so does it (see `VARIETY`).
	 */
	private readonly lately: ComboPath[] = [];
	/** Every move it has thrown this fight. */
	private readonly thrown = new Set<MoveId>();
	private readonly lastAttacks: Option[] = [];
	/** Every kind of attack it has gone for this fight. */
	private readonly did = new Set<Option>();
	/** Whose moves it has (see `FighterDef.moveset`), and whose the other one has: taken from the two as it thinks. */
	private moveset: Moveset = "kestrel";
	private theirs: Moveset = "kestrel";
	/** Its hero's own rule, if it's one of these: a second jump (AIR_JUMP), and coming on through light blows (ARMOUR). */
	private hops = false;
	private armoured = false;
	/** When its own strike in the air last landed, and whether it has made up its mind about going up again after them. */
	private airHit = -1000;
	/** Its own power let go from the air: just gone, or on its way down after it. Null once it's down. */
	private fromAbove: "gone" | "falling" | null = null;
	private hopped = false;
	/** The last strike of theirs it made up its mind about going up over. */
	private overIt: Readonly<ActionState> | null = null;
	/** The last blow landed, blocked, parried or met, by either of them (its own tick). */
	private heatAt = -1000;
	/** Knocked flying: the flight it has decided about, the tick it presses on to get out of it (-1: it doesn't), and which way. */
	private flight: Readonly<ActionState> | null = null;
	/** Which throw of theirs it last decided about: the tick it left their hands (see `meetThrown`). */
	private thrownAt = -1;
	/** And which shade's blow: whose, and the tick it could first be seen (see `meetShade`). */
	private shadeMet = { k: -1, began: -1 };
	private flipAt = -1;
	private flipWay = 1;
	/** Being hit: after how many blows of this combo it tries to turn the next aside (0: it doesn't), and the tick it presses on. */
	private turnAfter = 0;
	private turnAt = -1;
	private struck: Readonly<ActionState> | null = null;
	/** Being hit, too: after how many blows of this combo it breaks out (0: it doesn't), the last it felt, and the tick it presses on. */
	private outAfter = 0;
	private felt: Readonly<ActionState> | null = null;
	private outAt = -1;
	/** What its meter is for (see METER): is it saving up, how much there was of it when it last looked, and whether it pays for the rest a tear or a clap is in (by the tick that ends). */
	private saving: boolean;
	private hadMeter = 0;
	private readonly deals = { tear: { until: -1, yes: false }, clap: { until: -1, yes: false } };
	/** Its own strike turned aside: the one it has decided about, and the frame it gets a guard up on (-1: it doesn't). */
	private asideFor: Readonly<ActionState> | null = null;
	private guardAt = -1;
	/** The blow it last felt on its guard, till when it keeps that up for the next of the string, and how long they're open after the last of one (0: no answer to it). */
	private blockedFor: Readonly<ActionState> | null = null;
	private guardTill = -1;
	/** Behind its guard, it means to come out through the rest of their string with a heavy blow (see THROUGH). */
	private through = false;
	private answerIn = 0;
	/** Getting out from behind a guard with little left of it: the way it's off, till it has gone (null: it isn't). */
	private leaving: { x: number; z: number } | null = null;
	/** Its own strike that last met one of theirs. */
	private clashedFor: Readonly<ActionState> | null = null;
	/** When it last turned a strike aside (one thrown before that is nothing to react to any more), and the parry it last decided what to do about. */
	private parriedAt = -100;
	private parriedFor: Readonly<ActionState> | null = null;
	/** What it was doing last tick, and when it last came out of being knocked about. */
	private wasDoing: ActionKind = "free";
	private freedAt = -100;
	/** Getting up: what to do as we rise, decided once per get-up, and until when. */
	private rising: { kind: "guard" | "jab" | "dodge" | "stand"; until: number } | null = null;
	private risingFor: Readonly<ActionState> | null = null;
	/** Standing over them as they get up: the tick they'll be up, and what to do then. */
	private wake: { rise: number; kind: "meaty" | "guard" | "grab" | "back"; done: boolean; dashed: boolean } | null =
		null;
	private wakeFor: Readonly<ActionState> | null = null;
	/** Where the last decision came from (for `doing`). */
	private note = "";
	/** The opponent was within reach last tick. */
	private wasInReach = false;
	/** Getting up or down to them, when they're on another level than it. */
	private readonly levels: UpAndDown;
	/** When it last went up on a roof to come down on them from (see ROOF). */
	private roofAt = -10000;
	/** Which side of a fire it goes round by (1: it turns left). */
	private fireSide = 1;
	/** Standing in one: the way it's getting out, and when it last was. */
	private fireOut: { way: number; tick: number } | null = null;
	/** Where it was a while ago, to notice being stuck. */
	private stuckAt: { x: number; z: number; tick: number } = { x: 0, z: 0, tick: 0 };

	constructor(
		seed: number,
		difficulty: Difficulty | AiLevel = "normal",
		private readonly world?: Surroundings,
	) {
		this.level = typeof difficulty === "string" ? AI_LEVELS[difficulty] : difficulty;
		this.rng = new Rng(seed ^ 0x5bd1e995);
		this.hands = new Hands(this.rng, world);
		this.hands.gone = (self, move) => this.gone(self, MOVES[move]);
		this.habits = new Habits(this.level.learn);
		this.delay = this.rng.int(this.level.reaction[0], this.level.reaction[1]);
		this.saving = this.rng.chance(METER.save);
		this.levels = new UpAndDown(world, new Rng(seed ^ 0x3c6ef372));
	}

	/** What it's up to, for debugging and the sparring report. */
	get doing(): string {
		if (this.defence) return `defending:${this.defence.kind}`;
		if (this.hands.busy) return "plan";
		if (this.intent) return this.intent.kind;
		return `idle:${this.note}`;
	}

	/** How good it is: one of the difficulties, or a level of its own (a named opponent's). */
	setDifficulty(difficulty: Difficulty | AiLevel): void {
		this.level = this.showing ? AI_SHOWCASE : typeof difficulty === "string" ? AI_LEVELS[difficulty] : difficulty;
	}

	get showcase(): boolean {
		return this.showing;
	}

	/** Showing off, or not (see AI_SHOWCASE). */
	set showcase(on: boolean) {
		if (on === this.showing) return;
		this.showing = on;
		if (on) this.level = AI_SHOWCASE;
	}

	/** What it has shown so far: the strings played to their end, and the rest of the set pieces. */
	get shownSoFar(): readonly string[] {
		return [...this.everShown];
	}

	/**
	 * What it has still to show, of everything on its list: every string
	 * played to its end, every set piece, every way of finishing a grab, the
	 * super hurl, and a tear through the air.
	 */
	get showcaseLeft(): string[] {
		const list = [
			...this.strings.whole.map((p) => p.inputs),
			...this.pieces,
			...SHOW_FINISHES,
			"finish:superHurl",
			"tear:air",
			"wallRun",
			"plummet",
			"springboard",
			"flip",
			"roll",
			"parry",
			"burst",
		];
		return list.filter((k) => !this.everShown.has(k) && !this.nowhere.has(k));
	}

	/** Carry on from what another has already shown (the same fighter, in the round before). */
	resume(shown: readonly string[], grabs = 0, aerials = 0): void {
		for (const k of shown) {
			this.shown.add(k);
			this.everShown.add(k);
		}
		this.grabsShown = grabs;
		this.aerialsShown = aerials;
	}

	/** How many grabs and aerial routines it has gone for (to hand on, with `shownSoFar`). */
	get turnsTaken(): readonly [number, number] {
		return [this.grabsShown, this.aerialsShown];
	}

	/** The strings its fighter can play (only its own hero's, of the heroes' own moves). */
	private get strings(): StringPools {
		return stringsFor(this.moveset);
	}

	/** What there is of the set pieces for its hero to show. */
	private get pieces(): readonly string[] {
		const all: readonly string[] = this.hops ? SHOW_PIECES_HOPS : SHOW_PIECES;
		return this.nowhere.size > 0 ? all.filter((k) => !this.nowhere.has(k)) : all;
	}

	/** How far its hero's way in reaches, and so how far off it likes to stand (see WAY_IN). */
	private get wayIn(): (typeof WAY_IN)[Moveset] {
		return WAY_IN[this.moveset];
	}

	think(self: Readonly<FighterState>, other: Readonly<FighterState>, props?: Readonly<Props>): InputFrame {
		return this.mindFires(self, this.carryOn(self, other, props));
	}

	/**
	 * What it was going to do, with its feet kept out of the fire: on the ground and only walking (or running, or
	 * dodging), it goes round whatever's burning (see FIRE_SHY); and standing in it, out by the shortest way. What else
	 * it presses is left alone: a blow thrown from the edge of a fire is as good as any other.
	 */
	private mindFires(self: Readonly<FighterState>, input: InputFrame): InputFrame {
		const w = this.world;
		const fires = w?.fires;
		if (!w || !fires?.list.length || w.rules?.harmlessFire) return input;
		const felt = (w.tick ?? 0) - fires.burnt[self.index] < FIRE.burn.every;
		// (Gathering its power in it: let that go, as it is, and have done with it.)
		if (felt && isOwnPower(self.action.kind)) {
			this.hands.cancel();
			return NEUTRAL;
		}
		// (Crouched for a jump, it can still walk.)
		const crouched = input.buttons & Button.Jump;
		if (self.action.kind !== "free" || !self.grounded || (input.buttons & ~(Button.Dodge | Button.Jump)) !== 0) {
			return input;
		}
		const near = (x: number, z: number) => this.fireAt(self, x, z, felt);
		const { x, z } = self.pos;
		const going = maths.hypot(input.moveX, input.moveZ);
		const want = maths.atan2(input.moveX, input.moveZ);
		const blocked = (a: number) =>
			w.solidAlong(self.pos, maths.sin(a), maths.cos(a), FIRE_SHY.room + self.def.radius) < FIRE_SHY.room;
		if (near(x, z) <= 0) {
			// (The way it set off in, till it's out: from the middle of one, they're all as good as each other.)
			const out = this.fireOut;
			this.note = "burning";
			if (out && this.tick - out.tick <= 2 && !blocked(out.way)) {
				out.tick = this.tick;
				return makeInput(maths.sin(out.way), maths.cos(out.way), crouched);
			}
			let best = 0;
			let most = Number.NEGATIVE_INFINITY;
			for (let k = 0; k < 16; k++) {
				const a = (k / 16) * Math.PI * 2;
				// (Whichever way is shortest, and of two as short, the way it was going.)
				const off = Math.min(FIRE_SHY.near, near(x + 0.9 * maths.sin(a), z + 0.9 * maths.cos(a)));
				const worth = (blocked(a) ? -1 : 0) + off + (going > 0.1 ? 0.2 * maths.cos(a - want) : 0);
				if (worth <= most) continue;
				most = worth;
				best = a;
			}
			this.fireOut = { way: best, tick: this.tick };
			return makeInput(maths.sin(best), maths.cos(best), crouched);
		}
		if (going < 0.1) return input;
		const steps = (input.buttons & Button.Dodge) !== 0 ? FIRE_SHY.dodge : FIRE_SHY.ahead;
		const clear = (a: number) => steps.every((d) => near(x + d * maths.sin(a), z + d * maths.cos(a)) >= FIRE_SHY.near);
		if (clear(want)) return input;
		for (let k = 1; k * FIRE_SHY.turn < Math.PI; k++)
			for (const side of [this.fireSide, -this.fireSide]) {
				const a = want + side * k * FIRE_SHY.turn;
				if (!clear(a) || blocked(a)) continue;
				// (Round the same side of it from one tick to the next.)
				this.fireSide = side;
				return makeInput(going * maths.sin(a), going * maths.cos(a), input.buttons);
			}
		return makeInput(0, 0, crouched);
	}

	/** How far somebody standing there would be from being burnt by what's alight (metres; it goes by what it has had time to see). */
	private fireAt(self: Readonly<FighterState>, x: number, z: number, felt = false): number {
		const fires = this.world?.fires;
		let least = Number.POSITIVE_INFINITY;
		for (const f of fires?.list ?? []) {
			if (f.age < this.delay && !felt) continue;
			least = Math.min(least, fires?.short(f, { x, y: self.pos.y, z }, self.def.radius) ?? least);
		}
		return least;
	}

	/** Would a dash get to them there: a clear way, and not through a fire? */
	private dashes(self: Readonly<FighterState>, to: Readonly<Vec3>, up?: number): boolean {
		return dashTo(self, to, this.world, up) && !this.fireOn(self, to);
	}

	/** Would going straight there take it through a fire? */
	private fireOn(self: Readonly<FighterState>, to: Readonly<Vec3>): boolean {
		if (!this.world?.fires?.list.length || this.world.rules?.harmlessFire) return false;
		const x = to.x - self.pos.x;
		const z = to.z - self.pos.z;
		const steps = Math.ceil(maths.hypot(x, z) / FIRE_SHY.near);
		for (let k = 1; k <= steps; k++) {
			if (this.fireAt(self, self.pos.x + (x * k) / steps, self.pos.z + (z * k) / steps) < FIRE_SHY.near) return true;
		}
		return false;
	}

	/** What it does this tick, but for minding where it puts its feet. */
	private carryOn(self: Readonly<FighterState>, other: Readonly<FighterState>, props?: Readonly<Props>): InputFrame {
		this.tick++;
		this.moveset = self.def.moveset;
		this.theirs = other.def.moveset;
		this.hops = self.def.airJump === true;
		this.armoured = self.def.armour === true;
		this.sight.record(this.tick, other);
		if (this.tick % 90 === 0) this.delay = this.rng.int(this.level.reaction[0], this.level.reaction[1]);
		const seen = this.sight.ago(this.delay);
		this.lastSeen = seen;
		this.habits.observe(seen);
		this.hands.throwChance = 0.04 + 0.06 * this.level.aggression;
		const away = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) || 1;
		const pace = seen.vel.x * (self.pos.x - seen.pos.x) + seen.vel.z * (self.pos.z - seen.pos.z);
		this.hands.rushed = pace / away > RUSHED;
		this.hands.busyThem = BUSY.has(seen.kind);
		this.hands.slipping = seen.kind === "dodge" || seen.kind === "roll" || seen.kind === "recover";

		const doing = self.action.kind;
		if (doing === "throwProp" || doing === "swing" || doing === "punt") this.threwAt = this.tick;
		if (doing === "swing" && self.action.landed) this.brokeOver = true;
		// (She has them in front of her, and it was she who brought them there.)
		if (doing === "lash" && self.action.landed) this.brokeOver = other.action.thrownOff === true;
		this.noteFinish(self);
		if (self.super < this.hadMeter - 0.1) this.saving = this.rng.chance(METER.save);
		this.hadMeter = self.super;
		if (self.action.kind === "attack" && self.action.move) this.thrown.add(self.action.move);
		// (Showing off: a string counts once its last move is on its way. With next to nothing of its own left to show,
		// it eases off, so the other has the room to show theirs.)
		if (this.showing) {
			this.noteShown(self);
			if (this.tick % 30 === 0) {
				this.level = this.showcaseLeft.length <= SHOW_FEW.ease ? AI_SHOWN_ALL : AI_SHOWCASE;
				for (const k of ONLY) {
					if (props && this.hands.nearestLiftable(self, props, 99, false, null, ONLY_WITH[k]) >= 0)
						this.nowhere.delete(k);
					else this.nowhere.add(k);
				}
			}
		}
		const breakOut = this.hands.escape(self, this.level.breakGrab);
		if (breakOut) {
			this.reset();
			return breakOut;
		}
		if (self.koed || other.koed) return NEUTRAL;
		const kind = self.action.kind;
		if (kind === "free" && KNOCKED.has(this.wasDoing)) this.freedAt = this.tick;
		if (isOwnPower(this.wasDoing) && (KNOCKED.has(kind) || kind === "launched")) this.spoilt++;
		else if (isOwnPower(kind) && self.action.connected) this.spoilt = 0;
		const flipped = kind === "free" && this.wasDoing === "recover";
		const broke = this.brokeOver && kind === "free";
		if (kind !== "swing" && kind !== "lash") this.brokeOver = false;
		this.wasDoing = kind;
		if (kind === "guard" && self.action.connected) this.parriedAt = this.tick;
		// (A blow either of them is still feeling: it needs no seeing.)
		if (self.hitStop > 0 || KNOCKED.has(kind) || (kind === "attack" && self.action.connected)) this.heatAt = this.tick;

		// Knocked about: what it can do about that.
		const back = this.getBack(self, other);
		if (back) return back;
		// The last of their string blocked, and they've still to get over it: into them.
		if (kind === "blockstun") this.feelOnGuard(self, other, seen);
		else if (this.answerIn > 0) {
			const answer = this.answerBlocked(self, other, seen);
			if (answer) return answer;
		} else if (this.through) {
			this.through = false;
			const through = this.comeThrough(self, other, seen, 1);
			if (through) return through;
		}
		const out = this.leaving ? this.leaveGuard(self) : null;
		if (out) return out;

		if (self.action.clashed) this.afterClash(self, seen);

		// Something coming at us? Reacting to it comes first.
		this.spotThreat(self, other, seen, props);
		if (this.defence) {
			const input = this.defend(self, other, seen);
			// (Crouched for a jump, waiting its moment: it stays crouched. Let go, it was up in the air when the moment came.)
			return input.buttons === 0 && self.jumpCharge > 0 ? { ...input, buttons: Button.Jump } : input;
		}

		// Something burning nearby is about to blow up: get clear of it first.
		const clear = props ? this.clearOfFire(self, props) : null;
		if (clear) return clear;

		const aimed = this.aimThrow(self);
		if (aimed) return aimed;
		const chasing = this.chaseUp(self, other);
		if (chasing) return chasing;
		const pursuing = this.pursue(self, other);
		if (pursuing) return pursuing;
		if (this.aerial) return this.aerialStep(self, other);
		// Something broken over them, or a scarf round them, and they're left reeling: straight in with a string.
		if (broke && other.grounded && this.rng.chance(this.level.comboFinish)) {
			this.intent = null;
			this.startFrom(self, this.strings.ground, false);
			return this.hands.play(self, other, props) ?? NEUTRAL;
		}
		// Out of a flip and upright in the air: down at them with something, as often as it's inclined to.
		if (flipped && !self.grounded && this.rng.chance(0.3 + 0.5 * this.level.aggression)) {
			this.airString(this.strings.air, 0);
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		const dropping =
			this.dropOn(self, other, seen) ??
			this.hopOver(self, seen) ??
			this.hopAfter(self, other) ??
			this.downAfter(self, other, props);
		if (dropping) return dropping;

		this.mountUp(self);
		this.afterClinch(self, seen);
		if (this.waitingAt >= 0 && this.nowUp(self, seen)) this.hands.cancel();
		const quicker = this.hands.crouching ? this.thinkBetter(self, other, seen, props) : null;
		if (quicker) return quicker;
		const playing = this.hands.play(self, other, props);
		if (playing) return playing;

		// They're well above or below: go up after them, or glide down to them.
		const level = this.changeLevel(self, other, seen);
		if (level) return level;

		if (self.action.kind === "getup") return this.wakeUp(self, other, seen);
		if (this.rising && this.tick < this.rising.until) return this.risingStep(self, other, seen);
		this.rising = null;
		if (self.action.kind === "blockstun") return this.behindGuard(self, other);
		if (self.action.kind === "guard") {
			// Parried them: punish the daze.
			if (self.action.connected) return this.punishParry(self, other);
			if (this.intent?.kind !== "guard") {
				this.note = "unguard";
				return this.tick < this.guardTill ? makeInput(0, 0, Button.Block) : NEUTRAL;
			}
		}
		if (self.action.kind === "knockdown") return this.quickRise(self);
		// The dodge a sprint starts with: Dodge stays held through it (let go, it would be pressed again
		// after, and that's another dodge), so it comes out of it running.
		if (self.action.kind === "dodge" && this.sprintedAt === this.tick - 1) {
			this.sprintedAt = this.tick;
			const dx = seen.pos.x - self.pos.x;
			const dz = seen.pos.z - self.pos.z;
			const d = maths.hypot(dx, dz) || 1;
			return makeInput(dx / d, dz / d, Button.Dodge);
		}
		if (self.action.kind !== "free" && self.action.kind !== "guard") {
			this.note = self.action.kind;
			return NEUTRAL;
		}
		return this.openPlay(self, other, seen, props);
	}

	/**
	 * Knocked down: get straight up (by pressing something) and not lie there
	 * to be stomped on, as often as this level defends itself, and as soon as
	 * its reactions allow.
	 */
	private quickRise(self: Readonly<FighterState>): InputFrame {
		const a = self.action;
		if (a !== this.downFor) {
			this.downFor = a;
			// (It has felt itself go down: it's on its way up as soon as it can react, or as soon as can be.)
			const lv = this.level;
			this.riseAt = this.rng.chance(Math.max(lv.defend, lv.recover))
				? this.rng.int(lv.reaction[0], lv.reaction[1] + 8)
				: -1;
		}
		this.note = "down";
		return this.riseAt >= 0 && a.frame >= this.riseAt ? makeInput(0, 0, Button.Dodge) : NEUTRAL;
	}

	private reset(): void {
		this.hands.cancel();
		this.defence = null;
		this.intent = null;
		this.aerial = null;
		this.guardTill = -1;
		this.answerIn = 0;
		this.leaving = null;
	}

	/**
	 * Knocked flying, in the middle of being hit, or its own strike turned
	 * aside: what there is to do about each. It feels the blow that did it at
	 * once, as anyone does; what comes next it can only guess at. Null when
	 * it's none of those.
	 */
	private getBack(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
		const a = self.action;
		const lv = this.level;
		if (a.kind !== "launched" && a.kind !== "hitstun" && a.kind !== "deflected") return null;
		// (Whatever it was about to do is off.)
		this.reset();
		if (a.kind !== "deflected") {
			const out = this.wayOut(self);
			if (out) return out;
		}
		if (a.kind === "launched") {
			// Turn it over (or roll out of the landing): once a flight, a little after it starts, at them or away.
			if (a !== this.flight) {
				this.flight = a;
				// (It felt the blow land: from then, as long as it takes to react. Showing off, every time while a
				// flip or a roll is still to be seen.)
				const keen = this.unseen("flip", "roll") ? 1 : lv.recover;
				this.flipAt = this.rng.chance(keen) ? this.tick + this.rng.int(lv.reaction[0], lv.reaction[1] + 4) : -1;
				// (With them right underneath, away: turning over only to come down on their fists is no way out.)
				const under = maths.hypot(other.pos.x - self.pos.x, other.pos.z - self.pos.z) < AI_RANGE.rush;
				this.flipWay = this.rng.chance(lv.aggression * (under ? 0.25 : 1)) ? 1 : -1;
			}
			this.note = "flying";
			if (this.flipAt < 0 || this.tick < this.flipAt) return NEUTRAL;
			const dx = other.pos.x - self.pos.x;
			const dz = other.pos.z - self.pos.z;
			const d = maths.hypot(dx, dz) || 1;
			return makeInput((dx / d) * this.flipWay, (dz / d) * this.flipWay, a.riseAsked ? 0 : Button.Dodge);
		}
		if (a.kind === "hitstun") {
			if (a !== this.struck) {
				this.struck = a;
				// The first blow of a combo: whether to try for it, and how far in. Then the blow it goes for.
				const keen = this.unseen("parry") ? 0.8 : lv.turn;
				if (self.comboHits <= 1) this.turnAfter = this.rng.chance(keen) ? this.rng.int(1, 2) : 0;
				this.turnAt = -1;
				const lands =
					self.turnTried || self.comboHits !== this.turnAfter || this.turnAfter === 0
						? null
						: this.nextLands(self, other);
				if (lands !== null) this.turnAt = this.tick + Math.max(1, lands - this.rng.int(1, PARRY.reeling - 1));
			}
			this.note = "hit";
			return this.tick === this.turnAt ? makeInput(0, 0, Button.Block) : NEUTRAL;
		}
		// Turned aside: a guard up as soon as that can be done, to meet what comes back, as often as it parries at all.
		if (a !== this.asideFor) {
			this.asideFor = a;
			const from = Math.round(a.duration * PARRY.guardFrom);
			this.guardAt = this.rng.chance(lv.parry) ? from + this.rng.int(0, 4) : -1;
		}
		this.note = "aside";
		return this.guardAt >= 0 && a.frame >= this.guardAt ? makeInput(0, 0, Button.Block) : NEUTRAL;
	}

	/**
	 * In the middle of being hit, and there's the meter to pay for a way out (see BURST). Whether it wants one is
	 * decided once a combo, as the first blow of it lands, and after how many; and then it takes it as long as it
	 * takes to react to anything to press for it. It feels each blow as it lands, so there's nothing to see.
	 */
	private wayOut(self: Readonly<FighterState>): InputFrame | null {
		const a = self.action;
		const lv = this.level;
		if (a !== this.felt) {
			this.felt = a;
			if (self.comboHits <= 1) {
				const low = self.hp < self.def.maxHp * METER.low;
				// (Showing off, it's to be seen once; and never at the cost of the super hurl that's still to be.)
				const keen = this.showcase
					? this.unseen("burst")
						? 1
						: 0
					: (this.saving && !low ? 0 : lv.burst) * (low ? METER.desperate : 1);
				this.outAfter = this.rng.chance(keen) ? this.rng.int(METER.after[0], METER.after[1]) : 0;
				this.outAt = -1;
			}
			if (this.outAfter > 0 && this.outAt < 0 && self.comboHits >= this.outAfter)
				this.outAt = this.tick + this.rng.int(lv.reaction[0], lv.reaction[1]);
		}
		if (this.outAt < 0 || this.tick < this.outAt || this.outAfter === 0) return null;
		this.outAfter = 0;
		if (!canBurst(self, { tick: this.now, freeSuper: this.freeSuper })) return null;
		this.note = "breaking out";
		return makeInput(0, 0, Button.Block | Button.Grab);
	}

	/** The fight's own tick, and whether the super meter's always full in it. */
	private get now(): number {
		return this.world?.tick ?? this.tick;
	}
	private get freeSuper(): boolean {
		return this.world?.rules?.freeSuper === true;
	}

	/** Showing off, with any of these never shown yet. */
	private unseen(...what: readonly string[]): boolean {
		return this.showcase && what.some((x) => !this.everShown.has(x));
	}

	/**
	 * Just out of being knocked about: covered up, if they're on top of it
	 * (see `coverUp`); or straight back at them, with something quick if
	 * they're still in reach, or on a dash if they aren't, as often as it's
	 * aggressive. Null if neither.
	 */
	private strikeBack(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		dist: number,
		props?: Readonly<Props>,
	): InputFrame | null {
		if (this.tick - this.freedAt > 3 || !self.grounded || this.hands.busy) return null;
		this.freedAt = -100;
		const through = this.comeThrough(self, other, seen, THROUGH.freed);
		if (through) return through;
		const covered = this.coverUp(self, dist);
		if (covered) return covered;
		const far = dist > this.wayIn.rush;
		if ((far && !this.dashes(self, seen.pos)) || !this.rng.chance(this.level.aggression)) return null;
		this.intent = null;
		this.note = "back at them";
		if (far) return this.dashAt(self, other, seen, props);
		const near = dist < AI_RANGE.close * 1.2;
		this.startFrom(
			self,
			this.strings.ground.filter((p) => (near ? this.quick(p) : p.inputs.startsWith("→"))),
		);
		return this.hands.play(self, other, props) ?? NEUTRAL;
	}

	/**
	 * Just out of being hit, and they're still on top of it: cover up before doing anything else (see COVER).
	 * It can't have seen the next blow start, so what's coming, and when, is a guess. Null if it doesn't.
	 * (Showing off, it never does: this is what keeps one button from beating it, and in a show it only gets
	 * in the way of what there is to see.)
	 */
	private coverUp(self: Readonly<FighterState>, dist: number): InputFrame | null {
		const lv = this.level;
		if (this.showcase || dist > COVER.within || !this.rng.chance(lv.defend * (lv.style?.guard ?? 1))) return null;
		this.intent = null;
		this.note = "cover";
		// (What it reckons is coming is what they'd begin with from there, whoever they are, and it goes by how long that
		// takes to land.)
		const { Punch: p, Kick: k } = startersOf(this.theirs).ground;
		const next = MOVES[this.rng.pick([p.neutral, p.toward, k.neutral])];
		if (this.rng.chance(this.turning(self, lv.parry))) {
			const at = this.tick + Math.max(0, next.startup - this.rng.int(1, PARRY_WINDOW - 3));
			this.defence = this.press("parry", at, at + PARRY_TAP + 4, 0, 0);
			return NEUTRAL;
		}
		this.blockFor(next, next.startup);
		return makeInput(0, 0, Button.Block);
	}

	/**
	 * With them on top of it and a light blow likely on its way: a heavy one of its own there and then, straight through
	 * that, for whoever can (see THROUGH). Null if it doesn't.
	 */
	private comeThrough(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		often: number,
	): InputFrame | null {
		const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
		const can = this.armoured && !this.showcase && dist < COVER.within && self.grounded;
		if (!can || (self.action.kind !== "free" && self.action.kind !== "guard")) return null;
		if (!this.rng.chance(often * (0.4 + this.level.aggression))) return null;
		this.defence = null;
		this.intent = null;
		this.note = "through it";
		this.startFrom(
			self,
			this.strings.ground.filter(
				(p) =>
					MOVES[p.moves[0] as MoveId].hitStop > LIGHT_STOP && (dist < AI_RANGE.close * 1.2 || p.inputs.startsWith("→")),
			),
		);
		return this.hands.play(self, other);
	}

	/** Is there little enough left of its guard to be going on with something else? (see GUARD_WEAR) */
	private tired(self: Readonly<FighterState>): boolean {
		return guardGone(self) >= GUARD_WEAR.from;
	}

	/** The chance it tries to turn a blow aside: this, and more with its guard nearly gone. */
	private turning(self: Readonly<FighterState>, chance: number): number {
		return this.tired(self) ? chance + (1 - chance) * GUARD_WEAR.parry * this.level.defend : chance;
	}

	/**
	 * Behind its guard with a blow just blocked: it holds it, and now and then
	 * lets go and presses again to parry the next of the string, on a guess at
	 * when that comes (see `nextLands`).
	 */
	private behindGuard(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const a = self.action;
		if (a !== this.struck) {
			this.struck = a;
			// (There's no turning one aside with a cover: it stays up.)
			const turns = !shielded(self) && this.rng.chance(this.turning(self, this.level.parry));
			const lands = turns ? this.nextLands(self, other) : null;
			this.turnAt = lands === null ? -1 : this.tick + Math.max(2, lands - this.rng.int(1, PARRY_WINDOW - 2));
		}
		return makeInput(0, 0, this.tick === this.turnAt - 1 ? 0 : Button.Block);
	}

	/**
	 * A blow of theirs on its guard. It knows which it was, having felt it, and so what there is to come: if the
	 * string can go on from there, the guard stays up for that, as often as it defends itself; and if that was
	 * the end of one, it knows how long they're left getting over it, and means to use it, as often as it
	 * punishes anything. With little left of its guard, it's rather out from behind it than there for the next.
	 */
	private feelOnGuard(self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): void {
		const a = self.action;
		// (Showing off, it lets a string run on: as for `coverUp`.)
		if (a === this.blockedFor || this.showcase) return;
		this.blockedFor = a;
		this.guardTill = -1;
		this.answerIn = 0;
		const by = other.action.kind === "attack" && other.action.move ? MOVES[other.action.move] : null;
		if (!by) return;
		const lv = this.level;
		const more = followsOf(other.def.moveset, by.id).map((c) => MOVES[c.to]);
		const next = more.map((m) => m.startup);
		this.through =
			this.armoured &&
			more.some((m) => m.hitStop <= LIGHT_STOP) &&
			this.rng.chance(THROUGH.guarding * (0.4 + lv.aggression));
		if (next.length > 0) {
			if (this.tired(self) && !shielded(self) && this.rng.chance(lv.defend * GUARD_WEAR.away)) {
				this.hands.cancel();
				this.defence = null;
				this.leaving = this.dodgeWay(self, seen, false);
			}
			// (As late as they're likely to press it.)
			else if (this.rng.chance(lv.defend))
				this.guardTill = this.tick + self.hitStop + 1 + Math.max(...next) + 2 * GUESS;
		} else if (this.rng.chance(this.tired(self) ? lv.punish + (1 - lv.punish) * GUARD_WEAR.punish : lv.punish)) {
			this.answerIn = Math.max(0, by.active + by.recovery - a.duration);
		}
	}

	/** Off, then: Dodge pressed and pressed again, so it comes out as soon as the blow on its guard lets go. */
	private leaveGuard(self: Readonly<FighterState>): InputFrame | null {
		const [way, k] = [this.leaving, self.action.kind];
		if (!way || (k !== "blockstun" && k !== "guard" && k !== "free")) {
			this.leaving = null;
			return null;
		}
		this.note = "out from behind it";
		return makeInput(way.x, way.z, this.tick % 4 < 2 ? Button.Dodge : 0);
	}

	/** Out of that: the quickest thing that will catch them still getting over it, if anything will. Null if not. */
	private answerBlocked(self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): InputFrame | null {
		const open = this.answerIn - 2;
		this.answerIn = 0;
		const k = self.action.kind;
		if ((k !== "free" && k !== "guard") || !self.grounded) return null;
		if (shielded(self)) {
			// (From behind a cover, it's that they get.)
			if (open < releaseFrame("cover")) return null;
			this.defence = null;
			return makeInput(0, 0, Button.Kick);
		}
		const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
		const near = dist < AI_RANGE.close * 1.2;
		const pool = this.strings.ground.filter(
			(p) =>
				p.moves.length >= 2 &&
				MOVES[p.moves[0] as MoveId].startup <= open &&
				(near ? !p.inputs.startsWith("←") : dist < this.wayIn.rush && p.inputs.startsWith("→")),
		);
		if (pool.length === 0) return null;
		this.defence = null;
		this.intent = null;
		this.note = "answer";
		this.startFrom(self, pool);
		return this.hands.play(self, other);
	}

	/**
	 * Its strike has met one of theirs, and whoever is quicker to carry on has it: so on with the quickest thing
	 * that can follow the one it threw, whatever it was going to do, and more of the string after that (as far as
	 * it gets with any: see `keepOf`). Nothing quick to follow it, and it's out of there: a dodge comes out of a
	 * strike that has met something at once, where a guard would be too late.
	 */
	private afterClash(self: Readonly<FighterState>, seen: Seen): void {
		const a = self.action;
		if (a === this.clashedFor) return;
		this.clashedFor = a;
		// (Showing off, a string is played as it was meant to be, or it isn't seen.)
		if (this.showcase && this.hands.busy) return;
		const lv = this.level;
		const follows = (id: MoveId) => [...followsOf(self.def.moveset, id)];
		const quickest = follows(a.move as MoveId).sort((p, q) => MOVES[p.to].startup - MOVES[q.to].startup)[0];
		if (quickest && MOVES[quickest.to].startup <= QUICK && this.rng.chance(lv.comboFinish)) {
			const steps: { button: number; move: MoveId }[] = [];
			for (let c: typeof quickest | undefined = quickest; c; ) {
				steps.push({ button: c.button === "Punch" ? Button.Punch : Button.Kick, move: c.to });
				const more = follows(c.to);
				c = more.length > 0 && this.rng.chance(lv.comboFinish) ? this.rng.pick(more) : undefined;
			}
			this.hands.carryOn(steps, lv.hitConfirm);
		} else if (this.rng.chance(lv.defend)) this.dodgeAt(self, seen, this.tick, true);
	}

	/**
	 * Having just felt a strike of theirs, hit or blocked: how many ticks on it
	 * reckons the next of the string lands. It goes by what can follow that one,
	 * pressed as soon as it can be or a little after: a guess at which, and at
	 * when. Null if nothing follows it.
	 */
	private nextLands(self: Readonly<FighterState>, other: Readonly<FighterState>): number | null {
		const by =
			other.action.kind === "attack" && other.action.move ? followsOf(other.def.moveset, other.action.move) : [];
		if (by.length === 0) return null;
		const next = MOVES[this.rng.pick(by).to];
		return self.hitStop + 1 + next.startup + this.rng.int(-GUESS, GUESS);
	}

	/**
	 * About to throw this as part of a string: have they gone, well out of its reach (see GONE)? It can only go by
	 * how they were when it last saw them and the way they were going. (Someone sent flying goes on that way until
	 * it lands, too.) And it doesn't always notice (`AiLevel.letGo`).
	 */
	private gone(self: Readonly<FighterState>, move: MoveDef): boolean {
		const seen = this.lastSeen;
		if (!seen) return false;
		// (Held on a blow that has just landed, they haven't gone anywhere yet.)
		const since = (Math.max(0, this.tick - seen.tick - seen.still) + (seen.grounded ? 0 : move.startup)) / 60;
		const x = seen.pos.x + seen.vel.x * since - self.pos.x;
		const z = seen.pos.z + seen.vel.z * since - self.pos.z;
		const reach = move.dive ? GONE.dive : reachOf(move);
		return maths.hypot(x, z) > reach + GONE.past && this.rng.chance(this.level.letGo);
	}

	/** A string that starts with something quick, from where it stands. */
	private quick(p: ComboPath): boolean {
		const first = MOVES[p.moves[0] as MoveId];
		const through = this.armoured && first.hitStop > LIGHT_STOP;
		return !p.inputs.startsWith("←") && first.startup <= (through ? QUICK_THROUGH : QUICK);
	}

	// ── Reacting ───────────────────────────────────────────────────────

	/** Look at what the opponent is doing (as seen, late) and decide whether to react. */
	private spotThreat(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		props?: Readonly<Props>,
	): void {
		if (this.defence) return;
		const k = self.action.kind;
		const covered = onTheArm(self.holdingKind) && (k === "carry" || k === "guard");
		const canAct = k === "free" || k === "guard" || k === "dash" || (k === "attack" && this.inRecovery(self));
		if ((!canAct && !covered) || !self.grounded) return;
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		const dist = maths.hypot(dx, dz) || 1;
		const lv = this.level;
		const late = this.tick - seen.tick;

		const thrown = props ? incoming(self, props) : null;
		if (covered) {
			this.behindCover(self, seen, dist, late, thrown);
			return;
		}
		if (thrown) {
			this.meetThrown(self, seen, thrown);
			return;
		}
		if (this.meetShade(self)) return;
		// Coming at us through the air (a jump, or an air strike on its way): up to meet them, and grab them out of it.
		if (this.antiAirGrab(self, seen, dist)) return;
		if (seen.action === this.reactedTo) return;

		// Sprinting straight at us: whatever they strike with off the run comes too fast to see coming, but the
		// run itself can be seen. Step aside as they arrive (or, less often, guard).
		const closing = (seen.vel.x * -dx + seen.vel.z * -dz) / dist;
		if (seen.kind === "free" && seen.grounded && closing > RUN_SEEN && dist < RUN_REACT) {
			this.reactedTo = seen.action;
			if (!this.rng.chance(lv.defend)) return;
			if (this.rng.chance(0.65)) this.dodgeAt(self, seen, this.tick, true);
			else this.blockFor(MOVES[STARTERS.run.Punch], 0);
			return;
		}

		// Dashing in at us: what comes out of it comes too fast to see, but the dash itself can be seen. (Dashing in
		// at them ourselves, we meet in the middle.)
		if (seen.kind === "dash") {
			this.reactedTo = seen.action;
			if (k === "dash" || dist > DASH.most || !this.rng.chance(lv.defend)) return;
			this.meetDash(self, other, seen, dist, late);
			return;
		}

		// (Thrown before it turned one aside: that was it. There's nothing to react to.)
		const over = seen.tick - seen.frame <= this.parriedAt;
		if (seen.kind === "attack" && !seen.connected && seen.move && !over) {
			this.reactedTo = seen.action;
			const move = MOVES[seen.move];
			if (dist > reachOf(move) + 0.4 && !seen.dashed) return;
			if (seen.charging) {
				// A charging strike: get out of its way, jab it before it's let go, or (worse) block it. (A jab doesn't
				// stop someone who comes on through one: see ARMOUR.)
				if (!this.rng.chance(lv.defend)) return;
				const stops = other.def.armour !== true;
				if (stops && dist < 1.5 && this.rng.chance(0.5))
					this.defence = this.press("jab", this.tick, this.tick + 2, 0, 0);
				else this.defence = this.press("back", this.tick, this.tick + 26, -dx / dist, -dz / dist);
				this.hands.cancel();
				return;
			}
			const untilActive = move.startup - seen.frame - late;
			if (untilActive < 1) {
				// Too late to see it coming: guard what's left of the string, sometimes.
				if (this.rng.chance(lv.defend * 0.5)) this.blockFor(move, untilActive);
				return;
			}
			if (!this.rng.chance(Math.min(0.97, lv.defend + 0.2 * this.habits.heavy))) return;
			this.hands.cancel();
			const parry = Math.min(0.95, (this.unseen("parry") ? 0.8 : lv.parry) + 0.3 * this.habits.heavy);
			if (this.rng.chance(this.turning(self, parry))) {
				// Press block just before it lands, inside the parry window.
				const lead = this.rng.int(1, PARRY_WINDOW - 3);
				const at = this.tick + Math.max(0, untilActive - lead);
				this.defence = this.press("parry", at, at + PARRY_TAP + 4, 0, 0);
			} else if (this.goesOver(move) && untilActive >= DUCK.low[0] && this.rng.chance(lv.duck)) {
				// Coming in high: under it, to be low as it arrives, and up out of it with something.
				const lead = this.rng.int(DUCK.low[0] + 1, DUCK.low[1] - move.active - 2);
				this.defence = this.press("duck", this.tick + Math.max(0, untilActive - lead), this.tick + 60, 0, 0);
			} else if ((this.tired(self) || knocksAway(move)) && this.rng.chance(this.tired(self) ? GUARD_WEAR.away : 0.5)) {
				this.dodgeAt(self, seen, this.tick + Math.max(0, untilActive - 4), false);
			} else {
				this.blockFor(move, untilActive);
			}
			return;
		}
		if (seen.kind === "swing" && seen.swung) {
			this.meetSwing(self, seen, seen.swung, dist, late);
			return;
		}
		if (seen.kind === "pounce" && dist < POUNCE.maxRange + 1) {
			this.reactedTo = seen.action;
			if (!this.rng.chance(lv.defend)) return;
			this.hands.cancel();
			// The leap comes at the end of the crouch: a strike or a dodge stops it.
			const leapIn = POUNCE.crouch - seen.frame - late;
			if (dist < 2.2) this.defence = this.press("jab", this.tick, this.tick + 2, 0, 0);
			else this.dodgeAt(self, seen, this.tick + Math.max(0, leapIn + 4), true);
			return;
		}
		if (isOwnPower(seen.kind)) {
			this.meetPower(self, seen, seen.kind, dist, late);
			return;
		}
		if (seen.kind === "stomp" && maths.hypot(dx, dz) < 3.2) {
			this.reactedTo = seen.action;
			if (!this.rng.chance(lv.defend)) return;
			this.hands.cancel();
			this.defence = this.press("back", this.tick, this.tick + 30, -dx / dist, -dz / dist);
			return;
		}
		if (seen.kind === "grab" && dist < 1.8 && lv.hitConfirm) {
			// A grab reaching in: a strike beats it, if in time.
			this.reactedTo = seen.action;
			if (seen.frame + late < 4 && this.rng.chance(lv.defend * 0.6)) {
				this.hands.cancel();
				this.defence = this.press("jab", this.tick, this.tick + 2, 0, 0);
			}
		}
	}

	/**
	 * Someone seen at their hero's own power. Gathering for it, from close to: hit them out of it. Arms wide for a
	 * thunderclap, brace for it (there's no telling when it comes). Fists up for a fault line, watch for them coming
	 * down: from then on it can be seen coming, and when it gets here goes by how far off they are and how fast it runs.
	 * Over it, if there's the time to get off the ground, or out of its way on a dodge, or behind a guard (see HOP). (And a
	 * scarf: `meetLash`.)
	 */
	private meetPower(self: Readonly<FighterState>, seen: Seen, what: OwnPower, dist: number, late: number): void {
		const lv = this.level;
		// (Its clock stops for as long as it's held, so once it's past there it's been let go.)
		const loose = seen.frame > GATHER.startup;
		const near = dist < 2.4 && !loose;
		if (what === "clap") {
			if (seen.connected || dist >= CLAP.reach[1]) return;
			this.reactedTo = seen.action;
			if (!this.rng.chance(lv.defend)) return;
			this.hands.cancel();
			// (Up in the air with it, they're out of a jab's reach.)
			if (near && seen.grounded && this.rng.chance(0.6)) {
				this.defence = this.press("jab", this.tick, this.tick + 2, 0, 0);
			} else this.defence = this.press("block", this.tick, this.tick + PARRY_TAP + 12, 0, 0);
			return;
		}
		if (what === "lash") {
			this.meetLash(self, seen, dist, near, loose, late);
			return;
		}
		if (!loose) {
			if (seen.action === this.gatherSeen) return;
			this.gatherSeen = seen.action;
			if (near) {
				if (!this.rng.chance(lv.defend * 0.6)) return;
				this.hands.cancel();
				this.defence = this.press("jab", this.tick, this.tick + 2, 0, 0);
				return;
			}
			const soon = Math.round(FAULT.startup + getsThere("fault", dist, 0) - seen.frame - late);
			if (soon < HOP.lead[0] || soon > 60 || !this.rng.chance(lv.defend * HOP.guess)) return;
			this.hands.cancel();
			this.defence = this.press("hop", this.tick + soon - this.rng.int(...HOP.lead), this.tick + 60, 0, 0);
			return;
		}
		this.reactedTo = seen.action;
		const power = seen.action.power ?? 0;
		const gets = getsThere("fault", dist, power);
		// (Out of its reach, or well to one side of the way it's going.)
		const off = (seen.pos.x - self.pos.x) * maths.cos(seen.facing) - (seen.pos.z - self.pos.z) * maths.sin(seen.facing);
		if (gets === Number.POSITIVE_INFINITY || Math.abs(off) > FAULT.half + self.def.radius + 0.4) return;
		const until = Math.round(FAULT.startup + gets - seen.frame - late);
		if (until < 0 || !this.rng.chance(lv.defend)) return;
		this.hands.cancel();
		if (until >= HOP.lead[0] && this.rng.chance(HOP.over)) {
			this.defence = this.press("hop", this.tick + until - this.rng.int(...HOP.lead), this.tick + 60, 0, 0);
		} else if (power >= FAULT.guardBreak || this.rng.chance(HOP.aside)) {
			this.dodgeAt(self, seen, this.tick + Math.max(0, until - this.rng.int(3, 7)), true);
		} else {
			this.defence = this.press("block", this.tick, this.tick + Math.max(PARRY_TAP + 2, until + 10), 0, 0);
		}
	}

	/**
	 * A scarf on its way, or about to be (see MEET_LASH). It's quick: tapped, it's here before much more has been seen than
	 * her hand going back, so it's answered for the moment it would come then; a longer one, as it's let go of, by
	 * whoever sees that in time.
	 */
	private meetLash(
		self: Readonly<FighterState>,
		seen: Seen,
		dist: number,
		near: boolean,
		loose: boolean,
		late: number,
	): void {
		const lv = this.level;
		if (!loose && seen.action === this.gatherSeen) return;
		if (loose) this.reactedTo = seen.action;
		else this.gatherSeen = seen.action;
		const gets = getsThere("lash", dist, loose ? (seen.action.power ?? 0) : 0);
		const never = gets === Number.POSITIVE_INFINITY;
		const off = (seen.pos.x - self.pos.x) * maths.cos(seen.facing) - (seen.pos.z - self.pos.z) * maths.sin(seen.facing);
		// (Out of its reach, or well to one side of the way it's going.)
		if (loose ? never || Math.abs(off) > LASH.wide + self.def.radius + 0.4 : dist > LASH.reach[1] + 1) return;
		if (!this.rng.chance(lv.defend)) return;
		const until = never ? 0 : Math.round(LASH.startup + gets - seen.frame - late);
		if (until < 0) return;
		this.hands.cancel();
		if (near && this.rng.chance(MEET_LASH.jab)) {
			this.defence = this.press("jab", this.tick, this.tick + 2, 0, 0);
		} else if (until >= DUCK.low[0] && this.rng.chance(lv.duck)) {
			const lead = this.rng.int(DUCK.low[0] + 1, DUCK.low[0] + 6);
			this.defence = this.press("duck", this.tick + Math.max(0, until - lead), this.tick + 60, 0, 0);
		} else if (until > 0 && this.rng.chance(lv.parry)) {
			const at = this.tick + Math.max(0, until - this.rng.int(1, PARRY_WINDOW - 3));
			this.defence = this.press("parry", at, at + PARRY_TAP + 4, 0, 0);
		} else if (until > 0 && this.rng.chance(MEET_LASH.aside)) {
			this.dodgeAt(self, seen, this.tick + Math.max(0, until - this.rng.int(2, 6)), true);
		} else {
			this.defence = this.press("block", this.tick, this.tick + (loose ? until + 10 : MEET_LASH.braced), 0, 0);
		}
	}

	/**
	 * Someone seen swinging what they've got in their hands: it's slower than a strike, and there's more of it. Turned
	 * aside in time, it's out of their hands; a bench or a post goes over someone who ducks; and what comes down from
	 * overhead can be stepped out from under. Or a guard, for what that's worth.
	 */
	private meetSwing(self: Readonly<FighterState>, seen: Seen, what: PropKind, dist: number, late: number): void {
		const lv = this.level;
		const s = swingOf(what);
		// (Out of its reach, even stepping in with it.)
		const reach = swingReach(what, 1, self.def.radius) + (FLOW.stepInSpeed * (s?.startup ?? 0)) / 60;
		if (!s || seen.connected || dist > reach + 0.3) return;
		this.reactedTo = seen.action;
		// (It gets to them about halfway through the frames it can land on.)
		const until = s.startup + Math.round(s.active * 0.45) - seen.frame - late;
		if (until < 1 || !this.rng.chance(lv.defend)) return;
		this.hands.cancel();
		if (this.rng.chance(lv.parry * 0.7)) {
			const at = this.tick + Math.max(0, until - this.rng.int(1, PARRY_WINDOW - 3));
			this.defence = this.press("parry", at, at + PARRY_TAP + 4, 0, 0);
		} else if (s.how === "round" && until >= DUCK.low[0] && this.rng.chance(0.3 + lv.duck)) {
			const lead = this.rng.int(DUCK.low[0] + 1, DUCK.low[0] + 4);
			this.defence = this.press("duck", this.tick + Math.max(0, until - lead), this.tick + 60, 0, 0);
		} else if (this.rng.chance(0.6)) {
			this.dodgeAt(self, seen, this.tick + Math.max(0, until - 7), s.how !== "round");
		} else {
			this.defence = this.press("block", this.tick, this.tick + until + 10, 0, 0);
		}
	}

	/**
	 * Someone seen dashing in: a blow thrown to be out as they arrive, down
	 * under theirs, a step to the side, or a guard brought up for it (late
	 * enough to turn it aside, if that's what it's trying for). When they'll be
	 * there it goes by how far off they were when it saw them, and how fast a
	 * dash is.
	 */
	private meetDash(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		dist: number,
		late: number,
	): void {
		const lv = this.level;
		this.hands.cancel();
		const there = Math.max(0, Math.round((dist - DASH.stop) / (dashSpeed(other) / 60)) - late);
		const at = (before: number) => this.tick + Math.max(0, there - before);
		const jab = MOVES.jab.startup;
		if (there >= jab && this.rng.chance(DASH_IN.meet)) {
			this.defence = this.press("jab", at(jab + this.rng.int(0, 2)), this.tick + 60, 0, 0);
		} else if (there >= DUCK.low[0] && this.rng.chance(lv.duck)) {
			this.defence = this.press("duck", at(this.rng.int(2, 5)), this.tick + 60, 0, 0);
		} else if (there >= DASH_IN.time && this.rng.chance(DASH_IN.aside)) {
			this.dodgeAt(self, seen, at(this.rng.int(4, 7)), true);
		} else if (this.rng.chance(lv.parry)) {
			const from = at(this.rng.int(0, PARRY_WINDOW - 2));
			this.defence = this.press("parry", from, from + PARRY_TAP + 4, 0, 0);
		} else this.defence = this.press("block", this.tick, this.tick + there + 16, 0, 0);
	}

	/**
	 * Seen off the ground and coming at us (or down on us), a little above:
	 * once a jump, as often as it defends itself (a little less), a hop up as
	 * high as they are and an air grab as they come into its hands (see
	 * PLUMMET). Showing off, while that's still to be seen, nearly always.
	 */
	private antiAirGrab(self: Readonly<FighterState>, seen: Seen, dist: number): boolean {
		if (seen.grounded || seen.jumps === this.antiAir || self.action.kind !== "free") return false;
		const air = seen.kind === "free" || (seen.kind === "attack" && seen.move !== null && MOVES[seen.move].air);
		const up = seen.pos.y - self.pos.y;
		if (!air || dist > 3.5 || up < 0.5 || up > 3) return false;
		const closing = (seen.vel.x * (self.pos.x - seen.pos.x) + seen.vel.z * (self.pos.z - seen.pos.z)) / dist;
		if (closing < 1 && seen.vel.y > 0) return false;
		this.antiAir = seen.jumps;
		const keen = this.showcase && !this.everShown.has("plummet") ? 0.9 : this.level.defend * 0.4;
		if (!this.rng.chance(keen)) return false;
		this.intent = null;
		this.hands.takeOff({ grab: true, crouch: Math.max(2, Math.min(30, Math.round((up - 0.6) * 15))) });
		return true;
	}

	/** Has it had time to see that coming, and is there still time to do something about it? (Asked once a throw.) */
	private seesThrown(on: Incoming): boolean {
		if (on.thrown === this.thrownAt) return false;
		// (The heave could be seen before it left their hands. And there's no reacting to what's here already.)
		if (this.now - on.thrown + releaseFrame(on.kind) < this.delay || on.lands <= this.delay * 0.25) return false;
		this.thrownAt = on.thrown;
		return true;
	}

	/**
	 * A manhole cover on its arm, and something on its way: up with it, if a cover stops that and it means to (see
	 * WITH_COVER).
	 */
	private behindCover(
		self: Readonly<FighterState>,
		seen: Seen,
		dist: number,
		late: number,
		thrown: Incoming | null,
	): void {
		const lv = this.level;
		const hold = (ticks: number) => {
			this.defence = this.press("block", this.tick, this.tick + Math.max(SHIELD.raise + 2, ticks), 0, 0);
		};
		if (thrown) {
			if (this.seesThrown(thrown) && this.rng.chance(lv.defend)) hold(thrown.lands + 14);
			return;
		}
		if (seen.action === this.reactedTo) return;
		if (seen.kind === "attack" && seen.move && !seen.connected) {
			const move = MOVES[seen.move];
			if (dist > reachOf(move) + 0.8 && !seen.dashed) return;
			this.reactedTo = seen.action;
			const until = seen.charging ? WITH_COVER.hold : move.startup - seen.frame - late + move.active + 10;
			if (this.rng.chance(lv.defend)) hold(until);
			return;
		}
		if (seen.kind === "swing" || seen.kind === "pounce" || seen.kind === "stomp" || isOwnPower(seen.kind)) {
			this.reactedTo = seen.action;
			if (dist < CLAP.reach[0] && this.rng.chance(lv.defend)) hold(WITH_COVER.hold);
			return;
		}
		// Only on their way in, so far: it waits for them behind it, or lets them have it (see `Hands.carrying`).
		const closing = ((self.pos.x - seen.pos.x) * seen.vel.x + (self.pos.z - seen.pos.z) * seen.vel.z) / dist;
		if (dist > WITH_COVER.near || (closing < RUSHED && seen.kind !== "dash")) return;
		this.reactedTo = seen.action;
		if (this.rng.chance(lv.defend * WITH_COVER.wait)) hold(WITH_COVER.hold);
	}

	/**
	 * Something they've thrown is on its way (see CATCH): decided about once a throw, and only when there's been time
	 * to see it. As often as it parries, a guard just in time, which catches it or turns it aside; something light,
	 * coming in high, it may go under; or it steps out of the way, or takes it on its guard.
	 */
	private meetThrown(self: Readonly<FighterState>, seen: Seen, on: Incoming): void {
		if (!this.seesThrown(on)) return;
		const lv = this.level;
		if (!this.rng.chance(lv.defend)) return;
		this.hands.cancel();
		const at = (before: number) => this.tick + Math.max(0, on.lands - before);
		if (this.rng.chance(lv.parry)) {
			const from = at(this.rng.int(1, PARRY_WINDOW - 3));
			this.defence = this.press("parry", from, from + PARRY_TAP + 4, 0, 0);
		} else if (on.high && on.lands >= DUCK.low[0] && this.rng.chance(lv.duck)) {
			this.defence = this.press("duck", at(this.rng.int(DUCK.low[0] + 1, DUCK.low[0] + 4)), this.tick + 60, 0, 0);
		} else if (on.low && on.lands >= OVER_SLUNG.lead[0] && this.rng.chance(OVER_SLUNG.often)) {
			const { crouch, lead } = OVER_SLUNG;
			this.defence = { ...this.press("hop", at(this.rng.int(...lead)), this.tick + 60, 0, 0), crouch };
		} else if (this.rng.chance(ASIDE)) this.dodgeAt(self, seen, at(5), true);
		else this.defence = this.press("block", this.tick, this.tick + on.lands + 14, 0, 0);
	}

	/**
	 * One of the other one's shades with a blow on its way (survival; see `SHADES_MET`). It's seen as late as anything
	 * else is, and decided about once: turned aside, the big one stepped out of the way of, fire ducked under, or taken on
	 * a guard (which comes round to face it by itself). True if it's doing something about one.
	 */
	private meetShade(self: Readonly<FighterState>): boolean {
		const shades = this.world?.crowd?.shades;
		if (!shades?.fair) return false;
		const on = shades.coming(self.index, self.pos, 1);
		if (!on) return false;
		const seen = Math.round(on.seen * 60);
		const lands = Math.round(on.lands * 60);
		const began = this.now - seen;
		if (seen < this.delay || lands < 3) return false;
		if (on.k === this.shadeMet.k && Math.abs(began - this.shadeMet.began) < 5) return false;
		this.shadeMet = { k: on.k, began };
		const lv = this.level;
		if (!this.rng.chance(lv.defend * SHADES_MET[on.kind])) return false;
		this.hands.cancel();
		const dx = on.x - self.pos.x;
		const dz = on.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		const at = (before: number) => this.tick + Math.max(0, lands - before);
		// (With their back to it there's only the guard, held long enough to come round.)
		const front = (maths.sin(self.facing) * dx + maths.cos(self.facing) * dz) / d > 0.5;
		if (front && this.rng.chance(lv.parry)) {
			const from = at(this.rng.int(1, PARRY_WINDOW - 3));
			this.defence = this.press("parry", from, from + PARRY_TAP + 4, 0, 0);
		} else if (on.kind === "slinger" && lands >= DUCK.low[0] && this.rng.chance(2 * lv.duck)) {
			this.defence = this.press("duck", at(this.rng.int(DUCK.low[0] + 1, DUCK.low[0] + 4)), this.tick + 60, 0, 0);
		} else if (on.kind !== "claw" && this.rng.chance(ASIDE)) {
			// Across the way it's coming, to whichever side there's room.
			const side = (this.world?.solidAlong(self.pos, -dz / d, dx / d, 3) ?? 3) >= 2 === this.rng.chance(0.75) ? 1 : -1;
			this.defence = this.press("dodge", at(7), at(7) + 1, (-dz / d) * side, (dx / d) * side);
		} else this.defence = this.press("block", this.tick, this.tick + lands + 8, 0, 0);
		this.defence.shade = true;
		return true;
	}

	/**
	 * An opponent on another level: up on a roof, upstairs, or down in the street from one. Get to them (see `UpAndDown`).
	 * One of them on top of something and the other right under it, they come apart (see STACKED). Null when they're near
	 * enough its own height.
	 */
	private changeLevel(self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): InputFrame | null {
		if (self.action.kind !== "free") {
			this.levels.stop();
			return null;
		}
		// (Someone it has knocked up in the air is on their way down again, and there's meeting them: see `meetInAir`.)
		if (seen.kind === "launched" && seen.action.popped) return null;
		const up = seen.pos.y - self.pos.y;
		const d = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) || 1;
		const stacked = Math.abs(up) > STACKED.up && Math.abs(up) < LEVELS.gap && d < STACKED.across;
		if (stacked && self.grounded && seen.grounded && !this.levels.onStairs(self.pos)) {
			// Up there, it comes down on them; down here, it gives them the room to come down.
			this.note = "stacked";
			if (up < 0) {
				this.airString(this.strings.air, this.rng.int(4, 12));
				return this.hands.play(self, other);
			}
			if (this.intent?.kind !== "back" && this.intent?.kind !== "circle") this.intent = { kind: "back", ticks: 40 };
			this.nextThink = this.tick + 40;
			return this.moveFor(self, other, seen, d);
		}
		const tears = this.canTear(self);
		const down = offFeet(seen.kind);
		const next = this.levels.next({ self, seen, down, tick: this.tick, tears, keen: this.level.aggression });
		if (!next) return null;
		this.hands.cancel();
		this.intent = null;
		if (next === "stomp") this.hands.stompFrom(this.rng.int(2, 6), this.rng.int(10, 24), OFF_ROOF.low);
		else if (next === "leap") this.airString(this.strings.air, this.rng.int(...OFF_ROOF.crouch));
		else if (next === "swoop") {
			this.hands.takeOff({ path: this.strings.glide[0], crouch: this.rng.int(...OFF_ROOF.crouch) });
		} else {
			this.note = this.levels.note;
			return next;
		}
		return this.hands.play(self, other) ?? NEUTRAL;
	}

	/** The way to the wall of a building to go up, and down off the roof of it at them, if there's one for that (see ROOF). */
	private roofBy(self: Readonly<FighterState>, seen: Seen): Foot | null {
		if (this.tick - this.roofAt < ROOF.rest * 60 || !seen.grounded) return null;
		const hurry = offFeet(seen.kind) || BUSY.has(seen.kind) ? 0 : ROOF.hurry;
		return this.levels.wallBy(self.pos, seen.pos, ROOF.within, ROOF.high, hurry);
	}

	/**
	 * A burning car or fuel drum within reach of its blast: run from it (as
	 * often as this level defends itself, and only once it has had time to
	 * notice the fire), dodging away at the last moment if still too close.
	 */
	private clearOfFire(self: Readonly<FighterState>, props: Readonly<Props>): InputFrame | null {
		const k = self.action.kind;
		if ((k !== "free" && k !== "guard") || !self.grounded) return null;
		let fire = -1;
		let near = Number.POSITIVE_INFINITY;
		let reach = 0;
		for (let i = 0; i < props.count; i++) {
			// (A box broken open goes off, too: through whoever's by it.)
			const live = props.crackling(i) >= 0;
			if ((!live && !props.burning(i)) || !props.present(i)) continue;
			const { explodes, shocks } = PROP_SPECS[props.kind(i)];
			const radius = (live ? shocks : explodes)?.radius ?? 0;
			const d = props.distanceTo(i, self.pos);
			if (d < radius + 1 && d < near) {
				fire = i;
				near = d;
				reach = radius;
			}
		}
		if (fire < 0) {
			this.fire = null;
			return null;
		}
		if (this.fire?.prop !== fire) {
			this.fire = { prop: fire, since: this.tick, runs: this.rng.chance(this.level.defend) };
		}
		if (!this.fire.runs || this.tick - this.fire.since < this.delay) return null;
		this.hands.cancel();
		this.intent = null;
		this.note = "fire";
		const p = props.position(fire);
		let x = self.pos.x - p.x;
		let z = self.pos.z - p.z;
		const d = maths.hypot(x, z) || 1;
		x /= d;
		z /= d;
		// Not into a wall: along it instead.
		if (this.world && this.world.solidAlong(self.pos, x, z, 2.5) < 1.5) [x, z] = [-z, x];
		// Still well inside the blast: a dodge covers the ground faster (and it can't touch them mid-dodge).
		const dodge = near < reach * 0.6 && k === "free" && this.tick % 24 === 0;
		return makeInput(x, z, dodge ? Button.Dodge : 0);
	}

	/** Does this strike come in high all the way (so that someone ducking is under it)? */
	private goesOver(move: MoveDef): boolean {
		const { at, to } = move.hitbox;
		return !move.air && (move.hits ?? 1) === 1 && Math.min(at[1], (to ?? at)[1]) >= DUCK.under;
	}

	private press(kind: Defence["kind"], pressAt: number, until: number, dirX: number, dirZ: number): Defence {
		return { kind, pressAt, until, dirX, dirZ };
	}

	private blockFor(move: MoveDef, untilActive: number): void {
		this.hands.cancel();
		const hits = (move.hits ?? 1) * (move.hitEvery ?? 0);
		// Hold through the hit, and a while longer in case the string goes on (never short enough to whiff a parry).
		const until = this.tick + Math.max(PARRY_TAP + 2, untilActive + move.active + hits + 10);
		this.defence = this.press("block", this.tick, until, 0, 0);
	}

	/** Dodge sideways (or away), at a given tick. */
	private dodgeAt(self: Readonly<FighterState>, seen: Seen, at: number, sideways: boolean): void {
		this.hands.cancel();
		const { x, z } = this.dodgeWay(self, seen, sideways);
		this.defence = this.press("dodge", at, at + 1, x, z);
	}

	/** Which way to dodge: to one side of where it saw them (or away from there), and not into a wall. */
	private dodgeWay(self: Readonly<FighterState>, seen: Seen, sideways: boolean): { x: number; z: number } {
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		let x = sideways ? -dz / d : -dx / d;
		let z = sideways ? dx / d : -dz / d;
		if (sideways && this.rng.chance(0.5)) {
			x = -x;
			z = -z;
		}
		return this.world && this.world.solidAlong(self.pos, x, z, 3) < 2 ? { x: -x, z: -z } : { x, z };
	}

	private defend(self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): InputFrame {
		const d = this.defence as Defence;
		const k = self.action.kind;
		// Hit anyway, grabbed, knocked down: the reaction is moot.
		if (k === "hitstun" || k === "launched" || k === "knockdown" || k === "held" || k === "stunned") {
			this.defence = null;
			return NEUTRAL;
		}
		if (this.tick < d.pressAt) return NEUTRAL;
		switch (d.kind) {
			case "parry":
			case "block": {
				if (k === "guard" && self.action.connected && d.kind === "parry") {
					// Parried: straight on to punishing (if it's them it parried, and not a shade).
					this.defence = null;
					return d.shade ? NEUTRAL : this.punishParry(self, other);
				}
				// (A power being gathered is still coming for as long as it's held.)
				const stillComing = (seen.kind === "attack" || isOwnPower(seen.kind)) && !seen.connected;
				if (this.tick >= d.until && this.tick >= this.guardTill && (!stillComing || d.kind === "parry")) {
					this.defence = null;
					return NEUTRAL;
				}
				return makeInput(0, 0, Button.Block);
			}
			case "dodge":
				this.defence = null;
				return makeInput(d.dirX, d.dirZ, Button.Dodge);
			case "duck":
				// Down, and (as often as it takes its chances) up out of it at them.
				this.defence = null;
				if (this.rng.chance(this.level.punish))
					this.startFrom(
						self,
						this.strings.ground.filter((p) => this.quick(p)),
					);
				return makeInput(0, 0, Button.Dodge);
			case "hop":
				// Up over it, and down at them with something if that brings them into reach.
				this.defence = null;
				this.airString(this.strings.air, d.crouch ?? 1);
				return this.hands.play(self, other) ?? NEUTRAL;
			case "jab":
				this.defence = null;
				return makeInput(0, 0, Button.Punch);
			case "back":
				if (this.tick >= d.until) this.defence = null;
				return makeInput(d.dirX, d.dirZ, 0);
		}
	}

	private inRecovery(self: Readonly<FighterState>): boolean {
		const a = self.action;
		if (a.kind !== "attack") return false;
		const move = MOVES[a.move as MoveId];
		return a.frame >= move.startup + move.active && !this.hands.busy;
	}

	// ── Punishing ──────────────────────────────────────────────────────

	/** The opponent's strike turned aside, and they're open for a moment: into them with something quick enough to catch it. */
	private punishParry(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		// (Once a parry: it's some ticks of the freeze before anything it presses comes out.)
		if (self.action === this.parriedFor) return NEUTRAL;
		this.parriedFor = self.action;
		if (!this.rng.chance(this.level.punish)) return NEUTRAL;
		const pool = this.strings.ground.filter((p) => p.moves.length >= 2 && this.quick(p));
		this.startFrom(self, pool);
		return this.hands.play(self, other) ?? NEUTRAL;
	}

	/**
	 * Crouched for a stomp, and they've left themselves open meanwhile, or got something up in their hands: in at them on
	 * a dash instead, if there's the time for it. (Anything that lands on them knocks it out of their hands; up in the
	 * air in front of them, it's what gets hit with it.)
	 */
	private thinkBetter(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		props?: Readonly<Props>,
	): InputFrame | null {
		if (this.showcase || seen.action === this.openingSeen) return null;
		const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
		const armed = seen.kind === "lift" || seen.kind === "carry";
		if (!armed && seen.kind !== "hitstun" && !this.opening(seen, dist)) return null;
		const left = seen.action.duration - seen.frame - (this.tick - seen.tick);
		if ((!armed && left <= dashTicks(self, dist)) || !this.dashes(self, seen.pos)) return null;
		this.openingSeen = seen.action;
		if (!this.rng.chance(this.level.punish)) return null;
		this.hands.cancel();
		this.intent = null;
		return this.dashAt(self, other, seen, props);
	}

	/** An opening they've left: a whiffed strike, a missed pounce, the crater after a stomp… */
	private opening(seen: Seen, dist: number): boolean {
		const late = this.tick - seen.tick;
		const k = seen.kind;
		if (k === "stunned" || k === "parryWhiff" || k === "pounceMiss" || k === "stompLand") return true;
		if (k === "deflected") return seen.action.duration - seen.frame - late > QUICK;
		// (Its tear has run into them, and left them reeling: see TEAR.reels.)
		if (k === "hitstun") return seen.action.thrownOff === true && seen.action.duration - seen.frame - late > QUICK;
		if (k === "grab" && seen.frame + late > 12) return dist < this.wayIn.rush;
		// (Her scarf has been all the way out, and found nobody.)
		if (k === "lash") {
			const now = seen.frame + late;
			return now > LASH.startup + LASH.swing + LASH.out && seen.action.duration - now > QUICK;
		}
		if (k === "attack" && seen.move && !seen.connected) {
			const move = MOVES[seen.move];
			const now = seen.frame + late;
			const left = totalFrames(move) - now;
			return now > move.startup + move.active && left > 8;
		}
		return false;
	}

	// ── Open play ──────────────────────────────────────────────────────

	private openPlay(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		props?: Readonly<Props>,
	): InputFrame {
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		const dist = maths.hypot(dx, dz) || 1;
		const lv = this.level;

		// They're down: stomp them, take a leg, drop on them, or wait by them for when they get up. (Seen
		// coming down near, they're as good as down: up, to come down on them as they land.)
		this.note = "open";
		const met = this.meetInAir(self, other, seen, props);
		if (met) return met;
		const landing = this.dropAsTheyLand(self, other, seen, dist);
		if (landing) return landing;
		const waiting = this.lieInWait(self, other, seen, props);
		if (waiting) return waiting;
		const armed = this.armUp(self, other, seen, dist, props);
		if (armed) return armed;
		if (seen.kind === "knockdown" || seen.kind === "getup" || seen.kind === "roll") {
			this.note = "down";
			return this.whileDown(self, other, seen, dist);
		}

		// Out of being knocked about ourselves: back at them.
		const back = this.strikeBack(self, other, seen, dist, props);
		if (back) return back;

		// An opening: go for it.
		if (seen.action !== this.openingSeen && this.opening(seen, dist) && dist < this.wayIn.rush + 0.4) {
			this.openingSeen = seen.action;
			if (this.rng.chance(lv.punish)) {
				this.intent = null;
				const pool = this.strings.ground.filter((p) =>
					dist < AI_RANGE.close ? !p.inputs.startsWith("←") : p.inputs.startsWith("→"),
				);
				this.startFrom(self, pool);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
		}

		// (From further off, on a dash, if they'll still be open when it gets there.)
		if (seen.action !== this.openingSeen && this.opening(seen, dist) && this.dashes(self, seen.pos)) {
			const left = seen.action.duration - seen.frame - (this.tick - seen.tick);
			if (left > dashTicks(self, dist)) {
				this.openingSeen = seen.action;
				if (this.rng.chance(lv.punish)) {
					this.intent = null;
					return this.dashAt(self, other, seen, props);
				}
			}
		}

		// What it threw has hit them from a way off: in after it, while they're still reeling, or on their way down.
		const hurled = this.tick - this.threwAt < AFTER_THROW && (seen.kind === "hitstun" || seen.kind === "launched");
		if (hurled && seen.action !== this.openingSeen && this.dashes(self, seen.pos)) {
			const left = seen.action.duration - seen.frame - (this.tick - seen.tick);
			if (seen.kind === "launched" || left > dashTicks(self, dist)) {
				this.openingSeen = seen.action;
				if (this.rng.chance(lv.punish)) {
					this.intent = null;
					return this.dashAt(self, other, seen, props);
				}
			}
		}

		// Our strike landed and we're free early (see FLOW): keep the pressure on with something else.
		const freed = self.noRepeat;
		if (freed && freed !== this.followedFor && this.tick < freed.until && !this.hands.busy) {
			this.followedFor = freed;
			const last = MOVES[freed.move];
			if (
				!last.launch &&
				!last.knockdown &&
				dist < this.wayIn.rush &&
				this.rng.chance(lv.comboFinish * lv.aggression)
			) {
				this.intent = null;
				const pool = this.strings.ground.filter(
					(p) =>
						p.moves[0] !== freed.move && (dist < AI_RANGE.close ? !p.inputs.startsWith("←") : p.inputs.startsWith("→")),
				);
				this.note = "follow";
				this.startFrom(self, pool);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
		}

		// They've just stepped into reach: that changes things, so think again now.
		const inReach = dist < AI_RANGE.close * 1.15;
		if (inReach && !this.wasInReach) this.nextThink = this.tick;
		this.wasInReach = inReach;

		if (this.intent && this.intent.ticks > 0 && this.tick < this.nextThink) {
			this.intent.ticks--;
			return this.moveFor(self, other, seen, dist);
		}
		this.nextThink = this.tick + this.rng.int(lv.thinkEvery[0], lv.thinkEvery[1]);
		const choice = this.choose(self, seen, dist, props);
		return this.doOption(choice, self, other, seen, dist, props);
	}

	/** Weigh every option and pick one, loosely. */
	private choose(self: Readonly<FighterState>, seen: Seen, dist: number, props?: Readonly<Props>): Option {
		const lv = this.level;
		const h = this.habits;
		const agg = lv.aggression * (self.hp < self.def.maxHp * 0.3 ? 0.75 : 1) * (seen.hp < seen.maxHp * 0.3 ? 1.25 : 1);
		// (Staggering out of a grab isn't guarding. Taken for it, by both of two whose grabs had met, a grab was the answer
		// every time, and they went on at that till the clock ran out.)
		const theyGuard = seen.kind === "guard" || (seen.kind === "blockstun" && !seen.action.apart);
		const theyCarry = seen.holding >= 0;
		// (A string at a guard: seldom, unless there's little left of it.)
		const ring = seen.covered ? WITH_COVER : null;
		const at = theyGuard ? (0.4 + (GUARD_WEAR.press - 0.4) * seen.worn) * (ring?.string ?? 1) : 1;
		// Coming at us: closing in fast, likely to swing.
		const closing = (seen.vel.x * (self.pos.x - seen.pos.x) + seen.vel.z * (self.pos.z - seen.pos.z)) / dist > 2;
		const wallBehindThem = this.wallBehind(seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
		const wallBehindMe = this.wallBehind(self.pos, self.pos.x - seen.pos.x, self.pos.z - seen.pos.z);
		const cornered = wallBehindMe < AI_RANGE.cornered;
		// A building not far behind them: knock them through it.
		const drive = this.buildingBehind(seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.drive;
		// A building just behind us: a hip throw puts them through it.
		const throwInto = this.buildingBehind(self.pos, self.pos.x - seen.pos.x, self.pos.z - seen.pos.z) < 4;
		const close = dist < AI_RANGE.close;
		// (The big moves: with them in the middle of something, and so not about to guard or get out of the way.)
		// Not a slow one in reach of what they've got in their hands, though; nor with something of its own on its way
		// to them, to be gone in after.
		const against = theyGuard ? BIG_MOVES.guarded : 1;
		const chance = (BUSY.has(seen.kind) ? BIG_MOVES.busy : 1) * against;
		const held = props && theyCarry && seen.kind === "carry" ? props.kind(seen.holding) : null;
		const under = held !== null && dist < swingReach(held, 1, self.def.radius) + UNDER;
		const stomp =
			NO_STOMP.has(seen.kind) || under || this.tick - this.threwAt < AFTER_THROW
				? 0
				: BIG_MOVES.stomp * agg * (STOOD.has(seen.kind) ? BIG_MOVES.busy : 1) * against;
		const w: Partial<Record<Option, number>> = {};
		// Up close it's rock-paper-scissors: a strike beats a grab, a guard beats a strike, a grab beats a guard.
		if (close) {
			w.string = (0.6 + agg) * at * (1 + 0.8 * h.grab) * (1 - 0.5 * h.guard);
			w.grab =
				0.45 *
				(0.5 + agg) *
				(1 + 2.5 * h.guard) *
				(theyGuard ? 2.2 * (ring?.grab ?? 1) : 1) *
				(1 - 0.6 * h.strike) *
				(wallBehindMe < 3 ? 1.5 : 1);
			w.guard =
				0.6 * (1.4 - agg) * (1 + 1.5 * h.strike) * (closing ? 1.6 : 1) * (theyGuard ? 0.3 : 1) * (theyCarry ? 0 : 1);
			w.back = 0.35 * (1.3 - agg) * (1 + h.grab) * (cornered ? 0.1 : 1);
			w.charge =
				0.15 *
				(1 + 2 * h.guard) *
				(1 - 0.6 * h.strike) *
				(wallBehindThem < AI_RANGE.wall ? 1.4 : 1) *
				(ring?.charge ?? 1);
			// Under whatever they throw next, on a hunch, and up out of it at them. (Not more against someone who never
			// stops: what it comes up into is the next blow of their string.)
			w.weave = 2.6 * lv.duck * (theyGuard ? 0.2 : 1) * (theyCarry ? 0 : 1);
			// Over their head, by whoever has a second jump to do it with, and at them from the far side.
			if (this.hops) w.jumpIn = HOP_AGAIN.close * (cornered ? HOP_AGAIN.out : 1);
		} else if (dist < this.wayIn.rush) {
			w.rush = 0.7 * (0.5 + agg) * at * (theyCarry ? 2 : 1);
			w.approach = 0.5 * (0.4 + agg) * (theyCarry ? 2 : 1);
			w.hover = 0.8 * (1.3 - agg) * (1 + h.strike);
			w.guard = 0.25 * (1 + h.strike) * (1.2 - agg);
			w.charge = 0.12 * (1 + 2 * h.guard) * (1 - 0.6 * h.strike);
			if (dist > 2.4) w.stomp = stomp;
			if (dist > 2.4) w.jumpIn = 0.3 * (1 - h.jump);
		} else {
			w.approach = 0.4 + agg;
			w.hover = 0.5 * (1.2 - agg);
			if (dist < 6) w.stomp = stomp;
			if (dist < 4.2) w.jumpIn = 0.25;
		}
		// (Up in the air at someone with a bench in their hands is asking for it.)
		if (theyCarry && w.jumpIn !== undefined) w.jumpIn *= 0.2;
		if (drive) {
			if (w.string !== undefined) w.string *= 1.4;
			if (w.rush !== undefined) w.rush *= 1.4;
			if (w.charge !== undefined) w.charge *= 2.5;
			if (w.hover !== undefined) w.hover *= 0.6;
		}
		if (throwInto && w.grab !== undefined) w.grab *= 2.5;
		if (!this.showcase && w.grab !== undefined && this.hurlReady(self)) w.grab *= METER.grab;
		// (A pounce comes down on someone on the ground, about level with it: not on someone in the air.)
		if (
			dist > POUNCE.minRange + 0.4 &&
			dist < POUNCE.maxRange - 0.5 &&
			seen.grounded &&
			Math.abs(seen.pos.y - self.pos.y) < 1
		) {
			w.pounce = BIG_MOVES.pounce * (1 + 2 * h.guard) * (1 - 0.5 * h.strike) * (1 - h.dodge);
		}
		// (Feet on the ground: nothing's picked up in mid-air, and walking to it isn't getting down to them.)
		if (
			props &&
			self.grounded &&
			dist > THROW.clearOf + 1.5 &&
			(this.hands.nearestLiftable(self, props, this.fetchReach, false, seen.pos) >= 0 ||
				this.hands.nearestKickable(self, seen.pos, props, this.kickReach) >= 0)
		) {
			// (The street is full of things to throw: having just thrown one, it comes in and fights for a while.)
			const rested = Math.min(
				1,
				Math.max(0, (this.tick - this.threwAt - THROW_REST[0]) / (THROW_REST[1] - THROW_REST[0])),
			);
			const thing = this.hands.nearestLiftable(self, props, this.fetchReach, false, seen.pos);
			const by = thing < 0 ? 1 : Math.max(0, 1 - props.distanceTo(thing, self.pos) / this.fetchReach);
			const { after, by: full, much } = FETCH.due;
			// (Showing off, what's still to be seen says whose turn it is.)
			const since = this.showcase ? 0 : (this.tick - Math.max(0, this.threwAt)) / 60;
			const due = Math.min(1, Math.max(0, (since - after) / (full - after)));
			w.fetch =
				(FETCH.near * by + (dist > FETCH.off ? FETCH.apart : 0)) *
				(FETCH.walk + (1 - FETCH.walk) * by) *
				rested *
				(1 + (much - 1) * due);
			// (Nor is it the first thing it thinks of, even with something right by it.)
			const first = !this.showcase && this.tick < FETCH_FIRST.ticks && !lv.signature?.options.includes("fetch");
			if (first) {
				const right = this.hands.nearestLiftable(self, props, FETCH_FIRST.near, false, seen.pos) >= 0;
				this.opensWith ??= this.rng.chance(right ? FETCH_FIRST.by : FETCH_FIRST.walk);
				if (!this.opensWith) {
					w.hover = (w.hover ?? 0) + w.fetch;
					w.fetch = 0;
				}
			}
		}
		// (Showing off, there's something it would go a good way for.)
		if (props && self.grounded && dist > THROW.clearOf + 1.5 && this.wanted(self, props)) {
			w.fetch = Math.max(w.fetch ?? 0, FETCH.near);
		}
		if (cornered && dist < 2.6) w.circle = 1.5;
		// A building's wall a few steps off with them not far: up it, and off it down on them (a Ricochet). The
		// more so backed against it.
		if (!this.showcase && self.grounded && dist > 2 && dist < 7) {
			const wall = this.hands.findWall(self, maths.atan2(self.pos.x - seen.pos.x, self.pos.z - seen.pos.z), 4);
			if (wall) w.aerial = Math.max(w.aerial ?? 0, 0.3 * (0.5 + agg));
		}
		if (
			self.grounded &&
			cornered &&
			dist < 5 &&
			this.buildingBehind(self.pos, self.pos.x - seen.pos.x, self.pos.z - seen.pos.z) < 2
		) {
			w.aerial = 0.5 * (0.5 + agg);
		}
		// Up a building close by, and down off the roof of it at them.
		if (
			!this.showcase &&
			self.action.kind === "free" &&
			dist > ROOF.from &&
			dist < ROOF.to &&
			this.roofBy(self, seen)
		) {
			w.roof = ROOF.keen * (0.5 + agg) * (theyCarry ? 0.5 : 1);
		}
		// A running strike: from far enough off for the run to count before it gets there (from not so far,
		// it runs out round them and in), more with a building behind them to put them through, or something
		// in their hands to knock out of them.
		if (self.grounded && dist > RUN_NEAR + 0.5 && dist < 18) {
			w.runUp = RUN_WEIGHT * (0.4 + agg) * (drive ? 1.5 : 1) * (theyCarry ? 1.5 : 1);
		}
		// Tearing through: straight at them from a little way off, now and then; and whenever something
		// solid stands between (a wall, a car), since through it is quicker than round it.
		if (self.grounded && this.canTear(self)) {
			if (dist > 3 && dist < 7.5) w.tear = BIG_MOVES.tear * agg * chance;
			const fx = (seen.pos.x - self.pos.x) / dist;
			const fz = (seen.pos.z - self.pos.z) / dist;
			if (this.world && dist > 2 && dist < 16 && this.world.solidAlong(self.pos, fx, fz, dist) < dist - 0.8) {
				w.tear = 0.5 + agg;
			}
		}
		// Its hero's own power, from where that gets to them, and more with something in their hands to knock out of them:
		// a thunderclap from a little way off or down at them out of a jump (see `clapsNow`), and up close with our back to a
		// wall, to make room; a fault line with their feet on the ground and no wall between; a scarf wherever they are,
		// with nothing at all between.
		if (self.grounded && this.canClap(self)) {
			const what = OWN_POWER[self.def.moveset];
			const own = OWN_MOVES[what];
			const first = this.showcase || this.tick > OWN_FIRST ? 1 : own.first;
			const more = (0.5 + agg) * first * (under ? 0.3 : theyCarry ? own.armed : 1) * this.wary;
			if (what === "clap") {
				const { along, down } = this.clapsNow(self, seen, dist);
				w.clap = (along + down) * more * against;
				if (close && cornered) w.clap = Math.max(w.clap, 0.3);
			} else if (
				dist > own.from &&
				dist < own.to &&
				(what === "fault" ? this.runsTo(self, seen, dist) : this.clearTo(self, seen.pos, dist))
			) {
				// (They're a while coming, those two: for someone who'll be a while at what they're doing, and not with
				// something they've just thrown on its way here, nor with them on theirs, or swinging at it already.)
				const thrown = seen.kind === "throwProp" || seen.kind === "punt";
				const at = !this.showcase && (this.hands.rushed || seen.kind === "attack");
				w.clap = thrown || at ? 0 : own.keen * more * against * (TIED.has(seen.kind) ? BIG_MOVES.busy : 1);
			}
		}
		// From some way off, up in the air: off a wall at them, or gliding in to swoop on them, now and then.
		if (!this.showcase && self.grounded && dist > 5.5 && dist < 14)
			w.aerial = Math.max(w.aerial ?? 0, 0.45 * (0.5 + agg));
		// Dashing in: from out of reach, with a clear way to them. (And then it isn't so keen on walking in, and
		// keener on the other things it does from out here.)
		if (seen.grounded && this.dashes(self, seen.pos)) {
			w.dash = (DASH_IN.keen + DASH_IN.aggressive * agg) * (drive ? 1.2 : 1) * (theyCarry ? 1.4 : 1);
			if (w.approach !== undefined) w.approach *= DASH_IN.walk;
			for (const o of ["fetch", "pounce", "runUp", "tear", "clap"] as const) {
				const x = w[o];
				if (x !== undefined) w[o] = x * DASH_IN.others;
			}
		}
		if (this.showcase) {
			// Showing off in the air, from far enough off to have somewhere to glide to (and again, until a
			// wall has been run up, the air torn through, and a swoop and a kick off a wall seen).
			if (self.grounded && dist > 5) {
				const unseen = [this.strings.wall[0], this.strings.glide[0]].some((p) => p && !this.everShown.has(p.inputs));
				// (There's more to see up close since the clinch and the floor came in: the air gets its turn too.)
				w.aerial = this.everShown.has("wallRun") && this.everShown.has("tear:air") && !unseen ? 0.2 : 2.4;
			}
			// (A kick off a wall still to be seen, and a wall to run up not far off: that, from nearer too.)
			const kick = this.strings.wall[0];
			if (self.grounded && dist > 2.5 && kick && !this.everShown.has(kick.inputs)) {
				const toward = maths.atan2(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
				if (this.hands.findWall(self, toward, 10)) w.aerial = Math.max(w.aerial ?? 0, 1.2);
			}
			// The meter's full: a grab now is the super hurl.
			if (this.hurlReady(self) && w.grab !== undefined) w.grab *= 3;
			// On top of them after a pounce: the elbows, while they're still to be seen.
			const rain = this.strings.mount[0];
			if (rain && !this.everShown.has(rain.inputs) && w.pounce !== undefined) w.pounce *= 3;
		}
		// Showing off: what hasn't been seen yet is far the likeliest thing to come next.
		if (this.showcase) {
			for (const o of new Set(this.pieces.filter((piece) => !this.shown.has(piece)).map(wayToShow))) {
				const x = o ? w[o] : undefined;
				if (o && x !== undefined) w[o] = Math.max(x, 0.25) * 5;
			}
			// A grab, while there's a way of finishing one still to be seen; a string, while there's one unplayed.
			// (Or the super hurl, with the meter full.)
			const finishes = SHOW_FINISHES.some((x) => !this.shown.has(x)) || !this.everShown.has("finish:superHurl");
			if (finishes && dist < AI_RANGE.close * 1.15 && self.grounded) w.grab = Math.max(w.grab ?? 0, 0.5) * 3;
			// (And from out of reach, in at them for one: see `dashAt`. There are six ways to finish one, and waiting to be
			// near enough for a grab, half the matches were over with some of them not seen.)
			if (this.finishDue && w.dash !== undefined) w.dash = Math.max(w.dash, 0.25) * SHOW_DASH;
			const unplayed = (o: "string" | "rush") =>
				this.strings.ground.some(
					(p) => (o === "rush") === p.inputs.startsWith("→") && this.whole(p) && !this.shown.has(p.inputs),
				);
			// A hop in, while there's an air string unplayed.
			if (this.strings.air.some((p) => this.whole(p) && !this.shown.has(p.inputs))) {
				w.jumpIn = Math.max(w.jumpIn ?? 0, 0.25) * (dist < 6 ? 5 : 1);
			}
			// A running strike, while there's a running string unplayed (and once they've all been seen, less).
			if (w.runUp !== undefined) w.runUp = this.runUnplayed ? Math.max(w.runUp, 0.25) * 5 : w.runUp * 0.3;
			if (w.string !== undefined && unplayed("string")) w.string *= 1.6;
			if (w.rush !== undefined && unplayed("rush")) w.rush *= 1.6;
			// (And the big ones it has shown make way for what it hasn't.)
			const still = new Set(this.showcaseLeft.map(wayToShow));
			for (const o of BIG) if (w[o] !== undefined && !still.has(o)) w[o] *= BIG_MOVES.shown;
			// (Nearly through it all: the last few of them before anything else. One charge, stopped each time it was
			// tried, was once all a fighter had left for a minute.)
			// (And no one way of them ahead of the others: with something to throw nearly always at hand, it went for that
			// two times in three, and the gliding, the clap and the rest waited till the time ran out.)
			const left = this.showcaseLeft;
			if (left.length <= SHOW_FEW.from) {
				const ways = [...new Set(left.map(wayToShow))].filter((o): o is Option => !!o && !!w[o]);
				const top = Math.max(0, ...ways.map((o) => w[o] ?? 0));
				for (const o of ways) w[o] = top * SHOW_FEW.push;
			}
		}
		// In the middle of an exchange: it stays in it (see EXCHANGE).
		if (!this.showcase && this.tick - this.heatAt < EXCHANGE.lasts) {
			const press = 1 + EXCHANGE.press * lv.aggression;
			const stand = 1 - EXCHANGE.stand * lv.aggression;
			for (const o of ["string", "rush", "dash", "approach"] as const) if (w[o] !== undefined) w[o] *= press;
			if (w.dash !== undefined) w.dash *= DASH_IN.exchange;
			for (const o of ["hover", "back", "circle", "fetch", "stomp"] as const) if (w[o] !== undefined) w[o] *= stand;
		}
		// Mixing it up: an attack it has just used, less likely again straight away (more so the more often); and one of
		// the big ones it hasn't done yet, the likelier the longer it's been.
		if (!this.showcase) {
			const { after, by, much } = BIG_MOVES.due;
			const due = 1 + (much - 1) * Math.min(1, Math.max(0, (this.tick / 60 - after) / (by - after)));
			for (const o of BIG) if (w[o] !== undefined && !this.did.has(o)) w[o] *= due;
			for (const o of this.lastAttacks) {
				const x = w[o];
				if (x !== undefined) w[o] = x * VARIETY.repeat;
			}
		}
		// Something burning on the way to them: nothing that goes straight through it.
		if (this.fireOn(self, seen.pos)) {
			delete w.tear;
			delete w.pounce;
		}
		// Still carrying a run: a strike now is a running one, and those can't be held to charge.
		if (self.grounded && runUp(self) > 0) delete w.charge;
		// Its hero's way of fighting, and its own (a named opponent's), on top of everything above. (Showing off, it's
		// what's still to be seen that counts.)
		const { style } = lv;
		const hero = this.showcase ? null : HERO_STYLE[this.moveset];
		if (style || hero) {
			for (const [o, x] of Object.entries(w) as [Option, number][]) w[o] = x * (hero?.[o] ?? 1) * (style?.[o] ?? 1);
		}
		// Its shades at them (survival): they do the work, and it comes in once they're down.
		if (this.leavesItToShades(self)) {
			for (const o of HOLD_OFF) if (w[o] !== undefined) w[o] *= SHADES_HOLD.attack;
			for (const o of ["hover", "back"] as const) if (w[o] !== undefined) w[o] *= SHADES_HOLD.wait;
		} else this.signatureDue(w, dist);
		return this.weighted(Object.entries(w) as [Option, number][]);
	}

	/** Has it enough shades of its own at them to hold off meanwhile? (See `SHADES_HOLD`.) */
	private leavesItToShades(self: Readonly<FighterState>): boolean {
		if (this.showcase) return false;
		return (this.world?.crowd?.shades.up((1 - self.index) as 0 | 1) ?? 0) >= SHADES_HOLD.from;
	}

	/**
	 * They're off their feet some way off, and its power gets to them there: gathered while they're down (see
	 * AS_THEY_RISE). When it's let go of goes by how they get up: `nowUp`.
	 */
	private lieInWait(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		props?: Readonly<Props>,
	): InputFrame | null {
		if (!offFeet(seen.kind)) {
			this.waitThought = false;
			this.waitSoon = false;
			return null;
		}
		const what = OWN_POWER[self.def.moveset];
		const best = AS_THEY_RISE[what];
		if (this.waitThought && !this.waitSoon) return null;
		if (this.showcase || seen.action.popped || !self.grounded || !this.canClap(self)) return null;
		// Where they'll come down, and when.
		const g = other.def.gravity;
		const up = Math.max(0, seen.pos.y - self.pos.y);
		const t = seen.kind === "launched" ? (seen.vel.y + Math.sqrt(maths.pow(seen.vel.y, 2) + 2 * g * up)) / g : 0;
		const to = { x: seen.pos.x + seen.vel.x * t, y: self.pos.y, z: seen.pos.z + seen.vel.z * t };
		const dist = maths.hypot(to.x - self.pos.x, to.z - self.pos.z) || 1;
		const open = what === "lash" ? this.clearTo(self, to, dist) : this.openGround(self, to, dist);
		if (dist < best.from || dist > best.to || !open) {
			this.waitSoon = false;
			return null;
		}
		if (!this.waitThought) {
			this.waitThought = true;
			this.waitSoon = this.rng.chance(best.often * this.wary * (this.leavesItToShades(self) ? SHADES_HOLD.attack : 1));
			if (!this.waitSoon) return null;
		}
		this.note = "lie in wait";
		const down = seen.kind === "launched" ? t * 60 + seen.still : -seen.frame;
		if (down - (this.tick - seen.tick) > best.before) return NEUTRAL;
		this.waitSoon = false;
		if (this.level.signature?.options.includes("clap")) this.sigAt = this.tick;
		this.intent = null;
		this.waitingAt = this.tick;
		this.did.add("clap");
		this.hands.chargeUp(Button.Clap, GATHER.startup + GATHER.max + 4);
		return this.hands.play(self, other, props) ?? NEUTRAL;
	}

	/** Gathered, and them on their way up again: time to let go, for it to be there as they are? */
	private nowUp(self: Readonly<FighterState>, seen: Seen): boolean {
		const a = self.action;
		const what = OWN_POWER[self.def.moveset];
		if (a.kind !== what || a.power !== undefined) {
			// (Not up yet, on the first tick or two; otherwise it's gone, or been knocked out of it.)
			if (this.tick > this.waitingAt + 2) this.waitingAt = -1;
			return false;
		}
		if (a.frame < GATHER.startup) return false;
		// (Still lying there or in the air, there's no telling yet.)
		if (seen.kind === "launched" || seen.kind === "knockdown") return false;
		const now = seen.frame + this.tick - seen.tick;
		const left =
			seen.kind === "getup"
				? seen.action.duration - now
				: seen.kind === "roll"
					? RECOVER.roll.safe - now
					: seen.kind === "recover"
						? RECOVER.flip.frames - now
						: 0;
		const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
		const gets = getsThere(what, dist, (a.charge ?? 0) / GATHER.max);
		// (Not before it would reach them, unless they're nearly here.)
		if (gets === Number.POSITIVE_INFINITY) return left <= 0 && dist <= this.wayIn.rush;
		return gets >= left + AS_THEY_RISE[what].after;
	}

	/**
	 * They're off their feet a good way off, and there's something to be had close by: time enough to have it in hand for
	 * when they're up. (Thought of once each time they go down. Showing off, it's the time to do what's still to be seen
	 * of what can be done with things: with them on their feet, they were at it before it got there.)
	 */
	private armUp(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		dist: number,
		props?: Readonly<Props>,
	): InputFrame | null {
		if (!offFeet(seen.kind)) return null;
		if (!props || seen.action === this.armedFor || !self.grounded) return null;
		const { from, within, fancy, over, here, stomp } = FETCH.down;
		const due = this.showcase && WITH_THINGS.some((k) => !this.everShown.has(k));
		if (this.showcase ? !due || dist < SHOW_ARM : dist < over || this.tick - this.threwAt < THROW_REST[0]) return null;
		const reach = this.showcase ? this.fetchReach : dist < from ? here : within;
		if (this.hands.nearestLiftable(self, props, reach) < 0) return null;
		this.armedFor = seen.action;
		// (Near enough to come down on them, it's as likely to do that, or something else: see `whileDown`.)
		if (!due && !this.rng.chance(dist < stomp.within ? stomp.fancy : fancy)) return null;
		this.intent = null;
		this.fetch(self, seen, props, reach);
		return this.hands.play(self, other, props) ?? NEUTRAL;
	}

	/**
	 * Something to hit them with: kicked at them from where it lies, if it's light and just about lies their way, or
	 * picked up. (Showing off, it's whichever of a kick, a swing and a throw is still to be seen.)
	 */
	private fetch(self: Readonly<FighterState>, seen: Seen, props: Readonly<Props>, reach = this.fetchReach): void {
		const light = this.hands.nearestKickable(self, seen.pos, props, this.kickReach);
		const show = this.showcase ? this.showcaseLeft : null;
		const coming = offFeet(seen.kind) ? null : seen.pos;
		const wanted = this.wanted(self, props);
		if (wanted) {
			this.hands.swings = 0;
			this.hands.covers = 1;
			this.hands.fetching = wanted.prop;
			return;
		}
		const heavy = this.hands.nearestLiftable(self, props, reach, show?.includes("swing"), coming);
		const { kick: often } = FETCH;
		const kick = show
			? show.includes("punt")
				? 1
				: show.includes("swing") || show.includes("fetch")
					? 0
					: 0.5
			: often;
		if (light >= 0 && (heavy < 0 || this.rng.chance(kick))) {
			this.hands.kickAt(light);
			return;
		}
		if (show) this.hands.swings = show.includes("swing") ? 1 : show.includes("fetch") ? 0 : 0.5;
		this.hands.fetching = heavy;
	}

	/**
	 * Showing off, with a bike still to be slung or a cover still to be held up (see ONLY_WITH): the nearest of whichever
	 * that is. With most of what it has shown already, however far off it is; till then, only if it's by.
	 */
	private wanted(self: Readonly<FighterState>, props: Readonly<Props>): { prop: number } | null {
		if (!this.showcase) return null;
		const left = this.showcaseLeft;
		const within = left.length <= SHOW_FEW.things ? ONLY_WITHIN : this.fetchReach;
		for (const k of ONLY) {
			if (!left.includes(k)) continue;
			const prop = this.hands.nearestLiftable(self, props, within, false, null, ONLY_WITH[k]);
			if (prop >= 0) return { prop };
		}
		return null;
	}

	/** How far it will go round something light to kick it at them: a step or two, but to show it, a good way. */
	private get kickReach(): number {
		return this.showcase && !this.everShown.has("punt") ? this.fetchReach : KICK_WALK;
	}

	/** How far off it looks for something to throw. */
	private get fetchReach(): number {
		return this.level.signature?.reach ?? 9;
	}

	/**
	 * A named opponent's own thing, gone too long without: that, if it can from here; if not, room for it (or in
	 * closer for it). Not while showing off.
	 */
	private signatureDue(w: Partial<Record<Option, number>>, dist: number): void {
		this.roomFor = false;
		const sig = this.level.signature;
		if (this.showcase) {
			// (All it has left to show needs room, and they're right there: a hop back, to where it can be done. Two of
			// them who never let go of each other had nothing new to show for the last eighty seconds of a match.)
			if (dist > SHOW_ROOM_FROM) return;
			// (With some of it left that needs room and some that doesn't, it's a turn of each: now and then, the hop.)
			const left = this.showcaseLeft;
			const far = left.filter((k) => dist < roomToShow(k)).length;
			if (far === 0 || (far < left.length && !this.rng.chance((SHOW_HOP * far) / left.length))) return;
			this.roomFor = true;
			w.back = Math.max(SIGNATURE.least, ...Object.values(w)) * SIGNATURE.push;
			return;
		}
		if (!sig || this.tick - this.sigAt < sig.every * 60) return;
		// (Ahead of whatever else it would have done.)
		const top = Math.max(SIGNATURE.least, ...Object.values(w));
		let can = false;
		for (const o of sig.options) {
			const x = w[o];
			if (x === undefined) continue;
			w[o] = Math.max(x, top) * SIGNATURE.push;
			can = true;
		}
		if (can) return;
		// Too near for it: a hop back, to where it can be done. Otherwise, in at them.
		this.roomFor = sig.options.some((o) => dist < (SIGNATURE.room[o] ?? 0));
		for (const o of this.roomFor ? (["back"] as const) : (["approach", "dash"] as const)) {
			w[o] = Math.max(w[o] ?? 0, top) * SIGNATURE.push;
		}
	}

	/**
	 * Pick one of several things by weight. The less whimsical the AI, the
	 * more it favours the heavier ones, but anything can come up.
	 */
	private weighted<T>(entries: readonly (readonly [T, number])[]): T {
		const sharp = 1 + (1 - Math.min(1, this.level.whim)) * 2;
		let total = 0;
		const ws = entries.map(([o, x]) => {
			const v = maths.pow(Math.max(0, x), sharp);
			total += v;
			return [o, v] as const;
		});
		let r = this.rng.next() * total;
		for (const [o, v] of ws) {
			r -= v;
			if (r <= 0) return o;
		}
		return (ws[ws.length - 1] as readonly [T, number])[0];
	}

	private doOption(
		o: Option,
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		dist: number,
		props?: Readonly<Props>,
	): InputFrame {
		const lv = this.level;
		this.intent = null;
		if (lv.signature?.options.includes(o)) this.sigAt = this.tick;
		if (o === "back" && this.roomFor) {
			// Room for its own thing (a run, a dash through, the air, a wave): a hop back, quicker than walking.
			this.roomFor = false;
			const dx = seen.pos.x - self.pos.x;
			const dz = seen.pos.z - self.pos.z;
			this.defence = this.press("dodge", this.tick, this.tick + 1, -dx / dist, -dz / dist);
			return this.defend(self, other, seen);
		}
		if (ATTACKS.has(o)) {
			this.lastAttacks.push(o);
			this.did.add(o);
			if (this.lastAttacks.length > VARIETY.attacks) this.lastAttacks.shift();
		}
		if (o === "aerial") {
			this.startAerial(self, seen);
			return this.aerialStep(self, other);
		}
		if (o === "roof") {
			const way = this.roofBy(self, seen);
			this.roofAt = this.tick;
			this.hands.cancel();
			if (way) this.levels.toRoof(this.tick, way);
			return this.changeLevel(self, other, seen) ?? NEUTRAL;
		}
		if (o === "runUp") {
			// (The hands see to the sprint: Dodge pressed from here, far off, and held until the strike.)
			this.hands.cancel();
			this.startString(this.pickString(this.strings.run, false));
			return this.hands.play(self, other, props) ?? NEUTRAL;
		}
		switch (o) {
			case "dash":
				return this.dashAt(self, other, seen, props);
			case "string":
			case "rush": {
				// (Showing off, the starters that step back are as good as any: they're all to be seen.)
				const pool = this.strings.ground.filter((p) =>
					o === "string"
						? !p.inputs.startsWith("←") || this.showcase || this.rng.chance(VARIETY.stepBack)
						: p.inputs.startsWith("→"),
				);
				const wall = this.wallBehind(seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.wall;
				const drive = this.buildingBehind(seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.drive;
				this.startFrom(self, pool, wall, drive);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
			case "grab":
				this.grabWith(self, seen);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			case "weave":
				this.defence = this.press("duck", this.tick, this.tick, 0, 0);
				return this.defend(self, other, seen);
			case "charge": {
				const button = this.rng.chance(0.5) ? Button.Punch : Button.Kick;
				const startup =
					MOVES[startersOf(self.def.moveset).ground[button === Button.Punch ? "Punch" : "Kick"].neutral].startup;
				// Harder AIs hold it to full power more often (and always with a building to send them through).
				const drive = this.buildingBehind(seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.drive;
				const full = drive || this.rng.chance(0.3 + 0.6 * lv.comboFinish);
				const hold = full ? CHARGE.max + this.rng.int(0, 4) : this.rng.int(12, CHARGE.max - 6);
				this.hands.chargeUp(button, startup + hold, true);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
			case "stomp":
				this.hands.stomp(
					this.rng.int(...BIG_MOVES.stompCrouch),
					this.rng.int(...BIG_MOVES.stompHold),
					0,
					true,
					this.hops && this.rng.chance(HOP_AGAIN.stomp),
				);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			case "pounce": {
				const dx = seen.pos.x - self.pos.x;
				const dz = seen.pos.z - self.pos.z;
				return makeInput(dx / dist, dz / dist, Button.Grab);
			}
			case "tear":
				return this.tearAt(self, (seen.pos.x - self.pos.x) / dist, (seen.pos.z - self.pos.z) / dist);
			case "clap": {
				// Up close it's a tap, to get them off us. From further off: held longer the further they are, and now and
				// then to full power (more often the better it is, and a clap when there's a building to put them through).
				const what = OWN_POWER[self.def.moveset];
				const own = OWN_MOVES[what];
				const { reach } = what === "fault" ? FAULT : what === "lash" ? LASH : CLAP;
				const drive =
					what === "clap" &&
					this.buildingBehind(seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.drive;
				if (what === "clap") {
					// Or from the air, down at them: whichever of the two is the more called for, the likelier.
					const { along, down } = this.clapsNow(self, seen, dist);
					if (down > 0 && this.rng.chance(down / (along + down))) {
						const { crouch, hold } = CLAP_ALOFT;
						this.hands.takeOff({ clap: this.rng.int(...hold), crouch: this.rng.int(...crouch) });
						return this.hands.play(self, other, props) ?? NEUTRAL;
					}
				}
				const near = dist <= own.from;
				const full = !near && (drive || this.rng.chance(own.full[0] + own.full[1] * lv.comboFinish));
				const least = Math.round(((dist + own.spare - reach[0]) / (reach[1] - reach[0])) * GATHER.max);
				const enough = Math.min(GATHER.max, Math.max(0, least));
				const more = Math.min(GATHER.max - 8, enough + own.over);
				const hold = near ? 0 : full ? GATHER.max + 4 : this.rng.int(enough, Math.max(enough, more));
				this.hands.chargeUp(Button.Clap, GATHER.startup + hold + 1);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
			case "fetch":
				if (props) this.fetch(self, seen, props);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			case "jumpIn": {
				// A hop their way, and an air string as they come into reach: from further off, a higher hop, for
				// the time in the air to get there (about 6 m/s along; a hop h high is in the air 2·√(2h/g)).
				const air = Math.max(0, dist - 1.6) / 6;
				const high = ((self.def.gravity * air * air) / 8) * 1.2;
				const crouch = Math.round(Math.min(40, Math.max(8, (high / self.def.jumpHeight) * fullJumpTicks(self.def))));
				const over = this.hops && (dist < AI_RANGE.close || this.rng.chance(HOP_AGAIN.past));
				this.airString(this.strings.air, crouch, over);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
			default:
				this.intent = { kind: o, ticks: this.rng.int(12, 40) };
				if (o === "hover") this.circleDir = this.herd(self, seen) ?? (this.rng.chance(0.5) ? 1 : -1);
				if (o === "approach") this.circleDir = this.herd(self, seen) ?? 0;
				if (o === "circle") this.circleDir = this.rng.chance(0.5) ? 1 : -1;
				return this.moveFor(self, other, seen, dist);
		}
	}

	/**
	 * How much it fancies a thunderclap now, from the ground and from the air (see CLAP_ALOFT). Neither with something
	 * they've thrown on its way here. From the ground, not with them on their way in, or at a power of their own, which
	 * would be here first; and more with a building behind them to send them through, or with them busy. In the air it's
	 * over all of that but a scarf, which would have it down, and whatever they've got in their hands to throw: there's no
	 * getting out of the way up there.
	 */
	private clapsNow(self: Readonly<FighterState>, seen: Seen, dist: number): { along: number; down: number } {
		if (seen.kind === "throwProp" || seen.kind === "punt") return { along: 0, down: 0 };
		const own = OWN_MOVES.clap;
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		const coming = -(seen.vel.x * dx + seen.vel.z * dz) / dist > RUSHED;
		const busy = BUSY.has(seen.kind);
		const drive = this.buildingBehind(seen.pos, dx, dz) < AI_RANGE.drive;
		const stands = dist > own.from && dist < own.to && !coming && !isOwnPower(seen.kind);
		const over = dist < CLAP_ALOFT.to && seen.kind !== "lash" && seen.kind !== "lift" && seen.holding < 0;
		// (Showing off, the one still to be seen.)
		const show = (what: string) => (this.unseen(what) ? 4 : 1);
		return {
			along: stands ? own.keen * (busy ? BIG_MOVES.busy : 1) * (drive ? 1.5 : 1) * show("clap") : 0,
			down: over ? CLAP_ALOFT.keen * (coming || busy ? CLAP_ALOFT.caught : 1) * show("clap:air") : 0,
		};
	}

	/** In at them on a dash, with a string for them when it gets there, or a grab (more against someone who guards a lot). */
	private dashAt(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		props?: Readonly<Props>,
	): InputFrame {
		this.note = "dash";
		// (More so one that likes to get hold of people anyway.)
		const grab = DASH_IN.grab * (1 + DASH_IN.guarded * this.habits.guard) * (this.level.style?.grab ?? 1);
		const hurl = this.showcase ? (this.finishDue ? SHOW_GRAB : 0) : this.hurlReady(self) ? METER.dash : 0;
		if (this.rng.chance(Math.min(0.75, Math.max(grab, hurl)))) this.grabWith(self, seen);
		else {
			const x = seen.pos.x - self.pos.x;
			const z = seen.pos.z - self.pos.z;
			const wall = this.wallBehind(seen.pos, x, z) < AI_RANGE.wall;
			const drive = this.buildingBehind(seen.pos, x, z) < AI_RANGE.drive;
			const pool = this.strings.ground.filter((p) => !p.inputs.startsWith("←"));
			this.startString(this.pickString(pool, wall, drive));
		}
		this.hands.dashIn();
		return this.hands.play(self, other, props) ?? NEUTRAL;
	}

	/** Choose a string from a pool: more damage is better, and a big finisher near a wall better still. */
	private pickString(pool: readonly ComboPath[], wall: boolean, drive = false): ComboPath {
		if (pool.length === 0) return this.strings.ground[0] as ComboPath;
		const lv = this.level;
		const last = this.lastSeen;
		const guarded = last?.kind === "guard" || (last?.kind === "blockstun" && !last.action.apart);
		const scored = pool.map((p) => {
			const last = ends(p);
			// (Damage counts, but not so much that the longest string always wins: see VARIETY.greed.)
			const worth = totalDamage(p) * comboPays(p.moves[0] as MoveId);
			let s = maths.pow(worth, VARIETY.greed) * maths.pow(lv.comboFinish, p.moves.length - 1);
			// (A spike puts them into the floor where they stand, at its feet to be stomped on: no use for a wall
			// behind them, but as good as anything without one.)
			if (last.spike) s *= 1.5;
			else if (knocksAway(last)) s *= wall ? 1.8 : 1.15;
			// A building behind them: finish with something that sends them flying through it. (A spike leaves
			// them at its feet to stomp on wherever they are: the building is neither here nor there.)
			if (drive) s *= flings(last) ? 3 : last.launch || last.knockback[0] >= 7 ? 1.5 : last.spike ? 1 : 0.7;
			// Its hero's own blows are its best: what it goes to when it can.
			if (last.only) s *= VARIETY.own;
			// And something it hasn't thrown yet this fight is worth a try.
			if (p.moves.some((m) => !this.thrown.has(m))) s *= VARIETY.untried;
			// A quick first hit is safer against someone who strikes a lot. (Or one it comes on through theirs with.)
			const first = MOVES[p.moves[0] as MoveId];
			s /= 1 + first.startup / (this.armoured && first.hitStop > LIGHT_STOP ? SHRUGS : 20);
			// (At a guard, something that comes down on it from overhead wears it twice as fast.)
			if (guarded && p.moves.some((m) => MOVES[m].pins)) s *= GUARD_WEAR.over;
			// Not the same again: a string it played lately, or one that opens or ends as the last did, less.
			s *= this.staleness(p);
			return [p, s] as const;
		});
		const best = Math.max(...scored.map(([, x]) => x));
		if (this.showcase) return this.freshString(pool);
		return this.weighted(scored.map(([p, x]) => [p, x / best] as const));
	}

	/** How much less it fancies a string for having played it, or one like it, lately (1: not at all). */
	private staleness(p: ComboPath): number {
		let x = 1;
		for (const was of this.lately) {
			if (was.inputs === p.inputs) {
				x *= VARIETY.again;
				continue;
			}
			if (was.moves[0] === p.moves[0]) x *= VARIETY.sameStart;
			if (ends(was) === ends(p)) x *= VARIETY.sameEnd;
		}
		return x;
	}

	/** How much less it fancies its own power for having been hit out of it (1: not at all). In a show it hasn't the time to mind. */
	private get wary(): number {
		return this.showcase ? 1 : maths.pow(OWN_SPOILT, this.spoilt);
	}

	/** Could it use its hero's own power right now (the last one was long enough ago, or it means to pay for it)? */
	private canClap(self: Readonly<FighterState>): boolean {
		return self.action.kind === "free" && (this.now >= self.clapRest || this.pays(self, "clap", self.clapRest));
	}

	/** Would a break in the street get to them, as it last saw them: on the ground there, level, and no wall in its way? */
	private runsTo(self: Readonly<FighterState>, seen: Seen, dist: number): boolean {
		if (!seen.grounded || Math.abs(seen.pos.y - self.pos.y) > FAULT.climbs) return false;
		return this.openGround(self, seen.pos, dist);
	}

	/** Would a scarf: nothing solid in the way of it at all? */
	private clearTo(self: Readonly<FighterState>, to: Readonly<Vec3>, dist: number): boolean {
		const x = (to.x - self.pos.x) / dist;
		const z = (to.z - self.pos.z) / dist;
		return (this.world?.solidAlong(self.pos, x, z, dist) ?? dist) >= dist - 0.6;
	}

	/** No building's wall between here and there? */
	private openGround(self: Readonly<FighterState>, to: Readonly<Vec3>, dist: number): boolean {
		const x = (to.x - self.pos.x) / dist;
		const z = (to.z - self.pos.z) / dist;
		return (this.world?.buildingAlong?.(self.pos, x, z, dist) ?? dist) >= dist;
	}

	/** Could it tear through right now (the last one was long enough ago, or it means to pay for it)? */
	private canTear(self: Readonly<FighterState>): boolean {
		return self.action.kind === "free" && (this.now >= self.tearRest || this.pays(self, "tear", self.tearRest));
	}

	/** Does it pay for one that's still resting (till that tick), out of its super meter? Decided once a rest. */
	private pays(self: Readonly<FighterState>, what: "tear" | "clap", until: number): boolean {
		const deal = this.deals[what];
		if (deal.until !== until) {
			deal.until = until;
			deal.yes = !this.showcase && !this.saving && this.rng.chance(METER.buy);
		}
		return deal.yes && superParts(self, this.freeSuper) >= SUPER.costs[what];
	}

	/**
	 * Showing off: tick off whatever it's seen to be doing right now. (Things
	 * count when they happen, not when they're decided on: a string once its
	 * last move is on its way, a throw once they're being thrown.)
	 */
	private noteShown(self: Readonly<FighterState>): void {
		const a = self.action;
		// (Into both: what's been seen this time round, and what's been seen at all.)
		const shown = {
			add: (k: string) => {
				this.shown.add(k);
				this.everShown.add(k);
			},
		};
		const showing = this.showingString;
		if (showing && a.kind === "attack" && a.move === showing.moves[showing.moves.length - 1]) {
			shown.add(showing.inputs);
			this.showingString = null;
		}
		if (a.kind === "attack") {
			if (a.power !== undefined) shown.add("charge");
			if (a.move && MOVES[a.move].air) shown.add("jumpIn");
		}
		if (a.kind === "throw") shown.add(a.hurl ? "finish:hurl" : "finish:throw");
		else if (a.kind === "takedown") shown.add("finish:takedown");
		else if (a.kind === "headbutt") shown.add("finish:headbutt");
		else if (isOwnFinish(a.kind)) shown.add("finish:own");
		else if (a.kind === "drive") shown.add("finish:drive");
		// (Once it has let go of them: the swing can be stopped, or be the end of the round.)
		else if (a.kind === "superHurl") {
			if (a.frame > SUPER_HURL.release) shown.add("finish:superHurl");
		} else if (a.kind === "legSmash") shown.add("legSmash");
		// (Once it has come down: it can be knocked out of the air on the way.)
		else if (a.kind === "stompLand") shown.add("stomp");
		else if (a.kind === "pounce") shown.add("pounce");
		// (Slung along the ground, that's what it was; and a cover is one thing held up, and another thrown.)
		else if (a.kind === "throwProp") {
			if (self.holdingKind) shown.add(PROP_SPECS[self.holdingKind].slung ? "sling" : "fetch");
		}
		// (Each once it's landing, or has gone: it can be hit out of it on the way.)
		else if (a.kind === "swing" && a.swung && a.frame > (swingOf(a.swung)?.startup ?? 0)) shown.add("swing");
		else if (a.kind === "punt" && a.connected) shown.add("punt");
		else if (a.kind === "tear" && a !== this.tearSeen) {
			// (On or off the ground as it's started: a dash along the street can run off a ledge.)
			this.tearSeen = a;
			shown.add(self.grounded ? "tear" : "tear:air");
		} else if (isOwnPower(a.kind) && a.connected) shown.add(a.aloft !== undefined ? "clap:air" : "clap");
		else if (a.kind === "plummet") shown.add("plummet");
		else if (a.kind === "duck") shown.add("weave");
		else if (a.kind === "dash") shown.add("dash");
		else if (a.kind === "recover") shown.add("flip");
		else if (a.kind === "burst") shown.add("burst");
		else if (a.kind === "roll") shown.add("roll");
		else if (a.kind === "guard" && a.connected) shown.add("parry");
		if (shielded(self) && self.shield >= 1) shown.add("cover");
		if (self.springs > 0) shown.add("springboard");
		if (self.airJumps > 0) shown.add("airJump");
		if (self.gliding) shown.add("aerial");
		if (self.wallRun && self.wallTicks > 8) shown.add("wallRun");
		// (A strike off a run, once one lands: it can be stepped out of, and often is.)
		if (a.runUp !== undefined && a.landed) shown.add("runUp");
		// (Seen them all: round again. The same for the ways of finishing a grab.)
		if (this.pieces.every((x) => this.shown.has(x))) for (const x of this.pieces) this.shown.delete(x);
		if (SHOW_FINISHES.every((x) => this.shown.has(x))) {
			for (const x of SHOW_FINISHES) this.shown.delete(x);
			this.shown.delete("finish:superHurl");
		}
	}

	/**
	 * Showing off: a whole string from the pool that it hasn't played to its
	 * end yet, if there's one to be had (and once they've all been played,
	 * round again).
	 */
	private freshString(from: readonly ComboPath[]): ComboPath {
		// (From close in, the starters that step back are to be seen too, wherever the choice came from.)
		const close = from.some((p) => p.context === "ground" && !p.inputs.startsWith("→"));
		const pool = close ? [...new Set([...from, ...this.strings.ground.filter((p) => p.inputs.startsWith("←"))])] : from;
		const whole = pool.filter((p) => this.whole(p));
		const fresh = whole.filter((p) => !this.shown.has(p.inputs));
		if (whole.length > 0 && fresh.length === 0) for (const p of whole) this.shown.delete(p.inputs);
		return this.rng.pick(fresh.length > 0 ? fresh : whole.length > 0 ? whole : pool);
	}

	/**
	 * Grab them, meaning to finish it the way that suits (see `finishFor`);
	 * after a takedown, now and then, down on them with a floor strike while
	 * they lie there (it knows it put them down, and where).
	 */
	private grabWith(self: Readonly<FighterState>, seen: Seen): void {
		const { button, aim } = this.finishFor(self, seen);
		this.hands.grab(button, aim ?? undefined);
		if (button !== Button.Kick) return;
		const floor = this.strings.floor;
		const unshown = floor.filter((p) => !this.shown.has(p.inputs));
		const keen = this.showcase ? (unshown.length > 0 ? 1 : 0.3) : 0.5 * this.level.comboFinish * this.level.aggression;
		if (floor.length === 0 || !this.rng.chance(keen)) return;
		const path = this.showcase ? this.freshString(floor) : this.pickString(floor, false);
		this.hands.andThen(path);
		this.noteString(path);
	}

	/**
	 * How to finish a grab, and where to aim it. Up close, with judgement:
	 * a hip throw (into a wall behind us, if there is one), a takedown, the
	 * headbutt to daze them for a string (less once it has lately: a second
	 * only staggers), its hero's own for damage that leaves it safe, and a Wall
	 * Drive into something solid near (a building's wall, most of all, to
	 * put them through it; more in a corner), or a tackle in the open
	 * (from on top of them, the elbows). Not the way it did last time, if it
	 * can help it (see `VARIETY.finish`). Showing off: whichever way hasn't
	 * been seen yet.
	 */
	private finishFor(
		self: Readonly<FighterState>,
		seen: Seen,
	): { button: number; aim: { x: number; z: number } | null } {
		const drive = this.driveAim(self);
		if (this.showcase) {
			const unseen = FINISH_BUTTONS.filter((_, i) => !this.shown.has(SHOW_FINISHES[i] as string));
			// (The first of those not yet seen; then the one that puts them down in front of it, while there's a floor
			// strike still to be seen; and all seen, each in turn.)
			const floor = this.strings.floor.some((p) => !this.shown.has(p.inputs));
			const next = floor ? Button.Kick : FINISH_BUTTONS[this.grabsShown++ % FINISH_BUTTONS.length];
			const button = (unseen[0] ?? next) as number;
			return { button, aim: button === Button.Dodge ? (drive?.aim ?? null) : null };
		}
		const lv = this.level;
		const away = { x: self.pos.x - seen.pos.x, z: self.pos.z - seen.pos.z };
		// A hip throw lands them behind us: into the wall, if there is one.
		const wallBehindMe =
			this.wallBehind(self.pos, away.x, away.z) < 3 || this.buildingBehind(self.pos, away.x, away.z) < 4;
		const dazes = this.tick >= this.headbuttAt + CLINCH.rest;
		const w: [AiFinish, number][] = [
			// (And into a car, a post or a window, if there's one there to be thrown into.)
			["throw", this.thingBy(self) ? THROWN_INTO : wallBehindMe ? 1.5 : 0.8],
			["takedown", 0.8],
			// (Dazed, they're open to a string it can count on finishing: the better it finishes them, the more.)
			["headbutt", (0.4 + 0.6 * lv.comboFinish) * (dazes ? 1 : 0.3)],
			// (Damage with no opening left after it: the more careful it is, the more.)
			["own", 0.55 + 0.4 * (1 - lv.aggression)],
			[
				"drive",
				drive
					? 0.75 * (0.5 + lv.aggression) * (drive.building ? 1.4 : 1) * (drive.corner ? 1.3 : 1)
					: 0.3 * lv.comboFinish,
			],
		];
		const style = lv.style;
		const theirs = HERO_STYLE[self.def.moveset];
		for (const e of w) {
			for (const was of this.lastFinishes) if (was === e[0]) e[1] *= VARIETY.finish;
			e[1] *= (theirs[e[0]] ?? 1) * (style?.[e[0]] ?? 1);
		}
		const way = this.weighted(w);
		const button = (FINISH_BUTTONS[SHOW_FINISHES.indexOf(`finish:${way}` as (typeof SHOW_FINISHES)[number])] ??
			Button.Punch) as number;
		return { button, aim: way === "drive" ? (drive?.aim ?? null) : null };
	}

	/** The way to the nearest thing for a hip throw to finish on (see THROW_ONTO), if there's one by them. */
	private thingBy(self: Readonly<FighterState>): { x: number; z: number } | null {
		const world = this.world;
		if (!world?.ontoAlong) return null;
		let near: number = THROW_ONTO.near;
		let aim: { x: number; z: number } | null = null;
		for (let i = 0; i < 24; i++) {
			const a = (i / 24) * Math.PI * 2;
			const x = maths.sin(a);
			const z = maths.cos(a);
			const far = world.ontoAlong(self.pos, x, z, near);
			if (far >= near) continue;
			near = far;
			aim = { x, z };
		}
		if (aim || world.rules?.harmlessFire) return aim;
		// (Or fuel it has seen burning, about where a throw puts them down.)
		for (const f of world.fires?.list ?? []) {
			const x = f.at.x - self.pos.x;
			const z = f.at.z - self.pos.z;
			const d = maths.hypot(x, z);
			if (f.prop >= 0 || f.age < this.delay || Math.abs(d - HIP_THROW.lands) > FIRE.fuel.radius * 0.8) continue;
			return { x: x / d, z: z / d };
		}
		return aim;
	}

	/**
	 * A Wall Drive from here: the way to the nearest solid thing within its
	 * run (a building's wall before anything else near as near: through it
	 * they go), and whether that is a building's wall, and whether it's
	 * backed into a corner (something solid near on two sides). Null with
	 * nothing near enough, or no way of telling.
	 */
	private driveAim(
		self: Readonly<FighterState>,
	): { aim: { x: number; z: number }; building: boolean; corner: boolean } | null {
		const world = this.world;
		if (!world) return null;
		let best: { aim: { x: number; z: number }; building: boolean } | null = null;
		let bestD = DRIVE_REACH;
		let sides = 0;
		for (let i = 0; i < 16; i++) {
			const ang = (i / 16) * Math.PI * 2;
			const x = maths.sin(ang);
			const z = maths.cos(ang);
			const d = world.solidAlong(self.pos, x, z, DRIVE_REACH);
			const b = world.buildingAlong?.(self.pos, x, z, DRIVE_REACH) ?? DRIVE_REACH;
			// (A quarter of the way round: one of four sides.)
			if (i % 4 === 0 && Math.min(d, b) < DRIVE_REACH * 0.6) sides++;
			const building = b <= d + 0.3;
			const score = Math.min(d, b) - (building ? 1.5 : 0);
			if (Math.min(d, b) < DRIVE_REACH && score < bestD) {
				bestD = score;
				best = { aim: { x, z }, building };
			}
		}
		return best ? { ...best, corner: sides >= 2 } : null;
	}

	/** Showing off: is there a way of finishing a grab that hasn't been seen at all yet? */
	private get finishDue(): boolean {
		return SHOW_FINISHES.some((x) => !this.everShown.has(x));
	}

	/** Showing off: is there a running string it has still to play to its end (this time round)? */
	private get runUnplayed(): boolean {
		return this.strings.run.some((p) => this.whole(p) && !this.shown.has(p.inputs));
	}

	/** Is this the whole of a string (nothing of its fighter's follows its last move), and not just the start of a longer one? */
	private whole(p: ComboPath): boolean {
		return isWhole(p, this.moveset);
	}

	/**
	 * Start a string from a pool, chosen as `pickString` does. Still sprinting
	 * with the run counting, a strike pressed now would be a running one: then
	 * it's one of the running strings instead.
	 */
	private startFrom(self: Readonly<FighterState>, pool: readonly ComboPath[], wall = false, drive = false): void {
		const running = self.grounded && runUp(self) > 0 && (self.prevButtons & Button.Dodge) !== 0;
		this.startString(this.pickString(running ? this.strings.run : pool, wall, drive));
	}

	/** Start a string, dropping the end of it as a less practised player would. */
	private startString(path: ComboPath): void {
		this.hands.string(path, this.keepOf(path), this.level.hitConfirm);
		this.noteString(path);
	}

	/** How much of a string it plays: as far as it gets before it drops the rest (as a less practised player would). */
	private keepOf(path: ComboPath): number {
		let keep = 1;
		while (keep < path.moves.length && (this.showcase || this.rng.chance(this.level.comboFinish))) keep++;
		return keep;
	}

	/** A string started: the one it's showing, and one of those it has played lately. */
	private noteString(path: ComboPath): void {
		this.showingString = this.showcase ? path : null;
		this.lately.push(path);
		if (this.lately.length > VARIETY.strings) this.lately.shift();
	}

	/**
	 * In the air from some way off: decide how. Off a building's wall at
	 * them, if one's near (a Ricochet), or up and gliding in to swoop on them
	 * (a Stoop). Showing off, it's whatever of those hasn't been seen, or a
	 * high jump (off a wall, if one's near) and a glide over to them, to
	 * finish with an air string, a stomp or a tear through the air.
	 */
	private startAerial(self: Readonly<FighterState>, seen: Seen): void {
		this.hands.cancel();
		this.intent = null;
		const dist = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
		const kick = this.strings.wall[0];
		const swoop = this.strings.glide[0];
		const fresh = (p: ComboPath | undefined): p is ComboPath => p !== undefined && !this.shown.has(p.inputs);
		// Showing off, with a kick off a wall (or a run up one) still to be seen: it goes further for a wall.
		const wallWanted = this.showcase && (fresh(kick) || !this.everShown.has("wallRun"));
		// A building's wall within a short run, the nearest of the ways there are to look: up it first.
		const toward = maths.atan2(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z);
		const found = this.hands.findWall(self, toward, wallWanted ? 14 : 7);
		let wall = found && found.d < 7 ? { x: found.x, z: found.z } : null;
		const ricochet = (climb: number) => {
			if (!found || !kick) return false;
			this.aerialsShown++;
			this.hands.takeOff({ path: kick, wall: { x: found.x, z: found.z }, climb });
			this.noteString(kick);
			return true;
		};
		const glideIn = () => {
			if (!swoop) return false;
			this.aerialsShown++;
			// (A jump of a metre and a half or so is enough to glide in from, on its way as it goes up; from further
			// off, higher: a glide carries about four metres for each it sinks, and the swoop wants them a few
			// metres ahead with it still well above them.)
			// (Whoever has a second jump in them needs hardly any of a crouch: the rest of the way's off the air.)
			const high = Math.min(self.def.jumpHeight, 1.5 + Math.max(0, dist - 5) / 4) - (this.hops ? AIR_JUMP.height : 0);
			const crouch = Math.round((Math.max(0, high) / self.def.jumpHeight) * fullJumpTicks(self.def));
			this.hands.takeOff({
				path: swoop,
				crouch: Math.max(this.hops ? this.rng.int(8, 14) : this.rng.int(22, 30), crouch),
			});
			this.noteString(swoop);
			return true;
		};
		if (!this.showcase) {
			// (Close by one, it's up that: over them, and down on them from behind.)
			if (wall && dist < 9 && ((found?.d ?? 7) < 4.5 || this.rng.chance(0.6)) && ricochet(this.rng.int(6, 14))) return;
			if (glideIn()) return;
		} else {
			// Showing off: up a wall and off it at them (a run up it seen on the way), a tear through the air
			// (the plain way), a swoop out of a glide, whichever of those is still to be seen; then any of it.
			if (wallWanted && ricochet(12)) return;
			// (A swoop still to be seen: every other time, that, before the tear through the air is seen too. From
			// within a glide's reach.)
			const glideReach = dist < 12;
			if (fresh(swoop) && glideReach && this.aerialsShown % 2 === 1 && glideIn()) return;
			if (this.everShown.has("tear:air")) {
				if (fresh(swoop) && glideReach && glideIn()) return;
				const r = this.rng.next();
				if (r < 0.3 && wall && ricochet(12)) return;
				if (r > 0.7 && glideReach && glideIn()) return;
			}
		}
		// (Once a wall-run has been seen, every other time it's the plain jump.)
		if (this.everShown.has("wallRun") && this.aerialsShown % 2 === 1) wall = null;
		// What to finish with: a tear through the air if that's not been seen, an air string if there's one
		// unplayed, and otherwise each in turn.
		const turn = (["kick", "stomp", "tear"] as const)[this.aerialsShown % 3] ?? "kick";
		const finish = !this.everShown.has("tear:air")
			? "tear"
			: this.strings.air.some((p) => this.whole(p) && !this.shown.has(p.inputs))
				? "kick"
				: turn;
		this.aerialsShown++;
		this.aerial = { t: 0, crouch: wall ? 4 : this.rng.int(50, 70), wall, climbed: 0, leapt: false, finish };
	}

	/**
	 * The next tick of it: crouch and leap (or run at the wall, hop onto it,
	 * run up it and kick off), glide over to them once falling, and finish
	 * with an air string, a stomp or a tear through the air.
	 */
	private aerialStep(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame {
		const plan = this.aerial;
		if (!plan) return NEUTRAL;
		plan.t++;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		const k = self.action.kind;
		const landed = plan.leapt && self.grounded && self.airTicks === 0;
		if (plan.t > 480 || (k !== "free" && k !== "stomp") || landed) {
			this.aerial = null;
			return NEUTRAL;
		}
		if (!self.grounded) plan.leapt = true;
		if (self.grounded) {
			const wall = plan.wall;
			if (wall && !plan.leapt) {
				// Run at the wall, and hop as it's reached (two ticks of Jump, and let go).
				const gap = this.world ? this.world.solidAlong(self.pos, wall.x, wall.z, 3) : 0;
				if (plan.t > 150) plan.wall = null;
				return makeInput(wall.x, wall.z, gap < 1.1 && plan.t % 30 < 2 ? Button.Jump : 0);
			}
			// Crouch for the jump, creeping their way, then let go.
			return makeInput(dx / d, dz / d, plan.t <= plan.crouch ? Button.Jump : 0);
		}
		// On the wall: up it for a while, then kick off.
		const wall = plan.wall;
		if (wall && (self.wallRun || plan.climbed === 0) && plan.climbed < 45) {
			if (self.wallRun) plan.climbed++;
			else if (self.vel.y < -2) plan.wall = null;
			return makeInput(wall.x, wall.z, plan.climbed === 44 ? Button.Jump : 0);
		}
		// Rising: their way. Falling: gliding their way.
		if (self.vel.y > 0.5) return makeInput(dx / d, dz / d, 0);
		if (d < 2.6 || (self.pos.y - other.pos.y < 1.2 && self.gliding)) {
			// Over them (or nearly down): the finish.
			this.aerial = null;
			if (plan.finish === "tear" && this.canTearNow(self)) return makeInput(dx / d, dz / d, Button.Tear);
			if (plan.finish === "stomp" && self.pos.y - other.pos.y > 1.5) {
				this.hands.stomp(0, this.rng.int(10, 30));
				return this.hands.play(self, other) ?? NEUTRAL;
			}
			this.startString(this.freshString(this.strings.air));
			return this.hands.play(self, other) ?? NEUTRAL;
		}
		return makeInput(dx / d, dz / d, Button.Jump);
	}

	/**
	 * Tear through at them, as it saw them that way. Near enough the way it
	 * faces (the game keeps it turned to them), straight on the way it faces:
	 * a dash doesn't swing off a few degrees for where they were a moment ago.
	 */
	private tearAt(self: Readonly<FighterState>, x: number, z: number): InputFrame {
		const fx = maths.sin(self.facing);
		const fz = maths.cos(self.facing);
		return fx * x + fz * z > maths.cos(0.6) ? makeInput(fx, fz, Button.Tear) : makeInput(x, z, Button.Tear);
	}

	/** Could it tear through right now, from the air or the ground? */
	private canTearNow(self: Readonly<FighterState>): boolean {
		return this.now >= self.tearRest;
	}

	/** Is the whole meter there for a super hurl, and the last one long enough ago? */
	private hurlReady(self: Readonly<FighterState>): boolean {
		return this.now >= self.superRest && superParts(self, this.freeSuper) >= SUPER.costs.hurl;
	}

	/** Moving about in open play: closing in, hovering just out of reach, backing off, circling, guarding. */
	private moveFor(self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen, dist: number): InputFrame {
		const intent = this.intent;
		if (!intent) return NEUTRAL;
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		const fx = dx / dist;
		const fz = dz / dist;
		// Stuck against something: through it, if it's on the way to them and that can be done; or round it.
		if (this.tick - this.stuckAt.tick > 40) {
			const moved = maths.hypot(self.pos.x - this.stuckAt.x, self.pos.z - this.stuckAt.z);
			this.stuckAt = { x: self.pos.x, z: self.pos.z, tick: this.tick };
			if (moved < 0.15 && (intent.kind === "approach" || intent.kind === "back")) {
				if (intent.kind === "approach" && self.grounded && this.canTear(self)) {
					this.intent = null;
					return this.tearAt(self, fx, fz);
				}
				this.intent = { kind: "circle", ticks: 40 };
				this.circleDir = -this.circleDir;
			}
		}
		switch (intent.kind) {
			case "approach": {
				// Re-aim now and then (the line to them moves as both move).
				if (intent.ticks % 15 === 0) this.circleDir = this.herd(self, seen) ?? this.circleDir;
				if (dist < AI_RANGE.close * 0.9) {
					// There: decide what to do about it straight away.
					this.intent = null;
					this.nextThink = this.tick;
					return NEUTRAL;
				}
				// From a long way off, at a sprint: what it lands when it gets there hits the harder for it.
				// (Dodge is pressed only from far off, and held from then on: pressed up close it would be a dodge.)
				// (And only with its feet on the ground: in the air, Dodge is a stomp.)
				const sprint = self.grounded && (dist > AI_RANGE.sprint || this.sprintedAt === this.tick - 1);
				// (Showing off, with every running string seen, it gets on with what's still to be seen up close.)
				const keen =
					this.showcase && !this.runUnplayed ? RUN_STRIKE / 2 : RUN_STRIKE + (1 - RUN_STRIKE) * this.level.aggression;
				// Setting off at a sprint: mostly, to strike off it as it gets there (a running string: the hands
				// see to the sprint from here).
				if (sprint && this.sprintedAt !== this.tick - 1 && this.rng.chance(keen)) {
					this.intent = null;
					this.note = "runIn";
					this.startString(this.pickString(this.strings.run, false));
					return this.hands.play(self, other) ?? NEUTRAL;
				}
				// Nearly there with the run behind it: strike off it (a running string), or, as often as it
				// isn't so keen, let it go and walk in, so the run is spent before whatever it does next.
				if (sprint && runUp(self) > 0 && dist < RUN_DECIDE) {
					this.intent = null;
					if (this.rng.chance(keen)) {
						this.note = "runIn";
						this.startFrom(self, this.strings.run);
						return this.hands.play(self, other) ?? NEUTRAL;
					}
					return makeInput(fx, fz, 0);
				}
				if (sprint) this.sprintedAt = this.tick;
				// Coming in at an angle that puts their back to a building.
				return makeInput(fx - fz * this.circleDir * 0.6, fz + fx * this.circleDir * 0.6, sprint ? Button.Dodge : 0);
			}
			case "back": {
				if (this.world && this.world.solidAlong(self.pos, -fx, -fz, 2) < 1.2) {
					this.intent = { kind: "circle", ticks: 30 };
					return this.moveFor(self, other, seen, dist);
				}
				return makeInput(-fx, -fz, 0);
			}
			case "hover":
			case "circle": {
				// Sidestep round them, drifting to a comfortable distance. Lined up with a building
				// behind them, press in instead: they give ground, back toward it.
				const pressing = intent.kind === "hover" && this.circleDir === 0;
				const want =
					intent.kind === "circle"
						? this.wayIn.hover[1] + 0.6
						: pressing
							? AI_RANGE.close + 0.6
							: (this.wayIn.hover[0] + this.wayIn.hover[1]) / 2;
				const pull = Math.max(-1, Math.min(1, (dist - want) * 1.2));
				const side = intent.kind === "circle" ? 1 : 0.55;
				const sx = -fz * this.circleDir * side + fx * pull;
				const sz = fx * this.circleDir * side + fz * pull;
				if (this.world && this.world.solidAlong(self.pos, sx, sz, 1.5) < 0.9) this.circleDir = -this.circleDir;
				return makeInput(sx, sz, 0);
			}
			case "guard":
				return makeInput(0, 0, Button.Block);
		}
	}

	/**
	 * They're down: decide once per knockdown whether to stomp them, take a
	 * leg, or wait close by (or, showing off, hop up and drop a knee on
	 * them). As they get up, it knows the rhythm of a get-up and times what
	 * it does to the moment they're up: a strike landing right then, a
	 * guard, a grab, or stepping back.
	 */
	private whileDown(self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen, dist: number): InputFrame {
		const lv = this.level;
		if (seen.kind === "knockdown" && seen.action !== this.downSeen) {
			this.downSeen = seen.action;
			const r = this.rng.next();
			this.downPlan = seen.floorPunished
				? "wait"
				: r < 0.35
					? "leg"
					: r < 0.65 + 0.2 * lv.aggression
						? "stomp"
						: "wait";
			// No room to swing them by the leg (a wall or car beside them): stomp instead.
			if (this.downPlan === "leg" && !this.roomToSwing(seen)) this.downPlan = "stomp";
			// Already beside them: an elbow or a heel down into them, quicker than anything else. (It sees them
			// go down late, and a knockdown is soon over: from further off, there isn't the time to get there.)
			// Showing off, while one of those is still to be seen, from a step or two further too.
			const floor = this.strings.floor;
			const beside = dist < 1.9;
			const unshown = this.showcase && floor.some((p) => !this.shown.has(p.inputs));
			// (Down this long, as it sees them now: with the time a strike takes to land, and a step or two to get
			// there, is there time before the shortest knockdown is over?)
			const down = seen.frame + this.tick - seen.tick;
			const time = KNOCKDOWN - down - FLOOR_STARTUP - (beside ? 0 : 10) > 0;
			if (
				!seen.floorPunished &&
				floor.length > 0 &&
				time &&
				((beside && this.rng.chance(0.45 + 0.35 * lv.aggression)) || (unshown && dist < 3))
			) {
				this.downPlan = "floor";
			}
			// (Showing off, while dropping a knee on someone lying there is still to be seen: that. In a fight
			// it's from a hop as they land, or from the air: from the ground, by the time it's over them they're
			// mostly up. See `pursue`.)
			const drop = this.strings.downed[0];
			// (But a leg smash before anything, once, as soon as there's the time to get to their feet for it. It needs
			// someone who stays down till it's there, so it can't be promised, and isn't on the list a round waits for:
			// left till after the rest, whole matches went without.)
			const feet = maths.hypot(
				seen.pos.x + maths.sin(seen.facing) * (LEG_SMASH.leg + 0.4) - self.pos.x,
				seen.pos.z + maths.cos(seen.facing) * (LEG_SMASH.leg + 0.4) - self.pos.z,
			);
			const ankle = this.showcase && !seen.floorPunished && !this.everShown.has("legSmash") && this.roomToSwing(seen);
			if (ankle && KNOCKDOWN - down > (feet / self.def.runSpeed) * 60 + ANKLE) this.downPlan = "leg";
			else if (this.showcase && drop && !this.shown.has(drop.inputs)) this.downPlan = "drop";
			else if (ankle && this.downPlan !== "floor") this.downPlan = "leg";
			// (And a stomp, while that's still to be seen: on their feet, they're seldom there when it comes down.)
			else if (this.showcase && this.downPlan !== "floor" && !this.everShown.has("stomp")) this.downPlan = "stomp";
		}
		const live = other.action.kind;
		if (seen.kind === "knockdown" && !seen.floorPunished && live === "knockdown" && !other.action.floorPunished) {
			if (this.downPlan === "leg") return this.hands.legSmash(self, other);
			if (this.downPlan === "floor") {
				// (The hands walk it to beside them, if it isn't quite, and give it up if they're up first.)
				this.downPlan = "wait";
				const floor = this.strings.floor;
				this.startString(this.showcase ? this.freshString(floor) : this.pickString(floor, false));
				return this.hands.play(self, other) ?? NEUTRAL;
			}
			const drop = this.strings.downed[0];
			if (this.downPlan === "drop" && drop && dist < 3.2) {
				// A hop high enough to come down on them hard, and the knee as it's over them.
				this.downPlan = "wait";
				this.hands.takeOff({ path: drop, crouch: this.rng.int(15, 18) });
				this.noteString(drop);
				return this.hands.play(self, other) ?? NEUTRAL;
			}
			if (this.downPlan === "stomp" && dist > 1.2 && dist < 5.5) {
				this.downPlan = "wait";
				// Coming down just short of the body: the shockwave catches them, nobody stands on them. (From further off,
				// a strong one, to come down as they're up.)
				if (dist > 3) this.hands.stomp(this.rng.int(24, 32), this.rng.int(18, 34), 1.2, true);
				else this.hands.stomp(this.rng.int(20, 40), this.rng.int(0, 20), 1.2);
				return this.hands.play(self, other) ?? NEUTRAL;
			}
		}
		// (Getting up, quickly or slowly, or rolling up out of a landing: it can tell which, and knows how long each takes.)
		const rising = seen.kind === "getup" || seen.kind === "roll";
		if (rising && seen.action !== this.wakeFor) {
			this.wakeFor = seen.action;
			const h = this.habits;
			const kind = this.weighted([
				["meaty", 0.3 + lv.aggression],
				["guard", 0.6 * (1.2 - lv.aggression) * (1 + h.strike)],
				["grab", 0.3 * (1 + 2 * h.guard)],
				["back", 0.2],
			] as const);
			this.wake = { rise: seen.tick + (seen.action.duration - seen.frame), kind, done: false, dashed: false };
		}
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		const w = this.wake;
		if (w && rising) {
			const left = w.rise - this.tick;
			// Some way off: in on a dash, to be there as they're up.
			if ((w.kind === "meaty" || w.kind === "grab") && !w.dashed && left <= dashTicks(self, dist) - 2) {
				if (self.action.kind === "free" && this.dashes(self, seen.pos)) {
					w.dashed = true;
					if (this.rng.chance(lv.punish)) return this.dashAt(self, other, seen);
				}
			}
			switch (w.kind) {
				case "meaty":
					// Pressed so the strike comes out just as they're up.
					if (!w.done && left <= MOVES.jab.startup - 1 && dist < AI_RANGE.close + 0.2) {
						w.done = true;
						this.startFrom(
							self,
							this.strings.ground.filter((p) => p.inputs.startsWith("P") || p.inputs.startsWith("K")),
						);
						return this.hands.play(self, other) ?? NEUTRAL;
					}
					break;
				case "grab":
					if (!w.done && left <= 3 && dist < AI_RANGE.close) {
						w.done = true;
						this.grabWith(self, seen);
						return this.hands.play(self, other) ?? NEUTRAL;
					}
					break;
				case "guard":
					if (left <= 6) {
						this.intent = { kind: "guard", ticks: 20 };
						this.nextThink = this.tick + 20;
						return makeInput(0, 0, Button.Block);
					}
					break;
				case "back":
					if (left <= 10) {
						this.intent = { kind: "back", ticks: 18 };
						this.nextThink = this.tick + 18;
						return makeInput(-dx / dist, -dz / dist, 0);
					}
					break;
			}
		}
		// Wait close by, off their feet (lying on their back, the feet point the way they face),
		// clear of the body that's about to get up.
		const want = w?.kind === "meaty" || w?.kind === "grab" ? 1.25 : 1.75;
		const sx = seen.pos.x + maths.sin(seen.facing) * want - self.pos.x;
		const sz = seen.pos.z + maths.cos(seen.facing) * want - self.pos.z;
		const off = maths.hypot(sx, sz);
		if (off < 0.2) return NEUTRAL;
		// Going round them, not over them.
		const across = dist < want * 0.9 ? 1 : 0;
		return makeInput(sx / off - (across * dx) / dist, sz / off - (across * dz) / dist, 0);
	}

	/**
	 * Seen flying and on the way down near us, low enough to be landing soon:
	 * once a fall, now and then, a hop now to be over them as they land, and a
	 * knee dropped on them there (a Millstone). (Up after them in time: as they
	 * hit the floor and before they're up.)
	 */
	private dropAsTheyLand(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		dist: number,
	): InputFrame | null {
		const drop = this.strings.downed[0];
		if (!drop || seen.kind !== "launched" || seen.action === this.droppedFor || !self.grounded) return null;
		if (seen.vel.y > -2 || seen.pos.y - self.pos.y > 2.5 || dist > 3.5) return null;
		this.droppedFor = seen.action;
		const keen = this.showcase && !this.shown.has(drop.inputs) ? 0.9 : 0.25 * (0.5 + this.level.aggression);
		if (!this.rng.chance(keen)) return null;
		this.intent = null;
		this.hands.takeOff({ path: drop, crouch: this.rng.int(13, 16) });
		this.noteString(drop);
		return this.hands.play(self, other) ?? NEUTRAL;
	}

	/**
	 * Up in the air where a string can meet them, as it last saw them: coming back off a wall it put them into (see
	 * WALL_BACK), or knocked up by its stomp, its tear or its own power (`popped`). To where they're coming down (on a
	 * dash, if that's some way off), and a string started so that its first blow meets them on the way.
	 */
	private meetInAir(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		seen: Seen,
		props?: Readonly<Props>,
	): InputFrame | null {
		const { popped, offWall } = seen.action;
		if (seen.kind !== "launched" || !(offWall || popped) || !self.grounded) return null;
		if (this.meetingFor !== seen.action) {
			this.meetingFor = seen.action;
			const ready = this.rng.chance(Math.min(1, this.level.comboFinish * MEET_IN_AIR.keen));
			const pool = this.strings.ground.filter((p) => p.moves.length >= 2 && this.quick(p));
			this.meetingWith = ready ? this.pickString(pool, false) : null;
		}
		const path = this.meetingWith;
		if (!path) return null;
		this.intent = null;
		// Where they'll be as the first of it lands, if it's thrown now.
		const from = MOVES[path.moves[0] as MoveId].startup + 1;
		const t = Math.max(0, this.tick - seen.tick + from - seen.still) / 60;
		const x = seen.pos.x + seen.vel.x * t - self.pos.x;
		const y = seen.pos.y + seen.vel.y * t - (other.def.gravity * t * t) / 2 - self.pos.y;
		const z = seen.pos.z + seen.vel.z * t - self.pos.z;
		const d = maths.hypot(x, z) || 1;
		if (y < -0.4) {
			// Too late for it: they're down.
			this.meetingWith = null;
			return null;
		}
		this.note = offWall ? "off wall" : "popped";
		// (Knocked up by it, they're further off, and a dash goes after them wherever they are: see DASH.up.)
		const dash = popped === true && d > DASH.from + 0.3 && this.dashes(self, seen.pos, DASH.up);
		if (dash || (d <= MEET_IN_AIR.near && y <= MEET_IN_AIR.low)) {
			this.meetingWith = null;
			this.startString(path);
			if (dash) this.hands.dashIn();
			return this.hands.play(self, other, props) ?? NEUTRAL;
		}
		return d > MEET_IN_AIR.near * 0.8 ? makeInput(x / d, z / d, 0) : NEUTRAL;
	}

	/** Getting up: decide once what to do the moment we're up. */
	private wakeUp(self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): InputFrame {
		const a = self.action;
		if (this.risingFor !== a) {
			this.risingFor = a;
			this.hands.cancel();
			this.defence = null;
			const lv = this.level;
			const near = maths.hypot(seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < 2.2;
			const kind = near
				? this.weighted([
						["guard", 0.8 * (1.3 - lv.aggression) * (1 + this.habits.strike)],
						["jab", 0.25 + 0.4 * lv.aggression],
						["dodge", 0.3],
						["stand", 0.25 * (1 - lv.aggression)],
					] as const)
				: ("stand" as const);
			this.rising = { kind, until: 0 };
		}
		const r = this.rising;
		if (!r) return NEUTRAL;
		// The last few frames of the get-up: buffer the press so it comes out right away.
		if (a.frame < a.duration - 5) return NEUTRAL;
		r.until = this.tick + (r.kind === "guard" ? 22 : 6);
		return this.risingStep(self, other, seen);
	}

	private risingStep(self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): InputFrame {
		const r = this.rising;
		if (!r) return NEUTRAL;
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		switch (r.kind) {
			case "guard":
				return makeInput(0, 0, Button.Block);
			case "jab":
				r.until = 0;
				return makeInput(0, 0, Button.Punch);
			case "dodge":
				r.until = 0;
				return makeInput(-dx / d, -dz / d, Button.Dodge);
			case "stand":
				void other;
				return NEUTRAL;
		}
	}

	// ── Combos into the air, hopping in, aiming throws ─────────────────

	/**
	 * Its own launcher has sent them up: a jump straight out of it after them
	 * (as often as it finishes what it starts), to finish in the air with an
	 * air string (the Skyward Elbow's among them), or to grab them out of the
	 * air and drive them down (a plummet: the more so with a floor under us to
	 * put them through, or a long way up).
	 */
	private chaseUp(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
		const a = self.action;
		if (a.kind !== "attack" || !a.connected || a === this.chasedFor || !self.grounded) return null;
		if (other.action.kind !== "launched") return null;
		const move = MOVES[a.move as MoveId];
		if (!move.jumpCancel || a.frame < move.startup + move.active) return null;
		this.chasedFor = a;
		if (!this.rng.chance(this.level.comboFinish * 0.8)) return null;
		// (Up off the street, there's a floor under us; and up there, they've further to come down.)
		const high = (self.pos.y > 1.5 ? 2.5 : 1) * (other.pos.y - self.pos.y > 2.5 ? 1.5 : 1);
		const plummet = this.showcase ? (this.everShown.has("plummet") ? 0.4 : 3) : 0.8 * high;
		const elbow = this.strings.air.filter((p) => p.inputs.startsWith("air ←"));
		const how = this.weighted([
			["string", 1],
			["elbow", elbow.length > 0 ? 0.6 : 0],
			["grab", plummet],
		] as const);
		if (how === "grab") this.hands.takeOff({ grab: true });
		else this.airString(how === "elbow" ? elbow : this.strings.air, 0);
		return makeInput(0, 0, Button.Jump);
	}

	/**
	 * Its own blow has knocked them flying, or off their feet, and it isn't
	 * going up after them: now and then it means to be over them as they
	 * land, to drop a knee on them there (a Millstone). It knows its own
	 * blow, so it knows when they'll come down: a hop's crouch ahead of that,
	 * it goes.
	 */
	private pursue(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
		const a = self.action;
		const drop = this.strings.downed[0];
		if (!drop) {
			// (No knee to drop on them: still, a floor strike after its own blow.)
			if (a.kind === "attack" && a.landed && a !== this.pursuedFor) {
				this.pursuedFor = a;
				this.floorAfter(MOVES[a.move as MoveId]);
			}
			return null;
		}
		if (a.kind === "attack" && a.landed && a !== this.pursuedFor) {
			this.pursuedFor = a;
			const move = MOVES[a.move as MoveId];
			const down = other.action.kind === "launched" || other.action.kind === "knockdown";
			// Put down where they stood, a step away: an elbow or a heel down into them as soon as it's free.
			if (this.floorAfter(move)) return null;
			if ((move.launch || move.knockdown) && !move.jumpCancel && !move.air && down) {
				const keen = this.showcase && !this.shown.has(drop.inputs) ? 0.9 : 0.3 * (0.5 + this.level.aggression);
				if (this.rng.chance(keen)) {
					// (The fall from here, as its blow left them.)
					const g = other.def.gravity;
					const vy = other.action.kind === "launched" ? other.vel.y : 0;
					const t = (vy + Math.sqrt(vy * vy + 2 * g * Math.max(0, other.pos.y - self.pos.y))) / g;
					this.pursuit = { land: this.tick + move.hitStop + Math.round(t * 60) };
				}
			}
		}
		const p = this.pursuit;
		if (!p) return null;
		if (this.tick > p.land + 12) {
			this.pursuit = null;
			return null;
		}
		if (self.action.kind !== "free" || !self.grounded || this.hands.busy || this.tick < p.land - 20) return null;
		this.pursuit = null;
		this.intent = null;
		this.hands.takeOff({ path: drop, crouch: 14 });
		this.noteString(drop);
		return this.hands.play(self, other) ?? NEUTRAL;
	}

	/**
	 * Its own blow has just put them down where they stood (not flying: a
	 * sweep, an axe kick), so they're lying a step away (it knows what its
	 * blow does): now and then (showing off, while one is still to be seen,
	 * always) a floor strike, pressed as soon as it's free, from beside them.
	 * True if that's what it's doing.
	 */
	private floorAfter(move: MoveDef): boolean {
		const floor = this.strings.floor;
		if (!move.knockdown || move.launch || move.air || move.downed || floor.length === 0) return false;
		// (More of the string to come: strikes for someone standing, on someone lying down, are no use. Showing
		// off, though, a string is played to its end.)
		if (this.hands.busy && this.showcase) return false;
		const unshown = this.showcase && floor.some((p) => !this.shown.has(p.inputs));
		const lv = this.level;
		const keen = this.showcase ? (unshown ? 1 : 0.35) : 0.25 + 0.5 * lv.comboFinish * lv.aggression;
		if (!this.rng.chance(keen)) return false;
		this.intent = null;
		this.hands.cancel();
		this.startString(this.showcase ? this.freshString(floor) : this.pickString(floor, false));
		return true;
	}

	/**
	 * Up for an air string from the pool (from where it is, or after a crouch
	 * of `crouch` ticks), pressed as they come into reach (`over`: from the far
	 * side of them, see HOP_AGAIN); landing, a springboard off them for more now
	 * and then.
	 */
	private airString(pool: readonly ComboPath[], crouch: number, over = false): void {
		const path = this.pickString(pool, false);
		this.hands.takeOff({
			path,
			crouch,
			keep: this.keepOf(path),
			confirm: this.level.hitConfirm,
			spring: this.springAfter(),
			over,
		});
		this.noteString(path);
	}

	/**
	 * What follows an air string that lands: a springboard off them for one
	 * more (as often as it finishes what it starts), into a grab out of the
	 * air or another air string. Null: none.
	 */
	private springAfter(): SpringThen | null {
		const unseen = this.showcase && (!this.everShown.has("springboard") || !this.everShown.has("plummet"));
		if (!(unseen || this.rng.chance(this.level.comboFinish))) return null;
		const grab = this.showcase && !this.everShown.has("plummet") ? true : this.rng.chance(0.4);
		return grab ? "grab" : this.pickString(this.strings.air, false);
	}

	/**
	 * Off the ground and free (not in a plan): over them as they lie open
	 * (as seen), a knee dropped on them; gliding with them ahead and in reach
	 * (decided once a glide), a swoop.
	 */
	private dropOn(self: Readonly<FighterState>, other: Readonly<FighterState>, seen: Seen): InputFrame | null {
		if (self.grounded) {
			this.glideFor = -1;
			return null;
		}
		if (this.hands.busy || self.action.kind !== "free" || self.airMoves >= MAX_AIR_MOVES) return null;
		const agg = this.level.aggression;
		const drop = this.strings.downed[0];
		if (drop && seen.kind === "knockdown" && !seen.floorPunished && overDowned(self, other)) {
			if (seen.action !== this.droppedFor) {
				this.droppedFor = seen.action;
				if (this.rng.chance(this.showcase && !this.shown.has(drop.inputs) ? 1 : 0.4 + 0.5 * agg)) {
					this.startString(drop);
					return this.hands.play(self, other);
				}
			}
		}
		const swoop = this.strings.glide[0];
		if (swoop && self.gliding) {
			if (this.glideFor < 0) {
				this.glideFor = self.jumps;
				this.swoops = this.rng.chance(this.showcase ? 1 : 0.35 + 0.5 * agg);
			}
			if (this.swoops && inSwoop(self, other)) {
				this.swoops = false;
				this.startString(swoop);
				return this.hands.play(self, other);
			}
		}
		return null;
	}

	/**
	 * Off the ground, and a strike of theirs seen coming at it: up over it, by whoever can, as often as it defends
	 * itself. (Whatever it was up there for, it comes down from there to do.) Decided about once a strike.
	 */
	private hopOver(self: Readonly<FighterState>, seen: Seen): InputFrame | null {
		if (seen.kind !== "attack" || !seen.move || seen.connected || seen.action === this.overIt) return null;
		if (!canJumpAgain(self)) return null;
		const dx = seen.pos.x - self.pos.x;
		const dz = seen.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		if (d > HOP_AGAIN.over || Math.abs(seen.pos.y - self.pos.y) > HOP_AGAIN.over) return null;
		this.overIt = seen.action;
		return this.rng.chance(this.level.defend) ? makeInput(dx / d, dz / d, Button.Jump) : null;
	}

	/**
	 * Off the ground, with a strike of its own up there just landed and them going on up from it (it knows its own
	 * blow): up again after them, by whoever can, for another string. It makes up its mind once each time it's up there.
	 */
	private hopAfter(self: Readonly<FighterState>, other: Readonly<FighterState>): InputFrame | null {
		const a = self.action;
		if (self.grounded) this.hopped = false;
		if (a.kind === "attack" && a.landed && !self.grounded) this.airHit = this.tick;
		if (this.hopped || this.hands.busy || !canJumpAgain(self) || this.tick - this.airHit > HOP_AGAIN.after) return null;
		if (other.action.kind !== "launched") return null;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		if (d > HOP_AGAIN.near || other.pos.y < self.pos.y - 0.5) return null;
		this.hopped = true;
		if (!this.rng.chance(this.level.comboFinish)) return null;
		this.airString(this.strings.air, 0);
		return makeInput(dx / d, dz / d, Button.Jump);
	}

	/**
	 * Off the ground, with its own power let go from up there and them sent up by it (it knows its own blow): in after
	 * them. A swoop, out of a glide, now and then; otherwise down as fast as it falls, their way, and in on a dash from
	 * there while they're still up (see `meetInAir`). It makes up its mind once each time.
	 */
	private downAfter(
		self: Readonly<FighterState>,
		other: Readonly<FighterState>,
		props?: Readonly<Props>,
	): InputFrame | null {
		const a = self.action;
		if (self.grounded) this.fromAbove = null;
		else if (isOwnPower(a.kind) && a.aloft !== undefined) this.fromAbove = "gone";
		if (!this.fromAbove || a.kind !== "free" || this.hands.busy) return null;
		if (other.action.kind !== "launched" || !other.action.popped) return null;
		const dx = other.pos.x - self.pos.x;
		const dz = other.pos.z - self.pos.z;
		const d = maths.hypot(dx, dz) || 1;
		this.note = "after it";
		if (this.fromAbove === "gone") {
			this.fromAbove = "falling";
			this.intent = null;
			const swoop = this.strings.glide[0];
			const { often, within } = CLAP_ALOFT.swoop;
			if (swoop && d < within && this.rng.chance(often)) {
				this.hands.takeOff({ path: swoop, crouch: 0 });
				this.noteString(swoop);
				return this.hands.play(self, other, props) ?? NEUTRAL;
			}
		}
		return makeInput(dx / d, dz / d, 0);
	}

	/**
	 * On top of them after its own pounce, or its Wall Drive's tackle (it
	 * knows where it is): elbows down on them, as often as it finishes what
	 * it starts (showing off, while that's still to be seen, always).
	 */
	private mountUp(self: Readonly<FighterState>): void {
		const a = self.action;
		if (a.kind !== "pounceMount" || a === this.mountedFor) return;
		this.mountedFor = a;
		const rain = this.strings.mount[0];
		if (!rain || this.hands.busy) return;
		const keen = this.showcase ? (this.shown.has(rain.inputs) ? 0.6 : 1) : 0.4 + 0.6 * this.level.comboFinish;
		if (this.rng.chance(keen)) this.startString(rain);
	}

	/**
	 * Its own headbutt has landed (it felt it), leaving them dazed on their
	 * feet a moment, every hit on them a counter-hit (unless it dazed them
	 * lately: then they only stagger, and it's less keen): a string into
	 * them as soon as it's free. After its hero's own finish, now and then, a
	 * rushing string at them, where that sends them off staggering; or any,
	 * where it leaves them right there with half a guard.
	 */
	private afterClinch(self: Readonly<FighterState>, seen: Seen): void {
		const a = self.action;
		if (a === this.clinchFor) return;
		const butt = a.kind === "headbutt";
		let landed = false;
		if (butt || a.kind === "farewell") landed = a.frame >= FINISHES[a.kind as "headbutt"].impact && self.hitStop > 0;
		else if (a.kind === "knees") landed = a.hits >= CLINCH.knees.length;
		else if (a.kind === "vice") landed = a.frame >= VICE.release;
		if (!landed) return;
		this.clinchFor = a;
		const dazed = butt && this.tick >= this.headbuttAt + CLINCH.rest;
		if (dazed) this.headbuttAt = this.tick;
		const lv = this.level;
		const keen = this.showcase
			? 1
			: dazed
				? 0.5 + 0.5 * lv.comboFinish
				: butt
					? 0.4 * lv.aggression
					: 0.6 * lv.comboFinish * lv.aggression;
		if (this.hands.busy || !this.rng.chance(keen)) return;
		this.intent = null;
		this.note = a.kind;
		// Showing off, with ways of finishing a grab still to be seen: hold of them again while they're dazed.
		const finishes = SHOW_FINISHES.some((x) => !this.shown.has(x));
		if (dazed && this.showcase && finishes) {
			this.grabWith(self, seen);
			return;
		}
		const close = butt || a.kind === "vice";
		const pool = this.strings.ground.filter((p) => (close ? !p.inputs.startsWith("←") : p.inputs.startsWith("→")));
		const wall = this.wallBehind(seen.pos, seen.pos.x - self.pos.x, seen.pos.z - self.pos.z) < AI_RANGE.wall;
		this.startFrom(self, pool, wall);
	}

	/** Its own grab finish, as it starts: one of the ways it last finished one (and when its last headbutt was). */
	private noteFinish(self: Readonly<FighterState>): void {
		const a = self.action;
		if (a === this.finishSeen) return;
		const k = a.kind;
		const way: AiFinish | null =
			k === "throw"
				? a.hurl
					? "hurl"
					: "throw"
				: k === "takedown" || k === "headbutt" || k === "drive"
					? k
					: isOwnFinish(k)
						? "own"
						: null;
		if (!way) return;
		this.finishSeen = a;
		this.lastFinishes.push(way);
		if (this.lastFinishes.length > 2) this.lastFinishes.shift();
	}

	/** Holding them: turn so the throw lands them in a wall or car, if one is near. */
	private aimThrow(self: Readonly<FighterState>): InputFrame | null {
		const a = self.action;
		if (a.kind !== "hold") return null;
		if (this.aimFor !== a) {
			this.aimFor = a;
			this.aim = null;
			this.hurling = false;
			// Not a throw it means to finish with (a takedown, a headbutt, its own, a Wall Drive): nothing to aim
			// but a drive, at what's nearest now it has hold of them. (Unless it's the super hurl: see below.)
			const meant = this.hands.finishing?.button;
			const throwing = meant === undefined || meant === Button.Punch || meant === Button.Grab;
			if (meant === Button.Dodge) {
				const drive = this.driveAim(self);
				if (drive) this.hands.aimFinish(drive.aim);
			}
			// The meter's full: this is what it's for (now, or they keep it for the next grab).
			// (Showing off: once, and again when the other ways of finishing a grab have had their turn.)
			this.superHurling =
				this.hurlReady(self) &&
				(this.showcase ? !this.shown.has("finish:superHurl") : this.rng.chance(Math.max(0.5, this.level.punish)));
			// A car, a post or a window right by them: thrown into that, there's no need of a hurl.
			// (Showing off, it's the list that says how this grab is finished, not what's standing near.)
			const thing = throwing && !this.showcase && meant !== Button.Grab ? this.thingBy(self) : null;
			if (thing) this.aim = thing;
			// A building within a hurl's reach: send them into it (as often as this level punishes).
			else if (throwing && !this.showcase && this.world?.buildingAlong && this.rng.chance(this.level.punish)) {
				let near: number = HURL.reach;
				for (let i = 0; i < 16; i++) {
					const ang = (i / 16) * Math.PI * 2;
					const x = maths.sin(ang);
					const z = maths.cos(ang);
					const d = this.world.buildingAlong(self.pos, x, z, HURL.reach);
					if (d < near) {
						near = d;
						this.aim = { x, z };
						this.hurling = true;
					}
				}
			}
			if (throwing && !this.aim && this.world && this.level.punish >= 0.6) {
				let best = 3.5;
				for (let i = 0; i < 8; i++) {
					const ang = (i / 8) * Math.PI * 2;
					const x = maths.sin(ang);
					const z = maths.cos(ang);
					// A building wall counts for more than a car or lamp.
					const b = this.world.buildingAlong?.(self.pos, x, z, 3.5) ?? 3.5;
					const d = Math.min(this.world.solidAlong(self.pos, x, z, 3.5) + 1, b);
					if (d < best) {
						best = d;
						this.aim = { x, z };
					}
				}
			}
		}
		// (A press every other frame, from a moment after the catch: the swing aims itself.)
		if (this.superHurling) return makeInput(0, 0, a.frame >= 3 && a.frame % 2 === 1 ? Button.Jump : 0);
		if (!this.aim) return null;
		// Facing away from where the stick points: the hip throw lands them that way.
		const want = maths.atan2(-this.aim.x, -this.aim.z);
		const off = Math.abs(maths.atan2(maths.sin(want - self.facing), maths.cos(want - self.facing)));
		// Lined up (or out of time): a hurl is let go with Grab; otherwise the hands finish as they'd planned.
		if (off < 0.25 || a.frame > 24) return this.hurling ? makeInput(this.aim.x, this.aim.z, Button.Grab) : null;
		return makeInput(this.aim.x, this.aim.z, 0);
	}

	/**
	 * Which way to circle so the opponent ends up with their back to the
	 * nearest wall or car (to knock them into it): +1 or -1, or null if
	 * there's nothing near enough to bother.
	 */
	private herd(self: Readonly<FighterState>, seen: Seen): number | null {
		const world = this.world;
		if (!world) return null;
		// A building to put them through, if there's one in sight; otherwise the nearest wall or car.
		const look = (range: number, along: (x: number, z: number) => number) => {
			let best = range;
			let at: { x: number; z: number } | null = null;
			for (let i = 0; i < 16; i++) {
				const ang = (i / 16) * Math.PI * 2;
				const x = maths.sin(ang);
				const z = maths.cos(ang);
				const d = along(x, z);
				if (d < best) {
					best = d;
					at = { x, z };
				}
			}
			return at;
		};
		const target =
			(world.buildingAlong &&
				look(BUILDING_RANGE, (x, z) => world.buildingAlong?.(seen.pos, x, z, BUILDING_RANGE) ?? BUILDING_RANGE)) ??
			look(HERD_RANGE, (x, z) => world.solidAlong(seen.pos, x, z, HERD_RANGE));
		if (!target) return null;
		// From us through them should point at it: turn the way that closes the angle.
		const ux = seen.pos.x - self.pos.x;
		const uz = seen.pos.z - self.pos.z;
		const cross = ux * target.z - uz * target.x;
		const dot = ux * target.x + uz * target.z;
		// Lined up: hold the line (no circling).
		if (dot > 0 && Math.abs(cross) < 0.25 * maths.hypot(ux, uz)) return 0;
		// Circling sideways (perpendicular, by circleDir) moves us; moving us one way turns the line the other.
		return cross > 0 ? -1 : 1;
	}

	/** Room to swing someone lying here by the leg: clear both ways along the line they lie on. */
	private roomToSwing(seen: Seen): boolean {
		if (!this.world) return true;
		const x = maths.sin(seen.facing);
		const z = maths.cos(seen.facing);
		const need = LEG_SMASH.room + LEG_SMASH.leg + 0.4;
		return this.world.solidAlong(seen.pos, x, z, need) >= need && this.world.solidAlong(seen.pos, -x, -z, need) >= need;
	}

	/** How far behind a point (looking along a direction) the nearest building wall is. */
	private buildingBehind(from: Readonly<Vec3>, dirX: number, dirZ: number): number {
		if (!this.world?.buildingAlong) return Number.POSITIVE_INFINITY;
		return this.world.buildingAlong(from, dirX, dirZ, AI_RANGE.drive);
	}

	/** How far behind a point (looking along a direction) the nearest solid thing is. */
	private wallBehind(from: Readonly<Vec3>, dirX: number, dirZ: number): number {
		if (!this.world) return Number.POSITIVE_INFINITY;
		return this.world.solidAlong(from, dirX, dirZ, 5);
	}
}
