import type { Difficulty } from "./ai";
import { atLeast, levelNumber } from "./levels";

/**
 * Bullet time: the player presses for it, and for a moment the whole fight goes slowly, so there's time to see what's
 * coming and answer it. It's for learning by. Only the player has it, never the AI; a part of the super meter buys less
 * and less of it as the level goes up (`seconds`), and past the last of these levels there's none.
 *
 * Both fighters are slowed alike: only the clock is (see `SlowMotion`). So a blow takes as many ticks to land as it ever
 * does, and what's learned about when to press holds good once there's no more bullet time. The AI sees as late as ever,
 * in ticks: it's only the player who has more time to think.
 */
export const BULLET_TIME = {
	/** How fast the fight goes meanwhile. */
	scale: 0.4,
	/** Real seconds that one part of the meter buys, by level. */
	seconds: { gentle: 3, easy: 2.5, mild: 2, fair: 1.5, normal: 1 } as Readonly<Partial<Record<Difficulty, number>>>,
	/** Ticks after one before the next: a moment at full speed, even with a meter that's always full. */
	rest: 90,
	/** Real seconds it takes to come on, and to go. */
	ease: 0.15,
	/** What's left of the colour meanwhile, and how many times as dark the edges are: a little, since it's there to see by. */
	colour: 0.55,
	edges: 1.15,
} as const;

/** The last level that has it. */
export const LAST_BULLET: Difficulty = "normal";

/** Ticks of the fight that one part buys on this level (0: there's no bullet time on it). */
export const bulletTicks = (level: Difficulty): number =>
	Math.round((BULLET_TIME.seconds[level] ?? 0) * BULLET_TIME.scale * 60);

const lasts = (level: Difficulty): string => {
	const s = BULLET_TIME.seconds[level] ?? 0;
	return `${s} second${s === 1 ? "" : "s"}`;
};

/** The most and the least that a part of the meter buys: "3 seconds to 1". */
export const bulletBudget = (): string => `${lasts("gentle")} to ${BULLET_TIME.seconds[LAST_BULLET]}`;

/** What the select screen says of it for a level. `ends`: there's none, which is said so that it's seen. */
export function bulletNote(level: Difficulty): { text: string; ends: boolean } {
	if (bulletTicks(level) > 0)
		return { text: `Bullet time: ${lasts(level)} for each part of your SUPER bar.`, ends: false };
	return { text: `No bullet time above level ${levelNumber(LAST_BULLET)}.`, ends: true };
}

/**
 * What the result says of it as the player's level moves (null: nothing's changed). `ends`: they've gone past the last
 * level that has it.
 */
export function bulletSaid(was: Difficulty, now: Difficulty): { head: string; text: string; ends: boolean } | null {
	const [had, has] = [bulletTicks(was), bulletTicks(now)];
	if (had === has) return null;
	if (has === 0)
		return {
			head: "No more bullet time",
			text: "It isn't available from here on: above Normal, every fight is at full speed. The timing is just what you've been practising.",
			ends: true,
		};
	if (had === 0)
		return { head: "Bullet time is back", text: `${cap(lasts(now))} for each part of your SUPER bar.`, ends: false };
	const way = atLeast(now, was) ? "less" : "more";
	return {
		head: `A little ${way} bullet time`,
		text: `${cap(lasts(now))} for each part now. It was ${lasts(was)}.`,
		ends: false,
	};
}
const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
