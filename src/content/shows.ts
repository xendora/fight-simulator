import type { Moveset } from "./fighters";
import { comboPaths } from "./moves";
import type { Act, Beat, Finish } from "./scenes";
import type { Staging } from "./stage";

/**
 * "Show me", on the move list: what's done to show a line of it, as the beats of a script (see `Choreography`), by
 * whoever's list it is and on somebody who only stands there. A string goes by its presses (`beatsFor`); this is
 * whatever else there is that two people can show. `tests/shows.test.ts` has every one of them done, by every hero.
 */

/**
 * Where: in front of the Kiosk, a few steps from its wall (there's a kick off one to be shown), with room between them
 * for a run, and nobody about but the two of them.
 */
export const SHOWN_AT: Staging = {
	crowd: 0,
	spawns: [
		{ x: -3.4, z: -15.6 },
		{ x: 4, z: -15.6 },
	],
};

/** They stand there this long before it's done, for whoever's watching to have found them (ticks). */
export const SHOWN_AFTER = 24;

const me = (act: Act): Beat => ({ who: 0, act });
const grab = (finish: Finish): Beat[] => [me({ do: "grab", finish })];

/** For what's done to somebody lying there: put down first. */
const DOWN = me({ do: "string", inputs: "←P P" });

export const SHOWS = {
	// Holding them.
	throw: grab("throw"),
	takedown: grab("takedown"),
	hurl: grab("hurl"),
	headbutt: grab("headbutt"),
	ownFinish: grab("own"),
	drive: grab("drive"),
	superHurl: grab("superHurl"),
	plummet: [me({ do: "string", inputs: "P P P P", up: "plummet" })],
	pounce: [me({ do: "pounce" })],
	legSmash: [DOWN, me({ do: "smash" })],
	// Something out of the street.
	throwIt: [me({ do: "lift" })],
	// Not being hit. (The other one starts it, and is answered.)
	parry: [
		me({
			do: "trade",
			goes: [
				{ who: 1, inputs: "P", met: "p" },
				{ who: 0, inputs: "P P K K", met: "t" },
			],
		}),
	],
	duck: [
		me({
			do: "trade",
			goes: [
				{ who: 1, inputs: "P P", met: "dd" },
				{ who: 0, inputs: "K K", met: "t" },
			],
		}),
	],
	clash: [me({ do: "meet", inputs: ["P P", "P P"], dash: true })],
	// The powers, and getting about.
	charge: [me({ do: "charge", button: "punch" })],
	tear: [me({ do: "tear" })],
	power: [me({ do: "clap", power: 0.8 })],
	dash: [me({ do: "string", inputs: "P P P P", dash: true })],
	sprint: [me({ do: "string", inputs: "run P P K" })],
	glide: [me({ do: "glide" })],
	wallRun: [me({ do: "wall" })],
	springboard: [me({ do: "air", inputs: "air P", spring: "air K" })],
	stomp: [me({ do: "stomp" })],
} as const satisfies Record<string, readonly Beat[]>;

export type ShowId = keyof typeof SHOWS;

/** How this is shown: a string, by its presses, for a hero with this set of moves, or something else by its name above (null: it can't be). */
export function beatsFor(what: string, set: Moveset): readonly Beat[] | null {
	if (what in SHOWS) return SHOWS[what as ShowId];
	const path = comboPaths(set).find((p) => p.inputs === what);
	if (!path) return null;
	switch (path.context) {
		case "air":
			return [me({ do: "air", inputs: what })];
		case "glide":
			return SHOWS.glide;
		case "wall":
			return SHOWS.wallRun;
		case "downed":
			return [DOWN, me({ do: "drop" })];
		case "floor":
			return [DOWN, me({ do: "string", inputs: what })];
		case "mount":
			return SHOWS.pounce;
		default:
			return [me({ do: "string", inputs: what })];
	}
}
