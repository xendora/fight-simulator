import { afterEach, describe, expect, it, vi } from "vitest";
import { Music, ROUND_END } from "../src/audio/music";
import { Sfx } from "../src/audio/sfx";
import { Synth } from "../src/audio/synth";
import { answer, atRest, compose, LAP, MUSIC_LEVELS, type Note, TRACKS, type Track } from "../src/audio/tracks";
import type { SimEvent } from "../src/sim/events";
import type { Sim } from "../src/sim/sim";
import { fakeAudio, type Made, type Param } from "./support/audio";

/** The music as it's played: what a knockout, a round's end, "Fight!" and a blow do to it. Nothing sounds here. */

const FRAME = 1 / 60;

/** Music on a clock of our own, and what of it would be heard. */
function player(track: Track = TRACKS[0] as Track, resting = false) {
	const { ctx, made } = fakeAudio();
	const clock = ctx as unknown as { currentTime: number };
	const out = ctx.createGain() as unknown as Made;
	const music = new Music(ctx, out as unknown as AudioNode);
	// (What everything goes through on its way out, and gives way by; and the two decks before it.)
	const way = made.find((n) => n.to.includes(out)) as Made;
	const decks = made.filter((n) => n.to.includes(way));
	const levelAt = (p: Param | undefined, t: number) => {
		let level = p?.value ?? 0;
		for (const m of p?.moves ?? []) if (m.at <= t + 1e-9) level = m.to;
		return level;
	};
	const deckOf = (n: Made): Made | null => {
		if (decks.includes(n)) return n;
		for (const to of n.to) {
			// (Not by way of the echo: that comes back on the same one.)
			const deck = "kind" in to ? deckOf(to) : null;
			if (deck) return deck;
		}
		return null;
	};
	const run = (seconds: number, level = 1) => {
		music.intensity = level;
		for (const end = clock.currentTime + seconds; clock.currentTime < end - 1e-9; clock.currentTime += FRAME)
			music.update();
	};
	/** Every wave or noise that starts between two times and isn't on a deck that's been turned down. */
	const heard = (from: number, to: number) =>
		made.filter(
			(n) =>
				n.started !== null &&
				n.started >= from - 1e-9 &&
				n.started < to &&
				levelAt(deckOf(n)?.params.gain, n.started) > 0.01,
		);
	/** Whatever had started by one time and can still be heard at another. */
	const ringing = (by: number, at: number) =>
		made.filter(
			(n) =>
				n.started !== null &&
				n.started <= by &&
				(n.stopped ?? Number.POSITIVE_INFINITY) > at &&
				levelAt(deckOf(n)?.params.gain, at) > 0.01,
		);
	/** The pitches of what starts at just about a time. */
	const pitches = (at: number) =>
		heard(at - 0.02, at + 0.02)
			.filter((n) => n.kind === "Oscillator")
			.map((n) => (n.params.frequency as Param).value)
			.filter((f) => f > 0);
	music.begin(track, 3, resting);
	music.start();
	return { ctx, clock, made, music, way, run, heard, ringing, pitches, levelAt };
}

const has = (pitches: readonly number[], n: Note) => pitches.some((f) => Math.abs(f / n.freq - 1) < 1e-3);
const PITCHED = ["pad", "brass", "lead", "soft", "second", "bass", "pluck"];
const sung = (notes: readonly Note[], step: number) => notes.filter((n) => n.step === step && PITCHED.includes(n.inst));

describe("the music, played", () => {
	it("stops dead at a knockout: nothing at all, and then how the round went", () => {
		for (const track of TRACKS) {
			const { clock, music, run, heard, ringing, pitches, made } = player(track);
			// (Just into a bar, whose chord is held for the whole of it.)
			run((3 * 240) / track.tempo + 0.1);
			const count = made.length;
			const ko = clock.currentTime;
			expect(heard(ko - 1, ko).length).toBeGreaterThan(10);
			expect(ringing(ko, ko + ROUND_END.hold).length).toBeGreaterThan(0);
			music.cut();
			music.answer("win", false);
			run(8, MUSIC_LEVELS.between);
			expect(heard(ko + 0.02, ko + ROUND_END.hold - 0.01), track.name).toEqual([]);
			expect(made.length).toBeGreaterThan(count);
			// (Nor does what was still ringing come back up with the phrase.)
			expect(ringing(ko, ko + ROUND_END.hold), track.name).toEqual([]);
			// The phrase, from its first note to its last.
			const notes = answer(track, "win", false);
			const sixteenth = 15 / track.tempo;
			for (const step of [0, 16]) {
				const now = pitches(ko + ROUND_END.hold + step * sixteenth);
				for (const n of sung(notes, step)) expect(has(now, n), `${track.name}, ${n.inst} at ${step}`).toBe(true);
			}
			// And after it, only what there is between rounds: its chords, softly, in time.
			const on = heard(ko + ROUND_END.hold + 32 * sixteenth + 0.02, ko + 8).filter((n) => n.kind === "BufferSource");
			expect(on, "no drums but the kick").toEqual([]);
		}
	});

	it("says it once the clock has run out, too; and a match's end after a longer silence", () => {
		const { clock, music, run, heard, pitches } = player();
		run(3);
		const end = clock.currentTime;
		music.answer("draw", true);
		run(4, 0);
		expect(heard(end + 0.02, end + ROUND_END.match - 0.01)).toEqual([]);
		const now = pitches(end + ROUND_END.match);
		for (const n of sung(answer(TRACKS[0] as Track, "draw", true), 0)) expect(has(now, n)).toBe(true);
	});

	it("isn't undone by both of them going down at once", () => {
		const { clock, music, run, heard, ringing } = player();
		run((3 * 240) / (TRACKS[0] as Track).tempo + 0.1);
		const ko = clock.currentTime;
		music.cut();
		music.cut();
		music.answer("draw", false);
		run(2);
		expect(heard(ko + 0.02, ko + ROUND_END.hold - 0.05)).toEqual([]);
		expect(ringing(ko, ko + ROUND_END.hold)).toEqual([]);
	});

	it("comes in with the fight at the top of its tune, and at the next one each round after", () => {
		for (const track of TRACKS) {
			const { clock, music, run, pitches } = player(track);
			run(2.2, MUSIC_LEVELS.between);
			for (const lap of [0, 1, 2]) {
				const start = clock.currentTime;
				music.top();
				run(3, 0.75);
				const tune = compose(track, lap * LAP, 0.75, 3).filter((n) => n.inst === "lead");
				for (const n of tune) {
					const at = pitches(start + 0.02 + (n.step * 15) / track.tempo);
					expect(has(at, n), `${track.name}, round ${lap + 1}, sixteenth ${n.step}`).toBe(true);
				}
				music.cut();
				music.answer("lose", false);
				run(6, MUSIC_LEVELS.between);
			}
		}
	});

	it("gives way to a blow, further for a heavier one, and a light one doesn't bring it back early", () => {
		const { clock, music, way, run, levelAt } = player();
		run(1);
		const gain = way.params.gain;
		const t = clock.currentTime;
		music.dip(6, 0.18);
		expect(levelAt(gain, t)).toBeCloseTo(10 ** (-6 / 20), 5);
		clock.currentTime = t + 0.05;
		music.dip(3, 0.08);
		expect(levelAt(gain, t + 0.05)).toBeCloseTo(10 ** (-6 / 20), 5);
		expect(levelAt(gain, t + 0.17)).toBeCloseTo(10 ** (-6 / 20), 5);
		expect(levelAt(gain, t + 0.19)).toBe(1);
		clock.currentTime = t + 1;
		music.dip(3, 0.08);
		expect(levelAt(gain, t + 1)).toBeCloseTo(10 ** (-3 / 20), 5);
		expect(levelAt(gain, t + 1.1)).toBe(1);
	});

	it("at rest, takes no notice of a round", () => {
		const track = TRACKS[1] as Track;
		const { clock, music, run, heard, pitches } = player(track, true);
		run(1);
		const t = clock.currentTime;
		music.cut();
		music.answer("win", true);
		music.top();
		run(6);
		expect(heard(t, t + 6).filter((n) => n.kind === "BufferSource")).toEqual([]);
		// (Slower than in a fight, and still on its own bar lines.)
		const bar = 240 / track.tempo / 0.7;
		const now = pitches(0.05 + bar);
		for (const n of sung(atRest(track, 1, 3), 0)) expect(has(now, n)).toBe(true);
	});
});

/** The game's sound with an audio context of ours to play into, as a browser would let it. */
function live() {
	const { ctx, made } = fakeAudio(1000);
	vi.stubGlobal(
		"AudioContext",
		class {
			constructor() {
				// biome-ignore lint/correctness/noConstructorReturn: a stand-in, all of it.
				return ctx;
			}
		},
	);
	const sfx = new Sfx(new EventTarget() as unknown as Window);
	sfx.wake();
	const music = (sfx as unknown as { music: Music }).music;
	return { ctx, clock: ctx as unknown as { currentTime: number }, made, sfx, music };
}

describe("the match's calls, and its music", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it("are in the key of the track that's playing", () => {
		for (const track of TRACKS) {
			for (const what of ["round", "fight", "win", "lose", "draw", "timeUp"] as const) {
				const { ctx, made } = fakeAudio(1000);
				const synth = new Synth(ctx, ctx.destination);
				const from = made.length;
				synth.sting(what, track.root);
				const waves = made.slice(from).filter((n) => n.kind === "Oscillator" && n.type !== "sine");
				const semis = waves.map((w) => {
					const f = w.params.frequency?.moves[0]?.to || (w.params.frequency?.value as number);
					return 12 * Math.log2(f / track.root);
				});
				for (const s of semis) expect(Math.abs(s - Math.round(s)), `${track.name}, ${what}`).toBeLessThan(0.01);
				// (Every one of them has the key's own root in it, and nothing that isn't in the key or its major.)
				const notes = new Set(semis.map((s) => ((Math.round(s) % 12) + 12) % 12));
				expect(notes, `${track.name}, ${what}`).toContain(0);
				for (const n of notes) expect([0, 3, 4, 5, 7], `${track.name}, ${what}`).toContain(n);
			}
		}
	});

	it("leave the end of a match to the music, where there's music to say it", () => {
		const { sfx, music } = live();
		const begin = vi.spyOn(music, "begin");
		const said = vi.spyOn(music, "answer");
		sfx.setMusic(true, MUSIC_LEVELS.between, 5);
		expect(begin).toHaveBeenLastCalledWith(TRACKS[5 % TRACKS.length], 5, false);
		music.start();
		sfx.ended("lose", false);
		sfx.ended("win", true);
		sfx.sting("win");
		expect(said.mock.calls).toEqual([
			["lose", false],
			["win", true],
		]);
		expect(sfx.played).toEqual({ "music:lose": 1, "music:match:win": 1 });
		// The next match is told of its own, however it ends: with a phrase, or given up, with a call.
		sfx.setMusic(true, MUSIC_LEVELS.between, 6);
		sfx.sting("lose");
		expect(sfx.played["sting:lose"]).toBe(1);
		// And with the music off there's only ever the call.
		music.stop();
		sfx.setMusic(false, 0, 7);
		sfx.ended("draw", true);
		sfx.sting("draw");
		expect(sfx.played["sting:draw"]).toBe(1);
		expect(sfx.played["music:match:draw"]).toBeUndefined();
	});

	it("bring it in with 'Fight!', and a knockout stops it; to a blow, a guard or a blast it gives way", () => {
		const { sfx, music } = live();
		sfx.setMusic(true, 0.5, 1);
		music.start();
		const top = vi.spyOn(music, "top");
		const cut = vi.spyOn(music, "cut");
		const dip = vi.spyOn(music, "dip");
		sfx.sting("round");
		expect(top).not.toHaveBeenCalled();
		sfx.sting("fight");
		expect(top).toHaveBeenCalledTimes(1);
		// (The rest of the sound is played to nobody: only what the music's told matters here.)
		const handle = (...events: object[]) => {
			sfx.soundOn = false;
			sfx.handle(events as SimEvent[], { fighters: [] } as unknown as Sim, () => ({ pan: 0, level: 0 }));
		};
		const hit = (strength: number) => ({ type: "hit", attacker: 0, target: 1, move: "jab", strength, tick: 1 });
		const depth = () => dip.mock.lastCall?.[0] ?? 0;
		handle(hit(0.1));
		const light = depth();
		handle(hit(1));
		expect(depth()).toBeGreaterThan(light + 2);
		handle({ type: "explosion", point: { x: 0, y: 0, z: 0 }, power: 1, tick: 2 });
		expect(depth()).toBeGreaterThan(light + 2);
		expect(cut).not.toHaveBeenCalled();
		handle({ type: "ko", fighter: 1, tick: 3 });
		expect(cut).toHaveBeenCalledTimes(1);
	});

	it("are of a piece: at rest and in a match it's the same track, begun again for each", () => {
		const { sfx, music } = live();
		const begin = vi.spyOn(music, "begin");
		sfx.setMusic(true, MUSIC_LEVELS.floor, 2, true);
		sfx.setMusic(true, MUSIC_LEVELS.floor, 2, true);
		sfx.setMusic(true, MUSIC_LEVELS.between, 2);
		sfx.setMusic(true, 1, 2);
		expect(begin.mock.calls.map((c) => [(c[0] as Track).name, c[2]])).toEqual([
			[(TRACKS[2] as Track).name, true],
			[(TRACKS[2] as Track).name, false],
		]);
	});
});
