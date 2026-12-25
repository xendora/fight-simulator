import { buildRound, STILL } from "../round";
import type { InputPair, Sim } from "../sim/sim";
import type { Tape, TapedRound } from "./tape";

/** What both press on this tick of a round being played again (past its end, nothing). */
export const pressedAt = (r: Readonly<TapedRound>, tick: number): InputPair => r.log[tick] ?? STILL;

/**
 * Has it come out as it did? (To be asked with every one of its presses in and nothing after: then the fight's to be the
 * same to the last bit.)
 */
export const cameOut = (r: Readonly<TapedRound>, sim: Sim): boolean => sim.hash() === r.end.hash;

/** Ticks of a fight played unseen before the page is let have its say. */
const AT_ONCE = 30;

export interface Unseen {
	/** Told how far along it is, 0 to 1. */
	onProgress?: (done: number) => void;
	/** Stops it (it's then as if it hadn't held). */
	signal?: AbortSignal;
	/** What to do to let the page breathe (nothing, where there's no page). */
	breathe?: () => Promise<void>;
}

/** Play a whole fight through with none of it seen: does every round of it still come out as it did? */
export async function holds(tape: Tape, { onProgress, signal, breathe }: Unseen = {}): Promise<boolean> {
	const all = tape.rounds.reduce((sum, r) => sum + r.log.length, 0);
	let done = 0;
	for (const r of tape.rounds) {
		const sim = await buildRound(r.start);
		try {
			while (sim.tick < r.log.length) {
				if (signal?.aborted) return false;
				sim.step(pressedAt(r, sim.tick));
				sim.drainEvents();
				if (++done % AT_ONCE === 0 && breathe) {
					onProgress?.(done / all);
					await breathe();
				}
			}
			if (!cameOut(r, sim)) return false;
		} finally {
			sim.dispose();
		}
	}
	return true;
}
