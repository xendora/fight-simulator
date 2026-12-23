/**
 * How damage is counted. Every attack is worth a multiple of one unit, X;
 * change X to make every fight longer or shorter.
 *
 * A combo (two or more hits before the opponent recovers) pays a bonus when
 * it ends: the whole combo then counts COMBO_BONUS times, by the blow that
 * opened it. So that one opening can't decide a fight, a combo can take at
 * most COMBO_CAP of the victim's health, bonus included.
 */
export const DAMAGE = {
	/** X: health points per unit. */
	unit: 40,
	/**
	 * A finished combo deals this many times its hits' total, by the blow that opened it (see `comboPays`): the risk
	 * is paid for. The quickest and safest there is, a jab, pays least (`light`: it once started the best string
	 * everyone had); one that's slow to come, and leaves them open if it misses, a charged one and any hero's own,
	 * the most (`risky`).
	 */
	comboBonus: { light: 1.25, usual: 1.5, risky: 1.75 },
	/** Hits that make a combo. */
	comboMinHits: 2,
	/** Most of the victim's health one combo can take, bonus included. */
	comboCap: 0.4,
	/**
	 * The same strike landed over and over loses its force: for each time it's already among the last `memory`
	 * strikes its fighter landed, `each` of its damage goes, down to `least` of it. (One that lands several
	 * times, like a flurry, counts once.) Any other strike still does all of its own. Doing less than
	 * `shown` of it, it's shown to be: the number it leaves is grey, and the HUD says so now and then.
	 */
	stale: { memory: 8, each: 0.2, least: 0.4, shown: 0.7 },
	/** Counter-hits (striking someone mid-wind-up, stunned or recovering). */
	counter: 1.25,
	/** Blocked: this share of the attack's damage still gets through. */
	chip: 0.1,
	/** Units of the heaviest single blow there is: a hero's own. */
	heaviest: 3.25,
	/** Units of a blow that looks and sounds as heavy as any does (0..1 up to it). */
	fullStrength: 2.5,
} as const;

/** Health points for an attack worth this many units. */
export const units = (n: number): number => n * DAMAGE.unit;

/** How heavy a blow of this many units looks and sounds, 0..1. */
export const strengthOf = (n: number): number => Math.min(1, n / DAMAGE.fullStrength);
