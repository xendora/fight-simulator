import { describe, expect, it } from "vitest";
import {
	answer,
	atRest,
	compose,
	type Ending,
	LAP,
	LAYERS,
	MUSIC_LEVELS,
	type Note,
	TRACKS,
	type Track,
} from "../src/audio/tracks";

/** A bar as something to compare: every note in it, in order. */
const key = (notes: readonly Note[]) =>
	notes
		.map((n) => `${n.step}:${n.inst}:${n.freq.toFixed(2)}:${n.len}:${n.level.toFixed(3)}`)
		.sort()
		.join(" ");

/** The bars a fight would last longest on this track: 64 at the slowest is well over two minutes. */
const BARS = 64;

/** A note's place in its track's key: semitones over the root. */
const semis = (t: Track, n: Note) => 12 * Math.log2(n.freq / t.root);
/** The same, whatever octave it's in (0 the root). */
const pitch = (t: Track, n: Note) => ((Math.round(semis(t, n)) % 12) + 12) % 12;
const DRUMS = ["kick", "snare", "hat", "open", "perc", "tom"];

/** Four bars of a track's tune as it's written: which sixteenth, and which note of the key. */
const written = (t: Track) =>
	t.tune.flatMap((line, bar) =>
		line.flatMap((at, step) => (at === null ? [] : [{ step: 16 * bar + step, pitch: t.scale[at % 7] as number }])),
	);
/** What the lead plays in some bars of a piece. */
const led = (t: Track, bars: readonly number[], level: number, seed: number) =>
	bars.flatMap((bar, k) =>
		compose(t, bar, level, seed)
			.filter((n) => n.inst === "lead")
			.map((n) => ({ ...n, step: 16 * k + n.step })),
	);

describe("the fight's music", () => {
	it("has several tracks, each its own key and tempo", () => {
		expect(TRACKS.length).toBeGreaterThanOrEqual(3);
		expect(new Set(TRACKS.map((t) => t.tempo)).size).toBe(TRACKS.length);
		expect(new Set(TRACKS.map((t) => t.root)).size).toBe(TRACKS.length);
	});

	it("is the same bar for the same piece, bar and level, and every note is sound", () => {
		for (const t of TRACKS) {
			for (let bar = 0; bar < 16; bar++) {
				const a = compose(t, bar, 0.8, 7);
				expect(key(a)).toBe(key(compose(t, bar, 0.8, 7)));
				for (const n of a) {
					expect(n.step).toBeGreaterThanOrEqual(0);
					expect(n.step).toBeLessThan(16);
					expect(n.level).toBeGreaterThan(0);
					expect(n.level).toBeLessThanOrEqual(1);
					if (n.inst === "bass" || n.inst === "pad" || n.inst === "lead") expect(n.freq).toBeGreaterThan(30);
				}
			}
		}
	});

	it("brings its parts in one at a time as it drives harder", () => {
		const parts = (level: number) => {
			const seen = new Set<string>();
			for (const t of TRACKS)
				for (let bar = 0; bar < 8; bar++) for (const n of compose(t, bar, level, 3)) seen.add(n.inst);
			return seen;
		};
		// Between rounds: the chords and a soft kick, no more.
		const between = parts(MUSIC_LEVELS.between);
		expect([...between].sort()).toEqual(["kick", "pad"]);
		// At the start of a fight: the bass and the drums too, and no tune yet.
		const start = parts(MUSIC_LEVELS.floor);
		for (const inst of ["pad", "kick", "bass", "snare", "hat"]) expect(start).toContain(inst);
		expect(start).not.toContain("lead");
		// Hot: the tune; flat out, the tune an octave up and the hats in sixteenths.
		expect(parts(LAYERS.lead[1])).toContain("lead");
		const lead = (level: number) =>
			TRACKS.flatMap((t) =>
				compose(t, 0, level, 3)
					.filter((n) => n.inst === "lead")
					.map((n) => n.freq / t.root),
			);
		expect(Math.max(...lead(1))).toBeGreaterThan(Math.max(...lead(LAYERS.lead[1])) * 1.5);
	});

	it("keeps the tune and the chords in its key", () => {
		for (const t of TRACKS) {
			for (let bar = 0; bar < BARS; bar++) {
				for (const n of compose(t, bar, 1, 11)) {
					if (n.inst !== "lead" && n.inst !== "pad") continue;
					const semis = Math.round(12 * Math.log2(n.freq / t.root));
					expect(t.scale, `${t.name}, bar ${bar}`).toContain(((semis % 12) + 12) % 12);
				}
			}
		}
	});

	it("never comes round the same within a match: no four bars running are ever four bars played before", () => {
		for (const t of TRACKS) {
			for (const level of [MUSIC_LEVELS.floor, 0.75, 1]) {
				const bars = Array.from({ length: BARS }, (_, b) => key(compose(t, b, level, 5)));
				const phrases = new Set<string>();
				for (let b = 0; b + 4 <= BARS; b++) {
					const phrase = bars.slice(b, b + 4).join(" | ");
					expect(phrases.has(phrase), `${t.name} at ${level}, bars ${b} to ${b + 3}`).toBe(false);
					phrases.add(phrase);
				}
				// (Nor a bar the same as the one before it.)
				for (let b = 1; b < BARS; b++) expect(bars[b], `${t.name} at ${level}, bar ${b}`).not.toBe(bars[b - 1]);
			}
		}
	});

	it("has a tune that comes back, every note of it there, and never played as it just was", () => {
		for (const t of TRACKS) {
			for (const seed of [1, 2, 3, 8, 13]) {
				for (const level of [LAYERS.lead[1], 0.75, 1]) {
					let last = "";
					for (let lap = 0; lap < 4; lap++) {
						// Twice in every lap: four bars of it, then its first two and another ending.
						const once = led(
							t,
							[0, 1, 2, 3].map((b) => lap * LAP + b),
							level,
							seed,
						);
						const again = led(
							t,
							[4, 5].map((b) => lap * LAP + b),
							level,
							seed,
						);
						const tune = written(t);
						for (const [heard, notes] of [
							[once, tune],
							[again, tune.filter((n) => n.step < 32)],
						] as const)
							for (const n of notes) {
								const there = heard.find((h) => h.step === n.step);
								expect(there && pitch(t, there), `${t.name}, lap ${lap}, sixteenth ${n.step}`).toBe(n.pitch);
							}
						for (const time of [once.filter((n) => n.step < 32), again]) {
							const how = key(time);
							expect(how, `${t.name}, seed ${seed}, lap ${lap}`).not.toBe(last);
							last = how;
						}
					}
				}
				// As it's written, the first time: that's the one to know it by.
				expect(led(t, [0, 1, 2, 3], 0.75, seed).length).toBe(written(t).length);
			}
			// And it's a tune of its own, not another track's.
			const steps = (x: Track) => written(x).map((n) => `${n.step}:${n.pitch}`);
			for (const other of TRACKS) if (other !== t) expect(steps(t)).not.toEqual(steps(other));
		}
	});

	it("has a second voice under the tune as it gets hot, never over it and never on it", () => {
		for (const t of TRACKS) {
			for (let bar = 0; bar < 8; bar++) {
				expect(compose(t, bar, LAYERS.second[0], 3).some((n) => n.inst === "second")).toBe(false);
				for (const level of [LAYERS.second[1], 1]) {
					const notes = compose(t, bar, level, 3);
					const under = notes.filter((n) => n.inst === "second");
					expect(under.length, `${t.name}, bar ${bar}`).toBeGreaterThan(0);
					for (const n of under) {
						expect(t.scale).toContain(pitch(t, n));
						const tune = notes.find((l) => l.inst === "lead" && l.step === n.step);
						expect(tune && semis(t, tune) - semis(t, n), `${t.name}, bar ${bar}`).toBeGreaterThan(2.5);
					}
				}
			}
		}
	});

	it("goes its own way in each piece: two matches on one track differ in most bars", () => {
		for (const t of TRACKS) {
			let same = 0;
			for (let bar = 0; bar < BARS; bar++) if (key(compose(t, bar, 0.8, 1)) === key(compose(t, bar, 0.8, 2))) same++;
			expect(same, t.name).toBeLessThan(BARS / 5);
		}
	});
});

describe("a track at rest (the title, training)", () => {
	it("is its chords, picked out softly, with the tune now and then: no drums, all of it in its key", () => {
		for (const t of TRACKS) {
			const seen = new Set<string>();
			let sung = 0;
			let last = "";
			for (let bar = 0; bar < BARS; bar++) {
				const notes = atRest(t, bar, 4);
				expect(key(notes)).toBe(key(atRest(t, bar, 4)));
				expect(key(notes), `${t.name}, bar ${bar}`).not.toBe(last);
				last = key(notes);
				for (const n of notes) {
					seen.add(n.inst);
					expect(t.scale, `${t.name}, bar ${bar}`).toContain(pitch(t, n));
					expect(n.level).toBeGreaterThan(0);
					expect(n.level).toBeLessThanOrEqual(1);
				}
				if (notes.some((n) => n.inst === "soft")) sung++;
			}
			for (const drum of DRUMS) expect(seen).not.toContain(drum);
			expect([...seen].sort()).toEqual(["bass", "pad", "pluck", "soft"]);
			// (It's in the background: most of the time there's no tune at all.)
			expect(sung / BARS).toBeGreaterThan(0.1);
			expect(sung / BARS).toBeLessThan(0.4);
		}
	});
});

describe("what a track says when a round is over", () => {
	const ENDINGS: Ending[] = ["win", "lose", "draw"];
	/** The note its tune ends on, and the chord under it. */
	const end = (t: Track, notes: readonly Note[]) => {
		const tune = notes.filter((n) => n.inst === "lead" || n.inst === "soft");
		const last = Math.max(...tune.map((n) => n.step));
		const under = notes.filter((n) => (n.inst === "brass" || n.inst === "pad") && n.step === last);
		return {
			step: last,
			on: pitch(t, tune.find((n) => n.step === last) as Note),
			chord: under.map((n) => pitch(t, n)),
		};
	};

	it("is told apart: won, it comes home in the major; lost, home and in the minor; drawn, it's left hanging", () => {
		for (const t of TRACKS) {
			const said = new Map(ENDINGS.map((how) => [how, answer(t, how, false)]));
			expect(new Set([...said.values()].map(key)).size).toBe(3);
			for (const [how, notes] of said) {
				const { on, chord, step } = end(t, notes);
				// (Two bars, landing at the second.)
				expect(step, `${t.name}, ${how}`).toBe(16);
				if (how === "win") {
					expect([0, 4]).toContain(on);
					expect(chord).toEqual(expect.arrayContaining([0, 4, 7]));
				} else expect(chord).not.toContain(4);
				if (how === "lose") {
					expect(on).toBe(0);
					expect(chord).toContain(0);
				}
				if (how === "draw") expect(on).not.toBe(0);
				// (Only a win is struck.)
				expect(notes.some((n) => n.inst === "snare")).toBe(how === "win");
				for (const n of notes) {
					expect(n.step).toBeGreaterThanOrEqual(0);
					expect(n.step + n.len).toBeLessThanOrEqual(32);
					expect(n.level).toBeGreaterThan(0);
					expect(n.level).toBeLessThanOrEqual(1);
				}
			}
			// And each is its own track's.
			for (const other of TRACKS)
				if (other !== t)
					for (const how of ENDINGS) expect(key(answer(t, how, false))).not.toBe(key(answer(other, how, false)));
		}
	});

	it("ends a match with the tune, and then the same", () => {
		for (const t of TRACKS)
			for (const how of ENDINGS) {
				const whole = answer(t, how, true);
				const tune = whole.filter((n) => (n.inst === "lead" || n.inst === "soft") && n.step < 32);
				expect(tune.map((n) => ({ step: n.step, pitch: pitch(t, n) }))).toEqual(written(t).filter((n) => n.step < 32));
				const rest = whole.filter((n) => n.step >= 32).map((n) => ({ ...n, step: n.step - 32 }));
				expect(key(rest)).toBe(key(answer(t, how, false)));
			}
	});
});
