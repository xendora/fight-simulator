import { afterEach, expect, it } from "vitest";
import { cityArena, standingAt, startFor } from "../../src/content/city";
import { type FighterDef, heroes, type Moveset } from "../../src/content/fighters";
import { isOwnFinish } from "../../src/content/grabs";
import { comboPaths, followsOf, hasMove, MOVES, type MoveId } from "../../src/content/moves";
import { OWN_POWER } from "../../src/content/power";
import { CINEMATIC } from "../../src/match";
import { FighterAI } from "../../src/sim/ai/fighterAI";
import type { FighterState } from "../../src/sim/fighter";
import { Sim } from "../../src/sim/sim";
import { type Wreck, wreckOf } from "../../src/sim/wreck";
import { WHOLE_ROUNDS } from "./limits";

/** Rounds and matches of cinematic mode, played as the game plays them. */

const sims: Sim[] = [];
afterEach(() => {
	for (const s of sims.splice(0)) s.dispose();
});

/**
 * The whole strings a fighter with this set of moves can play: each of its moves theirs, and nothing of
 * theirs to follow the last (another hero's own move after it doesn't count: they haven't got it).
 */
const wholeFor = (set: Moveset) =>
	comboPaths(set).filter((p) => followsOf(set, p.moves[p.moves.length - 1] as MoveId).length === 0);
const rules = {
	damageScale: CINEMATIC.damage,
	noKoBefore: CINEMATIC.minSeconds * 60,
	timeLimit: CINEMATIC.roundSeconds * 60,
};

/** Two heroes, by their places in the list: the first two, as cinematic mode's first match has them. */
export type Pair = readonly [number, number];
export const FIRST_TWO: Pair = [0, 1];
const pairOf = (who: Pair): [FighterDef, FighterDef] => {
	const all = heroes();
	return [all[who[0]] as FighterDef, all[who[1]] as FighterDef];
};

interface Shown {
	ticks: number;
	ko: number;
	winner: 0 | 1 | null;
	/** What each fighter was seen to do, by the events and the state of the fight (not by its own account). */
	did: [Set<string>, Set<string>];
	ais: readonly [FighterAI, FighterAI];
	/** Whose moves each fighter has. */
	sets: [Moveset, Moveset];
	/** What it left of the street, for the next. */
	wreck: Wreck | null;
}

/** A round as the game runs it in cinematic mode: both AIs showing off, each carrying on from the round before, and so the street. */
export async function round(seed: number, before?: Shown, deciding = false, who: Pair = FIRST_TWO): Promise<Shown> {
	const arena = cityArena({ start: startFor(seed) });
	const sim = await Sim.create({ arena, seed, rules, fighters: pairOf(who), wreck: before?.wreck });
	sims.push(sim);
	const ais = [new FighterAI(seed, CINEMATIC.level, sim), new FighterAI(seed + 101, CINEMATIC.level, sim)] as const;
	for (const [i, ai] of ais.entries()) {
		ai.showcase = true;
		const was = before?.ais[i];
		if (was) ai.resume(was.shownSoFar, ...was.turnsTaken);
	}
	const did: [Set<string>, Set<string>] = [new Set(before?.did[0]), new Set(before?.did[1])];
	let ko = -1;
	while (sim.winner === null && sim.tick < rules.timeLimit + 60) {
		const [a, b] = sim.fighters;
		const props = sim.props ?? undefined;
		// (As the game does: a round that could decide the match can't end while there's something unshown.)
		const unshown = ais[0].showcaseLeft.length + ais[1].showcaseLeft.length > 0;
		sim.rules.noKoBefore = deciding && unshown ? rules.timeLimit : rules.noKoBefore;
		sim.step([ais[0].think(a, b, props), ais[1].think(b, a, props)]);
		for (const f of sim.fighters) {
			if (f.gliding) did[f.index].add("glide");
			if (f.wallRun && f.wallTicks > 8) did[f.index].add("wall-run");
			if (f.sprint > 20) did[f.index].add("sprint");
			if (f.action.kind === "throw") did[f.index].add(f.action.hurl ? "hurl" : "throw");
			if (f.action.kind === "takedown") did[f.index].add("takedown");
			if (f.action.kind === "legSmash") did[f.index].add("leg smash");
		}
		for (const e of sim.drainEvents()) {
			if (e.type === "attack") did[e.who].add(`move ${e.move}`);
			else if (e.type === "superHurl") did[e.who].add("super hurl");
			else if (e.type === "tear") did[e.who].add(e.air ? "tear in the air" : "tear");
			else if (e.type === "stompImpact") did[e.who].add("stomp");
			else if (e.type === "pounce") did[e.who].add("pounce");
			else if (e.type === "propThrow") did[e.who].add(e.kicked ? "kick a prop" : "throw a prop");
			else if (e.type === "swing") did[e.who].add("swing a prop");
			else if (e.type === "chargeRelease") did[e.who].add("charged blow");
			else if (e.type === "dodge") did[e.who].add(e.duck ? "duck" : "dodge");
			else if (e.type === "dash") did[e.who].add("dash");
			else if (e.type === "recover") did[e.who].add(e.how);
			else if (e.type === "parry") did[e.victim].add("parry");
			else if (e.type === "hit" && e.runUp) did[e.attacker].add("strike off a sprint");
			else if (e.type === "finish" && e.finish === "plummet") did[e.who].add("plummet");
			else if (e.type === "finish" && e.finish === "headbutt") did[e.who].add("headbutt");
			else if (e.type === "finish" && isOwnFinish(e.finish)) did[e.who].add("their own finish to a grab");
			else if (e.type === "finish" && e.finish === "drive") did[e.who].add("wall drive");
			else if (e.type === "springboard") did[e.who].add("springboard");
			else if (e.type === "airJump") did[e.who].add("second jump");
			else if (e.type === "clap" && e.down !== undefined) did[e.who].add("a thunderclap from the air");
			else if (e.type === "clap" || e.type === "fault" || e.type === "lash") did[e.who].add("their own power");
			else if (e.type === "ko") ko = e.tick;
		}
	}
	// (And the strings each has played to the end, which only it knows it meant.)
	for (const [i, ai] of ais.entries()) {
		const whole = wholeFor((sim.fighters[i] as FighterState).def.moveset);
		for (const k of ai.shownSoFar) if (whole.some((p) => p.inputs === k)) did[i as 0 | 1].add(`string ${k}`);
	}
	return {
		ticks: sim.tick,
		ko,
		winner: sim.winner,
		did,
		ais,
		sets: [sim.fighters[0].def.moveset, sim.fighters[1].def.moveset],
		wreck: wreckOf(sim, standingAt(startFor(seed + 1))),
	};
}

/** A whole match: rounds until one of them has won two (or three have been fought). */
async function match(seed: number, who: Pair = FIRST_TWO): Promise<Shown[]> {
	const rounds: Shown[] = [];
	const wins = [0, 0];
	for (let n = 0; n < 3 && Math.max(...wins) < 2; n++) {
		const r = await round(seed + n, rounds[rounds.length - 1], Math.max(...wins) >= 1, who);
		rounds.push(r);
		if (r.winner !== null) wins[r.winner] = (wins[r.winner] ?? 0) + 1;
	}
	return rounds;
}

/** Everything there is for a fighter with this set of moves to show: every move and whole string of theirs, and the rest. */
const everythingFor = (set: Moveset) => [
	...Object.keys(MOVES)
		.filter((m) => hasMove(set, m as MoveId))
		.map((m) => `move ${m}`),
	...wholeFor(set).map((p) => `string ${p.inputs}`),
	"throw",
	"takedown",
	"hurl",
	"super hurl",
	"leg smash",
	"pounce",
	"stomp",
	"charged blow",
	"throw a prop",
	"swing a prop",
	"kick a prop",
	"tear",
	"tear in the air",
	"glide",
	"wall-run",
	"sprint",
	"strike off a sprint",
	"dodge",
	"dash",
	"duck",
	"flip",
	"roll",
	"parry",
	"plummet",
	"springboard",
	"headbutt",
	"their own finish to a grab",
	"wall drive",
	"their own power",
	...(OWN_POWER[set] === "clap" ? ["a thunderclap from the air"] : []),
	...(heroes().find((h) => h.moveset === set)?.airJump ? ["second jump"] : []),
];

/** A whole match for each of these seeds and pairs of heroes: each of the two shows everything they have. */
export function showEverything(matches: [seed: number, who: Pair][]): void {
	it.each(matches)(
		"over a match (seed %i, heroes %j), each of them shows every move, every string and everything else there is",
		async (seed, pair) => {
			const rounds = await match(seed, pair);
			const last = rounds[rounds.length - 1] as Shown;
			// (Unless the deciding round ran out its clock first: then it's whatever there was time for. Knocked out
			// right on the bell, they were being held up for something still to be shown.)
			const ranOut = last.ko < 0 || last.ko >= rules.timeLimit;
			for (const who of [0, 1] as const) {
				// (Each is promised what its own hero has: not the other's own moves, nor strings with them in.)
				const missing = everythingFor(last.sets[who]).filter((k) => !last.did[who].has(k));
				// (What depends on the other one or on where they are can't be promised of each alone: a leg
				// smash needs them down and staying down, a strike off a sprint a clear run at them.)
				const promised = missing.filter((k) => k !== "leg smash" && k !== "strike off a sprint" && k !== "sprint");
				if (!ranOut) expect(promised, `fighter ${who}, in ${rounds.length} rounds`).toEqual([]);
				expect(missing.length, `fighter ${who} never showed: ${missing.join(", ")}`).toBeLessThanOrEqual(4);
				// And what it says it has left is the same story.
				if (!ranOut) expect(last.ais[who].showcaseLeft).toEqual([]);
			}
			// Between the two of them: all of it, and every move either of them has.
			const between = new Set([...last.did[0], ...last.did[1]]);
			const everything = new Set([...everythingFor(last.sets[0]), ...everythingFor(last.sets[1])]);
			for (const m of Object.keys(MOVES) as MoveId[])
				if (hasMove(last.sets[0], m) || hasMove(last.sets[1], m)) everything.add(`move ${m}`);
			if (!ranOut) expect([...everything].filter((k) => !between.has(k))).toEqual([]);
		},
		WHOLE_ROUNDS,
	);
}
