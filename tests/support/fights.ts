import { AI_LEVELS, type Difficulty } from "../../src/content/ai";
import { heroes } from "../../src/content/fighters";
import { opponentDef, ROSTER } from "../../src/content/ladder";
import { suitsFor, wearing } from "../../src/content/suits";
import { MATCH } from "../../src/match";
import type { Tape, TapedRound } from "../../src/replay/tape";
import { buildRound, endIn, type RoundStart, STILL } from "../../src/round";
import { FighterAI } from "../../src/sim/ai/fighterAI";
import type { Rules } from "../../src/sim/sim";

/** Ticks both are held at the start of a round, while it's called (as the app holds them). */
const INTRO = Math.round((MATCH.announce + MATCH.ready) * 60);

/** A round fought out by two of the AI and written down, as the app writes down one of the player's. */
export async function fought(start: RoundStart, level: Difficulty = "normal"): Promise<TapedRound> {
	const sim = await buildRound(start);
	try {
		const them = ROSTER.find((o) => o.name === start.fighters[1].name);
		const one = new FighterAI(start.seed * 7 + 1, level, sim);
		const two = new FighterAI(start.seed * 13 + 5, them?.level ?? AI_LEVELS[level], sim);
		const props = sim.props ?? undefined;
		for (;;) {
			const [a, b] = sim.fighters;
			sim.step(sim.tick < INTRO ? STILL : [one.think(a, b, props), two.think(b, a, props)]);
			const end = endIn(sim.drainEvents());
			if (end) return { start, end: { ...end, hash: sim.hash() }, log: sim.inputLog.slice() };
		}
	} finally {
		sim.dispose();
	}
}

/**
 * Fights of every kind there is, one after another: two heroes in suits of theirs, a named opponent, a wave of survival
 * with its shades, two people seen from the side, and one with a rule bent. (`rounds` of each.)
 */
export async function everyKind(i: number, rounds = 1): Promise<Tape> {
	const tape = unfought(i, rounds);
	const taped: TapedRound[] = [];
	for (const r of tape.rounds) taped.push(await fought(r.start));
	return { ...tape, rounds: taped };
}

/** The same as they're built, with nobody in them having done anything yet: for what goes by no more than that. */
export function unfought(i: number, rounds = 1): Tape {
	const all = heroes();
	const kind = (["match", "daily", "ladder", "survival", "versus"] as const)[i % 5] as Tape["kind"];
	const hero = all[i % all.length] ?? all[0];
	const suits = suitsFor(hero.name);
	const mine = wearing(hero, suits[i % suits.length]);
	const other = all[(i + 1 + (i % 2)) % all.length] ?? all[1];
	const named = ROSTER[i % ROSTER.length];
	const theirs = named && (kind === "daily" || kind === "ladder" || kind === "survival") ? opponentDef(named) : other;
	const rules: Partial<Rules> = {
		timeLimit: INTRO + (kind === "daily" ? 25 : MATCH.roundSeconds) * 60,
		seenFrom: kind === "versus" ? "side" : 0,
		freeSuper: kind === "daily",
		damageScale: MATCH.damage * (kind === "daily" ? 1.5 : 1),
		noKoBefore: 0,
		harmlessFire: false,
		...(kind === "survival"
			? { shades: { caller: 1, count: 5, slingers: 1, brutes: 1, first: INTRO + 90, every: 240, blow: 0.35, stun: 14 } }
			: {}),
	};
	const seed = 7000 + i * 11;
	const plan = (r: number): RoundStart => ({
		seed: seed + r,
		fighters: [mine, theirs],
		rules,
		start: (i + r) % 8,
		brickwork: i % 7 === 3,
		scene: null,
		health: kind === "survival" ? 0.7312 : null,
		round: r + 1,
	});
	return {
		kind,
		n: kind === "ladder" || kind === "survival" ? 1 + (i % 8) : 0,
		day: "2026-12-24",
		level: "normal",
		light: ([null, "night", "rain"] as const)[i % 3] ?? null,
		toWin: 2,
		before: [0, 0],
		rounds: Array.from({ length: rounds }, (_, r) => ({
			start: plan(r),
			end: { how: "ko" as const, winner: ((i + r) % 2) as 0 | 1, hash: "0".repeat(8) },
			log: Array(60).fill(STILL),
		})),
	};
}
