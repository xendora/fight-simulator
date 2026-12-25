import { afterAll, describe, expect, it } from "vitest";
import type { SynthCall } from "../src/audio/movieSound";
import { Sfx } from "../src/audio/sfx";
import { type Shout, Synth } from "../src/audio/synth";
import { SHOUTS, Voices } from "../src/audio/voices";
import { cityArena } from "../src/content/city";
import { type FighterDef, type HeroVoice, heroes } from "../src/content/fighters";
import { opponentDef, ROSTER } from "../src/content/ladder";
import { MOVES } from "../src/content/moves";
import { swingOf } from "../src/content/swings";
import { MATCH } from "../src/match";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { SimEvent } from "../src/sim/events";
import { setAction } from "../src/sim/fighter";
import { Sim } from "../src/sim/sim";
import { fakeAudio, most } from "./support/audio";
import { WHOLE_ROUNDS } from "./support/limits";

/**
 * The heroes' voices (`Voices`, `Synth.shout`): whole rounds between two of the AI, with what would have been said
 * written down as it's played.
 */

const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

const locate = () => ({ pan: 0, level: 1 });
const TICK = 1 / 60;

interface Heard {
	who: 0 | 1;
	what: Shout;
	/** When it starts (s). */
	at: number;
	voice: HeroVoice;
}

interface Contact {
	at: number;
	victim: number;
	/** One of their strikes: it can be seen coming, as a wall coming down on them can't. */
	strike: boolean;
}

/** A round of the AI against itself, and a second after it: all that was said, every contact, and every cut short. */
async function round(pair: [FighterDef, FighterDef], seed: number, style?: "duel" | "exchange") {
	const sim = await Sim.create({
		seed,
		fighters: pair,
		arena: cityArena({ start: seed % 8 }),
		rules: { timeLimit: MATCH.roundSeconds * 60, damageScale: MATCH.damage },
	});
	sims.push(sim);
	const sfx = new Sfx(new EventTarget() as unknown as Window);
	sfx.record(() => sim.tick * TICK);
	if (style) sfx.setMovie(style);
	const minds = [new FighterAI(seed * 7 + 1, "normal", sim), new FighterAI(seed * 13 + 5, "normal", sim)] as const;
	const contacts: Contact[] = [];
	let knockouts = 0;
	for (let after = 0; after < 60; ) {
		const [p, q] = sim.fighters;
		const props = sim.props ?? undefined;
		const over = sim.winner !== null || sim.timeUp;
		if (over) after++;
		const still = { moveX: 0, moveZ: 0, buttons: 0 };
		sim.step(over ? [still, still] : [minds[0].think(p, q, props), minds[1].think(q, p, props)]);
		const events: SimEvent[] = sim.drainEvents();
		for (const e of events) {
			if (e.type === "hit") contacts.push({ at: sim.tick * TICK, victim: e.victim, strike: e.move in MOVES });
			if (e.type === "block" || e.type === "parry")
				contacts.push({ at: sim.tick * TICK, victim: e.victim, strike: true });
			if (e.type === "ko") knockouts++;
		}
		sfx.handle(events, sim, locate);
		sfx.update(sim, TICK, locate);
	}
	const calls = sfx.stopRecording(sim.tick * TICK)?.calls ?? [];
	const said = calls.filter((c) => c.name === "shout").map(heard);
	return { sim, said, contacts, knockouts, chokes: calls.filter((c) => c.name === "choke"), seconds: sim.tick * TICK };
}

function heard(c: SynthCall): Heard {
	const [, voice, what, , who, delay] = c.args as [unknown, HeroVoice, Shout, number, 0 | 1, number];
	return { who, what, voice, at: c.t + delay };
}

describe("what the heroes say", () => {
	it(
		"is said now and then, each in their own voice, and never over a blow",
		async () => {
			const [a, b, c] = heroes() as [FighterDef, FighterDef, FighterDef];
			const kinds = new Set<Shout>();
			let seconds = 0;
			let shouts = 0;
			for (const [pair, seed] of [
				[[a, b], 1],
				[[b, c], 2],
				[[c, a], 3],
			] as [[FighterDef, FighterDef], number][]) {
				const r = await round(pair, seed);
				seconds += r.seconds;
				shouts += r.said.length;
				for (const who of [0, 1] as const) {
					const theirs = r.said.filter((s) => s.who === who);
					expect(theirs.length, `${pair[who].name} says something`).toBeGreaterThan(0);
					for (const [i, s] of theirs.entries()) {
						kinds.add(s.what);
						expect(s.voice, "their own voice").toEqual(pair[who].voice);
						// (A cry is said whatever they said before it.)
						if (i > 0 && s.what !== "cry") {
							const since = s.at - (theirs[i - 1] as Heard).at;
							expect(since, `${s.what} at ${s.at.toFixed(2)} s, after the last`).toBeGreaterThan(SHOUTS.rest - TICK);
						}
					}
				}
				for (const s of r.said)
					for (const x of r.contacts) {
						const after = s.at - x.at;
						// (What's about to come down on them can't be known, as a strike can.)
						const near = after >= 0 ? after < 0.06 : x.strike && after > -0.06;
						expect(near, `${s.what} at ${s.at.toFixed(2)} s, a contact at ${x.at.toFixed(2)} s`).toBe(false);
					}
				// The one knocked out has a cry, and only that; the other has nothing to cry about.
				expect(r.said.filter((s) => s.what === "cry").length).toBe(r.knockouts);
			}
			expect([...kinds].sort()).toEqual(["cry", "effort", "pain"]);
			// Between the two, one every second and a half at the very most, or it wears thin.
			expect(shouts / (seconds / 60)).toBeLessThan(40);
			expect(shouts / (seconds / 60)).toBeGreaterThan(10);
		},
		WHOLE_ROUNDS,
	);

	it("is knocked out of them by the next blow, so there's nothing over its contact", async () => {
		const [a, b] = heroes() as [FighterDef, FighterDef];
		const r = await round([a, b], 5);
		expect(r.chokes.length).toBeGreaterThan(0);
		for (const c of r.chokes) {
			const who = c.args[0];
			expect(
				r.contacts.some((x) => x.victim === who && Math.abs(x.at - c.t) < 0.001),
				"a blow landed on them that very moment",
			).toBe(true);
			expect(
				r.said.some((s) => s.who === who && s.at <= c.t && s.at > c.t - 0.8),
				"while they were saying something",
			).toBe(true);
		}
	});

	it("goes with a car swung at them, as it comes round, and not with a crate", async () => {
		const sim = await Sim.create({ seed: 3 });
		sims.push(sim);
		const [me] = sim.fighters;
		for (const [kind, said] of [
			["car", ["effort"]],
			["crate", []],
		] as const) {
			const voices = new Voices();
			setAction(me, "swing", 60);
			me.action.swung = kind;
			const startup = swingOf(kind)?.startup ?? 0;
			const heard: { what: string; left: number }[] = [];
			for (let k = 0; k < startup + 10; k++) {
				for (const s of voices.frame(sim, TICK)) heard.push({ what: s.what, left: startup - me.action.frame });
				me.action.frame++;
			}
			expect(
				heard.map((h) => h.what),
				kind,
			).toEqual(said);
			for (const h of heard) expect(h.left).toBeGreaterThanOrEqual(SHOUTS.late);
		}
	});

	it("is left out of the movies with a sound of their own", async () => {
		const [a, b] = heroes() as [FighterDef, FighterDef];
		for (const style of ["duel", "exchange"] as const) expect((await round([a, b], 1, style)).said).toEqual([]);
	});
});

describe("the voices themselves", () => {
	const everyone = [...heroes(), ...ROSTER.map(opponentDef)];

	it("are everybody's own: a semitone apart at the least, all of them", () => {
		const pitches = everyone.map((f) => f.voice.pitch).sort((a, b) => a - b);
		for (const [i, p] of pitches.entries())
			if (i > 0) expect(p / (pitches[i - 1] as number), `${p} Hz`).toBeGreaterThan(2 ** (1 / 12));
	});

	it("keep the three heroes well apart, whatever they're saying, and never say a thing twice the same way", () => {
		for (const what of ["effort", "pain", "cry", "roar"] as const) {
			const typical = heroes().map((f) => {
				const { ctx, made } = fakeAudio();
				const synth = new Synth(ctx, ctx.destination);
				const said = Array.from({ length: 15 }, () => {
					const from = made.length;
					synth.shout({ pan: 0, level: 1 }, f.voice, what, 0.6);
					// (The buzz of it: how high it goes.)
					const buzz = made.slice(from).find((n) => n.kind === "Oscillator" && n.type === "sawtooth");
					return most(buzz?.params.frequency);
				});
				expect(new Set(said).size, `${f.name}'s ${what}`).toBe(said.length);
				return said.sort((x, y) => x - y)[7] as number;
			});
			typical.sort((x, y) => x - y);
			// Four semitones or more from one to the next: nobody takes one for another.
			for (const [i, p] of typical.entries())
				if (i > 0) expect(p / (typical[i - 1] as number), what).toBeGreaterThan(2 ** (4 / 12));
		}
	});

	it("say one thing at a time: a new one cuts off the last", () => {
		const { ctx, made } = fakeAudio();
		const synth = new Synth(ctx, ctx.destination);
		const voice = (heroes()[0] as FighterDef).voice;
		const first = made.length;
		synth.shout({ pan: 0, level: 1 }, voice, "pain", 1, 0);
		// (The first thing it makes is the way to cut it short.)
		const cut = made[first];
		expect(cut?.params.gain?.moves).toEqual([]);
		synth.shout({ pan: 0, level: 1 }, voice, "pain", 1, 1);
		expect(cut?.params.gain?.moves, "the other one's is nothing to do with theirs").toEqual([]);
		synth.shout({ pan: 0, level: 1 }, voice, "effort", 1, 0);
		expect(cut?.params.gain?.moves.at(-1)?.to).toBe(0);
	});
});
