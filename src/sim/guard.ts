import { GUARD } from "../content/flow";
import { onTheArm, SHIELD } from "../content/props";
import type { FighterState } from "./fighter";

/*
 * A guard wears (see GUARD): what it stops counts against it, a blow that
 * takes it past what it holds comes through it, and left alone it mends.
 */

/** How much of a guard has gone: 0, whole, to 1, the next blow is through it. */
export function guardGone(f: Readonly<FighterState>): number {
	return Math.min(1, f.guardWorn / (GUARD.holds - GUARD.thread));
}

/** Is it a shield that's doing the guarding (see SHIELD), and not their arms? */
export function shielded(f: Readonly<FighterState>): boolean {
	return onTheArm(f.holdingKind) && (f.action.kind === "guard" || f.action.kind === "blockstun");
}

/** What a `block` event says of what stopped it: how much of the guard has gone, or that it was a shield. */
export function guardSays(f: Readonly<FighterState>): { gone: number; shield?: true } {
	return shielded(f) ? { gone: guardGone(f), shield: true } : { gone: guardGone(f) };
}

/** Would a blow worth this (units of X), or one that goes `through` any guard, come through theirs? (Nothing does through a shield.) */
export function throughGuard(f: Readonly<FighterState>, worth: number, through = false): boolean {
	return !shielded(f) && (through || f.guardWorn + worth >= GUARD.holds);
}

/** What gets through a guard that holds (health points): never the last of anyone, and nothing at all through a shield. */
export function chip(f: FighterState, through: number): void {
	if (!shielded(f)) f.hp = Math.max(1, f.hp - Math.round(through));
}

/**
 * A guard has stopped something worth this (units of X), and is the worse for it. Or the shield is (see
 * `wearShield` in rules/carrying.ts): and what would have gone `through` any guard has it out of their hands.
 */
export function wearGuard(f: FighterState, worth: number, tick: number, through = false): void {
	if (shielded(f)) {
		f.shieldTook = Math.max(f.shieldTook + worth, through ? SHIELD.drops : 0);
		return;
	}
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
