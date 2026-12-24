import type { Opened } from "../progress/coach";
import { LESSONS, type Lesson, type LessonCheck } from "./lessons";
import { MOVES, type MoveId } from "./moves";
import { isOwnPower, POWER_NAMES } from "./power";

/**
 * What beats a player, and what to do about it: a line on the card of a round
 * they've lost, two on the result of a match, and a drill to practise it in.
 * Every combo and every grab on them is put down to what they were doing as
 * it started (see `Coach` in src/progress/coach.ts), but only to something
 * with one clear answer. Anything else (hit coming out of a dodge, or in the
 * air) isn't here, and nothing is said of it: wrong advice is worse than none.
 *
 * Each answer was tried on every opening it's given for in 128 rounds lost to
 * the AI on normal, by the AI itself and by scripts of how people play (851
 * openings): the round played again to just before, and the answer given
 * there. How often that kept them out of it is beside each. (Block as their
 * own blow ends, the obvious thing to say, did one time in four.)
 */
export type CauseId =
	/** On their feet, with no guard up. */
	| "open"
	/** Let go of Block just before the blow came, or tapped it and caught nothing (see PARRY_WHIFF). */
	| "dropped"
	/** Ducking, under a blow that comes in low. */
	| "ducking"
	/** A strike of theirs was parried. */
	| "parried"
	/** Winding up a strike of their own, the first of a string. */
	| "windup"
	/** Further on in a string of their own that wasn't landing, or just out of it. */
	| "after"
	/** Reaching for a grab. */
	| "reaching"
	/** What no guard stops: a stomp, a pounce, a strike charged all the way or off a long run. */
	| "through"
	/** Behind a guard that gave: worn through by all it had stopped (see GUARD). */
	| "worn"
	| "grabbed"
	/** Hit again in the air or on their back, when they could have been out of it. */
	| "down"
	/** Dashed onto a strike. */
	| "dashing";

export interface Cause {
	/** What beat them: {times} is how often, and {own} what their own blow was (a punch, a kick). */
	what: string;
	/** And what to do about it (a key written as its action's name in braces, {Block}, as in a lesson). */
	answer: string;
	/** Where to practise that: a drill of its own, or one of the lessons. */
	drill: Lesson;
}

/** The lesson that's done by this. */
const lessonOn = (check: LessonCheck) => LESSONS.find((l) => l.check === check) as Lesson;

export const CAUSES: Readonly<Record<CauseId, Cause>> = {
	// (Every time: Block held from a tenth of a second before, or longer.)
	open: {
		what: "Hit with no guard up {times}.",
		answer: "Hold {Block} when they come at you.",
		drill: lessonOn("block"),
	},
	// (Every time.)
	dropped: {
		what: "Let go of your guard too soon {times}.",
		answer: "Hold {Block} till they've finished.",
		drill: lessonOn("block"),
	},
	// (Every time.)
	ducking: {
		what: "Caught ducking {times}.",
		answer: "Only high blows go over you: hold {Block} instead.",
		drill: lessonOn("block"),
	},
	// (99%, in place of the blow that was parried. Once it has been, nothing helps.)
	parried: {
		what: "Your {own} was parried {times}.",
		answer: "Stop a blow sooner, and hold {Block}.",
		drill: {
			title: "Stop, and block",
			say: "The dummy guards your string and hits straight back. {Punch} {Punch}, and leave it at that: hold {Block} for what comes. Block three.",
			check: "stopAndBlock",
			need: 3,
			dummy: "answer",
		},
	},
	// (99%, in place of the blow.)
	windup: {
		what: "Hit while winding up your own {own} {times}.",
		answer: "Take theirs on {Block} first, then hit back.",
		drill: {
			title: "Block, then hit back",
			say: "The dummy throws a punch every two seconds. Don't swing into it: hold {Block}, and once it has landed on your guard, let go and press {Punch}. Hit back three times.",
			check: "hitBack",
			need: 3,
			dummy: "jab",
		},
	},
	// (90%: a dodge cuts what's left of a strike short, which a guard has to wait for.)
	after: {
		what: "Caught after your own {own} {times}.",
		answer: "Push away and press {Dodge} as it ends.",
		drill: {
			title: "Strike, and get away",
			say: "The dummy guards your string and hits straight back. {Punch} {Punch}, and as the second one ends, push away and press {Dodge}: its blow meets nothing. Get away three times.",
			check: "strikeAndGo",
			need: 3,
			dummy: "answer",
		},
	},
	// (At someone guarding, 96% of grabs catch them; at someone in the middle of a strike, 15%.)
	reaching: {
		what: "Hit while reaching for a grab {times}.",
		answer: "A blow beats a grab: keep {Grab} for when they're guarding.",
		drill: {
			title: "Grab a guard",
			say: "A grab goes through a guard, but a blow beats it. The dummy guards, and now and then it drops that to punch. With its guard up, press {Grab}, then {Punch}. Throw it twice.",
			check: "throw",
			need: 2,
			dummy: "guard",
		},
	},
	// (95%. Block, 47%.)
	through: {
		what: "Hit {times} by what no guard stops.",
		answer: "At a stomp, a pounce or a big wind-up, push away and press {Dodge}.",
		drill: {
			title: "Away from a big one",
			say: "The dummy winds up a kick that goes through a guard. As it does, push away and press {Dodge}. Get away twice.",
			check: "getAway",
			need: 2,
			dummy: "launch",
		},
	},
	// (72%, a quarter of a second after it goes orange. Held on, 12%: what doesn't wear it through grabs them. Parrying
	// the next, 17%. A punch straight back does as well, but only at the end of a string.)
	worn: {
		what: "Your guard was worn through {times}.",
		answer: "Once the GUARD bar turns orange, push away and press {Dodge}.",
		drill: {
			title: "Out from behind it",
			say: "The dummy strings its punches together and hardly stops. Hold {Block} till the GUARD bar under your health turns orange, then push away and press {Dodge}. Get out twice before it breaks.",
			check: "leaveGuard",
			need: 2,
			dummy: "press",
		},
	},
	// (95%, even a quarter of a second after the catch.)
	grabbed: {
		what: "Grabbed {times}.",
		answer: "A guard won't stop it: tap {Grab} the moment they have you.",
		drill: {
			title: "Break a grab",
			say: "The dummy walks up and grabs you. The moment it has you, tap {Grab}, and you break free. Break two.",
			check: "breakFree",
			need: 2,
			dummy: "grab",
		},
	},
	// (83% pressed at once; every time, pressed a moment before they'd have been hit again.)
	down: {
		what: "Hit again before you were up {times}.",
		answer: "Press {Dodge} as you're sent flying: you flip or roll out of it.",
		drill: {
			title: "Out of the air",
			say: "The dummy winds up a kick that sends you flying. While you're in the air, press {Dodge}: you roll straight up as you land, or flip out of it higher up. Do it twice.",
			check: "recover",
			need: 2,
			dummy: "launch",
		},
	},
	// (Every time, a tenth of a second before.)
	dashing: {
		what: "Dashed onto a blow {times}.",
		answer: "Press {Block} on the way in: your guard comes straight up.",
		drill: {
			title: "Dash in, guard up",
			say: "From a few metres off, push toward the dummy and tap {Dodge}: you dash in. It punches as you get there, so hold {Block} on the way. Do it twice.",
			check: "dashAndBlock",
			need: 2,
			dummy: "meet",
		},
	},
};

const often = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

/** What to say of one reason they were opened up: what it was and how often, and what to do about it (its keys still in braces). */
export function adviceOn(o: Readonly<Opened>): { what: string; answer: string } {
	const { what, answer } = CAUSES[o.cause];
	const own = o.kicks === 0 ? "punch" : o.punches === 0 ? "kick" : "blow";
	return { what: what.replace("{own}", own).replace("{times}", often(o.times)), answer };
}

/** What isn't a strike or a hero's own power with a name of its own. */
const CALLED: Partial<Record<keyof Opened["by"], string>> = {
	stomp: "stomp",
	pounce: "pounce",
	tear: "tear-through",
};

/** What it started with most of the times, if there's one thing: "a Jab" (a grab needs no saying). */
export function mostly(o: Readonly<Opened>): string | null {
	const all = Object.entries(o.by) as [keyof Opened["by"], number][];
	const [by, n] = all.sort((a, b) => b[1] - a[1])[0] ?? ["grab", 0];
	if (n < 2 || n * 2 <= o.times) return null;
	const strike = by in MOVES ? MOVES[by as MoveId] : null;
	const power = isOwnPower(by) ? POWER_NAMES[by].name.toLowerCase() : undefined;
	const name = strike ? (strike.technique ?? strike.name) : (power ?? CALLED[by]);
	return name ? `${/^[AEIOU]/.test(name) ? "an" : "a"} ${name}` : null;
}
