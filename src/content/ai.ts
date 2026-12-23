/**
 * The AI opponent's tuning, as data. Ticks are simulation ticks (60 a second).
 *
 * The AI plays through a controller like a person: it sees the fight a
 * little late, weighs its options a few times a second and presses buttons.
 * Difficulty changes how late it sees, how well it defends, how cleanly it
 * finishes combos and how much it presses.
 */

export type Difficulty = "easy" | "normal" | "hard";
export const DIFFICULTIES: readonly Difficulty[] = ["easy", "normal", "hard"];

/** What the AI weighs in open play (see `FighterAI.choose`). */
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
	| "runUp"
	| "approach"
	| "hover"
	| "back"
	| "guard"
	| "weave"
	| "circle";

/** The ways it finishes a grab (see `FighterAI.finishFor`). */
export type AiFinish = "throw" | "takedown" | "hurl" | "headbutt" | "knees" | "drive";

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
	/** Not saving, the chance it pays for a tear (or a thunderclap) that's still resting when it next has a use for one: decided once a rest. */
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
	 * What needs room, and how much (metres): a run, a dash through, the air, a thunderclap's wave, the time to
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

export const AI_LEVELS: Readonly<Record<Difficulty, AiLevel>> = {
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
	/** Rushing starters (→P, →K) reach this far. */
	rush: 3.1,
	/** Where it likes to hover in open play: just outside a rushing starter's reach, so they have to step in first. */
	hover: [3.2, 3.8] as const,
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
	/** What it reckons is coming: the quick strikes there are, and it goes by how long each takes to land. */
	from: ["jab", "rushElbow", "frontKick"] as const,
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
 * Its blow sent them into a wall that held, and they're coming back off it to it (see WALL_BACK): as often as it
 * finishes a combo, times this, it's ready for them. It gets to where they're coming down, and throws the first blow
 * of a string to meet them once they're this low (metres off its own ground) and this near.
 */
export const OFF_WALL = { keen: 1.1, low: 1.15, near: 1.5 } as const;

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

/** Dashing in at them from out of reach (see DASH), when there's a clear way to. */
export const DASH_IN = {
	/** How much it fancies that, at the least and for how aggressive it is. */
	keen: 0.15,
	aggressive: 0.6,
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
	/** One seen coming in at it: of the times it does something about that, how often it meets it with a blow, or steps round it. */
	meet: 0.35,
	aside: 0.3,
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
