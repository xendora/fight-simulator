/**
 * The fight's music, as written: a few tracks, each its own key, tempo and
 * feel, whose parts come in one at a time as the fight heats up (`LAYERS`),
 * and which are varied bar by bar (drums, bass line, the chord's voicing)
 * so that nothing comes round again the same within a match. What does come
 * back is each track's tune, never played the same way twice running. A bar
 * is worked out from the track, its number and how hard the music is
 * driving: nothing else (`compose`). Besides the fight's music a track has
 * a calm version of itself (`atRest`: the title, training) and what it says
 * when a round is over (`answer`). music.ts plays it all.
 */

export type Instrument =
	| "kick"
	| "snare"
	| "hat"
	| "open"
	| "perc"
	| "tom"
	| "bass"
	| "pad"
	/** The tune, and a second voice under it. */
	| "lead"
	| "second"
	/** The calm version's own: the chord picked out note by note, and a soft voice for the tune. */
	| "pluck"
	| "soft"
	/** Chords struck and held, when a round's been won. */
	| "brass";

/**
 * One note or drum hit in a bar: which sixteenth it's on, what, at what pitch (Hz), for how many sixteenths, how loud
 * (0..1), and where it stands, left to right (-1..1; the middle if it doesn't say).
 */
export interface Note {
	step: number;
	inst: Instrument;
	freq: number;
	len: number;
	level: number;
	pan?: number;
}

/** A bar of a tune, sixteen steps: a degree of the scale (0 the root, 7 the root an octave up), held till the next. */
type Line = readonly (number | null)[];

/** How a round, or the match, ended for whoever's playing. */
export type Ending = "win" | "lose" | "draw";

/**
 * What a track says of a round that's over: two bars of a tune and the chords under it, both in semitones over the
 * root (a win ends on the key's major chord, which its scale hasn't got), each held till the next.
 */
interface Saying {
	line: readonly [Line, Line];
	chords: readonly (readonly [step: number, semis: readonly number[]])[];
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
	/**
	 * The tune: four bars, over the first four chords of the first section, in degrees over the key's own root; and
	 * the two bars it ends with the second time through, over the section's last two chords.
	 */
	tune: readonly [Line, Line, Line, Line];
	close: readonly [Line, Line];
	/** What the lead plays between one coming of the tune and the next: a bar each, in degrees over the chord's root. */
	motifs: readonly Line[];
	says: Readonly<Record<Ending, Saying>>;
	lead: OscillatorType;
	bassWave: OscillatorType;
}

/**
 * How hard the music drives: between rounds (the chords, a soft kick), and at the start of a fight, from
 * where it builds with the fight's heat to 1 (the deciding moments: everything, an octave up).
 */
export const MUSIC_LEVELS = { between: 0.1, floor: 0.4 } as const;

/**
 * From what level each part comes in, and by when it's all there (as the movie's score does: see score.ts). The tune
 * is there within a blow or two of a fight's start; a second voice joins it, and flat out it's an octave up.
 */
export const LAYERS = {
	pad: [0, 0.12],
	kick: [0.08, 0.25],
	bass: [0.15, 0.35],
	drums: [0.3, 0.5],
	lead: [0.41, 0.52],
	second: [0.62, 0.8],
	top: [0.8, 0.95],
} as const;

/** The calm version goes at this share of the track's tempo. */
export const CALM = 0.7;

/**
 * Bars from one coming of the tune to the next: eight of it (the tune twice, with its two endings), and eight without.
 */
export const LAP = 16;

const ease = (level: number, [from, to]: readonly [number, number]) =>
	Math.max(0, Math.min(1, (level - from) / (to - from)));

const MINOR = [0, 2, 3, 5, 7, 8, 10];
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const PHRYGIAN = [0, 1, 3, 5, 7, 8, 10];
const HARMONIC = [0, 2, 3, 5, 7, 8, 11];
const _ = null;

export const TRACKS: readonly Track[] = [
	{
		// Four to the floor, a driving bass in eighths, and a call of a tune: three knocks and a held note, and again
		// lower.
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
		tune: [
			[4, _, _, 4, _, _, 2, _, 4, _, _, _, _, _, 5, _],
			[4, _, _, 2, _, _, 1, _, 0, _, _, _, _, _, _, _],
			[2, _, _, 2, _, _, 0, _, 2, _, _, _, _, _, 3, _],
			[3, _, _, 3, _, _, 4, _, 1, _, _, _, _, _, _, _],
		],
		close: [
			[5, _, _, 5, _, _, 4, _, 5, _, _, _, _, _, 6, _],
			[6, _, _, 6, _, _, 5, _, 4, _, _, _, _, _, _, _],
		],
		motifs: [
			[0, _, 2, _, 4, _, 2, _, 0, _, _, _, -1, _, _, _],
			[4, _, _, 3, _, 2, _, _, 0, _, 1, _, 2, _, _, _],
			[0, 0, _, 2, _, 4, _, 7, _, 4, _, 2, _, _, _, _],
			[7, _, 6, _, 4, _, _, 2, _, 4, _, _, 0, _, _, _],
		],
		says: {
			// (Two steps up to home: the sixth, the seventh, and home in the major.)
			win: {
				line: [
					[12, _, _, 12, _, _, 12, _, 14, _, _, 14, _, _, 14, _],
					[16, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [8, 12, 15]],
					[8, [10, 14, 17]],
					[16, [0, 7, 12, 16, 19]],
				],
			},
			lose: {
				line: [
					[7, _, _, 7, _, _, 5, _, 2, _, _, _, _, _, _, _],
					[0, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [0, 3, 7]],
					[8, [-5, -2, 2]],
					[16, [-12, 0, 3, 7]],
				],
			},
			draw: {
				line: [
					[7, _, _, 7, _, _, 5, _, 8, _, _, _, _, _, _, _],
					[7, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [0, 3, 7]],
					[8, [-4, 0, 3]],
					[16, [-5, 0, 2, 7]],
				],
			},
		},
		lead: "square",
		bassWave: "sawtooth",
	},
	{
		// A broken beat, the bass off it, and a tune that climbs the chord, turns and comes back down, chased from
		// chord to chord.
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
		tune: [
			[0, _, 2, _, 4, _, _, 6, _, _, 4, _, 2, _, _, _],
			[4, _, _, _, _, _, 2, _, 0, _, _, _, _, _, _, _],
			[0, _, 3, _, 5, _, _, 7, _, _, 5, _, 3, _, _, _],
			[5, _, _, _, _, _, 6, _, 4, _, _, _, _, _, _, _],
		],
		close: [
			[1, _, 3, _, 6, _, _, 8, _, _, 6, _, 3, _, _, _],
			[8, _, _, _, _, _, 6, _, 4, _, _, _, _, _, _, _],
		],
		motifs: [
			[0, _, 2, _, 4, _, 7, _, 4, _, 2, _, 0, _, _, _],
			[0, 2, 4, 2, 0, 2, 4, 7, _, _, 4, _, 2, _, _, _],
			[7, _, 4, _, 2, _, 4, _, 7, _, 9, _, 7, _, _, _],
			[4, _, _, 2, _, _, 0, _, 2, _, 4, _, 2, _, 0, _],
		],
		says: {
			// (The tune's climb, that doesn't turn back this time.)
			win: {
				line: [
					[5, _, 9, _, 12, _, _, 14, _, _, 17, _, 19, _, _, _],
					[24, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [5, 9, 12]],
					[7, [10, 14, 17]],
					[16, [0, 7, 12, 16, 19]],
				],
			},
			lose: {
				line: [
					[12, _, 10, _, 7, _, _, 3, _, _, 2, _, -2, _, _, _],
					[0, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [0, 3, 7]],
					[10, [-5, -2, 2]],
					[16, [-12, 0, 3, 7]],
				],
			},
			draw: {
				line: [
					[0, _, 3, _, 7, _, _, 9, _, _, 7, _, 5, _, _, _],
					[7, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [0, 3, 7]],
					[7, [-7, -3, 0]],
					[16, [-5, 0, 2, 7]],
				],
			},
		},
		lead: "sawtooth",
		bassWave: "square",
	},
	{
		// Half time and heavy: the snare on three, the bass grinding on the half step over the root, which the tune
		// comes down to.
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
		tune: [
			[4, _, _, _, 4, _, 3, _, 2, _, _, _, 1, _, _, _],
			[0, _, _, _, _, _, _, _, _, _, _, _, 0, _, 1, _],
			[3, _, _, _, 3, _, 2, _, 1, _, _, _, 0, _, _, _],
			[1, _, _, _, _, _, _, _, _, _, _, _, 3, _, _, _],
		],
		close: [
			[6, _, _, _, 6, _, 5, _, 3, _, _, _, 1, _, _, _],
			[2, _, _, _, _, _, _, _, 0, _, _, _, 1, _, _, _],
		],
		motifs: [
			[0, _, _, 1, _, _, 0, _, _, _, -2, _, 0, _, _, _],
			[4, _, 3, _, 1, _, 0, _, _, _, 1, _, 0, _, _, _],
			[0, _, 1, _, 3, _, 4, _, 3, _, 1, _, 0, _, _, _],
			[7, _, _, 5, _, _, 4, _, 3, _, 1, _, 1, _, 0, _],
		],
		says: {
			// (Down onto home from the half step over it, as the whole track leans, and home in the major.)
			win: {
				line: [
					[12, _, _, _, 12, _, 15, _, 17, _, _, _, _, _, _, _],
					[16, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [8, 12, 15]],
					[8, [1, 5, 8, 13]],
					[16, [0, 7, 12, 16, 19]],
				],
			},
			// (The tune's own first bar, and no more: all the way down.)
			lose: {
				line: [
					[7, _, _, _, 7, _, 5, _, 3, _, _, _, 1, _, _, _],
					[0, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [0, 3, 7]],
					[12, [1, 5, 8]],
					[16, [-12, 0, 7]],
				],
			},
			draw: {
				line: [
					[0, _, _, _, 0, _, 1, _, 3, _, _, _, 0, _, _, _],
					[5, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [0, 3, 7]],
					[8, [-4, 0, 3]],
					[16, [1, 5, 8]],
				],
			},
		},
		lead: "square",
		bassWave: "square",
	},
	{
		// Fast and urgent: the kick pushing, the hats in sixteenths, the bass jumping octaves, a tune that starts with
		// a run up.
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
		tune: [
			[0, 1, 2, 4, _, _, _, _, 5, _, 4, _, 2, _, _, _],
			[0, 1, 2, 4, _, _, _, _, 7, _, _, _, _, _, _, _],
			[5, _, 7, _, 9, _, _, _, 8, _, 7, _, 5, _, _, _],
			[6, _, _, 7, _, _, 8, _, 4, _, _, _, _, _, _, _],
		],
		close: [
			[3, _, 5, _, 7, _, _, _, 9, _, 8, _, 7, _, _, _],
			[6, _, _, 4, _, _, 6, _, 8, _, _, _, _, _, _, _],
		],
		motifs: [
			[0, 1, 2, 3, 4, _, 4, 3, 2, _, 0, _, _, _, _, _],
			[4, _, 6, _, 7, _, 6, 4, _, 2, _, 4, _, _, _, _],
			[7, 6, 4, _, 2, _, 4, _, 6, _, 7, _, _, _, _, _],
			[0, _, 4, _, 7, _, 4, _, 0, _, -1, _, 0, _, _, _],
		],
		says: {
			// (The run up it starts with, on past where it stopped, over the leading note, and home in the major.)
			win: {
				line: [
					[0, 2, 3, 8, _, _, _, _, 11, _, 12, _, 14, _, _, _],
					[16, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [8, 12, 15]],
					[8, [7, 11, 14]],
					[16, [0, 7, 12, 16, 19]],
				],
			},
			lose: {
				line: [
					[12, 11, 8, 7, _, _, _, _, 7, _, 5, _, 2, _, _, _],
					[0, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [0, 3, 7]],
					[8, [-5, -1, 2]],
					[16, [-12, 0, 3, 7]],
				],
			},
			draw: {
				line: [
					[0, 2, 3, 7, _, _, _, _, 8, _, 7, _, 3, _, _, _],
					[7, _, _, _, _, _, _, _, _, _, _, _, _, _, _, _],
				],
				chords: [
					[0, [0, 3, 7]],
					[8, [-4, 0, 3]],
					[16, [-5, 0, 2, 7]],
				],
			},
		},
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

/** The chord on a degree of the scale, as semitones over the root: its root, third and fifth. */
const chordOn = (track: Track, degree: number) =>
	[degree, degree + 2, degree + 4].map((d) => semitones(track.scale, d));

/** The chord a bar is on, and the one after it, as degrees. */
function chordsAt(track: Track, bar: number): { degree: number; next: number; second: boolean } {
	const n = Math.floor(bar / 8) % track.sections.length;
	const section = track.sections[n] as readonly number[];
	return {
		degree: section[bar % section.length] as number,
		next: section[(bar + 1) % section.length] as number,
		second: n === 1,
	};
}

/** Where a chord's notes stand, left to right, and the drums that aren't in the middle. */
const SPREAD = [-0.7, 0.7, 0.35] as const;
const STAND: Partial<Record<Instrument, number>> = { hat: 0.35, open: 0.35, perc: -0.7 };

/** One note of a tune: which step, what, and for how many steps. */
interface Sung {
	step: number;
	at: number;
	len: number;
}

/** A tune as notes, each held till the next (or the end of the line). */
function sung(line: readonly (number | null)[]): Sung[] {
	const notes: Sung[] = [];
	for (const [step, at] of line.entries()) {
		if (at === null) continue;
		const before = notes[notes.length - 1];
		if (before) before.len = step - before.step;
		notes.push({ step, at, len: line.length - step });
	}
	return notes;
}

/** The bar of the track's tune that's sung in a bar of the piece, while the tune's in it (see `LAP`). */
function tuneAt(track: Track, bar: number): Line | null {
	const n = bar % LAP;
	if (n >= 8) return null;
	return (n < 6 ? track.tune[n % 4] : track.close[n - 6]) as Line;
}

/**
 * The ways the tune is played: as it's written; its long notes struck again and again, in eighths; a quick turn at the
 * front of each of them; or, as each of them ends, a run up the chord out of it. As written first, and then one after
 * another in an order of the piece's own: so it's the same tune every time, and never played as it just was.
 */
const WAYS = ["struck", "turned", "run"] as const;
type Way = "plain" | (typeof WAYS)[number];

function wayAt(bar: number, seed: number): Way {
	const time = Math.floor(bar / LAP) * 2 + Math.floor((bar % LAP) / 4);
	const k = (time % 4) - 1;
	if (k < 0) return "plain";
	const first = Math.floor(steady(seed * 31 + 7) * 3);
	return WAYS[(first + (steady(seed * 17 + 3) < 0.5 ? k : 3 - k)) % 3] as Way;
}

/**
 * A bar of the tune played one of those ways, over the chord on `degree`; `soft`: how loud, against the note itself.
 */
function inWay(notes: readonly Sung[], way: Way, degree: number): (Sung & { soft: number })[] {
	return notes.flatMap((n) => {
		if (way === "struck" && n.len >= 4)
			return Array.from({ length: Math.ceil(n.len / 2) }, (_, k) => ({
				step: n.step + 2 * k,
				at: n.at,
				len: Math.min(2, n.len - 2 * k),
				soft: k % 2 === 0 ? 1 : 0.7,
			}));
		if (way === "turned" && n.len >= 4)
			return [
				{ step: n.step, at: n.at, len: 1, soft: 1 },
				{ step: n.step + 1, at: n.at + 1, len: 1, soft: 0.8 },
				{ step: n.step + 2, at: n.at, len: n.len - 2, soft: 1 },
			];
		if (way === "run" && n.len >= 6) {
			const up: number[] = [];
			for (let d = n.at + 1; up.length < 4; d++) if ([0, 2, 4].includes((((d - degree) % 7) + 7) % 7)) up.push(d);
			const from = n.step + n.len - 4;
			return [
				{ ...n, len: n.len - 4, soft: 1 },
				...up.map((at, k) => ({ step: from + k, at, len: 1, soft: 0.5 + 0.07 * k })),
			];
		}
		return [{ ...n, soft: 1 }];
	});
}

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
	const { degree, next, second: leaning } = chordsAt(track, bar);
	const chord = chordOn(track, degree);
	const pad = ease(level, LAYERS.pad);
	const kick = ease(level, LAYERS.kick);
	const bass = ease(level, LAYERS.bass);
	const drums = ease(level, LAYERS.drums);
	const lead = ease(level, LAYERS.lead);
	const second = ease(level, LAYERS.second);
	const top = ease(level, LAYERS.top);

	// The pad: the chord, held, voiced from its root or turned over (its third or fifth at the bottom).
	if (pad > 0) {
		const turn = Math.floor(r() * 3);
		for (const [i, s] of chord.entries()) {
			const freq = hz(track.root * 2, s + (i < turn ? 12 : 0));
			notes.push({ step: 0, inst: "pad", freq, len: 16, level: pad, pan: SPREAD[i] });
		}
	}

	// The drums: a groove of its own for the bar (the second section leans on another), and a fill into every fourth bar.
	const groove = track.grooves[
		(Math.floor(r() * track.grooves.length) + (leaning ? 1 : 0)) % track.grooves.length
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
			// (A fill on the toms goes across, left to right.)
			const pan = inst === "tom" ? -0.7 + 0.2 * (s - 8) : (STAND[inst] ?? 0);
			notes.push({ step: s, inst, freq: 0, len: 1, level: gain * (c === "x" ? 1 : 0.5), pan });
		}
		// Flat out, the hats run in sixteenths.
		if (inst === "hat" && top > 0)
			for (let s = 1; s < 16; s += 2)
				if (lane[s] === ".") notes.push({ step: s, inst, freq: 0, len: 1, level: 0.45 * top, pan: STAND.hat ?? 0 });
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

	if (lead <= 0) return notes;
	// (Flat out, an octave up, where a little less of it is as loud.)
	const up = top > 0.5 ? 12 : 0;
	const loud = lead * (up > 0 ? 0.8 : 1);
	const beat = (step: number) => (step % 4 === 0 ? 1 : 0.8);
	const line = tuneAt(track, bar);
	if (line) {
		// The tune, one of the ways it's played; and under it, as it gets hotter, a second voice: the chord's next note
		// down, or once the tune's an octave up, the tune where it was.
		const written = sung(line);
		for (const n of inWay(written, wayAt(bar, seed), degree)) {
			const freq = hz(track.root, semitones(track.scale, n.at) + 24 + up);
			notes.push({ step: n.step, inst: "lead", freq, len: n.len, level: loud * n.soft * beat(n.step) });
		}
		if (second <= 0) return notes;
		for (const n of written) {
			const tune = semitones(track.scale, n.at);
			const under = [-12, 0, 12].flatMap((o) => chord.map((c) => c + o)).filter((c) => c <= tune - 3);
			const freq = hz(track.root, (up > 0 ? tune : Math.max(...under)) + 24);
			notes.push({ step: n.step, inst: "second", freq, len: n.len, level: second * beat(n.step), pan: -0.35 });
		}
		return notes;
	}
	// And till it comes back, the track's own figures, over the chord; now and then a note of one moved a step, or the
	// whole of it pushed along an eighth.
	const motif = track.motifs[Math.floor(r() * track.motifs.length)] as Line;
	const push = r() < 0.25 ? 2 : 0;
	for (let s = 0; s < 16; s++) {
		const m = motif[(s - push + 16) % 16];
		if (m === null || m === undefined) continue;
		const nudge = r() < 0.18 ? (r() < 0.5 ? -1 : 1) : 0;
		const semis = semitones(track.scale, degree + m + nudge) + 24 + up;
		let len = 1;
		while (s + len < 16 && motif[(s + len - push + 16) % 16] === null && len < 4) len++;
		notes.push({ step: s, inst: "lead", freq: hz(track.root, semis), len, level: 0.8 * loud * beat(s) });
	}
	return notes;
}

/** Which of a chord's notes is picked out when, in the calm version, an eighth at a time. */
const PICKED = [0, 1, 2, 1, 0, 2, 1, 2] as const;

/** How many semitones over the root the calm version sings, so that every track does it in about the same place. */
const calmly = (track: Track) => (track.root * 4 < 280 ? 36 : 24);

/**
 * A bar of a track at rest, for the title and for training: its chords, a low note under them, the chord picked out
 * over it (with a gap here and there, and never quite as in the bar before), and for eight bars in every thirty-two
 * the tune, as it's written, in a soft voice. No drums, and nothing in it goes by the fight. Soft all through: it's
 * there for as long as somebody practises.
 */
export function atRest(track: Track, bar: number, seed: number): Note[] {
	let k = 0;
	const r = () => steady(seed * 6007 + bar * 104729 + ++k * 9973);
	const chord = chordOn(track, chordsAt(track, bar).degree);
	const notes: Note[] = [];
	const turn = Math.floor(r() * 3);
	for (const [i, s] of chord.entries()) {
		const freq = hz(track.root * 2, s + (i < turn ? 12 : 0));
		notes.push({ step: 0, inst: "pad", freq, len: 16, level: 0.45, pan: SPREAD[i] });
	}
	notes.push({ step: 0, inst: "bass", freq: hz(track.root, chord[0] as number), len: 14, level: 0.14 });
	const over = calmly(track);
	const from = Math.floor(r() * 8);
	for (let i = 0; i < 8; i++) {
		if (i > 0 && r() < 0.3) continue;
		const semis = (chord[PICKED[(from + i) % 8] as number] as number) + over;
		const pan = i % 2 === 0 ? -0.35 : 0.35;
		notes.push({
			step: 2 * i,
			inst: "pluck",
			freq: hz(track.root, semis),
			len: 4,
			level: i % 4 === 0 ? 0.7 : 0.45,
			pan,
		});
	}
	const line = bar % (2 * LAP) < LAP ? tuneAt(track, bar) : null;
	for (const n of line ? sung(line) : []) {
		const freq = hz(track.root, semitones(track.scale, n.at) + over);
		notes.push({ step: n.step, inst: "soft", freq, len: n.len, level: n.step % 4 === 0 ? 0.35 : 0.28 });
	}
	return notes;
}

/**
 * What a track says when a round's over, in its own key: two bars, each step counted from the first, for a round won,
 * lost, or drawn; and for the match (`whole`) four, its tune's first two bars and then the same. A win is struck, with
 * the drums behind it; a loss is sung softly over held chords; a draw is left hanging.
 */
export function answer(track: Track, how: Ending, whole: boolean): Note[] {
	const { line, chords } = track.says[how];
	const won = how === "win";
	const notes: Note[] = [];
	const add = (inst: Instrument, step: number, semis: number, len: number, level: number, pan = 0) =>
		notes.push({ step, inst, freq: hz(track.root, semis), len, level, pan });
	const held = (step: number, semis: readonly number[], len: number, level: number) => {
		for (const [i, c] of semis.entries()) add(won ? "brass" : "pad", step, c + 12, len, level, SPREAD[i % 3]);
		// (The bass under it, on the chord's own lowest note, down where the bass is.)
		add("bass", step, (((semis[0] as number) % 12) + 12) % 12, len, 0.5 * level);
		add(how === "lose" ? "tom" : "kick", step, 0, 1, (won ? 1 : 0.5) * level);
	};
	const sing = (step: number, semis: number, len: number, level: number) => {
		add(how === "lose" ? "soft" : "lead", step, semis + 24, len, level);
		if (won) add("second", step, semis + 12, len, level, -0.35);
	};
	const from = whole ? 32 : 0;
	if (whole)
		for (const bar of [0, 1] as const) {
			held(16 * bar, chordOn(track, (track.sections[0] as readonly number[])[bar] as number), 16, 0.7);
			for (const n of sung(track.tune[bar])) sing(16 * bar + n.step, semitones(track.scale, n.at), n.len, 0.8);
			if (won) for (const step of [4, 12]) add("snare", 16 * bar + step, 0, 1, 0.7);
		}
	for (const [i, [step, semis]] of chords.entries()) held(from + step, semis, (chords[i + 1]?.[0] ?? 32) - step, 1);
	for (const n of sung(line.flat())) sing(from + n.step, n.at, n.len, 1);
	if (won) {
		// A roll up into the last of it, and that struck with everything.
		for (const [i, step] of [12, 13, 14, 15].entries()) add("snare", from + step, 0, 1, 0.4 + 0.2 * i);
		add("open", from + 16, 0, 1, 1, STAND.open);
		add("snare", from + 16, 0, 1, 1);
	}
	return notes;
}
