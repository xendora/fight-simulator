import { HEAT } from "./content/heat";

/** How much of something there is at this heat, if it starts at `from` (0..1). */
export function heatOver(heat: number, from: number): number {
	return Math.min(1, Math.max(0, (heat - from) / (1 - from)));
}

/**
 * How hot the fight is (see HEAT): a plain number that follows the health
 * the two have lost. Fed each frame, like `SlowMotion`; nothing in the
 * simulation knows of it.
 */
export class Heat {
	level = 0;
	private base = 0;

	/** A new round: from the start again, a match's later ones hotter than its first (`round` counts from 1). */
	reset(round = 1): void {
		this.base = Math.min(1, Math.max(0, round - 1) * HEAT.round);
		this.level = this.base;
	}

	/** @param left the share of their health each of the two has left; @param least as hot as this anyway (a movie, by how far through it is) */
	update(dt: number, left: readonly [number, number], least = 0): void {
		const lost = left.map((x) => 1 - Math.min(1, Math.max(0, x))) as [number, number];
		const fight = HEAT.worse * Math.max(...lost) + HEAT.better * Math.min(...lost);
		const to = Math.min(1, Math.max(this.base + (1 - this.base) * fight, least));
		const rate = to > this.level ? HEAT.rise : HEAT.fall;
		this.level += (to - this.level) * (1 - Math.exp(-rate * dt));
	}
}
