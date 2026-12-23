import { CAUSES } from "./coach";
import type { Lesson } from "./lessons";

/** One moment of a fight, and what to do in it. `id` is what it's kept by, once it's been done. */
export interface Situation extends Lesson {
	id: string;
}

/**
 * The second set of trials, after the strings: not what to press, but when. In each the practice dummy brings the one
 * moment about over and over, and each leads on to the next. They're played as the lessons are (see `LessonRun`).
 */
export const SITUATIONS: readonly Situation[] = [
	{
		id: "second",
		title: "Parry the second blow",
		say: "The dummy throws two: a backfist, then a fist brought down on you. Take the first on {Block}, let go, and press {Block} again just as the second gets there. Parry two.",
		check: "parrySecond",
		need: 2,
		dummy: "pair",
	},
	{ ...CAUSES.grabbed.drill, id: "grab" },
	{
		id: "whirlwind",
		title: "Punish a whirlwind kick",
		say: "The dummy throws {Punch} {Punch} {Kick} {Kick}. Hold {Block} through all four. It's longer getting over the last, a whirlwind kick, than you are: once that's on your guard, tap {Punch} till yours comes out. Punish two.",
		check: "punishWhirlwind",
		need: 2,
		dummy: "whirlwind",
	},
	{
		id: "rising",
		title: "Meet them as they rise",
		say: "Put the dummy down ({Punch} {Punch} {Kick} {Kick} does it) and walk up to it. It comes up sweeping at your legs, and nothing touches it till it's on its feet: swing just before that, and yours lands first. Meet it twice.",
		check: "meetRising",
		need: 2,
		dummy: "rise",
	},
];
