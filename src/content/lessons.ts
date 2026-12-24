import type { DummyMode } from "../sim/ai/trainingDummy";
import type { Moveset } from "./fighters";
import { OWN_POWER, type OwnPower, POWER_NAMES } from "./power";

/** What counts toward a lesson: something the player does, seen in the fight's events (see `LessonRun`). */
export type LessonCheck =
	| "move"
	| "punch"
	| "kick"
	| "string"
	| "block"
	| "parry"
	| "dodge"
	| "jump"
	| "throw"
	| "thing"
	| "tear"
	| "clap"
	| "breakOut"
	| "superHurl"
	// The drills' own (see CAUSES): a blow blocked straight after striking, one landed straight after blocking, away
	// straight after striking, or from a strike being wound up, or from behind a guard with little left of it, one
	// blocked on the way in on a dash, out of a grab, and out of being knocked flying.
	| "stopAndBlock"
	| "hitBack"
	| "strikeAndGo"
	| "getAway"
	| "leaveGuard"
	| "dashAndBlock"
	| "breakFree"
	| "recover"
	// The situations' own (see SITUATIONS): a parry straight after a blow stopped or taken, a hit on them still getting
	// over the whirlwind kick that was blocked, and one that lands as they get to their feet.
	| "parrySecond"
	| "punishWhirlwind"
	| "meetRising";

/**
 * One step of the guided first fight: one button at a time, against the
 * practice dummy. What it's called, what to do (a key written as its
 * action's name in braces, {Punch}, {Move} for the four that move, and {Break}
 * for whatever breaks out of being hit: each shown as it's set), what counts
 * and how many of it, and what the dummy does
 * meanwhile. (A drill is one of these on its own: see `src/content/coach.ts`.
 * The situations are a list of their own: see `src/content/situations.ts`.)
 */
export interface Lesson {
	title: string;
	say: string;
	/** What to do where that's each hero's own to know: said to whoever plays them, under its own name (see `wordsOf`). */
	own?: Readonly<Record<OwnPower, string>>;
	/** What to do on a touch screen, where that's something else ({Hurl} is a button there). */
	touch?: string;
	check: LessonCheck;
	need: number;
	dummy: DummyMode;
}

/** What a lesson is called and says to whoever's playing with this set of moves (`touch`: on a touch screen). */
export function wordsOf(lesson: Lesson, set: Moveset, touch = false): { title: string; say: string } {
	const power = OWN_POWER[set];
	if (lesson.own) return { title: POWER_NAMES[power].name, say: lesson.own[power] };
	return touch && lesson.touch ? { title: lesson.title, say: lesson.touch } : lesson;
}

/**
 * The guided first fight, in order: moving, the two strikes and a string, then
 * keeping the dummy's punches off (it throws one every two seconds: `jab`),
 * getting about, the grab and a throw, what's lying in the street, the big moves,
 * and what the super meter is for, the super hurl last. A new player who finishes it has landed a parry,
 * a throw and a super hurl. (Movement is metres walked.)
 */
export const LESSONS: readonly Lesson[] = [
	{
		title: "Move",
		say: "{Move} to walk. Forward is always toward the dummy, wherever the camera is. Walk up to it.",
		touch:
			"Put a thumb down by {Move}, anywhere on that side, and slide it: you walk that way. Up is always toward the dummy. Walk up to it.",
		check: "move",
		need: 4,
		dummy: "stand",
	},
	{ title: "Punch", say: "{Punch} punches. Land three on the dummy.", check: "punch", need: 3, dummy: "stand" },
	{
		title: "Kick",
		say: "{Kick} kicks: slower than a punch, and it reaches further. Land two.",
		check: "kick",
		need: 2,
		dummy: "stand",
	},
	{
		title: "A string",
		say: "{Punch} {Punch} {Punch}: press each as the blow before it lands, and the three run on into one string. Land all three.",
		check: "string",
		need: 1,
		dummy: "stand",
	},
	{
		title: "Block",
		say: "The dummy punches back now. Hold {Block} to block. Block two punches.",
		check: "block",
		need: 2,
		dummy: "jab",
	},
	{
		title: "Parry",
		say: "Tap {Block} just as a punch is about to land, not before: it's turned aside, and the dummy is left open. Parry one, then hit it.",
		check: "parry",
		need: 1,
		dummy: "jab",
	},
	{
		title: "Dodge",
		say: "{Dodge} dodges out of the way; with no direction pushed, you duck under it. Dodge twice.",
		check: "dodge",
		need: 2,
		dummy: "jab",
	},
	{
		title: "Jump",
		say: "{Jump} jumps. Hold it longer to leap higher: up to the roofs. Jump twice.",
		check: "jump",
		need: 2,
		dummy: "stand",
	},
	{
		title: "Grab and throw",
		say: "Up close, {Grab} grabs. A grab gets through a block. Then {Punch} throws them over your back. Throw the dummy.",
		check: "throw",
		need: 1,
		dummy: "stand",
	},
	{
		title: "Pick up and throw",
		say: "Crates, bins, benches, cars: walk up to one away from the dummy, and {Grab} picks it up. {Kick} throws it, and {Punch} swings it. Hit the dummy with something.",
		check: "thing",
		need: 1,
		dummy: "stand",
	},
	{
		title: "Tear through",
		say: "{Tear} is a dash straight through whatever is in the way: walls, cars. It stops at the dummy, and leaves it reeling. Tear into it.",
		check: "tear",
		need: 1,
		dummy: "stand",
	},
	{
		title: "Your own power",
		say: "Hold {Clap}, then let go: it's your hero's own power, and stronger the longer you held it. Hit the dummy with it.",
		own: {
			clap: "Hold {Clap}, then let go: a shockwave goes out the way you face, further the longer you held it. Hit the dummy with one.",
			fault:
				"Hold {Clap}, then let go: your fists go into the ground, and the street breaks open in a line, straight ahead, further the longer you held it. Catch the dummy with one.",
			lash: "Hold {Clap}, then let go: your scarf lashes out straight ahead, further the longer you held it, and hauls in whoever it finds. Catch the dummy with it.",
		},
		check: "clap",
		need: 1,
		dummy: "stand",
	},
	{
		title: "Break out",
		say: "The dummy throws strings now. In the middle of being hit, press {Break}: it throws the two of you apart, for one of the three parts of the SUPER bar under your health. Break out twice.",
		touch:
			"The dummy throws strings now. In the middle of being hit, press {Break}: it throws the two of you apart, for a third of the SUPER bar. Break out twice.",
		check: "breakOut",
		need: 2,
		dummy: "string",
	},
	{
		title: "Super hurl",
		say: "All three parts of the SUPER bar are a super hurl: grab them with {Grab} and press {Jump}. You swing them round and throw them through everything, to the far wall. It's full now.",
		touch:
			"All three parts of the SUPER bar are a super hurl: {Hurl} beside them takes hold of them, and pressed again throws them through everything, to the far wall. It's full now.",
		check: "superHurl",
		need: 1,
		dummy: "stand",
	},
];
