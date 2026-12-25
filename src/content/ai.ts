/**
 * The AI opponent's tuning, as data. Ticks are simulation ticks (60 a second).
 *
 * The AI plays through a controller like a person: it sees the fight a
 * little late, weighs its options a few times a second and presses buttons.
 * Difficulty changes how late it sees, how well it defends, how cleanly it
 * finishes combos and how much it presses.
 */

import type { Moveset } from "./fighters";
import type { OwnPower } from "./power";

/** How good it is: eight levels, from the gentlest up (as the player meets them: `src/content/levels.ts`). */
export type Difficulty = "gentle" | "easy" | "mild" | "fair" | "normal" | "tough" | "hard" | "savage";
export const DIFFICULTIES: readonly Difficulty[] = [
	"gentle",
	"easy",
	"mild",
	"fair",
	"normal",
	"tough",
	"hard",
	"savage",
];

/** What the AI weighs in open play (see `choose` in ai/mind/choosing.ts). */
export type AiOption =
	| "string"
	| "rush"
	| "dash"
	| "grab"
	| "charge"
	| "stomp"
	| "pounce"
	| "fetch"
	| "jumpIn"
	| "tear"
	| "clap"
	| "aerial"
	| "roof"
	| "runUp"
	| "approach"
	| "hover"
	| "back"
	| "guard"
	| "weave"
	| "circle";

/** The ways it finishes a grab (see `finishFor` in ai/mind/grabbing.ts); "own" is its hero's (see OWN_FINISH). */
export type AiFinish = "throw" | "takedown" | "hurl" | "headbutt" | "own" | "drive";

/**
 * A way of fighting: how much more (above 1) or less (below 1) than usual
 * it goes for each option, and for each way of finishing a grab. A named
 * opponent is a level and a style.
 */
export type AiStyle = Readonly<Partial<Record<AiOption | AiFinish, number>>>;

/**
 * A named opponent's own thing, seen every round: what it goes for (any of these), and how long at most it goes
 * without (seconds). Once that long has gone by, it's far the likeliest thing it does next; and if it can't from
 * where it is, it makes room for it, or closes in for it (see `SIGNATURE`).
 */
export interface Signature {
	options: readonly AiOption[];
	every: number;
	/** How far off it looks for something to throw, going for that (metres; left out: as anyone does). */
	reach?: number;
}

/**
 * With shades of its own up and at them (survival), it lets them do the work: from so many up, its attacks are
 * this much less likely and waiting about this much likelier, and it comes in once they're down.
 */
export const SHADES_HOLD = { from: 2, attack: 0.15, wait: 2 };

/**
 * And with the other one's shades at it: how much of what it would do about a strike of theirs (`AiLevel.defend`) it does
 * about a claw, a big one coming and a ball of fire (there are a good many claws, and none of them does much).
 */
export const SHADES_MET = { claw: 0.5, brute: 1, slinger: 0.9 };

/**
 * What it does with its super meter (see SUPER). As a fight starts, and each time it has spent any, it makes up its
 * mind what the next of it is for: the super hurl, which takes all of it, or whatever comes up.
 */
export const METER = {
	/** How often it saves up for the super hurl... */
	save: 0.4,
	/** ...and then it breaks out of being hit only with this little of its health left (a share), and buys nothing else. */
	low: 0.3,
	/** That low, it's this much likelier to break out, saving or not. */
	desperate: 1.6,
	/** It lets this many blows of a combo land first, at least and at most: it's the string it wants out of, not a jab. */
	after: [2, 4] as readonly [number, number],
	/** Not saving, the chance it pays for a tear (or its hero's own power) that's still resting when it next has a use for one: decided once a rest. */
	buy: 0.5,
	/** With all of it there it wants hold of them, since that's what a super hurl comes out of: up close it fancies a grab this much more, and this often it has one for them off a dash. */
	grab: 4,
	dash: 0.55,
};

/** How a signature is gone for. */
export const SIGNATURE = {
	/** Due, it's this much likelier than the likeliest thing it would have done (and at least a fair chance). */
	push: 3,
	least: 0.6,
	/**
	 * What needs room, and how much (metres): a run, a dash through, the air, its hero's own power, the time to
	 * pick something up. Nearer than that, due, it hops back first.
	 */
	room: { runUp: 5.2, tear: 3.4, aerial: 6, clap: 3.2, fetch: 4 } as Readonly<Partial<Record<AiOption, number>>>,
};

export interface AiLevel {
	/** How late it sees what the opponent does, ticks (re-rolled now and then within this range). */
	reaction: readonly [number, number];
	/** Ticks between weighing its options in open play. */
	thinkEvery: readonly [number, number];
	/** Chance it reacts at all to a strike it sees coming in time. */
	defend: number;
	/** Of those, the chance it goes for a parry (otherwise it ducks, blocks or dodges). */
	parry: number;
	/** Of the rest, the chance it ducks one that comes in high, to strike up out of it. */
	duck: number;
	/**
	 * In the middle of being hit, the chance (once a combo) that it tries to turn the next blow of the string
	 * aside. It can't see that coming: it goes by what usually follows, and guesses at the timing.
	 */
	turn: number;
	/** Knocked flying, the chance it turns it over or rolls out of the landing, not going down. */
	recover: number;
	/** In the middle of being hit, with the super meter to pay for it, the chance (once a combo) that it breaks out (see METER). */
	burst: number;
	/** Chance it keeps going at each further press of a combo. */
	comboFinish: number;
	/** Only carries on a combo if the last hit landed (not blocked). */
	hitConfirm: boolean;
	/** About to throw a strike of a string at someone who has gone (see `GONE`), the chance it lets the rest of it go. */
	letGo: number;
	/** Chance it punishes an opening: a whiff, a parried strike, a missed pounce or stomp. */
	punish: number;
	/** Chance of breaking a grab. */
	breakGrab: number;
	/** 0..1: how much it likes attacking over waiting. */
	aggression: number;
	/** How random its choices are: 0 always picks the best, higher picks more loosely. */
	whim: number;
	/** How fast it learns the opponent's habits: weight of each new observation. */
	learn: number;
	/** Its way of fighting, if it has one of its own (none: it weighs everything as it comes). */
	style?: AiStyle;
	/** What it does every round, come what may (a named opponent's: see `Signature`). */
	signature?: Signature;
}

/** The three the rest are blended from. The limits on one-button play are set for these: they stay as they are. */
const NAMED: Readonly<Record<"easy" | "normal" | "hard", AiLevel>> = {
	easy: {
		reaction: [17, 20],
		thinkEvery: [16, 26],
		defend: 0.35,
		parry: 0.15,
		duck: 0.15,
		turn: 0.15,
		recover: 0.35,
		burst: 0.2,
		comboFinish: 0.55,
		hitConfirm: false,
		letGo: 0.5,
		punish: 0.3,
		breakGrab: 0.2,
		aggression: 0.4,
		whim: 0.7,
		learn: 0.04,
	},
	normal: {
		reaction: [12, 15],
		thinkEvery: [10, 16],
		defend: 0.65,
		parry: 0.35,
		duck: 0.3,
		turn: 0.45,
		recover: 0.7,
		burst: 0.5,
		comboFinish: 0.75,
		hitConfirm: false,
		letGo: 0.9,
		punish: 0.65,
		breakGrab: 0.45,
		aggression: 0.6,
		whim: 0.4,
		learn: 0.08,
	},
	hard: {
		reaction: [8, 10],
		thinkEvery: [6, 10],
		defend: 0.88,
		parry: 0.6,
		duck: 0.4,
		turn: 0.7,
		recover: 0.9,
		burst: 0.7,
		comboFinish: 0.95,
		hitConfirm: true,
		letGo: 1,
		punish: 0.9,
		breakGrab: 0.7,
		aggression: 0.7,
		whim: 0.2,
		learn: 0.12,
	},
};

/** However good a level comes out, it sees nothing sooner than so many ticks after it's done. */
const QUICKEST = 6;

/** A level so much of the way from one to another in every number (`t`: 0 is the one, 1 the other; past them, beyond). */
function between(one: AiLevel, other: AiLevel, t: number): AiLevel {
	const at = (a: number, b: number, least = 0, most = 1) =>
		Math.round(Math.min(most, Math.max(least, a + (b - a) * t)) * 1000) / 1000;
	const ticks = (a: readonly [number, number], b: readonly [number, number], least: number) =>
		[Math.round(at(a[0], b[0], least, 99)), Math.round(at(a[1], b[1], least + 1, 99))] as const;
	return {
		reaction: ticks(one.reaction, other.reaction, QUICKEST),
		thinkEvery: ticks(one.thinkEvery, other.thinkEvery, 4),
		defend: at(one.defend, other.defend),
		parry: at(one.parry, other.parry),
		duck: at(one.duck, other.duck),
		turn: at(one.turn, other.turn),
		recover: at(one.recover, other.recover),
		burst: at(one.burst, other.burst),
		comboFinish: at(one.comboFinish, other.comboFinish),
		hitConfirm: t < 0.5 ? one.hitConfirm : other.hitConfirm,
		letGo: at(one.letGo, other.letGo),
		punish: at(one.punish, other.punish),
		breakGrab: at(one.breakGrab, other.breakGrab),
		aggression: at(one.aggression, other.aggression),
		whim: at(one.whim, other.whim, 0.05),
		learn: at(one.learn, other.learn, 0.01),
	};
}

/**
 * All eight. How far along each of the steps between is was set by playing every level against the one below it, 200
 * rounds and more as in a match: each wins 60 to 70% of them. (Easy to normal was once one step, and nine in ten.)
 */
export const AI_LEVELS: Readonly<Record<Difficulty, AiLevel>> = {
	gentle: between(NAMED.easy, NAMED.normal, -0.33),
	easy: NAMED.easy,
	mild: between(NAMED.easy, NAMED.normal, 0.28),
	fair: between(NAMED.easy, NAMED.normal, 0.57),
	normal: NAMED.normal,
	tough: between(NAMED.normal, NAMED.hard, 0.5),
	hard: NAMED.hard,
	savage: between(NAMED.normal, NAMED.hard, 1.65),
};

/**
 * How a fighter showing off plays (cinematic mode): as sharp as the best
 * with what it does itself, but it lets far more through, never wriggles
 * out of a grab, and plays a string to its end whether or not it's landing,
 * so that what each of them can do gets seen.
 */
export const AI_SHOWCASE: AiLevel = {
	...AI_LEVELS.hard,
	defend: 0.4,
	parry: 0.2,
	duck: 0.3,
	turn: 0.1,
	recover: 0.4,
	burst: 0,
	comboFinish: 1,
	hitConfirm: false,
	letGo: 0,
	breakGrab: 0,
	whim: 0.45,
};

/**
 * Showing off with everything of its own shown (while the other may still have things to show): it takes
 * its time, pounces on less and lets far more through.
 */
export const AI_SHOWN_ALL: AiLevel = {
	...AI_SHOWCASE,
	aggression: 0.3,
	punish: 0.3,
	defend: 0.25,
	parry: 0.1,
	turn: 0,
	recover: 0.25,
};

/** Distances the AI works with, metres between the two fighters' centres. */
export const AI_RANGE = {
	/** Close enough for a neutral starter or a grab. */
	close: 1.45,
	/** About how far a rushing starter (→P, →K) reaches, whoever's it is (its own: `WAY_IN`). */
	rush: 3.1,
	/** A wall or car this close behind the opponent is worth knocking them into (a big kick sends them this far). */
	wall: 6,
	/** A building this close behind the opponent: go all out to knock them through it. */
	drive: 12,
	/** A wall this close behind itself means it's being cornered. */
	cornered: 1.8,
	/** Closing in from this far or more, it sprints (and keeps sprinting until it's there, for the run-up). */
	sprint: 7,
} as const;

/**
 * How far each hero's own way in reaches (their →P and →K), and where they like to stand in open play: just outside of
 * it, so the other has to step in first. Vesper's reach is worth nothing to her unless she keeps them at the end of it.
 */
export const WAY_IN: Readonly<Record<Moveset, { rush: number; hover: readonly [number, number] }>> = {
	kestrel: { rush: 2.8, hover: [2.9, 3.6] },
	basalt: { rush: 3.1, hover: [3.1, 3.7] },
	vesper: { rush: 3.9, hover: [3.8, 4.4] },
};

/**
 * An exchange: for a while after a blow lands, is blocked, parried or met, the AI stays in it. It presses on
 * and comes back at them rather than standing off, so a fight goes in bursts with a breath between them.
 */
export const EXCHANGE = {
	/** How long after the last of those it's still on (ticks). */
	lasts: 80,
	/**
	 * How much more it fancies striking and closing in meanwhile, and how much less standing off or backing
	 * away: for one as aggressive as can be, and for the rest by how aggressive they are.
	 */
	press: 1.1,
	stand: 1,
} as const;

/**
 * Coming out of being hit with them still on top of it: their next blow is very likely on its way, and
 * whatever it throws now runs into that. So before anything else it covers up, as often as it defends itself
 * (`AiLevel.defend`, and more or less with its style's `guard`): a guard, or a try at a parry.
 */
export const COVER = {
	/** They're on top of it within this (metres, as it sees them). */
	within: 2.6,
} as const;

/**
 * Whoever comes on through a light blow with a heavy one (see ARMOUR) needn't always wait their turn: so often (more or
 * less by how aggressive it is), just out of being hit with them on top of it, or behind its guard with only light blows
 * to come of the string on it, it throws a heavy one there and then, into whatever's on its way.
 */
export const THROUGH = { freed: 0.6, guarding: 0.5 } as const;

/**
 * A guard wears (see GUARD). It knows how much of its own has gone: from `from` of it on, a blow it would have held it
 * up for it rather turns aside (so much of the times it wouldn't have tried to) or gets out of the way of, as it sees
 * it coming or as it feels the one before on its guard, and it's that much surer to hit back when a string of theirs
 * has run out on it. And seeing theirs half gone or more, it goes
 * on at it: strings at a guard come up to `press` times as much, and what comes down on it from overhead `over` times.
 */
export const GUARD_WEAR = {
	from: 0.45,
	parry: 0.4,
	away: 0.6,
	punish: 0.5,
	press: 1.3,
	over: 1.6,
} as const;

/**
 * In the middle of a string with them gone (knocked away by the last blow of it, or out of there), it doesn't
 * punch on at nobody. It goes by where they were as it last saw them, and the way they were going.
 */
export const GONE = {
	/** They're gone once they're this far out of what it's about to throw at them (metres). */
	past: 0.9,
	/** How far a dive goes: a kick off a wall, a swoop, a stamp down on them (metres across). */
	dive: 6.5,
} as const;

/**
 * Up the nearest building, and down off the roof of it at them (a stomp, or a glide and a swoop): how much it fancies that
 * by how aggressive it is, with them out in the street from so far off to so far, a wall to go up no further off than so
 * far (and, unless they're busy, so much nearer to it than they are, not to be pulled down off it), and the roof of it no
 * higher than so much (metres); and how long before it thinks of it again (seconds). In a fight it once went up on one
 * for a tenth of a second in a hundred.
 */
export const ROOF = { keen: 2.2, from: 2.4, to: 12, within: 7, hurry: 1.8, high: 8, rest: 9 } as const;

/**
 * How much it fancies the big moves from out of reach (against about 1 for walking in, before how aggressive it is;
 * its hero's own power is in OWN_MOVES), now that each of them starts something: a tear leaves them reeling in front of
 * it, a strong stomp puts them up in the air to be met (see MEET_IN_AIR), and a pounce puts it on top
 * of them. They're all things to be caught out by, so it's that much likelier (`busy`) while they're in the middle of
 * something, and less at a guard.
 * One it hasn't done yet this round is the more `due` the longer it's gone without it: from `after` seconds in, up to
 * `much` times as likely `by` so many. (Showing off, once it's been `shown` it makes way for what hasn't.)
 */
export const BIG_MOVES = {
	tear: 0.5,
	stomp: 1.85,
	pounce: 0.28,
	busy: 2,
	guarded: 0.4,
	shown: 0.25,
	due: { after: 5, by: 15, much: 2.5 },
	/** A stomp's crouch for the jump, and how long it hangs up there gathering (ticks): mostly strong ones (STOMP.pop). */
	stompCrouch: [26, 40],
	stompHold: [20, 44],
} as const;

/**
 * And its hero's own power (see OWN_POWER): how much it fancies that, from how far off to how far (metres), and how
 * often it's held for all it's worth, the least and as much again by how well it finishes what it starts. Otherwise
 * it's held for as long as it takes to reach them, with so many metres to `spare` (none for a scarf: it's a surprise, or
 * it isn't much), and up to so many ticks more (`over`). With something up in their hands it's so many times as likely
 * (`armed`: a clap or a scarf knocks it out of them; a fault line only stands there for it to be thrown at); and for the
 * first three seconds of a fight, so many (`first`: or every one of his would open with it).
 */
export interface OwnMove {
	keen: number;
	from: number;
	to: number;
	full: readonly [number, number];
	spare: number;
	over: number;
	armed: number;
	first: number;
}
export const OWN_MOVES: Readonly<Record<OwnPower, OwnMove>> = {
	clap: { keen: 0.6, from: 3.5, to: 11.25, full: [0.2, 0.5], spare: 1.5, over: 46, armed: 2, first: 1 },
	fault: { keen: 0.9, from: 2.6, to: 10, full: [0.05, 0.1], spare: 1.5, over: 10, armed: 0.3, first: 0.2 },
	lash: { keen: 0.6, from: 2.6, to: 7.2, full: [0, 0], spare: -0.5, over: 6, armed: 1.5, first: 0.5 },
};
export const OWN_FIRST = 180;
/**
 * They all want standing still for, so none is for somebody on their way in, or swinging at it: started then, nine in ten
 * were knocked out of its hands. And each time it's been hit out of one, it fancies the next so many times as much, till
 * one gets to them.
 */
export const OWN_SPOILT = 0.5;

/**
 * A thunderclap from the ground wants standing still for, and takes a while: it's for someone a way off (OWN_MOVES), who
 * isn't on their way in. (Started from any nearer, or with them coming, it was knocked out of him three times in four.)
 * From the air (see CLAP.air), by the one who can, he's up over all that. So that's how much he fancies one: at someone
 * standing there with nothing better to do than guard (`keen`), and so many times as much (`caught`) with them on their
 * way in, or in the middle of something; no further off than `to` (metres). Up on a jump of so many ticks' `crouch`, and
 * on a second as that runs out; back from them on the way if they're nearer than `near`, and after them if they're
 * further off than `far` (along the ground): from there he's down, and in at them on a dash, before they are. And held
 * for so many ticks (`hold`). Having sent them up with it, he's mostly down after them like that, or else (`swoop`: this
 * often, no further off than `within`) he glides, and swoops on them from up there.
 */
export const CLAP_ALOFT = {
	keen: 0.25,
	caught: 3,
	to: 8,
	crouch: [4, 14],
	near: 2.6,
	far: 4.4,
	hold: [0, 22],
	swoop: { often: 0.4, within: 4.6 },
} as const;

/**
 * What all of them are best for, a break in the street most of all (see FAULT): they're sent flying, or lying there,
 * that far off, and it's there as they get up again. So often, once each time they go down; it starts on it so many
 * ticks before they land (`before`; or after they have, where it's less than none: any sooner, and there's no holding it
 * till somebody who lies there is up), and lets it go so that it gets to them at least so many after they can be touched
 * again (`after`), by what it has seen of them getting up.
 */
export const AS_THEY_RISE: Readonly<
	Record<OwnPower, { often: number; from: number; to: number; before: number; after: number }>
> = {
	clap: { often: 0.35, from: 3, to: 11, before: -4, after: 2 },
	fault: { often: 0.6, from: 2.2, to: 11, before: 12, after: 2 },
	lash: { often: 0.5, from: 2.4, to: 7.4, before: -9, after: 3 },
};

/**
 * A break in the street running at it (see FAULT): over it, so often (`over`), pressed so many ticks before it's there
 * (`lead`: held for a few, so it's a proper jump); out of its way on a dodge (`aside`), or behind a guard. By the time a
 * quick one has been seen let go of it's nearly here: so often (`guess`, of the times it would answer it at all), it goes
 * up as if his fists were coming straight down, and if they don't, that was a jump.
 */
export const HOP = { lead: [8, 12], over: 0.65, aside: 0.7, guess: 0.45 } as const;

/**
 * A scarf about to be lashed at it (see LASH), from as near as a strike: a jab, so often (`jab`). Otherwise down under it
 * or turned aside, as often as it does either to anything; out of its way, so often (`aside`); or a guard, which is
 * only tugged at. It can't be seen how long it'll be held: it's answered as if it were let go of at once, with a guard
 * kept up so many ticks (`braced`) in case it isn't.
 */
export const MEET_LASH = { jab: 0.5, aside: 0.35, braced: 24 } as const;

/**
 * Its blow sent them into a wall that held, and they're coming back off it to it (see WALL_BACK); or its stomp, its
 * tear or its own power has knocked them up in the air (see STOMP.pop). As often as it finishes a combo, times this,
 * it's ready for them. It gets to where they're coming down, and throws the first blow of a string to meet them once
 * they're this low (metres off its own ground) and this near.
 */
export const MEET_IN_AIR = { keen: 1.1, low: 1.15, near: 1.5 } as const;

/**
 * A second jump, for whoever has one (see AIR_JUMP): after someone still this far above them, or this far off, with the
 * first nearly spent (rising no faster than `rising`, m/s). As often as it finishes a combo, it's up again after someone
 * its own air strike has just knocked on up (within so many ticks of it landing, and no further off than `near`); as
 * often as it defends itself, up over a strike it sees coming at it from no further off than `over`; so often for a
 * stomp, to come down on them from higher; and so often as it hops in, to go right over their head and at them from the
 * far side, which is what they aren't facing. From right up against them it always does, and now and then (`close`: how
 * much it fancies that) it does so from there: `out` times as much with its back to a wall.
 */
export const HOP_AGAIN = {
	above: 1.2,
	across: 2.6,
	rising: 1.5,
	after: 50,
	near: 3.2,
	over: 3,
	stomp: 0.5,
	past: 0.5,
	close: 0.1,
	out: 3,
	/** (Slowing from this far short of being over them, metres; and falling this fast, m/s, at them wherever it is.) */
	slow: 0.8,
	down: 8,
} as const;

/**
 * What each hero fancies more or less than the rest do, by what they're good at: Kestrel the air, Basalt being right up
 * against someone, Vesper the length of her reach. (A style like a named opponent's own, which goes on top of it.)
 */
export const HERO_STYLE: Record<Moveset, AiStyle> = {
	kestrel: { jumpIn: 3, aerial: 2.2, stomp: 1.3, charge: 0.7, approach: 0.8 },
	basalt: { charge: 1.8, grab: 1.2, guard: 0.8, hover: 0.7, back: 0.6, jumpIn: 0.6, aerial: 0.6 },
	vesper: { hover: 1.3, back: 1.5, rush: 1.2, jumpIn: 0.7, grab: 0.8 },
};

/**
 * Starting a fight by going for something to throw: now and then, not nearly every other time. It makes up its mind
 * whether to once a fight, for its first few seconds: so often with something right by it (`by`, within `near` metres),
 * and so often if it would have to walk to it. If not, it's that much keener to stand off and take their measure (or
 * the two of them only ran at each other more). (Weighed afresh each time instead, a start with a car beside each of
 * them was two cars in the air every time. Not whoever throws things as a way of life: see `AiLevel.signature`.)
 */
export const FETCH_FIRST = { ticks: 300, walk: 0.12, near: 2.5, by: 0.5 } as const;

/**
 * How it keeps its feet out of a fire it has had time to see (see `Fires`): it goes no nearer than `near` metres to
 * where it would be burnt, looking so far `ahead` of itself (`dodge`: where a dodge would leave it), and turns off by as
 * little as it takes, `turn` radians at a time. In one, it gets out at once: that it feels.
 */
export const FIRE_SHY = { near: 0.3, ahead: [0.4, 0.9, 1.5], dodge: [2.3], turn: 0.3, room: 0.8 } as const;

/**
 * Going for something to throw, kick or swing: how much it fancies it with something right there (`near`: nothing, for
 * one as far off as it would go), how much more from further off them than `off` metres (`apart`), and what share of
 * that is left for one it would have to walk all the way to (`walk`: it isn't to go wandering off for things). And with them
 * sent flying, or lying a little way off (`down.from` metres), and something within `down.within`: how often it has
 * that in hand by the time they're up. With them lying nearer than that (from `down.over`), only for something right at
 * hand (`down.here`); and near enough to be come down on (`down.stomp`), less often. The longer it has gone without, the more it fancies it: from `due.after` seconds into the fight, or
 * after the last one, to `due.by`, when it's so many times as much (`due.much`). And what's light, and about lies their
 * way, it kicks at them that often (`kick`).
 */
export const FETCH = {
	near: 2.4,
	off: 6,
	apart: 0.8,
	walk: 0.35,
	due: { after: 4, by: 10, much: 4 },
	kick: 0.6,
	down: { from: 2.6, within: 5, fancy: 0.85, over: 1.3, here: 1.4, stomp: { within: 4, fancy: 0.5 } },
} as const;

/**
 * Letting fly with what it has overhead: from no further off than the thing flies in this long (seconds). Nearer, at
 * someone free to do something about it (from ten metres off, most of what it threw was seen off or stepped round);
 * further, at someone who was busy when it last saw them, as it's that much likelier to then and there (`busy`). At
 * someone running in it goes at once, from `rushed` metres further off: they come to meet it, and they'd be through the
 * range it's thrown from before it had made up its mind.
 */
export const LET_FLY = { within: 0.55, caught: 0.85, busy: 4, rushed: 2.5 } as const;

/**
 * With a manhole cover on its arm (see SHIELD). It goes up, as often as this level guards at all, against whatever it
 * sees coming that a cover stops, which is anything but a grab; and with them on their way in, from no further than
 * `near` metres, it waits behind it that often (`wait`), for so many ticks (`hold`), rather than let fly at them. That's
 * on sight. So often (`means`) it has made up its mind to that as it pulls one up, before it throws it: up with it once
 * they're within `from` metres, for no longer than it has to be (`most` ticks, with nothing coming; and not if they
 * haven't come in `bored`).
 *
 * And with them behind one: a grab goes round it, so it fancies one that much more (`grab`), and a blow charged all the way knocks
 * it off their arm (`charge`); a string only rings on it (`string`).
 */
export const WITH_COVER = {
	near: 4.5,
	wait: 0.6,
	hold: 45,
	means: 0.4,
	from: 3.4,
	most: 70,
	bored: 100,
	grab: 1.7,
	charge: 2,
	string: 0.4,
} as const;

/**
 * Something slung along the ground at its legs (see SLING): up over it, so often (`often`), if it's far enough off for that. It
 * takes a proper jump (crouched for so many ticks), begun that long before it's there (`lead`, ticks).
 */
export const OVER_SLUNG = { often: 0.5, crouch: 15, lead: [24, 30] } as const;

/** Dashing in at them from out of reach (see DASH), when there's a clear way to. */
export const DASH_IN = {
	/** How much it fancies that, at the least and for how aggressive it is. */
	keen: 0.25,
	aggressive: 0.85,
	/** So many times that in the middle of an exchange (see EXCHANGE): driven apart, it's straight back in. */
	exchange: 2,
	/** How much less it fancies walking in while it could dash. */
	walk: 0.7,
	/**
	 * And how much more the other things it does from there (throwing something, a running strike, a pounce, a
	 * tear, a clap): it's out there for less of the time now, and there's more to a fight than dashing in.
	 */
	others: 1.4,
	/** The chance it has a grab for them when it gets there, and how much likelier against someone who guards a lot. */
	grab: 0.15,
	guarded: 1.2,
	/**
	 * One seen coming in at it: of the times it does something about that, how often it meets it with a blow, or steps
	 * round it. That wants so many ticks (`time`) before they're there: later than that, a step only took it out from
	 * behind its guard, and it was hit coming out of it. (On normal, most dashes are nearly there by the time it sees one.)
	 */
	meet: 0.35,
	aside: 0.3,
	time: 5,
} as const;

/**
 * How much the AI mixes it up, so a fight isn't the same few strings over and over: a person
 * has favourites, but doesn't throw the same thing every time.
 */
export const VARIETY = {
	/** It remembers this many of the strings it last started... */
	strings: 5,
	/** ...and fancies one of them this much as much again, for each time it's among them. */
	again: 0.3,
	/** Opening as one of those did, or ending with the same blow: this much as much, for each. */
	sameStart: 0.7,
	sameEnd: 0.75,
	/**
	 * How much more damage a string does counts for in choosing it: as damage to this power (1: in
	 * proportion; less, and a lighter string comes up more often against a heavier one).
	 */
	greed: 0.5,
	/** A string that ends with one of its hero's own blows (the hardest there are) is this much more fancied. */
	own: 1.4,
	/** A string with a blow in it that it hasn't thrown yet this fight is this much more fancied. */
	untried: 1.6,
	/** The chance a string that steps back to start (←P, ←K) is in the running at all, in open play. */
	stepBack: 0.55,
	/** It remembers its last few attacks (a string, a grab, a charged blow, a clap...)... */
	attacks: 3,
	/** ...and each time one of them is among those, it is this much as likely to come next. */
	repeat: 0.8,
	/** A way of finishing a grab it used in one of its last two: this much as likely, for each. */
	finish: 0.45,
} as const;
