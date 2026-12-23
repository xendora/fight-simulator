import { type Library, libraryOf } from "../../src/anim/library";
import type { Pose } from "../../src/anim/pose";
import { rockedFrom } from "../../src/anim/reactions";
import { type FighterDef, heroes } from "../../src/content/fighters";
import { opponentDef, ROSTER } from "../../src/content/ladder";

/** Everybody there is to fight as or against: the heroes, and the ladder's opponents, who stand in ways of their own. */
export const everyone = (): FighterDef[] => [...heroes(), ...ROSTER.map(opponentDef)];

/** Every pose of how somebody comes in, and of what they do having won, by name. */
export function flourishesOf(def: FighterDef): [string, Readonly<Pose>][] {
	const { enter, wins } = libraryOf(def.look).flourishes;
	const all = [["coming in", enter], ...wins.map((w, i) => [`having won (${i + 1})`, w] as const)] as const;
	return all.flatMap(([name, what]) => what.keys.map((k): [string, Readonly<Pose>] => [`${name}, ${k.at}`, k.pose]));
}

/** Every pose somebody has, by name: their own library, getting up, every way a blow rocks them, at its most, coming in and having won. */
export function posesOf(def: FighterDef): [string, Readonly<Pose>][] {
	const own: Library = libraryOf(def.look);
	return [
		...Object.entries(own.poses),
		["nearly done", own.spent],
		...own.climb.map(([at, p]): [string, Readonly<Pose>] => [`getting up, ${at}`, p]),
		...own.spring.map(([at, p]): [string, Readonly<Pose>] => [`springing up, ${at}`, p]),
		...Object.entries(rockedFrom(own.poses.guard, own.motion.rocked)),
		...flourishesOf(def),
	];
}
