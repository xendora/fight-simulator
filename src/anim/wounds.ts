/**
 * What a blow leaves on whoever it lands on: a scuff where it rubbed the suit, a cut, or a tear right through to what's
 * under it (drawn in the suit's own material: see `HeroBody.mark`). Every blow of a round leaves something, down to the
 * last, and one where there was one before goes deeper. Only the heaviest tear: four or five of the twenty and more that
 * land on whoever loses one.
 */

/** So much of something (0 to 1, at the middle of it), so far out from there (metres). */
export interface Blot {
	much: number;
	r: number;
}

/** What's left where a blow landed. */
export interface Mark {
	scuffed: Blot;
	blood: Blot | null;
	torn: Blot | null;
}

/** For how heavy a blow was (0 to 1, as the picture has it: `showWeight`): from the lightest there is of each to a full one. */
export const WOUNDS = {
	/** Every blow rubs the suit. */
	scuff: { much: [0.45, 1], r: [0.035, 0.085] },
	/** One this heavy draws a little blood; a jab doesn't. */
	cut: { from: 0.55, much: [0.7, 1], r: [0.022, 0.05] },
	/** One this heavy tears the suit. */
	tear: { from: 0.75, much: [0.72, 1], r: [0.05, 0.085] },
} as const;

const between = ([a, b]: readonly [number, number], t: number) => a + (b - a) * Math.min(1, Math.max(0, t));

/** What a blow so heavy leaves. (`random`: 0 to 1, since no two are alike.) */
export function markOf(weight: number, random: () => number = Math.random): Mark {
	const { scuff, cut, tear } = WOUNDS;
	const blot = (of: { much: readonly [number, number]; r: readonly [number, number] }, t: number): Blot => ({
		much: between(of.much, t),
		r: between(of.r, t) * (0.85 + 0.3 * random()),
	});
	const past = (from: number) => (weight - from) / (1 - from);
	return {
		scuffed: blot(scuff, weight),
		blood: weight >= cut.from ? blot(cut, past(cut.from)) : null,
		torn: weight >= tear.from ? blot(tear, past(tear.from)) : null,
	};
}

/** What there is of something where there was so much of it before and so much more is put on it (0 to 1): it only ever goes deeper. */
export const deeper = (was: number, more: number): number => was + more * (1 - was);
