import { GUARD } from "../content/flow";
import type { FighterState } from "./fighter";

/*
 * A guard wears (see GUARD): what it stops counts against it, a blow that
 * takes it past what it holds comes through it, and left alone it mends.
 */

/** How much of a guard has gone: 0, whole, to 1, the next blow is through it. */
export function guardGone(f: Readonly<FighterState>): number {
	return Math.min(1, f.guardWorn / (GUARD.holds - GUARD.thread));
}

/** Would a blow worth this (units of X) come through what's left of their guard? */
export function throughGuard(f: Readonly<FighterState>, worth: number): boolean {
	return f.guardWorn + worth >= GUARD.holds;
}

/** A guard has stopped something worth this (units of X), and is the worse for it. */
export function wearGuard(f: FighterState, worth: number, tick: number): void {
	// (What isn't a blow of the other's own never breaks one: a brick, a blast or a shade leaves it by a thread.)
	f.guardWorn = Math.min(GUARD.holds - GUARD.thread, f.guardWorn + worth);
	f.guardHit = tick;
}

/** Broken: the next one they put up is whole. */
export function renewGuard(f: FighterState): void {
	f.guardWorn = 0;
}

/** Every tick: left alone for a while, a guard comes back, and then it's whole. */
export function mendGuard(f: FighterState, tick: number): void {
	if (f.guardWorn === 0) return;
	const [from, whole] = GUARD.mends;
	const left = whole - (tick - f.guardHit);
	if (left <= 0) f.guardWorn = 0;
	else if (left < whole - from) f.guardWorn -= f.guardWorn / (left + 1);
}
