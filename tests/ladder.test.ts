import { afterAll, describe, expect, it } from "vitest";
import { cityArena, STARTS } from "../src/content/city";
import { type FighterDef, heroes } from "../src/content/fighters";
import { type Opponent, opponentDef, ROSTER } from "../src/content/ladder";
import { CITY_LIGHTS, MATCH_LIGHTS } from "../src/content/lights";
import { MATCH } from "../src/match";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { SimEvent } from "../src/sim/events";
import { Sim } from "../src/sim/sim";
import { WHOLE_ROUNDS } from "./support/limits";

/** Strikes off the ground (a swoop, a kick off a wall, a dropped knee, the air strings). */
const AIR = new Set(["stoop", "ricochet", "millstone", "skywardElbow", "airPunch", "flyingKick"]);

/** What marks each of them out, as it's seen in a round's events (theirs: they're player 2). */
const MARK: Record<string, (e: SimEvent) => boolean> = {
	// Off a run.
	tinder: (e) => e.type === "attack" && e.who === 1 && (e.move === "batteringRam" || e.move === "cometKnee"),
	// Whatever's lying about: thrown, kicked or swung.
	magpie: (e) => (e.type === "propThrow" || e.type === "swing") && e.who === 1,
	// Behind a guard.
	bulwark: (e) => (e.type === "block" || e.type === "parry") && e.victim === 1,
	// Hold of them.
	clamp: (e) => e.type === "grabbed" && e.attacker === 1,
	// Through walls and out of the sky.
	comet: (e) => (e.type === "tear" && e.who === 1) || (e.type === "attack" && e.who === 1 && AIR.has(e.move)),
	// In from out of reach, over and over.
	heron: (e) => e.type === "dash" && e.who === 1,
	// Blows held to full weight, and thunderclaps.
	rampart: (e) => (e.type === "chargeRelease" || e.type === "clapStart") && e.who === 1,
	// Under what's thrown at her.
	nightjar: (e) => e.type === "dodge" && e.who === 1 && e.duck === true,
};

/**
 * How many times as much of it they do as the rest of them, on average: half as much again. A dash in is something
 * everybody does now and then (1.3 a round), so of that it's more: Heron's five would still be 2.7 with no signature.
 */
const MORE: Record<string, number> = { heron: 2.5 };

/**
 * Rounds each. (What anyone does in a round is a matter of luck: judged by six of them, one opponent against
 * another, this failed three times in four for no reason but which seeds they were. Judged as below by a dozen,
 * it's about one time in twenty; with the signatures taken out, it still fails.)
 */
const ROUNDS = 12;
const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

/** A round against them, in their corner, by someone who plays as the AI on normal does: each mark's count. */
async function round(o: Opponent, seed: number): Promise<Record<string, number>> {
	const mine = heroes()[seed % 2] as FighterDef;
	const sim = await Sim.create({
		seed,
		fighters: [mine, opponentDef(o)],
		arena: cityArena({ start: o.corner }),
		rules: { timeLimit: MATCH.roundSeconds * 60, damageScale: MATCH.damage },
	});
	sims.push(sim);
	const them = new FighterAI(seed * 13 + 5, o.level, sim);
	const player = new FighterAI(seed * 7 + 1, "normal", sim);
	const counts = Object.fromEntries(Object.keys(MARK).map((k) => [k, 0]));
	while (sim.winner === null && !sim.timeUp) {
		const [p, q] = sim.fighters;
		const props = sim.props ?? undefined;
		sim.step([player.think(p, q, props), them.think(q, p, props)]);
		for (const e of sim.drainEvents())
			for (const [k, seen] of Object.entries(MARK)) if (seen(e)) counts[k] = (counts[k] ?? 0) + 1;
	}
	return counts;
}

describe("the ladder's opponents", () => {
	it("each start in a corner of their own", () => {
		const corners = ROSTER.map((o) => o.corner);
		expect(new Set(corners).size).toBe(ROSTER.length);
		for (const c of corners) expect(STARTS[c]).toBeDefined();
	});

	it("are each fought in a light of their own, and the city's every light is somebody's", () => {
		const lights = ROSTER.map((o) => o.light);
		for (const l of lights) if (l !== null) expect(CITY_LIGHTS).toContain(l);
		for (const l of [null, ...CITY_LIGHTS]) expect(lights).toContain(l);
		// (Plain matches go round them all, the look's own first, so a first match is in it.)
		expect(MATCH_LIGHTS[0]).toBeNull();
		expect(new Set(MATCH_LIGHTS)).toEqual(new Set([null, ...CITY_LIGHTS]));
		expect(MATCH_LIGHTS.length).toBe(CITY_LIGHTS.length + 1);
	});

	// (Played once for all that's asked of them, an opponent a test: all of them are some eighty rounds.)
	const played = new Map<string, Promise<Record<string, number>[]>>();
	const rounds = (o: Opponent) => {
		const all = played.get(o.id) ?? several(o);
		played.set(o.id, all);
		return all;
	};
	const several = async (o: Opponent) => {
		const all: Record<string, number>[] = [];
		for (let s = 1; s <= ROUNDS; s++) all.push(await round(o, s));
		return all;
	};

	it.each(ROSTER.map((o) => [o.name, o] as const))(
		"%s does their own thing in most rounds",
		async (_, o) => {
			expect((await rounds(o)).filter((r) => (r[o.id] ?? 0) >= 1).length).toBeGreaterThan(ROUNDS / 2);
		},
		WHOLE_ROUNDS,
	);

	it(
		"each do half as much of it again as the rest of them, on average",
		async () => {
			const mean = async (o: Opponent, mark: string) =>
				(await rounds(o)).reduce((t, r) => t + (r[mark] ?? 0), 0) / ROUNDS;
			for (const o of ROSTER) {
				const others = ROSTER.filter((other) => other !== o);
				let theirs = 0;
				for (const other of others) theirs += (await mean(other, o.id)) / others.length;
				expect(await mean(o, o.id), o.id).toBeGreaterThan(theirs * (MORE[o.id] ?? 1.5));
			}
		},
		WHOLE_ROUNDS,
	);
});
