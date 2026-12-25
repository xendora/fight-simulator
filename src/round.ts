import type { Step } from "./content/answer";
import { cityArena, isCity } from "./content/city";
import type { FighterDef } from "./content/fighters";
import { type Staging, stageFor } from "./content/stage";
import type { SimEvent } from "./sim/events";
import { NEUTRAL } from "./sim/input";
import { type InputPair, type Rules, Sim } from "./sim/sim";
import type { Wreck } from "./sim/wreck";

/**
 * What a round is built from: its seed, who fights, its rules, where it
 * starts, and what the player has left going into it. Every round is built
 * from one (`buildRound`), and the app keeps the one it's playing, so the
 * same round can be built again on the side and played from its log to the
 * same end, tick for tick (a knockout's clip: see movie/clip.ts).
 */
export interface RoundStart {
	seed: number;
	/** In play order: the player's hero (in their suit) first. */
	fighters: [FighterDef, FighterDef];
	/** The clock, the share of damage blows do, survival's shades (see `Rules`). */
	rules: Partial<Rules>;
	/** Which of the city's starts it's fought from (see `STARTS`), and with brickwork or without. */
	start: number;
	brickwork: boolean;
	/** A movie's scene, which says where it is instead, or a stage of the select screen's (null: the city, as a match has it). */
	scene: Staging | null;
	/** Who's to come in after the first two (a movie's: see `Scene.cast`). */
	bench?: readonly FighterDef[];
	/** The share of their health player 1 starts with (survival carries it from wave to wave; null: all of it). */
	health: number | null;
	/** What the round before it left of the street, if it goes on from one (null: it's all as it was built). */
	wreck: Wreck | null;
	/** Which round of the match it is (1 outside a match). */
	round: number;
	/** How far the city has got to answering it as it starts (see ANSWER; 0: nobody has noticed). */
	answer: Step;
}

/** Build a round from where it starts. */
export async function buildRound(r: Readonly<RoundStart>): Promise<Sim> {
	const arena = r.scene
		? stageFor(r.scene, { brickwork: r.brickwork })
		: cityArena({ brickwork: r.brickwork, start: r.start, side: r.rules.seenFrom === "side" });
	if (r.rules.shades && isCity(arena)) arena.shades = r.rules.shades.count;
	if (r.answer && isCity(arena)) arena.answer = r.answer;
	// (A copy of the rules each: a round's own can change as it's played.)
	const rules = { ...r.rules, ...(r.rules.shades ? { shades: { ...r.rules.shades } } : {}) };
	const sim = await Sim.create({ seed: r.seed, fighters: r.fighters, arena, rules, wreck: r.wreck, bench: r.bench });
	if (r.health !== null) {
		const me = sim.fighters[0];
		me.hp = Math.max(1, Math.round(me.def.maxHp * r.health));
	}
	return sim;
}

/** Where a round's knockout came: its tick, and the fight's fingerprint just after it (`Sim.hash`). */
export interface Knockout {
	tick: number;
	hash: string;
}

/** The first knockout among some events, if there is one. */
export function knockoutIn(events: readonly SimEvent[]): Extract<SimEvent, { type: "ko" }> | null {
	for (const e of events) if (e.type === "ko") return e;
	return null;
}

/** How a round ended, and who won it (null: nobody). */
export interface Ending {
	how: "ko" | "time" | "draw";
	winner: 0 | 1 | null;
}

/**
 * The end of a round, if it's among some events: a knockout or the clock running out, whichever came first. (There can be
 * both in a frame of many ticks, where a blow already on its way lands just after time.)
 */
export function endIn(events: readonly SimEvent[]): Ending | null {
	for (const e of events) {
		if (e.type === "ko") return { how: "ko", winner: e.winner };
		if (e.type === "timeUp") return { how: e.winner === null ? "draw" : "time", winner: e.winner };
	}
	return null;
}

/** Both held still: how a match has them once it's decided, and so what follows a log that has run out. */
export const STILL: InputPair = [NEUTRAL, NEUTRAL];

/** A replay that doesn't come to its knockout as it was played. */
export const UNREPLAYED = "The knockout couldn't be replayed";

/**
 * A round played again from its log, on a twin of it built from where it
 * started. Each tick is as it was played; past the end of the log both
 * stand still, as they do once a match is decided. Its knockout is checked
 * against the one played: on the same tick, and the same fight there to the
 * last bit. If it isn't, it stops (an `UNREPLAYED` error).
 */
export class Replay {
	/** The knockout has come, as it did when it was played. */
	knockedOut = false;

	constructor(
		readonly sim: Sim,
		private readonly log: readonly InputPair[],
		private readonly ko: Readonly<Knockout>,
	) {}

	/** One tick on. */
	step(): void {
		const sim = this.sim;
		sim.step(this.log[sim.tick] ?? STILL);
		if (this.knockedOut) return;
		const ko = knockoutIn(sim.peekEvents());
		if (ko) {
			if (ko.tick !== this.ko.tick || sim.hash() !== this.ko.hash) throw new Error(UNREPLAYED);
			this.knockedOut = true;
		} else if (sim.tick > this.ko.tick) throw new Error(UNREPLAYED);
	}
}
