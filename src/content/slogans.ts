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
	// The tall one, hooded, in deep teal with a long bone scarf: dusk, the evening star, reach.
	Vesper: [
		"VESPER RISES!",
		"OUT OF YOUR REACH",
		"NIGHT FALLS ON YOU",
		"THE EVENING STAR",
		"LONG LEGS, SHORT FIGHT",
		"SEE YOU AT DUSK",
		"VESPER 1 · DAYLIGHT 0",
		"TALL ORDER",
		"REACH FOR THE STARS",
		"LIGHTS OUT!",
		"LONG SHADOWS",
		"HOODS UP!",
		"A LEG AND A HALF",
		"SHE KICKED THE SUN DOWN",
		"KEEP YOUR DISTANCE",
		"TOO TALL TO TOPPLE",
		"STAR LIGHT, STAR BRIGHT",
		"FIRST STAR TONIGHT",
		"VESPER SEES YOU",
		"I ♥ VESPER",
	],
};

/** Slogans about one opponent: whom, and what that banner says against anybody else. */
export const ABOUT: Readonly<Record<string, { rival: string; otherwise: string }>> = {
	"ROCKS DON'T FLY": { rival: "Basalt", otherwise: "WHO NEEDS STAIRS?" },
	"ROCK BEATS BIRD": { rival: "Kestrel", otherwise: "ROCK BEATS EVERYTHING" },
};

/** A hero's slogans against `rival` (or, for anyone without their own, something that goes on any banner). */
export function slogansFor(hero: string, rival?: string): readonly string[] {
	const own = SLOGANS[hero];
	if (!own) return [`GO ${hero.toUpperCase()}!`, `${hero.toUpperCase()} WINS!`, `I ♥ ${hero.toUpperCase()}`];
	return own.map((s) => {
		const about = ABOUT[s];
		return about && about.rival !== rival ? about.otherwise : s;
	});
}
