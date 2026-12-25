import { Button } from "../sim/input";

/** Block held for longer than this (seconds) before it's let go of was being held on to: let go of, it's down. */
const HELD = 0.35;
/** Dodge pressed again within this long (seconds) is a run. */
const TWICE = 0.55;

/** Whatever else they do comes instead of a guard that's being kept up for them; and a run carries it, and is over. */
const INSTEAD = Button.Punch | Button.Kick | Button.Grab | Button.Jump | Button.Tear | Button.Clap;

/**
 * Block and running without holding a button down, for whoever can't or would rather not (Options, then
 * Accessibility). It stands between the devices and the fight, which is only ever told that a button's held or not:
 * the simulation knows nothing of it, and a fight replays as any other does.
 *
 * - **Block**, tapped, stays up till it's tapped again or something else is pressed. With a blow being felt (on the
 *   guard, or on them) another tap doesn't lower it: it's a press made afresh, which is what parries the next one, or
 *   breaks out of being hit.
 * - **Dodge**, tapped twice with a direction held, is a run for as long as the direction is held.
 *
 * Held on to, either of them does as it always has.
 */
export class Latch {
	/** Is a guard kept up for them? And a run? */
	block = false;
	run = false;
	private guarding = false;
	private running = false;
	/** When Block was last pressed, when it was last seen down, and when Dodge was pressed with a direction held (seconds). */
	private blockAt = 0;
	private downAt = 0;
	private dodgeAt = Number.NEGATIVE_INFINITY;
	/** Was Block down at the last sample, by their own hand? */
	private wasDown = false;
	/** That press lowered the guard: it's no press to the fight, unless they go on to hold it. */
	private lowered = false;
	/** Let go of for a sample, to be pressed afresh in the next. */
	private afresh = false;
	/** The buttons the last sample had held only because they're being kept for them. */
	kept = 0;

	/**
	 * What the fight is to be given. `buttons` are down and `fresh` have gone down since the last sample; `pushed`:
	 * there's a direction held; `now` is the time (seconds); `felt`: something's being done to them just now, so a press
	 * of Block isn't to lower a guard that's up.
	 */
	give(buttons: number, fresh: number, pushed: boolean, now: number, felt: boolean): number {
		this.kept = 0;
		let out = buttons;
		if (this.block) out = this.guard(out, fresh, now, felt);
		if (this.run) out = this.sprint(out, fresh, pushed, now);
		return out;
	}

	/** Nothing's kept for them any more: a new fight. */
	drop(): void {
		this.guarding = this.running = this.wasDown = this.lowered = this.afresh = false;
		this.dodgeAt = Number.NEGATIVE_INFINITY;
		this.kept = 0;
	}

	private guard(buttons: number, fresh: number, now: number, felt: boolean): number {
		const down = (buttons & Button.Block) !== 0;
		const pressed = (fresh & Button.Block) !== 0;
		// (Let go of for the last sample: it's down again in this one, whether they still have a finger on it or not.)
		const again = this.afresh;
		this.afresh = false;
		if (!down || now - this.blockAt > HELD) this.lowered = false;
		if (pressed) {
			this.blockAt = now;
			if (!this.guarding) this.guarding = true;
			else if (felt) this.afresh = true;
			else {
				this.guarding = false;
				this.lowered = down;
			}
		} else if (this.wasDown && !down && this.downAt - this.blockAt > HELD) this.guarding = false;
		// (Held till they were last seen to hold it, not till now: on a slow machine the next sample can come long after a tap.)
		if (down) this.downAt = now;
		this.wasDown = down;
		// (Pressed with something else, it's the two together, as they come.)
		if (fresh & (INSTEAD | Button.Dodge)) this.guarding = false;
		if (this.afresh || this.lowered || (pressed && !this.guarding && !(fresh & ~Button.Block))) {
			return buttons & ~Button.Block;
		}
		if (!this.guarding && !again) return buttons;
		if (!down || this.guarding) this.kept |= Button.Block;
		return buttons | Button.Block;
	}

	private sprint(buttons: number, fresh: number, pushed: boolean, now: number): number {
		if (!pushed) this.running = false;
		else if (fresh & Button.Dodge) {
			this.running = now - this.dodgeAt < TWICE;
			this.dodgeAt = now;
		}
		if (!this.running) return buttons;
		// (The blow a run carries starts while it's still on: it's over from the next sample.)
		if (fresh & (INSTEAD | Button.Block)) this.running = false;
		this.kept |= Button.Dodge;
		return buttons | Button.Dodge;
	}
}
