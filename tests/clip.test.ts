import { afterAll, describe, expect, it } from "vitest";
import { answerFor } from "../src/answer";
import type { App } from "../src/app";
import type { AiLevel, Difficulty } from "../src/content/ai";
import { STARTS, startFor } from "../src/content/city";
import { CLIP } from "../src/content/clip";
import { defaultPair, heroes } from "../src/content/fighters";
import { opponentDef } from "../src/content/ladder";
import { SURVIVAL, waveOf } from "../src/content/survival";
import { MATCH, Match } from "../src/match";
import { ClipClock, type ClipPart, clipFile, clipFrom, clipTagline } from "../src/movie/clip";
import { buildRound, type Knockout, knockoutIn, Replay, type RoundStart, UNREPLAYED } from "../src/round";
import { FighterAI } from "../src/sim/ai/fighterAI";
import type { SimEvent } from "../src/sim/events";
import { type InputFrame, NEUTRAL } from "../src/sim/input";
import type { InputPair, Sim } from "../src/sim/sim";
import { FINISH_SLOWMO } from "../src/slowmo";
import { drawClipCard } from "../src/ui/movieFrame";
import { WHOLE_ROUNDS } from "./support/limits";

/** Ticks a round is announced for before they're let go (as the app has them). */
const INTRO = Math.round((MATCH.announce + MATCH.ready) * 60);

const sims: Sim[] = [];
afterAll(() => {
	for (const s of sims) s.dispose();
});

/** The rules of a round of a match against the AI, as the app sets them. */
const matchRules = () => ({
	timeLimit: INTRO + MATCH.roundSeconds * 60,
	freeSuper: false,
	damageScale: MATCH.damage,
	noKoBefore: 0,
});

/** A plain match's round, as the app builds it. */
function matchRound(seed: number, round: number): RoundStart {
	return {
		seed,
		fighters: defaultPair(),
		rules: matchRules(),
		start: startFor(seed),
		brickwork: false,
		scene: null,
		health: null,
		wreck: null,
		round,
		answer: answerFor("match", 0, round),
	};
}

/** A wave of survival, as the app builds it, the player going in with only some of their health. */
function survivalRound(n: number, health: number): RoundStart {
	const wave = waveOf(n);
	return {
		seed: 90_000 + n * 131,
		fighters: [heroes()[1], opponentDef(wave.opponent)],
		rules: {
			...matchRules(),
			shades: {
				caller: 1,
				count: wave.shades,
				first: INTRO + Math.round(SURVIVAL.call.first * 60),
				every: Math.round(SURVIVAL.call.every * 60),
				blow: wave.blow,
				stun: SURVIVAL.blow.stun,
			},
		},
		start: wave.opponent.corner,
		brickwork: false,
		scene: null,
		health,
		wreck: null,
		round: 1,
		answer: answerFor("survival", n, 1),
	};
}

/**
 * Play a round as the app plays a match's (held still while it's announced, the AI on both sides, and held still
 * again once someone is down), to its knockout and a second past it: where the knockout came, and the log.
 */
async function play(
	start: RoundStart,
	levels: [Difficulty | AiLevel, Difficulty | AiLevel],
): Promise<{ ko: Knockout; log: InputPair[]; shades: number }> {
	const sim = await buildRound(start);
	sims.push(sim);
	const one = new FighterAI(start.seed + 101, levels[0], sim);
	const two = new FighterAI(start.seed, levels[1], sim);
	const still: [InputFrame, InputFrame] = [NEUTRAL, NEUTRAL];
	const limit = start.rules.timeLimit ?? 0;
	let ko: Knockout | null = null;
	let shades = 0;
	while (sim.tick < limit && (!ko || sim.tick < ko.tick + 60)) {
		const [p, q] = sim.fighters;
		const props = sim.props ?? undefined;
		sim.step(sim.tick < INTRO || ko ? still : [one.think(p, q, props), two.think(q, p, props)]);
		const events = sim.drainEvents();
		shades += events.filter((e) => e.type === "shade" && e.how === "rise").length;
		const e = knockoutIn(events);
		if (e && !ko) ko = { tick: e.tick, hash: sim.hash() };
	}
	if (!ko) throw new Error(`no knockout in round ${start.seed}`);
	return { ko, log: sim.inputLog.slice(), shades };
}

/** The same round built again and played from its log to its knockout: the twin, as it is just after it. */
async function replayed(start: RoundStart, log: readonly InputPair[], ko: Knockout): Promise<Sim> {
	const twin = await buildRound(start);
	sims.push(twin);
	const replay = new Replay(twin, log, ko);
	while (!replay.knockedOut && twin.tick < log.length) replay.step();
	return twin;
}

describe("a round built again from where it started", () => {
	it("comes to the same knockout, on the same tick, from the same inputs", { timeout: WHOLE_ROUNDS }, async () => {
		const start = matchRound(12, 2);
		const { ko, log } = await play(start, ["hard", "easy"]);
		expect(ko.tick).toBeGreaterThan(INTRO);
		const twin = await replayed(start, log, ko);
		expect(twin.tick).toBe(ko.tick + 1);
		expect(twin.hash()).toBe(ko.hash);
	});

	it("does in survival too, with the player going in hurt and the shades about", {
		timeout: WHOLE_ROUNDS,
	}, async () => {
		const start = survivalRound(6, 0.45);
		const built = await buildRound(start);
		sims.push(built);
		const me = built.fighters[0];
		expect(me.hp).toBe(Math.round(me.def.maxHp * 0.45));
		expect(me.hp).toBeLessThan(me.def.maxHp);
		const wave = waveOf(6);
		const { ko, log, shades } = await play(start, ["normal", wave.opponent.level]);
		expect(shades).toBeGreaterThan(0);
		const twin = await replayed(start, log, ko);
		expect(twin.tick).toBe(ko.tick + 1);
		expect(twin.hash()).toBe(ko.hash);
		// (What they went in with is part of it: all of it, and it isn't the same fight.)
		await expect(replayed({ ...start, health: null }, log, ko)).rejects.toThrow(UNREPLAYED);
	});

	it("stops if the knockout doesn't come as it was played", { timeout: WHOLE_ROUNDS }, async () => {
		const start = matchRound(12, 2);
		const { ko, log } = await play(start, ["hard", "easy"]);
		// Not the same fight there.
		await expect(replayed(start, log, { tick: ko.tick, hash: "00000000" })).rejects.toThrow(UNREPLAYED);
		// Not by then.
		await expect(replayed(start, log, { tick: ko.tick - 30, hash: ko.hash })).rejects.toThrow(UNREPLAYED);
		// Not from there: the round started somewhere else.
		const elsewhere = { ...start, start: (start.start + 1) % STARTS.length };
		await expect(replayed(elsewhere, log, ko)).rejects.toThrow(UNREPLAYED);
	});
});

/** A clip's clock fed a fight that's knocked out on tick `ko` (and, with `heavy`, has a heavy blow land on that tick): each frame, and its last tick. */
function frames(ko: number, heavy?: number): { part: ClipPart; tick: number }[] {
	const clock = new ClipClock(clipFrom(ko));
	const out: { part: ClipPart; tick: number }[] = [];
	let tick = 0;
	while (out.at(-1)?.part !== "after" && out.length < 10_000) {
		const from = tick;
		tick += clock.advance().ticks;
		const on = (t: number) => from <= t && t < tick;
		const events: SimEvent[] = [];
		if (heavy !== undefined && on(heavy))
			events.push({
				type: "hit",
				tick: heavy,
				attacker: 0,
				victim: 1,
				move: "stomp",
				damage: 1,
				counter: false,
				launch: false,
				combo: 1,
				comboDamage: 1,
				point: { x: 0, y: 1, z: 0 },
				strength: 1,
			});
		if (on(ko)) events.push({ type: "ko", tick: ko, victim: 1, winner: 0 });
		out.push({ part: clock.watch(events, tick), tick });
	}
	return out;
}

describe("a clip's span", () => {
	it("starts six seconds of the fight before the knockout, or at the start", () => {
		expect(clipFrom(2000)).toBe(2000 - CLIP.before * 60);
		expect(clipFrom(200)).toBe(0);
	});

	it("is drawn from its first tick until three and a half seconds of it after the knockout, slowed down", () => {
		const ko = 2400;
		const all = frames(ko);
		const drawn = all.filter((f) => f.part === "in");
		const first = all.findIndex((f) => f.part === "in");
		// Moved on, and not drawn, up to its first tick; drawn from the frame that reaches it, every frame till it's over.
		expect(all.slice(0, first).every((f) => f.part === "before" && f.tick < clipFrom(ko))).toBe(true);
		expect(all[first]?.tick).toBeGreaterThanOrEqual(clipFrom(ko));
		expect(all[first]?.tick).toBeLessThanOrEqual(clipFrom(ko) + 2);
		expect(all.slice(first, -1).every((f) => f.part === "in")).toBe(true);
		expect(all.at(-1)?.part).toBe("after");
		// Six seconds of the fight before it, at the clip's 30 frames a second (each frame two ticks).
		const ko1 = drawn.findIndex((f) => f.tick > ko);
		expect(ko1).toBeGreaterThanOrEqual(CLIP.before * CLIP.fps - 1);
		expect(ko1).toBeLessThanOrEqual(CLIP.before * CLIP.fps + 1);
		// Three and a half seconds of the clip after it: in slow motion, a good deal less of the fight.
		const after = drawn.slice(ko1);
		expect(after.length).toBe(Math.floor(CLIP.after * CLIP.fps) + 1);
		const fought = ((after.at(-1)?.tick ?? 0) - ko) / 60;
		const slowed = FINISH_SLOWMO.seconds * FINISH_SLOWMO.scale + (CLIP.after - FINISH_SLOWMO.seconds);
		expect(fought).toBeGreaterThan(slowed - 0.1);
		expect(fought).toBeLessThan(slowed + 0.1);
		expect(fought).toBeLessThan(CLIP.after * 0.5);
	});

	it("slows for a heavy blow before the knockout, as a match does", () => {
		const ko = 2400;
		const plain = frames(ko).filter((f) => f.part === "in").length;
		const slowed = frames(ko, ko - 120).filter((f) => f.part === "in").length;
		expect(slowed).toBeGreaterThan(plain);
	});
});

describe("what a clip is called", () => {
	it("is named for the two of them", () => {
		expect(clipFile("Kestrel", "Basalt")).toBe("knockout-kestrel-v-basalt.mp4");
		expect(clipFile("Kestrel", "Magpie")).toBe("knockout-kestrel-v-magpie.mp4");
		expect(clipFile("Mr. Night Jar", "Basalt")).toBe("knockout-mr-night-jar-v-basalt.mp4");
	});

	it("says which round it was, or what the fight was", () => {
		const of = (o: Partial<Pick<App, "kind" | "ladder" | "survival" | "match">>) =>
			({ kind: "match", ladder: null, survival: null, match: new Match(), ...o }) as Pick<
				App,
				"kind" | "ladder" | "survival" | "match"
			>;
		expect(clipTagline(of({}), 3)).toBe("Round 3");
		expect(clipTagline(of({ kind: "daily", match: new Match(1) }), 1)).toBe("Today's fight");
		const ladder = (rung: number) => ({ hero: 0 as const, rung, score: 0, results: [], over: false });
		expect(clipTagline(of({ kind: "ladder", ladder: ladder(2), match: new Match(1) }), 1)).toBe("Ladder, rung 3");
		// (The last rung is best of three.)
		expect(clipTagline(of({ kind: "ladder", ladder: ladder(6) }), 2)).toBe("Ladder, rung 7 · Round 2");
		const survival = {
			hero: 1 as const,
			place: "Kiosk",
			wave: waveOf(4),
			score: 0,
			health: 0.5,
			wreck: null,
			felled: 0,
			felledNow: 0,
			cleared: 3,
			over: false,
		};
		expect(clipTagline(of({ kind: "survival", survival, match: new Match(1) }), 1)).toBe("Survival, wave 4");
	});
});

/** What's drawn over a clip's frame at a moment: each line of text and how strongly, and how dark the picture's made. */
function card(seconds: number, koAt: number | null = null) {
	const drawn = { text: new Map<string, number>(), black: 0 };
	const ctx = {
		globalAlpha: 1,
		fillStyle: "",
		fillRect() {
			if (ctx.fillStyle === "#000") drawn.black = Math.max(drawn.black, ctx.globalAlpha);
		},
		fillText(s: string) {
			drawn.text.set(s, ctx.globalAlpha);
		},
	};
	const length = koAt === null ? Number.POSITIVE_INFINITY : koAt + CLIP.after;
	drawClipCard(ctx as unknown as CanvasRenderingContext2D, 1280, 720, {
		title: "Kestrel v Basalt",
		tagline: "Round 2",
		winner: "Basalt",
		seconds,
		koAt,
		length,
	});
	return drawn;
}

describe("what's written over a clip", () => {
	it("opens from black on the two names and the round, and they go", () => {
		expect(card(0).black).toBe(1);
		expect(card(0).text.get("KESTREL V BASALT") ?? 0).toBe(0);
		const up = card(1);
		expect(up.black).toBe(0);
		expect(up.text.get("KESTREL V BASALT")).toBeCloseTo(1);
		expect(up.text.get("ROUND 2")).toBeGreaterThan(0.5);
		expect(card(CLIP.titleFor + CLIP.titleFade + 0.1).text.has("KESTREL V BASALT")).toBe(false);
	});

	it("says it was a knockout, and who won, once it's had its moment, and goes to black under that at the end", () => {
		const ko = 6;
		expect(card(ko + 0.5, ko).text.has("KNOCKOUT")).toBe(false);
		const said = card(ko + CLIP.koAfter + CLIP.koFade, ko);
		expect(said.text.get("KNOCKOUT")).toBeCloseTo(1);
		expect(said.text.get("BASALT WINS")).toBeGreaterThan(0.5);
		expect(said.black).toBe(0);
		const end = card(ko + CLIP.after, ko);
		expect(end.black).toBeCloseTo(1);
		expect(end.text.get("KNOCKOUT")).toBeCloseTo(1);
	});
});
