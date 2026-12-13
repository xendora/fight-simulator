/**
 * What the crowd's banners say. People who stop to watch a fight have often
 * picked a side, and hold a banner up for their fighter: each is given one
 * of that fighter's slogans (by the crowd's own seeded generator, so the
 * same fight has the same banners).
 *
 * Twenty a hero, short enough to read at a glance on a strip of cloth.
 * `CROWD.slogans` is how many each has.
 */
export const SLOGANS: Readonly<Record<string, readonly string[]>> = {
	// The fast one, in teal with a long gold cape: wind, wings, speed.
	Kestrel: [
		"KESTREL FLIES!",
		"TALONS OUT!",
		"WINGS OF THE CITY",
		"FLY, KESTREL, FLY!",
		"TOO FAST TO HIT",
		"CAPE GOALS",
		"TEAL DEAL",
		"BLINK AND YOU MISS IT",
		"ROCKS DON'T FLY",
		"SWOOP! THERE IT IS",
		"KESTREL 1 · GRAVITY 0",
		"HAWK EYES, FAST HANDS",
		"GOLD CAPE, GOLD HEART",
		"CATCH ME IF YOU CAN",
		"THE WIND HITS BACK",
		"FEATHERWEIGHT? HA!",
		"BIRD IS THE WORD",
		"SKY'S ON OUR SIDE",
		"HOVER AND OUT",
		"I ♥ KESTREL",
	],
	// The heavy one, in red and slate: stone, weight, things that don't move.
	Basalt: [
		"BASALT ROCKS!",
		"SOLID AS BASALT",
		"ROCK BEATS BIRD",
		"UNMOVABLE!",
		"BUILT LIKE A QUARRY",
		"GRAVITY'S FAVOURITE",
		"STONE COLD CHAMP",
		"BASALT LIFTS CARS",
		"BIG RED WINS",
		"CAN'T DODGE A MOUNTAIN",
		"BASALT 1 · WALL 0",
		"HARD ROCK FAN CLUB",
		"PEBBLES FOR BASALT",
		"LAVA YOU, BASALT",
		"IGNEOUS AND FAMOUS",
		"THE ROCK STAYS",
		"CRUSH IT, BASALT!",
		"TAKE IT FOR GRANITE",
		"HEAVY IS GOOD",
		"I ♥ BASALT",
	],
};

/** A hero's slogans (or, for anyone without their own, something that goes on any banner). */
export function slogansFor(hero: string): readonly string[] {
	return SLOGANS[hero] ?? [`GO ${hero.toUpperCase()}!`, `${hero.toUpperCase()} WINS!`, `I ♥ ${hero.toUpperCase()}`];
}
