import { afterEach, describe, expect, it, vi } from "vitest";
import { Loops } from "../src/audio/around";
import { evenOut, FILM_LEVEL, loudness } from "../src/audio/loudness";
import { type FilmSound, renderFilmSound } from "../src/audio/movieSound";
import { Music } from "../src/audio/music";
import { Sfx } from "../src/audio/sfx";
import { answer, MUSIC_LEVELS, TRACKS, type Track } from "../src/audio/tracks";
import { CLIP } from "../src/content/clip";
import { defaultPair } from "../src/content/fighters";
import type { SimEvent } from "../src/sim/events";
import type { Sim } from "../src/sim/sim";
import { fakeAudio, fakeOffline, type Made } from "./support/audio";

/**
 * The sound of a film, and of a knockout's clip: what it's made from, that it's the fight's, and how loud it comes
 * out.
 */

const RATE = 48_000;
const [KESTREL, BASALT] = defaultPair();

/** The two of them stood there (and whoever's watching), for the sound to listen to. */
function fight(people: object[] = []): Sim {
	const fighter = (index: number) => ({
		index,
		pos: { x: index * 2, y: 0, z: 0 },
		vel: { x: 0, y: 0, z: 0 },
		grounded: true,
		action: { kind: "free" },
		def: index === 0 ? KESTREL : BASALT,
	});
	return { fighters: [fighter(0), fighter(1)], crowd: { people }, props: null, tick: 0 } as unknown as Sim;
}

const KO = { type: "ko", victim: 1, winner: 0, tick: 0 } as unknown as SimEvent;
const hit = (strength: number) =>
	({
		type: "hit",
		attacker: 0,
		victim: 1,
		move: "jab",
		strength,
		point: { x: 1, y: 1, z: 0 },
		tick: 0,
	}) as unknown as SimEvent;
const locate = () => ({ pan: 0, level: 1 });

/** The game's sound with an audio context of ours to play into, as a browser would let it, and its music. */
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
	return { clock: ctx as unknown as { currentTime: number }, made, sfx, sim: fight() };
}

/** A film's sound, rendered (to nobody): every node there was. */
async function rendered(film: FilmSound): Promise<readonly Made[]> {
	const { Offline, all } = fakeOffline();
	vi.stubGlobal("OfflineAudioContext", Offline);
	await renderFilmSound(film, RATE);
	return all[0]?.made ?? [];
}

/**
 * What starts between two times, as it was from `zero`: when (to a thousandth of a second), what, and at what pitch.
 * (Whatever runs from start to finish, and is never told to stop, aside.)
 */
const starts = (made: readonly Made[], from: number, to: number, zero: number) =>
	made
		.filter((n) => n.started !== null && n.started >= from && n.started < to && n.stopped !== null)
		.map((n) => {
			const pitch = n.params.frequency?.value || (n.params.frequency?.moves[0]?.to ?? 0);
			return `${((n.started as number) - zero).toFixed(3)} ${n.kind} ${n.type} ${pitch.toFixed(1)}`;
		})
		.sort();

/**
 * A round of a match, as far as the music goes: "Fight!", so many seconds of it, building, and a knockout. Its sound
 * effects are off, so that whatever's played is the music.
 */
function round({ clock, sfx, sim }: ReturnType<typeof live>, piece: number, seconds: number) {
	const frame = (level: number, events: SimEvent[] = []) => {
		clock.currentTime += 1 / 60;
		sfx.handle(events, sim, locate);
		sfx.setMusic(true, level, piece);
		sfx.update(sim, 0, locate);
	};
	sfx.soundOn = false;
	for (let i = 0; i < 90; i++) frame(MUSIC_LEVELS.between);
	sfx.sting("fight");
	const from = clock.currentTime;
	while (clock.currentTime < from + seconds) {
		const done = (clock.currentTime - from) / seconds;
		frame(MUSIC_LEVELS.floor + (1 - MUSIC_LEVELS.floor) * done, Math.random() < 0.02 ? [hit(done)] : []);
	}
	const ko = clock.currentTime + 1 / 60;
	frame(1, [KO]);
	sfx.ended("lose", false);
	return { from, ko };
}

/** A clip of the knockout, as it's written down: so long before it and after it, at its 30 frames a second. */
function clip({ sfx, sim }: ReturnType<typeof live>, before: number, air = { rain: 0, wet: 0, under: 0 }): FilmSound {
	let at = 0;
	sfx.hush(true);
	sfx.record(() => at, true);
	const seconds = before + CLIP.after;
	for (let i = 0; i / CLIP.fps < seconds; i++) {
		at = i / CLIP.fps;
		sfx.handle(i === Math.round(before * CLIP.fps) ? [KO] : [], sim, locate);
		sfx.update(sim, 0, locate, air);
	}
	const film = sfx.stopRecording(seconds);
	sfx.hush(false);
	return film as FilmSound;
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("a saved knockout", () => {
	it("has the match's music: the same track and bars, driving as hard, up to where it was cut short", async () => {
		// (A match on each of the tracks, the third round of it.)
		for (const piece of [4, 5, 6, 7]) {
			const match = live();
			round(match, piece, 9);
			round(match, piece, 14);
			const { ko } = round(match, piece, 21.7);
			const then = starts(match.made, ko - 6, ko, ko);
			expect(then.length).toBeGreaterThan(80);
			const film = clip(match, 6.4);
			const again = starts(await rendered(film), 0.4, 6.4, 6.4);
			expect(again, (TRACKS[piece % TRACKS.length] as Track).name).toEqual(then);
		}
	});

	it("has it come in with 'Fight!' if that was only just before", async () => {
		const match = live();
		round(match, 1, 12);
		const { ko } = round(match, 1, 3);
		const film = await rendered(clip(match, 6.4));
		expect(starts(film, 0, 3.3, 6.4)).toEqual([]);
		// (But for the first note, which the match played a frame after the call.)
		const then = starts(match.made, ko - 2.9, ko, ko);
		expect(then.length).toBeGreaterThan(20);
		expect(starts(film, 3.5, 6.4, 6.4)).toEqual(then);
	});

	it("has the match's own track, driving hard, if they played with the music off", async () => {
		const match = live();
		match.sfx.musicOn = false;
		const { ko } = round(match, 3, 10);
		expect(starts(match.made, 0, ko, 0)).toEqual([]);
		const film = clip(match, 6.4);
		expect(film.music.slice(0, 3).map((c) => [c.t, c.name])).toEqual([
			[0, "begin"],
			[0, "intensity"],
			[0, "start"],
		]);
		expect(film.music[0]?.args[0]).toBe(TRACKS[3]);
		expect(film.music[1]?.args).toEqual([1]);
		expect(starts(await rendered(film), 0.4, 6.4, 6.4).length).toBeGreaterThan(80);
	});

	it("stops dead at the knockout, and says it was won as the words come up: only the end of it", async () => {
		const match = live();
		round(match, 2, 10);
		const film = clip(match, 6.4);
		// (Only the music: the blow has its boom, and the crowd its roar.)
		film.calls.length = 0;
		const made = await rendered(film);
		const track = TRACKS[2] as Track;
		const waves = (from: number, to: number) =>
			made
				.filter((n) => n.kind === "Oscillator" && n.started !== null && n.started >= from && n.started < to)
				.map((n) => n.params.frequency?.value || 0);
		expect(waves(6.41, 6.4 + CLIP.koAfter - 0.01)).toEqual([]);
		const chord = answer(track, "win", false).filter((n) => n.step === 16 && n.inst === "brass");
		expect(chord.length).toBeGreaterThan(2);
		const struck = waves(6.4 + CLIP.koAfter - 0.01, 6.4 + CLIP.koAfter + 0.01);
		for (const n of chord) expect(struck.some((f) => Math.abs(f / n.freq - 1) < 1e-3)).toBe(true);
		// And it has died away by the end of the clip.
		const last = Math.max(...made.filter((n) => n.started !== null && n.started > 7).map((n) => n.stopped ?? 0));
		expect(last).toBeLessThan(6.4 + CLIP.after);
	});

	it("has the city's hum under it, the crowd's murmur and the weather, and the room it was in", async () => {
		const match = live();
		round(match, 0, 8);
		const people = Array.from({ length: 12 }, (_, i) => ({
			x: 9 * Math.cos(i),
			y: 0,
			z: 9 * Math.sin(i),
			mood: "watch",
			cheer: 0,
			lean: 0,
		}));
		const { sfx } = match;
		let at = 0;
		sfx.record(() => at, true);
		for (let i = 0; i < 60; i++) {
			at = i / 30;
			// (Out in the rain, and then in through a wall.)
			sfx.update(fight(people), 1 / 30, locate, { rain: 0.8, wet: 1, under: i < 30 ? 0 : 1 });
		}
		const film = sfx.stopRecording(2) as FilmSound;
		const now = (t: number) => film.around.filter((a) => a.t <= t).pop()?.now;
		expect(now(0.5)?.city).toEqual({ level: 1, pan: 0, dull: 0 });
		expect(now(0.5)?.murmur.level).toBeGreaterThan(0.3);
		expect(now(0.5)?.rain).toEqual({ level: 0.8, pan: 0, dull: 0 });
		expect(now(1.5)?.rain.dull).toBe(1);
		// (Written down as it changes, and not over and over.)
		expect(film.around.length).toBeLessThan(6);
		expect(film.places.map(({ t, street, room }) => [t, street, room])).toEqual([
			[0, 1, 0],
			[1, 0, 1],
		]);
		// And it's all there in what's made of it, when it was.
		const set = vi.spyOn(Loops.prototype, "set");
		await rendered(film);
		expect(set.mock.calls.map(([now]) => now)).toEqual(film.around.map((a) => a.now));
		for (const [k, [, t]] of set.mock.calls.entries())
			expect(Math.abs(t - (film.around[k]?.t ?? 0))).toBeLessThan(0.003);
	});

	it("leaves the game's own music as it is, for after; and can be made again", () => {
		const match = live();
		round(match, 1, 9);
		const count = match.made.length;
		const told = [vi.spyOn(Music.prototype, "dip"), vi.spyOn(Music.prototype, "cut")];
		// (The round's played again up to where the clip starts, and on from where it ends, with nothing to be heard.)
		const replayed = () => {
			match.sfx.hush(true);
			match.sfx.handle([hit(1), KO], match.sim, locate);
			match.sfx.update(match.sim, 1 / 60, locate);
			match.sfx.hush(false);
		};
		replayed();
		const one = clip(match, 6);
		replayed();
		const two = clip(match, 6);
		for (const t of told) expect(t).not.toHaveBeenCalled();
		expect(match.made.length).toBe(count);
		expect(two.music).toEqual(one.music);
		expect(two.music[0]?.name).toBe("pickUp");
	});
});

describe("a film", () => {
	/** So many seconds of a movie with the game's own sound, as game.ts has it told, frame by frame at 30 a second. */
	function movie({ sfx, sim }: ReturnType<typeof live>, tick: (t: number) => void, seconds = 12): void {
		for (let i = 0; i / 30 < seconds; i++) {
			const t = i / 30;
			tick(t);
			const events: SimEvent[] = i % 40 === 20 ? [hit((i % 7) / 7)] : i === 200 ? [KO] : [];
			sfx.handle(events, sim, locate);
			sfx.setMusic(true, t > 6 ? 0 : 0.4 + t / 12, 6);
			if (i === 200) sfx.ended("win", false);
			sfx.setMovie("action");
			sfx.update(sim, 0, locate);
		}
	}

	it("has the music it has when it's watched, note for note, whatever the player has theirs set to", async () => {
		const watched = live();
		watched.sfx.soundOn = false;
		movie(watched, (t) => {
			watched.clock.currentTime = t;
		});
		const making = live();
		making.sfx.musicOn = false;
		let at = 0;
		making.sfx.hush(true);
		making.sfx.record(() => at);
		movie(making, (t) => {
			at = t;
		});
		const film = making.sfx.stopRecording(12) as FilmSound;
		// (Played to nobody, its blows are heard as well: only what's in tune is looked at.)
		film.calls.length = 0;
		const [one, other] = [starts(watched.made, 0.5, 11.5, 0), starts(await rendered(film), 0.5, 11.5, 0)];
		expect(one.length).toBeGreaterThan(150);
		// (The clock stops for it no nearer than a few thousandths of a second.)
		const about = (s: string) => s.replace(/^[\d.]+/, (t) => (Math.round(Number(t) * 100) / 100).toFixed(1));
		expect(other.map(about)).toEqual(one.map(about));
	});

	it("keeps in step: every sound starts on the frame it was heard on", async () => {
		const { sfx, sim } = live();
		let at = 0;
		sfx.record(() => at);
		const blows = [0.4, 1.7, 2.1, 5.9, 7.3];
		for (let i = 0; i < 300; i++) {
			at = i / 30;
			sfx.handle(blows.some((t) => Math.round(t * 30) === i) ? [hit(0.8)] : [], sim, locate);
		}
		const film = sfx.stopRecording(10) as FilmSound;
		const made = await rendered(film);
		const times = made.filter((n) => n.started !== null && !n.loop).map((n) => n.started as number);
		for (const t of blows) {
			const first = Math.min(...times.filter((s) => s > t - 0.05));
			expect(Math.abs(first - t)).toBeLessThan(1 / 60);
		}
	});

	it("gives the game its music back after", () => {
		const { sfx } = live();
		const begin = vi.spyOn(Music.prototype, "begin");
		sfx.setMusic(true, 0.5, 3);
		expect(begin).toHaveBeenCalledTimes(1);
		sfx.hush(true);
		sfx.record(() => 0);
		sfx.setMusic(true, 0.5, 4);
		sfx.stopRecording(1);
		sfx.hush(false);
		expect(begin).toHaveBeenCalledTimes(1);
		sfx.setMusic(true, 0.5, 4);
		sfx.setMusic(true, 0.5, 4);
		expect(begin).toHaveBeenCalledTimes(2);
		expect(begin).toHaveBeenLastCalledWith(TRACKS[0], 4, false);
	});
});

/** A tone, in each ear by so much, for so long. */
const tone = (rate: number, seconds: number, ...ears: number[]) =>
	ears.map((loud) => {
		const x = new Float32Array(Math.round(rate * seconds));
		for (let i = 0; i < x.length; i++) x[i] = loud * Math.sin((2 * Math.PI * 997 * i) / rate);
		return x;
	});

describe("how loud a film is", () => {
	it("is measured as broadcasters do: a tone by its level, and the silences left out", () => {
		for (const rate of [44_100, 48_000]) {
			expect(loudness(tone(rate, 3, 0.1, 0.1), rate)).toBeCloseTo(-20, 1);
			expect(loudness(tone(rate, 3, 0.1, 0), rate)).toBeCloseTo(-23, 1);
		}
		const [a, b] = tone(48_000, 4, 0.1, 0.1) as [Float32Array, Float32Array];
		for (const x of [a, b]) x.fill(0, 48_000 * 2);
		expect(loudness([a, b], 48_000)).toBeGreaterThan(-20.6);
		// (The low end counts for less, as it does to an ear.)
		const low = new Float32Array(48_000).map((_, i) => 0.1 * Math.sin((2 * Math.PI * 30 * i) / 48_000));
		expect(loudness([low, low], 48_000)).toBeLessThan(-24);
		expect(loudness([new Float32Array(48_000)], 48_000)).toBe(Number.NEGATIVE_INFINITY);
	});

	/**
	 * A duel: the wind, all but silent, for half a minute, and in it five blows, each full on and all but gone in a
	 * tenth of a second.
	 */
	function duel(loud = 1) {
		const wind = 0.004;
		const x = new Float32Array(RATE * 30);
		for (let i = 0; i < x.length; i++) x[i] = loud * wind * Math.sin((2 * Math.PI * 440 * i) / RATE);
		const blows = [4, 9, 9.6, 17, 26];
		for (const t of blows)
			for (let i = 0; i < RATE / 2; i++) {
				const at = Math.round(t * RATE) + i;
				x[at] =
					(x[at] as number) + loud * 0.95 * Math.exp(-i / (RATE * 0.02)) * Math.sin((2 * Math.PI * 180 * i) / RATE);
			}
		return { x, blows };
	}

	it("comes out the same for them all, with nothing over full", () => {
		for (const loud of [0.05, 0.3, 1, 3]) {
			const { x } = duel(loud);
			const ears = [x, x.slice()];
			evenOut(ears, RATE);
			expect(loudness(ears, RATE)).toBeCloseTo(FILM_LEVEL.lufs, 1);
			expect(ears.reduce((m, e) => e.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0)).toBeLessThanOrEqual(
				FILM_LEVEL.most + 1e-6,
			);
		}
	});

	it("is one gain over it all: a duel's silences stay as far under its blows, and only their fronts are held", () => {
		const { x, blows } = duel();
		const was = x.slice();
		const { up, held } = evenOut([x, x.slice()], RATE);
		expect(up).toBeGreaterThan(3);
		expect(held).toBeGreaterThan(3);
		const gain = 10 ** (up / 20);
		let least = 1;
		for (let i = 0; i < x.length; i += 7) {
			if (Math.abs(was[i] as number) < 1e-4) continue;
			const by = (x[i] as number) / (was[i] as number) / gain;
			least = Math.min(least, by);
			const t = i / RATE;
			// (All but the first tenth of a second or so of a blow, and the few thousandths before it.)
			if (!blows.some((b) => t > b - 0.005 && t < b + 0.15)) expect(by, `at ${t}`).toBeCloseTo(1, 2);
		}
		expect(-20 * Math.log10(least)).toBeCloseTo(held, 0);
	});

	it("leaves nothing at all as it was", () => {
		const x = new Float32Array(RATE);
		expect(evenOut([x], RATE)).toEqual({ up: 0, held: 0 });
		expect(x.every((v) => v === 0)).toBe(true);
	});
});
