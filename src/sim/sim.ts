import type { ArenaDef } from "../content/arena";
import type { FighterDef } from "../content/fighters";
import type { InputFrame } from "./input";
import type { ShadeRule } from "./shades";
import { Works } from "./works";
import type { Wreck } from "./wreck";

export type InputPair = readonly [InputFrame, InputFrame];

export interface SimOptions {
	arena?: ArenaDef;
	fighters?: [FighterDef, FighterDef];
	/** Who else there is to come in, one after another, as somebody is knocked out (a movie's: see `Works.enter`). */
	bench?: readonly FighterDef[];
	seed?: number;
	rules?: Partial<Rules>;
	/** What an earlier round of the same match left of the city (see `wreckOf`): it starts out like that. */
	wreck?: Wreck | null;
}

export interface Rules {
	/** Training: health refills once a fighter has gone a moment without being hit. */
	refillHealth: boolean;
	/** A round's length in ticks (0: no limit). When it runs out, whoever has more of their health left wins. */
	timeLimit: number;
	/** Training: the super hurl needs no meter. */
	freeSuper: boolean;
	/**
	 * Every blow does this share of its damage (1: all of it). For fights
	 * that are meant to last: a show of everything the fighters can do.
	 */
	damageScale: number;
	/** Nobody can be knocked out before this tick (0: no such rule): until then, a blow leaves them at least a sliver. */
	noKoBefore: number;
	/** A blow now knocks them out, however much they have left: the one a movie's script means to be the last. */
	fatal?: boolean;
	/** A strike that knocks someone out sends them off at least this fast (m/s: along, up), for a movie's last blow. */
	sentOff?: readonly [number, number];
	/** With the other one knocked out, the winner turns the way they walk (a movie's ending), not to whoever is down. */
	atEase?: boolean;
	/** Bullet time for the player, the first fighter: the ticks that a part of their meter buys (left out: there's none). */
	bulletTime?: number;
	/** Survival: one fighter's shades come for the other, and their blows land (left out: they hurt nobody). */
	shades?: ShadeRule;
	/** What's burning is only to look at: it hurts nobody and sets nothing off (a movie, a trial, a lesson). */
	harmlessFire?: boolean;
	/**
	 * Which of them the camera starts behind (left out: the first), or that it's side-on, with the first of them on the
	 * left: the crowd that's there already is where it looks.
	 */
	seenFrom?: 0 | 1 | "side";
}

/** What anybody may see of it. The rest is for its rules' own files (see `Works`), and stays with them unless it's put here. */
type Open =
	| "tick"
	| "seed"
	| "rng"
	| "arena"
	| "fighters"
	| "inputLog"
	| "rules"
	| "winner"
	| "timeUp"
	| "destruction"
	| "props"
	| "crowd"
	| "getaway"
	| "fires"
	| "jets"
	| "step"
	| "revive"
	| "enter"
	| "bench"
	| "laid"
	| "show"
	| "drainEvents"
	| "peekEvents"
	| "liftable"
	| "solidAlong"
	| "ontoAlong"
	| "headroom"
	| "buildingAlong"
	| "debugLines"
	| "hash"
	| "dispose";

/**
 * The whole game state and its rules. It has no idea a renderer exists:
 * graphics, audio and UI only read from it, which is what makes headless
 * tests, AI-vs-AI runs and replays possible.
 */
export interface Sim extends Pick<Works, Open> {}
export const Sim: { create(options?: SimOptions): Promise<Sim> } = Works;
