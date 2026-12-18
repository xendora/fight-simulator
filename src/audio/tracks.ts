/**
 * The fight's music, as written: a few tracks, each its own key, tempo and
 * feel, whose parts come in one at a time as the fight heats up (`LAYERS`),
 * and which are varied bar by bar (drums, bass line, the chord's voicing,
 * the tune) so that nothing comes round again the same within a match. A
 * bar is worked out from the track, its number and how hard the music is
 * driving: nothing else (`compose`). music.ts plays it.
 */

export type Instrument = "kick" | "snare" | "hat" | "open" | "perc" | "tom" | "bass" | "pad" | "lead";

/** One note or drum hit in a bar: which sixteenth it's on, what, at what pitch (Hz), for how many sixteenths, how loud (0..1). */
export interface Note {
	step: number;
	inst: Instrument;
	freq: number;
	len: number;
	level: number;
}

/**
 * A drum pattern, a lane for each drum, sixteen steps to a bar: "x" a full
 * hit, "-" a soft one, "." none. A lane left out is silent.
 */
type Groove = Partial<Record<"kick" | "snare" | "hat" | "open" | "perc" | "tom", string>>;

export interface Track {
	name: string;
	tempo: number;
	/** The key: its root (Hz, in the bass's octave) and its scale (semitones over the root). */
	root: number;
	scale: readonly number[];
	/** The chords, a bar each, as degrees of the scale (0 the root): one progression for each section, eight bars long. */
	sections: readonly (readonly number[])[];
	/** Drum patterns to choose among, and fills (over the last half of a bar) into every fourth bar. */
	grooves: readonly Groove[];
	fills: readonly Groove[];
	/** Bass rhythms, sixteen steps: "x" the chord's root, "o" an octave up, "f" its fifth, "." none. */
	bass: readonly string[];
	/** Tunes for the lead: steps of the scale over the chord's root, one a sixteenth (null: a rest). */
	motifs: readonly (readonly (number | null)[])[];
	lead: OscillatorType;
	bassWave: OscillatorType;
}

/**
 * How hard the music drives: between rounds (the chords, a soft kick), and at the start of a fight, from
 * where it builds with the fight's heat to 1 (the deciding moments: everything, an octave up).
 */
export const MUSIC_LEVELS = { between: 0.1, floor: 0.4 } as const;

/** From what level each part comes in, and by when it's all there (as the movie's score does: see score.ts). */
export const LAYERS = {
	pad: [0, 0.12],
	kick: [0.08, 0.25],
	bass: [0.15, 0.35],
	drums: [0.3, 0.5],
	lead: [0.5, 0.7],
	top: [0.8, 0.95],
} as const;

const ease = (level: number, [from, to]: readonly [number, number]) =>
	Math.max(0, Math.min(1, (level - from) / (to - from)));

const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const PHRYGIAN = [0, 1, 3, 5, 7, 8, 10];
const HARMONIC = [0, 2, 3, 5, 7, 8, 11];
const _ = null;

export const TRACKS: readonly Track[] = [
	{
		// Four to the floor, a driving bass in eighths, and a tune that answers itself.
		name: "Drive",
		tempo: 126,
		root: 73.42,
		scale: MINOR,
		sections: [
			[0, 0, 5, 6, 0, 0, 5, 4],
			[3, 3, 0, 0, 5, 5, 6, 6],
		],
		grooves: [
			{ kick: "x...x...x...x...", snare: "....x.......x...", hat: "x-x-x-x-x-x-x-x-" },
			{ kick: "x...x...x...x.x.", snare: "....x.......x...", hat: "x.x.x.x.x.x.x.x.", open: "..............x." },
			{ kick: "x...x...x..xx...", snare: "....x.......x..-", hat: "x-x-x-x-x-x-x-x-", perc: "...-.......-...." },
		],
		fills: [
			{ kick: "x...x...", snare: "....x-xx", tom: "x-x-...." },
			{ kick: "x.......", snare: "x-x-x-xx" },
			{ kick: "x...x.x.", tom: "..x-x-x-", snare: "x......." },
		],
		bass: ["x.x.x.x.x.x.x.x.", "x.x.o.x.x.x.o.x.", "x.xxx.x.x.f.x.x."],
		motifs: [
			[0, _, 2, _, 4, _, 2, _, 0, _, _, _, -1, _, _, _],
			[4, _, _, 3, _, 2, _, _, 0, _, 1, _, 2, _, _, _],
			[0, 0, _, 2, _, 4, _, 7, _, 4, _, 2, _, _, _, _],
			[7, _, 6, _, 4, _, _, 2, _, 4, _, _, 0, _, _, _],
		],
		lead: "square",
		bassWave: "sawtooth",
	},
	{
		// A broken beat, the bass off it, and arpeggios running over the top.
		name: "Pursuit",
		tempo: 138,
		root: 82.41,
		scale: DORIAN,
		sections: [
			[0, 0, 3, 3, 0, 0, 6, 4],
			[2, 2, 3, 3, 0, 0, 4, 4],
		],
		grooves: [
			{ kick: "x.....x...x.....", snare: "....x.......x..-", hat: "x-x-x-x-x-x-x-x-" },
			{ kick: "x.....x.x.x.....", snare: "....x..-....x...", hat: "xxx-xxx-xxx-xxx-" },
			{ kick: "x..x..x...x..x..", snare: "....x.......x.-.", hat: "x-x-x-x-x-x-x-x-", perc: "..-.......-....." },
		],
		fills: [
			{ kick: "x..x....", snare: "..x-x-xx" },
			{ tom: "x-x-x-x-", snare: "......xx" },
			{ kick: "x.x.x...", snare: "....xxxx" },
		],
		bass: ["x..x..x...x.x...", "x..x..x...x.x..o", "x..o..x...x.f..."],
		motifs: [
			[0, _, 2, _, 4, _, 7, _, 4, _, 2, _, 0, _, _, _],
			[0, 2, 4, 2, 0, 2, 4, 7, _, _, 4, _, 2, _, _, _],
			[7, _, 4, _, 2, _, 4, _, 7, _, 9, _, 7, _, _, _],
			[4, _, _, 2, _, _, 0, _, 2, _, 4, _, 2, _, 0, _],
		],
		lead: "sawtooth",
		bassWave: "square",
	},
	{
		// Half time and heavy: the snare on three, the bass grinding on the half step over the root.
		name: "Grind",
		tempo: 112,
		root: 55,
		scale: PHRYGIAN,
		sections: [
			[0, 0, 1, 1, 0, 0, 6, 5],
			[5, 5, 6, 6, 0, 0, 1, 0],
		],
		grooves: [
			{ kick: "x.........x.....", snare: "........x.......", hat: "x.x.x.x.x.x.x.x." },
			{ kick: "x.x.......x.....", snare: "........x.......", hat: "x.x.x.x.x.x.x.x.", open: "......x........." },
			{ kick: "x.........x..x..", snare: "........x......-", hat: "x-x-x-x-x-x-x-x-", perc: "....-.......-..." },
		],
		fills: [
			{ kick: "x.x.....", snare: "....x.xx" },
			{ tom: "x...x.x.", snare: "......xx" },
			{ kick: "x.......", snare: "x.x.xxxx" },
		],
		bass: ["x.x...x.xx..x...", "x.x...x.xx..o...", "x...x...x.x.x.x."],
		motifs: [
			[0, _, _, 1, _, _, 0, _, _, _, -2, _, 0, _, _, _],
			[4, _, 3, _, 1, _, 0, _, _, _, 1, _, 0, _, _, _],
			[0, _, 1, _, 3, _, 4, _, 3, _, 1, _, 0, _, _, _],
			[7, _, _, 5, _, _, 4, _, 3, _, 1, _, 1, _, 0, _],
		],
		lead: "square",
		bassWave: "square",
	},
	{
		// Fast and urgent: the kick pushing, the hats in sixteenths, the bass jumping octaves, runs up and down.
		name: "Rush",
		tempo: 150,
		root: 92.5,
		scale: HARMONIC,
		sections: [
			[0, 0, 5, 4, 0, 0, 3, 4],
			[3, 3, 0, 0, 5, 5, 4, 4],
		],
		grooves: [
			{ kick: "x..x..x...x..x..", snare: "....x.......x...", hat: "x-x-x-x-x-x-x-x-" },
			{ kick: "x..x..x...x.....", snare: "....x.......x.-.", hat: "xxxxxxxxxxxxxxxx" },
			{ kick: "x.x...x.x.x.....", snare: "....x.......x...", hat: "x-x-x-x-x-x-x-x-", open: "..x.......x....." },
		],
		fills: [{ snare: "x-x-x-xx" }, { kick: "x..x..x.", snare: "...x..xx", tom: "xx......" }, { tom: "x-x-x-x-" }],
		bass: ["x.o.x.o.x.o.x.o.", "x.x.o.x.x.x.o.x.", "xoxox.o.x.o.xox."],
		motifs: [
			[0, 1, 2, 3, 4, _, 4, 3, 2, _, 0, _, _, _, _, _],
			[4, _, 6, _, 7, _, 6, 4, _, 2, _, 4, _, _, _, _],
			[7, 6, 4, _, 2, _, 4, _, 6, _, 7, _, _, _, _, _],
			[0, _, 4, _, 7, _, 4, _, 0, _, -1, _, 0, _, _, _],
		],
		lead: "sawtooth",
		bassWave: "sawtooth",
	},
];

/** A steady pseudo-random number in 0..1 from a whole number. */
function steady(n: number): number {
	let h = Math.imul(n | 0, 374761393);
	h = Math.imul(h ^ (h >>> 13), 1274126177);
	h ^= h >>> 16;
	return (h >>> 0) / 4294967295;
}

/** A degree of the scale (any whole number: below 0 or past the top runs on into the octaves) as semitones over the root. */
function semitones(scale: readonly number[], degree: number): number {
	const n = scale.length;
	const octave = Math.floor(degree / n);
	return (scale[((degree % n) + n) % n] as number) + 12 * octave;
}

const hz = (root: number, semis: number) => root * 2 ** (semis / 12);

/**
 * What's played in one bar of a track (`bar` counting from the first of the
 * piece; `seed` the piece's own, so two matches on one track go their own
 * ways), with the parts in as far as `level` (0..1) has brought them. The
 * same arguments always give the same bar.
 */
export function compose(track: Track, bar: number, level: number, seed: number): Note[] {
	let k = 0;
	const r = () => steady(seed * 7919 + bar * 104729 + ++k * 9973);
	const notes: Note[] = [];
	const section = track.sections[Math.floor(bar / 8) % track.sections.length] as readonly number[];
	const degree = section[bar % section.length] as number;
	const next = section[(bar + 1) % section.length] as number;
	const chord = [degree, degree + 2, degree + 4].map((d) => semitones(track.scale, d));
	const pad = ease(level, LAYERS.pad);
	const kick = ease(level, LAYERS.kick);
	const bass = ease(level, LAYERS.bass);
	const drums = ease(level, LAYERS.drums);
	const lead = ease(level, LAYERS.lead);
	const top = ease(level, LAYERS.top);

	// The pad: the chord, held, voiced from its root or turned over (its third or fifth at the bottom).
	if (pad > 0) {
		const turn = Math.floor(r() * 3);
		for (const [i, s] of chord.entries())
			notes.push({ step: 0, inst: "pad", freq: hz(track.root * 2, s + (i < turn ? 12 : 0)), len: 16, level: pad });
	}

	// The drums: a groove of its own for the bar (the second section leans on another), and a fill into every fourth bar.
	const groove = track.grooves[
		(Math.floor(r() * track.grooves.length) + (section === track.sections[1] ? 1 : 0)) % track.grooves.length
	] as Groove;
	const fill = bar % 4 === 3 ? (track.fills[Math.floor(r() * track.fills.length)] as Groove) : null;
	for (const inst of ["kick", "snare", "hat", "open", "perc", "tom"] as const) {
		const lane = groove[inst] ?? "";
		const fillLane = fill?.[inst];
		const gain = inst === "kick" ? kick * (0.6 + 0.4 * drums) : drums;
		if (gain <= 0) continue;
		for (let s = 0; s < 16; s++) {
			const c = fill && s >= 8 ? (fillLane?.[s - 8] ?? ".") : lane[s];
			if (c !== "x" && c !== "-") continue;
			notes.push({ step: s, inst, freq: 0, len: 1, level: gain * (c === "x" ? 1 : 0.5) });
		}
		// Flat out, the hats run in sixteenths.
		if (inst === "hat" && top > 0)
			for (let s = 1; s < 16; s += 2)
				if (lane[s] === ".") notes.push({ step: s, inst, freq: 0, len: 1, level: 0.45 * top });
	}

	// The bass: a rhythm of its own for the bar, the chord's root (its octave, its fifth), and into a new chord, a step toward it.
	if (bass > 0) {
		const line = track.bass[Math.floor(r() * track.bass.length)] as string;
		const root = chord[0] as number;
		const toward = semitones(track.scale, next) - root;
		for (let s = 0; s < 16; s++) {
			const c = line[s];
			if (c !== "x" && c !== "o" && c !== "f") continue;
			let semis = root + (c === "o" ? 12 : c === "f" ? 7 : 0);
			if (s >= 14 && next !== degree && c === "x") semis = root + Math.sign(toward) * (Math.abs(toward) > 2 ? 2 : 1);
			notes.push({ step: s, inst: "bass", freq: hz(track.root, semis), len: 2, level: bass });
		}
	}

	// The tune: one of the track's, over this chord; now and then a note of it moved a step, or the whole of it
	// pushed along an eighth; flat out, an octave up.
	if (lead > 0) {
		const motif = track.motifs[Math.floor(r() * track.motifs.length)] as readonly (number | null)[];
		const push = r() < 0.25 ? 2 : 0;
		const up = top > 0.5 ? 12 : 0;
		for (let s = 0; s < 16; s++) {
			const m = motif[(s - push + 16) % 16];
			if (m === null || m === undefined) continue;
			const nudge = r() < 0.18 ? (r() < 0.5 ? -1 : 1) : 0;
			const semis = semitones(track.scale, degree + m + nudge) + 24 + up;
			let len = 1;
			while (s + len < 16 && motif[(s + len - push + 16) % 16] === null && len < 4) len++;
			notes.push({ step: s, inst: "lead", freq: hz(track.root, semis), len, level: lead * (s % 4 === 0 ? 1 : 0.75) });
		}
	}
	return notes;
}
