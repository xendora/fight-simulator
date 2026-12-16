/**
 * The impact frame: how a heavy blow reads, in three beats, as a hand-drawn
 * fight has it. They're held on the contact (the simulation's own freeze:
 * see `MoveDef.hitStop`); as it lets go of them the picture goes dark for a
 * frame, with the two of them lit white in it; and then the body is away at
 * full speed. An ordinary blow has none of it, which is what makes this one
 * heavy.
 *
 * Dark, not a white flash, one at a time and never two close together: a
 * picture that strobes is a danger to some people. It can be turned off too
 * (Options: "Impact flashes").
 */
export const IMPACT = {
	/** A blow this heavy (0..1, see `showWeight`) has one. (A knockout always does.) */
	from: 0.85,
	/** How long the picture is dark (real seconds: one frame of a film). */
	dark: 0.05,
	/** No sooner than this after the last one (real seconds). */
	rest: 1.2,
} as const;

/** How much heavier than an ordinary blow one is: nothing up to about a hook's weight (0.55), all of it for the heaviest. */
export function heft(strength: number): number {
	const t = Math.min(1, Math.max(0, (strength - 0.55) / 0.45));
	return t * t * (3 - 2 * t);
}

/** What hurts someone without either of them striking a blow: never an impact frame. */
export const NOT_BLOWS: ReadonlySet<string> = new Set(["explosion", "thrownProp", "debris", "collapse"]);

/** A blow both of them are still held on. */
interface Held {
	victim: 0 | 1;
	strength: number;
	ko: boolean;
	blow: boolean;
}

/**
 * When the second and third of those beats come. A plain state machine: told
 * of each blow as it lands, and each frame whether the one hit is still held
 * on it. Only to look at.
 */
export class Impact {
	/** Off: blows are still held and let go of, but the picture never goes dark. */
	flashes = true;
	/** How many times it has (for tests). */
	count = 0;
	private held: Held | null = null;
	private darkFor = 0;
	private rest = 0;

	/** Is the picture dark this frame? */
	get dark(): boolean {
		// (A hair's breadth over, not nothing: three sixtieths of a second taken off it one by one don't quite make 0.05.)
		return this.darkFor > 1e-4;
	}

	/**
	 * A blow landed on `victim`, this heavy (the heavier of two in one freeze is the one that counts).
	 * `move`: what did it, as the hit event has it.
	 */
	landed(victim: 0 | 1, strength: number, move: string, ko = false): void {
		const was = this.held;
		if (was && was.victim === victim && was.strength > strength && !ko) return;
		this.held = { victim, strength, ko: ko || (was?.ko ?? false), blow: !NOT_BLOWS.has(move) };
	}

	/**
	 * A frame, `dt` real seconds after the last. `frozen`: is this fighter still held on the blow that hit
	 * them? Returns the blow that has just let go of someone, if one has.
	 */
	update(dt: number, frozen: (who: 0 | 1) => boolean): Readonly<Held> | null {
		this.darkFor = Math.max(0, this.darkFor - dt);
		this.rest = Math.max(0, this.rest - dt);
		const h = this.held;
		if (!h || frozen(h.victim)) return null;
		this.held = null;
		if (this.flashes && this.rest <= 0 && (h.ko || (h.blow && h.strength >= IMPACT.from))) {
			this.darkFor = IMPACT.dark;
			this.rest = IMPACT.rest;
			this.count++;
		}
		return h;
	}

	/** A new fight: nothing held, nothing dark. */
	reset(): void {
		this.held = null;
		this.darkFor = 0;
		this.rest = 0;
	}
}
